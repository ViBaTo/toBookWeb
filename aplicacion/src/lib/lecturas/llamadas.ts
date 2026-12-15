import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import type { Pendiente, Reserva } from '../dominio/tipos'
import { COLUMNAS_RESERVA } from './comun'

export type LlamadaEnLista = {
  call_id: string
  tipo: string | null
  desde: string | null
  inicio: string | null
  creado_en: string
  duracion_s: number | null
  acciones: string[]
  resumen: string | null
  nombre: string | null
}

export type LlamadaCompleta = LlamadaEnLista & {
  transcripcion: unknown
  audio_url: string | null
  motivo_fin: string | null
  reservas: Reserva[]
  pendientes: Pendiente[]
}

const COLUMNAS = 'call_id, tipo, desde, inicio, creado_en, duracion_s, acciones, resumen'

/** Las últimas llamadas del local (la más nueva primero), con el nombre de quien llamó si dejó reserva. */
export async function leerLlamadas(localId: string, limite = 150): Promise<LlamadaEnLista[]> {
  const s = await crearClienteServidor()
  const { data, error } = await s.from('tobook_llamadas').select(COLUMNAS).eq('local_id', localId).order('creado_en', { ascending: false }).limit(limite)
  if (error) throw new Error('No se han podido leer las llamadas')
  const llamadas = (data ?? []) as Omit<LlamadaEnLista, 'nombre'>[]
  const ids = llamadas.map((l) => l.call_id)
  const nombres = new Map<string, string>()
  if (ids.length > 0) {
    const [res, pen] = await Promise.all([
      s.from('tobook_reservas').select('call_id, nombre').eq('local_id', localId).in('call_id', ids),
      s.from('tobook_pendientes').select('call_id, nombre').eq('local_id', localId).in('call_id', ids),
    ])
    for (const f of [...(res.data ?? []), ...(pen.data ?? [])] as { call_id: string | null; nombre: string | null }[]) {
      if (f.call_id && f.nombre && !nombres.has(f.call_id)) nombres.set(f.call_id, f.nombre)
    }
  }
  return llamadas.map((l) => ({ ...l, acciones: l.acciones ?? [], nombre: nombres.get(l.call_id) ?? null }))
}

/** Una llamada entera: conversación, grabación y lo que salió de ella (reservas y pendientes). */
export async function leerLlamada(localId: string, callId: string): Promise<LlamadaCompleta | null> {
  const s = await crearClienteServidor()
  const [ll, res, pen] = await Promise.all([
    s.from('tobook_llamadas').select(`${COLUMNAS}, transcripcion, audio_url, motivo_fin`).eq('local_id', localId).eq('call_id', callId).maybeSingle(),
    s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('call_id', callId).order('creado_en'),
    s.from('tobook_pendientes').select('id, tipo, nombre, telefono, texto, call_id, atendido_en, creado_en').eq('local_id', localId).eq('call_id', callId),
  ])
  if (ll.error) throw new Error('No se ha podido leer la llamada')
  if (!ll.data) return null
  const reservas = (res.data ?? []) as Reserva[]
  const pendientes = (pen.data ?? []) as Pendiente[]
  const fila = ll.data as Omit<LlamadaCompleta, 'nombre' | 'reservas' | 'pendientes'>
  return { ...fila, acciones: fila.acciones ?? [], nombre: reservas[0]?.nombre ?? pendientes[0]?.nombre ?? null, reservas, pendientes }
}
