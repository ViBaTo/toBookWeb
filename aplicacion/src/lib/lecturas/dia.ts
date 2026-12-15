import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import type { Bloqueo, Local, Pendiente, Reserva } from '../dominio/tipos'
import { aLocal, COLUMNAS_LOCAL, COLUMNAS_RESERVA, leerTodo, sustitutasDe } from './comun'

export type DatosDia = { local: Local; reservas: Reserva[]; bloqueos: Bloqueo[]; pendientes: Pendiente[] }

/** Un día de un local, con la sesión del usuario (las políticas por fila deciden qué ve). */
export async function leerDia(localId: string, fecha: string): Promise<DatosDia | null> {
  const s = await crearClienteServidor()
  const [loc, reservas, bloq, pend] = await Promise.all([
    s.from('tobook_locales').select(COLUMNAS_LOCAL).eq('id', localId).maybeSingle(),
    leerTodo((a, b) => s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('fecha', fecha).order('hora').order('creado_en').range(a, b)),
    s.from('tobook_bloqueos').select('fecha, desde, hasta').eq('local_id', localId).eq('fecha', fecha),
    s.from('tobook_pendientes').select('id, tipo, nombre, telefono, texto, call_id, atendido_en, creado_en').eq('local_id', localId).is('atendido_en', null).order('creado_en', { ascending: false }),
  ])
  if (loc.error || bloq.error || pend.error) throw new Error('No se ha podido leer el día')
  if (!loc.data) return null
  // Las que se pasaron a otro día no son canceladas de este: se trae su sustituta (de otra fecha) para saberlo.
  const delDia = reservas as Reserva[]
  const ya = new Set(delDia.map((r) => r.id))
  const otras = (await sustitutasDe(s, delDia)).filter((r) => !ya.has(r.id))
  return { local: aLocal(loc.data), reservas: [...delDia, ...otras], bloqueos: bloq.data ?? [], pendientes: (pend.data ?? []) as Pendiente[] }
}

/** Varios días seguidos de un local (para la vista de semana): local, reservas y bloqueos de [desde, hasta]. */
export async function leerDias(localId: string, desde: string, hasta: string): Promise<Omit<DatosDia, 'pendientes'> | null> {
  const s = await crearClienteServidor()
  const [loc, reservas, bloq] = await Promise.all([
    s.from('tobook_locales').select(COLUMNAS_LOCAL).eq('id', localId).maybeSingle(),
    leerTodo((a, b) => s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).gte('fecha', desde).lte('fecha', hasta).order('fecha').order('hora').range(a, b)),
    s.from('tobook_bloqueos').select('fecha, desde, hasta').eq('local_id', localId).gte('fecha', desde).lte('fecha', hasta),
  ])
  if (loc.error || bloq.error) throw new Error('No se han podido leer los días')
  if (!loc.data) return null
  return { local: aLocal(loc.data), reservas: reservas as Reserva[], bloqueos: bloq.data ?? [] }
}

/** Las últimas reservas que han entrado (de cualquier día), la más nueva primero: «Acaba de entrar». */
export async function leerRecientes(localId: string, desde: string, cuantas = 6): Promise<Reserva[]> {
  const s = await crearClienteServidor()
  const { data, error } = await s
    .from('tobook_reservas')
    .select(COLUMNAS_RESERVA)
    .eq('local_id', localId)
    .gte('creado_en', desde)
    .order('creado_en', { ascending: false })
    .limit(cuantas)
  if (error) return []
  return (data ?? []) as Reserva[]
}

/** Pendientes sin atender (el número rojo de la barra). */
export async function contarPendientes(localId: string): Promise<number> {
  const s = await crearClienteServidor()
  const { count, error } = await s.from('tobook_pendientes').select('id', { count: 'exact', head: true }).eq('local_id', localId).is('atendido_en', null)
  if (error) return 0
  return count ?? 0
}

/** Una reserva del local activo y su cadena de cambios (para la ficha). */
export async function leerReserva(localId: string, id: string): Promise<{ local: Local; reserva: Reserva; cadena: Reserva[] } | null> {
  const s = await crearClienteServidor()
  const [loc, r] = await Promise.all([
    s.from('tobook_locales').select(COLUMNAS_LOCAL).eq('id', localId).maybeSingle(),
    s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('id', id).maybeSingle(),
  ])
  if (loc.error || r.error) throw new Error('No se ha podido leer la reserva')
  if (!loc.data || !r.data) return null
  // La cadena de cambios: hacia atrás por sustituye_a y hacia delante por quien la sustituye.
  const cadena: Reserva[] = [r.data as Reserva]
  let atras = (r.data as Reserva).sustituye_a
  for (let i = 0; atras && i < 20; i++) {
    const p = await s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('id', atras).maybeSingle()
    if (!p.data) break
    cadena.push(p.data as Reserva)
    atras = (p.data as Reserva).sustituye_a
  }
  let delante: string | null = r.data.id
  for (let i = 0; delante && i < 20; i++) {
    const n: { data: Reserva | null } = (await s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('sustituye_a', delante).maybeSingle()) as { data: Reserva | null }
    if (!n.data) break
    cadena.push(n.data)
    delante = n.data.id
  }
  return { local: aLocal(loc.data), reserva: r.data as Reserva, cadena }
}

export async function buscarReservas(localId: string, texto: string): Promise<Reserva[]> {
  const s = await crearClienteServidor()
  const { data, error } = await s.rpc('tobook_buscar_reservas', { p_local: localId, p_texto: texto, p_limite: 50 })
  if (error) throw new Error('No se ha podido buscar')
  return (data ?? []) as Reserva[]
}
