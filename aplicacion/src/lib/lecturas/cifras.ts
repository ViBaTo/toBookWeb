import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import { hoyEnMadrid, instanteMadrid, sumarDias } from '../dominio/fechas'
import type { Bloqueo, Llamada, Local, Reserva } from '../dominio/tipos'
import { aLlamada, aLocal, COLUMNAS_LOCAL, COLUMNAS_RESERVA, leerTodo, sustitutasDe } from './comun'

export const DIAS_ATRAS = 7
export const DIAS_ADELANTE = 7

export type DatosCifras = {
  hoy: string
  locales: Local[]
  /** Reservas de hoy-7 a hoy+7, más las apuntadas hoy para cualquier día. */
  reservas: Reserva[]
  bloqueos: (Bloqueo & { local_id: string })[]
  llamadas: Llamada[]
  pendientes: Record<string, number>
}

/** Lo que hace falta para las cifras de uno o varios locales (todos los suyos si son varios). */
export async function leerCifras(localIds: string[], ahora: Date): Promise<DatosCifras> {
  const s = await crearClienteServidor()
  const hoy = hoyEnMadrid(ahora)
  const desde = sumarDias(hoy, -DIAS_ATRAS)
  const hasta = sumarDias(hoy, DIAS_ADELANTE)
  const inicioDesde = new Date(instanteMadrid(desde, '00:00')).toISOString()
  const inicioHoy = new Date(instanteMadrid(hoy, '00:00')).toISOString()

  const [loc, enRango, apuntadasHoy, bloq, llam, pend] = await Promise.all([
    s.from('tobook_locales').select(COLUMNAS_LOCAL).in('id', localIds).order('nombre'),
    leerTodo((a, b) => s.from('tobook_reservas').select(COLUMNAS_RESERVA).in('local_id', localIds).gte('fecha', desde).lte('fecha', hasta).order('id').range(a, b)),
    leerTodo((a, b) => s.from('tobook_reservas').select(COLUMNAS_RESERVA).in('local_id', localIds).gte('creado_en', inicioHoy).order('id').range(a, b)),
    s.from('tobook_bloqueos').select('local_id, fecha, desde, hasta').in('local_id', localIds).gte('fecha', desde).lte('fecha', hasta),
    leerTodo((a, b) =>
      s.from('tobook_llamadas').select('call_id, local_id, tipo, inicio, creado_en, duracion_s, acciones').in('local_id', localIds).gte('creado_en', inicioDesde).order('call_id').range(a, b),
    ),
    leerTodo((a, b) => s.from('tobook_pendientes').select('local_id').in('local_id', localIds).is('atendido_en', null).order('id').range(a, b)),
  ])
  if (loc.error || bloq.error) throw new Error('No se han podido leer las cifras')

  const porId = new Map<string, Reserva>()
  for (const r of [...(enRango as Reserva[]), ...(apuntadasHoy as Reserva[])]) porId.set(r.id, r)
  // Las pasadas a un día fuera de la ventana: su sustituta dice que no son canceladas.
  const sustituidas = new Set([...porId.values()].map((r) => r.sustituye_a).filter(Boolean))
  const sinSustituta = [...porId.values()].filter((r) => r.estado === 'cancelada' && !sustituidas.has(r.id))
  for (const r of await sustitutasDe(s, sinSustituta)) if (!porId.has(r.id)) porId.set(r.id, r)
  const pendientes: Record<string, number> = {}
  for (const p of pend as { local_id: string }[]) pendientes[p.local_id] = (pendientes[p.local_id] ?? 0) + 1

  return {
    hoy,
    locales: (loc.data ?? []).map(aLocal),
    reservas: [...porId.values()],
    bloqueos: (bloq.data ?? []) as (Bloqueo & { local_id: string })[],
    llamadas: (llam as Llamada[]).map(aLlamada),
    pendientes,
  }
}
