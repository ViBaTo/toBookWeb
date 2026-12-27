// Revisión adversaria FINAL 3-0 (producto): ¿promete el agente una llamada que no llegará?
// ¿se pierde una nota de alergia? Cada prueba describe lo que DEBERÍA pasar; las que fallan
// son problemas reales (ver informe). No se arregla código aquí.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'

import { reservar } from '../servidor/rutas/reservar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { cambiar } from '../servidor/rutas/cambiar.js'

const CLAVE = 'key_retell_final3_0'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 Madrid

const DEMO = Object.freeze({
  id: 'local-final3-0',
  nombre: 'La Demo',
  retell_agent_id: 'agent_final3_0',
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
const nuevoCallId = () => `call_final3_0_${Date.now()}_${++n}`
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: nuevoCallId(), agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}

function deps(db, extra = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: false, correo: false })), // ningún canal sale
    env: { RETELL_API_KEY: CLAVE }, // sin LOCALES_RESPALDO: no hay guardia
    ahora: () => new Date(SABADO_11H),
    ...extra,
  }
}

afterEach(() => vi.restoreAllMocks())

// Una promesa de llamada sin condición: «di al cliente que el restaurante le llamará» sin un
// «SOLO si recado devuelve/responde ok:true».
const prometeSinCondicion = (m) => /le llamará/.test(m) && !/(SOLO|Solo|solo) si .{0,20}recado .{0,10}(devuelve|responde) ok:true/i.test(m)

describe('F3-0-1 · fallo del sistema y el aviso NO sale: no se promete la llamada antes de que recado salga', () => {
  it('reservar: base caída al guardar y aviso sin canal -> el mensaje condiciona la promesa a recado ok:true', async () => {
    const db = {
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => []),
      reservaDeLlamada: vi.fn(async () => null),
      reservar: vi.fn(async () => {
        throw new Error('red')
      }),
    }
    const d = deps(db)
    const r = await reservar({
      ...peticion({ fecha_texto: 'el domingo', hora: '21:00', comensales: 4, nombre: 'Ana' }),
      deps: d,
    })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    // Hoy: «Usa recado con tipo sin_confirmar (...) y di al cliente que el restaurante le llamará
    // para confirmarla.» El agente puede decirlo junto a la llamada a recado y, si recado también
    // falla, el cliente espera una llamada que nadie va a hacer. Los mensajes equivalentes de
    // cancelar y cambiar ya dicen «Si recado responde ok:true, di…; si no, pide disculpas».
    expect(prometeSinCondicion(r.body.mensaje_para_agente)).toBe(false)
  })

  it('disponibilidad: base caída -> tampoco promete la llamada sin condición', async () => {
    const db = {
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => {
        throw new Error('red')
      }),
    }
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'el domingo', hora: '21:00', comensales: 4 }), deps: deps(db) })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(prometeSinCondicion(r.body.mensaje_para_agente)).toBe(false)
  })
})

describe('F3-0-2 · añadir una nota (alergia) a una reserva de dentro de menos de la antelación mínima', () => {
  it('la nota llega a la reserva o al restaurante; no se contesta «hace falta más antelación» ni se ofrecen otras horas', async () => {
    // Reserva de HOY a las 14:00 (hecha antes). Son las 13:15 en Madrid: el cliente llama para
    // decir que uno es celíaco. Guion paso 4 «AÑADIR UNA NOTA»: cambiar con la misma hora y personas.
    const db = {
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => [{ fecha: '2026-12-12', hora: '14:00', comensales: 4 }]),
      cambiar: vi.fn(async () => ({
        ok: true, reserva_id: 'r1', existente: true, sin_cambios: true, notas_actualizadas: true, notas: 'celíaco',
        fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '611223344',
        anterior: { id: 'r1', fecha: '2026-12-12', hora: '14:00', comensales: 4 },
      })),
    }
    const d = deps(db, {
      avisar: vi.fn(async () => ({ sms: true, correo: true })),
      ahora: () => new Date('2026-12-12T12:15:00Z'), // 13:15 Madrid
    })
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'hoy', hora_original: '14:00', hora: '14:00', comensales: 4, notas: 'uno es celíaco' }),
      deps: d,
    })
    await new Promise((res) => setTimeout(res, 20))
    const notaLlego =
      db.cambiar.mock.calls.length > 0 ||
      d.avisar.mock.calls.some(([, datos]) => JSON.stringify(datos).includes('celíaco'))
    // Hoy: motivo 'poca_antelacion', no toca la base ni avisa, y el mensaje dice «Hace falta más
    // antelación para esa hora… Ofrece estas alternativas… vuelve a llamar a cambiar», es decir,
    // propone MOVER la reserva al cliente que solo quería avisar de una alergia.
    expect(r.body.motivo).not.toBe('poca_antelacion')
    expect(notaLlego).toBe(true)
  })
})
