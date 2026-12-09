// Pieza 3, tarea 3: rutas del día a día del panel.
//
// Contrato que fijan estas pruebas (pruebas primero; el código va detrás):
//   - /panel/reservar acepta `clave` (uuid): guarda con call_id 'panel:<clave>'. Repetir la misma
//     petición -> { ok:true, reserva_id, existente:true } sin crear otra, también si la primera llenó
//     el turno. Misma clave con otro día, hora o personas -> { ok:false, motivo:'ya_guardada',
//     reserva_id }. Clave mal formada -> 400 clave_no_valida. Sin clave, igual que antes.
//   - /panel/reserva-datos   { local_id, reserva_id, nombre?, telefono?, notas? }
//   - /panel/reactivar       { local_id, reserva_id, forzar? }
//   - /panel/pendiente-atendido { local_id, pendiente_id, valor }
//   - /panel/contacto-nota   { local_id, telefono, nota }
//   - /panel/bloquear-turno  { local_id, fecha, desde, valor }
//   Para todas: sin token -> 401; local ajeno -> 403 sin llamar a ninguna función de la base;
//   la base falla -> motivo 'error' (nunca ok:true).
//   - db.js: toda escritura por id lleva el filtro local_id en la misma petición.
//
// Datos inventados: Casa Lola, 600 000 0xx.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

import { crearDb } from '../servidor/lib/db.js'
import { panelReservar, panelCancelar, porReserva } from '../servidor/rutas/panel.js'
import {
  panelReservaDatos, panelReactivar, panelPendienteAtendido, panelContactoNota, panelBloquearTurno,
} from '../servidor/rutas/panel-dia.js'
import { crearServidor } from '../servidor/index.js'

const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const AYER = '2026-12-11'
const SABADO = '2026-12-12'
const DOMINGO = '2026-12-13'

// La cena empieza a las 20:30 (para probar un `desde` que no es inicio de turno).
const TURNOS = [
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:30', hasta: '23:30', aforo: 40 },
]
const LA = Object.freeze({
  id: '33333333-3333-4333-8333-333333333333',
  cuenta_id: 'c3333333-3333-4333-8333-333333333333',
  nombre: 'Casa Lola',
  nombre_hablado: 'Casa Lola',
  estado: 'activo',
  telefono_aviso: '+34600000099',
  email_aviso: 'avisos@casalola.example',
  turnos: TURNOS,
  dias_cerrados: [],
  grupo_max: 20,
  antelacion_min_minutos: 0,
  activo: true,
  extras_lista: [],
  como_llegar: null,
  direccion: 'Calle Inventada 1',
})
const LB = Object.freeze({ ...LA, id: '44444444-4444-4444-8444-444444444444', cuenta_id: 'c4444444-4444-4444-8444-444444444444', nombre: 'Lola Playa' })

const USUARIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.firmaDia'

let n = 0
const nuevoId = () => `7${String(++n).padStart(7, '0')}-0000-4000-8000-000000000000`
const CLAVE_1 = '0f0f0f0f-1111-4111-8111-111111111111'
const PEND_1 = 'e1e1e1e1-0000-4000-8000-000000000001'

// Base simulada: tobook_reservar (idempotente por call_id, como la de verdad), tobook_reserva_de_llamada,
// tobook_ocupacion, tobook_reactivar, PATCH de datos, pendientes, notas y bloqueos. Todo filtrado por local.
function crearBase({ reservas = [], pendientes = [] } = {}) {
  const filas = reservas.map((r) => ({
    id: nuevoId(), local_id: LA.id, estado: 'confirmada', origen: 'agente', call_id: null, notas: null, sustituye_a: null, ...r,
  }))
  const pend = pendientes.map((p) => ({ local_id: LA.id, atendido_en: null, atendido_por: null, ...p }))
  const notas = new Map()
  const bloqueos = []
  const enTurno = (local_id, fecha, desde, hasta) =>
    filas
      .filter((r) => r.local_id === local_id && r.estado === 'confirmada' && r.fecha === fecha && r.hora >= desde && r.hora < hasta)
      .reduce((s, r) => s + r.comensales, 0)
  const deLlamada = ({ call_id, local_id, fecha, hora, comensales }) => {
    if (!call_id) return null
    const r = filas.find((x) => x.call_id === call_id && x.estado === 'confirmada')
    if (!r) return null
    if (r.local_id === local_id && r.fecha === fecha && r.hora === hora && r.comensales === comensales) {
      return { ok: true, reserva_id: r.id, existente: true, fecha: r.fecha, hora: r.hora, comensales: r.comensales }
    }
    return { ok: false, motivo: 'ya_reservado_en_llamada', reserva: { id: r.id, fecha: r.fecha, hora: r.hora, comensales: r.comensales } }
  }
  const db = {
    filas,
    pend,
    notas,
    bloqueosGuardados: bloqueos,
    usuarioDeToken: vi.fn(async (t) => (t === TOKEN ? { id: USUARIO } : null)),
    accesosDeUsuario: vi.fn(async (u) => (u === USUARIO ? [{ local_id: LA.id, papel: 'encargado' }] : [])),
    obtenerLocalPorId: vi.fn(async (id) => [LA, LB].find((l) => l.id === id) ?? null),
    ocupacion: vi.fn(async (local_id, desde, hasta) => {
      const m = new Map()
      for (const r of filas) {
        if (r.local_id !== local_id || r.estado !== 'confirmada' || r.fecha < desde || r.fecha > hasta) continue
        m.set(`${r.fecha}|${r.hora}`, (m.get(`${r.fecha}|${r.hora}`) ?? 0) + r.comensales)
      }
      return [...m].map(([k, c]) => ({ fecha: k.split('|')[0], hora: `${k.split('|')[1]}:00`, comensales: c }))
    }),
    bloqueos: vi.fn(async (local_id, desde, hasta) =>
      bloqueos.filter((b) => b.local_id === local_id && b.fecha >= desde && b.fecha <= hasta).map(({ fecha, desde: d, hasta: h }) => ({ fecha, desde: d, hasta: h }))),
    reservaDeLlamada: vi.fn(async (p) => deLlamada(p)),
    reservar: vi.fn(async (p) => {
      const previa = deLlamada(p)
      if (previa) return previa
      if (!p.forzar && enTurno(p.local_id, p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const fila = {
        id: nuevoId(), local_id: p.local_id, fecha: p.fecha, hora: p.hora, comensales: p.comensales, nombre: p.nombre,
        telefono: p.telefono ?? null, notas: p.notas ?? null, estado: 'confirmada', call_id: p.call_id ?? null,
        origen: p.origen ?? 'agente', creada_por: p.creada_por ?? null, sustituye_a: null,
      }
      filas.push(fila)
      return { ok: true, reserva_id: fila.id, existente: false }
    }),
    cancelarPorId: vi.fn(async (local_id, reserva_id) => {
      const r = filas.find((x) => x.id === reserva_id && x.local_id === local_id)
      if (!r || r.estado !== 'confirmada') return { ok: false, motivo: 'no_encontrada' }
      r.estado = 'cancelada'
      return { ok: true }
    }),
    reservaPorId: vi.fn(async (local_id, reserva_id) => {
      const r = filas.find((x) => x.id === reserva_id && x.local_id === local_id)
      if (!r) return null
      return {
        id: r.id, fecha: r.fecha, hora: `${r.hora}:00`, comensales: r.comensales, estado: r.estado, origen: r.origen,
        sustituida: filas.some((x) => x.sustituye_a === r.id),
      }
    }),
    datosReserva: vi.fn(async (local_id, reserva_id, cambios) => {
      const r = filas.find((x) => x.id === reserva_id && x.local_id === local_id && x.estado !== 'cancelada')
      if (!r) {
        const c = filas.find((x) => x.id === reserva_id && x.local_id === local_id)
        return { ok: false, motivo: c && filas.some((x) => x.sustituye_a === c.id) ? 'cambiada' : 'no_encontrada' }
      }
      if (Object.hasOwn(cambios, 'telefono') && cambios.telefono === null && r.origen !== 'personal') {
        return { ok: false, motivo: 'telefono_obligatorio' }
      }
      Object.assign(r, cambios)
      return { ok: true }
    }),
    reactivar: vi.fn(async (p) => {
      const r = filas.find((x) => x.id === p.reserva_id && x.local_id === p.local_id)
      if (!r) return { ok: false, motivo: 'no_encontrada' }
      if (filas.some((x) => x.sustituye_a === r.id)) return { ok: false, motivo: 'cambiada' }
      if (r.estado === 'confirmada') return { ok: true, reserva_id: r.id }
      const ocupados = enTurno(p.local_id, r.fecha, p.desde, p.hasta)
      if (!p.forzar && ocupados + r.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo', ocupados, aforo: p.aforo }
      r.estado = 'confirmada'
      return { ok: true, reserva_id: r.id }
    }),
    pendienteAtendido: vi.fn(async (local_id, pendiente_id, valor, usuario_id, instante) => {
      const p = pend.find((x) => x.id === pendiente_id && x.local_id === local_id)
      if (!p) return { ok: false, motivo: 'no_encontrada' }
      p.atendido_en = valor ? instante : null
      p.atendido_por = valor ? usuario_id : null
      return { ok: true }
    }),
    notaContacto: vi.fn(async (local_id, telefono, nota) => {
      const k = `${local_id}|${telefono}`
      if (nota === null) notas.delete(k)
      else notas.set(k, nota)
    }),
    reservasEnTurno: vi.fn(async (local_id, fecha, desde, hasta) =>
      filas.filter((r) => r.local_id === local_id && r.estado === 'confirmada' && r.fecha === fecha && r.hora >= desde && r.hora < hasta).length),
    // Como la base de verdad: bloquear no duplica por (local, fecha, desde); desbloquear borra todos
    // los bloqueos de ese día que se solapan con el turno [desde, hasta).
    bloquearTurno: vi.fn(async (p) => {
      const h = (x) => String(x).slice(0, 5)
      if (p.valor) {
        if (!bloqueos.some((b) => b.local_id === p.local_id && b.fecha === p.fecha && h(b.desde) === h(p.desde))) {
          bloqueos.push({ local_id: p.local_id, fecha: p.fecha, desde: p.desde, hasta: p.hasta })
        }
        return
      }
      for (let i = bloqueos.length - 1; i >= 0; i--) {
        const b = bloqueos[i]
        if (b.local_id === p.local_id && b.fecha === p.fecha && h(b.desde) < h(p.hasta) && h(b.hasta) > h(p.desde)) bloqueos.splice(i, 1)
      }
    }),
  }
  return db
}

const deps = (db = crearBase()) => ({ db, avisar: vi.fn(async () => ({ sms: true })), env: {}, ahora: () => new Date(AHORA) })
const conToken = (t = TOKEN) => ({ 'content-type': 'application/json', authorization: `Bearer ${t}` })
const pedir = (ruta, cuerpo, d, headers = conToken()) => ruta({ rawBody: JSON.stringify(cuerpo), headers, deps: d })
const funcionesDeBase = (db) => Object.entries(db).filter(([k, v]) => typeof v === 'function' && !['usuarioDeToken', 'accesosDeUsuario'].includes(k))

// 38 de 40 en la cena del domingo.
const CENA_38 = [
  { fecha: DOMINGO, hora: '21:00', comensales: 10, nombre: 'Uno', telefono: '600000001' },
  { fecha: DOMINGO, hora: '21:30', comensales: 10, nombre: 'Dos', telefono: '600000002' },
  { fecha: DOMINGO, hora: '22:00', comensales: 10, nombre: 'Tres', telefono: '600000003' },
  { fecha: DOMINGO, hora: '22:30', comensales: 8, nombre: 'Cuatro', telefono: '600000004' },
]
const PIDE = { local_id: LA.id, fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Lucía Martín', telefono: '600000021' }

const RID = '90000001-0000-4000-8000-000000000000'
const RUTAS = [
  ['reserva-datos', panelReservaDatos, { reserva_id: RID, notas: 'Trona' }, 'datosReserva'],
  ['reactivar', panelReactivar, { reserva_id: RID }, 'reservaPorId'],
  ['pendiente-atendido', panelPendienteAtendido, { pendiente_id: PEND_1, valor: true }, 'pendienteAtendido'],
  ['contacto-nota', panelContactoNota, { telefono: '600000021', nota: 'Alérgico al marisco' }, 'notaContacto'],
  ['bloquear-turno', panelBloquearTurno, { fecha: DOMINGO, desde: '20:30', valor: true }, 'reservasEnTurno'],
  ['reservar con clave', panelReservar, { ...PIDE, clave: CLAVE_1 }, 'ocupacion'],
]

// ─────────────────────────────────────────────────────────────────────────────
describe('entrada común de las rutas nuevas', () => {
  for (const [nombre, ruta, cuerpo] of RUTAS) {
    it(`${nombre}: sin token -> 401`, async () => {
      const d = deps()
      const r = await pedir(ruta, { local_id: LA.id, ...cuerpo }, d, { 'content-type': 'application/json' })
      expect(r.status).toBe(401)
      for (const [, f] of funcionesDeBase(d.db)) expect(f).not.toHaveBeenCalled()
    })

    it(`${nombre}: local ajeno -> 403 sin llamar a ninguna función de la base`, async () => {
      const d = deps()
      const r = await pedir(ruta, { ...cuerpo, local_id: LB.id }, d)
      expect(r.status).toBe(403)
      for (const [k, f] of funcionesDeBase(d.db)) expect(f, k).not.toHaveBeenCalled()
    })
  }

  for (const [nombre, ruta, cuerpo, funcion] of RUTAS) {
    it(`${nombre}: la base falla -> motivo error, nunca ok:true`, async () => {
      const db = crearBase({
        reservas: [{ id: RID, fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }],
        pendientes: [{ id: PEND_1, tipo: 'recado', texto: 'Llamar' }],
      })
      db[funcion].mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
      const r = await pedir(ruta, { local_id: LA.id, ...cuerpo }, deps(db))
      expect(r.status).toBe(200)
      expect(r.body.ok).toBe(false)
      expect(r.body.motivo).toBe('error')
    })
  }

  it('porReserva se exporta', () => {
    expect(typeof porReserva).toBe('function')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/reservar con clave (doble toque o corte de red: una sola reserva)', () => {
  it('reservar dos veces con la misma clave -> una sola reserva, la segunda con existente:true', async () => {
    const db = crearBase()
    const d = deps(db)
    const a = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    expect(a.body).toMatchObject({ ok: true })
    const b = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    expect(b.body).toEqual({ ok: true, reserva_id: a.body.reserva_id, existente: true })
    expect(db.filas.filter((r) => r.estado === 'confirmada')).toHaveLength(1)
    expect(db.filas[0].call_id).toBe(`panel:${CLAVE_1}`)
  })

  it('sin clave, igual que antes: call_id nulo y sin existente', async () => {
    const db = crearBase()
    const r = await pedir(panelReservar, PIDE, deps(db))
    expect(r.body).toEqual({ ok: true, reserva_id: db.filas[0].id })
    expect(db.reservar).toHaveBeenCalledWith(expect.objectContaining({ call_id: null }))
  })

  it('turno en 38 de 40: dos peticiones de 2 con la misma clave -> la segunda ok:true existente:true, no sin_aforo', async () => {
    const db = crearBase({ reservas: CENA_38 })
    const d = deps(db)
    const a = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    expect(a.body).toMatchObject({ ok: true })
    const b = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    expect(b.body).toEqual({ ok: true, reserva_id: a.body.reserva_id, existente: true })
    expect(db.filas.filter((r) => r.estado === 'confirmada')).toHaveLength(5)
  })

  it('misma clave y otra hora -> ya_guardada con el reserva_id de la primera', async () => {
    const db = crearBase()
    const d = deps(db)
    const a = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    const b = await pedir(panelReservar, { ...PIDE, hora: '22:00', clave: CLAVE_1 }, d)
    expect(b.body).toEqual({ ok: false, motivo: 'ya_guardada', reserva_id: a.body.reserva_id })
    expect(db.filas).toHaveLength(1)
  })

  it('misma clave, otra hora y turno lleno -> ya_guardada (no sin_aforo)', async () => {
    const db = crearBase({ reservas: CENA_38 })
    const d = deps(db)
    const a = await pedir(panelReservar, { ...PIDE, clave: CLAVE_1 }, d)
    const b = await pedir(panelReservar, { ...PIDE, hora: '22:00', clave: CLAVE_1 }, d)
    expect(b.body).toEqual({ ok: false, motivo: 'ya_guardada', reserva_id: a.body.reserva_id })
  })

  it('con forzar y la misma clave -> la segunda existente:true', async () => {
    const db = crearBase({ reservas: CENA_38 })
    const d = deps(db)
    const a = await pedir(panelReservar, { ...PIDE, comensales: 6, forzar: true, clave: CLAVE_1 }, d)
    expect(a.body).toMatchObject({ ok: true })
    const b = await pedir(panelReservar, { ...PIDE, comensales: 6, forzar: true, clave: CLAVE_1 }, d)
    expect(b.body).toEqual({ ok: true, reserva_id: a.body.reserva_id, existente: true })
  })

  it('clave mal formada -> 400 clave_no_valida, sin tocar la base', async () => {
    for (const clave of ['abc', 123, '', true]) {
      const db = crearBase()
      const r = await pedir(panelReservar, { ...PIDE, clave }, deps(db))
      expect(r.status).toBe(400)
      expect(r.body).toEqual({ ok: false, error: 'clave_no_valida' })
      expect(db.reservar).not.toHaveBeenCalled()
    }
  })

  it('turno lleno y la consulta de la llamada falla -> error, nunca ok:true ni un sin_aforo inventado', async () => {
    const db = crearBase({ reservas: CENA_38 })
    db.reservaDeLlamada.mockRejectedValue(new Error('caida'))
    const r = await pedir(panelReservar, { ...PIDE, comensales: 4, clave: CLAVE_1 }, deps(db))
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
  })

  it('turno lleno, clave nueva -> sin_aforo como siempre', async () => {
    const db = crearBase({ reservas: CENA_38 })
    const r = await pedir(panelReservar, { ...PIDE, comensales: 4, clave: CLAVE_1 }, deps(db))
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/reserva-datos', () => {
  it('nota nueva sobre una reserva de ayer -> ok:true y la nota queda sustituida', async () => {
    const db = crearBase({ reservas: [{ fecha: AYER, hora: '14:00', comensales: 2, nombre: 'Lucía Martín', telefono: '600000021', notas: 'Vieja' }] })
    const id = db.filas[0].id
    const r = await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: id, notas: 'Cumpleaños' }, deps(db))
    expect(r.body).toEqual({ ok: true })
    expect(db.filas[0].notas).toBe('Cumpleaños')
    expect(db.datosReserva).toHaveBeenCalledWith(LA.id, id, { notas: 'Cumpleaños' })
  })

  it('nota vacía -> se borra (null); nombre y teléfono se sustituyen normalizados', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '14:00', comensales: 2, nombre: 'Lucía', telefono: '600000021', notas: 'Vieja' }] })
    const id = db.filas[0].id
    const r = await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: id, notas: '  ', nombre: ' José Pérez ', telefono: '+34 600 000 030' }, deps(db))
    expect(r.body).toEqual({ ok: true })
    expect(db.datosReserva).toHaveBeenCalledWith(LA.id, id, { notas: null, nombre: 'José Pérez', telefono: '600000030' })
  })

  it('nombre vacío -> falta_nombre; teléfono imposible -> telefono_no_valido; sin la base', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: RID, nombre: '' }, d)).body).toEqual({ ok: false, motivo: 'falta_nombre' })
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: RID, telefono: '12' }, d)).body).toEqual({ ok: false, motivo: 'telefono_no_valido' })
    expect(db.datosReserva).not.toHaveBeenCalled()
  })

  it('quitar el teléfono a una reserva del agente -> telefono_obligatorio; a una del personal -> ok', async () => {
    const db = crearBase({
      reservas: [
        { fecha: DOMINGO, hora: '14:00', comensales: 2, nombre: 'Uno', telefono: '600000001', origen: 'agente' },
        { fecha: DOMINGO, hora: '14:30', comensales: 2, nombre: 'Dos', telefono: '600000002', origen: 'personal' },
      ],
    })
    const d = deps(db)
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: db.filas[0].id, telefono: '' }, d)).body).toEqual({ ok: false, motivo: 'telefono_obligatorio' })
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: db.filas[1].id, telefono: null }, d)).body).toEqual({ ok: true })
    expect(db.filas[1].telefono).toBeNull()
  })

  it('reserva de otro local -> no_encontrada', async () => {
    const db = crearBase({ reservas: [{ local_id: LB.id, fecha: DOMINGO, hora: '14:00', comensales: 2, nombre: 'Otro', telefono: '600000009' }] })
    const r = await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: db.filas[0].id, notas: 'x' }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'no_encontrada' })
    expect(db.filas[0].notas).toBeNull()
  })

  it('sin nada que cambiar -> datos_invalidos; reserva_id mal formado -> 400', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: RID }, d)).body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect((await pedir(panelReservaDatos, { local_id: LA.id, reserva_id: 'x', notas: 'a' }, d)).status).toBe(400)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/reactivar', () => {
  it('cancelar y reactivar -> la reserva vuelve con el mismo id y origen', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 4, nombre: 'Uno', telefono: '600000001', origen: 'agente' }] })
    const d = deps(db)
    const id = db.filas[0].id
    expect((await pedir(panelCancelar, { local_id: LA.id, reserva_id: id }, d)).body).toMatchObject({ ok: true })
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: id }, d)
    expect(r.body).toEqual({ ok: true, reserva_id: id })
    expect(db.filas).toHaveLength(1)
    expect(db.filas[0]).toMatchObject({ id, estado: 'confirmada', origen: 'agente' })
    expect(db.reactivar).toHaveBeenCalledWith(expect.objectContaining({ local_id: LA.id, reserva_id: id, aforo: 40, desde: '20:30', hasta: '23:30' }))
  })

  it('turno lleno -> sin_aforo con ocupados y aforo; con forzar -> ok:true', async () => {
    const db = crearBase({ reservas: [...CENA_38, { fecha: DOMINGO, hora: '21:00', comensales: 4, nombre: 'Cinco', telefono: '600000005', estado: 'cancelada' }] })
    const d = deps(db)
    const id = db.filas[4].id
    const sin = await pedir(panelReactivar, { local_id: LA.id, reserva_id: id }, d)
    expect(sin.body).toMatchObject({ ok: false, motivo: 'sin_aforo', ocupados: 38, aforo: 40 })
    expect(db.filas[4].estado).toBe('cancelada')
    const con = await pedir(panelReactivar, { local_id: LA.id, reserva_id: id, forzar: true }, d)
    expect(con.body).toEqual({ ok: true, reserva_id: id })
    expect(db.reactivar).toHaveBeenLastCalledWith(expect.objectContaining({ forzar: true }))
  })

  it('turno bloqueado -> sin_aforo con bloqueado:true', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    db.bloqueosGuardados.push({ local_id: LA.id, fecha: DOMINGO, desde: '20:30:00', hasta: '23:30:00' })
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, deps(db))
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true, aforo: 40 })
    expect(db.reactivar).not.toHaveBeenCalled()
  })

  it('hora pasada -> pasado, ni con forzar', async () => {
    const db = crearBase({ reservas: [{ fecha: AYER, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id, forzar: true }, deps(db))
    expect(r.body).toMatchObject({ ok: false, motivo: 'pasado' })
    expect(db.reactivar).not.toHaveBeenCalled()
  })

  it('hoy, la hora ya pasó pero el turno sigue -> se deshace la cancelación (también con antelación mínima)', async () => {
    // Sábado 13:00 cancelada por error; a las 13:05 de Madrid se deshace. Antelación de 60 min: no aplica.
    const db = crearBase({ reservas: [{ fecha: SABADO, hora: '13:00', comensales: 4, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? { ...LA, antelacion_min_minutos: 60 } : null))
    const d = { ...deps(db), ahora: () => new Date('2026-12-12T12:05:00Z') }
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, d)
    expect(r.body).toEqual({ ok: true, reserva_id: db.filas[0].id })
    expect(db.filas[0].estado).toBe('confirmada')
    expect(db.reactivar).toHaveBeenCalledWith(expect.objectContaining({ aforo: 40, desde: '13:00', hasta: '16:00', forzar: false }))
  })

  it('hoy, turno en curso pero lleno -> sin_aforo; con forzar -> ok (las reglas siguen)', async () => {
    const llena = [10, 10, 10, 8].map((c, i) => ({ fecha: SABADO, hora: '14:00', comensales: c, nombre: `N${i}`, telefono: `60000001${i}` }))
    const db = crearBase({ reservas: [...llena, { fecha: SABADO, hora: '13:00', comensales: 4, nombre: 'Cinco', telefono: '600000005', estado: 'cancelada' }] })
    const d = { ...deps(db), ahora: () => new Date('2026-12-12T12:05:00Z') }
    const id = db.filas[4].id
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: id }, d)).body).toMatchObject({ ok: false, motivo: 'sin_aforo', ocupados: 38, aforo: 40 })
    expect(db.reactivar).not.toHaveBeenCalled()
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: id, forzar: true }, d)).body).toEqual({ ok: true, reserva_id: id })
  })

  it('hoy, el turno ya terminó -> pasado, ni con forzar', async () => {
    const db = crearBase({ reservas: [{ fecha: SABADO, hora: '13:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    const d = { ...deps(db), ahora: () => new Date('2026-12-12T15:00:00Z') } // 16:00 de Madrid: la comida acabó
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id, forzar: true }, d)).body).toEqual({ ok: false, motivo: 'pasado' })
    expect(db.reactivar).not.toHaveBeenCalled()
  })

  it('día cerrado -> cerrado; fuera de turno -> fuera_de_horario', async () => {
    const db = crearBase({
      reservas: [
        { fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' },
        { fecha: DOMINGO, hora: '18:00', comensales: 2, nombre: 'Dos', telefono: '600000002', estado: 'cancelada' },
      ],
    })
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? { ...LA, dias_cerrados: [DOMINGO] } : null))
    const d = deps(db)
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, d)).body).toMatchObject({ ok: false, motivo: 'cerrado' })
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? LA : null))
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[1].id, forzar: true }, d)).body).toMatchObject({ ok: false, motivo: 'fuera_de_horario' })
  })

  it('reserva cambiada por otra -> cambiada; de otro local -> no_encontrada', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    db.filas.push({ ...db.filas[0], id: nuevoId(), estado: 'confirmada', hora: '22:00', sustituye_a: db.filas[0].id })
    db.filas.push({ ...db.filas[0], id: nuevoId(), local_id: LB.id, sustituye_a: null })
    const d = deps(db)
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, d)).body).toEqual({ ok: false, motivo: 'cambiada' })
    expect((await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[2].id }, d)).body).toEqual({ ok: false, motivo: 'no_encontrada' })
  })

  it('ya confirmada (doble toque) -> ok:true sin escribir', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001' }] })
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, deps(db))
    expect(r.body).toEqual({ ok: true, reserva_id: db.filas[0].id })
  })

  it('la base contesta algo raro al reactivar -> error con puede_haberse_guardado', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 2, nombre: 'Uno', telefono: '600000001', estado: 'cancelada' }] })
    db.reactivar.mockResolvedValue(null)
    const r = await pedir(panelReactivar, { local_id: LA.id, reserva_id: db.filas[0].id }, deps(db))
    expect(r.body).toMatchObject({ ok: false, motivo: 'error', puede_haberse_guardado: true })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/pendiente-atendido', () => {
  it('valor:true y luego false -> atendido_en vuelve a nulo', async () => {
    const db = crearBase({ pendientes: [{ id: PEND_1, tipo: 'recado', texto: 'Llamar a Javier' }] })
    const d = deps(db)
    expect((await pedir(panelPendienteAtendido, { local_id: LA.id, pendiente_id: PEND_1, valor: true }, d)).body).toEqual({ ok: true })
    expect(db.pend[0].atendido_en).toBe(AHORA.toISOString())
    expect(db.pend[0].atendido_por).toBe(USUARIO)
    expect((await pedir(panelPendienteAtendido, { local_id: LA.id, pendiente_id: PEND_1, valor: false }, d)).body).toEqual({ ok: true })
    expect(db.pend[0].atendido_en).toBeNull()
    expect(db.pend[0].atendido_por).toBeNull()
  })

  it('de otro local o que no existe -> no_encontrada', async () => {
    const db = crearBase({ pendientes: [{ id: PEND_1, local_id: LB.id, tipo: 'recado', texto: 'x' }] })
    const r = await pedir(panelPendienteAtendido, { local_id: LA.id, pendiente_id: PEND_1, valor: true }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'no_encontrada' })
    expect(db.pend[0].atendido_en).toBeNull()
  })

  it('pendiente_id o valor mal formados -> 400', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelPendienteAtendido, { local_id: LA.id, pendiente_id: 'x', valor: true }, d)).status).toBe(400)
    expect((await pedir(panelPendienteAtendido, { local_id: LA.id, pendiente_id: PEND_1, valor: 'si' }, d)).status).toBe(400)
    expect(db.pendienteAtendido).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/contacto-nota', () => {
  it('guarda la nota con el teléfono normalizado; vacía -> se borra', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '+34 600 000 021', nota: ' Siempre terraza ' }, d)).body).toEqual({ ok: true })
    expect(db.notaContacto).toHaveBeenLastCalledWith(LA.id, '600000021', 'Siempre terraza', USUARIO, AHORA.toISOString())
    expect(db.notas.get(`${LA.id}|600000021`)).toBe('Siempre terraza')
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021', nota: '' }, d)).body).toEqual({ ok: true })
    expect(db.notas.size).toBe(0)
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021', nota: null }, d)).body).toEqual({ ok: true })
  })

  it('sin el campo nota -> datos_invalidos y la nota que había sigue (solo se borra con nota vacía o null)', async () => {
    const db = crearBase()
    const d = deps(db)
    db.notas.set(`${LA.id}|600000021`, 'Alérgico al marisco')
    const r = await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021' }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect(db.notaContacto).not.toHaveBeenCalled()
    expect(db.notas.get(`${LA.id}|600000021`)).toBe('Alérgico al marisco')
  })

  it('teléfono imposible -> telefono_no_valido; más de 500 -> datos_invalidos; sin la base', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '12', nota: 'x' }, d)).body).toEqual({ ok: false, motivo: 'telefono_no_valido' })
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021', nota: 'a'.repeat(501) }, d)).body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021', nota: 5 }, d)).body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect(db.notaContacto).not.toHaveBeenCalled()
    expect((await pedir(panelContactoNota, { local_id: LA.id, telefono: '600000021', nota: 'a'.repeat(500) }, d)).body).toEqual({ ok: true })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/bloquear-turno', () => {
  it('desde 20:00 un día cuyo turno empieza a las 20:30 -> datos_invalidos', async () => {
    const db = crearBase()
    const r = await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:00', valor: true }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect(db.bloquearTurno).not.toHaveBeenCalled()
  })

  it('bloquear dos veces -> ok:true las dos, con las reservas que ya hay en el turno; desbloquear uno que no existe -> ok', async () => {
    const db = crearBase({ reservas: CENA_38 })
    const d = deps(db)
    const a = await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30', valor: true }, d)
    expect(a.body).toEqual({ ok: true, reservas_en_turno: 4 })
    const b = await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30:00', valor: true }, d)
    expect(b.body).toEqual({ ok: true, reservas_en_turno: 4 })
    expect(db.bloqueosGuardados).toHaveLength(1)
    expect(db.bloquearTurno).toHaveBeenCalledWith({ local_id: LA.id, fecha: DOMINGO, desde: '20:30', hasta: '23:30', valor: true, usuario_id: USUARIO })
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30', valor: false }, d)).body).toMatchObject({ ok: true })
    expect(db.bloqueosGuardados).toHaveLength(0)
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '13:00', valor: false }, d)).body).toEqual({ ok: true, reservas_en_turno: 0 })
  })

  it('la cena se bloqueó a las 20:30 y luego se adelantó a las 20:00: desbloquear la quita de verdad', async () => {
    const db = crearBase()
    db.bloqueosGuardados.push({ local_id: LA.id, fecha: DOMINGO, desde: '20:30:00', hasta: '23:30:00' })
    db.bloqueosGuardados.push({ local_id: LA.id, fecha: DOMINGO, desde: '13:00:00', hasta: '16:00:00' })
    const adelantada = [TURNOS[0], { ...TURNOS[1], desde: '20:00' }]
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? { ...LA, turnos: adelantada } : null))
    const d = deps(db)
    const r = await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:00', valor: false }, d)
    expect(r.body).toMatchObject({ ok: true })
    expect(db.bloquearTurno).toHaveBeenCalledWith(expect.objectContaining({ desde: '20:00', hasta: '23:30', valor: false }))
    // La comida sigue bloqueada; la cena ya no: el agente vuelve a dar mesa.
    expect(db.bloqueosGuardados).toEqual([{ local_id: LA.id, fecha: DOMINGO, desde: '13:00:00', hasta: '16:00:00' }])
    expect((await pedir(panelReservar, PIDE, d)).body).toMatchObject({ ok: true })
  })

  it('un turno ya terminado -> pasado; el turno en curso sí se bloquea', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: AYER, desde: '20:30', valor: true }, d)).body).toEqual({ ok: false, motivo: 'pasado' })
    // Sábado a las 14:00 de Madrid: la comida está en curso.
    const enCurso = { ...deps(db), ahora: () => new Date('2026-12-12T13:00:00Z') }
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: SABADO, desde: '13:00', valor: true }, enCurso)).body).toMatchObject({ ok: true })
  })

  it('fecha o valor mal formados -> datos_invalidos / 400; día cerrado -> datos_invalidos', async () => {
    const db = crearBase()
    const d = deps(db)
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: 'mañana', desde: '20:30', valor: true }, d)).body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30', valor: 1 }, d)).status).toBe(400)
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? { ...LA, dias_cerrados: [DOMINGO] } : null))
    expect((await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30', valor: true }, d)).body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect(db.bloquearTurno).not.toHaveBeenCalled()
  })

  it('bloquear deja al agente sin la cena (la ve /panel/reservar sin forzar)', async () => {
    const db = crearBase()
    const d = deps(db)
    await pedir(panelBloquearTurno, { local_id: LA.id, fecha: DOMINGO, desde: '20:30', valor: true }, d)
    const r = await pedir(panelReservar, PIDE, d)
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db.js: métodos nuevos (escritura por id con el local en la misma petición)', () => {
  const URL_BASE = 'https://ejemplo.supabase.co'
  function fetchFalso(respuestas) {
    const pedidas = []
    const fn = vi.fn(async (url, init) => {
      pedidas.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined, prefer: init.headers.Prefer })
      const r = respuestas.shift() ?? { status: 200, cuerpo: [] }
      return new Response(r.status === 204 ? null : JSON.stringify(r.cuerpo), { status: r.status })
    })
    fn.pedidas = pedidas
    return fn
  }
  const db = (f) => crearDb({ url: URL_BASE, clave: 'sb_secret_falsa', fetch: f })

  it('pendienteAtendido: PATCH con id y local_id; sin filas -> no_encontrada', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: [{ id: PEND_1 }] }, { status: 200, cuerpo: [] }])
    expect(await db(f).pendienteAtendido(LA.id, PEND_1, true, USUARIO, AHORA.toISOString())).toEqual({ ok: true })
    expect(f.pedidas[0].method).toBe('PATCH')
    expect(f.pedidas[0].url).toContain(`tobook_pendientes?id=eq.${PEND_1}&local_id=eq.${LA.id}`)
    expect(f.pedidas[0].body).toEqual({ atendido_en: AHORA.toISOString(), atendido_por: USUARIO })
    expect(await db(f).pendienteAtendido(LA.id, PEND_1, false, USUARIO, AHORA.toISOString())).toEqual({ ok: false, motivo: 'no_encontrada' })
    expect(f.pedidas[1].body).toEqual({ atendido_en: null, atendido_por: null })
  })

  it('datosReserva: PATCH con id, local_id y no cancelada; quitar teléfono solo en las del personal', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: [{ id: RID }] }, { status: 200, cuerpo: [] }, { status: 200, cuerpo: [{ estado: 'confirmada', origen: 'agente' }] }])
    expect(await db(f).datosReserva(LA.id, RID, { notas: 'Trona' })).toEqual({ ok: true })
    expect(f.pedidas[0].url).toContain(`tobook_reservas?id=eq.${RID}&local_id=eq.${LA.id}&estado=neq.cancelada`)
    expect(f.pedidas[0].body).toEqual({ notas: 'Trona' })
    expect(await db(f).datosReserva(LA.id, RID, { telefono: null })).toEqual({ ok: false, motivo: 'telefono_obligatorio' })
    expect(f.pedidas[1].url).toContain('origen=eq.personal')
  })

  it('reactivar llama a tobook_reactivar con la firma del plan', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: { ok: true, reserva_id: RID } }])
    expect(await db(f).reactivar({ local_id: LA.id, reserva_id: RID, aforo: 40, desde: '20:30', hasta: '23:30', forzar: false }))
      .toEqual({ ok: true, reserva_id: RID })
    expect(f.pedidas[0].url).toBe(`${URL_BASE}/rest/v1/rpc/tobook_reactivar`)
    expect(f.pedidas[0].body).toEqual({ p_local: LA.id, p_reserva: RID, p_aforo: 40, p_desde: '20:30', p_hasta: '23:30', p_forzar: false })
  })

  it('notaContacto: upsert por (local_id, telefono); null -> DELETE filtrado por local y teléfono', async () => {
    const f = fetchFalso([{ status: 201, cuerpo: null }, { status: 204 }])
    await db(f).notaContacto(LA.id, '+442079460958', 'Habla inglés', USUARIO, AHORA.toISOString())
    expect(f.pedidas[0].url).toContain('tobook_contactos_notas?on_conflict=local_id,telefono')
    expect(f.pedidas[0].prefer).toContain('resolution=merge-duplicates')
    expect(f.pedidas[0].body).toMatchObject({ local_id: LA.id, telefono: '+442079460958', nota: 'Habla inglés', actualizado_por: USUARIO })
    await db(f).notaContacto(LA.id, '+442079460958', null, USUARIO, AHORA.toISOString())
    expect(f.pedidas[1].method).toBe('DELETE')
    expect(f.pedidas[1].url).toContain(`local_id=eq.${LA.id}&telefono=eq.%2B442079460958`)
  })

  it('bloquearTurno: insert ignorando duplicados; quitar -> DELETE de los bloqueos de ese día que se solapan con el turno', async () => {
    const f = fetchFalso([{ status: 201, cuerpo: null }, { status: 204 }])
    await db(f).bloquearTurno({ local_id: LA.id, fecha: DOMINGO, desde: '20:30', hasta: '23:30', valor: true, usuario_id: USUARIO })
    expect(f.pedidas[0].url).toContain('tobook_bloqueos?on_conflict=local_id,fecha,desde')
    expect(f.pedidas[0].prefer).toContain('resolution=ignore-duplicates')
    expect(f.pedidas[0].body).toEqual({ local_id: LA.id, fecha: DOMINGO, desde: '20:30', hasta: '23:30', creado_por: USUARIO })
    await db(f).bloquearTurno({ local_id: LA.id, fecha: DOMINGO, desde: '20:30', hasta: '23:30', valor: false, usuario_id: USUARIO })
    expect(f.pedidas[1].method).toBe('DELETE')
    expect(f.pedidas[1].url).toContain(`tobook_bloqueos?local_id=eq.${LA.id}&fecha=eq.${DOMINGO}&desde=lt.23:30&hasta=gt.20:30`)
    expect(f.pedidas[1].url).not.toContain('desde=eq.')
  })

  it('reservasEnTurno y reservaPorId leen solo del local', async () => {
    const f = fetchFalso([
      { status: 200, cuerpo: [{ id: 'a' }, { id: 'b' }] },
      { status: 200, cuerpo: [{ id: RID, fecha: DOMINGO, hora: '21:00:00', comensales: 2, estado: 'cancelada', origen: 'agente' }] },
      { status: 200, cuerpo: [{ id: 'nueva' }] },
    ])
    expect(await db(f).reservasEnTurno(LA.id, DOMINGO, '20:30', '23:30')).toBe(2)
    expect(f.pedidas[0].url).toContain(`local_id=eq.${LA.id}&fecha=eq.${DOMINGO}&estado=eq.confirmada&hora=gte.20:30&hora=lt.23:30`)
    expect(await db(f).reservaPorId(LA.id, RID)).toMatchObject({ id: RID, estado: 'cancelada', sustituida: true })
    expect(f.pedidas[1].url).toContain(`id=eq.${RID}&local_id=eq.${LA.id}`)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('por HTTP: las rutas nuevas están en RUTAS_PANEL', () => {
  let servidor
  let base
  beforeAll(async () => {
    servidor = crearServidor(deps())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    base = `http://127.0.0.1:${servidor.address().port}`
  })
  afterAll(() => new Promise((ok) => servidor.close(ok)))

  for (const ruta of ['/panel/reserva-datos', '/panel/reactivar', '/panel/pendiente-atendido', '/panel/contacto-nota', '/panel/bloquear-turno']) {
    it(`${ruta}: sin token -> 401; con token y local ajeno -> 403`, async () => {
      const sin = await fetch(`${base}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      expect(sin.status).toBe(401)
      const ajeno = await fetch(`${base}${ruta}`, { method: 'POST', headers: conToken(), body: JSON.stringify({ local_id: LB.id }) })
      expect(ajeno.status).toBe(403)
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// Revisión adversaria 3a: un reintento con la misma clave que llega justo después del borde
// (antelación mínima o la hora misma) no puede contestar un «no» si la reserva ya entró.
describe('/panel/reservar: reintento con la misma clave pasado el borde', () => {
  const COMIDA = { local_id: LA.id, fecha: SABADO, hora: '13:00', comensales: 2, nombre: 'Lucía Martín', telefono: '600000021', clave: CLAVE_1 }
  const conLocal = (db, cambios) => {
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === LA.id ? { ...LA, ...cambios } : null))
    return db
  }
  const a = (iso) => ({ ...deps(), ahora: () => new Date(iso) })

  it('antelación de 60 min: guardada a las 11:59:58 y reintento a las 12:00:03 -> ok:true existente:true', async () => {
    const db = conLocal(crearBase(), { antelacion_min_minutos: 60 })
    const p = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T10:59:58Z'), db })
    expect(p.body).toMatchObject({ ok: true })
    const r = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T11:00:03Z'), db })
    expect(r.body).toEqual({ ok: true, reserva_id: p.body.reserva_id, existente: true })
    expect(db.filas.filter((x) => x.estado === 'confirmada')).toHaveLength(1)
  })

  it('la hora ya pasó en el reintento -> ok:true existente:true, también con forzar', async () => {
    const db = crearBase()
    const p = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T11:59:30Z'), db })
    expect(p.body).toMatchObject({ ok: true })
    const r = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T12:01:00Z'), db })
    expect(r.body).toEqual({ ok: true, reserva_id: p.body.reserva_id, existente: true })
    const f = await pedir(panelReservar, { ...COMIDA, forzar: true }, { ...a('2026-12-12T12:01:00Z'), db })
    expect(f.body).toEqual({ ok: true, reserva_id: p.body.reserva_id, existente: true })
  })

  it('la hora ya pasó y la clave es nueva -> pasado, como siempre', async () => {
    const db = crearBase()
    const r = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T12:01:00Z'), db })
    expect(r.body).toMatchObject({ ok: false, motivo: 'pasado' })
    const f = await pedir(panelReservar, { ...COMIDA, forzar: true }, { ...a('2026-12-12T12:01:00Z'), db })
    expect(f.body).toMatchObject({ ok: false, motivo: 'pasado' })
  })

  it('la hora ya pasó y la consulta de la clave falla -> error, nunca un «pasado» que puede ser mentira', async () => {
    const db = crearBase()
    db.reservaDeLlamada.mockRejectedValue(new Error('caida'))
    const r = await pedir(panelReservar, COMIDA, { ...a('2026-12-12T12:01:00Z'), db })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
  })
})
