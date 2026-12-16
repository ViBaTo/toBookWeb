import 'server-only'
import { crearClienteServidor } from '../supabase/servidor'
import type { Contacto } from '../dominio/contactos'
import type { Reserva } from '../dominio/tipos'
import { COLUMNAS_RESERVA, leerTodo, sustitutasDe } from './comun'

const COLUMNAS = 'telefono, nombre, reservas, no_presentados, canceladas, llamadas, ultima_fecha, proxima_fecha, nota'

type Fila = { [K in keyof Contacto]: Contacto[K] | null }

const aContacto = (f: Fila): Contacto => ({
  telefono: f.telefono ?? '',
  nombre: f.nombre,
  reservas: f.reservas ?? 0,
  no_presentados: f.no_presentados ?? 0,
  canceladas: f.canceladas ?? 0,
  llamadas: f.llamadas ?? 0,
  ultima_fecha: f.ultima_fecha,
  proxima_fecha: f.proxima_fecha,
  nota: f.nota,
})

/** Todos los teléfonos que han reservado en el local (vista tobook_contactos, con la sesión). */
export async function leerContactos(localId: string): Promise<Contacto[]> {
  const s = await crearClienteServidor()
  const filas = await leerTodo((a, b) => s.from('tobook_contactos').select(COLUMNAS).eq('local_id', localId).order('telefono').range(a, b))
  return (filas as Fila[]).filter((f) => f.telefono).map(aContacto)
}

export type LlamadaDeContacto = { call_id: string; inicio: string | null; creado_en: string; duracion_s: number | null; acciones: string[]; resumen: string | null }
export type FichaContacto = { contacto: Contacto; reservas: Reserva[]; llamadas: LlamadaDeContacto[]; recortado: boolean }

/** Un contacto con sus reservas (la más nueva primero) y sus llamadas. null si no es de este local. */
export async function leerContacto(localId: string, telefono: string): Promise<FichaContacto | null> {
  const s = await crearClienteServidor()
  const [c, r, l] = await Promise.all([
    s.from('tobook_contactos').select(COLUMNAS).eq('local_id', localId).eq('telefono', telefono).maybeSingle(),
    s.from('tobook_reservas').select(COLUMNAS_RESERVA).eq('local_id', localId).eq('telefono', telefono).order('fecha', { ascending: false }).order('hora', { ascending: false }).limit(100),
    s.from('tobook_llamadas').select('call_id, inicio, creado_en, duracion_s, acciones, resumen').eq('local_id', localId).eq('telefono_norm', telefono).order('creado_en', { ascending: false }).limit(30),
  ])
  if (c.error || r.error || l.error) throw new Error('No se ha podido leer el contacto')
  if (!c.data) return null
  const reservas = (r.data ?? []) as unknown as Reserva[]
  const fuera = await sustitutasDe(s, reservas)
  const ya = new Set(reservas.map((x) => x.id))
  return {
    contacto: aContacto(c.data as Fila),
    reservas: [...reservas, ...fuera.filter((x) => !ya.has(x.id))],
    llamadas: ((l.data ?? []) as LlamadaDeContacto[]).map((x) => ({ ...x, acciones: x.acciones ?? [] })),
    // Se ha llegado al tope de alguna de las dos lecturas (las sustitutas que se añaden aparte no cuentan).
    recortado: reservas.length >= 100 || (l.data ?? []).length >= 30,
  }
}
