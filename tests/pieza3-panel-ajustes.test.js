// Pieza 3, tarea 4: rutas del dueño (ajustes y usuarios).
//
// Contrato que fijan estas pruebas (pruebas primero; el código va detrás):
//   - turnosValidos(turnos) en comun.js: las mismas reglas que tobook_turnos_validos de la base.
//   - POST /panel/ajustes  { local_id, cambios, confirmar? }   solo dueño (403 solo_dueno)
//       cambios admite solo nombre_hablado, direccion, extras_lista, como_llegar, turnos,
//       dias_cerrados, grupo_max, antelacion_min_minutos, telefono_aviso, email_aviso
//       (otra clave -> 400 campo_no_permitido).
//       -> { ok:true } | datos_invalidos (con campo) | sin_destino_aviso | hay_afectadas (afectadas)
//   - POST /panel/usuarios { local_id, accion, email?, miembro_id? }   solo dueño
//       listar -> { ok:true, usuarios:[{ miembro_id, email, papel, local_id }] } de su cuenta
//       anadir -> { ok:true } | email_no_valido | ya_esta
//       quitar -> { ok:true } | no_encontrada | no_se_puede (un dueño, o de otra cuenta)
//   Un encargado -> 403 solo_dueno SIN tocar la base (riesgo 2 del plan).
//
// Datos inventados: Casa Lola, 600 000 0xx, correos @casalola.example.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

import { crearDb } from '../servidor/lib/db.js'
import { turnosValidos } from '../servidor/lib/comun.js'
import { panelAjustes, panelUsuarios } from '../servidor/rutas/panel-ajustes.js'
import { crearServidor } from '../servidor/index.js'

const AHORA = new Date('2026-12-12T10:00:00Z') // sábado 12-dic-2026, 11:00 en Madrid
const AYER = '2026-12-11'
const SABADO = '2026-12-12'
const DOMINGO = '2026-12-13'

const TURNOS = [
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:30', hasta: '23:30', aforo: 40 },
]
const CUENTA = 'c3333333-3333-4333-8333-333333333333'
const OTRA_CUENTA = 'c4444444-4444-4444-8444-444444444444'
const LA = Object.freeze({
  id: '33333333-3333-4333-8333-333333333333',
  cuenta_id: CUENTA,
  nombre: 'Casa Lola',
  nombre_hablado: 'Casa Lola',
  estado: 'activo',
  telefono_aviso: '+34600000099',
  email_aviso: 'avisos@casalola.example',
  turnos: TURNOS,
  dias_cerrados: [],
  grupo_max: 20,
  antelacion_min_minutos: 0,
  activo: true,
  extras_lista: [],
  como_llegar: null,
  direccion: 'Calle Inventada 1',
})
const LB = Object.freeze({ ...LA, id: '44444444-4444-4444-8444-444444444444', cuenta_id: OTRA_CUENTA, nombre: 'Lola Playa' })

const DUENO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ENCARGADO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const AJENO = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const TOKEN_DUENO = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkIn0.firmaDueno'
const TOKEN_ENC = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJlIn0.firmaEnc'

const M_DUENO = '10000000-0000-4000-8000-000000000001'
const M_ENC = '10000000-0000-4000-8000-000000000002'
const M_AJENO = '10000000-0000-4000-8000-000000000003'

let n = 0
const nuevoId = () => `2${String(++n).padStart(7, '0')}-0000-4000-8000-000000000000`

// Base simulada: locales, reservas confirmadas, miembros y usuarios de Auth.
function crearBase({ reservas = [] } = {}) {
  const locales = new Map([[LA.id, { ...LA }], [LB.id, { ...LB }]])
  const filas = reservas.map((r) => ({ id: nuevoId(), local_id: LA.id, estado: 'confirmada', ...r }))
  const usuarios = [
    { id: DUENO, email: 'dueno@casalola.example' },
    { id: ENCARGADO, email: 'sala@casalola.example' },
    { id: AJENO, email: 'jefe@lolaplaya.example' },
  ]
  const miembros = [
    { id: M_DUENO, usuario_id: DUENO, cuenta_id: CUENTA, papel: 'dueno', local_id: null, email: 'dueno@casalola.example' },
    { id: M_ENC, usuario_id: ENCARGADO, cuenta_id: CUENTA, papel: 'encargado', local_id: LA.id, email: 'sala@casalola.example' },
    { id: M_AJENO, usuario_id: AJENO, cuenta_id: OTRA_CUENTA, papel: 'dueno', local_id: null, email: 'jefe@lolaplaya.example' },
  ]
  const db = {
    locales,
    filas,
    usuarios,
    miembros,
    usuarioDeToken: vi.fn(async (t) => (t === TOKEN_DUENO ? { id: DUENO } : t === TOKEN_ENC ? { id: ENCARGADO } : null)),
    accesosDeUsuario: vi.fn(async (u) =>
      u === DUENO ? [{ local_id: LA.id, papel: 'dueno' }] : u === ENCARGADO ? [{ local_id: LA.id, papel: 'encargado' }] : []),
    obtenerLocalPorId: vi.fn(async (id) => (locales.has(id) ? { ...locales.get(id) } : null)),
    actualizarLocal: vi.fn(async (local_id, cambios) => {
      const l = locales.get(local_id)
      if (!l) return { ok: false, motivo: 'no_encontrada' }
      Object.assign(l, cambios)
      return { ok: true }
    }),
    reservasDesde: vi.fn(async (local_id, fecha) =>
      filas.filter((r) => r.local_id === local_id && r.estado === 'confirmada' && r.fecha >= fecha).map((r) => ({ fecha: r.fecha, hora: `${r.hora}:00` }))),
    miembrosDeCuenta: vi.fn(async (cuenta_id) =>
      miembros.filter((m) => m.cuenta_id === cuenta_id).map((m) => ({ ...m }))),
    miembroPorId: vi.fn(async (id) => {
      const m = miembros.find((x) => x.id === id)
      return m ? { ...m } : null
    }),
    usuarioPorEmail: vi.fn(async (email) => usuarios.find((u) => u.email === email) ?? null),
    crearUsuarioConfirmado: vi.fn(async (email) => {
      const u = { id: `d${String(++n).padStart(7, '0')}-0000-4000-8000-000000000000`, email }
      usuarios.push(u)
      return { id: u.id }
    }),
    anadirMiembro: vi.fn(async (fila) => {
      if (miembros.some((m) => m.usuario_id === fila.usuario_id && m.cuenta_id === fila.cuenta_id && m.local_id === fila.local_id)) {
        return { ok: false, motivo: 'ya_esta' }
      }
      miembros.push({ id: nuevoId(), ...fila })
      return { ok: true }
    }),
    quitarMiembro: vi.fn(async (id, cuenta_id) => {
      const i = miembros.findIndex((m) => m.id === id && m.cuenta_id === cuenta_id && m.papel === 'encargado')
      if (i < 0) return { ok: false, motivo: 'no_encontrada' }
      miembros.splice(i, 1)
      return { ok: true }
    }),
  }
  return db
}

const deps = (db = crearBase()) => ({ db, avisar: vi.fn(async () => ({ sms: true })), env: {}, ahora: () => new Date(AHORA) })
const conToken = (t = TOKEN_DUENO) => ({ 'content-type': 'application/json', authorization: `Bearer ${t}` })
const pedir = (ruta, cuerpo, d, headers = conToken()) => ruta({ rawBody: JSON.stringify(cuerpo), headers, deps: d })
const funcionesDeBase = (db) => Object.entries(db).filter(([k, v]) => typeof v === 'function' && !['usuarioDeToken', 'accesosDeUsuario'].includes(k))
const ajustar = (cambios, d, extra = {}) => pedir(panelAjustes, { local_id: LA.id, cambios, ...extra }, d)

// ─────────────────────────────────────────────────────────────────────────────
describe('turnosValidos (mismas reglas que tobook_turnos_validos)', () => {
  it('acepta los turnos de siempre y la lista vacía', () => {
    expect(turnosValidos(TURNOS)).toBe(true)
    expect(turnosValidos([])).toBe(true)
    expect(turnosValidos([{ dias: [5, 6], desde: '20:00', hasta: '23:59', aforo: 999999 }])).toBe(true)
  })

  it('dos turnos que no comparten día pueden solaparse en hora', () => {
    expect(turnosValidos([
      { dias: [1, 2], desde: '13:00', hasta: '16:00', aforo: 10 },
      { dias: [3], desde: '14:00', hasta: '17:00', aforo: 10 },
    ])).toBe(true)
  })

  it('rechaza lo que la base rechaza', () => {
    const t = { dias: [1], desde: '13:00', hasta: '16:00', aforo: 10 }
    for (const malo of [
      null,
      {},
      'turnos',
      [null],
      [{ ...t, dias: [] }],
      [{ ...t, dias: [0] }],
      [{ ...t, dias: [8] }],
      [{ ...t, dias: [1.5] }],
      [{ ...t, dias: ['1'] }],
      [{ ...t, dias: 1 }],
      [{ ...t, desde: '9:00' }],
      [{ ...t, desde: '24:00' }],
      [{ ...t, hasta: '16:60' }],
      [{ ...t, desde: '13:00:00' }],
      [{ ...t, desde: '16:00', hasta: '13:00' }],
      [{ ...t, desde: '13:00', hasta: '13:00' }],
      [{ ...t, aforo: 0 }],
      [{ ...t, aforo: 1000000 }],
      [{ ...t, aforo: 10.5 }],
      [{ ...t, aforo: '10' }],
      [t, { ...t, desde: '15:00', hasta: '18:00' }],
      [t, { ...t, dias: [1, 2], desde: '12:00', hasta: '13:30' }],
    ]) {
      expect(turnosValidos(malo), JSON.stringify(malo)).toBe(false)
    }
  })

  it('turnos que se tocan (uno acaba cuando empieza el otro) no se solapan', () => {
    expect(turnosValidos([
      { dias: [1], desde: '13:00', hasta: '16:00', aforo: 10 },
      { dias: [1], desde: '16:00', hasta: '18:00', aforo: 10 },
    ])).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('entrada: sesión, local y papel', () => {
  for (const [nombre, ruta, cuerpo] of [
    ['ajustes', panelAjustes, { cambios: { grupo_max: 12 } }],
    ['usuarios', panelUsuarios, { accion: 'listar' }],
  ]) {
    it(`${nombre}: sin token -> 401 sin tocar la base`, async () => {
      const d = deps()
      const r = await pedir(ruta, { local_id: LA.id, ...cuerpo }, d, { 'content-type': 'application/json' })
      expect(r.status).toBe(401)
      for (const [k, f] of funcionesDeBase(d.db)) expect(f, k).not.toHaveBeenCalled()
    })

    it(`${nombre}: un encargado -> 403 solo_dueno sin tocar la base`, async () => {
      const d = deps()
      const r = await pedir(ruta, { local_id: LA.id, ...cuerpo }, d, conToken(TOKEN_ENC))
      expect(r.status).toBe(403)
      expect(r.body).toEqual({ ok: false, error: 'solo_dueno' })
      for (const [k, f] of funcionesDeBase(d.db)) expect(f, k).not.toHaveBeenCalled()
    })

    it(`${nombre}: local ajeno -> 403 sin tocar la base`, async () => {
      const d = deps()
      const r = await pedir(ruta, { local_id: LB.id, ...cuerpo }, d)
      expect(r.status).toBe(403)
      for (const [k, f] of funcionesDeBase(d.db)) expect(f, k).not.toHaveBeenCalled()
    })

    it(`${nombre}: Auth no contesta -> 503`, async () => {
      const d = deps()
      d.db.usuarioDeToken.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
      const r = await pedir(ruta, { local_id: LA.id, ...cuerpo }, d)
      expect(r.status).toBe(503)
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/ajustes', () => {
  it('cambiar el grupo máximo -> ok:true y se guarda', async () => {
    const d = deps()
    const r = await ajustar({ grupo_max: 12 }, d)
    expect(r.body).toEqual({ ok: true })
    expect(d.db.locales.get(LA.id).grupo_max).toBe(12)
  })

  it('campos que no se pueden tocar -> 400 campo_no_permitido, sin escribir', async () => {
    for (const cambios of [{ estado: 'activo' }, { cuenta_id: OTRA_CUENTA }, { grupo_max: 12, activo: false }, { retell_agent_id: 'x' }, { nombre: 'Otro' }]) {
      const d = deps()
      const r = await ajustar(cambios, d)
      expect(r.status, JSON.stringify(cambios)).toBe(400)
      expect(r.body).toEqual({ ok: false, error: 'campo_no_permitido' })
      expect(d.db.actualizarLocal).not.toHaveBeenCalled()
    }
  })

  it('cambios que no son un objeto -> 400', async () => {
    for (const cambios of [null, [], 'grupo_max', 3]) {
      const r = await ajustar(cambios, deps())
      expect(r.status).toBe(400)
    }
  })

  it('turnos solapados -> datos_invalidos con campo turnos', async () => {
    const d = deps()
    const r = await ajustar({ turnos: [TURNOS[0], { ...TURNOS[0], desde: '15:00', hasta: '18:00' }] }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos', campo: 'turnos' })
    expect(d.db.actualizarLocal).not.toHaveBeenCalled()
  })

  it('extras fuera de la lista -> datos_invalidos con campo extras_lista', async () => {
    const r = await ajustar({ extras_lista: ['piscina'] }, deps())
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos', campo: 'extras_lista' })
  })

  it('cómo llegar de 301 caracteres -> datos_invalidos; de 300 -> ok', async () => {
    expect((await ajustar({ como_llegar: 'a'.repeat(301) }, deps())).body).toEqual({ ok: false, motivo: 'datos_invalidos', campo: 'como_llegar' })
    expect((await ajustar({ como_llegar: 'a'.repeat(300) }, deps())).body).toEqual({ ok: true })
  })

  it('otros campos mal formados -> datos_invalidos con su campo', async () => {
    const casos = [
      [{ grupo_max: 0 }, 'grupo_max'],
      [{ grupo_max: 2.5 }, 'grupo_max'],
      [{ grupo_max: '12' }, 'grupo_max'],
      [{ antelacion_min_minutos: -1 }, 'antelacion_min_minutos'],
      [{ dias_cerrados: ['31-12-2026'] }, 'dias_cerrados'],
      [{ dias_cerrados: '2026-12-31' }, 'dias_cerrados'],
      [{ telefono_aviso: '960000000' }, 'telefono_aviso'],
      [{ telefono_aviso: 'no' }, 'telefono_aviso'],
      [{ email_aviso: 'avisos-casalola' }, 'email_aviso'],
      [{ email_aviso: 'bien@casalola.example, mal' }, 'email_aviso'],
      [{ nombre_hablado: 7 }, 'nombre_hablado'],
      [{ direccion: 'x'.repeat(301) }, 'direccion'],
    ]
    for (const [cambios, campo] of casos) {
      const d = deps()
      const r = await ajustar(cambios, d)
      expect(r.body, JSON.stringify(cambios)).toEqual({ ok: false, motivo: 'datos_invalidos', campo })
      expect(d.db.actualizarLocal).not.toHaveBeenCalled()
    }
  })

  it('días cerrados con un año que la base no acepta o fuera de rango -> datos_invalidos con su campo, sin tocar la base', async () => {
    for (const f of ['0000-01-01', '0001-01-01', '1999-12-31', '2101-01-01']) {
      const d = deps()
      const r = await ajustar({ dias_cerrados: [f] }, d)
      expect(r.body, f).toEqual({ ok: false, motivo: 'datos_invalidos', campo: 'dias_cerrados' })
      expect(d.db.actualizarLocal).not.toHaveBeenCalled()
    }
    expect((await ajustar({ dias_cerrados: ['2000-01-01', '2100-12-31'] }, deps())).body).toEqual({ ok: true })
  })

  it('el teléfono de aviso se guarda en +34; los extras sin repetir', async () => {
    const d = deps()
    expect((await ajustar({ telefono_aviso: '600 000 011', extras_lista: ['terraza', 'wifi', 'terraza'] }, d)).body).toEqual({ ok: true })
    expect(d.db.actualizarLocal).toHaveBeenCalledWith(LA.id, { telefono_aviso: '+34600000011', extras_lista: ['terraza', 'wifi'] })
  })

  it('quitar el móvil y el correo de aviso a la vez -> sin_destino_aviso, sin escribir', async () => {
    const d = deps()
    const r = await ajustar({ telefono_aviso: '', email_aviso: null }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'sin_destino_aviso' })
    expect(d.db.actualizarLocal).not.toHaveBeenCalled()
  })

  it('quitar solo el móvil, quedando el correo -> ok:true', async () => {
    const d = deps()
    expect((await ajustar({ telefono_aviso: null }, d)).body).toEqual({ ok: true })
    expect(d.db.locales.get(LA.id).telefono_aviso).toBeNull()
  })

  it('quitar el turno de cena con 3 reservas confirmadas de mañana -> hay_afectadas 3; con confirmar -> ok y siguen ahí', async () => {
    const db = crearBase({
      reservas: [
        { fecha: DOMINGO, hora: '21:00', comensales: 2 },
        { fecha: DOMINGO, hora: '21:30', comensales: 4 },
        { fecha: DOMINGO, hora: '22:00', comensales: 2 },
        { fecha: DOMINGO, hora: '14:00', comensales: 2 }, // comida: sigue dentro
        { fecha: DOMINGO, hora: '21:00', comensales: 2, estado: 'cancelada' },
      ],
    })
    const d = deps(db)
    const sinCena = [TURNOS[0]]
    const r = await ajustar({ turnos: sinCena }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'hay_afectadas', afectadas: 3 })
    expect(db.actualizarLocal).not.toHaveBeenCalled()
    expect(db.reservasDesde).toHaveBeenCalledWith(LA.id, SABADO)

    const c = await ajustar({ turnos: sinCena }, d, { confirmar: true })
    expect(c.body).toEqual({ ok: true })
    expect(db.locales.get(LA.id).turnos).toEqual(sinCena)
    expect(db.filas.filter((x) => x.estado === 'confirmada')).toHaveLength(4)
  })

  it('cerrar mañana con reservas -> hay_afectadas; reservas de ayer no cuentan', async () => {
    const db = crearBase({
      reservas: [
        { fecha: DOMINGO, hora: '14:00', comensales: 2 },
        { fecha: AYER, hora: '14:00', comensales: 2 },
      ],
    })
    const r = await ajustar({ dias_cerrados: [DOMINGO] }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'hay_afectadas', afectadas: 1 })
  })

  it('reservas de hoy cuya hora ya pasó no cuentan como afectadas; las de hoy que faltan, sí', async () => {
    // AHORA = sábado 11:00 en Madrid. Se cierra el sábado entero.
    const db = crearBase({
      reservas: [
        { fecha: SABADO, hora: '10:30', comensales: 2 }, // ya pasó: no cuenta
        { fecha: SABADO, hora: '11:00', comensales: 2 }, // es ahora: cuenta
        { fecha: SABADO, hora: '14:00', comensales: 2 }, // todavía no: cuenta
      ],
    })
    db.locales.get(LA.id).turnos = [{ ...TURNOS[0], desde: '10:00' }, TURNOS[1]]
    const r = await ajustar({ dias_cerrados: [SABADO] }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'hay_afectadas', afectadas: 2 })
  })

  it('mover la comida de hoy cuando ya se sirvió -> ok:true sin pedir confirmación', async () => {
    // A las 18:00 de Madrid la comida de las 13:00 ya pasó: cambiarla no deja a nadie fuera.
    const db = crearBase({ reservas: [{ fecha: SABADO, hora: '13:00', comensales: 2 }] })
    const d = { ...deps(db), ahora: () => new Date('2026-12-12T17:00:00Z') }
    const r = await ajustar({ turnos: [{ ...TURNOS[0], desde: '13:30' }, TURNOS[1]] }, d)
    expect(r.body).toEqual({ ok: true })
  })

  it('cambiar turnos sin dejar a nadie fuera -> ok:true sin pedir confirmación', async () => {
    const db = crearBase({ reservas: [{ fecha: DOMINGO, hora: '21:00', comensales: 2 }] })
    const r = await ajustar({ turnos: [TURNOS[0], { ...TURNOS[1], desde: '20:00', aforo: 50 }] }, deps(db))
    expect(r.body).toEqual({ ok: true })
  })

  it('no se pueden leer las reservas -> error, sin escribir', async () => {
    const db = crearBase()
    db.reservasDesde.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
    const r = await ajustar({ turnos: [TURNOS[0]] }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'error' })
    expect(db.actualizarLocal).not.toHaveBeenCalled()
  })

  it('la base rechaza por un check (http_400_23514) -> datos_invalidos sin campo', async () => {
    const db = crearBase()
    db.actualizarLocal.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'http_400_23514' }))
    const r = await ajustar({ grupo_max: 12 }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos' })
  })

  it('la base falla al escribir -> error, nunca ok', async () => {
    const db = crearBase()
    db.actualizarLocal.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
    const r = await ajustar({ grupo_max: 12 }, deps(db))
    expect(r.body).toEqual({ ok: false, motivo: 'error' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('/panel/usuarios', () => {
  const usuarios = (cuerpo, d, t) => pedir(panelUsuarios, { local_id: LA.id, ...cuerpo }, d, conToken(t))

  it('listar -> los de su cuenta, nunca los de otra', async () => {
    const d = deps()
    const r = await usuarios({ accion: 'listar' }, d)
    expect(r.body.ok).toBe(true)
    expect(r.body.usuarios).toEqual([
      { miembro_id: M_DUENO, email: 'dueno@casalola.example', papel: 'dueno', local_id: null },
      { miembro_id: M_ENC, email: 'sala@casalola.example', papel: 'encargado', local_id: LA.id },
    ])
    expect(d.db.miembrosDeCuenta).toHaveBeenCalledWith(CUENTA)
    expect(JSON.stringify(r.body)).not.toContain('lolaplaya')
  })

  it('acción desconocida -> 400', async () => {
    expect((await usuarios({ accion: 'borrar_todo' }, deps())).status).toBe(400)
  })

  it('anadir un correo nuevo -> crea el usuario confirmado y lo da de alta como encargado de ese local', async () => {
    const d = deps()
    const r = await usuarios({ accion: 'anadir', email: '  Nuevo@CasaLola.example ' }, d)
    expect(r.body).toEqual({ ok: true })
    expect(d.db.crearUsuarioConfirmado).toHaveBeenCalledWith('nuevo@casalola.example')
    const fila = d.db.miembros.at(-1)
    expect(fila).toMatchObject({ cuenta_id: CUENTA, papel: 'encargado', local_id: LA.id, email: 'nuevo@casalola.example' })
  })

  it('anadir un correo que ya tiene usuario (de otra cuenta) -> lo localiza, no lo crea', async () => {
    const d = deps()
    const r = await usuarios({ accion: 'anadir', email: 'jefe@lolaplaya.example' }, d)
    expect(r.body).toEqual({ ok: true })
    expect(d.db.crearUsuarioConfirmado).not.toHaveBeenCalled()
    expect(d.db.miembros.at(-1)).toMatchObject({ usuario_id: AJENO, cuenta_id: CUENTA, papel: 'encargado', local_id: LA.id })
  })

  it('anadir un correo que ya es encargado de ese local -> ya_esta', async () => {
    const d = deps()
    const r = await usuarios({ accion: 'anadir', email: 'sala@casalola.example' }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'ya_esta' })
    expect(d.db.miembros).toHaveLength(3)
  })

  it('anadir al propio dueño -> ya_esta (ya entra a todos los locales)', async () => {
    const d = deps()
    expect((await usuarios({ accion: 'anadir', email: 'dueno@casalola.example' }, d)).body).toEqual({ ok: false, motivo: 'ya_esta' })
    expect(d.db.anadirMiembro).not.toHaveBeenCalled()
  })

  it('anadir un correo mal escrito -> email_no_valido sin tocar Auth', async () => {
    for (const email of ['', 'sala', 'sala@', 'sala@casalola', 'a b@casalola.example', 'x@y.es, z@y.es', null, 7]) {
      const d = deps()
      expect((await usuarios({ accion: 'anadir', email }, d)).body, String(email)).toEqual({ ok: false, motivo: 'email_no_valido' })
      expect(d.db.usuarioPorEmail).not.toHaveBeenCalled()
      expect(d.db.crearUsuarioConfirmado).not.toHaveBeenCalled()
    }
  })

  it('Auth falla al crear -> error, sin alta', async () => {
    const d = deps()
    d.db.crearUsuarioConfirmado.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'http_500' }))
    expect((await usuarios({ accion: 'anadir', email: 'nuevo@casalola.example' }, d)).body).toEqual({ ok: false, motivo: 'error' })
    expect(d.db.anadirMiembro).not.toHaveBeenCalled()
  })

  it('quitar un encargado de su cuenta -> ok:true y desaparece la fila (no el usuario)', async () => {
    const d = deps()
    expect((await usuarios({ accion: 'quitar', miembro_id: M_ENC }, d)).body).toEqual({ ok: true })
    expect(d.db.quitarMiembro).toHaveBeenCalledWith(M_ENC, CUENTA)
    expect(d.db.miembros.some((m) => m.id === M_ENC)).toBe(false)
    expect(d.db.usuarios.some((u) => u.id === ENCARGADO)).toBe(true)
  })

  it('quitar un miembro de otra cuenta -> no_se_puede, sin borrar', async () => {
    const d = deps()
    expect((await usuarios({ accion: 'quitar', miembro_id: M_AJENO }, d)).body).toEqual({ ok: false, motivo: 'no_se_puede' })
    expect(d.db.quitarMiembro).not.toHaveBeenCalled()
  })

  it('quitar a un dueño -> no_se_puede', async () => {
    const d = deps()
    expect((await usuarios({ accion: 'quitar', miembro_id: M_DUENO }, d)).body).toEqual({ ok: false, motivo: 'no_se_puede' })
    expect(d.db.quitarMiembro).not.toHaveBeenCalled()
  })

  it('quitar uno que no existe -> no_encontrada; id mal formado -> 400', async () => {
    expect((await usuarios({ accion: 'quitar', miembro_id: '10000000-0000-4000-8000-000000000099' }, deps())).body).toEqual({ ok: false, motivo: 'no_encontrada' })
    expect((await usuarios({ accion: 'quitar', miembro_id: 'x' }, deps())).status).toBe(400)
  })

  it('la base falla al listar -> error', async () => {
    const d = deps()
    d.db.miembrosDeCuenta.mockRejectedValue(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
    expect((await usuarios({ accion: 'listar' }, d)).body).toEqual({ ok: false, motivo: 'error' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db.js: métodos del dueño', () => {
  const URL_BASE = 'https://ejemplo.supabase.co'
  function fetchFalso(respuestas) {
    const pedidas = []
    const fn = vi.fn(async (url, init) => {
      pedidas.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers })
      const r = respuestas.shift() ?? { status: 200, cuerpo: [] }
      return new Response(r.status === 204 ? null : JSON.stringify(r.cuerpo), { status: r.status })
    })
    fn.pedidas = pedidas
    return fn
  }
  const db = (f) => crearDb({ url: URL_BASE, clave: 'sb_secret_falsa', fetch: f })

  it('actualizarLocal: PATCH por id con solo los cambios', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: [{ id: LA.id }] }, { status: 200, cuerpo: [] }])
    expect(await db(f).actualizarLocal(LA.id, { grupo_max: 12 })).toEqual({ ok: true })
    expect(f.pedidas[0].method).toBe('PATCH')
    expect(f.pedidas[0].url).toBe(`${URL_BASE}/rest/v1/tobook_locales?id=eq.${LA.id}&select=id`)
    expect(f.pedidas[0].body).toEqual({ grupo_max: 12 })
    expect(await db(f).actualizarLocal(LA.id, { grupo_max: 12 })).toEqual({ ok: false, motivo: 'no_encontrada' })
  })

  it('actualizarLocal: un check de la base sube como ErrorBase http_400_23514', async () => {
    const f = fetchFalso([{ status: 400, cuerpo: { code: '23514', message: 'check' } }])
    await expect(db(f).actualizarLocal(LA.id, { grupo_max: 12 })).rejects.toMatchObject({ codigo: 'http_400_23514' })
  })

  it('reservasDesde: confirmadas del local desde esa fecha', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: [{ fecha: DOMINGO, hora: '21:00:00' }] }])
    expect(await db(f).reservasDesde(LA.id, SABADO)).toEqual([{ fecha: DOMINGO, hora: '21:00:00' }])
    expect(f.pedidas[0].url).toContain(`tobook_reservas?select=fecha,hora&local_id=eq.${LA.id}&estado=eq.confirmada&fecha=gte.${SABADO}`)
  })

  it('reservasDesde pagina: 1000 en la primera página y la afectada en la segunda -> llegan todas', async () => {
    const mil = Array.from({ length: 1000 }, () => ({ fecha: DOMINGO, hora: '13:00:00' }))
    const f = fetchFalso([
      { status: 200, cuerpo: mil },
      { status: 200, cuerpo: [{ fecha: DOMINGO, hora: '21:00:00' }] },
      { status: 200, cuerpo: [] },
    ])
    const todas = await db(f).reservasDesde(LA.id, SABADO)
    expect(todas).toHaveLength(1001)
    expect(todas[1000]).toEqual({ fecha: DOMINGO, hora: '21:00:00' })
    expect(f.pedidas[0].url).toContain('&order=fecha.asc,hora.asc,id.asc&limit=1000&offset=0')
    expect(f.pedidas[1].url).toContain('&offset=1000')
    expect(f.pedidas[2].url).toContain('&offset=1001')
  })

  it('reservasDesde: una base que recorta a menos de 1000 por página tampoco se queda corta', async () => {
    const f = fetchFalso([
      { status: 200, cuerpo: [{ fecha: DOMINGO, hora: '13:00:00' }, { fecha: DOMINGO, hora: '13:30:00' }] },
      { status: 200, cuerpo: [{ fecha: DOMINGO, hora: '21:00:00' }] },
      { status: 200, cuerpo: [] },
    ])
    expect(await db(f).reservasDesde(LA.id, SABADO)).toHaveLength(3)
  })

  it('reservasDesde: una página que falla a medias -> excepción, nunca una lista corta', async () => {
    const f = fetchFalso([
      { status: 200, cuerpo: Array.from({ length: 1000 }, () => ({ fecha: DOMINGO, hora: '13:00:00' })) },
      { status: 503, cuerpo: { message: 'caida' } },
    ])
    await expect(db(f).reservasDesde(LA.id, SABADO)).rejects.toMatchObject({ name: 'ErrorBase' })
  })

  it('miembrosDeCuenta y miembroPorId', async () => {
    const fila = { id: M_ENC, usuario_id: ENCARGADO, cuenta_id: CUENTA, papel: 'encargado', local_id: LA.id, email: 'sala@casalola.example' }
    const f = fetchFalso([{ status: 200, cuerpo: [fila] }, { status: 200, cuerpo: [fila] }, { status: 200, cuerpo: [] }])
    expect(await db(f).miembrosDeCuenta(CUENTA)).toEqual([fila])
    expect(f.pedidas[0].url).toContain(`tobook_miembros?select=id,usuario_id,cuenta_id,papel,local_id,email&cuenta_id=eq.${CUENTA}`)
    expect(await db(f).miembroPorId(M_ENC)).toEqual(fila)
    expect(f.pedidas[1].url).toContain(`id=eq.${M_ENC}`)
    expect(await db(f).miembroPorId(M_ENC)).toBeNull()
  })

  it('anadirMiembro: insert; duplicado (409 23505) -> ya_esta', async () => {
    const f = fetchFalso([{ status: 201, cuerpo: null }, { status: 409, cuerpo: { code: '23505' } }])
    const fila = { usuario_id: ENCARGADO, cuenta_id: CUENTA, papel: 'encargado', local_id: LA.id, email: 'sala@casalola.example' }
    expect(await db(f).anadirMiembro(fila)).toEqual({ ok: true })
    expect(f.pedidas[0].method).toBe('POST')
    expect(f.pedidas[0].url).toBe(`${URL_BASE}/rest/v1/tobook_miembros`)
    expect(f.pedidas[0].body).toEqual(fila)
    expect(await db(f).anadirMiembro(fila)).toEqual({ ok: false, motivo: 'ya_esta' })
  })

  it('quitarMiembro: DELETE por id, cuenta y papel encargado en la misma petición', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: [{ id: M_ENC }] }, { status: 200, cuerpo: [] }])
    expect(await db(f).quitarMiembro(M_ENC, CUENTA)).toEqual({ ok: true })
    expect(f.pedidas[0].method).toBe('DELETE')
    expect(f.pedidas[0].url).toContain(`tobook_miembros?id=eq.${M_ENC}&cuenta_id=eq.${CUENTA}&papel=eq.encargado`)
    expect(await db(f).quitarMiembro(M_ENC, CUENTA)).toEqual({ ok: false, motivo: 'no_encontrada' })
  })

  it('usuarioPorEmail: GET /auth/v1/admin/users con filter y coincidencia exacta', async () => {
    const f = fetchFalso([
      { status: 200, cuerpo: { users: [{ id: AJENO, email: 'xsala@casalola.example' }, { id: ENCARGADO, email: 'sala@casalola.example' }] } },
      { status: 200, cuerpo: { users: [{ id: AJENO, email: 'xsala@casalola.example' }] } },
    ])
    expect(await db(f).usuarioPorEmail('sala@casalola.example')).toEqual({ id: ENCARGADO })
    expect(f.pedidas[0].method).toBe('GET')
    expect(f.pedidas[0].url).toContain(`${URL_BASE}/auth/v1/admin/users?`)
    expect(f.pedidas[0].url).toContain(`filter=${encodeURIComponent('sala@casalola.example')}`)
    expect(f.pedidas[0].headers.apikey).toBe('sb_secret_falsa')
    expect(f.pedidas[0].headers.Authorization).toBeUndefined()
    expect(await db(f).usuarioPorEmail('sala@casalola.example')).toBeNull()
  })

  it('crearUsuarioConfirmado: POST /auth/v1/admin/users con email_confirm:true', async () => {
    const f = fetchFalso([{ status: 200, cuerpo: { id: ENCARGADO, email: 'sala@casalola.example' } }])
    expect(await db(f).crearUsuarioConfirmado('sala@casalola.example')).toEqual({ id: ENCARGADO })
    expect(f.pedidas[0].method).toBe('POST')
    expect(f.pedidas[0].url).toBe(`${URL_BASE}/auth/v1/admin/users`)
    expect(f.pedidas[0].body).toEqual({ email: 'sala@casalola.example', email_confirm: true })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('por HTTP: las rutas del dueño están en RUTAS_PANEL', () => {
  let servidor
  let base
  beforeAll(async () => {
    servidor = crearServidor(deps())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    base = `http://127.0.0.1:${servidor.address().port}`
  })
  afterAll(() => new Promise((ok) => servidor.close(ok)))

  for (const ruta of ['/panel/ajustes', '/panel/usuarios']) {
    it(`${ruta}: sin token -> 401; encargado -> 403`, async () => {
      const sin = await fetch(`${base}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      expect(sin.status).toBe(401)
      const enc = await fetch(`${base}${ruta}`, { method: 'POST', headers: conToken(TOKEN_ENC), body: JSON.stringify({ local_id: LA.id, accion: 'listar', cambios: {} }) })
      expect(enc.status).toBe(403)
    })
  }
})
