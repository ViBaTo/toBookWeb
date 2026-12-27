import { diaSemana, hhmm } from './fechas'
import type { Bloqueo, LocalReglas, Reserva } from './tipos'

export type Turno = { desde: string; hasta: string; aforo: number; nombre: string }

export type Ocupacion = { ocupados: number; aforo: number; quedan: number; estado: 'libre' | 'casi_lleno' | 'lleno' | 'bloqueado' }

/** Turnos de ese día, en orden. Día cerrado o sin turnos -> []. */
export function turnosDelDia(local: LocalReglas, fecha: string): Turno[] {
  if ((local.dias_cerrados ?? []).includes(fecha)) return []
  const dow = diaSemana(fecha)
  const delDia = (Array.isArray(local.turnos) ? local.turnos : [])
    .filter((t) => t && Array.isArray(t.dias) && t.dias.includes(dow))
    .map((t) => ({ desde: hhmm(t.desde), hasta: hhmm(t.hasta), aforo: Number(t.aforo) }))
    .sort((a, b) => a.desde.localeCompare(b.desde))
  // «Comida» y «Cena» solo si hay una de cada; si no (tres turnos, dos comidas…), por su hora.
  const comidaOCena = (t: { desde: string }) => (t.desde < '17:00' ? 'Comida' : 'Cena')
  const porNombre = delDia.length <= 2 && new Set(delDia.map(comidaOCena)).size === delDia.length
  return delDia.map((t) => ({ ...t, nombre: porNombre ? comidaOCena(t) : `Turno de ${t.desde}` }))
}

/** Cada 15 minutos desde `desde` hasta la última anterior a `hasta`. */
export function horasDeTurno(turno: { desde: string; hasta: string }): string[] {
  const aMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))
  const r: string[] = []
  for (let m = aMin(turno.desde); m < aMin(turno.hasta); m += 15) {
    r.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`)
  }
  return r
}

export function enTurno(hora: string, turno: { desde: string; hasta: string }): boolean {
  const h = hhmm(hora)
  return h >= turno.desde && h < turno.hasta
}

export function turnoBloqueado(bloqueos: Bloqueo[], fecha: string, turno: { desde: string; hasta: string }): boolean {
  return bloqueos.some((b) => b.fecha === fecha && hhmm(b.desde) < turno.hasta && hhmm(b.hasta) > turno.desde)
}

/** Cuentan las confirmadas (también las de «no se presentó»); no las canceladas ni las sin confirmar. */
export function ocupacionDeTurno(reservas: Reserva[], turno: Turno & { fecha?: string }, bloqueos: Bloqueo[] = []): Ocupacion {
  let ocupados = 0
  for (const r of reservas) {
    if (r.estado !== 'confirmada') continue
    if (turno.fecha && r.fecha !== turno.fecha) continue
    if (enTurno(r.hora, turno)) ocupados += r.comensales
  }
  const aforo = turno.aforo
  const quedan = Math.max(0, aforo - ocupados)
  const fecha = turno.fecha ?? reservas[0]?.fecha
  let estado: Ocupacion['estado'] = 'libre'
  if (fecha && turnoBloqueado(bloqueos, fecha, turno)) estado = 'bloqueado'
  else if (ocupados >= aforo) estado = 'lleno'
  else if (ocupados / aforo > 0.9) estado = 'casi_lleno'
  return { ocupados, aforo, quedan, estado }
}

export function etiquetaDeHora(ocupacion: { ocupados: number; aforo: number }, comensales: number): 'llena' | 'casi llena' | null {
  const total = ocupacion.ocupados + comensales
  if (total > ocupacion.aforo) return 'llena'
  if (ocupacion.aforo - total <= 3) return 'casi llena'
  return null
}
