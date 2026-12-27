// Cierre de la fase 0: lo que pidieron la última revisión de seguridad (A), el guion del agente (B)
// y los menores de las revisiones (C). Las de A que tumban el servidor de verdad están en
// tests/final2-seguridad.test.js; aquí van sus casos vecinos y el contrato con el SQL.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import net from 'node:net'

import { normalizarTelefono, leerTelefono, esTelefonoValido } from '../servidor/lib/telefono.js'
import {
  telefonosDeLlamada, desdeDonde, localDeRespaldo, mensajeNoCabe, horaHablada,
} from '../servidor/lib/comun.js'
import { resolverFecha } from '../servidor/lib/fechas.js'
import { avisar } from '../servidor/lib/aviso.js'
import { crearServidor, MAX_CUERPO } from '../servidor/index.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { cancelar } from '../servidor/rutas/cancelar.js'
import { cambiar } from '../servidor/rutas/cambiar.js'
import { recado } from '../servidor/rutas/recado.js'

const SQL = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
const GUION = readFileSync(new URL('../agente/guion-restaurante.md', import.meta.url), 'utf8')

const CLAVE = 'key_cierre'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const SABADO_11H = new Date('2026-12-12T10:00:00Z') // sábado 12-dic, 11:00 en Madrid
const LOCAL = Object.freeze({
  id: 'local-cierre',
  nombre: 'La Demo',
  retell_agent_id: 'agent_cierre',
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
    call: { call_type: 'phone_call', call_id: `call_cierre_${Date.now()}_${++n}`, agent_id: LOCAL.retell_agent_id, to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}
function deps(db = {}, extra = {}) {
  return {
    db: { obtenerLocalPorNumero: vi.fn(async (n) => (n === NUMERO_LOCAL ? LOCAL : null)), ocupacion: vi.fn(async () => []), ...db },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE, LOCALES_RESPALDO: JSON.stringify({ '*': GUARDIA }) },
    ahora: () => new Date(SABADO_11H),
    ...extra,
  }
}
const HHMM = /\b\d{1,2}:\d{2}\b/
const espera = () => new Promise((r) => setTimeout(r, 0))

// ─── A1 · teléfonos extranjeros cortos ───────────────────────────────────────────────

describe('A1 · un número extranjero nunca es igual a uno español', () => {
  it.each([
    ['+687 75 12 34', '+687751234'], // Nueva Caledonia (6 cifras): «687751234» sería un móvil español
    ['00687751234', '+687751234'],
    ['+676 12345', '+67612345'], // Tonga
    ['+44 20 7946 0958', '+442079460958'],
    ['0044 20 7946 0958', '+442079460958'],
    ['(+34) 961 23 45 67', '961234567'],
    ['+34 600 11 22 33', '600112233'],
    ['0034600112233', '600112233'],
    ['34600112233', '600112233'],
    ['600112233', '600112233'],
  ])('%s -> %s', (entrada, esperado) => {
    expect(normalizarTelefono(entrada)).toBe(esperado)
  })

  it('ningún extranjero normalizado tiene forma de número español (9 cifras que empiezan por 6-9)', () => {
    for (const t of ['+687751234', '+676612345', '+689912345', '+3516123456', '+1 600 112 233', '+44 7700 900123', '00687 75 12 34']) {
      const x = normalizarTelefono(t)
      expect(x.startsWith('+')).toBe(true)
      expect(x).not.toMatch(/^[6-9][0-9]{8}$/)
    }
  })

  it('el de la llamada (+687…) y el móvil español 687… no coinciden: cancelar/cambiar no ven reservas ajenas', () => {
    const ext = telefonosDeLlamada({ from_number: '+687751234', args: {} })
    expect(ext.busqueda).toBe('+687751234')
    expect(ext.busqueda).not.toBe(leerTelefono('687 75 12 34').telefono)
  })

  it('validez: español 9 cifras; extranjero con «+» de 6 a 15 cifras', () => {
    expect(leerTelefono('+687 75 12 34')).toEqual({ telefono: '+687751234', valido: true })
    expect(esTelefonoValido('+442079460958')).toBe(true)
    expect(esTelefonoValido('442079460958')).toBe(false) // sin prefijo no se sabe de dónde es
    expect(esTelefonoValido('+12345')).toBe(false) // 5 cifras
    expect(esTelefonoValido('+0123456789')).toBe(false)
    expect(leerTelefono('+34 611 22 33 4').valido).toBe(false)
  })

  it('reservar desde +687… guarda «+687751234» (el restaurante ve el prefijo al devolver la llamada)', async () => {
    const d = deps({ reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'r1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })) })
    const r = await reservar({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 2, nombre: 'Ana' }, { from_number: '+687751234' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(d.db.reservar.mock.calls[0][0].telefono).toBe('+687751234')
  })
})

describe('A1 · contrato de teléfono: el SQL normaliza EXACTAMENTE igual que telefono.js', () => {
  // Casos de la autocomprobación del SQL (bloque «do $$ … values (…) … $$» de la sección 1):
  // al aplicar el fichero, la base comprueba que tobook_normalizar_telefono da esto; aquí se
  // comprueba que telefono.js da lo mismo. Las dos reglas quedan atadas a la MISMA lista.
  const bloque = SQL.slice(SQL.indexOf('Autocomprobación del contrato de teléfono'))
  const valores = bloque.slice(bloque.indexOf('values'), bloque.indexOf(') as v(entrada, esperado)'))
  const casos = [...valores.matchAll(/\(\s*'([^']*)'\s*,\s*(?:'([^']*)'|(null))\s*\)/g)].map((m) => [m[1], m[3] ? null : m[2]])

  it('la lista del SQL se lee y trae los casos que importan', () => {
    const entradas = casos.map((c) => c[0])
    for (const imprescindible of ['+687751234', '00687751234', '+676 12345', '+44 20 7946 0958', '0044 20 7946 0958',
      '+34 600 11 22 33', '0034600112233', '34600112233', '600112233', '(+34) 961 23 45 67', '', '+266696687']) {
      expect(entradas).toContain(imprescindible)
    }
  })

  it('telefono.js da lo mismo que el SQL en cada caso de su autocomprobación', () => {
    expect(casos.length).toBeGreaterThanOrEqual(12)
    for (const [entrada, esperado] of casos) expect([entrada, normalizarTelefono(entrada)]).toEqual([entrada, esperado])
  })

  it('réplica de la regla SQL (paso a paso) = telefono.js, con más casos', () => {
    // Misma regla que el cuerpo de tobook_normalizar_telefono, escrita con las mismas operaciones
    // (regexp_replace, like, substr); si alguien cambia el SQL, también cambia esta réplica.
    expect(SQL).toMatch(/regexp_replace\(coalesce\(p_telefono, ''\), '\[\^0-9\+\]', '', 'g'\)/)
    const replicaSql = (p) => {
      const s = String(p ?? '').replace(/[^0-9+]/g, '')
      const digitos = s.replace(/[^0-9]/g, '')
      const intl = s.startsWith('+') || digitos.startsWith('00')
      const d = digitos.startsWith('00') ? digitos.slice(2) : digitos
      if (d === '') return null
      if (intl && d.startsWith('34')) return d.slice(2) === '' ? null : d.slice(2)
      if (intl) return '+' + d
      if (d.startsWith('34') && d.length === 11) return d.slice(2)
      return d
    }
    for (const t of ['+34', '0034', '+', '00', '+0034600112233', 'Tel: +44 20 7946', '600 + 11', '(+687) 751234',
      '+34 611 22 33 4', '61122334', '+ 34 600 112 233', 'abc', '+266696687', '00 266 696 687', '34 600']) {
      expect([t, normalizarTelefono(t)]).toEqual([t, replicaSql(t)])
    }
  })

  it('la base acepta y valida el formato «+» (columna, tobook_reservar, tobook_cambiar y número oculto)', () => {
    expect(SQL).not.toMatch(/!~ '\^\[0-9\]\{6,15\}\$'/)
    expect(SQL).toMatch(/tobook_reservas_telefono_digitos check \(telefono ~ '\^\(\\\+\[0-9\]\{6,15\}\|\[0-9\]\{6,15\}\)\$'\)/)
    expect(SQL).toMatch(/'\+266696687'/)
  })
})

// ─── A2 · cuerpo: rechazo inmediato ──────────────────────────────────────────────────

describe('A2 · peticiones que se rechazan sin esperar al cuerpo', () => {
  let servidor
  let puerto
  beforeAll(async () => {
    servidor = crearServidor(deps())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    puerto = servidor.address().port
  })
  afterAll(async () => {
    servidor.closeAllConnections?.()
    await new Promise((ok) => servidor.close(ok))
  })

  const enviarCrudo = (cabeceras, hastaQue = null) =>
    new Promise((ok) => {
      const s = net.connect(puerto, '127.0.0.1', () => {
        s.write(`POST /retell/reservar HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n${cabeceras}\r\n{"a":`)
      })
      let datos = ''
      s.on('data', (d) => {
        datos += d
        if (hastaQue && hastaQue.test(datos)) {
          clearTimeout(fin)
          s.destroy()
          ok(datos)
        }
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

  it('firma con forma rota -> 401 al momento', async () => {
    const t = Date.now()
    const r = await enviarCrudo('X-Retell-Signature: hola\r\nContent-Length: 1000000\r\n')
    expect(r).toMatch(/^HTTP\/1\.1 401/)
    expect(Date.now() - t).toBeLessThan(1500)
  })

  it('Content-Length por encima del tope (con firma) -> 413 al momento, con instrucción de no confirmar', async () => {
    // Aquí la conexión no se cierra a la fuerza (se deja terminar de enviar para que el cliente
    // lea la respuesta): se mide cuándo llega la respuesta, no cuándo se cierra.
    const t = Date.now()
    const r = await enviarCrudo(`X-Retell-Signature: v=${Date.now()},d=${'a'.repeat(64)}\r\nContent-Length: ${MAX_CUERPO + 1}\r\n`, /NO confirmes[^}]*\}/)
    expect(r).toMatch(/^HTTP\/1\.1 413/)
    expect(r).toMatch(/NO confirmes/)
    expect(Date.now() - t).toBeLessThan(1500)
  })
})

// ─── A3 · recado repetido ────────────────────────────────────────────────────────────

describe('A3 · el mismo recado en la misma llamada sale una vez', () => {
  it('mismo call_id, tipo y contenido -> 1 aviso; las tres respuestas ok:true', async () => {
    const d = deps()
    const call = { call_id: 'call_rep_cierre' }
    const args = { tipo: 'recado', nombre: 'Proveedor', telefono: '600112233', texto: 'Llamen al de bebidas' }
    const rs = []
    for (let i = 0; i < 3; i++) rs.push(await recado({ ...peticion(args, call), deps: d }))
    expect(d.avisar).toHaveBeenCalledTimes(1)
    for (const r of rs) expect(r.body.ok).toBe(true)
  })

  it('otro texto en la misma llamada SÍ sale (es otro recado)', async () => {
    const d = deps()
    const call = { call_id: 'call_rep_cierre_2' }
    await recado({ ...peticion({ tipo: 'recado', nombre: 'Ana', telefono: '600112233', texto: 'uno' }, call), deps: d })
    await recado({ ...peticion({ tipo: 'recado', nombre: 'Ana', telefono: '600112233', texto: 'dos' }, call), deps: d })
    expect(d.avisar).toHaveBeenCalledTimes(2)
  })

  it('si el primero no salió, el repetido lo vuelve a intentar', async () => {
    const d = deps({}, { avisar: vi.fn().mockResolvedValueOnce({ sms: false, correo: false }).mockResolvedValueOnce({ sms: false, correo: false }).mockResolvedValue({ sms: true, correo: true }) })
    const call = { call_id: 'call_rep_cierre_3' }
    const args = { tipo: 'recado', nombre: 'Ana', telefono: '600112233', texto: 'tres' }
    const r1 = await recado({ ...peticion(args, call), deps: d })
    expect(r1.body.ok).toBe(false)
    const r2 = await recado({ ...peticion(args, call), deps: d })
    expect(r2.body.ok).toBe(true)
  })
})

// ─── B1 · cambiar solo las notas ─────────────────────────────────────────────────────

describe('B1 · cambiar con día, hora y personas iguales y una nota nueva', () => {
  const ARGS = { fecha_original_texto: '2026-12-19', hora_original: '21:00', hora: '21:00', comensales: 4, notas: 'Una persona es celíaca' }
  const anterior = { id: 'v1', fecha: '2026-12-19', hora: '21:00', comensales: 4 }

  it('la base guarda la nota (notas_actualizadas) -> ok:true, aviso «cambio» solo de nota con la nota', async () => {
    const d = deps({
      cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'v1', existente: true, sin_cambios: true, notas_actualizadas: true,
        fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '611223344', notas: 'Una persona es celíaca', anterior })),
    })
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    await espera()
    expect(r.body.ok).toBe(true)
    expect(r.body.mensaje_para_agente).toMatch(/nota/i)
    expect(r.body.mensaje_para_agente).not.toMatch(/No hacía falta cambiar nada/)
    expect(d.avisar).toHaveBeenCalledTimes(1)
    const [, datos, tipo] = d.avisar.mock.calls[0]
    expect(tipo).toBe('cambio')
    expect(datos).toMatchObject({ solo_notas: true, notas: 'Una persona es celíaca', fecha: '2026-12-19', hora: '21:00' })
  })

  it('reintento con la nota ya puesta y sin fallo previo -> sin segundo aviso', async () => {
    const r1 = { ok: true, reserva_id: 'v2', existente: true, sin_cambios: true, notas_actualizadas: true, anterior }
    const r2 = { ok: true, reserva_id: 'v2', existente: true, sin_cambios: true, notas_ya_estaban: true, anterior }
    const d = deps({ cambiar: vi.fn().mockResolvedValueOnce(r1).mockResolvedValueOnce(r2) })
    const call = { call_id: 'call_nota_rep' }
    await cambiar({ ...peticion(ARGS, call), deps: d })
    const b = await cambiar({ ...peticion(ARGS, call), deps: d })
    await espera()
    expect(b.body.ok).toBe(true)
    expect(d.avisar).toHaveBeenCalledTimes(1)
  })

  it('base sin el arreglo (sin_cambios sin notas_*): la nota NO se pierde, sale como recado', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'v3', existente: true, sin_cambios: true, anterior })) })
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    expect(r.body.ok).toBe(true)
    const recados = d.avisar.mock.calls.filter((c) => c[2] === 'recado')
    expect(recados).toHaveLength(1)
    expect(recados[0][1].recado).toMatch(/celíaca/)
  })

  it('… y si ese recado no sale, no se dice que está apuntada', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'v4', existente: true, sin_cambios: true, anterior })) }, {
      avisar: vi.fn(async () => ({ sms: false, correo: false })),
    })
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    expect(r.body.mensaje_para_agente).toMatch(/NO se ha podido/)
  })

  it('el SQL guarda la nota en ese caso (y lo dice con notas_actualizadas)', () => {
    const cuerpo = SQL.slice(SQL.indexOf('create or replace function public.tobook_cambiar('), SQL.indexOf('5. tobook_ocupacion'))
    expect(cuerpo).toMatch(/'notas_actualizadas'/)
    expect(cuerpo).toMatch(/'notas_ya_estaban'/)
    expect(cuerpo).toMatch(/update public\.tobook_reservas r\s+set notas/)
  })

  it('aviso de nota: el SMS dice NOTA, no un CAMBIO de X a X', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    await avisar(LOCAL, { fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Ana', telefono: '611223344', notas: 'celíaca', solo_notas: true, anterior }, 'cambio', {
      fetch, env: { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_API_KEY: 'k', TWILIO_API_SECRET: 's', TWILIO_SMS_FROM: 'tobook', RESEND_API_KEY: 're' },
    })
    const sms = new URLSearchParams(fetch.mock.calls.find((c) => c[0].includes('twilio'))[1].body).get('Body')
    expect(sms).toMatch(/NOTA/)
    expect(sms).toMatch(/celíaca/)
    expect(sms).not.toMatch(/CAMBIO/)
  })

  it('el guion ya no dice que cambiar no sirve para notas', () => {
    expect(GUION).not.toMatch(/NO sirve para añadir/)
  })
})

// ─── B2 · horas habladas ─────────────────────────────────────────────────────────────

describe('B2 · hora_hablada', () => {
  it.each([
    ['21:30', 'las nueve y media de la noche'],
    ['14:00', 'las dos de la tarde'],
    ['14:00:00', 'las dos de la tarde'],
    ['13:15', 'la una y cuarto de la tarde'],
    ['12:00', 'las doce del mediodía'],
    ['20:45', 'las nueve menos cuarto de la noche'],
    ['00:00', 'las doce de la noche'],
    ['09:10', 'las nueve y diez de la mañana'],
    ['21:05', 'las nueve y cinco de la noche'],
    ['20:00', 'las ocho de la tarde'],
    ['22:40', 'las diez y cuarenta de la noche'],
  ])('%s -> %s', (h, t) => {
    expect(horaHablada(h)).toBe(t)
  })
  it('lo que no es una hora -> null', () => {
    expect(horaHablada('mediodía')).toBeNull()
    expect(horaHablada(null)).toBeNull()
  })

  it('disponibilidad: hora_hablada en la respuesta y en las alternativas; el mensaje sin «21:00»', async () => {
    const d = deps({ ocupacion: vi.fn(async () => [{ fecha: '2026-12-19', hora: '21:00:00', comensales: 40 }]) })
    const r = await disponibilidad({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 4 }), deps: d })
    expect(r.body.cabe).toBe(false)
    expect(r.body.hora_hablada).toBe('las nueve de la noche')
    expect(r.body.alternativas.length).toBeGreaterThan(0)
    for (const a of r.body.alternativas) expect(a.hora_hablada).toBe(horaHablada(a.hora))
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })

  it('disponibilidad cabe:true: mensaje con la hora hablada', async () => {
    const r = await disponibilidad({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:30', comensales: 4 }), deps: deps() })
    expect(r.body.cabe).toBe(true)
    expect(r.body.mensaje_para_agente).toMatch(/las nueve y media de la noche/)
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })

  it('reservar ok: hora_hablada y mensaje hablado', async () => {
    const d = deps({ reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'r1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })) })
    const r = await reservar({ ...peticion({ fecha_texto: '2026-12-19', hora: '14:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(r.body.hora_hablada).toBe('las dos de la tarde')
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })

  it('cancelar: las reservas canceladas llevan hora_hablada y el mensaje no lleva «21:00»', async () => {
    const d = deps({ cancelar: vi.fn(async () => ({ ok: true, canceladas: 1, reservas: [{ fecha: '2026-12-19', hora: '21:00', comensales: 4 }], opciones: [] })) })
    const r = await cancelar({ ...peticion({ fecha_texto: '2026-12-19' }), deps: d })
    expect(r.body.reservas[0].hora_hablada).toBe('las nueve de la noche')
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })

  it('cancelar con varias: opciones con hora_hablada', async () => {
    const d = deps({ cancelar: vi.fn(async () => ({ ok: true, canceladas: 0, reservas: [], opciones: [{ fecha: '2026-12-19', hora: '14:00', comensales: 2 }, { fecha: '2026-12-19', hora: '21:00', comensales: 2 }] })) })
    const r = await cancelar({ ...peticion({ fecha_texto: '2026-12-19' }), deps: d })
    expect(r.body.opciones.map((o) => o.hora_hablada)).toEqual(['las dos de la tarde', 'las nueve de la noche'])
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })

  it('cambiar ok: hora_hablada nueva y de la anterior; mensaje hablado', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'n1', existente: false, anterior: { fecha: '2026-12-19', hora: '21:00', comensales: 4 } })) })
    const r = await cambiar({ ...peticion({ fecha_original_texto: '2026-12-19', hora_original: '21:00', hora: '22:00', comensales: 4 }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(r.body.hora_hablada).toBe('las diez de la noche')
    expect(r.body.anterior.hora_hablada).toBe('las nueve de la noche')
    expect(r.body.mensaje_para_agente).not.toMatch(HHMM)
  })
})

// ─── B3-B6 ───────────────────────────────────────────────────────────────────────────

describe('B3 · disponibilidad cabe:true no obliga a reservar', () => {
  it('el mensaje dice «si quiere reservar…»', async () => {
    const r = await disponibilidad({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 4 }), deps: deps() })
    expect(r.body.mensaje_para_agente).toMatch(/Si el cliente quiere reservar/)
  })
})

describe('B4 · grupo_grande no dice el máximo del local', () => {
  it('ni el número ni «máximo»', async () => {
    const r = await disponibilidad({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 14 }), deps: deps() })
    expect(r.body.motivo).toBe('grupo_grande')
    // Ni la cifra del local ni «el máximo es…» (que el cliente no proponga «pues pon diez»).
    for (const m of [r.body.mensaje_para_agente, mensajeNoCabe('grupo_grande', { local: LOCAL })]) {
      expect(m).not.toMatch(/\b10\b|diez/)
      expect(m).not.toMatch(/máximo (por teléfono )?es/)
    }
  })
})

describe('B5 · recado sin un teléfono al que llamar', () => {
  it.each([
    ['llamada web sin número dictado', { call_type: 'web_call', from_number: undefined }, {}],
    ['número oculto sin número dictado', { from_number: '+266696687' }, {}],
    ['número dictado que no vale y sin número de llamada', { call_type: 'web_call', from_number: undefined }, { telefono: '611 22' }],
  ])('%s -> ok:false telefono_no_valido, sin aviso', async (_t, call, extra) => {
    const d = deps()
    const r = await recado({ ...peticion({ tipo: 'recado', nombre: 'Ana', texto: 'Que me llamen', ...extra }, call), deps: d })
    expect(r.body).toMatchObject({ ok: false, motivo: 'telefono_no_valido' })
    expect(r.body.mensaje_para_agente).toMatch(/[Pp]ide (el|un) teléfono/)
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('con el número de la llamada válido sí sale', async () => {
    const d = deps()
    const r = await recado({ ...peticion({ tipo: 'recado', nombre: 'Ana', texto: 'Que me llamen' }), deps: d })
    expect(r.body.ok).toBe(true)
    expect(d.avisar).toHaveBeenCalledTimes(1)
  })
})

describe('B6 · es_hoy / es_manana', () => {
  it('disponibilidad «hoy» -> es_hoy:true; «mañana» -> es_manana:true', async () => {
    const hoy = await disponibilidad({ ...peticion({ fecha_texto: 'hoy', hora: '21:00', comensales: 2 }), deps: deps() })
    expect(hoy.body).toMatchObject({ es_hoy: true, es_manana: false })
    expect(hoy.body.mensaje_para_agente).toMatch(/hoy/)
    const man = await disponibilidad({ ...peticion({ fecha_texto: 'mañana', hora: '21:00', comensales: 2 }), deps: deps() })
    expect(man.body).toMatchObject({ es_hoy: false, es_manana: true })
    const otro = await disponibilidad({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 2 }), deps: deps() })
    expect(otro.body).toMatchObject({ es_hoy: false, es_manana: false })
  })

  it('reservar ok devuelve es_hoy', async () => {
    const d = deps({ reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'r1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })) })
    const r = await reservar({ ...peticion({ fecha_texto: 'hoy', hora: '21:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(r.body).toMatchObject({ ok: true, es_hoy: true, es_manana: false })
  })
})

// ─── C · menores ─────────────────────────────────────────────────────────────────────

describe('C · mensajes que no prometen lo que no ha pasado', () => {
  it('reservar ya_reservado_en_llamada: la llamada del restaurante solo si recado da ok:true', async () => {
    const d = deps({ reservar: vi.fn(async () => ({ ok: false, motivo: 'ya_reservado_en_llamada', reserva: { fecha: '2026-12-19', hora: '21:00', comensales: 2 } })) })
    const r = await reservar({ ...peticion({ fecha_texto: '2026-12-20', hora: '14:00', comensales: 2, nombre: 'Ana' }), deps: d })
    expect(r.body.motivo).toBe('ya_reservado_en_llamada')
    expect(r.body.mensaje_para_agente).toMatch(/SOLO si recado devuelve ok:true/)
    // Antes: «no se pueden hacer en la misma llamada: di que el restaurante le llamará» sin condición.
    expect(r.body.mensaje_para_agente).not.toMatch(/misma llamada: di que el restaurante le llamará/)
  })

  it('cambiar desde otro número sin reserva de esta llamada y el aviso no sale: mensaje propio, no «ha fallado el sistema»', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: false, motivo: 'no_encontrada', opciones: [] })) }, { avisar: vi.fn(async () => ({ sms: false, correo: false })) })
    const r = await cambiar({ ...peticion({ fecha_original_texto: '2026-12-19', hora_original: '21:00', hora: '22:00', comensales: 4, telefono: '699887766' }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.mensaje_para_agente).toMatch(/otro número/)
    expect(r.body.mensaje_para_agente).not.toMatch(/Ha fallado el sistema/)
    expect(r.body.mensaje_para_agente).toMatch(/NO confirmes/)
  })
})

describe('C · desdeDonde', () => {
  it.each([['anonymous'], ['+266696687'], ['123'], [''], [null]])('%s -> número oculto', (f) => {
    expect(desdeDonde({ from_number: f })).toBe('número oculto')
  })
  it('un número válido sale tal cual', () => {
    expect(desdeDonde({ from_number: '+34611223344' })).toBe('+34611223344')
  })
})

describe('C · número sin local = fallo del sistema (200, ok:false error) + aviso a la guardia', () => {
  it('reservar', async () => {
    const d = deps({ reservar: vi.fn() })
    const r = await reservar({ ...peticion({ fecha_texto: '2026-12-19', hora: '21:00', comensales: 2, nombre: 'Ana' }, { to_number: '+34960000091' }), deps: d })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(d.db.reservar).not.toHaveBeenCalled()
    expect(d.avisar.mock.calls[0][0]).toMatchObject({ telefono_aviso: GUARDIA.telefono_aviso })
  })
})

describe('C · aviso.js saneado', () => {
  const env = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_API_KEY: 'k', TWILIO_API_SECRET: 's', TWILIO_SMS_FROM: 'tobook', RESEND_API_KEY: 're' }
  async function enviado(reserva, tipo = 'nueva') {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    await avisar(LOCAL, reserva, tipo, { fetch, env })
    const sms = new URLSearchParams(fetch.mock.calls.find((c) => c[0].includes('twilio'))[1].body).get('Body')
    const correo = JSON.parse(fetch.mock.calls.find((c) => c[0].includes('resend'))[1].body)
    return { sms, correo }
  }

  it('una hora que no es HH:MM no desaparece: sale el texto (saneado)', async () => {
    const { sms, correo } = await enviado({ fecha: '2026-12-19', hora: 'a las 9', comensales: 2, nombre: 'Ana', telefono: '611223344' }, 'sin_confirmar')
    expect(sms).toMatch(/a las 9/)
    expect(correo.text).toMatch(/a las 9/)
  })

  it('caracteres bidi y de ancho cero se quitan', async () => {
    const raros = '‮abc⁦⁩​‏﻿‪'
    const { sms, correo } = await enviado({ fecha: '2026-12-19', hora: '21:00', comensales: 2, nombre: `Ana${raros}`, telefono: '611223344', notas: `x${raros}` })
    for (const t of [sms, correo.text, correo.subject]) expect(t).not.toMatch(/[​-‏‪-‮⁦-⁩﻿]/)
    expect(sms).toMatch(/Anaabc/)
  })

  it('una fecha con basura detrás no se toma por válida', async () => {
    const { sms } = await enviado({ fecha: '2026-12-19 · Teléfono: 600000000', hora: '21:00', comensales: 2, nombre: 'Ana', telefono: '611223344' })
    expect(sms).not.toMatch(/sáb 19-dic/)
  })
})

describe('C · .gitignore', () => {
  it('servidor/.env.example sí se sube', () => {
    const g = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').split('\n').map((l) => l.trim())
    const i = g.indexOf('servidor/.env*')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(g.indexOf('!servidor/.env.example')).toBeGreaterThan(i)
  })
})

describe('C · fechas: «próximo» y «de la semana que viene»', () => {
  const LUNES = new Date('2026-12-07T10:00:00Z')
  const DOMINGO = new Date('2026-12-13T10:00:00Z')
  it.each([
    [SABADO_11H, 'el sábado próximo', '2026-12-19'],
    [SABADO_11H, 'este próximo sábado', '2026-12-19'],
    [SABADO_11H, 'el sábado de la semana que viene', '2026-12-19'],
    [LUNES, 'el sábado próximo', '2026-12-12'],
    [LUNES, 'este próximo sábado', '2026-12-12'],
    [LUNES, 'el sábado de la semana que viene', '2026-12-19'],
    [LUNES, 'el lunes de la semana que viene', '2026-12-14'],
    [DOMINGO, 'el sábado de la semana que viene', '2026-12-19'],
    [DOMINGO, 'el lunes de la semana que viene', '2026-12-14'],
    [LUNES, 'el sábado', '2026-12-12'],
  ])('%s · %s -> %s', (ahora, texto, esperado) => {
    expect(resolverFecha(texto, ahora)).toBe(esperado)
  })

  it('turnos con un null dentro no rompen resolverFecha', () => {
    expect(() => resolverFecha('el sábado', SABADO_11H, { local: { turnos: [null, { dias: [6], desde: '13:00', hasta: '16:00' }] } })).not.toThrow()
  })
})

describe('C · comun.js acepta null en opciones', () => {
  it('localDeRespaldo y mensajeNoCabe', () => {
    expect(() => localDeRespaldo('agent_x', {}, null)).not.toThrow()
    expect(() => mensajeNoCabe('sin_aforo', null)).not.toThrow()
  })
})
