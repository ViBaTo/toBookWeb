'use server'
import { revalidatePath } from 'next/cache'
import { llamarServidor } from '@/lib/servidor-voz'
import { deTransporte, type Resultado } from './resultado'

/** Guarda (o borra, con texto vacío) la nota de un cliente: la ven todos en cada reserva suya. */
export async function guardarNotaContacto(telefono: string, nota: string): Promise<Resultado> {
  const limpia = nota.trim()
  if (limpia.length > 500) return { ok: false, texto: 'La nota no puede pasar de 500 letras.' }
  const r = await llamarServidor<{ ok?: boolean; motivo?: string }>('/panel/contacto-nota', { telefono, nota: limpia === '' ? null : limpia })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se ha podido guardar la nota.' }
  if (r.datos.ok) {
    revalidatePath('/contactos', 'layout')
    return { ok: true }
  }
  if (r.datos.motivo === 'telefono_no_valido') return { ok: false, texto: 'Ese teléfono no vale.' }
  return { ok: false, texto: 'No se ha podido guardar la nota.' }
}
