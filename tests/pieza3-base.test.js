// Pieza 3, tarea 1 — lo que la base necesita para el panel (supabase/tobook_pieza3.sql),
// probado contra una base REAL: el Supabase local de usar y tirar de la CI. Nunca contra «tobook».
//
// Variables (las pone la CI; si falta alguna, las pruebas de base salen «skipped"):
//   SUPABASE_PRUEBAS_URL, SUPABASE_PRUEBAS_SECRET_KEY, SUPABASE_PRUEBAS_ANON_KEY
//   (mismo molde que tests/pieza1-base.test.js).
//
// Qué se comprueba (plan 2026-12-09-tobook-pieza-3-panel.md, tarea 1, paso 1):
//   * Un encargado del local A lee los bloqueos, las notas y los contactos de A; de B, nada.
//   * authenticated no inserta, cambia ni borra en tobook_bloqueos, tobook_contactos_notas ni
//     tobook_miembros (4xx y la base intacta).
//   * Vista tobook_contactos: reservas, no presentados, canceladas «de verdad» y llamadas.
//   * tobook_resumen_mes: solo llamadas de teléfono, minutos redondeados hacia arriba, mes de Madrid.
//   * tobook_buscar_reservas: por nombre sin acentos ni mayúsculas, por cifras del teléfono (3 o
//     más), nunca de otro local.
//   * tobook_reactivar: cabe, sin aforo, forzar, cambiada, call_id repetido, solo service_role.
//   * Con el servicio de tiempo real en marcha y nadie conectado, reservar guarda la reserva; y
//     la llamada a realtime.send está dentro de un bloque «exception when others».
//   * anon no ejecuta ninguna función nueva.
//
// PostgREST exige las mismas claves en todas las filas de una inserción en bloque.
//
// Datos inventados (Casa Lola, 600 000 0xx). Todo lo creado lleva un sufijo al azar y se borra
// en afterAll.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const FICHERO_SQL = join(RAIZ, 'supabase', 'tobook_pieza3.sql')

const URL_BASE = (process.env.SUPABASE_PRUEBAS_URL || '').trim().replace(/\/+$/, '')
const SECRETA = process.env.SUPABASE_PRUEBAS_SECRET_KEY || ''
const PUBLICA = process.env.SUPABASE_PRUEBAS_ANON_KEY || process.env.SUPABASE_PRUEBAS_PUBLISHABLE_KEY || ''

// La base de verdad («tobook», ref dttafgkugrfszmkoafbb) NUNCA: estas pruebas crean y borran filas.
const ES_LA_DE_VERDAD = URL_BASE.includes('dttafgkugrfszmkoafbb')
const HAY_BASE = Boolean(URL_BASE && SECRETA && PUBLICA)

const TIEMPO = 30_000

// ---------------------------------------------------------------------------
// El fichero SQL (no necesita base)
// ---------------------------------------------------------------------------
describe('pieza 3 · el fichero tobook_pieza3.sql', () => {
  it('existe', () => {
    expect(existsSync(FICHERO_SQL)).toBe(true)
  })

  it('realtime.send va dentro de un bloque «exception when others» (el aviso nunca tumba la escritura)', () => {
    const sql = readFileSync(FICHERO_SQL, 'utf8')
    const inicio = sql.search(/create\s+or\s+replace\s+function\s+public\.tobook_avisar_cambio\s*\(/i)
    expect(inicio).toBeGreaterThanOrEqual(0)
    const cuerpo = sql.slice(inicio, sql.indexOf('$$;', inicio))
    const llamadas = [...cuerpo.matchAll(/realtime\.send\s*\(/gi)]
    expect(llamadas.length).toBeGreaterThan(0)
    for (const m of llamadas) {
      const antes = cuerpo.slice(0, m.index)
      const despues = cuerpo.slice(m.index)
      // Hay un «begin» antes de la llamada y un «exception when others» después, sin un «end;»
      // que cierre el bloque entre la llamada y el manejador.
      expect(/\bbegin\b/i.test(antes)).toBe(true)
      const manejador = despues.search(/exception\s+when\s+others/i)
      expect(manejador).toBeGreaterThan(0)
      expect(/\bend\s*;/i.test(despues.slice(0, manejador))).toBe(false)
    }
  })

  it('tobook_buscar_reservas no llama a tobook_normalizar_telefono', () => {
    const sql = readFileSync(FICHERO_SQL, 'utf8')
    const inicio = sql.search(/create\s+or\s+replace\s+function\s+public\.tobook_buscar_reservas\s*\(/i)
    expect(inicio).toBeGreaterThanOrEqual(0)
    const cuerpo = sql.slice(inicio, sql.indexOf('$$;', inicio))
    expect(cuerpo).not.toMatch(/tobook_normalizar_telefono/)
  })
})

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

const leerComo = (token, tabla, filtro = '') =>
  pedir(`/rest/v1/${tabla}?select=*${filtro ? '&' + filtro : ''}`, { clave: PUBLICA, token })

const rpcAdmin = (fn, args) => admin(`/rest/v1/rpc/${fn}`, { metodo: 'POST', cuerpo: args })
const rpcComo = (token, fn, args) => pedir(`/rest/v1/rpc/${fn}`, { metodo: 'POST', cuerpo: args, clave: PUBLICA, token })

const es4xx = (status) => status >= 400 && status < 500

// ---------------------------------------------------------------------------
if (ES_LA_DE_VERDAD) {
  describe('pieza 3 · base del panel', () => {
    it('no se ejecuta contra la base de verdad «tobook»', () => {
      throw new Error('SUPABASE_PRUEBAS_URL apunta a «tobook» (dttafgkugrfszmkoafbb): usar el Supabase local')
    })
  })
} else {
  const describir = HAY_BASE ? describe : describe.skip

  describir('pieza 3 · base del panel (contra el Supabase local)', () => {
    const sufijo = randomUUID().slice(0, 8)
    const creado = { usuarios: [], cuentas: [], locales: [], llamadas: [] }
    const u = {} // enc: encargado de A
    let C1, C2, LA, LB
    const TEL = '600000021'
    const res = {} // reservas de los contactos: A, B, C, D

    async function crearUsuario(clave) {
      const email = `tobook-pruebas+p3${clave}-${sufijo}@example.com`
      const password = `Pz3-${randomUUID()}`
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

    // Casa Lola (A) activa, para poder reservar y reactivar; comida 13:00-16:00 y cena
    // 20:00-23:00 con aforo 10. El otro local (B) inactivo, de otra cuenta.
    const turnos = [
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 10 },
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:00', aforo: 10 },
    ]

    const reserva = (local_id, extra) => ({
      local_id,
      fecha: '2030-06-04',
      hora: '14:00',
      comensales: 2,
      nombre: `PRUEBA pieza3 ${sufijo}`,
      telefono: '600000040',
      estado: 'confirmada',
      origen: 'agente',
      sustituye_a: null,
      ...extra,
    })

    beforeAll(async () => {
      await crearUsuario('enc')

      ;[C1, C2] = (await insertar('tobook_cuentas', [
        { nombre: `PRUEBA pieza3 Grupo Lola ${sufijo}` },
        { nombre: `PRUEBA pieza3 otra cuenta ${sufijo}` },
      ])).map((c) => c.id)
      creado.cuentas.push(C1, C2)

      ;[LA, LB] = (await insertar('tobook_locales', [
        {
          nombre: `PRUEBA pieza3 Casa Lola ${sufijo}`, cuenta_id: C1, grupo_max: 10, turnos,
          activo: true, estado: 'prueba', telefono_aviso: '600000099',
        },
        {
          nombre: `PRUEBA pieza3 Lola Playa ${sufijo}`, cuenta_id: C2, grupo_max: 10, turnos,
          activo: false, estado: 'prueba', telefono_aviso: null,
        },
      ])).map((l) => l.id)
      creado.locales.push(LA, LB)

      await insertar('tobook_miembros', [
        { usuario_id: u.enc.id, cuenta_id: C1, papel: 'encargado', local_id: LA },
      ])

      // Bloqueos y notas en los dos locales.
      await insertar('tobook_bloqueos', [
        { local_id: LA, fecha: '2030-06-05', desde: '20:00', hasta: '23:00' },
        { local_id: LB, fecha: '2030-06-05', desde: '20:00', hasta: '23:00' },
      ])
      await insertar('tobook_contactos_notas', [
        { local_id: LA, telefono: TEL, nota: 'Prefiere mesa junto a la ventana' },
        { local_id: LB, telefono: TEL, nota: 'Nota de otro local' },
      ])

      // Contactos: cuatro reservas del 600000021 en A (creado_en explícito para saber cuál es la
      // más reciente y dejarlas fuera de los meses del resumen).
      ;[res.D] = await insertar('tobook_reservas', [reserva(LA, {
        fecha: '2030-01-10', telefono: TEL, nombre: 'Jose Perez antiguo', estado: 'cancelada',
        creado_en: '2030-01-01T10:00:00Z',
      })])
      ;[res.B] = await insertar('tobook_reservas', [reserva(LA, {
        fecha: '2030-01-11', telefono: TEL, nombre: 'Jose Perez', estado: 'confirmada',
        no_presentado: true, sustituye_a: res.D.id, creado_en: '2030-01-02T10:00:00Z',
      })])
      ;[res.C] = await insertar('tobook_reservas', [reserva(LA, {
        fecha: '2030-01-12', telefono: TEL, nombre: 'Jose Perez', estado: 'cancelada',
        creado_en: '2030-01-03T10:00:00Z',
      })])
      ;[res.A] = await insertar('tobook_reservas', [reserva(LA, {
        fecha: '2030-01-20', telefono: TEL, nombre: 'José Pérez', estado: 'confirmada',
        creado_en: '2030-01-04T10:00:00Z',
      })])
      // La misma persona en el otro local: nunca sale en A.
      await insertar('tobook_reservas', [reserva(LB, {
        fecha: '2030-01-20', telefono: TEL, nombre: 'José Pérez', creado_en: '2030-01-04T10:00:00Z',
      })])

      // Llamadas: la del contacto (febrero), las del resumen de marzo y la del cambio de mes.
      const llamadas = [
        { call_id: `p3-${sufijo}-contacto`, local_id: LA, tipo: 'phone_call', desde: '+34600000021',
          inicio: '2030-02-10T12:00:00Z', duracion_s: 92 },
        { call_id: `p3-${sufijo}-m1`, local_id: LA, tipo: 'phone_call', desde: '+34600000022',
          inicio: '2030-03-10T12:00:00Z', duracion_s: 61 },
        { call_id: `p3-${sufijo}-m2`, local_id: LA, tipo: 'phone_call', desde: '+34600000023',
          inicio: '2030-03-11T12:00:00Z', duracion_s: 30 },
        { call_id: `p3-${sufijo}-web`, local_id: LA, tipo: 'web_call', desde: null,
          inicio: '2030-03-12T12:00:00Z', duracion_s: 300 },
        // 23:30 UTC del 31 de marzo = 01:30 del 1 de abril en Madrid (ya en horario de verano).
        { call_id: `p3-${sufijo}-abril`, local_id: LA, tipo: 'phone_call', desde: '+34600000024',
          inicio: '2030-03-31T23:30:00Z', duracion_s: 45 },
        { call_id: `p3-${sufijo}-otro`, local_id: LB, tipo: 'phone_call', desde: '+34600000021',
          inicio: '2030-03-10T12:00:00Z', duracion_s: 100 },
      ]
      await insertar('tobook_llamadas', llamadas)
      creado.llamadas.push(...llamadas.map((l) => l.call_id))

      // Resumen de mayo: reservas del agente y recados.
      const [r2] = await insertar('tobook_reservas', [reserva(LA, {
        fecha: '2030-05-20', estado: 'cancelada', creado_en: '2030-05-10T10:00:00Z',
      })])
      await insertar('tobook_reservas', [
        reserva(LA, { fecha: '2030-05-20', creado_en: '2030-05-10T10:00:00Z' }),
        reserva(LA, { fecha: '2030-05-21', sustituye_a: r2.id, creado_en: '2030-05-11T10:00:00Z' }),
        reserva(LA, { fecha: '2030-05-22', origen: 'personal', creado_en: '2030-05-12T10:00:00Z' }),
      ])
      await insertar('tobook_pendientes', [
        { local_id: LA, tipo: 'recado', nombre: 'Proveedor', texto: `PRUEBA pieza3 ${sufijo}`,
          creado_en: '2030-05-15T10:00:00Z' },
        { local_id: LA, tipo: 'sin_confirmar', nombre: 'Cliente', texto: `PRUEBA pieza3 ${sufijo}`,
          creado_en: '2030-05-15T10:00:00Z' },
        { local_id: LA, tipo: 'recado', nombre: 'Proveedor', texto: `PRUEBA pieza3 ${sufijo}`,
          creado_en: '2030-06-15T10:00:00Z' },
      ])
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
      if (locales.length) {
        await borrar(`/rest/v1/tobook_bloqueos?local_id=in.${lista(locales)}`)
        await borrar(`/rest/v1/tobook_contactos_notas?local_id=in.${lista(locales)}`)
        await borrar(`/rest/v1/tobook_reservas?local_id=in.${lista(locales)}`)
        await borrar(`/rest/v1/tobook_pendientes?local_id=in.${lista(locales)}`)
        await borrar(`/rest/v1/tobook_llamadas?local_id=in.${lista(locales)}`)
      }
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_miembros?cuenta_id=in.${lista(creado.cuentas)}`)
      if (locales.length) await borrar(`/rest/v1/tobook_locales?id=in.${lista(locales)}`)
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_cuentas?id=in.${lista(creado.cuentas)}`)
      for (const id of creado.usuarios) await borrar(`/auth/v1/admin/users/${id}`)
      if (fallos.length) throw new Error(`limpieza incompleta: ${fallos.join(' | ')}`)
    }, 60_000)

    // -----------------------------------------------------------------------
    it('el encargado de A lee los bloqueos, las notas y los contactos de A; de B, nada', async () => {
      for (const tabla of ['tobook_bloqueos', 'tobook_contactos_notas', 'tobook_contactos']) {
        const deA = await leerComo(u.enc.token, tabla, `local_id=eq.${LA}`)
        expect(deA.status, tabla).toBe(200)
        expect(deA.datos.length, tabla).toBeGreaterThan(0)
        const deB = await leerComo(u.enc.token, tabla, `local_id=eq.${LB}`)
        expect(deB.status, tabla).toBe(200)
        expect(deB.datos, tabla).toEqual([])
      }
    }, TIEMPO)

    it('sin sesión no se ve nada de las tablas y la vista nuevas', async () => {
      for (const tabla of ['tobook_bloqueos', 'tobook_contactos_notas', 'tobook_contactos']) {
        const r = await leerComo(undefined, tabla, `local_id=in.${lista([LA, LB])}`)
        if (r.status === 200) expect(r.datos, tabla).toEqual([])
        else expect(es4xx(r.status), `${tabla} ${r.status}`).toBe(true)
      }
    }, TIEMPO)

    it('authenticated no inserta, cambia ni borra en bloqueos, notas ni miembros (y la base sigue igual)', async () => {
      const t = u.enc.token
      const intentos = [
        ['POST', '/rest/v1/tobook_bloqueos', { local_id: LA, fecha: '2030-06-06', desde: '13:00', hasta: '16:00' }],
        ['PATCH', `/rest/v1/tobook_bloqueos?local_id=eq.${LA}`, { hasta: '22:00' }],
        ['DELETE', `/rest/v1/tobook_bloqueos?local_id=eq.${LA}`, undefined],
        ['POST', '/rest/v1/tobook_contactos_notas', { local_id: LA, telefono: '600000031', nota: 'intrusa' }],
        ['PATCH', `/rest/v1/tobook_contactos_notas?local_id=eq.${LA}`, { nota: 'cambiada' }],
        ['DELETE', `/rest/v1/tobook_contactos_notas?local_id=eq.${LA}`, undefined],
        ['POST', '/rest/v1/tobook_miembros', { usuario_id: u.enc.id, cuenta_id: C1, papel: 'dueno' }],
        ['PATCH', `/rest/v1/tobook_miembros?usuario_id=eq.${u.enc.id}`, { email: 'intruso@example.com' }],
        ['DELETE', `/rest/v1/tobook_miembros?usuario_id=eq.${u.enc.id}`, undefined],
      ]
      for (const [metodo, ruta, cuerpo] of intentos) {
        const r = await pedir(ruta, { metodo, cuerpo, clave: PUBLICA, token: t, prefer: 'return=representation' })
        expect(es4xx(r.status), `${metodo} ${ruta.split('?')[0]} → ${r.status}`).toBe(true)
      }
      const bloqueos = await admin(`/rest/v1/tobook_bloqueos?select=fecha,desde,hasta&local_id=eq.${LA}`)
      expect(bloqueos).toEqual([{ fecha: '2030-06-05', desde: '20:00:00', hasta: '23:00:00' }])
      const notas = await admin(`/rest/v1/tobook_contactos_notas?select=telefono,nota&local_id=eq.${LA}`)
      expect(notas).toEqual([{ telefono: TEL, nota: 'Prefiere mesa junto a la ventana' }])
      const miembros = await admin(`/rest/v1/tobook_miembros?select=id,papel,email&usuario_id=eq.${u.enc.id}`)
      expect(miembros).toHaveLength(1)
      expect(miembros[0]).toMatchObject({ papel: 'encargado', email: null })
      expect(miembros[0].id).toMatch(/^[0-9a-f-]{36}$/)
    }, TIEMPO)

    it('las tablas nuevas rechazan datos imposibles', async () => {
      const malos = [
        ['tobook_bloqueos', { local_id: LA, fecha: '2030-06-07', desde: '16:00', hasta: '13:00' }],
        ['tobook_bloqueos', { local_id: LA, fecha: '2030-06-05', desde: '20:00', hasta: '22:00' }], // repetido
        ['tobook_contactos_notas', { local_id: LA, telefono: '600000032', nota: 'x'.repeat(501) }],
        ['tobook_contactos_notas', { local_id: LA, telefono: '600 000 032', nota: 'formato' }],
      ]
      for (const [tabla, fila] of malos) {
        const r = await pedir(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: fila, clave: SECRETA })
        expect(r.status, `${tabla} ${JSON.stringify(fila).slice(0, 80)}`).toBeGreaterThanOrEqual(400)
      }
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('tobook_contactos: reservas, no presentados, canceladas de verdad, llamadas y nota', async () => {
      const r = await leerComo(u.enc.token, 'tobook_contactos', `local_id=eq.${LA}&telefono=eq.${TEL}`)
      expect(r.status).toBe(200)
      expect(r.datos).toHaveLength(1)
      expect(r.datos[0]).toMatchObject({
        local_id: LA,
        telefono: TEL,
        nombre: 'José Pérez',
        reservas: 2,
        no_presentados: 1,
        canceladas: 1,
        llamadas: 1,
        nota: 'Prefiere mesa junto a la ventana',
      })
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('tobook_resumen_mes: solo llamadas de teléfono, minutos hacia arriba y mes de Madrid', async () => {
      const marzo = await rpcComo(u.enc.token, 'tobook_resumen_mes', { p_local: LA, p_mes: '2030-03-15' })
      expect(marzo.status).toBe(200)
      expect(marzo.datos).toMatchObject({ llamadas: 2, minutos: 2 })

      const abril = await rpcComo(u.enc.token, 'tobook_resumen_mes', { p_local: LA, p_mes: '2030-04-01' })
      expect(abril.datos).toMatchObject({ llamadas: 1, minutos: 1 })

      const mayo = await rpcComo(u.enc.token, 'tobook_resumen_mes', { p_local: LA, p_mes: '2030-05-01' })
      expect(mayo.datos).toEqual({ llamadas: 0, minutos: 0, reservas_agente: 2, recados: 1 })

      // Otro local: no ve nada (seguridad por filas).
      const deB = await rpcComo(u.enc.token, 'tobook_resumen_mes', { p_local: LB, p_mes: '2030-03-15' })
      expect(deB.status).toBe(200)
      expect(deB.datos).toMatchObject({ llamadas: 0, minutos: 0 })
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('tobook_buscar_reservas: por nombre sin acentos, por cifras del teléfono y nunca de otro local', async () => {
      const buscar = (local, texto) =>
        rpcComo(u.enc.token, 'tobook_buscar_reservas', { p_local: local, p_texto: texto })

      const jose = await buscar(LA, 'jose')
      expect(jose.status).toBe(200)
      expect(jose.datos.map((x) => x.id)).toContain(res.A.id)
      expect(new Set(jose.datos.map((x) => x.local_id))).toEqual(new Set([LA]))

      const mayus = await buscar(LA, 'PÉREZ')
      expect(mayus.datos.map((x) => x.id)).toContain(res.A.id)

      for (const texto of ['600 000 021', '000 021']) {
        const r = await buscar(LA, texto)
        expect(r.status, texto).toBe(200)
        const ids = r.datos.map((x) => x.id)
        expect(ids, texto).toEqual(expect.arrayContaining([res.A.id, res.B.id, res.C.id, res.D.id]))
        expect(new Set(r.datos.map((x) => x.local_id)), texto).toEqual(new Set([LA]))
      }

      // Las más recientes primero.
      const todas = await buscar(LA, '600000021')
      const fechas = todas.datos.map((x) => x.fecha)
      expect(fechas).toEqual([...fechas].sort().reverse())

      const corto = await buscar(LA, '60')
      expect(corto.status).toBe(200)
      expect(corto.datos.filter((x) => x.telefono === TEL)).toEqual([])

      const otro = await buscar(LB, 'jose')
      expect(otro.status).toBe(200)
      expect(otro.datos).toEqual([])
    }, TIEMPO)

    // -----------------------------------------------------------------------
    describe('tobook_reactivar', () => {
      const reactivar = (args) =>
        rpcAdmin('tobook_reactivar', { p_local: LA, p_aforo: 10, p_desde: '13:00', p_hasta: '16:00', ...args })

      it('una cancelada que cabe vuelve a confirmada y cuenta en la ocupación', async () => {
        const [r] = await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-10', estado: 'cancelada' })])
        const out = await reactivar({ p_reserva: r.id })
        expect(out).toEqual({ ok: true, reserva_id: r.id })
        const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado,cancelada_en&id=eq.${r.id}`)
        expect(fila).toEqual({ estado: 'confirmada', cancelada_en: null })
        const ocup = await rpcAdmin('tobook_ocupacion', {
          p_local: LA, p_fecha_desde: '2030-06-10', p_fecha_hasta: '2030-06-10',
        })
        expect(ocup).toEqual([{ fecha: '2030-06-10', hora: '14:00:00', comensales: 2 }])
      }, TIEMPO)

      it('turno lleno: sin forzar → sin_aforo; con forzar → ok', async () => {
        await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-11', comensales: 9 })])
        const [r] = await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-11', estado: 'cancelada' })])
        const sin = await reactivar({ p_reserva: r.id })
        expect(sin).toMatchObject({ ok: false, motivo: 'sin_aforo' })
        const [sigue] = await admin(`/rest/v1/tobook_reservas?select=estado&id=eq.${r.id}`)
        expect(sigue.estado).toBe('cancelada')
        const con = await reactivar({ p_reserva: r.id, p_forzar: true })
        expect(con).toEqual({ ok: true, reserva_id: r.id })
      }, TIEMPO)

      it('una reserva que fue cambiada por otra → cambiada', async () => {
        const [vieja] = await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-12', estado: 'cancelada' })])
        await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-12', hora: '15:00', sustituye_a: vieja.id })])
        const out = await reactivar({ p_reserva: vieja.id })
        expect(out).toEqual({ ok: false, motivo: 'cambiada' })
      }, TIEMPO)

      it('si otra confirmada ya usa su call_id, vuelve con call_id nulo', async () => {
        const callId = `p3-${sufijo}-repetida`
        const [cancelada] = await insertar('tobook_reservas', [reserva(LA, {
          fecha: '2030-06-13', estado: 'cancelada', call_id: callId,
        })])
        await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-13', hora: '13:30', call_id: callId })])
        const out = await reactivar({ p_reserva: cancelada.id })
        expect(out).toEqual({ ok: true, reserva_id: cancelada.id })
        const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado,call_id&id=eq.${cancelada.id}`)
        expect(fila).toEqual({ estado: 'confirmada', call_id: null })
      }, TIEMPO)

      it('una reserva que no existe o de otro local → no_encontrada', async () => {
        expect(await reactivar({ p_reserva: randomUUID() })).toEqual({ ok: false, motivo: 'no_encontrada' })
        const [deB] = await insertar('tobook_reservas', [reserva(LB, { fecha: '2030-06-14', estado: 'cancelada' })])
        expect(await reactivar({ p_reserva: deB.id })).toEqual({ ok: false, motivo: 'no_encontrada' })
      }, TIEMPO)

      it('authenticated no puede llamarla', async () => {
        const [r] = await insertar('tobook_reservas', [reserva(LA, { fecha: '2030-06-15', estado: 'cancelada' })])
        const out = await rpcComo(u.enc.token, 'tobook_reactivar', {
          p_local: LA, p_reserva: r.id, p_aforo: 10, p_desde: '13:00', p_hasta: '16:00',
        })
        expect(es4xx(out.status), String(out.status)).toBe(true)
        const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado&id=eq.${r.id}`)
        expect(fila.estado).toBe('cancelada')
      }, TIEMPO)
    })

    // -----------------------------------------------------------------------
    it('con el tiempo real en marcha y nadie conectado, reservar guarda la reserva', async () => {
      const callId = `p3-${sufijo}-realtime`
      const out = await rpcAdmin('tobook_reservar', {
        p_local: LA, p_fecha: '2030-06-20', p_hora: '21:00', p_comensales: 2,
        p_nombre: `PRUEBA pieza3 ${sufijo}`, p_telefono: '600000041', p_notas: null,
        p_call_id: callId, p_aforo: 10, p_desde: '20:00', p_hasta: '23:00',
      })
      expect(out).toMatchObject({ ok: true, existente: false })
      const filas = await admin(`/rest/v1/tobook_reservas?select=id,estado&call_id=eq.${callId}`)
      expect(filas).toEqual([{ id: out.reserva_id, estado: 'confirmada' }])

      // Y también los demás cambios que avisan: pendiente, llamada y bloqueo.
      await insertar('tobook_pendientes', [{ local_id: LA, tipo: 'recado', texto: `PRUEBA pieza3 ${sufijo}` }])
      await insertar('tobook_llamadas', [{ call_id: `p3-${sufijo}-rt`, local_id: LA, tipo: 'web_call' }])
      creado.llamadas.push(`p3-${sufijo}-rt`)
      await insertar('tobook_llamadas', [{ call_id: `p3-${sufijo}-sinlocal`, tipo: 'web_call' }])
      await admin(`/rest/v1/tobook_llamadas?call_id=eq.p3-${sufijo}-sinlocal`, { metodo: 'DELETE' })
      await insertar('tobook_bloqueos', [{ local_id: LA, fecha: '2030-06-21', desde: '13:00', hasta: '16:00' }])
    }, TIEMPO)

    // -----------------------------------------------------------------------
    it('anon no ejecuta ninguna función nueva', async () => {
      const llamadas = [
        ['tobook_resumen_mes', { p_local: LA, p_mes: '2030-03-01' }],
        ['tobook_buscar_reservas', { p_local: LA, p_texto: 'jose' }],
        ['tobook_reactivar', { p_local: LA, p_reserva: res.C.id, p_aforo: 10, p_desde: '13:00', p_hasta: '16:00' }],
        ['tobook_avisar_cambio', {}],
      ]
      for (const [fn, args] of llamadas) {
        const r = await rpcComo(undefined, fn, args)
        expect(es4xx(r.status), `${fn} → ${r.status}`).toBe(true)
      }
      const [c] = await admin(`/rest/v1/tobook_reservas?select=estado&id=eq.${res.C.id}`)
      expect(c.estado).toBe('cancelada')
    }, TIEMPO)
  })
}
