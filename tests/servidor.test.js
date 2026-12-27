// Tarea 3 — el servidor HTTP de Railway (servidor/index.js), probado de verdad en un
// puerto efímero de 127.0.0.1 (sin red externa: base y aviso simulados).
//
// Contrato que fijan estas pruebas:
//   servidor/index.js exporta crearServidor({ db, avisar, env, ahora }) -> http.Server
//   SIN escuchar todavía (quien lo importa decide el puerto). Solo cuando se ejecuta
//   directamente (`node index.js`, Railway) escucha en process.env.PORT y 0.0.0.0, y en
//   ese caso construye db con crearDb(SUPABASE_URL, SUPABASE_SECRET_KEY) y usa avisar real.
//   Importarlo NO abre ningún puerto.
//
//   Rutas: POST /retell/disponibilidad | /retell/reservar | /retell/cancelar | /retell/recado
//          GET  /salud -> 200 {ok:true} sin tocar la base
//   Otro método en una ruta /retell/* -> 405. Ruta que no existe -> 404.
//   Sin cabecera X-Retell-Signature con forma de Retell -> 401 al momento (sin leer el cuerpo).
//   Cuerpo > MAX_CUERPO (4 MB: el objeto call de Retell lleva el transcript entero) -> 413
//   (antes de mirar la firma), con mensaje_para_agente de NO confirmar.
//   Respuestas siempre JSON (content-type application/json). Un fallo interno no
//   filtra detalles (ni mensajes de error, ni claves, ni trazas).
//   Una línea de registro por petición (ruta, status, ms, call_id) SIN teléfonos completos.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { crearServidor, MAX_CUERPO } from '../servidor/index.js'

const CLAVE = 'key_retell_de_prueba'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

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

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  const d = createHmac('sha256', clave).update(raw + ts).digest('hex')
  return `v=${ts},d=${d}`
}

let n = 0
function cuerpo(args, call = {}) {
  return JSON.stringify({
    name: 'funcion',
    args,
    call: {
      call_type: 'phone_call',
      call_id: `call_srv_${Date.now()}_${++n}`,
      agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
      from_number: '+34611223344',
      ...call,
    },
  })
}

function crearDeps() {
  return {
    db: {
      obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'res-1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })),
      cancelar: vi.fn(async () => ({ ok: true, canceladas: 0, reservas: [] })),
    },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
}

let deps
let servidor
let base

beforeAll(async () => {
  deps = crearDeps()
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

async function pedir(ruta, { method = 'POST', body, headers = {} } = {}) {
  const res = await fetch(base + ruta, { method, body, headers })
  const texto = await res.text()
  let json = null
  try {
    json = JSON.parse(texto)
  } catch {
    json = null
  }
  return { status: res.status, tipo: res.headers.get('content-type') ?? '', texto, json }
}

function firmado(raw) {
  return { 'content-type': 'application/json', 'x-retell-signature': firmar(raw) }
}

describe('servidor HTTP', () => {
  it('importar index.js no abre ningún puerto: crearServidor devuelve un servidor sin escuchar', () => {
    const otro = crearServidor(crearDeps())
    expect(otro.listening).toBe(false)
  })

  it('GET /salud -> 200 {ok:true} sin tocar la base', async () => {
    const r = await pedir('/salud', { method: 'GET' })
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ ok: true })
    expect(r.tipo).toMatch(/application\/json/)
    for (const f of Object.values(deps.db)) expect(f).not.toHaveBeenCalled()
  })

  it('POST /retell/disponibilidad sin firma -> 401', async () => {
    const r = await pedir('/retell/disponibilidad', {
      body: cuerpo({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4 }),
      headers: { 'content-type': 'application/json' },
    })
    expect(r.status).toBe(401)
    expect(r.tipo).toMatch(/application\/json/)
    expect(deps.db.obtenerLocalPorNumero).not.toHaveBeenCalled()
  })

  it.each(['/retell/reservar', '/retell/cancelar', '/retell/recado'])('POST %s sin firma -> 401', async (ruta) => {
    const r = await pedir(ruta, { body: cuerpo({ nombre: 'x' }), headers: { 'content-type': 'application/json' } })
    expect(r.status).toBe(401)
  })

  it('POST /retell/disponibilidad firmado -> 200 con la respuesta de la ruta en JSON', async () => {
    const raw = cuerpo({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4 })
    const r = await pedir('/retell/disponibilidad', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(200)
    expect(r.tipo).toMatch(/application\/json/)
    expect(r.json).toMatchObject({ cabe: true, fecha: '2026-12-12', fecha_hablada: 'sábado 12 de diciembre' })
  })

  it('la firma se comprueba sobre el cuerpo crudo exacto (espacios y orden incluidos)', async () => {
    const raw = '{ "name":"funcion",  "call":{"call_type":"phone_call","agent_id":"agent_demo","to_number":"+34960000000","call_id":"c_crudo"},\n "args":{"fecha_texto":"el sábado","hora":"14:00","comensales":4} }'
    const r = await pedir('/retell/disponibilidad', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(200)
  })

  it('POST /retell/reservar firmado -> 200 ok:true', async () => {
    const raw = cuerpo({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '+34 600 11 22 33' })
    const r = await pedir('/retell/reservar', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(true)
  })

  it('GET en una ruta del agente -> 405', async () => {
    const r = await pedir('/retell/reservar', { method: 'GET' })
    expect(r.status).toBe(405)
  })

  it('ruta que no existe -> 404', async () => {
    const r = await pedir('/retell/borrar_todo', { body: '{}', headers: firmado('{}') })
    expect(r.status).toBe(404)
  })

  it('JSON inválido bien firmado -> 400', async () => {
    const raw = '{"args": '
    const r = await pedir('/retell/reservar', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(400)
  })

  it('cuerpo de más de MAX_CUERPO -> 413 con instrucción de no confirmar, y el servidor sigue vivo', async () => {
    // Con cabecera de firma (con forma de Retell): sin ella ya sería 401 antes de mirar el tamaño.
    const grande = JSON.stringify({ args: { notas: 'x'.repeat(MAX_CUERPO) }, call: { agent_id: 'agent_demo' } })
    const r = await pedir('/retell/reservar', { body: grande, headers: firmado(grande) })
    expect(r.status).toBe(413)
    expect(r.json.mensaje_para_agente).toMatch(/NO confirmes/)
    const salud = await pedir('/salud', { method: 'GET' })
    expect(salud.status).toBe(200)
  })

  it('error de la base -> 200 ok:false motivo error, sin filtrar detalles internos', async () => {
    deps.db.reservar.mockRejectedValueOnce(new Error('connect db.dttafgkugrfszmkoafbb.supabase.co sb_secret_ABC failed'))
    const raw = cuerpo({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' })
    const r = await pedir('/retell/reservar', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(200)
    expect(r.json.ok).toBe(false)
    expect(r.json.motivo).toBe('error')
    expect(r.texto).not.toMatch(/supabase\.co|sb_secret|at .*\.js/i)
  })

  it('un fallo inesperado (excepción síncrona de la base) -> JSON sin traza ni detalles, nunca cabe:true', async () => {
    // obtenerLocalPorNumero devuelve algo que rompe la ruta de forma no prevista
    deps.db.obtenerLocalPorNumero.mockImplementationOnce(() => {
      throw new Error('fallo raro con clave sb_secret_ABC')
    })
    const raw = cuerpo({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4 })
    const r = await pedir('/retell/disponibilidad', { body: raw, headers: firmado(raw) })
    expect(r.tipo).toMatch(/application\/json/)
    expect(r.texto).not.toMatch(/sb_secret|fallo raro|at .*\.js/i)
    expect(r.json?.cabe).not.toBe(true)
  })
})

describe('registro de peticiones', () => {
  let lineas
  let espias

  beforeEach(() => {
    lineas = []
    const capturar = (...args) => {
      lineas.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    }
    espias = ['log', 'info', 'warn', 'error'].map((m) => vi.spyOn(console, m).mockImplementation(capturar))
  })

  afterEach(() => {
    for (const e of espias) e.mockRestore()
  })

  it('una línea por petición con ruta, status y call_id, y sin teléfonos completos', async () => {
    const callId = 'call_registro_1'
    const raw = cuerpo(
      { fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '+34 600 11 22 33' },
      { call_id: callId, from_number: '+34611223344' },
    )
    const r = await pedir('/retell/reservar', { body: raw, headers: firmado(raw) })
    expect(r.status).toBe(200)

    const todo = lineas.join('\n')
    expect(lineas.some((l) => l.includes('/retell/reservar') && l.includes('200') && l.includes(callId))).toBe(true)
    expect(todo).not.toContain('600112233')
    expect(todo).not.toContain('600 11 22 33')
    expect(todo).not.toContain('611223344')
  })
})
