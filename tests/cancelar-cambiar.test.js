// Frente «cancelar-cambiar»: seguridad al cancelar y cambio ATÓMICO de una reserva.
//
// Contrato que fijan estas pruebas (pruebas primero; el código va detrás):
//
// TELÉFONO DE CONFIANZA = from_number de la llamada normalizado (si existe y es válido).
//
// POST /retell/cancelar  args { fecha_texto, hora?, telefono?, nombre? }
//   - telefono dictado ausente, o (normalizado) IGUAL al de confianza:
//       db.cancelar(local, fecha, <tel de confianza>, { hora, call_id })  -> reservas de ese
//       teléfono O de esta llamada (reglas de siempre: con hora solo esa; varias sin hora -> opciones).
//   - telefono dictado DISTINTO del de confianza, o no hay from_number (llamada web):
//       db.cancelar(local, fecha, null, { hora, call_id })  -> SOLO las de esta llamada.
//       La base NUNCA recibe el teléfono dictado. Si no se cancela nada de esta llamada:
//       { ok:true, canceladas:0, pendiente_restaurante:true, mensaje_para_agente:
//         «No puedo anularla desde aquí porque llama desde otro número. Dile que se lo he pasado
//          al restaurante y que ellos la anulan y le confirman.» }
//       y UN aviso 'recado' (por llamada+día+teléfono) con el texto:
//       «Quiere cancelar su reserva del <día> [a las <hora>] a nombre de <nombre>, teléfono
//        <dictado>. Llama desde <from_number | número oculto>. Compruébelo y anúlela a mano.»
//       Nunca se devuelven datos (fecha/hora/comensales/nombre) de reservas ajenas.
//
// POST /retell/cambiar   args { fecha_original_texto, hora_original?, fecha_texto, hora,
//                               comensales, nombre?, telefono?, notas? }
//   - Valida la NUEVA con las reglas del local (cerrado, horario, grupo, antelación…) sin
//     tocar la base si no vale (db.cambiar no se llama, la vieja sigue).
//   - db.cambiar(p) -> rpc tobook_cambiar, con p = { local_id, call_id, telefono (de confianza o
//     null, misma regla que cancelar), fecha_original, hora_original (o null), fecha, hora,
//     comensales, nombre (o null), telefono_nuevo (o null), notas, aforo, desde, hasta }
//     y los p_* homónimos en la rpc (p_local, p_call_id, p_telefono, p_fecha_original,
//     p_hora_original, p_fecha, p_hora, p_comensales, p_nombre, p_telefono_nuevo, p_notas,
//     p_aforo, p_desde, p_hasta).
//   - tobook_cambiar devuelve {ok:true, reserva_id, existente, anterior:{fecha,hora,comensales}}
//     | {ok:false, motivo:'sin_aforo'|'no_encontrada'|'varias', opciones?}.
//     El aforo del turno nuevo se cuenta SIN la reserva vieja.
//   - ok:true -> UN aviso tipo 'cambio' con { fecha, hora, comensales, nombre, telefono,
//     anterior:{ fecha, hora, comensales } }. Reintento (existente:true) -> sin aviso nuevo.
//   - sin_aforo -> ok:false, alternativas, «sigue teniendo su reserva de <antes>».
//   - fallo de base / respuesta rara -> ok:false 'error', aviso 'recado' «quiere cambiar su
//     reserva de X a Y, llámele», mensaje que NO confirma nada.
//
// aviso.js: tipo 'cambio' -> SMS «tobook · CAMBIO <antes> → <después> · <n> pers · <nombre> · <tel>»
// (≤ 160).
//
// Si la ruta necesita otro método de base además de estos, añádelo a la base simulada de
// abajo (y a la de final-producto.test.js) con la MISMA semántica que el SQL.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { crearDb } from '../servidor/lib/db.js'
import { avisar as avisarReal } from '../servidor/lib/aviso.js'
import { crearServidor } from '../servidor/index.js'

// La ruta nueva aún no existe: se importa así para que las pruebas de cancelar sigan
// ejecutándose y las de cambiar fallen con un mensaje claro (no por un import roto).
const modCambiar = await import('../servidor/rutas/cambiar.js').catch(() => null)
const cambiar =
  modCambiar?.cambiar ??
  modCambiar?.default ??
  (async () => {
    throw new Error('falta servidor/rutas/cambiar.js')
  })

const CLAVE = 'key_retell_cc'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-cc',
  nombre: 'La Demo',
  retell_agent_id: 'agent_cc',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: ['2026-12-15'], // el martes 15 cierra
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})

const MOVIL_CLIENTE = '+34622334455' // desde el que llama el titular
const OTRO_MOVIL = '+34611223344' // desde el que llama otra persona

let n = 0
const nuevoCallId = () => `call_cc_${Date.now()}_${++n}`

const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, to_number: NUMERO_LOCAL, from_number: MOVIL_CLIENTE, ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

// Base simulada con la semántica de supabase/tobook_fase0.sql (tobook_reservar,
// tobook_cancelar y tobook_cambiar), con aforo real por turno.
function crearBase({ local = DEMO } = {}) {
  const reservas = []
  const confirmadas = () => reservas.filter((r) => r.estado === 'confirmada')
  const vista = (r) => ({ id: r.id, fecha: r.fecha, hora: r.hora, comensales: r.comensales })
  const ocupadoEnTurno = (fecha, desde, hasta, excluir = null) =>
    confirmadas()
      .filter((r) => r !== excluir && r.fecha === fecha && r.hora >= desde && r.hora < hasta)
      .reduce((s, r) => s + r.comensales, 0)
  const db = {
    reservas,
    sembrar(r) {
      const fila = { id: `s${reservas.length + 1}`, local_id: local.id, nombre: 'Pedro Ajeno', estado: 'confirmada', ...r }
      reservas.push(fila)
      return fila
    },
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? local : null)),
    obtenerLocalPorId: vi.fn(async (id) => (id === local.id ? local : null)),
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
      if (ocupadoEnTurno(p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const r = { id: `r${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false }
    }),
    // Imita tobook_reserva_de_llamada (solo lectura): null si la llamada no tiene confirmada;
    // existente:true si es EXACTAMENTE esta; si no, ya_reservado_en_llamada con la que tiene.
    reservaDeLlamada: vi.fn(async (p) => {
      const previa = reservas.find((r) => p.call_id && r.call_id === p.call_id && r.estado === 'confirmada')
      if (!previa) return null
      const misma = previa.local_id === p.local_id && previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales
      return misma
        ? { ok: true, reserva_id: previa.id, existente: true, fecha: previa.fecha, hora: previa.hora, comensales: previa.comensales }
        : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: { id: previa.id, fecha: previa.fecha, hora: previa.hora, comensales: previa.comensales } }
    }),
    // tobook_cancelar: por teléfono SOLO si llega (la ruta solo pasa el de confianza) o por call_id.
    cancelar: vi.fn(async (_l, fecha, tel, { hora = null, call_id = null } = {}) => {
      const delDia = confirmadas().filter(
        (r) => r.fecha === fecha && ((tel && r.telefono === tel) || (call_id && r.call_id === call_id))
      )
      const elegidas = delDia.filter((r) => hora === null || r.hora === hora)
      if (elegidas.length !== 1) return { ok: true, canceladas: 0, reservas: [], opciones: delDia.map(vista) }
      elegidas[0].estado = 'cancelada'
      return {
        ok: true,
        canceladas: 1,
        reservas: elegidas.map((r) => ({ ...vista(r), nombre: r.nombre, telefono: r.telefono })),
        opciones: [],
      }
    }),
    // tobook_cambiar: una sola transacción (cancela la vieja e inserta la nueva, o nada).
    cambiar: vi.fn(async (p) => {
      const deLlamada = confirmadas().find((r) => p.call_id && r.call_id === p.call_id)
      if (deLlamada && deLlamada.fecha === p.fecha && deLlamada.hora === p.hora && deLlamada.comensales === p.comensales) {
        const vieja = reservas.find((r) => r.estado === 'cancelada' && r.call_id === p.call_id)
        if (vieja) {
          return {
            ok: true, reserva_id: deLlamada.id, existente: true, fecha: deLlamada.fecha, hora: deLlamada.hora,
            comensales: deLlamada.comensales, nombre: deLlamada.nombre, telefono: deLlamada.telefono, anterior: vista(vieja),
          }
        }
      }
      const delDia = confirmadas().filter(
        (r) => r.fecha === p.fecha_original && ((p.telefono && r.telefono === p.telefono) || (p.call_id && r.call_id === p.call_id))
      )
      const candidatas = delDia.filter((r) => p.hora_original == null || r.hora === p.hora_original)
      if (candidatas.length === 0) return { ok: false, motivo: 'no_encontrada' }
      if (candidatas.length > 1) return { ok: false, motivo: 'varias', opciones: candidatas.map(vista) }
      const vieja = candidatas[0]
      if (ocupadoEnTurno(p.fecha, p.desde, p.hasta, vieja) + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      vieja.estado = 'cancelada'
      const nueva = {
        id: `r${reservas.length + 1}`,
        local_id: p.local_id,
        fecha: p.fecha,
        hora: p.hora,
        comensales: p.comensales,
        nombre: p.nombre ?? vieja.nombre,
        telefono: p.telefono_nuevo ?? vieja.telefono,
        notas: p.notas ?? null,
        call_id: p.call_id,
        estado: 'confirmada',
      }
      reservas.push(nueva)
      return {
        ok: true, reserva_id: nueva.id, existente: false, fecha: nueva.fecha, hora: nueva.hora, comensales: nueva.comensales,
        nombre: nueva.nombre, telefono: nueva.telefono, anterior: vista(vieja),
      }
    }),
  }
  return db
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

const tipos = (d) => d.avisar.mock.calls.map((c) => c[2])
const avisosDe = (d, tipo) => d.avisar.mock.calls.filter((c) => c[2] === tipo)
const espera = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const confirmadasDe = (db, call_id) => db.reservas.filter((r) => r.call_id === call_id && r.estado === 'confirmada')

afterEach(() => vi.restoreAllMocks())

// ═════════════════════════════════════════════════════════════════════════════════
// 1. SEGURIDAD AL CANCELAR
// ═════════════════════════════════════════════════════════════════════════════════

describe('cancelar · el teléfono dictado COINCIDE con el de la llamada', () => {
  it('cancela la reserva de ese teléfono hecha en otra llamada y avisa «cancelada»', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua', nombre: 'Ana' })
    const d = deps(db)
    const r = await cancelar({
      ...peticion({ fecha_texto: 'el sábado 19', telefono: '622 33 44 55' }, { from_number: MOVIL_CLIENTE }),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(1)
    expect(r.body.pendiente_restaurante).not.toBe(true)
    expect(db.cancelar.mock.calls[0][2]).toBe('622334455')
    expect(db.reservas[0].estado).toBe('cancelada')
    await espera()
    expect(tipos(d)).toEqual(['cancelada'])
  })

  it('sin teléfono dictado usa el de la llamada (de confianza)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19' }), deps: d })
    expect(r.body.canceladas).toBe(1)
    expect(db.cancelar.mock.calls[0][2]).toBe('622334455')
  })

  it('varias sin hora: las opciones son SOLO de ese teléfono o de esta llamada, nunca de otro', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'a1', nombre: 'Ana' })
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 2, telefono: '622334455', call_id: 'a2', nombre: 'Ana' })
    db.sembrar({ fecha: '2026-12-19', hora: '15:00', comensales: 7, telefono: '699999999', call_id: 'b1', nombre: 'Pedro Ajeno' })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19' }), deps: d })
    expect(r.body.canceladas).toBe(0)
    expect(r.body.opciones.map((x) => x.hora)).toEqual(['14:00', '21:00'])
    expect(JSON.stringify(r.body)).not.toMatch(/15:00|Pedro|699999999/)
    expect(db.reservas.every((x) => x.estado === 'confirmada')).toBe(true)
  })
})

describe('cancelar · el teléfono dictado NO coincide con el de la llamada', () => {
  function escenario() {
    const db = crearBase()
    // La reserva es de 622334455 (otra llamada). Quien llama ahora lo hace desde 611223344.
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 6, telefono: '622334455', call_id: 'antigua', nombre: 'Pedro Ajeno' })
    return db
  }

  it('no se consulta la base por ese teléfono, no se cancela, no se dice si existe y sale un recado', async () => {
    const db = escenario()
    const d = deps(db)
    const r = await cancelar({
      ...peticion(
        { fecha_texto: 'el sábado 19', hora: '21:00', telefono: '622334455', nombre: 'Pedro' },
        { from_number: OTRO_MOVIL }
      ),
      deps: d,
    })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(0)
    expect(r.body.pendiente_restaurante).toBe(true)
    expect(r.body.mensaje_para_agente).toBe(
      'No puedo anularla desde aquí porque llama desde otro número. Dile que se lo he pasado al restaurante y que ellos la anulan y le confirman.'
    )
    // La base no recibe NUNCA el teléfono dictado: solo se buscan las reservas de ESTA llamada.
    for (const c of db.cancelar.mock.calls) {
      expect(c[2] ?? null).toBeNull()
      expect(c[3]?.call_id).toBeTruthy()
    }
    expect(JSON.stringify(db.cancelar.mock.calls)).not.toMatch(/622334455/)
    expect(db.reservas[0].estado).toBe('confirmada')
    // Nada de la reserva ajena vuelve al agente (ni comensales, ni nombre guardado, ni opciones).
    expect(r.body.reservas ?? []).toEqual([])
    expect(r.body.opciones ?? []).toEqual([])
    expect(JSON.stringify(r.body)).not.toMatch(/Ajeno|"comensales":6|6 personas|para 6/)
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    const [local, datos] = avisosDe(d, 'recado')[0]
    expect(local.id).toBe(DEMO.id)
    expect(datos.recado).toMatch(
      /^Quiere cancelar su reserva del sábado 19 de diciembre a las 21:00 a nombre de Pedro, teléfono 622334455\. Llama desde \S*611223344\. Compruébelo y anúlela a mano\.$/
    )
  })

  it('el recado sale UNA vez por llamada + día + teléfono (Retell reintenta)', async () => {
    const db = escenario()
    const d = deps(db)
    const call = { call_id: nuevoCallId(), from_number: OTRO_MOVIL }
    const args = { fecha_texto: 'el sábado 19', telefono: '622334455', nombre: 'Pedro' }
    const r1 = await cancelar({ ...peticion(args, call), deps: d })
    const r2 = await cancelar({ ...peticion(args, call), deps: d })
    await espera()
    expect(r1.body.pendiente_restaurante).toBe(true)
    expect(r2.body.pendiente_restaurante).toBe(true)
    expect(avisosDe(d, 'recado')).toHaveLength(1)
    expect(avisosDe(d, 'recado')[0][1].recado).toMatch(/^Quiere cancelar su reserva del sábado 19 de diciembre a nombre de Pedro, teléfono 622334455\./)
    expect(db.reservas[0].estado).toBe('confirmada')
  })

  it('si la reserva es de ESTA llamada (reservó dictando otro número) sí se cancela, por call_id y sin recado', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId(), from_number: OTRO_MOVIL }
    const rr = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }, call),
      deps: d,
    })
    expect(rr.body.ok).toBe(true)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado', telefono: '622334455' }, call), deps: d })
    expect(r.body.canceladas).toBe(1)
    expect(r.body.pendiente_restaurante).not.toBe(true)
    for (const c of db.cancelar.mock.calls) expect(c[2] ?? null).toBeNull()
    expect(confirmadasDe(db, call.call_id)).toHaveLength(0)
    await espera()
    expect(tipos(d)).toEqual(['nueva', 'cancelada'])
  })
})

describe('cancelar · llamada web (sin from_number)', () => {
  it('teléfono dictado y sin reserva en esta llamada -> no toca la base por teléfono; recado «número oculto»', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cancelar({
      ...peticion({ fecha_texto: 'el sábado 19', telefono: '622334455', nombre: 'Ana' }, { call_type: 'web_call', from_number: undefined, to_number: undefined, metadata: { local_id: DEMO.id } }),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(0)
    expect(r.body.pendiente_restaurante).toBe(true)
    for (const c of db.cancelar.mock.calls) expect(c[2] ?? null).toBeNull()
    expect(db.reservas[0].estado).toBe('confirmada')
    await espera()
    expect(avisosDe(d, 'recado')).toHaveLength(1)
    expect(avisosDe(d, 'recado')[0][1].recado).toMatch(/Llama desde número oculto\. Compruébelo y anúlela a mano\.$/)
  })

  it('lo reservado en ESTA llamada web se cancela aunque no haya from_number ni teléfono dictado', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId(), call_type: 'web_call', from_number: undefined, to_number: undefined, metadata: { local_id: DEMO.id } }
    const rr = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }, call),
      deps: d,
    })
    expect(rr.body.ok).toBe(true)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado' }, call), deps: d })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(1)
    expect(confirmadasDe(db, call.call_id)).toHaveLength(0)
  })
})

describe('cancelar · entrada', () => {
  it('número sin local -> nunca cancela ni consulta reservas (ok:false error)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado 19' }, { to_number: '+34960000091' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(db.cancelar).not.toHaveBeenCalled()
    expect(db.reservas[0].estado).toBe('confirmada')
  })

  it('firma inválida -> 401 sin tocar la base', async () => {
    const db = crearBase()
    const d = deps(db)
    const p = peticion({ fecha_texto: 'el sábado 19' })
    const r = await cancelar({ rawBody: p.rawBody, headers: { 'x-retell-signature': 'v=1,d=00' }, deps: d })
    expect(r.status).toBe(401)
    expect(db.obtenerLocalPorNumero).not.toHaveBeenCalled()
    expect(db.cancelar).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// 2. CAMBIAR UNA RESERVA (atómico)
// ═════════════════════════════════════════════════════════════════════════════════

async function reservaInicial(d, call, extra = {}) {
  const r = await reservar({
    ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', ...extra }, call),
    deps: d,
  })
  expect(r.body.ok).toBe(true)
  await espera()
  d.avisar.mockClear()
  return r
}

describe('cambiar · el cambio cabe', () => {
  it('de la comida a la cena: una sola operación, la vieja cancelada, la nueva confirmada y UN aviso «cambio»', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)

    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(typeof r.body.reserva_id).toBe('string')
    expect(r.body).toMatchObject({ fecha: '2026-12-12', hora: '21:00', hora_hablada: 'las nueve de la noche', comensales: 4 })
    expect(r.body.mensaje_para_agente).toMatch(/las nueve de la noche/) // al agente, la hora hablada (no «21:00»)
    expect(r.body.mensaje_para_agente).not.toMatch(/NO confirmes/)

    expect(db.cambiar).toHaveBeenCalledTimes(1)
    const p = db.cambiar.mock.calls[0][0]
    expect(p).toMatchObject({
      local_id: DEMO.id,
      call_id: call.call_id,
      telefono: '622334455', // el de confianza (from_number)
      fecha_original: '2026-12-12',
      hora_original: '14:00',
      fecha: '2026-12-12',
      hora: '21:00',
      comensales: 4,
      aforo: 40,
      desde: '20:00',
      hasta: '23:30',
    })
    // Nunca dos pasos sueltos: ni cancelar ni reservar por separado.
    expect(db.cancelar).not.toHaveBeenCalled()
    expect(db.reservar).toHaveBeenCalledTimes(1) // solo la reserva inicial

    const mias = db.reservas.filter((x) => x.call_id === call.call_id)
    expect(mias.find((x) => x.hora === '14:00').estado).toBe('cancelada')
    expect(mias.find((x) => x.hora === '21:00').estado).toBe('confirmada')

    await espera()
    expect(tipos(d)).toEqual(['cambio'])
    const [local, aviso] = d.avisar.mock.calls[0]
    expect(local.id).toBe(DEMO.id)
    expect(aviso).toMatchObject({
      fecha: '2026-12-12',
      hora: '21:00',
      comensales: 4,
      nombre: 'Ana',
      telefono: '622334455',
      anterior: { fecha: '2026-12-12', hora: '14:00', comensales: 4 },
    })
  })

  it('subir de 4 a 6 en el mismo turno con 32 ajenos: cuenta SIN su reserva vieja (32+6=38 ≤ 40) y entra', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:30', comensales: 32, telefono: '699999999', call_id: 'otra' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)

    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '14:00', comensales: 6 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(true)
    expect(r.body.comensales).toBe(6)
    expect(db.cambiar.mock.calls[0][0].hora_original ?? null).toBeNull()
    expect(confirmadasDe(db, call.call_id).map((x) => x.comensales)).toEqual([6])
    const turno = db.reservas.filter((x) => x.estado === 'confirmada' && x.fecha === '2026-12-12' && x.hora < '16:00')
    expect(turno.reduce((s, x) => s + x.comensales, 0)).toBe(38)
  })
})

describe('cambiar · el cambio NO cabe: la reserva vieja sigue intacta', () => {
  it('sin aforo en el turno nuevo -> ok:false sin_aforo, alternativas y «sigue teniendo su reserva»', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '21:00', comensales: 38, telefono: '699999999', call_id: 'otra' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)

    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('sin_aforo')
    expect(Array.isArray(r.body.alternativas)).toBe(true)
    expect(r.body.mensaje_para_agente).toMatch(/sigue teniendo su reserva/)
    expect(r.body.mensaje_para_agente).toMatch(/las dos de la tarde/) // la de 14:00, en hora hablada
    expect(r.body.mensaje_para_agente).toMatch(/NO/)
    expect(confirmadasDe(db, call.call_id).map((x) => x.hora)).toEqual(['14:00'])
    await espera()
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('a un día cerrado -> ok:false cerrado, la base no se toca y no hay aviso', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el martes', hora: '14:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('cerrado')
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(confirmadasDe(db, call.call_id).map((x) => x.hora)).toEqual(['14:00'])
    await espera()
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('a un grupo más grande que el máximo -> ok:false grupo_grande, la base no se toca', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '14:00', comensales: 12 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('grupo_grande')
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(confirmadasDe(db, call.call_id).map((x) => x.comensales)).toEqual([4])
  })

  it('no encuentra la reserva vieja -> ok:false no_encontrada y no confirma nada', async () => {
    const db = crearBase()
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('no_encontrada')
    expect(r.body.mensaje_para_agente).toMatch(/NO/)
    expect(db.reservas).toHaveLength(0)
    await espera()
    expect(tipos(d)).not.toContain('cambio')
  })

  it('varias ese día y sin hora original -> ok:false varias con opciones, nada cambia', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'a1', nombre: 'Ana' })
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 2, telefono: '622334455', call_id: 'a2', nombre: 'Ana' })
    const d = deps(db)
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado 19', fecha_texto: 'el domingo 20', hora: '14:00', comensales: 4 }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('varias')
    expect(r.body.opciones.map((x) => x.hora)).toEqual(['14:00', '21:00'])
    expect(db.reservas.every((x) => x.estado === 'confirmada')).toBe(true)
  })

  it('con un teléfono dictado que no es el de la llamada, solo busca por esta llamada (nunca la reserva ajena)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-19', hora: '21:00', comensales: 6, telefono: '622334455', call_id: 'antigua', nombre: 'Pedro Ajeno' })
    const d = deps(db)
    const r = await cambiar({
      ...peticion(
        { fecha_original_texto: 'el sábado 19', fecha_texto: 'el domingo 20', hora: '21:00', comensales: 6, telefono: '622334455' },
        { from_number: OTRO_MOVIL }
      ),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    for (const c of db.cambiar.mock.calls) expect(c[0].telefono ?? null).toBeNull()
    expect(db.reservas[0].estado).toBe('confirmada')
    expect(JSON.stringify(r.body)).not.toMatch(/Ajeno/)
  })
})

describe('cambiar · reintento de Retell (idempotente)', () => {
  it('la misma petición dos veces: ok:true las dos, una sola reserva nueva y un solo aviso', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:30', comensales: 32, telefono: '699999999', call_id: 'otra' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    const args = { fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '14:00', comensales: 6 }
    const r1 = await cambiar({ ...peticion(args, call), deps: d })
    const r2 = await cambiar({ ...peticion(args, call), deps: d })
    expect(r1.body.ok).toBe(true)
    expect(r2.body.ok).toBe(true)
    expect(r2.body.reserva_id).toBe(r1.body.reserva_id)
    expect(confirmadasDe(db, call.call_id).map((x) => x.comensales)).toEqual([6])
    expect(db.reservas.filter((x) => x.call_id === call.call_id)).toHaveLength(2) // vieja cancelada + nueva
    await espera()
    expect(tipos(d)).toEqual(['cambio'])
  })
})

describe('cambiar · fallo del sistema: NUNCA confirma', () => {
  it('la base falla al cambiar -> ok:false error, recado «quiere cambiar … llámele», la vieja sigue', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    db.cambiar.mockImplementation(async () => {
      throw new Error('red')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana' }, call),
      deps: d,
    })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(r.body.reserva_id).toBeUndefined()
    expect(r.body.mensaje_para_agente).toMatch(/NO/)
    expect(r.body.mensaje_para_agente).not.toMatch(/CONFIRMAD/)
    await espera()
    expect(tipos(d)).toEqual(['recado'])
    const recado = avisosDe(d, 'recado')[0][1].recado
    expect(recado).toMatch(/quiere cambiar su reserva/i)
    expect(recado).toMatch(/14:00/)
    expect(recado).toMatch(/21:00/)
    expect(recado).toMatch(/llámele/i)
    expect(confirmadasDe(db, call.call_id).map((x) => x.hora)).toEqual(['14:00'])
  })

  it('respuesta rara de la base (null) -> ok:false error, nunca ok:true', async () => {
    const db = crearBase()
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    db.cambiar.mockImplementation(async () => null)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    await espera()
    expect(tipos(d)).not.toContain('cambio')
    expect(tipos(d)).toContain('recado')
  })
})

describe('cambiar · entrada', () => {
  it('número sin local -> nunca cambia nada (ok:false error, sin tocar reservas)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:00', comensales: 4, telefono: '622334455', call_id: 'antigua' })
    const d = deps(db)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, { to_number: '+34960000091' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(db.cambiar).not.toHaveBeenCalled()
    expect(db.reservas[0].estado).toBe('confirmada')
  })

  it('firma inválida -> 401 sin tocar la base', async () => {
    const db = crearBase()
    const d = deps(db)
    const p = peticion({ fecha_original_texto: 'el sábado', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 })
    const r = await cambiar({ rawBody: p.rawBody, headers: {}, deps: d })
    expect(r.status).toBe(401)
    expect(db.obtenerLocalPorNumero).not.toHaveBeenCalled()
    expect(db.cambiar).not.toHaveBeenCalled()
  })

  it('el servidor expone POST /retell/cambiar (sin firma -> 401, no 404)', async () => {
    const servidor = crearServidor(deps())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    try {
      const res = await fetch(`http://127.0.0.1:${servidor.address().port}/retell/cambiar`, {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
      })
      expect(res.status).toBe(401)
    } finally {
      await new Promise((ok) => servidor.close(ok))
    }
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// 3. reservar con una reserva ya hecha en la llamada -> guía a «cambiar»
// ═════════════════════════════════════════════════════════════════════════════════

describe('reservar · ya hay una reserva en esta llamada', () => {
  it('ya_reservado_en_llamada ANTES del aforo, y el mensaje manda usar cambiar (no «primero cancela»)', async () => {
    const db = crearBase()
    db.sembrar({ fecha: '2026-12-12', hora: '14:30', comensales: 32, telefono: '699999999', call_id: 'otra' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    await reservaInicial(d, call)
    // 32 + 4 (suyas) + 6 = 42 > 40: si el aforo se mirara antes, saldría sin_aforo.
    const r = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 6, nombre: 'Ana' }, call),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('ya_reservado_en_llamada')
    expect(r.body.mensaje_para_agente).toMatch(/cambiar/)
    expect(r.body.mensaje_para_agente).not.toMatch(/primero cancela/)
    // Dos reservas distintas en una llamada no se soportan: restaurante + recado.
    expect(r.body.mensaje_para_agente).toMatch(/recado/)
    expect(r.body.mensaje_para_agente).toMatch(/llamará/)
    expect(confirmadasDe(db, call.call_id).map((x) => x.comensales)).toEqual([4])
    await espera()
    expect(d.avisar).not.toHaveBeenCalled()
  })
})

// ═════════════════════════════════════════════════════════════════════════════════
// 4. Piezas: db.js, aviso.js y el SQL
// ═════════════════════════════════════════════════════════════════════════════════

describe('db.cambiar -> rpc tobook_cambiar', () => {
  it('POST rpc/tobook_cambiar con todos los p_* y devuelve el jsonb tal cual', async () => {
    const devuelto = { ok: true, reserva_id: 'r9', existente: false, anterior: { fecha: '2026-12-12', hora: '14:00', comensales: 4 } }
    const f = vi.fn(async () => new Response(JSON.stringify(devuelto), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const db = crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch: f })
    expect(typeof db.cambiar).toBe('function')
    const r = await db.cambiar({
      local_id: 'l1', call_id: 'c1', telefono: '622334455', fecha_original: '2026-12-12', hora_original: '14:00',
      fecha: '2026-12-12', hora: '21:00', comensales: 4, nombre: 'Ana', telefono_nuevo: null, notas: null,
      aforo: 40, desde: '20:00', hasta: '23:30',
    })
    expect(r).toEqual(devuelto)
    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe('https://x.supabase.co/rest/v1/rpc/tobook_cambiar')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      p_local: 'l1', p_call_id: 'c1', p_telefono: '622334455', p_fecha_original: '2026-12-12', p_hora_original: '14:00',
      p_fecha: '2026-12-12', p_hora: '21:00', p_comensales: 4, p_nombre: 'Ana', p_telefono_nuevo: null, p_notas: null,
      p_aforo: 40, p_desde: '20:00', p_hasta: '23:30',
    })
  })

  it('db.cancelar sin teléfono manda p_telefono null (solo por call_id)', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, canceladas: 0, reservas: [] }), { status: 200 }))
    const db = crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch: f })
    await db.cancelar('l1', '2026-12-12', null, { call_id: 'c1' })
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ p_telefono: null, p_call_id: 'c1' })
  })
})

describe('aviso tipo «cambio»', () => {
  const ENV = {
    TWILIO_ACCOUNT_SID: 'AC_TEST', TWILIO_API_KEY: 'SK_TEST', TWILIO_API_SECRET: 's', TWILIO_SMS_FROM: 'tobook',
    RESEND_API_KEY: 're_x',
  }
  const fetchOk = () =>
    vi.fn(async (url) =>
      String(url).startsWith('https://api.twilio.com/')
        ? new Response(JSON.stringify({ sid: 'SM1' }), { status: 201 })
        : new Response(JSON.stringify({ id: 'e1' }), { status: 200 })
    )
  const smsDe = (f) => {
    const [, init] = f.mock.calls.find(([u]) => String(u).startsWith('https://api.twilio.com/'))
    return new URLSearchParams(String(init.body)).get('Body')
  }
  const CAMBIO = {
    fecha: '2026-12-12', hora: '21:00', comensales: 6, nombre: 'Ana', telefono: '622334455',
    anterior: { fecha: '2026-12-12', hora: '14:00', comensales: 4 },
  }

  it('SMS «tobook · CAMBIO <antes> → <después> · n pers · nombre · tel»', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fetchOk()
    const r = await avisarReal({ id: 'l', nombre: 'La Demo', telefono_aviso: '+34600998877', email_aviso: 'd@x.es' }, CAMBIO, 'cambio', { env: ENV, fetch: f })
    expect(r.sms).toBe(true)
    expect(smsDe(f)).toBe('tobook · CAMBIO sáb 12-dic 14:00 → sáb 12-dic 21:00 · 6 pers · Ana · 622334455')
  })

  it('con un nombre larguísimo no pasa de 160 y mantiene CAMBIO, las dos horas y el teléfono', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = fetchOk()
    await avisarReal(
      { id: 'l', nombre: 'La Demo', telefono_aviso: '+34600998877' },
      { ...CAMBIO, nombre: 'Ana '.repeat(80) },
      'cambio',
      { env: ENV, fetch: f }
    )
    const sms = smsDe(f)
    expect(sms.length).toBeLessThanOrEqual(160)
    expect(sms).toMatch(/^tobook · CAMBIO sáb 12-dic 14:00 → sáb 12-dic 21:00 · 6 pers · /)
    expect(sms).toMatch(/622334455$/)
  })
})

describe('SQL: tobook_cambiar y tobook_cancelar', () => {
  const sql = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
  const cuerpo = (nombre) => {
    const i = sql.indexOf(`create or replace function public.${nombre}(`)
    expect(i).toBeGreaterThan(-1)
    return sql.slice(i, sql.indexOf('$$;', sql.indexOf('as $$', i)))
  }

  it('existe tobook_cambiar(p_local, p_call_id, p_telefono, p_fecha_original, p_hora_original, p_fecha, p_hora, p_comensales, p_nombre, p_telefono_nuevo, p_notas, p_aforo, p_desde, p_hasta) returns jsonb', () => {
    const f = cuerpo('tobook_cambiar')
    const params = [
      'p_local', 'p_call_id', 'p_telefono', 'p_fecha_original', 'p_hora_original', 'p_fecha', 'p_hora',
      'p_comensales', 'p_nombre', 'p_telefono_nuevo', 'p_notas', 'p_aforo', 'p_desde', 'p_hasta',
    ]
    const cabecera = f.slice(0, f.indexOf(')'))
    const posiciones = params.map((p) => cabecera.search(new RegExp(`\\b${p}\\b`)))
    expect(posiciones.every((x) => x > -1)).toBe(true)
    expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones)
    expect(f).toMatch(/returns jsonb/)
    expect(f).toMatch(/lock_timeout/)
    // Mismo orden de bloqueo que tobook_reservar: primero la fila del local.
    expect(f).toMatch(/from public\.tobook_locales[\s\S]*?for update/i)
  })

  it('tobook_cambiar y tobook_cancelar NO son ejecutables por anon/authenticated (solo service_role)', () => {
    expect(sql).toMatch(/revoke execute on function public\.tobook_cambiar\([^)]*\)\s*from public, anon, authenticated;/)
    expect(sql).toMatch(/grant execute on function public\.tobook_cambiar\([^)]*\)\s*to service_role;/)
    expect(sql).toMatch(/revoke execute on function public\.tobook_cancelar\([^)]*\)\s*from public, anon, authenticated;/)
  })
})
