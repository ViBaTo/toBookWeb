// Pieza 1, tarea 4: el local sale del número marcado (no del agent_id).
//
// Contrato que fijan estas pruebas:
//   - extraerLlamada(payload) devuelve además to_number, call_type, metadata (objeto) y variables (objeto).
//   - localDeLlamada(llamada, deps) -> { local, via } (servidor/lib/local.js), por este orden:
//       1. phone_call con to_number -> db.obtenerLocalPorNumero(to_number)   (via 'numero')
//       2. si no, metadata.local_id   -> db.obtenerLocalPorId                (via 'metadata')
//       3. solo con el agente de pruebas (env.RETELL_AGENTE_PRUEBAS): variables.local_id (via 'pruebas')
//       4. nada -> { local: null, via: null }
//   - Las rutas del agente usan ese local; un local en impago (o de baja, o desactivado) no reserva:
//     solo recados.
//   - POST /retell/entrante: firma válida -> { call_inbound: { dynamic_variables: fichaDeLocal(local),
//     metadata: { local_id } } }. Número sin local -> 200 con fichaDeLocal(null) (modo sin_local);
//     base caída o lenta -> 200 con fichaSinDatos() (modo normal: no se cuelga). Sin firma -> 401.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHmac } from 'node:crypto'

import { extraerLlamada } from '../servidor/lib/retell.js'
import { localDeLlamada } from '../servidor/lib/local.js'
import { crearDb } from '../servidor/lib/db.js'
import { fichaDeLocal, fichaSinDatos } from '../servidor/lib/ficha.js'
import { reservar } from '../servidor/rutas/reservar.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { recado } from '../servidor/rutas/recado.js'
import { entrante } from '../servidor/rutas/entrante.js'
import { crearServidor } from '../servidor/index.js'

const CLAVE = 'key_retell_de_prueba'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const AGENTE = 'agent_tobook_unico'
const AGENTE_PRUEBAS = 'agent_tobook_pruebas'

const NUM_L1 = '+34960000001'
const NUM_L2 = '+34960000002'
const NUM_NADIE = '+34960000099'

const TURNOS = [
  { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
const L1 = Object.freeze({
  id: '11111111-1111-4111-8111-111111111111',
  nombre: 'La Demo',
  nombre_hablado: 'La Demo',
  estado: 'activo',
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: TURNOS,
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
})
const L2 = Object.freeze({
  ...L1,
  id: '22222222-2222-4222-8222-222222222222',
  nombre: 'El Pato Mareao',
  nombre_hablado: 'el Pato Mareao',
  telefono_aviso: '+34600111222',
  email_aviso: 'pato@mareao.es',
})

function crearDbFalsa({ locales = [L1, L2], numeros = { [NUM_L1]: L1.id, [NUM_L2]: L2.id } } = {}) {
  const porId = (id) => locales.find((l) => l.id === id) ?? null
  return {
    obtenerLocalPorNumero: vi.fn(async (n) => (Object.hasOwn(numeros, n) ? porId(numeros[n]) : null)),
    obtenerLocalPorId: vi.fn(async (id) => porId(id)),
    ocupacion: vi.fn(async () => []),
    reservar: vi.fn(async (p) => ({ ok: true, reserva_id: 'res-1', existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales })),
    reservaDeLlamada: vi.fn(async () => null),
    cancelar: vi.fn(async () => ({ ok: true, canceladas: 0, reservas: [] })),
  }
}

function crearDeps(db = crearDbFalsa(), env = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE, RETELL_AGENTE: AGENTE, RETELL_AGENTE_PRUEBAS: AGENTE_PRUEBAS, ...env },
    ahora: () => new Date(AHORA),
  }
}

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  const d = createHmac('sha256', clave).update(raw + ts).digest('hex')
  return `v=${ts},d=${d}`
}

let n = 0
const nuevoCallId = () => `call_p1_local_${Date.now()}_${++n}`

function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'reservar',
    args,
    call: { call_type: 'phone_call', call_id: nuevoCallId(), agent_id: AGENTE, from_number: '+34611223344', to_number: NUM_L1, ...call },
  })
  return { rawBody, headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(rawBody) } }
}

function avisoEntrante(entrada = {}, { firma = true } = {}) {
  const rawBody = JSON.stringify({
    event: 'call_inbound',
    event_timestamp: Date.now(),
    call_inbound: { call_id: 'call_entrante_1', agent_id: AGENTE, from_number: '+34611223344', to_number: NUM_L1, ...entrada },
  })
  const headers = { 'content-type': 'application/json' }
  if (firma) headers['x-retell-signature'] = firmar(rawBody)
  return { rawBody, headers }
}

const PIDE_OK = { fecha_texto: 'el domingo', hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' }

// ─────────────────────────────────────────────────────────────────────────────
describe('extraerLlamada: to_number, call_type, metadata y variables', () => {
  it('saca los datos nuevos del objeto call', () => {
    const r = extraerLlamada({
      name: 'reservar',
      args: { a: 1 },
      call: {
        call_id: 'c1', agent_id: AGENTE, call_type: 'phone_call', from_number: '+34611223344', to_number: NUM_L1,
        metadata: { local_id: L1.id }, retell_llm_dynamic_variables: { local_id: L2.id },
      },
    })
    expect(r).toMatchObject({ to_number: NUM_L1, call_type: 'phone_call', metadata: { local_id: L1.id }, variables: { local_id: L2.id } })
  })

  it('sin call (args en la raíz) o con metadata rara: objetos vacíos, nunca null', () => {
    expect(extraerLlamada({ a: 1 })).toMatchObject({ to_number: null, call_type: null, metadata: {}, variables: {} })
    const r = extraerLlamada({ call: { call_id: 'c', metadata: 'x', retell_llm_dynamic_variables: [1] } })
    expect(r.metadata).toEqual({})
    expect(r.variables).toEqual({})
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('localDeLlamada: el local sale del número marcado', () => {
  it('phone_call con el número de L1 -> L1 por número, aunque metadata.local_id diga L2', async () => {
    const deps = crearDeps()
    const llamada = extraerLlamada({ call: { call_type: 'phone_call', agent_id: AGENTE, to_number: NUM_L1, metadata: { local_id: L2.id } } })
    const r = await localDeLlamada(llamada, deps)
    expect(r.via).toBe('numero')
    expect(r.local.id).toBe(L1.id)
    expect(deps.db.obtenerLocalPorNumero).toHaveBeenCalledWith(NUM_L1)
    expect(deps.db.obtenerLocalPorId).not.toHaveBeenCalled()
  })

  it('web_call con metadata.local_id = L2 -> L2', async () => {
    const deps = crearDeps()
    const llamada = extraerLlamada({ call: { call_type: 'web_call', agent_id: AGENTE, metadata: { local_id: L2.id } } })
    const r = await localDeLlamada(llamada, deps)
    expect(r).toEqual({ local: L2, via: 'metadata' })
    expect(deps.db.obtenerLocalPorNumero).not.toHaveBeenCalled()
  })

  it('web_call sin metadata y con variables.local_id = L2: solo vale con el agente de pruebas', async () => {
    const deps = crearDeps()
    const dePruebas = extraerLlamada({ call: { call_type: 'web_call', agent_id: AGENTE_PRUEBAS, retell_llm_dynamic_variables: { local_id: L2.id } } })
    expect(await localDeLlamada(dePruebas, deps)).toEqual({ local: L2, via: 'pruebas' })

    for (const agente of [AGENTE, 'agent_cualquiera', null]) {
      const otra = extraerLlamada({ call: { call_type: 'web_call', agent_id: agente, retell_llm_dynamic_variables: { local_id: L2.id } } })
      expect(await localDeLlamada(otra, deps)).toEqual({ local: null, via: null })
    }
  })

  it('sin RETELL_AGENTE_PRUEBAS configurado, las variables no valen para nadie', async () => {
    const deps = crearDeps(crearDbFalsa(), { RETELL_AGENTE_PRUEBAS: '' })
    const llamada = extraerLlamada({ call: { call_type: 'web_call', agent_id: '', retell_llm_dynamic_variables: { local_id: L2.id } } })
    expect(await localDeLlamada(llamada, deps)).toEqual({ local: null, via: null })
  })

  it('número que no está en tobook_numeros -> null (no se mira la metadata)', async () => {
    const deps = crearDeps()
    const llamada = extraerLlamada({ call: { call_type: 'phone_call', agent_id: AGENTE, to_number: NUM_NADIE, metadata: { local_id: L2.id } } })
    expect(await localDeLlamada(llamada, deps)).toEqual({ local: null, via: null })
    expect(deps.db.obtenerLocalPorId).not.toHaveBeenCalled()
  })

  it('si la base falla, el error sube (quien llama decide; nunca reserva a ciegas)', async () => {
    const db = crearDbFalsa()
    db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    const llamada = extraerLlamada({ call: { call_type: 'phone_call', to_number: NUM_L1 } })
    await expect(localDeLlamada(llamada, crearDeps(db))).rejects.toThrow()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('rutas del agente con el local por número', () => {
  it('reservar con el número de L1 guarda en L1', async () => {
    const deps = crearDeps()
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.db.reservar.mock.calls[0][0].local_id).toBe(L1.id)
  })

  it('número sin local -> ok:false motivo error, no guarda y avisa a la guardia «*»', async () => {
    const guardia = { nombre: 'guardia', telefono_aviso: '+34600000001', email_aviso: 'g@tobook.ai' }
    const deps = crearDeps(crearDbFalsa(), { LOCALES_RESPALDO: JSON.stringify({ '*': guardia }) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: NUM_NADIE }), deps })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: false, motivo: 'error' })
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.avisar).toHaveBeenCalled()
    const [destino, , tipo] = deps.avisar.mock.calls[0]
    expect(tipo).toBe('sin_confirmar')
    expect(destino.telefono_aviso).toBe('+34600000001')
    expect(destino.nombre).toContain(NUM_NADIE) // la guardia sabe qué número falló
    vi.restoreAllMocks()
  })

  it('LOCALES_RESPALDO va por número: con la base caída el aviso sale al contacto de ese número', async () => {
    const db = crearDbFalsa()
    db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    const respaldo = {
      [NUM_L2]: { nombre: 'El Pato Mareao', telefono_aviso: '+34600111222' },
      '*': { nombre: 'guardia', telefono_aviso: '+34600000001' },
    }
    const deps = crearDeps(db, { LOCALES_RESPALDO: JSON.stringify(respaldo) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await reservar({ ...peticion(PIDE_OK, { to_number: NUM_L2 }), deps })
    expect(r.body.ok).toBe(false)
    expect(deps.avisar.mock.calls[0][0]).toMatchObject({ id: null, respaldo: true, nombre: 'El Pato Mareao', telefono_aviso: '+34600111222' })
    vi.restoreAllMocks()
  })

  it('local en impago -> reservar no guarda nada y manda tomar recado', async () => {
    const impago = { ...L1, estado: 'impago' }
    const deps = crearDeps(crearDbFalsa({ locales: [impago, L2] }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(false)
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.db.ocupacion).not.toHaveBeenCalled()
    expect(r.body.mensaje_para_agente).toMatch(/NO confirmes/)
    expect(r.body.mensaje_para_agente).toMatch(/recado/)
    expect(r.body.mensaje_para_agente).toMatch(/no puedo apuntarle la reserva/i)
    vi.restoreAllMocks()
  })

  it('local en impago -> disponibilidad no mira el hueco y manda tomar recado', async () => {
    const deps = crearDeps(crearDbFalsa({ locales: [{ ...L1, estado: 'impago' }, L2] }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await disponibilidad({ ...peticion({ fecha_texto: 'el domingo', hora: '14:00', comensales: 4 }), deps })
    expect(r.body.cabe).toBe(false)
    expect(deps.db.ocupacion).not.toHaveBeenCalled()
    expect(r.body.mensaje_para_agente).toMatch(/recado/)
    vi.restoreAllMocks()
  })

  it('local en impago -> el recado llega al propio restaurante', async () => {
    const deps = crearDeps(crearDbFalsa({ locales: [{ ...L1, estado: 'impago' }, L2] }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await recado({ ...peticion({ nombre: 'Ana', telefono: '600112233', texto: 'quería mesa el domingo' }), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.avisar.mock.calls[0][0].telefono_aviso).toBe(L1.telefono_aviso)
    vi.restoreAllMocks()
  })

  it('local de baja -> tampoco reserva', async () => {
    const baja = { ...L1, estado: 'baja' }
    const deps = crearDeps(crearDbFalsa({ locales: [baja, L2] }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(false)
    expect(deps.db.reservar).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /retell/entrante: la ficha del local al entrar la llamada', () => {
  it('número de L1 -> dynamic_variables de L1 y metadata.local_id = L1', async () => {
    const deps = crearDeps()
    const r = await entrante({ ...avisoEntrante(), deps })
    expect(r.status).toBe(200)
    expect(r.body.call_inbound.dynamic_variables).toEqual(fichaDeLocal(L1))
    expect(r.body.call_inbound.dynamic_variables.nombre_hablado).toBe('La Demo')
    expect(r.body.call_inbound.metadata).toEqual({ local_id: L1.id })
    expect(deps.db.obtenerLocalPorNumero).toHaveBeenCalledWith(NUM_L1)
  })

  it('todas las variables son cadenas (Retell solo acepta texto)', async () => {
    const r = await entrante({ ...avisoEntrante({ to_number: NUM_L2 }), deps: crearDeps() })
    for (const v of Object.values(r.body.call_inbound.dynamic_variables)) expect(typeof v).toBe('string')
    expect(r.body.call_inbound.dynamic_variables.nombre_hablado).toBe('el Pato Mareao')
    expect(r.body.call_inbound.dynamic_variables.saludo).toBe(
      'Buenas, le atiende el asistente virtual del Pato Mareao. La llamada se graba. ¿En qué le ayudo?',
    )
  })

  // Revisión adversaria: con la base caída NO se sabe si el número es de un local. 'sin_local' haría
  // que el agente dijera «este número no está en servicio» y colgara a un cliente de un restaurante
  // que sí existe, por un tropiezo de 4 s. La llamada entra en modo normal sin datos del local
  // («el restaurante», sin horario) y las funciones buscan el local por el número (nunca a ciegas).
  it('base caída -> 200 con la ficha sin datos (modo normal, no sin_local): la llamada entra y el agente no cuelga', async () => {
    const db = crearDbFalsa()
    db.obtenerLocalPorNumero.mockRejectedValue(new Error('base caída'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await entrante({ ...avisoEntrante(), deps: crearDeps(db) })
    expect(r.status).toBe(200)
    expect(r.body.call_inbound.dynamic_variables).toEqual(fichaSinDatos())
    expect(r.body.call_inbound.dynamic_variables.modo).toBe('normal')
    expect(r.body.call_inbound.dynamic_variables.nombre_hablado).toBe('el restaurante')
    expect(r.body.call_inbound.dynamic_variables.horario_hablado).toBe('')
    expect(r.body.call_inbound.dynamic_variables.saludo).toContain('asistente virtual del restaurante.')
    for (const v of Object.values(r.body.call_inbound.dynamic_variables)) {
      expect(typeof v).toBe('string')
      expect(v).not.toMatch(/[{}]/)
    }
    expect(r.body.call_inbound.metadata ?? {}).not.toHaveProperty('local_id')
    vi.restoreAllMocks()
  })

  it('base caída en el aviso y luego vuelve: reservar halla el local por el número (sin metadata)', async () => {
    const db = crearDbFalsa()
    db.obtenerLocalPorNumero.mockRejectedValueOnce(new Error('base caída'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const aviso = await entrante({ ...avisoEntrante(), deps: crearDeps(db) })
    expect(aviso.body.call_inbound.dynamic_variables.modo).not.toBe('sin_local')
    vi.restoreAllMocks()
    const deps = crearDeps(db)
    const r = await reservar({ ...peticion(PIDE_OK), deps })
    expect(r.body.ok).toBe(true)
    expect(deps.db.reservar.mock.calls[0][0].local_id).toBe(L1.id)
  })

  it('base que tarda (timeout) en el aviso -> modo normal, no sin_local', async () => {
    const db = crearDbFalsa()
    const e = new Error('base: timeout')
    e.name = 'ErrorBase'
    e.codigo = 'timeout'
    db.obtenerLocalPorNumero.mockRejectedValue(e)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await entrante({ ...avisoEntrante(), deps: crearDeps(db) })
    expect(r.status).toBe(200)
    expect(r.body.call_inbound.dynamic_variables.modo).toBe('normal')
    vi.restoreAllMocks()
  })

  // 9-dic: un número que la base CONFIRMA que no es de ningún local se rechaza (Retell cuelga antes
  // de que hable el agente). Con el guion, el agente seguía preguntando antes de colgar (prueba 15a).
  // Doc de Retell «Inbound Call Webhook → Reject»: solo { call_inbound: { reject: true } }, sin más campos.
  it('número sin local -> 200 con { call_inbound: { reject: true } } y nada más', async () => {
    const r = await entrante({ ...avisoEntrante({ to_number: NUM_NADIE }), deps: crearDeps() })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ call_inbound: { reject: true } })
  })

  it('aviso sin to_number -> no se rechaza: atiende con la ficha sin datos (modo normal)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await entrante({ ...avisoEntrante({ to_number: undefined }), deps: crearDeps() })
    expect(r.status).toBe(200)
    expect(r.body.call_inbound.reject).toBeUndefined()
    expect(r.body.call_inbound.dynamic_variables.modo).toBe('normal')
    vi.restoreAllMocks()
  })

  it('local en impago -> modo solo_recados', async () => {
    const deps = crearDeps(crearDbFalsa({ locales: [{ ...L1, estado: 'impago' }, L2] }))
    const r = await entrante({ ...avisoEntrante(), deps })
    expect(r.body.call_inbound.dynamic_variables.modo).toBe('solo_recados')
  })

  it('sin firma -> 401 y no toca la base', async () => {
    const deps = crearDeps()
    const r = await entrante({ ...avisoEntrante({}, { firma: false }), deps })
    expect(r.status).toBe(401)
    expect(deps.db.obtenerLocalPorNumero).not.toHaveBeenCalled()
  })

  it('firma de otra clave -> 401', async () => {
    const p = avisoEntrante()
    p.headers['x-retell-signature'] = firmar(p.rawBody, 'otra_clave')
    expect((await entrante({ ...p, deps: crearDeps() })).status).toBe(401)
  })

  it('dos veces con el mismo call_id -> misma respuesta, sin efectos', async () => {
    const deps = crearDeps()
    const a = await entrante({ ...avisoEntrante(), deps })
    const b = await entrante({ ...avisoEntrante(), deps })
    expect(b).toEqual(a)
    expect(deps.db.reservar).not.toHaveBeenCalled()
    expect(deps.db.cancelar).not.toHaveBeenCalled()
    expect(deps.avisar).not.toHaveBeenCalled()
  })

  describe('por HTTP (crearServidor)', () => {
    let servidor
    let base
    const deps = crearDeps()
    beforeAll(async () => {
      servidor = crearServidor(deps)
      await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
      base = `http://127.0.0.1:${servidor.address().port}`
    })
    afterAll(async () => {
      await new Promise((ok) => servidor.close(ok))
    })

    it('POST /retell/entrante firmado -> 200 con la ficha', async () => {
      const p = avisoEntrante()
      const res = await fetch(`${base}/retell/entrante`, { method: 'POST', body: p.rawBody, headers: p.headers })
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.call_inbound.metadata.local_id).toBe(L1.id)
    })

    it('POST /retell/entrante sin firma -> 401', async () => {
      const p = avisoEntrante({}, { firma: false })
      const res = await fetch(`${base}/retell/entrante`, { method: 'POST', body: p.rawBody, headers: p.headers })
      expect(res.status).toBe(401)
    })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db.js: buscar el local por número y por id', () => {
  const URL_BASE = 'https://ejemplo.supabase.co'
  const respuestaJson = (cuerpo, status = 200) => ({ ok: status < 400, status, json: async () => cuerpo })
  const crear = (fetch) => crearDb({ url: URL_BASE, clave: 'sb_secret_x', fetch })

  it('obtenerLocalPorNumero: GET a tobook_numeros con el local incrustado y el + codificado', async () => {
    const f = vi.fn(async () => respuestaJson([{ local: L1 }]))
    expect(await crear(f).obtenerLocalPorNumero(NUM_L1)).toEqual(L1)
    const [url, init] = f.mock.calls[0]
    expect(init.method).toBe('GET')
    expect(String(url)).toContain('/rest/v1/tobook_numeros?')
    expect(String(url)).toContain('e164=eq.%2B34960000001')
    expect(String(url)).toContain('local:tobook_locales(')
    for (const c of ['cuenta_id', 'nombre_hablado', 'estado', 'extras_lista', 'como_llegar', 'direccion']) expect(String(url)).toContain(c)
  })

  it('obtenerLocalPorNumero: sin fila o número sin local -> null', async () => {
    expect(await crear(vi.fn(async () => respuestaJson([]))).obtenerLocalPorNumero(NUM_L1)).toBe(null)
    expect(await crear(vi.fn(async () => respuestaJson([{ local: null }]))).obtenerLocalPorNumero(NUM_L1)).toBe(null)
  })

  it('obtenerLocalPorNumero: lo que no es un número E.164 no llega a la base', async () => {
    const f = vi.fn(async () => respuestaJson([]))
    for (const v of [null, '', '960000001', '+34&e164=neq.x', 'anonymous']) expect(await crear(f).obtenerLocalPorNumero(v)).toBe(null)
    expect(f).not.toHaveBeenCalled()
  })

  it('obtenerLocalPorId: GET a tobook_locales por id; lo que no es un uuid no llega a la base', async () => {
    const f = vi.fn(async () => respuestaJson([L2]))
    expect(await crear(f).obtenerLocalPorId(L2.id)).toEqual(L2)
    expect(String(f.mock.calls[0][0])).toContain(`/rest/v1/tobook_locales?select=`)
    expect(String(f.mock.calls[0][0])).toContain(`id=eq.${L2.id}`)
    const g = vi.fn(async () => respuestaJson([]))
    for (const v of [null, '', 'x', `${L2.id}&activo=eq.false`]) expect(await crear(g).obtenerLocalPorId(v)).toBe(null)
    expect(g).not.toHaveBeenCalled()
  })

  it('respuesta con forma rara -> error (nunca un local inventado)', async () => {
    await expect(crear(vi.fn(async () => respuestaJson({ x: 1 }))).obtenerLocalPorNumero(NUM_L1)).rejects.toThrow()
    await expect(crear(vi.fn(async () => respuestaJson({ x: 1 }))).obtenerLocalPorId(L1.id)).rejects.toThrow()
  })

  it('obtenerLocalPorAgente ya no existe', () => {
    expect(crear(vi.fn()).obtenerLocalPorAgente).toBeUndefined()
  })
})
