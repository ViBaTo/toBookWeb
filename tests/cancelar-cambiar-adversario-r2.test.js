// Revisión adversaria (ronda 2) del frente «cancelar-cambiar».
// Intenta tumbar lo que la ronda 1 no tocó: reintentos con otro teléfono, llamadas web, el cambio
// hecho por call_id con un teléfono dictado, el reintento tras un corte que SÍ dejó el cambio
// hecho, la hora que no coincide con la reserva de la llamada, y el SQL (firma, bloqueo, permisos).
// La base simulada sigue la semántica de supabase/tobook_fase0.sql (secciones 3, 4 y 4b),
// incluida la idempotencia por sustituye_a y fecha original, y sin_cambios.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'
import { ErrorBase } from '../servidor/lib/db.js'

const CLAVE = 'key_retell_adv_cc_r2'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-adv-r2',
  nombre: 'La Demo',
  retell_agent_id: 'agent_adv_cc_r2',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: ['2026-12-15'],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})

const MOVIL_CLIENTE = '+34622334455'
let n = 0
const nuevoCallId = () => `call_adv_cc_r2_${Date.now()}_${++n}`
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function peticion(args, call = {}) {
  const base = { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL, from_number: MOVIL_CLIENTE }
  const c = { ...base, ...call }
  for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k]
  const rawBody = JSON.stringify({ name: 'f', args, call: c })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

function crearBase() {
  const reservas = []
  const confirmadas = () => reservas.filter((r) => r.estado === 'confirmada')
  const vista = (r) => ({ id: r.id, fecha: r.fecha, hora: r.hora, comensales: r.comensales })
  const ocupado = (fecha, desde, hasta, excluir = null) =>
    confirmadas()
      .filter((r) => r !== excluir && r.fecha === fecha && r.hora >= desde && r.hora < hasta)
      .reduce((s, r) => s + r.comensales, 0)
  return {
    reservas,
    sembrar(r) {
      const fila = { id: `s${reservas.length + 1}`, local_id: DEMO.id, nombre: 'Pedro Ajeno', estado: 'confirmada', ...r }
      reservas.push(fila)
      return fila
    },
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
    obtenerLocalPorId: vi.fn(async (id) => (id === DEMO.id ? DEMO : null)),
    ocupacion: vi.fn(async () => {
      const m = new Map()
      for (const r of confirmadas()) m.set(`${r.fecha}|${r.hora}`, (m.get(`${r.fecha}|${r.hora}`) ?? 0) + r.comensales)
      return [...m].map(([k, c]) => ({ fecha: k.split('|')[0], hora: `${k.split('|')[1]}:00`, comensales: c }))
    }),
    reservar: vi.fn(async (p) => {
      const previa = confirmadas().find((r) => p.call_id && r.call_id === p.call_id)
      if (previa) {
        const misma = previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales
        return misma
          ? { ok: true, reserva_id: previa.id, existente: true }
          : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(previa) }
      }
      if (ocupado(p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const r = { id: `r${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false }
    }),
    reservaDeLlamada: vi.fn(async (p) => {
      const previa = confirmadas().find((r) => p.call_id && r.call_id === p.call_id)
      if (!previa) return null
      const misma = previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales
      return misma
        ? { ok: true, reserva_id: previa.id, existente: true }
        : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(previa) }
    }),
    cancelar: vi.fn(async (_l, fecha, tel, { hora = null, call_id = null } = {}) => {
      if (!tel && !call_id) return { ok: true, canceladas: 0, reservas: [], opciones: [] }
      const delDia = confirmadas().filter((r) => r.fecha === fecha && ((tel && r.telefono === tel) || (call_id && r.call_id === call_id)))
      const elegidas = delDia.filter((r) => hora === null || r.hora === hora)
      if (elegidas.length !== 1) return { ok: true, canceladas: 0, reservas: [], opciones: delDia.map(vista) }
      elegidas[0].estado = 'cancelada'
      return { ok: true, canceladas: 1, reservas: elegidas.map((r) => ({ ...vista(r), nombre: r.nombre, telefono: r.telefono })), opciones: [] }
    }),
    // Sigue el SQL 4b paso a paso.
    cambiar: vi.fn(async (p) => {
      if (!p.telefono && !p.call_id) return { ok: false, motivo: 'no_encontrada', opciones: [] }
      const previa = confirmadas().find((r) => p.call_id && r.call_id === p.call_id) ?? null
      if (previa && previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales && previa.sustituye_a) {
        const v = reservas.find(
          (r) => r.id === previa.sustituye_a && r.estado === 'cancelada' && r.fecha === p.fecha_original &&
            (p.hora_original == null || r.hora === p.hora_original)
        )
        if (v) return { ok: true, reserva_id: previa.id, existente: true, nombre: previa.nombre, telefono: previa.telefono, anterior: vista(v) }
      }
      const delDia = confirmadas().filter(
        (r) => r.fecha === p.fecha_original && ((p.call_id && r.call_id === p.call_id) || (p.telefono && r.telefono === p.telefono))
      )
      const elegidas = delDia.filter((r) => p.hora_original == null || r.hora === p.hora_original)
      if (elegidas.length === 0) return { ok: false, motivo: 'no_encontrada', opciones: delDia.map(vista) }
      if (elegidas.length > 1) return { ok: false, motivo: 'varias', opciones: delDia.map(vista) }
      const vieja = elegidas[0]
      if (vieja.fecha === p.fecha && vieja.hora === p.hora && vieja.comensales === p.comensales) {
        return { ok: true, reserva_id: vieja.id, existente: true, sin_cambios: true, anterior: vista(vieja) }
      }
      if (previa && previa !== vieja) return { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(previa) }
      if (ocupado(p.fecha, p.desde, p.hasta, vieja) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo', anterior: vista(vieja) }
      vieja.estado = 'cancelada'
      const nueva = {
        id: `r${reservas.length + 1}`, local_id: p.local_id, fecha: p.fecha, hora: p.hora, comensales: p.comensales,
        nombre: p.nombre ?? vieja.nombre, telefono: p.telefono_nuevo ?? vieja.telefono, notas: p.notas ?? vieja.notas ?? null,
        call_id: p.call_id, estado: 'confirmada', sustituye_a: vieja.id,
      }
      reservas.push(nueva)
      return { ok: true, reserva_id: nueva.id, existente: false, nombre: nueva.nombre, telefono: nueva.telefono, anterior: vista(vieja) }
    }),
  }
}

function deps(db = crearBase(), extra = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(SABADO_11H),
    ...extra,
  }
}

const espera = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const tipos = (d) => d.avisar.mock.calls.map((c) => c[2])
const confirmadasDe = (db, call_id) => db.reservas.filter((r) => r.call_id === call_id && r.estado === 'confirmada')

afterEach(() => vi.restoreAllMocks())

// ═════════════════════════════════════════════════════════════════════════════════
describe('ADV2 · cancelar con otro número', () => {
  it('la llamada tiene SU reserva a las 14:00 y pide anular «la de las 21:00» con otro teléfono: no toca la suya ni enseña la ajena; recado', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 7, telefono: '633445566', call_id: 'ajena', nombre: 'Marisa Secreta' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    const r1 = await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    expect(r1.body.ok).toBe(true)
    await espera()
    d.avisar.mockClear()

    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', telefono: '633 44 55 66', nombre: 'Marisa' }, call), deps: d })
    expect(r.body).toMatchObject({ ok: true, canceladas: 0, pendiente_restaurante: true })
    expect(JSON.stringify(r.body)).not.toMatch(/Secreta|"comensales":7/)
    expect(db.cancelar.mock.calls.every((c) => c[2] === null)).toBe(true)
    // Nada cambia: ni la suya ni la ajena.
    expect(confirmadasDe(db, call.call_id).map((x) => x.hora)).toEqual(['14:00'])
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/a las 21:00/)
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/teléfono 633445566/)
  })

  it('reintento de Retell tras cancelar por call_id con otro teléfono dictado: repite «cancelada», sin recado y un solo aviso', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '633445566' }, call), deps: d })
    await espera()
    d.avisar.mockClear()

    const args = { fecha_texto: 'el sábado', telefono: '633445566' }
    const c1 = await cancelar({ ...peticion(args, call), deps: d })
    const c2 = await cancelar({ ...peticion(args, call), deps: d })
    expect(c1.body.canceladas).toBe(1)
    expect(c2.body.canceladas).toBe(1)
    expect(c2.body.pendiente_restaurante).not.toBe(true)
    await espera()
    expect(tipos(d)).toEqual(['cancelada'])
  })

  it('llamada web (sin from_number) con teléfono dictado igual al de una reserva ajena: nunca se busca por él', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'ajena' })
    const d = deps(db)
    const r = await cancelar({
      ...peticion({ fecha_texto: 'el sábado', telefono: '622334455' }, { call_type: 'web_call', from_number: undefined, to_number: undefined, metadata: { local_id: DEMO.id } }),
      deps: d,
    })
    expect(r.body).toMatchObject({ ok: true, canceladas: 0, pendiente_restaurante: true })
    expect(db.cancelar.mock.calls.every((c) => c[2] === null)).toBe(true)
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/número oculto/)
  })

  it('el aviso del recado no sale: no dice al cliente que el restaurante la anulará', async () => {
    const db = crearBase()
    const d = deps(db)
    d.avisar.mockResolvedValue({ sms: false, correo: false })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado', telefono: '633445566' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(0)
    expect(r.body.pendiente_restaurante).not.toBe(true)
    expect(r.body.mensaje_para_agente).toMatch(/NO/)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('ADV2 · cambiar con otro número o sin from_number', () => {
  it('reservó dictando otro número en ESTA llamada: cambiar la encuentra por call_id (base con telefono null) y conserva el dictado', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '633445566' }, call), deps: d })
    await espera()
    d.avisar.mockClear()

    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4, telefono: '633445566' }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(db.cambiar.mock.calls[0][0].telefono).toBeNull()
    const mias = confirmadasDe(db, call.call_id)
    expect(mias).toHaveLength(1)
    expect(mias[0]).toMatchObject({ hora: '21:00', telefono: '633445566' })
    await espera()
    expect(tipos(d)).toEqual(['cambio'])
    expect(d.avisar.mock.calls[0][1]).toMatchObject({ telefono: '633445566', anterior: { hora: '14:00' } })
  })

  it('otro número y nada en esta llamada: recado una sola vez aunque Retell reintente, y nunca describe la ajena', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:45', comensales: 9, telefono: '633445566', call_id: 'ajena', nombre: 'Marisa Secreta' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    const args = { fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 2, telefono: '633445566' }
    const r1 = await cambiar({ ...peticion(args, call), deps: d })
    const r2 = await cambiar({ ...peticion(args, call), deps: d })
    for (const r of [r1, r2]) {
      expect(r.body.ok).toBe(false)
      expect(r.body.pendiente_restaurante).toBe(true)
      expect(JSON.stringify(r.body)).not.toMatch(/14:45|Secreta|"comensales":9/)
    }
    expect(db.cambiar.mock.calls.every((c) => c[0].telefono === null)).toBe(true)
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Llama desde \+34622334455/)
  })

  it('llamada web sin teléfono: lo reservado en ESTA llamada se cambia por call_id', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId(), call_type: 'web_call', from_number: undefined, to_number: undefined, metadata: { local_id: DEMO.id } }
    const r0 = await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '633445566' }, call), deps: d })
    expect(r0.body.ok).toBe(true)
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '14:30', comensales: 5 }, call), deps: d })
    expect(r.body.ok).toBe(true)
    expect(confirmadasDe(db, call.call_id).map((x) => [x.hora, x.comensales])).toEqual([['14:30', 5]])
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('ADV2 · cambiar: nunca confirma lo que no sabe, y no pierde el aviso', () => {
  it('la base corta (timeout) pero SÍ hizo el cambio: error + recado «puede que»; el reintento confirma y sale el aviso «cambio» una vez', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    await espera()
    d.avisar.mockClear()
    const real = db.cambiar.getMockImplementation()
    db.cambiar.mockImplementationOnce(async (p) => {
      await real(p) // la base lo hace…
      throw new ErrorBase('timeout') // …pero el servidor corta antes de leer la respuesta
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const args = { fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }
    const r1 = await cambiar({ ...peticion(args, call), deps: d })
    expect(r1.body.ok).toBe(false)
    expect(r1.body.motivo).toBe('error')
    expect(r1.body.mensaje_para_agente).not.toMatch(/HECHO|CONFIRMADO/)
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Puede que el cambio haya quedado hecho/)

    const r2 = await cambiar({ ...peticion(args, call), deps: d })
    expect(r2.body.ok).toBe(true)
    await espera()
    expect(tipos(d)).toEqual(['recado', 'cambio'])
    const r3 = await cambiar({ ...peticion(args, call), deps: d })
    expect(r3.body.ok).toBe(true)
    await espera()
    expect(tipos(d)).toEqual(['recado', 'cambio'])
    expect(confirmadasDe(db, call.call_id)).toHaveLength(1)
  })

  it('error de PostgREST con código (se deshizo seguro): recado «sigue como estaba», nunca «puede que»', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    db.cambiar.mockRejectedValueOnce(new ErrorBase('http_400_55P03'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(db)
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/sigue como estaba/)
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Quiere cambiar su reserva/)
  })

  it('sin_aforo: no confirma, no avisa, y las alternativas no incluyen la hora llena', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 40, telefono: '699999999', call_id: 'otra' })
    db.sembrar({ fecha: '2026-12-12', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
    expect(r.body.mensaje_para_agente).toMatch(/sigue teniendo su reserva/)
    expect(r.body.mensaje_para_agente).not.toMatch(/HECHO/)
    expect(r.body.alternativas.some((a) => a.fecha === '2026-12-12' && a.hora >= '20:00' && a.hora < '23:30')).toBe(false)
    expect(db.reservas[1].estado).toBe('confirmada')
    await espera()
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('cambiar a una hora ya pasada de hoy o sin antelación: no toca la base', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const pasado = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'hoy', hora: '10:30', comensales: 4 }), deps: d })
    expect(pasado.body.ok).toBe(false)
    const pronto = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'hoy', hora: '13:00', comensales: 4 }, { from_number: MOVIL_CLIENTE }), deps: { ...d, ahora: () => new Date('2026-12-12T11:30:00Z') } })
    expect(pronto.body.ok).toBe(false)
    expect(pronto.body.motivo).toBe('poca_antelacion')
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(db.reservas[0].estado).toBe('confirmada')
  })

  it('hora_original ilegible: datos_invalidos sin tocar la base (no se cambia «la que sea»)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: 'la de la noche', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(db.cambiar).not.toHaveBeenCalled()
  })

  it('la vieja es de otra llamada (por su móvil) y esta llamada ya reservó otra: no cambia nada y no confirma', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana' }, call), deps: d })
    await espera()
    d.avisar.mockClear()
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado 19', fecha_texto: 'el sábado 19', hora: '21:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.mensaje_para_agente).toMatch(/NO confirmes/)
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(tipos(d)).not.toContain('cambio')
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('ADV2 · reservar con una reserva ya hecha en la llamada', () => {
  it('pide OTRA en un turno con sitio: ya_reservado_en_llamada (de la base), no guarda nada y manda usar cambiar', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    const r = await reservar({ ...peticion({ fecha_texto: 'el domingo', hora: '21:00', comensales: 2, nombre: 'Ana' }, call), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('ya_reservado_en_llamada')
    expect(r.body.mensaje_para_agente).toMatch(/cambiar/)
    expect(r.body.mensaje_para_agente).not.toMatch(/primero cancela/i)
    expect(confirmadasDe(db, call.call_id)).toHaveLength(1)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('ADV2 · SQL', () => {
  const sql = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
  const cuerpo = (nombre) => {
    const i = sql.indexOf(`create or replace function public.${nombre}(`)
    expect(i).toBeGreaterThan(-1)
    return sql.slice(i, sql.indexOf('$$;', sql.indexOf('as $$', i)))
  }

  it('tobook_cancelar recibe p_telefono y p_call_id por separado y no se ejecuta por anon/authenticated', () => {
    const c = cuerpo('tobook_cancelar')
    expect(c).toMatch(/p_telefono\s+text/)
    expect(c).toMatch(/p_call_id\s+text/)
    expect(sql).toMatch(/revoke execute on function public\.tobook_cancelar\(uuid, date, text, time, text\) from public, anon, authenticated/)
    expect(sql).not.toMatch(/grant execute on function public\.tobook_cancelar[^;]*to (anon|authenticated)/)
  })

  it('tobook_cambiar: lock_timeout, bloqueo del local antes que las reservas, y la vieja se anula antes del insert', () => {
    const c = cuerpo('tobook_cambiar')
    expect(c).toMatch(/set lock_timeout = '2s'/)
    const local = c.indexOf('from public.tobook_locales')
    const forUpdateReservas = c.indexOf('for update', local + 1 + c.slice(local).indexOf('for update'))
    expect(local).toBeGreaterThan(-1)
    expect(forUpdateReservas).toBeGreaterThan(local)
    const update = c.indexOf("set estado = 'cancelada'")
    const insert = c.indexOf('insert into public.tobook_reservas')
    expect(update).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(update)
    // Aforo sin la vieja
    expect(c).toMatch(/r\.id\s*<>\s*v_vieja\.id/)
    expect(sql).not.toMatch(/grant execute on function public\.tobook_cambiar[^;]*to (anon|authenticated)/)
  })
})
