// POST /twilio/whatsapp — lo que el cliente contesta por WhatsApp al número de toBook.
//
// Twilio llama aquí (webhook «A message comes in» del remitente de WhatsApp) con un formulario
// (application/x-www-form-urlencoded). Se contesta con TwiML: el <Message> que va dentro le llega
// al cliente como respuesta (está dentro de las 24 h de conversación: no hace falta plantilla).
//
// Qué se hace (recordatorio con botones, lib/recordatorio.js):
//   ButtonPayload 'voy:<id>'     -> la reserva queda «confirmada por el cliente».
//   ButtonPayload 'cambiar:<id>' -> pendiente en Hoy: «Quiere cambiar su reserva…». Le llaman.
//   ButtonPayload 'no_voy:<id>'  -> la reserva se CANCELA (la mesa queda libre) y se avisa al
//                                   restaurante como cualquier cancelación (SMS / correo).
//   Texto escrito a mano en respuesta al recordatorio (OriginalRepliedMessageSid = el SM… del
//   recordatorio) -> pendiente en Hoy con lo que escribió.
//   Cualquier otra cosa -> «Este número solo manda avisos de reservas…».
// Nada se toca si el número que escribe no es el de la reserva (lo comprueba la base).
//
// Seguridad: la firma X-Twilio-Signature se comprueba SIEMPRE (HMAC-SHA1 con TWILIO_AUTH_TOKEN
// sobre la URL exacta configurada en Twilio, WHATSAPP_URL_RESPUESTAS, más los parámetros
// ordenados). Sin esas dos variables, 503 y no se hace nada. Firma mala: 403.
//   https://www.twilio.com/docs/usage/security#validating-requests
// Los registros no llevan teléfonos, nombres ni textos del cliente.

import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import { avisarEnSegundoPlano, registrarFallo } from '../lib/comun.js'
import { dormir, enSegundoPlano } from '../lib/pendientes.js'

const RUTA = '/twilio/whatsapp'
const BOTON = /^(voy|cambiar|no_voy):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
const MAX_TEXTO = 500
// «No puedo ir» ya canceló la reserva: si el local no se puede leer al momento, se reintenta en
// segundo plano para que el aviso al restaurante no se pierda (un reintento de Twilio vería
// ya_estaba y no avisaría).
const REINTENTOS_LOCAL_MS = [2_000, 10_000, 30_000]

function avisarCancelacion(deps, reserva, localYa) {
  enSegundoPlano(
    (async () => {
      let local = localYa
      for (let i = 0; !local && i <= REINTENTOS_LOCAL_MS.length; i++) {
        if (i > 0) await dormir(REINTENTOS_LOCAL_MS[i - 1])
        try {
          local = await deps.db.obtenerLocalPorId(reserva?.local_id)
        } catch (e) {
          registrarFallo(RUTA, null, 'whatsapp_entrante_local', e)
        }
      }
      if (!local) {
        registrarFallo(RUTA, null, 'aviso_cancelada_PERDIDO', { name: 'sin_local' })
        return
      }
      await avisarEnSegundoPlano({ deps, local, reserva, tipo: 'cancelada', ruta: RUTA, call_id: null })
    })()
  )
}

const escaparXml = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c])

/** TwiML con un mensaje de vuelta al cliente (o vacío). */
export function twiml(texto) {
  return texto
    ? `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escaparXml(texto)}</Message></Response>`
    : '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
}

const xml = (status, texto) => ({ status, xml: twiml(texto) })

/** Firma que manda Twilio para esta URL y estos parámetros. */
export function firmaTwilio(token, url, params) {
  const claves = [...new Set([...params.keys()])].sort()
  let datos = url
  for (const k of claves) for (const v of params.getAll(k)) datos += k + v
  return crypto.createHmac('sha1', token).update(Buffer.from(datos, 'utf8')).digest('base64')
}

function firmaValida(token, url, params, recibida) {
  if (typeof recibida !== 'string' || recibida === '') return false
  const esperada = Buffer.from(firmaTwilio(token, url, params))
  const dada = Buffer.from(recibida.trim())
  return esperada.length === dada.length && crypto.timingSafeEqual(esperada, dada)
}

// Lo que se le contesta al cliente.
export const RESPUESTAS = {
  voy: (r) => `¡Perfecto${r?.nombre ? `, ${r.nombre}` : ''}! Te esperamos.`,
  cambiar: (_r, local) => `Hecho. Avisamos a ${local?.nombre || 'el restaurante'} y te llamarán para cambiarla.`,
  no_voy: () => 'Reserva cancelada. Gracias por avisar: así la mesa le llega a otra persona.',
  texto: (_r, local) => `Gracias, se lo pasamos a ${local?.nombre || 'el restaurante'}.`,
  no_vigente: 'Esa reserva ya no está activa. Si necesitas algo, llama al restaurante.',
  pasada: 'La hora de esa reserva ya ha pasado. Si necesitas algo, llama al restaurante.',
  no_coincide: 'No encontramos esa reserva a tu nombre. Si necesitas algo, llama al restaurante.',
  desconocido: 'Este número solo manda avisos de reservas. Para cualquier cosa, llama al restaurante.',
  error: 'Ahora mismo no podemos atenderlo. Por favor, llama al restaurante.',
}

export async function whatsappEntrante({ rawBody, headers, deps }) {
  const env = deps?.env ?? {}
  const token = typeof env.TWILIO_AUTH_TOKEN === 'string' ? env.TWILIO_AUTH_TOKEN.trim() : ''
  const url = typeof env.WHATSAPP_URL_RESPUESTAS === 'string' ? env.WHATSAPP_URL_RESPUESTAS.trim() : ''
  if (!token || !url) {
    registrarFallo(RUTA, null, 'whatsapp_entrante', { name: 'sin_configurar' })
    return xml(503, null)
  }

  const params = new URLSearchParams(typeof rawBody === 'string' ? rawBody : '')
  if (!firmaValida(token, url, params, headers?.['x-twilio-signature'])) return xml(403, null)

  const de = (params.get('From') || '').replace(/^whatsapp:/, '')
  const mensaje = (params.get('MessageSid') || '').trim() || null
  const ahora = typeof deps.ahora === 'function' ? deps.ahora() : new Date()
  const db = deps.db

  // ¿Botón del recordatorio, o texto que contesta al recordatorio?
  let reserva_id = null
  let respuesta = null
  let texto = null
  const boton = BOTON.exec((params.get('ButtonPayload') || '').trim())
  try {
    if (boton) {
      respuesta = boton[1].toLowerCase()
      reserva_id = boton[2].toLowerCase()
    } else {
      const cuerpo = (params.get('Body') || '').trim()
      const contesta = params.get('OriginalRepliedMessageSid')
      reserva_id = cuerpo && contesta ? await db.reservaPorRecordatorio(contesta) : null
      if (!reserva_id) return xml(200, RESPUESTAS.desconocido)
      respuesta = 'texto'
      texto = cuerpo.slice(0, MAX_TEXTO)
    }

    const r = await db.respuestaCliente({ reserva_id, telefono: de, respuesta, ahora, texto, mensaje })
    if (!r.ok) {
      console.error(JSON.stringify({ nivel: 'aviso', ruta: RUTA, fase: 'whatsapp_entrante', respuesta, motivo: r.motivo }))
      return xml(200, typeof RESPUESTAS[r.motivo] === 'string' ? RESPUESTAS[r.motivo] : RESPUESTAS.no_coincide)
    }

    let local = null
    if (respuesta !== 'voy') {
      try {
        local = await db.obtenerLocalPorId(r.reserva?.local_id)
      } catch (e) {
        registrarFallo(RUTA, null, 'whatsapp_entrante_local', e)
      }
    }
    // «No puedo ir»: el restaurante se entera como de cualquier cancelación (una sola vez).
    if (respuesta === 'no_voy' && !r.ya_estaba && typeof deps.avisar === 'function') {
      avisarCancelacion(deps, r.reserva, local)
    }
    console.log(JSON.stringify({ nivel: 'info', ruta: RUTA, fase: 'whatsapp_entrante', respuesta, ya_estaba: r.ya_estaba === true, local: r.reserva?.local_id ?? null }))
    return xml(200, RESPUESTAS[respuesta](r.reserva, local))
  } catch (e) {
    registrarFallo(RUTA, null, 'whatsapp_entrante', e)
    return xml(200, RESPUESTAS.error)
  }
}
