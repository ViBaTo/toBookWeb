// Tarea 3 — pruebas del revisor adversario. Intentan romper el servidor del agente.
// Si una falla, es un problema real (no se borra: se arregla el código).

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { recado } from '../servidor/rutas/recado.js'
import { verificarRetell } from '../servidor/lib/retell.js'
import { crearDb } from '../servidor/lib/db.js'
import { normalizarTelefono, esTelefonoValido } from '../servidor/lib/telefono.js'
import { crearServidor, MAX_CUERPO } from '../servidor/index.js'

const CLAVE = 'key_retell_adversario'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-adv',
  nombre: 'La Demo',
  retell_agent_id: 'agent_adv',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [
    { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})

let n = 0
const nuevoCallId = () => `call_adv_${Date.now()}_${++n}`

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  return `v=${ts},d=${createHmac('sha256', clave).update(raw + ts).digest('hex')}`
}

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

// Base falsa que imita el SQL de verdad: idempotencia solo sobre CONFIRMADAS, cancelar las pasa a cancelada.
function dbComoSql({ local = DEMO, ocupacion = [] } = {}) {
  const reservas = []
  return {
    reservas,
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? local : null)),
    ocupacion: vi.fn(async () => ocupacion),
    reservar: vi.fn(async (p) => {
      const previa = reservas.find((r) => r.call_id === p.call_id && r.estado === 'confirmada')
      if (previa) {
        const misma = previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales
        return misma
          ? { ok: true, reserva_id: previa.id, existente: true }
          : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: previa }
      }
      const r = { id: `r${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false }
    }),
    cancelar: vi.fn(async (_l, fecha, tel) => {
      const c = reservas.filter((r) => r.fecha === fecha && r.telefono === tel && r.estado === 'confirmada')
      c.forEach((r) => (r.estado = 'cancelada'))
      return { ok: true, canceladas: c.length, reservas: c.map((r) => ({ fecha: r.fecha, hora: r.hora, comensales: r.comensales })) }
    }),
  }
}

function deps(db = dbComoSql(), extra = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
    ...extra,
  }
}

const tipos = (d) => d.avisar.mock.calls.map((c) => c[2])
const espera = () => new Promise((r) => setTimeout(r, 0))

// ─── reglas que no se negocian ────────────────────────────────────────────────────

describe('cambiar la reserva dentro de la misma llamada (cancelar y volver a reservar)', () => {
  it('la reserva nueva tras cancelar la primera también avisa «nueva» al restaurante', async () => {
    const d = deps()
    const call = { call_id: nuevoCallId() }
    const r1 = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    expect(r1.body.ok).toBe(true)
    const c = await cancelar({ ...peticion({ fecha_texto: 'el domingo' }, call), deps: d })
    expect(c.body.canceladas).toBe(1)
    const r2 = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '21:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    expect(r2.body.ok).toBe(true)
    await espera()
    // nueva (14:00), cancelada (14:00), nueva (21:00): si falta la última, el restaurante
    // cree que la mesa está libre y el cliente llega a las 21:00 sin reserva.
    expect(tipos(d)).toEqual(['nueva', 'cancelada', 'nueva'])
  })
})

describe('base caída: nunca ok:true y SIEMPRE sale el aviso sin_confirmar', () => {
  it('reservar con la base caída al buscar el local (proceso recién arrancado) -> aviso sin_confirmar igualmente', async () => {
    const db = dbComoSql()
    db.obtenerLocalPorNumero = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const r = await reservar({
      ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }, { to_number: '+34960000081' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tipos(d)).toContain('sin_confirmar')
  })

  it('recado (camino de emergencia) sale aunque la base no conteste y el local no esté en memoria', async () => {
    const db = dbComoSql()
    db.obtenerLocalPorNumero = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const r = await recado({
      ...peticion({ nombre: 'Ana', texto: 'quería mesa', tipo: 'sin_confirmar' }, { to_number: '+34960000082' }),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(tipos(d)).toEqual(['sin_confirmar'])
  })

  it('base real (crearDb) que no contesta al guardar -> ok:false error y sin_confirmar, en poco tiempo', async () => {
    let llamada = 0
    const fetchFalso = vi.fn((url, init) => {
      // Pieza 3: evaluar también lee los turnos bloqueados (ninguno aquí); no cuenta como llamada.
      if (url.includes('tobook_bloqueos')) return Promise.resolve(new Response('[]', { status: 200 }))
      llamada++
      if (url.includes('tobook_numeros')) return Promise.resolve(new Response(JSON.stringify([{ local: DEMO }]), { status: 200 }))
      if (url.includes('tobook_ocupacion')) return Promise.resolve(new Response('[]', { status: 200 }))
      return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' }))))
    })
    const db = crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch: fetchFalso, timeoutMs: 50 })
    const d = deps(db)
    const t0 = Date.now()
    const r = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }), deps: d })
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(llamada).toBe(3)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tipos(d)).toEqual(['sin_confirmar'])
  })

  it('cuerpo que se queda colgado (cabeceras sí, JSON no) -> también se corta', async () => {
    const fetchFalso = vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }))
    const db = crearDb({ url: 'https://x.supabase.co', clave: 'k', fetch: fetchFalso, timeoutMs: 30 })
    await expect(db.obtenerLocalPorNumero(NUMERO_LOCAL)).rejects.toThrow()
  })

  it.each([
    [{ ok: 'true', reserva_id: 'x' }],
    [{ ok: true, reserva_id: '' }],
    [{ ok: true }],
    [{ ok: true, reserva_id: 123 }],
    [[{ ok: true, reserva_id: 'x' }]],
    ['ok'],
    [{ ok: false, motivo: 'local_desconocido' }],
  ])('respuesta rara de tobook_reservar %j -> nunca ok:true', async (resp) => {
    const db = dbComoSql()
    db.reservar = vi.fn(async () => resp)
    const d = deps(db)
    const r = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tipos(d)).toEqual(['sin_confirmar'])
  })
})

describe('nada lanza con argumentos raros del LLM', () => {
  const raros = [null, 0, -1, 1e309, true, [], {}, '', '   ', 'null', { a: 1 }, ['14:00'], '14:00; drop table', 'x'.repeat(5000)]
  for (const [nombre, ruta] of Object.entries({ reservar, cancelar, disponibilidad, recado })) {
    it(`${nombre}: ningún valor raro hace lanzar ni da ok/cabe true`, async () => {
      for (const v of raros) {
        const d = deps()
        const args = { fecha_texto: v, hora: v, comensales: v, nombre: v, telefono: v, notas: v, texto: v, tipo: v }
        const r = await ruta({ ...peticion(args), deps: d })
        expect(r.status).toBe(200)
        expect(r.body.ok === true && nombre === 'reservar').toBe(false)
        expect(r.body.cabe).not.toBe(true)
        expect(typeof r.body.mensaje_para_agente).toBe('string')
      }
    })
  }

  it('args que no es objeto (string, lista, null) -> no lanza', async () => {
    for (const args of ['hola', [1, 2], null, 5]) {
      const rawBody = JSON.stringify({ name: 'f', args, call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL } })
      const r = await reservar({ rawBody, headers: { 'x-retell-signature': firmar(rawBody) }, deps: deps() })
      expect(r.status).toBe(200)
      expect(r.body.ok).toBe(false)
    }
  })
})

// ─── fechas, Madrid y bordes de turno ────────────────────────────────────────────

describe('fechas en Madrid y bordes de turno', () => {
  it('a las 00:30 de Madrid (23:30 UTC del sábado) «hoy» es el domingo', async () => {
    const d = deps(dbComoSql(), { ahora: () => new Date('2026-12-12T23:30:00Z') })
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'hoy', hora: '14:00', comensales: 2 }), deps: d })
    expect(r.body.fecha).toBe('2026-12-13')
    expect(r.body.fecha_hablada).toBe('domingo 13 de diciembre')
    expect(r.body.cabe).toBe(true)
  })

  it('cambio de hora (28-mar-2027): «mañana» a las 23:00 del sábado es el domingo 28 y cabe a las 13:00', async () => {
    // sábado 27-mar-2027 23:00 Madrid (UTC+1) = 22:00Z
    const d = deps(dbComoSql(), { ahora: () => new Date('2027-03-27T22:00:00Z') })
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'mañana', hora: '13:00', comensales: 2 }), deps: d })
    expect(r.body.fecha).toBe('2027-03-28')
    expect(r.body.fecha_hablada).toBe('domingo 28 de marzo')
    expect(r.body.cabe).toBe(true)
  })

  it.each([
    ['13:00', true],
    ['15:59', true],
    ['15:30', true],
    ['16:00', false],
    ['12:59', false],
    ['23:29', true],
    ['23:30', false],
  ])('hora %s en turnos 13-16 / 20-23:30 -> cabe=%s', async (hora, cabe) => {
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'el domingo', hora, comensales: 2 }), deps: deps() })
    expect(r.body.cabe).toBe(cabe)
  })

  it('la ocupación llega de PostgREST con hora HH:MM:SS: se cuenta (turno lleno -> no cabe)', async () => {
    const db = dbComoSql({ ocupacion: [{ fecha: '2026-12-13', hora: '14:00:00', comensales: 38 }] })
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'el domingo', hora: '13:30', comensales: 4 }), deps: deps(db) })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
  })

  it('el aviso «nueva» lleva la fecha ISO, la hora HH:MM, comensales numéricos y el teléfono normalizado', async () => {
    const d = deps()
    await reservar({
      ...peticion({ fecha_texto: 'el domingo', hora: '14:00:00', comensales: '4', nombre: ' Ana ', telefono: '+34 600-11.22.33' }),
      deps: d,
    })
    await espera()
    const [, reserva, tipo] = d.avisar.mock.calls[0]
    expect(tipo).toBe('nueva')
    expect(reserva).toMatchObject({ fecha: '2026-12-13', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '600112233' })
  })
})

// ─── carreras e idempotencia ──────────────────────────────────────────────────────

describe('carreras', () => {
  it('dos llamadas a la vez por las 4 últimas plazas: una ok, otra sin_aforo, un solo aviso «nueva»', async () => {
    const db = dbComoSql({ ocupacion: [{ fecha: '2026-12-13', hora: '14:00', comensales: 36 }] })
    // la base serializa: solo la primera cabe
    let ocupado = 36
    db.reservar = vi.fn(async (p) => {
      await espera()
      if (ocupado + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      ocupado += p.comensales
      return { ok: true, reserva_id: `r-${p.call_id}`, existente: false }
    })
    const d = deps(db)
    const [a, b] = await Promise.all([
      reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'A' }), deps: d }),
      reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'B' }), deps: d }),
    ])
    await espera()
    expect([a.body.ok, b.body.ok].sort()).toEqual([false, true])
    expect([a.body.motivo, b.body.motivo]).toContain('sin_aforo')
    expect(tipos(d)).toEqual(['nueva'])
  })

  it('Retell reintenta mientras la primera sigue en vuelo (mismo call_id a la vez) -> un solo aviso', async () => {
    const d = deps()
    const call = { call_id: nuevoCallId() }
    const args = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }
    const p1 = peticion(args, call)
    const p2 = peticion(args, call)
    const [a, b] = await Promise.all([reservar({ ...p1, deps: d }), reservar({ ...p2, deps: d })])
    await espera()
    expect(a.body.ok && b.body.ok).toBe(true)
    expect(d.db.reservas.filter((r) => r.estado === 'confirmada')).toHaveLength(1)
    expect(tipos(d)).toEqual(['nueva'])
  })
})

// ─── teléfonos ────────────────────────────────────────────────────────────────────

describe('teléfonos', () => {
  it.each([
    ['+34 600 11 22 33', '600112233'],
    ['0034 600 11 22 33', '600112233'],
    ['600-11-22-33', '600112233'],
    ['600.11.22.33', '600112233'],
    ['(+34) 600112233', '600112233'],
    ['+44 20 7946 0958', '+442079460958'], // extranjero: con '+' (nunca igual a uno español)
  ])('%s -> %s', (entrada, salida) => {
    expect(normalizarTelefono(entrada)).toBe(salida)
  })

  it('un extranjero dicho con 00 se guarda igual que con + (si no, cancelar desde ese número no lo encuentra)', () => {
    expect(normalizarTelefono('0044 20 7946 0958')).toBe(normalizarTelefono('+44 20 7946 0958'))
  })

  it.each(['61122334', '6112233', '91122334'])(
    'un número español mal oído (%s, menos de 9 cifras sin prefijo) NO es válido',
    (t) => {
      expect(esTelefonoValido(normalizarTelefono(t))).toBe(false)
    }
  )

  it('reservar con un teléfono español de 8 cifras -> telefono_no_valido (el agente lo vuelve a pedir)', async () => {
    const d = deps()
    const r = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '611 22 33 4' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('telefono_no_valido')
    expect(d.db.reservar).not.toHaveBeenCalled()
  })
})

// ─── firma ────────────────────────────────────────────────────────────────────────

describe('firma de Retell', () => {
  it('cabecera con mayúsculas en un objeto plano también vale', () => {
    const raw = '{"a":1}'
    expect(verificarRetell(raw, { 'X-Retell-Signature': firmar(raw) }, CLAVE)).toBe(true)
  })

  it('firma de una petición con otra clave o con ts cambiado -> false', () => {
    const raw = '{"a":1}'
    const ts = Date.now()
    const f = firmar(raw, CLAVE, ts)
    expect(verificarRetell(raw, { 'x-retell-signature': f.replace(`v=${ts}`, `v=${ts + 1}`) }, CLAVE)).toBe(false)
    expect(verificarRetell(raw, { 'x-retell-signature': firmar(raw, 'otra') }, CLAVE)).toBe(false)
  })

  it('firma válida en otra ruta: el local sigue saliendo del número firmado, no de los args', async () => {
    const d = deps()
    await reservar({
      ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana', agent_id: 'agent_otro', local_id: 'otro', to_number: '+34960000086' }),
      deps: d,
    })
    expect(d.db.obtenerLocalPorNumero).toHaveBeenCalledWith(NUMERO_LOCAL)
    expect(d.db.reservar.mock.calls[0][0].local_id).toBe(DEMO.id)
  })
})

// ─── mensajes al agente ───────────────────────────────────────────────────────────

describe('mensaje_para_agente', () => {
  it('todo ok:false de reservar dice literalmente «NO confirmes»', async () => {
    const casos = [
      { fecha_texto: 'el lunes', hora: '14:00', comensales: 4, nombre: 'A' },
      { fecha_texto: 'el domingo', hora: '17:00', comensales: 4, nombre: 'A' },
      { fecha_texto: 'el domingo', hora: '14:00', comensales: 40, nombre: 'A' },
      { fecha_texto: 'el zorgo', hora: '14:00', comensales: 4, nombre: 'A' },
      { fecha_texto: 'el domingo', hora: '14:00', comensales: 4 },
      { fecha_texto: 'hoy', hora: '11:30', comensales: 4, nombre: 'A' },
    ]
    for (const args of casos) {
      const r = await reservar({ ...peticion(args), deps: deps() })
      expect(r.body.ok).toBe(false)
      expect(r.body.mensaje_para_agente).toMatch(/NO confirmes/)
    }
  })
})

// ─── servidor real ────────────────────────────────────────────────────────────────

describe('servidor HTTP (puerto efímero)', () => {
  let servidor
  afterEach(async () => {
    if (servidor) await new Promise((ok) => servidor.close(ok))
    servidor = null
  })

  async function arrancar(d) {
    servidor = crearServidor(d)
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    return `http://127.0.0.1:${servidor.address().port}`
  }

  it('cuerpo de exactamente MAX_CUERPO se acepta; uno más -> 413', async () => {
    const base = await arrancar(deps())
    const relleno = (len) => {
      const esqueleto = JSON.stringify({ name: 'f', args: { notas: '' }, call: { call_type: 'phone_call', call_id: 'c', agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL } })
      return JSON.stringify({ name: 'f', args: { notas: 'x'.repeat(len - esqueleto.length) }, call: { call_type: 'phone_call', call_id: 'c', agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL } })
    }
    const justo = relleno(MAX_CUERPO)
    expect(Buffer.byteLength(justo)).toBe(MAX_CUERPO)
    const r1 = await fetch(`${base}/retell/disponibilidad`, { method: 'POST', body: justo, headers: { 'x-retell-signature': firmar(justo) } })
    expect(r1.status).toBe(200)
    const pasado = relleno(MAX_CUERPO + 1)
    const r2 = await fetch(`${base}/retell/disponibilidad`, { method: 'POST', body: pasado, headers: { 'x-retell-signature': firmar(pasado) } })
    expect(r2.status).toBe(413)
  })

  it('con query string la ruta se reconoce; método raro en /salud -> 405', async () => {
    const base = await arrancar(deps())
    const raw = JSON.stringify({ name: 'f', args: {}, call: { call_type: 'phone_call', call_id: 'c', agent_id: 'desconocido', to_number: '+34960000085' } })
    const r = await fetch(`${base}/retell/reservar?x=1`, { method: 'POST', body: raw, headers: { 'x-retell-signature': firmar(raw) } })
    // Agente sin local: fallo del sistema (200, ok:false, motivo error), no un 404 mudo.
    expect(r.status).toBe(200)
    expect((await r.json()).motivo).toBe('error')
    const s = await fetch(`${base}/salud`, { method: 'DELETE' })
    expect(s.status).toBe(405)
  })

  it('reservar con la base rota por el servidor real -> 200 ok:false y nunca filtra el error', async () => {
    const db = dbComoSql()
    db.reservar = vi.fn(async () => {
      throw new Error('password=supersecreto host=db.internal')
    })
    const base = await arrancar(deps(db))
    const raw = JSON.stringify({
      name: 'f',
      args: { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' },
      call: { call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344' },
    })
    const r = await fetch(`${base}/retell/reservar`, { method: 'POST', body: raw, headers: { 'x-retell-signature': firmar(raw) } })
    const texto = await r.text()
    expect(r.status).toBe(200)
    expect(texto).not.toMatch(/supersecreto|internal|611223344/)
    expect(JSON.parse(texto).ok).toBe(false)
  })
})

// ─── SEGUNDA RONDA ────────────────────────────────────────────────────────────────

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { avisar as avisarReal } from '../servidor/lib/aviso.js'

describe('R2: cancelar cuando la base falla', () => {
  it('dos cancelaciones de días distintos fallan en la misma llamada -> el restaurante recibe las dos', async () => {
    const db = dbComoSql()
    db.cancelar = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await cancelar({ ...peticion({ fecha_texto: 'el domingo' }, call), deps: d })
    await cancelar({ ...peticion({ fecha_texto: 'el martes' }, call), deps: d })
    // Si el segundo no sale, el agente le dice «el restaurante le llamará para anularla» y nadie llama.
    expect(d.avisar.mock.calls.length).toBe(2)
    expect(d.avisar.mock.calls[1][1].recado).toMatch(/martes/)
  })

  it('si el aviso de «no se pudo cancelar» no sale por ningún canal, el agente NO promete que le llamarán', async () => {
    const db = dbComoSql()
    db.cancelar = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db, { avisar: vi.fn(async () => ({ sms: false, correo: false })) })
    const r = await cancelar({ ...peticion({ fecha_texto: 'el domingo' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(r.body.mensaje_para_agente).not.toMatch(/le llamará/)
  })
})

describe('R2: base caída al buscar el local y teléfono mal dictado', () => {
  it('el aviso sin_confirmar lleva un teléfono al que se pueda llamar, o el agente no da por avisado al restaurante', async () => {
    const db = dbComoSql()
    db.obtenerLocalPorNumero = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const r = await reservar({
      ...peticion(
        { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '611 22 33 4' },
        { from_number: '+34622334455', to_number: '+34960000083' }
      ),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    const enviado = d.avisar.mock.calls.find((c) => c[2] === 'sin_confirmar')
    expect(enviado).toBeTruthy()
    const telValido = esTelefonoValido(enviado[1].telefono)
    if (!telValido) expect(r.body.mensaje_para_agente).not.toMatch(/no hace falta usar recado/)
  })
})

describe('R2: el SMS real que sale de reservar no pasa de 160', () => {
  it('nombre y notas larguísimos, aviso «nueva» y «sin_confirmar» dudoso: SMS <= 160 y con el teléfono entero', async () => {
    const cuerpos = []
    const fetchFalso = vi.fn(async (url, init) => {
      if (String(url).includes('twilio')) cuerpos.push(new URLSearchParams(init.body).get('Body'))
      return { ok: true, status: 201, json: async () => ({}) }
    })
    const env = {
      RETELL_API_KEY: CLAVE, TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_API_KEY: 'SKx', TWILIO_API_SECRET: 's',
      TWILIO_SMS_FROM: '+34600000000', RESEND_API_KEY: 're_x',
    }
    const avisar = (l, r, t) => avisarReal(l, r, t, { env, fetch: fetchFalso })
    const largo = 'Maximiliano Bartolomé de la Santísima Trinidad y Todos los Santos '.repeat(3)
    const args = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: largo, notas: 'alergia '.repeat(60) }

    await reservar({ ...peticion(args), deps: deps(dbComoSql(), { avisar, env }) })
    const dbMal = dbComoSql()
    dbMal.reservar = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'AbortError' })
    })
    await reservar({ ...peticion(args), deps: deps(dbMal, { avisar, env }) })
    await espera()
    expect(cuerpos.length).toBe(2)
    for (const c of cuerpos) {
      expect(c.length).toBeLessThanOrEqual(160)
      expect(c).toMatch(/611223344/)
    }
  })
})

describe('R2: seguridad estática (SQL y repo)', () => {
  const sql = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')

  it('cada función creada se revoca a anon/authenticated/public y no hay SECURITY DEFINER', () => {
    const funciones = [...sql.matchAll(/create or replace function public\.(\w+)\s*\(/gi)].map((m) => m[1])
    expect(funciones.length).toBeGreaterThan(0)
    for (const f of funciones) {
      const re = new RegExp(`revoke execute on function public\\.${f}\\([^;]*from public, anon, authenticated`, 'i')
      expect(re.test(sql), f).toBe(true)
    }
    expect(/security\s+definer/i.test(sql)).toBe(false)
  })

  it('las tablas tienen RLS y se revocan a anon/authenticated', () => {
    for (const t of ['tobook_locales', 'tobook_reservas']) {
      expect(new RegExp(`alter table public\\.${t}\\s+enable row level security`, 'i').test(sql)).toBe(true)
      expect(new RegExp(`revoke all on table public\\.${t}\\s+from public, anon, authenticated`, 'i').test(sql)).toBe(true)
    }
  })

  it('no hay claves reales escritas en servidor/ ni supabase/', () => {
    const ficheros = []
    const recorrer = (dir) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f)
        if (statSync(p).isDirectory()) recorrer(p)
        else ficheros.push(p)
      }
    }
    recorrer(new URL('../servidor', import.meta.url).pathname)
    recorrer(new URL('../supabase', import.meta.url).pathname)
    const patrones = [/sb_secret_[A-Za-z0-9_-]{10,}/, /\bAC[0-9a-f]{32}\b/, /\bSK[0-9a-f]{32}\b/, /\bre_[A-Za-z0-9]{16,}/, /eyJhbGciOi[A-Za-z0-9_-]{20,}/, /key_[0-9a-f]{20,}/]
    for (const f of ficheros) {
      const t = readFileSync(f, 'utf8')
      for (const p of patrones) expect(p.test(t), `${f} ${p}`).toBe(false)
    }
  })
})

// ─── TERCERA RONDA (arreglos de la revisión R2) ───────────────────────────────────

describe('R3: avisos de emergencia', () => {
  it('dos reservar a la vez con la base rota y un aviso lento que no sale: ninguno dice «no hace falta usar recado»', async () => {
    const db = dbComoSql()
    db.reservar = vi.fn(async () => {
      throw new Error('red')
    })
    let soltar
    const lento = new Promise((r) => (soltar = r))
    const d = deps(db, { avisar: vi.fn(async () => (await lento, { sms: false, correo: false })) })
    const call = { call_id: nuevoCallId() }
    const args = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }
    const p1 = reservar({ ...peticion(args, call), deps: d })
    const p2 = reservar({ ...peticion(args, call), deps: d })
    await espera()
    soltar()
    const [r1, r2] = await Promise.all([p1, p2])
    for (const r of [r1, r2]) {
      expect(r.body.ok).toBe(false)
      expect(r.body.mensaje_para_agente).not.toMatch(/no hace falta usar recado/)
    }
    expect(d.avisar.mock.calls.length).toBe(1)
  })

  it('cancelar con la base rota: un reintento del MISMO día no repite el aviso', async () => {
    const db = dbComoSql()
    db.cancelar = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    const r1 = await cancelar({ ...peticion({ fecha_texto: 'el domingo' }, call), deps: d })
    const r2 = await cancelar({ ...peticion({ fecha_texto: 'el domingo' }, call), deps: d })
    expect(d.avisar.mock.calls.length).toBe(1)
    expect(r1.body.mensaje_para_agente).toMatch(/le llamará/)
    expect(r2.body.mensaje_para_agente).toMatch(/le llamará/)
  })

  it('cancelar con teléfono mal dictado y la base rota: el aviso lleva el número de la llamada', async () => {
    const db = dbComoSql()
    db.cancelar = vi.fn(async () => {
      throw new Error('red')
    })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el domingo', telefono: '611 22 33 4' }), deps: d })
    // Con teléfono mal dictado cancelar pide el teléfono otra vez (no llega a la base)…
    expect(r.body.motivo).toBe('telefono_no_valido')
    // …y con la base caída al buscar el local, el aviso usa el from_number.
    db.obtenerLocalPorNumero = vi.fn(async () => {
      throw new Error('red')
    })
    const r2 = await cancelar({
      ...peticion({ fecha_texto: 'el domingo', telefono: '611 22 33 4' }, { from_number: '+34622334455', to_number: '+34960000084' }),
      deps: d,
    })
    expect(r2.body.ok).toBe(false)
    const enviado = d.avisar.mock.calls.at(-1)
    expect(enviado[1].telefono).toBe('622334455')
  })
})

describe('R3: reglas del local ilegibles', () => {
  for (const [nombre, turnos] of [
    ['turno null', [null]],
    ['desde null', [{ dias: [2, 3, 4, 5, 6, 7], desde: null, hasta: '16:00', aforo: 40 }]],
    ['turnos no es lista', { a: 1 }],
  ]) {
    it(`${nombre}: reservar -> 200 ok:false error y aviso sin_confirmar; disponibilidad -> 200 cabe:false`, async () => {
      const local = { ...DEMO, turnos }
      const db = dbComoSql({ local })
      const d = deps(db)
      const args = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Ana' }
      const r = await reservar({ ...peticion(args), deps: d })
      expect(r.status).toBe(200)
      expect(r.body.ok).toBe(false)
      expect(r.body.motivo).toBe('error')
      expect(tipos(d)).toEqual(['sin_confirmar'])
      expect(db.reservar).not.toHaveBeenCalled()
      const r2 = await disponibilidad({ ...peticion(args), deps: d })
      expect(r2.status).toBe(200)
      expect(r2.body.cabe).toBe(false)
    })
  }
})
