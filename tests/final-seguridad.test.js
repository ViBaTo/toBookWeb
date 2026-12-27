// Revisión adversaria final (seguridad y datos). Pruebas que intentan tumbar el servidor.
// Sin red externa: servidor real en 127.0.0.1 con base y aviso simulados.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { crearServidor, MAX_CUERPO } from '../servidor/index.js'
import { verificarRetell } from '../servidor/lib/retell.js'

const CLAVE = 'key_retell_final'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado, 11:00 Madrid

const DEMO = {
  id: 'local-demo',
  nombre: 'La Demo',
  retell_agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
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
}

const firmar = (raw, ts = Date.now()) =>
  `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

// Objeto `call` con la forma de la doc de Retell (transcript + transcript_object con palabras
// + transcript_with_tool_calls), para una llamada de `palabras` palabras habladas.
function callRealista(palabras, extra = {}) {
  const frase = 'vale pues quería reservar una mesa para el sábado para cuatro personas a las dos'.split(' ')
  const turnos = []
  let t = 0
  let i = 0
  while (i < palabras) {
    const n = Math.min(12, palabras - i)
    const words = []
    for (let k = 0; k < n; k++, i++) {
      words.push({ word: frase[i % frase.length], start: Number(t.toFixed(3)), end: Number((t + 0.31).toFixed(3)) })
      t += 0.37
    }
    turnos.push({ role: turnos.length % 2 ? 'user' : 'agent', content: words.map((w) => w.word).join(' '), words })
  }
  return {
    call_type: 'phone_call',
    call_id: 'call_' + 'a'.repeat(28),
    agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
    agent_version: 3,
    agent_name: 'tobook La Demo',
    call_status: 'ongoing',
    from_number: '+34611223344',
    to_number: '+34960000000',
    direction: 'inbound',
    metadata: {},
    retell_llm_dynamic_variables: {},
    data_storage_setting: 'everything',
    start_timestamp: 1765533600000,
    transcript: turnos.map((x) => `${x.role === 'agent' ? 'Agent' : 'User'}: ${x.content}`).join('\n') + '\n',
    transcript_object: turnos,
    transcript_with_tool_calls: [
      ...turnos,
      { role: 'tool_call_invocation', tool_call_id: 'tool_call_1', name: 'reservar', arguments: '{"fecha_texto":"el sábado"}' },
    ],
    latency: { e2e: { p50: 650, p90: 900, p95: 1100, p99: 1500, max: 1600, min: 400, num: 3, values: [400, 650, 1600] } },
    ...extra,
  }
}

let deps
let servidor
let base

beforeAll(async () => {
  deps = {
    db: {
      obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'res-1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })),
      cancelar: vi.fn(async () => ({
        ok: true,
        canceladas: 1,
        reservas: [{ id: 'r9', fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Otra Persona', telefono: '699887766' }],
      })),
    },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
  servidor = crearServidor(deps)
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${servidor.address().port}`
})

afterAll(async () => {
  await new Promise((ok) => servidor.close(ok))
})

beforeEach(() => {
  for (const f of Object.values(deps.db)) f.mockClear()
  deps.avisar.mockClear()
})

async function post(ruta, raw) {
  const res = await fetch(base + ruta, {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(raw) },
  })
  const texto = await res.text()
  let json = null
  try {
    json = JSON.parse(texto)
  } catch {
    /* nada */
  }
  return { status: res.status, json }
}

describe('tamaño de cuerpo frente a payloads reales de Retell', () => {
  it('una llamada de ~5 min (≈ 700 palabras) ya pasa de 64 KB con el objeto call de la doc, y cabe en MAX_CUERPO', () => {
    const raw = JSON.stringify({ name: 'reservar', args: {}, call: callRealista(700) })
    expect(Buffer.byteLength(raw)).toBeGreaterThan(64 * 1024)
    expect(Buffer.byteLength(raw)).toBeLessThan(MAX_CUERPO)
  })

  it('una llamada de 1 hora (≈ 9.000 palabras) también cabe', () => {
    const raw = JSON.stringify({ name: 'reservar', args: {}, call: callRealista(9000) })
    expect(Buffer.byteLength(raw)).toBeLessThan(MAX_CUERPO)
  })

  it('reservar al final de una llamada larga -> 200 y se reserva (antes: 413 sin aviso)', async () => {
    const raw = JSON.stringify({
      name: 'reservar',
      args: { fecha_texto: 'el sábado 19', hora: '21:00', comensales: 4, nombre: 'Marta', telefono: '600112233' },
      call: callRealista(800),
    })
    const r = await post('/retell/reservar', raw)
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
    expect(deps.db.reservar).toHaveBeenCalledTimes(1)
  })

  it('y el camino de emergencia (recado sin_confirmar) en la MISMA llamada llega al restaurante', async () => {
    const raw = JSON.stringify({
      name: 'recado',
      args: { tipo: 'sin_confirmar', nombre: 'Marta', telefono: '600112233', texto: 'reserva sábado 21:00 4 pers', fecha_texto: 'el sábado 19', hora: '21:00', comensales: 4 },
      call: callRealista(820, { call_id: 'call_recado_largo' }),
    })
    const r = await post('/retell/recado', raw)
    expect(r.status).toBe(200)
    expect(deps.avisar).toHaveBeenCalledTimes(1)
    expect(deps.avisar.mock.calls[0][2]).toBe('sin_confirmar')
  })

  it('si aun así se pasa del tope: 413 con instrucción de NO confirmar', async () => {
    const raw = JSON.stringify({ name: 'reservar', args: { notas: 'x'.repeat(MAX_CUERPO) }, call: callRealista(10) })
    const r = await post('/retell/reservar', raw)
    expect(r.status).toBe(413)
    expect(r.json?.ok).toBe(false)
    expect(r.json?.mensaje_para_agente).toMatch(/NO confirmes/)
  })
})

describe('cancelar: identidad del cliente', () => {
  it('quien llama desde SU número NO puede cancelar la reserva de OTRO teléfono dictándolo', async () => {
    // La base simulada responde como el SQL: por teléfono solo si se lo pasan.
    deps.db.cancelar.mockImplementationOnce(async (_l, _f, tel) =>
      tel === '699887766'
        ? { ok: true, canceladas: 1, reservas: [{ id: 'r9', fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Otra Persona', telefono: '699887766' }], opciones: [] }
        : { ok: true, canceladas: 0, reservas: [], opciones: [] }
    )
    const raw = JSON.stringify({
      name: 'cancelar',
      args: { fecha_texto: 'el sábado 19', telefono: '699 88 77 66' },
      call: { call_type: 'phone_call', call_id: 'call_cancelar_ajena', agent_id: 'agent_demo', to_number: NUMERO_LOCAL, from_number: '+34611223344' },
    })
    const r = await post('/retell/cancelar', raw)
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
    expect(r.json.canceladas).toBe(0)
    expect(r.json.pendiente_restaurante).toBe(true)
    // La base NUNCA recibe el teléfono dictado (que no es el de la llamada): solo esta llamada.
    for (const c of deps.db.cancelar.mock.calls) expect(c[2] ?? null).toBeNull()
    expect(JSON.stringify(r.json)).not.toMatch(/Otra Persona|21:00|699887766/)
    expect(r.json.mensaje_para_agente).not.toMatch(/Cancelada/)
    expect(r.json.mensaje_para_agente).toMatch(/No puedo anularla desde aquí/)
    // El restaurante recibe un recado para comprobarlo y anularla a mano.
    await new Promise((ok) => setTimeout(ok, 0))
    expect(deps.avisar.mock.calls.map((c) => c[2])).toEqual(['recado'])
  })
})

describe('firma de Retell: equivalencia con el SDK', () => {
  it('rechaza firma con clave distinta, cuerpo alterado y timestamp fuera de 5 min', () => {
    const raw = '{"a":1}'
    const ahora = 1_765_533_600_000
    const ok = `v=${ahora},d=${createHmac('sha256', CLAVE).update(raw + ahora).digest('hex')}`
    expect(verificarRetell(raw, { 'x-retell-signature': ok }, CLAVE, ahora)).toBe(true)
    expect(verificarRetell(raw + ' ', { 'x-retell-signature': ok }, CLAVE, ahora)).toBe(false)
    expect(verificarRetell(raw, { 'x-retell-signature': ok }, CLAVE + 'x', ahora)).toBe(false)
    expect(verificarRetell(raw, { 'x-retell-signature': ok }, CLAVE, ahora + 300_001)).toBe(false)
    expect(verificarRetell(raw, { 'x-retell-signature': ok }, '', ahora)).toBe(false)
  })
})
