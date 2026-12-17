import type { Reserva } from './tipos'

export type EstadoVisible = 'confirmada' | 'sin_confirmar' | 'cancelada' | 'no_presentado' | 'cambiada'

/** Ids de las reservas que otra sustituye (cambio de día, hora o personas). */
export function idsSustituidos(reservas: Reserva[]): Set<string> {
  const s = new Set<string>()
  for (const r of reservas) if (r.sustituye_a) s.add(r.sustituye_a)
  return s
}

export function estadoVisible(reserva: Reserva, sustituidos: Set<string>): EstadoVisible {
  if (reserva.estado === 'cancelada') return sustituidos.has(reserva.id) ? 'cambiada' : 'cancelada'
  if (reserva.estado === 'sin_confirmar') return 'sin_confirmar'
  if (reserva.no_presentado) return 'no_presentado'
  return 'confirmada'
}

/** Sigue `sustituye_a` hacia delante hasta la fila que nadie sustituye. */
export function reservaViva(reservas: Reserva[], id: string): Reserva | undefined {
  const porId = new Map(reservas.map((r) => [r.id, r]))
  const sucesora = new Map<string, Reserva>()
  for (const r of reservas) if (r.sustituye_a) sucesora.set(r.sustituye_a, r)
  let actual = porId.get(id)
  const vistos = new Set<string>()
  while (actual && sucesora.has(actual.id) && !vistos.has(actual.id)) {
    vistos.add(actual.id)
    actual = sucesora.get(actual.id)
  }
  return actual
}

/** Sigue `sustituye_a` hacia atrás hasta el primer `call_id` que no es del panel. */
export function llamadaDeReserva(reservas: Reserva[], id: string): string | null {
  const porId = new Map(reservas.map((r) => [r.id, r]))
  let actual = porId.get(id)
  const vistos = new Set<string>()
  while (actual && !vistos.has(actual.id)) {
    vistos.add(actual.id)
    if (actual.call_id && !actual.call_id.startsWith('panel:')) return actual.call_id
    actual = actual.sustituye_a ? porId.get(actual.sustituye_a) : undefined
  }
  return null
}

/**
 * Qué pasó con el recordatorio por WhatsApp, para enseñarlo junto a la reserva.
 * Lo que contestó el cliente manda; si aún no ha contestado, «Recordatorio enviado».
 */
export function avisoWhatsapp(r: Reserva): { texto: string; tono: 'ok' | 'wait' | 'bad' | 'info' } | null {
  if (r.respuesta_cliente === 'voy') return { texto: 'Confirmó por WhatsApp', tono: 'ok' }
  if (r.respuesta_cliente === 'cambiar') return { texto: 'Quiere cambiarla (WhatsApp)', tono: 'wait' }
  // Solo si sigue cancelada: si el restaurante la reactivó, ya no es verdad.
  if (r.respuesta_cliente === 'no_voy') return r.estado === 'cancelada' ? { texto: 'Canceló por WhatsApp', tono: 'bad' } : null
  if (r.recordatorio_estado === 'enviado' && r.estado === 'confirmada') return { texto: 'Recordatorio enviado, sin respuesta', tono: 'info' }
  return null
}

export function origenVisible(origen: string): string {
  if (origen === 'personal') return 'Personal'
  if (origen === 'enlace') return 'Cliente'
  return 'Agente'
}
