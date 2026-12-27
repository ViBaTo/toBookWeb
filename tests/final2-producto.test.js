// Revisión adversaria FINAL 2 (tareas 1-4) — reglas del producto.
// Cada prueba describe lo que DEBERÍA pasar. Las que fallan son problemas reales (ver informe).

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'

import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'

const CLAVE = 'key_retell_final2'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-final2',
  nombre: 'La Demo',
  retell_agent_id: 'agent_final2',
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
const nuevoCallId = () => `call_final2_${Date.now()}_${++n}`
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

// Base falsa que imita el SQL (tobook_reservar / tobook_cancelar / tobook_cambiar).
function dbComoSql() {
  const reservas = []
  const confirmadas = () => reservas.filter((r) => r.estado === 'confirmada')
  const vista = (r) => ({ fecha: r.fecha, hora: r.hora, comensales: r.comensales })
  return {
    reservas,
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
    ocupacion: vi.fn(async () => confirmadas().map(vista)),
    reservaDeLlamada: vi.fn(async () => null),
    reservar: vi.fn(async (p) => {
      const previa = confirmadas().find((r) => r.call_id === p.call_id)
      if (previa) return { ok: false, motivo: 'ya_reservado_en_llamada', reserva: vista(previa) }
      const ocupado = confirmadas()
        .filter((r) => r.fecha === p.fecha && r.hora >= p.desde && r.hora < p.hasta)
        .reduce((s, r) => s + r.comensales, 0)
      if (ocupado + p.comensales > p.aforo) return { ok: false, motivo: 'sin_aforo' }
      const r = { id: `r${reservas.length + 1}`, ...p, estado: 'confirmada' }
      reservas.push(r)
      return { ok: true, reserva_id: r.id, existente: false }
    }),
    cancelar: vi.fn(async (_l, fecha, tel, { hora = null, call_id = null } = {}) => {
      const delDia = confirmadas().filter(
        (r) => r.fecha === fecha && ((tel && r.telefono === tel) || (call_id && r.call_id === call_id))
      )
      const elegidas = delDia.filter((r) => hora === null || r.hora === hora)
      if (elegidas.length !== 1) return { ok: true, canceladas: 0, reservas: [], opciones: delDia.map(vista) }
      elegidas[0].estado = 'cancelada'
      return { ok: true, canceladas: 1, reservas: elegidas.map(vista), opciones: [] }
    }),
    cambiar: vi.fn(async () => {
      throw new Error('no debería llegar a la base')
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

afterEach(() => vi.restoreAllMocks())

// ─────────────────────────────────────────────────────────────────────────────
describe('F2-1 · número oculto: el pseudo-número de Twilio se toma como «teléfono de confianza»', () => {
  // Twilio entrega las llamadas con número oculto con From = +266696687 («ANONYMOUS» en el teclado).
  // Todos los que llaman con número oculto comparten ese «número».
  it('un desconocido con número oculto cancela la reserva de OTRO cliente que también llamó con número oculto', async () => {
    // Flujo cambiado a propósito (arreglo F2-1): sin teléfono dictado y con número oculto, reservar
    // ya NO guarda el pseudo-número: pide un teléfono. Ana lo dicta y la reserva queda a su número.
    // La intención de la prueba es la misma: otra persona con número oculto no ve ni anula lo de Ana.
    const d = deps()
    const sinTel = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana' }, { from_number: '+266696687' }),
      deps: d,
    })
    expect(sinTel.body.ok).toBe(false)
    expect(sinTel.body.motivo).toBe('telefono_no_valido')
    expect(d.db.reservas).toHaveLength(0)

    const r1 = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '611 22 33 44' }, { from_number: '+266696687' }),
      deps: d,
    })
    expect(r1.body.ok).toBe(true)
    expect(d.db.reservas[0].telefono).toBe('611223344') // nunca 266696687

    const r2 = await cancelar({
      ...peticion({ fecha_texto: 'el sábado' }, { from_number: '+266696687' }),
      deps: d,
    })
    // Otra persona, otra llamada: no puede ni ver ni anular la reserva de Ana.
    expect(r2.body.canceladas).toBe(0)
    expect(d.db.reservas[0].estado).toBe('confirmada')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('F2-2 · cambiar rechazado por las reglas del local: el mensaje no dice cómo aplicar la alternativa', () => {
  it('ofrece alternativas sin decir «vuelve a llamar a cambiar»; si el agente usa reservar, el cliente queda con DOS reservas', async () => {
    const db = dbComoSql()
    // Reserva de una llamada anterior desde este mismo móvil: sábado 21:00 para 4.
    db.reservas.push({
      id: 'vieja', local_id: DEMO.id, fecha: '2026-12-12', hora: '21:00', comensales: 4,
      nombre: 'Ana', telefono: '611223344', call_id: 'call_antigua', estado: 'confirmada',
    })
    const d = deps(db)
    const c = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '21:00', fecha_texto: 'el sábado', hora: '23:45', comensales: 4 }),
      deps: d,
    })
    expect(c.body.ok).toBe(false)
    expect(c.body.motivo).toBe('fuera_de_horario')
    expect(c.body.alternativas.length).toBeGreaterThan(0)

    // Lo que hace un agente que sigue el mensaje literal («Ofrece estas alternativas»): reservar la
    // alternativa. Resultado: ok:true «Reserva CONFIRMADA» y la vieja sigue viva (dos mesas).
    const alt = c.body.alternativas[0]
    const r = await reservar({
      ...peticion({ fecha_texto: alt.fecha, hora: alt.hora, comensales: 4, nombre: 'Ana' }),
      deps: d,
    })
    const vivas = db.reservas.filter((x) => x.estado === 'confirmada')
    expect({ ok: r.body.ok, vivas: vivas.length }).toEqual({ ok: true, vivas: 2 }) // así está hoy

    // Lo que debería decir el mensaje de cambiar (igual que en la rama sin_aforo):
    expect(c.body.mensaje_para_agente).toMatch(/cambiar/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('F2-3 · aviso sin_confirmar que no sale: no hay escalado a la guardia «*»', () => {
  it('la base falla al guardar y el aviso al local no sale por ningún canal: debería intentarse con la guardia', async () => {
    const db = dbComoSql()
    db.reservar = vi.fn(async () => {
      const e = new Error('base: timeout')
      e.name = 'ErrorBase'
      e.codigo = 'timeout'
      throw e
    })
    const guardia = { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' }
    const d = deps(db, {
      env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: JSON.stringify({ '*': guardia }) },
      // El local tiene el móvil mal y el correo rebota: no sale nada. La guardia sí funciona.
      avisar: vi.fn(async (destino) =>
        destino?.telefono_aviso === guardia.telefono_aviso ? { sms: true, correo: true } : { sms: false, correo: false }
      ),
    })
    const r = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 4, nombre: 'Ana' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    // Regla 1: el pedido «sin confirmar» (y posiblemente guardado: dudosa) tiene que llegar a alguien.
    const destinos = d.avisar.mock.calls.map((c) => c[0]?.telefono_aviso)
    expect(destinos).toContain(guardia.telefono_aviso)
  })
})
