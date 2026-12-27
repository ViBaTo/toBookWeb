// Fechas y horas en hora de Madrid, con Intl y sin librerías.
// Una fecha es 'YYYY-MM-DD' y una hora 'HH:MM'.

const ZONA = 'Europe/Madrid'

const partesMadrid = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function partes(d: Date): Record<string, number> {
  const r: Record<string, number> = {}
  for (const p of partesMadrid.formatToParts(d)) {
    if (p.type !== 'literal') r[p.type] = Number(p.value)
  }
  return r
}

const dos = (n: number) => String(n).padStart(2, '0')

export function hoyEnMadrid(ahora: Date): string {
  const p = partes(ahora)
  return `${p.year}-${dos(p.month)}-${dos(p.day)}`
}

export function horaEnMadrid(ahora: Date): string {
  const p = partes(ahora)
  return `${dos(p.hour)}:${dos(p.minute)}`
}

/** Diferencia (ms) entre la hora de Madrid y la UTC en ese instante. */
function desfase(instante: number): number {
  const p = partes(new Date(instante))
  const comoUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return comoUtc - Math.floor(instante / 1000) * 1000
}

/** Instante (ms) de una fecha y hora de Madrid. */
export function instanteMadrid(fecha: string, hora: string): number {
  const [y, m, d] = fecha.split('-').map(Number)
  const [hh, mm] = hora.split(':').map(Number)
  const local = Date.UTC(y, m - 1, d, hh, mm)
  let t = local - desfase(local)
  t = local - desfase(t)
  return t
}

export function minutosHasta(ahora: Date, fecha: string, hora: string): number {
  return Math.round((instanteMadrid(fecha, hora) - ahora.getTime()) / 60000)
}

export function esFecha(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100
}

export function sumarDias(fecha: string, n: number): string {
  const [y, m, d] = fecha.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return `${dt.getUTCFullYear()}-${dos(dt.getUTCMonth() + 1)}-${dos(dt.getUTCDate())}`
}

/** 1 = lunes … 7 = domingo, como `dias` de los turnos. */
export function diaSemana(fecha: string): number {
  const [y, m, d] = fecha.split('-').map(Number)
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return w === 0 ? 7 : w
}

/** Lunes de la semana de esa fecha. */
export function lunesDe(fecha: string): string {
  return sumarDias(fecha, 1 - diaSemana(fecha))
}

const DIAS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const DIAS_CORTOS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** «Sábado, 12 de diciembre» / «sáb 12 dic». */
export function formatearDia(fecha: string, forma: 'largo' | 'corto'): string {
  const [, m, d] = fecha.split('-').map(Number)
  const w = diaSemana(fecha) - 1
  if (forma === 'largo') return `${mayuscula(DIAS[w])}, ${d} de ${MESES[m - 1]}`
  return `${DIAS_CORTOS[w]} ${d} ${MESES_CORTOS[m - 1]}`
}

export function diaCorto(fecha: string): { semana: string; numero: number } {
  return { semana: DIAS_CORTOS[diaSemana(fecha) - 1], numero: Number(fecha.slice(8, 10)) }
}

/** «Hoy», «Mañana», «Ayer» o «sáb 12 dic». */
export function diaRelativo(fecha: string, hoy: string): string {
  if (fecha === hoy) return 'Hoy'
  if (fecha === sumarDias(hoy, 1)) return 'Mañana'
  if (fecha === sumarDias(hoy, -1)) return 'Ayer'
  return formatearDia(fecha, 'corto')
}

/** 'HH:MM:SS' o 'HH:MM' -> 'HH:MM'. */
export function hhmm(hora: string): string {
  return hora.slice(0, 5)
}
