// Mapa de mesas (supabase/tobook_mesas.sql), probado contra una base REAL: el Supabase local de
// usar y tirar de la CI. Nunca contra «tobook».
//
// Variables (las pone la CI; si falta alguna, las pruebas de base salen «skipped»):
//   SUPABASE_PRUEBAS_URL, SUPABASE_PRUEBAS_SECRET_KEY, SUPABASE_PRUEBAS_ANON_KEY
//   (mismo molde que tests/pieza3-base.test.js).
//
// Qué se comprueba:
//   * Un local sin plano reserva igual que siempre (sin mesa).
//   * Guardar el plano coloca las reservas que ya había.
//   * Cada reserva nueva recibe la mesa libre más pequeña en la que cabe, en ese turno; si la nota
//     nombra una zona («terraza»), esa zona primero; sin mesa que sirva, entra igual sin mesa.
//   * Una mesa vale para la comida y para la cena del mismo día.
//   * Cambiar una reserva conserva su mesa; cancelar la libera; deshacer la cancelación la recupera.
//   * tobook_poner_mesa: mesa_pequena, mesa_ocupada, forzar, sin mesa, mesa de otro local.
//   * Volver a guardar el plano: quitar una mesa recoloca sus reservas futuras; nombres repetidos
//     no se guardan; un id de otro local no se toca.
//   * Un encargado lee zonas y mesas de su local y no de otro; no escribe ni ejecuta las funciones.
//
// Datos inventados (Casa Lola, 600 000 0xx). Todo lo creado lleva un sufijo al azar y se borra en
// afterAll.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const URL_BASE = (process.env.SUPABASE_PRUEBAS_URL || '').trim().replace(/\/+$/, '')
const SECRETA = process.env.SUPABASE_PRUEBAS_SECRET_KEY || ''
const PUBLICA = process.env.SUPABASE_PRUEBAS_ANON_KEY || process.env.SUPABASE_PRUEBAS_PUBLISHABLE_KEY || ''
const ES_LA_DE_VERDAD = URL_BASE.includes('dttafgkugrfszmkoafbb')
const HAY_BASE = Boolean(URL_BASE && SECRETA && PUBLICA)
const TIEMPO = 30_000

async function pedir(ruta, { metodo = 'GET', cuerpo, clave = SECRETA, token, prefer } = {}) {
  const headers = { apikey: clave, Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json'
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${URL_BASE}${ruta}`, { method: metodo, headers, body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined })
  const texto = await res.text()
  let datos
  try {
    datos = texto ? JSON.parse(texto) : null
  } catch {
    datos = texto
  }
  return { status: res.status, datos }
}

async function admin(ruta, opciones = {}) {
  const r = await pedir(ruta, { ...opciones, clave: SECRETA })
  if (r.status >= 300) throw new Error(`${opciones.metodo || 'GET'} ${ruta.split('?')[0]} → ${r.status} ${JSON.stringify(r.datos)}`)
  return r.datos
}
const insertar = (tabla, filas) => admin(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: filas, prefer: 'return=representation' })
const lista = (ids) => `(${ids.map((x) => `"${x}"`).join(',')})`
const rpcAdmin = (fn, args) => admin(`/rest/v1/rpc/${fn}`, { metodo: 'POST', cuerpo: args })
const es4xx = (s) => s >= 400 && s < 500

if (ES_LA_DE_VERDAD) {
  describe('mapa de mesas · base', () => {
    it('no se ejecuta contra la base de verdad «tobook»', () => {
      throw new Error('SUPABASE_PRUEBAS_URL apunta a «tobook» (dttafgkugrfszmkoafbb): usar el Supabase local')
    })
  })
} else {
  const describir = HAY_BASE ? describe : describe.skip

  describir('mapa de mesas · base (contra el Supabase local)', () => {
    const sufijo = randomUUID().slice(0, 8)
    const creado = { usuarios: [], cuentas: [], locales: [] }
    let C1, C2, LA, LB
    let enc
    const DIA = '2030-06-04'
    const turnos = [
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
    ]
    let tel = 100
    const reservar = (hora, comensales, extra = {}) => {
      const cena = hora >= '20:00'
      return rpcAdmin('tobook_reservar', {
        p_local: LA, p_fecha: DIA, p_hora: hora, p_comensales: comensales,
        p_nombre: `PRUEBA mesas ${sufijo}`, p_telefono: `600000${++tel}`, p_notas: null,
        p_call_id: `mesas-${sufijo}-${tel}`, p_aforo: 40,
        p_desde: cena ? '20:00' : '13:00', p_hasta: cena ? '23:30' : '16:00',
        ...extra,
      })
    }
    const mesas = async () => {
      const filas = await admin(`/rest/v1/tobook_mesas?select=id,nombre,plazas,activa&local_id=eq.${LA}`)
      return Object.fromEntries(filas.filter((m) => m.activa).map((m) => [m.nombre, m]))
    }
    const mesaDe = async (reserva_id) => {
      const [r] = await admin(`/rest/v1/tobook_reservas?select=mesa_id,mesa_a_mano&id=eq.${reserva_id}`)
      if (!r.mesa_id) return null
      const [m] = await admin(`/rest/v1/tobook_mesas?select=nombre&id=eq.${r.mesa_id}`)
      return m.nombre
    }
    const PLANO = {
      zonas: [
        { nombre: 'Sala', mesas: [
          { nombre: '1', plazas: 2, x: 0, y: 0 },
          { nombre: '2', plazas: 4, x: 2, y: 0 },
          { nombre: '3', plazas: 6, x: 4, y: 0, forma: 'larga' },
        ] },
        { nombre: 'Terraza', mesas: [{ nombre: 'T1', plazas: 4, x: 0, y: 0, forma: 'redonda' }] },
      ],
    }
    const ids = {}

    beforeAll(async () => {
      const email = `tobook-pruebas+mesas-${sufijo}@example.com`
      const password = `Pm-${randomUUID()}`
      const datos = await admin('/auth/v1/admin/users', { metodo: 'POST', cuerpo: { email, password, email_confirm: true } })
      const id = datos?.id ?? datos?.user?.id
      creado.usuarios.push(id)
      const sesion = await pedir('/auth/v1/token?grant_type=password', { metodo: 'POST', clave: PUBLICA, cuerpo: { email, password } })
      enc = { id, token: sesion.datos.access_token }

      ;[C1, C2] = (await insertar('tobook_cuentas', [
        { nombre: `PRUEBA mesas Grupo Lola ${sufijo}` },
        { nombre: `PRUEBA mesas otra ${sufijo}` },
      ])).map((c) => c.id)
      creado.cuentas.push(C1, C2)
      ;[LA, LB] = (await insertar('tobook_locales', [
        { nombre: `PRUEBA mesas Casa Lola ${sufijo}`, cuenta_id: C1, grupo_max: 20, turnos, activo: true, estado: 'prueba', telefono_aviso: '600000099' },
        { nombre: `PRUEBA mesas Lola Playa ${sufijo}`, cuenta_id: C2, grupo_max: 20, turnos, activo: true, estado: 'prueba', telefono_aviso: '600000098' },
      ])).map((l) => l.id)
      creado.locales.push(LA, LB)
      await insertar('tobook_miembros', [{ usuario_id: enc.id, cuenta_id: C1, papel: 'encargado', local_id: LA }])
    })

    afterAll(async () => {
      const fallos = []
      const borrar = async (ruta) => {
        try {
          await admin(ruta, { metodo: 'DELETE' })
        } catch (e) {
          fallos.push(e.message)
        }
      }
      if (creado.locales.length) {
        await borrar(`/rest/v1/tobook_reservas?local_id=in.${lista(creado.locales)}`)
        await borrar(`/rest/v1/tobook_mesas?local_id=in.${lista(creado.locales)}`)
        await borrar(`/rest/v1/tobook_zonas?local_id=in.${lista(creado.locales)}`)
      }
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_miembros?cuenta_id=in.${lista(creado.cuentas)}`)
      if (creado.locales.length) await borrar(`/rest/v1/tobook_locales?id=in.${lista(creado.locales)}`)
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_cuentas?id=in.${lista(creado.cuentas)}`)
      for (const id of creado.usuarios) await borrar(`/auth/v1/admin/users/${id}`)
      if (fallos.length) throw new Error(`limpieza incompleta: ${fallos.join(' | ')}`)
    }, 60_000)

    it('sin plano, la reserva entra igual y sin mesa', async () => {
      const r = await reservar('21:00', 2)
      expect(r).toMatchObject({ ok: true })
      ids.primera = r.reserva_id
      expect(await mesaDe(r.reserva_id)).toBeNull()
    }, TIEMPO)

    it('guardar el plano coloca la reserva que ya había', async () => {
      const r = await rpcAdmin('tobook_guardar_plano', { p_local: LA, p_plano: PLANO })
      // La reserva es de 2030: «de hoy en adelante» la incluye.
      expect(r).toEqual({ ok: true, zonas: 2, mesas: 4, sin_mesa: 0 })
      expect(await mesaDe(ids.primera)).toBe('1')
    }, TIEMPO)

    it('la más pequeña donde caben; la zona que nombra la nota va primero; sin sitio, sin mesa', async () => {
      const b = await reservar('21:30', 2)
      expect(await mesaDe(b.reserva_id)).toBe('2') // la 1 ya está ocupada en la cena
      const c = await reservar('20:30', 3, { p_notas: 'Prefieren terraza' })
      expect(await mesaDe(c.reserva_id)).toBe('T1')
      ids.terraza = c.reserva_id
      const d = await reservar('22:00', 5)
      expect(await mesaDe(d.reserva_id)).toBe('3')
      ids.grande = d.reserva_id
      const e = await reservar('22:00', 2)
      expect(e).toMatchObject({ ok: true }) // la reserva entra aunque no quede mesa
      expect(await mesaDe(e.reserva_id)).toBeNull()
      ids.sinMesa = e.reserva_id
    }, TIEMPO)

    it('la misma mesa vale para la comida del mismo día', async () => {
      const r = await reservar('14:00', 2)
      expect(await mesaDe(r.reserva_id)).toBe('1')
    }, TIEMPO)

    it('cambiar una reserva conserva su mesa', async () => {
      const [vieja] = await admin(`/rest/v1/tobook_reservas?select=telefono,call_id&id=eq.${ids.terraza}`)
      const r = await rpcAdmin('tobook_cambiar', {
        p_local: LA, p_call_id: vieja.call_id, p_telefono: vieja.telefono,
        p_fecha_original: DIA, p_hora_original: '20:30', p_fecha: DIA, p_hora: '22:30', p_comensales: 4,
        p_nombre: null, p_telefono_nuevo: null, p_notas: null, p_aforo: 40, p_desde: '20:00', p_hasta: '23:30',
      })
      expect(r).toMatchObject({ ok: true })
      expect(await mesaDe(r.reserva_id)).toBe('T1')
      ids.terraza = r.reserva_id
    }, TIEMPO)

    it('tobook_poner_mesa: pequeña, ocupada, forzar y sin mesa', async () => {
      const m = await mesas()
      const pequena = await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: ids.grande, p_mesa: m['1'].id })
      expect(pequena).toEqual({ ok: false, motivo: 'mesa_pequena', plazas: 2 })
      const ocupada = await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: ids.sinMesa, p_mesa: m.T1.id })
      expect(ocupada).toMatchObject({ ok: false, motivo: 'mesa_ocupada', ocupada_por: { id: ids.terraza, hora: '22:30', comensales: 4 } })
      const forzada = await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: ids.sinMesa, p_mesa: m.T1.id, p_forzar: true })
      expect(forzada).toEqual({ ok: true, mesa_id: m.T1.id })
      expect(await mesaDe(ids.sinMesa)).toBe('T1')
      const sin = await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: ids.sinMesa, p_mesa: null })
      expect(sin).toEqual({ ok: true, mesa_id: null })
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=mesa_id,mesa_a_mano&id=eq.${ids.sinMesa}`)
      expect(fila).toEqual({ mesa_id: null, mesa_a_mano: true })
    }, TIEMPO)

    it('una reserva puesta a mano lo sigue estando tras un cambio de hora', async () => {
      const m = await mesas()
      // Comida: forzada a la mesa 2 (4 plazas) aunque son 5.
      const r = await reservar('13:30', 5)
      expect((await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: r.reserva_id, p_mesa: m['2'].id, p_forzar: true })).ok).toBe(true)
      const [vieja] = await admin(`/rest/v1/tobook_reservas?select=telefono,call_id&id=eq.${r.reserva_id}`)
      const c = await rpcAdmin('tobook_cambiar', {
        p_local: LA, p_call_id: vieja.call_id, p_telefono: vieja.telefono,
        p_fecha_original: DIA, p_hora_original: '13:30', p_fecha: DIA, p_hora: '15:00', p_comensales: 5,
        p_nombre: null, p_telefono_nuevo: null, p_notas: null, p_aforo: 40, p_desde: '13:00', p_hasta: '16:00',
      })
      expect(c).toMatchObject({ ok: true })
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=mesa_id,mesa_a_mano&id=eq.${c.reserva_id}`)
      expect(fila).toEqual({ mesa_id: m['2'].id, mesa_a_mano: true })
      ids.comidaMano = c.reserva_id
    }, TIEMPO)

    it('la zona de la nota cuenta solo como palabra entera («ensalada» no es «sala»)', async () => {
      const palabras = await rpcAdmin('tobook_solo_palabras', { p_texto: '¡Terraza, por favor!' })
      expect(palabras).toBe('terraza por favor')
      const otroDia = '2030-06-05'
      const r = await reservar('21:00', 2, { p_fecha: otroDia, p_notas: 'Sin ensalada' })
      expect(await mesaDe(r.reserva_id)).toBe('1') // la más pequeña, no por «sala»
      const t = await reservar('21:00', 2, { p_fecha: otroDia, p_notas: 'En la terraza, por favor' })
      expect(await mesaDe(t.reserva_id)).toBe('T1')
    }, TIEMPO)

    it('tobook_poner_mesa no usa una mesa ni una reserva de otro local', async () => {
      await rpcAdmin('tobook_guardar_plano', { p_local: LB, p_plano: { zonas: [{ nombre: 'Sala', mesas: [{ nombre: 'B1', plazas: 8 }] }] } })
      const [mb] = await admin(`/rest/v1/tobook_mesas?select=id&local_id=eq.${LB}`)
      expect(await rpcAdmin('tobook_poner_mesa', { p_local: LA, p_reserva: ids.grande, p_mesa: mb.id })).toEqual({ ok: false, motivo: 'mesa_no_existe' })
      expect(await rpcAdmin('tobook_poner_mesa', { p_local: LB, p_reserva: ids.grande, p_mesa: mb.id })).toEqual({ ok: false, motivo: 'no_encontrada' })
    }, TIEMPO)

    it('cancelar libera la mesa; deshacer la cancelación la recupera si sigue libre', async () => {
      await admin(`/rest/v1/tobook_reservas?id=eq.${ids.grande}`, { metodo: 'PATCH', cuerpo: { estado: 'cancelada', cancelada_en: new Date().toISOString() } })
      const otra = await reservar('21:00', 6)
      expect(await mesaDe(otra.reserva_id)).toBe('3')
      const vuelta = await rpcAdmin('tobook_reactivar', { p_local: LA, p_reserva: ids.grande, p_aforo: 40, p_desde: '20:00', p_hasta: '23:30' })
      expect(vuelta).toMatchObject({ ok: true })
      // La 3 ya la tiene otra: vuelve sin mesa (no queda ninguna de 5 o más).
      expect(await mesaDe(ids.grande)).toBeNull()
      ids.grande2 = otra.reserva_id
    }, TIEMPO)

    it('quitar una mesa del plano recoloca sus reservas; los nombres no se repiten', async () => {
      const m = await mesas()
      const zonas = await admin(`/rest/v1/tobook_zonas?select=id,nombre&local_id=eq.${LA}&activa=is.true`)
      const zid = Object.fromEntries(zonas.map((z) => [z.nombre, z.id]))
      // Se quita la 3 y entra la 4 (de 8): las dos de 5 y 6 personas de la cena caben en la 4 solo
      // una; la primera que llegó (la de 6, ya en la 3) se lleva la 4.
      const plano = {
        zonas: [
          { id: zid.Sala, nombre: 'Sala', mesas: [
            { id: m['1'].id, nombre: '1', plazas: 2 }, { id: m['2'].id, nombre: '2', plazas: 4 }, { nombre: '4', plazas: 8, x: 6, y: 2 },
          ] },
          { id: zid.Terraza, nombre: 'Terraza', mesas: [{ id: m.T1.id, nombre: 'T1', plazas: 4, forma: 'redonda' }] },
        ],
      }
      const r = await rpcAdmin('tobook_guardar_plano', { p_local: LA, p_plano: plano })
      expect(r).toMatchObject({ ok: true, zonas: 2, mesas: 4 })
      const conMesa = [await mesaDe(ids.grande), await mesaDe(ids.grande2)].filter(Boolean)
      expect(conMesa).toEqual(['4'])
      // La de la comida puesta a mano en una mesa pequeña sigue donde la puso el personal.
      expect(await mesaDe(ids.comidaMano)).toBe('2')

      const repetido = await rpcAdmin('tobook_guardar_plano', {
        p_local: LA, p_plano: { zonas: [{ nombre: 'Sala', mesas: [{ nombre: 'A', plazas: 2 }, { nombre: ' a ', plazas: 2 }] }] },
      })
      expect(repetido).toMatchObject({ ok: false, motivo: 'nombre_repetido' })
      expect(Object.keys(await mesas()).sort()).toEqual(['1', '2', '4', 'T1']) // no se tocó nada

      const [zb] = await admin(`/rest/v1/tobook_zonas?select=id&local_id=eq.${LB}`)
      const ajena = await rpcAdmin('tobook_guardar_plano', { p_local: LA, p_plano: { zonas: [{ id: zb.id, nombre: 'Robada', mesas: [] }] } })
      expect(ajena).toEqual({ ok: false, motivo: 'no_encontrada' })
      const [zbDespues] = await admin(`/rest/v1/tobook_zonas?select=nombre,activa&id=eq.${zb.id}`)
      expect(zbDespues).toEqual({ nombre: 'Sala', activa: true })
    }, TIEMPO)

    it('el encargado lee zonas y mesas de su local y nada del otro; no escribe ni ejecuta', async () => {
      for (const tabla of ['tobook_zonas', 'tobook_mesas']) {
        const deA = await pedir(`/rest/v1/${tabla}?select=id&local_id=eq.${LA}`, { clave: PUBLICA, token: enc.token })
        expect(deA.status).toBe(200)
        expect(deA.datos.length).toBeGreaterThan(0)
        const deB = await pedir(`/rest/v1/${tabla}?select=id&local_id=eq.${LB}`, { clave: PUBLICA, token: enc.token })
        expect(deB.datos).toEqual([])
      }
      const escribe = await pedir('/rest/v1/tobook_zonas', { metodo: 'POST', clave: PUBLICA, token: enc.token, cuerpo: { local_id: LA, nombre: 'Colada' } })
      expect(es4xx(escribe.status)).toBe(true)
      for (const [fn, args] of [
        ['tobook_guardar_plano', { p_local: LA, p_plano: { zonas: [] } }],
        ['tobook_poner_mesa', { p_local: LA, p_reserva: ids.grande, p_mesa: null }],
      ]) {
        const r = await pedir(`/rest/v1/rpc/${fn}`, { metodo: 'POST', clave: PUBLICA, token: enc.token, cuerpo: args })
        expect(es4xx(r.status), `${fn} ${r.status}`).toBe(true)
      }
      // El plano sigue entero.
      expect(Object.keys(await mesas()).length).toBe(4)
    }, TIEMPO)
  })
}
