import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: vi.fn() }))
vi.mock('./supabase/servidor', () => ({ crearClienteServidor: vi.fn() }))
import { elegirActivo, papelesDe } from './sesion'

const A = { id: 'a', nombre: 'Casa Lola', estado: 'activo', cuentaId: 'c1' }
const B = { id: 'b', nombre: 'Lola Playa', estado: 'activo', cuentaId: 'c1' }

describe('local activo (riesgo 2)', () => {
  it('una cookie con un local que no es suyo se ignora y vale el primero por nombre', () => {
    expect(elegirActivo([B, A], 'de-otro')).toEqual(A)
    expect(elegirActivo([A, B], 'b')).toEqual(B)
    expect(elegirActivo([], 'b')).toBeUndefined()
  })
  it('el dueño lo es de todos los locales de su cuenta; el encargado solo de lo suyo', () => {
    expect(papelesDe([A, B], [{ cuenta_id: 'c1', papel: 'dueno', local_id: null }])).toEqual({ a: 'dueno', b: 'dueno' })
    expect(papelesDe([A], [{ cuenta_id: 'c1', papel: 'encargado', local_id: 'a' }])).toEqual({ a: 'encargado' })
  })
})
