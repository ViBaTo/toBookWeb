// POST /interno/llamada-web — abre una llamada desde el navegador con el agente único, para un local
// (diseño 4.1: «en una llamada desde el navegador no hay número marcado: el local se indica al abrir
// la llamada»). La usan la demo, el «Llamar a mi agente» del alta y la pantalla interna de Vicente.
//
//   cuerpo { local_id, pruebas? }
//   -> 200 { access_token, call_id, transport, ice_servers, expires_at }  (lo que pide startCall() de Retell)
//
// Quién puede: un usuario del panel con acceso a ese local (sesion.js), o una petición interna con
// la cabecera X-Tobook-Interno igual a env.INTERNO_TOKEN (servidor a servidor; nunca desde una
// página: el navegador no la puede mandar, CORS no la permite). Cada llamada gasta minutos de Retell.
// `pruebas:true` (el agente de pruebas, RETELL_AGENTE_PRUEBAS) solo por la vía interna.
//
// El local va en metadata.local_id: las funciones lo leen de call.metadata (localDeLlamada, vía
// 'metadata'), y la ficha (fichaDeLocal) va como variables del guion: el agente saluda con el nombre
// del local y su horario. Nada de la petición del navegador decide el agente ni las variables.

import { createHash, timingSafeEqual } from 'node:crypto'

import { respuesta, registrarFallo } from '../lib/comun.js'
import { usuarioDe } from '../lib/sesion.js'
import { fichaDeLocal } from '../lib/ficha.js'
import { crearLlamadaWeb } from '../lib/retell.js'

const RUTA = '/interno/llamada-web'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Un INTERNO_TOKEN más corto no se acepta (mejor que nada abra que un token fácil de adivinar).
const MIN_TOKEN_INTERNO = 16

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

function cabecera(headers, nombre) {
  if (!headers || typeof headers !== 'object') return undefined
  if (typeof headers.get === 'function') return headers.get(nombre) ?? undefined
  const v = headers[nombre] ?? headers[Object.keys(headers).find((k) => k.toLowerCase() === nombre)]
  return Array.isArray(v) ? v[0] : v
}

/** ¿Trae la cabecera interna correcta? Comparación en tiempo constante (sobre su sha256). */
export function esInterno(headers, env) {
  const esperado = typeof env?.INTERNO_TOKEN === 'string' ? env.INTERNO_TOKEN.trim() : ''
  const dado = cabecera(headers, 'x-tobook-interno')
  if (esperado.length < MIN_TOKEN_INTERNO || typeof dado !== 'string' || dado === '') return false
  const a = createHash('sha256').update(dado.trim()).digest()
  const b = createHash('sha256').update(esperado).digest()
  return timingSafeEqual(a, b)
}

export async function llamadaWeb({ rawBody, headers, deps }) {
  const env = deps?.env ?? {}
  const interno = esInterno(headers, env)
  let usuario = null
  if (!interno) {
    try {
      usuario = await usuarioDe(headers, deps)
    } catch (e) {
      registrarFallo(RUTA, null, 'sesion', e)
      return respuesta(503, { ok: false, motivo: 'error' })
    }
    if (!usuario) return respuesta(401, { ok: false, error: 'no_autorizado' })
  }

  let cuerpo
  try {
    cuerpo = JSON.parse(rawBody)
  } catch {
    return respuesta(400, { ok: false, error: 'json_no_valido' })
  }
  if (!esObjeto(cuerpo)) return respuesta(400, { ok: false, error: 'json_no_valido' })
  const local_id = typeof cuerpo.local_id === 'string' ? cuerpo.local_id.trim() : ''
  if (!UUID.test(local_id)) return respuesta(400, { ok: false, error: 'local_no_valido' })
  if (!interno && !usuario.locales.includes(local_id)) return respuesta(403, { ok: false, error: 'sin_acceso' })
  const pruebas = cuerpo.pruebas === true
  if (pruebas && !interno) return respuesta(403, { ok: false, error: 'solo_interno' })

  const agent_id = texto(pruebas ? env.RETELL_AGENTE_PRUEBAS : env.RETELL_AGENTE)
  if (!agent_id) {
    registrarFallo(RUTA, null, 'configuracion', { name: pruebas ? 'falta_RETELL_AGENTE_PRUEBAS' : 'falta_RETELL_AGENTE' })
    return respuesta(503, { ok: false, motivo: 'error' })
  }

  let local
  try {
    local = await deps.db.obtenerLocalPorId(local_id)
  } catch (e) {
    registrarFallo(RUTA, null, 'buscar_local', e)
    return respuesta(503, { ok: false, motivo: 'error' })
  }
  if (!local || typeof local !== 'object') return respuesta(404, { ok: false, error: 'local_no_existe' })

  const crear =
    typeof deps.crearLlamadaWeb === 'function'
      ? deps.crearLlamadaWeb
      : (c) => crearLlamadaWeb(c, { apiKey: env.RETELL_API_KEY, fetch: deps.fetch })
  let r
  try {
    r = await crear({
      agent_id,
      metadata: { local_id: String(local.id) },
      retell_llm_dynamic_variables: fichaDeLocal(local),
    })
  } catch (e) {
    registrarFallo(RUTA, null, 'retell', { name: e?.codigo ?? e?.name ?? 'error' })
    return respuesta(502, { ok: false, motivo: 'error' })
  }
  return respuesta(
    200,
    {
      access_token: r.access_token,
      call_id: r.call_id,
      transport: r.transport ?? null,
      ice_servers: r.ice_servers ?? [],
      expires_at: r.expires_at ?? null,
    },
    r.call_id
  )
}

export default llamadaWeb
