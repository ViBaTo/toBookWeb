-- =============================================================================
-- toBook · mapa de mesas y terrazas
-- Petición de Vicente (10-dic-2026, tras la reunión con el Pato Mareao): «un mapa
-- de terrazas/mesas por cada restaurante para saber qué es lo que ha asignado
-- toBook». Cambia el «sin plano de mesas» del diseño (4.2 y «No es objetivo»).
--
-- Va DESPUÉS de tobook_fase0.sql, tobook_pieza1.sql, tobook_pieza1_funciones.sql y
-- tobook_pieza3.sql. Se aplica entero de una vez, en UNA transacción. Es ADITIVO
-- (no borra ni renombra nada) e IDEMPOTENTE (se puede volver a lanzar).
--
-- Qué NO cambia (lo probado no se rompe):
--   * El aforo sigue contándose por personas y turno. Que entre o no una reserva lo
--     deciden las mismas reglas de siempre (aforo.js + tobook_reservar). La mesa se
--     asigna DESPUÉS, dentro de la misma escritura, y nunca la hace fallar: si no
--     queda mesa que sirva, la reserva entra igual «sin mesa» y el personal la
--     coloca a mano.
--   * Un local sin plano funciona exactamente igual que hoy (ninguna reserva lleva
--     mesa).
--
-- Qué añade:
--   1. tobook_zonas: zonas del local (Sala, Terraza, Reservado…), en orden.
--   2. tobook_mesas: mesas de cada zona con sus plazas y su sitio en el plano
--      (cuadrícula de 24 × 24 casillas; x = columna, y = fila).
--   3. tobook_reservas.mesa_id (qué mesa tiene) y mesa_a_mano (la puso el personal:
--      toBook ya no la mueve sola).
--   4. Asignación automática (disparador antes de guardar): cada reserva
--      confirmada sin mesa recibe la mesa libre más pequeña en la que caben, en
--      ese turno. Una mesa está ocupada todo el turno (el aforo también es por
--      turno). Si en la nota pone el nombre de una zona («terraza»), se prefiere
--      esa zona. Un cambio de reserva conserva su mesa si sigue libre y cabe.
--   5. tobook_poner_mesa: el personal cambia la mesa de una reserva (o la deja
--      sin mesa). Solo el servidor.
--   6. tobook_guardar_plano: el dueño guarda el plano entero de una vez. Las mesas
--      que quita no se borran (se apagan: las reservas pasadas siguen sabiendo
--      dónde se sentaron) y las reservas futuras que estaban en ellas se recolocan.
--      Solo el servidor.
--   7. Aviso en vivo, seguridad por filas, permisos y autocomprobación.
--
-- Seguridad, como en las piezas 1 y 3: `authenticated` solo LEE zonas y mesas de
-- sus locales y no ejecuta ninguna función nueva; `anon`, nada. Todas las
-- escrituras pasan por el servidor de voz (rutas /panel/plano y /panel/mesa).
-- Orden de bloqueo, igual que el resto: primero la fila del local (for update),
-- después las reservas. Así dos reservas a la vez no se llevan la misma mesa.
-- =============================================================================

begin;


-- -----------------------------------------------------------------------------
-- 1. Zonas
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_zonas (
  id         uuid        primary key default gen_random_uuid(),
  local_id   uuid        not null references public.tobook_locales (id) on delete cascade,
  nombre     text        not null,
  orden      int         not null default 0,
  activa     boolean     not null default true,
  creado_en  timestamptz not null default now(),
  constraint tobook_zonas_nombre_valido check (pg_catalog.length(pg_catalog.btrim(nombre)) between 1 and 40),
  constraint tobook_zonas_id_local_uq unique (id, local_id)
);

-- Dos zonas activas del mismo local no se llaman igual (sin mayúsculas).
create unique index if not exists tobook_zonas_nombre_activa_uq
  on public.tobook_zonas (local_id, pg_catalog.lower(pg_catalog.btrim(nombre)))
  where activa;


-- -----------------------------------------------------------------------------
-- 2. Mesas
--    La zona tiene que ser del mismo local (clave ajena doble).
-- -----------------------------------------------------------------------------
create table if not exists public.tobook_mesas (
  id         uuid        primary key default gen_random_uuid(),
  local_id   uuid        not null references public.tobook_locales (id) on delete cascade,
  zona_id    uuid        not null,
  nombre     text        not null,                      -- lo que pone el restaurante: «4», «T2», «Barra 1»
  plazas     int         not null,
  x          int         not null default 0,            -- columna en el plano (0-23)
  y          int         not null default 0,            -- fila en el plano (0-23)
  forma      text        not null default 'cuadrada',
  orden      int         not null default 0,
  activa     boolean     not null default true,
  creado_en  timestamptz not null default now(),
  constraint tobook_mesas_zona_del_local foreign key (zona_id, local_id)
    references public.tobook_zonas (id, local_id) on delete cascade,
  constraint tobook_mesas_nombre_valido check (pg_catalog.length(pg_catalog.btrim(nombre)) between 1 and 12),
  constraint tobook_mesas_plazas_validas check (plazas between 1 and 40),
  constraint tobook_mesas_sitio_valido check (x between 0 and 23 and y between 0 and 23),
  constraint tobook_mesas_forma_valida check (forma in ('cuadrada', 'redonda', 'larga')),
  constraint tobook_mesas_id_local_uq unique (id, local_id)
);

create unique index if not exists tobook_mesas_nombre_activa_uq
  on public.tobook_mesas (local_id, pg_catalog.lower(pg_catalog.btrim(nombre)))
  where activa;
create index if not exists tobook_mesas_zona_idx on public.tobook_mesas (zona_id);


-- -----------------------------------------------------------------------------
-- 3. La mesa de cada reserva
--    Clave ajena doble: la mesa es del mismo local que la reserva. Una reserva sin
--    mesa (mesa_id nulo) no se comprueba.
-- -----------------------------------------------------------------------------
alter table public.tobook_reservas add column if not exists mesa_id uuid;
alter table public.tobook_reservas add column if not exists mesa_a_mano boolean not null default false;

alter table public.tobook_reservas drop constraint if exists tobook_reservas_mesa_del_local;
alter table public.tobook_reservas
  add constraint tobook_reservas_mesa_del_local foreign key (mesa_id, local_id)
  references public.tobook_mesas (id, local_id);

create index if not exists tobook_reservas_mesa_idx
  on public.tobook_reservas (mesa_id, fecha)
  where mesa_id is not null;


-- -----------------------------------------------------------------------------
-- 4. Asignación
-- -----------------------------------------------------------------------------

-- Turno [desde, hasta) del local que contiene esa hora ese día (1 = lunes). Sin
-- turno (no debería pasar: reservar ya lo exige), la mesa se mira solo a esa hora.
create or replace function public.tobook_turno_de_hora(p_turnos jsonb, p_fecha date, p_hora time)
returns table (desde time, hasta time)
language sql
stable
set search_path = ''
as $$
  select coalesce(t.desde, p_hora), coalesce(t.hasta, p_hora + interval '1 minute')
    from (select 1) as uno
    left join lateral (
      select (x ->> 'desde')::time as desde, (x ->> 'hasta')::time as hasta
        from pg_catalog.jsonb_array_elements(
               case when pg_catalog.jsonb_typeof(p_turnos) = 'array' then p_turnos else '[]'::jsonb end) as e(x)
       where pg_catalog.jsonb_typeof(x -> 'dias') = 'array'
         and (x -> 'dias') @> pg_catalog.to_jsonb(extract(isodow from p_fecha)::int)
         and p_hora >= (x ->> 'desde')::time
         and p_hora <  (x ->> 'hasta')::time
       limit 1
    ) as t on true
$$;

-- ¿Está libre esa mesa ese día en [desde, hasta)? No cuenta la propia reserva.
create or replace function public.tobook_mesa_libre(
  p_mesa    uuid,
  p_fecha   date,
  p_desde   time,
  p_hasta   time,
  p_excluir uuid
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select not exists (
    select 1
      from public.tobook_reservas r
     where r.mesa_id = p_mesa
       and r.fecha   = p_fecha
       and r.estado  = 'confirmada'
       and r.hora   >= p_desde
       and r.hora    < p_hasta
       and r.id is distinct from p_excluir)
$$;

-- Texto en minúsculas, solo letras y cifras separadas por un espacio («¡Terraza, por favor!»
-- -> 'terraza por favor'). Para buscar el nombre de una zona como palabra entera en la nota.
create or replace function public.tobook_solo_palabras(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.lower(coalesce(p_texto, '')), '[^[:alnum:]]+', ' ', 'g'))
$$;

-- La mejor mesa libre para una reserva, o null si ninguna sirve.
--   1) la preferida (la que ya tenía antes de un cambio), si sigue activa, libre y caben;
--   2) si no, entre las activas, libres y donde caben: primero las de la zona que nombre
--      la nota («terraza»), después la más pequeña, después el orden del plano.
create or replace function public.tobook_elegir_mesa(
  p_local      uuid,
  p_fecha      date,
  p_hora       time,
  p_comensales int,
  p_notas      text,
  p_preferida  uuid,
  p_excluir    uuid
)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_desde time;
  v_hasta time;
  v_mesa  uuid;
  v_notas text := ' ' || public.tobook_solo_palabras(p_notas) || ' ';
begin
  if p_local is null or p_fecha is null or p_hora is null or coalesce(p_comensales, 0) <= 0 then
    return null;
  end if;
  if v_notas = '  ' then
    v_notas := '';
  end if;

  select t.desde, t.hasta into v_desde, v_hasta
    from public.tobook_locales l,
         lateral public.tobook_turno_de_hora(l.turnos, p_fecha, p_hora) as t
   where l.id = p_local;
  if v_desde is null then
    return null;
  end if;

  if p_preferida is not null then
    select m.id into v_mesa
      from public.tobook_mesas m
      join public.tobook_zonas z on z.id = m.zona_id
     where m.id = p_preferida
       and m.local_id = p_local
       and m.activa and z.activa
       and m.plazas >= p_comensales
       and public.tobook_mesa_libre(m.id, p_fecha, v_desde, v_hasta, p_excluir);
    if v_mesa is not null then
      return v_mesa;
    end if;
  end if;

  select m.id into v_mesa
    from public.tobook_mesas m
    join public.tobook_zonas z on z.id = m.zona_id
   where m.local_id = p_local
     and m.activa and z.activa
     and m.plazas >= p_comensales
     and public.tobook_mesa_libre(m.id, p_fecha, v_desde, v_hasta, p_excluir)
   -- Zona nombrada en la nota como palabra entera («terraza» sí; «ensalada» no es «sala»).
   order by (v_notas <> '' and strpos(v_notas, ' ' || public.tobook_solo_palabras(z.nombre) || ' ') > 0) desc,
            m.plazas, z.orden, m.orden, m.nombre, m.id
   limit 1;
  return v_mesa;
end;
$$;

-- Disparador: antes de guardar una reserva que pasa a (o entra) confirmada.
--   * entra confirmada sin mesa -> se le busca una (si viene de un cambio, prefiere
--     la mesa de la reserva a la que sustituye);
--   * vuelve a confirmada (deshacer una cancelación) -> conserva su mesa si sigue
--     libre; si no, se le busca otra (o se queda sin mesa).
-- NUNCA tumba la escritura: cualquier error deja la reserva como venía.
-- Todos los que escriben en tobook_reservas ya tienen bloqueada la fila del local,
-- así que dos reservas a la vez no pueden llevarse la misma mesa.
create or replace function public.tobook_reservas_asignar_mesa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_preferida uuid;
  v_mesa      uuid;
  v_desde     time;
  v_hasta     time;
  v_mano      boolean;
begin
  if NEW.estado is distinct from 'confirmada' then
    return NEW;
  end if;
  if TG_OP = 'UPDATE' and OLD.estado = 'confirmada' then
    return NEW;
  end if;
  begin
    -- Un cambio de reserva hereda la decisión del personal: si la vieja estaba puesta a mano
    -- (en una mesa, aunque sea pequeña, o sin mesa a propósito), la nueva también.
    if TG_OP = 'INSERT' and NEW.sustituye_a is not null and NEW.mesa_id is null and not NEW.mesa_a_mano then
      select r.mesa_id, r.mesa_a_mano into v_mesa, v_mano
        from public.tobook_reservas r
       where r.id = NEW.sustituye_a and r.local_id = NEW.local_id;
      if coalesce(v_mano, false) then
        NEW.mesa_a_mano := true;
        NEW.mesa_id := v_mesa;
      end if;
      v_mesa := null;
    end if;

    -- El personal la dejó a mano: no se toca, salvo que su mesa ya no esté en el plano o la
    -- tenga otra reserva (al deshacer una cancelación o al cambiar de hora): entonces vuelve
    -- a decidir toBook.
    if NEW.mesa_a_mano then
      if NEW.mesa_id is null then
        return NEW;
      end if;
      select t.desde, t.hasta into v_desde, v_hasta
        from public.tobook_locales l,
             lateral public.tobook_turno_de_hora(l.turnos, NEW.fecha, NEW.hora) as t
       where l.id = NEW.local_id;
      -- Sigue en el plano (mesa y zona activas) y libre: se queda donde la puso el personal.
      if exists (select 1
                   from public.tobook_mesas m
                   join public.tobook_zonas z on z.id = m.zona_id
                  where m.id = NEW.mesa_id and m.activa and z.activa)
         and public.tobook_mesa_libre(NEW.mesa_id, NEW.fecha, v_desde, v_hasta, NEW.id) then
        return NEW;
      end if;
      NEW.mesa_a_mano := false;
      NEW.mesa_id := null;
    end if;

    v_preferida := NEW.mesa_id;
    if v_preferida is null and NEW.sustituye_a is not null then
      select r.mesa_id into v_preferida
        from public.tobook_reservas r
       where r.id = NEW.sustituye_a and r.local_id = NEW.local_id;
    end if;
    v_mesa := public.tobook_elegir_mesa(NEW.local_id, NEW.fecha, NEW.hora, NEW.comensales,
                                        NEW.notas, v_preferida, NEW.id);
    NEW.mesa_id := v_mesa;
  exception when others then
    -- La mesa es una ayuda: si algo falla, la reserva entra igual (sin mesa nueva).
    if TG_OP = 'INSERT' then
      NEW.mesa_id := null;
    end if;
  end;
  return NEW;
end;
$$;

drop trigger if exists tobook_reservas_mesa on public.tobook_reservas;
create trigger tobook_reservas_mesa
  before insert or update of estado on public.tobook_reservas
  for each row execute function public.tobook_reservas_asignar_mesa();


-- -----------------------------------------------------------------------------
-- 5. tobook_poner_mesa: el personal cambia la mesa de una reserva
--    p_mesa null = «sin mesa» (y toBook no le pone otra sola).
--    Devuelve:
--      {ok:true, mesa_id}
--      {ok:false, motivo:'no_encontrada'}      no es una reserva confirmada de este local
--      {ok:false, motivo:'mesa_no_existe'}     la mesa no es de este local o está quitada
--      {ok:false, motivo:'mesa_pequena', plazas}
--      {ok:false, motivo:'mesa_ocupada', ocupada_por:{id, hora, comensales}}
--      {ok:false, motivo:'local_desconocido'}
--    Con p_forzar (juntar grupos, el personal conoce su sala) se salta mesa_pequena
--    y mesa_ocupada.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_poner_mesa(
  p_local   uuid,
  p_reserva uuid,
  p_mesa    uuid,
  p_forzar  boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_res   public.tobook_reservas%rowtype;
  v_mesa  public.tobook_mesas%rowtype;
  v_desde time;
  v_hasta time;
  v_otra  public.tobook_reservas%rowtype;
begin
  if p_local is null or p_reserva is null then
    raise exception 'tobook_poner_mesa: datos no válidos' using errcode = '22023';
  end if;

  perform 1 from public.tobook_locales l where l.id = p_local for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  select r.* into v_res
    from public.tobook_reservas r
   where r.id = p_reserva and r.local_id = p_local and r.estado = 'confirmada'
     for update;
  if v_res.id is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada');
  end if;

  if p_mesa is not null then
    select m.* into v_mesa
      from public.tobook_mesas m
      join public.tobook_zonas z on z.id = m.zona_id
     where m.id = p_mesa and m.local_id = p_local and m.activa and z.activa;
    if v_mesa.id is null then
      return jsonb_build_object('ok', false, 'motivo', 'mesa_no_existe');
    end if;

    if not coalesce(p_forzar, false) then
      if v_mesa.plazas < v_res.comensales then
        return jsonb_build_object('ok', false, 'motivo', 'mesa_pequena', 'plazas', v_mesa.plazas);
      end if;
      select t.desde, t.hasta into v_desde, v_hasta
        from public.tobook_locales l,
             lateral public.tobook_turno_de_hora(l.turnos, v_res.fecha, v_res.hora) as t
       where l.id = p_local;
      select r.* into v_otra
        from public.tobook_reservas r
       where r.mesa_id = v_mesa.id
         and r.fecha   = v_res.fecha
         and r.estado  = 'confirmada'
         and r.hora   >= v_desde
         and r.hora    < v_hasta
         and r.id     <> v_res.id
       order by r.hora
       limit 1;
      if v_otra.id is not null then
        return jsonb_build_object('ok', false, 'motivo', 'mesa_ocupada',
          'ocupada_por', jsonb_build_object('id', v_otra.id, 'hora', to_char(v_otra.hora, 'HH24:MI'),
                                            'comensales', v_otra.comensales));
      end if;
    end if;
  end if;

  update public.tobook_reservas r
     set mesa_id = p_mesa,
         mesa_a_mano = true
   where r.id = v_res.id;

  return jsonb_build_object('ok', true, 'mesa_id', p_mesa);
end;
$$;


-- ¿Ya terminó el turno de esa reserva? (p_ahora: hora de Madrid sin zona). Un plano nuevo no
-- mueve las reservas de un turno que ya acabó: esa gente ya se sentó donde se sentó.
create or replace function public.tobook_turno_pasado(p_local uuid, p_fecha date, p_hora time, p_ahora timestamp)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select p_fecha + t.hasta <= p_ahora
                     from public.tobook_locales l,
                          lateral public.tobook_turno_de_hora(l.turnos, p_fecha, p_hora) as t
                    where l.id = p_local), false)
$$;

-- -----------------------------------------------------------------------------
-- 6. tobook_guardar_plano: el plano entero de un local, de una vez
--    p_plano = { "zonas": [ { "id"?: uuid, "nombre": "Terraza",
--                             "mesas": [ { "id"?: uuid, "nombre": "T1", "plazas": 4,
--                                          "x": 0, "y": 0, "forma": "redonda" } ] } ] }
--    El orden de la lista es el orden del plano. Una zona o mesa con id se actualiza
--    (si es de este local); sin id, se crea. Lo que no viene se apaga (activa=false),
--    no se borra.
--    Después: las reservas confirmadas cuyo turno no ha terminado (hora de Madrid) que se
--    quedaron en una mesa apagada o que ya no caben, y las que no tenían mesa, se
--    recolocan (salvo las puestas a mano en una mesa que sigue valiendo).
--    Devuelve:
--      {ok:true, zonas, mesas, sin_mesa}   sin_mesa = reservas futuras que siguen sin mesa
--      {ok:false, motivo:'nombre_repetido', nombre}
--      {ok:false, motivo:'no_encontrada'}   un id que no es de este local
--      {ok:false, motivo:'local_desconocido'}
--    Forma mala (lo filtra antes el servidor) -> excepción 22023.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_guardar_plano(p_local uuid, p_plano jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_zona     jsonb;
  v_mesa     jsonb;
  v_zona_id  uuid;
  v_mesa_id  uuid;
  v_iz       int := 0;
  v_im       int;
  v_nzonas   int := 0;
  v_nmesas   int := 0;
  v_rep      text;
  v_ahora    timestamp := now() at time zone 'Europe/Madrid';
  v_hoy      date := (now() at time zone 'Europe/Madrid')::date;
  v_res      record;
  v_sin_mesa int;
begin
  if p_local is null
     or pg_catalog.jsonb_typeof(p_plano) <> 'object'
     or pg_catalog.jsonb_typeof(p_plano -> 'zonas') <> 'array'
     or pg_catalog.jsonb_array_length(p_plano -> 'zonas') > 20 then
    raise exception 'tobook_guardar_plano: datos no válidos' using errcode = '22023';
  end if;

  perform 1 from public.tobook_locales l where l.id = p_local for update;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'local_desconocido');
  end if;

  -- Nombres repetidos (sin mayúsculas ni espacios de más), antes de tocar nada.
  select n into v_rep
    from (select pg_catalog.lower(pg_catalog.btrim(z ->> 'nombre')) as n
            from pg_catalog.jsonb_array_elements(p_plano -> 'zonas') as e(z)) as q
   group by n having count(*) > 1 limit 1;
  if v_rep is null then
    select n into v_rep
      from (select pg_catalog.lower(pg_catalog.btrim(m ->> 'nombre')) as n
              from pg_catalog.jsonb_array_elements(p_plano -> 'zonas') as e(z),
                   pg_catalog.jsonb_array_elements(
                     case when pg_catalog.jsonb_typeof(z -> 'mesas') = 'array' then z -> 'mesas' else '[]'::jsonb end) as f(m)) as q
     group by n having count(*) > 1 limit 1;
  end if;
  if v_rep is not null then
    return jsonb_build_object('ok', false, 'motivo', 'nombre_repetido', 'nombre', v_rep);
  end if;

  -- Se apaga todo y se vuelve a encender lo que viene: así cambiar de nombre dos
  -- mesas entre sí (4 ↔ 5) no choca con el índice de nombres.
  update public.tobook_mesas m set activa = false where m.local_id = p_local and m.activa;
  update public.tobook_zonas z set activa = false where z.local_id = p_local and z.activa;

  for v_zona in select z from pg_catalog.jsonb_array_elements(p_plano -> 'zonas') as e(z) loop
    if pg_catalog.jsonb_typeof(v_zona) <> 'object'
       or pg_catalog.jsonb_typeof(v_zona -> 'mesas') <> 'array'
       or pg_catalog.jsonb_array_length(v_zona -> 'mesas') > 100 then
      raise exception 'tobook_guardar_plano: zona no válida' using errcode = '22023';
    end if;
    v_iz := v_iz + 1;

    if coalesce(v_zona ->> 'id', '') <> '' then
      update public.tobook_zonas z
         set nombre = pg_catalog.btrim(v_zona ->> 'nombre'), orden = v_iz, activa = true
       where z.id = (v_zona ->> 'id')::uuid and z.local_id = p_local
      returning z.id into v_zona_id;
      if v_zona_id is null then
        raise exception 'no_encontrada' using errcode = 'P0002';
      end if;
    else
      insert into public.tobook_zonas (local_id, nombre, orden)
      values (p_local, pg_catalog.btrim(v_zona ->> 'nombre'), v_iz)
      returning id into v_zona_id;
    end if;
    v_nzonas := v_nzonas + 1;

    v_im := 0;
    for v_mesa in select m from pg_catalog.jsonb_array_elements(v_zona -> 'mesas') as f(m) loop
      v_im := v_im + 1;
      if pg_catalog.jsonb_typeof(v_mesa) <> 'object' then
        raise exception 'tobook_guardar_plano: mesa no válida' using errcode = '22023';
      end if;
      v_mesa_id := null;
      if coalesce(v_mesa ->> 'id', '') <> '' then
        update public.tobook_mesas m
           set zona_id = v_zona_id,
               nombre  = pg_catalog.btrim(v_mesa ->> 'nombre'),
               plazas  = (v_mesa ->> 'plazas')::int,
               x       = coalesce((v_mesa ->> 'x')::int, 0),
               y       = coalesce((v_mesa ->> 'y')::int, 0),
               forma   = coalesce(v_mesa ->> 'forma', 'cuadrada'),
               orden   = v_im,
               activa  = true
         where m.id = (v_mesa ->> 'id')::uuid and m.local_id = p_local
        returning m.id into v_mesa_id;
        if v_mesa_id is null then
          raise exception 'no_encontrada' using errcode = 'P0002';
        end if;
      else
        insert into public.tobook_mesas (local_id, zona_id, nombre, plazas, x, y, forma, orden)
        values (p_local, v_zona_id, pg_catalog.btrim(v_mesa ->> 'nombre'), (v_mesa ->> 'plazas')::int,
                coalesce((v_mesa ->> 'x')::int, 0), coalesce((v_mesa ->> 'y')::int, 0),
                coalesce(v_mesa ->> 'forma', 'cuadrada'), v_im);
      end if;
      v_nmesas := v_nmesas + 1;
    end loop;
  end loop;

  -- Recolocar las reservas cuyo turno no ha terminado, por orden de llegada.
  for v_res in
    select r.id, r.fecha, r.hora, r.comensales, r.notas, r.mesa_id, r.mesa_a_mano,
           (m.id is not null and m.activa and z.activa) as mesa_activa,
           (m.id is not null and m.activa and z.activa and m.plazas >= r.comensales) as mesa_vale
      from public.tobook_reservas r
      left join public.tobook_mesas m on m.id = r.mesa_id
      left join public.tobook_zonas z on z.id = m.zona_id
     where r.local_id = p_local
       and r.estado = 'confirmada'
       and r.fecha >= v_hoy
       and not public.tobook_turno_pasado(p_local, r.fecha, r.hora, v_ahora)
     order by r.fecha, r.hora, r.creado_en, r.id
     for update of r
  loop
    -- Puesta a mano: se respeta si su mesa sigue en el plano (aunque sea pequeña: el personal
    -- juntó a propósito), o si a propósito no tiene mesa.
    continue when v_res.mesa_a_mano and (v_res.mesa_id is null or v_res.mesa_activa);
    continue when v_res.mesa_id is not null and v_res.mesa_vale;
    update public.tobook_reservas r
       set mesa_id = public.tobook_elegir_mesa(p_local, v_res.fecha, v_res.hora, v_res.comensales,
                                               v_res.notas, null, v_res.id),
           mesa_a_mano = false
     where r.id = v_res.id;
  end loop;

  select count(*)::int into v_sin_mesa
    from public.tobook_reservas r
   where r.local_id = p_local and r.estado = 'confirmada' and r.fecha >= v_hoy and r.mesa_id is null
     and not public.tobook_turno_pasado(p_local, r.fecha, r.hora, v_ahora);

  return jsonb_build_object('ok', true, 'zonas', v_nzonas, 'mesas', v_nmesas,
                            'sin_mesa', case when v_nmesas = 0 then 0 else v_sin_mesa end);
exception
  when sqlstate 'P0002' then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada');
  when unique_violation then
    return jsonb_build_object('ok', false, 'motivo', 'nombre_repetido');
end;
$$;


-- -----------------------------------------------------------------------------
-- 7. Aviso en vivo: cambiar el plano refresca el mapa de quien lo tenga abierto
--    (misma función que reservas, pendientes, llamadas y bloqueos).
-- -----------------------------------------------------------------------------
create or replace trigger tobook_zonas_avisar
  after insert or update or delete on public.tobook_zonas
  for each row execute function public.tobook_avisar_cambio();
create or replace trigger tobook_mesas_avisar
  after insert or update or delete on public.tobook_mesas
  for each row execute function public.tobook_avisar_cambio();


-- -----------------------------------------------------------------------------
-- 8. Seguridad por filas y permisos
-- -----------------------------------------------------------------------------
alter table public.tobook_zonas enable row level security;
alter table public.tobook_mesas enable row level security;

drop policy if exists tobook_zonas_leer_las_suyas on public.tobook_zonas;
create policy tobook_zonas_leer_las_suyas
  on public.tobook_zonas
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

drop policy if exists tobook_mesas_leer_las_suyas on public.tobook_mesas;
create policy tobook_mesas_leer_las_suyas
  on public.tobook_mesas
  for select
  to authenticated
  using (local_id in (select public.tobook_locales_de_usuario()));

revoke all on table public.tobook_zonas from public, anon, authenticated;
revoke all on table public.tobook_mesas from public, anon, authenticated;
grant select, insert, update, delete on table public.tobook_zonas to service_role;
grant select, insert, update, delete on table public.tobook_mesas to service_role;
grant select on table public.tobook_zonas to authenticated;
grant select on table public.tobook_mesas to authenticated;

revoke execute on function public.tobook_turno_de_hora(jsonb, date, time) from public, anon, authenticated;
revoke execute on function public.tobook_solo_palabras(text) from public, anon, authenticated;
revoke execute on function public.tobook_turno_pasado(uuid, date, time, timestamp) from public, anon, authenticated;
revoke execute on function public.tobook_mesa_libre(uuid, date, time, time, uuid) from public, anon, authenticated;
revoke execute on function public.tobook_elegir_mesa(uuid, date, time, int, text, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.tobook_reservas_asignar_mesa() from public, anon, authenticated;
revoke execute on function public.tobook_poner_mesa(uuid, uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.tobook_guardar_plano(uuid, jsonb) from public, anon, authenticated;

grant execute on function public.tobook_turno_de_hora(jsonb, date, time) to service_role;
grant execute on function public.tobook_solo_palabras(text) to service_role;
grant execute on function public.tobook_turno_pasado(uuid, date, time, timestamp) to service_role;
grant execute on function public.tobook_mesa_libre(uuid, date, time, time, uuid) to service_role;
grant execute on function public.tobook_elegir_mesa(uuid, date, time, int, text, uuid, uuid) to service_role;
grant execute on function public.tobook_poner_mesa(uuid, uuid, uuid, boolean) to service_role;
grant execute on function public.tobook_guardar_plano(uuid, jsonb) to service_role;


-- -----------------------------------------------------------------------------
-- 9. Autocomprobación: si algo quedó de más, el fichero falla y no se aplica nada.
--    (La de tobook_pieza3.sql repasa además TODAS las tablas y funciones tobook_*:
--    si se vuelve a aplicar después de este fichero, también tiene que pasar.)
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
  p text;
  f record;
begin
  foreach t in array array['tobook_zonas', 'tobook_mesas'] loop
    if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = ('public.' || t)::regclass) then
      raise exception 'RLS sin activar en %', t;
    end if;
    foreach p in array array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger'] loop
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

  for f in
    select p2.oid, p2.oid::regprocedure::text as firma
      from pg_catalog.pg_proc p2
      join pg_catalog.pg_namespace n on n.oid = p2.pronamespace
     where n.nspname = 'public'
       and p2.proname in ('tobook_turno_de_hora', 'tobook_solo_palabras', 'tobook_turno_pasado', 'tobook_mesa_libre', 'tobook_elegir_mesa',
                          'tobook_reservas_asignar_mesa', 'tobook_poner_mesa', 'tobook_guardar_plano')
  loop
    if pg_catalog.has_function_privilege('anon', f.oid, 'execute')
       or pg_catalog.has_function_privilege('authenticated', f.oid, 'execute') then
      raise exception 'anon o authenticated pueden ejecutar %', f.firma;
    end if;
  end loop;

  if not exists (select 1 from pg_catalog.pg_trigger
                  where tgname = 'tobook_reservas_mesa'
                    and tgrelid = 'public.tobook_reservas'::regclass) then
    raise exception 'falta el disparador tobook_reservas_mesa';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
