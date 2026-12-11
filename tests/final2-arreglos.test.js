// Arreglos de la revisión final 2: número oculto, mensaje de cambiar, avisos de emergencia a la
// guardia «*». Complementa final2-producto / final2-seguridad con los casos vecinos.

import { describe, it, expect, vi } from 'vitest'
import { createHmac } from 'node:crypto'

import { leerTelefono, esNumeroOculto, telefonoParaAviso, NUMEROS_OCULTOS } from '../servidor/lib/telefono.js'
import { desdeDonde, telefonosDeLlamada } from '../servidor/lib/comun.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'
import { recado } from '../servidor/rutas/recado.js'

const CLAVE = 'key_arreglos_final2'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z')
const LOCAL = Object.freeze({
  id: 'local-arreglos',
  nombre: 'La Demo',
  retell_agent_id: 'agent_arreglos',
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
const GUARDIA = { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' }

let n = 0
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: `call_arreglos_${Date.now()}_${++n}`, agent_id: LOCAL.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}
const errorBase = () => {
  const e = new Error('base: timeout')
  e.name = 'ErrorBase'
  e.codigo = 'timeout'
  return e
}
// El local no recibe nada por ningún canal; la guardia sí.
const avisarSoloGuardia = () =>
  vi.fn(async (destino) => (destino?.telefono_aviso === GUARDIA.telefono_aviso ? { sms: true, correo: true } : { sms: false, correo: false }))

function deps(db, extra = {}) {
  return {
    db: { obtenerLocalPorNumero: vi.fn(async () => LOCAL), ocupacion: vi.fn(async () => []), ...db },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: JSON.stringify({ '*': GUARDIA }) },
    ahora: () => new Date(SABADO_11H),
    ...extra,
  }
}

describe('número oculto', () => {
  it('ningún pseudo-número vale como teléfono, con o sin «+», y no se devuelve como teléfono', () => {
    for (const d of NUMEROS_OCULTOS) {
      for (const texto of [`+${d}`, `00${d}`, d]) {
        expect(esNumeroOculto(texto)).toBe(true)
        expect(leerTelefono(texto)).toMatchObject({ telefono: null, valido: false })
        expect(telefonosDeLlamada({ from_number: texto, args: {} }).busqueda).toBeNull()
      }
    }
  })

  it('un móvil real sigue valiendo (el arreglo no toca los números normales)', () => {
    expect(leerTelefono('+34 611 22 33 44')).toEqual({ telefono: '611223344', valido: true })
    expect(esNumeroOculto('+34611223344')).toBe(false)
  })

  it('aviso de emergencia: el pseudo-número no sale como teléfono al que llamar', () => {
    expect(telefonoParaAviso(null, '+266696687')).toEqual({ telefono: null, valido: false, deLaLlamada: false })
  })

  it('al restaurante se le dice «número oculto», no +266696687', () => {
    expect(desdeDonde({ from_number: '+266696687' })).toBe('número oculto')
    expect(desdeDonde({ from_number: '+34611223344' })).toBe('+34611223344')
  })

  it('reservar sin teléfono desde número oculto pide el teléfono y no toca la base', async () => {
    const d = deps({ reservar: vi.fn() })
    const r = await reservar({
      ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana' }, { from_number: '+7378742833' }),
      deps: d,
    })
    expect(r.body).toMatchObject({ ok: false, motivo: 'telefono_no_valido' })
    expect(r.body.mensaje_para_agente).toMatch(/Pide un teléfono/)
    expect(d.db.reservar).not.toHaveBeenCalled()
  })
})

describe('cambiar: la alternativa se aplica con cambiar, nunca con reservar', () => {
  it('rechazo por reglas (fuera_de_horario) con alternativas', async () => {
    const d = deps({ cambiar: vi.fn() })
    const c = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '21:00', fecha_texto: 'el sábado', hora: '23:45', comensales: 4 }),
      deps: d,
    })
    expect(c.body.motivo).toBe('fuera_de_horario')
    expect(c.body.mensaje_para_agente).toMatch(/vuelve a llamar a cambiar/)
    expect(c.body.mensaje_para_agente).toMatch(/NO uses reservar/)
    expect(d.db.cambiar).not.toHaveBeenCalled()
  })

  it('sin_aforo de la base: también dice que no use reservar', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: false, motivo: 'sin_aforo', anterior: { fecha: '2026-12-12', hora: '21:00' } })) })
    const c = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '21:00', fecha_texto: 'el sábado', hora: '22:00', comensales: 4 }),
      deps: d,
    })
    expect(c.body.motivo).toBe('sin_aforo')
    expect(c.body.mensaje_para_agente).toMatch(/NO uses reservar/)
  })
})

describe('avisos de emergencia: si al local no le llega, a la guardia «*»', () => {
  it('cancelar con la base caída', async () => {
    const d = deps({ cancelar: vi.fn(async () => { throw errorBase() }) }, { avisar: avisarSoloGuardia() })
    const r = await cancelar({ ...peticion({ fecha_texto: 'el sábado' }), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(d.avisar.mock.calls.map((c) => c[0]?.telefono_aviso)).toEqual([LOCAL.telefono_aviso, GUARDIA.telefono_aviso])
    expect(d.avisar.mock.calls[1][0].nombre).toContain(LOCAL.nombre) // la guardia sabe de qué local es
    expect(r.body.mensaje_para_agente).not.toMatch(/NO ha recibido/)
  })

  it('cambiar con la base caída', async () => {
    const d = deps({ cambiar: vi.fn(async () => { throw errorBase() }) }, { avisar: avisarSoloGuardia() })
    const r = await cambiar({
      ...peticion({ fecha_original_texto: 'el sábado', hora_original: '21:00', fecha_texto: 'el sábado', hora: '22:00', comensales: 4 }),
      deps: d,
    })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(d.avisar.mock.calls.map((c) => c[0]?.telefono_aviso)).toContain(GUARDIA.telefono_aviso)
  })

  it('recado del agente', async () => {
    const d = deps({}, { avisar: avisarSoloGuardia() })
    const r = await recado({ ...peticion({ tipo: 'recado', nombre: 'Ana', texto: 'Llámenme' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(d.avisar.mock.calls.map((c) => c[0]?.telefono_aviso)).toEqual([LOCAL.telefono_aviso, GUARDIA.telefono_aviso])
  })

  it('si el local avisar LANZA, también se intenta la guardia', async () => {
    const avisar = vi.fn(async (destino) => {
      if (destino?.telefono_aviso === GUARDIA.telefono_aviso) return { sms: true, correo: false }
      throw new Error('twilio caído')
    })
    const d = deps({ reservar: vi.fn(async () => { throw errorBase() }) }, { avisar })
    const r = await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(avisar).toHaveBeenCalledTimes(2)
    expect(r.body.mensaje_para_agente).not.toMatch(/Usa recado/)
  })

  it('si el «local» ya es la guardia (agente sin local), no se manda dos veces al mismo destino', async () => {
    const avisar = vi.fn(async () => ({ sms: false, correo: false }))
    const d = deps({ obtenerLocalPorNumero: vi.fn(async () => null) }, { avisar })
    const r = await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(avisar).toHaveBeenCalledTimes(1)
  })

  it('sin guardia configurada: solo el local, y el agente sabe que el aviso no salió', async () => {
    const avisar = vi.fn(async () => ({ sms: false, correo: false }))
    const d = deps({ reservar: vi.fn(async () => { throw errorBase() }) }, { avisar, env: { RETELL_API_KEY: CLAVE } })
    const r = await reservar({ ...peticion({ fecha_texto: 'el sábado', hora: '21:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(avisar).toHaveBeenCalledTimes(1)
    expect(r.body.mensaje_para_agente).toMatch(/Usa recado/)
  })
})
