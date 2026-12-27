// Revisión adversaria final (operación real en Railway). Si una prueba falla, es un problema
// real a reportar: no se borra ni se "arregla" la prueba.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { crearServidor } from '../servidor/index.js'
import { crearDb } from '../servidor/lib/db.js'
import { reservar } from '../servidor/rutas/reservar.js'

const CLAVE = 'key_retell_de_prueba'
// Número marcado del local (tobook_numeros): de él sale el local desde la pieza 1, tarea 4.
const NUMERO_LOCAL = '+34960000000'
const AHORA = new Date('2026-12-12T10:00:00Z') // sábado, 11:00 Madrid
const DEMO = {
  id: 'local-demo',
  nombre: 'La Demo',
  retell_agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
  telefono_aviso: '+34600998877',
  email_aviso: 'dueno@lademo.es',
  turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 }],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
}
const firmar = (raw, ts = Date.now()) => `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
let n = 0
const callId = () => `call_final_${Date.now()}_${++n}`

let errSpy, logSpy
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  errSpy.mockRestore()
  logSpy.mockRestore()
})

// Transcript realista de Retell: transcript + transcript_object (con words) +
// transcript_with_tool_calls (con words otra vez), como en el ejemplo oficial de la doc.
function payloadLargo(minutos, args) {
  const palabrasPorMinuto = 150
  const total = minutos * palabrasPorMinuto
  const turnos = []
  let t = 0.5
  for (let i = 0; i < total; i += 15) {
    const words = []
    for (let k = 0; k < 15; k++) {
      words.push({ word: 'reserva,', start: Number(t.toFixed(3)), end: Number((t + 0.31).toFixed(3)) })
      t += 0.4
    }
    turnos.push({ role: turnos.length % 2 ? 'user' : 'agent', content: words.map((w) => w.word).join(' '), words })
  }
  const transcript = turnos.map((x) => `${x.role === 'agent' ? 'Agent' : 'User'}: ${x.content}`).join('\n')
  return JSON.stringify({
    name: 'reservar',
    args,
    call: {
      call_type: 'phone_call',
      call_id: callId(),
      agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL,
      agent_version: 3,
      from_number: '+34611223344',
      to_number: '+34960000000',
      call_status: 'ongoing',
      start_timestamp: Date.now() - minutos * 60000,
      transcript,
      transcript_object: turnos,
      transcript_with_tool_calls: turnos,
    },
  })
}

async function enServidor(deps, fn) {
  const srv = crearServidor(deps)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  try {
    return await fn(`http://127.0.0.1:${srv.address().port}`)
  } finally {
    await new Promise((r) => srv.close(r))
  }
}

describe('Final — cuerpo de Retell en llamadas largas', () => {
  it('una llamada de 4 minutos (transcript con words por duplicado) supera 64 KB', () => {
    const raw = payloadLargo(4, { fecha_texto: 'hoy', hora: '21:00', comensales: 4, nombre: 'Marta' })
    expect(Buffer.byteLength(raw)).toBeGreaterThan(64 * 1024)
  })

  it('reservar al final de una llamada de 4 minutos NO debe acabar en 413 mudo (sin reserva y sin aviso)', async () => {
    const avisar = vi.fn(async () => ({ sms: true, correo: true }))
    const db = {
      obtenerLocalPorNumero: vi.fn(async () => DEMO),
      ocupacion: vi.fn(async () => []),
      reservar: vi.fn(async () => ({ ok: true, reserva_id: 'r1', existente: false })),
      cancelar: vi.fn(),
    }
    const raw = payloadLargo(4, { fecha_texto: 'hoy', hora: '21:00', comensales: 4, nombre: 'Marta' })
    const res = await enServidor({ db, avisar, env: { RETELL_API_KEY: CLAVE }, ahora: () => AHORA }, (url) =>
      fetch(`${url}/retell/reservar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-retell-signature': firmar(raw) },
        body: raw,
      })
    )
    // Hoy: 413, sin tocar la base y sin aviso al restaurante. Recado (la salida de emergencia)
    // lleva el mismo transcript y también da 413.
    expect(res.status).not.toBe(413)
  })
})

describe('Final — «dudosa» con errores de pasarela (502/503/504/52x)', () => {
  for (const status of [502, 504, 520, 524]) {
    it(`HTTP ${status} sin código de Postgres al guardar: el aviso debe decir «mirar si quedó guardada»`, async () => {
      const fetchFalso = vi.fn(async (url) => {
        const u = String(url)
        if (u.includes('tobook_numeros')) return new Response(JSON.stringify([{ local: DEMO }]), { status: 200 })
        if (u.includes('rpc/tobook_ocupacion')) return new Response('[]', { status: 200 })
        if (u.includes('tobook_bloqueos?')) return new Response('[]', { status: 200 }) // pieza 3: sin turnos bloqueados
        if (u.includes('rpc/tobook_reservar')) return new Response('<html>Gateway Time-out</html>', { status })
        throw new Error('url inesperada')
      })
      const db = crearDb({ url: 'https://x.supabase.co', clave: 'sb_secret_x', fetch: fetchFalso })
      const avisar = vi.fn(async () => ({ sms: true, correo: true }))
      const raw = JSON.stringify({
        name: 'reservar',
        args: { fecha_texto: 'hoy', hora: '21:00', comensales: 4, nombre: 'Marta', telefono: '600112233' },
        call: { call_id: callId(), agent_id: 'agent_demo', call_type: 'phone_call', to_number: NUMERO_LOCAL, from_number: '+34611223344' },
      })
      const r = await reservar({
        rawBody: raw,
        headers: { 'x-retell-signature': firmar(raw) },
        deps: { db, avisar, env: { RETELL_API_KEY: CLAVE }, ahora: () => AHORA },
      })
      expect(r.body.ok).toBe(false)
      expect(avisar).toHaveBeenCalledTimes(1)
      const [, datos, tipo] = avisar.mock.calls[0]
      expect(tipo).toBe('sin_confirmar')
      // Una pasarela que corta NO garantiza que Postgres no hiciera commit.
      expect(datos.dudosa).toBe(true)
    })
  }
})

describe('Final — redeploy en Railway', () => {
  it('railway.json da tiempo de drenaje (por defecto Railway manda SIGKILL a los 0 s del SIGTERM)', () => {
    const cfg = JSON.parse(readFileSync(new URL('../servidor/railway.json', import.meta.url), 'utf8'))
    // Peor caso de una petición ~17 s (README) + avisos «nueva»/«cancelada» que salen sin esperar (5 s).
    expect(cfg.deploy.drainingSeconds ?? 0).toBeGreaterThanOrEqual(20)
  })
})
