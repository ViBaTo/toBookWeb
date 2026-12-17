// WhatsApp al cliente: RECORDATORIO con botones (pieza 6, segundo paso; decisión de Vicente
// del 17-dic-2026). La tarde antes de la reserva (o unas horas antes si se reservó para el mismo
// día) toBook manda una plantilla con tres botones: «Sí, allí estaré», «Cambiar la reserva» y
// «No puedo ir». Lo que pulse el cliente llega a rutas/whatsapp-entrante.js.
//
// Cuándo toca recordar a cada reserva lo decide la base (tobook_coger_recordatorios en
// supabase/tobook_recordatorios.sql): la tarde antes desde las 18:00, nunca de noche, nunca a menos
// de 90 minutos, nunca a quien reservó hace menos de 6 horas, solo móviles, una vez por reserva.
// Aquí solo se pregunta cada pocos minutos «¿a quién toca?» y se manda.
//
// PLANTILLA «tobook_recordatorio» (texto propuesto para pedir a Meta, categoría «utility», es),
// tipo twilio/quick-reply en el Content Template Builder:
//   Hola {{1}}, te recordamos tu reserva en {{2}}: {{3}} a las {{4}}, {{5}}.
//   ¿Nos confirmas que vienes? Si no puedes, avísanos y la mesa le llegará a otra persona.
//   Botones (título · id):
//     «Sí, allí estaré»     · voy:{{6}}
//     «Cambiar la reserva»  · cambiar:{{6}}
//     «No puedo ir»         · no_voy:{{6}}
//   {{1}} nombre · {{2}} local · {{3}} «mañana, sábado 19 de diciembre» · {{4}} «21:30»
//   {{5}} «4 personas» · {{6}} id de la reserva (no se ve; vuelve en ButtonPayload)
// Igual que la confirmación: se rellenan SIEMPRE los 6 huecos y ninguno va vacío.
//
// Interruptor: el mismo WHATSAPP_MODO de la confirmación (apagado | pruebas | activo). Además hace
// falta WHATSAPP_PLANTILLA_RECORDATORIO (HX… de Twilio). Sin ella no se coge ninguna reserva.

import { whatsappConfigurado, cortar, destinoWhatsapp, fechaParaWhatsapp, horaParaWhatsapp, limpio, listaPruebas, mandarPlantilla, modoWhatsapp, permitido } from './whatsapp.js'

const ZONA = 'Europe/Madrid'
const MAX_HUECO = 60
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const CADA_MS = 5 * 60_000
const POR_VUELTA = 20

const fechaMadrid = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 'hoy, viernes 18 de diciembre' | 'mañana, sábado 19 de diciembre' | 'sábado 19 de diciembre'. */
export function cuandoParaRecordatorio(fecha, ahora) {
  const texto = fechaParaWhatsapp(fecha)
  if (!texto) return null
  const hoy = fechaMadrid.format(ahora)
  const manana = fechaMadrid.format(new Date(ahora.getTime() + 24 * 3600_000))
  if (fecha === hoy) return `hoy, ${texto}`
  if (fecha === manana) return `mañana, ${texto}`
  return texto
}

/** Los 6 huecos de la plantilla, o null si falta alguno. */
export function huecosRecordatorio(reserva, ahora) {
  const r = reserva || {}
  const nombre = cortar(limpio(r.nombre), MAX_HUECO)
  const local = cortar(limpio(r.local_nombre), MAX_HUECO)
  const cuando = cuandoParaRecordatorio(limpio(r.fecha), ahora)
  const hora = horaParaWhatsapp(r.hora)
  const n = Number(limpio(r.comensales))
  const personas = Number.isInteger(n) && n > 0 ? (n === 1 ? '1 persona' : `${n} personas`) : ''
  const id = limpio(r.id)
  if (!nombre || !local || !cuando || !hora || !personas || !UUID.test(id)) return null
  return { 1: nombre, 2: local, 3: cuando, 4: hora, 5: personas, 6: id.toLowerCase() }
}

/**
 * ¿Está encendido el recordatorio? Modo distinto de apagado, plantilla puesta y claves de Twilio y
 * número de toBook: si falta algo no se coge ninguna reserva (si no, quedarían como «fallo» y ya no
 * se les mandaría nunca, aunque luego se arregle la configuración).
 */
export function recordatorioEncendido(env) {
  return modoWhatsapp(env) !== 'apagado' && /^HX[0-9a-f]{32}$/i.test(limpio(env?.WHATSAPP_PLANTILLA_RECORDATORIO)) && whatsappConfigurado(env)
}

/**
 * Una vuelta: coge las reservas a las que toca recordar y manda a cada una su WhatsApp.
 *   -> { cogidas, enviados, fallos }   (nunca lanza)
 */
export async function vueltaRecordatorios(deps) {
  const res = { cogidas: 0, enviados: 0, fallos: 0 }
  const env = deps?.env ?? {}
  if (!recordatorioEncendido(env) || typeof deps?.db?.cogerRecordatorios !== 'function') return res
  const ahora = typeof deps.ahora === 'function' ? deps.ahora() : new Date()
  // En pruebas, la base solo coge las de esos teléfonos; las demás quedan para cuando se encienda.
  const soloA = modoWhatsapp(env) === 'pruebas' ? listaPruebas(env) : null
  if (soloA && soloA.length === 0) return res

  let lista
  try {
    lista = await deps.db.cogerRecordatorios(ahora, POR_VUELTA, soloA)
  } catch (e) {
    console.error(JSON.stringify({ nivel: 'error', fase: 'whatsapp_recordatorio', paso: 'coger', error: e?.codigo || e?.name || 'error' }))
    return res
  }
  res.cogidas = lista.length

  for (const reserva of lista) {
    const contexto = { local: reserva?.local_id ?? null }
    const { to } = destinoWhatsapp(reserva?.telefono)
    let r
    if (!to || permitido(env, to)) r = { enviado: false, motivo: 'no_permitido' }
    else {
      r = await mandarPlantilla(
        { to, plantilla: env.WHATSAPP_PLANTILLA_RECORDATORIO, huecos: huecosRecordatorio(reserva, ahora), fase: 'whatsapp_recordatorio', contexto },
        { env, fetch: deps.fetch }
      )
    }
    if (r.enviado) res.enviados++
    else res.fallos++
    try {
      await deps.db.apuntarRecordatorio(reserva.id, r.enviado ? 'enviado' : 'fallo', r.sid ?? null)
    } catch (e) {
      console.error(JSON.stringify({ nivel: 'error', fase: 'whatsapp_recordatorio', paso: 'apuntar', ...contexto, error: e?.codigo || e?.name || 'error' }))
    }
  }
  if (res.cogidas) console.log(JSON.stringify({ nivel: 'info', fase: 'whatsapp_recordatorio', ...res }))
  return res
}

/**
 * Arranca las vueltas cada CADA_MS (la primera al minuto de arrancar). Dos vueltas nunca se
 * pisan. El temporizador no retiene el proceso. -> función para pararlo.
 */
export function arrancarRecordatorios(deps, { cada = CADA_MS, primera = 60_000 } = {}) {
  let ocupado = false
  const vuelta = async () => {
    if (ocupado) return
    ocupado = true
    try {
      await vueltaRecordatorios(deps)
    } finally {
      ocupado = false
    }
  }
  const t0 = setTimeout(vuelta, primera)
  const t = setInterval(vuelta, cada)
  t0.unref?.()
  t.unref?.()
  return () => {
    clearTimeout(t0)
    clearInterval(t)
  }
}
