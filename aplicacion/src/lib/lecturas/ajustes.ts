import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import type { Ajustes } from '../dominio/ajustes'
import type { TurnoBase } from '../dominio/tipos'

/** La ficha del local tal como la puede cambiar el dueño. null si no se ve (no es suyo). */
export async function leerAjustes(localId: string): Promise<Ajustes | null> {
  const s = await crearClienteServidor()
  const { data, error } = await s
    .from('tobook_locales')
    .select('nombre, nombre_hablado, direccion, como_llegar, extras_lista, turnos, dias_cerrados, grupo_max, antelacion_min_minutos, telefono_aviso, email_aviso')
    .eq('id', localId)
    .maybeSingle()
  if (error) throw new Error('No se han podido leer los ajustes')
  if (!data) return null
  return {
    ...data,
    extras_lista: data.extras_lista ?? [],
    turnos: Array.isArray(data.turnos) ? (data.turnos as TurnoBase[]) : [],
    dias_cerrados: [...(data.dias_cerrados ?? [])].sort(),
  }
}
