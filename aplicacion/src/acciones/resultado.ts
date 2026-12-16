import type { Respuesta } from '@/lib/servidor-voz'
import type { Aviso } from '@/lib/dominio/textos'

export type Fallo = { ok: false; texto: string; aviso?: Aviso; motivo?: string; releer?: true }
export type Resultado<T = object> = ({ ok: true } & T) | Fallo

export const TEXTO_DUDA = 'No sabemos si se ha guardado. Mira la lista antes de repetir.'
export const TEXTO_NO_DISPONIBLE = 'Ahora mismo no se puede guardar. Inténtalo en un momento.'
export const TEXTO_SIN_SESION = 'Tu sesión ha caducado. Vuelve a entrar.'

/** Respuestas que no son del negocio: sesión, servidor caído o duda. */
export function deTransporte<T>(r: Respuesta<T>): Fallo | null {
  if (r.tipo === 'sin_sesion') return { ok: false, texto: TEXTO_SIN_SESION }
  if (r.tipo === 'no_disponible') return { ok: false, texto: TEXTO_NO_DISPONIBLE }
  if (r.tipo === 'duda') return { ok: false, texto: TEXTO_DUDA, releer: true }
  return null
}
