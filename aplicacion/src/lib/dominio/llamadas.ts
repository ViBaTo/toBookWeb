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
