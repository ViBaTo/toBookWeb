// Revisión adversaria final (Railway): ¿arranca y se comporta de verdad como lo va a ejecutar
// Railway? Proceso real (`node index.js` en servidor/, como Root Directory=/servidor), puerto
// efímero, sin red externa ni variables de entorno de proveedores.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { spawn } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import http from 'node:http'
import net from 'node:net'
import { createHmac } from 'node:crypto'
import { crearServidor } from '../servidor/index.js'
import { crearDb } from '../servidor/lib/db.js'
import { avisar } from '../servidor/lib/aviso.js'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SERVIDOR = join(RAIZ, 'servidor')
const leerJson = (f) => JSON.parse(readFileSync(f, 'utf8'))

function puertoLibre() {
  return new Promise((res, rej) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
    s.on('error', rej)
  })
}

function pedir(port, { method = 'GET', path = '/salud', body, headers = {} } = {}) {
  return new Promise((res, rej) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (r) => {
      let t = ''
      r.on('data', (c) => (t += c))
      r.on('end', () => res({ status: r.statusCode, body: t, headers: r.headers }))
    })
    req.on('error', rej)
    if (body) req.write(body)
    req.end()
  })
}

describe('configuración de Railway', () => {
  it('servidor/package.json: ESM, start = node index.js, sin dependencias', () => {
    const p = leerJson(join(SERVIDOR, 'package.json'))
    expect(p.type).toBe('module')
    expect(p.scripts?.start).toBe('node index.js')
    expect(p.dependencies ?? {}).toEqual({})
    expect(p.devDependencies ?? {}).toEqual({})
    expect(existsSync(join(SERVIDOR, 'node_modules'))).toBe(false)
  })

  it('engines.node NO deja a Railpack elegir una versión sin soporte (Railpack reduce ">=20" a "20"; Node 20 EOL 30-abr-2026)', () => {
    // Doc Railpack (architecture/package-resolution): rangos «>=» y «^» se simplifican a la
    // versión mayor ANTES de que Mise elija release. «>=20» -> Node 20, sin soporte desde
    // abril de 2026. Esta prueba falla mientras el rango empiece en 20.
    const p = leerJson(join(SERVIDOR, 'package.json'))
    const mayor = Number(String(p.engines?.node ?? '').match(/\d+/)?.[0])
    expect(mayor).toBeGreaterThanOrEqual(22)
  })

  it('railway.json: arranque, healthcheck en /salud y drenaje > espera de apagado', () => {
    const r = leerJson(join(SERVIDOR, 'railway.json'))
    expect(r.deploy.startCommand).toBe('node index.js')
    expect(r.deploy.healthcheckPath).toBe('/salud')
    const fuente = readFileSync(join(SERVIDOR, 'index.js'), 'utf8')
    const espera = Number(fuente.match(/ESPERA_APAGADO_MS\s*=\s*([\d_]+)/)[1].replace(/_/g, ''))
    // process.exit de seguridad a ESPERA + 1 s: tiene que caber en drainingSeconds.
    expect(r.deploy.drainingSeconds * 1000).toBeGreaterThan(espera + 1000)
  })

  it('servidor/ no importa nada de fuera de servidor/ (Root Directory=/servidor solo sube esa carpeta)', () => {
    const fuera = []
    const recorrer = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) recorrer(f)
        else if (f.endsWith('.js')) {
          for (const m of readFileSync(f, 'utf8').matchAll(/from\s+'([^']+)'/g)) {
            const spec = m[1]
            if (spec.startsWith('node:')) continue
            if (!spec.startsWith('.')) fuera.push(`${f}: ${spec}`)
            else if (!resolve(dirname(f), spec).startsWith(SERVIDOR)) fuera.push(`${f}: ${spec}`)
          }
        }
      }
    }
    recorrer(SERVIDOR)
    expect(fuera).toEqual([])
    expect(existsSync(join(RAIZ, 'api'))).toBe(false)
  })
})

describe('proceso real (node index.js en servidor/)', () => {
  let hijo
  afterEach(() => {
    if (hijo && hijo.exitCode === null) hijo.kill('SIGKILL')
  })

  it('arranca sin variables, /salud 200, sin firma 401, y SIGTERM termina con código 0', async () => {
    const port = await puertoLibre()
    hijo = spawn(process.execPath, ['index.js'], {
      cwd: SERVIDOR,
      env: { PATH: process.env.PATH, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let salida = ''
    hijo.stdout.on('data', (d) => (salida += d))
    hijo.stderr.on('data', (d) => (salida += d))
    for (let i = 0; i < 100 && !salida.includes('"fase":"arranque","puerto"'); i++) await new Promise((r) => setTimeout(r, 50))
    expect(salida).toContain(`"puerto":${port}`)

    const s = await pedir(port)
    expect(s.status).toBe(200)
    expect(JSON.parse(s.body)).toEqual({ ok: true })
    expect((await pedir(port, { method: 'HEAD' })).status).toBe(200)
    const sinFirma = await pedir(port, { method: 'POST', path: '/retell/reservar', body: '{}', headers: { 'content-type': 'application/json' } })
    expect(sinFirma.status).toBe(401)

    const fin = new Promise((r) => hijo.on('exit', (code) => r(code)))
    hijo.kill('SIGTERM')
    const code = await Promise.race([fin, new Promise((r) => setTimeout(() => r('colgado'), 5000))])
    expect(code).toBe(0)
  }, 15_000)
})

describe('Retell corta (timeout_ms) mientras el servidor aún trabaja', () => {
  it('escribir la respuesta a un socket ya cerrado no tumba el proceso', async () => {
    const CLAVE = 'k'
    const local = {
      id: 'l1', nombre: 'L', retell_agent_id: 'agent_x', telefono_aviso: '+34600998877', email_aviso: null,
      turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 }],
      dias_cerrados: [], grupo_max: 10, antelacion_min_minutos: 60, activo: true,
    }
    const errores = []
    const alError = (e) => errores.push(e)
    process.on('uncaughtException', alError)
    const deps = {
      db: {
        obtenerLocalPorNumero: async () => {
          await new Promise((r) => setTimeout(r, 300))
          return local
        },
        ocupacion: async () => [],
        reservar: async () => ({ ok: true, reserva_id: 'r1', existente: false }),
      },
      avisar: vi.fn(async () => ({ sms: true, correo: false })),
      env: { RETELL_API_KEY: CLAVE },
      ahora: () => new Date('2026-12-12T10:00:00Z'),
    }
    const srv = crearServidor(deps)
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    const { port } = srv.address()
    const raw = JSON.stringify({
      name: 'reservar',
      args: { fecha_texto: 'el martes', hora: '14:00', comensales: 2, nombre: 'Ana' },
      call: { call_type: 'phone_call', call_id: 'call_abort', agent_id: 'agent_x', from_number: '+34611223344', to_number: '+34960000000' },
    })
    const ts = Date.now()
    const firma = `v=${ts},d=${createHmac('sha256', CLAVE).update(raw + ts).digest('hex')}`
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/retell/reservar', headers: { 'x-retell-signature': firma, 'content-type': 'application/json' } })
    req.on('error', () => {})
    req.end(raw)
    await new Promise((r) => setTimeout(r, 50))
    req.destroy()
    await new Promise((r) => setTimeout(r, 600))
    const salud = await pedir(port)
    process.off('uncaughtException', alError)
    await new Promise((r) => srv.close(r))
    expect(errores).toEqual([])
    expect(salud.status).toBe(200)
  })
})

describe('proveedores, como dice su doc', () => {
  it('Supabase: clave sb_secret en la cabecera apikey, sin Bearer, contra /rest/v1/rpc/…', async () => {
    const llamadas = []
    const f = async (url, init) => {
      llamadas.push({ url, init })
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const db = crearDb({ url: 'https://x.supabase.co/', clave: 'sb_secret_abc', fetch: f })
    await db.ocupacion('l1', '2026-12-12', '2026-12-19')
    expect(llamadas[0].url).toBe('https://x.supabase.co/rest/v1/rpc/tobook_ocupacion')
    expect(llamadas[0].init.method).toBe('POST')
    expect(llamadas[0].init.headers.apikey).toBe('sb_secret_abc')
    expect(llamadas[0].init.headers.Authorization).toBeUndefined()
    expect(llamadas[0].init.headers['Content-Type']).toBe('application/json')
  })

  it('Twilio (form-urlencoded, Basic SK:secreto, To/From/Body) y Resend (Bearer, JSON)', async () => {
    const llamadas = []
    const f = async (url, init) => {
      llamadas.push({ url, init })
      return new Response(JSON.stringify({ id: 'x', sid: 'SM1' }), { status: url.includes('twilio') ? 201 : 200 })
    }
    const env = {
      TWILIO_ACCOUNT_SID: 'AC123', TWILIO_API_KEY: 'SK1', TWILIO_API_SECRET: 's3', TWILIO_SMS_FROM: 'tobook',
      RESEND_API_KEY: 're_1',
    }
    const r = await avisar(
      { id: 'l1', nombre: 'L', telefono_aviso: '600998877', email_aviso: 'a@b.es' },
      { fecha: '2026-12-15', hora: '14:00', comensales: 2, nombre: 'Ana', telefono: '611223344' },
      'nueva',
      { env, fetch: f }
    )
    expect(r).toEqual({ sms: true, correo: true })
    const tw = llamadas.find((l) => l.url.includes('twilio'))
    expect(tw.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json')
    expect(tw.init.headers.Authorization).toBe('Basic ' + Buffer.from('SK1:s3').toString('base64'))
    const form = new URLSearchParams(tw.init.body)
    expect(form.get('To')).toBe('+34600998877')
    expect(form.get('From')).toBe('tobook')
    expect(form.get('Body')).toMatch(/^tobook · RESERVA/)
    const rs = llamadas.find((l) => l.url.includes('resend'))
    expect(rs.url).toBe('https://api.resend.com/emails')
    expect(rs.init.headers.Authorization).toBe('Bearer re_1')
    const j = JSON.parse(rs.init.body)
    expect(j.to).toEqual(['a@b.es'])
    expect(typeof j.from).toBe('string')
    expect(typeof j.subject).toBe('string')
  })
})
