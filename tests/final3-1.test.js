// Revisión adversaria FINAL 3-1 (seguridad + reglas que no se negocian).
// Las pruebas que fallan describen un problema real (ver el informe); aquí NO se arregla código.
//
// Regla: «nunca se promete al cliente una llamada del restaurante si el aviso no ha salido».
// Los mensajes de los demás caminos de fallo SIN aviso (cancelar, cambiar, recado) condicionan la
// promesa a que recado devuelva ok:true. Estos tres no: mandan decir «le llamará» sin condición.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { crearServidor } from '../servidor/index.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { ErrorBase } from '../servidor/lib/db.js'

const CLAVE = 'key_retell_final3'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z')

const DEMO = {
  id: 'local-demo',
  nombre: 'La Demo',
  retell_agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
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
}

const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`

function cuerpo(args, callId) {
  return JSON.stringify({
    name: 'x',
    args,
    call: { call_id: callId, agent_id: 'agent_demo', to_number: NUMERO_LOCAL, from_number: '+34611223344', call_type: 'phone_call' },
  })
}

// Promete una llamada del restaurante sin condicionarla a que recado devuelva ok:true.
const prometeSinCondicion = (m) => /le llamar[áa]/i.test(m) && !/ok:true/.test(m)

function depsSinAviso(db) {
  return {
    db,
    // El aviso no sale por ningún canal y no hay guardia «*»: el restaurante NO se ha enterado.
    avisar: vi.fn(async () => ({ sms: false, correo: false })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
}

describe('nunca prometer «el restaurante le llamará» si el aviso no ha salido', () => {
  it('reservar: la base cae y el sin_confirmar NO sale -> el mensaje no puede prometer la llamada sin condición', async () => {
    const deps = depsSinAviso({
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async () => {
        throw new ErrorBase('timeout')
      }),
    })
    const raw = cuerpo({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Ana' }, 'call_f3_reservar')
    const r = await reservar({ rawBody: raw, headers: { 'x-retell-signature': firmar(raw) }, deps })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(deps.avisar).toHaveBeenCalled() // se intentó y no salió
    expect(prometeSinCondicion(r.body.mensaje_para_agente)).toBe(false)
  })

  it('disponibilidad: la base cae -> el mensaje no puede prometer la llamada sin condición', async () => {
    const deps = depsSinAviso({
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => {
        throw new ErrorBase('timeout')
      }),
    })
    const raw = cuerpo({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 4 }, 'call_f3_disp')
    const r = await disponibilidad({ rawBody: raw, headers: { 'x-retell-signature': firmar(raw) }, deps })
    expect(r.body.cabe).toBe(false)
    expect(r.body.motivo).toBe('error')
    expect(prometeSinCondicion(r.body.mensaje_para_agente)).toBe(false)
  })

  describe('500 del servidor (excepción inesperada en una ruta)', () => {
    let servidor
    afterEach(async () => {
      servidor?.closeAllConnections?.()
      if (servidor) await new Promise((ok) => servidor.close(ok))
      servidor = null
    })

    it('el 500 no promete la llamada sin condición (ni siquiera cuando lo que falló fue /retell/recado)', async () => {
      const deps = {
        db: { obtenerLocalPorNumero: vi.fn(async () => DEMO) },
        avisar: vi.fn(async () => ({ sms: true, correo: true })),
        env: { RETELL_API_KEY: CLAVE },
        ahora: () => {
          throw new Error('reloj_roto') // cualquier excepción no prevista dentro de la ruta
        },
      }
      servidor = crearServidor(deps)
      await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
      const raw = cuerpo({ nombre: 'Ana', telefono: '611223344', texto: 'hola', tipo: 'sin_confirmar' }, 'call_f3_500')
      const res = await fetch(`http://127.0.0.1:${servidor.address().port}/retell/recado`, {
        method: 'POST',
        body: raw,
        headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(raw) },
      })
      const json = await res.json()
      expect(res.status).toBe(500)
      expect(json.ok).toBe(false)
      expect(prometeSinCondicion(json.mensaje_para_agente)).toBe(false)
    })
  })
})
