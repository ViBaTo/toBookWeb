'use server'
import { revalidatePath } from 'next/cache'
import { llamarServidor } from '@/lib/servidor-voz'
import { sesionActual } from '@/lib/sesion'
import { planoParaGuardar, problemaDelPlano, type ZonaBorrador } from '@/lib/dominio/mesas'
import { deTransporte, type Resultado } from './resultado'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type RespuestaMesa = { ok?: boolean; motivo?: string; plazas?: number; ocupada_por?: { hora: string } }
type RespuestaPlano = { ok?: boolean; motivo?: string; nombre?: string; mesas?: number; sin_mesa?: number }

/** Pasa una reserva a otra mesa (mesaId null = sin mesa). Con forzar, aunque sea pequeña u ocupada. */
export async function ponerMesa(reservaId: string, mesaId: string | null, forzar = false): Promise<Resultado> {
  if (!UUID.test(reservaId) || (mesaId !== null && !UUID.test(mesaId))) return { ok: false, texto: 'Esa mesa no vale.' }
  const r = await llamarServidor<RespuestaMesa>('/panel/mesa', { reserva_id: reservaId, mesa_id: mesaId, forzar })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se ha podido cambiar la mesa.' }
  const d = r.datos
  revalidatePath('/mesas')
  if (d.ok) return { ok: true }
  switch (d.motivo) {
    case 'mesa_pequena':
      return { ok: false, motivo: d.motivo, texto: `En esa mesa caben ${d.plazas ?? 'menos'} personas.` }
    case 'mesa_ocupada':
      return { ok: false, motivo: d.motivo, texto: d.ocupada_por ? `Esa mesa ya tiene una reserva a las ${d.ocupada_por.hora}.` : 'Esa mesa ya está ocupada.' }
    case 'mesa_no_existe':
      return { ok: false, motivo: d.motivo, texto: 'Esa mesa ya no está en el plano.', releer: true }
    case 'no_encontrada':
      return { ok: false, motivo: d.motivo, texto: 'Esta reserva ya no está confirmada.', releer: true }
    default:
      return { ok: false, texto: 'No se ha podido cambiar la mesa.' }
  }
}

/** Guarda el plano entero del local activo. Solo el dueño. */
export async function guardarPlano(zonas: ZonaBorrador[]): Promise<Resultado<{ sinMesa: number }>> {
  const sesion = await sesionActual()
  if (!sesion) return { ok: false, texto: 'Tu sesión ha caducado. Vuelve a entrar.' }
  if (sesion.papel !== 'dueno') return { ok: false, texto: 'Solo el dueño puede cambiar el plano.' }
  const problema = problemaDelPlano(zonas)
  if (problema) return { ok: false, texto: problema }
  const r = await llamarServidor<RespuestaPlano>('/panel/plano', { plano: planoParaGuardar(zonas) })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se ha podido guardar el plano.' }
  const d = r.datos
  revalidatePath('/mesas')
  if (d.ok) return { ok: true, sinMesa: d.sin_mesa ?? 0 }
  if (d.motivo === 'nombre_repetido') return { ok: false, texto: d.nombre ? `Hay dos con el nombre «${d.nombre}».` : 'Hay dos nombres repetidos.' }
  if (d.motivo === 'no_encontrada') return { ok: false, texto: 'Alguien ha cambiado el plano a la vez. Vuelve a abrirlo.', releer: true }
  if (d.motivo === 'datos_invalidos') return { ok: false, texto: 'Revisa los nombres y las plazas.' }
  return { ok: false, texto: 'No se ha podido guardar el plano.' }
}
