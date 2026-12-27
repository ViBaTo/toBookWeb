// Web pública de toBook. Sirve public/ y recibe el formulario «Te llamamos» (POST /contacto),
// que manda un correo a quien diga CONTACTO_EMAIL_A. Sin dependencias.
//
// Variables: PORT · RESEND_API_KEY · CONTACTO_EMAIL_A (uno o varios, con comas) · AVISO_EMAIL_FROM (opcional)
import http from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PUBLICO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const FROM_POR_DEFECTO = 'toBook <reservas@tobook.ai>'
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}
export const MAX_CUERPO = 4096
export const MAX_POR_IP = 5 // por hora
export const MAX_TOTAL = 60 // por hora, entre todos
const HORA_MS = 60 * 60 * 1000

const limpio = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Devuelve los datos limpios o el nombre del campo que falla. */
export function validarContacto(datos) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { error: 'cuerpo' }
  const nombre = limpio(datos.nombre, 80)
  const restaurante = limpio(datos.restaurante, 120)
  const telefonoEscrito = limpio(datos.telefono, 30)
  const cifras = telefonoEscrito.replace(/\D/g, '')
  if (nombre.length < 2) return { error: 'nombre' }
  if (restaurante.length < 2) return { error: 'restaurante' }
  if (cifras.length < 9 || cifras.length > 15 || !/^[+\d][\d\s().-]*$/.test(telefonoEscrito)) return { error: 'telefono' }
  const cp = limpio(datos.cp, 10)
  if (!/^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(cp)) return { error: 'cp' }
  const email = limpio(datos.email, 120)
  if (!/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]{2,}$/.test(email)) return { error: 'email' }
  return { nombre, restaurante, telefono: telefonoEscrito, cp, email }
}

function destinos(texto) {
  return String(texto ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(d))
}

async function leerCuerpo(req) {
  const trozos = []
  let total = 0
  for await (const t of req) {
    total += t.length
    if (total > MAX_CUERPO) return null
    trozos.push(t)
  }
  return Buffer.concat(trozos).toString('utf8')
}

/** Crea el manejador. `deps` deja meter en las pruebas el entorno, el fetch y el reloj. */
export function crearManejador(deps = {}) {
  const env = deps.env ?? process.env
  const fetchFn = deps.fetch ?? globalThis.fetch
  const ahora = deps.ahora ?? Date.now
  const publico = deps.publico ?? PUBLICO
  const envios = [] // { t, ip } de la última hora

  function responder(res, status, cuerpo, cabeceras = {}) {
    res.writeHead(status, {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      ...cabeceras,
    })
    res.end(cuerpo)
  }
  const json = (res, status, objeto) => responder(res, status, JSON.stringify(objeto), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })

  async function fichero(ruta) {
    // Solo dentro de public/: sin «..», sin ficheros ocultos.
    let limpia
    try {
      limpia = decodeURIComponent(ruta)
    } catch {
      return null
    }
    if (limpia.includes('\0') || limpia.split('/').some((p) => p === '..' || p.startsWith('.'))) return null
    const base = path.join(publico, path.normalize(limpia))
    if (base !== publico && !base.startsWith(publico + path.sep)) return null
    const candidatos = path.extname(base) ? [base] : [path.join(base, 'index.html')]
    for (const c of candidatos) {
      try {
        if ((await stat(c)).isFile()) return c
      } catch {
        /* no existe */
      }
    }
    return null
  }

  async function estatico(req, res, ruta) {
    const encontrado = await fichero(ruta)
    const f = encontrado ?? path.join(publico, '404.html')
    const ext = path.extname(f)
    let datos
    try {
      datos = await readFile(f)
    } catch {
      return responder(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' })
    }
    responder(res, encontrado ? 200 : 404, req.method === 'HEAD' ? undefined : datos, {
      'Content-Type': TIPOS[ext] ?? 'application/octet-stream',
      'Content-Length': datos.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    })
  }

  async function contacto(req, res) {
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return json(res, 415, { ok: false, error: 'formato' })
    const texto = await leerCuerpo(req)
    if (texto === null) return json(res, 413, { ok: false, error: 'largo' })
    let datos
    try {
      datos = JSON.parse(texto)
    } catch {
      return json(res, 400, { ok: false, error: 'cuerpo' })
    }
    // Campo trampa: las personas no lo ven. Si viene relleno se contesta «ok» y no se manda nada.
    if (datos && typeof datos === 'object' && typeof datos.web === 'string' && datos.web.trim() !== '') return json(res, 200, { ok: true })
    const v = validarContacto(datos)
    if (v.error) return json(res, 400, { ok: false, error: v.error })

    const t = ahora()
    while (envios.length && t - envios[0].t > HORA_MS) envios.shift()
    const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress || 'desconocida'
    if (envios.length >= MAX_TOTAL || envios.filter((e) => e.ip === ip).length >= MAX_POR_IP) return json(res, 429, { ok: false, error: 'demasiados' })

    const to = destinos(env.CONTACTO_EMAIL_A)
    if (!env.RESEND_API_KEY || to.length === 0) {
      console.error('[contacto] sin configurar: falta RESEND_API_KEY o CONTACTO_EMAIL_A')
      return json(res, 503, { ok: false, error: 'no_disponible' })
    }
    // Solo cuentan los que salen bien: si el correo falla, la persona puede volver a intentarlo.
    const envio = { t, ip }
    envios.push(envio)
    const descontar = () => {
      const i = envios.indexOf(envio)
      if (i !== -1) envios.splice(i, 1)
    }
    const control = new AbortController()
    const reloj = setTimeout(() => control.abort(), 8000)
    try {
      const r = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.AVISO_EMAIL_FROM?.trim() || FROM_POR_DEFECTO,
          to,
          subject: `Quiere probar toBook: ${v.restaurante}`,
          text: `Alguien ha dejado sus datos en tobook.ai para que le llames.\n\nNombre: ${v.nombre}\nRestaurante: ${v.restaurante}\nTeléfono: ${v.telefono}\nCorreo: ${v.email}\nCódigo postal: ${v.cp}\n`,
          reply_to: v.email,
        }),
        signal: control.signal,
      })
      if (!r.ok) {
        descontar()
        console.error('[contacto] el correo no ha salido', { status: r.status })
        return json(res, 502, { ok: false, error: 'no_disponible' })
      }
      console.log('[contacto] recibido y avisado')
      return json(res, 200, { ok: true })
    } catch (e) {
      descontar()
      console.error('[contacto] el correo no ha salido', { error: e?.name === 'AbortError' ? 'timeout' : e?.name || 'error' })
      return json(res, 502, { ok: false, error: 'no_disponible' })
    } finally {
      clearTimeout(reloj)
    }
  }

  return async function atender(req, res) {
    try {
      const ruta = new URL(req.url ?? '/', 'http://localhost').pathname
      if (ruta === '/salud') return responder(res, 200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      if (ruta === '/contacto') {
        if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'metodo' })
        return await contacto(req, res)
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return responder(res, 405, 'Método no permitido', { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' })
      return await estatico(req, res, ruta)
    } catch (e) {
      console.error('[web] error', { error: e?.name || 'error' })
      if (!res.headersSent) responder(res, 500, 'Error', { 'Content-Type': 'text/plain; charset=utf-8' })
      else res.end()
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const puerto = Number(process.env.PORT) || 8080
  http.createServer(crearManejador()).listen(puerto, () => console.log(`[web] escuchando en ${puerto}`))
}
