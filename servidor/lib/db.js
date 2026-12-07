// Acceso a Supabase por PostgREST, con fetch nativo (sin SDK).
//
//   crearDb({ url, clave, fetch?, timeoutMs? })
//     -> { obtenerLocalPorNumero, obtenerLocalPorId, ocupacion, reservar, reservaDeLlamada, cancelar, cambiar,
//          guardarLlamada, apuntarAccion, guardarPendiente }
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

  async function pedir(ruta, init = {}) {
    if (!base || !clave || typeof fetchFn !== 'function') throw new ErrorBase('sin_configuracion')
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
        res = await fetchFn(`${base}/rest/v1/${ruta}`, {
          method: init.method,
          ...(init.body !== undefined ? { body: init.body } : {}),
          headers: {
            apikey: clave,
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

    /** rpc tobook_reservar: comprueba aforo y guarda en una sola operación. Devuelve su jsonb tal cual. */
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
        p_fecha_original: p.fecha_original,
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
  }
}
