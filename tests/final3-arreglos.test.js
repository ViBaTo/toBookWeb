// Arreglos de la revisión FINAL 3 (causa raíz). Cada bloque fija la intención:
//   1) nunca se promete «el restaurante le llamará» si el aviso no ha salido (mensajes y 500);
//   2) una nota o un contacto nuevos para la MISMA reserva no pasan por las reglas de un cambio
//      (antelación, horario…): la base actúa solo si la reserva ya es así;
//   3) un teléfono de contacto nuevo (o un nombre) sin cambiar la reserva se guarda y se avisa;
//   4) al cambiar una reserva, las notas de antes no se pierden (ni en la base ni en el aviso);
//   5) la hora de fin de un turno ya no admite reservas: la guía del alta y el horario hablado
//      lo dicen así.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { cambiar } from '../servidor/rutas/cambiar.js'
import { mensaje500 } from '../servidor/index.js'
import { MENSAJE_ERROR_SIN_AVISO } from '../servidor/lib/comun.js'
import { crearDb } from '../servidor/lib/db.js'
import { avisar } from '../servidor/lib/aviso.js'
import { comprobarHueco } from '../servidor/lib/aforo.js'

const SQL = readFileSync(new URL('../supabase/tobook_fase0.sql', import.meta.url), 'utf8')
const GUION = readFileSync(new URL('../agente/guion-restaurante.md', import.meta.url), 'utf8')
const ALTA = readFileSync(new URL('../agente/alta-local.md', import.meta.url), 'utf8')

const CLAVE = 'key_retell_final3_arreglos'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const DEMO = Object.freeze({
  id: 'local-f3a',
  nombre: 'La Demo',
  retell_agent_id: 'agent_f3a',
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

let n = 0
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
function peticion(args, call = {}) {
  const rawBody = JSON.stringify({
    name: 'f',
    args,
    call: { call_id: `call_f3a_${Date.now()}_${++n}`, agent_id: DEMO.retell_agent_id, call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344', ...call },
  })
  return { rawBody, headers: { 'x-retell-signature': firmar(rawBody) } }
}
const A_LAS_1315 = new Date('2026-12-12T12:15:00Z') // sábado 12-dic, 13:15 Madrid
function deps(db, extra = {}) {
  return {
    db: { obtenerLocalPorNumero: vi.fn(async () => DEMO), ocupacion: vi.fn(async () => []), ...db },
    avisar: vi.fn(async () => ({ sms: true, correo: true })),
    env: { RETELL_API_KEY: CLAVE },
    ahora: () => new Date(A_LAS_1315),
    ...extra,
  }
}
const espera = () => new Promise((r) => setTimeout(r, 20))
const anterior = { id: 'r1', fecha: '2026-12-12', hora: '14:00', comensales: 4 }

afterEach(() => vi.restoreAllMocks())

// ─── 1. La llamada del restaurante solo se promete si el aviso ha salido ─────────────

describe('1 · sin aviso, la llamada se promete SOLO si recado responde ok:true', () => {
  const promete = /le llamar[áa]/i
  const condicionada = /SOLO si recado responde ok:true/

  it('MENSAJE_ERROR_SIN_AVISO condiciona la promesa y dice qué hacer si recado falla', () => {
    expect(MENSAJE_ERROR_SIN_AVISO).toMatch(condicionada)
    expect(MENSAJE_ERROR_SIN_AVISO).toMatch(/si no, NO lo prometas/)
    expect(MENSAJE_ERROR_SIN_AVISO).toMatch(/tipo sin_confirmar/)
  })

  it('500 en reservar/disponibilidad: recado sin_confirmar y promesa condicionada', () => {
    for (const ruta of ['/retell/reservar', '/retell/disponibilidad']) {
      const m = mensaje500(ruta)
      expect(m).toMatch(/sin_confirmar/)
      expect(m).toMatch(condicionada)
    }
  })

  it('500 en cambiar/cancelar: recado de tipo recado (no sin_confirmar) y promesa condicionada', () => {
    for (const ruta of ['/retell/cambiar', '/retell/cancelar']) {
      const m = mensaje500(ruta)
      expect(m).toMatch(/tipo recado/)
      expect(m).not.toMatch(/sin_confirmar/)
      expect(m).toMatch(condicionada)
    }
  })

  it('500 en recado: no manda usar recado otra vez ni promete ninguna llamada', () => {
    const m = mensaje500('/retell/recado')
    expect(m).not.toMatch(/Usa recado/i)
    expect(m).not.toMatch(promete)
    expect(m).toMatch(/NO prometas/)
  })

  it('el guion: la promesa espera a que recado responda ok:true, nunca en el mismo turno', () => {
    expect(GUION).toMatch(/en ese turno NO prometas nada: llama a «recado» y espera su respuesta/)
    expect(GUION).toMatch(/Regla de oro: que el restaurante le llamará SOLO se dice cuando el aviso YA ha salido/)
    expect(GUION).not.toMatch(/SOLO se dice cuando un mensaje lo indica/)
  })
})

// ─── 2. Nota para la misma reserva aunque falte antelación ──────────────────────────

describe('2 · nota o contacto para la MISMA reserva: sin reglas de cambio', () => {
  const NOTA = { fecha_original_texto: 'hoy', hora_original: '14:00', hora: '14:00', comensales: 4, notas: 'uno es celíaco' }

  it('poca antelación + misma reserva: la base se llama con solo_sin_cambios y la nota se apunta', async () => {
    const d = deps({
      cambiar: vi.fn(async () => ({
        ok: true, reserva_id: 'r1', existente: true, sin_cambios: true, notas_actualizadas: true, notas: 'uno es celíaco',
        fecha: '2026-12-12', hora: '14:00', comensales: 4, nombre: 'Ana', telefono: '611223344', anterior,
      })),
    })
    const r = await cambiar({ ...peticion(NOTA), deps: d })
    await espera()
    expect(r.body.ok).toBe(true)
    expect(r.body.nota_apuntada).toBe(true)
    expect(d.db.cambiar).toHaveBeenCalledTimes(1)
    expect(d.db.cambiar.mock.calls[0][0]).toMatchObject({ solo_sin_cambios: true, notas: 'uno es celíaco' })
    const avisos = d.avisar.mock.calls.filter((c) => c[2] === 'cambio')
    expect(avisos).toHaveLength(1)
    expect(avisos[0][1]).toMatchObject({ solo_notas: true, notas: 'uno es celíaco' })
  })

  it('poca antelación y la base dice que SÍ cambiaría (requiere_reglas): mandan las reglas, nada cambia', async () => {
    const d = deps({ cambiar: vi.fn(async () => ({ ok: false, motivo: 'requiere_reglas', anterior })) })
    const r = await cambiar({ ...peticion({ ...NOTA, comensales: 6 }), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('poca_antelacion')
    expect(d.avisar).not.toHaveBeenCalled()
  })

  it('poca antelación y cambia la HORA: no se toca la base (es un cambio de verdad)', async () => {
    const d = deps({ cambiar: vi.fn() })
    const r = await cambiar({ ...peticion({ ...NOTA, hora: '13:45' }), deps: d })
    expect(r.body.motivo).toBe('poca_antelacion')
    expect(d.db.cambiar).not.toHaveBeenCalled()
  })

  it('con solo_sin_cambios, un ok:true que no es «ya es así» se trata como fallo (nunca «hecho»)', async () => {
    const d = deps(
      { cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'r9', existente: false, anterior })) },
      { avisar: vi.fn(async () => ({ sms: true, correo: true })) }
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await cambiar({ ...peticion(NOTA), deps: d })
    expect(r.body.ok).toBe(false)
    expect(r.body.motivo).toBe('error')
  })

  it('con tiempo de sobra no se manda solo_sin_cambios (cambio normal)', async () => {
    const d = deps(
      { cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'r2', existente: false, anterior: { ...anterior, fecha: '2026-12-19' } })) },
    )
    await cambiar({ ...peticion({ fecha_original_texto: '2026-12-19', hora_original: '14:00', hora: '15:00', comensales: 4 }), deps: d })
    expect(d.db.cambiar.mock.calls[0][0]).not.toHaveProperty('solo_sin_cambios')
  })

  it('db.cambiar manda p_solo_sin_cambios SOLO cuando es true', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const db = crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch: f })
    const base = {
      local_id: 'l1', call_id: 'c1', telefono: null, fecha_original: '2026-12-12', hora_original: '14:00',
      fecha: '2026-12-12', hora: '14:00', comensales: 4, notas: 'celíaco', aforo: null, desde: null, hasta: null,
    }
    await db.cambiar({ ...base, solo_sin_cambios: true })
    await db.cambiar(base)
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ p_solo_sin_cambios: true })
    expect(JSON.parse(f.mock.calls[1][1].body)).not.toHaveProperty('p_solo_sin_cambios')
  })

  it('SQL: p_solo_sin_cambios por defecto false, turno opcional en ese modo y requiere_reglas sin tocar nada', () => {
    const c = SQL.slice(SQL.indexOf('create or replace function public.tobook_cambiar('), SQL.indexOf('5. tobook_ocupacion'))
    expect(c).toMatch(/p_solo_sin_cambios boolean default false/)
    expect(c).toMatch(/not v_solo\s+and \(p_desde is null/)
    expect(c).toMatch(/if v_solo then\s+return jsonb_build_object\(\s*'ok', false, 'motivo', 'requiere_reglas'/)
    // requiere_reglas va DESPUÉS del «ya es así» y ANTES de anular nada.
    expect(c.indexOf("'requiere_reglas'")).toBeGreaterThan(c.indexOf("'sin_cambios', true"))
    expect(c.indexOf("'requiere_reglas'")).toBeLessThan(c.indexOf("set estado = 'cancelada'"))
    // La firma vieja se quita (si no, PostgREST tendría dos tobook_cambiar).
    expect(SQL).toMatch(/drop function if exists public\.tobook_cambiar\(uuid, text, text, date, time, date, time, int, text, text, text, int, time, time\);/)
    expect(SQL).toMatch(/grant execute on function public\.tobook_cambiar\([^)]*boolean\) to service_role;/)
  })

  it('el guion: la nota vale aunque la reserva sea dentro de poco', () => {
    expect(GUION).toMatch(/la antelación solo cuenta si cambian día, hora o personas/)
  })
})

// ─── 3. Teléfono de contacto nuevo sin cambiar la reserva ───────────────────────────

describe('3 · telefono_nuevo (u otro nombre) con la misma hora y personas', () => {
  const ARGS = { fecha_original_texto: '2026-12-19', hora_original: '21:30', hora: '21:30', comensales: 4, telefono_nuevo: '622334455' }
  const ant = { id: 'v1', fecha: '2026-12-19', hora: '21:30', comensales: 4 }

  it('la base lo guarda (contacto_actualizado): ok, contacto_guardado y aviso DATOS NUEVOS con el de antes', async () => {
    const d = deps({
      cambiar: vi.fn(async () => ({
        ok: true, reserva_id: 'v1', existente: true, sin_cambios: true, contacto_actualizado: true,
        contacto_anterior: { nombre: 'Ana', telefono: '611223344' },
        fecha: '2026-12-19', hora: '21:30', comensales: 4, nombre: 'Ana', telefono: '622334455', anterior: ant,
      })),
    })
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    await espera()
    expect(r.body.ok).toBe(true)
    expect(r.body.contacto_guardado).toBe(true)
    expect(r.body.mensaje_para_agente).not.toMatch(/No hacía falta cambiar nada/)
    expect(d.db.cambiar.mock.calls[0][0]).toMatchObject({ telefono_nuevo: '622334455' })
    const avisos = d.avisar.mock.calls.filter((c) => c[2] === 'cambio')
    expect(avisos).toHaveLength(1)
    expect(avisos[0][1]).toMatchObject({ solo_contacto: true, telefono: '622334455', contacto_anterior: 'Ana · 611223344' })
  })

  it('base sin el arreglo (sin_cambios sin contacto_*): el teléfono nuevo va como recado, no «ya es así»', async () => {
    const d = deps({
      cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'v2', existente: true, sin_cambios: true, anterior: ant })),
    })
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    expect(r.body.mensaje_para_agente).not.toMatch(/No hacía falta cambiar nada/)
    const recados = d.avisar.mock.calls.filter((c) => c[2] === 'recado')
    expect(recados).toHaveLength(1)
    expect(recados[0][1].recado).toMatch(/622334455/)
    expect(r.body.contacto_guardado).toBe(true)
  })

  it('… y si ese recado no sale, no se dice que está cambiado', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps(
      { cambiar: vi.fn(async () => ({ ok: true, reserva_id: 'v3', existente: true, sin_cambios: true, anterior: ant })) },
      { avisar: vi.fn(async () => ({ sms: false, correo: false })) }
    )
    const r = await cambiar({ ...peticion(ARGS), deps: d })
    expect(r.body.contacto_guardado).toBe(false)
    expect(r.body.mensaje_para_agente).toMatch(/NO se ha podido pasar/)
  })

  it('SQL: en «ya es así» guarda el teléfono nuevo y el nombre distinto, y lo devuelve', () => {
    const c = SQL.slice(SQL.indexOf('create or replace function public.tobook_cambiar('), SQL.indexOf('5. tobook_ocupacion'))
    const paso4 = c.slice(c.indexOf('-- 4) Ya es así'), c.indexOf('-- 4b)'))
    expect(paso4).toMatch(/v_tel_nuevo is distinct from v_vieja\.telefono/)
    expect(paso4).toMatch(/set notas = v_notas,\s+nombre = v_nombre,\s+telefono = v_tel/)
    expect(paso4).toMatch(/'contacto_actualizado', v_contacto/)
    expect(paso4).toMatch(/'contacto_ya_estaba'/)
  })

  it('SMS del aviso de contacto: DATOS NUEVOS EN RESERVA y el contacto de antes', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    await avisar(
      DEMO,
      { fecha: '2026-12-19', hora: '21:30', comensales: 4, nombre: 'Ana', telefono: '622334455', solo_notas: true, solo_contacto: true, contacto_anterior: 'Ana · 611223344', anterior: ant },
      'cambio',
      { fetch, env: { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_API_KEY: 'k', TWILIO_API_SECRET: 's', TWILIO_SMS_FROM: 'tobook', RESEND_API_KEY: 're' } }
    )
    const sms = new URLSearchParams(fetch.mock.calls.find((c) => c[0].includes('twilio'))[1].body).get('Body')
    expect(sms).toMatch(/DATOS NUEVOS EN RESERVA/)
    expect(sms).toMatch(/antes: Ana · 611223344/)
    expect(sms).toMatch(/622334455/)
    expect(sms).not.toMatch(/CAMBIO/)
  })
})

// ─── 4. Un cambio no borra las notas de antes ───────────────────────────────────────

describe('4 · cambio con nota nueva: se conservan las de antes', () => {
  it('SQL paso 7: junta vieja · nueva sin repetir (ya no sustituye)', () => {
    const c = SQL.slice(SQL.indexOf('create or replace function public.tobook_cambiar('), SQL.indexOf('5. tobook_ocupacion'))
    expect(c).not.toMatch(/v_notas\s*:=\s*coalesce\(nullif\(btrim\(p_notas\), ''\), v_vieja\.notas\)/)
    const paso7 = c.slice(c.indexOf('-- 7)'))
    expect(paso7).toMatch(/when strpos\(v_vieja\.notas, v_nota\) > 0 then v_vieja\.notas/)
    expect(paso7).toMatch(/else v_vieja\.notas \|\| ' · ' \|\| v_nota/)
    expect(paso7).toMatch(/'notas', v_notas/)
  })

  it('el aviso CAMBIO lleva las notas que devuelve la base (las de antes y la nueva)', async () => {
    const d = deps({
      cambiar: vi.fn(async () => ({
        ok: true, reserva_id: 'n1', existente: false, fecha: '2026-12-19', hora: '22:00', comensales: 4,
        nombre: 'Ana', telefono: '611223344', notas: 'celíaca · trona',
        anterior: { id: 'v1', fecha: '2026-12-19', hora: '21:00', comensales: 4 },
      })),
    })
    const r = await cambiar({
      ...peticion({ fecha_original_texto: '2026-12-19', hora_original: '21:00', hora: '22:00', comensales: 4, notas: 'trona' }),
      deps: d,
    })
    await espera()
    expect(r.body.ok).toBe(true)
    const avisos = d.avisar.mock.calls.filter((c) => c[2] === 'cambio')
    expect(avisos).toHaveLength(1)
    expect(avisos[0][1].notas).toBe('celíaca · trona')
  })
})

// ─── 5. La hora de fin del turno ya no admite reservas ─────────────────────────────

describe('5 · turnos [desde, hasta): guía del alta y horario de La Demo', () => {
  const sabado = new Date('2026-12-10T10:00:00Z') // jueves 10-dic, 11:00 Madrid

  it('la última reserva que dice el horario de La Demo (23:00 y 15:30) cabe; la hora de fin no', () => {
    expect(comprobarHueco(DEMO, 0, { fecha: '2026-12-12', hora: '23:00', comensales: 2 }, sabado).cabe).toBe(true)
    expect(comprobarHueco(DEMO, 0, { fecha: '2026-12-12', hora: '15:30', comensales: 2 }, sabado).cabe).toBe(true)
    expect(comprobarHueco(DEMO, 0, { fecha: '2026-12-12', hora: '23:30', comensales: 2 }, sabado).motivo).toBe('fuera_de_horario')
  })

  it('el horario hablado de La Demo y del ejemplo ya no anuncia «once y media» ni «a cuatro»', () => {
    const anunciaFin = /'De martes[^'\n]*(once y media|de una a cuatro)/
    expect(SQL).not.toMatch(anunciaFin)
    expect(ALTA).not.toMatch(anunciaFin)
    expect(GUION).not.toMatch(/\| De martes[^|\n]*(once y media|de una a cuatro)/)
    expect(SQL).toMatch(/para comer se reserva de una a tres y media y para cenar de ocho a once/)
  })

  it('la guía del alta dice que «hasta» es la última reserva + 30 minutos (la primera que ya no se admite)', () => {
    expect(ALTA).toMatch(/`hasta` = última reserva \*\*\+ 30 minutos\*\*/)
    expect(ALTA).toMatch(/«la última a las 15:30» → `"hasta":"16:00"`/)
  })
})
