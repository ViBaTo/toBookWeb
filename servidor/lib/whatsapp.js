// WhatsApp al cliente: CONFIRMACIÓN de la reserva, enviada por toBook (pieza 6, primer paso).
//
//   confirmarPorWhatsapp(local, reserva, deps?) -> Promise<{ enviado: boolean, motivo?: string, sid?: string }>
//     local:   { id, nombre, nombre_hablado? }
//     reserva: { fecha: 'YYYY-MM-DD', hora: 'HH:MM[:SS]', comensales, nombre, telefono }   (telefono normalizado)
//     deps:    { fetch, env }  (en producción: fetch global y process.env)
//
// Cómo sale (diseño, apartado 4.6): UN solo número de WhatsApp de toBook para todos los
// restaurantes, con una plantilla aprobada por Meta (texto fijo, solo cambian los huecos). Se
// manda con la API de mensajes de Twilio (misma cuenta y mismas claves que el SMS al
// restaurante): From/To con prefijo «whatsapp:», ContentSid de la plantilla y ContentVariables.
//   https://www.twilio.com/docs/content/send-templates-created-with-the-content-template-builder
//
// PLANTILLA «tobook_confirmacion» (texto propuesto para pedir a Meta, categoría «utility», es):
//   Reserva confirmada en {{1}}: {{2}} a las {{3}}, {{4}}, a nombre de {{5}}.
//   Si necesitas cambiarla o cancelarla, llama al restaurante. ¡Te esperamos!
//   {{1}} local · {{2}} «sábado 12 de diciembre» · {{3}} «21:30» · {{4}} «4 personas» · {{5}} nombre
// Lección de kliniKOS: NUNCA se manda una plantilla con más huecos de los que rellena el código.
// Aquí se rellenan siempre los 5 y ninguno va vacío (Meta rechaza un hueco vacío).
//
// INTERRUPTOR (WHATSAPP_MODO) — por defecto APAGADO: sin tocar variables no sale nada a nadie.
//   'apagado' (o sin valor)  no se manda nada.
//   'pruebas'                solo a los teléfonos de WHATSAPP_SOLO_A (lista separada por comas,
//                            p. ej. el móvil de Vicente). Al resto de clientes, nada.
//   'activo'                 a todos los clientes con móvil.
// Además hacen falta TWILIO_ACCOUNT_SID, TWILIO_API_KEY, TWILIO_API_SECRET, WHATSAPP_FROM
// (número de WhatsApp de toBook, E.164) y WHATSAPP_PLANTILLA_CONFIRMACION (HX… de Twilio).
//
// Reglas:
// - NUNCA lanza y NUNCA retrasa la respuesta al agente (quien llama lo hace en segundo plano).
// - Solo a MÓVILES: un fijo español (8xx/9xx) no tiene WhatsApp; no se intenta.
// - Los registros no llevan datos del cliente ni claves: solo id del local, motivo, estado HTTP y
//   código de error de Twilio.

const TIMEOUT_MS = 5_000
const ZONA = 'Europe/Madrid'
const MAX_HUECO = 60 // Meta no pone tope corto, pero un nombre de 300 letras no debe llegar entero

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]
const DIA_SEMANA = new Intl.DateTimeFormat('en-US', { timeZone: ZONA, weekday: 'short' })
const NUM_DIA = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

// Meta rechaza huecos con saltos de línea, tabuladores o más de 4 espacios seguidos. Además se
// quitan los invisibles de dirección y de ancho cero (mismo saneado que aviso.js).
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g
const INVISIBLES = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
export const limpio = (v) =>
  v === undefined || v === null ? '' : String(v).replace(INVISIBLES, '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

export function cortar(s, max) {
  if (s.length <= max) return s
  let out = ''
  for (const ch of s) {
    if (out.length + ch.length > max - 1) break
    out += ch
  }
  return out.trimEnd() + '…'
}

/** '2026-12-12' -> 'sábado 12 de diciembre'; fecha imposible o mal formada -> null. */
export function fechaParaWhatsapp(fecha) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(limpio(fecha))
  if (!m) return null
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const instante = new Date(Date.UTC(anio, mes - 1, dia, 12))
  if (instante.getUTCFullYear() !== anio || instante.getUTCMonth() !== mes - 1 || instante.getUTCDate() !== dia) return null
  return `${DIAS[NUM_DIA[DIA_SEMANA.format(instante)]]} ${dia} de ${MESES[mes - 1]}`
}

/** '21:30:00' o '9:05' -> '21:30' / '09:05'; lo demás -> null. */
export function horaParaWhatsapp(hora) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(limpio(hora))
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${m[1].padStart(2, '0')}:${m[2]}`
}

/**
 * Teléfono de la reserva (normalizado por telefono.js: '600112233' o '+447700900123') ->
 * { to: '+34600112233' } o { motivo }. Solo móviles españoles (6xx/7xx); un fijo no tiene WhatsApp.
 */
export function destinoWhatsapp(telefono) {
  const t = limpio(telefono).replace(/[\s.\-()]/g, '')
  if (t === '') return { motivo: 'sin_telefono' }
  if (/^[67]\d{8}$/.test(t)) return { to: '+34' + t }
  if (/^[89]\d{8}$/.test(t)) return { motivo: 'fijo' }
  if (/^\+34[67]\d{8}$/.test(t)) return { to: t }
  if (/^\+34/.test(t)) return { motivo: /^\+34[89]\d{8}$/.test(t) ? 'fijo' : 'telefono_invalido' }
  if (/^\+[1-9]\d{7,14}$/.test(t)) return { to: t }
  return { motivo: 'telefono_invalido' }
}

/** Los 5 huecos de la plantilla, o null si falta alguno (entonces no se manda nada). */
export function huecosConfirmacion(local, reserva) {
  const r = reserva || {}
  const nombreLocal = cortar(limpio(local?.nombre), MAX_HUECO)
  const fecha = fechaParaWhatsapp(r.fecha)
  const hora = horaParaWhatsapp(r.hora)
  const n = Number(limpio(r.comensales))
  const personas = Number.isInteger(n) && n > 0 ? (n === 1 ? '1 persona' : `${n} personas`) : ''
  const nombre = cortar(limpio(r.nombre), MAX_HUECO)
  if (!nombreLocal || !fecha || !hora || !personas || !nombre) return null
  return { 1: nombreLocal, 2: fecha, 3: hora, 4: personas, 5: nombre }
}

/** Teléfonos de WHATSAPP_SOLO_A (modo pruebas), en E.164. */
export function listaPruebas(env) {
  return String(env?.WHATSAPP_SOLO_A ?? '')
    .split(',')
    .map((x) => destinoWhatsapp(x).to)
    .filter(Boolean)
}

/** 'apagado' | 'pruebas' | 'activo' según WHATSAPP_MODO (cualquier otra cosa = apagado). */
export function modoWhatsapp(env) {
  const modo = limpio(env?.WHATSAPP_MODO).toLowerCase()
  return modo === 'activo' || modo === 'pruebas' ? modo : 'apagado'
}

/** ¿Se puede mandar a este número según WHATSAPP_MODO? -> null (sí) o el motivo del no. */
export function permitido(env, to) {
  const modo = modoWhatsapp(env)
  if (modo === 'activo') return null
  if (modo === 'pruebas') return listaPruebas(env).includes(to) ? null : 'modo_pruebas_no_en_lista'
  return 'apagado'
}

function registrar(fase, contexto, detalle) {
  console.error(JSON.stringify({ nivel: 'aviso', fase, ...contexto, ...detalle }))
}

/** ¿Están las claves de Twilio y el número de toBook? (sin eso no sale nada) */
export const whatsappConfigurado = (env) => credenciales(env ?? {}) !== null

/** Número de toBook (E.164) y claves de Twilio, o null si falta algo. */
function credenciales(env) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_API_KEY: key, TWILIO_API_SECRET: secreto } = env
  // El número de toBook puede ser un fijo (WhatsApp Business admite fijos): basta con E.164.
  const from = limpio(env.WHATSAPP_FROM).replace(/^whatsapp:/, '').replace(/[\s.\-()]/g, '')
  if (!sid || !key || !secreto || !/^\+[1-9]\d{7,14}$/.test(from)) return null
  return { sid, key, secreto, from }
}

/**
 * Manda una plantilla aprobada (ContentSid HX…) con sus huecos. Nunca lanza.
 *   -> { enviado: true, sid? } | { enviado: false, motivo }
 * fase: para el registro ('whatsapp_confirmacion', 'whatsapp_recordatorio'…).
 */
export async function mandarPlantilla({ to, plantilla, huecos, fase, contexto = {} }, deps = {}) {
  try {
    const env = deps.env ?? process.env
    const fetchFn = deps.fetch ?? globalThis.fetch
    const cred = credenciales(env)
    const hx = limpio(plantilla)
    if (!cred || !/^HX[0-9a-f]{32}$/i.test(hx)) {
      registrar(fase, contexto, { motivo: 'sin_configurar' })
      return { enviado: false, motivo: 'sin_configurar' }
    }
    if (!huecos) {
      registrar(fase, contexto, { motivo: 'datos_incompletos' })
      return { enviado: false, motivo: 'datos_incompletos' }
    }

    const ctrl = new AbortController()
    const reloj = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
    try {
      const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cred.sid)}/Messages.json`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${cred.key}:${cred.secreto}`).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          From: `whatsapp:${cred.from}`,
          To: `whatsapp:${to}`,
          ContentSid: hx,
          ContentVariables: JSON.stringify(huecos),
        }).toString(),
      })
      let cuerpo = null
      try {
        cuerpo = await res.json()
      } catch {
        /* cuerpo no JSON */
      }
      if (!res.ok) {
        registrar(fase, contexto, { motivo: 'twilio', status: res.status, codigo: cuerpo?.code ?? null })
        return { enviado: false, motivo: 'twilio' }
      }
      return { enviado: true, ...(typeof cuerpo?.sid === 'string' ? { sid: cuerpo.sid } : {}) }
    } finally {
      clearTimeout(reloj)
    }
  } catch (e) {
    const error = e?.name === 'AbortError' ? 'timeout' : e?.name || 'error'
    registrar(fase, contexto, { motivo: 'fallo', error })
    return { enviado: false, motivo: error }
  }
}

export async function confirmarPorWhatsapp(local, reserva, deps = {}) {
  const contexto = { local: local?.id ?? null }
  try {
    const env = deps.env ?? process.env
    const { to, motivo } = destinoWhatsapp(reserva?.telefono)
    if (!to) return { enviado: false, motivo }

    const bloqueo = permitido(env, to)
    if (bloqueo) return { enviado: false, motivo: bloqueo }

    return await mandarPlantilla(
      { to, plantilla: env.WHATSAPP_PLANTILLA_CONFIRMACION, huecos: huecosConfirmacion(local, reserva), fase: 'whatsapp_confirmacion', contexto },
      { ...deps, env }
    )
  } catch (e) {
    registrar('whatsapp_confirmacion', contexto, { motivo: 'fallo', error: e?.name || 'error' })
    return { enviado: false, motivo: e?.name || 'error' }
  }
}
