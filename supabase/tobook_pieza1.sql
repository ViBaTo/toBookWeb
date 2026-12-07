-- =============================================================================
-- tobook · pieza 1 · cuentas, miembros, números, llamadas, pendientes y
-- seguridad por filas para el panel
-- Proyectos Supabase: primero «tobook-pruebas»; después «tobook» (ref
-- dttafgkugrfszmkoafbb) SOLO con el OK de Vicente. Postgres 17.
-- Plan: docs/superpowers/plans/2026-12-07-tobook-pieza-1-cimientos.md, tarea 2.
-- Diseño: docs/superpowers/specs/2026-12-07-tobook-producto-completo-design.md
-- (4.1, 4.2, 4.3, 4.11 y 5).
--
-- Va DESPUÉS de supabase/tobook_fase0.sql y se aplica entero de una vez (SQL
-- Editor o psql), en UNA transacción: o entra todo o nada.
--
-- Todo es ADITIVO: no se borra ni se renombra nada de lo que hay. Las columnas
-- viejas `extras` y `horario_hablado` de tobook_locales se conservan sin usar.
-- Es idempotente: se puede volver a lanzar (if not exists / create or replace /
-- drop policy if exists / drop constraint if exists + add).
--
-- Seguridad (lo que cambia respecto a la fase 0):
--   * RLS activada en TODAS las tablas tobook_*.
--   * `authenticated` (usuario del panel con sesión) solo puede LEER, y solo las
--     filas de los locales a los que llega (tobook_locales_de_usuario()). De
--     tobook_cuentas y tobook_miembros, solo las suyas.
--   * `authenticated` NO escribe en ninguna tabla: las escrituras van por el
--     servidor de Railway (la «puerta única», diseño 5), que entra con la clave
--     secreta (service_role) y aplica las reglas de reserva de aforo.js.
--   * `anon` (clave pública sin sesión) no tiene ningún permiso: no ve nada.
--   * Las funciones de reserva de la fase 0 siguen sin execute para anon y
--     authenticated (se vuelve a revocar aquí y se comprueba al final).
--   * Supabase da por defecto select/insert/update/delete a anon y authenticated
--     en las tablas nuevas de public, y execute a todos en las funciones nuevas
--     (doc «Securing your API → Default privileges», consultada el 7-dic-2026
--     con Context7). Por eso cada tabla y función nueva lleva su revoke
--     explícito. La autocomprobación del final falla si queda algún permiso de más.
--
-- NO cambia tobook_reservar ni tobook_cambiar: si el panel necesita guardar
-- `origen` y `creada_por` por ellas, lo decide la tarea 6 (con valor por
-- defecto, en un fichero aparte), para que las llamadas del agente no cambien.
-- =============================================================================

begin;


-- -----------------------------------------------------------------------------
-- 1. Cuentas: un restaurante o un grupo con varios locales (diseño 4.3)
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_cuentas (
  id         uuid        primary key default gen_random_uuid(),
  nombre     text        not null,
  creado_en  timestamptz not null default now(),
  constraint tobook_cuentas_nombre_no_vacio check (btrim(nombre) <> '')
);


-- -----------------------------------------------------------------------------
-- 2. tobook_locales: columnas nuevas
--    * cuenta_id: de qué cuenta es (nulo = todavía de nadie; nadie del panel lo ve).
--    * nombre_hablado: cómo se pronuncia («el Pato Mareao»); lo dice el agente.
--    * estado: en qué punto del alta está (diseño 4.4 y 4.11.3). El agente solo
--      toma recados si es 'impago' o 'baja' (o activo = false).
--    * extras_lista: lista CERRADA de lo que el agente puede contar (4.11.6).
--    * como_llegar: frase corta (≤ 300) para «cómo llegar o aparcar».
--    * programa_reservas, telefono_publico, operador: datos del alta (4.4).
--    retell_agent_id pasa a ser opcional (con el agente único ya no identifica
--    al local; se conserva por si se vuelve atrás).
-- -----------------------------------------------------------------------------
alter table public.tobook_locales
  add column if not exists cuenta_id         uuid references public.tobook_cuentas (id) on delete restrict,
  add column if not exists nombre_hablado    text,
  add column if not exists estado            text   not null default 'activo',
  add column if not exists extras_lista      text[] not null default '{}',
  add column if not exists como_llegar       text,
  add column if not exists programa_reservas text,
  add column if not exists telefono_publico  text,
  add column if not exists operador          text;

alter table public.tobook_locales alter column retell_agent_id drop not null;

alter table public.tobook_locales drop constraint if exists tobook_locales_estado_valido;
alter table public.tobook_locales
  add constraint tobook_locales_estado_valido check (
    estado in ('prueba', 'pendiente_numero', 'pendiente_desvio', 'activo', 'impago', 'baja'));

alter table public.tobook_locales drop constraint if exists tobook_locales_extras_lista_validos;
alter table public.tobook_locales
  add constraint tobook_locales_extras_lista_validos check (
    extras_lista <@ array['terraza', 'tronas', 'accesible', 'wifi', 'tarjeta', 'efectivo',
                          'bizum', 'aparcamiento']::text[]);

alter table public.tobook_locales drop constraint if exists tobook_locales_como_llegar_corto;
alter table public.tobook_locales
  add constraint tobook_locales_como_llegar_corto check (
    como_llegar is null or char_length(como_llegar) <= 300);

-- (id, cuenta_id) único: lo usa la clave ajena de tobook_miembros para que un
-- encargado solo pueda serlo de un local DE SU cuenta. Índice único (no
-- constraint) para que relanzar el fichero no tenga que borrarlo.
create unique index if not exists tobook_locales_id_cuenta_uq
  on public.tobook_locales (id, cuenta_id);
create index if not exists tobook_locales_cuenta_idx
  on public.tobook_locales (cuenta_id);


-- -----------------------------------------------------------------------------
-- 3. Miembros: quién entra al panel de qué cuenta y con qué papel
--    * dueno: todos los locales de la cuenta (local_id nulo).
--    * encargado: solo su local (local_id obligatorio y de la misma cuenta).
--    Único por (usuario, cuenta, local) contando el nulo como valor (un usuario
--    no puede ser dos veces dueño de la misma cuenta).
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_miembros (
  usuario_id  uuid        not null references auth.users (id) on delete cascade,
  cuenta_id   uuid        not null references public.tobook_cuentas (id) on delete cascade,
  papel       text        not null,
  local_id    uuid,
  creado_en   timestamptz not null default now(),
  constraint tobook_miembros_papel_valido check (papel in ('dueno', 'encargado')),
  constraint tobook_miembros_local_segun_papel check (
    (papel = 'dueno' and local_id is null)
    or (papel = 'encargado' and local_id is not null)),
  -- MATCH SIMPLE: con local_id nulo (dueño) no se comprueba; con local_id, el
  -- local tiene que ser de esa misma cuenta.
  constraint tobook_miembros_local_de_la_cuenta
    foreign key (local_id, cuenta_id) references public.tobook_locales (id, cuenta_id) on delete cascade,
  constraint tobook_miembros_uq unique nulls not distinct (usuario_id, cuenta_id, local_id)
);

create index if not exists tobook_miembros_usuario_idx on public.tobook_miembros (usuario_id);
create index if not exists tobook_miembros_local_idx   on public.tobook_miembros (local_id);


-- -----------------------------------------------------------------------------
-- 4. Números del agente (diseño 4.4: reserva de números 960)
--    Un número sin local_id está libre. Un local tiene como mucho un número.
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_numeros (
  e164        text        primary key,
  local_id    uuid        unique references public.tobook_locales (id) on delete set null,
  twilio_sid  text,
  notas       text,
  creado_en   timestamptz not null default now(),
  constraint tobook_numeros_e164_es check (e164 ~ '^\+34[0-9]{9}$')
);


-- -----------------------------------------------------------------------------
-- 5. Llamadas: una fila por llamada de Retell (call_id), la crean el aviso de
--    fin de llamada y las funciones (acciones). Tarea 5 del plan.
--    local_id puede ser nulo (número que no es de ningún local).
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_llamadas (
  call_id      text        primary key,
  local_id     uuid        references public.tobook_locales (id) on delete restrict,
  tipo         text,
  desde        text,
  a            text,
  inicio       timestamptz,
  fin          timestamptz,
  duracion_s   int,
  acciones     text[]      not null default '{}',
  resumen      text,
  sentimiento  text,
  transcripcion jsonb,
  audio_url    text,
  motivo_fin   text,
  creado_en    timestamptz not null default now(),
  constraint tobook_llamadas_tipo_valido check (tipo is null or tipo in ('phone_call', 'web_call')),
  constraint tobook_llamadas_duracion_no_neg check (duracion_s is null or duracion_s >= 0),
  constraint tobook_llamadas_acciones_validas check (
    acciones <@ array['reserva', 'cambio', 'cancelacion', 'recado', 'sin_confirmar']::text[])
);

create index if not exists tobook_llamadas_local_creado_idx
  on public.tobook_llamadas (local_id, creado_en desc);


-- -----------------------------------------------------------------------------
-- 6. Pendientes: recados, «sin confirmar» y respuestas de WhatsApp, hasta que
--    alguien del local los marca como atendidos (diseño 4.3).
--    call_id sin clave ajena: el pendiente puede llegar antes que la fila de la
--    llamada (el aviso de fin de llamada llega después).
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_pendientes (
  id            uuid        primary key default gen_random_uuid(),
  local_id      uuid        not null references public.tobook_locales (id) on delete restrict,
  tipo          text        not null,
  nombre        text,
  telefono      text,
  texto         text        not null,
  call_id       text,
  atendido_en   timestamptz,
  atendido_por  uuid        references auth.users (id) on delete set null,
  creado_en     timestamptz not null default now(),
  constraint tobook_pendientes_tipo_valido check (tipo in ('recado', 'sin_confirmar', 'whatsapp'))
);

create index if not exists tobook_pendientes_local_idx
  on public.tobook_pendientes (local_id, atendido_en, creado_en desc);


-- -----------------------------------------------------------------------------
-- 7. tobook_reservas: columnas nuevas (diseño 4.2)
--    * origen: de dónde vino (agente por teléfono, personal del panel, enlace
--      del cliente). Las de antes y las del agente: 'agente' (valor por defecto,
--      así tobook_reservar y tobook_cambiar no cambian).
--    * no_presentado: el personal marca «no se presentó».
--    * creada_por: usuario del panel que la apuntó (nulo si es del agente).
-- -----------------------------------------------------------------------------
alter table public.tobook_reservas
  add column if not exists origen        text    not null default 'agente',
  add column if not exists no_presentado boolean not null default false,
  add column if not exists creada_por    uuid    references auth.users (id) on delete set null;

alter table public.tobook_reservas drop constraint if exists tobook_reservas_origen_valido;
alter table public.tobook_reservas
  add constraint tobook_reservas_origen_valido check (origen in ('agente', 'personal', 'enlace'));


-- -----------------------------------------------------------------------------
-- 8. tobook_locales_de_usuario(): los locales a los que llega el usuario de la
--    sesión (auth.uid()): todos los de su cuenta si es dueño; el suyo si es
--    encargado. Sin sesión (anon) → ninguno.
--    security definer: lee tobook_miembros y tobook_locales sin pasar por sus
--    políticas (si no, las políticas que la usan se llamarían a sí mismas). Por
--    eso filtra SIEMPRE por auth.uid() dentro y solo la puede ejecutar
--    `authenticated` (doc de Supabase «Row Level Security» y «Database
--    functions → Security definer», consultada el 7-dic-2026 con Context7:
--    search_path vacío, nombres con esquema, execute solo a quien lo necesita,
--    y auth.uid() envuelto en select para que se calcule una vez).
-- -----------------------------------------------------------------------------
create or replace function public.tobook_locales_de_usuario()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct l.id
    from public.tobook_miembros m
    join public.tobook_locales l
      on l.cuenta_id = m.cuenta_id
   where m.usuario_id = (select auth.uid())
     and (m.papel = 'dueno'
          or (m.papel = 'encargado' and l.id = m.local_id))
$$;


-- -----------------------------------------------------------------------------
-- 9. Seguridad por filas
--    Solo políticas de SELECT y solo para `authenticated`. Sin políticas de
--    insert/update/delete y sin esos permisos: nadie del panel escribe directo.
--    La función va envuelta en (select …) para que se calcule una vez por
--    consulta y no por fila (doc de Supabase, «RLS performance»).
-- -----------------------------------------------------------------------------
alter table public.tobook_cuentas    enable row level security;
alter table public.tobook_miembros   enable row level security;
alter table public.tobook_locales    enable row level security;
alter table public.tobook_reservas   enable row level security;
alter table public.tobook_numeros    enable row level security;
alter table public.tobook_llamadas   enable row level security;
alter table public.tobook_pendientes enable row level security;

-- Cuentas: las suyas (en las que es miembro, con cualquier papel). La subconsulta
-- pasa por la política de tobook_miembros (solo sus filas): no hay bucle.
drop policy if exists tobook_cuentas_leer_las_suyas on public.tobook_cuentas;
create policy tobook_cuentas_leer_las_suyas
  on public.tobook_cuentas
  for select
  to authenticated
  using (id in (select m.cuenta_id
                  from public.tobook_miembros m
                 where m.usuario_id = (select auth.uid())));

-- Miembros: solo sus propias filas (la gestión de usuarios irá por el servidor).
drop policy if exists tobook_miembros_leer_las_suyas on public.tobook_miembros;
create policy tobook_miembros_leer_las_suyas
  on public.tobook_miembros
  for select
  to authenticated
  using (usuario_id = (select auth.uid()));

drop policy if exists tobook_locales_leer_los_suyos on public.tobook_locales;
create policy tobook_locales_leer_los_suyos
  on public.tobook_locales
  for select
  to authenticated
  using (id in (select public.tobook_locales_de_usuario()));

drop policy if exists tobook_reservas_leer_las_suyas on public.tobook_reservas;
create policy tobook_reservas_leer_las_suyas
  on public.tobook_reservas
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

-- Números: solo el de sus locales (los libres no los ve nadie del panel).
drop policy if exists tobook_numeros_leer_los_suyos on public.tobook_numeros;
create policy tobook_numeros_leer_los_suyos
  on public.tobook_numeros
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

-- Llamadas: las de sus locales (las de un número sin local no las ve nadie del panel).
drop policy if exists tobook_llamadas_leer_las_suyas on public.tobook_llamadas;
create policy tobook_llamadas_leer_las_suyas
  on public.tobook_llamadas
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

drop policy if exists tobook_pendientes_leer_los_suyos on public.tobook_pendientes;
create policy tobook_pendientes_leer_los_suyos
  on public.tobook_pendientes
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));


-- -----------------------------------------------------------------------------
-- 10. Permisos de tabla y de función
--     Primero se quita todo a public, anon y authenticated (también lo que
--     Supabase da por defecto a las tablas nuevas); después: service_role todo
--     (el servidor), authenticated solo select (filtrado por las políticas).
-- -----------------------------------------------------------------------------
revoke all on table public.tobook_cuentas    from public, anon, authenticated;
revoke all on table public.tobook_miembros   from public, anon, authenticated;
revoke all on table public.tobook_locales    from public, anon, authenticated;
revoke all on table public.tobook_reservas   from public, anon, authenticated;
revoke all on table public.tobook_numeros    from public, anon, authenticated;
revoke all on table public.tobook_llamadas   from public, anon, authenticated;
revoke all on table public.tobook_pendientes from public, anon, authenticated;

grant select, insert, update, delete on table public.tobook_cuentas    to service_role;
grant select, insert, update, delete on table public.tobook_miembros   to service_role;
grant select, insert, update, delete on table public.tobook_locales    to service_role;
grant select, insert, update, delete on table public.tobook_reservas   to service_role;
grant select, insert, update, delete on table public.tobook_numeros    to service_role;
grant select, insert, update, delete on table public.tobook_llamadas   to service_role;
grant select, insert, update, delete on table public.tobook_pendientes to service_role;

grant select on table public.tobook_cuentas    to authenticated;
grant select on table public.tobook_miembros   to authenticated;
grant select on table public.tobook_locales    to authenticated;
grant select on table public.tobook_reservas   to authenticated;
grant select on table public.tobook_numeros    to authenticated;
grant select on table public.tobook_llamadas   to authenticated;
grant select on table public.tobook_pendientes to authenticated;

-- La función de las políticas: solo authenticated (y service_role).
revoke execute on function public.tobook_locales_de_usuario() from public, anon, authenticated;
grant  execute on function public.tobook_locales_de_usuario() to authenticated, service_role;

-- Las funciones de la fase 0 siguen siendo solo del servidor (se repite el
-- revoke por si alguien lo hubiera tocado a mano; no cambia nada si ya estaba).
revoke execute on function public.tobook_normalizar_telefono(text) from public, anon, authenticated;
revoke execute on function public.tobook_turnos_validos(jsonb) from public, anon, authenticated;
revoke execute on function public.tobook_reserva_de_llamada(text, uuid, date, time, int)
  from public, anon, authenticated;
revoke execute on function public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time)
  from public, anon, authenticated;
revoke execute on function public.tobook_cancelar(uuid, date, text, time, text) from public, anon, authenticated;
revoke execute on function public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean)
  from public, anon, authenticated;
revoke execute on function public.tobook_ocupacion(uuid, date, date) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 11. Datos: la cuenta «Demo tobook» con los dos locales que hay
--     Se buscan por nombre (no se escriben ids). Si un local no existe (p. ej.
--     en «tobook-pruebas», donde la fase 0 no crea locales), no se hace nada.
--     extras_lista y como_llegar se rellenan SOLO si siguen vacíos: relanzar el
--     fichero no pisa lo que se cambie después desde el panel.
--     Mapeo explícito desde el texto libre de `extras` (lo que el agente decía):
--       * La Demo: «Tenemos terraza, pero no se puede garantizar mesa fuera. Hay
--         tronas. Parking público en la plaza de al lado.» (agente/guion-
--         restaurante.md) → terraza, tronas + como_llegar del parking.
--       * El Pato Mareao: datos del agente antiguo (agente/pruebas-demo.md, 7-dic):
--         terraza, wifi, pago con Bizum; parking en Blasco Ibáñez y autobuses 18
--         y 29 → terraza, wifi, bizum + como_llegar. (Su dirección, calle del
--         Serpis 36, ya va en `direccion`.)
--     ANTES de aplicarlo en «tobook» hay que mirar el `extras` real de los dos
--     (select nombre, extras from public.tobook_locales) por si difiere.
-- -----------------------------------------------------------------------------
insert into public.tobook_cuentas (nombre)
select 'Demo tobook'
 where not exists (select 1 from public.tobook_cuentas where nombre = 'Demo tobook');

update public.tobook_locales l
   set cuenta_id = c.id
  from (select id from public.tobook_cuentas where nombre = 'Demo tobook' order by creado_en limit 1) c
 where l.cuenta_id is null
   and (l.nombre = 'La Demo' or lower(btrim(l.nombre)) = 'el pato mareao');

update public.tobook_locales
   set nombre_hablado = 'La Demo'
 where nombre = 'La Demo'
   and nombre_hablado is null;

update public.tobook_locales
   set nombre_hablado = 'el Pato Mareao'
 where lower(btrim(nombre)) = 'el pato mareao'
   and nombre_hablado is null;

update public.tobook_locales
   set extras_lista = array['terraza', 'tronas']::text[],
       como_llegar  = coalesce(como_llegar, 'Parking público en la plaza de al lado.')
 where nombre = 'La Demo'
   and extras_lista = '{}';

update public.tobook_locales
   set extras_lista = array['terraza', 'wifi', 'bizum']::text[],
       como_llegar  = coalesce(como_llegar,
                               'Hay parking en la avenida Blasco Ibáñez y pasan los autobuses 18 y 29.')
 where lower(btrim(nombre)) = 'el pato mareao'
   and extras_lista = '{}';


-- -----------------------------------------------------------------------------
-- 12. Autocomprobación de permisos: si algo quedó de más, el fichero falla y la
--     transacción entera se deshace (no se aplica nada).
-- -----------------------------------------------------------------------------
do $$
declare
  t   text;
  f   text;
  rol text;
  p   text;
begin
  foreach t in array array['tobook_cuentas', 'tobook_miembros', 'tobook_locales', 'tobook_reservas',
                           'tobook_numeros', 'tobook_llamadas', 'tobook_pendientes'] loop
    if not (select c.relrowsecurity from pg_catalog.pg_class c
             where c.oid = ('public.' || t)::regclass) then
      raise exception 'RLS sin activar en %', t;
    end if;
    foreach p in array array['select', 'insert', 'update', 'delete', 'truncate'] loop
      if pg_catalog.has_table_privilege('anon', 'public.' || t, p) then
        raise exception 'anon tiene % en %', p, t;
      end if;
    end loop;
    foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
      if pg_catalog.has_table_privilege('authenticated', 'public.' || t, p) then
        raise exception 'authenticated tiene % en %', p, t;
      end if;
    end loop;
    if not pg_catalog.has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception 'authenticated no puede leer %', t;
    end if;
  end loop;

  foreach f in array array[
      'public.tobook_normalizar_telefono(text)',
      'public.tobook_turnos_validos(jsonb)',
      'public.tobook_reserva_de_llamada(text, uuid, date, time, int)',
      'public.tobook_reservar(uuid, date, time, int, text, text, text, text, int, time, time)',
      'public.tobook_cancelar(uuid, date, text, time, text)',
      'public.tobook_cambiar(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean)',
      'public.tobook_ocupacion(uuid, date, date)'] loop
    foreach rol in array array['anon', 'authenticated'] loop
      if pg_catalog.has_function_privilege(rol, f, 'execute') then
        raise exception '% puede ejecutar %', rol, f;
      end if;
    end loop;
  end loop;

  if pg_catalog.has_function_privilege('anon', 'public.tobook_locales_de_usuario()', 'execute') then
    raise exception 'anon puede ejecutar tobook_locales_de_usuario()';
  end if;
  if not pg_catalog.has_function_privilege('authenticated', 'public.tobook_locales_de_usuario()', 'execute') then
    raise exception 'authenticated no puede ejecutar tobook_locales_de_usuario()';
  end if;
end
$$;

-- PostgREST recarga el esquema al confirmar la transacción (tablas nuevas).
notify pgrst, 'reload schema';

commit;
