// Pieza 3, tarea 2: el turno bloqueado lo obedece el agente.
//
// Contrato que fijan estas pruebas (pruebas primero; el código va detrás):
//   - db.bloqueos(local_id, desde, hasta) -> [{ fecha, desde, hasta }] de tobook_bloqueos entre
//     dos fechas ISO (incluidas). Cualquier fallo o respuesta que no sea una lista -> rechaza.
//   - comprobarHueco(local, ocupados, pedido, ahora, bloqueos = []): si el turno del pedido está
//     bloqueado ese día -> { cabe:false, motivo:'sin_aforo', bloqueado:true, turno }. El motivo es
//     sin_aforo a propósito: el agente ya sabe decir «está completo» y ofrecer otra hora. Se mira
//     después de grupo_grande y poca_antelacion, justo antes del aforo. Lista de bloqueos ilegible
//     -> motivo 'error' (nunca cabe).
//   - calcularAlternativas(..., max, bloqueos = []) nunca ofrece un turno bloqueado.
//   - evaluar lee ocupación y bloqueos a la vez (mismo rango de días) y devuelve también `bloqueos`.
//   - /retell/cambiar lee los bloqueos antes de su comprobarHueco. Añadir una nota a la misma
//     reserva sin moverla sigue permitido.
//   - /panel/disponibilidad añade bloqueado:true. /panel/reservar y /panel/cambiar sin forzar a un
//     turno bloqueado -> sin_aforo (bloqueado:true); con forzar lo saltan.
//   - Base sin método `bloqueos` = sin bloqueos. Con el método y fallando -> motivo 'error'.
//
// Datos inventados: La Demo, Casa Lola, 600 000 0xx.

import { describe, it, expect, vi } from 'vitest'
import { createHmac } from 'node:crypto'

import { comprobarHueco, calcularAlternativas } from '../servidor/lib/aforo.js'
import { evaluar } from '../servidor/lib/comun.js'
import { crearDb } from '../servidor/lib/db.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { cambiar } from '../servidor/rutas/cambiar.js'
import { panelDisponibilidad, panelReservar, panelCambiar } from '../servidor/rutas/panel.js'

const CLAVE = 'key_retell_bloqueos'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const SABADO = '2026-12-12'
const DOMINGO = '2026-12-13'
const NUMERO_LOCAL = '+34960000077'
const MOVIL = '+34600000011'

const TURNOS = [
  { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
const LOCAL = Object.freeze({
  id: '77777777-7777-4777-8777-777777777777',
  cuenta_id: 'c7777777-7777-4777-8777-777777777777',
  nombre: 'Casa Lola',
  nombre_hablado: 'Casa Lola',
  estado: 'activo',
  retell_agent_id: 'agent_casa_lola',
  telefono_aviso: '+34600000099',
  email_aviso: 'avisos@casalola.example',
  turnos: TURNOS,
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
  extras_lista: [],
  como_llegar: null,
  direccion: 'Calle Inventada 1',
})
const COMIDA = { desde: '13:00', hasta: '16:00', aforo: 40 }
const CENA = { desde: '20:00', hasta: '23:30', aforo: 40 }
// Como los devuelve PostgREST (columnas time con segundos).
const CENA_SABADO_BLOQUEADA = { fecha: SABADO, desde: '20:00:00', hasta: '23:30:00' }
const CENA_DOMINGO_BLOQUEADA = { fecha: DOMINGO, desde: '20:00:00', hasta: '23:30:00' }

const USUARIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.firmaBloqueos'

let n = 0
const nuevoId = () => `8${String(++n).padStart(7, '0')}-0000-4000-8000-000000000000`
const nuevoCallId = () => `call_bloq_${Date.now()}_${++n}`

// Base simulada: la semántica de tobook_reservar / tobook_cambiar / tobook_ocupacion de las pruebas
// de siempre, y tobook_bloqueos. `bloqueos: null` = base sin el método (como las simuladas viejas).
function crearBase({ bloqueos = [], reservas = [] } = {}) {
  const filas = reservas.map((r) => ({ id: nuevoId(), local_id: LOCAL.id, estado: 'confirmada', ...r }))
  const confirmadas = () => filas.filter((r) => r.estado === 'confirmada')
  const enTurno = (fecha, desde, hasta, sin = null) =>
    confirmadas()
      .filter((r) => r !== sin && r.fecha === fecha && r.hora >= desde && r.hora < hasta)
      .reduce((s, r) => s + r.comensales, 0)
  const db = {
    filas,
    usuarioDeToken: vi.fn(async (t) => (t === TOKEN ? { id: USUARIO } : null)),
    accesosDeUsuario: vi.fn(async (u) => (u === USUARIO ? [{ local_id: LOCAL.id, papel: 'encargado' }] : [])),
    obtenerLocalPorId: vi.fn(async (id) => (id === LOCAL.id ? LOCAL : null)),
    obtenerLocalPorNumero: vi.fn(async (num) => (num === NUMERO_LOCAL ? LOCAL : null)),
    ocupacion: vi.fn(async (_l, desde, hasta) => {
      const m = new Map()
      for (const r of confirmadas()) {
        if (r.fecha < desde || r.fecha > hasta) continue
        m.set(`${r.fecha}|${r.hora}`, (m.get(`${r.fecha}|${r.hora}`) ?? 0) + r.comensales)
      }
      return [...m].map(([k, c]) => ({ fecha: k.split('|')[0], hora: `${k.split('|')[1]}:00`, comensales: c }))
    }),
    reservaDeLlamada: vi.fn(async () => null),
    reservar: vi.fn(async (p) => {
      if (!p.forzar && enTurno(p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const fila = { id: nuevoId(), ...p, estado: 'confirmada' }
      filas.push(fila)
      return { ok: true, reserva_id: fila.id, existente: false }
    }),
    cambiar: vi.fn(async (p) => {
      const vieja = p.reserva_id
        ? confirmadas().find((r) => r.id === p.reserva_id)
        : confirmadas().find(
          (r) => r.fecha === p.fecha_original && (p.hora_original == null || r.hora === p.hora_original) &&
              ((p.telefono && r.telefono === p.telefono) || (p.call_id && r.call_id === p.call_id))
        )
      if (!vieja) return { ok: false, motivo: 'no_encontrada' }
      const anterior = { id: vieja.id, fecha: vieja.fecha, hora: vieja.hora, comensales: vieja.comensales }
      const misma = vieja.fecha === p.fecha && vieja.hora === p.hora && vieja.comensales === p.comensales
      if (p.solo_sin_cambios && !misma) return { ok: false, motivo: 'requiere_reglas' }
      if (misma) {
        if (p.notas) vieja.notas = p.notas
        return { ok: true, reserva_id: vieja.id, sin_cambios: true, notas_actualizadas: Boolean(p.notas), anterior }
      }
      if (!p.forzar && enTurno(p.fecha, p.desde, p.hasta, vieja) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo', anterior }
      vieja.estado = 'cancelada'
      const nueva = { ...vieja, id: nuevoId(), fecha: p.fecha, hora: p.hora, comensales: p.comensales, estado: 'confirmada', sustituye_a: vieja.id }
      filas.push(nueva)
      return { ok: true, reserva_id: nueva.id, existente: false, anterior }
    }),
  }
  if (bloqueos !== null) {
    db.bloqueos = vi.fn(async (_l, desde, hasta) => bloqueos.filter((b) => b.fecha >= desde && b.fecha <= hasta))
  }
  return db
}

function deps(db = crearBase()) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
}

const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
function agente(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: LOCAL.retell_agent_id, to_number: NUMERO_LOCAL, from_number: MOVIL, ...call },
  })
  return { rawBody, headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(rawBody) } }
}
const panel = (cuerpo) => ({
  rawBody: JSON.stringify({ local_id: LOCAL.id, ...cuerpo }),
  headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
})
const enCena = (a, fecha) => a.fecha === fecha && a.hora >= '20:00'

// ═════════════════════════════════════════════════════════════════════════════════
describe('comprobarHueco y calcularAlternativas con bloqueos', () => {
  const cena21 = { fecha: SABADO, hora: '21:00', comensales: 2 }

  it('cena bloqueada → sin_aforo con bloqueado:true y el turno', () => {
    const r = comprobarHueco(LOCAL, 0, cena21, AHORA, [CENA_SABADO_BLOQUEADA])
    expect(r).toEqual({ cabe: false, motivo: 'sin_aforo', bloqueado: true, turno: CENA })
  })

  it('la comida del mismo día sin bloquear → cabe', () => {
    const r = comprobarHueco(LOCAL, 0, { fecha: SABADO, hora: '14:00', comensales: 2 }, AHORA, [CENA_SABADO_BLOQUEADA])
    expect(r).toEqual({ cabe: true, turno: COMIDA })
  })

  it('un bloqueo de otro día no afecta', () => {
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, [CENA_DOMINGO_BLOQUEADA]).cabe).toBe(true)
  })

  it('el bloqueo se mira después de grupo_grande y poca_antelacion', () => {
    const b = [{ fecha: SABADO, desde: '13:00', hasta: '16:00' }]
    expect(comprobarHueco(LOCAL, 0, { fecha: SABADO, hora: '14:00', comensales: 11 }, AHORA, b).motivo).toBe('grupo_grande')
    const casiYa = new Date('2026-12-12T12:30:00Z') // 13:30 en Madrid: 14:00 está a 30 min
    expect(comprobarHueco(LOCAL, 0, { fecha: SABADO, hora: '14:00', comensales: 2 }, casiYa, b).motivo).toBe('poca_antelacion')
    expect(comprobarHueco(LOCAL, 0, { fecha: SABADO, hora: '14:00', comensales: 2 }, AHORA, b).bloqueado).toBe(true)
  })

  it('cerrado, fuera de horario y pasado siguen mandando sobre el bloqueo', () => {
    const b = [CENA_SABADO_BLOQUEADA]
    expect(comprobarHueco(LOCAL, 0, { fecha: SABADO, hora: '18:00', comensales: 2 }, AHORA, b).motivo).toBe('fuera_de_horario')
    expect(comprobarHueco(LOCAL, 0, { fecha: '2026-12-11', hora: '21:00', comensales: 2 }, AHORA, b).motivo).toBe('pasado')
  })

  it('lista de bloqueos ilegible (no lista, fila rara del día) → error, nunca cabe', () => {
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, null).motivo).toBe('error')
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, 'cena').motivo).toBe('error')
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, [{ fecha: SABADO, desde: 'luego', hasta: '23:30' }]).motivo).toBe('error')
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, [null]).motivo).toBe('error')
  })

  it('sin bloqueos (parámetro ausente o vacío) da lo mismo que antes', () => {
    expect(comprobarHueco(LOCAL, 38, { fecha: SABADO, hora: '21:00', comensales: 4 }, AHORA)).toEqual({ cabe: false, turno: CENA, motivo: 'sin_aforo' })
    expect(comprobarHueco(LOCAL, 0, cena21, AHORA, [])).toEqual({ cabe: true, turno: CENA })
  })

  it('las alternativas nunca ofrecen la cena bloqueada', () => {
    const alts = calcularAlternativas(LOCAL, [{ fecha: SABADO, hora: '21:00', comensales: 40 }], cena21, AHORA, 2, [CENA_SABADO_BLOQUEADA])
    expect(alts.length).toBeGreaterThan(0)
    expect(alts.some((a) => enCena(a, SABADO))).toBe(false)
    // Sin el bloqueo, la misma petición sí ofrece la cena (con la cena casi vacía).
    const sinBloqueo = calcularAlternativas(LOCAL, [], cena21, AHORA, 2)
    expect(sinBloqueo.some((a) => enCena(a, SABADO))).toBe(true)
  })

  it('un día con todos sus turnos bloqueados se salta entero', () => {
    const b = [CENA_SABADO_BLOQUEADA, { fecha: SABADO, desde: '13:00', hasta: '16:00' }]
    const alts = calcularAlternativas(LOCAL, [], cena21, AHORA, 2, b)
    expect(alts.length).toBeGreaterThan(0)
    expect(alts.every((a) => a.fecha === DOMINGO)).toBe(true)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('evaluar lee ocupación y bloqueos a la vez', () => {
  it('mismo rango de días que la ocupación, y devuelve los bloqueos', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] })
    const ev = await evaluar(db, LOCAL, { fecha: SABADO, hora: '14:00', comensales: 2 }, AHORA)
    expect(ev.estado).toBe('cabe')
    expect(ev.bloqueos).toEqual([CENA_SABADO_BLOQUEADA])
    expect(db.bloqueos).toHaveBeenCalledWith(LOCAL.id, SABADO, '2026-12-19')
    expect(db.ocupacion).toHaveBeenCalledWith(LOCAL.id, SABADO, '2026-12-19')
  })

  it('turno bloqueado → no_cabe sin_aforo con bloqueado:true', async () => {
    const ev = await evaluar(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }), LOCAL, { fecha: SABADO, hora: '21:00', comensales: 2 }, AHORA)
    expect(ev.estado).toBe('no_cabe')
    expect(ev.motivo).toBe('sin_aforo')
    expect(ev.bloqueado).toBe(true)
    expect(ev.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
  })

  it('la lectura de bloqueos falla → error, nunca cabe', async () => {
    const db = crearBase()
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const ev = await evaluar(db, LOCAL, { fecha: SABADO, hora: '14:00', comensales: 2 }, AHORA)
    expect(ev.estado).toBe('error')
  })

  it('bloqueos que no son una lista → error', async () => {
    const db = crearBase()
    db.bloqueos = vi.fn(async () => ({ filas: [] }))
    expect((await evaluar(db, LOCAL, { fecha: SABADO, hora: '14:00', comensales: 2 }, AHORA)).estado).toBe('error')
  })

  it('base sin método bloqueos = sin bloqueos', async () => {
    const ev = await evaluar(crearBase({ bloqueos: null }), LOCAL, { fecha: SABADO, hora: '21:00', comensales: 2 }, AHORA)
    expect(ev.estado).toBe('cabe')
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('el agente obedece el bloqueo', () => {
  it('cena del 12-dic bloqueada, pide 2 a las 21:00 → sin_aforo y las alternativas no incluyen esa cena', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await reservar({ ...agente({ fecha_texto: '2026-12-12', hora: '21:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }), deps: d })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.length).toBeGreaterThan(0)
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
    expect(d.db.reservar).not.toHaveBeenCalled()
  })

  it('/retell/disponibilidad en la cena bloqueada → cabe:false sin_aforo', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await disponibilidad({ ...agente({ fecha_texto: '2026-12-12', hora: '21:00', comensales: 2 }), deps: d })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
  })

  it('la comida del mismo día sin bloquear → reserva', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await reservar({ ...agente({ fecha_texto: '2026-12-12', hora: '14:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(d.db.reservar).toHaveBeenCalledTimes(1)
  })

  it('tras un sin_aforo de la base, las alternativas no ofrecen la cena bloqueada de mañana', async () => {
    const db = crearBase({ bloqueos: [CENA_DOMINGO_BLOQUEADA] })
    db.reservar = vi.fn(async () => ({ ok: false, motivo: 'sin_aforo' })) // otro se llevó la comida entre medias
    const d = deps(db)
    const r = await reservar({ ...agente({ fecha_texto: '2026-12-13', hora: '14:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.length).toBeGreaterThan(0)
    expect(r.body.alternativas.some((a) => enCena(a, DOMINGO))).toBe(false)
    expect(r.body.alternativas.some((a) => a.fecha === DOMINGO)).toBe(false) // comida llena y cena bloqueada
  })

  it('la lectura de bloqueos falla → ok:false error, nunca reserva', async () => {
    const db = crearBase()
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const d = deps(db)
    const r = await reservar({ ...agente({ fecha_texto: '2026-12-12', hora: '14:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(db.reservar).not.toHaveBeenCalled()
  })

  it('base sin método bloqueos: el agente reserva como siempre', async () => {
    const d = deps(crearBase({ bloqueos: null }))
    const r = await reservar({ ...agente({ fecha_texto: '2026-12-12', hora: '21:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }), deps: d })
    expect(r.body.ok).toBe(true)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('/retell/cambiar lee los bloqueos', () => {
  const reservaComida = () => ({ fecha: SABADO, hora: '14:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000011' })

  it('de la comida a la cena bloqueada → sin_aforo, la vieja sigue igual y db.cambiar no se llama', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [reservaComida()] })
    const d = deps(db)
    const r = await cambiar({
      ...agente({ fecha_original_texto: '2026-12-12', hora_original: '14:00', fecha_texto: '2026-12-12', hora: '21:00', comensales: 2 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(db.filas[0].estado).toBe('confirmada')
    expect(db.filas[0].hora).toBe('14:00')
    expect(db.bloqueos).toHaveBeenCalledWith(LOCAL.id, SABADO, '2026-12-19')
  })

  it('añadir una nota a la misma reserva de una cena bloqueada sigue permitido', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [{ ...reservaComida(), hora: '21:00' }] })
    const d = deps(db)
    const r = await cambiar({
      ...agente({ fecha_original_texto: '2026-12-12', hora_original: '21:00', fecha_texto: '2026-12-12', hora: '21:00', comensales: 2, notas: 'Trona para un bebé' }),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(db.cambiar).toHaveBeenCalledTimes(1)
    // La reserva ya está en la cena: la base recibe como aforo lo que hay dentro (sus 2) y, como
    // es la misma, la deja donde está y apunta la nota (sin_cambios).
    expect(db.cambiar.mock.calls[0][0].aforo).toBe(2)
    expect(r.body.nota_apuntada).toBe(true)
    expect(db.filas.filter((f) => f.estado === 'confirmada')).toHaveLength(1)
    expect(db.filas[0]).toMatchObject({ estado: 'confirmada', hora: '21:00', comensales: 2 })
    expect(db.filas[0].notas).toBe('Trona para un bebé')
  })

  it('la lectura de bloqueos falla → ok:false error y db.cambiar no se llama', async () => {
    const db = crearBase({ reservas: [reservaComida()] })
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const d = deps(db)
    const r = await cambiar({
      ...agente({ fecha_original_texto: '2026-12-12', hora_original: '14:00', fecha_texto: '2026-12-12', hora: '14:30', comensales: 2 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(db.cambiar).not.toHaveBeenCalled()
  })

  it('base sin método bloqueos: cambia como siempre', async () => {
    const db = crearBase({ bloqueos: null, reservas: [reservaComida()] })
    const r = await cambiar({
      ...agente({ fecha_original_texto: '2026-12-12', hora_original: '14:00', fecha_texto: '2026-12-12', hora: '21:00', comensales: 2 }),
      deps: deps(db),
    })
    expect(r.body.ok).toBe(true)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('el panel: avisa del bloqueo y deja saltarlo con forzar', () => {
  const PIDE = { fecha: SABADO, hora: '21:00', comensales: 2, nombre: 'Lola Ruiz', telefono: '600000021' }

  it('/panel/disponibilidad en la cena bloqueada → bloqueado:true', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await panelDisponibilidad({ ...panel({ fecha: SABADO, hora: '21:00', comensales: 2 }), deps: d })
    expect(r.status).toBe(200)
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(r.body.bloqueado).toBe(true)
    expect(r.body.ocupados).toBe(0)
    expect(r.body.aforo).toBe(40)
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
  })

  it('/panel/disponibilidad en la comida sin bloquear → cabe, sin bloqueado', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await panelDisponibilidad({ ...panel({ fecha: SABADO, hora: '14:00', comensales: 2 }), deps: d })
    expect(r.body.cabe).toBe(true)
    expect(r.body.bloqueado).toBeUndefined()
  })

  it('/panel/disponibilidad: la lectura de bloqueos falla → error', async () => {
    const db = crearBase()
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const r = await panelDisponibilidad({ ...panel({ fecha: SABADO, hora: '14:00', comensales: 2 }), deps: deps(db) })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('error')
  })

  it('/panel/reservar sin forzar en la cena bloqueada → sin_aforo con bloqueado:true', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await panelReservar({ ...panel(PIDE), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true })
    expect(d.db.reservar).not.toHaveBeenCalled()
  })

  it('/panel/reservar con forzar:true en la cena bloqueada → ok:true', async () => {
    const d = deps(crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA] }))
    const r = await panelReservar({ ...panel({ ...PIDE, forzar: true }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(d.db.reservar).toHaveBeenCalledTimes(1)
  })

  it('/panel/reservar: la lectura de bloqueos falla → error, nunca guarda', async () => {
    const db = crearBase()
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const r = await panelReservar({ ...panel(PIDE), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(db.reservar).not.toHaveBeenCalled()
  })

  it('/panel/cambiar sin forzar a la cena bloqueada → sin_aforo con bloqueado:true, sin tocar la reserva', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [{ fecha: SABADO, hora: '14:00', comensales: 2, nombre: 'Lola Ruiz' }] })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 2 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true })
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(db.bloqueos).toHaveBeenCalled()
  })

  it('/panel/cambiar con forzar:true a la cena bloqueada → ok:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [{ fecha: SABADO, hora: '14:00', comensales: 2, nombre: 'Lola Ruiz' }] })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 2, forzar: true }), deps: deps(db) })
    expect(r.body.ok).toBe(true)
    expect(db.cambiar).toHaveBeenCalledTimes(1)
  })

  it('/panel/cambiar: la lectura de bloqueos falla → error, sin tocar la reserva', async () => {
    const db = crearBase({ reservas: [{ fecha: SABADO, hora: '14:00', comensales: 2, nombre: 'Lola Ruiz' }] })
    db.bloqueos = vi.fn(async () => {
      throw new Error('base caída')
    })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '14:30', comensales: 2 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(db.cambiar).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// Revisión de la tarea 2: bloquear un turno es que no ENTRE más gente. Una reserva que ya está
// dentro se puede corregir (nombre, nota) o bajar de personas sin forzar; subirla o meter otra
// desde fuera, no. El servidor no sabe dónde está la vieja: a tobook_cambiar le pasa como aforo
// lo que ya hay en el turno (como mucho el aforo real), y la base, que cuenta el turno SIN la
// vieja en la misma transacción, solo deja pasar el cambio si no suma a nadie.
describe('turno bloqueado: lo que ya está dentro se puede corregir sin forzar', () => {
  const OTRA_CENA = { fecha: SABADO, hora: '21:30', comensales: 6, nombre: 'Pepa Gil', telefono: '600000012' }
  const enLaCena = (extra = {}) => ({ fecha: SABADO, hora: '21:00', comensales: 4, nombre: 'Lola Ruiz', telefono: '600000011', ...extra })
  const pideAgente = (extra) =>
    agente({ fecha_original_texto: '2026-12-12', hora_original: '21:00', fecha_texto: '2026-12-12', hora: '21:00', comensales: 4, ...extra })
  const viva = (db) => db.filas.filter((r) => r.estado === 'confirmada' && r.telefono === '600000011')

  it('agente: bajar de 4 a 3 en la cena bloqueada (mismo día y hora, sin nota) → ok:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena(), OTRA_CENA] })
    const r = await cambiar({ ...pideAgente({ comensales: 3 }), deps: deps(db) })
    expect(r.body.ok).toBe(true)
    expect(viva(db)).toHaveLength(1)
    expect(viva(db)[0].comensales).toBe(3)
    // Aforo que recibe la base: lo que ya hay en la cena (4 + 6), nunca el aforo entero.
    expect(db.cambiar.mock.calls[0][0].aforo).toBe(10)
  })

  it('agente: pasar de 21:00 a 22:00 dentro de la cena bloqueada → ok:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena()] })
    const r = await cambiar({ ...pideAgente({ hora: '22:00' }), deps: deps(db) })
    expect(r.body.ok).toBe(true)
    expect(viva(db)[0].hora).toBe('22:00')
  })

  it('agente: subir de 4 a 5 en la cena bloqueada → sin_aforo y la reserva sigue con 4', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena(), OTRA_CENA] })
    const r = await cambiar({ ...pideAgente({ comensales: 5 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
    expect(viva(db)).toHaveLength(1)
    expect(viva(db)[0].comensales).toBe(4)
  })

  it('agente: de la comida a la cena bloqueada con gente dentro → sin_aforo y la vieja sigue en la comida', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena({ hora: '14:00', comensales: 2 }), OTRA_CENA] })
    const r = await cambiar({ ...pideAgente({ hora_original: '14:00', hora: '21:00', comensales: 2 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
    expect(r.body.alternativas.some((a) => enCena(a, SABADO))).toBe(false)
    expect(viva(db)).toHaveLength(1)
    expect(viva(db)[0].hora).toBe('14:00')
  })

  it('agente: no se puede leer lo que hay en la cena bloqueada → error y no se toca nada', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena()] })
    db.ocupacion = vi.fn(async () => {
      throw new Error('base caída')
    })
    const r = await cambiar({ ...pideAgente({ comensales: 3 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(viva(db)[0].comensales).toBe(4)
  })

  it('panel: bajar de 4 a 3 una reserva de la cena bloqueada sin forzar → ok:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena(), OTRA_CENA] })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 3 }), deps: deps(db) })
    expect(r.body.ok).toBe(true)
    expect(viva(db)[0].comensales).toBe(3)
    expect(db.cambiar.mock.calls[0][0].aforo).toBe(10)
    expect(db.cambiar.mock.calls[0][0].forzar).toBeUndefined()
  })

  it('panel: corregir el nombre o la nota sin moverla, en la cena bloqueada → ok:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena()] })
    const r = await panelCambiar({
      ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 4, nombre: 'Lola Ruiz Gil', notas: 'Trona' }),
      deps: deps(db),
    })
    expect(r.body.ok).toBe(true)
    expect(db.cambiar).toHaveBeenCalledTimes(1)
  })

  it('panel: subir de 4 a 6 en la cena bloqueada sin forzar → sin_aforo con bloqueado:true y la reserva sigue igual', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena(), OTRA_CENA] })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 6 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true })
    expect(viva(db)[0].comensales).toBe(4)
  })

  it('panel: de la comida a la cena bloqueada con gente dentro → sin_aforo con bloqueado:true', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena({ hora: '14:00', comensales: 2 }), OTRA_CENA] })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 2 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'sin_aforo', bloqueado: true })
    expect(viva(db)[0].hora).toBe('14:00')
  })

  it('panel: el aforo que recibe la base nunca pasa del aforo del turno', async () => {
    // Cena con 44 (alguien forzó): bloquear no da más sitio que sin bloquear.
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena(), { ...OTRA_CENA, comensales: 40 }] })
    await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 3 }), deps: deps(db) })
    expect(db.cambiar.mock.calls[0][0].aforo).toBe(40)
  })

  it('panel: no se puede leer lo que hay en la cena bloqueada → error y no se toca nada', async () => {
    const db = crearBase({ bloqueos: [CENA_SABADO_BLOQUEADA], reservas: [enLaCena()] })
    db.ocupacion = vi.fn(async () => {
      throw new Error('base caída')
    })
    const r = await panelCambiar({ ...panel({ reserva_id: db.filas[0].id, fecha: SABADO, hora: '21:00', comensales: 3 }), deps: deps(db) })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(db.cambiar).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
describe('db.bloqueos (PostgREST)', () => {
  const URL_BASE = 'https://ejemplo-tobook.supabase.co'
  const respuesta = (json, status = 200) =>
    new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } })

  it('lee tobook_bloqueos del local entre dos fechas incluidas y devuelve { fecha, desde, hasta }', async () => {
    const fetchFn = vi.fn(async () => respuesta([{ fecha: SABADO, desde: '20:00:00', hasta: '23:30:00' }]))
    const db = crearDb({ url: URL_BASE, clave: 'sb_secret_prueba', fetch: fetchFn })
    const filas = await db.bloqueos(LOCAL.id, SABADO, '2026-12-19')
    expect(filas).toEqual([{ fecha: SABADO, desde: '20:00:00', hasta: '23:30:00' }])
    const [url, init] = fetchFn.mock.calls[0]
    expect(init.method).toBe('GET')
    const u = new URL(url)
    expect(u.pathname).toBe('/rest/v1/tobook_bloqueos')
    expect(u.searchParams.get('local_id')).toBe(`eq.${LOCAL.id}`)
    expect(u.searchParams.getAll('fecha')).toEqual([`gte.${SABADO}`, 'lte.2026-12-19'])
  })

  it('respuesta que no es una lista, o error HTTP → rechaza', async () => {
    const raro = crearDb({ url: URL_BASE, clave: 'k', fetch: vi.fn(async () => respuesta({ filas: [] })) })
    await expect(raro.bloqueos(LOCAL.id, SABADO, SABADO)).rejects.toThrow()
    const caida = crearDb({ url: URL_BASE, clave: 'k', fetch: vi.fn(async () => respuesta({ code: 'PGRST000' }, 503)) })
    await expect(caida.bloqueos(LOCAL.id, SABADO, SABADO)).rejects.toThrow()
  })

  it('local o fechas mal formados → rechaza sin llamar a la base', async () => {
    const fetchFn = vi.fn()
    const db = crearDb({ url: URL_BASE, clave: 'k', fetch: fetchFn })
    await expect(db.bloqueos('', SABADO, SABADO)).rejects.toThrow()
    await expect(db.bloqueos(null, SABADO, SABADO)).rejects.toThrow()
    await expect(db.bloqueos(LOCAL.id, 'mañana', SABADO)).rejects.toThrow()
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
