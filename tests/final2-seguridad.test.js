// Revisión adversaria FINAL 2 (seguridad). Pruebas que intentan tumbar el servidor.
// Las que fallan describen un problema real (ver el informe de la revisión); no se arregla código aquí.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { createHmac } from 'node:crypto'
import net from 'node:net'
import { crearServidor } from '../servidor/index.js'
import { telefonosDeLlamada } from '../servidor/lib/comun.js'
import { leerTelefono } from '../servidor/lib/telefono.js'

const CLAVE = 'key_retell_final2'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado, 11:00 Madrid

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

let deps
let servidor
let base
let puerto

beforeAll(async () => {
  deps = {
    db: {
      obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? DEMO : null)),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'res-1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })),
      cancelar: vi.fn(async () => ({ ok: true, canceladas: 0, reservas: [], opciones: [] })),
    },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(AHORA),
  }
  servidor = crearServidor(deps)
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
  puerto = servidor.address().port
  base = `http://127.0.0.1:${puerto}`
})

afterAll(async () => {
  servidor.closeAllConnections?.()
  await new Promise((ok) => servidor.close(ok))
})

beforeEach(() => {
  for (const f of Object.values(deps.db)) f.mockClear()
  deps.avisar.mockClear()
})

async function post(ruta, raw) {
  const res = await fetch(base + ruta, {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(raw) },
  })
  const texto = await res.text()
  let json = null
  try {
    json = JSON.parse(texto)
  } catch {
    /* nada */
  }
  return { status: res.status, json }
}

describe('teléfono de confianza: números que NO identifican a una persona', () => {
  // Twilio (y los operadores) entregan las llamadas con número oculto con pseudo-números fijos:
  // Anonymous -> +266696687, Restricted -> +7378742833, Unavailable -> +8686824825.
  // Todos los que llaman con número oculto comparten ese «teléfono».
  for (const pseudo of ['+266696687', '+7378742833', '+8686824825']) {
    it(`${pseudo} (número oculto) no debe valer como teléfono de confianza`, () => {
      const t = telefonosDeLlamada({ from_number: pseudo, args: {} })
      expect(t.busqueda).toBeNull()
    })
  }

  it('dos clientes con número oculto: el segundo NO debe poder buscar/cancelar por el «teléfono» del primero', async () => {
    const raw = JSON.stringify({
      name: 'cancelar',
      args: { fecha_texto: 'el sábado 19' },
      call: { call_type: 'phone_call', call_id: 'call_oculto_2', agent_id: 'agent_demo', to_number: NUMERO_LOCAL, from_number: '+266696687' },
    })
    const r = await post('/retell/cancelar', raw)
    expect(r.status).toBe(200)
    // La base solo debe recibir null (= solo lo de esta llamada), nunca el pseudo-número compartido.
    for (const c of deps.db.cancelar.mock.calls) expect(c[2] ?? null).toBeNull()
  })

  it('reservar sin teléfono dictado desde número oculto no debe guardar el pseudo-número como teléfono del cliente', async () => {
    const raw = JSON.stringify({
      name: 'reservar',
      args: { fecha_texto: 'el sábado 19', hora: '21:00', comensales: 2, nombre: 'Ana' },
      call: { call_type: 'phone_call', call_id: 'call_oculto_1', agent_id: 'agent_demo', to_number: NUMERO_LOCAL, from_number: '+266696687' },
    })
    const r = await post('/retell/reservar', raw)
    expect(r.json.ok).not.toBe(true)
  })

  it('un móvil extranjero de 6 cifras (Nueva Caledonia +687) no debe coincidir con un móvil español 687…', () => {
    const extranjero = telefonosDeLlamada({ from_number: '+687751234', args: {} })
    const espanol = leerTelefono('687 75 12 34')
    expect(espanol.valido).toBe(true)
    // Hoy los dos normalizan a '687751234': quien llame desde +687 75 12 34 ve, cancela y cambia
    // las reservas guardadas con el móvil español 687 751 234.
    expect(extranjero.busqueda).not.toBe(espanol.telefono)
  })
})

describe('cuerpo: una petición SIN firma no debería poder retener memoria', () => {
  it('sin cabecera X-Retell-Signature y Content-Length de 3 MB: se rechaza sin esperar al cuerpo', async () => {
    const inicio = Date.now()
    const respuesta = await new Promise((ok) => {
      const s = net.connect(puerto, '127.0.0.1', () => {
        s.write(
          'POST /retell/reservar HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n' +
            `Content-Length: ${3 * 1024 * 1024}\r\n\r\n` +
            '{"a":'
        )
      })
      let datos = ''
      s.on('data', (d) => {
        datos += d
      })
      const fin = setTimeout(() => {
        s.destroy()
        ok(datos)
      }, 1500)
      s.on('close', () => {
        clearTimeout(fin)
        ok(datos)
      })
    })
    // Hoy no contesta: el servidor espera (hasta requestTimeout) a recibir los 3 MB antes de mirar la firma.
    expect(respuesta).toMatch(/^HTTP\/1\.1 401/)
    expect(Date.now() - inicio).toBeLessThan(1500)
  })
})

describe('recado: el mismo recado repetido en la misma llamada', () => {
  it('Retell/el agente repite el MISMO recado 3 veces -> el restaurante debería recibir 1 SMS, no 3', async () => {
    const raw = JSON.stringify({
      name: 'recado',
      args: { tipo: 'recado', nombre: 'Proveedor', telefono: '600112233', texto: 'Llamen al proveedor de bebidas' },
      call: { call_type: 'phone_call', call_id: 'call_recado_rep', agent_id: 'agent_demo', to_number: NUMERO_LOCAL, from_number: '+34600112233' },
    })
    for (let i = 0; i < 3; i++) await post('/retell/recado', raw)
    expect(deps.avisar).toHaveBeenCalledTimes(1)
  })
})
