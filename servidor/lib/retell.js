// Firma de Retell y lectura del cuerpo de una «custom function».
//
// Firma (doc «Secure the webhook» + SDK retell-sdk 6.2.26, src/lib/webhook_auth.ts):
//   cabecera  X-Retell-Signature: v=<timestamp en ms>,d=<hex>
//   d = HMAC-SHA256(clave = RETELL_API_KEY, mensaje = cuerpoCrudo + timestamp) en hex
//   válida solo si |ahora - timestamp| <= 5 minutos (contra repeticiones).
// Se usa la API key de Retell que lleva la marca «webhook» en el panel.

import { createHmac, timingSafeEqual } from 'node:crypto'

const CINCO_MINUTOS = 5 * 60 * 1000
const FIRMA = /^v=(\d+),d=([0-9a-f]{64})$/i

function cabecera(headers, nombre) {
  if (!headers || typeof headers !== 'object') return undefined
  if (typeof headers.get === 'function') return headers.get(nombre) ?? undefined
  const v = headers[nombre] ?? headers[Object.keys(headers).find((k) => k.toLowerCase() === nombre)]
  return Array.isArray(v) ? v[0] : v
}

/**
 * @param {string} rawBody cuerpo EXACTO tal como llegó (nunca JSON.stringify de lo parseado)
 * @param {object} headers cabeceras de la petición
 * @param {string} apiKey RETELL_API_KEY
 * @param {number} [ahoraMs] solo para pruebas
 * @returns {boolean}
 */
export function verificarRetell(rawBody, headers, apiKey, ahoraMs = Date.now()) {
  try {
    if (typeof apiKey !== 'string' || apiKey.trim() === '') return false
    if (typeof rawBody !== 'string') return false
    const firma = cabecera(headers, 'x-retell-signature')
    if (typeof firma !== 'string') return false
    const m = FIRMA.exec(firma.trim())
    if (!m) return false
    const ts = Number(m[1])
    if (!Number.isSafeInteger(ts) || !Number.isFinite(ahoraMs)) return false
    if (Math.abs(ahoraMs - ts) > CINCO_MINUTOS) return false
    const esperada = createHmac('sha256', apiKey).update(rawBody + m[1]).digest()
    const recibida = Buffer.from(m[2], 'hex')
    return recibida.length === esperada.length && timingSafeEqual(recibida, esperada)
  } catch {
    return false
  }
}

/**
 * ¿Trae la petición una cabecera de firma con la forma de Retell («v=<ms>,d=<64 hex>»)? Se mira
 * ANTES de leer el cuerpo: sin ella la petición no puede ser de Retell y se rechaza al momento
 * (401), sin guardar ni esperar el cuerpo. La firma de verdad se comprueba después (verificarRetell).
 */
export function tieneFirmaConForma(headers) {
  const firma = cabecera(headers, 'x-retell-signature')
  return typeof firma === 'string' && FIRMA.test(firma.trim())
}

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * Cuerpo por defecto de Retell: { name, args: {...}, call: { call_id, agent_id, call_type, from_number,
 * to_number, metadata, retell_llm_dynamic_variables, ... } } (doc «Custom Function», comprobada con
 * Context7 el 7-dic-2026: `from_number`/`to_number` solo vienen en llamadas de teléfono, nunca en las web).
 * Con «args at root» (Payload: args only) el cuerpo entero son los argumentos y no hay `call`:
 * entonces no hay número ni metadata: no se reserva y se avisa a la guardia (el local NUNCA sale de los args).
 *   metadata y variables: siempre objetos (vacíos si no vienen o no tienen forma de objeto).
 */
export function extraerLlamada(payload) {
  const p = esObjeto(payload) ? payload : {}
  if (esObjeto(p.call)) {
    return {
      name: texto(p.name),
      agent_id: texto(p.call.agent_id),
      call_id: texto(p.call.call_id),
      call_type: texto(p.call.call_type),
      from_number: texto(p.call.from_number),
      to_number: texto(p.call.to_number),
      metadata: esObjeto(p.call.metadata) ? p.call.metadata : {},
      variables: esObjeto(p.call.retell_llm_dynamic_variables) ? p.call.retell_llm_dynamic_variables : {},
      args: esObjeto(p.args) ? p.args : {},
    }
  }
  return {
    name: null, agent_id: null, call_id: null, call_type: null, from_number: null, to_number: null,
    metadata: {}, variables: {}, args: p,
  }
}

// ─── llamada web (pieza 1, tarea 6) ─────────────────────────────────────────────────

export const URL_LLAMADA_WEB = 'https://api.retellai.com/v3/create-web-call'
const TIMEOUT_RETELL_MS = 8000

/**
 * Pide a Retell una llamada web (la que se abre desde el navegador: demo y «Llamar a mi agente»).
 * Doc de Retell «Create Web Call» / «Native web call» y el aviso de retirada de v2 (comprobados con
 * Context7 el 7-dic-2026): POST /v2/create-web-call se retira el 18-oct-2026; se usa
 *   POST https://api.retellai.com/v3/create-web-call
 *   Authorization: Bearer <RETELL_API_KEY>
 *   { agent_id, metadata?, retell_llm_dynamic_variables? }   (variables: pares de TEXTO)
 *   -> { call_id, access_token, ice_servers, expires_at, transport }
 * El navegador los pasa a startCall() (callId, accessToken, transport, iceServers). El access_token
 * solo vale para esa llamada y caduca (expires_at). La metadata llega después a las funciones en
 * call.metadata: de ahí sale el local (localDeLlamada, vía 'metadata').
 *
 * -> { call_id, access_token, transport, ice_servers, expires_at }. Cualquier fallo (red, tiempo,
 * HTTP no 2xx, respuesta sin access_token o call_id) rechaza con un Error de código corto, sin la clave.
 */
export async function crearLlamadaWeb(cuerpo, { apiKey, fetch: fetchFn = globalThis.fetch, timeoutMs = TIMEOUT_RETELL_MS } = {}) {
  if (typeof apiKey !== 'string' || apiKey.trim() === '' || typeof fetchFn !== 'function') throw errorRetell('sin_configuracion')
  const ctrl = new AbortController()
  const reloj = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    let res
    try {
      res = await fetchFn(URL_LLAMADA_WEB, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: ctrl.signal,
      })
    } catch (e) {
      throw errorRetell(ctrl.signal.aborted || e?.name === 'AbortError' ? 'timeout' : 'red')
    }
    let r
    try {
      r = await res.json()
    } catch {
      throw errorRetell(ctrl.signal.aborted ? 'timeout' : `http_${res.status}`)
    }
    if (!res.ok) throw errorRetell(`http_${res.status}`)
    if (!esObjeto(r) || !texto(r.access_token) || !texto(r.call_id)) throw errorRetell('respuesta_rara')
    return {
      call_id: r.call_id,
      access_token: r.access_token,
      transport: texto(r.transport),
      ice_servers: Array.isArray(r.ice_servers) ? r.ice_servers : [],
      expires_at: Number.isFinite(r.expires_at) ? r.expires_at : null,
    }
  } finally {
    clearTimeout(reloj)
  }
}

function errorRetell(codigo) {
  const e = new Error(`retell: ${codigo}`)
  e.name = 'ErrorRetell'
  e.codigo = codigo
  return e
}
