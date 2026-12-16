import 'server-only'
import { sesionActual } from './sesion'
import { crearClienteServidor } from './supabase/servidor'

// Única puerta hacia el servidor de voz (Railway). Todo lo que escribe pasa por aquí.

export type RutaPanel =
  | '/panel/disponibilidad'
  | '/panel/reservar'
  | '/panel/cambiar'
  | '/panel/cancelar'
  | '/panel/no-presentado'
  | '/panel/reserva-datos'
  | '/panel/reactivar'
  | '/panel/pendiente-atendido'
  | '/panel/contacto-nota'
  | '/panel/bloquear-turno'
  | '/panel/mesa'
  | '/panel/plano'
  | '/panel/ajustes'
  | '/panel/usuarios'

export type Respuesta<T> = { tipo: 'ok'; datos: T } | { tipo: 'sin_sesion' } | { tipo: 'no_disponible' } | { tipo: 'duda' }

export const ESPERA_MS = 10_000

type Dependencias = {
  token: () => Promise<string | null>
  localActivo: () => Promise<string | null>
  fetch: typeof fetch
  url: string | undefined
}

async function dependenciasReales(): Promise<Dependencias> {
  return {
    token: async () => {
      const supabase = await crearClienteServidor()
      const { data } = await supabase.auth.getSession()
      return data.session?.access_token ?? null
    },
    localActivo: async () => (await sesionActual())?.activo.id ?? null,
    fetch,
    url: process.env.SERVIDOR_VOZ_URL,
  }
}

/** Llama a una ruta del panel con la sesión del usuario y el local ACTIVO (nunca el que mande el navegador). */
export async function llamarServidor<T>(ruta: RutaPanel, cuerpo: object, deps?: Dependencias): Promise<Respuesta<T>> {
  const d = deps ?? (await dependenciasReales())
  const [token, localId] = await Promise.all([d.token(), d.localActivo()])
  if (!token || !localId) return { tipo: 'sin_sesion' }
  if (!d.url) return { tipo: 'no_disponible' }

  const control = new AbortController()
  const reloj = setTimeout(() => control.abort(), ESPERA_MS)
  try {
    const r = await d.fetch(new URL(ruta, d.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...cuerpo, local_id: localId }),
      signal: control.signal,
      cache: 'no-store',
    })
    if (r.status === 401) return { tipo: 'sin_sesion' }
    if (r.status >= 500) return { tipo: 'no_disponible' }
    return { tipo: 'ok', datos: (await r.json()) as T }
  } catch {
    return { tipo: 'duda' }
  } finally {
    clearTimeout(reloj)
  }
}
