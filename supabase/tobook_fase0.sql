-- =============================================================================
-- tobook · fase 0 · tablas de reglas y reservas + funciones del agente
-- Proyecto Supabase: «tobook» (ref dttafgkugrfszmkoafbb). Postgres 17.
--
-- Se aplica entero de una vez (SQL Editor o psql). Es idempotente: se puede
-- volver a lanzar sin romper nada (create ... if not exists / create or replace).
--
-- Seguridad: RLS activada SIN políticas y sin permisos para anon/authenticated.
-- Solo entra el servidor de Railway con la clave secreta (rol service_role).
--
-- Reglas que no se negocian:
--   * la comprobación de aforo y el guardado van en UNA sola operación
--     (tobook_reservar bloquea la fila del local: dos llamadas a la vez por la
--     última mesa → solo entra una);
--   * el teléfono se guarda normalizado (español: 9 dígitos, sin +34 / 0034;
--     extranjero: '+' y dígitos, para que nunca coincida con uno español);
--   * una misma llamada (call_id) no crea dos reservas confirmadas, y la
--     repetición solo cuenta como «ya hecha» si es la MISMA reserva (local,
--     fecha, hora y comensales); si no, ok:false 'ya_reservado_en_llamada';
--   * nada espera sin límite: tobook_reservar lleva lock_timeout = 2s, por
--     debajo del tiempo de corte del servidor (fetch);
--   * cambiar una reserva es UNA operación (tobook_cambiar): o entra la nueva y
--     se anula la vieja, o no cambia nada (nunca «cancelar y volver a reservar»);
--   * por teléfono solo se cancela/cambia con el teléfono DE CONFIANZA (el
--     número desde el que llama, from_number): lo decide el servidor y aquí solo
--     llega ese o NULL (entonces, solo lo de la propia llamada, call_id).
--   * Orden de bloqueo de TODAS las funciones que escriben: primero la fila del
--     local (for update), después las reservas. Así no hay interbloqueos.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Normalizar teléfono
--    '+34 600 11 22 33' → '600112233'; '0034600112233' → '600112233';
--    '34600112233' (11 dígitos) → '600112233'.
--    Extranjeros: SIEMPRE con '+' delante: '+44 20 7946 0958' → '+442079460958',
--    '0044 20…' → lo mismo, '+687 75 12 34' (Nueva Caledonia) → '+687751234'.
--    Así un extranjero nunca es igual a un español ('687751234' es un móvil
--    español; antes los dos daban lo mismo y uno veía las reservas del otro).
--    Devuelve NULL si no queda ningún dígito.
--    (La misma regla vive en servidor/lib/telefono.js; aquí se repite para que
--    la base nunca guarde ni compare un teléfono sin normalizar.)
--    CONTRATO COMPARTIDO con telefono.js: tests/cierre.test.js lee los casos
--    del bloque «autocomprobación» de más abajo y comprueba que telefono.js da
--    lo mismo; el bloque comprueba aquí la función al aplicar el fichero. Las dos
--    reglas quedan atadas a la MISMA lista: si cambia una, cambian las dos.
--    Regla: s = solo dígitos y '+'; d = solo dígitos. Internacional si s
--    empieza por '+' o d por '00' (ese '00' se quita). Internacional y '34…' →
--    sin el 34; internacional de otro país → '+' || d. Sin prefijo: '34' + 9
--    dígitos → los 9; si no, d tal cual.
--    Un teléfono válido para guardar: 9 dígitos (español) o '+' y 6 a 15 dígitos
--    (la validación fina —9 cifras que empiezan por 6-9 si es español— la hace
--    el servidor antes de llamar).
-- -----------------------------------------------------------------------------
create or replace function public.tobook_normalizar_telefono(p_telefono text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
           when d = '' then null
           when intl and d like '34%' then nullif(substr(d, 3), '')
           when intl then '+' || d
           when d like '34%' and length(d) = 11 then substr(d, 3)
           else d
         end
  from (
    -- Ningún número español empieza por 0: un '00' delante es el prefijo internacional.
    select (s like '+%' or t1.digitos like '00%') as intl,
           case when t1.digitos like '00%' then substr(t1.digitos, 3) else t1.digitos end as d
    from (
      select t0.s, pg_catalog.regexp_replace(t0.s, '[^0-9]', '', 'g') as digitos
      from (select pg_catalog.regexp_replace(coalesce(p_telefono, ''), '[^0-9+]', '', 'g') as s) as t0
    ) as t1
  ) as t
$$;

-- Autocomprobación del contrato de teléfono: si alguien cambia la regla, el
-- fichero falla al aplicarse (y hay que cambiar telefono.js a la vez; la prueba
-- tests/cierre.test.js lee ESTA lista y la pasa por telefono.js).
do $$
declare
  c record;
begin
  for c in
    select * from (values
      ('+34 600 11 22 33', '600112233'),
      ('0034600112233',    '600112233'),
      ('34600112233',      '600112233'),
      ('600112233',        '600112233'),
      ('(+34) 961 23 45 67', '961234567'),
      ('+34 611 22 33 4',  '61122334'),
      ('+44 20 7946 0958', '+442079460958'),
      ('0044 20 7946 0958', '+442079460958'),
      ('+687751234',       '+687751234'),
      ('00687751234',      '+687751234'),
      ('+676 12345',       '+67612345'),
      ('+266696687',       '+266696687'),
      ('44 20 7946 0958',  '442079460958'),
      ('+34',              null),
      ('',                 null)
    ) as v(entrada, esperado)
  loop
    if public.tobook_normalizar_telefono(c.entrada) is distinct from c.esperado then
      raise exception 'tobook_normalizar_telefono(%) = %, se esperaba %',
        c.entrada, public.tobook_normalizar_telefono(c.entrada), c.esperado;
    end if;
  end loop;
end
$$;


-- -----------------------------------------------------------------------------
-- 1b. Validar turnos (lo usa el check de tobook_locales)
--     Cada turno: {"dias":[1..7] no vacía, "desde":"HH:MM", "hasta":"HH:MM",
--     "aforo": entero > 0}, con desde < hasta (NO cruza medianoche: una cena
--     hasta las 00:30 se da de alta hasta "23:59" o se parte en dos turnos),
--     y dos turnos que comparten día no se solapan (si no, el aforo de una
--     hora sería ambiguo). Devuelve false ante cualquier cosa rara.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_turnos_validos(p_turnos jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_typeof(p_turnos) = 'array', false)
     and not exists (
       -- algún turno mal formado
       select 1
         from pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(p_turnos) = 'array' then p_turnos else '[]'::jsonb end) as t(x)
        where not coalesce(
                case
                  when pg_catalog.jsonb_typeof(x) = 'object'
                   and pg_catalog.jsonb_typeof(x -> 'dias') = 'array'
                   and pg_catalog.jsonb_typeof(x -> 'aforo') = 'number'
                  then pg_catalog.jsonb_array_length(x -> 'dias') > 0
                   and not exists (
                         select 1 from pg_catalog.jsonb_array_elements(x -> 'dias') as d(v)
                          where pg_catalog.jsonb_typeof(v) <> 'number' or v::text !~ '^[1-7]$')
                   and coalesce(x ->> 'desde', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                   and coalesce(x ->> 'hasta', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                   and (x ->> 'desde') < (x ->> 'hasta')        -- HH:MM de ancho fijo: orden de texto = orden horario
                   and (x ->> 'aforo') ~ '^[1-9][0-9]{0,5}$'
                  else false
                end,
                false)
     )
     and not exists (
       -- dos turnos del mismo día que se solapan
       select 1
         from pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(p_turnos) = 'array' then p_turnos else '[]'::jsonb end)
                with ordinality as a(x, i)
         join pg_catalog.jsonb_array_elements(
                case when pg_catalog.jsonb_typeof(p_turnos) = 'array' then p_turnos else '[]'::jsonb end)
                with ordinality as b(x, j) on a.i < b.j
        where pg_catalog.jsonb_typeof(a.x -> 'dias') = 'array'
          and pg_catalog.jsonb_typeof(b.x -> 'dias') = 'array'
          and exists (select 1
                        from pg_catalog.jsonb_array_elements(a.x -> 'dias') as da(v)
                        join pg_catalog.jsonb_array_elements(b.x -> 'dias') as db(v) on da.v = db.v)
          and (a.x ->> 'desde') < (b.x ->> 'hasta')
          and (b.x ->> 'desde') < (a.x ->> 'hasta')
     )
$$;


-- -----------------------------------------------------------------------------
-- 2. Tablas
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_locales (
  id                      uuid        primary key default gen_random_uuid(),
  nombre                  text        not null,
  numero_agente           text,                       -- número de teléfono del agente (E.164)
  retell_agent_id         text        unique,         -- así se identifica el local en cada llamada
  telefono_aviso          text,                       -- móvil del restaurante para el SMS (E.164)
  email_aviso             text,
  -- turnos: [{ "dias":[1..7], "desde":"13:00", "hasta":"16:00", "aforo":40 }], 1 = lunes.
  -- Cada turno es semiabierto [desde, hasta) y no cruza medianoche.
  turnos                  jsonb       not null default '[]'::jsonb,
  dias_cerrados           date[]      not null default '{}',
  grupo_max               int         not null,
  antelacion_min_minutos  int         not null default 60,
  direccion               text,                       -- la dice el guion
  extras                  text,                       -- información extra para el guion (terraza, alérgenos...)
  horario_hablado         text,                       -- horario tal como lo dice el agente
  activo                  boolean     not null default true,
  creado_en               timestamptz not null default now(),
  constraint tobook_locales_grupo_max_pos     check (grupo_max > 0),
  constraint tobook_locales_antelacion_no_neg check (antelacion_min_minutos >= 0)
);

-- Check de turnos con drop/add para que se aplique también si la tabla ya
-- existía (create table if not exists no toca una tabla existente).
alter table public.tobook_locales drop constraint if exists tobook_locales_turnos_es_lista;
alter table public.tobook_locales drop constraint if exists tobook_locales_turnos_validos;
alter table public.tobook_locales
  add constraint tobook_locales_turnos_validos check (public.tobook_turnos_validos(turnos));

-- Un local ACTIVO tiene que tener a quién avisar (móvil o correo): en la fase 0
-- no hay panel y el restaurante solo se entera de las reservas por SMS/correo.
-- (El servidor además comprueba que sirvan: móvil español 6xx/7xx o E.164
-- extranjero, correo con @; si no, no reserva y avisa a la guardia.)
alter table public.tobook_locales drop constraint if exists tobook_locales_activo_con_aviso;
alter table public.tobook_locales
  add constraint tobook_locales_activo_con_aviso check (
    not activo
    or coalesce(btrim(telefono_aviso), '') <> ''
    or coalesce(btrim(email_aviso), '') <> '');

create table if not exists public.tobook_reservas (
  id            uuid        primary key default gen_random_uuid(),
  local_id      uuid        not null references public.tobook_locales (id) on delete restrict,
  fecha         date        not null,
  hora          time        not null,
  comensales    int         not null,
  nombre        text        not null,
  telefono      text        not null,                 -- normalizado: '600112233' (España) o '+44…' (extranjero)
  notas         text,
  -- 'sin_confirmar' = registro de lo que pidió un cliente cuando algo falló
  -- (el servidor puede guardarlo para el restaurante). NUNCA cuenta como
  -- reserva: ni para el aforo, ni para la idempotencia, ni para el índice.
  estado        text        not null default 'confirmada',
  call_id       text,                                 -- sin unique de columna: ver índice parcial
  creado_en     timestamptz not null default now(),
  cancelada_en  timestamptz,
  constraint tobook_reservas_estado_valido   check (estado in ('confirmada', 'cancelada', 'sin_confirmar')),
  constraint tobook_reservas_comensales_pos  check (comensales > 0),
  constraint tobook_reservas_telefono_digitos check (telefono ~ '^(\+[0-9]{6,15}|[0-9]{6,15})$')
);

-- El check de formato con drop/add para que se aplique también si la tabla ya existía
-- (antes solo admitía dígitos: se quita ANTES de pasar los extranjeros a '+…').
alter table public.tobook_reservas drop constraint if exists tobook_reservas_telefono_digitos;

-- Teléfonos extranjeros guardados con la regla antigua (sin '+'): se les pone el
-- '+' para que sigan coincidiendo con el from_number de quien llama. Solo los que
-- no pueden ser españoles (el servidor solo guardaba sin prefijo los de 9 cifras
-- 6-9); idempotente (los ya pasados empiezan por '+'). Un extranjero de 9 cifras
-- que empiece por 6-9 (+687…) no se distingue de uno español y se queda como está
-- (se compararía como español): antes de abrir a clientes reales, revisar a mano
-- que no hay reservas así (en la fase 0 no las hay: este cambio va antes del piloto).
update public.tobook_reservas
   set telefono = '+' || telefono
 where telefono ~ '^[0-9]{6,15}$'
   and telefono !~ '^[6-9][0-9]{8}$';

alter table public.tobook_reservas
  add constraint tobook_reservas_telefono_digitos check (telefono ~ '^(\+[0-9]{6,15}|[0-9]{6,15})$');

-- Pseudo-números de «número oculto» (Twilio): los comparten todos los que ocultan su
-- número, no son de nadie. Misma lista que NUMEROS_OCULTOS en servidor/lib/telefono.js
-- (el servidor ya los rechaza; esto es la red de seguridad). Como ninguna reserva puede
-- llevarlos, cancelar/cambiar con uno de ellos no encuentra nada ajeno.
-- drop/add para que se aplique también si la tabla ya existía.
alter table public.tobook_reservas drop constraint if exists tobook_reservas_telefono_no_oculto;
alter table public.tobook_reservas
  add constraint tobook_reservas_telefono_no_oculto check (telefono not in
    ('266696687', '7378742833', '86282452253', '8686824825', '2562533', '8656696',
     '+266696687', '+7378742833', '+86282452253', '+8686824825', '+2562533', '+8656696'));

-- Una llamada = como mucho una reserva CONFIRMADA. Si el cliente cancela y
-- vuelve a reservar en la misma llamada, la cancelada no estorba; una fila
-- 'sin_confirmar' tampoco (no es una reserva).
-- (Sustituye al índice antiguo «viva», que contaba también 'sin_confirmar'.)
drop index if exists public.tobook_reservas_call_id_viva_uq;
create unique index if not exists tobook_reservas_call_id_confirmada_uq
  on public.tobook_reservas (call_id)
  where estado = 'confirmada' and call_id is not null;

-- Al cambiar una reserva (tobook_cambiar), la nueva apunta a la que sustituye
-- (que queda 'cancelada'). Sirve para la idempotencia (Retell reintenta) y para
-- que el restaurante vea de dónde viene.
alter table public.tobook_reservas
  add column if not exists sustituye_a uuid references public.tobook_reservas (id) on delete set null;

-- Suma de aforo por turno y búsqueda para cancelar.
create index if not exists tobook_reservas_local_fecha_estado_idx
  on public.tobook_reservas (local_id, fecha, estado);


-- -----------------------------------------------------------------------------
-- 3. tobook_reservar: comprobar aforo y guardar en una sola operación
--    Devuelve:
--      {ok:true,  reserva_id, existente:false, fecha, hora, comensales}
--            reserva nueva (hora 'HH:MI')
--      {ok:true,  reserva_id, existente:true,  fecha, hora, comensales}
--            repetición: esta llamada ya tenía EXACTAMENTE esta reserva
--            confirmada (mismo local, fecha, hora y comensales)
--      {ok:false, motivo:'ya_reservado_en_llamada', reserva:{id,fecha,hora,comensales}}
--            esta llamada ya tiene OTRA reserva confirmada. No se ha guardado
--            nada nuevo: el agente NO confirma; dice lo que ya hay y, si el
--            cliente quiere cambiarla, usa cambiar (tobook_cambiar, sección 4b).
--      {ok:false, motivo:'sin_aforo'}
--      {ok:false, motivo:'local_desconocido'}    no existe o no está activo
--    Datos imposibles (comensales <= 0, turno al revés, hora fuera del turno,
--    teléfono que no queda en 6-15 dígitos (con o sin '+'), nombre vacío) → excepción 22023
--    (PostgREST: HTTP 400). Fila del local bloqueada más de 2 s → excepción
--    55P03 lock_not_available. El servidor trata cualquier excepción como
--    error: NO confirma y manda aviso 'sin_confirmar'.
--    Tiempos (de menor a mayor): lock_timeout = 2s (esta función) <
--    statement_timeout = 3s (rol service_role, sección 7) < corte del fetch
--    en el servidor = 4 s (TIMEOUT_DB_MS en servidor/index.js). Así la base
--    responde «no» (y deshace) antes de que el servidor se rinda, también si
--    la consulta es lenta sin bloqueos. Si aun así el servidor corta antes,
--    trata la reserva como dudosa («mirar si quedó guardada») y nunca confirma.
-- -----------------------------------------------------------------------------

-- Auxiliar: ¿qué hacer si la llamada ya tiene reserva confirmada?
-- NULL = no tiene; si no, la respuesta final (repetición o conflicto).
create or replace function public.tobook_reserva_de_llamada(
  p_call_id    text,
  p_local      uuid,
  p_fecha      date,
  p_hora       time,
  p_comensales int
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select case
           when r.local_id = p_local and r.fecha = p_fecha
            and r.hora = p_hora and r.comensales = p_comensales
           then pg_catalog.jsonb_build_object(
                  'ok', true, 'reserva_id', r.id, 'existente', true,
                  'fecha', r.fecha, 'hora', pg_catalog.to_char(r.hora, 'HH24:MI'),
                  'comensales', r.comensales)
           else pg_catalog.jsonb_build_object(
                  'ok', false, 'motivo', 'ya_reservado_en_llamada',
                  'reserva', pg_catalog.jsonb_build_object(
                    'id', r.id, 'fecha', r.fecha,
                    'hora', pg_catalog.to_char(r.hora, 'HH24:MI'),
                    'comensales', r.comensales))
         end
    from public.tobook_reservas r
   where p_call_id is not null
     and r.call_id = p_call_id
     and r.estado  = 'confirmada'
   limit 1
$$;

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
  p_hasta      time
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
     or v_telefono is null or v_telefono !~ '^(\+[0-9]{6,15}|[0-9]{6,15})$'
     or coalesce(btrim(p_nombre), '') = '' then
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

  -- 3) Aforo del turno [desde, hasta): solo cuentan las confirmadas.
  select coalesce(sum(r.comensales), 0)::int into v_ocupado
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.fecha    = p_fecha
     and r.estado   = 'confirmada'
     and r.hora    >= p_desde
     and r.hora     < p_hasta;

  if v_ocupado + p_comensales > p_aforo then
    return jsonb_build_object('ok', false, 'motivo', 'sin_aforo');
  end if;

  -- 4) Guardar. Si el call_id ya tiene una confirmada (carrera residual: otra
  --    reserva del mismo call_id en otro local), no se inserta y se responde
  --    con la misma regla del paso 2.
  insert into public.tobook_reservas
    (local_id, fecha, hora, comensales, nombre, telefono, notas, estado, call_id)
  values
    (p_local, p_fecha, p_hora, p_comensales, btrim(p_nombre), v_telefono,
     nullif(btrim(p_notas), ''), 'confirmada', p_call_id)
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
-- 4. tobook_cancelar: cancela UNA reserva confirmada de ese local y fecha, de
--    la llamada en curso (call_id) O del teléfono de confianza, en una sola
--    operación. Devuelve
--      {ok:true, canceladas:1, reservas:[{id,fecha,hora,comensales,nombre,telefono}], opciones:[]}
--      {ok:true, canceladas:0, reservas:[], opciones:[...]}   no se ha tocado nada
--      {ok:false, motivo:'local_desconocido'}
--    Reglas:
--      * call_id: la reserva hecha en ESTA llamada se encuentra aunque se
--        guardara con otro teléfono (el dictado) y ahora se busque por el
--        número desde el que llama (cambiar de idea en la misma llamada);
--      * p_hora: si se da, solo cuenta la reserva de esa hora;
--      * NUNCA se cancela más de una a la vez: si hay varias candidatas (comida
--        y cena, sin decir hora) o la hora no coincide con ninguna, no se
--        cancela nada y se devuelven todas las de ese día en `opciones` para que
--        el agente pregunte cuál.
--    SEGURIDAD: p_telefono es SOLO el teléfono de confianza (el from_number de
--    la llamada). Si el cliente dicta otro número, el servidor pasa NULL y aquí
--    solo se busca por call_id: nunca se cancela ni se enseña (opciones) una
--    reserva ajena por dictar su teléfono. p_telefono NULL = solo por call_id.
--    Se normaliza con la misma regla que telefono.js (contrato de la sección 1).
--    Bloquea primero la fila del local (mismo orden que tobook_reservar y
--    tobook_cambiar) y después las reservas.
-- -----------------------------------------------------------------------------
-- La versión anterior (3 parámetros) cancelaba TODAS las del día: se quita para
-- que PostgREST no tenga dos funciones con el mismo nombre.
drop function if exists public.tobook_cancelar(uuid, date, text);

create or replace function public.tobook_cancelar(
  p_local    uuid,
  p_fecha    date,
  p_telefono text,
  p_hora     time default null,
  p_call_id  text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_telefono   text := public.tobook_normalizar_telefono(p_telefono);
  v_del_dia    uuid[];
  v_elegidas   uuid[];
  v_opciones   jsonb;
  v_lista      jsonb;
begin
  perform 1
    from public.tobook_locales l
   where l.id = p_local and l.activo
     for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  if p_fecha is null or (v_telefono is null and p_call_id is null) then
    return jsonb_build_object('ok', true, 'canceladas', 0, 'reservas', '[]'::jsonb, 'opciones', '[]'::jsonb);
  end if;

  -- Todas las confirmadas de ese día de este cliente (teléfono o llamada), bloqueadas
  -- para que nadie las toque mientras se decide.
  select coalesce(array_agg(r.id order by r.hora), '{}')
    into v_del_dia
    from (select r.id, r.hora
            from public.tobook_reservas r
           where r.local_id = p_local
             and r.fecha    = p_fecha
             and r.estado   = 'confirmada'
             and ((p_call_id is not null and r.call_id = p_call_id)
               or (v_telefono is not null and r.telefono = v_telefono))
             for update) as r;

  select coalesce(array_agg(r.id), '{}')
    into v_elegidas
    from public.tobook_reservas r
   where r.id = any (v_del_dia)
     and (p_hora is null or r.hora = p_hora);

  if pg_catalog.cardinality(v_elegidas) <> 1 then
    -- 0 (no coincide la hora) o varias (no ha dicho cuál): no se cancela nada.
    select coalesce(
             jsonb_agg(
               jsonb_build_object(
                 'id', r.id, 'fecha', r.fecha, 'hora', to_char(r.hora, 'HH24:MI'),
                 'comensales', r.comensales)
               order by r.hora),
             '[]'::jsonb)
      into v_opciones
      from public.tobook_reservas r
     where r.id = any (v_del_dia);
    return jsonb_build_object('ok', true, 'canceladas', 0, 'reservas', '[]'::jsonb, 'opciones', v_opciones);
  end if;

  with c as (
    update public.tobook_reservas r
       set estado = 'cancelada',
           cancelada_en = now()
     where r.id = any (v_elegidas)
       and r.estado = 'confirmada'
    returning r.id, r.fecha, r.hora, r.comensales, r.nombre, r.telefono
  )
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', c.id,
               'fecha', c.fecha,
               'hora', to_char(c.hora, 'HH24:MI'),
               'comensales', c.comensales,
               'nombre', c.nombre,
               'telefono', c.telefono)
             order by c.hora),
           '[]'::jsonb)
    into v_lista
    from c;

  return jsonb_build_object('ok', true, 'canceladas', jsonb_array_length(v_lista),
                            'reservas', v_lista, 'opciones', '[]'::jsonb);
end;
$$;


-- -----------------------------------------------------------------------------
-- 4b. tobook_cambiar: cambia UNA reserva confirmada en una sola transacción.
--    Busca la vieja como tobook_cancelar (de ESTA llamada o del teléfono de
--    confianza, en p_fecha_original; con p_hora_original, solo esa), cuenta el
--    aforo del turno NUEVO sin la vieja y, si cabe, anula la vieja e inserta la
--    nueva (mismo call_id, sustituye_a = la vieja). Si no cabe, no toca nada.
--    Nombre y teléfono de la nueva: los dados o, si vienen vacíos, los de la
--    vieja. p_telefono_nuevo = otro teléfono de contacto para la nueva. Notas:
--    las de la vieja SIEMPRE se conservan y la nota nueva se AÑADE (vieja ·
--    nueva, sin repetir): una alergia apuntada antes no se pierde al cambiar.
--    p_solo_sin_cambios (por defecto false): el servidor lo pone cuando las
--    reglas del local (antelación, horario…) no dejarían hacer un cambio, pero
--    el pedido puede ser la MISMA reserva con una nota o un contacto nuevos.
--    Entonces solo se actúa si la reserva ya es así (paso 4); si no, devuelve
--    {ok:false, motivo:'requiere_reglas'} sin tocar nada (y el turno p_aforo /
--    p_desde / p_hasta puede venir vacío).
--    Devuelve:
--      {ok:true, reserva_id, existente:false, fecha, hora, comensales, nombre,
--       telefono, notas, anterior:{id,fecha,hora,comensales}}       cambio hecho
--      {ok:true, ..., existente:true, ...}   reintento (Retell): la nueva ya
--            existe (confirmada, de esta llamada, con estos datos, sustituyendo
--            a la vieja ya anulada) o la reserva ya era así (sin_cambios:true).
--            No se toca nada, salvo notas y contacto: con sin_cambios y una nota
--            nueva, se añade a las de la reserva (notas_actualizadas:true, notas =
--            las de ahora); si ya estaba, notas_ya_estaban:true. Con un teléfono
--            nuevo (p_telefono_nuevo) o un nombre distinto, se guardan
--            (contacto_actualizado:true, contacto_anterior:{nombre,telefono}); si
--            el teléfono nuevo ya era el de la reserva, contacto_ya_estaba:true.
--      {ok:false, motivo:'no_encontrada', opciones}   (opciones: las de ese día
--            de esta llamada / teléfono de confianza, si la hora no coincide)
--      {ok:false, motivo:'varias', opciones}   varias ese día y sin hora: el
--            agente pregunta cuál
--      {ok:false, motivo:'sin_aforo', anterior}   la vieja SIGUE confirmada
--      {ok:false, motivo:'ya_reservado_en_llamada', reserva}   la vieja es de
--            otra llamada (se encontró por teléfono) y ESTA llamada ya tiene
--            otra confirmada: dos reservas por llamada no se soportan
--      {ok:false, motivo:'requiere_reglas'}   (solo con p_solo_sin_cambios)
--      {ok:false, motivo:'local_desconocido'}
--    Datos imposibles → excepción 22023 (como tobook_reservar).
--    ÍNDICE ÚNICO DE call_id (solo 'confirmada'): la vieja suele ser de esta
--    misma llamada; por eso se ANULA ANTES de insertar la nueva, dentro de la
--    misma transacción (el índice parcial se comprueba fila a fila: la vieja ya
--    no es 'confirmada' cuando entra la nueva). Si algo falla después, la
--    transacción entera se deshace y la vieja vuelve a estar confirmada. No se
--    relaja el índice: sigue garantizando «una confirmada por llamada».
--    Bloqueo: primero la fila del local (como tobook_reservar y
--    tobook_cancelar), después las reservas: sin interbloqueos entre ellas.
-- -----------------------------------------------------------------------------
-- La firma de 14 parámetros (sin p_solo_sin_cambios) se quita: si quedara, PostgREST
-- tendría dos funciones con el mismo nombre y la llamada sería ambigua.
drop function if exists public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time);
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
  p_solo_sin_cambios boolean default false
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
  if p_fecha_original is null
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

  if v_telefono is null and p_call_id is null then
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
  select coalesce(array_agg(x.id order by x.hora), '{}')
    into v_del_dia
    from (select r.id, r.hora
            from public.tobook_reservas r
           where r.local_id = p_local
             and r.fecha    = p_fecha_original
             and r.estado   = 'confirmada'
             and ((p_call_id is not null and r.call_id = p_call_id)
               or (v_telefono is not null and r.telefono = v_telefono))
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
  --    turno solo necesita 2 plazas más.
  select coalesce(sum(r.comensales), 0)::int into v_ocupado
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.fecha    = p_fecha
     and r.estado   = 'confirmada'
     and r.hora    >= p_desde
     and r.hora     < p_hasta
     and r.id      <> v_vieja.id;

  if v_ocupado + p_comensales > p_aforo then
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

  insert into public.tobook_reservas
    (local_id, fecha, hora, comensales, nombre, telefono, notas, estado, call_id, sustituye_a)
  values
    (p_local, p_fecha, p_hora, p_comensales, v_nombre, v_tel, v_notas, 'confirmada', p_call_id, v_vieja.id)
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
-- 5. tobook_ocupacion: comensales confirmados por fecha y hora, para calcular
--    en JS el hueco de cada turno y las alternativas. PostgREST lo devuelve
--    como lista: [{fecha:'2026-12-12', hora:'14:00:00', comensales:12}, ...]
-- -----------------------------------------------------------------------------
create or replace function public.tobook_ocupacion(
  p_local       uuid,
  p_fecha_desde date,
  p_fecha_hasta date
)
returns table (fecha date, hora time, comensales int)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.fecha, r.hora, sum(r.comensales)::int as comensales
    from public.tobook_reservas r
   where r.local_id = p_local
     and r.estado   = 'confirmada'
     and r.fecha between p_fecha_desde and p_fecha_hasta
   group by r.fecha, r.hora
   order by r.fecha, r.hora
$$;


-- -----------------------------------------------------------------------------
-- 6. Seguridad: RLS sin políticas y solo service_role
-- -----------------------------------------------------------------------------
alter table public.tobook_locales  enable row level security;
alter table public.tobook_reservas enable row level security;

revoke all on table public.tobook_locales  from public, anon, authenticated;
revoke all on table public.tobook_reservas from public, anon, authenticated;
grant select, insert, update, delete on table public.tobook_locales  to service_role;
grant select, insert, update, delete on table public.tobook_reservas to service_role;

revoke execute on function public.tobook_normalizar_telefono(text) from public, anon, authenticated;
revoke execute on function public.tobook_turnos_validos(jsonb) from public, anon, authenticated;
revoke execute on function public.tobook_reserva_de_llamada(text, uuid, date, time, int)
  from public, anon, authenticated;
revoke execute on function public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time)
  from public, anon, authenticated;
revoke execute on function public.tobook_cancelar(uuid, date, text, time, text) from public, anon, authenticated;
revoke execute on function public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean) from public, anon, authenticated;
revoke execute on function public.tobook_ocupacion(uuid, date, date) from public, anon, authenticated;

grant execute on function public.tobook_normalizar_telefono(text) to service_role;
grant execute on function public.tobook_turnos_validos(jsonb) to service_role;
grant execute on function public.tobook_reserva_de_llamada(text, uuid, date, time, int) to service_role;
grant execute on function public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time)
  to service_role;
grant execute on function public.tobook_cancelar(uuid, date, text, time, text) to service_role;
grant execute on function public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean) to service_role;
grant execute on function public.tobook_ocupacion(uuid, date, date) to service_role;


-- -----------------------------------------------------------------------------
-- 7. Tiempo máximo por consulta del servidor (rol service_role)
-- El servidor entra por PostgREST con la clave secreta (rol service_role), que
-- en Supabase no tiene statement_timeout propio (hereda 8 s de authenticator),
-- más que los 4 s a los que el servidor corta. Con 3 s, una consulta lenta se
-- cancela y deshace en la base (error de PostgREST CON código 57014: «seguro
-- que no se guardó») antes de que el servidor corte (que sería «puede haber
-- quedado guardada»). Un 5xx de la pasarela SIN código de Postgres también se
-- trata como «puede haber quedado guardada».
-- Este proyecto es solo de tobook: el cambio no afecta a otras aplicaciones.
-- (El SET de una función no sirve para esto: statement_timeout se arma al
-- empezar la sentencia, antes de entrar en la función.)
-- Doc: supabase.com/docs/guides/database/postgres/timeouts (nivel de rol).
-- -----------------------------------------------------------------------------
alter role service_role set statement_timeout = '3s';
notify pgrst, 'reload config';


-- =============================================================================
-- DATOS DE DEMO
-- Local «La Demo»: comida 13:00-16:00 y cena 20:00-23:30, de martes a domingo
-- (1 = lunes, cerrado), aforo 40 por turno, grupo máximo 10, antelación 60 min.
-- Un turno es [desde, hasta): «hasta» ya NO admite reservas (última reserva de
-- la comida 15:30, de la cena 23:00). Por eso horario_hablado dice las horas a
-- las que se puede reservar, no «hasta las once y media».
-- telefono_aviso, email_aviso y retell_agent_id se rellenan después: hasta
-- entonces queda INACTIVO (el check tobook_locales_activo_con_aviso no deja
-- activarlo sin destino de aviso). Al rellenarlos: update ... set activo = true.
-- Descomentar y lanzar una vez (no duplica si ya existe).
-- =============================================================================
-- insert into public.tobook_locales
--   (nombre, turnos, dias_cerrados, grupo_max, antelacion_min_minutos,
--    telefono_aviso, email_aviso, retell_agent_id, horario_hablado, activo)
-- select
--   'La Demo',
--   '[{"dias":[2,3,4,5,6,7],"desde":"13:00","hasta":"16:00","aforo":40},
--     {"dias":[2,3,4,5,6,7],"desde":"20:00","hasta":"23:30","aforo":40}]'::jsonb,
--   '{}',
--   10,
--   60,
--   null,
--   null,
--   null,
--   'De martes a domingo; para comer se reserva de una a tres y media y para cenar de ocho a once. Los lunes cerramos.',
--   false
-- where not exists (select 1 from public.tobook_locales where nombre = 'La Demo');


-- =============================================================================
-- PRUEBA DE CONCURRENCIA (plan, tarea 3, paso 6)
-- Dos reservas de 4 a la vez cuando solo quedan 4 plazas → una ok:true y otra
-- sin_aforo. OJO: el plan dice «38 ocupados sobre 40», pero con 38 ninguna de 4
-- cabe (38+4 = 42) y la prueba no demostraría nada; se usan 36 ocupados.
-- Necesita DOS sesiones de psql abiertas a la vez (el SQL Editor de
-- Supabase mete cada ejecución en su propia transacción y no sirve para esto).
-- tobook_reservar espera la fila del local como mucho 2 s (lock_timeout), así
-- que la prueba tiene dos variantes; las dos deben salir bien.
-- Fecha de prueba: martes 15-dic-2026, turno de comida 13:00-16:00.
-- =============================================================================
-- -- 0) Preparar: 36 comensales confirmados en el turno (quedan 4 plazas).
-- insert into public.tobook_reservas (local_id, fecha, hora, comensales, nombre, telefono, estado, call_id)
-- select l.id, date '2026-12-15', time '14:00', c, 'PRUEBA CONCURRENCIA', '600000000', 'confirmada', 'prueba-conc-base-' || n
--   from public.tobook_locales l,
--        (values (1, 10), (2, 10), (3, 10), (4, 6)) as v(n, c)
--  where l.nombre = 'La Demo';
--
-- -- 1) SESIÓN A:
-- begin;
-- select public.tobook_reservar(
--   (select id from public.tobook_locales where nombre = 'La Demo'),
--   date '2026-12-15', time '14:30', 4, 'PRUEBA CONCURRENCIA', '600000001', null,
--   'prueba-conc-A', 40, time '13:00', time '16:00');
-- -- → {"ok": true, ...}. NO hacer commit todavía.
--
-- -- 2) SESIÓN B (mientras A sigue abierta):
-- select public.tobook_reservar(
--   (select id from public.tobook_locales where nombre = 'La Demo'),
--   date '2026-12-15', time '14:30', 4, 'PRUEBA CONCURRENCIA', '600000002', null,
--   'prueba-conc-B', 40, time '13:00', time '16:00');
-- -- Variante «lenta» (A tarda > 2 s en hacer commit): a los 2 s B falla con
-- --   ERROR 55P03 lock_not_available → correcto: no guarda nada y el servidor
-- --   no confirmaría. Tras el commit de A (paso 3), repetir este select en B
-- --   → {"ok": false, "motivo": "sin_aforo"}.
-- -- Variante «rápida» (hacer el commit de A en menos de 2 s): B se queda
-- --   esperando y, al hacer commit A, devuelve {"ok": false, "motivo": "sin_aforo"}.
--
-- -- 3) SESIÓN A:
-- commit;
--
-- -- 4) Comprobar: debe salir 40 (36 + 4), nunca 44.
-- select sum(comensales) from public.tobook_reservas
--  where nombre = 'PRUEBA CONCURRENCIA' and estado = 'confirmada' and fecha = date '2026-12-15';
--
-- -- 5) Limpieza.
-- delete from public.tobook_reservas where nombre = 'PRUEBA CONCURRENCIA' and call_id like 'prueba-conc-%';
