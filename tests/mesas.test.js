// Mapa de mesas: lo que comprueba el servidor (sin base).
//
// Contrato:
//   - leerPlano (servidor/lib/mesas.js): mismos límites que los check de supabase/tobook_mesas.sql;
//     nombres repetidos (sin mayúsculas ni espacios de más) -> nombre_repetido.
//   - POST /panel/plano { local_id, plano }   solo el dueño (un encargado: 403 solo_dueno SIN tocar
//     la base). -> { ok:true, zonas, mesas, sin_mesa } | datos_invalidos | nombre_repetido |
//     no_encontrada | error (la base falla: nunca ok:true).
//   - POST /panel/mesa { local_id, reserva_id, mesa_id, forzar? }   dueño o encargado.
//     -> { ok:true, mesa_id } | mesa_pequena | mesa_ocupada | mesa_no_existe | no_encontrada | error
//   - Las dos están dadas de alta en el servidor (sin token: 401).
//   - db.js: guardarPlano y ponerMesa llaman a sus funciones de la base con el local en la petición.
//
// Datos inventados: Casa Lola.

import { describe, it, expect, vi } from 'vitest'

import { leerPlano, MAX_ZONAS, MAX_MESAS } from '../servidor/lib/mesas.js'
import { panelPlano, panelMesa } from '../servidor/rutas/panel-mesas.js'
import { crearDb } from '../servidor/lib/db.js'
import { crearServidor } from '../servidor/index.js'

const LA = Object.freeze({
  id: '33333333-3333-4333-8333-333333333333',
  cuenta_id: 'c3333333-3333-4333-8333-333333333333',
  nombre: 'Casa Lola',
  turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 }],
  dias_cerrados: [],
  grupo_max: 20,
  antelacion_min_minutos: 0,
  activo: true,
  estado: 'activo',
})
const AJENO = '44444444-4444-4444-8444-444444444444'
const DUENO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ENCARGADO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const TOKEN_DUENO = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkIn0.firmaDueno'
const TOKEN_ENC = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJlIn0.firmaEnc'
const RESERVA = '7aaaaaaa-0000-4000-8000-000000000001'
const MESA = '9aaaaaaa-0000-4000-8000-000000000001'

function crearBase() {
  return {
    usuarioDeToken: vi.fn(async (t) => (t === TOKEN_DUENO ? { id: DUENO } : t === TOKEN_ENC ? { id: ENCARGADO } : null)),
    accesosDeUsuario: vi.fn(async (u) =>
      u === DUENO ? [{ local_id: LA.id, papel: 'dueno' }] : u === ENCARGADO ? [{ local_id: LA.id, papel: 'encargado' }] : []),
    obtenerLocalPorId: vi.fn(async (id) => (id === LA.id ? { ...LA } : null)),
    guardarPlano: vi.fn(async (_local, plano) => ({
      ok: true,
      zonas: plano.zonas.length,
      mesas: plano.zonas.reduce((s, z) => s + z.mesas.length, 0),
      sin_mesa: 0,
    })),
    ponerMesa: vi.fn(async (p) => ({ ok: true, mesa_id: p.mesa_id })),
  }
}
const deps = (db = crearBase()) => ({ db, env: {}, ahora: () => new Date('2026-12-12T10:00:00Z') })
const conToken = (t = TOKEN_DUENO) => ({ 'content-type': 'application/json', authorization: `Bearer ${t}` })
const pedir = (ruta, cuerpo, d, headers = conToken()) => ruta({ rawBody: JSON.stringify(cuerpo), headers, deps: d })

const PLANO = {
  zonas: [
    { nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2, x: 0, y: 0 }, { nombre: '2', plazas: 4, x: 2, y: 0, forma: 'redonda' }] },
    { nombre: '  Terraza ', mesas: [{ nombre: 'T1', plazas: 6, x: 0, y: 3, forma: 'larga' }] },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
describe('leerPlano', () => {
  it('limpia el plano: recorta textos y pone x, y y forma por defecto', () => {
    const r = leerPlano({ zonas: [{ nombre: ' Sala  grande ', mesas: [{ nombre: 4, plazas: 4 }] }] })
    expect(r.plano).toEqual({ zonas: [{ nombre: 'Sala grande', mesas: [{ nombre: '4', plazas: 4, x: 0, y: 0, forma: 'cuadrada' }] }] })
  })

  it('conserva los id (en minúsculas) para actualizar en vez de crear', () => {
    const r = leerPlano({ zonas: [{ id: 'ABCDEF01-0000-4000-8000-000000000001', nombre: 'Sala', mesas: [{ id: MESA, nombre: '1', plazas: 2 }] }] })
    expect(r.plano.zonas[0].id).toBe('abcdef01-0000-4000-8000-000000000001')
    expect(r.plano.zonas[0].mesas[0].id).toBe(MESA)
  })

  it('un plano vacío vale (el local se queda sin mesas)', () => {
    expect(leerPlano({ zonas: [] }).plano).toEqual({ zonas: [] })
  })

  it.each([
    ['sin zonas', {}],
    ['no es objeto', []],
    ['zona sin nombre', { zonas: [{ nombre: '  ', mesas: [] }] }],
    ['zona sin lista de mesas', { zonas: [{ nombre: 'Sala' }] }],
    ['nombre de zona largo', { zonas: [{ nombre: 'x'.repeat(41), mesas: [] }] }],
    ['nombre de mesa largo', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: 'x'.repeat(13), plazas: 2 }] }] }],
    ['plazas 0', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 0 }] }] }],
    ['plazas 41', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 41 }] }] }],
    ['plazas con decimales', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2.5 }] }] }],
    ['plazas en texto', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: '4' }] }] }],
    ['fuera del plano', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2, x: 24 }] }] }],
    ['casilla negativa', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2, y: -1 }] }] }],
    ['forma rara', { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2, forma: 'estrella' }] }] }],
    ['id mal formado', { zonas: [{ id: 'abc', nombre: 'Sala', mesas: [] }] }],
    ['id repetido', { zonas: [{ nombre: 'Sala', mesas: [{ id: MESA, nombre: '1', plazas: 2 }, { id: MESA, nombre: '2', plazas: 2 }] }] }],
    ['demasiadas zonas', { zonas: Array.from({ length: MAX_ZONAS + 1 }, (_, i) => ({ nombre: `Z${i}`, mesas: [] })) }],
    ['demasiadas mesas', {
      zonas: [0, 1, 2].map((z) => ({ nombre: `Z${z}`, mesas: Array.from({ length: 70 }, (_, i) => ({ nombre: `${z}-${i}`, plazas: 2 })) })),
    }],
  ])('%s -> datos_invalidos', (_, plano) => {
    expect(leerPlano(plano)).toEqual({ motivo: 'datos_invalidos' })
  })

  it(`hasta ${MAX_MESAS} mesas en total valen`, () => {
    const plano = { zonas: [0, 1].map((z) => ({ nombre: `Z${z}`, mesas: Array.from({ length: 100 }, (_, i) => ({ nombre: `${z}-${i}`, plazas: 2 })) })) }
    expect(leerPlano(plano).plano).toBeTruthy()
  })

  it('dos mesas con el mismo nombre (aunque en zonas distintas o con mayúsculas) -> nombre_repetido', () => {
    const r = leerPlano({ zonas: [{ nombre: 'Sala', mesas: [{ nombre: 't1', plazas: 2 }] }, { nombre: 'Terraza', mesas: [{ nombre: ' T1 ', plazas: 2 }] }] })
    expect(r).toEqual({ motivo: 'nombre_repetido', nombre: 'T1' })
  })

  it('dos zonas con el mismo nombre -> nombre_repetido', () => {
    expect(leerPlano({ zonas: [{ nombre: 'Sala', mesas: [] }, { nombre: 'sala', mesas: [] }] }).motivo).toBe('nombre_repetido')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /panel/plano', () => {
  it('el dueño guarda el plano limpio', async () => {
    const d = deps()
    const r = await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ ok: true, zonas: 2, mesas: 3, sin_mesa: 0 })
    expect(d.db.guardarPlano).toHaveBeenCalledTimes(1)
    const [local, plano] = d.db.guardarPlano.mock.calls[0]
    expect(local).toBe(LA.id)
    expect(plano.zonas[1].nombre).toBe('Terraza')
  })

  it('un encargado -> 403 solo_dueno sin tocar la base', async () => {
    const d = deps()
    const r = await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d, conToken(TOKEN_ENC))
    expect(r.status).toBe(403)
    expect(r.body.error).toBe('solo_dueno')
    expect(d.db.guardarPlano).not.toHaveBeenCalled()
    expect(d.db.obtenerLocalPorId).not.toHaveBeenCalled()
  })

  it('sin token -> 401; local ajeno -> 403 sin tocar la base', async () => {
    const d = deps()
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d, { 'content-type': 'application/json' })).status).toBe(401)
    const r = await pedir(panelPlano, { local_id: AJENO, plano: PLANO }, d)
    expect(r.status).toBe(403)
    expect(d.db.guardarPlano).not.toHaveBeenCalled()
  })

  it('plano malo -> datos_invalidos sin llamar a la base', async () => {
    const d = deps()
    const r = await pedir(panelPlano, { local_id: LA.id, plano: { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 0 }] }] } }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'datos_invalidos' })
    expect(d.db.guardarPlano).not.toHaveBeenCalled()
  })

  it('nombre repetido -> nombre_repetido con el nombre', async () => {
    const d = deps()
    const r = await pedir(panelPlano, { local_id: LA.id, plano: { zonas: [{ nombre: 'Sala', mesas: [{ nombre: '1', plazas: 2 }, { nombre: '1', plazas: 4 }] }] } }, d)
    expect(r.body).toEqual({ ok: false, motivo: 'nombre_repetido', nombre: '1' })
  })

  it('la base dice no_encontrada o nombre_repetido -> se pasa tal cual', async () => {
    const d = deps()
    d.db.guardarPlano.mockResolvedValueOnce({ ok: false, motivo: 'no_encontrada' })
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)).body).toEqual({ ok: false, motivo: 'no_encontrada' })
    d.db.guardarPlano.mockResolvedValueOnce({ ok: false, motivo: 'nombre_repetido' })
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)).body).toEqual({ ok: false, motivo: 'nombre_repetido' })
  })

  it('la base falla o contesta algo raro -> error, nunca ok:true', async () => {
    const d = deps()
    const espia = vi.spyOn(console, 'error').mockImplementation(() => {})
    d.db.guardarPlano.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ErrorBase', codigo: 'timeout' }))
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)).body).toEqual({ ok: false, motivo: 'error' })
    d.db.guardarPlano.mockResolvedValueOnce({ ok: true })
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)).body).toEqual({ ok: false, motivo: 'error' })
    d.db.guardarPlano.mockResolvedValueOnce({ ok: false, motivo: 'local_desconocido' })
    expect((await pedir(panelPlano, { local_id: LA.id, plano: PLANO }, d)).body).toEqual({ ok: false, motivo: 'error' })
    espia.mockRestore()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /panel/mesa', () => {
  it('el encargado mueve una reserva de mesa', async () => {
    const d = deps()
    const r = await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA.toUpperCase() }, d, conToken(TOKEN_ENC))
    expect(r.body).toEqual({ ok: true, mesa_id: MESA })
    expect(d.db.ponerMesa).toHaveBeenCalledWith({ local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA, forzar: false })
  })

  it('mesa_id null deja la reserva sin mesa; forzar pasa a la base', async () => {
    const d = deps()
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: null }, d)).body).toEqual({ ok: true, mesa_id: null })
    await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA, forzar: true }, d)
    expect(d.db.ponerMesa).toHaveBeenLastCalledWith({ local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA, forzar: true })
  })

  it('reserva o mesa mal formadas, o sin mesa_id -> 400 sin tocar la base', async () => {
    const d = deps()
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: 'x', mesa_id: MESA }, d)).status).toBe(400)
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: 'x' }, d)).status).toBe(400)
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA }, d)).status).toBe(400)
    expect(d.db.ponerMesa).not.toHaveBeenCalled()
  })

  it('local ajeno -> 403 sin tocar la base', async () => {
    const d = deps()
    const r = await pedir(panelMesa, { local_id: AJENO, reserva_id: RESERVA, mesa_id: MESA }, d)
    expect(r.status).toBe(403)
    expect(d.db.ponerMesa).not.toHaveBeenCalled()
  })

  it('los «no» de la base llegan al panel con sus datos', async () => {
    const d = deps()
    const pide = () => pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA }, d)
    d.db.ponerMesa.mockResolvedValueOnce({ ok: false, motivo: 'mesa_pequena', plazas: 2 })
    expect((await pide()).body).toEqual({ ok: false, motivo: 'mesa_pequena', plazas: 2 })
    d.db.ponerMesa.mockResolvedValueOnce({ ok: false, motivo: 'mesa_ocupada', ocupada_por: { id: RESERVA, hora: '21:00', comensales: 4, nombre: 'no sale' } })
    expect((await pide()).body).toEqual({ ok: false, motivo: 'mesa_ocupada', ocupada_por: { id: RESERVA, hora: '21:00', comensales: 4 } })
    d.db.ponerMesa.mockResolvedValueOnce({ ok: false, motivo: 'mesa_no_existe' })
    expect((await pide()).body).toEqual({ ok: false, motivo: 'mesa_no_existe' })
    d.db.ponerMesa.mockResolvedValueOnce({ ok: false, motivo: 'no_encontrada' })
    expect((await pide()).body).toEqual({ ok: false, motivo: 'no_encontrada' })
  })

  it('la base falla -> error, nunca ok:true', async () => {
    const d = deps()
    const espia = vi.spyOn(console, 'error').mockImplementation(() => {})
    d.db.ponerMesa.mockRejectedValueOnce(new Error('red'))
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA }, d)).body).toEqual({ ok: false, motivo: 'error' })
    d.db.ponerMesa.mockResolvedValueOnce({ ok: false, motivo: 'local_desconocido' })
    expect((await pedir(panelMesa, { local_id: LA.id, reserva_id: RESERVA, mesa_id: MESA }, d)).body).toEqual({ ok: false, motivo: 'error' })
    espia.mockRestore()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('db.js: guardarPlano y ponerMesa', () => {
  const URL = 'https://ejemplo.supabase.co'
  function dbCon(respuestaJson) {
    const llamadas = []
    const fetch = vi.fn(async (url, init) => {
      llamadas.push({ url: String(url), init })
      return new Response(JSON.stringify(respuestaJson), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })
    return { db: crearDb({ url: URL, clave: 'sb_secret_x', fetch }), llamadas }
  }

  it('guardarPlano llama a tobook_guardar_plano con el local y el plano', async () => {
    const { db, llamadas } = dbCon({ ok: true, zonas: 1, mesas: 0, sin_mesa: 0 })
    const r = await db.guardarPlano(LA.id, { zonas: [{ nombre: 'Sala', mesas: [] }] })
    expect(r.ok).toBe(true)
    expect(llamadas[0].url).toBe(`${URL}/rest/v1/rpc/tobook_guardar_plano`)
    expect(JSON.parse(llamadas[0].init.body)).toEqual({ p_local: LA.id, p_plano: { zonas: [{ nombre: 'Sala', mesas: [] }] } })
  })

  it('ponerMesa llama a tobook_poner_mesa con local, reserva, mesa y forzar', async () => {
    const { db, llamadas } = dbCon({ ok: true, mesa_id: null })
    await db.ponerMesa({ local_id: LA.id, reserva_id: RESERVA, mesa_id: null })
    expect(llamadas[0].url).toBe(`${URL}/rest/v1/rpc/tobook_poner_mesa`)
    expect(JSON.parse(llamadas[0].init.body)).toEqual({ p_local: LA.id, p_reserva: RESERVA, p_mesa: null, p_forzar: false })
  })

  it('ids mal formados no salen a la red', async () => {
    const { db, llamadas } = dbCon({ ok: true })
    await expect(db.ponerMesa({ local_id: 'x', reserva_id: RESERVA, mesa_id: null })).rejects.toThrow()
    await expect(db.guardarPlano('x', { zonas: [] })).rejects.toThrow()
    expect(llamadas).toHaveLength(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('servidor: las rutas del mapa están dadas de alta', () => {
  it.each(['/panel/plano', '/panel/mesa'])('%s sin credencial -> 401 (no 404)', async (ruta) => {
    const servidor = crearServidor(deps())
    await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok))
    try {
      const { port } = servidor.address()
      const res = await fetch(`http://127.0.0.1:${port}${ruta}`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })
      expect(res.status).toBe(401)
    } finally {
      await new Promise((ok) => servidor.close(ok))
    }
  })
})
