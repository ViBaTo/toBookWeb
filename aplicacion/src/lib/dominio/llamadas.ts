const PREFERENCIA: Array<[string, string]> = [
  ['sin_confirmar', 'Reserva sin confirmar'],
  ['reserva', 'Reserva hecha'],
  ['cambio', 'Reserva cambiada'],
  ['cancelacion', 'Reserva cancelada'],
  ['recado', 'Recado'],
]

export function resultadoDeLlamada(acciones: string[]): string {
  for (const [accion, texto] of PREFERENCIA) if (acciones.includes(accion)) return texto
  return 'Sin reserva'
}

export function duracion(segundos: number | null): string {
  if (segundos === null || segundos === undefined) return 'En curso'
  const m = Math.floor(segundos / 60)
  const s = segundos % 60
  if (m === 0) return `${s} s`
  return s === 0 ? `${m} min` : `${m} min ${s} s`
}

/** Para filtrar la lista: qué hizo el agente en la llamada, en una sola palabra. */
export type QueHizo = 'reserva' | 'cambio' | 'cancelacion' | 'recado' | 'nada'
export const FILTROS: Array<{ valor: QueHizo | 'todas'; texto: string }> = [
  { valor: 'todas', texto: 'Todas' },
  { valor: 'reserva', texto: 'Reservas' },
  { valor: 'cambio', texto: 'Cambios' },
  { valor: 'cancelacion', texto: 'Cancelaciones' },
  { valor: 'recado', texto: 'Recados' },
  { valor: 'nada', texto: 'Sin reserva' },
]

export function queHizo(acciones: string[]): QueHizo {
  if (acciones.includes('reserva') || acciones.includes('sin_confirmar')) return 'reserva'
  if (acciones.includes('cambio')) return 'cambio'
  if (acciones.includes('cancelacion')) return 'cancelacion'
  if (acciones.includes('recado')) return 'recado'
  return 'nada'
}

/** «+34600000021» -> «600 00 00 21»; lo que no sea un móvil o fijo español se deja como viene. */
export function telefonoVisible(t: string | null): string {
  if (!t) return 'Número oculto'
  const n = t.replace(/[^\d+]/g, '')
  const es = n.startsWith('+34') ? n.slice(3) : n.startsWith('0034') ? n.slice(4) : n
  if (/^\d{9}$/.test(es)) return `${es.slice(0, 3)} ${es.slice(3, 5)} ${es.slice(5, 7)} ${es.slice(7)}`
  return t
}

/** Quién llamó, para la lista: el nombre si lo dejó, si no el número; la llamada de prueba desde la web, aparte. */
export function quienLlamo(l: { tipo: string | null; desde: string | null; nombre: string | null }): string {
  if (l.nombre) return l.nombre
  if (l.tipo === 'web_call') return 'Prueba desde la web'
  return telefonoVisible(l.desde)
}

export type Turno = { quien: 'Agente' | 'Cliente'; texto: string; segundo: number | null }

/**
 * La conversación tal como la guarda el servidor de voz (lista de { role, content, words }).
 * Lo que no se entienda se ignora: una transcripción rara no rompe la ficha.
 */
export function conversacion(transcripcion: unknown): Turno[] {
  if (!Array.isArray(transcripcion)) return []
  const turnos: Turno[] = []
  for (const t of transcripcion) {
    if (!t || typeof t !== 'object') continue
    const { role, content, words } = t as { role?: unknown; content?: unknown; words?: unknown }
    if (typeof content !== 'string' || !content.trim()) continue
    if (role !== 'agent' && role !== 'user') continue
    const primera = Array.isArray(words) ? (words[0] as { start?: unknown } | undefined) : undefined
    const segundo = typeof primera?.start === 'number' && primera.start >= 0 ? primera.start : null
    turnos.push({ quien: role === 'agent' ? 'Agente' : 'Cliente', texto: content.trim(), segundo })
  }
  return turnos
}

/** 92 -> «1:32». */
export function minutero(segundos: number): string {
  const s = Math.max(0, Math.floor(segundos))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
