// Piezas comunes de las rutas del agente (disponibilidad, reservar, cancelar, cambiar, recado).
//
// Contrato de cada ruta: fn({ rawBody, headers, deps }) -> Promise<{ status, body, call_id? }>
//   deps = { db, avisar, env: { RETELL_API_KEY }, ahora?: () => Date }
// Orden: firma (401) -> JSON (400) -> local de la llamada (localDeLlamada en local.js: por el número
// marcado; en llamadas web, por la metadata). Llamada sin local o local sin destino de aviso = fallo
// del sistema (errorBase): nunca reserva y avisa al respaldo/guardia. Local en impago, de baja o
// desactivado (modoDe = 'solo_recados'): tampoco reserva (soloRecados) y el agente toma recado.
// Los resultados de negocio (también los fallos) salen con 200 y un `mensaje_para_agente`.

import { verificarRetell, extraerLlamada } from './retell.js'
import { comprobarHueco, ocupadosEnTurno, calcularAlternativas } from './aforo.js'
import { diaSemanaDe, esFechaValida, esHoraValida, normalizarHora, sumarDias, ahoraEnMadrid } from './fechas.js'
import { tieneDestinoAviso } from './aviso.js'
import { enSegundoPlano, dormir } from './pendientes.js'
import { leerTelefono, esNumeroOculto } from './telefono.js'
import { localDeLlamada, numeroDeLlamada } from './local.js'
import { modoDe } from './ficha.js'

export const respuesta = (status, body, call_id = null) => ({ status, body, call_id })

// ─── memoria del proceso (un solo proceso en Railway; se pierde al reiniciar) ─────────

const HORAS = 3600_000
const MAX_ENTRADAS = 5000

function crearMemoria(ttlMs) {
  const m = new Map()
  const limpiar = (ahora) => {
    for (const [k, v] of m) if (ahora - v.ts > ttlMs) m.delete(k)
    while (m.size > MAX_ENTRADAS) m.delete(m.keys().next().value)
  }
  return {
    get(k) {
      const v = m.get(k)
      if (!v) return undefined
      if (Date.now() - v.ts > ttlMs) {
        m.delete(k)
        return undefined
      }
      return v.valor
    },
    set(k, valor) {
      m.delete(k)
      m.set(k, { valor, ts: Date.now() })
      if (m.size > MAX_ENTRADAS) limpiar(Date.now())
    },
    delete: (k) => m.delete(k),
    has(k) {
      return this.get(k) !== undefined
    },
  }
}

// Último local activo visto por número marcado (+34…): SOLO para el camino de emergencia (recado y
// aviso sin_confirmar) cuando la base no contesta. Nunca se usa para reservar ni para cancelar.
// Las llamadas web no tienen número: con la base caída van a la guardia «*».
const localesConocidos = crearMemoria(24 * HORAS)
// Avisos ya mandados (para no repetirlos si el agente o Retell reintentan). Claves:
//   nueva:<call_id>:<reserva_id>              una reserva confirmada se avisa una vez
//   sin_confirmar:<call_id>:<huella>          un pedido fallido se avisa una vez (por contenido)
//   hubo_sin_confirmar:<call_id>              en esta llamada salió algún sin_confirmar
export const avisosEnviados = crearMemoria(12 * HORAS)

/** Huella del pedido para deduplicar el sin_confirmar: mismo día, hora y personas = mismo aviso. */
export function huellaPedido(p) {
  const f = (v) => (v === null || v === undefined ? '' : String(v).trim().toLowerCase())
  return [f(p?.fecha), f(horaPedida(p?.hora) ?? p?.hora), f(p?.comensales)].join('|')
}
export const claveSinConfirmar = (call_id, pedido) => (call_id ? `sin_confirmar:${call_id}:${huellaPedido(pedido)}` : null)
export const claveHuboSinConfirmar = (call_id) => (call_id ? `hubo_sin_confirmar:${call_id}` : null)

// Avisos de emergencia en curso (misma clave): una segunda petición espera el resultado REAL
// de la primera en vez de suponer que salió.
const avisosEnVuelo = new Map()

/**
 * Manda un aviso de emergencia (sin_confirmar, «no se pudo cancelar»…) una sola vez por clave.
 * Devuelve true SOLO si salió por algún canal (SMS o correo), propio o de una petición anterior.
 * Si no salió, la clave no queda marcada: un reintento vuelve a intentarlo.
 * clave null = sin deduplicar (se manda siempre).
 */
export async function avisarUnaVez({ clave, enviar, ruta, call_id, fase }) {
  if (clave && avisosEnviados.has(clave)) return true
  if (clave && avisosEnVuelo.has(clave)) return avisosEnVuelo.get(clave)
  const envio = (async () => {
    try {
      const r = await enviar()
      return Boolean(r?.sms || r?.correo)
    } catch (e) {
      registrarFallo(ruta, call_id, fase, e)
      return false
    }
  })()
  if (clave) avisosEnVuelo.set(clave, envio)
  try {
    const salio = await envio
    if (salio && clave) avisosEnviados.set(clave, true)
    return salio
  } finally {
    if (clave) avisosEnVuelo.delete(clave)
  }
}

// ─── respaldo para avisar SIN la base ───────────────────────────────────────────────
//
// Si la base no contesta y el local no está en la memoria (proceso recién arrancado o
// redeploy), hay que saber igualmente a quién mandar el «sin_confirmar» o el recado. Sale de la
// variable de entorno LOCALES_RESPALDO (JSON), que no depende de la base. Va por NÚMERO MARCADO
// (el mismo e164 que en tobook_numeros), porque hay un solo agente para todos los locales:
//   {"+34960000001": {"nombre":"La Demo","telefono_aviso":"+34600…","email_aviso":"dueno@…"},
//    "*":            {"nombre":"tobook","telefono_aviso":"+34…","email_aviso":"…"}}
// "*" es el contacto de guardia para números que no estén en la lista y para llamadas sin número
// (llamada web); el aviso lleva el número para saber de qué local es.
// Este «local» solo sirve para AVISAR: no tiene id ni turnos y nunca se usa para reservar.

let respaldoCache = { texto: undefined, mapa: {} }
function mapaRespaldo(env) {
  const texto = typeof env?.LOCALES_RESPALDO === 'string' ? env.LOCALES_RESPALDO : ''
  if (texto === respaldoCache.texto) return respaldoCache.mapa
  let mapa = {}
  if (texto.trim() !== '') {
    try {
      const v = JSON.parse(texto)
      if (v && typeof v === 'object' && !Array.isArray(v)) mapa = v
      else throw new Error('forma')
    } catch {
      console.error(JSON.stringify({ nivel: 'error', fase: 'respaldo', error: 'LOCALES_RESPALDO_no_valido' }))
    }
  }
  respaldoCache = { texto, mapa }
  return mapa
}

const textoDe = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * Datos de aviso para un número marcado sin tocar la base: memoria -> LOCALES_RESPALDO -> "*" -> vacío.
 * numero null (llamada web, sin número): directamente la guardia «*».
 * sinMemoria: no usar el último local visto (p. ej. si ese local no tiene destino de aviso).
 */
export function localDeRespaldo(numero, env, opciones) {
  const { sinMemoria = false } = opciones ?? {}
  const clave = textoDe(numero)
  const conocido = sinMemoria || !clave ? undefined : localesConocidos.get(clave)
  if (conocido) return conocido
  const mapa = mapaRespaldo(env)
  const propio = clave && clave !== '*' && Object.hasOwn(mapa, clave) ? mapa[clave] : null
  const guardia = Object.hasOwn(mapa, '*') ? mapa['*'] : null
  const cfg = propio && typeof propio === 'object' ? propio : guardia && typeof guardia === 'object' ? guardia : null
  if (!cfg) {
    // Sin respaldo configurado: el aviso se intenta igual (aviso.js dirá que no hay destino) y
    // queda escrito en el registro para que se vea.
    console.error(JSON.stringify({ nivel: 'error', fase: 'respaldo', error: 'sin_respaldo_para_numero' }))
  }
  const nombre = textoDe(cfg?.nombre)
  return {
    id: null,
    respaldo: true,
    numero: clave,
    nombre: cfg && cfg === propio ? nombre ?? `número ${clave}` : `${nombre ?? 'tobook'} (${queNumero(clave)})`,
    telefono_aviso: textoDe(cfg?.telefono_aviso),
    email_aviso: textoDe(cfg?.email_aviso),
  }
}

const queNumero = (numero) => (numero ? `número ${numero}` : 'sin número marcado')

/** El contacto de guardia («*» de LOCALES_RESPALDO), o null si no hay. Solo para AVISAR. */
export function localDeGuardia(numero, env) {
  const mapa = mapaRespaldo(env)
  const g = Object.hasOwn(mapa, '*') ? mapa['*'] : null
  if (!g || typeof g !== 'object') return null
  const clave = textoDe(numero)
  return {
    id: null,
    respaldo: true,
    numero: clave,
    nombre: `${textoDe(g.nombre) ?? 'tobook'} (${queNumero(clave)})`,
    telefono_aviso: textoDe(g.telefono_aviso),
    email_aviso: textoDe(g.email_aviso),
  }
}

const mismoDestino = (a, b) =>
  textoDe(a?.telefono_aviso) === textoDe(b?.telefono_aviso) && textoDe(a?.email_aviso) === textoDe(b?.email_aviso)

/**
 * Envía un aviso de EMERGENCIA (sin_confirmar, «no se pudo cancelar», recado…) al local y, si no
 * sale por ningún canal (móvil mal escrito, correo que rebota, proveedor caído), a la guardia «*»
 * de LOCALES_RESPALDO. Es el `enviar` de avisarUnaVez en todos los avisos de emergencia: el pedido
 * tiene que llegar a ALGUIEN (regla 1), igual que los avisos «nueva» (avisarEnSegundoPlano).
 * Aquí no hay reintentos con espera: el agente está esperando la respuesta en la llamada.
 * Si el local ya ES la guardia (respaldo «*»), no se repite el mismo envío.
 * -> el resultado de avisar ({sms, correo}) del destino por el que salió (o del último intento).
 */
export async function enviarConGuardia({ deps, local, datos, tipo, ruta, call_id, fase, numero = null }) {
  let r = null
  try {
    r = await deps.avisar(local, datos, tipo)
  } catch (e) {
    registrarFallo(ruta, call_id, fase, e)
  }
  if (r?.sms || r?.correo) return r
  const guardia = localDeGuardia(local?.numero ?? numero, deps?.env)
  if (!guardia || mismoDestino(guardia, local)) {
    registrarFallo(ruta, call_id, `${fase}_PERDIDO`, { name: 'aviso_no_salio' })
    return r ?? { sms: false, correo: false }
  }
  registrarFallo(ruta, call_id, `${fase}_a_guardia`, { name: 'aviso_no_salio' })
  return deps.avisar({ ...guardia, nombre: `${guardia.nombre} · ${local?.nombre ?? ''}` }, datos, tipo)
}

// ─── registro sin datos personales ───────────────────────────────────────────────────

export function registrarFallo(ruta, call_id, fase, e) {
  console.error(
    JSON.stringify({
      nivel: 'error',
      ruta,
      call_id: call_id ?? null,
      fase,
      error: e?.name === 'ErrorBase' ? e.codigo : e?.name === 'AbortError' ? 'timeout' : e?.name || 'error',
    })
  )
}

// ─── entrada común ───────────────────────────────────────────────────────────────────

/**
 * Firma, JSON y local. Devuelve:
 *   { fin }                                  respuesta ya decidida (401/400)
 *   { llamada, local, ahora, referencia }    todo bien (referencia: inicio de la llamada, para fechas)
 *   { llamada, ahora, referencia, errorBase, localConocido }   la base falló, el agente no tiene
 *       local activo o el local no tiene destino de aviso; localConocido = datos para AVISAR
 *       (memoria o LOCALES_RESPALDO / guardia «*»), nunca para reservar
 */
export async function abrir(ruta, { rawBody, headers, deps }) {
  const env = deps?.env ?? {}
  if (!verificarRetell(rawBody, headers, env.RETELL_API_KEY)) {
    return { fin: respuesta(401, { ok: false, error: 'no_autorizado' }) }
  }
  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return { fin: respuesta(400, { ok: false, error: 'json_no_valido' }) }
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { fin: respuesta(400, { ok: false, error: 'json_no_valido' }) }
  }
  const llamada = extraerLlamada(payload)
  let ahora = typeof deps?.ahora === 'function' ? deps.ahora() : new Date()
  if (!(ahora instanceof Date)) ahora = new Date(NaN)
  // «Hoy», «mañana», «el sábado» se resuelven contra el INICIO de la llamada, no contra la hora
  // de cada petición: si disponibilidad va a las 23:59 y reservar a las 00:00, los dos dan el
  // mismo día (el que se le repitió al cliente). La validez (pasado, antelación) usa `ahora`.
  const referencia = referenciaDeLlamada(llamada, payload.call, ahora)

  // Llamada sin local (número sin dar de alta, local borrado con el número aún conectado, llamada
  // web sin local): es un FALLO, no un «no existe». Nunca reserva, pero el pedido sale como aviso
  // a los datos de respaldo de ese número o a la guardia «*» (LOCALES_RESPALDO).
  const numero = numeroDeLlamada(llamada)
  const fallo = (nombre, fase, localConocido) => {
    const e = new Error(nombre)
    e.name = nombre
    registrarFallo(ruta, llamada.call_id, fase, e)
    console.error(
      JSON.stringify({
        nivel: 'error', ruta, fase, error: nombre, numero: numeroSeguro(numero), agent_id: agentIdSeguro(llamada.agent_id),
      })
    )
    return { llamada, ahora, referencia, errorBase: e, localConocido }
  }
  try {
    const { local } = await localDeLlamada(llamada, deps)
    if (!local || typeof local !== 'object') {
      if (numero) localesConocidos.delete(numero)
      return fallo('local_desconocido', 'buscar_local', localDeRespaldo(numero, env, { sinMemoria: true }))
    }
    // Impago, baja o desactivado: no se reserva; el agente toma recado (diseño 4.11.3). El recado
    // va al propio restaurante si tiene a dónde (sigue siendo su cliente); si no, al respaldo.
    if (modoDe(local) === 'solo_recados') {
      if (numero) localesConocidos.delete(numero)
      const aviso = tieneDestinoAviso(local) ? local : localDeRespaldo(numero, env, { sinMemoria: true })
      return { ...fallo('local_solo_recados', 'modo_local', aviso), soloRecados: true }
    }
    // Sin ningún destino de aviso (móvil o correo válido) el restaurante no se enteraría de las
    // reservas: no se reserva y el pedido va al respaldo/guardia.
    if (!tieneDestinoAviso(local)) {
      if (numero) localesConocidos.delete(numero)
      const r = localDeRespaldo(numero, env, { sinMemoria: true })
      return fallo('local_sin_destino_aviso', 'destino_local', r)
    }
    if (numero) localesConocidos.set(numero, local)
    // Reglas del local ilegibles (la base lo impide con tobook_turnos_validos, pero si llegara):
    // es un fallo del sistema como cualquier otro. Sus datos de contacto sí sirven para AVISAR.
    if (!reglasLegibles(local)) {
      const e = new Error('local_mal_configurado')
      e.name = 'local_mal_configurado'
      registrarFallo(ruta, llamada.call_id, 'reglas_local', e)
      return { llamada, ahora, referencia, errorBase: e, localConocido: local }
    }
    return { llamada, local, ahora, referencia }
  } catch (e) {
    registrarFallo(ruta, llamada.call_id, 'buscar_local', e)
    return { llamada, ahora, referencia, errorBase: e, localConocido: localDeRespaldo(numero, env) }
  }
}

const agentIdSeguro = (v) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) : null)
const numeroSeguro = (v) => (typeof v === 'string' ? v.replace(/[^0-9+]/g, '').slice(0, 20) : null)

// Primera vez que se vio cada call_id (si Retell no manda start_timestamp utilizable).
const inicioDeLlamadas = crearMemoria(6 * HORAS)
const VENTANA_INICIO = 4 * HORAS

/**
 * Instante contra el que se resuelven las fechas habladas de esta llamada:
 *   1) call.start_timestamp de Retell (ms) si es coherente con `ahora` (no futuro, < 4 h antes);
 *   2) si no, la primera vez que este proceso vio el call_id;
 *   3) sin call_id, `ahora`.
 */
export function referenciaDeLlamada(llamada, call, ahora) {
  const t = ahora.getTime()
  if (!Number.isFinite(t)) return ahora
  const inicio = Number(call?.start_timestamp)
  if (Number.isFinite(inicio) && inicio <= t + 60_000 && t - inicio <= VENTANA_INICIO) {
    return new Date(Math.min(inicio, t))
  }
  if (!llamada?.call_id) return ahora
  const visto = inicioDeLlamadas.get(llamada.call_id)
  if (typeof visto === 'number' && visto <= t && t - visto <= VENTANA_INICIO) return new Date(visto)
  inicioDeLlamadas.set(llamada.call_id, t)
  return ahora
}

/** ¿Se pueden leer los turnos del local? (mismo criterio que tobook_turnos_validos en el SQL) */
export function reglasLegibles(local) {
  if (!Array.isArray(local?.turnos)) return false
  return local.turnos.every(
    (t) =>
      t !== null &&
      typeof t === 'object' &&
      Array.isArray(t.dias) &&
      t.dias.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) &&
      esHoraValida(typeof t.desde === 'string' ? t.desde : '') &&
      esHoraValida(typeof t.hasta === 'string' ? t.hasta : '') &&
      Number.isInteger(t.aforo) &&
      t.aforo > 0
  ) && (local.dias_cerrados === null || local.dias_cerrados === undefined || Array.isArray(local.dias_cerrados))
}

// Las horas de un turno tal como las exige el check de la base: 'HH:MM' de ancho fijo (así el
// orden de texto es el orden horario). Aquí no vale «9:30» ni «14:00:00».
const HORA_TURNO = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

/**
 * ¿Son estos turnos válidos para guardarlos? Las mismas reglas que tobook_turnos_validos
 * (supabase/tobook_fase0.sql, 1b): una lista (vacía vale); cada turno con `dias` no vacío de
 * enteros 1..7, `desde` y `hasta` 'HH:MM' con desde < hasta, `aforo` entero de 1 a 999999; y dos
 * turnos que comparten algún día no se solapan ([desde, hasta) semiabiertos: 13-16 y 16-18 valen).
 * Lo usa /panel/ajustes para contestar `datos_invalidos` con `campo:'turnos'` antes de escribir.
 */
export function turnosValidos(turnos) {
  if (!Array.isArray(turnos)) return false
  const bien = turnos.every(
    (t) =>
      t !== null &&
      typeof t === 'object' &&
      !Array.isArray(t) &&
      Array.isArray(t.dias) &&
      t.dias.length > 0 &&
      t.dias.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) &&
      typeof t.desde === 'string' &&
      typeof t.hasta === 'string' &&
      HORA_TURNO.test(t.desde) &&
      HORA_TURNO.test(t.hasta) &&
      t.desde < t.hasta &&
      Number.isInteger(t.aforo) &&
      t.aforo >= 1 &&
      t.aforo <= 999999
  )
  if (!bien) return false
  for (let i = 0; i < turnos.length; i++) {
    for (let j = i + 1; j < turnos.length; j++) {
      const a = turnos[i]
      const b = turnos[j]
      if (a.dias.some((d) => b.dias.includes(d)) && a.desde < b.hasta && b.desde < a.hasta) return false
    }
  }
  return true
}

// ─── teléfono de confianza (cancelar y cambiar) ─────────────────────────────────────
//
// Para tocar una reserva YA HECHA (cancelar, cambiar) solo vale el número desde el que se llama
// (from_number de Retell): un teléfono dictado lo puede decir cualquiera. Reglas:
//   - sin teléfono dictado, o dictado IGUAL (normalizado) al de la llamada -> se busca por ese
//     teléfono O por esta llamada (call_id): `busqueda` = el de confianza;
//   - dictado DISTINTO, o la llamada no trae from_number válido (llamada web, número oculto)
//     -> `busqueda` = null: SOLO lo hecho en esta llamada. La base NUNCA recibe el dictado.
//   - número oculto: Twilio pone un pseudo-número fijo (+266696687…) que COMPARTEN todos los que
//     ocultan su número. leerTelefono lo da por no válido (NUMEROS_OCULTOS en telefono.js), así que
//     cuenta como «sin from_number»: nadie ve ni toca las reservas de otro número oculto.
/**
 * -> { confianza, dictado, dictadoValido, deConfianza, busqueda }
 *   confianza: from_number normalizado si es válido, si no null
 *   dictado:   el teléfono dictado normalizado (null si no se dictó)
 *   dictadoValido: false si se dictó algo que no es un teléfono (el agente lo vuelve a pedir)
 *   deConfianza: true si no se dictó o coincide con el de la llamada
 *   busqueda:  el teléfono que se puede pasar a la base (el de confianza) o null
 */
export function telefonosDeLlamada(llamada) {
  const from = leerTelefono(llamada?.from_number)
  const confianza = from.valido ? from.telefono : null
  const texto = textoPlano(llamada?.args?.telefono)
  if (!texto) return { confianza, dictado: null, dictadoValido: true, deConfianza: true, busqueda: confianza }
  const d = leerTelefono(texto)
  if (!d.valido) return { confianza, dictado: d.telefono, dictadoValido: false, deConfianza: false, busqueda: null }
  const deConfianza = confianza !== null && d.telefono === confianza
  return { confianza, dictado: d.telefono, dictadoValido: true, deConfianza, busqueda: deConfianza ? confianza : null }
}

/**
 * Cómo se dice al restaurante desde dónde llama: el from_number tal cual si es un teléfono de
 * una persona; si no (vacío, «anonymous», pseudo-número de número oculto, basura), «número oculto».
 */
export const desdeDonde = (llamada) => {
  const t = textoPlano(llamada?.from_number, 30)
  return t && !esNumeroOculto(t) && leerTelefono(t).valido ? t : 'número oculto'
}

// ─── fechas y textos para el agente ──────────────────────────────────────────────────

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre']

/** '2026-12-12' -> 'sábado 12 de diciembre' (con « de 2027» si no es el año en curso). */
export function fechaHablada(fecha, ahora) {
  if (!esFechaValida(fecha)) return null
  const [a, m, d] = fecha.split('-').map(Number)
  let t = `${DIAS[diaSemanaDe(fecha)]} ${d} de ${MESES[m]}`
  try {
    const anioActual = Number(ahoraEnMadrid(ahora).fecha.slice(0, 4))
    if (Number.isFinite(anioActual) && anioActual !== a) t += ` de ${a}`
  } catch {
    /* sin reloj válido: sin año */
  }
  return t
}

const NUMEROS = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez',
  'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte',
  'veintiuno', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve']
const DECENAS = { 3: 'treinta', 4: 'cuarenta', 5: 'cincuenta' }
const minutosEnPalabras = (m) => (m < 30 ? NUMEROS[m] : DECENAS[Math.floor(m / 10)] + (m % 10 ? ` y ${NUMEROS[m % 10]}` : ''))

/**
 * Hora como se dice en un restaurante: '21:30' -> 'las nueve y media de la noche',
 * '14:00' -> 'las dos de la tarde', '13:15' -> 'la una y cuarto de la tarde',
 * '20:45' -> 'las nueve menos cuarto de la noche', '12:00' -> 'las doce del mediodía',
 * '00:00' -> 'las doce de la noche'. Franjas: 0 noche, 1-5 madrugada, 6-11 mañana, 12 mediodía,
 * 13-20 tarde, 21-23 noche (de la hora que se nombra: 20:45 = «las nueve menos cuarto»). Lo que
 * no es una hora -> null. El agente lo dice tal cual: nunca «21:30» ni «veintiuna treinta».
 */
export function horaHablada(v) {
  const t = typeof v === 'string' ? v.trim() : ''
  if (!esHoraValida(t)) return null
  let [h, m] = normalizarHora(t).split(':').map(Number)
  let minutos = ''
  if (m === 15) minutos = ' y cuarto'
  else if (m === 30) minutos = ' y media'
  else if (m === 45) {
    minutos = ' menos cuarto'
    h = (h + 1) % 24
  } else if (m > 0) minutos = ` y ${minutosEnPalabras(m)}`
  const h12 = h % 12 === 0 ? 12 : h % 12
  const franja = h === 0 ? 'de la noche' : h <= 5 ? 'de la madrugada' : h <= 11 ? 'de la mañana' : h === 12 ? 'del mediodía' : h <= 20 ? 'de la tarde' : 'de la noche'
  return `${h12 === 1 ? 'la una' : `las ${NUMEROS[h12]}`}${minutos} ${franja}`
}

/** «a las nueve de la noche» (o «a las 21:00» si la hora no se entiende). */
export const aLaHora = (hora) => {
  const hh = horaHablada(hora)
  return hh ? `a ${hh}` : `a las ${hora}`
}

/** ¿La fecha es hoy o mañana (en Madrid)? Para que el agente lo diga. */
export function diaRelativo(fecha, ahora) {
  try {
    const hoy = ahoraEnMadrid(ahora).fecha
    return { es_hoy: fecha === hoy, es_manana: fecha === sumarDias(hoy, 1) }
  } catch {
    return { es_hoy: false, es_manana: false }
  }
}

/** 'hoy, sábado 12 de diciembre' / 'mañana, …' / 'sábado 19 de diciembre'. */
export function diaParaDecir(fecha, ahora) {
  const fh = fechaHablada(fecha, ahora)
  const { es_hoy, es_manana } = diaRelativo(fecha, ahora)
  return es_hoy ? `hoy, ${fh}` : es_manana ? `mañana, ${fh}` : fh
}

export const textoPlano = (v, max = 500) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : null

/** Hora que manda el agente: '14:00', '9:30', '14:00:00' -> 'HH:MM'; si no, null. */
export const horaPedida = (v) => {
  const t = typeof v === 'string' ? v.trim() : ''
  return esHoraValida(t) ? normalizarHora(t) : null
}

/** 4 o '4' -> 4; si no es un entero positivo, null. */
export function comensalesPedidos(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v
  return Number.isInteger(n) && n > 0 ? n : null
}

export function conHablada(alternativas, ahora) {
  return alternativas.map((a) => ({ fecha: a.fecha, fecha_hablada: fechaHablada(a.fecha, ahora), hora: a.hora, hora_hablada: horaHablada(a.hora) }))
}

export function listaAlternativas(alts) {
  return alts.map((a) => `${a.fecha_hablada} ${a.hora_hablada ? `a ${a.hora_hablada}` : aLaHora(a.hora)}`).join(' o ')
}

/** Reserva para el agente: { fecha, fecha_hablada, hora, hora_hablada, comensales }. */
export const reservaParaAgente = (x, ahora) => {
  const hora = horaPedida(x?.hora) ?? x?.hora ?? null
  return { fecha: x?.fecha ?? null, fecha_hablada: fechaHablada(x?.fecha, ahora), hora, hora_hablada: horaHablada(hora), comensales: x?.comensales ?? null }
}
/** 'sábado 19 de diciembre a las nueve de la noche para 4; …' */
export const leerReservas = (xs) =>
  xs.map((x) => `${x.fecha_hablada} ${x.hora_hablada ? `a ${x.hora_hablada}` : aLaHora(x.hora)} para ${x.comensales}`).join('; ')

// ─── ¿cabe? (lo comparten disponibilidad y reservar) ─────────────────────────────────

const DIAS_ALTERNATIVAS = 7

/**
 * Turnos bloqueados del local entre dos fechas (db.bloqueos, tabla tobook_bloqueos).
 * Una base sin el método (las simuladas de las pruebas de siempre) = sin bloqueos, mismo criterio
 * que reservaDeLlamada en reservar.js. Si existe y falla, o no devuelve una lista, rechaza: quien
 * llama responde motivo 'error' (nunca «cabe» sin saber si el turno está bloqueado).
 */
export async function leerBloqueos(db, localId, desde, hasta) {
  if (typeof db?.bloqueos !== 'function') return []
  const bloqueos = await db.bloqueos(localId, desde, hasta)
  if (!Array.isArray(bloqueos)) throw new Error('bloqueos_ilegibles')
  return bloqueos
}

/**
 * Cambiar una reserva a un turno BLOQUEADO. Bloquear es que no entre más gente (diseño, decisión
 * 4): lo que ya está dentro se puede corregir (nombre, nota, otra hora del mismo turno) o bajar de
 * personas, pero no subir ni meter otra desde fuera. El servidor no sabe dónde está la reserva
 * vieja (la busca tobook_cambiar), así que le pasa como aforo lo que YA hay en el turno, nunca más
 * que el aforo real. La base cuenta el turno SIN la vieja en la misma transacción: si la vieja
 * estaba dentro, cabe con sus personas o menos; si venía de fuera, no cabe nadie. Un cambio que
 * no mueve nada (sin_cambios) la base lo resuelve antes de mirar el aforo.
 * -> aforo para tobook_cambiar (0 = el turno está vacío: la vieja no está dentro y no cabe nadie).
 * Si no se puede leer la ocupación, rechaza: quien llama responde 'error' (nunca «cabe» sin saber).
 */
export async function aforoDeTurnoBloqueado(db, local, fecha, turno) {
  const filas = await db.ocupacion(local.id, fecha, fecha)
  if (!Array.isArray(filas)) throw new Error('ocupacion_ilegible')
  return Math.min(turno.aforo, ocupadosEnTurno(filas, fecha, turno))
}

/**
 * Evalúa el pedido con la ocupación real y los turnos bloqueados (leídos a la vez y para el mismo
 * rango de días). Nunca dice «cabe» sin haber leído las dos cosas.
 * @returns {Promise<
 *   {estado:'cabe', turno, filas, bloqueos} |
 *   {estado:'no_cabe', motivo, turno?, bloqueado?, alternativas, bloqueos?} |
 *   {estado:'error', fase, error}>}
 */
export async function evaluar(db, local, pedido, ahora) {
  try {
    return await evaluarSinProteger(db, local, pedido, ahora)
  } catch (e) {
    // Reglas del local o datos que hacen fallar el cálculo: fallo del sistema, nunca «cabe».
    return { estado: 'error', fase: 'reglas', error: e }
  }
}

async function evaluarSinProteger(db, local, pedido, ahora) {
  const previo = comprobarHueco(local, 0, pedido, ahora)
  if (previo.motivo === 'error') return { estado: 'error', fase: 'reglas', error: new Error('reglas') }

  const hasta = sumarDias(pedido.fecha, DIAS_ALTERNATIVAS)
  const leer = () => Promise.all([db.ocupacion(local.id, pedido.fecha, hasta), leerBloqueos(db, local.id, pedido.fecha, hasta)])
  const alternativas = (filas, bloqueos) => {
    try {
      return conHablada(calcularAlternativas(local, filas, pedido, ahora, 2, bloqueos), ahora)
    } catch {
      return []
    }
  }

  // Sin hueco por las reglas del local: no hace falta la ocupación para decir que no;
  // se intenta leer solo para ofrecer alternativas (si falla, sin alternativas).
  if (!previo.cabe && previo.motivo !== 'sin_aforo') {
    let alts = []
    if (previo.motivo !== 'datos_invalidos' && previo.motivo !== 'grupo_grande') {
      try {
        alts = alternativas(...(await leer()))
      } catch {
        alts = []
      }
    }
    return { estado: 'no_cabe', motivo: previo.motivo, turno: previo.turno, alternativas: alts }
  }

  let filas
  let bloqueos
  let ocupados
  try {
    ;[filas, bloqueos] = await leer()
    ocupados = ocupadosEnTurno(filas, pedido.fecha, previo.turno)
  } catch (e) {
    return { estado: 'error', fase: 'ocupacion', error: e }
  }
  const final = comprobarHueco(local, ocupados, pedido, ahora, bloqueos)
  if (final.motivo === 'error') return { estado: 'error', fase: 'reglas', error: new Error('reglas') }
  if (!final.cabe) {
    return {
      estado: 'no_cabe',
      motivo: final.motivo,
      turno: final.turno,
      ...(final.bloqueado === true ? { bloqueado: true } : {}),
      alternativas: alternativas(filas, bloqueos),
      bloqueos,
    }
  }
  return { estado: 'cabe', turno: final.turno, filas, bloqueos }
}

/** Alternativas cuando la base dice sin_aforo: el turno pedido se da por lleno. Nunca un turno bloqueado. */
export function alternativasTrasLleno(local, filas, pedido, turno, ahora, bloqueos = []) {
  try {
    const conLleno = [...(filas ?? []), { fecha: pedido.fecha, hora: turno.desde, comensales: turno.aforo }]
    return conHablada(calcularAlternativas(local, conLleno, pedido, ahora, 2, bloqueos), ahora)
  } catch {
    return []
  }
}

// ─── avisos de lo YA hecho (nueva, cancelada): no retrasan la respuesta, pero no se pierden ───
//
// La reserva/cancelación ya está en la base y el cliente ya lo oyó: el aviso tiene que llegar.
// Si no sale por ningún canal: registro de error, reintentos (REINTENTOS_MS) y, si aun así no
// sale, el mismo aviso a la guardia «*» de LOCALES_RESPALDO. Todo queda apuntado en
// pendientes.js para que un apagado (redeploy) espere a que termine.

export const REINTENTOS_MS = [10_000, 30_000]

export function avisarEnSegundoPlano({ deps, local, reserva, tipo, ruta, call_id, numero = null }) {
  return enSegundoPlano(
    (async () => {
      const intento = async (destino) => {
        try {
          const r = await deps.avisar(destino, reserva, tipo)
          return Boolean(r?.sms || r?.correo)
        } catch (e) {
          registrarFallo(ruta, call_id, `aviso_${tipo}`, e)
          return false
        }
      }
      if (await intento(local)) return
      for (const espera of REINTENTOS_MS) {
        registrarFallo(ruta, call_id, `aviso_${tipo}_reintento`, { name: 'aviso_no_salio' })
        await dormir(espera)
        if (await intento(local)) return
      }
      const guardia = localDeGuardia(local?.numero ?? numero, deps?.env)
      const aGuardia = guardia ? await intento({ ...guardia, nombre: `${guardia.nombre} · ${local?.nombre ?? ''}` }) : false
      registrarFallo(ruta, call_id, aGuardia ? `aviso_${tipo}_a_guardia` : `aviso_${tipo}_PERDIDO`, { name: 'aviso_no_salio' })
    })()
  )
}

// ─── lo que queda apuntado de cada llamada (pieza 1, tarea 5) ────────────────────────
//
// tobook_llamadas.acciones (qué se hizo en la llamada) y tobook_pendientes (recados y «sin
// confirmar» para el panel). Va SIEMPRE en segundo plano, después de contestar, y NUNCA cambia lo
// que se contesta a Retell: si falla, se registra y se sigue. Una db sin estas funciones (pruebas antiguas) no hace
// nada. Las simulaciones de Retell (call_id 'playground') no dejan rastro.

const NO_SE_GUARDA = new Set(['playground'])

// Empieza en la vuelta siguiente del bucle de eventos, cuando la ruta ya ha devuelto su respuesta:
// estas escrituras no le quitan sitio a la de la reserva (ni conexión ni tiempo) y nunca van antes
// que ella. Quedan apuntadas en pendientes.js desde el primer momento (un apagado las espera).
const despuesDeContestar = () => new Promise((r) => setImmediate(r))

/** ¿Se guarda algo de esta llamada? No: sin call_id o simulación de Retell ('playground'). */
export const seGuardaLlamada = (call_id) => typeof call_id === 'string' && call_id.trim() !== '' && !NO_SE_GUARDA.has(call_id.trim())

/** Apunta `accion` en la llamada (db.apuntarAccion), en segundo plano. */
export function apuntarAccionEnSegundoPlano({ deps, ruta, call_id, local, accion }) {
  const db = deps?.db
  if (!db || typeof db.apuntarAccion !== 'function' || !seGuardaLlamada(call_id)) return
  const local_id = typeof local?.id === 'string' ? local.id : null
  enSegundoPlano(
    (async () => {
      await despuesDeContestar()
      try {
        await db.apuntarAccion(call_id, local_id, accion)
      } catch (e) {
        registrarFallo(ruta, call_id, `apuntar_${accion}`, e)
      }
    })()
  )
}

// Pendientes ya guardados (o guardándose) por clave de aviso: un recado repetido por Retell, el
// mismo recado a la vez dos veces, o el «sin confirmar» que ya mandó reservar y el agente repite
// por recado, dejan UNA fila.
const pendientesGuardados = crearMemoria(12 * HORAS)

/**
 * Guarda un pendiente del local (db.guardarPendiente), en segundo plano. Solo con un local de
 * verdad (con id): el «local» de respaldo de LOCALES_RESPALDO no tiene id y su aviso ya salió.
 * clave: la del aviso (claveSinConfirmar, claveRecado…) para no repetirlo; null = sin deduplicar.
 */
export function guardarPendienteEnSegundoPlano({ deps, ruta, call_id, local, tipo, nombre = null, telefono = null, texto, clave = null }) {
  const db = deps?.db
  if (!db || typeof db.guardarPendiente !== 'function') return
  if (typeof call_id === 'string' && !seGuardaLlamada(call_id)) return
  if (typeof local?.id !== 'string' || local.id === '') return
  const marca = clave ? `pendiente:${clave}` : null
  if (marca) {
    if (pendientesGuardados.has(marca)) return
    pendientesGuardados.set(marca, true)
  }
  enSegundoPlano(
    (async () => {
      await despuesDeContestar()
      try {
        await db.guardarPendiente({ local_id: local.id, tipo, nombre, telefono, texto, call_id: call_id ?? null })
      } catch (e) {
        if (marca) pendientesGuardados.delete(marca) // que un reintento pueda guardarlo
        registrarFallo(ruta, call_id, `pendiente_${tipo}`, e)
      }
    })()
  )
}

/** Texto del pendiente de una reserva sin confirmar (lo que el restaurante tiene que llamar a confirmar). */
export function textoSinConfirmar(d) {
  const partes = [
    `Reserva SIN CONFIRMAR: ${d?.fecha ?? 'día sin entender'}${d?.hora ? ` a las ${d.hora}` : ''}${d?.comensales ? `, ${d.comensales} personas` : ''}.`,
    d?.dudosa ? 'Puede haber quedado guardada: compruébelo antes de llamar.' : null,
    d?.notas ? String(d.notas) : null,
  ]
  return partes.filter(Boolean).join(' ')
}

// ─── mensajes para el agente ─────────────────────────────────────────────────────────

/**
 * Mensaje para el agente cuando el pedido no se puede hacer.
 * para: 'reservar' (por defecto) o 'cambiar'. En un CAMBIO la alternativa se aplica volviendo a
 * llamar a cambiar (con la misma reserva original), NUNCA con reservar: la reserva vieja seguiría
 * confirmada y el cliente tendría dos mesas (una acaba en plantón).
 */
export function mensajeNoCabe(motivo, opciones) {
  const { alternativas = [], para = 'reservar' } = opciones ?? {}
  const esCambio = para === 'cambiar'
  const alts = alternativas.length
    ? esCambio
      ? ` Ofrece estas alternativas: ${listaAlternativas(alternativas)}. Si quiere una, vuelve a llamar a cambiar (con la misma reserva original) con esa fecha y hora; NO uses reservar, porque su reserva actual seguiría en pie y tendría dos. Si ninguna le vale, ofrece que el restaurante le llame (usa recado con su nombre, teléfono, la reserva que tiene y cómo la quiere).`
      : ` Ofrece estas alternativas: ${listaAlternativas(alternativas)}. Si ninguna le vale, ofrece que el restaurante le llame (usa recado).`
    : esCambio
      ? ' NO uses reservar para esto. Ofrece que el restaurante le llame (usa recado con su nombre, teléfono, la reserva que tiene y cómo la quiere).'
      : ' Ofrece que el restaurante le llame (usa recado con su nombre y teléfono).'
  switch (motivo) {
    case 'fecha_no_entendida':
      return 'No se ha entendido el día. NO confirmes nada. Pide al cliente el día otra vez (por ejemplo «el sábado» o «el 24 de diciembre»).'
    case 'datos_invalidos':
      return 'Falta la hora (HH:MM) o el número de personas, o no se entiende. NO confirmes nada. Vuelve a preguntarlo.'
    case 'telefono_no_valido':
      return 'El teléfono no es válido. NO confirmes nada. Pide el teléfono otra vez, cifra a cifra.'
    case 'falta_nombre':
      return 'Falta el nombre de la reserva. NO confirmes nada. Pregunta a nombre de quién es.'
    case 'pasado':
      return 'Esa fecha y hora ya han pasado. NO confirmes nada. Pregunta otra vez el día y la hora.'
    case 'cerrado':
      return `El restaurante está cerrado ese día. NO confirmes nada.${alts}`
    case 'fuera_de_horario':
      return `A esa hora el restaurante no da servicio. NO confirmes nada.${alts}`
    case 'grupo_grande':
      // Sin decir el máximo del local: el cliente propondría «pues pon diez» y lo organiza el restaurante.
      return 'Grupo demasiado grande para reservar por teléfono. NO confirmes nada y NO digas al cliente cuántas personas es el máximo. Usa recado con su nombre, teléfono y lo que pide; SOLO si recado devuelve ok:true, di que el restaurante le llamará para organizarlo.'

    case 'poca_antelacion':
      return `Hace falta más antelación para esa hora. NO confirmes nada.${alts}`
    case 'sin_aforo':
      return `No hay sitio a esa hora. NO confirmes nada.${alts}`
    default:
      return `No se puede reservar así. NO confirmes nada.${alts}`
  }
}

export const MENSAJE_ERROR_RESERVA =
  'Ha fallado el sistema. NO confirmes la reserva. Di al cliente que ha habido un problema y que el restaurante le llamará para confirmarla. El restaurante ya tiene sus datos; no hace falta usar recado.'

export const MENSAJE_CANCELAR_ERROR =
  'Ha fallado el sistema. NO digas que la reserva está cancelada. Di al cliente que el restaurante ya tiene el aviso y le llamará para anularla.'

export const MENSAJE_CANCELAR_ERROR_SIN_AVISO =
  'Ha fallado el sistema y el restaurante NO ha recibido el aviso. NO digas que la reserva está cancelada. Usa recado (tipo recado) con su nombre, teléfono y el día de la reserva que quiere anular. Si recado responde ok:true, di que el restaurante se pondrá en contacto para anularla; si no, pide disculpas y que vuelva a llamar más tarde.'

// Se usa cuando el aviso al restaurante NO ha salido (reservar sin aviso, disponibilidad con error):
// la llamada del restaurante solo se promete si recado responde ok:true (regla que no se negocia).
// Local en impago, de baja o desactivado (modo 'solo_recados'): no se reserva; el agente lo dice y
// toma recado (diseño 4.11.3). No sale ningún aviso «sin_confirmar»: el pedido llega por el recado.
export const MENSAJE_SOLO_RECADOS =
  'Ahora mismo este restaurante no acepta reservas por teléfono. NO confirmes nada y NO llames a disponibilidad ni a reservar. Di al cliente: «Ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante». Usa recado (tipo recado) con su nombre, teléfono y lo que pide. SOLO si recado responde ok:true, di que se lo has pasado; si no, pide disculpas y que vuelva a llamar más tarde.'

export const MENSAJE_ERROR_SIN_AVISO =
  'Ha fallado el sistema y el restaurante NO ha recibido ningún aviso. NO confirmes la reserva. Usa recado con tipo sin_confirmar (nombre, teléfono, día, hora y personas). SOLO si recado responde ok:true, di al cliente que el restaurante le llamará para confirmarla; si no, NO lo prometas: pide disculpas y que vuelva a llamar más tarde.'
