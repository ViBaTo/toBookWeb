import { hhmm, minutosHasta } from './fechas'
import { estadoVisible, idsSustituidos, type EstadoVisible } from './reservas'
import { enTurno, ocupacionDeTurno, turnosDelDia, type Ocupacion } from './turnos'
import type { Bloqueo, LocalReglas, Reserva } from './tipos'

export type FilaDia = { reserva: Reserva; estado: Exclude<EstadoVisible, 'cambiada'> }
export type GrupoTurno = { nombre: string; desde: string; hasta: string; ocupacion: Ocupacion | null; filas: FilaDia[] }

/** Las reservas de un día por turnos, sin las filas viejas de un cambio. Lo que cae fuera de turno va aparte. */
export function agruparDia(local: LocalReglas, fecha: string, reservas: Reserva[], bloqueos: Bloqueo[]): GrupoTurno[] {
  const sustituidos = idsSustituidos(reservas)
  const delDia = reservas
    .filter((r) => r.fecha === fecha)
    .sort((a, b) => hhmm(a.hora).localeCompare(hhmm(b.hora)) || (a.creado_en ?? '').localeCompare(b.creado_en ?? ''))
  const filas: FilaDia[] = []
  for (const r of delDia) {
    const e = estadoVisible(r, sustituidos)
    if (e !== 'cambiada') filas.push({ reserva: r, estado: e })
  }
  const turnos = turnosDelDia(local, fecha)
  const grupos: GrupoTurno[] = turnos.map((t) => ({
    nombre: t.nombre,
    desde: t.desde,
    hasta: t.hasta,
    ocupacion: ocupacionDeTurno(delDia, { ...t, fecha }, bloqueos),
    filas: filas.filter((f) => enTurno(f.reserva.hora, t)),
  }))
  const fuera = filas.filter((f) => !turnos.some((t) => enTurno(f.reserva.hora, t)))
  // Día cerrado con reservas de antes del cierre: no están «fuera de turno», es que hoy no hay turnos.
  if (fuera.length) grupos.push({ nombre: turnos.length ? 'Fuera de turno' : 'Apuntadas antes del cierre', desde: '', hasta: '', ocupacion: null, filas: fuera })
  return grupos
}

/** La siguiente reserva confirmada de hoy que aún no ha llegado. */
export function loProximo(reservas: Reserva[], fecha: string, ahora: Date): { reserva: Reserva; minutos: number } | null {
  const sustituidos = idsSustituidos(reservas)
  const candidatas = reservas
    .filter((r) => r.fecha === fecha && estadoVisible(r, sustituidos) === 'confirmada')
    .map((r) => ({ reserva: r, minutos: minutosHasta(ahora, fecha, hhmm(r.hora)) }))
    .filter((x) => x.minutos >= 0)
    .sort((a, b) => a.minutos - b.minutos)
  return candidatas[0] ?? null
}

/** Cuánto hace que pasó algo, para «Acaba de entrar»: «Ahora», «Hace 5 min», «Hace 2 h», «Ayer». */
export function haceCuanto(instante: string, ahora: Date): string {
  const min = Math.floor((ahora.getTime() - new Date(instante).getTime()) / 60000)
  if (min < 1) return 'Ahora'
  if (min < 60) return `Hace ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `Hace ${h} h`
  return h < 48 ? 'Ayer' : `Hace ${Math.floor(h / 24)} días`
}

/** Cuántas de las reservas vivas de un día cogió el agente (lo que toBook le ha quitado de encima al restaurante). */
export function delAgente(filas: { reserva: Reserva; estado: string }[]): number {
  return filas.filter((f) => f.reserva.origen === 'agente' && f.estado !== 'cancelada').length
}

export function enCuanto(minutos: number): string {
  if (minutos < 1) return 'Ahora'
  if (minutos < 60) return `En ${minutos} min`
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  return m === 0 ? `En ${h} h` : `En ${h} h ${m} min`
}
