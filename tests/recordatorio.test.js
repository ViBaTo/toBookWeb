// Recordatorio por WhatsApp con botones (servidor/lib/recordatorio.js) y las respuestas del cliente
// (servidor/rutas/whatsapp-entrante.js). Ninguna prueba manda nada de verdad: fetch y db son falsos.
// Las reglas de «cuándo toca» viven en la base (supabase/tobook_recordatorios.sql) y se probaron
// aparte contra un Postgres 16 con las piezas aplicadas (ver el PR).

import { describe, it, expect, vi, afterEach } from 'vitest'

import { cuandoParaRecordatorio, huecosRecordatorio, recordatorioEncendido, vueltaRecordatorios } from '../servidor/lib/recordatorio.js'
import { firmaTwilio, twiml, whatsappEntrante, RESPUESTAS } from '../servidor/rutas/whatsapp-entrante.js'
import { crearServidor } from '../servidor/index.js'
import { esperarPendientes } from '../servidor/lib/pendientes.js'

const PLANTILLA = 'HX' + 'b'.repeat(32)
const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const LOCAL_ID = '11111111-1111-4111-8111-111111111111'
const URL_RESP = 'https://agente.tobook.ai/twilio/whatsapp'
const TOKEN = 'token-de-pruebas'

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC_TEST',
  TWILIO_API_KEY: 'SK_TEST',
  TWILIO_API_SECRET: 'secreto',
  WHATSAPP_FROM: '+34960000001',
  WHATSAPP_PLANTILLA_RECORDATORIO: PLANTILLA,
  WHATSAPP_MODO: 'activo',
  TWILIO_AUTH_TOKEN: TOKEN,
  WHATSAPP_URL_RESPUESTAS: URL_RESP,
}
// 18-dic-2026 18:30 en Madrid
const AHORA = new Date('2026-12-18T17:30:00Z')
const RESERVA = { id: ID, local_id: LOCAL_ID, local_nombre: 'El Pato Mareao', fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Marta', telefono: '600112233' }

afterEach(() => vi.restoreAllMocks())

describe('huecos del recordatorio', () => {
  it('hoy / mañana / otro día, en hora de Madrid', () => {
    expect(cuandoParaRecordatorio('2026-12-19', AHORA)).toBe('mañana, sábado 19 de diciembre')
    expect(cuandoParaRecordatorio('2026-12-18', AHORA)).toBe('hoy, viernes 18 de diciembre')
    expect(cuandoParaRecordatorio('2026-12-20', AHORA)).toBe('domingo 20 de diciembre')
    // 23:30 UTC del 18 ya es 19 en Madrid
    expect(cuandoParaRecordatorio('2026-12-19', new Date('2026-12-18T23:30:00Z'))).toBe('hoy, sábado 19 de diciembre')
  })

  it('los 6 huecos, con el id para los botones', () => {
    expect(huecosRecordatorio(RESERVA, AHORA)).toEqual({
      1: 'Marta', 2: 'El Pato Mareao', 3: 'mañana, sábado 19 de diciembre', 4: '21:00', 5: '4 personas', 6: ID,
    })
  })

  it('si falta algo, null (no se manda una plantilla con huecos vacíos)', () => {
    expect(huecosRecordatorio({ ...RESERVA, nombre: ' ' }, AHORA)).toBeNull()
    expect(huecosRecordatorio({ ...RESERVA, id: 'x' }, AHORA)).toBeNull()
    expect(huecosRecordatorio({ ...RESERVA, comensales: 0 }, AHORA)).toBeNull()
  })

  it('encendido solo con modo distinto de apagado y plantilla', () => {
    expect(recordatorioEncendido(ENV)).toBe(true)
    expect(recordatorioEncendido({ ...ENV, WHATSAPP_MODO: '' })).toBe(false)
    expect(recordatorioEncendido({ ...ENV, WHATSAPP_PLANTILLA_RECORDATORIO: '' })).toBe(false)
    // Sin claves de Twilio o sin número de toBook no se coge nada (si no, quedarían en «fallo» para siempre).
    expect(recordatorioEncendido({ ...ENV, TWILIO_API_SECRET: '' })).toBe(false)
    expect(recordatorioEncendido({ ...ENV, WHATSAPP_FROM: '' })).toBe(false)
  })
})

function dbFalsa(lista = [RESERVA]) {
  return {
    cogerRecordatorios: vi.fn(async () => lista),
    apuntarRecordatorio: vi.fn(async () => {}),
  }
}
const fetchOk = () => vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ sid: 'SM' + 'c'.repeat(32) }) }))

describe('vuelta de recordatorios', () => {
  it('coge, manda la plantilla con sus huecos y apunta el SM…', async () => {
    const db = dbFalsa()
    const fetch = fetchOk()
    const r = await vueltaRecordatorios({ db, env: ENV, fetch, ahora: () => AHORA })
    expect(r).toEqual({ cogidas: 1, enviados: 1, fallos: 0 })
    expect(db.cogerRecordatorios).toHaveBeenCalledWith(AHORA, 20, null)
    const cuerpo = new URLSearchParams(fetch.mock.calls[0][1].body)
    expect(cuerpo.get('To')).toBe('whatsapp:+34600112233')
    expect(cuerpo.get('ContentSid')).toBe(PLANTILLA)
    expect(JSON.parse(cuerpo.get('ContentVariables'))['6']).toBe(ID)
    expect(db.apuntarRecordatorio).toHaveBeenCalledWith(ID, 'enviado', 'SM' + 'c'.repeat(32))
  })

  it('apagado: ni siquiera pregunta a la base', async () => {
    const db = dbFalsa()
    await vueltaRecordatorios({ db, env: { ...ENV, WHATSAPP_MODO: 'apagado' }, fetch: fetchOk(), ahora: () => AHORA })
    expect(db.cogerRecordatorios).not.toHaveBeenCalled()
  })

  it('pruebas: la base solo coge los teléfonos de la lista; lista vacía, nada', async () => {
    const db = dbFalsa()
    await vueltaRecordatorios({ db, env: { ...ENV, WHATSAPP_MODO: 'pruebas', WHATSAPP_SOLO_A: '600 11 22 33' }, fetch: fetchOk(), ahora: () => AHORA })
    expect(db.cogerRecordatorios).toHaveBeenCalledWith(AHORA, 20, ['+34600112233'])
    const db2 = dbFalsa()
    await vueltaRecordatorios({ db: db2, env: { ...ENV, WHATSAPP_MODO: 'pruebas' }, fetch: fetchOk(), ahora: () => AHORA })
    expect(db2.cogerRecordatorios).not.toHaveBeenCalled()
  })

  it('si Twilio falla se apunta «fallo» (no se reintenta: mejor uno de menos que dos)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = dbFalsa()
    const fetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ code: 63016 }) }))
    const r = await vueltaRecordatorios({ db, env: ENV, fetch, ahora: () => AHORA })
    expect(r.fallos).toBe(1)
    expect(db.apuntarRecordatorio).toHaveBeenCalledWith(ID, 'fallo', null)
  })

  it('si la base falla, no lanza', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = { cogerRecordatorios: vi.fn(async () => { throw new Error('x') }), apuntarRecordatorio: vi.fn() }
    await expect(vueltaRecordatorios({ db, env: ENV, fetch: fetchOk(), ahora: () => AHORA })).resolves.toEqual({ cogidas: 0, enviados: 0, fallos: 0 })
  })
})

// ─── respuestas del cliente ─────────────────────────────────────────────────────────────

function peticion(campos, { firma } = {}) {
  const params = new URLSearchParams({ From: 'whatsapp:+34600112233', MessageSid: 'SM' + 'd'.repeat(32), ...campos })
  return {
    rawBody: params.toString(),
    headers: { 'x-twilio-signature': firma ?? firmaTwilio(TOKEN, URL_RESP, params) },
  }
}

function depsEntrante(respuesta = { ok: true, accion: 'voy', ya_estaba: false, reserva: { ...RESERVA } }) {
  return {
    env: ENV,
    ahora: () => AHORA,
    avisar: vi.fn(async () => ({ sms: true })),
    db: {
      respuestaCliente: vi.fn(async () => respuesta),
      reservaPorRecordatorio: vi.fn(async () => ID),
      obtenerLocalPorId: vi.fn(async () => ({ id: LOCAL_ID, nombre: 'El Pato Mareao' })),
    },
  }
}

describe('POST /twilio/whatsapp', () => {
  it('firma de Twilio: la del ejemplo de su documentación', () => {
    // https://www.twilio.com/docs/usage/security#validating-requests
    const params = new URLSearchParams({ CallSid: 'CA1234567890ABCDE', Caller: '+14158675310', Digits: '1234', From: '+14158675310', To: '+18005551212' })
    expect(firmaTwilio('12345', 'https://example.com/myapp.php?foo=1&bar=2', params)).toBe('L/OH5YylLD5NRKLltdqwSvS0BnU=')
  })

  it('firma mala: 403 y no toca nada', async () => {
    const deps = depsEntrante()
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `voy:${ID}` }, { firma: 'mala' }), deps })
    expect(r.status).toBe(403)
    expect(deps.db.respuestaCliente).not.toHaveBeenCalled()
  })

  it('sin TWILIO_AUTH_TOKEN o sin URL: 503 y no toca nada', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const deps = depsEntrante()
    deps.env = { ...ENV, TWILIO_AUTH_TOKEN: '' }
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `voy:${ID}` }), deps })
    expect(r.status).toBe(503)
    expect(deps.db.respuestaCliente).not.toHaveBeenCalled()
  })

  it('«Sí, allí estaré»: respuesta voy con el teléfono de quien escribe', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const deps = depsEntrante()
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `voy:${ID}`, Body: 'Sí, allí estaré' }), deps })
    expect(r.status).toBe(200)
    expect(deps.db.respuestaCliente).toHaveBeenCalledWith(expect.objectContaining({ reserva_id: ID, telefono: '+34600112233', respuesta: 'voy', texto: null }))
    expect(r.xml).toContain('¡Perfecto, Marta! Te esperamos.')
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('«No puedo ir»: cancela y avisa al restaurante una vez', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const deps = depsEntrante({ ok: true, accion: 'no_voy', ya_estaba: false, reserva: { ...RESERVA } })
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `no_voy:${ID}` }), deps })
    await esperarPendientes(1000)
    expect(r.xml).toContain('Reserva cancelada')
    expect(deps.avisar).toHaveBeenCalledTimes(1)
    expect(deps.avisar.mock.calls[0][2]).toBe('cancelada')

    const deps2 = depsEntrante({ ok: true, accion: 'no_voy', ya_estaba: true, reserva: { ...RESERVA } })
    await whatsappEntrante({ ...peticion({ ButtonPayload: `no_voy:${ID}` }), deps: deps2 })
    await esperarPendientes(1000)
    expect(deps2.avisar).not.toHaveBeenCalled()
  })

  it('«No puedo ir» con el local sin leer al momento: el aviso sale igual al reintentar', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const deps = depsEntrante({ ok: true, accion: 'no_voy', ya_estaba: false, reserva: { ...RESERVA } })
    deps.db.obtenerLocalPorId = vi.fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue({ id: LOCAL_ID, nombre: 'El Pato Mareao' })
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `no_voy:${ID}` }), deps })
    expect(r.xml).toContain('Reserva cancelada')
    await esperarPendientes(5000)
    expect(deps.avisar).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('«Cambiar la reserva»: le dice que le llamará el restaurante', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const deps = depsEntrante({ ok: true, accion: 'cambiar', ya_estaba: false, reserva: { ...RESERVA } })
    const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `cambiar:${ID}` }), deps })
    expect(r.xml).toContain('Avisamos a El Pato Mareao y te llamarán')
  })

  it('texto a mano contestando al recordatorio: va como pendiente', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const deps = depsEntrante({ ok: true, accion: 'texto', ya_estaba: false, reserva: { ...RESERVA } })
    const r = await whatsappEntrante({ ...peticion({ Body: '¿Puedo llevar al perro?', OriginalRepliedMessageSid: 'SM' + 'c'.repeat(32) }), deps })
    expect(deps.db.reservaPorRecordatorio).toHaveBeenCalledWith('SM' + 'c'.repeat(32))
    expect(deps.db.respuestaCliente).toHaveBeenCalledWith(expect.objectContaining({ respuesta: 'texto', texto: '¿Puedo llevar al perro?' }))
    expect(r.xml).toContain('se lo pasamos a El Pato Mareao')
  })

  it('un mensaje cualquiera: no toca nada y explica qué número es', async () => {
    const deps = depsEntrante()
    const r = await whatsappEntrante({ ...peticion({ Body: 'Hola' }), deps })
    expect(deps.db.respuestaCliente).not.toHaveBeenCalled()
    expect(r.xml).toContain(RESPUESTAS.desconocido)
  })

  it('reserva ya cancelada o de otro número: no se toca y se le dice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const motivo of ['no_vigente', 'no_coincide', 'pasada']) {
      const r = await whatsappEntrante({ ...peticion({ ButtonPayload: `voy:${ID}` }), deps: depsEntrante({ ok: false, motivo }) })
      expect(r.xml).toContain(RESPUESTAS[motivo])
    }
  })

  it('TwiML escapa lo que pone el cliente', () => {
    expect(twiml('a <b> & "c"')).toContain('a &lt;b&gt; &amp; &quot;c&quot;')
  })

  it('por el servidor: TwiML, sin firma 401', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const servidor = crearServidor(depsEntrante())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    const base = `http://127.0.0.1:${servidor.address().port}/twilio/whatsapp`
    try {
      const p = peticion({ ButtonPayload: `voy:${ID}` })
      const ok = await fetch(base, { method: 'POST', body: p.rawBody, headers: { ...p.headers, 'Content-Type': 'application/x-www-form-urlencoded' } })
      expect(ok.status).toBe(200)
      expect(ok.headers.get('content-type')).toMatch(/text\/xml/)
      expect(await ok.text()).toContain('<Message>')
      const sin = await fetch(base, { method: 'POST', body: p.rawBody })
      expect(sin.status).toBe(401)
    } finally {
      await new Promise((ok) => servidor.close(ok))
    }
  })
})
