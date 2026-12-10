// Pieza 6, primer paso — WhatsApp de confirmación al cliente (servidor/lib/whatsapp.js) y su
// enganche en /retell/reservar. Ninguna prueba manda nada de verdad: fetch es siempre falso.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'

import {
  confirmarPorWhatsapp, destinoWhatsapp, fechaParaWhatsapp, horaParaWhatsapp, huecosConfirmacion,
} from '../servidor/lib/whatsapp.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { esperarPendientes } from '../servidor/lib/pendientes.js'

const TWILIO_URL = 'https://api.twilio.com/2010-04-01/Accounts/AC_TEST/Messages.json'
const PLANTILLA = 'HX' + 'a'.repeat(32)

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC_TEST',
  TWILIO_API_KEY: 'SK_TEST',
  TWILIO_API_SECRET: 'secreto-no-loguear',
  WHATSAPP_FROM: '+34 960 00 00 01',
  WHATSAPP_PLANTILLA_CONFIRMACION: PLANTILLA,
  WHATSAPP_MODO: 'activo',
}

const LOCAL = { id: 'local-1', nombre: 'El Pato Mareao' }
const RESERVA = { fecha: '2026-12-12', hora: '21:30:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' }

const fetchOk = () => vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ sid: 'SM123' }) }))

afterEach(() => vi.restoreAllMocks())

describe('formato de los huecos', () => {
  it('fecha en palabras con el día de la semana de Madrid', () => {
    expect(fechaParaWhatsapp('2026-12-12')).toBe('sábado 12 de diciembre')
    expect(fechaParaWhatsapp('2027-01-01')).toBe('viernes 1 de enero')
    expect(fechaParaWhatsapp('2027-02-29')).toBeNull()
    expect(fechaParaWhatsapp('mañana')).toBeNull()
  })

  it('hora a HH:MM', () => {
    expect(horaParaWhatsapp('21:30:00')).toBe('21:30')
    expect(horaParaWhatsapp('9:05')).toBe('09:05')
    expect(horaParaWhatsapp('25:00')).toBeNull()
  })

  it('los 5 huecos, sin saltos de línea ni invisibles; 1 persona en singular', () => {
    const h = huecosConfirmacion({ nombre: 'El Pato\nMareao' }, { ...RESERVA, comensales: 1, nombre: 'Ana\u202e  Ruiz' })
    expect(h).toEqual({ 1: 'El Pato Mareao', 2: 'sábado 12 de diciembre', 3: '21:30', 4: '1 persona', 5: 'Ana Ruiz' })
  })

  it('si falta un hueco no hay mensaje (nunca un hueco vacío)', () => {
    expect(huecosConfirmacion(LOCAL, { ...RESERVA, nombre: '  ' })).toBeNull()
    expect(huecosConfirmacion({ nombre: '' }, RESERVA)).toBeNull()
    expect(huecosConfirmacion(LOCAL, { ...RESERVA, comensales: 0 })).toBeNull()
  })
})

describe('destinoWhatsapp', () => {
  it('móviles españoles y extranjeros sí; fijos y basura no', () => {
    expect(destinoWhatsapp('600112233')).toEqual({ to: '+34600112233' })
    expect(destinoWhatsapp('712345678')).toEqual({ to: '+34712345678' })
    expect(destinoWhatsapp('+34 600 11 22 33')).toEqual({ to: '+34600112233' })
    expect(destinoWhatsapp('+447700900123')).toEqual({ to: '+447700900123' })
    expect(destinoWhatsapp('960322413')).toEqual({ motivo: 'fijo' })
    expect(destinoWhatsapp('+34960322413')).toEqual({ motivo: 'fijo' })
    expect(destinoWhatsapp('')).toEqual({ motivo: 'sin_telefono' })
    expect(destinoWhatsapp('123')).toEqual({ motivo: 'telefono_invalido' })
  })
})

describe('confirmarPorWhatsapp', () => {
  it('manda la plantilla por Twilio con los 5 huecos', async () => {
    const fetch = fetchOk()
    const r = await confirmarPorWhatsapp(LOCAL, RESERVA, { env: ENV, fetch })
    expect(r).toEqual({ enviado: true, sid: 'SM123' })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(TWILIO_URL)
    const p = new URLSearchParams(init.body)
    expect(p.get('From')).toBe('whatsapp:+34960000001')
    expect(p.get('To')).toBe('whatsapp:+34600112233')
    expect(p.get('ContentSid')).toBe(PLANTILLA)
    expect(JSON.parse(p.get('ContentVariables'))).toEqual({
      1: 'El Pato Mareao', 2: 'sábado 12 de diciembre', 3: '21:30', 4: '4 personas', 5: 'Marta López',
    })
    expect(p.has('Body')).toBe(false)
  })

  it('APAGADO por defecto: sin WHATSAPP_MODO no sale nada', async () => {
    const fetch = fetchOk()
    const { WHATSAPP_MODO, ...sinModo } = ENV
    void WHATSAPP_MODO
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: sinModo, fetch })).toEqual({ enviado: false, motivo: 'apagado' })
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: { ...ENV, WHATSAPP_MODO: 'apagado' }, fetch })).toMatchObject({ enviado: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('modo pruebas: solo a los teléfonos de WHATSAPP_SOLO_A', async () => {
    const fetch = fetchOk()
    const env = { ...ENV, WHATSAPP_MODO: 'pruebas', WHATSAPP_SOLO_A: '+34 699 00 00 00, 600112233' }
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env, fetch })).toMatchObject({ enviado: true })
    expect(await confirmarPorWhatsapp(LOCAL, { ...RESERVA, telefono: '611223344' }, { env, fetch })).toEqual({
      enviado: false,
      motivo: 'modo_pruebas_no_en_lista',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a un fijo no se manda nada', async () => {
    const fetch = fetchOk()
    expect(await confirmarPorWhatsapp(LOCAL, { ...RESERVA, telefono: '960322413' }, { env: ENV, fetch })).toEqual({ enviado: false, motivo: 'fijo' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sin configurar (falta plantilla o número) no intenta', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetch = fetchOk()
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: { ...ENV, WHATSAPP_PLANTILLA_CONFIRMACION: '' }, fetch })).toMatchObject({ motivo: 'sin_configurar' })
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: { ...ENV, WHATSAPP_FROM: '' }, fetch })).toMatchObject({ motivo: 'sin_configurar' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('Twilio dice que no o la red cae: nunca lanza, y el registro no lleva datos del cliente ni claves', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const malo = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ code: 63016 }) }))
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: ENV, fetch: malo })).toEqual({ enviado: false, motivo: 'twilio' })
    const roto = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    expect(await confirmarPorWhatsapp(LOCAL, RESERVA, { env: ENV, fetch: roto })).toEqual({ enviado: false, motivo: 'TypeError' })
    const todo = JSON.stringify(log.mock.calls)
    expect(todo).toContain('63016')
    for (const secreto of ['600112233', 'Marta', 'secreto-no-loguear', 'SK_TEST']) expect(todo).not.toContain(secreto)
  })
})

// ─── enganche en /retell/reservar ──────────────────────────────────────────────────

const CLAVE = 'key_retell_de_prueba'
const NUMERO_LOCAL = '+34960000000'
const DEMO = {
  id: 'local-demo',
  nombre: 'La Demo',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 }],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
}
let n = 0
function peticion(call = {}) {
  const rawBody = JSON.stringify({
    name: 'reservar',
    args: { fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600 11 22 33' },
    call: { call_type: 'phone_call', call_id: `call_wa_${++n}`, from_number: '+34611223344', to_number: NUMERO_LOCAL, ...call },
  })
  const ts = Date.now()
  const d = createHmac('sha256', CLAVE).update(rawBody + ts).digest('hex')
  return { rawBody, headers: { 'content-type': 'application/json', 'x-retell-signature': `v=${ts},d=${d}` } }
}
function deps({ whatsapp } = {}) {
  const reservas = []
  return {
    db: {
      obtenerLocalPorNumero: vi.fn(async (num) => (num === NUMERO_LOCAL ? DEMO : null)),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async (p) => {
        const previa = reservas.find((r) => r.call_id === p.call_id)
        if (previa) return { ok: true, reserva_id: previa.id, existente: true }
        const r = { id: `res-${reservas.length + 1}`, ...p }
        reservas.push(r)
        return { ok: true, reserva_id: r.id, existente: false }
      }),
    },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    whatsapp: whatsapp ?? vi.fn(async () => ({ enviado: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date('2026-12-10T10:00:00Z'),
  }
}

describe('/retell/reservar manda la confirmación por WhatsApp', () => {
  it('reserva nueva -> un WhatsApp con el local y los datos de la reserva', async () => {
    const d = deps()
    const r = await reservar({ ...peticion(), deps: d })
    expect(r.body.ok).toBe(true)
    await esperarPendientes(1000)
    expect(d.whatsapp).toHaveBeenCalledTimes(1)
    const [local, reserva] = d.whatsapp.mock.calls[0]
    expect(local.id).toBe('local-demo')
    expect(reserva).toMatchObject({ fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' })
  })

  it('el reintento de Retell con la misma reserva no manda un segundo WhatsApp', async () => {
    const d = deps()
    const p = peticion()
    await reservar({ ...p, deps: d })
    await reservar({ ...p, deps: d })
    await esperarPendientes(1000)
    expect(d.whatsapp).toHaveBeenCalledTimes(1)
  })

  it('simulación de Retell (playground) no manda nada', async () => {
    const d = deps()
    await reservar({ ...peticion({ call_id: 'playground' }), deps: d })
    await esperarPendientes(1000)
    expect(d.whatsapp).not.toHaveBeenCalled()
  })

  it('si el WhatsApp falla, la reserva sigue confirmada', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps({ whatsapp: vi.fn(async () => { throw new Error('x') }) })
    const r = await reservar({ ...peticion(), deps: d })
    expect(r.body.ok).toBe(true)
    await esperarPendientes(1000)
    expect(d.whatsapp).toHaveBeenCalledTimes(1)
  })

  it('sin deps.whatsapp (pruebas antiguas) todo sigue igual', async () => {
    const d = deps()
    delete d.whatsapp
    const r = await reservar({ ...peticion(), deps: d })
    expect(r.body.ok).toBe(true)
  })
})
