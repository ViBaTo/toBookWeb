// Revisión adversaria (ronda 1) del frente «cancelar-cambiar».
// Intenta tumbar: seguridad al cancelar/cambiar con otro teléfono, regla «nunca confirmar si no
// se sabe», idempotencia del cambio, fallos de base y el SQL (orden anular→insertar, permisos).

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'

const CLAVE = 'key_retell_adv_cc'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z')

const DEMO = Object.freeze({
  id: 'local-adv',
  nombre: 'La Demo',
  retell_agent_id: 'agent_adv_cc',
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
const nuevoCallId = () => `call_adv_cc_${Date.now()}_${++n}`
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL, from_number: MOVIL_CLIENTE, ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

// Base simulada fiel al SQL (incluye sustituye_a y sin_cambios de tobook_cambiar).
function crearBase() {
  const reservas = []
  const conf = () => reservas.filter((r) => r.estado === 'confirmada')
  const vista = (r) => ({ id: r.id, fecha: r.fecha, hora: r.hora, comensales: r.comensales })
  const ocupado = (fecha, desde, hasta, excluir) =>
    conf().filter((r) => r !== excluir && r.fecha === fecha && r.hora >= desde && r.hora < hasta).reduce((s, r) => s + r.comensales, 0)
  return {
    reservas,
    sembrar(r) {
      const f = { id: `s${reservas.length + 1}`, local_id: DEMO.id, nombre: 'Pedro Ajeno', estado: 'confirmada', ...r }
      reservas.push(f)
      return f
    },
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
    ocupacion: vi.fn(async () => conf().map((r) => ({ fecha: r.fecha, hora: `${r.hora}:00`, comensales: r.comensales }))),
    reservaDeLlamada: vi.fn(async (p) => {
      const pr = conf().find((r) => p.call_id && r.call_id === p.call_id)
      if (!pr) return null
      return pr.fecha === p.fecha && pr.hora === p.hora && pr.comensales === p.comensales
        ? { ok: true, reserva_id: pr.id, existente: true }
        : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(pr) }
    }),
    reservar: vi.fn(async (p) => {
      const pr = conf().find((r) => p.call_id && r.call_id === p.call_id)
      if (pr) {
        return pr.fecha === p.fecha && pr.hora === p.hora && pr.comensales === p.comensales
          ? { ok: true, reserva_id: pr.id, existente: true }
          : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(pr) }
      }
      if (ocupado(p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const r = { id: `r${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false }
    }),
    cancelar: vi.fn(async (_l, fecha, tel, { hora = null, call_id = null } = {}) => {
      const delDia = conf().filter((r) => r.fecha === fecha && ((tel && r.telefono === tel) || (call_id && r.call_id === call_id)))
      const el = delDia.filter((r) => hora === null || r.hora === hora)
      if (el.length !== 1) return { ok: true, canceladas: 0, reservas: [], opciones: delDia.map(vista) }
      el[0].estado = 'cancelada'
      return { ok: true, canceladas: 1, reservas: [{ ...vista(el[0]), nombre: el[0].nombre, telefono: el[0].telefono }], opciones: [] }
    }),
    cambiar: vi.fn(async (p) => {
      if (!p.telefono && !p.call_id) return { ok: false, motivo: 'no_encontrada', opciones: [] }
      const previa = conf().find((r) => p.call_id && r.call_id === p.call_id)
      if (previa && previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales && previa.sustituye_a) {
        const v = reservas.find(
          (r) => r.id === previa.sustituye_a && r.estado === 'cancelada' && r.fecha === p.fecha_original && (p.hora_original == null || r.hora === p.hora_original)
        )
        if (v) return { ok: true, reserva_id: previa.id, existente: true, nombre: previa.nombre, telefono: previa.telefono, anterior: vista(v) }
      }
      const delDia = conf().filter(
        (r) => r.fecha === p.fecha_original && ((p.call_id && r.call_id === p.call_id) || (p.telefono && r.telefono === p.telefono))
      )
      const el = delDia.filter((r) => p.hora_original == null || r.hora === p.hora_original)
      if (el.length === 0) return { ok: false, motivo: 'no_encontrada', opciones: delDia.map(vista) }
      if (el.length > 1) return { ok: false, motivo: 'varias', opciones: delDia.map(vista) }
      const vieja = el[0]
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

afterEach(() => vi.restoreAllMocks())

describe('ADV · cancelar con otro teléfono: nada ajeno sale ni se toca', () => {
  it('reserva ajena del dictado existe: la respuesta no lleva hora, comensales ni nombre, y la base no recibe ese teléfono', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:15', comensales: 7, telefono: '633445566', call_id: 'ajena', nombre: 'Marisa Secreta' })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19', telefono: '633 44 55 66', nombre: 'Marisa' }), deps: d })
    const json = JSON.stringify(r.body)
    expect(r.body).toMatchObject({ ok: true, canceladas: 0, pendiente_restaurante: true })
    expect(json).not.toMatch(/21:15|Secreta|"comensales":7/)
    expect(db.cancelar.mock.calls.every((c) => c[2] === null)).toBe(true)
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Llama desde \+34622334455/)
  })

  it('dictado con formato distinto pero el MISMO número que la llamada (0034…) cuenta como de confianza', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19', telefono: '0034 622 33 44 55' }), deps: d })
    expect(r.body.canceladas).toBe(1)
    expect(db.cancelar.mock.calls[0][2]).toBe('622334455')
  })

  it('la base falla con un teléfono ajeno: ok:false error, nunca «cancelada», y la base no recibió ese teléfono', async () => {
    const db = crearBase()
    db.cancelar.mockImplementation(async (_l, _f, tel) => {
      expect(tel).toBeNull()
      throw new Error('timeout')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19', telefono: '633445566' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(tipos(d)).toEqual(['recado'])
  })
})

describe('ADV · cambiar: nunca afirma una reserva que no ha comprobado', () => {
  it('sin ninguna reserva y pide pasarla a un día cerrado: NO dice «sigue teniendo su reserva»', async () => {
    const db = crearBase() // vacía: el cliente no tiene ninguna reserva
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el martes 15', hora: '14:00', comensales: 4 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('cerrado')
    // La base no se consultó: decir «sigue teniendo su reserva del sábado a las 14:00» es
    // confirmar al cliente una reserva que puede no existir (y se presentaría ese día).
    expect(r.body.mensaje_para_agente).not.toMatch(/sigue teniendo su reserva/)
  })

  it('con un teléfono ajeno y grupo grande: tampoco afirma que esa reserva existe', async () => {
    const db = crearBase()
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 14, telefono: '633445566' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.mensaje_para_agente).not.toMatch(/sigue teniendo su reserva/)
  })

  it('con un teléfono ajeno: la base recibe telefono null, la reserva ajena sigue y la respuesta no la describe', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:45', comensales: 9, telefono: '633445566', call_id: 'ajena', nombre: 'Marisa Secreta' })
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 2, telefono: '633445566' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(db.cambiar.mock.calls[0][0].telefono).toBeNull()
    expect(db.reservas[0].estado).toBe('confirmada')
    expect(JSON.stringify(r.body)).not.toMatch(/14:45|Secreta|"comensales":9/)
    expect(r.body.pendiente_restaurante).toBe(true)
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Llama desde/)
  })
})

describe('ADV · cambiar: atómico, idempotente y sin confirmar si falla', () => {
  it('cambio encadenado en la misma llamada (14:00 → 21:00 → 22:00): una sola confirmada al final y dos avisos «cambio»', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    expect((await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })).body.ok).toBe(true)
    const a = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call), deps: d })
    expect(a.body.ok).toBe(true)
    const b = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', hora_original: '21:00', fecha_texto: 'el sábado', hora: '22:00', comensales: 4 }, call), deps: d })
    expect(b.body.ok).toBe(true)
    const vivas = db.reservas.filter((x) => x.call_id === call.call_id && x.estado === 'confirmada')
    expect(vivas.map((x) => x.hora)).toEqual(['22:00'])
    await espera()
    expect(tipos(d).filter((t) => t === 'cambio')).toHaveLength(2)
  })

  it('reintento de Retell después de un cambio: ok:true existente, sin segunda reserva ni segundo aviso', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    const args = { fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el domingo', hora: '14:00', comensales: 5 }
    const a = await cambiar({ ...peticion(args, call), deps: d })
    const b = await cambiar({ ...peticion(args, call), deps: d })
    expect(a.body.ok).toBe(true)
    expect(b.body.ok).toBe(true)
    expect(b.body.reserva_id).toBe(a.body.reserva_id)
    expect(db.reservas.filter((x) => x.call_id === call.call_id && x.estado === 'confirmada')).toHaveLength(1)
    await espera()
    expect(tipos(d).filter((t) => t === 'cambio')).toHaveLength(1)
  })

  it('la base tarda (corte del servidor) -> ok:false error, recado «puede que haya quedado hecho», nunca «HECHO»', async () => {
    const db = crearBase()
    const e = new Error('timeout')
    e.name = 'ErrorBase'
    e.codigo = 'timeout'
    db.cambiar.mockRejectedValue(e)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(db)
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(r.body.mensaje_para_agente).not.toMatch(/HECHO|CONFIRMADO/)
    expect(tipos(d)).toEqual(['recado'])
    expect(d.avisar.mock.calls[0][1].recado).toMatch(/Puede que el cambio haya quedado hecho/)
  })

  it('respuesta {ok:true} sin reserva_id -> error, nunca ok:true', async () => {
    const db = crearBase()
    db.cambiar.mockResolvedValue({ ok: true })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(db)
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
  })

  it('sin_aforo conserva la vieja y el mensaje la describe con los datos de la BASE', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 40, telefono: '699999999', call_id: 'llena' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana' }, call), deps: d })
    const r = await cambiar({ ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call), deps: d })
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.mensaje_para_agente).toMatch(/sigue teniendo su reserva del sábado 12 de diciembre a las dos de la tarde/) // hora hablada (B2)
    expect(db.reservas.find((x) => x.call_id === call.call_id).estado).toBe('confirmada')
  })
})

describe('ADV · SQL de cancelar y cambiar', () => {
  const sql = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
  const cuerpo = (nombre) => {
    const i = sql.indexOf(`create or replace function public.${nombre}(`)
    return sql.slice(i, sql.indexOf('$$;', i))
  }

  it('tobook_cambiar anula la vieja ANTES de insertar la nueva (índice único parcial de call_id)', () => {
    const c = cuerpo('tobook_cambiar')
    const anular = c.indexOf("set estado = 'cancelada'")
    const insertar = c.indexOf('insert into public.tobook_reservas')
    expect(anular).toBeGreaterThan(0)
    expect(insertar).toBeGreaterThan(anular)
  })

  it('tobook_cambiar bloquea primero el local (FOR UPDATE) y cuenta el aforo sin la vieja', () => {
    const c = cuerpo('tobook_cambiar')
    const bloqueoLocal = c.search(/from public\.tobook_locales l[\s\S]*?for update/)
    const bloqueoReservas = c.search(/from public\.tobook_reservas r[\s\S]*?for update/)
    expect(bloqueoLocal).toBeGreaterThan(0)
    expect(bloqueoReservas).toBeGreaterThan(bloqueoLocal)
    expect(c).toMatch(/r\.id\s*<>\s*v_vieja\.id/)
  })

  it('tobook_cancelar busca por teléfono SOLO si llega p_telefono (si es NULL, solo call_id)', () => {
    const c = cuerpo('tobook_cancelar')
    expect(c).toMatch(/v_telefono is not null and r\.telefono = v_telefono/)
    expect(c).toMatch(/p_call_id is not null and r\.call_id = p_call_id/)
  })

  it('no queda ninguna versión antigua de tobook_cancelar ejecutable ni grants a anon/authenticated', () => {
    expect(sql).not.toMatch(/grant execute on function public\.tobook_(cancelar|cambiar)[^;]*to[^;]*(anon|authenticated)/)
    expect(sql).toMatch(/revoke execute on function public\.tobook_cancelar\(uuid, date, text, time, text\) from public, anon, authenticated/)
  })
})
