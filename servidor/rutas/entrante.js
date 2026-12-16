// POST /retell/entrante — aviso de llamada entrante de Retell (`inbound_webhook_url` del número).
//
// Doc de Retell «Inbound Call Webhook» (comprobada con Context7 el 7-dic-2026):
//   llega   { event: 'call_inbound', event_timestamp, call_inbound: { call_id, agent_id?, agent_version?,
//             from_number, to_number, custom_sip_headers? } }   (from_number y to_number siempre vienen)
//   se contesta 2xx con { call_inbound: { dynamic_variables?, metadata?, override_agent_id?, agent_override?, reject? } }
//   Retell espera 10 s por intento y reintenta 2 veces si no hay 2xx; el call_id es el mismo en los
//   reintentos y la llamada que se cree usará ese mismo call_id. Misma firma X-Retell-Signature
//   (verificarRetell) que las funciones. Las variables dinámicas son pares clave-valor de TEXTO.
//
// Qué hace: busca el local por el número marcado (to_number) y devuelve su ficha (fichaDeLocal) como
// variables del guion, y { local_id } como metadata (las funciones la ven en call.metadata).
// No guarda nada ni avisa a nadie: repetirlo (reintentos de Retell) da la misma respuesta.
// NUNCA un error con firma válida: la llamada tiene que entrar.
//   - El número no es de ningún local (la base lo dice): { call_inbound: { reject: true } } y nada
//     más. Retell cuelga antes de que hable el agente (doc «Reject an inbound call», Context7, 9-dic-2026;
//     con más campos, si alguno no valida, Retell ignora el reject). Antes se mandaba modo 'sin_local'
//     y el guion decía «disculpa y cuelga», pero el agente seguía preguntando (prueba 15a, 8-dic).
//   - El aviso no trae to_number (Retell dice que siempre viene): no se sabe de qué local es → como
//     la base caída (abajo), se atiende; nunca se rechaza sin que la base lo confirme.
//   - La base falla o tarda: NO se sabe de qué local es, que no es lo mismo. Ficha sin datos
//     (fichaSinDatos: modo 'normal', «el restaurante», sin horario): el agente atiende y las
//     funciones vuelven a buscar el local por el número (no dependen de esta respuesta); si tampoco
//     pueden, nunca confirman. Con 'sin_local' se colgaría a un cliente de un restaurante que existe.
// Sin firma válida: 401.

import { verificarRetell } from '../lib/retell.js'
import { respuesta, registrarFallo } from '../lib/comun.js'
import { fichaDeLocal, fichaSinDatos } from '../lib/ficha.js'

const RUTA = '/retell/entrante'

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

const contestar = (local, call_id, { sinDatos = false } = {}) =>
  respuesta(
    200,
    {
      call_inbound: {
        dynamic_variables: sinDatos ? fichaSinDatos() : fichaDeLocal(local),
        metadata: local?.id ? { local_id: String(local.id) } : {},
      },
    },
    call_id
  )

export async function entrante({ rawBody, headers, deps }) {
  if (!verificarRetell(rawBody, headers, deps?.env?.RETELL_API_KEY)) {
    return respuesta(401, { ok: false, error: 'no_autorizado' })
  }
  let call_id = null
  try {
    const payload = JSON.parse(rawBody)
    const entrada = esObjeto(payload) && esObjeto(payload.call_inbound) ? payload.call_inbound : {}
    call_id = texto(entrada.call_id)
    const numero = texto(entrada.to_number)
    if (!numero) {
      registrarFallo(RUTA, call_id, 'sin_numero', { name: 'sin_to_number' })
      return contestar(null, call_id, { sinDatos: true })
    }
    const local = await deps.db.obtenerLocalPorNumero(numero)
    if (!local || typeof local !== 'object') {
      registrarFallo(RUTA, call_id, 'buscar_local', { name: 'numero_sin_local' })
      return respuesta(200, { call_inbound: { reject: true } }, call_id)
    }
    return contestar(local, call_id)
  } catch (e) {
    registrarFallo(RUTA, call_id, 'buscar_local', e)
    return contestar(null, call_id, { sinDatos: true })
  }
}

export default entrante
