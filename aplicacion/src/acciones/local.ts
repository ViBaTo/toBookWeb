'use server'
import { cookies } from 'next/headers'
import { COOKIE_LOCAL, sesionActual } from '@/lib/sesion'

/** Cambia el local activo. Solo vale uno de los suyos. */
export async function cambiarLocal(localId: string): Promise<{ ok: boolean }> {
  const sesion = await sesionActual()
  if (!sesion || !sesion.locales.some((l) => l.id === localId)) return { ok: false }
  const almacen = await cookies()
  almacen.set(COOKIE_LOCAL, localId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 400 })
  return { ok: true }
}
