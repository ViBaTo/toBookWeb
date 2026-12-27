-- =============================================================================
-- toBook · recordatorio por WhatsApp con botones (Voy / Cambiar / No puedo ir)
-- Decisión de Vicente (17-dic-2026): primer paso para recuperar mesas canceladas
-- y no-shows. La tarde antes (o unas horas antes si se reservó para el mismo día)
-- toBook manda un WhatsApp con tres botones; lo que conteste el cliente queda en
-- su reserva y se ve en el panel.
--
-- Va DESPUÉS de tobook_fase0.sql, tobook_pieza1.sql, tobook_pieza1_funciones.sql,
-- tobook_pieza3.sql y tobook_mesas.sql. Se aplica entero de una vez, en UNA
-- transacción. Es ADITIVO (no borra ni renombra nada) e IDEMPOTENTE.
--
-- Qué añade:
--   1. Columnas en tobook_reservas:
--        recordatorio_en      cuándo se cogió para mandarle el recordatorio
--        recordatorio_estado  'enviando' | 'enviado' | 'fallo'
--        recordatorio_sid     id del mensaje en Twilio (SM…), para casar respuestas
--        respuesta_cliente    'voy' | 'cambiar' | 'no_voy' (último botón pulsado)
--        respuesta_en         cuándo contestó
--   2. tobook_coger_recordatorios: el servidor coge (y marca) las reservas a las
--      que toca recordar ya. Dos servidores a la vez nunca cogen la misma
--      (for update skip locked).
--   3. tobook_apuntar_recordatorio: resultado del envío (enviado + sid, o fallo).
--   4. tobook_respuesta_cliente: lo que contestó el cliente. «No puedo ir»
--      cancela la reserva (la mesa queda libre); «Cambiar» deja un pendiente en
--      Hoy para que el encargado le llame; «Voy» la deja marcada como confirmada
--      por el cliente. Un texto escrito a mano también llega como pendiente.
--   5. Permisos y autocomprobación.
--
-- Cuándo toca recordar (todo en hora de Madrid):
--   * Reservada antes de las 18:00 del día anterior: desde esa hora (la tarde antes).
--   * Reservada después: desde 4 horas antes de la reserva.
--   * Nunca si se reservó menos de 6 horas antes (ya le llegó la confirmación).
--   * Nunca a menos de 90 minutos de la hora (ya no da tiempo a rellenar la mesa).
--   * Solo entre las 9:00 y las 22:00, para no escribir a nadie de madrugada.
--   * Solo a móviles: un fijo español (8xx/9xx) no tiene WhatsApp.
--   * Una vez por reserva. Un cambio de hora crea otra reserva (sustituye_a) y
--     esa, si cumple lo de arriba, recibe su propio recordatorio.
--
-- Seguridad, como en las piezas anteriores: las funciones nuevas solo las
-- ejecuta el servidor (service_role); `anon` y `authenticated`, ninguna. El
-- panel lee las columnas nuevas con la misma política de tobook_reservas.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Columnas
-- -----------------------------------------------------------------------------
alter table public.tobook_reservas
  add column if not exists recordatorio_en     timestamptz,
  add column if not exists recordatorio_estado text,
  add column if not exists recordatorio_sid    text,
  add column if not exists respuesta_cliente   text,
  add column if not exists respuesta_en        timestamptz;

alter table public.tobook_reservas drop constraint if exists tobook_reservas_recordatorio_estado_valido;
alter table public.tobook_reservas
  add constraint tobook_reservas_recordatorio_estado_valido check (
    recordatorio_estado is null or recordatorio_estado in ('enviando', 'enviado', 'fallo'));

alter table public.tobook_reservas drop constraint if exists tobook_reservas_respuesta_valida;
alter table public.tobook_reservas
  add constraint tobook_reservas_respuesta_valida check (
    respuesta_cliente is null or respuesta_cliente in ('voy', 'cambiar', 'no_voy'));

-- Buscar la reserva por el mensaje al que contesta (texto escrito a mano).
create index if not exists tobook_reservas_recordatorio_sid_idx
  on public.tobook_reservas (recordatorio_sid)
  where recordatorio_sid is not null;

-- Las candidatas: confirmadas y sin recordatorio, por fecha.
create index if not exists tobook_reservas_sin_recordatorio_idx
  on public.tobook_reservas (fecha)
  where estado = 'confirmada' and recordatorio_en is null;


-- -----------------------------------------------------------------------------
-- 2. tobook_coger_recordatorios(p_ahora, p_limite, p_solo_a)
--    Marca como 'enviando' (recordatorio_en = p_ahora) hasta p_limite reservas a
--    las que toca recordar y las devuelve para que el servidor mande el WhatsApp:
--      [{id, local_id, local_nombre, fecha, hora, comensales, nombre, telefono}]
--    p_solo_a (modo pruebas): solo esos teléfonos (normalizados como en la base);
--    NULL = todos. Las demás NO se marcan: cuando se encienda del todo, les llega.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_coger_recordatorios(
  p_ahora  timestamptz,
  p_limite int default 20,
  p_solo_a text[] default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_reloj time := (p_ahora at time zone 'Europe/Madrid')::time;
  v_hoy   date := (p_ahora at time zone 'Europe/Madrid')::date;
  v_solo  text[];
  v_lista jsonb;
begin
  if p_ahora is null then
    raise exception 'tobook_coger_recordatorios: falta la hora' using errcode = '22023';
  end if;
  -- De noche no se escribe a nadie.
  if v_reloj < time '09:00' or v_reloj >= time '22:00' then
    return '[]'::jsonb;
  end if;

  if p_solo_a is not null then
    select coalesce(array_agg(public.tobook_normalizar_telefono(t)), '{}')
      into v_solo
      from unnest(p_solo_a) as t;
  end if;

  with candidatas as (
    select r.id
      from public.tobook_reservas r
      join public.tobook_locales l on l.id = r.local_id and l.activo
      cross join lateral (
        select ((r.fecha + r.hora) at time zone 'Europe/Madrid')               as inicio,
               (((r.fecha - 1) + time '18:00') at time zone 'Europe/Madrid')   as tarde_antes
      ) as m
     where r.estado = 'confirmada'
       and r.recordatorio_en is null
       and not r.no_presentado
       and r.fecha between v_hoy and v_hoy + 1
       and r.telefono is not null
       -- Solo móviles: español 6xx/7xx o un número de fuera (+…).
       and (r.telefono ~ '^[67][0-9]{8}$' or r.telefono ~ '^\+[1-9][0-9]{6,14}$')
       and (v_solo is null or r.telefono = any (v_solo))
       and r.creado_en <= m.inicio - interval '6 hours'
       and p_ahora < m.inicio - interval '90 minutes'
       and p_ahora >= case when r.creado_en < m.tarde_antes then m.tarde_antes
                           else m.inicio - interval '4 hours' end
     order by r.fecha, r.hora
     limit greatest(coalesce(p_limite, 20), 0)
       for update of r skip locked
  ),
  cogidas as (
    update public.tobook_reservas r
       set recordatorio_en = p_ahora,
           recordatorio_estado = 'enviando'
      from candidatas c
     where r.id = c.id
    returning r.id, r.local_id, r.fecha, r.hora, r.comensales, r.nombre, r.telefono
  )
  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'id', c.id, 'local_id', c.local_id, 'local_nombre', l.nombre,
               'fecha', c.fecha, 'hora', to_char(c.hora, 'HH24:MI'),
               'comensales', c.comensales, 'nombre', c.nombre, 'telefono', c.telefono)
             order by c.fecha, c.hora),
           '[]'::jsonb)
    into v_lista
    from cogidas c
    join public.tobook_locales l on l.id = c.local_id;

  return v_lista;
end;
$$;


-- -----------------------------------------------------------------------------
-- 3. tobook_apuntar_recordatorio(p_reserva, p_estado, p_sid)
--    'enviado' (con el SM… de Twilio) o 'fallo'. No se reintenta un fallo: mejor
--    un recordatorio de menos que dos iguales.
-- -----------------------------------------------------------------------------
create or replace function public.tobook_apuntar_recordatorio(
  p_reserva uuid,
  p_estado  text,
  p_sid     text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_reserva is null or p_estado not in ('enviado', 'fallo') then
    raise exception 'tobook_apuntar_recordatorio: datos no válidos' using errcode = '22023';
  end if;
  update public.tobook_reservas r
     set recordatorio_estado = p_estado,
         recordatorio_sid = case when p_estado = 'enviado' then nullif(p_sid, '') else null end
   where r.id = p_reserva
     and r.recordatorio_estado = 'enviando';
end;
$$;


-- -----------------------------------------------------------------------------
-- 4. tobook_respuesta_cliente(p_reserva, p_telefono, p_respuesta, p_ahora,
--                             p_texto, p_mensaje)
--    Lo que contestó el cliente al recordatorio. p_telefono es el número desde el
--    que escribe (WhatsApp): tiene que ser el de la reserva, si no, no se toca
--    nada (un botón reenviado a otra persona no cancela la reserva de nadie).
--      p_respuesta 'voy'     -> respuesta_cliente = 'voy'
--                  'cambiar' -> respuesta_cliente = 'cambiar' + pendiente en Hoy («Quiere cambiar…»)
--                  'no_voy'  -> la reserva se cancela (la mesa queda libre)
--                  'texto'   -> solo un pendiente en Hoy con lo que escribió (p_texto, hasta 500)
--    p_mensaje: el SM… de Twilio del mensaje del cliente. Un reintento de Twilio
--    con el mismo mensaje no deja dos pendientes.
--    Devuelve:
--      {ok:true, accion, ya_estaba, reserva:{id, local_id, fecha, hora, comensales, nombre, telefono}}
--      {ok:false, motivo:'no_encontrada' | 'no_coincide' | 'no_vigente' | 'pasada'}
--        no_vigente: ya estaba cancelada o cambiada (por el restaurante o por otra vía)
--        pasada: la hora de la reserva ya pasó
-- -----------------------------------------------------------------------------
create or replace function public.tobook_respuesta_cliente(
  p_reserva   uuid,
  p_telefono  text,
  p_respuesta text,
  p_ahora     timestamptz,
  p_texto     text default null,
  p_mensaje   text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_local    uuid;
  v_res      public.tobook_reservas%rowtype;
  v_tel      text := public.tobook_normalizar_telefono(p_telefono);
  v_clave    text := case when nullif(p_mensaje, '') is null then null else 'whatsapp:' || p_mensaje end;
  v_ya       boolean := false;
  v_texto    text := nullif(btrim(coalesce(p_texto, '')), '');
begin
  if p_reserva is null or p_ahora is null
     or p_respuesta is null or p_respuesta not in ('voy', 'cambiar', 'no_voy', 'texto') then
    raise exception 'tobook_respuesta_cliente: datos no válidos' using errcode = '22023';
  end if;

  select r.local_id into v_local from public.tobook_reservas r where r.id = p_reserva;
  if v_local is null then
    return jsonb_build_object('ok', false, 'motivo', 'no_encontrada');
  end if;

  -- Mismo orden de bloqueo que tobook_reservar / tobook_cancelar: local y después reserva.
  perform 1 from public.tobook_locales l where l.id = v_local for update;
  select r.* into v_res from public.tobook_reservas r where r.id = p_reserva for update;

  if v_tel is null or v_res.telefono is distinct from v_tel then
    return jsonb_build_object('ok', false, 'motivo', 'no_coincide');
  end if;

  if v_res.estado <> 'confirmada' then
    if v_res.estado = 'cancelada' and v_res.respuesta_cliente = 'no_voy' and p_respuesta = 'no_voy' then
      v_ya := true;
    else
      return jsonb_build_object('ok', false, 'motivo', 'no_vigente');
    end if;
  elsif ((v_res.fecha + v_res.hora) at time zone 'Europe/Madrid') <= p_ahora then
    return jsonb_build_object('ok', false, 'motivo', 'pasada');
  end if;

  if not v_ya then
    if p_respuesta = 'texto' then
      v_ya := v_clave is not null and exists (
        select 1 from public.tobook_pendientes p where p.local_id = v_local and p.call_id = v_clave);
    elsif p_respuesta in ('voy', 'cambiar') then
      v_ya := v_res.respuesta_cliente is not distinct from p_respuesta;
    end if;
    -- 'no_voy' con la reserva confirmada nunca es «ya estaba»: si el restaurante la
    -- reactivó tras una cancelación por WhatsApp, un nuevo «No puedo ir» vuelve a cancelar.
  end if;

  if not v_ya then
    if p_respuesta = 'no_voy' then
      update public.tobook_reservas r
         set estado = 'cancelada', cancelada_en = p_ahora,
             respuesta_cliente = 'no_voy', respuesta_en = p_ahora
       where r.id = v_res.id;
      -- Si antes pidió cambiarla, ese pendiente ya no hace falta: queda atendido.
      update public.tobook_pendientes p
         set atendido_en = p_ahora
       where p.local_id = v_local
         and p.call_id = 'recordatorio:' || v_res.id::text
         and p.atendido_en is null;
    elsif p_respuesta in ('voy', 'cambiar') then
      update public.tobook_reservas r
         set respuesta_cliente = p_respuesta, respuesta_en = p_ahora
       where r.id = v_res.id;
    end if;

    -- «Cambiar» y un texto escrito a mano: pendiente en Hoy para que el encargado le llame.
    if p_respuesta = 'cambiar' or (p_respuesta = 'texto' and v_texto is not null) then
      insert into public.tobook_pendientes (local_id, tipo, nombre, telefono, texto, call_id)
      values (
        v_local, 'whatsapp', v_res.nombre, v_res.telefono,
        case when p_respuesta = 'cambiar'
             then pg_catalog.format('Quiere cambiar su reserva del %s a las %s (%s). Llámale.',
                    to_char(v_res.fecha, 'DD/MM'), to_char(v_res.hora, 'HH24:MI'),
                    case when v_res.comensales = 1 then '1 persona' else v_res.comensales || ' personas' end)
             else pg_catalog.format('Sobre su reserva del %s a las %s: «%s»',
                    to_char(v_res.fecha, 'DD/MM'), to_char(v_res.hora, 'HH24:MI'), left(v_texto, 500))
        end,
        case when p_respuesta = 'cambiar' then 'recordatorio:' || v_res.id::text else v_clave end);
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'accion', p_respuesta,
    'ya_estaba', v_ya,
    'reserva', jsonb_build_object(
      'id', v_res.id, 'local_id', v_res.local_id, 'fecha', v_res.fecha,
      'hora', to_char(v_res.hora, 'HH24:MI'), 'comensales', v_res.comensales,
      'nombre', v_res.nombre, 'telefono', v_res.telefono));
end;
$$;


-- -----------------------------------------------------------------------------
-- 5. Permisos y autocomprobación
-- -----------------------------------------------------------------------------
revoke execute on function public.tobook_coger_recordatorios(timestamptz, int, text[]) from public, anon, authenticated;
revoke execute on function public.tobook_apuntar_recordatorio(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.tobook_respuesta_cliente(uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.tobook_coger_recordatorios(timestamptz, int, text[]) to service_role;
grant execute on function public.tobook_apuntar_recordatorio(uuid, text, text) to service_role;
grant execute on function public.tobook_respuesta_cliente(uuid, text, text, timestamptz, text, text) to service_role;

do $$
declare
  f record;
begin
  for f in
    select p2.oid, p2.oid::regprocedure::text as firma
      from pg_catalog.pg_proc p2
      join pg_catalog.pg_namespace n on n.oid = p2.pronamespace
     where n.nspname = 'public'
       and p2.proname in ('tobook_coger_recordatorios', 'tobook_apuntar_recordatorio', 'tobook_respuesta_cliente')
  loop
    if pg_catalog.has_function_privilege('anon', f.oid, 'execute')
       or pg_catalog.has_function_privilege('authenticated', f.oid, 'execute') then
      raise exception 'anon o authenticated pueden ejecutar %', f.firma;
    end if;
  end loop;

  if (select count(*) from pg_catalog.pg_attribute a
       where a.attrelid = 'public.tobook_reservas'::regclass
         and a.attname in ('recordatorio_en', 'recordatorio_estado', 'recordatorio_sid', 'respuesta_cliente', 'respuesta_en')
         and not a.attisdropped) <> 5 then
    raise exception 'faltan columnas del recordatorio en tobook_reservas';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
