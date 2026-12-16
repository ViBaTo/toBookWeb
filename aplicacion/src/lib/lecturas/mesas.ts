import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import type { Local } from '../dominio/tipos'
import type { Mesa, ReservaConMesa, Zona } from '../dominio/mesas'
import { aLocal, COLUMNAS_LOCAL, COLUMNAS_RESERVA, leerTodo } from './comun'

export type DatosMesas = { local: Local; zonas: Zona[]; mesas: Mesa[]; reservas: ReservaConMesa[] }

/** El plano activo del local y las reservas confirmadas de ese día con su mesa (con la sesión del usuario). */
export async function leerMesas(localId: string, fecha: string): Promise<DatosMesas | null> {
  const s = await crearClienteServidor()
  const [loc, zonas, mesas, reservas] = await Promise.all([
    s.from('tobook_locales').select(COLUMNAS_LOCAL).eq('id', localId).maybeSingle(),
    s.from('tobook_zonas').select('id, nombre, orden').eq('local_id', localId).eq('activa', true).order('orden'),
    s.from('tobook_mesas').select('id, zona_id, nombre, plazas, x, y, forma, orden').eq('local_id', localId).eq('activa', true).order('orden'),
    leerTodo((a, b) =>
      s
        .from('tobook_reservas')
        .select(`${COLUMNAS_RESERVA}, mesa_id, mesa_a_mano`)
        .eq('local_id', localId)
        .eq('fecha', fecha)
        .eq('estado', 'confirmada')
        .order('hora')
        .order('creado_en')
        .range(a, b),
    ),
  ])
  if (loc.error || zonas.error || mesas.error) throw new Error('No se ha podido leer el plano')
  if (!loc.data) return null
  return {
    local: aLocal(loc.data),
    zonas: (zonas.data ?? []) as Zona[],
    mesas: (mesas.data ?? []) as Mesa[],
    reservas: reservas as unknown as ReservaConMesa[],
  }
}
