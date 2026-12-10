import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { io } from 'next/cache'
import type { Database } from '../base.tipos'

/** Cliente de Supabase con la sesión del usuario (lee con sus permisos; nunca escribe). */
export async function crearClienteServidor() {
  const almacen = await cookies()
  // El cliente mira la hora (Date.now) al arrancar: en la precarga parcial eso no se puede, así que espera a la petición.
  await io()
  return createServerClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return almacen.getAll()
      },
      setAll(aPoner) {
        try {
          for (const { name, value, options } of aPoner) almacen.set(name, value, options)
        } catch {
          // Desde un componente de servidor no se pueden poner cookies: ya las refresca el proxy.
        }
      },
    },
  })
}
