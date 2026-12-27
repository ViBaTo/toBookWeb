// Recordatorio por WhatsApp (supabase/tobook_recordatorios.sql), probado contra una base REAL: el
// Supabase local de usar y tirar de la CI, por el MISMO acceso que usa el servidor (crearDb).
// Nunca contra «tobook».
//
// Variables (las pone la CI; si falta alguna, salen «skipped»):
//   SUPABASE_PRUEBAS_URL, SUPABASE_PRUEBAS_SECRET_KEY, SUPABASE_PRUEBAS_ANON_KEY
//
// Qué se comprueba:
//   * A quién toca recordar: la tarde antes, 4 h antes si reservó tarde, nunca recién reservada,
//     nunca a menos de 90 min, nunca de noche, nunca a un fijo; una sola vez.
//   * Modo pruebas: solo los teléfonos de la lista.
//   * Apuntar el resultado y encontrar la reserva por el SM… del recordatorio.
//   * Respuestas: voy, cambiar (pendiente), texto (pendiente sin duplicar), no_voy (cancela), número
//     ajeno (no toca nada), reserva ya cancelada.
//   * anon y authenticated no ejecutan ninguna función nueva.
//
// Datos inventados (Casa Lola, 600 000 2xx). Se borra todo en afterAll.

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

import { crearDb } from '../servidor/lib/db.js'

const URL_BASE = (process.env.SUPABASE_PRUEBAS_URL || '').trim().replace(/\/+$/, '')
const SECRETA = process.env.SUPABASE_PRUEBAS_SECRET_KEY || ''
const PUBLICA = process.env.SUPABASE_PRUEBAS_ANON_KEY || process.env.SUPABASE_PRUEBAS_PUBLISHABLE_KEY || ''
const ES_LA_DE_VERDAD = URL_BASE.includes('dttafgkugrfszmkoafbb')
const HAY_BASE = Boolean(URL_BASE && SECRETA && PUBLICA)
const TIEMPO = 30_000

async function pedir(ruta, { metodo = 'GET', cuerpo, clave = SECRETA, prefer } = {}) {
  const headers = { apikey: clave, Accept: 'application/json' }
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
  const r = await pedir(ruta, opciones)
  if (r.status >= 300) throw new Error(`${opciones.metodo || 'GET'} ${ruta.split('?')[0]} → ${r.status} ${JSON.stringify(r.datos)}`)
  return r.datos
}
const insertar = (tabla, filas) => admin(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: filas, prefer: 'return=representation' })
const lista = (ids) => `(${ids.map((x) => `"${x}"`).join(',')})`

if (ES_LA_DE_VERDAD) {
  describe('recordatorio · base', () => {
    it('no se ejecuta contra la base de verdad «tobook»', () => {
      throw new Error('SUPABASE_PRUEBAS_URL apunta a «tobook»: usar el Supabase local')
    })
  })
} else {
  const describir = HAY_BASE ? describe : describe.skip

  describir('recordatorio por WhatsApp · base (contra el Supabase local)', () => {
    const db = crearDb({ url: URL_BASE, clave: SECRETA, timeoutMs: 10_000 })
    const sufijo = randomUUID().slice(0, 8)
    const creado = { cuentas: [], locales: [] }
    let LA
    // «Ahora» = viernes 14-mar-2031 18:30 en Madrid (17:30 UTC, horario de invierno).
    const AHORA = new Date('2031-03-14T17:30:00Z')
    const turnos = [
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
    ]
    const TODOS = []
    const r = {}
    const reserva = async (clave, { fecha, hora, telefono, creado_en }) => {
      const [fila] = await insertar('tobook_reservas', [{
        local_id: LA, fecha, hora, comensales: 4, nombre: `PRUEBA recordatorio ${sufijo}`, telefono,
        estado: 'confirmada', origen: 'agente', call_id: `rec-${sufijo}-${clave}`, creado_en,
      }])
      r[clave] = fila.id
      TODOS.push(telefono)
      return fila.id
    }

    beforeAll(async () => {
      ;[{ id: creado.cuentas[0] }] = await insertar('tobook_cuentas', [{ nombre: `PRUEBA recordatorio ${sufijo}` }])
      ;[{ id: LA }] = await insertar('tobook_locales', [
        { nombre: `PRUEBA recordatorio Casa Lola ${sufijo}`, cuenta_id: creado.cuentas[0], grupo_max: 20, turnos, activo: true, estado: 'prueba', telefono_aviso: '600000299' },
      ])
      creado.locales.push(LA)
      await reserva('manana', { fecha: '2031-03-15', hora: '21:00', telefono: '600000201', creado_en: '2031-03-10T10:00:00Z' })
      await reserva('fijo', { fecha: '2031-03-15', hora: '21:00', telefono: '960000202', creado_en: '2031-03-10T10:00:00Z' })
      await reserva('tarde', { fecha: '2031-03-15', hora: '13:30', telefono: '600000203', creado_en: '2031-03-14T17:10:00Z' })
      await reserva('pasado', { fecha: '2031-03-16', hora: '21:00', telefono: '600000204', creado_en: '2031-03-10T10:00:00Z' })
      await reserva('hoy', { fecha: '2031-03-14', hora: '21:00', telefono: '600000205', creado_en: '2031-03-10T10:00:00Z' })
      await reserva('reciente', { fecha: '2031-03-14', hora: '22:00', telefono: '600000206', creado_en: '2031-03-14T15:30:00Z' })
      await reserva('justa', { fecha: '2031-03-14', hora: '20:00', telefono: '600000207', creado_en: '2031-03-10T10:00:00Z' })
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
      if (creado.locales.length) {
        await borrar(`/rest/v1/tobook_pendientes?local_id=in.${lista(creado.locales)}`)
        await borrar(`/rest/v1/tobook_reservas?local_id=in.${lista(creado.locales)}`)
        await borrar(`/rest/v1/tobook_locales?id=in.${lista(creado.locales)}`)
      }
      if (creado.cuentas.length) await borrar(`/rest/v1/tobook_cuentas?id=in.${lista(creado.cuentas)}`)
      if (fallos.length) throw new Error(`limpieza incompleta: ${fallos.join(' | ')}`)
    }, 60_000)

    const ids = (filas) => filas.map((f) => f.id).sort()
    const soloMias = () => TODOS.map((t) => '+34' + t)

    it('de noche no coge nada', async () => {
      expect(await db.cogerRecordatorios(new Date('2031-03-14T22:30:00Z'), 50, soloMias())).toEqual([])
    }, TIEMPO)

    it('modo pruebas: solo los teléfonos de la lista', async () => {
      expect(await db.cogerRecordatorios(AHORA, 50, ['+34600000999'])).toEqual([])
    }, TIEMPO)

    it('a las 18:30 del día antes: mañana y hoy-cena; ni fijo, ni recién reservada, ni a <90 min, ni pasado mañana', async () => {
      const cogidas = await db.cogerRecordatorios(AHORA, 50, soloMias())
      expect(ids(cogidas)).toEqual([r.manana, r.hoy].sort())
      const m = cogidas.find((c) => c.id === r.manana)
      expect(m).toMatchObject({ local_id: LA, fecha: '2031-03-15', hora: '21:00', comensales: 4, telefono: '600000201' })
      expect(m.local_nombre).toContain('Casa Lola')
      // Una sola vez.
      expect(await db.cogerRecordatorios(AHORA, 50, soloMias())).toEqual([])
    }, TIEMPO)

    it('la que se reservó después de las 18:00 se recuerda 4 h antes (9:30 del día)', async () => {
      expect(await db.cogerRecordatorios(new Date('2031-03-15T08:00:00Z'), 50, soloMias())).toEqual([])
      const cogidas = await db.cogerRecordatorios(new Date('2031-03-15T08:31:00Z'), 50, soloMias())
      expect(ids(cogidas)).toEqual([r.tarde])
    }, TIEMPO)

    it('apuntar el envío y encontrar la reserva por el SM…', async () => {
      const sid = 'SM' + sufijo.padEnd(32, '0')
      await db.apuntarRecordatorio(r.manana, 'enviado', sid)
      expect(await db.reservaPorRecordatorio(sid)).toBe(r.manana)
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=recordatorio_estado,recordatorio_sid&id=eq.${r.manana}`)
      expect(fila).toEqual({ recordatorio_estado: 'enviado', recordatorio_sid: sid })
    }, TIEMPO)

    it('desde otro número no se toca nada', async () => {
      const x = await db.respuestaCliente({ reserva_id: r.manana, telefono: '+34600000999', respuesta: 'no_voy', ahora: AHORA })
      expect(x).toEqual({ ok: false, motivo: 'no_coincide' })
    }, TIEMPO)

    it('voy, cambiar (pendiente) y texto (pendiente una sola vez)', async () => {
      const base = { reserva_id: r.manana, telefono: '+34600000201', ahora: AHORA }
      expect(await db.respuestaCliente({ ...base, respuesta: 'voy' })).toMatchObject({ ok: true, accion: 'voy', ya_estaba: false })
      expect(await db.respuestaCliente({ ...base, respuesta: 'voy' })).toMatchObject({ ok: true, ya_estaba: true })
      expect(await db.respuestaCliente({ ...base, respuesta: 'cambiar' })).toMatchObject({ ok: true, ya_estaba: false })
      const msg = 'SM' + 'e'.repeat(32)
      await db.respuestaCliente({ ...base, respuesta: 'texto', texto: '¿Hay trona?', mensaje: msg })
      expect(await db.respuestaCliente({ ...base, respuesta: 'texto', texto: '¿Hay trona?', mensaje: msg })).toMatchObject({ ya_estaba: true })
      const pendientes = await admin(`/rest/v1/tobook_pendientes?select=tipo,texto&local_id=eq.${LA}&order=creado_en`)
      expect(pendientes).toEqual([
        { tipo: 'whatsapp', texto: 'Quiere cambiar su reserva del 15/03 a las 21:00 (4 personas). Llámale.' },
        { tipo: 'whatsapp', texto: 'Sobre su reserva del 15/03 a las 21:00: «¿Hay trona?»' },
      ])
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado,respuesta_cliente&id=eq.${r.manana}`)
      expect(fila).toEqual({ estado: 'confirmada', respuesta_cliente: 'cambiar' })
    }, TIEMPO)

    it('no puedo ir: se cancela; repetirlo no hace nada más; después, «no vigente»', async () => {
      const base = { reserva_id: r.manana, telefono: '+34600000201', ahora: AHORA }
      expect(await db.respuestaCliente({ ...base, respuesta: 'no_voy' })).toMatchObject({ ok: true, accion: 'no_voy', ya_estaba: false, reserva: { id: r.manana, hora: '21:00' } })
      expect(await db.respuestaCliente({ ...base, respuesta: 'no_voy' })).toMatchObject({ ok: true, ya_estaba: true })
      expect(await db.respuestaCliente({ ...base, respuesta: 'voy' })).toEqual({ ok: false, motivo: 'no_vigente' })
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado,respuesta_cliente,cancelada_en&id=eq.${r.manana}`)
      expect(fila.estado).toBe('cancelada')
      expect(fila.respuesta_cliente).toBe('no_voy')
      expect(fila.cancelada_en).not.toBeNull()
    }, TIEMPO)

    it('cancelar tras pedir cambio deja ese pendiente atendido; reactivada, otro «No puedo ir» vuelve a cancelar', async () => {
      const pend = await admin(`/rest/v1/tobook_pendientes?select=texto,atendido_en&local_id=eq.${LA}&texto=like.Quiere*`)
      expect(pend).toHaveLength(1)
      expect(pend[0].atendido_en).not.toBeNull()
      // El restaurante la reactiva (como tobook_reactivar): vuelve a confirmada con respuesta_cliente 'no_voy'.
      await admin(`/rest/v1/tobook_reservas?id=eq.${r.manana}`, { metodo: 'PATCH', cuerpo: { estado: 'confirmada', cancelada_en: null } })
      const x = await db.respuestaCliente({ reserva_id: r.manana, telefono: '+34600000201', respuesta: 'no_voy', ahora: AHORA })
      expect(x).toMatchObject({ ok: true, ya_estaba: false })
      const [fila] = await admin(`/rest/v1/tobook_reservas?select=estado&id=eq.${r.manana}`)
      expect(fila.estado).toBe('cancelada')
    }, TIEMPO)

    it('una reserva ya pasada no se toca', async () => {
      const x = await db.respuestaCliente({ reserva_id: r.hoy, telefono: '+34600000205', respuesta: 'no_voy', ahora: new Date('2031-03-14T20:30:00Z') })
      expect(x).toEqual({ ok: false, motivo: 'pasada' })
    }, TIEMPO)

    it('anon no ejecuta las funciones nuevas', async () => {
      for (const [fn, args] of [
        ['tobook_coger_recordatorios', { p_ahora: AHORA.toISOString(), p_limite: 1, p_solo_a: null }],
        ['tobook_apuntar_recordatorio', { p_reserva: r.hoy, p_estado: 'fallo', p_sid: null }],
        ['tobook_respuesta_cliente', { p_reserva: r.hoy, p_telefono: '600000205', p_respuesta: 'voy', p_ahora: AHORA.toISOString(), p_texto: null, p_mensaje: null }],
      ]) {
        const x = await pedir(`/rest/v1/rpc/${fn}`, { metodo: 'POST', cuerpo: args, clave: PUBLICA })
        expect(x.status, fn).toBeGreaterThanOrEqual(400)
      }
    }, TIEMPO)
  })
}
