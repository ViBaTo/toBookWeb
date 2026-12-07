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
