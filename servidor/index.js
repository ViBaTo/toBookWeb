// Servidor del agente de reservas de tobook (Railway). Node 22 (fijado en package.json: Railpack reduce «>=20» a Node 20, sin soporte), sin dependencias.
//
//   POST /retell/disponibilidad | /retell/reservar | /retell/cancelar | /retell/cambiar | /retell/recado
//   POST /retell/entrante  -> aviso de llamada entrante: la ficha del local del número marcado
//   POST /retell/eventos   -> fin de llamada y análisis: guarda la llamada (tobook_llamadas); 204
//   POST /panel/disponibilidad | /panel/reservar | /panel/cambiar | /panel/cancelar | /panel/no-presentado
//        -> el panel del restaurante (rutas/panel.js); sesión de Supabase Auth (Authorization: Bearer)
//   POST /panel/reserva-datos | /panel/reactivar | /panel/pendiente-atendido | /panel/contacto-nota | /panel/bloquear-turno
//        -> el día a día del panel (rutas/panel-dia.js), misma sesión
//   POST /panel/ajustes | /panel/usuarios
//        -> lo que solo cambia el dueño: ficha, reglas, avisos y usuarios (rutas/panel-ajustes.js)
//   POST /panel/plano | /panel/mesa
//        -> mapa de mesas: el dueño guarda el plano; el personal mueve una reserva de mesa (rutas/panel-mesas.js)
//   POST /interno/llamada-web -> abre una llamada web con el agente único para un local (rutas/llamada-web.js)
//   POST /twilio/whatsapp -> lo que el cliente contesta por WhatsApp (botones del recordatorio); firma de Twilio
//   GET  /salud  -> 200 {ok:true} (sin tocar la base; lo usa el healthcheck de Railway)
//
// CORS solo en las rutas del panel y solo para los orígenes de env.PANEL_ORIGENES (lista separada
// por comas, p. ej. «https://app.tobook.ai»). Las rutas de Retell no llevan CORS nunca.
//
// crearServidor(deps) devuelve un http.Server SIN escuchar (para las pruebas). Solo al
// ejecutarlo directamente (`node index.js`) escucha en process.env.PORT y 0.0.0.0.

import http from 'node:http'
import { pathToFileURL } from 'node:url'

import { disponibilidad } from './rutas/disponibilidad.js'
import { reservar } from './rutas/reservar.js'
import { cancelar } from './rutas/cancelar.js'
import { cambiar } from './rutas/cambiar.js'
import { recado } from './rutas/recado.js'
import { entrante } from './rutas/entrante.js'
import { eventos } from './rutas/eventos.js'
import { panelDisponibilidad, panelReservar, panelCambiar, panelCancelar, panelNoPresentado } from './rutas/panel.js'
import { panelReservaDatos, panelReactivar, panelPendienteAtendido, panelContactoNota, panelBloquearTurno } from './rutas/panel-dia.js'
import { panelAjustes, panelUsuarios } from './rutas/panel-ajustes.js'
import { panelPlano, panelMesa } from './rutas/panel-mesas.js'
import { llamadaWeb } from './rutas/llamada-web.js'
import { whatsappEntrante } from './rutas/whatsapp-entrante.js'
import { crearDb } from './lib/db.js'
import { avisar as avisarReal } from './lib/aviso.js'
import { confirmarPorWhatsapp } from './lib/whatsapp.js'
import { arrancarRecordatorios, recordatorioEncendido } from './lib/recordatorio.js'
import { apurar, esperarPendientes, cuantosPendientes } from './lib/pendientes.js'
import { tieneFirmaConForma } from './lib/retell.js'

// Tope del cuerpo. Con args_at_root:false (obligatorio: el local sale de call.to_number o call.metadata) Retell
// manda el objeto `call` entero, con el transcript hasta ese momento TRES veces (transcript,
// transcript_object y transcript_with_tool_calls, estos dos con tiempos por palabra):
// ~110 bytes por palabra hablada, ~18 KB por minuto. 64 KB se pasaba hacia los 3,5 minutos y
// dejaba sin reserva NI aviso (también a recado). 4 MB cubren más de 3 horas de conversación
// (el agente debe tener max_call_duration_ms <= 1 h). No se puede recortar antes de leerlo:
// la firma se calcula sobre el cuerpo entero.
// NO se baja a 64 KB: la doc de Retell (objeto `call` con transcript, transcript_object y
// transcript_with_tool_calls) y tests/final-operacion + final-seguridad lo descartan; una llamada
// de 4-5 minutos ya pasa de 64 KB y se quedaría sin reserva ni aviso. Lo que impide que alguien
// retenga memoria o conexiones es otra cosa: una petición SIN cabecera de firma con forma de
// Retell se rechaza (401) antes de leer el cuerpo, y un Content-Length por encima del tope se
// rechaza (413) también al momento (ver crearServidor).
export const MAX_CUERPO = 4 * 1024 * 1024
const MAX_DESCARTE = 2 * MAX_CUERPO // tras un 413 se tira lo que siga llegando (hasta 8 MB) para que el cliente lea la respuesta
const MAX_DESCARTE_SIN_FIRMA = 64 * 1024 // tras un 401 temprano: lo justo para que un cliente normal lea la respuesta
// Apagado (redeploy): Railway da drainingSeconds (railway.json: 30) entre SIGTERM y SIGKILL.
const ESPERA_APAGADO_MS = 25_000
// Por encima de lock_timeout (2 s) y del statement_timeout de service_role (3 s): ver el SQL.
const TIMEOUT_DB_MS = 4000

const RUTAS = {
  '/retell/disponibilidad': disponibilidad,
  '/retell/reservar': reservar,
  '/retell/cancelar': cancelar,
  '/retell/cambiar': cambiar,
  '/retell/recado': recado,
  '/retell/entrante': entrante,
  '/retell/eventos': eventos,
}

// Rutas del panel (y la interna de llamada web): otra puerta, otra autenticación (sesión de
// Supabase Auth o cabecera interna) y cuerpos pequeños (JSON de un formulario).
const RUTAS_PANEL = {
  '/panel/disponibilidad': panelDisponibilidad,
  '/panel/reservar': panelReservar,
  '/panel/cambiar': panelCambiar,
  '/panel/cancelar': panelCancelar,
  '/panel/no-presentado': panelNoPresentado,
  '/panel/reserva-datos': panelReservaDatos,
  '/panel/reactivar': panelReactivar,
  '/panel/pendiente-atendido': panelPendienteAtendido,
  '/panel/contacto-nota': panelContactoNota,
  '/panel/bloquear-turno': panelBloquearTurno,
  '/panel/ajustes': panelAjustes,
  '/panel/usuarios': panelUsuarios,
  '/panel/plano': panelPlano,
  '/panel/mesa': panelMesa,
  '/interno/llamada-web': llamadaWeb,
}
export const MAX_CUERPO_PANEL = 64 * 1024

/** Cabeceras CORS para `origin` si está en env.PANEL_ORIGENES; si no, ninguna. */
export function cabecerasCors(origin, env) {
  if (typeof origin !== 'string' || origin === '') return {}
  const permitidos = String(env?.PANEL_ORIGENES ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  if (!permitidos.includes(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    // X-Tobook-Interno NO: es de servidor a servidor y nunca debe salir de una página.
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
}

// ¿Trae alguna credencial del panel? Sin ninguna, 401 al momento (sin leer el cuerpo). La de
// verdad se comprueba en la ruta (sesion.js / esInterno).
const traeCredencial = (headers) =>
  (typeof headers.authorization === 'string' && /^Bearer \S+$/i.test(headers.authorization.trim())) ||
  (typeof headers['x-tobook-interno'] === 'string' && headers['x-tobook-interno'] !== '')

function enviar(res, status, body, extra = {}) {
  if (res.headersSent) return
  // 204: sin cuerpo ni Content-Length (HTTP no admite cuerpo en un 204).
  if (status === 204) {
    res.writeHead(204, { 'Cache-Control': 'no-store', ...extra })
    return res.end()
  }
  const texto = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
    'Cache-Control': 'no-store',
    ...extra,
  })
  res.end(texto)
}

// call_id solo con caracteres seguros (viene de fuera): para el registro.
const callIdSeguro = (v) => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || null : null)

function leerCuerpo(req, max = MAX_CUERPO) {
  return new Promise((resolve) => {
    const declarado = Number(req.headers['content-length'])
    if (Number.isFinite(declarado) && declarado > max) return resolve({ demasiado: true })
    const trozos = []
    let total = 0
    let fin = false
    req.on('data', (t) => {
      if (fin) return
      total += t.length
      if (total > max) {
        fin = true
        trozos.length = 0
        return resolve({ demasiado: true })
      }
      trozos.push(t)
    })
    req.on('end', () => {
      if (fin) return
      fin = true
      resolve({ cuerpo: Buffer.concat(trozos).toString('utf8') })
    })
    req.on('error', () => {
      if (fin) return
      fin = true
      resolve({ roto: true })
    })
  })
}

// Tira lo que quede del cuerpo (sin guardarlo) y resuelve al acabar (así el cliente llega a leer
// el 401/413). Si sigue llegando más de `max`, se corta la conexión.
function descartarResto(req, max = MAX_DESCARTE) {
  return new Promise((resolve) => {
    if (req.readableEnded) return resolve(true)
    let tirado = 0
    req.on('data', (t) => {
      tirado += t.length
      if (tirado > max) {
        req.destroy()
        resolve(false)
      }
    })
    req.on('end', () => resolve(true))
    req.on('error', () => resolve(false))
    req.on('close', () => resolve(false))
    req.resume()
  })
}

// Mensaje del 500 (excepción no prevista dentro de una ruta). En un 500 NO ha salido ningún aviso:
// nunca se promete la llamada del restaurante sin que recado responda ok:true, y si lo que falló
// fue el propio recado, no se manda a usarlo otra vez ni se promete nada.
const SI_RECADO_OK =
  'SOLO si recado responde ok:true, di que el restaurante le llamará; si no, NO lo prometas: pide disculpas y que vuelva a llamar más tarde.'
export function mensaje500(ruta) {
  switch (ruta) {
    case '/retell/recado':
      return 'Ha fallado el sistema y el aviso NO ha llegado al restaurante. NO confirmes nada y NO prometas ninguna llamada del restaurante. Pide disculpas y que vuelva a llamar más tarde.'
    case '/retell/reservar':
    case '/retell/disponibilidad':
      return `Ha fallado el sistema y el restaurante NO ha recibido ningún aviso. NO confirmes la reserva. Usa recado con tipo sin_confirmar (nombre, teléfono, día, hora y personas). ${SI_RECADO_OK}`
    case '/retell/cambiar':
      return `Ha fallado el sistema y el restaurante NO ha recibido ningún aviso. NO confirmes ningún cambio. Usa recado (tipo recado) con su nombre, teléfono, la reserva que tiene y cómo la quiere. ${SI_RECADO_OK}`
    case '/retell/cancelar':
      return `Ha fallado el sistema y el restaurante NO ha recibido ningún aviso. NO digas que la reserva está cancelada. Usa recado (tipo recado) con su nombre, teléfono y el día de la reserva que quiere anular. ${SI_RECADO_OK}`
    default:
      return `Ha fallado el sistema. NO confirmes nada. Usa recado (tipo recado) con su nombre, teléfono y lo que pide. ${SI_RECADO_OK}`
  }
}

export function crearServidor(deps) {
  return http.createServer(async (req, res) => {
    const inicio = Date.now()
    let ruta = '?'
    let callId = null
    res.on('finish', () => {
      console.log(
        JSON.stringify({ ruta, metodo: req.method, status: res.statusCode, ms: Date.now() - inicio, call_id: callId })
      )
    })

    try {
      try {
        ruta = new URL(req.url ?? '/', 'http://localhost').pathname
      } catch {
        ruta = '?'
      }
      const rutaLog = ruta.slice(0, 80).replace(/[^A-Za-z0-9/_.-]/g, '')

      if (ruta === '/salud') {
        ruta = rutaLog
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          req.resume()
          return enviar(res, 405, { ok: false, error: 'metodo_no_permitido' }, { Allow: 'GET' })
        }
        req.resume()
        return enviar(res, 200, { ok: true })
      }

      if (Object.hasOwn(RUTAS_PANEL, ruta)) {
        const manejadorPanel = RUTAS_PANEL[ruta]
        ruta = rutaLog
        const cors = cabecerasCors(req.headers.origin, deps?.env)
        if (req.method === 'OPTIONS') {
          req.resume()
          return enviar(res, 204, null, cors)
        }
        if (req.method !== 'POST') {
          req.resume()
          return enviar(res, 405, { ok: false, error: 'metodo_no_permitido' }, { Allow: 'POST, OPTIONS', ...cors })
        }
        if (!traeCredencial(req.headers)) {
          enviar(res, 401, { ok: false, error: 'no_autorizado' }, { Connection: 'close', ...cors })
          descartarResto(req, MAX_DESCARTE_SIN_FIRMA)
          return
        }
        const declaradoPanel = Number(req.headers['content-length'])
        const leidoPanel =
          Number.isFinite(declaradoPanel) && declaradoPanel > MAX_CUERPO_PANEL
            ? { demasiado: true }
            : await leerCuerpo(req, MAX_CUERPO_PANEL)
        if (leidoPanel.demasiado) {
          enviar(res, 413, { ok: false, error: 'cuerpo_demasiado_grande' }, { Connection: 'close', ...cors })
          descartarResto(req, MAX_DESCARTE_SIN_FIRMA)
          return
        }
        if (leidoPanel.roto) return enviar(res, 400, { ok: false, error: 'cuerpo_no_valido' }, cors)
        let rp
        try {
          rp = await manejadorPanel({ rawBody: leidoPanel.cuerpo, headers: req.headers, deps })
        } catch (e) {
          console.error(JSON.stringify({ nivel: 'error', ruta, fase: 'servidor', error: e?.name || 'error' }))
          return enviar(res, 500, { ok: false, motivo: 'error' }, cors)
        }
        callId = callIdSeguro(rp?.call_id)
        if (!rp || !Number.isInteger(rp.status) || rp.body === undefined) {
          return enviar(res, 500, { ok: false, motivo: 'error' }, cors)
        }
        return enviar(res, rp.status, rp.body, cors)
      }

      // Respuestas del cliente por WhatsApp (Twilio): formulario pequeño, firma de Twilio, TwiML.
      if (ruta === '/twilio/whatsapp') {
        ruta = rutaLog
        if (req.method !== 'POST') {
          req.resume()
          return enviar(res, 405, { ok: false, error: 'metodo_no_permitido' }, { Allow: 'POST' })
        }
        if (typeof req.headers['x-twilio-signature'] !== 'string') {
          enviar(res, 401, { ok: false, error: 'no_autorizado' }, { Connection: 'close' })
          descartarResto(req, MAX_DESCARTE_SIN_FIRMA)
          return
        }
        const leidoWa = await leerCuerpo(req, MAX_CUERPO_PANEL)
        if (leidoWa.demasiado) {
          enviar(res, 413, { ok: false, error: 'cuerpo_demasiado_grande' }, { Connection: 'close' })
          descartarResto(req, MAX_DESCARTE_SIN_FIRMA)
          return
        }
        if (leidoWa.roto) return enviar(res, 400, { ok: false, error: 'cuerpo_no_valido' })
        const rw = await whatsappEntrante({ rawBody: leidoWa.cuerpo, headers: req.headers, deps })
        if (res.headersSent) return
        res.writeHead(rw.status, {
          'Content-Type': 'text/xml; charset=utf-8',
          'Content-Length': Buffer.byteLength(rw.xml),
          'Cache-Control': 'no-store',
        })
        return res.end(rw.xml)
      }

      const manejador = Object.hasOwn(RUTAS, ruta) ? RUTAS[ruta] : null
      ruta = rutaLog
      if (!manejador) {
        req.resume()
        return enviar(res, 404, { ok: false, error: 'no_existe' })
      }
      if (req.method !== 'POST') {
        req.resume()
        return enviar(res, 405, { ok: false, error: 'metodo_no_permitido' }, { Allow: 'POST' })
      }

      // Sin cabecera de firma con la forma de Retell no puede ser Retell: 401 AL MOMENTO, sin
      // esperar ni guardar el cuerpo (si no, cualquiera podía retener hasta MAX_CUERPO por
      // conexión durante requestTimeout). La firma de verdad se comprueba en la ruta.
      if (!tieneFirmaConForma(req.headers)) {
        enviar(res, 401, { ok: false, error: 'no_autorizado' }, { Connection: 'close' })
        descartarResto(req, MAX_DESCARTE_SIN_FIRMA)
        return
      }

      // Content-Length declarado por encima del tope: 413 al momento (sin esperar al cuerpo).
      // Si no lo declara (chunked), leerCuerpo corta al pasar el tope.
      const declarado = Number(req.headers['content-length'])
      const leido = Number.isFinite(declarado) && declarado > MAX_CUERPO ? { demasiado: true, alMomento: true } : await leerCuerpo(req)
      if (leido.demasiado) {
        // Sin firma comprobada no se puede avisar a nadie (no se sabe de quién es): se registra
        // como error y el agente recibe instrucción de NO confirmar.
        console.error(JSON.stringify({ nivel: 'error', ruta, fase: 'cuerpo', error: 'cuerpo_demasiado_grande' }))
        const cuerpo413 = {
          ok: false,
          cabe: false,
          motivo: 'error',
          error: 'cuerpo_demasiado_grande',
          mensaje_para_agente:
            'Ha fallado el sistema. NO confirmes nada. Pide disculpas y di al cliente que vuelva a llamar al restaurante más tarde.',
        }
        if (leido.alMomento) {
          // Se contesta ya; lo que siga llegando se tira sin guardarlo (hasta MAX_DESCARTE, luego
          // se corta) para que el cliente termine de enviar y pueda leer el 413.
          enviar(res, 413, cuerpo413)
          descartarResto(req)
          return
        }
        await descartarResto(req)
        return enviar(res, 413, cuerpo413, { Connection: 'close' })
      }
      if (leido.roto) return enviar(res, 400, { ok: false, error: 'cuerpo_no_valido' })

      const r = await manejador({ rawBody: leido.cuerpo, headers: req.headers, deps })
      callId = callIdSeguro(r?.call_id)
      if (!r || !Number.isInteger(r.status) || r.body === undefined) throw new Error('respuesta_de_ruta_rara')
      return enviar(res, r.status, r.body)
    } catch (e) {
      // Sin detalles hacia fuera. Nunca ok/cabe:true.
      console.error(JSON.stringify({ nivel: 'error', ruta, call_id: callId, fase: 'servidor', error: e?.name || 'error' }))
      return enviar(res, 500, {
        ok: false,
        cabe: false,
        motivo: 'error',
        mensaje_para_agente: mensaje500(ruta),
      })
    }
  })
}

// ─── arranque real (Railway) ─────────────────────────────────────────────────────────

const ejecutadoDirectamente = (() => {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
  } catch {
    return false
  }
})()

if (ejecutadoDirectamente) {
  const env = process.env
  const faltan = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'RETELL_API_KEY'].filter((k) => !env[k])
  if (faltan.length) console.error(JSON.stringify({ nivel: 'error', fase: 'arranque', faltan_variables: faltan }))
  const avisosSinConfigurar = ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY', 'TWILIO_API_SECRET', 'TWILIO_SMS_FROM', 'RESEND_API_KEY'].filter(
    (k) => !env[k]
  )
  if (avisosSinConfigurar.length) {
    console.error(JSON.stringify({ nivel: 'aviso', fase: 'arranque', avisos_sin_configurar: avisosSinConfigurar }))
  }
  // Panel y llamada web (pieza 1, tarea 6): sin estas, esas rutas no abren nada (401/503), el agente sigue igual.
  const panelSinConfigurar = ['RETELL_AGENTE', 'RETELL_AGENTE_PRUEBAS', 'INTERNO_TOKEN', 'PANEL_ORIGENES'].filter((k) => !env[k])
  if (panelSinConfigurar.length) {
    console.error(JSON.stringify({ nivel: 'aviso', fase: 'arranque', panel_sin_configurar: panelSinConfigurar }))
  }
  // WhatsApp al cliente: apagado salvo que se encienda; si está encendido y falta algo, que se vea.
  const modoWhatsapp = String(env.WHATSAPP_MODO ?? '').trim().toLowerCase() || 'apagado'
  const whatsappSinConfigurar = ['WHATSAPP_FROM', 'WHATSAPP_PLANTILLA_CONFIRMACION'].filter((k) => !env[k])
  console.error(JSON.stringify({ nivel: 'aviso', fase: 'arranque', whatsapp: modoWhatsapp, ...(modoWhatsapp !== 'apagado' && whatsappSinConfigurar.length ? { whatsapp_sin_configurar: whatsappSinConfigurar } : {}) }))
  // Sin LOCALES_RESPALDO, con la base caída y el proceso recién arrancado no hay a quién avisar.
  if (!env.LOCALES_RESPALDO) {
    console.error(JSON.stringify({ nivel: 'aviso', fase: 'arranque', falta_respaldo: 'LOCALES_RESPALDO' }))
  }

  const deps = {
    db: crearDb({ url: env.SUPABASE_URL, clave: env.SUPABASE_SECRET_KEY, timeoutMs: TIMEOUT_DB_MS }),
    avisar: (local, reserva, tipo) => avisarReal(local, reserva, tipo, { env }),
    whatsapp: (local, reserva) => confirmarPorWhatsapp(local, reserva, { env }),
    env,
    ahora: () => new Date(),
  }
  const servidor = crearServidor(deps)
  // Recordatorio por WhatsApp (lib/recordatorio.js): cada 5 minutos, si está encendido.
  const pararRecordatorios = recordatorioEncendido(env) ? arrancarRecordatorios(deps) : () => {}
  console.error(JSON.stringify({ nivel: 'aviso', fase: 'arranque', whatsapp_recordatorio: recordatorioEncendido(env), whatsapp_respuestas: Boolean(env.TWILIO_AUTH_TOKEN && env.WHATSAPP_URL_RESPUESTAS) }))
  servidor.requestTimeout = 30_000
  servidor.headersTimeout = 15_000
  const puerto = Number(env.PORT) || 3000
  servidor.listen(puerto, '0.0.0.0', () => {
    console.log(JSON.stringify({ nivel: 'info', fase: 'arranque', puerto }))
  })
  // Redeploy: deja de aceptar conexiones, termina las peticiones en curso y espera a los avisos
  // de segundo plano («nueva», «cancelada» y sus reintentos, que se adelantan con apurar()).
  let parando = false
  const parar = async () => {
    if (parando) return
    parando = true
    const limite = Date.now() + ESPERA_APAGADO_MS
    setTimeout(() => process.exit(0), ESPERA_APAGADO_MS + 1000).unref()
    apurar()
    pararRecordatorios()
    await new Promise((r) => {
      servidor.close(r)
      servidor.closeIdleConnections?.()
    })
    const quedan = await esperarPendientes(Math.max(0, limite - Date.now()))
    if (quedan > 0) console.error(JSON.stringify({ nivel: 'error', fase: 'apagado', avisos_sin_terminar: quedan }))
    console.log(JSON.stringify({ nivel: 'info', fase: 'apagado', pendientes: cuantosPendientes() }))
    process.exit(0)
  }
  process.on('SIGTERM', parar)
  process.on('SIGINT', parar)
}
