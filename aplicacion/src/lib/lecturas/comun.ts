import 'server-only'
import type { Bloqueo, Llamada, Local, Pendiente, Reserva, TurnoBase } from '../dominio/tipos'

export const COLUMNAS_RESERVA = 'id, local_id, fecha, hora, comensales, nombre, telefono, notas, estado, origen, no_presentado, call_id, sustituye_a, creado_en, cancelada_en, recordatorio_estado, respuesta_cliente, respuesta_en'
export const COLUMNAS_LOCAL = 'id, nombre, estado, activo, turnos, dias_cerrados, grupo_max, antelacion_min_minutos'

/** Lee todas las filas, de 1000 en 1000 (PostgREST corta en 1000). */
export async function leerTodo<T>(pagina: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const TAM = 1000
  const todo: T[] = []
  for (let i = 0; ; i += TAM) {
    const { data, error } = await pagina(i, i + TAM - 1)
    if (error) throw new Error('No se ha podido leer la base')
    todo.push(...(data ?? []))
    if (!data || data.length < TAM) return todo
  }
}

type FilaLocal = { id: string; nombre: string; estado: string; activo: boolean; turnos: unknown; dias_cerrados: string[]; grupo_max: number; antelacion_min_minutos: number }

export function aLocal(f: FilaLocal): Local {
  return { ...f, turnos: Array.isArray(f.turnos) ? (f.turnos as TurnoBase[]) : [], dias_cerrados: f.dias_cerrados ?? [] }
}

export const aReserva = (f: Reserva): Reserva => f
export const aBloqueo = (f: Bloqueo): Bloqueo => f
export const aPendiente = (f: Pendiente): Pendiente => f
export const aLlamada = (f: Llamada): Llamada => ({ ...f, acciones: f.acciones ?? [] })

type ClienteLectura = Awaited<ReturnType<typeof import('../supabase/servidor').crearClienteServidor>>

/**
 * Las filas que sustituyen a estas canceladas (un cambio de día deja la vieja en su fecha y la nueva en otra).
 * Sin ellas, la fila vieja se vería como «Cancelada» en su día. Se piden por tandas para no alargar la dirección.
 */
export async function sustitutasDe<T extends { id: string; estado: string }>(s: ClienteLectura, filas: T[]): Promise<T[]> {
  const ids = filas.filter((r) => r.estado === 'cancelada').map((r) => r.id)
  const r: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const tanda = ids.slice(i, i + 100)
    const parte = await leerTodo((a, b) => s.from('tobook_reservas').select(COLUMNAS_RESERVA).in('sustituye_a', tanda).order('id').range(a, b))
    r.push(...(parte as unknown as T[]))
  }
  return r
}
