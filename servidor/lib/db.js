// Acceso a Supabase por PostgREST, con fetch nativo (sin SDK).
//
//   crearDb({ url, clave, fetch?, timeoutMs? })
//     -> { obtenerLocalPorNumero, obtenerLocalPorId, ocupacion, bloqueos, reservar, reservaDeLlamada, cancelar, cambiar,
//          guardarLlamada, apuntarAccion, guardarPendiente,
//          usuarioDeToken, accesosDeUsuario, cancelarPorId, marcarNoPresentado,          (panel)
//          reservaPorId, datosReserva, reactivar, pendienteAtendido, notaContacto,
//          reservasEnTurno, bloquearTurno,                                               (panel, pieza 3)
//          actualizarLocal, reservasDesde, miembrosDeCuenta, miembroPorId, anadirMiembro,
//          quitarMiembro, usuarioPorEmail, crearUsuarioConfirmado,                       (dueño, pieza 3)
//          guardarPlano, ponerMesa,                                                       (mapa de mesas)
//          cogerRecordatorios, apuntarRecordatorio, respuestaCliente, reservaPorRecordatorio }   (recordatorio WhatsApp)
//
// - Clave secreta nueva (sb_secret_...) en la cabecera `apikey` (doc de Supabase: las claves
//   nuevas van en `apikey`, no en Authorization). Entra como service_role.
// - Cada petición se corta a los `timeoutMs` (4 s por defecto; tobook_reservar tiene
//   lock_timeout de 2 s y el rol service_role statement_timeout de 3 s, así la base contesta
//   «no» antes de que cortemos; ver supabase/tobook_fase0.sql, secciones 3 y 7).
// - CUALQUIER fallo (red, timeout, HTTP no 2xx, respuesta que no es JSON o no tiene la forma
//   esperada) rechaza la promesa con un ErrorBase. Quien llama decide (nunca confirma).
// - ErrorBase.codigo: 'http_<status>_<código>' SOLO si el cuerpo es JSON de PostgREST con `code`
//   (SQLSTATE o PGRST…): eso garantiza que la transacción se deshizo. 'http_<status>' a secas
//   (p. ej. 502/504 de la pasarela con HTML) NO lo garantiza: reservar lo trata como dudoso.
// - Los mensajes de error no llevan la URL ni la clave: solo un código corto para el registro.

export class ErrorBase extends Error {
  constructor(codigo) {
    super(`base: ${codigo}`)
    this.name = 'ErrorBase'
    this.codigo = codigo
  }
}

const COLUMNAS_LOCAL = [
  'id', 'nombre', 'retell_agent_id', 'telefono_aviso', 'email_aviso', 'turnos',
  'dias_cerrados', 'grupo_max', 'antelacion_min_minutos', 'activo',
  'cuenta_id', 'nombre_hablado', 'estado', 'extras_lista', 'como_llegar', 'direccion',
].join(',')

// Número marcado en E.164 (tobook_numeros solo admite '+34' y 9 cifras, ver supabase/tobook_pieza1.sql;
// aquí se acepta cualquier E.164 y la base dirá que no existe). Lo demás no llega a la base.
const E164 = /^\+[1-9][0-9]{6,14}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/
const HORA = /^\d{2}:\d{2}(:\d{2})?$/
const COLUMNAS_MIEMBRO = 'id,usuario_id,cuenta_id,papel,local_id,email'
// reservasDesde pide de 1000 en 1000 (el db-max-rows de Supabase) y como mucho 100 páginas.
const PAGINA_RESERVAS = 1000
const MAX_PAGINAS_RESERVAS = 100
// Mismo formato que el check de tobook_reservas.telefono y tobook_contactos_notas.telefono.
const TELEFONO_BASE = /^(\+[0-9]{6,15}|[0-9]{6,15})$/
// Lo que /panel/reserva-datos puede sustituir de una reserva.
const DATOS_RESERVA = ['nombre', 'telefono', 'notas']
// Columnas de tobook_llamadas que escribe guardarLlamada (call_id aparte; `acciones` es de
// apuntarAccion y `creado_en` de la base).
const COLUMNAS_LLAMADA = [
  'local_id', 'tipo', 'desde', 'a', 'inicio', 'fin', 'duracion_s', 'resumen', 'sentimiento', 'transcripcion', 'audio_url', 'motivo_fin',
]
// Las mismas listas que los check de supabase/tobook_pieza1.sql.
export const ACCIONES = ['reserva', 'cambio', 'cancelacion', 'recado', 'sin_confirmar']
const TIPOS_PENDIENTE = ['recado', 'sin_confirmar', 'whatsapp']
const textoValido = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
const esLocal = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export function crearDb({ url, clave, fetch: fetchFn = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const base = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : ''

  // init.api: 'rest' (PostgREST, por defecto) o 'auth' (Supabase Auth). init.token: el access token
  // de un usuario (Authorization: Bearer), solo para Auth; PostgREST entra siempre con la clave.
  async function pedir(ruta, init = {}) {
    if (!base || !clave || typeof fetchFn !== 'function') throw new ErrorBase('sin_configuracion')
    const prefijo = init.api === 'auth' ? 'auth/v1' : 'rest/v1'
    const ctrl = new AbortController()
    let reloj
    const corte = new Promise((_, rechazar) => {
      reloj = setTimeout(() => {
        ctrl.abort()
        rechazar(new ErrorBase('timeout'))
      }, timeoutMs)
    })
    const trabajo = (async () => {
      let res
      try {
        res = await fetchFn(`${base}/${prefijo}/${ruta}`, {
          method: init.method,
          ...(init.body !== undefined ? { body: init.body } : {}),
          headers: {
            apikey: clave,
            ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
            Accept: 'application/json',
            ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(init.prefer ? { Prefer: init.prefer } : {}),
          },
          signal: ctrl.signal,
        })
      } catch (e) {
        throw new ErrorBase(e?.name === 'AbortError' || ctrl.signal.aborted ? 'timeout' : 'red')
      }
      // return=minimal: PostgREST contesta 201/204 sin cuerpo. Se lee (y se tira) igualmente.
      if (init.sinCuerpo && res.ok) {
        try {
          await res.text()
        } catch (e) {
          if (ctrl.signal.aborted || e?.name === 'AbortError') throw new ErrorBase('timeout')
        }
        return null
      }
      let cuerpo
      try {
        cuerpo = await res.json()
      } catch (e) {
        if (ctrl.signal.aborted || e?.name === 'AbortError') throw new ErrorBase('timeout')
        cuerpo = undefined
        if (res.ok) throw new ErrorBase('respuesta_no_json')
      }
      if (!res.ok) {
        const pg = typeof cuerpo?.code === 'string' ? cuerpo.code.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) : ''
        throw new ErrorBase(`http_${res.status}${pg ? '_' + pg : ''}`)
      }
      return cuerpo
    })()
    try {
      return await Promise.race([trabajo, corte])
    } finally {
      clearTimeout(reloj)
      trabajo.catch(() => {}) // si ganó el corte, que su rechazo posterior no quede suelto
    }
  }

  const rpc = (nombre, params) => pedir(`rpc/${nombre}`, { method: 'POST', body: JSON.stringify(params) })

  return {
    /**
     * Local del número marcado (tobook_numeros.e164 -> tobook_locales), o null si el número no está
     * o no tiene local. Una sola petición: el local va incrustado por la clave ajena local_id
     * (embedding many-to-one de PostgREST, que lo devuelve como OBJETO y con alias `local:`;
     * doc de PostgREST v14 «Resource Embedding», comprobada con Context7 el 7-dic-2026).
     * El «+» va codificado (%2B): sin codificar, PostgREST lo leería como un espacio.
     */
    async obtenerLocalPorNumero(e164) {
      const numero = typeof e164 === 'string' ? e164.trim() : ''
      if (!E164.test(numero)) return null
      const filas = await pedir(
        `tobook_numeros?select=local:tobook_locales(${COLUMNAS_LOCAL})&e164=eq.${encodeURIComponent(numero)}&limit=1`,
        { method: 'GET' }
      )
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      const local = filas[0]?.local ?? null
      if (local !== null && !esLocal(local)) throw new ErrorBase('respuesta_rara')
      return local
    },

    /** Local con ese id (uuid), o null. Lo que no es un uuid no llega a la base. */
    async obtenerLocalPorId(id) {
      const v = typeof id === 'string' ? id.trim() : ''
      if (!UUID.test(v)) return null
      const filas = await pedir(`tobook_locales?select=${COLUMNAS_LOCAL}&id=eq.${encodeURIComponent(v)}&limit=1`, { method: 'GET' })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      const local = filas[0] ?? null
      if (local !== null && !esLocal(local)) throw new ErrorBase('respuesta_rara')
      return local
    },

    /** [{fecha, hora, comensales}] confirmados entre dos fechas (incluidas). */
    async ocupacion(localId, desde, hasta) {
      const filas = await rpc('tobook_ocupacion', { p_local: localId, p_fecha_desde: desde, p_fecha_hasta: hasta })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      return filas
    },

    /**
     * [{fecha, desde, hasta}] de los turnos bloqueados del local entre dos fechas ISO (incluidas),
     * de tobook_bloqueos (supabase/tobook_pieza3.sql). Las horas vienen como 'HH:MM:SS'.
     * Doc de PostgREST «Tables and Views → Horizontal Filtering» (Context7, 9-dic-2026): varias
     * condiciones sobre la misma columna se suman con AND (fecha=gte.X&fecha=lte.Y).
     * Local o fechas mal formados no llegan a la base: rechaza (nunca «sin bloqueos» por un dato malo).
     * Sin la tabla en la base (tobook_pieza3.sql sin aplicar) PostgREST da 404 y esto rechaza: el
     * agente deja de reservar (falla cerrado). Por eso el SQL va a la base ANTES que este servidor
     * a Railway (servidor/README.md, «Primero la base, después el servidor»).
     */
    async bloqueos(localId, desde, hasta) {
      const local = typeof localId === 'string' ? localId.trim() : ''
      if (!local) throw new ErrorBase('sin_local')
      if (typeof desde !== 'string' || typeof hasta !== 'string' || !FECHA_ISO.test(desde) || !FECHA_ISO.test(hasta)) {
        throw new ErrorBase('fechas_no_validas')
      }
      const filas = await pedir(
        `tobook_bloqueos?select=fecha,desde,hasta&local_id=eq.${encodeURIComponent(local)}` +
          `&fecha=gte.${desde}&fecha=lte.${hasta}&order=fecha.asc,desde.asc`,
        { method: 'GET' }
      )
      if (!Array.isArray(filas) || !filas.every(esLocal)) throw new ErrorBase('respuesta_rara')
      return filas.map((f) => ({ fecha: f.fecha, desde: f.desde, hasta: f.hasta }))
    },

    /**
     * rpc tobook_reservar: comprueba aforo y guarda en una sola operación. Devuelve su jsonb tal cual.
     * Las reservas del PANEL añaden origen ('personal'), creada_por (el usuario) y, si el personal
     * se salta el aforo (diseño 4.11.1), forzar:true. Esos parámetros solo viajan si vienen: las
     * llamadas del agente mandan los mismos 11 de siempre y valen los defectos de la base
     * (supabase/tobook_pieza1_funciones.sql: origen 'agente', creada_por null, forzar false).
     */
    async reservar(p = {}) {
      return rpc('tobook_reservar', {
        p_local: p.local_id,
        p_fecha: p.fecha,
        p_hora: p.hora,
        p_comensales: p.comensales,
        p_nombre: p.nombre,
        p_telefono: p.telefono,
        p_notas: p.notas,
        p_call_id: p.call_id,
        p_aforo: p.aforo,
        p_desde: p.desde,
        p_hasta: p.hasta,
        ...(p.origen !== undefined ? { p_origen: p.origen } : {}),
        ...(p.creada_por !== undefined ? { p_creada_por: p.creada_por } : {}),
        ...(p.forzar === true ? { p_forzar: true } : {}),
      })
    },

    /**
     * rpc tobook_reserva_de_llamada (solo lectura): ¿esta llamada ya tiene una reserva confirmada?
     * null = no; {ok:true, existente:true, reserva_id…} = es EXACTAMENTE esta (reintento);
     * {ok:false, motivo:'ya_reservado_en_llamada', reserva} = tiene otra. Lo usa reservar cuando
     * su propia cuenta de aforo dice «lleno», para no contestar «no hay sitio» a quien ya reservó.
     */
    async reservaDeLlamada(p = {}) {
      const r = await rpc('tobook_reserva_de_llamada', {
        p_call_id: p.call_id ?? null,
        p_local: p.local_id,
        p_fecha: p.fecha,
        p_hora: p.hora,
        p_comensales: p.comensales,
      })
      if (r !== null && (typeof r !== 'object' || Array.isArray(r))) throw new ErrorBase('respuesta_rara')
      return r
    },

    /**
     * rpc tobook_cancelar: cancela la reserva confirmada de ese día de esta llamada (call_id) o del
     * teléfono, solo la de `hora` si se da, y nunca varias sin hora (ver el SQL). Devuelve su jsonb.
     * `telefono` SOLO el de confianza (el from_number de la llamada): con null busca únicamente por
     * call_id. La ruta nunca pasa aquí un teléfono dictado que no sea el de la llamada.
     */
    async cancelar(localId, fecha, telefono, { hora = null, call_id = null } = {}) {
      return rpc('tobook_cancelar', {
        p_local: localId,
        p_fecha: fecha,
        p_telefono: telefono ?? null,
        p_hora: hora ?? null,
        p_call_id: call_id ?? null,
      })
    },

    /**
     * rpc tobook_cambiar: cambia UNA reserva en una sola transacción (anula la vieja e inserta la
     * nueva, o no toca nada). `telefono` = el de confianza o null (misma regla que cancelar).
     * Devuelve su jsonb tal cual (ver el SQL, sección 4b).
     */
    async cambiar(p = {}) {
      return rpc('tobook_cambiar', {
        p_local: p.local_id,
        p_call_id: p.call_id ?? null,
        p_telefono: p.telefono ?? null,
        p_fecha_original: p.fecha_original ?? null, // null solo desde el panel (va por p_reserva_id)
        p_hora_original: p.hora_original ?? null,
        p_fecha: p.fecha,
        p_hora: p.hora,
        p_comensales: p.comensales,
        p_nombre: p.nombre ?? null,
        p_telefono_nuevo: p.telefono_nuevo ?? null,
        p_notas: p.notas ?? null,
        p_aforo: p.aforo,
        p_desde: p.desde,
        p_hasta: p.hasta,
        // Solo cuando hace falta (nota o contacto nuevos en una reserva que las reglas no dejarían
        // cambiar): la base solo actúa si la reserva ya es así. Si no, el parámetro no viaja y
        // vale su defecto (false).
        ...(p.solo_sin_cambios === true ? { p_solo_sin_cambios: true } : {}),
        // Panel: la reserva que se cambia va por su id (no por llamada ni teléfono) y el personal
        // puede saltarse el aforo. Solo viajan si vienen (el agente no los manda nunca).
        ...(p.reserva_id !== undefined ? { p_reserva_id: p.reserva_id } : {}),
        ...(p.forzar === true ? { p_forzar: true } : {}),
      })
    },

    // ─── llamadas y pendientes (pieza 1, tarea 5; tablas en supabase/tobook_pieza1.sql) ───────
    //
    // Doc de PostgREST v14 «Tables and Views → Upsert / On Conflict / Specifying Columns» y
    // «Preferences → return», comprobada con Context7 el 7-dic-2026:
    //   POST /tabla?on_conflict=<col> + Prefer: resolution=merge-duplicates  -> insert o update;
    //   Prefer: resolution=ignore-duplicates                                 -> si ya existe, nada;
    //   ?columns=a,b  -> solo esas claves del cuerpo se insertan (y por tanto se actualizan);
    //   Prefer: return=minimal -> sin cuerpo; return=representation -> las filas afectadas.

    /**
     * Inserta o actualiza la llamada por call_id con SOLO los campos que traen valor (null,
     * undefined y '' no viajan): un call_ended que llega después del call_analyzed no borra el
     * resumen, y nada de aquí toca `acciones` (eso es de apuntarAccion).
     */
    async guardarLlamada(datos = {}) {
      const call_id = textoValido(datos?.call_id)
      if (!call_id) throw new ErrorBase('sin_call_id')
      const fila = { call_id }
      for (const col of COLUMNAS_LLAMADA) {
        const v = datos[col]
        if (v === null || v === undefined || v === '') continue
        fila[col] = v
      }
      await pedir(`tobook_llamadas?on_conflict=call_id&columns=${Object.keys(fila).join(',')}`, {
        method: 'POST',
        body: JSON.stringify(fila),
        prefer: 'resolution=merge-duplicates,return=minimal',
        sinCuerpo: true,
      })
    },

    /**
     * Añade `accion` a las acciones de la llamada, sin repetirla; crea la fila si no existe.
     * PostgREST no sabe «añadir a un array», así que:
     *   1. inserta {call_id, local_id, acciones:[accion]} ignorando duplicados: si entra, hecho;
     *   2. si ya existía, lee sus acciones; si ya está, hecho;
     *   3. si no, PATCH condicionado a que las acciones sigan siendo las leídas (acciones=eq.{…}):
     *      si otra acción entró entre medias, el PATCH no toca ninguna fila y se vuelve a leer
     *      (hasta 3 veces). Así dos acciones a la vez no se pisan, sin función nueva en la base.
     * El local solo se rellena si la fila aún no lo tiene.
     */
    async apuntarAccion(call_id, local_id, accion) {
      const id = textoValido(call_id)
      if (!id) throw new ErrorBase('sin_call_id')
      if (!ACCIONES.includes(accion)) throw new ErrorBase('accion_no_valida')
      const local = typeof local_id === 'string' && UUID.test(local_id.trim()) ? local_id.trim() : null
      const filtro = `call_id=eq.${encodeURIComponent(id)}`

      const insertadas = await pedir('tobook_llamadas?on_conflict=call_id&select=call_id', {
        method: 'POST',
        body: JSON.stringify({ call_id: id, local_id: local, acciones: [accion] }),
        prefer: 'resolution=ignore-duplicates,return=representation',
      })
      if (!Array.isArray(insertadas)) throw new ErrorBase('respuesta_rara')
      if (insertadas.length > 0) return

      for (let intento = 0; intento < 3; intento++) {
        const filas = await pedir(`tobook_llamadas?select=acciones,local_id&${filtro}&limit=1`, { method: 'GET' })
        if (!Array.isArray(filas) || !esLocal(filas[0]) || !Array.isArray(filas[0].acciones)) throw new ErrorBase('respuesta_rara')
        const antes = filas[0].acciones
        if (antes.includes(accion)) return
        const cambio = { acciones: [...antes, accion], ...(filas[0].local_id == null && local ? { local_id: local } : {}) }
        const tocadas = await pedir(
          `tobook_llamadas?${filtro}&acciones=eq.${encodeURIComponent(`{${antes.join(',')}}`)}&select=call_id`,
          { method: 'PATCH', body: JSON.stringify(cambio), prefer: 'return=representation' }
        )
        if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
        if (tocadas.length > 0) return
      }
      throw new ErrorBase('acciones_en_conflicto')
    },

    // ─── recordatorio por WhatsApp (supabase/tobook_recordatorios.sql) ──────────────────

    /**
     * rpc tobook_coger_recordatorios: marca y devuelve las reservas a las que toca recordar ya.
     * soloA: teléfonos (modo pruebas) o null para todos. -> [{id, local_id, local_nombre, fecha, hora, comensales, nombre, telefono}]
     */
    async cogerRecordatorios(ahora, limite, soloA = null) {
      const r = await rpc('tobook_coger_recordatorios', {
        p_ahora: ahora instanceof Date ? ahora.toISOString() : ahora,
        p_limite: limite,
        p_solo_a: Array.isArray(soloA) ? soloA : null,
      })
      if (!Array.isArray(r)) throw new ErrorBase('respuesta_rara')
      return r
    },

    /** rpc tobook_apuntar_recordatorio: 'enviado' (con el SM… de Twilio) o 'fallo'. */
    async apuntarRecordatorio(reserva_id, estado, sid = null) {
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(id)) throw new ErrorBase('sin_reserva')
      // La función devuelve void: PostgREST contesta 204 sin cuerpo.
      await pedir('rpc/tobook_apuntar_recordatorio', {
        method: 'POST',
        body: JSON.stringify({ p_reserva: id, p_estado: estado, p_sid: sid }),
        sinCuerpo: true,
      })
    },

    /**
     * rpc tobook_respuesta_cliente: lo que contestó el cliente al recordatorio.
     * -> {ok:true, accion, ya_estaba, reserva} | {ok:false, motivo}
     */
    async respuestaCliente({ reserva_id, telefono, respuesta, ahora, texto = null, mensaje = null }) {
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(id)) return { ok: false, motivo: 'no_encontrada' }
      const r = await rpc('tobook_respuesta_cliente', {
        p_reserva: id,
        p_telefono: telefono,
        p_respuesta: respuesta,
        p_ahora: ahora instanceof Date ? ahora.toISOString() : ahora,
        p_texto: texto,
        p_mensaje: mensaje,
      })
      if (!r || typeof r !== 'object' || typeof r.ok !== 'boolean') throw new ErrorBase('respuesta_rara')
      return r
    },

    /** Id de la reserva a cuyo recordatorio (SM… de Twilio) contesta un mensaje, o null. */
    async reservaPorRecordatorio(sid) {
      const v = typeof sid === 'string' ? sid.trim() : ''
      if (!/^(SM|MM)[0-9a-f]{32}$/i.test(v)) return null
      const filas = await pedir(`tobook_reservas?recordatorio_sid=eq.${encodeURIComponent(v)}&select=id&limit=1`, { method: 'GET' })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      return typeof filas[0]?.id === 'string' ? filas[0].id : null
    },

    /** Un pendiente (recado o «sin confirmar») para el panel del local. */
    async guardarPendiente(p = {}) {
      const local = typeof p?.local_id === 'string' ? p.local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (!TIPOS_PENDIENTE.includes(p.tipo)) throw new ErrorBase('tipo_no_valido')
      const texto = textoValido(p.texto)
      if (!texto) throw new ErrorBase('sin_texto')
      await pedir('tobook_pendientes', {
        method: 'POST',
        body: JSON.stringify({
          local_id: local,
          tipo: p.tipo,
          nombre: textoValido(p.nombre),
          telefono: textoValido(p.telefono),
          texto,
          call_id: textoValido(p.call_id),
        }),
        prefer: 'return=minimal',
        sinCuerpo: true,
      })
    },

    // ─── panel (pieza 1, tarea 6) ─────────────────────────────────────────────────────────

    /**
     * Usuario de un access token de Supabase Auth, o null si Auth no lo reconoce.
     * Doc de Supabase Auth (GoTrue «GET /user», y «API keys»/«Authorization headers» de Supabase,
     * comprobadas con Context7 el 7-dic-2026): GET {url}/auth/v1/user con
     *   apikey: <clave del proyecto>  (la pasarela de Supabase la pide; las claves nuevas van aquí)
     *   Authorization: Bearer <access token del usuario>  (lo único que mira Auth)
     * -> 200 { id, email, … }. Token caducado, mal firmado, de otro proyecto o de un usuario
     * borrado/bloqueado -> 4xx: null. 429, 5xx, red o tiempo: rechaza (no es «sin sesión»).
     */
    async usuarioDeToken(token) {
      if (typeof token !== 'string' || token === '') return null
      let u
      try {
        u = await pedir('user', { method: 'GET', api: 'auth', token })
      } catch (e) {
        const m = typeof e?.codigo === 'string' ? /^http_(\d{3})/.exec(e.codigo) : null
        const status = m ? Number(m[1]) : 0
        if (status >= 400 && status < 500 && status !== 429) return null
        throw e
      }
      const id = typeof u?.id === 'string' && UUID.test(u.id) ? u.id : null
      if (!id) throw new ErrorBase('respuesta_rara')
      return { id }
    },

    /**
     * [{ local_id, papel }] de un usuario: los de sus filas de tobook_miembros. Dueño -> todos los
     * locales de esa cuenta; encargado -> su local. Misma regla que tobook_locales_de_usuario() en
     * supabase/tobook_pieza1.sql (aquí con la clave del servidor, que no tiene auth.uid()).
     */
    async accesosDeUsuario(usuario_id) {
      const u = typeof usuario_id === 'string' ? usuario_id.trim() : ''
      if (!UUID.test(u)) return []
      const miembros = await pedir(`tobook_miembros?select=papel,cuenta_id,local_id&usuario_id=eq.${encodeURIComponent(u)}`, { method: 'GET' })
      if (!Array.isArray(miembros)) throw new ErrorBase('respuesta_rara')
      const cuentasDueno = [...new Set(miembros.filter((m) => m?.papel === 'dueno' && UUID.test(String(m.cuenta_id))).map((m) => m.cuenta_id))]
      const accesos = []
      if (cuentasDueno.length) {
        const locales = await pedir(`tobook_locales?select=id&cuenta_id=in.(${cuentasDueno.map(encodeURIComponent).join(',')})`, { method: 'GET' })
        if (!Array.isArray(locales)) throw new ErrorBase('respuesta_rara')
        for (const l of locales) if (typeof l?.id === 'string') accesos.push({ local_id: l.id, papel: 'dueno' })
      }
      for (const m of miembros) {
        if (m?.papel === 'encargado' && typeof m.local_id === 'string') accesos.push({ local_id: m.local_id, papel: 'encargado' })
      }
      return accesos
    },

    /**
     * Cancela UNA reserva confirmada por su id, SOLO si es de ese local (el filtro local_id va en la
     * misma escritura: una reserva de otro local no se toca nunca). Un solo UPDATE en la base.
     * -> { ok:true } | { ok:true, ya_estaba:true } (ya estaba cancelada) | { ok:false, motivo:'no_encontrada' }
     *    | { ok:false, motivo:'cambiada' } (se cambió por otra reserva, que sigue confirmada)
     * Doc de PostgREST v14 «Tables and Views → Update» y «Preferences → return=representation»
     * (Context7, 7-dic-2026): PATCH /tabla?filtros con el cuerpo de columnas; con
     * return=representation devuelve las filas tocadas (lista vacía si ninguna cumple los filtros).
     */
    async cancelarPorId(local_id, reserva_id) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(id)) return { ok: false, motivo: 'no_encontrada' }
      const filtro = `id=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}`
      const tocadas = await pedir(`tobook_reservas?${filtro}&estado=eq.confirmada&select=id`, {
        method: 'PATCH',
        body: JSON.stringify({ estado: 'cancelada', cancelada_en: new Date().toISOString() }),
        prefer: 'return=representation',
      })
      if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
      if (tocadas.length > 0) return { ok: true }
      // ¿Ya estaba cancelada (doble pulsación)? Solo lectura, del mismo local.
      const filas = await pedir(`tobook_reservas?${filtro}&select=estado&limit=1`, { method: 'GET' })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      if (filas[0]?.estado !== 'cancelada') return { ok: false, motivo: 'no_encontrada' }
      // Cancelada porque se CAMBIÓ (tobook_cambiar anula la vieja y crea otra con sustituye_a = la
      // vieja): la reserva sigue viva con otro id. Decir «ya estaba cancelada» sería confirmar una
      // cancelación que no ha ocurrido (panel sin refrescar, o el agente cambiándola a la vez).
      const nuevas = await pedir(
        `tobook_reservas?sustituye_a=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&select=id&limit=1`,
        { method: 'GET' }
      )
      if (!Array.isArray(nuevas)) throw new ErrorBase('respuesta_rara')
      return nuevas.length > 0 ? { ok: false, motivo: 'cambiada' } : { ok: true, ya_estaba: true }
    },

    /** Marca (o desmarca) «no se presentó» en una reserva confirmada de ESE local. -> { ok } */
    async marcarNoPresentado(local_id, reserva_id, valor) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(id) || typeof valor !== 'boolean') return { ok: false, motivo: 'no_encontrada' }
      const tocadas = await pedir(
        `tobook_reservas?id=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&estado=eq.confirmada&select=id`,
        { method: 'PATCH', body: JSON.stringify({ no_presentado: valor }), prefer: 'return=representation' }
      )
      if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
      return tocadas.length > 0 ? { ok: true } : { ok: false, motivo: 'no_encontrada' }
    },

    // ─── panel, día a día (pieza 3, tarea 3; tablas en supabase/tobook_pieza3.sql) ─────────
    //
    // Toda escritura por id lleva el filtro local_id EN LA MISMA PETICIÓN: un id de otro local no
    // toca nada (lista vacía = no_encontrada). Doc de PostgREST v14 «Tables and Views → Update,
    // Delete, Upsert / On Conflict» (Context7, 9-dic-2026): on_conflict admite varias columnas
    // separadas por comas (la clave única entera); DELETE con filtros borra solo lo que cumple.

    /**
     * La reserva de ESE local por su id, para reactivarla: { id, fecha, hora, comensales, estado,
     * origen, sustituida } o null. sustituida = otra reserva la sustituye (se cambió, no se canceló).
     */
    async reservaPorId(local_id, reserva_id) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(id)) return null
      const filas = await pedir(
        `tobook_reservas?select=id,fecha,hora,comensales,estado,origen&id=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&limit=1`,
        { method: 'GET' }
      )
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      const r = filas[0] ?? null
      if (r === null) return null
      if (!esLocal(r)) throw new ErrorBase('respuesta_rara')
      let sustituida = false
      if (r.estado === 'cancelada') {
        const nuevas = await pedir(
          `tobook_reservas?select=id&sustituye_a=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&limit=1`,
          { method: 'GET' }
        )
        if (!Array.isArray(nuevas)) throw new ErrorBase('respuesta_rara')
        sustituida = nuevas.length > 0
      }
      return { id: r.id, fecha: r.fecha, hora: r.hora, comensales: r.comensales, estado: r.estado, origen: r.origen, sustituida }
    },

    /**
     * Sustituye nombre, teléfono y/o nota de una reserva NO cancelada de ese local (aunque su hora ya
     * haya pasado). `cambios` solo con esas claves; telefono null = quitarlo, y eso solo en las del
     * personal (el check de la base lo exige igual): el filtro origen=eq.personal va en el PATCH.
     * -> { ok:true } | { ok:false, motivo: 'no_encontrada' | 'cambiada' | 'telefono_obligatorio' }
     */
    async datosReserva(local_id, reserva_id, cambios = {}) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      const id = typeof reserva_id === 'string' ? reserva_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(id)) return { ok: false, motivo: 'no_encontrada' }
      const cuerpo = {}
      for (const k of DATOS_RESERVA) if (Object.hasOwn(cambios ?? {}, k)) cuerpo[k] = cambios[k]
      if (Object.keys(cuerpo).length === 0) throw new ErrorBase('sin_cambios')
      if (cuerpo.nombre !== undefined && textoValido(cuerpo.nombre) === null) throw new ErrorBase('sin_nombre')
      if (cuerpo.telefono !== undefined && cuerpo.telefono !== null && !(typeof cuerpo.telefono === 'string' && TELEFONO_BASE.test(cuerpo.telefono))) {
        throw new ErrorBase('telefono_no_valido')
      }
      const quitaTelefono = Object.hasOwn(cuerpo, 'telefono') && cuerpo.telefono === null
      const filtro = `id=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}`
      const tocadas = await pedir(
        `tobook_reservas?${filtro}&estado=neq.cancelada${quitaTelefono ? '&origen=eq.personal' : ''}&select=id`,
        { method: 'PATCH', body: JSON.stringify(cuerpo), prefer: 'return=representation' }
      )
      if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
      if (tocadas.length > 0) return { ok: true }
      // No se tocó: ¿por qué? (solo lectura, del mismo local)
      const filas = await pedir(`tobook_reservas?${filtro}&select=estado,origen&limit=1`, { method: 'GET' })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      const r = filas[0]
      if (!esLocal(r)) return { ok: false, motivo: 'no_encontrada' }
      if (r.estado !== 'cancelada') return quitaTelefono ? { ok: false, motivo: 'telefono_obligatorio' } : { ok: false, motivo: 'no_encontrada' }
      const nuevas = await pedir(
        `tobook_reservas?select=id&sustituye_a=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&limit=1`,
        { method: 'GET' }
      )
      if (!Array.isArray(nuevas)) throw new ErrorBase('respuesta_rara')
      return { ok: false, motivo: nuevas.length > 0 ? 'cambiada' : 'no_encontrada' }
    },

    /**
     * rpc tobook_reactivar (supabase/tobook_pieza3.sql, solo service_role): devuelve una cancelada a
     * confirmada si cabe, con el mismo bloqueo que tobook_reservar. Devuelve su jsonb tal cual:
     * {ok:true, reserva_id} | {ok:false, motivo:'no_encontrada'|'cambiada'|'sin_aforo'|'local_desconocido', …}
     */
    async reactivar(p = {}) {
      const r = await rpc('tobook_reactivar', {
        p_local: p.local_id,
        p_reserva: p.reserva_id,
        p_aforo: p.aforo,
        p_desde: p.desde,
        p_hasta: p.hasta,
        p_forzar: p.forzar === true,
      })
      if (r !== null && (typeof r !== 'object' || Array.isArray(r))) throw new ErrorBase('respuesta_rara')
      return r
    },

    /** Marca (valor true) o desmarca un pendiente de ESE local. -> { ok } | { ok:false, motivo:'no_encontrada' } */
    async pendienteAtendido(local_id, pendiente_id, valor, usuario_id, instante) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      const id = typeof pendiente_id === 'string' ? pendiente_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(id) || typeof valor !== 'boolean') return { ok: false, motivo: 'no_encontrada' }
      const cambio = valor
        ? { atendido_en: instante, atendido_por: typeof usuario_id === 'string' && UUID.test(usuario_id) ? usuario_id : null }
        : { atendido_en: null, atendido_por: null }
      if (valor && !(typeof instante === 'string' && !Number.isNaN(Date.parse(instante)))) throw new ErrorBase('instante_no_valido')
      const tocadas = await pedir(
        `tobook_pendientes?id=eq.${encodeURIComponent(id)}&local_id=eq.${encodeURIComponent(local)}&select=id`,
        { method: 'PATCH', body: JSON.stringify(cambio), prefer: 'return=representation' }
      )
      if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
      return tocadas.length > 0 ? { ok: true } : { ok: false, motivo: 'no_encontrada' }
    },

    /**
     * Nota fija de un contacto (tobook_contactos_notas, clave local_id + telefono). nota null = se
     * borra. El teléfono ya normalizado (mismo formato que tobook_reservas.telefono).
     */
    async notaContacto(local_id, telefono, nota, usuario_id, instante) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (typeof telefono !== 'string' || !TELEFONO_BASE.test(telefono)) throw new ErrorBase('telefono_no_valido')
      const filtro = `local_id=eq.${encodeURIComponent(local)}&telefono=eq.${encodeURIComponent(telefono)}`
      if (nota === null) {
        await pedir(`tobook_contactos_notas?${filtro}`, { method: 'DELETE', prefer: 'return=minimal', sinCuerpo: true })
        return
      }
      if (textoValido(nota) === null || nota.length > 500) throw new ErrorBase('nota_no_valida')
      await pedir('tobook_contactos_notas?on_conflict=local_id,telefono', {
        method: 'POST',
        body: JSON.stringify({
          local_id: local,
          telefono,
          nota,
          actualizado_en: instante,
          actualizado_por: typeof usuario_id === 'string' && UUID.test(usuario_id) ? usuario_id : null,
        }),
        prefer: 'resolution=merge-duplicates,return=minimal',
        sinCuerpo: true,
      })
    },

    /** Número de reservas confirmadas de ese local en el turno [desde, hasta) de ese día. */
    async reservasEnTurno(local_id, fecha, desde, hasta) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (!FECHA_ISO.test(String(fecha)) || !HORA.test(String(desde)) || !HORA.test(String(hasta))) throw new ErrorBase('datos_no_validos')
      const filas = await pedir(
        `tobook_reservas?select=id&local_id=eq.${encodeURIComponent(local)}&fecha=eq.${fecha}&estado=eq.confirmada` +
          `&hora=gte.${desde}&hora=lt.${hasta}`,
        { method: 'GET' }
      )
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      return filas.length
    },

    /**
     * Bloquea (valor true) o desbloquea un turno de un día (tobook_bloqueos, única por local, fecha
     * y desde). Bloquear dos veces no duplica (ignore-duplicates); desbloquear uno que no existe no
     * falla (DELETE sin filas).
     * Desbloquear borra TODOS los bloqueos de ese día que se solapan con el turno [desde, hasta), no
     * solo el de ese `desde` exacto: es lo mismo que mira el agente (turnoBloqueado, aforo.js). Así, si
     * el turno cambió de hora después de bloquearlo (cena bloqueada a las 20:30 y adelantada a las
     * 20:00), desbloquear lo quita de verdad en vez de contestar ok sin cambiar nada.
     */
    async bloquearTurno(p = {}) {
      const local = typeof p.local_id === 'string' ? p.local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (!FECHA_ISO.test(String(p.fecha)) || !HORA.test(String(p.desde)) || !HORA.test(String(p.hasta)) || typeof p.valor !== 'boolean') {
        throw new ErrorBase('datos_no_validos')
      }
      if (!p.valor) {
        await pedir(`tobook_bloqueos?local_id=eq.${encodeURIComponent(local)}&fecha=eq.${p.fecha}&desde=lt.${p.hasta}&hasta=gt.${p.desde}`, {
          method: 'DELETE',
          prefer: 'return=minimal',
          sinCuerpo: true,
        })
        return
      }
      await pedir('tobook_bloqueos?on_conflict=local_id,fecha,desde', {
        method: 'POST',
        body: JSON.stringify({
          local_id: local,
          fecha: p.fecha,
          desde: p.desde,
          hasta: p.hasta,
          creado_por: typeof p.usuario_id === 'string' && UUID.test(p.usuario_id) ? p.usuario_id : null,
        }),
        prefer: 'resolution=ignore-duplicates,return=minimal',
        sinCuerpo: true,
      })
    },

    // ─── mapa de mesas (supabase/tobook_mesas.sql) ────────────────────────────────────────

    /**
     * rpc tobook_guardar_plano: el plano entero de un local (ya limpio, servidor/lib/mesas.js).
     * Devuelve su jsonb tal cual: {ok:true, zonas, mesas, sin_mesa} | {ok:false, motivo:'nombre_repetido'
     * |'no_encontrada'|'local_desconocido', …}
     */
    async guardarPlano(local_id, plano) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (!esLocal(plano) || !Array.isArray(plano.zonas)) throw new ErrorBase('datos_no_validos')
      const r = await rpc('tobook_guardar_plano', { p_local: local, p_plano: plano })
      if (!esLocal(r)) throw new ErrorBase('respuesta_rara')
      return r
    },

    /**
     * rpc tobook_poner_mesa: cambia la mesa de una reserva confirmada de ESE local (mesa_id null =
     * sin mesa). Devuelve su jsonb tal cual: {ok:true, mesa_id} | {ok:false, motivo:'no_encontrada'
     * |'mesa_no_existe'|'mesa_pequena'|'mesa_ocupada'|'local_desconocido', …}
     */
    async ponerMesa(p = {}) {
      const local = typeof p.local_id === 'string' ? p.local_id.trim() : ''
      const reserva = typeof p.reserva_id === 'string' ? p.reserva_id.trim() : ''
      const mesa = p.mesa_id === null ? null : typeof p.mesa_id === 'string' ? p.mesa_id.trim() : ''
      if (!UUID.test(local) || !UUID.test(reserva) || (mesa !== null && !UUID.test(mesa))) throw new ErrorBase('datos_no_validos')
      const r = await rpc('tobook_poner_mesa', { p_local: local, p_reserva: reserva, p_mesa: mesa, p_forzar: p.forzar === true })
      if (!esLocal(r)) throw new ErrorBase('respuesta_rara')
      return r
    },

    // ─── panel, rutas del dueño (pieza 3, tarea 4) ────────────────────────────────────────
    //
    // Las escrituras llevan su filtro (id del local; id, cuenta y papel del miembro) en la misma
    // petición. Los usuarios se crean y buscan con la API de administración de Supabase Auth
    // (/auth/v1/admin/users), con la clave secreta en `apikey` y SIN Authorization: las claves
    // nuevas (sb_secret_…) no son JWT y la pasarela entra como service_role (doc de Supabase
    // «Migrating to new API keys» y código de supabase/auth admin.go, Context7, 9-dic-2026).

    /**
     * Cambia columnas de un local (la ruta ya ha filtrado cuáles). -> { ok:true } | no_encontrada.
     * Un check de la base (turnos, extras, cómo llegar, aviso) rechaza con ErrorBase http_400_23514.
     */
    async actualizarLocal(local_id, cambios) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      if (!UUID.test(local)) return { ok: false, motivo: 'no_encontrada' }
      if (!esLocal(cambios) || Object.keys(cambios).length === 0) throw new ErrorBase('sin_cambios')
      const tocadas = await pedir(`tobook_locales?id=eq.${encodeURIComponent(local)}&select=id`, {
        method: 'PATCH',
        body: JSON.stringify(cambios),
        prefer: 'return=representation',
      })
      if (!Array.isArray(tocadas)) throw new ErrorBase('respuesta_rara')
      return tocadas.length > 0 ? { ok: true } : { ok: false, motivo: 'no_encontrada' }
    },

    /**
     * [{ fecha, hora }] de TODAS las reservas confirmadas del local desde esa fecha (incluida).
     * PostgREST corta en silencio en db-max-rows (1000 en Supabase): se pide por páginas, en orden
     * fijo, hasta una página vacía (así tampoco se queda corta si el corte es menor que la página).
     * Si una página falla, la excepción sube: nunca una lista corta (el aviso hay_afectadas se fía).
     */
    async reservasDesde(local_id, fecha) {
      const local = typeof local_id === 'string' ? local_id.trim() : ''
      if (!UUID.test(local)) throw new ErrorBase('sin_local')
      if (!FECHA_ISO.test(String(fecha))) throw new ErrorBase('fechas_no_validas')
      const todas = []
      for (let pagina = 0; ; pagina++) {
        if (pagina >= MAX_PAGINAS_RESERVAS) throw new ErrorBase('demasiadas_reservas')
        const filas = await pedir(
          `tobook_reservas?select=fecha,hora&local_id=eq.${encodeURIComponent(local)}&estado=eq.confirmada&fecha=gte.${fecha}` +
            `&order=fecha.asc,hora.asc,id.asc&limit=${PAGINA_RESERVAS}&offset=${todas.length}`,
          { method: 'GET' }
        )
        if (!Array.isArray(filas) || !filas.every(esLocal)) throw new ErrorBase('respuesta_rara')
        if (filas.length === 0) return todas
        for (const f of filas) todas.push({ fecha: f.fecha, hora: f.hora })
      }
    },

    /** Filas de tobook_miembros de una cuenta: [{ id, usuario_id, cuenta_id, papel, local_id, email }]. */
    async miembrosDeCuenta(cuenta_id) {
      const cuenta = typeof cuenta_id === 'string' ? cuenta_id.trim() : ''
      if (!UUID.test(cuenta)) throw new ErrorBase('sin_cuenta')
      const filas = await pedir(
        `tobook_miembros?select=${COLUMNAS_MIEMBRO}&cuenta_id=eq.${encodeURIComponent(cuenta)}&order=creado_en.asc`,
        { method: 'GET' }
      )
      if (!Array.isArray(filas) || !filas.every(esLocal)) throw new ErrorBase('respuesta_rara')
      return filas
    },

    /** La fila de tobook_miembros con ese id, o null. */
    async miembroPorId(miembro_id) {
      const id = typeof miembro_id === 'string' ? miembro_id.trim() : ''
      if (!UUID.test(id)) return null
      const filas = await pedir(`tobook_miembros?select=${COLUMNAS_MIEMBRO}&id=eq.${encodeURIComponent(id)}&limit=1`, { method: 'GET' })
      if (!Array.isArray(filas)) throw new ErrorBase('respuesta_rara')
      const m = filas[0] ?? null
      if (m !== null && !esLocal(m)) throw new ErrorBase('respuesta_rara')
      return m
    },

    /**
     * Da de alta una fila de tobook_miembros. -> { ok:true } | { ok:false, motivo:'ya_esta' } si ya
     * existe (único por usuario, cuenta y local: 409 con código 23505).
     */
    async anadirMiembro(fila = {}) {
      try {
        await pedir('tobook_miembros', {
          method: 'POST',
          body: JSON.stringify({
            usuario_id: fila.usuario_id,
            cuenta_id: fila.cuenta_id,
            papel: fila.papel,
            local_id: fila.local_id ?? null,
            email: fila.email ?? null,
          }),
          prefer: 'return=minimal',
          sinCuerpo: true,
        })
      } catch (e) {
        if (e?.codigo === 'http_409_23505') return { ok: false, motivo: 'ya_esta' }
        throw e
      }
      return { ok: true }
    },

    /**
     * Borra la fila de un ENCARGADO de esa cuenta (no el usuario de Auth). Un dueño o un miembro de
     * otra cuenta no se tocan: los filtros van en el mismo DELETE. -> { ok:true } | no_encontrada
     */
    async quitarMiembro(miembro_id, cuenta_id) {
      const id = typeof miembro_id === 'string' ? miembro_id.trim() : ''
      const cuenta = typeof cuenta_id === 'string' ? cuenta_id.trim() : ''
      if (!UUID.test(id) || !UUID.test(cuenta)) return { ok: false, motivo: 'no_encontrada' }
      const borradas = await pedir(
        `tobook_miembros?id=eq.${encodeURIComponent(id)}&cuenta_id=eq.${encodeURIComponent(cuenta)}&papel=eq.encargado&select=id`,
        { method: 'DELETE', prefer: 'return=representation' }
      )
      if (!Array.isArray(borradas)) throw new ErrorBase('respuesta_rara')
      return borradas.length > 0 ? { ok: true } : { ok: false, motivo: 'no_encontrada' }
    },

    /**
     * Usuario de Supabase Auth con ese correo (ya en minúsculas), o null.
     * GET /auth/v1/admin/users?filter=<texto>: Auth busca con `email LIKE %texto%` (un «_» o un «%»
     * del correo valen de comodín), así que de lo que devuelve solo vale la coincidencia exacta.
     */
    async usuarioPorEmail(email) {
      const e = typeof email === 'string' ? email.trim().toLowerCase() : ''
      if (!e) return null
      const r = await pedir(`admin/users?filter=${encodeURIComponent(e)}&page=1&per_page=50`, { method: 'GET', api: 'auth' })
      if (!esLocal(r) || !Array.isArray(r.users)) throw new ErrorBase('respuesta_rara')
      const u = r.users.find((x) => typeof x?.email === 'string' && x.email.toLowerCase() === e)
      if (!u) return null
      if (typeof u.id !== 'string' || !UUID.test(u.id)) throw new ErrorBase('respuesta_rara')
      return { id: u.id }
    },

    /**
     * Crea un usuario de Supabase Auth con el correo YA CONFIRMADO (email_confirm:true; sin
     * contraseña, Auth pone una al azar que nadie usa: se entra con el código de 6 cifras) y sin
     * mandarle ningún correo. -> { id }. Si el correo ya existe, Auth contesta 422 (email_exists).
     */
    async crearUsuarioConfirmado(email) {
      const e = typeof email === 'string' ? email.trim().toLowerCase() : ''
      if (!e) throw new ErrorBase('sin_email')
      const u = await pedir('admin/users', { method: 'POST', api: 'auth', body: JSON.stringify({ email: e, email_confirm: true }) })
      if (!esLocal(u) || typeof u.id !== 'string' || !UUID.test(u.id)) throw new ErrorBase('respuesta_rara')
      return { id: u.id }
    },
  }
}
