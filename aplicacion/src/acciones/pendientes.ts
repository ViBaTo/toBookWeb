'use server'
import { revalidatePath } from 'next/cache'
import { llamarServidor } from '@/lib/servidor-voz'
import { deTransporte, type Resultado } from './resultado'

export async function marcarPendiente(pendienteId: string, valor: boolean): Promise<Resultado> {
  if (typeof pendienteId !== 'string' || typeof valor !== 'boolean') return { ok: false, texto: 'No se ha podido guardar. Inténtalo otra vez.' }
  const r = await llamarServidor<{ ok: boolean; motivo?: string }>('/panel/pendiente-atendido', { pendiente_id: pendienteId, valor })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo === 'ok' && r.datos.ok === true) {
    revalidatePath('/', 'layout')
    return { ok: true }
  }
  return { ok: false, texto: 'No se ha podido guardar. Inténtalo otra vez.', releer: true }
}
