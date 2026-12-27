-- =============================================================================
-- tobook · pieza 3 · lo que la base necesita para el panel del restaurante
-- Plan: docs/superpowers/plans/2026-12-09-tobook-pieza-3-panel.md, tarea 1.
-- Diseño: docs/superpowers/specs/2026-12-07-tobook-producto-completo-design.md
-- (4.2, 4.3, 4.7, 4.8 y 5).
--
-- Va DESPUÉS de tobook_fase0.sql, tobook_pieza1.sql y tobook_pieza1_funciones.sql.
-- Se aplica entero de una vez, en UNA transacción: o entra todo o nada.
-- Primero lo prueba la CI (Supabase local de usar y tirar); en «tobook» lo aplica
-- la tarea 5 del plan.
--
-- Todo es ADITIVO (no se borra ni se renombra nada) e IDEMPOTENTE (se puede
-- volver a lanzar: if not exists / create or replace / drop … if exists + add).
--
-- Qué añade:
--   1. tobook_bloqueos: turnos que el restaurante cierra a mano (el agente deja de
--      dar mesa en ellos; las reservas que ya había se quedan).
--   2. tobook_contactos_notas: nota fija por local y teléfono.
--   3. tobook_miembros: clave primaria `id` y columna `email`.
--   4. tobook_llamadas.telefono_norm (generada) e índices para contactos.
--   5. Vista tobook_contactos (security_invoker: la seguridad por filas de las
--      tablas de debajo vale también aquí).
--   6. tobook_resumen_mes: cifras del mes (hora de Madrid).
--   7. tobook_buscar_reservas: por nombre (sin acentos ni mayúsculas) o por cifras
--      del teléfono.
--   8. tobook_reactivar: deshacer una cancelación (solo el servidor).
--   9. Aviso en vivo por Realtime (canal privado «local:<id>», sin datos de
--      clientes) y su política de lectura.
--  10. Permisos (revoke explícito) y autocomprobación final.
--
-- Seguridad, igual que en la pieza 1: `authenticated` (usuario del panel) solo
-- LEE, y solo lo de sus locales; no escribe en ninguna tabla tobook_*. `anon` no
-- tiene nada. Supabase da por defecto permisos a anon y authenticated en tablas
-- y funciones nuevas de public: por eso cada objeto nuevo lleva su revoke.
--
-- Documentación consultada el 9-dic-2026 (Context7, /supabase/supabase):
--   * realtime.send(payload jsonb, event text, topic text, private boolean): manda
--     un mensaje de Broadcast desde la base; se guarda en realtime.messages.
--   * Canales privados: política `select` en realtime.messages para
--     authenticated, con realtime.topic() y realtime.messages.extension.
--   * realtime.messages y realtime.send las crea el servicio de tiempo real al
--     arrancar (no la imagen de la base): si no existen, el fichero falla.
--   * Extensiones: `create extension … with schema extensions`.
-- =============================================================================

begin;


-- -----------------------------------------------------------------------------
-- 0. Requisitos: el tiempo real tiene que estar en marcha (crea realtime.messages
--    y realtime.send) y unaccent, si ya existía, tiene que estar en «extensions».
-- -----------------------------------------------------------------------------
do $$
begin
  if pg_catalog.to_regclass('realtime.messages') is null then
    raise exception 'tobook_pieza3: no existe realtime.messages. Arranca el servicio de tiempo real (Realtime) antes de aplicar este fichero.';
  end if;
  if pg_catalog.to_regprocedure('realtime.send(jsonb, text, text, boolean)') is null then
    raise exception 'tobook_pieza3: no existe realtime.send(jsonb, text, text, boolean). Arranca el servicio de tiempo real (Realtime) antes de aplicar este fichero.';
  end if;
  if exists (select 1
               from pg_catalog.pg_extension e
               join pg_catalog.pg_namespace n on n.oid = e.extnamespace
              where e.extname = 'unaccent' and n.nspname <> 'extensions') then
    raise exception 'tobook_pieza3: la extensión unaccent está instalada fuera del esquema extensions';
  end if;
end
$$;

create extension if not exists unaccent with schema extensions;


-- -----------------------------------------------------------------------------
-- 1. Bloqueos de turno
--    Un bloqueo es un turno de un día concreto: [desde, hasta). Único por local,
--    día y hora de inicio (bloquear dos veces no duplica).
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_bloqueos (
  id          uuid        primary key default gen_random_uuid(),
  local_id    uuid        not null references public.tobook_locales (id) on delete restrict,
  fecha       date        not null,
  desde       time        not null,
  hasta       time        not null,
  creado_por  uuid        references auth.users (id) on delete set null,
  creado_en   timestamptz not null default now(),
  constraint tobook_bloqueos_desde_antes check (desde < hasta),
  constraint tobook_bloqueos_uq unique (local_id, fecha, desde)
);


-- -----------------------------------------------------------------------------
-- 2. Nota fija de un contacto (por local y teléfono)
--    El teléfono va con el mismo formato que tobook_reservas.telefono. Una nota
--    vacía no se guarda: el servidor borra la fila.
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_contactos_notas (
  local_id         uuid        not null references public.tobook_locales (id) on delete restrict,
  telefono         text        not null,
  nota             text        not null,
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid        references auth.users (id) on delete set null,
  constraint tobook_contactos_notas_pk primary key (local_id, telefono),
  constraint tobook_contactos_notas_telefono_digitos check (telefono ~ '^(\+[0-9]{6,15}|[0-9]{6,15})$'),
  constraint tobook_contactos_notas_nota_valida check (btrim(nota) <> '' and char_length(nota) <= 500)
);


-- -----------------------------------------------------------------------------
-- 3. tobook_miembros: id (clave primaria, para quitar un usuario por su id) y
--    email (el correo con el que se le dio de alta, para la lista de usuarios).
-- -----------------------------------------------------------------------------
alter table public.tobook_miembros
  add column if not exists id    uuid not null default gen_random_uuid(),
  add column if not exists email text;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint
                  where conrelid = 'public.tobook_miembros'::regclass and contype = 'p') then
    alter table public.tobook_miembros add constraint tobook_miembros_pkey primary key (id);
  end if;
end
$$;


-- -----------------------------------------------------------------------------
-- 4. Teléfono normalizado de las llamadas (para contarlas por contacto) e índices
-- -----------------------------------------------------------------------------
alter table public.tobook_llamadas
  add column if not exists telefono_norm text
  generated always as (public.tobook_normalizar_telefono(desde)) stored;

create index if not exists tobook_llamadas_local_telefono_idx
  on public.tobook_llamadas (local_id, telefono_norm);
create index if not exists tobook_reservas_local_telefono_idx
  on public.tobook_reservas (local_id, telefono);
create index if not exists tobook_reservas_sustituye_a_idx
  on public.tobook_reservas (sustituye_a) where sustituye_a is not null;


-- -----------------------------------------------------------------------------
-- 5. Vista de contactos: una fila por (local, teléfono) de las reservas.
--    * nombre: el de la reserva más reciente.
--    * reservas: confirmadas (también las de «no se presentó").
--    * canceladas: canceladas DE VERDAD (una reserva cambiada deja una cancelada
--      que otra sustituye: esa no cuenta).
--    * ultima_fecha: la última confirmada antes de hoy; proxima_fecha: la primera
--      confirmada de hoy en adelante (hoy = día de Madrid).
--    * llamadas: las del mismo local cuyo número normalizado es ese teléfono.
--    security_invoker: quien lee la vista pasa por la seguridad por filas de
--    reservas, llamadas y notas (solo ve sus locales).
-- -----------------------------------------------------------------------------
create or replace view public.tobook_contactos
with (security_invoker = true)
as
with r as (
  select x.id, x.local_id, x.telefono, x.nombre, x.fecha, x.estado, x.no_presentado, x.creado_en,
         exists (select 1 from public.tobook_reservas s where s.sustituye_a = x.id) as sustituida
    from public.tobook_reservas x
   where x.telefono is not null
),
hoy as (
  select (pg_catalog.now() at time zone 'Europe/Madrid')::date as dia
)
select r.local_id,
       r.telefono,
       (pg_catalog.array_agg(r.nombre order by r.creado_en desc, r.id desc))[1] as nombre,
       (count(*) filter (where r.estado = 'confirmada'))::int as reservas,
       (count(*) filter (where r.estado = 'confirmada' and r.no_presentado))::int as no_presentados,
       (count(*) filter (where r.estado = 'cancelada' and not r.sustituida))::int as canceladas,
       max(r.fecha) filter (where r.estado = 'confirmada' and r.fecha < hoy.dia) as ultima_fecha,
       min(r.fecha) filter (where r.estado = 'confirmada' and r.fecha >= hoy.dia) as proxima_fecha,
       (select count(*)::int
          from public.tobook_llamadas ll
         where ll.local_id = r.local_id
           and ll.telefono_norm = r.telefono) as llamadas,
       (select n.nota
          from public.tobook_contactos_notas n
         where n.local_id = r.local_id
           and n.telefono = r.telefono) as nota
  from r
 cross join hoy
 group by r.local_id, r.telefono, hoy.dia;


-- -----------------------------------------------------------------------------
-- 6. Cifras del mes (hora de Madrid)
--    { llamadas, minutos, reservas_agente, recados }
--    * llamadas y minutos: solo llamadas de teléfono (las de prueba desde el
--      navegador no cuentan), por el mes de coalesce(inicio, creado_en);
--      minutos = segundos sumados redondeados hacia arriba.
--    * reservas_agente: origen 'agente' creadas en el mes, sin las canceladas
--      que otra sustituye (un cambio no cuenta dos veces) ni las sin confirmar.
--    * recados: pendientes de tipo recado creados en el mes.
--    security invoker: quien llama solo cuenta lo de sus locales.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_resumen_mes(p_local uuid, p_mes date)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with m as (
    select (pg_catalog.date_trunc('month', p_mes::timestamp) at time zone 'Europe/Madrid') as ini,
           ((pg_catalog.date_trunc('month', p_mes::timestamp) + interval '1 month') at time zone 'Europe/Madrid') as fin
  )
  select pg_catalog.jsonb_build_object(
    'llamadas', (select count(*)::int
                   from public.tobook_llamadas l
                  where l.local_id = p_local
                    and l.tipo = 'phone_call'
                    and coalesce(l.inicio, l.creado_en) >= m.ini
                    and coalesce(l.inicio, l.creado_en) <  m.fin),
    'minutos', (select coalesce(ceil(sum(l.duracion_s) / 60.0), 0)::int
                  from public.tobook_llamadas l
                 where l.local_id = p_local
                   and l.tipo = 'phone_call'
                   and coalesce(l.inicio, l.creado_en) >= m.ini
                   and coalesce(l.inicio, l.creado_en) <  m.fin),
    'reservas_agente', (select count(*)::int
                          from public.tobook_reservas r
                         where r.local_id = p_local
                           and r.origen = 'agente'
                           and r.estado in ('confirmada', 'cancelada')
                           and r.creado_en >= m.ini
                           and r.creado_en <  m.fin
                           and not (r.estado = 'cancelada'
                                    and exists (select 1 from public.tobook_reservas s
                                                 where s.sustituye_a = r.id))),
    'recados', (select count(*)::int
                  from public.tobook_pendientes p
                 where p.local_id = p_local
                   and p.tipo = 'recado'
                   and p.creado_en >= m.ini
                   and p.creado_en <  m.fin))
  from m
$$;


-- -----------------------------------------------------------------------------
-- 7. Buscar reservas de un local
--    * Por nombre: sin distinguir mayúsculas ni acentos («jose» encuentra «José»).
--      Los comodines de LIKE del texto (% y _) se buscan tal cual.
--    * Por teléfono: se quitan del texto los caracteres que no son cifras y, si
--      quedan 3 o más, se buscan dentro del teléfono guardado.
--    NO llama a tobook_normalizar_telefono (el usuario con sesión no puede
--    ejecutarla, y así sigue). unaccent con su diccionario nombrado con esquema
--    (con search_path vacío la forma de un argumento no lo encontraría).
--    Las más recientes primero; como mucho p_limite (1 a 200).
-- -----------------------------------------------------------------------------
create or replace function public.tobook_buscar_reservas(p_local uuid, p_texto text, p_limite int default 50)
returns setof public.tobook_reservas
language sql
stable
security invoker
set search_path = ''
as $$
  select r.*
    from public.tobook_reservas r,
         (select pg_catalog.btrim(coalesce(p_texto, '')) as t,
                 pg_catalog.regexp_replace(coalesce(p_texto, ''), '[^0-9]', '', 'g') as cifras) q
   where r.local_id = p_local
     and q.t <> ''
     and (pg_catalog.lower(extensions.unaccent('extensions.unaccent'::regdictionary, r.nombre))
            like '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
                          pg_catalog.lower(extensions.unaccent('extensions.unaccent'::regdictionary, q.t)),
                          '\', '\\'), '%', '\%'), '_', '\_') || '%'
          or (pg_catalog.length(q.cifras) >= 3
              and r.telefono like '%' || q.cifras || '%'))
   order by r.fecha desc, r.hora desc, r.creado_en desc
   limit least(greatest(coalesce(p_limite, 50), 1), 200)
$$;


-- -----------------------------------------------------------------------------
-- 8. Reactivar: devolver una reserva cancelada a confirmada si cabe
--    Mismo bloqueo que tobook_reservar (la fila del local, como mucho 2 s).
--    Devuelve:
--      {ok:true, reserva_id}                 (también si ya estaba confirmada)
--      {ok:false, motivo:'no_encontrada'}    no existe, es de otro local o no es una reserva
--      {ok:false, motivo:'cambiada'}         otra reserva la sustituye (se cambió)
--      {ok:false, motivo:'sin_aforo', ocupados, aforo}
--      {ok:false, motivo:'local_desconocido'} el local no existe o no está activo
--    Con p_forzar (el personal que conoce su sala) no se mira el aforo.
--    Si otra confirmada ya usa su call_id (el cliente canceló y volvió a reservar
--    en la misma llamada), vuelve con call_id nulo: no se pierde la reserva, sí su
--    enlace con la llamada (el índice único de call_id lo exige).
--    Solo service_role (el servidor de voz comprueba día, hora y permisos).
-- -----------------------------------------------------------------------------
create or replace function public.tobook_reactivar(
  p_local   uuid,
  p_reserva uuid,
  p_aforo   int,
  p_desde   time,
  p_hasta   time,
  p_forzar  boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_res     public.tobook_reservas%rowtype;
  v_ocupado int;
  v_call_id text;
begin
  if p_local is null or p_reserva is null
     or p_aforo is null or p_aforo <= 0
     or p_desde is null or p_hasta is null or p_desde >= p_hasta then
    raise exception 'tobook_reactivar: datos no válidos' using errcode = '22023';
  end if;

  -- 1) Mismo bloqueo que tobook_reservar: serializa todo lo que escribe en el local.
  perform 1
    from public.tobook_locales l
   where l.id = p_local and l.activo
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  select r.* into v_res
    from public.tobook_reservas r
   where r.id = p_reserva
     and r.local_id = p_local
     for update;
  if v_res.id is null or v_res.estado not in ('confirmada', 'cancelada') then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada');
  end if;

  if exists (select 1 from public.tobook_reservas s where s.sustituye_a = v_res.id) then
    return jsonb_build_object('ok', false, 'motivo', 'cambiada');
  end if;

  -- Ya confirmada (doble toque): nada que hacer.
  if v_res.estado = 'confirmada' then
    return jsonb_build_object('ok', true, 'reserva_id', v_res.id);
  end if;

  if v_res.hora < p_desde or v_res.hora >= p_hasta then
    raise exception 'tobook_reactivar: la reserva no es de ese turno' using errcode = '22023';
  end if;

  -- 2) Aforo del turno [desde, hasta): solo cuentan las confirmadas.
  select coalesce(sum(r.comensales), 0)::int into v_ocupado
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.fecha    = v_res.fecha
     and r.estado   = 'confirmada'
     and r.hora    >= p_desde
     and r.hora     < p_hasta;

  if not coalesce(p_forzar, false) and v_ocupado + v_res.comensales > p_aforo then
    return jsonb_build_object('ok', false, 'motivo', 'sin_aforo', 'ocupados', v_ocupado, 'aforo', p_aforo);
  end if;

  -- 3) call_id: si otra confirmada ya lo usa, esta vuelve sin él.
  v_call_id := v_res.call_id;
  if v_call_id is not null
     and exists (select 1 from public.tobook_reservas r
                  where r.call_id = v_call_id and r.estado = 'confirmada' and r.id <> v_res.id) then
    v_call_id := null;
  end if;

  update public.tobook_reservas r
     set estado = 'confirmada',
         cancelada_en = null,
         call_id = v_call_id
   where r.id = v_res.id;

  return jsonb_build_object('ok', true, 'reserva_id', v_res.id);
end;
$$;


-- -----------------------------------------------------------------------------
-- 9. Aviso en vivo (Realtime, Broadcast desde la base)
--    Cada cambio en reservas, pendientes, llamadas o bloqueos manda un mensaje
--    al canal privado «local:<id>» con solo { tabla, op }: por el canal no viaja
--    ningún dato de cliente; el panel, al recibirlo, relee con su sesión.
--    El envío va dentro de un bloque que captura CUALQUIER error y sigue: si el
--    tiempo real falla (o ese día no hay partición en realtime.messages), la
--    escritura se guarda igual (riesgo 4 del plan).
--    Sin local_id (una llamada de un número que no es de nadie) no avisa.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_avisar_cambio()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locales uuid[] := '{}';
  v_local   uuid;
begin
  -- Un cambio que mueve la fila de local avisa a los dos.
  if TG_OP = 'DELETE' then
    v_locales := array[OLD.local_id];
  elsif TG_OP = 'INSERT' then
    v_locales := array[NEW.local_id];
  elsif OLD.local_id is distinct from NEW.local_id then
    v_locales := array[NEW.local_id, OLD.local_id];
  else
    v_locales := array[NEW.local_id];
  end if;

  foreach v_local in array v_locales loop
    if v_local is not null then
      begin
        perform realtime.send(
          pg_catalog.jsonb_build_object('tabla', TG_TABLE_NAME, 'op', TG_OP),
          'cambio',
          'local:' || v_local::text,
          true);
      exception when others then
        -- El aviso nunca tumba la escritura.
        null;
      end;
    end if;
  end loop;

  return null;
end;
$$;

create or replace trigger tobook_reservas_avisar
  after insert or update or delete on public.tobook_reservas
  for each row execute function public.tobook_avisar_cambio();
create or replace trigger tobook_pendientes_avisar
  after insert or update or delete on public.tobook_pendientes
  for each row execute function public.tobook_avisar_cambio();
create or replace trigger tobook_llamadas_avisar
  after insert or update or delete on public.tobook_llamadas
  for each row execute function public.tobook_avisar_cambio();
create or replace trigger tobook_bloqueos_avisar
  after insert or update or delete on public.tobook_bloqueos
  for each row execute function public.tobook_avisar_cambio();

-- Quién puede escuchar: solo authenticated, solo Broadcast y solo los temas
-- «local:<id>» de sus locales.
drop policy if exists tobook_escuchar_sus_locales on realtime.messages;
create policy tobook_escuchar_sus_locales
  on realtime.messages
  for select
  to authenticated
  using (
    realtime.messages.extension in ('broadcast')
    and exists (
      select 1
        from public.tobook_locales_de_usuario() as l (id)
       where 'local:' || l.id::text = (select realtime.topic())
    )
  );


-- -----------------------------------------------------------------------------
-- 10. Seguridad por filas y permisos
-- -----------------------------------------------------------------------------
alter table public.tobook_bloqueos        enable row level security;
alter table public.tobook_contactos_notas enable row level security;

drop policy if exists tobook_bloqueos_leer_los_suyos on public.tobook_bloqueos;
create policy tobook_bloqueos_leer_los_suyos
  on public.tobook_bloqueos
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

drop policy if exists tobook_contactos_notas_leer_las_suyas on public.tobook_contactos_notas;
create policy tobook_contactos_notas_leer_las_suyas
  on public.tobook_contactos_notas
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

revoke all on table public.tobook_bloqueos        from public, anon, authenticated;
revoke all on table public.tobook_contactos_notas from public, anon, authenticated;
revoke all on table public.tobook_contactos       from public, anon, authenticated;

grant select, insert, update, delete on table public.tobook_bloqueos        to service_role;
grant select, insert, update, delete on table public.tobook_contactos_notas to service_role;
grant select on table public.tobook_contactos to service_role;

grant select on table public.tobook_bloqueos        to authenticated;
grant select on table public.tobook_contactos_notas to authenticated;
grant select on table public.tobook_contactos       to authenticated;

-- La columna nueva de miembros no cambia nada: authenticated sigue solo con select.
revoke insert, update, delete, truncate on table public.tobook_miembros from public, anon, authenticated;

revoke execute on function public.tobook_resumen_mes(uuid, date) from public, anon, authenticated;
revoke execute on function public.tobook_buscar_reservas(uuid, text, int) from public, anon, authenticated;
revoke execute on function public.tobook_reactivar(uuid, uuid, int, time, time, boolean) from public, anon, authenticated;
revoke execute on function public.tobook_avisar_cambio() from public, anon, authenticated;

grant execute on function public.tobook_resumen_mes(uuid, date) to authenticated, service_role;
grant execute on function public.tobook_buscar_reservas(uuid, text, int) to authenticated, service_role;
grant execute on function public.tobook_reactivar(uuid, uuid, int, time, time, boolean) to service_role;

-- Si el proyecto tiene la función de Supabase que activa RLS sola, nadie de fuera la ejecuta.
do $$
begin
  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end
$$;


-- -----------------------------------------------------------------------------
-- 11. Autocomprobación: si algo quedó de más, el fichero falla y la transacción
--     entera se deshace (no se aplica nada).
-- -----------------------------------------------------------------------------
do $$
declare
  t   record;
  f   record;
  p   text;
  rol text;
begin
  -- Tablas tobook_*: RLS activada, anon sin nada, authenticated solo lectura.
  for t in
    select c.oid, c.relname, c.relkind, c.relrowsecurity, c.reloptions
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relname like 'tobook\_%'
       and c.relkind in ('r', 'p', 'v', 'm')
  loop
    foreach p in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
      if pg_catalog.has_table_privilege('anon', t.oid, p) then
        raise exception 'anon tiene % en %', p, t.relname;
      end if;
    end loop;
    foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
      if pg_catalog.has_table_privilege('authenticated', t.oid, p) then
        raise exception 'authenticated tiene % en %', p, t.relname;
      end if;
    end loop;
    if t.relkind in ('r', 'p') and not t.relrowsecurity then
      raise exception 'RLS sin activar en %', t.relname;
    end if;
    if t.relkind = 'v'
       and not coalesce(t.reloptions && array['security_invoker=true', 'security_invoker=on',
                                              'security_invoker=1']::text[], false) then
      raise exception 'la vista % no tiene security_invoker', t.relname;
    end if;
  end loop;

  foreach p in array array['tobook_bloqueos', 'tobook_contactos_notas', 'tobook_contactos'] loop
    if not pg_catalog.has_table_privilege('authenticated', 'public.' || p, 'select') then
      raise exception 'authenticated no puede leer %', p;
    end if;
  end loop;

  -- Funciones tobook_*: anon ninguna; authenticated solo las de lectura del panel.
  for f in
    select p2.oid, p2.oid::regprocedure::text as firma, p2.proname
      from pg_catalog.pg_proc p2
      join pg_catalog.pg_namespace n on n.oid = p2.pronamespace
     where n.nspname = 'public'
       and p2.proname like 'tobook\_%'
  loop
    if pg_catalog.has_function_privilege('anon', f.oid, 'execute') then
      raise exception 'anon puede ejecutar %', f.firma;
    end if;
    if pg_catalog.has_function_privilege('authenticated', f.oid, 'execute')
       <> (f.proname in ('tobook_locales_de_usuario', 'tobook_resumen_mes', 'tobook_buscar_reservas')) then
      raise exception 'permiso de ejecución de authenticated inesperado en %', f.firma;
    end if;
  end loop;

  if not pg_catalog.has_function_privilege('service_role',
       'public.tobook_reactivar(uuid, uuid, int, time, time, boolean)', 'execute') then
    raise exception 'service_role no puede ejecutar tobook_reactivar';
  end if;

  if pg_catalog.to_regprocedure('public.rls_auto_enable()') is not null then
    foreach rol in array array['anon', 'authenticated'] loop
      if pg_catalog.has_function_privilege(rol, 'public.rls_auto_enable()', 'execute') then
        raise exception '% puede ejecutar public.rls_auto_enable()', rol;
      end if;
    end loop;
  end if;

  if not exists (select 1 from pg_catalog.pg_policies
                  where schemaname = 'realtime' and tablename = 'messages'
                    and policyname = 'tobook_escuchar_sus_locales') then
    raise exception 'falta la política de realtime.messages';
  end if;
end
$$;

-- PostgREST recarga el esquema al confirmar (tablas, vista y funciones nuevas).
notify pgrst, 'reload schema';

commit;
