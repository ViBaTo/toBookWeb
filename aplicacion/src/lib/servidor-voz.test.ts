import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('./sesion', () => ({ sesionActual: vi.fn() }))
vi.mock('./supabase/servidor', () => ({ crearClienteServidor: vi.fn() }))
import { llamarServidor } from './servidor-voz'

const LOCAL = '00000000-0000-4000-8000-000000000001'
const deps = (f: typeof fetch) => ({ token: async () => 'tok', localActivo: async () => LOCAL, fetch: f, url: 'https://voz.example' })
const resp = (status: number, cuerpo: unknown = {}) => new Response(JSON.stringify(cuerpo), { status })

describe('llamarServidor', () => {
  it('401 -> sin_sesion', async () => {
    expect(await llamarServidor('/panel/cancelar', {}, deps(async () => resp(401)))).toEqual({ tipo: 'sin_sesion' })
  })
  it('503 -> no_disponible (no cierra la sesión)', async () => {
    expect(await llamarServidor('/panel/cancelar', {}, deps(async () => resp(503)))).toEqual({ tipo: 'no_disponible' })
  })
  it('corte de red -> duda', async () => {
    expect(await llamarServidor('/panel/cancelar', {}, deps(async () => { throw new TypeError('fetch failed') }))).toEqual({ tipo: 'duda' })
  })
  it('tiempo agotado -> duda', async () => {
    vi.useFakeTimers()
    const f = ((_u: unknown, init?: RequestInit) =>
      new Promise((_, rechazar) => init?.signal?.addEventListener('abort', () => rechazar(new Error('abort'))))) as typeof fetch
    const p = llamarServidor('/panel/cancelar', {}, deps(f))
    await vi.advanceTimersByTimeAsync(10_001)
    expect(await p).toEqual({ tipo: 'duda' })
    vi.useRealTimers()
  })
  it('manda el local activo aunque el cuerpo traiga otro, y el token como Bearer', async () => {
    const f = vi.fn(async () => resp(200, { ok: true }))
    const r = await llamarServidor('/panel/cancelar', { local_id: 'otro', reserva_id: 'x' }, deps(f as unknown as typeof fetch))
    expect(r).toEqual({ tipo: 'ok', datos: { ok: true } })
    const [, init] = f.mock.calls[0] as unknown as [URL, RequestInit]
    expect(JSON.parse(init.body as string).local_id).toBe(LOCAL)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
  })
})
