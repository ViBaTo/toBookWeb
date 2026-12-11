// Pieza 1, tarea 5: cada llamada queda guardada (tobook_llamadas) y cada recado queda pendiente
// (tobook_pendientes), sin que nada de eso cambie lo que se le contesta a Retell.
//
// Contrato que fijan estas pruebas:
//   - db.apuntarAccion(call_id, local_id, accion): crea la fila de la llamada si no existe y añade la
//     acción sin repetirla. Las rutas la llaman en segundo plano cuando su operación sale bien
//     (reservar -> 'reserva', cambiar -> 'cambio', cancelar -> 'cancelacion', recado -> su tipo).
//     Si falla, se registra y la respuesta a Retell es idéntica.
//   - db.guardarPendiente({ local_id, tipo, nombre, telefono, texto, call_id }): recado lo llama
//     además, una vez por recado.
//   - POST /retell/eventos: firma válida; call_ended y call_analyzed -> db.guardarLlamada con solo
//     los campos que vienen con valor (nunca resumen:null). Otro evento -> 204 sin hacer nada.
//     204 aunque guardar falle. Sin firma -> 401. call_id 'playground' -> no se guarda nada.
//   - db.guardarLlamada / apuntarAccion / guardarPendiente: la forma de la petición a PostgREST.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHmac } from 'node:crypto'

import { crearDb } from '../servidor/lib/db.js'
import { esperarPendientes } from '../servidor/lib/pendientes.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'
import { recado } from '../servidor/rutas/recado.js'
import { eventos } from '../servidor/rutas/eventos.js'
import { crearServidor } from '../servidor/index.js'

const CLAVE = 'key_retell_de_prueba'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const AGENTE = 'agent_tobook_unico'
const NUM_L1 = '+34960000001'

const TURNOS = [
  { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
const L1 = Object.freeze({
  id: '11111111-1111-4111-8111-111111111111',
  nombre: 'La Demo',
  nombre_hablado: 'La Demo',
  estado: 'activo',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: TURNOS,
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})

// db simulada con memoria: guardarLlamada mezcla SOLO los campos con valor (lo que hace el upsert
// de PostgREST con las columnas que se le mandan); apuntarAccion no repite acciones.
function crearDbFalsa({ fallaApuntar = false, fallaGuardar = false } = {}) {
  const llamadas = new Map()
  const pendientes = []
  return {
    llamadas,
    pendientes,
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUM_L1 ? L1 : null)),
    obtenerLocalPorId: vi.fn(async (id) => (id === L1.id ? L1 : null)),
    ocupacion: vi.fn(async () => []),
    reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'res-1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })),
    reservaDeLlamada: vi.fn(async () => null),
    cancelar: vi.fn(async () => ({
      ok: true,
      canceladas: 1,
      reservas: [{ fecha: '2026-12-13', hora: '14:00', comensales: 4, nombre: 'Marta López' }],
    })),
    cambiar: vi.fn(async (p) => ({
      ok: true,
      reserva_id: 'res-2',
      existente: false,
      anterior: { fecha: p.fecha_original, hora: '14:00', comensales: 4 },
    })),
    apuntarAccion: vi.fn(async (call_id, local_id, accion) => {
      if (fallaApuntar) throw new Error('base_caida')
      const f = llamadas.get(call_id) ?? { call_id, local_id, acciones: [] }
      if (!f.acciones.includes(accion)) f.acciones.push(accion)
      llamadas.set(call_id, f)
    }),
    guardarLlamada: vi.fn(async (d) => {
      if (fallaGuardar) throw new Error('base_caida')
      const f = llamadas.get(d.call_id) ?? { call_id: d.call_id, acciones: [] }
      for (const [k, v] of Object.entries(d)) if (v !== null && v !== undefined) f[k] = v
      llamadas.set(d.call_id, f)
    }),
    guardarPendiente: vi.fn(async (p) => {
      if (fallaGuardar) throw new Error('base_caida')
      pendientes.push(p)
    }),
  }
}

function crearDeps(db = crearDbFalsa()) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
}

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  const d = createHmac('sha256', clave).update(raw + ts).digest('hex')
  return `v=${ts},d=${d}`
}

let n = 0
const nuevoCallId = () => `call_p1_llamadas_${Date.now()}_${++n}`

function peticion(name, args, call = {}) {
  const rawBody = JSON.stringify({
    name,
    args,
    call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: AGENTE, from_number: '+34611223344', to_number: NUM_L1, ...call },
  })
  return { rawBody, headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(rawBody) } }
}

const INICIO = Date.parse('2026-12-12T10:00:00Z')
function llamadaRetell(call_id, extra = {}) {
  return {
    call_type: 'phone_call',
    from_number: '+34611223344',
    to_number: NUM_L1,
    direction: 'inbound',
    call_id,
    agent_id: AGENTE,
    call_status: 'ended',
    metadata: {},
    retell_llm_dynamic_variables: {},
    start_timestamp: INICIO,
    end_timestamp: INICIO + 95_400,
    disconnection_reason: 'user_hangup',
    transcript: 'Agente: Buenas…',
    transcript_object: [{ role: 'agent', content: 'Buenas' }],
    recording_url: 'https://retell.example/audio.wav',
    ...extra,
  }
}

function evento(event, call, { firma = true } = {}) {
  const rawBody = JSON.stringify({ event, call })
  const headers = { 'content-type': 'application/json' }
  if (firma) headers['x-retell-signature'] = firmar(rawBody)
  return { rawBody, headers }
}

const ANALISIS = { call_summary: 'Reserva para 4 el domingo a las 14:00.', user_sentiment: 'Positive', call_successful: true }

const PIDE_OK = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' }

// ─────────────────────────────────────────────────────────────────────────────
describe('las rutas del agente apuntan lo que hicieron en la llamada', () => {
  it('reservar con éxito -> apuntarAccion(call_id, L1, "reserva") una vez', async () => {
    const deps = crearDeps()
    const p = peticion('reservar', PIDE_OK)
    const call_id = JSON.parse(p.rawBody).call.call_id
    const r = await reservar({ ...p, deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(deps.db.apuntarAccion).toHaveBeenCalledTimes(1)
    expect(deps.db.apuntarAccion).toHaveBeenCalledWith(call_id, L1.id, 'reserva')
    expect(deps.db.llamadas.get(call_id).acciones).toEqual(['reserva'])
  })

  it('si apuntarAccion falla, la respuesta a Retell es idéntica', async () => {
    const bien = crearDeps()
    const mal = crearDeps(crearDbFalsa({ fallaApuntar: true }))
    const call = { call_id: 'call_p1_misma_respuesta' }
    const r1 = await reservar({ ...peticion('reservar', PIDE_OK, call), deps: bien })
    const r2 = await reservar({ ...peticion('reservar', PIDE_OK, { call_id: 'call_p1_misma_respuesta_2' }), deps: mal })
    await esperarPendientes(1000)
    expect(mal.db.apuntarAccion).toHaveBeenCalledTimes(1)
    expect(r2.status).toBe(r1.status)
    expect(r2.body).toEqual(r1.body)
  })

  it('si apuntarAccion lanza sin promesa (fallo síncrono), tampoco cambia nada', async () => {
    const db = crearDbFalsa()
    db.apuntarAccion = vi.fn(() => {
      throw new Error('roto')
    })
    const r = await reservar({ ...peticion('reservar', PIDE_OK), deps: crearDeps(db) })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
  })

  it('una db sin apuntarAccion (las pruebas antiguas) sigue funcionando', async () => {
    const db = crearDbFalsa()
    delete db.apuntarAccion
    delete db.guardarPendiente
    const r = await reservar({ ...peticion('reservar', PIDE_OK), deps: crearDeps(db) })
    expect(r.body.ok).toBe(true)
  })

  it('reservar que no cabe (sin éxito) -> no apunta nada', async () => {
    const deps = crearDeps()
    const r = await reservar({ ...peticion('reservar', { ...PIDE_OK, comensales: 30 }), deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(false)
    expect(deps.db.apuntarAccion).not.toHaveBeenCalled()
  })

  it('cancelar con éxito -> "cancelacion"', async () => {
    const deps = crearDeps()
    const p = peticion('cancelar', { fecha_texto: 'el domingo', hora: '14:00' })
    const call_id = JSON.parse(p.rawBody).call.call_id
    const r = await cancelar({ ...p, deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(1)
    expect(deps.db.apuntarAccion).toHaveBeenCalledWith(call_id, L1.id, 'cancelacion')
  })

  it('cambiar con éxito -> "cambio"', async () => {
    const deps = crearDeps()
    const p = peticion('cambiar', { fecha_original_texto: 'el domingo', hora_original: '14:00', fecha_texto: 'el domingo', hora: '21:00', comensales: 4 })
    const call_id = JSON.parse(p.rawBody).call.call_id
    const r = await cambiar({ ...p, deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(deps.db.apuntarAccion).toHaveBeenCalledWith(call_id, L1.id, 'cambio')
  })

  it('call_id "playground" (simulaciones de Retell) -> no se apunta nada', async () => {
    const deps = crearDeps()
    const r = await reservar({ ...peticion('reservar', PIDE_OK, { call_id: 'playground' }), deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(deps.db.apuntarAccion).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('recado deja un pendiente', () => {
  it('recado con éxito -> una fila en pendientes con tipo, nombre, teléfono y texto', async () => {
    const deps = crearDeps()
    const p = peticion('recado', { nombre: 'Ana Ruiz', telefono: '600112233', texto: 'Quiere hablar de una comunión de 30.' })
    const call_id = JSON.parse(p.rawBody).call.call_id
    const r = await recado({ ...p, deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(deps.db.pendientes).toHaveLength(1)
    expect(deps.db.pendientes[0]).toMatchObject({
      local_id: L1.id,
      tipo: 'recado',
      nombre: 'Ana Ruiz',
      telefono: '600112233', // normalizado como en tobook_reservas (servidor/lib/telefono.js)
      texto: 'Quiere hablar de una comunión de 30.',
      call_id,
    })
    expect(deps.db.apuntarAccion).toHaveBeenCalledWith(call_id, L1.id, 'recado')
  })

  it('el mismo recado repetido (reintento de Retell) -> una sola fila', async () => {
    const deps = crearDeps()
    const p = peticion('recado', { nombre: 'Ana Ruiz', telefono: '600112233', texto: 'Llamar por lo del cumpleaños.' })
    await recado({ ...p, deps })
    await recado({ ...p, deps })
    await esperarPendientes(1000)
    expect(deps.db.pendientes).toHaveLength(1)
  })

  it('el mismo recado a la vez dos veces -> una sola fila', async () => {
    const deps = crearDeps()
    const p = peticion('recado', { nombre: 'Ana Ruiz', telefono: '600112233', texto: 'Proveedor de pescado.' })
    await Promise.all([recado({ ...p, deps }), recado({ ...p, deps })])
    await esperarPendientes(1000)
    expect(deps.db.pendientes).toHaveLength(1)
  })

  it('recado sin_confirmar -> pendiente sin_confirmar con día, hora y personas en el texto', async () => {
    const deps = crearDeps()
    const p = peticion('recado', {
      tipo: 'sin_confirmar', nombre: 'Ana Ruiz', telefono: '600112233', texto: 'Falló la reserva', fecha_texto: 'el domingo', hora: '14:00', comensales: 4,
    })
    const call_id = JSON.parse(p.rawBody).call.call_id
    await recado({ ...p, deps })
    await esperarPendientes(1000)
    expect(deps.db.pendientes).toHaveLength(1)
    expect(deps.db.pendientes[0]).toMatchObject({ tipo: 'sin_confirmar', local_id: L1.id, call_id })
    expect(deps.db.pendientes[0].texto).toMatch(/2026-12-13/)
    expect(deps.db.pendientes[0].texto).toMatch(/14:00/)
    expect(deps.db.pendientes[0].texto).toMatch(/4/)
    expect(deps.db.apuntarAccion).toHaveBeenCalledWith(call_id, L1.id, 'sin_confirmar')
  })

  it('si guardar el pendiente falla, la respuesta del recado es idéntica', async () => {
    const bien = crearDeps()
    const mal = crearDeps(crearDbFalsa({ fallaGuardar: true }))
    const args = { nombre: 'Ana Ruiz', telefono: '600112233', texto: 'Recado igual.' }
    const r1 = await recado({ ...peticion('recado', args), deps: bien })
    const r2 = await recado({ ...peticion('recado', args), deps: mal })
    await esperarPendientes(1000)
    expect(mal.db.guardarPendiente).toHaveBeenCalledTimes(1)
    expect(r2).toMatchObject({ status: r1.status, body: r1.body })
  })

  it('recado que no sale (ningún canal) -> no deja pendiente', async () => {
    const deps = crearDeps()
    deps.avisar = vi.fn(async () => ({ sms: false, correo: false }))
    const r = await recado({ ...peticion('recado', { nombre: 'Ana', telefono: '600112233', texto: 'x' }), deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(false)
    expect(deps.db.guardarPendiente).not.toHaveBeenCalled()
  })

  it('reservar que falla y avisa sin_confirmar -> pendiente sin_confirmar; el recado sin_confirmar igual después no lo repite', async () => {
    const db = crearDbFalsa()
    db.reservar = vi.fn(async () => {
      throw Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' })
    })
    const deps = crearDeps(db)
    const call = { call_id: nuevoCallId() }
    const r = await reservar({ ...peticion('reservar', PIDE_OK, call), deps })
    expect(r.body.ok).toBe(false)
    await recado({
      ...peticion('recado', { tipo: 'sin_confirmar', nombre: 'Marta López', telefono: '600112233', fecha_texto: 'el domingo', hora: '14:00', comensales: 4 }, call),
      deps,
    })
    await esperarPendientes(1000)
    expect(db.pendientes).toHaveLength(1)
    expect(db.pendientes[0]).toMatchObject({ tipo: 'sin_confirmar', local_id: L1.id, call_id: call.call_id })
  })

  it('call_id "playground" -> no deja pendiente', async () => {
    const deps = crearDeps()
    const r = await recado({ ...peticion('recado', { nombre: 'Ana', telefono: '600112233', texto: 'prueba' }, { call_id: 'playground' }), deps })
    await esperarPendientes(1000)
    expect(r.body.ok).toBe(true)
    expect(deps.db.guardarPendiente).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /retell/eventos', () => {
  it('call_ended -> guarda la llamada con sus datos (sin resumen: no viene)', async () => {
    const deps = crearDeps()
    const r = await eventos({ ...evento('call_ended', llamadaRetell('call_ev_1')), deps })
    expect(r.status).toBe(204)
    expect(deps.db.guardarLlamada).toHaveBeenCalledTimes(1)
    const datos = deps.db.guardarLlamada.mock.calls[0][0]
    expect(datos).toMatchObject({
      call_id: 'call_ev_1',
      local_id: L1.id,
      tipo: 'phone_call',
      desde: '+34611223344',
      a: NUM_L1,
      inicio: '2026-12-12T10:00:00.000Z',
      fin: '2026-12-12T10:01:35.400Z',
      duracion_s: 95,
      motivo_fin: 'user_hangup',
      transcripcion: [{ role: 'agent', content: 'Buenas' }],
      audio_url: 'https://retell.example/audio.wav',
    })
    expect(datos).not.toHaveProperty('resumen')
    expect(datos).not.toHaveProperty('sentimiento')
  })

  it('call_ended y luego call_analyzed -> una sola llamada, con duración y con resumen', async () => {
    const deps = crearDeps()
    await eventos({ ...evento('call_ended', llamadaRetell('call_ev_2')), deps })
    await eventos({ ...evento('call_analyzed', llamadaRetell('call_ev_2', { call_analysis: ANALISIS })), deps })
    expect(deps.db.llamadas.size).toBe(1)
    expect(deps.db.llamadas.get('call_ev_2')).toMatchObject({ duracion_s: 95, resumen: ANALISIS.call_summary, sentimiento: 'Positive' })
  })

  it('call_analyzed y luego call_ended -> una sola llamada y el resumen se conserva', async () => {
    const deps = crearDeps()
    await eventos({ ...evento('call_analyzed', llamadaRetell('call_ev_3', { call_analysis: ANALISIS })), deps })
    await eventos({ ...evento('call_ended', llamadaRetell('call_ev_3')), deps })
    expect(deps.db.llamadas.size).toBe(1)
    expect(deps.db.llamadas.get('call_ev_3').resumen).toBe(ANALISIS.call_summary)
    // el call_ended no manda resumen (ni null): no puede borrarlo
    for (const [d] of deps.db.guardarLlamada.mock.calls) {
      if (!d.resumen) expect(d).not.toHaveProperty('resumen')
    }
  })

  it('call_ended con call_analysis vacío o null -> no manda resumen', async () => {
    const deps = crearDeps()
    await eventos({ ...evento('call_ended', llamadaRetell('call_ev_3b', { call_analysis: null })), deps })
    await eventos({ ...evento('call_analyzed', llamadaRetell('call_ev_3b', { call_analysis: { call_summary: '' } })), deps })
    for (const [d] of deps.db.guardarLlamada.mock.calls) expect(d).not.toHaveProperty('resumen')
  })

  it('el mismo call_ended dos veces -> una sola llamada', async () => {
    const deps = crearDeps()
    const e = evento('call_ended', llamadaRetell('call_ev_4'))
    await eventos({ ...e, deps })
    await eventos({ ...e, deps })
    expect(deps.db.llamadas.size).toBe(1)
  })

  it('las acciones apuntadas por las funciones se conservan al llegar el fin de llamada', async () => {
    const deps = crearDeps()
    const p = peticion('reservar', PIDE_OK, { call_id: 'call_ev_5' })
    await reservar({ ...p, deps })
    await esperarPendientes(1000)
    await eventos({ ...evento('call_ended', llamadaRetell('call_ev_5')), deps })
    expect(deps.db.llamadas.get('call_ev_5').acciones).toEqual(['reserva'])
    expect(deps.db.guardarLlamada.mock.calls[0][0]).not.toHaveProperty('acciones')
  })

  it('llamada web -> el local sale de la metadata; tipo web_call, sin números', async () => {
    const deps = crearDeps()
    const call = llamadaRetell('call_ev_6', { call_type: 'web_call', metadata: { local_id: L1.id } })
    delete call.from_number
    delete call.to_number
    await eventos({ ...evento('call_ended', call), deps })
    const d = deps.db.guardarLlamada.mock.calls[0][0]
    expect(d).toMatchObject({ call_id: 'call_ev_6', local_id: L1.id, tipo: 'web_call' })
    expect(d).not.toHaveProperty('desde')
    expect(d).not.toHaveProperty('a')
  })

  it('número que no es de ningún local -> se guarda igual, sin local', async () => {
    const deps = crearDeps()
    await eventos({ ...evento('call_ended', llamadaRetell('call_ev_7', { to_number: '+34960000099' })), deps })
    const d = deps.db.guardarLlamada.mock.calls[0][0]
    expect(d.call_id).toBe('call_ev_7')
    expect(d).not.toHaveProperty('local_id')
  })

  it('la base falla al buscar el local -> se guarda igual, sin local', async () => {
    const deps = crearDeps()
    deps.db.obtenerLocalPorNumero = vi.fn(async () => {
      throw new Error('caida')
    })
    const r = await eventos({ ...evento('call_ended', llamadaRetell('call_ev_8')), deps })
    expect(r.status).toBe(204)
    expect(deps.db.guardarLlamada).toHaveBeenCalledTimes(1)
    expect(deps.db.guardarLlamada.mock.calls[0][0]).not.toHaveProperty('local_id')
  })

  it('guardar falla -> 204 igualmente', async () => {
    const deps = crearDeps(crearDbFalsa({ fallaGuardar: true }))
    const r = await eventos({ ...evento('call_ended', llamadaRetell('call_ev_9')), deps })
    expect(r.status).toBe(204)
  })

  it('evento sin firma -> 401 y nada guardado', async () => {
    const deps = crearDeps()
    const r = await eventos({ ...evento('call_ended', llamadaRetell('call_ev_10'), { firma: false }), deps })
    expect(r.status).toBe(401)
    expect(deps.db.guardarLlamada).not.toHaveBeenCalled()
  })

  it('evento desconocido (call_started, transcript_updated) -> 204 sin hacer nada', async () => {
    const deps = crearDeps()
    for (const ev of ['call_started', 'transcript_updated', 'transfer_started', 'lo_que_sea']) {
      const r = await eventos({ ...evento(ev, llamadaRetell('call_ev_11')), deps })
      expect(r.status).toBe(204)
    }
    expect(deps.db.guardarLlamada).not.toHaveBeenCalled()
    expect(deps.db.obtenerLocalPorNumero).not.toHaveBeenCalled()
  })

  it('JSON roto con firma válida -> 204 sin guardar (Retell no debe reintentar basura)', async () => {
    const deps = crearDeps()
    const rawBody = '{no es json'
    const r = await eventos({ rawBody, headers: { 'x-retell-signature': firmar(rawBody) }, deps })
    expect(r.status).toBe(204)
    expect(deps.db.guardarLlamada).not.toHaveBeenCalled()
  })

  it('call_id "playground" -> no se guarda nada', async () => {
    const deps = crearDeps()
    const r = await eventos({ ...evento('call_analyzed', llamadaRetell('playground', { call_analysis: ANALISIS })), deps })
    expect(r.status).toBe(204)
    expect(deps.db.guardarLlamada).not.toHaveBeenCalled()
  })

  describe('por HTTP (crearServidor)', () => {
    let servidor
    let base
    const deps = crearDeps()
    beforeAll(async () => {
      servidor = crearServidor(deps)
      await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
      base = `http://127.0.0.1:${servidor.address().port}`
    })
    afterAll(() => new Promise((ok) => servidor.close(ok)))

    it('POST /retell/eventos firmado -> 204 sin cuerpo y guardada', async () => {
      const e = evento('call_ended', llamadaRetell('call_ev_http'))
      const res = await fetch(`${base}/retell/eventos`, { method: 'POST', headers: e.headers, body: e.rawBody })
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
      expect(deps.db.llamadas.has('call_ev_http')).toBe(true)
    })

    it('POST /retell/eventos sin firma -> 401', async () => {
      const e = evento('call_ended', llamadaRetell('call_ev_http2'), { firma: false })
      const res = await fetch(`${base}/retell/eventos`, { method: 'POST', headers: e.headers, body: e.rawBody })
      expect(res.status).toBe(401)
    })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db: la forma de las peticiones a PostgREST', () => {
  // fetch simulado: guarda cada petición y contesta con lo que diga `responder`.
  function fetchFalso(responder) {
    const peticiones = []
    const fn = vi.fn(async (url, init) => {
      const p = { url: String(url), method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) }
      peticiones.push(p)
      const { status = 200, cuerpo } = responder(p, peticiones.length) ?? {}
      const texto = cuerpo === undefined ? '' : JSON.stringify(cuerpo)
      return new Response(status === 204 ? null : texto, { status, headers: { 'content-type': 'application/json' } })
    })
    fn.peticiones = peticiones
    return fn
  }
  const dbCon = (fetch) => crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch })

  it('guardarLlamada: upsert por call_id, mezclando, y solo con las columnas que tienen valor', async () => {
    const f = fetchFalso(() => ({ status: 201 }))
    await dbCon(f).guardarLlamada({ call_id: 'c1', local_id: L1.id, tipo: 'phone_call', resumen: null, sentimiento: undefined, duracion_s: 95, desde: '' })
    expect(f.peticiones).toHaveLength(1)
    const p = f.peticiones[0]
    expect(p.method).toBe('POST')
    const u = new URL(p.url)
    expect(u.pathname).toBe('/rest/v1/tobook_llamadas')
    expect(u.searchParams.get('on_conflict')).toBe('call_id')
    expect(u.searchParams.get('columns').split(',').sort()).toEqual(['call_id', 'duracion_s', 'local_id', 'tipo'])
    expect(p.headers.Prefer).toMatch(/resolution=merge-duplicates/)
    expect(p.headers.Prefer).toMatch(/return=minimal/)
    expect(p.body).toEqual({ call_id: 'c1', local_id: L1.id, tipo: 'phone_call', duracion_s: 95 })
  })

  it('guardarLlamada: columnas desconocidas no viajan; sin call_id no pide nada', async () => {
    const f = fetchFalso(() => ({ status: 201 }))
    const db = dbCon(f)
    await db.guardarLlamada({ call_id: 'c1', acciones: ['reserva'], creado_en: 'x', otra: 1 })
    expect(f.peticiones[0].body).toEqual({ call_id: 'c1' })
    await expect(db.guardarLlamada({ tipo: 'phone_call' })).rejects.toMatchObject({ name: 'ErrorBase' })
    expect(f.peticiones).toHaveLength(1)
  })

  it('guardarLlamada: un error de la base rechaza', async () => {
    const f = fetchFalso(() => ({ status: 409, cuerpo: { code: '23503' } }))
    await expect(dbCon(f).guardarLlamada({ call_id: 'c1' })).rejects.toMatchObject({ codigo: 'http_409_23503' })
  })

  it('apuntarAccion en una llamada nueva: una inserción (ignorando duplicados) y listo', async () => {
    const f = fetchFalso(() => ({ status: 201, cuerpo: [{ call_id: 'c1' }] }))
    await dbCon(f).apuntarAccion('c1', L1.id, 'reserva')
    expect(f.peticiones).toHaveLength(1)
    const p = f.peticiones[0]
    expect(p.method).toBe('POST')
    expect(new URL(p.url).searchParams.get('on_conflict')).toBe('call_id')
    expect(p.headers.Prefer).toMatch(/resolution=ignore-duplicates/)
    expect(p.body).toEqual({ call_id: 'c1', local_id: L1.id, acciones: ['reserva'] })
  })

  it('apuntarAccion en una llamada que ya existe: lee y añade, condicionado a lo leído', async () => {
    const f = fetchFalso((p) => {
      if (p.method === 'POST') return { status: 200, cuerpo: [] } // ya existía
      if (p.method === 'GET') return { cuerpo: [{ acciones: ['reserva'], local_id: null }] }
      return { cuerpo: [{ call_id: 'c1' }] } // PATCH
    })
    await dbCon(f).apuntarAccion('c1', L1.id, 'recado')
    const patch = f.peticiones.find((p) => p.method === 'PATCH')
    const u = new URL(patch.url)
    expect(u.searchParams.get('call_id')).toBe('eq.c1')
    expect(u.searchParams.get('acciones')).toBe('eq.{reserva}')
    expect(patch.body).toEqual({ acciones: ['reserva', 'recado'], local_id: L1.id })
  })

  it('apuntarAccion: si la acción ya estaba, no toca nada', async () => {
    const f = fetchFalso((p) => (p.method === 'POST' ? { cuerpo: [] } : { cuerpo: [{ acciones: ['reserva'], local_id: L1.id }] }))
    await dbCon(f).apuntarAccion('c1', L1.id, 'reserva')
    expect(f.peticiones.map((p) => p.method)).toEqual(['POST', 'GET'])
  })

  it('apuntarAccion: si otra acción entró a la vez (PATCH sin filas), vuelve a leer y lo intenta otra vez', async () => {
    let lecturas = 0
    const f = fetchFalso((p) => {
      if (p.method === 'POST') return { cuerpo: [] }
      if (p.method === 'GET') return { cuerpo: [{ acciones: ++lecturas === 1 ? [] : ['cambio'], local_id: L1.id }] }
      return { cuerpo: lecturas === 1 ? [] : [{ call_id: 'c1' }] }
    })
    await dbCon(f).apuntarAccion('c1', L1.id, 'reserva')
    const patches = f.peticiones.filter((p) => p.method === 'PATCH')
    expect(patches).toHaveLength(2)
    expect(patches[1].body.acciones).toEqual(['cambio', 'reserva'])
    expect(patches[1].body).not.toHaveProperty('local_id') // ya tenía local
  })

  it('apuntarAccion: acción no válida o sin call_id -> rechaza sin pedir nada', async () => {
    const f = fetchFalso(() => ({ cuerpo: [] }))
    const db = dbCon(f)
    await expect(db.apuntarAccion('c1', L1.id, 'borrar_todo')).rejects.toMatchObject({ name: 'ErrorBase' })
    await expect(db.apuntarAccion('', L1.id, 'reserva')).rejects.toMatchObject({ name: 'ErrorBase' })
    expect(f.peticiones).toHaveLength(0)
  })

  it('guardarPendiente: inserta la fila en tobook_pendientes', async () => {
    const f = fetchFalso(() => ({ status: 201 }))
    await dbCon(f).guardarPendiente({ local_id: L1.id, tipo: 'recado', nombre: 'Ana', telefono: '+34600112233', texto: 'hola', call_id: 'c1' })
    const p = f.peticiones[0]
    expect(p.method).toBe('POST')
    expect(new URL(p.url).pathname).toBe('/rest/v1/tobook_pendientes')
    expect(p.headers.Prefer).toMatch(/return=minimal/)
    expect(p.body).toEqual({ local_id: L1.id, tipo: 'recado', nombre: 'Ana', telefono: '+34600112233', texto: 'hola', call_id: 'c1' })
  })

  it('guardarPendiente: tipo no válido, sin local o sin texto -> rechaza sin pedir nada', async () => {
    const f = fetchFalso(() => ({ status: 201 }))
    const db = dbCon(f)
    await expect(db.guardarPendiente({ local_id: L1.id, tipo: 'nueva', texto: 'x' })).rejects.toMatchObject({ name: 'ErrorBase' })
    await expect(db.guardarPendiente({ tipo: 'recado', texto: 'x' })).rejects.toMatchObject({ name: 'ErrorBase' })
    await expect(db.guardarPendiente({ local_id: L1.id, tipo: 'recado', texto: '' })).rejects.toMatchObject({ name: 'ErrorBase' })
    expect(f.peticiones).toHaveLength(0)
  })
})
