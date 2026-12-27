// Pieza 1, tarea 6: la puerta del panel. El panel del restaurante mira hueco, reserva, cambia y
// cancela por el MISMO servidor que el agente (diseño 4.10 y 5: «la puerta única»), con su propia
// autenticación (sesión de Supabase Auth) y solo en los locales a los que llega el usuario.
//
// Contrato que fijan estas pruebas:
//   - usuarioDe(headers, deps) (servidor/lib/sesion.js): Authorization: Bearer <token> -> Supabase
//     Auth (db.usuarioDeToken) -> sus locales (db.accesosDeUsuario). Sin token o token inválido -> null.
//   - POST /panel/disponibilidad | /panel/reservar | /panel/cambiar | /panel/cancelar |
//     /panel/no-presentado y /interno/llamada-web:
//       sin token -> 401; local que no es suyo -> 403 sin tocar la base de reservas.
//   - forzar:true (diseño 4.11.1) salta sin_aforo, grupo_grande y poca_antelacion; nunca cerrado,
//     fuera_de_horario ni pasado. Para el personal el teléfono es opcional.
//   - Las reservas del panel se guardan con origen 'personal' y creada_por = el usuario, y cuentan
//     en la ocupación que mira el agente (misma tabla, misma función).
//   - /interno/llamada-web: usuario con acceso al local o cabecera X-Tobook-Interno = INTERNO_TOKEN;
//     pide a Retell (POST /v3/create-web-call) una llamada web con metadata.local_id y la ficha.
//   - CORS solo para los orígenes de PANEL_ORIGENES.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { usuarioDe } from '../servidor/lib/sesion.js'
import { crearDb } from '../servidor/lib/db.js'
import { fichaDeLocal } from '../servidor/lib/ficha.js'
import {
  panelDisponibilidad, panelReservar, panelCambiar, panelCancelar, panelNoPresentado,
} from '../servidor/rutas/panel.js'
import { llamadaWeb } from '../servidor/rutas/llamada-web.js'
import { disponibilidad } from '../servidor/rutas/disponibilidad.js'
import { crearServidor } from '../servidor/index.js'

const CLAVE = 'key_retell_de_prueba'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const DOMINGO = '2026-12-13'
const LUNES = '2026-12-14' // los lunes La Demo cierra
const AGENTE = 'agent_tobook_unico'
const AGENTE_PRUEBAS = 'agent_tobook_pruebas'
const INTERNO = 'interno_de_prueba_0123456789abcdef'
const ORIGEN_PANEL = 'https://app.tobook.ai'
const NUM_L1 = '+34960000001'

const TURNOS = [
  { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
const L1 = Object.freeze({
  id: '11111111-1111-4111-8111-111111111111',
  cuenta_id: 'c1111111-1111-4111-8111-111111111111',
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
  extras_lista: ['terraza'],
  como_llegar: null,
  direccion: 'Calle Mayor 1',
})
const L2 = Object.freeze({
  ...L1,
  id: '22222222-2222-4222-8222-222222222222',
  cuenta_id: 'c2222222-2222-4222-8222-222222222222',
  nombre: 'El Pato Mareao',
  nombre_hablado: 'el Pato Mareao',
})

// Usuario A: dueño de la cuenta de L1. Usuario B: encargado de L2.
const USUARIO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const USUARIO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const TOKEN_A = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.firmaA'
const TOKEN_B = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJiIn0.firmaB'
const TOKENS = { [TOKEN_A]: USUARIO_A, [TOKEN_B]: USUARIO_B }
const ACCESOS = {
  [USUARIO_A]: [{ local_id: L1.id, papel: 'dueno' }],
  [USUARIO_B]: [{ local_id: L2.id, papel: 'encargado' }],
}

let nId = 0
const nuevoId = () => `9${String(++nId).padStart(7, '0')}-0000-4000-8000-000000000000`

// Base simulada con la semántica de tobook_reservar / tobook_cambiar (con p_forzar, p_origen,
// p_creada_por y p_reserva_id de supabase/tobook_pieza1_funciones.sql), tobook_ocupacion y los
// PATCH por id de cancelarPorId y marcarNoPresentado (siempre filtrando por local).
function crearDbFalsa({ reservas = [] } = {}) {
  const filas = reservas.map((r) => ({ id: nuevoId(), estado: 'confirmada', origen: 'agente', no_presentado: false, ...r }))
  const porId = (id) => [L1, L2].find((l) => l.id === id) ?? null
  const ocupadosTurno = (local_id, fecha, desde, hasta, sin = null) =>
    filas
      .filter((r) => r.local_id === local_id && r.fecha === fecha && r.estado === 'confirmada' && r.id !== sin)
      .filter((r) => r.hora >= desde && r.hora < hasta)
      .reduce((s, r) => s + r.comensales, 0)
  const db = {
    filas,
    usuarioDeToken: vi.fn(async (t) => (Object.hasOwn(TOKENS, t) ? { id: TOKENS[t] } : null)),
    accesosDeUsuario: vi.fn(async (u) => ACCESOS[u] ?? []),
    obtenerLocalPorId: vi.fn(async (id) => porId(id)),
    obtenerLocalPorNumero: vi.fn(async (n) => (n === NUM_L1 ? L1 : null)),
    ocupacion: vi.fn(async (local_id, desde, hasta) => {
      const m = new Map()
      for (const r of filas) {
        if (r.local_id !== local_id || r.estado !== 'confirmada' || r.fecha < desde || r.fecha > hasta) continue
        const k = `${r.fecha}|${r.hora}`
        m.set(k, (m.get(k) ?? 0) + r.comensales)
      }
      return [...m].map(([k, comensales]) => ({ fecha: k.split('|')[0], hora: `${k.split('|')[1]}:00`, comensales }))
    }),
    reservaDeLlamada: vi.fn(async () => null),
    reservar: vi.fn(async (p) => {
      if (!p.forzar && ocupadosTurno(p.local_id, p.fecha, p.desde, p.hasta) + p.comensales > p.aforo) {
        return { ok: false, motivo: 'sin_aforo' }
      }
      const fila = {
        id: nuevoId(), local_id: p.local_id, fecha: p.fecha, hora: p.hora, comensales: p.comensales, nombre: p.nombre,
        telefono: p.telefono ?? null, notas: p.notas ?? null, estado: 'confirmada', call_id: p.call_id ?? null,
        origen: p.origen ?? 'agente', creada_por: p.creada_por ?? null, no_presentado: false,
      }
      filas.push(fila)
      return { ok: true, reserva_id: fila.id, existente: false, fecha: p.fecha, hora: p.hora, comensales: p.comensales }
    }),
    cambiar: vi.fn(async (p) => {
      const vieja = filas.find((r) => r.id === p.reserva_id && r.local_id === p.local_id && r.estado === 'confirmada')
      if (!vieja) return { ok: false, motivo: 'no_encontrada', opciones: [] }
      if (!p.forzar && ocupadosTurno(p.local_id, p.fecha, p.desde, p.hasta, vieja.id) + p.comensales > p.aforo) {
        return { ok: false, motivo: 'sin_aforo', anterior: { id: vieja.id, fecha: vieja.fecha, hora: vieja.hora, comensales: vieja.comensales } }
      }
      vieja.estado = 'cancelada'
      const nueva = { ...vieja, id: nuevoId(), fecha: p.fecha, hora: p.hora, comensales: p.comensales, estado: 'confirmada', sustituye_a: vieja.id }
      if (p.nombre) nueva.nombre = p.nombre
      if (p.telefono_nuevo) nueva.telefono = p.telefono_nuevo
      filas.push(nueva)
      return { ok: true, reserva_id: nueva.id, existente: false, anterior: { id: vieja.id, fecha: vieja.fecha, hora: vieja.hora, comensales: vieja.comensales } }
    }),
    cancelarPorId: vi.fn(async (local_id, reserva_id) => {
      const r = filas.find((x) => x.id === reserva_id && x.local_id === local_id)
      if (!r) return { ok: false, motivo: 'no_encontrada' }
      if (r.estado === 'cancelada') return { ok: true, ya_estaba: true }
      if (r.estado !== 'confirmada') return { ok: false, motivo: 'no_encontrada' }
      r.estado = 'cancelada'
      return { ok: true }
    }),
    marcarNoPresentado: vi.fn(async (local_id, reserva_id, valor) => {
      const r = filas.find((x) => x.id === reserva_id && x.local_id === local_id && x.estado === 'confirmada')
      if (!r) return { ok: false, motivo: 'no_encontrada' }
      r.no_presentado = valor
      return { ok: true }
    }),
  }
  return db
}

function crearDeps(db = crearDbFalsa(), env = {}, extra = {}) {
  return {
    db,
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: {
      RETELL_API_KEY: CLAVE, RETELL_AGENTE: AGENTE, RETELL_AGENTE_PRUEBAS: AGENTE_PRUEBAS, INTERNO_TOKEN: INTERNO,
      PANEL_ORIGENES: `${ORIGEN_PANEL}, https://otro.tobook.ai`, ...env,
    },
    ahora: () => new Date(AHORA),
    ...extra,
  }
}

const conToken = (token, extra = {}) => ({ 'content-type': 'application/json', authorization: `Bearer ${token}`, ...extra })
const pedir = (ruta, cuerpo, headers, deps) => ruta({ rawBody: JSON.stringify(cuerpo), headers, deps })

// 38 comensales confirmados el domingo en el turno de comida (aforo 40).
const RESERVAS_38 = [
  { local_id: L1.id, fecha: DOMINGO, hora: '13:30', comensales: 10, nombre: 'Uno', telefono: '600000001' },
  { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 10, nombre: 'Dos', telefono: '600000002' },
  { local_id: L1.id, fecha: DOMINGO, hora: '14:30', comensales: 10, nombre: 'Tres', telefono: '600000003' },
  { local_id: L1.id, fecha: DOMINGO, hora: '15:00', comensales: 8, nombre: 'Cuatro', telefono: '600000004' },
]
const PIDE = { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 4, nombre: 'Marta López', telefono: '600112233' }

function firmar(raw, clave = CLAVE, ts = Date.now()) {
  const d = createHmac('sha256', clave).update(raw + ts).digest('hex')
  return `v=${ts},d=${d}`
}

// Respuesta simulada de Retell a POST /v3/create-web-call.
function fetchRetell({ status = 201, cuerpo } = {}) {
  const peticiones = []
  const fn = vi.fn(async (url, init) => {
    peticiones.push({ url: String(url), method: init.method, headers: init.headers, body: JSON.parse(init.body) })
    const texto = JSON.stringify(
      cuerpo ?? { call_id: 'call_web_1', access_token: 'tok_web_1', transport: 'gateway', ice_servers: [], expires_at: 1 }
    )
    return new Response(texto, { status, headers: { 'content-type': 'application/json' } })
  })
  fn.peticiones = peticiones
  return fn
}

// ─────────────────────────────────────────────────────────────────────────────
describe('usuarioDe: quién es el usuario del panel y a qué locales llega', () => {
  it('token válido -> usuario, sus locales y su papel en cada uno', async () => {
    const deps = crearDeps()
    const u = await usuarioDe(conToken(TOKEN_A), deps)
    expect(u.usuario_id).toBe(USUARIO_A)
    expect(u.locales).toEqual([L1.id])
    expect(u.papelEn(L1.id)).toBe('dueno')
    expect(u.papelEn(L2.id)).toBeNull()
    expect(deps.db.usuarioDeToken).toHaveBeenCalledWith(TOKEN_A)
  })

  it('sin cabecera, sin «Bearer», con token vacío o con forma rara -> null, sin preguntar a Supabase', async () => {
    const deps = crearDeps()
    for (const h of [{}, { authorization: TOKEN_A }, { authorization: 'Bearer ' }, { authorization: 'Bearer a b' }, { authorization: 'Basic xxx' }]) {
      expect(await usuarioDe(h, deps)).toBeNull()
    }
    expect(deps.db.usuarioDeToken).not.toHaveBeenCalled()
  })

  it('token que Supabase no reconoce -> null', async () => {
    expect(await usuarioDe(conToken('xxx.yyy.zzz'), crearDeps())).toBeNull()
  })

  it('si Supabase falla (no contesta), el error sube: no se confunde con «sin sesión»', async () => {
    const db = crearDbFalsa()
    db.usuarioDeToken.mockRejectedValueOnce(new Error('caida'))
    await expect(usuarioDe(conToken(TOKEN_A), crearDeps(db))).rejects.toThrow()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('sin token -> 401 en las seis rutas', () => {
  const rutas = [
    ['disponibilidad', panelDisponibilidad, { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 4 }],
    ['reservar', panelReservar, PIDE],
    ['cambiar', panelCambiar, { ...PIDE, reserva_id: '90000001-0000-4000-8000-000000000000' }],
    ['cancelar', panelCancelar, { local_id: L1.id, reserva_id: '90000001-0000-4000-8000-000000000000' }],
    ['no-presentado', panelNoPresentado, { local_id: L1.id, reserva_id: '90000001-0000-4000-8000-000000000000', valor: true }],
    ['llamada-web', llamadaWeb, { local_id: L1.id }],
  ]
  for (const [nombre, ruta, cuerpo] of rutas) {
    it(`${nombre}: sin token y con token falso -> 401, sin tocar reservas`, async () => {
      const deps = crearDeps()
      const r1 = await pedir(ruta, cuerpo, { 'content-type': 'application/json' }, deps)
      expect(r1.status).toBe(401)
      const r2 = await pedir(ruta, cuerpo, conToken('xxx.yyy.zzz'), deps)
      expect(r2.status).toBe(401)
      for (const f of ['ocupacion', 'reservar', 'cambiar', 'cancelarPorId', 'marcarNoPresentado', 'obtenerLocalPorId']) {
        expect(deps.db[f]).not.toHaveBeenCalled()
      }
    })
  }

  it('Supabase Auth caído -> 503 (no 401: la sesión puede ser buena)', async () => {
    const db = crearDbFalsa()
    db.usuarioDeToken.mockRejectedValue(new Error('caida'))
    const r = await pedir(panelReservar, PIDE, conToken(TOKEN_A), crearDeps(db))
    expect(r.status).toBe(503)
    expect(r.body.ok).toBe(false)
    expect(db.reservar).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('un usuario de un local no toca otro', () => {
  const rutas = [
    ['disponibilidad', panelDisponibilidad, { local_id: L2.id, fecha: DOMINGO, hora: '14:00', comensales: 4 }],
    ['reservar', panelReservar, { ...PIDE, local_id: L2.id }],
    ['cambiar', panelCambiar, { ...PIDE, local_id: L2.id, reserva_id: '90000001-0000-4000-8000-000000000000' }],
    ['cancelar', panelCancelar, { local_id: L2.id, reserva_id: '90000001-0000-4000-8000-000000000000' }],
    ['no-presentado', panelNoPresentado, { local_id: L2.id, reserva_id: '90000001-0000-4000-8000-000000000000', valor: true }],
    ['llamada-web', llamadaWeb, { local_id: L2.id }],
  ]
  for (const [nombre, ruta, cuerpo] of rutas) {
    it(`${nombre}: usuario de L1 pide L2 -> 403 y no se llama a la base de reservas`, async () => {
      const deps = crearDeps(crearDbFalsa(), {}, { fetch: fetchRetell() })
      const r = await pedir(ruta, cuerpo, conToken(TOKEN_A), deps)
      expect(r.status).toBe(403)
      for (const f of ['ocupacion', 'reservar', 'cambiar', 'cancelarPorId', 'marcarNoPresentado', 'obtenerLocalPorId']) {
        expect(deps.db[f]).not.toHaveBeenCalled()
      }
      expect(deps.fetch).not.toHaveBeenCalled()
    })
  }

  it('sin local_id o con un local_id que no es un uuid -> 400', async () => {
    const deps = crearDeps()
    expect((await pedir(panelReservar, { ...PIDE, local_id: undefined }, conToken(TOKEN_A), deps)).status).toBe(400)
    expect((await pedir(panelReservar, { ...PIDE, local_id: 'L1' }, conToken(TOKEN_A), deps)).status).toBe(400)
    expect((await panelReservar({ rawBody: '{no es json', headers: conToken(TOKEN_A), deps })).status).toBe(400)
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/reservar', () => {
  it('38 de 40 ocupados y 4 comensales: sin forzar -> sin_aforo; con forzar -> ok', async () => {
    const db = crearDbFalsa({ reservas: RESERVAS_38 })
    const deps = crearDeps(db)
    const sin = await pedir(panelReservar, PIDE, conToken(TOKEN_A), deps)
    expect(sin.status).toBe(200)
    expect(sin.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
    expect(db.filas.filter((r) => r.estado === 'confirmada')).toHaveLength(4)

    const con = await pedir(panelReservar, { ...PIDE, forzar: true }, conToken(TOKEN_A), deps)
    expect(con.body).toMatchObject({ ok: true })
    expect(typeof con.body.reserva_id).toBe('string')
    const guardada = db.filas.find((r) => r.id === con.body.reserva_id)
    expect(guardada).toMatchObject({ origen: 'personal', creada_por: USUARIO_A, comensales: 4, call_id: null })
    expect(db.reservar).toHaveBeenLastCalledWith(expect.objectContaining({ forzar: true, origen: 'personal', creada_por: USUARIO_A, aforo: 40, desde: '13:00', hasta: '16:00' }))
  })

  it('con forzar en lunes (cerrado) -> cerrado, sin tocar la base', async () => {
    const deps = crearDeps()
    const r = await pedir(panelReservar, { ...PIDE, fecha: LUNES, forzar: true }, conToken(TOKEN_A), deps)
    expect(r.body).toMatchObject({ ok: false, motivo: 'cerrado' })
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('forzar nunca salta fuera_de_horario ni pasado', async () => {
    const deps = crearDeps()
    expect((await pedir(panelReservar, { ...PIDE, hora: '17:30', forzar: true }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'fuera_de_horario' })
    expect((await pedir(panelReservar, { ...PIDE, fecha: '2026-12-05', forzar: true }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'pasado' })
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('forzar salta grupo_grande y poca_antelacion; sin forzar valen las reglas del agente', async () => {
    const deps = crearDeps()
    const grande = { ...PIDE, comensales: 14 }
    expect((await pedir(panelReservar, grande, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'grupo_grande' })
    expect((await pedir(panelReservar, { ...grande, forzar: true }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: true })
    // Hoy sábado son las 11:00 en Madrid: con 4 h de antelación mínima, las 13:30 de hoy no valen.
    const db = crearDbFalsa()
    db.obtenerLocalPorId.mockImplementation(async (id) => (id === L1.id ? { ...L1, antelacion_min_minutos: 240 } : null))
    const d2 = crearDeps(db)
    const hoy = { ...PIDE, fecha: '2026-12-12', hora: '13:30' }
    expect((await pedir(panelReservar, hoy, conToken(TOKEN_A), d2)).body).toMatchObject({ ok: false, motivo: 'poca_antelacion' })
    expect((await pedir(panelReservar, { ...hoy, forzar: true }, conToken(TOKEN_A), d2)).body).toMatchObject({ ok: true })
  })

  it('sin teléfono -> ok:true (para el personal es opcional)', async () => {
    const deps = crearDeps()
    const { telefono, ...sinTel } = PIDE
    const r = await pedir(panelReservar, sinTel, conToken(TOKEN_A), deps)
    expect(r.body).toMatchObject({ ok: true })
    expect(deps.db.reservar).toHaveBeenCalledWith(expect.objectContaining({ telefono: null }))
  })

  it('teléfono dado pero imposible -> telefono_no_valido; sin nombre -> falta_nombre', async () => {
    const deps = crearDeps()
    expect((await pedir(panelReservar, { ...PIDE, telefono: '12' }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'telefono_no_valido' })
    expect((await pedir(panelReservar, { ...PIDE, nombre: '  ' }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'falta_nombre' })
    expect((await pedir(panelReservar, { ...PIDE, fecha: 'el domingo' }, conToken(TOKEN_A), deps)).body).toMatchObject({ ok: false, motivo: 'datos_invalidos' })
    expect(deps.db.reservar).not.toHaveBeenCalled()
  })

  it('la base falla al guardar -> ok:false error (nunca ok:true), y si no se sabe, lo dice', async () => {
    const db = crearDbFalsa()
    db.reservar.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
    const r = await pedir(panelReservar, PIDE, conToken(TOKEN_A), crearDeps(db))
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: false, motivo: 'error', puede_haberse_guardado: true })
  })

  it('una reserva hecha por /panel/reservar cuenta en la disponibilidad del agente', async () => {
    const db = crearDbFalsa()
    const deps = crearDeps(db)
    const r = await pedir(panelReservar, { ...PIDE, comensales: 10, forzar: false }, conToken(TOKEN_A), deps)
    expect(r.body.ok).toBe(true)
    for (const h of ['13:00', '13:30', '15:00']) {
      expect((await pedir(panelReservar, { ...PIDE, hora: h, comensales: 10 }, conToken(TOKEN_A), deps)).body.ok).toBe(true)
    }
    // 40 de 40 en la comida del domingo: el agente ya no tiene sitio para 2.
    const raw = JSON.stringify({
      name: 'disponibilidad',
      args: { fecha_texto: 'el domingo', hora: '14:00', comensales: 2 },
      call: { call_type: 'phone_call', call_id: 'call_panel_agente_1', agent_id: AGENTE, from_number: '+34611223344', to_number: NUM_L1 },
    })
    const a = await disponibilidad({ rawBody: raw, headers: { 'x-retell-signature': firmar(raw) }, deps })
    expect(a.body).toMatchObject({ cabe: false, motivo: 'sin_aforo' })
    // Y el panel lo ve igual.
    const p = await pedir(panelDisponibilidad, { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2 }, conToken(TOKEN_A), deps)
    expect(p.body).toMatchObject({ cabe: false, motivo: 'sin_aforo', ocupados: 40, aforo: 40 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/disponibilidad', () => {
  it('devuelve cabe, ocupados del turno, aforo y alternativas', async () => {
    const deps = crearDeps(crearDbFalsa({ reservas: RESERVAS_38 }))
    const r = await pedir(panelDisponibilidad, { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 4 }, conToken(TOKEN_A), deps)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ cabe: false, motivo: 'sin_aforo', ocupados: 38, aforo: 40 })
    expect(Array.isArray(r.body.alternativas)).toBe(true)
    expect(r.body.alternativas.length).toBeGreaterThan(0)
    const ok = await pedir(panelDisponibilidad, { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2 }, conToken(TOKEN_A), deps)
    expect(ok.body).toMatchObject({ cabe: true, ocupados: 38, aforo: 40, alternativas: [] })
  })

  it('día cerrado -> cabe:false cerrado; la base caída -> motivo error, nunca cabe:true', async () => {
    const db = crearDbFalsa()
    const deps = crearDeps(db)
    expect((await pedir(panelDisponibilidad, { local_id: L1.id, fecha: LUNES, hora: '14:00', comensales: 2 }, conToken(TOKEN_A), deps)).body)
      .toMatchObject({ cabe: false, motivo: 'cerrado' })
    db.ocupacion.mockRejectedValue(new Error('caida'))
    expect((await pedir(panelDisponibilidad, { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2 }, conToken(TOKEN_A), deps)).body)
      .toMatchObject({ cabe: false, motivo: 'error' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/cambiar, /panel/cancelar y /panel/no-presentado', () => {
  it('cambiar por reserva_id: con sitio -> ok; sin sitio y sin forzar -> sin_aforo y la vieja sigue', async () => {
    const db = crearDbFalsa({ reservas: RESERVAS_38 })
    const deps = crearDeps(db)
    const vieja = db.filas[3] // 8 a las 15:00
    const ok = await pedir(panelCambiar, { local_id: L1.id, reserva_id: vieja.id, fecha: DOMINGO, hora: '15:00', comensales: 10 }, conToken(TOKEN_A), deps)
    expect(ok.body).toMatchObject({ ok: true })
    expect(db.cambiar).toHaveBeenLastCalledWith(expect.objectContaining({ reserva_id: vieja.id, local_id: L1.id, call_id: null, telefono: null }))

    // Las reglas del agente valen sin forzar: 12 personas pasan del grupo máximo (10).
    const otra = db.filas[0] // 10 a las 13:30
    const grande = await pedir(panelCambiar, { local_id: L1.id, reserva_id: otra.id, fecha: DOMINGO, hora: '13:30', comensales: 12, forzar: false }, conToken(TOKEN_A), deps)
    expect(grande.body).toMatchObject({ ok: false, motivo: 'grupo_grande' })
    // Turno a 40 de 40: moverla de hora dentro del mismo turno cabe (no se cuenta a sí misma).
    const misma = await pedir(panelCambiar, { local_id: L1.id, reserva_id: otra.id, fecha: DOMINGO, hora: '14:30', comensales: 10 }, conToken(TOKEN_A), deps)
    expect(misma.body.ok).toBe(true)
  })

  it('cambiar sin forzar a un turno lleno -> sin_aforo; con forzar -> ok', async () => {
    const db = crearDbFalsa({ reservas: [...RESERVAS_38, { local_id: L1.id, fecha: DOMINGO, hora: '21:00', comensales: 4, nombre: 'Cena', telefono: '600000009' }] })
    const deps = crearDeps(db)
    const cena = db.filas[4]
    const pide = { local_id: L1.id, reserva_id: cena.id, fecha: DOMINGO, hora: '14:00', comensales: 4 }
    const no = await pedir(panelCambiar, pide, conToken(TOKEN_A), deps)
    expect(no.body).toMatchObject({ ok: false, motivo: 'sin_aforo' })
    expect(cena.estado).toBe('confirmada')
    const si = await pedir(panelCambiar, { ...pide, forzar: true }, conToken(TOKEN_A), deps)
    expect(si.body).toMatchObject({ ok: true })
    expect(cena.estado).toBe('cancelada')
  })

  it('cambiar con forzar a un lunes -> cerrado, sin tocar la base', async () => {
    const db = crearDbFalsa({ reservas: RESERVAS_38 })
    const deps = crearDeps(db)
    const r = await pedir(panelCambiar, { local_id: L1.id, reserva_id: db.filas[0].id, fecha: LUNES, hora: '14:00', comensales: 2, forzar: true }, conToken(TOKEN_A), deps)
    expect(r.body).toMatchObject({ ok: false, motivo: 'cerrado' })
    expect(db.cambiar).not.toHaveBeenCalled()
  })

  it('cancelar una reserva_id de otro local -> ok:false y nada cancelado', async () => {
    const db = crearDbFalsa({ reservas: [{ local_id: L2.id, fecha: DOMINGO, hora: '14:00', comensales: 4, nombre: 'Ajena', telefono: '600000010' }] })
    const deps = crearDeps(db)
    const ajena = db.filas[0]
    const r = await pedir(panelCancelar, { local_id: L1.id, reserva_id: ajena.id }, conToken(TOKEN_A), deps)
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(ajena.estado).toBe('confirmada')
    expect(db.cancelarPorId).toHaveBeenCalledWith(L1.id, ajena.id)
  })

  it('cancelar la suya -> ok:true; la segunda vez también (ya estaba)', async () => {
    const db = crearDbFalsa({ reservas: RESERVAS_38 })
    const deps = crearDeps(db)
    const r = await pedir(panelCancelar, { local_id: L1.id, reserva_id: db.filas[0].id }, conToken(TOKEN_A), deps)
    expect(r.body).toEqual({ ok: true })
    expect(db.filas[0].estado).toBe('cancelada')
    expect((await pedir(panelCancelar, { local_id: L1.id, reserva_id: db.filas[0].id }, conToken(TOKEN_A), deps)).body.ok).toBe(true)
  })

  it('no-presentado: marca y desmarca; valor que no es sí/no -> 400', async () => {
    const db = crearDbFalsa({ reservas: RESERVAS_38 })
    const deps = crearDeps(db)
    const id = db.filas[1].id
    expect((await pedir(panelNoPresentado, { local_id: L1.id, reserva_id: id, valor: true }, conToken(TOKEN_A), deps)).body).toEqual({ ok: true })
    expect(db.filas[1].no_presentado).toBe(true)
    expect((await pedir(panelNoPresentado, { local_id: L1.id, reserva_id: id, valor: false }, conToken(TOKEN_A), deps)).body).toEqual({ ok: true })
    expect(db.filas[1].no_presentado).toBe(false)
    expect((await pedir(panelNoPresentado, { local_id: L1.id, reserva_id: id, valor: 'si' }, conToken(TOKEN_A), deps)).status).toBe(400)
  })

  it('reserva_id que no es un uuid -> 400 sin tocar la base', async () => {
    const deps = crearDeps()
    expect((await pedir(panelCancelar, { local_id: L1.id, reserva_id: '1 or 1=1' }, conToken(TOKEN_A), deps)).status).toBe(400)
    expect(deps.db.cancelarPorId).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/interno/llamada-web', () => {
  it('con el token interno correcto -> pide a Retell la llamada con metadata.local_id y la ficha del local', async () => {
    const f = fetchRetell()
    const deps = crearDeps(crearDbFalsa(), {}, { fetch: f })
    const r = await pedir(llamadaWeb, { local_id: L1.id }, { 'content-type': 'application/json', 'x-tobook-interno': INTERNO }, deps)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ access_token: 'tok_web_1', call_id: 'call_web_1' })
    expect(f).toHaveBeenCalledTimes(1)
    const p = f.peticiones[0]
    expect(p.url).toBe('https://api.retellai.com/v3/create-web-call')
    expect(p.method).toBe('POST')
    expect(p.headers.Authorization).toBe(`Bearer ${CLAVE}`)
    expect(p.body).toEqual({ agent_id: AGENTE, metadata: { local_id: L1.id }, retell_llm_dynamic_variables: fichaDeLocal(L1) })
    expect(p.body.retell_llm_dynamic_variables.saludo).toMatch(/^Buenas, le atiende el asistente virtual de/)
  })

  it('pruebas:true (solo interno) -> el agente de pruebas', async () => {
    const f = fetchRetell()
    const deps = crearDeps(crearDbFalsa(), {}, { fetch: f })
    await pedir(llamadaWeb, { local_id: L1.id, pruebas: true }, { 'x-tobook-interno': INTERNO }, deps)
    expect(f.peticiones[0].body.agent_id).toBe(AGENTE_PRUEBAS)
  })

  it('usuario con acceso al local -> vale; con pruebas:true -> 403 (el agente de pruebas es interno)', async () => {
    const f = fetchRetell()
    const deps = crearDeps(crearDbFalsa(), {}, { fetch: f })
    const r = await pedir(llamadaWeb, { local_id: L1.id }, conToken(TOKEN_A), deps)
    expect(r.status).toBe(200)
    expect(f.peticiones[0].body.agent_id).toBe(AGENTE)
    expect((await pedir(llamadaWeb, { local_id: L1.id, pruebas: true }, conToken(TOKEN_A), deps)).status).toBe(403)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('token interno equivocado y sin usuario -> 401, sin llamar a Retell', async () => {
    const f = fetchRetell()
    const deps = crearDeps(crearDbFalsa(), {}, { fetch: f })
    expect((await pedir(llamadaWeb, { local_id: L1.id }, { 'x-tobook-interno': 'otro' }, deps)).status).toBe(401)
    expect((await pedir(llamadaWeb, { local_id: L1.id }, { 'x-tobook-interno': INTERNO.slice(0, -1) }, deps)).status).toBe(401)
    expect(f).not.toHaveBeenCalled()
  })

  it('sin INTERNO_TOKEN configurado, la cabecera interna no abre nada (ni vacía)', async () => {
    const f = fetchRetell()
    const deps = crearDeps(crearDbFalsa(), { INTERNO_TOKEN: '' }, { fetch: f })
    expect((await pedir(llamadaWeb, { local_id: L1.id }, { 'x-tobook-interno': '' }, deps)).status).toBe(401)
    expect(f).not.toHaveBeenCalled()
  })

  it('Retell contesta error o la base no encuentra el local -> sin token de llamada', async () => {
    const deps = crearDeps(crearDbFalsa(), {}, { fetch: fetchRetell({ status: 500, cuerpo: { error: 'x' } }) })
    const r = await pedir(llamadaWeb, { local_id: L1.id }, { 'x-tobook-interno': INTERNO }, deps)
    expect(r.status).toBe(502)
    expect(r.body.access_token).toBeUndefined()
    const sinLocal = await pedir(llamadaWeb, { local_id: '33333333-3333-4333-8333-333333333333' }, { 'x-tobook-interno': INTERNO }, crearDeps(crearDbFalsa(), {}, { fetch: fetchRetell() }))
    expect(sinLocal.status).toBe(404)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('por HTTP (crearServidor): CORS y 401 temprano', () => {
  let servidor
  let base
  let deps
  beforeAll(async () => {
    deps = crearDeps(crearDbFalsa(), {}, { fetch: fetchRetell() })
    servidor = crearServidor(deps)
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    base = `http://127.0.0.1:${servidor.address().port}`
  })
  afterAll(() => new Promise((ok) => servidor.close(ok)))

  it('origen de PANEL_ORIGENES -> cabeceras CORS con ese origen', async () => {
    const res = await fetch(`${base}/panel/disponibilidad`, {
      method: 'POST',
      headers: { ...conToken(TOKEN_A), origin: ORIGEN_PANEL },
      body: JSON.stringify({ local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2 }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGEN_PANEL)
    expect(res.headers.get('vary')).toMatch(/origin/i)
    expect((await res.json()).cabe).toBe(true)
  })

  it('origen que no está en PANEL_ORIGENES -> sin cabeceras CORS', async () => {
    const res = await fetch(`${base}/panel/disponibilidad`, {
      method: 'POST',
      headers: { ...conToken(TOKEN_A), origin: 'https://malo.example' },
      body: JSON.stringify({ local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2 }),
    })
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    await res.text()
  })

  it('preflight OPTIONS: origen permitido -> 204 con métodos y cabeceras; no permitido -> sin CORS', async () => {
    const ok = await fetch(`${base}/panel/reservar`, {
      method: 'OPTIONS',
      headers: { origin: ORIGEN_PANEL, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' },
    })
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGEN_PANEL)
    expect(ok.headers.get('access-control-allow-methods')).toMatch(/POST/)
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/authorization/i)
    const no = await fetch(`${base}/panel/reservar`, { method: 'OPTIONS', headers: { origin: 'https://malo.example' } })
    expect(no.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('las rutas de Retell nunca llevan CORS', async () => {
    const res = await fetch(`${base}/retell/reservar`, { method: 'POST', headers: { origin: ORIGEN_PANEL }, body: '{}' })
    expect(res.status).toBe(401)
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
    await res.text()
  })

  it('sin Authorization ni cabecera interna -> 401 al momento (con CORS, para que el panel lo lea)', async () => {
    for (const ruta of ['/panel/disponibilidad', '/panel/reservar', '/panel/cambiar', '/panel/cancelar', '/panel/no-presentado', '/interno/llamada-web']) {
      const res = await fetch(`${base}${ruta}`, { method: 'POST', headers: { origin: ORIGEN_PANEL, 'content-type': 'application/json' }, body: '{}' })
      expect(res.status).toBe(401)
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGEN_PANEL)
      await res.text()
    }
  })

  it('GET en una ruta del panel -> 405', async () => {
    const res = await fetch(`${base}/panel/reservar`)
    expect(res.status).toBe(405)
    await res.text()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db: Supabase Auth y las escrituras del panel', () => {
  function fetchFalso(responder) {
    const peticiones = []
    const fn = vi.fn(async (url, init) => {
      const p = { url: String(url), method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) }
      peticiones.push(p)
      const { status = 200, cuerpo } = responder(p, peticiones.length) ?? {}
      return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
    })
    fn.peticiones = peticiones
    return fn
  }
  const dbCon = (fetch) => crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch })

  it('usuarioDeToken: GET /auth/v1/user con apikey y Bearer del usuario; 401 -> null', async () => {
    const f = fetchFalso((p, n) => (n === 1 ? { cuerpo: { id: USUARIO_A, email: 'a@a.es' } } : { status: 401, cuerpo: { code: 401 } }))
    const db = dbCon(f)
    expect(await db.usuarioDeToken(TOKEN_A)).toEqual({ id: USUARIO_A })
    expect(f.peticiones[0].url).toBe('https://x.supabase.co/auth/v1/user')
    expect(f.peticiones[0].method).toBe('GET')
    expect(f.peticiones[0].headers).toMatchObject({ apikey: 'sb_secret_x', Authorization: `Bearer ${TOKEN_A}` })
    expect(await db.usuarioDeToken(TOKEN_A)).toBeNull()
  })

  it('usuarioDeToken: un 5xx o un cuerpo sin id es un fallo (rechaza), no «sin sesión»', async () => {
    await expect(dbCon(fetchFalso(() => ({ status: 503, cuerpo: {} }))).usuarioDeToken(TOKEN_A)).rejects.toThrow()
    await expect(dbCon(fetchFalso(() => ({ cuerpo: { email: 'x' } }))).usuarioDeToken(TOKEN_A)).rejects.toThrow()
  })

  it('accesosDeUsuario: dueño -> todos los locales de su cuenta; encargado -> el suyo', async () => {
    const f = fetchFalso((p) => {
      if (p.url.includes('tobook_miembros')) {
        return { cuerpo: [{ papel: 'dueno', cuenta_id: L1.cuenta_id, local_id: null }, { papel: 'encargado', cuenta_id: L2.cuenta_id, local_id: L2.id }] }
      }
      return { cuerpo: [{ id: L1.id }, { id: '44444444-4444-4444-8444-444444444444' }] }
    })
    const accesos = await dbCon(f).accesosDeUsuario(USUARIO_A)
    expect(accesos).toEqual([
      { local_id: L1.id, papel: 'dueno' },
      { local_id: '44444444-4444-4444-8444-444444444444', papel: 'dueno' },
      { local_id: L2.id, papel: 'encargado' },
    ])
    expect(f.peticiones[0].url).toContain(`usuario_id=eq.${USUARIO_A}`)
    expect(f.peticiones[1].url).toContain(`cuenta_id=in.(${L1.cuenta_id})`)
  })

  it('cancelarPorId: PATCH filtrado por id, local y confirmada', async () => {
    const f = fetchFalso(() => ({ cuerpo: [{ id: '90000001-0000-4000-8000-000000000000' }] }))
    const r = await dbCon(f).cancelarPorId(L1.id, '90000001-0000-4000-8000-000000000000')
    expect(r).toEqual({ ok: true })
    const p = f.peticiones[0]
    expect(p.method).toBe('PATCH')
    expect(p.url).toContain('tobook_reservas?')
    expect(p.url).toContain('id=eq.90000001-0000-4000-8000-000000000000')
    expect(p.url).toContain(`local_id=eq.${L1.id}`)
    expect(p.url).toContain('estado=eq.confirmada')
    expect(p.body).toMatchObject({ estado: 'cancelada' })
    expect(typeof p.body.cancelada_en).toBe('string')
  })

  it('cancelarPorId: no era de ese local -> ok:false (sin segunda escritura)', async () => {
    const f = fetchFalso(() => ({ cuerpo: [] }))
    expect(await dbCon(f).cancelarPorId(L1.id, '90000001-0000-4000-8000-000000000000')).toMatchObject({ ok: false })
    expect(f.peticiones.filter((p) => p.method === 'PATCH')).toHaveLength(1)
  })

  it('marcarNoPresentado: PATCH filtrado por id, local y confirmada', async () => {
    const f = fetchFalso(() => ({ cuerpo: [{ id: 'x' }] }))
    expect(await dbCon(f).marcarNoPresentado(L1.id, '90000001-0000-4000-8000-000000000000', true)).toEqual({ ok: true })
    expect(f.peticiones[0].url).toContain(`local_id=eq.${L1.id}`)
    expect(f.peticiones[0].body).toEqual({ no_presentado: true })
  })

  it('reservar: las llamadas del agente mandan los mismos 11 parámetros; el panel añade origen, creada_por y forzar', async () => {
    const f = fetchFalso(() => ({ cuerpo: { ok: true, reserva_id: 'r' } }))
    const db = dbCon(f)
    const base = { local_id: L1.id, fecha: DOMINGO, hora: '14:00', comensales: 2, nombre: 'X', telefono: '600112233', notas: null, call_id: 'c', aforo: 40, desde: '13:00', hasta: '16:00' }
    await db.reservar(base)
    expect(Object.keys(f.peticiones[0].body).sort()).toEqual(
      ['p_aforo', 'p_call_id', 'p_comensales', 'p_desde', 'p_fecha', 'p_hasta', 'p_hora', 'p_local', 'p_nombre', 'p_notas', 'p_telefono'].sort()
    )
    await db.reservar({ ...base, call_id: null, telefono: null, origen: 'personal', creada_por: USUARIO_A, forzar: true })
    expect(f.peticiones[1].body).toMatchObject({ p_origen: 'personal', p_creada_por: USUARIO_A, p_forzar: true, p_telefono: null })
  })

  it('cambiar: con reserva_id manda p_reserva_id (y p_forzar solo si se pide)', async () => {
    const f = fetchFalso(() => ({ cuerpo: { ok: true, reserva_id: 'r' } }))
    await dbCon(f).cambiar({ local_id: L1.id, reserva_id: '90000001-0000-4000-8000-000000000000', fecha: DOMINGO, hora: '14:00', comensales: 2, aforo: 40, desde: '13:00', hasta: '16:00' })
    expect(f.peticiones[0].body).toMatchObject({ p_reserva_id: '90000001-0000-4000-8000-000000000000', p_call_id: null, p_telefono: null })
    expect(f.peticiones[0].body).not.toHaveProperty('p_forzar')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('SQL: supabase/tobook_pieza1_funciones.sql (parámetros nuevos con valor por defecto)', () => {
  const sql = readFileSync(new URL('../supabase/tobook_pieza1_funciones.sql', import.meta.url), 'utf8')
  const sinComentarios = sql.replace(/--[^\n]*/g, '')

  it('quita las firmas viejas (sin sobrecargas) dentro de una transacción', () => {
    expect(sinComentarios).toMatch(/begin;/)
    expect(sinComentarios).toMatch(/commit;/)
    expect(sinComentarios).toMatch(/drop function if exists public\.tobook_reservar\(uuid, date, time, int, text, text, text, text, int, time, time\);/)
    expect(sinComentarios).toMatch(/drop function if exists public\.tobook_cambiar\(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time, boolean\);/)
  })

  it('los parámetros nuevos llevan valor por defecto (el agente no cambia)', () => {
    expect(sinComentarios).toMatch(/p_origen\s+text\s+default 'agente'/)
    expect(sinComentarios).toMatch(/p_creada_por\s+uuid\s+default null/)
    expect(sinComentarios).toMatch(/p_forzar\s+boolean\s+default false/)
    expect(sinComentarios).toMatch(/p_reserva_id\s+uuid\s+default null/)
  })

  it('las funciones nuevas siguen siendo solo del servidor', () => {
    expect(sinComentarios).toMatch(/revoke execute on function public\.tobook_reservar\([^)]*\)\s*from public, anon, authenticated;/)
    expect(sinComentarios).toMatch(/revoke execute on function public\.tobook_cambiar\([^)]*\)\s*from public, anon, authenticated;/)
    expect(sinComentarios).toMatch(/grant execute on function public\.tobook_reservar\([^)]*\)\s*to service_role;/)
    expect(sinComentarios).toMatch(/grant execute on function public\.tobook_cambiar\([^)]*\)\s*to service_role;/)
    expect(sinComentarios).not.toMatch(/grant execute on function public\.tobook_(reservar|cambiar)[^;]*to (anon|authenticated)/)
  })

  it('forzar solo vale para reservas del personal, y sigue bloqueando el local', () => {
    expect(sinComentarios).toMatch(/p_forzar[\s\S]*p_origen\s*<>\s*'personal'/)
    const reservar = sinComentarios.slice(sinComentarios.indexOf('create or replace function public.tobook_reservar('), sinComentarios.indexOf('create or replace function public.tobook_cambiar('))
    expect(reservar).toMatch(/for update/)
    expect(reservar).toMatch(/not coalesce\(p_forzar, false\)/)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Revisión adversaria (tarea 6): cancelar una reserva que ya se CAMBIÓ (el agente o el personal la
// pasaron a otra hora: la vieja queda 'cancelada' y la nueva lleva sustituye_a = la vieja). El panel
// con la lista sin refrescar, o a la vez que el agente, pulsa «cancelar» sobre la vieja: no se puede
// contestar ok:true («ya estaba cancelada») porque la reserva sigue VIVA con otro id.
describe('cancelar una reserva que ya se cambió por otra', () => {
  const VIEJA = '90000001-0000-4000-8000-000000000000'
  const NUEVA = '90000002-0000-4000-8000-000000000000'
  function fetchFalso(responder) {
    const peticiones = []
    const fn = vi.fn(async (url, init) => {
      const p = { url: String(url), method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) }
      peticiones.push(p)
      const { status = 200, cuerpo } = responder(p) ?? {}
      return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
    })
    fn.peticiones = peticiones
    return fn
  }
  const dbCon = (fetch) => crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch })

  it('db.cancelarPorId: la vieja está cancelada porque se cambió -> ok:false cambiada (nunca ok:true)', async () => {
    const f = fetchFalso((p) => {
      if (p.method === 'PATCH') return { cuerpo: [] }
      if (p.url.includes('sustituye_a=eq.')) return { cuerpo: [{ id: NUEVA }] }
      return { cuerpo: [{ estado: 'cancelada' }] }
    })
    const r = await dbCon(f).cancelarPorId(L1.id, VIEJA)
    expect(r).toMatchObject({ ok: false, motivo: 'cambiada' })
    // La búsqueda de la nueva va filtrada por el mismo local.
    const busca = f.peticiones.find((p) => p.url.includes('sustituye_a=eq.'))
    expect(busca.method).toBe('GET')
    expect(busca.url).toContain(`sustituye_a=eq.${VIEJA}`)
    expect(busca.url).toContain(`local_id=eq.${L1.id}`)
  })

  it('db.cancelarPorId: cancelada de verdad (sin otra que la sustituya) -> ok:true ya_estaba', async () => {
    const f = fetchFalso((p) => {
      if (p.method === 'PATCH') return { cuerpo: [] }
      if (p.url.includes('sustituye_a=eq.')) return { cuerpo: [] }
      return { cuerpo: [{ estado: 'cancelada' }] }
    })
    expect(await dbCon(f).cancelarPorId(L1.id, VIEJA)).toEqual({ ok: true, ya_estaba: true })
  })

  it('/panel/cancelar: si la base dice «cambiada», el panel lo dice (ok:false cambiada)', async () => {
    const db = crearDbFalsa()
    db.cancelarPorId.mockResolvedValueOnce({ ok: false, motivo: 'cambiada' })
    const r = await pedir(panelCancelar, { local_id: L1.id, reserva_id: VIEJA }, conToken(TOKEN_A), crearDeps(db))
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: false, motivo: 'cambiada' })
  })
})
