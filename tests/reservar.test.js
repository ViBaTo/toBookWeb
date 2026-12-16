// Tarea 3 — las funciones que usa el agente (disponibilidad, reservar, cancelar, recado),
// la firma de Retell y el acceso a la base (PostgREST con fetch).
//
// ─── Contrato que fijan estas pruebas ─────────────────────────────────────────────
//
// Rutas (servidor/rutas/{disponibilidad,reservar,cancelar,recado}.js): cada una exporta
// una función async (como `default` o con su nombre: disponibilidad, reservar, cancelar,
// recado):
//   fn({ rawBody: string, headers: {minúsculas}, deps }) -> Promise<{ status, body }>
//   deps = {
//     db:     { obtenerLocalPorNumero, ocupacion, reservar, cancelar }   (servidor/lib/db.js)
//     avisar: (local, reserva, tipo) -> Promise<{sms, correo}>          (servidor/lib/aviso.js)
//     env:    { RETELL_API_KEY }
//     ahora:  () => Date      (SOLO para la lógica de negocio: la firma usa el reloj real)
//   }
//   body es un objeto plano (index.js lo serializa a JSON).
//
// Orden de comprobaciones: firma (401) -> JSON (400) -> local por el número marcado (call.to_number;
// pieza 1, tarea 4: antes era call.agent_id). Número sin local activo (o local sin destino de aviso) = FALLO del sistema: 200 ok:false
// motivo 'error' y el pedido sale como aviso a LOCALES_RESPALDO / guardia «*» (nunca reserva).
// Los resultados de negocio (también ok:false y motivo 'error') salen con status 200,
// para que el agente lea `mensaje_para_agente` en vez de un error HTTP genérico.
//
// Regla que no se negocia: si algo falla o tarda (base, red, respuesta rara), NUNCA ok:true.
// Sale ok:false, motivo:'error' y un aviso 'sin_confirmar' al restaurante (una vez por call_id).
//
// db.js exporta crearDb({ url, clave, fetch, timeoutMs }) -> { obtenerLocalPorNumero,
//   ocupacion, reservar, cancelar }. Cabecera `apikey: <clave>` (claves nuevas sb_secret_…).
//   reservar(params): params = { local_id, fecha, hora, comensales, nombre, telefono,
//     notas, call_id, aforo, desde, hasta } -> rpc tobook_reservar con p_local, p_fecha, …
//   cancelar(local_id, fecha, telefono, {hora, call_id}) -> rpc tobook_cancelar
//     {p_local, p_fecha, p_telefono, p_hora, p_call_id}
//   ocupacion(local_id, desde, hasta)   -> rpc tobook_ocupacion {p_local, p_fecha_desde, p_fecha_hasta}
//   Cualquier fallo (red, HTTP no 2xx, timeout) -> la promesa se rechaza.
//
// retell.js exporta verificarRetell(rawBody, headers, apiKey) -> boolean (o Promise<boolean>)
//   y extraerLlamada(payload) -> { agent_id, call_id, call_type, from_number, to_number, metadata, variables, args }.
// ─────────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createHmac } from 'node:crypto'

import * as rutaDisponibilidad from '../servidor/rutas/disponibilidad.js'
import * as rutaReservar from '../servidor/rutas/reservar.js'
import * as rutaCancelar from '../servidor/rutas/cancelar.js'
import * as rutaRecado from '../servidor/rutas/recado.js'
import { verificarRetell, extraerLlamada } from '../servidor/lib/retell.js'
import { crearDb } from '../servidor/lib/db.js'

const disponibilidad = rutaDisponibilidad.default ?? rutaDisponibilidad.disponibilidad
const reservar = rutaReservar.default ?? rutaReservar.reservar
const cancelar = rutaCancelar.default ?? rutaCancelar.cancelar
const recado = rutaRecado.default ?? rutaRecado.recado

// ─── datos de prueba ─────────────────────────────────────────────────────────────

const CLAVE = 'key_retell_de_prueba'
// sábado 12-dic-2026, 11:00 en Madrid (UTC+1)
const AHORA = new Date('2026-12-12T10:00:00Z')

const DEMO = Object.freeze({
  id: 'local-demo',
  nombre: 'La Demo',
  retell_agent_id: 'agent_demo',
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

// Número marcado de La Demo (tobook_numeros): de él sale el local desde la pieza 1.
const NUMERO_LOCAL = '+34960000000'

let contador = 0
const nuevoCallId = () => `call_${Date.now()}_${++contador}`

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  const d = createHmac('sha256', clave).update(raw + ts).digest('hex')
  return `v=${ts},d=${d}`
}

function cuerpo(args, call = {}) {
  return JSON.stringify({
    name: 'funcion',
    args,
    call: {
      call_type: 'phone_call',
      call_id: nuevoCallId(),
      agent_id: 'agent_demo',
      from_number: '+34611223344',
      to_number: NUMERO_LOCAL,
      ...call,
    },
  })
}

function peticion(args, call = {}) {
  const rawBody = cuerpo(args, call)
  return {
    rawBody,
    headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(rawBody) },
  }
}

// Base falsa con memoria: imita a tobook_reservar (idempotencia por call_id) y tobook_cancelar.
function crearDbFalsa({ local = DEMO, ocupacion = [] } = {}) {
  const reservas = []
  const db = {
    reservas,
    obtenerLocalPorNumero: vi.fn(async (numero) => (numero === NUMERO_LOCAL ? local : null)),
    ocupacion: vi.fn(async () => ocupacion),
    reservar: vi.fn(async (p) => {
      const previa = reservas.find((r) => r.call_id === p.call_id && r.estado === 'confirmada')
      if (previa) {
        return { ok: true, reserva_id: previa.id, existente: true, fecha: previa.fecha, hora: previa.hora, comensales: previa.comensales }
      }
      const r = { id: `res-${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales }
    }),
    cancelar: vi.fn(async () => ({ ok: true, canceladas: 0, reservas: [] })),
  }
  return db
}

function crearDeps(opciones = {}) {
  return {
    db: crearDbFalsa(opciones),
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
}

const tiposAviso = (deps) => deps.avisar.mock.calls.map((c) => c[2])

const PIDE_OK = {
  fecha_texto: 'el sábado',
  hora: '14:00',
  comensales: 4,
  nombre: 'Marta López',
  telefono: '+34 600 11 22 33',
  notas: 'terraza',
}

// ═════════════════════════════════════════════════════════════════════════════════
// retell.js
// ═════════════════════════════════════════════════════════════════════════════════

describe('verificarRetell (HMAC-SHA256 de rawBody + timestamp, cabecera x-retell-signature)', () => {
  const raw = '{"name":"x","args":{},"call":{"agent_id":"agent_demo"}}'

  it('firma válida -> true', async () => {
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw) }, CLAVE)).toBe(true)
  })

  it('firma hecha con otra clave -> false', async () => {
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw, 'otra_clave') }, CLAVE)).toBe(false)
  })

  it('cuerpo alterado después de firmar -> false', async () => {
    const firma = firmar(raw)
    expect(await verificarRetell(raw.replace('agent_demo', 'agent_otro'), { 'x-retell-signature': firma }, CLAVE)).toBe(false)
  })

  it('sin cabecera, vacía o mal formada -> false', async () => {
    expect(await verificarRetell(raw, {}, CLAVE)).toBe(false)
    expect(await verificarRetell(raw, { 'x-retell-signature': '' }, CLAVE)).toBe(false)
    expect(await verificarRetell(raw, { 'x-retell-signature': 'basura' }, CLAVE)).toBe(false)
    expect(await verificarRetell(raw, { 'x-retell-signature': `v=${Date.now()},d=abc` }, CLAVE)).toBe(false)
  })

  it('firma de hace más de 5 minutos (repetición) -> false; dentro de los 5 min -> true', async () => {
    const viejo = Date.now() - 6 * 60 * 1000
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw, CLAVE, viejo) }, CLAVE)).toBe(false)
    const reciente = Date.now() - 2 * 60 * 1000
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw, CLAVE, reciente) }, CLAVE)).toBe(true)
  })

  it('sin clave configurada (variable de entorno vacía) -> false siempre', async () => {
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw, '') }, '')).toBe(false)
    expect(await verificarRetell(raw, { 'x-retell-signature': firmar(raw, 'undefined') }, undefined)).toBe(false)
  })
})

describe('extraerLlamada', () => {
  it('payload por defecto de Retell: args anidados y datos de la llamada en call', () => {
    const r = extraerLlamada({
      name: 'reservar',
      args: { fecha_texto: 'mañana', hora: '14:00' },
      call: { call_id: 'c1', agent_id: 'agent_demo', from_number: '+34611223344' },
    })
    expect(r).toMatchObject({
      agent_id: 'agent_demo',
      call_id: 'c1',
      from_number: '+34611223344',
      args: { fecha_texto: 'mañana', hora: '14:00' },
    })
  })

  it('el agent_id sale de call, nunca de los args (los rellena el LLM con lo que diga el cliente)', () => {
    const r = extraerLlamada({
      name: 'reservar',
      args: { agent_id: 'agent_falso', fecha_texto: 'mañana' },
      call: { call_id: 'c2', agent_id: 'agent_demo' },
    })
    expect(r.agent_id).toBe('agent_demo')
  })

  it('«args at root»: el cuerpo entero son los argumentos', () => {
    const r = extraerLlamada({ fecha_texto: 'mañana', hora: '14:00', comensales: 2 })
    expect(r.args).toMatchObject({ fecha_texto: 'mañana', hora: '14:00', comensales: 2 })
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// reservar
// ═════════════════════════════════════════════════════════════════════════════════

describe('reservar', () => {
  let deps
  beforeEach(() => {
    deps = crearDeps()
  })

  it('reserva válida -> ok:true, una reserva guardada y un aviso «nueva»', async () => {
    const callId = nuevoCallId()
    const r = await reservar({ ...peticion(PIDE_OK, { call_id: callId }), deps })

    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.reserva_id).toBe('res-1')
    expect(r.body.fecha).toBe('2026-12-12')
    expect(typeof r.body.mensaje_para_agente).toBe('string')
    expect(r.body.mensaje_para_agente.length).toBeGreaterThan(0)

    expect(deps.db.reservar).toHaveBeenCalledTimes(1)
    expect(deps.db.reservar.mock.calls[0][0]).toMatchObject({
      local_id: 'local-demo',
      fecha: '2026-12-12',
      hora: '14:00',
      comensales: 4,
      nombre: 'Marta López',
      telefono: '600112233',
      notas: 'terraza',
      call_id: callId,
      aforo: 40,
      desde: '13:00',
      hasta: '16:00',
    })

    expect(deps.avisar).toHaveBeenCalledTimes(1)
    const [local, reserva, tipo] = deps.avisar.mock.calls[0]
    expect(tipo).toBe('nueva')
    expect(local.id).toBe('local-demo')
    expect(reserva).toMatchObject({ fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' })
  })

  it('comensales dichos como texto ("4") también valen', async () => {
    const r = await reservar({ ...peticion({ ...PIDE_OK, comensales: '4' }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.db.reservar.mock.calls[0][0].comensales).toBe(4)
  })

  it('tobook_reservar devuelve sin_aforo (la última mesa se la llevó otro) -> ok:false, sin aviso, con alternativas', async () => {
    deps.db.reservar.mockResolvedValueOnce({ ok: false, motivo: 'sin_aforo' })
    const r = await reservar({ ...peticion(PIDE_OK), deps })

    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(Array.isArray(r.body.alternativas)).toBe(true)
    expect(typeof r.body.mensaje_para_agente).toBe('string')
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('turno lleno según la ocupación leída -> ok:false sin_aforo, ni se intenta guardar, alternativas', async () => {
    deps = crearDeps({ ocupacion: [{ fecha: '2026-12-12', hora: '14:00:00', comensales: 38 }] })
    const r = await reservar({ ...peticion(PIDE_OK), deps })

    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.length).toBeGreaterThan(0)
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('mismo call_id dos veces (Retell reintenta) -> una sola reserva y un solo aviso', async () => {
    const callId = nuevoCallId()
    const a = await reservar({ ...peticion(PIDE_OK, { call_id: callId }), deps })
    const b = await reservar({ ...peticion(PIDE_OK, { call_id: callId }), deps })

    expect(a.body.ok).toBe(true)
    expect(b.body.ok).toBe(true)
    expect(b.body.reserva_id).toBe(a.body.reserva_id)
    expect(deps.db.reservas).toHaveLength(1)
    expect(deps.avisar).toHaveBeenCalledTimes(1)
    expect(tiposAviso(deps)).toEqual(['nueva'])
  })

  it('la llamada ya tiene otra reserva (ya_reservado_en_llamada) -> ok:false, sin aviso', async () => {
    deps.db.reservar.mockResolvedValueOnce({
      ok: false,
      motivo: 'ya_reservado_en_llamada',
      reserva: { id: 'res-x', fecha: '2026-12-12', hora: '21:00', comensales: 2 },
    })
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('ya_reservado_en_llamada')
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('número sin local -> ok:false error, no se guarda nada; sin respaldo no hay a quién avisar', async () => {
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: '+34960000091' }), deps })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(deps.db.reservar).not.toHaveBeenCalled()
    // Se intenta igual (sin destino; aviso.js lo registra) y el agente no promete que le llamen.
    expect(deps.avisar.mock.calls.every((c) => !c[0].telefono_aviso && !c[0].email_aviso)).toBe(true)
  })

  it('número sin local con guardia «*» -> aviso sin_confirmar a la guardia', async () => {
    deps.env = { ...deps.env, LOCALES_RESPALDO: JSON.stringify({ '*': { nombre: 'guardia', telefono_aviso: '+34600000001' } }) }
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: '+34960000091' }), deps })
    expect(r.body.ok).toBe(false)
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
    expect(deps.avisar.mock.calls[0][0].telefono_aviso).toBe('+34600000001')
  })

  it('local inactivo -> ok:false error, no se guarda', async () => {
    deps = crearDeps({ local: { ...DEMO, activo: false } })
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('local sin ningún destino de aviso (o solo un fijo) -> no reserva', async () => {
    deps = crearDeps({ local: { ...DEMO, telefono_aviso: '+34960000000', email_aviso: null } })
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('el local sale del número marcado de la llamada, no de un número o local metido en los args', async () => {
    const r = await reservar({
      ...peticion({ ...PIDE_OK, agent_id: 'agent_demo', to_number: NUMERO_LOCAL, local_id: 'local-demo' }, { to_number: '+34960000090' }),
      deps,
    })
    expect(r.body.ok).toBe(false)
    expect(deps.db.obtenerLocalPorNumero).toHaveBeenCalledWith('+34960000090')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('firma inválida -> 401 y ni siquiera se consulta la base', async () => {
    const p = peticion(PIDE_OK)
    const r = await reservar({ rawBody: p.rawBody, headers: { 'x-retell-signature': firmar(p.rawBody, 'otra') }, deps })
    expect(r.status).toBe(401)
    expect(deps.db.obtenerLocalPorNumero).not.toHaveBeenCalled()
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('sin firma -> 401', async () => {
    const p = peticion(PIDE_OK)
    const r = await reservar({ rawBody: p.rawBody, headers: { 'content-type': 'application/json' }, deps })
    expect(r.status).toBe(401)
  })

  it('JSON inválido (bien firmado) -> 400', async () => {
    const raw = '{"args": {"fecha_texto": '
    const r = await reservar({ rawBody: raw, headers: { 'x-retell-signature': firmar(raw) }, deps })
    expect(r.status).toBe(400)
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('fecha que no se entiende -> ok:false, motivo fecha_no_entendida, sin guardar ni avisar', async () => {
    const r = await reservar({ ...peticion({ ...PIDE_OK, fecha_texto: 'cuando pueda, no sé' }), deps })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('fecha_no_entendida')
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('lunes (cerrado) -> ok:false cerrado, sin guardar', async () => {
    const r = await reservar({ ...peticion({ ...PIDE_OK, fecha_texto: 'el lunes' }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('cerrado')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('grupo de 14 (máximo 10) -> ok:false grupo_grande, sin guardar', async () => {
    const r = await reservar({ ...peticion({ ...PIDE_OK, comensales: 14 }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('grupo_grande')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('el teléfono se guarda normalizado (+34 600 11 22 33 = 600112233)', async () => {
    await reservar({ ...peticion({ ...PIDE_OK, telefono: '+34 600 11 22 33' }), deps })
    expect(deps.db.reservar.mock.calls[0][0].telefono).toBe('600112233')
  })

  it('sin teléfono en los args -> se usa el número desde el que llama (from_number), normalizado', async () => {
    const { telefono: _omitido, ...sinTelefono } = PIDE_OK
    await reservar({ ...peticion(sinTelefono, { from_number: '+34611223344' }), deps })
    expect(deps.db.reservar.mock.calls[0][0].telefono).toBe('611223344')
  })

  it('teléfono imposible -> ok:false telefono_no_valido, sin guardar (el agente lo vuelve a pedir)', async () => {
    const r = await reservar({ ...peticion({ ...PIDE_OK, telefono: '12' }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('telefono_no_valido')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('si avisar falla tras guardar, la reserva sigue confirmada (está en la base)', async () => {
    deps.avisar.mockRejectedValueOnce(new Error('twilio caído'))
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
  })
})

// ─── reservar: fallos de base o red. NUNCA ok:true ──────────────────────────────

describe('reservar — si algo falla, nunca se confirma', () => {
  let deps
  beforeEach(() => {
    deps = crearDeps()
  })

  function comprobarNoConfirma(r) {
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.ok).not.toBe(true)
    expect(r.body.motivo).toBe('error')
    expect(r.body.reserva_id).toBeUndefined()
    expect(r.body.mensaje_para_agente).toMatch(/no confirmes/i)
    expect(r.body.mensaje_para_agente).toMatch(/llamar/i) // «el restaurante le llamará»
  }

  function comprobarAvisoSinConfirmar() {
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
    const [local, reserva] = deps.avisar.mock.calls[0]
    expect(local.id).toBe('local-demo')
    expect(reserva).toMatchObject({
      nombre: 'Marta López',
      telefono: '600112233',
      fecha: '2026-12-12',
      hora: '14:00',
      comensales: 4,
    })
  }

  it('error de base al guardar -> ok:false motivo error + aviso sin_confirmar con lo que pedía', async () => {
    deps.db.reservar.mockRejectedValueOnce(new Error('PostgREST 500'))
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    comprobarNoConfirma(r)
    comprobarAvisoSinConfirmar()
  })

  it('timeout de la base al guardar (AbortError) -> igual', async () => {
    const abort = new Error('This operation was aborted')
    abort.name = 'AbortError'
    deps.db.reservar.mockRejectedValueOnce(abort)
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    comprobarNoConfirma(r)
    comprobarAvisoSinConfirmar()
  })

  it('error al leer la ocupación -> igual, y ni se intenta guardar', async () => {
    deps.db.ocupacion.mockRejectedValueOnce(new Error('red caída'))
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    comprobarNoConfirma(r)
    comprobarAvisoSinConfirmar()
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('ocupación ilegible (fila rara) -> igual: no se adivina que hay sitio', async () => {
    deps.db.ocupacion.mockResolvedValueOnce([{ fecha: '2026-12-12', hora: null, comensales: 'muchos' }])
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    comprobarNoConfirma(r)
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it.each([
    ['null', null],
    ['objeto vacío', {}],
    ['ok como texto', { ok: 'true', reserva_id: 'res-9' }],
    ['ok:true sin reserva_id', { ok: true }],
  ])('respuesta inesperada de tobook_reservar (%s) -> igual', async (_n, respuesta) => {
    deps.db.reservar.mockResolvedValueOnce(respuesta)
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    comprobarNoConfirma(r)
    comprobarAvisoSinConfirmar()
  })

  it('error al buscar el local -> nunca ok:true', async () => {
    deps.db.obtenerLocalPorNumero.mockRejectedValueOnce(new Error('base caída'))
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body?.ok).not.toBe(true)
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('el aviso sin_confirmar sale una sola vez por call_id aunque el agente reintente', async () => {
    const callId = nuevoCallId()
    deps.db.reservar.mockRejectedValue(new Error('PostgREST 503'))
    const a = await reservar({ ...peticion(PIDE_OK, { call_id: callId }), deps })
    const b = await reservar({ ...peticion(PIDE_OK, { call_id: callId }), deps })
    expect(a.body.ok).toBe(false)
    expect(b.body.ok).toBe(false)
    expect(b.body.motivo).toBe('error')
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
  })

  it('la respuesta de error no filtra detalles internos', async () => {
    deps.db.reservar.mockRejectedValueOnce(new Error('connection to db.dttafgkugrfszmkoafbb.supabase.co failed: sb_secret_XYZ'))
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    const texto = JSON.stringify(r.body)
    expect(texto).not.toMatch(/supabase\.co|sb_secret|PostgREST|stack/i)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// disponibilidad
// ═════════════════════════════════════════════════════════════════════════════════

describe('disponibilidad', () => {
  let deps
  beforeEach(() => {
    deps = crearDeps()
  })
  const PIDE = { fecha_texto: 'el sábado', hora: '14:00', comensales: 4 }

  it('hay sitio -> cabe:true, fecha ISO y fecha hablada para repetirla al cliente', async () => {
    const r = await disponibilidad({ ...peticion(PIDE), deps })
    expect(r.status).toBe(200)
    expect(r.body.cabe).toBe(true)
    expect(r.body.fecha).toBe('2026-12-12')
    expect(r.body.fecha_hablada).toBe('sábado 12 de diciembre')
    expect(Array.isArray(r.body.alternativas)).toBe(true)
  })

  it('lee la ocupación del local de la llamada, desde la fecha pedida', async () => {
    await disponibilidad({ ...peticion(PIDE), deps })
    expect(deps.db.ocupacion).toHaveBeenCalled()
    const [localId, desde, hasta] = deps.db.ocupacion.mock.calls[0]
    expect(localId).toBe('local-demo')
    expect(desde <= '2026-12-12').toBe(true)
    expect(hasta >= '2026-12-12').toBe(true)
  })

  it('turno lleno -> cabe:false sin_aforo y alternativas', async () => {
    deps = crearDeps({ ocupacion: [{ fecha: '2026-12-12', hora: '14:00:00', comensales: 38 }] })
    const r = await disponibilidad({ ...peticion(PIDE), deps })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.length).toBeGreaterThan(0)
  })

  it('lunes -> cabe:false cerrado', async () => {
    const r = await disponibilidad({ ...peticion({ ...PIDE, fecha_texto: 'el lunes' }), deps })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('cerrado')
  })

  it('fecha que no se entiende -> cabe:false fecha_no_entendida', async () => {
    const r = await disponibilidad({ ...peticion({ ...PIDE, fecha_texto: 'algún día' }), deps })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('fecha_no_entendida')
  })

  it('error de base -> cabe:false motivo error (nunca cabe:true)', async () => {
    deps.db.ocupacion.mockRejectedValueOnce(new Error('timeout'))
    const r = await disponibilidad({ ...peticion(PIDE), deps })
    expect(r.status).toBe(200)
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('error')
  })

  it('no guarda nada ni avisa', async () => {
    await disponibilidad({ ...peticion(PIDE), deps })
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.db.cancelar).not.toHaveBeenCalled()
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('firma inválida -> 401; número sin local -> cabe:false motivo error', async () => {
    const p = peticion(PIDE)
    const sinFirma = await disponibilidad({ rawBody: p.rawBody, headers: {}, deps })
    expect(sinFirma.status).toBe(401)
    const otro = await disponibilidad({ ...peticion(PIDE, { to_number: '+34960000092' }), deps })
    expect(otro.status).toBe(200)
    expect(otro.body.cabe).toBe(false)
    expect(otro.body.motivo).toBe('error')
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// cancelar
// ═════════════════════════════════════════════════════════════════════════════════

describe('cancelar', () => {
  let deps
  beforeEach(() => {
    deps = crearDeps()
  })
  const RESERVA_1400 = { id: 'res-1', fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' }
  const RESERVA_2100 = { id: 'res-2', fecha: '2026-12-12', hora: '21:00', comensales: 2, nombre: 'Marta López', telefono: '600112233' }

  // El teléfono dictado solo vale para buscar si es el MISMO desde el que llama (from_number):
  // estas pruebas llaman desde el móvil del titular. Dictar otro número: tests/cancelar-cambiar.test.js.
  const DESDE_TITULAR = { from_number: '+34600112233' }

  it('teléfono y fecha que coinciden -> canceladas:1 y un aviso «cancelada»', async () => {
    deps.db.cancelar.mockResolvedValueOnce({ ok: true, canceladas: 1, reservas: [RESERVA_1400] })
    const r = await cancelar({ ...peticion({ telefono: '+34 600 11 22 33', fecha_texto: 'el sábado' }, DESDE_TITULAR), deps })

    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(1)
    expect(deps.db.cancelar).toHaveBeenCalledWith('local-demo', '2026-12-12', '600112233', { hora: null, call_id: expect.any(String) })
    expect(tiposAviso(deps)).toEqual(['cancelada'])
    expect(deps.avisar.mock.calls[0][1]).toMatchObject({ fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Marta López' })
  })

  it('dos reservas ese día (comida y cena) y sin hora -> no se cancela nada, se devuelven para preguntar', async () => {
    deps.db.cancelar.mockResolvedValueOnce({ ok: true, canceladas: 0, reservas: [], opciones: [RESERVA_1400, RESERVA_2100] })
    const r = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el sábado' }, DESDE_TITULAR), deps })
    expect(r.body.canceladas).toBe(0)
    expect(r.body.opciones.map((x) => x.hora)).toEqual(['14:00', '21:00'])
    expect(r.body.mensaje_para_agente).toMatch(/NO se ha cancelado nada/)
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('con hora -> se pasa a la base y se cancela solo esa', async () => {
    deps.db.cancelar.mockResolvedValueOnce({ ok: true, canceladas: 1, reservas: [RESERVA_2100], opciones: [] })
    const r = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el sábado', hora: '21:00' }, DESDE_TITULAR), deps })
    expect(deps.db.cancelar.mock.calls[0][3].hora).toBe('21:00')
    expect(r.body.canceladas).toBe(1)
    expect(tiposAviso(deps)).toEqual(['cancelada'])
  })

  it('sin coincidencia -> canceladas:0 y sin aviso', async () => {
    const r = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el sábado' }, DESDE_TITULAR), deps })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(0)
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('sin teléfono en los args -> usa from_number normalizado', async () => {
    await cancelar({ ...peticion({ fecha_texto: 'el sábado' }, { from_number: '+34 611 22 33 44' }), deps })
    expect(deps.db.cancelar).toHaveBeenCalledWith('local-demo', '2026-12-12', '611223344', { hora: null, call_id: expect.any(String) })
  })

  it('fecha que no se entiende -> ok:false fecha_no_entendida, sin tocar la base', async () => {
    const r = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el otro día' }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('fecha_no_entendida')
    expect(deps.db.cancelar).not.toHaveBeenCalled()
  })

  it('error de base -> ok:false motivo error, sin aviso de cancelación', async () => {
    deps.db.cancelar.mockRejectedValueOnce(new Error('PostgREST 500'))
    const r = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el sábado' }), deps })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tiposAviso(deps)).not.toContain('cancelada')
  })

  it('firma inválida -> 401; número sin local -> ok:false error', async () => {
    const p = peticion({ telefono: '600112233', fecha_texto: 'el sábado' })
    expect((await cancelar({ rawBody: p.rawBody, headers: {}, deps })).status).toBe(401)
    const otro = await cancelar({ ...peticion({ telefono: '600112233', fecha_texto: 'el sábado' }, { to_number: '+34960000093' }), deps })
    expect(otro.status).toBe(200)
    expect(otro.body.ok).toBe(false)
    expect(otro.body.motivo).toBe('error')
    expect(deps.db.cancelar).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// recado (camino de emergencia: no escribe en la base)
// ═════════════════════════════════════════════════════════════════════════════════

describe('recado', () => {
  let deps
  beforeEach(() => {
    deps = crearDeps()
  })

  function noEscribeEnLaBase() {
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.db.cancelar).not.toHaveBeenCalled()
    expect(deps.db.ocupacion).not.toHaveBeenCalled()
  }

  it('recado de proveedor -> aviso «recado» con el texto, sin tocar reservas', async () => {
    const r = await recado({
      ...peticion({ nombre: 'Pepe Pescados', telefono: '611 22 33 44', texto: 'Mañana traigo el pedido a las 9' }),
      deps,
    })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(tiposAviso(deps)).toEqual(['recado'])
    expect(deps.avisar.mock.calls[0][1]).toMatchObject({
      nombre: 'Pepe Pescados',
      telefono: '611223344',
      recado: 'Mañana traigo el pedido a las 9',
    })
    noEscribeEnLaBase()
  })

  it('tipo sin_confirmar (reservar falló o tardó) -> aviso sin_confirmar con lo que pedía', async () => {
    await recado({
      ...peticion({
        tipo: 'sin_confirmar',
        nombre: 'Marta López',
        telefono: '+34 600 11 22 33',
        texto: 'Quería mesa',
        fecha_texto: 'el sábado',
        hora: '14:00',
        comensales: 4,
      }),
      deps,
    })
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
    expect(deps.avisar.mock.calls[0][1]).toMatchObject({
      nombre: 'Marta López',
      telefono: '600112233',
      fecha: '2026-12-12',
      hora: '14:00',
      comensales: 4,
    })
    noEscribeEnLaBase()
  })

  it('el agente no puede mandar un aviso «nueva» (sería una confirmación falsa): un tipo raro va como recado', async () => {
    await recado({ ...peticion({ tipo: 'nueva', nombre: 'X', texto: 'reserva hecha' }), deps })
    expect(tiposAviso(deps)).not.toContain('nueva')
    expect(tiposAviso(deps)).not.toContain('cancelada')
    expect(tiposAviso(deps)).toEqual(['recado'])
  })

  it('sin teléfono -> usa from_number', async () => {
    await recado({ ...peticion({ nombre: 'Ana', texto: 'Llamadme' }, { from_number: '+34611223344' }), deps })
    expect(deps.avisar.mock.calls[0][1].telefono).toBe('611223344')
  })

  it('ok:true si al menos un canal salió; ok:false si no salió ninguno', async () => {
    deps.avisar.mockResolvedValueOnce({ sms: false, correo: true })
    const a = await recado({ ...peticion({ nombre: 'Ana', texto: 'hola' }), deps })
    expect(a.body.ok).toBe(true)

    deps.avisar.mockResolvedValueOnce({ sms: false, correo: false })
    const b = await recado({ ...peticion({ nombre: 'Ana', texto: 'hola' }), deps })
    expect(b.body.ok).toBe(false)
  })

  it('con la base caída sigue saliendo si el local ya se conoció antes en este proceso', async () => {
    // Es el camino de emergencia: se usa precisamente cuando la base falla.
    await recado({ ...peticion({ nombre: 'Ana', texto: 'primera' }), deps })
    deps.db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    const r = await recado({ ...peticion({ nombre: 'Ana', texto: 'segunda' }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.avisar).toHaveBeenCalledTimes(2)
  })

  it('firma inválida -> 401, sin aviso', async () => {
    const p = peticion({ nombre: 'Ana', texto: 'hola' })
    const r = await recado({ rawBody: p.rawBody, headers: { 'x-retell-signature': firmar(p.rawBody, 'mala') }, deps })
    expect(r.status).toBe(401)
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  it('número sin local y sin guardia -> 200 ok:false (no hay a quién avisar)', async () => {
    deps.avisar.mockImplementation(async (l) => ({ sms: Boolean(l.telefono_aviso), correo: Boolean(l.email_aviso) }))
    const r = await recado({ ...peticion({ nombre: 'Ana', texto: 'hola' }, { to_number: '+34960000092' }), deps })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
  })

  it('número sin local con guardia «*» -> el recado llega a la guardia', async () => {
    deps.env = { ...deps.env, LOCALES_RESPALDO: JSON.stringify({ '*': { nombre: 'guardia', email_aviso: 'g@tobook.ai' } }) }
    const r = await recado({ ...peticion({ nombre: 'Ana', texto: 'hola' }, { to_number: '+34960000092' }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.avisar.mock.calls[0][0].email_aviso).toBe('g@tobook.ai')
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// db.js (fetch simulado contra PostgREST)
// ═════════════════════════════════════════════════════════════════════════════════

describe('db.js (PostgREST con fetch)', () => {
  const URL_BASE = 'https://dttafgkugrfszmkoafbb.supabase.co'
  const CLAVE_DB = 'sb_secret_de_prueba'

  function respuesta(json, status = 200) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => json,
      text: async () => JSON.stringify(json),
    }
  }

  function crear(fetchFn, timeoutMs = 4000) {
    return crearDb({ url: URL_BASE, clave: CLAVE_DB, fetch: fetchFn, timeoutMs })
  }

  const cabecera = (init, nombre) => {
    const h = init?.headers ?? {}
    if (typeof h.get === 'function') return h.get(nombre)
    const k = Object.keys(h).find((x) => x.toLowerCase() === nombre.toLowerCase())
    return k ? h[k] : undefined
  }

  it('obtenerLocalPorNumero: GET a tobook_numeros filtrando por e164 (con el local incrustado), con apikey', async () => {
    const f = vi.fn(async () => respuesta([{ local: DEMO }]))
    const local = await crear(f).obtenerLocalPorNumero(NUMERO_LOCAL)
    expect(local).toMatchObject({ id: 'local-demo' })
    const [url, init] = f.mock.calls[0]
    expect(String(url).startsWith(`${URL_BASE}/rest/v1/tobook_numeros?`)).toBe(true)
    expect(String(url)).toContain('e164=eq.%2B34960000000')
    expect(cabecera(init, 'apikey')).toBe(CLAVE_DB)
  })

  it('obtenerLocalPorNumero: sin filas -> null', async () => {
    const f = vi.fn(async () => respuesta([]))
    expect(await crear(f).obtenerLocalPorNumero('+34960000099')).toBe(null)
  })

  it('obtenerLocalPorNumero: no se puede inyectar un filtro (lo que no es un número no llega a la base)', async () => {
    const f = vi.fn(async () => respuesta([]))
    expect(await crear(f).obtenerLocalPorNumero('+34960000000&activo=eq.false')).toBe(null)
    expect(f).not.toHaveBeenCalled()
  })

  it('reservar: POST rpc/tobook_reservar con los parámetros p_* exactos del SQL', async () => {
    const f = vi.fn(async () => respuesta({ ok: true, reserva_id: 'r1', existente: false }))
    const params = {
      local_id: 'local-demo', fecha: '2026-12-12', hora: '14:00', comensales: 4,
      nombre: 'Marta López', telefono: '600112233', notas: 'terraza', call_id: 'c1',
      aforo: 40, desde: '13:00', hasta: '16:00',
    }
    const r = await crear(f).reservar(params)
    expect(r).toMatchObject({ ok: true, reserva_id: 'r1' })
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe(`${URL_BASE}/rest/v1/rpc/tobook_reservar`)
    expect(init.method).toBe('POST')
    expect(cabecera(init, 'apikey')).toBe(CLAVE_DB)
    expect(JSON.parse(init.body)).toEqual({
      p_local: 'local-demo', p_fecha: '2026-12-12', p_hora: '14:00', p_comensales: 4,
      p_nombre: 'Marta López', p_telefono: '600112233', p_notas: 'terraza', p_call_id: 'c1',
      p_aforo: 40, p_desde: '13:00', p_hasta: '16:00',
    })
  })

  it('cancelar: POST rpc/tobook_cancelar', async () => {
    const f = vi.fn(async () => respuesta({ ok: true, canceladas: 0, reservas: [] }))
    const r = await crear(f).cancelar('local-demo', '2026-12-12', '600112233', { hora: '21:00', call_id: 'call_1' })
    expect(r).toMatchObject({ ok: true, canceladas: 0 })
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe(`${URL_BASE}/rest/v1/rpc/tobook_cancelar`)
    expect(JSON.parse(init.body)).toEqual({
      p_local: 'local-demo', p_fecha: '2026-12-12', p_telefono: '600112233', p_hora: '21:00', p_call_id: 'call_1',
    })
  })

  it('ocupacion: POST rpc/tobook_ocupacion y devuelve la lista', async () => {
    const filas = [{ fecha: '2026-12-12', hora: '14:00:00', comensales: 12 }]
    const f = vi.fn(async () => respuesta(filas))
    expect(await crear(f).ocupacion('local-demo', '2026-12-12', '2026-12-19')).toEqual(filas)
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe(`${URL_BASE}/rest/v1/rpc/tobook_ocupacion`)
    expect(JSON.parse(init.body)).toEqual({ p_local: 'local-demo', p_fecha_desde: '2026-12-12', p_fecha_hasta: '2026-12-19' })
  })

  it('HTTP no 2xx (p. ej. 55P03 lock_timeout -> 500, 22023 -> 400) -> la promesa se rechaza', async () => {
    const f500 = vi.fn(async () => respuesta({ code: '55P03', message: 'lock' }, 500))
    await expect(crear(f500).reservar({ local_id: 'l' })).rejects.toThrow()
    const f400 = vi.fn(async () => respuesta({ code: '22023', message: 'datos' }, 400))
    await expect(crear(f400).cancelar('l', '2026-12-12', '600112233')).rejects.toThrow()
    const f401 = vi.fn(async () => respuesta({ message: 'Invalid API key' }, 401))
    await expect(crear(f401).obtenerLocalPorNumero(NUMERO_LOCAL)).rejects.toThrow()
  })

  it('fallo de red -> la promesa se rechaza', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(crear(f).ocupacion('l', '2026-12-12', '2026-12-19')).rejects.toThrow()
  })

  it('la base no contesta -> se corta con AbortController en timeoutMs y se rechaza', async () => {
    let senal
    const f = vi.fn((_url, init) => {
      senal = init?.signal
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          reject(e)
        })
      })
    })
    const inicio = Date.now()
    await expect(crear(f, 50).reservar({ local_id: 'l' })).rejects.toThrow()
    expect(Date.now() - inicio).toBeLessThan(2000)
    expect(senal?.aborted).toBe(true)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// Arreglos de la revisión de la tarea 3
// ═════════════════════════════════════════════════════════════════════════════════

describe('base caída y proceso recién arrancado: el aviso sale por LOCALES_RESPALDO', () => {
  const RESPALDO = JSON.stringify({
    '+34960000094': { nombre: 'Casa Pepe', telefono_aviso: '+34600111222', email_aviso: 'pepe@casa.es' },
    '*': { nombre: 'tobook guardia', telefono_aviso: '+34600333444', email_aviso: 'guardia@tobook.ai' },
  })

  function depsBaseCaida() {
    const deps = crearDeps()
    deps.db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    deps.env = { ...deps.env, LOCALES_RESPALDO: RESPALDO }
    return deps
  }

  it('reservar: el sin_confirmar va al contacto del agente en LOCALES_RESPALDO, sin tocar reservas', async () => {
    const deps = depsBaseCaida()
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: '+34960000094' }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
    const [local, reserva] = deps.avisar.mock.calls[0]
    expect(local).toMatchObject({ id: null, respaldo: true, nombre: 'Casa Pepe', telefono_aviso: '+34600111222', email_aviso: 'pepe@casa.es' })
    expect(reserva).toMatchObject({ nombre: 'Marta López', telefono: '600112233', hora: '14:00', comensales: 4 })
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('recado: número que no está en la lista -> contacto de guardia "*", con el número en el nombre', async () => {
    const deps = depsBaseCaida()
    const r = await recado({ ...peticion({ nombre: 'Ana', texto: 'llamadme' }, { to_number: '+34960000095' }), deps })
    expect(r.body.ok).toBe(true)
    const [local] = deps.avisar.mock.calls[0]
    expect(local.telefono_aviso).toBe('+34600333444')
    expect(local.nombre).toContain('+34960000095')
  })

  it('LOCALES_RESPALDO mal escrito no rompe nada: nunca ok:true en reservar', async () => {
    const deps = crearDeps()
    deps.db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    deps.env = { ...deps.env, LOCALES_RESPALDO: '{esto no es json' }
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: '+34960000096' }), deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
  })
})

describe('sin_confirmar: se deduplica por llamada Y contenido', () => {
  it('reservar falla a las 14:00 y luego recado sin_confirmar a las 21:00 -> el restaurante recibe los dos', async () => {
    const deps = crearDeps()
    deps.db.reservar.mockRejectedValue(new Error('PostgREST 503'))
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion(PIDE_OK, call), deps })
    const r = await recado({
      ...peticion({ tipo: 'sin_confirmar', nombre: 'Marta López', texto: 'mejor a las 21', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call),
      deps,
    })
    expect(r.body.ok).toBe(true)
    expect(tiposAviso(deps)).toEqual(['sin_confirmar', 'sin_confirmar'])
    expect(deps.avisar.mock.calls[1][1]).toMatchObject({ hora: '21:00' })
  })

  it('el mismo pedido otra vez por recado -> no se repite', async () => {
    const deps = crearDeps()
    deps.db.reservar.mockRejectedValue(new Error('PostgREST 503'))
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion(PIDE_OK, call), deps })
    await recado({
      ...peticion({ tipo: 'sin_confirmar', nombre: 'Marta López', texto: 'quería mesa', fecha_texto: 'el sábado', hora: '14:00', comensales: 4 }, call),
      deps,
    })
    expect(tiposAviso(deps)).toEqual(['sin_confirmar'])
  })
})

describe('fallo al guardar: ¿pudo quedar guardada?', () => {
  it('timeout al guardar -> el aviso dice que puede haber quedado guardada (dudosa)', async () => {
    const deps = crearDeps()
    const e = new Error('base: timeout')
    e.name = 'ErrorBase'
    e.codigo = 'timeout'
    deps.db.reservar.mockRejectedValueOnce(e)
    await reservar({ ...peticion(PIDE_OK), deps })
    expect(deps.avisar.mock.calls[0][1].dudosa).toBe(true)
  })

  it('error HTTP de PostgREST CON código de Postgres (la transacción no se hizo) -> aviso sin la marca dudosa', async () => {
    const deps = crearDeps()
    const e = new Error('base: http_500_57014')
    e.name = 'ErrorBase'
    e.codigo = 'http_500_57014'
    deps.db.reservar.mockRejectedValueOnce(e)
    await reservar({ ...peticion(PIDE_OK), deps })
    expect(deps.avisar.mock.calls[0][1].dudosa).toBeUndefined()
  })

  it('si la misma llamada recupera después la reserva guardada (existente), sale el aviso «nueva»', async () => {
    const deps = crearDeps()
    const call = { call_id: nuevoCallId() }
    const e = new Error('base: timeout')
    e.name = 'ErrorBase'
    e.codigo = 'timeout'
    // La base guardó, pero cortamos antes de la respuesta.
    deps.db.reservar.mockImplementationOnce(async (p) => {
      deps.db.reservas.push({ id: 'res-fantasma', ...p, estado: 'confirmada' })
      throw e
    })
    const a = await reservar({ ...peticion(PIDE_OK, call), deps })
    expect(a.body.ok).toBe(false)
    const b = await reservar({ ...peticion(PIDE_OK, call), deps })
    expect(b.body.ok).toBe(true)
    await new Promise((ok) => setTimeout(ok, 0))
    expect(tiposAviso(deps)).toEqual(['sin_confirmar', 'nueva'])
  })
})

describe('teléfono: sin prefijo internacional tienen que ser 9 cifras', () => {
  it.each(['611 22 33 4', '6112233445', '+34 611 22 33 4', '44 20 7946 0958'])('%s -> telefono_no_valido, sin guardar', async (telefono) => {
    const deps = crearDeps()
    const r = await reservar({ ...peticion({ ...PIDE_OK, telefono }), deps })
    expect(r.body.motivo).toBe('telefono_no_valido')
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it.each([
    // Extranjero: con '+' (E.164), para que nunca coincida con un número español.
    ['+44 20 7946 0958', '+442079460958'],
    ['0044 20 7946 0958', '+442079460958'],
  ])('extranjero dictado con prefijo %s -> se guarda como %s', async (telefono, guardado) => {
    const deps = crearDeps()
    const r = await reservar({ ...peticion({ ...PIDE_OK, telefono }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.db.reservar.mock.calls[0][0].telefono).toBe(guardado)
  })

  it('sin teléfono dicho y from_number extranjero (+…) -> vale', async () => {
    const deps = crearDeps()
    const { telefono: _t, ...sinTelefono } = PIDE_OK
    const r = await reservar({ ...peticion(sinTelefono, { from_number: '+442079460958' }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.db.reservar.mock.calls[0][0].telefono).toBe('+442079460958')
  })
})
