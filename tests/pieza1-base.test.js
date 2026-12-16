// Pieza 1, tarea 2 — tablas nuevas y seguridad por filas (supabase/tobook_pieza1.sql),
// probadas contra una base REAL: el proyecto Supabase «tobook-pruebas». Nunca contra «tobook».
//
// Variables (secretos del repo en CI; si falta alguna, todo el fichero sale «skipped»):
//   SUPABASE_PRUEBAS_URL         https://<ref>.supabase.co de «tobook-pruebas»
//   SUPABASE_PRUEBAS_SECRET_KEY  clave secreta (sb_secret_…): entra como service_role
//   SUPABASE_PRUEBAS_ANON_KEY    clave PÚBLICA del proyecto: la publicable (sb_publishable_…)
//                                o la «anon» antigua. También vale con el nombre
//                                SUPABASE_PRUEBAS_PUBLISHABLE_KEY.
//
// Qué se comprueba (plan, tarea 2, paso 1):
//   * A (dueño de la cuenta 1, con L1 y L2) lee L1 y L2 y no L3; B (encargado de L3 en la
//     cuenta 2) lee L3 y no L1.
//   * A lee las reservas, llamadas, pendientes y números de L1 y nada de L3.
//   * A intenta insert, update y delete en tobook_reservas con su token → rechazado en los
//     tres, y la base queda igual.
//   * Sin token (clave pública) → nada en ninguna tabla.
//   * E, encargado de L1, no lee L2 aunque sea de la misma cuenta.
//   * Ni A ni la clave pública pueden ejecutar las funciones de reserva de la fase 0.
//
// «Rechazado» / «no ve nada»: authenticated no tiene permiso de escritura y anon no tiene
// ningún permiso de tabla, así que PostgREST contesta 401/403 (42501, permission denied) en
// vez de 200 con cero filas. Para anon se acepta cualquiera de las dos cosas (lo que importa
// es que no salga ninguna fila); para las escrituras de A se exige el 4xx Y que la base no
// haya cambiado.
//
// Documentación consultada el 7-dic-2026 (Context7, /supabase/supabase):
//   * Claves nuevas (sb_publishable_/sb_secret_): van en la cabecera `apikey`, NO en
//     Authorization (no son JWT). Con `apikey` secreta la pasarela entra como service_role
//     (vale también para la API de administración de Auth). Con `apikey` pública +
//     `Authorization: Bearer <access_token del usuario>`, entra como ese usuario.
//   * Auth admin: POST /auth/v1/admin/users {email, password, email_confirm:true} devuelve
//     el usuario (con `id`); DELETE /auth/v1/admin/users/{id} lo borra.
//   * Inicio de sesión: POST /auth/v1/token?grant_type=password {email, password} con la
//     clave pública en `apikey` → {access_token, refresh_token, …}.
//
// Todo lo creado lleva un sufijo aleatorio y se borra en afterAll (también si algo falla a
// medias), en orden: reservas, pendientes, llamadas, números, miembros, locales, cuentas y
// usuarios de Auth.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const URL_BASE = (process.env.SUPABASE_PRUEBAS_URL || '').trim().replace(/\/+$/, '')
const SECRETA = process.env.SUPABASE_PRUEBAS_SECRET_KEY || ''
const PUBLICA = process.env.SUPABASE_PRUEBAS_ANON_KEY || process.env.SUPABASE_PRUEBAS_PUBLISHABLE_KEY || ''

// La base de verdad («tobook», ref dttafgkugrfszmkoafbb) NUNCA: estas pruebas crean y borran filas.
const ES_LA_DE_VERDAD = URL_BASE.includes('dttafgkugrfszmkoafbb')
const HAY_BASE = Boolean(URL_BASE && SECRETA && PUBLICA)

const TIEMPO = 30_000

// ---------------------------------------------------------------------------
// Ayudas HTTP (fetch nativo, sin SDK, como el servidor)
// ---------------------------------------------------------------------------
async function pedir(ruta, { metodo = 'GET', cuerpo, clave = SECRETA, token, prefer } = {}) {
  const headers = { apikey: clave, Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json'
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${URL_BASE}${ruta}`, {
    method: metodo,
    headers,
    body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
  })
  const texto = await res.text()
  let datos
  try {
    datos = texto ? JSON.parse(texto) : null
  } catch {
    datos = texto
  }
  return { status: res.status, datos }
}

// Con la clave secreta (service_role): prepara y limpia. Falla en voz alta si la base dice que no.
async function admin(ruta, opciones = {}) {
  const r = await pedir(ruta, { ...opciones, clave: SECRETA })
  if (r.status >= 300) {
    throw new Error(`${opciones.metodo || 'GET'} ${ruta.split('?')[0]} → ${r.status} ${JSON.stringify(r.datos)}`)
  }
  return r.datos
}

const insertar = (tabla, filas) =>
  admin(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: filas, prefer: 'return=representation' })

const lista = (ids) => `(${ids.map((x) => `"${x}"`).join(',')})`

// Lo que ve un usuario (token) o la clave pública (sin token) en una tabla.
const leerComo = (token, tabla, filtro = '') =>
  pedir(`/rest/v1/${tabla}?select=*${filtro ? '&' + filtro : ''}`, { clave: PUBLICA, token })

// ---------------------------------------------------------------------------
if (ES_LA_DE_VERDAD) {
  describe('pieza 1 · base y seguridad por filas', () => {
    it('no se ejecuta contra la base de verdad «tobook»', () => {
      throw new Error('SUPABASE_PRUEBAS_URL apunta a «tobook» (dttafgkugrfszmkoafbb): usar «tobook-pruebas»')
    })
  })
} else {
  const describir = HAY_BASE ? describe : describe.skip

  describir('pieza 1 · base y seguridad por filas (contra «tobook-pruebas»)', () => {
    const sufijo = randomUUID().slice(0, 8)
    const creado = {
      usuarios: [], cuentas: [], locales: [], numeros: [], llamadas: [], pendientes: [], reservas: [],
    }
    const u = {} // a, b, e: { id, email, password, token }
    let C1, C2, L1, L2, L3
    let reservaL1, reservaL3

    async function crearUsuario(clave) {
      const email = `tobook-pruebas+${clave}-${sufijo}@example.com`
      const password = `Pz1-${randomUUID()}`
      const datos = await admin('/auth/v1/admin/users', {
        metodo: 'POST',
        cuerpo: { email, password, email_confirm: true },
      })
      const id = datos?.id ?? datos?.user?.id
      if (!id) throw new Error('la API de administración no devolvió el id del usuario')
      creado.usuarios.push(id)
      const sesion = await pedir('/auth/v1/token?grant_type=password', {
        metodo: 'POST',
        clave: PUBLICA,
        cuerpo: { email, password },
      })
      if (sesion.status !== 200 || !sesion.datos?.access_token) {
        throw new Error(`no se pudo iniciar sesión como ${clave}: ${sesion.status}`)
      }
      u[clave] = { id, email, token: sesion.datos.access_token }
    }

    function local(nombre, cuenta_id) {
      // Inactivo: no necesita destino de aviso (check de la fase 0) y no reserva aunque
      // alguna función de reserva quedara abierta por error.
      return {
        nombre: `PRUEBA pieza1 ${nombre} ${sufijo}`,
        cuenta_id,
        grupo_max: 10,
        turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 }],
        activo: false,
        estado: 'prueba',
      }
    }

    beforeAll(async () => {
      // Filas que solo existirían si una prueba de «rechazado» fallara: se borran igual.
      creado.llamadas.push(`intruso-${sufijo}`, `malo-${sufijo}`)
      await crearUsuario('a')
      await crearUsuario('b')
      await crearUsuario('e')

      ;[C1, C2] = (await insertar('tobook_cuentas', [
        { nombre: `PRUEBA pieza1 cuenta 1 ${sufijo}` },
        { nombre: `PRUEBA pieza1 cuenta 2 ${sufijo}` },
      ])).map((c) => c.id)
      creado.cuentas.push(C1, C2)

      ;[L1, L2, L3] = (await insertar('tobook_locales', [
        local('L1', C1), local('L2', C1), local('L3', C2),
      ])).map((l) => l.id)
      creado.locales.push(L1, L2, L3)

      await insertar('tobook_miembros', [
        { usuario_id: u.a.id, cuenta_id: C1, papel: 'dueno', local_id: null },
        { usuario_id: u.b.id, cuenta_id: C2, papel: 'encargado', local_id: L3 },
        { usuario_id: u.e.id, cuenta_id: C1, papel: 'encargado', local_id: L1 },
      ])

      const reservas = await insertar('tobook_reservas', [L1, L2, L3].map((id, i) => ({
        local_id: id,
        fecha: '2030-01-15',
        hora: '14:00',
        comensales: 2,
        nombre: `PRUEBA pieza1 ${sufijo}`,
        telefono: `60000000${i + 1}`,
        estado: 'confirmada',
        call_id: `prueba-pieza1-${sufijo}-${i + 1}`,
      })))
      creado.reservas.push(...reservas.map((r) => r.id))
      reservaL1 = reservas.find((r) => r.local_id === L1)
      reservaL3 = reservas.find((r) => r.local_id === L3)

      const llamadas = [L1, L2, L3].map((id, i) => ({
        call_id: `prueba-pieza1-${sufijo}-${i + 1}`,
        local_id: id,
        tipo: 'phone_call',
        acciones: ['reserva'],
      }))
      await insertar('tobook_llamadas', llamadas)
      creado.llamadas.push(...llamadas.map((l) => l.call_id))

      const pendientes = await insertar('tobook_pendientes', [L1, L2, L3].map((id) => ({
        local_id: id,
        tipo: 'recado',
        nombre: 'Proveedor',
        texto: `PRUEBA pieza1 ${sufijo}`,
      })))
      creado.pendientes.push(...pendientes.map((p) => p.id))

      // +3499…: prefijo que no es de nadie en España; 7 cifras al azar.
      const numeros = [L1, L2, L3].map((id) => ({
        e164: `+3499${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
        local_id: id,
        notas: `PRUEBA pieza1 ${sufijo}`,
      }))
      await insertar('tobook_numeros', numeros)
      creado.numeros.push(...numeros.map((n) => n.e164))
    }, 60_000)

    afterAll(async () => {
      const fallos = []
      const borrar = async (ruta) => {
        try {
          await admin(ruta, { metodo: 'DELETE' })
        } catch (e) {
          fallos.push(e.message)
        }
      }
      const locales = creado.locales
      if (locales.length) await borrar(`/rest/v1/tobook_reservas?local_id=in.${lista(locales)}`)
      if (locales.length) await borrar(`/rest/v1/tobook_pendientes?local_id=in.${lista(locales)}`)
      if (creado.llamadas.length) await borrar(`/rest/v1/tobook_llamadas?call_id=in.${lista(creado.llamadas)}`)
      if (creado.numeros.length) await borrar(`/rest/v1/tobook_numeros?e164=in.${lista(creado.numeros)}`)
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_miembros?cuenta_id=in.${lista(creado.cuentas)}`)
      if (locales.length) await borrar(`/rest/v1/tobook_locales?id=in.${lista(locales)}`)
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_cuentas?id=in.${lista(creado.cuentas)}`)
      for (const id of creado.usuarios) await borrar(`/auth/v1/admin/users/${id}`)
      if (fallos.length) throw new Error(`limpieza incompleta en «tobook-pruebas»: ${fallos.join(' | ')}`)
    }, 60_000)

    const ids = (r) => (Array.isArray(r.datos) ? r.datos.map((x) => x.id ?? x.local_id ?? x.call_id) : r.datos)

    // -----------------------------------------------------------------------
    it('A (dueño de la cuenta 1) lee L1 y L2, y no L3', async () => {
      const r = await leerComo(u.a.token, 'tobook_locales', `id=in.${lista([L1, L2, L3])}`)
      expect(r.status).toBe(200)
      expect(ids(r).sort()).toEqual([L1, L2].sort())
    }, TIEMPO)

    it('B (encargado de L3 en la cuenta 2) lee L3, y no L1 ni L2', async () => {
      const r = await leerComo(u.b.token, 'tobook_locales', `id=in.${lista([L1, L2, L3])}`)
      expect(r.status).toBe(200)
      expect(ids(r)).toEqual([L3])
    }, TIEMPO)

    it('E (encargado de L1) no lee L2 aunque sea de la misma cuenta', async () => {
      const locales = await leerComo(u.e.token, 'tobook_locales', `id=in.${lista([L1, L2, L3])}`)
      expect(locales.status).toBe(200)
      expect(ids(locales)).toEqual([L1])
      for (const tabla of ['tobook_reservas', 'tobook_llamadas', 'tobook_pendientes', 'tobook_numeros']) {
        const r = await leerComo(u.e.token, tabla, `local_id=in.${lista([L1, L2, L3])}`)
        expect(r.status, tabla).toBe(200)
        expect(r.datos.map((x) => x.local_id), tabla).toEqual([L1])
      }
    }, TIEMPO)

    it('A lee las reservas, llamadas, pendientes y números de L1 y nada de L3', async () => {
      for (const tabla of ['tobook_reservas', 'tobook_llamadas', 'tobook_pendientes', 'tobook_numeros']) {
        const r = await leerComo(u.a.token, tabla, `local_id=in.${lista([L1, L3])}`)
        expect(r.status, tabla).toBe(200)
        expect(r.datos.length, tabla).toBeGreaterThan(0)
        expect(new Set(r.datos.map((x) => x.local_id)), tabla).toEqual(new Set([L1]))
      }
    }, TIEMPO)

    it('B no ve nada de la cuenta 1 en reservas, llamadas, pendientes y números', async () => {
      for (const tabla of ['tobook_reservas', 'tobook_llamadas', 'tobook_pendientes', 'tobook_numeros']) {
        const r = await leerComo(u.b.token, tabla, `local_id=in.${lista([L1, L2])}`)
        expect(r.status, tabla).toBe(200)
        expect(r.datos, tabla).toEqual([])
      }
    }, TIEMPO)

    it('cuentas y miembros: cada uno solo las suyas', async () => {
      const cuentasA = await leerComo(u.a.token, 'tobook_cuentas', `id=in.${lista([C1, C2])}`)
      expect(cuentasA.status).toBe(200)
      expect(ids(cuentasA)).toEqual([C1])

      const cuentasB = await leerComo(u.b.token, 'tobook_cuentas', `id=in.${lista([C1, C2])}`)
      expect(ids(cuentasB)).toEqual([C2])

      // E es de la cuenta 1 pero solo ve SU fila de miembros, no la del dueño.
      const miembrosE = await leerComo(u.e.token, 'tobook_miembros', `cuenta_id=in.${lista([C1, C2])}`)
      expect(miembrosE.status).toBe(200)
      expect(miembrosE.datos.map((m) => m.usuario_id)).toEqual([u.e.id])

      const miembrosA = await leerComo(u.a.token, 'tobook_miembros', `cuenta_id=in.${lista([C1, C2])}`)
      expect(miembrosA.datos.map((m) => [m.usuario_id, m.papel, m.local_id])).toEqual([[u.a.id, 'dueno', null]])
    }, TIEMPO)

    it('tobook_locales_de_usuario() devuelve los locales de quien llama', async () => {
      const r = await pedir('/rest/v1/rpc/tobook_locales_de_usuario', {
        metodo: 'POST', cuerpo: {}, clave: PUBLICA, token: u.a.token,
      })
      expect(r.status).toBe(200)
      // setof uuid: PostgREST lo devuelve como lista de valores sueltos.
      const mios = r.datos.map((x) => (typeof x === 'string' ? x : Object.values(x)[0]))
      expect(mios).toEqual(expect.arrayContaining([L1, L2]))
      expect(mios).not.toContain(L3)
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('A no puede insertar, cambiar ni borrar reservas con su token (y la base no cambia)', async () => {
      const nombreNuevo = `INTRUSO ${sufijo}`

      const ins = await pedir('/rest/v1/tobook_reservas', {
        metodo: 'POST',
        clave: PUBLICA,
        token: u.a.token,
        prefer: 'return=representation',
        cuerpo: {
          local_id: L1, fecha: '2030-01-16', hora: '14:00', comensales: 2,
          nombre: nombreNuevo, telefono: '600000009', estado: 'confirmada',
        },
      })
      expect(ins.status).toBeGreaterThanOrEqual(400)
      expect(ins.status).toBeLessThan(500)

      const upd = await pedir(`/rest/v1/tobook_reservas?id=eq.${reservaL1.id}`, {
        metodo: 'PATCH',
        clave: PUBLICA,
        token: u.a.token,
        prefer: 'return=representation',
        cuerpo: { nombre: nombreNuevo, comensales: 9 },
      })
      expect(upd.status).toBeGreaterThanOrEqual(400)
      expect(upd.status).toBeLessThan(500)

      const del = await pedir(`/rest/v1/tobook_reservas?id=eq.${reservaL1.id}`, {
        metodo: 'DELETE',
        clave: PUBLICA,
        token: u.a.token,
        prefer: 'return=representation',
      })
      expect(del.status).toBeGreaterThanOrEqual(400)
      expect(del.status).toBeLessThan(500)

      // La base, vista con la clave secreta, sigue igual.
      const intrusas = await admin(`/rest/v1/tobook_reservas?select=id&nombre=eq.${encodeURIComponent(nombreNuevo)}`)
      expect(intrusas).toEqual([])
      const [sigue] = await admin(`/rest/v1/tobook_reservas?select=*&id=eq.${reservaL1.id}`)
      expect(sigue).toMatchObject({ nombre: reservaL1.nombre, comensales: 2, estado: 'confirmada' })
    }, TIEMPO)

    it('A tampoco escribe en las demás tablas (locales, llamadas, pendientes)', async () => {
      const intentos = [
        ['PATCH', `/rest/v1/tobook_locales?id=eq.${L1}`, { grupo_max: 99 }],
        ['PATCH', `/rest/v1/tobook_pendientes?local_id=eq.${L1}`, { texto: 'cambiado' }],
        ['POST', '/rest/v1/tobook_llamadas', { call_id: `intruso-${sufijo}`, local_id: L1 }],
        ['POST', '/rest/v1/tobook_miembros', { usuario_id: u.a.id, cuenta_id: C2, papel: 'dueno' }],
      ]
      for (const [metodo, ruta, cuerpo] of intentos) {
        const r = await pedir(ruta, { metodo, cuerpo, clave: PUBLICA, token: u.a.token })
        expect(r.status, `${metodo} ${ruta}`).toBeGreaterThanOrEqual(400)
        expect(r.status, `${metodo} ${ruta}`).toBeLessThan(500)
      }
      const [l1] = await admin(`/rest/v1/tobook_locales?select=grupo_max&id=eq.${L1}`)
      expect(l1.grupo_max).toBe(10)
      expect(await admin(`/rest/v1/tobook_llamadas?select=call_id&call_id=eq.intruso-${sufijo}`)).toEqual([])
      expect(await admin(`/rest/v1/tobook_miembros?select=usuario_id&cuenta_id=eq.${C2}&usuario_id=eq.${u.a.id}`)).toEqual([])
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('sin token (clave pública) no se ve nada en ninguna tabla', async () => {
      const tablas = {
        tobook_cuentas: `id=in.${lista([C1, C2])}`,
        tobook_miembros: `cuenta_id=in.${lista([C1, C2])}`,
        tobook_locales: `id=in.${lista([L1, L2, L3])}`,
        tobook_reservas: `local_id=in.${lista([L1, L2, L3])}`,
        tobook_llamadas: `local_id=in.${lista([L1, L2, L3])}`,
        tobook_pendientes: `local_id=in.${lista([L1, L2, L3])}`,
        tobook_numeros: `local_id=in.${lista([L1, L2, L3])}`,
      }
      for (const [tabla, filtro] of Object.entries(tablas)) {
        const r = await leerComo(undefined, tabla, filtro)
        // Sin permiso → 401/403; con permiso y sin política → 200 []. Nunca una fila.
        if (r.status === 200) expect(r.datos, tabla).toEqual([])
        else {
          expect(r.status, tabla).toBeGreaterThanOrEqual(400)
          expect(r.status, tabla).toBeLessThan(500)
        }
      }
    }, TIEMPO)

    it('ni A ni la clave pública pueden ejecutar las funciones de reserva', async () => {
      const llamadas = [
        ['tobook_ocupacion', { p_local: L1, p_fecha_desde: '2030-01-01', p_fecha_hasta: '2030-12-31' }],
        ['tobook_reservar', {
          p_local: L1, p_fecha: '2030-01-17', p_hora: '14:00', p_comensales: 2, p_nombre: `INTRUSO ${sufijo}`,
          p_telefono: '600000009', p_notas: null, p_call_id: `intruso-${sufijo}`, p_aforo: 40,
          p_desde: '13:00', p_hasta: '16:00',
        }],
        ['tobook_cancelar', { p_local: L3, p_fecha: '2030-01-15', p_telefono: '600000003' }],
      ]
      for (const token of [u.a.token, undefined]) {
        for (const [fn, args] of llamadas) {
          const r = await pedir(`/rest/v1/rpc/${fn}`, { metodo: 'POST', cuerpo: args, clave: PUBLICA, token })
          expect(r.status, `${fn} ${token ? 'con token' : 'sin token'}`).toBeGreaterThanOrEqual(400)
          expect(r.status, `${fn} ${token ? 'con token' : 'sin token'}`).toBeLessThan(500)
        }
      }
      // Nada cambió: ni reserva nueva ni L3 cancelada.
      expect(await admin(`/rest/v1/tobook_reservas?select=id&call_id=eq.intruso-${sufijo}`)).toEqual([])
      const [l3] = await admin(`/rest/v1/tobook_reservas?select=estado&id=eq.${reservaL3.id}`)
      expect(l3.estado).toBe('confirmada')
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('las reglas de las tablas nuevas rechazan datos imposibles', async () => {
      const malos = [
        // encargado de un local de OTRA cuenta
        ['tobook_miembros', { usuario_id: u.b.id, cuenta_id: C2, papel: 'encargado', local_id: L1 }],
        // dueño con local, encargado sin local
        ['tobook_miembros', { usuario_id: u.b.id, cuenta_id: C1, papel: 'dueno', local_id: L1 }],
        ['tobook_miembros', { usuario_id: u.b.id, cuenta_id: C1, papel: 'encargado', local_id: null }],
        // dos veces dueño de la misma cuenta
        ['tobook_miembros', { usuario_id: u.a.id, cuenta_id: C1, papel: 'dueno', local_id: null }],
        ['tobook_numeros', { e164: '960000000' }],
        ['tobook_pendientes', { local_id: L1, tipo: 'otro', texto: 'x' }],
        ['tobook_llamadas', { call_id: `malo-${sufijo}`, local_id: L1, acciones: ['inventada'] }],
      ]
      for (const [tabla, fila] of malos) {
        const r = await pedir(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: fila, clave: SECRETA })
        expect(r.status, `${tabla} ${JSON.stringify(fila)}`).toBeGreaterThanOrEqual(400)
      }
      for (const [campo, valor] of [['estado', 'raro'], ['extras_lista', ['piscina']], ['como_llegar', 'x'.repeat(301)]]) {
        const r = await pedir(`/rest/v1/tobook_locales?id=eq.${L2}`, {
          metodo: 'PATCH', cuerpo: { [campo]: valor }, clave: SECRETA,
        })
        expect(r.status, campo).toBeGreaterThanOrEqual(400)
      }
      const r = await pedir(`/rest/v1/tobook_reservas?id=eq.${reservaL1.id}`, {
        metodo: 'PATCH', cuerpo: { origen: 'whatsapp' }, clave: SECRETA,
      })
      expect(r.status).toBeGreaterThanOrEqual(400)
      // Valores por defecto de las columnas nuevas de reservas.
      const [res] = await admin(`/rest/v1/tobook_reservas?select=origen,no_presentado,creada_por&id=eq.${reservaL1.id}`)
      expect(res).toEqual({ origen: 'agente', no_presentado: false, creada_por: null })
    }, TIEMPO)
  })
}
