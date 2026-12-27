// Web pública (web/servidor.mjs): páginas estáticas y formulario «Te llamamos».
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import { crearManejador, validarContacto, MAX_POR_IP, MAX_CUERPO } from '../web/servidor.mjs'

const BUENO = { nombre: 'Lucía Martín', restaurante: 'Casa Lola', telefono: '600 000 012', cp: '46001', email: 'lucia@example.com' }

function arrancar(deps) {
  return new Promise((resolve) => {
    const s = http.createServer(crearManejador(deps))
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }))
  })
}
const enviar = (url, cuerpo, cabeceras = {}) =>
  fetch(`${url}/contacto`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabeceras }, body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) })

describe('validarContacto', () => {
  it('acepta lo normal y limpia espacios y saltos de línea', () => {
    expect(validarContacto({ nombre: '  Lucía \n Martín ', restaurante: 'Casa  Lola', telefono: '+34 600 000 012', cp: ' 46001 ', email: ' lucia@example.com ' })).toEqual({
      nombre: 'Lucía Martín',
      restaurante: 'Casa Lola',
      telefono: '+34 600 000 012',
      cp: '46001',
      email: 'lucia@example.com',
    })
  })
  it.each([
    [{ ...BUENO, nombre: 'L' }, 'nombre'],
    [{ ...BUENO, restaurante: '' }, 'restaurante'],
    [{ ...BUENO, telefono: '12345' }, 'telefono'],
    [{ ...BUENO, telefono: 'llámame 600000012' }, 'telefono'],
    [{ ...BUENO, telefono: 600000012 }, 'telefono'],
    [{ ...BUENO, cp: '4600' }, 'cp'],
    [{ ...BUENO, cp: '99001' }, 'cp'],
    [{ ...BUENO, cp: undefined }, 'cp'],
    [{ ...BUENO, email: 'lucia@' }, 'email'],
    [{ ...BUENO, email: 'a@b.com, c@d.com' }, 'email'],
    [{ ...BUENO, email: '' }, 'email'],
    [null, 'cuerpo'],
    [[], 'cuerpo'],
  ])('rechaza %j por %s', (datos, campo) => {
    expect(validarContacto(datos).error).toBe(campo)
  })
})

describe('servidor de la web', () => {
  let s, url
  const fetchFalso = vi.fn(async () => ({ ok: true, status: 200 }))
  const env = { RESEND_API_KEY: 're_prueba', CONTACTO_EMAIL_A: 'dueno@example.com, otro@example.com' }
  let reloj = 1_000_000
  beforeAll(async () => {
    ;({ s, url } = await arrancar({ env, fetch: fetchFalso, ahora: () => reloj }))
  })
  afterAll(() => new Promise((r) => s.close(r)))

  it('sirve la portada, las páginas legales y el estilo', async () => {
    const portada = await fetch(url + '/')
    expect(portada.status).toBe(200)
    expect(portada.headers.get('content-type')).toContain('text/html')
    expect(await portada.text()).toContain('toBook apunta la reserva')
    expect((await fetch(url + '/privacidad')).status).toBe(200)
    expect((await fetch(url + '/terminos/')).status).toBe(200)
    const css = await fetch(url + '/site.css')
    expect(css.headers.get('content-type')).toContain('text/css')
  })

  it('lo que no existe da 404 con la página que lleva a la portada, y no se sale de public/', async () => {
    const r = await fetch(url + '/no-existe')
    expect(r.status).toBe(404)
    expect(await r.text()).toContain('url=/')
    for (const ruta of ['/..%2Fservidor.mjs', '/%2e%2e/package.json', '/.env', '/img/..%2F..%2Fservidor.mjs']) {
      const x = await fetch(url + ruta)
      expect(x.status).toBe(404)
      expect(await x.text()).not.toContain('crearManejador')
    }
  })

  it('un contacto bueno manda el correo a los destinos y contesta ok', async () => {
    fetchFalso.mockClear()
    const r = await enviar(url, BUENO, { 'X-Forwarded-For': '10.0.0.1' })
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true })
    expect(fetchFalso).toHaveBeenCalledTimes(1)
    const [destino, opciones] = fetchFalso.mock.calls[0]
    expect(destino).toBe('https://api.resend.com/emails')
    expect(opciones.headers.Authorization).toBe('Bearer re_prueba')
    const correo = JSON.parse(opciones.body)
    expect(correo.to).toEqual(['dueno@example.com', 'otro@example.com'])
    expect(correo.subject).toBe('Quiere probar toBook: Casa Lola')
    expect(correo.text).toContain('Teléfono: 600 000 012')
    expect(correo.text).toContain('Correo: lucia@example.com')
    expect(correo.text).toContain('Código postal: 46001')
    expect(correo.reply_to).toBe('lucia@example.com')
  })

  it('no manda nada si faltan datos, si el cuerpo no es JSON, si es enorme o si cae el campo trampa', async () => {
    fetchFalso.mockClear()
    expect((await enviar(url, { ...BUENO, telefono: '' })).status).toBe(400)
    expect((await enviar(url, 'hola')).status).toBe(400)
    expect((await enviar(url, BUENO, { 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await enviar(url, { ...BUENO, nombre: 'a'.repeat(MAX_CUERPO) })).status).toBe(413)
    const trampa = await enviar(url, { ...BUENO, web: 'http://spam.example' })
    expect(await trampa.json()).toEqual({ ok: true })
    expect((await fetch(url + '/contacto')).status).toBe(405)
    expect(fetchFalso).not.toHaveBeenCalled()
  })

  it('frena a quien manda demasiados desde la misma dirección y vuelve a dejar pasada una hora', async () => {
    const ip = { 'X-Forwarded-For': '10.0.0.2' }
    for (let i = 0; i < MAX_POR_IP; i++) expect((await enviar(url, BUENO, ip)).status).toBe(200)
    expect((await enviar(url, BUENO, ip)).status).toBe(429)
    expect((await enviar(url, BUENO, { 'X-Forwarded-For': '10.0.0.3' })).status).toBe(200)
    reloj += 60 * 60 * 1000 + 1
    expect((await enviar(url, BUENO, ip)).status).toBe(200)
  })

  it('si el correo falla, lo dice (502) en vez de dar las gracias', async () => {
    reloj += 60 * 60 * 1000 + 1
    fetchFalso.mockResolvedValueOnce({ ok: false, status: 422 })
    expect((await enviar(url, BUENO)).status).toBe(502)
    fetchFalso.mockRejectedValueOnce(new Error('red'))
    expect((await enviar(url, BUENO)).status).toBe(502)
  })

  it('los envíos que fallan no gastan el cupo: se puede volver a intentar', async () => {
    reloj += 60 * 60 * 1000 + 1
    const ip = { 'X-Forwarded-For': '10.0.0.9' }
    for (let i = 0; i < MAX_POR_IP + 2; i++) {
      fetchFalso.mockResolvedValueOnce({ ok: false, status: 500 })
      expect((await enviar(url, BUENO, ip)).status).toBe(502)
    }
    expect((await enviar(url, BUENO, ip)).status).toBe(200)
  })

  it('sin clave o sin destino contesta 503 y no intenta mandar', async () => {
    const f = vi.fn()
    const otro = await arrancar({ env: { RESEND_API_KEY: 're_prueba', CONTACTO_EMAIL_A: 'no-es-correo' }, fetch: f })
    expect((await enviar(otro.url, BUENO)).status).toBe(503)
    expect(f).not.toHaveBeenCalled()
    await new Promise((r) => otro.s.close(r))
  })
})
