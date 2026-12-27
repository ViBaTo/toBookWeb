// Revisión adversaria FINAL (tareas 1-4) — reglas del producto.
// Cada prueba describe lo que DEBERÍA pasar. Las que fallan son problemas reales (ver informe):
// no se borran ni se relajan; se arregla el código.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { recado } from '../servidor/rutas/recado.js'
// La ruta nueva puede no existir aún: así las demás pruebas siguen ejecutándose.
const modCambiar = await import('../servidor/rutas/cambiar.js').catch(() => null)
const cambiar =
  modCambiar?.cambiar ??
  modCambiar?.default ??
  (async () => {
    throw new Error('falta servidor/rutas/cambiar.js')
  })
import { avisar as avisarReal } from '../servidor/lib/aviso.js'
import { resolverFecha } from '../servidor/lib/fechas.js'

const CLAVE = 'key_retell_final'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-final',
  nombre: 'La Demo',
  retell_agent_id: 'agent_final',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})

let n = 0
const nuevoCallId = () => `call_final_${Date.now()}_${++n}`

function firmar(raw, ts = Date.now()) {
  return `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
}

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

// Base falsa que imita el SQL (tobook_reservar / tobook_cancelar / tobook_cambiar), con aforo real por turno.
function dbComoSql({ local = DEMO } = {}) {
  const reservas = []
  const ocupacionReal = () => {
    const m = new Map()
    for (const r of reservas.filter((x) => x.estado === 'confirmada')) {
      const k = `${r.fecha}|${r.hora}`
      m.set(k, (m.get(k) ?? 0) + r.comensales)
    }
    return [...m].map(([k, c]) => ({ fecha: k.split('|')[0], hora: k.split('|')[1], comensales: c }))
  }
  return {
    reservas,
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? local : null)),
    ocupacion: vi.fn(async () => ocupacionReal()),
    reservar: vi.fn(async (p) => {
      const previa = reservas.find((r) => r.call_id === p.call_id && r.estado === 'confirmada')
      if (previa) {
        const misma = previa.fecha === p.fecha && previa.hora === p.hora && previa.comensales === p.comensales
        return misma
          ? { ok: true, reserva_id: previa.id, existente: true }
          : { ok: false, motivo: 'ya_reservado_en_llamada', reserva: previa }
      }
      const ocupado = reservas
        .filter((r) => r.estado === 'confirmada' && r.fecha === p.fecha && r.hora >= p.desde && r.hora < p.hasta)
        .reduce((s, r) => s + r.comensales, 0)
      if (ocupado + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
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
    // Imita tobook_cancelar (SQL, sección 4): por teléfono SOLO si llega (la ruta solo pasa el de
    // confianza, el from_number) O por call_id; con hora, solo esa; nunca varias.
    cancelar: vi.fn(async (_l, fecha, tel, { hora = null, call_id = null } = {}) => {
      const delDia = reservas.filter(
        (r) => r.fecha === fecha && r.estado === 'confirmada' && ((tel && r.telefono === tel) || (call_id && r.call_id === call_id))
      )
      const elegidas = delDia.filter((r) => hora === null || r.hora === hora)
      const vista = (r) => ({ fecha: r.fecha, hora: r.hora, comensales: r.comensales })
      if (elegidas.length !== 1) return { ok: true, canceladas: 0, reservas: [], opciones: delDia.map(vista) }
      elegidas[0].estado = 'cancelada'
      return { ok: true, canceladas: 1, reservas: elegidas.map(vista), opciones: [] }
    }),
    // Imita tobook_cambiar: UNA transacción; aforo del turno nuevo SIN la reserva vieja; si no
    // cabe, la vieja sigue intacta; reintento con los mismos datos nuevos -> existente:true.
    cambiar: vi.fn(async (p) => {
      const confirmadas = reservas.filter((r) => r.estado === 'confirmada')
      const vista = (r) => ({ fecha: r.fecha, hora: r.hora, comensales: r.comensales })
      const deLlamada = confirmadas.find((r) => p.call_id && r.call_id === p.call_id)
      if (deLlamada && deLlamada.fecha === p.fecha && deLlamada.hora === p.hora && deLlamada.comensales === p.comensales) {
        const vieja = reservas.find((r) => r.estado === 'cancelada' && r.call_id === p.call_id)
        if (vieja) {
          return {
            ok: true, reserva_id: deLlamada.id, existente: true, fecha: deLlamada.fecha, hora: deLlamada.hora,
            comensales: deLlamada.comensales, nombre: deLlamada.nombre, telefono: deLlamada.telefono, anterior: vista(vieja),
          }
        }
      }
      const delDia = confirmadas.filter(
        (r) => r.fecha === p.fecha_original && ((p.telefono && r.telefono === p.telefono) || (p.call_id && r.call_id === p.call_id))
      )
      const candidatas = delDia.filter((r) => p.hora_original == null || r.hora === p.hora_original)
      if (candidatas.length === 0) return { ok: false, motivo: 'no_encontrada' }
      if (candidatas.length > 1) return { ok: false, motivo: 'varias', opciones: candidatas.map(vista) }
      const vieja = candidatas[0]
      const ocupado = confirmadas
        .filter((r) => r !== vieja && r.fecha === p.fecha && r.hora >= p.desde && r.hora < p.hasta)
        .reduce((s, r) => s + r.comensales, 0)
      if (ocupado + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      vieja.estado = 'cancelada'
      const nueva = {
        id: `r${reservas.length + 1}`, local_id: p.local_id, fecha: p.fecha, hora: p.hora, comensales: p.comensales,
        nombre: p.nombre ?? vieja.nombre, telefono: p.telefono_nuevo ?? vieja.telefono, notas: p.notas ?? null,
        call_id: p.call_id, estado: 'confirmada',
      }
      reservas.push(nueva)
      return {
        ok: true, reserva_id: nueva.id, existente: false, fecha: nueva.fecha, hora: nueva.hora, comensales: nueva.comensales,
        nombre: nueva.nombre, telefono: nueva.telefono, anterior: vista(vieja),
      }
    }),
  }
}

function deps(db = dbComoSql(), extra = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(SABADO_11H),
    ...extra,
  }
}

const tipos = (d) => d.avisar.mock.calls.map((c) => c[2])
const espera = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => vi.restoreAllMocks())

// ─────────────────────────────────────────────────────────────────────────────
// Decidido: número sin local = fallo del sistema -> 200 ok:false 'error' (nunca reserva) y
// aviso a la guardia «*» de LOCALES_RESPALDO. NO es un 404.
describe('P1 · número sin local o local inactivo: fallo del sistema (200 ok:false) con aviso a la guardia', () => {
  it('reservar a un número que no está en la base (alta mal hecha) avisa a la guardia «*»', async () => {
    const respaldo = JSON.stringify({ '*': { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' } })
    const d = deps(dbComoSql(), { env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: respaldo } })
    const r = await reservar({
      ...peticion(
        { fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '622334455' },
        { to_number: '+34960000092' }
      ),
      deps: d,
    })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' }) // nunca confirma
    // Y el pedido no se pierde: sale como sin_confirmar a la guardia.
    expect(tipos(d)).toContain('sin_confirmar')
  })

  it('recado a ese mismo número: 200 y el aviso llega a la guardia (no un 404)', async () => {
    const respaldo = JSON.stringify({ '*': { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' } })
    const d = deps(dbComoSql(), { env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: respaldo } })
    const r = await recado({
      ...peticion(
        { tipo: 'sin_confirmar', nombre: 'Ana', telefono: '622334455', texto: 'mesa para 4 el sábado 21:00' },
        { to_number: '+34960000092' }
      ),
      deps: d,
    })
    expect(r.status).toBe(200)
    expect(d.avisar).toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('P2 · reserva confirmada que el restaurante no recibe, sin rastro', () => {
  it('local sin destino de aviso + guardia «*»: el pedido llega a la guardia como sin_confirmar', async () => {
    const SIN_DESTINO = { ...DEMO, telefono_aviso: null, email_aviso: null }
    const respaldo = JSON.stringify({ '*': { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(dbComoSql({ local: SIN_DESTINO }), { env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: respaldo } })
    const r = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(tipos(d)).toEqual(['sin_confirmar'])
    expect(d.avisar.mock.calls[0][0].telefono_aviso).toBe('+34600000001')
  })

  it('el aviso «nueva» que no sale por ningún canal se registra, se reintenta y acaba en la guardia', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const errores = vi.spyOn(console, 'error').mockImplementation(() => {})
      const respaldo = JSON.stringify({ '*': { nombre: 'guardia', telefono_aviso: '+34600000001' } })
      const d = deps(dbComoSql(), { env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: respaldo } })
      d.avisar.mockImplementation(async (l) => (l.telefono_aviso === '+34600000001' ? { sms: true, correo: false } : { sms: false, correo: false }))
      const r = await reservar({
        ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }),
        deps: d,
      })
      expect(r.body.ok).toBe(true)
      await vi.runAllTimersAsync()
      const destinos = d.avisar.mock.calls.map((c) => [c[0].telefono_aviso, c[2]])
      expect(destinos).toEqual([
        ['+34600998877', 'nueva'],
        ['+34600998877', 'nueva'],
        ['+34600998877', 'nueva'],
        ['+34600000001', 'nueva'],
      ])
      expect(errores).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('local activo sin telefono_aviso ni email_aviso: ok:true al cliente y ni un error en el registro', async () => {
    const SIN_DESTINO = { ...DEMO, telefono_aviso: null, email_aviso: null }
    const env = {
      RETELL_API_KEY: CLAVE,
      TWILIO_ACCOUNT_SID: 'AC1', TWILIO_API_KEY: 'SK1', TWILIO_API_SECRET: 's', TWILIO_SMS_FROM: 'tobook',
      RESEND_API_KEY: 're_1',
    }
    const errores = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(dbComoSql({ local: SIN_DESTINO }), {
      env,
      avisar: (l, res, t) => avisarReal(l, res, t, { env, fetch: vi.fn() }),
    })
    const r = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }),
      deps: d,
    })
    await espera()
    await espera()
    // Antes: ok:true al cliente y ni un error en el registro (reserva que el restaurante nunca ve).
    // Arreglo: un local sin destino de aviso no reserva (fallo del sistema) y queda registrado.
    expect(r.body.ok).not.toBe(true)
    expect(r.body.motivo).toBe('error')
    expect(d.db.reservar).not.toHaveBeenCalled()
    expect(errores).toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('P3 · cancelar no distingue comida de cena', () => {
  it('quiere anular solo la cena del sábado y se le anula también la comida', async () => {
    const db = dbComoSql()
    const d = deps(db)
    const tel = '622334455'
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: tel }), deps: d })
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana', telefono: tel }), deps: d })
    expect(db.reservas.filter((r) => r.estado === 'confirmada')).toHaveLength(2)

    // Otra llamada, desde SU móvil: «quiero cancelar la cena del sábado». (Desde otro número no
    // se puede cancelar por teléfono: ver tests/cancelar-cambiar.test.js.)
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado', telefono: tel, hora: '21:00' }, { from_number: '+34622334455' }), deps: d })
    expect(r.body.canceladas).toBe(1)
    expect(db.reservas.find((x) => x.hora === '14:00').estado).toBe('confirmada')
  })
})

describe('P3b · cancelar sin decir cuál', () => {
  it('comida y cena el mismo día y sin hora: no cancela NINGUNA y devuelve las dos para preguntar', async () => {
    const db = dbComoSql()
    const d = deps(db)
    const tel = '622334455'
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: tel }), deps: d })
    await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana', telefono: tel }), deps: d })
    d.avisar.mockClear()
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado', telefono: tel }, { from_number: '+34622334455' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(r.body.canceladas).toBe(0)
    expect(r.body.opciones.map((x) => x.hora)).toEqual(['14:00', '21:00'])
    expect(r.body.mensaje_para_agente).toMatch(/NO se ha cancelado nada/)
    expect(db.reservas.filter((x) => x.estado === 'confirmada')).toHaveLength(2)
    expect(d.avisar).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('P4 · cambiar de idea en la misma llamada', () => {
  // Antes el cambio eran dos pasos sueltos (cancelar y volver a reservar): entre uno y otro se
  // perdía la mesa. Ahora es UNA operación (cambiar -> tobook_cambiar): o entra la nueva y se
  // anula la vieja, o no cambia nada.
  it('cambia de la comida a la cena y otra llamada se lleva la cena: cambiar dice sin_aforo y CONSERVA la de las 14:00', async () => {
    const db = dbComoSql()
    // Cena del sábado con 36 de 40.
    db.reservas.push({ id: 'x', fecha: '2026-12-12', hora: '21:00', comensales: 36, telefono: '699999999', call_id: 'otra', estado: 'confirmada' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    const args = { fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }
    expect((await reservar({ ...peticion(args, call), deps: d })).body.ok).toBe(true)

    // «Mejor a las 21:00» con reservar -> ya_reservado_en_llamada, y el agente debe usar cambiar.
    const r2 = await reservar({ ...peticion({ ...args, hora: '21:00' }, call), deps: d })
    expect(r2.body.motivo).toBe('ya_reservado_en_llamada')
    expect(r2.body.mensaje_para_agente).toMatch(/cambiar/)
    expect(r2.body.mensaje_para_agente).not.toMatch(/primero cancela/)
    // Mientras tanto otra llamada se lleva las 4 últimas plazas de la cena.
    expect((await reservar({ ...peticion({ ...args, hora: '21:30', telefono: '633445566', nombre: 'Luis' }), deps: d })).body.ok).toBe(true)
    await espera()
    d.avisar.mockClear()

    const r3 = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '21:00', comensales: 4 }, call),
      deps: d,
    })
    expect(r3.body.ok).toBe(false)
    expect(r3.body.motivo).toBe('sin_aforo')
    expect(r3.body.mensaje_para_agente).toMatch(/sigue teniendo su reserva/)
    // Conserva la de las 14:00 (el cambio es atómico).
    const mias = db.reservas.filter((r) => r.call_id === call.call_id && r.estado === 'confirmada')
    expect(mias.map((r) => r.hora)).toEqual(['14:00'])
    await espera()
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('sube de 4 a 6 en el mismo turno (32 ajenos + sus 4): reservar guía a «cambiar» y cambiar a 6 entra (32+6=38 ≤ 40)', async () => {
    const db = dbComoSql()
    db.reservas.push({ id: 'x', fecha: '2026-12-12', hora: '14:30', comensales: 32, telefono: '699999999', call_id: 'otra', estado: 'confirmada' })
    const d = deps(db)
    const call = { call_id: nuevoCallId() }
    const args = { fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }
    expect((await reservar({ ...peticion(args, call), deps: d })).body.ok).toBe(true)
    // Con reservar: ya_reservado_en_llamada ANTES de mirar el aforo (no «no hay sitio»).
    const r2 = await reservar({ ...peticion({ ...args, comensales: 6 }, call), deps: d })
    expect(r2.body.motivo).toBe('ya_reservado_en_llamada')
    expect(r2.body.mensaje_para_agente).toMatch(/cambiar/)
    // Con cambiar: el aforo se cuenta sin su reserva vieja. Cabe.
    const r3 = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '14:00', fecha_texto: 'el sábado', hora: '14:00', comensales: 6 }, call),
      deps: d,
    })
    expect(r3.body.ok).toBe(true)
    const mias = db.reservas.filter((r) => r.call_id === call.call_id && r.estado === 'confirmada')
    expect(mias.map((r) => r.comensales)).toEqual([6])
    const turno = db.reservas.filter((r) => r.estado === 'confirmada' && r.fecha === '2026-12-12' && r.hora < '16:00')
    expect(turno.reduce((s, r) => s + r.comensales, 0)).toBe(38)
  })

  it('reservó con el teléfono dictado; cancelar sin teléfono en la misma llamada la encuentra por call_id', async () => {
    const db = dbComoSql()
    const d = deps(db)
    const call = { call_id: nuevoCallId(), from_number: '+34611223344' }
    const args = { fecha_texto: 'el sábado', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622 33 44 55' }
    expect((await reservar({ ...peticion(args, call), deps: d })).body.ok).toBe(true)

    // Misma llamada: el agente ya «sabe» el teléfono y llama a cancelar solo con el día.
    const c = await cancelar({ ...peticion({ fecha_texto: 'el sábado' }, call), deps: d })
    // La reserva es de ESTA llamada (call_id) aunque se guardó con el dictado: se cancela.
    expect(c.body.canceladas).toBe(1)
    expect(c.body.pendiente_restaurante).not.toBe(true)
    await espera()
    expect(tipos(d)).toEqual(['nueva', 'cancelada'])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('P5 · fechas habladas que acaban en el día equivocado', () => {
  it('«mañana» comprobado a las 23:59 y reservado a las 00:00 del día siguiente: se reserva otro día', async () => {
    const db = dbComoSql()
    const call = { call_id: nuevoCallId() }
    const args = { fecha_texto: 'mañana', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '622334455' }
    // Sábado 23:59:40 Madrid -> disponibilidad dice «domingo 13».
    const d1 = deps(db, { ahora: () => new Date('2026-12-12T22:59:40Z') })
    const disp = await disponibilidad({ ...peticion(args, call), deps: d1 })
    expect(disp.body.fecha).toBe('2026-12-13')
    // 30 s después (ya domingo 00:00:10) el agente llama a reservar con el mismo «mañana».
    const d2 = deps(db, { ahora: () => new Date('2026-12-12T23:00:10Z') })
    const r = await reservar({ ...peticion(args, call), deps: d2 })
    expect(r.body.ok).toBe(true)
    // El cliente oyó «domingo 13»; la reserva queda el lunes 14.
    expect(r.body.fecha).toBe(disp.body.fecha)
  })

  it('«el sábado que viene» dicho un sábado por la mañana no puede ser HOY', () => {
    expect(resolverFecha('el sábado que viene', SABADO_11H, { local: DEMO })).not.toBe('2026-12-12')
  })
})
