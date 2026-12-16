// POST /retell/eventos — avisos de la llamada que manda Retell (`webhook_url` del agente).
//
// Doc de Retell «Webhook overview» y «Post call analysis → Consume the analysis data» (comprobada
// con Context7 el 7-dic-2026):
//   llega   { event, call: { call_id, agent_id, call_type, from_number?, to_number?, metadata,
//             retell_llm_dynamic_variables, start_timestamp, end_timestamp, duration_ms?,
//             disconnection_reason, transcript, transcript_object, recording_url, … } }
//   - call_ended: la llamada entera SALVO call_analysis.
//   - call_analyzed: además call_analysis { call_summary, user_sentiment ('Positive'|'Negative'|
//     'Neutral'|'Unknown'), call_successful, … }. Puede llegar antes o después que call_ended.
//   - Otros (call_started, transcript_updated, transfer_*): aquí no se usan.
//   Misma firma X-Retell-Signature (verificarRetell) que las funciones. Se contesta 2xx (204).
//
// Qué hace: guarda la llamada en tobook_llamadas (db.guardarLlamada: upsert por call_id con SOLO
// los campos que traen valor). Por eso da igual el orden y repetirlo: una fila por llamada, y el
// call_ended que llega tarde no borra el resumen (no lo manda). Las acciones (reserva, recado…) las
// apuntan las funciones (apuntarAccion) y esto no las toca.
// El local, como en las funciones: localDeLlamada (número marcado o metadata). Si no hay local o la
// base falla al buscarlo, la llamada se guarda igual, sin local.
// 204 SIEMPRE que la firma sea válida, aunque guardar falle (se registra): un error haría que
// Retell reintentara y no arreglaría nada. Sin firma válida: 401.
// Las simulaciones de Retell (call_id 'playground') no se guardan.

import { verificarRetell, extraerLlamada } from '../lib/retell.js'
import { respuesta, registrarFallo, seGuardaLlamada } from '../lib/comun.js'
import { localDeLlamada } from '../lib/local.js'

const RUTA = '/retell/eventos'
const SE_GUARDAN = new Set(['call_ended', 'call_analyzed'])
const TIPOS = new Set(['phone_call', 'web_call'])

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const texto = (v, max = 2000) => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null)
const marcaDeTiempo = (v) => (Number.isFinite(v) && v > 0 ? v : null)
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString())

const hecho = (call_id = null) => respuesta(204, null, call_id)

/** Lo que se guarda de un evento (null/undefined = no viaja: guardarLlamada lo descarta). */
export function datosDeLlamada(call, local) {
  const inicio = marcaDeTiempo(call.start_timestamp)
  const fin = marcaDeTiempo(call.end_timestamp)
  const ms = Number.isFinite(call.duration_ms) && call.duration_ms >= 0 ? call.duration_ms : inicio !== null && fin !== null && fin >= inicio ? fin - inicio : null
  const analisis = esObjeto(call.call_analysis) ? call.call_analysis : {}
  const tipo = texto(call.call_type)
  return {
    call_id: texto(call.call_id, 200),
    local_id: typeof local?.id === 'string' ? local.id : null,
    tipo: TIPOS.has(tipo) ? tipo : null,
    desde: texto(call.from_number, 40),
    a: texto(call.to_number, 40),
    inicio: iso(inicio),
    fin: iso(fin),
    duracion_s: ms === null ? null : Math.round(ms / 1000),
    motivo_fin: texto(call.disconnection_reason, 200),
    transcripcion: Array.isArray(call.transcript_object) ? call.transcript_object : null,
    audio_url: texto(call.recording_url, 2000),
    resumen: texto(analisis.call_summary, 10_000),
    sentimiento: texto(analisis.user_sentiment, 40),
  }
}

/** Quita lo que no tiene valor: el upsert solo toca las columnas que viajan. */
const conValor = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''))

export async function eventos({ rawBody, headers, deps }) {
  if (!verificarRetell(rawBody, headers, deps?.env?.RETELL_API_KEY)) {
    return respuesta(401, { ok: false, error: 'no_autorizado' })
  }
  let payload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    registrarFallo(RUTA, null, 'json', { name: 'json_no_valido' })
    return hecho()
  }
  if (!esObjeto(payload) || !SE_GUARDAN.has(payload.event) || !esObjeto(payload.call)) return hecho()
  const call = payload.call
  const call_id = texto(call.call_id, 200)
  if (!call_id || !seGuardaLlamada(call_id)) return hecho(call_id)

  let local = null
  try {
    ;({ local } = await localDeLlamada(extraerLlamada(payload), deps))
  } catch (e) {
    registrarFallo(RUTA, call_id, 'buscar_local', e)
  }

  try {
    await deps.db.guardarLlamada(conValor(datosDeLlamada(call, local)))
  } catch (e) {
    registrarFallo(RUTA, call_id, `guardar_${payload.event}`, e)
  }
  return hecho(call_id)
}

export default eventos
