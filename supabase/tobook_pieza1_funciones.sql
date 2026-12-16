-- =============================================================================
-- tobook · pieza 1 · tarea 6 · tobook_reservar y tobook_cambiar para el panel
-- Plan: docs/superpowers/plans/2026-12-07-tobook-pieza-1-cimientos.md, tarea 6.
-- Diseño: docs/superpowers/specs/2026-12-07-tobook-producto-completo-design.md
-- (4.2 y 4.11.1).
--
-- NO APLICADO EN NINGUNA BASE. Va DESPUÉS de supabase/tobook_fase0.sql y de
-- supabase/tobook_pieza1.sql. Primero en «tobook-pruebas»; en «tobook» solo
-- con el OK de Vicente. Se aplica entero, en UNA transacción.
--
-- Qué cambia (y nada más; el resto de cada función es EXACTAMENTE el de
-- tobook_fase0.sql, secciones 3 y 4b):
--
--   tobook_reservar: tres parámetros nuevos AL FINAL, con valor por defecto
--     p_origen     text    default 'agente'   'agente' | 'personal' | 'enlace'
--     p_creada_por uuid    default null       usuario del panel que la apunta
--     p_forzar     boolean default false      el personal se salta el aforo
--     * se guardan origen y creada_por en la reserva;
--     * el teléfono es opcional SOLO si p_origen = 'personal' (diseño 4.11.1);
--     * con p_forzar no se cuenta el aforo (sigue bloqueando el local, sigue la
--       idempotencia). Solo con p_origen = 'personal': si no, 22023.
--
--   tobook_cambiar: dos parámetros nuevos AL FINAL, con valor por defecto
--     p_reserva_id uuid    default null   el panel cambia una reserva por su id
--     p_forzar     boolean default false  el personal se salta el aforo
--     * con p_reserva_id la vieja es esa reserva, confirmada y de ESE local (no
--       se busca por llamada ni por teléfono, y p_fecha_original puede ir nulo);
--     * p_forzar solo con p_reserva_id (y nunca con p_solo_sin_cambios): 22023;
--     * la nueva conserva el origen y el creada_por de la vieja.
--
--   tobook_reservas.telefono deja de ser NOT NULL (el personal puede apuntar
--   una reserva sin teléfono), con un check que lo sigue exigiendo en todo lo
--   que no es 'personal': las del agente y las de enlace siguen igual.
--
-- Por qué así: el agente llama a las dos funciones por PostgREST con parámetros
-- con nombre y NUNCA manda los nuevos, así que coge los valores por defecto y
-- hace exactamente lo de antes.
--
-- SOBRECARGAS: «create or replace» con otra lista de parámetros NO sustituye la
-- función, crea otra con el mismo nombre; PostgREST no sabría a cuál llamar
-- (las dos encajan con los parámetros del agente). Por eso se borra la firma
-- vieja ANTES de crear la nueva, dentro de la misma transacción: nadie ve un
-- momento sin función (el borrado y la creación se confirman a la vez) y, si
-- algo falla, vuelve todo atrás. La autocomprobación del final exige que quede
-- UNA sola tobook_reservar y UNA sola tobook_cambiar.
--
-- OJO al relanzar ficheros viejos: tobook_fase0.sql vuelve a crear las firmas
-- viejas (y dejaría dos de cada) y la autocomprobación de tobook_pieza1.sql
-- nombra la firma vieja de las dos. Si hubiera que relanzar alguno, después se
-- vuelve a lanzar ESTE fichero, que borra las viejas otra vez.
-- =============================================================================

begin;


-- -----------------------------------------------------------------------------
-- 1. Teléfono opcional solo para las reservas del personal
--    El check de formato (tobook_reservas_telefono_digitos) y el de número
--    oculto ya dejan pasar el nulo (un check con nulo no falla).
-- -----------------------------------------------------------------------------
alter table public.tobook_reservas alter column telefono drop not null;

alter table public.tobook_reservas drop constraint if exists tobook_reservas_telefono_salvo_personal;
alter table public.tobook_reservas
  add constraint tobook_reservas_telefono_salvo_personal check (telefono is not null or origen = 'personal');


-- -----------------------------------------------------------------------------
-- 2. tobook_reservar (sección 3 de tobook_fase0.sql + origen, creada_por y forzar)
-- -----------------------------------------------------------------------------
drop function if exists public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time);
create or replace function public.tobook_reservar(
  p_local      uuid,
  p_fecha      date,
  p_hora       time,
  p_comensales int,
  p_nombre     text,
  p_telefono   text,
  p_notas      text,
  p_call_id    text,
  p_aforo      int,
  p_desde      time,
  p_hasta      time,
  -- Pieza 1, tarea 6 (panel). Con su valor por defecto las llamadas del agente no cambian.
  p_origen     text    default 'agente',
  p_creada_por uuid    default null,
  p_forzar     boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_telefono  text := public.tobook_normalizar_telefono(p_telefono);
  v_ocupado   int;
  v_id        uuid;
  v_previa    jsonb;
begin
  if p_fecha is null or p_hora is null or p_desde is null or p_hasta is null
     or p_comensales is null or p_comensales <= 0
     or p_aforo is null or p_aforo <= 0
     or p_desde >= p_hasta
     or p_hora < p_desde or p_hora >= p_hasta
     -- Teléfono: obligatorio salvo en las reservas del personal (diseño 4.11.1); si viene, con formato.
     or (v_telefono is null and p_origen is distinct from 'personal')
     or (v_telefono is not null and v_telefono !~ '^(\+[0-9]{6,15}|[0-9]{6,15})$')
     or coalesce(btrim(p_nombre), '') = ''
     or p_origen is null or p_origen not in ('agente', 'personal', 'enlace')
     -- Saltarse el aforo solo puede el personal desde el panel; nunca el agente ni un enlace.
     or (coalesce(p_forzar, false) and p_origen <> 'personal') then
    raise exception 'tobook_reservar: datos no válidos' using errcode = '22023';
  end if;

  -- 1) Serializa todas las reservas del local: quien llega segundo espera aquí
  --    (como mucho lock_timeout) hasta que el primero termine y después ve
  --    su reserva.
  perform 1
    from public.tobook_locales l
   where l.id = p_local and l.activo
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  -- 2) Idempotencia: Retell puede repetir la llamada a la función. Solo
  --    cuentan reservas 'confirmada'; antes del aforo para que una repetición
  --    no se cuente a sí misma y salga sin_aforo.
  v_previa := public.tobook_reserva_de_llamada(p_call_id, p_local, p_fecha, p_hora, p_comensales);
  if v_previa is not null then
    return v_previa;
  end if;

  -- 3) Aforo del turno [desde, hasta): solo cuentan las confirmadas. Con p_forzar (personal
  --    que conoce su sala) no se mira: la reserva entra aunque el turno pase del aforo.
  select coalesce(sum(r.comensales), 0)::int into v_ocupado
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.fecha    = p_fecha
     and r.estado   = 'confirmada'
     and r.hora    >= p_desde
     and r.hora     < p_hasta;

  if not coalesce(p_forzar, false) and v_ocupado + p_comensales > p_aforo then
    return jsonb_build_object('ok', false, 'motivo', 'sin_aforo');
  end if;

  -- 4) Guardar. Si el call_id ya tiene una confirmada (carrera residual: otra
  --    reserva del mismo call_id en otro local), no se inserta y se responde
  --    con la misma regla del paso 2.
  insert into public.tobook_reservas
    (local_id, fecha, hora, comensales, nombre, telefono, notas, estado, call_id, origen, creada_por)
  values
    (p_local, p_fecha, p_hora, p_comensales, btrim(p_nombre), v_telefono,
     nullif(btrim(p_notas), ''), 'confirmada', p_call_id, p_origen, p_creada_por)
  on conflict (call_id) where estado = 'confirmada' and call_id is not null
  do nothing
  returning id into v_id;

  if v_id is null then
    v_previa := public.tobook_reserva_de_llamada(p_call_id, p_local, p_fecha, p_hora, p_comensales);
    if v_previa is null then
      raise exception 'tobook_reservar: no se pudo guardar' using errcode = 'P0001';
    end if;
    return v_previa;
  end if;

  return jsonb_build_object(
    'ok', true, 'reserva_id', v_id, 'existente', false,
    'fecha', p_fecha, 'hora', to_char(p_hora, 'HH24:MI'), 'comensales', p_comensales);
end;
$$;


-- -----------------------------------------------------------------------------
-- 3. tobook_cambiar (sección 4b de tobook_fase0.sql + reserva_id y forzar)
-- -----------------------------------------------------------------------------
drop function if exists public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean);
create or replace function public.tobook_cambiar(
  p_local            uuid,
  p_call_id          text,
  p_telefono         text,
  p_fecha_original   date,
  p_hora_original    time,
  p_fecha            date,
  p_hora             time,
  p_comensales       int,
  p_nombre           text,
  p_telefono_nuevo   text,
  p_notas            text,
  p_aforo            int,
  p_desde            time,
  p_hasta            time,
  p_solo_sin_cambios boolean default false,
  -- Pieza 1, tarea 6 (panel). Con su valor por defecto las llamadas del agente no cambian.
  p_reserva_id       uuid    default null,
  p_forzar           boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_solo       boolean := coalesce(p_solo_sin_cambios, false);
  v_telefono   text := public.tobook_normalizar_telefono(p_telefono);
  v_tel_nuevo  text := public.tobook_normalizar_telefono(p_telefono_nuevo);
  v_previa     public.tobook_reservas%rowtype;
  v_vieja      public.tobook_reservas%rowtype;
  v_del_dia    uuid[];
  v_elegidas   uuid[];
  v_opciones   jsonb;
  v_ocupado    int;
  v_id         uuid;
  v_nombre     text;
  v_tel        text;
  v_notas      text;
  v_nota       text;
  v_nota_estado text := '';
  v_nombre_dado text := nullif(btrim(p_nombre), '');
  v_contacto   boolean := false;
  v_contacto_ya boolean := false;
begin
  -- Con p_reserva_id (panel) la vieja va por su id: no hace falta p_fecha_original.
  if (p_fecha_original is null and p_reserva_id is null)
     -- Saltarse el aforo solo desde el panel (con p_reserva_id) y nunca con p_solo_sin_cambios.
     or (coalesce(p_forzar, false) and (p_reserva_id is null or v_solo))
     or p_fecha is null or p_hora is null
     or p_comensales is null or p_comensales <= 0
     -- El turno solo hace falta si puede haber un cambio de verdad (no con p_solo_sin_cambios).
     or (not v_solo
         and (p_desde is null or p_hasta is null
              or p_aforo is null or p_aforo <= 0
              or p_desde >= p_hasta
              or p_hora < p_desde or p_hora >= p_hasta))
     or (p_telefono_nuevo is not null
         and (v_tel_nuevo is null or v_tel_nuevo !~ '^(\+[0-9]{6,15}|[0-9]{6,15})$')) then
    raise exception 'tobook_cambiar: datos no válidos' using errcode = '22023';
  end if;

  -- 1) Mismo bloqueo que tobook_reservar: serializa todo lo que escribe en el local.
  perform 1
    from public.tobook_locales l
   where l.id = p_local and l.activo
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  if v_telefono is null and p_call_id is null and p_reserva_id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada', 'opciones', '[]'::jsonb);
  end if;

  -- 2) Idempotencia: ¿esta llamada ya tiene la NUEVA, sustituyendo a la vieja ya anulada?
  select r.* into v_previa
    from public.tobook_reservas r
   where p_call_id is not null
     and r.call_id = p_call_id
     and r.estado  = 'confirmada'
   limit 1;
  if v_previa.id is not null
     and v_previa.local_id = p_local and v_previa.fecha = p_fecha
     and v_previa.hora = p_hora and v_previa.comensales = p_comensales
     and v_previa.sustituye_a is not null then
    select r.* into v_vieja
      from public.tobook_reservas r
     where r.id = v_previa.sustituye_a
       and r.estado = 'cancelada'
       and r.fecha = p_fecha_original
       and (p_hora_original is null or r.hora = p_hora_original);
    if v_vieja.id is not null then
      return jsonb_build_object(
        'ok', true, 'reserva_id', v_previa.id, 'existente', true,
        'fecha', v_previa.fecha, 'hora', to_char(v_previa.hora, 'HH24:MI'),
        'comensales', v_previa.comensales, 'nombre', v_previa.nombre, 'telefono', v_previa.telefono,
        'notas', v_previa.notas,
        'anterior', jsonb_build_object('id', v_vieja.id, 'fecha', v_vieja.fecha,
                                       'hora', to_char(v_vieja.hora, 'HH24:MI'),
                                       'comensales', v_vieja.comensales));
    end if;
  end if;

  -- 3) La vieja: confirmada, ese día, de esta llamada o del teléfono de confianza (bloqueadas).
  --    Desde el panel (p_reserva_id): esa reserva, confirmada y DE ESTE LOCAL (nunca otra).
  select coalesce(array_agg(x.id order by x.hora), '{}')
    into v_del_dia
    from (select r.id, r.hora
            from public.tobook_reservas r
           where r.local_id = p_local
             and r.estado   = 'confirmada'
             and case
                   when p_reserva_id is not null then r.id = p_reserva_id
                   else r.fecha = p_fecha_original
                        and ((p_call_id is not null and r.call_id = p_call_id)
                          or (v_telefono is not null and r.telefono = v_telefono))
                 end
             for update) as x;

  select coalesce(
           jsonb_agg(
             jsonb_build_object('id', r.id, 'fecha', r.fecha, 'hora', to_char(r.hora, 'HH24:MI'),
                                'comensales', r.comensales)
             order by r.hora),
           '[]'::jsonb)
    into v_opciones
    from public.tobook_reservas r
   where r.id = any (v_del_dia);

  select coalesce(array_agg(r.id), '{}')
    into v_elegidas
    from public.tobook_reservas r
   where r.id = any (v_del_dia)
     and (p_hora_original is null or r.hora = p_hora_original);

  if pg_catalog.cardinality(v_elegidas) = 0 then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada', 'opciones', v_opciones);
  end if;
  if pg_catalog.cardinality(v_elegidas) > 1 then
    return jsonb_build_object('ok', false, 'motivo', 'varias', 'opciones', v_opciones);
  end if;

  select r.* into v_vieja from public.tobook_reservas r where r.id = v_elegidas[1];

  -- 4) Ya es así: nada que cambiar (no se anula y se vuelve a crear la misma).
  --    Si trae una nota nueva (alergia, trona…), se AÑADE a las de la reserva (no
  --    se pierde): notas_actualizadas:true. Si ya estaba (reintento de Retell),
  --    notas_ya_estaban:true y no se toca. Si trae otro teléfono de contacto
  --    (p_telefono_nuevo) u otro nombre, se guardan: contacto_actualizado:true
  --    (antes se contestaba «ya es así» y el teléfono nuevo no se guardaba nunca).
  --    El servidor avisa al restaurante.
  if v_vieja.fecha = p_fecha and v_vieja.hora = p_hora and v_vieja.comensales = p_comensales then
    v_nota := nullif(btrim(p_notas), '');
    v_notas := v_vieja.notas;
    v_nombre := v_vieja.nombre;
    v_tel := v_vieja.telefono;
    if v_nota is not null
       and (coalesce(btrim(v_vieja.notas), '') = '' or strpos(v_vieja.notas, v_nota) = 0) then
      v_notas := case when coalesce(btrim(v_vieja.notas), '') = '' then v_nota
                      else v_vieja.notas || ' · ' || v_nota end;
      v_nota_estado := 'actualizadas';
    elsif v_nota is not null then
      v_nota_estado := 'ya_estaban';
    end if;
    if v_tel_nuevo is not null then
      if v_tel_nuevo is distinct from v_vieja.telefono then
        v_tel := v_tel_nuevo;
        v_contacto := true;
      else
        v_contacto_ya := true;
      end if;
    end if;
    if v_nombre_dado is not null
       and lower(v_nombre_dado) is distinct from lower(coalesce(btrim(v_vieja.nombre), '')) then
      v_nombre := v_nombre_dado;
      v_contacto := true;
    end if;
    if v_nota_estado = 'actualizadas' or v_contacto then
      update public.tobook_reservas r
         set notas = v_notas,
             nombre = v_nombre,
             telefono = v_tel,
             -- Con contacto nuevo, la reserva pasa a ESTA llamada: si Retell repite la
             -- petición (o el cliente sigue en la llamada), se encuentra por call_id aunque
             -- el teléfono ya no sea el de confianza. No choca con el índice único: si esta
             -- llamada ya tuviera otra confirmada, antes se habría devuelto
             -- ya_reservado_en_llamada.
             call_id = case when v_contacto and nullif(btrim(p_call_id), '') is not null
                            then p_call_id else r.call_id end
       where r.id = v_vieja.id;
    end if;
    return jsonb_build_object(
      'ok', true, 'reserva_id', v_vieja.id, 'existente', true, 'sin_cambios', true,
      'notas_actualizadas', v_nota_estado = 'actualizadas',
      'notas_ya_estaban', v_nota_estado = 'ya_estaban',
      'notas', v_notas,
      'contacto_actualizado', v_contacto,
      'contacto_ya_estaba', v_contacto_ya and not v_contacto,
      'contacto_anterior', case when v_contacto
                                then jsonb_build_object('nombre', v_vieja.nombre, 'telefono', v_vieja.telefono)
                           end,
      'fecha', v_vieja.fecha, 'hora', to_char(v_vieja.hora, 'HH24:MI'),
      'comensales', v_vieja.comensales, 'nombre', v_nombre, 'telefono', v_tel,
      'anterior', jsonb_build_object('id', v_vieja.id, 'fecha', v_vieja.fecha,
                                     'hora', to_char(v_vieja.hora, 'HH24:MI'),
                                     'comensales', v_vieja.comensales));
  end if;

  -- 4b) Con p_solo_sin_cambios, lo pedido SÍ cambiaría la reserva y las reglas del local no lo
  --     permiten (lo decidió el servidor): no se toca nada.
  if v_solo then
    return jsonb_build_object(
      'ok', false, 'motivo', 'requiere_reglas',
      'anterior', jsonb_build_object('id', v_vieja.id, 'fecha', v_vieja.fecha,
                                     'hora', to_char(v_vieja.hora, 'HH24:MI'),
                                     'comensales', v_vieja.comensales));
  end if;

  -- 5) La vieja es de otra llamada (encontrada por teléfono) y esta llamada ya tiene otra
  --    confirmada: la nueva chocaría con el índice de call_id. No se toca nada.
  if v_previa.id is not null and v_previa.id <> v_vieja.id then
    return jsonb_build_object(
      'ok', false, 'motivo', 'ya_reservado_en_llamada',
      'reserva', jsonb_build_object('id', v_previa.id, 'fecha', v_previa.fecha,
                                    'hora', to_char(v_previa.hora, 'HH24:MI'),
                                    'comensales', v_previa.comensales));
  end if;

  -- 6) Aforo del turno NUEVO [desde, hasta) SIN la vieja: subir de 4 a 6 en el mismo
  --    turno solo necesita 2 plazas más. Con p_forzar (panel) no se mira.
  select coalesce(sum(r.comensales), 0)::int into v_ocupado
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.fecha    = p_fecha
     and r.estado   = 'confirmada'
     and r.hora    >= p_desde
     and r.hora     < p_hasta
     and r.id      <> v_vieja.id;

  if not coalesce(p_forzar, false) and v_ocupado + p_comensales > p_aforo then
    return jsonb_build_object(
      'ok', false, 'motivo', 'sin_aforo',
      'anterior', jsonb_build_object('id', v_vieja.id, 'fecha', v_vieja.fecha,
                                     'hora', to_char(v_vieja.hora, 'HH24:MI'),
                                     'comensales', v_vieja.comensales));
  end if;

  -- 7) Primero se anula la vieja (libera el índice único de call_id) y después entra la
  --    nueva. Todo en esta transacción: si el insert falla, la vieja vuelve a estar confirmada.
  update public.tobook_reservas r
     set estado = 'cancelada',
         cancelada_en = now()
   where r.id = v_vieja.id
     and r.estado = 'confirmada';

  v_nombre := coalesce(nullif(btrim(p_nombre), ''), v_vieja.nombre);
  v_tel    := coalesce(v_tel_nuevo, v_vieja.telefono);
  -- Notas: las de la vieja se conservan y la nueva se AÑADE (como en el paso 4), sin repetir.
  v_nota   := nullif(btrim(p_notas), '');
  v_notas  := case
                when v_nota is null then v_vieja.notas
                when coalesce(btrim(v_vieja.notas), '') = '' then v_nota
                when strpos(v_vieja.notas, v_nota) > 0 then v_vieja.notas
                else v_vieja.notas || ' · ' || v_nota
              end;

  -- origen y creada_por: los de la vieja (cambiar una reserva no cambia de dónde vino).
  insert into public.tobook_reservas
    (local_id, fecha, hora, comensales, nombre, telefono, notas, estado, call_id, sustituye_a,
     origen, creada_por)
  values
    (p_local, p_fecha, p_hora, p_comensales, v_nombre, v_tel, v_notas, 'confirmada', p_call_id, v_vieja.id,
     v_vieja.origen, v_vieja.creada_por)
  returning id into v_id;

  return jsonb_build_object(
    'ok', true, 'reserva_id', v_id, 'existente', false,
    'fecha', p_fecha, 'hora', to_char(p_hora, 'HH24:MI'), 'comensales', p_comensales,
    'nombre', v_nombre, 'telefono', v_tel, 'notas', v_notas,
    'anterior', jsonb_build_object('id', v_vieja.id, 'fecha', v_vieja.fecha,
                                   'hora', to_char(v_vieja.hora, 'HH24:MI'),
                                   'comensales', v_vieja.comensales));
end;
$$;


-- -----------------------------------------------------------------------------
-- 4. Permisos: solo el servidor (service_role), como en la fase 0. Supabase da
--    execute a todos en las funciones nuevas (doc «Securing your API → Default
--    privileges»): se quita explícitamente.
-- -----------------------------------------------------------------------------
revoke execute on function public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time, text, uuid, boolean)
  from public, anon, authenticated;
revoke execute on function public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean, uuid, boolean)
  from public, anon, authenticated;

grant execute on function public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time, text, uuid, boolean)
  to service_role;
grant execute on function public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean, uuid, boolean)
  to service_role;


-- -----------------------------------------------------------------------------
-- 5. Autocomprobación: una sola función de cada nombre, y ni anon ni
--    authenticated pueden ejecutarlas. Si algo falla, la transacción entera se
--    deshace (no se aplica nada).
-- -----------------------------------------------------------------------------
do $$
declare
  f   text;
  rol text;
begin
  if (select count(*) from pg_catalog.pg_proc p
       join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'tobook_reservar') <> 1 then
    raise exception 'tiene que quedar UNA sola public.tobook_reservar';
  end if;
  if (select count(*) from pg_catalog.pg_proc p
       join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'tobook_cambiar') <> 1 then
    raise exception 'tiene que quedar UNA sola public.tobook_cambiar';
  end if;

  foreach f in array array[
      'public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time, text, uuid, boolean)',
      'public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean, uuid, boolean)'] loop
    foreach rol in array array['anon', 'authenticated'] loop
      if pg_catalog.has_function_privilege(rol, f, 'execute') then
        raise exception '% puede ejecutar %', rol, f;
      end if;
    end loop;
    if not pg_catalog.has_function_privilege('service_role', f, 'execute') then
      raise exception 'service_role no puede ejecutar %', f;
    end if;
  end loop;
end
$$;

-- PostgREST recarga el esquema al confirmar (firmas nuevas).
notify pgrst, 'reload schema';

commit;
