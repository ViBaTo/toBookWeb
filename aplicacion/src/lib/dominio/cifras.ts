// Cifras de gestión ligadas a reservas (lo que pidió el dueño de un grupo: «cuánto he reservado hoy»,
// ocupación, personas). Todo sale de reservas, turnos y llamadas: toBook no sabe de caja ni de tickets.
// Funciones puras: reciben los datos y la fecha; las pantallas no calculan nada por su cuenta.

import { hoyEnMadrid, sumarDias } from './fechas'
import { idsSustituidos } from './reservas'
import { enTurno, ocupacionDeTurno, turnosDelDia, type Ocupacion } from './turnos'
import type { Bloqueo, Llamada, Local, LocalReglas, Reserva } from './tipos'

export type TurnoConOcupacion = Ocupacion & { nombre: string; desde: string; hasta: string }

export type CifrasDia = {
  fecha: string
  cerrado: boolean
  /** Reservas confirmadas (también las de «no se presentó»). */
  reservas: number
  /** Personas de esas reservas. */
  personas: number
  /** Suma del aforo de los turnos del día. */
  aforo: number
  /** personas / aforo, de 0 a 1 (puede pasar de 1 si se guardó por encima del aforo). */
  ocupacion: number
  sinConfirmar: number
  canceladas: number
  noVinieron: number
  personasNoVinieron: number
  delAgente: number
  personasDelAgente: number
  turnos: TurnoConOcupacion[]
}

/** Cifras de un día de un local. `reservas` puede traer otros días: se filtran. */
export function cifrasDelDia(local: LocalReglas, fecha: string, reservas: Reserva[], bloqueos: Bloqueo[] = []): CifrasDia {
  const sustituidos = idsSustituidos(reservas)
  const delDia = reservas.filter((r) => r.fecha === fecha)
  const turnos = turnosDelDia(local, fecha)
  const c: CifrasDia = {
    fecha,
    cerrado: turnos.length === 0,
    reservas: 0,
    personas: 0,
    aforo: turnos.reduce((s, t) => s + t.aforo, 0),
    ocupacion: 0,
    sinConfirmar: 0,
    canceladas: 0,
    noVinieron: 0,
    personasNoVinieron: 0,
    delAgente: 0,
    personasDelAgente: 0,
    turnos: turnos.map((t) => ({ ...t, ...ocupacionDeTurno(delDia, { ...t, fecha }, bloqueos) })),
  }
  for (const r of delDia) {
    if (r.estado === 'sin_confirmar') c.sinConfirmar++
    else if (r.estado === 'cancelada') {
      if (!sustituidos.has(r.id)) c.canceladas++
    } else if (r.estado === 'confirmada') {
      c.reservas++
      c.personas += r.comensales
      if (r.no_presentado) {
        c.noVinieron++
        c.personasNoVinieron += r.comensales
      }
      if (r.origen === 'agente') {
        c.delAgente++
        c.personasDelAgente += r.comensales
      }
    }
  }
  // Las personas que cuentan para la ocupación son las que caen dentro de un turno (igual que el aforo).
  const dentro = turnos.length
    ? delDia.filter((r) => r.estado === 'confirmada' && turnos.some((t) => enTurno(r.hora, t))).reduce((s, r) => s + r.comensales, 0)
    : 0
  c.ocupacion = c.aforo > 0 ? dentro / c.aforo : 0
  return c
}

/** `dias` días seguidos desde `desde`. */
export function cifrasDeDias(local: LocalReglas, desde: string, dias: number, reservas: Reserva[], bloqueos: Bloqueo[] = []): CifrasDia[] {
  return Array.from({ length: dias }, (_, i) => cifrasDelDia(local, sumarDias(desde, i), reservas, bloqueos))
}

export type Totales = {
  reservas: number
  personas: number
  aforo: number
  ocupacion: number
  sinConfirmar: number
  canceladas: number
  noVinieron: number
  personasNoVinieron: number
  delAgente: number
  personasDelAgente: number
}

export function sumarCifras(dias: Array<Pick<CifrasDia, keyof Totales | 'ocupacion'> & { aforo: number; ocupacion: number }>): Totales {
  const t: Totales = { reservas: 0, personas: 0, aforo: 0, ocupacion: 0, sinConfirmar: 0, canceladas: 0, noVinieron: 0, personasNoVinieron: 0, delAgente: 0, personasDelAgente: 0 }
  let dentro = 0
  for (const d of dias) {
    t.reservas += d.reservas
    t.personas += d.personas
    t.aforo += d.aforo
    dentro += d.ocupacion * d.aforo
    t.sinConfirmar += d.sinConfirmar
    t.canceladas += d.canceladas
    t.noVinieron += d.noVinieron
    t.personasNoVinieron += d.personasNoVinieron
    t.delAgente += d.delAgente
    t.personasDelAgente += d.personasDelAgente
  }
  t.ocupacion = t.aforo > 0 ? Math.round(dentro) / t.aforo : 0
  return t
}

/** Reservas apuntadas (creadas) ese día de Madrid, sea para el día que sea: «cuánto he reservado hoy». */
export function apuntadasEl(reservas: Reserva[], fecha: string): { reservas: number; personas: number; delAgente: number } {
  const r = { reservas: 0, personas: 0, delAgente: 0 }
  for (const x of reservas) {
    if (!x.creado_en || hoyEnMadrid(new Date(x.creado_en)) !== fecha) continue
    // Un cambio de hora crea una fila nueva: no es una reserva más. Solo cuenta si no sustituye a otra.
    if (x.sustituye_a) continue
    if (x.estado === 'sin_confirmar') continue
    // La fila vieja de un cambio cuenta aquí (su sustituta no); una cancelada de verdad también:
    // se apuntó ese día aunque luego se cancelara.
    r.reservas++
    r.personas += x.comensales
    if (x.origen === 'agente') r.delAgente++
  }
  return r
}

export type CifrasLlamadas = { cogidas: number; conReserva: number; recados: number; minutos: number }

/** Llamadas por teléfono entre dos fechas de Madrid (incluidas). Las de prueba desde el navegador no cuentan. */
export function cifrasDeLlamadas(llamadas: Llamada[], desde: string, hasta: string): CifrasLlamadas {
  const c: CifrasLlamadas = { cogidas: 0, conReserva: 0, recados: 0, minutos: 0 }
  let segundos = 0
  for (const l of llamadas) {
    if (l.tipo !== 'phone_call') continue
    const dia = hoyEnMadrid(new Date(l.inicio ?? l.creado_en))
    if (dia < desde || dia > hasta) continue
    c.cogidas++
    if (l.acciones.includes('reserva') || l.acciones.includes('cambio')) c.conReserva++
    if (l.acciones.includes('recado')) c.recados++
    segundos += l.duracion_s ?? 0
  }
  c.minutos = Math.ceil(segundos / 60)
  return c
}

/** «64 %». */
export function porcentaje(x: number): string {
  return `${Math.round(x * 100)} %`
}

export type FilaGrupo = {
  local: Pick<Local, 'id' | 'nombre' | 'estado'>
  hoy: CifrasDia
  semana: Totales
  pendientes: number
}

/** Locales del grupo ordenados: primero los más llenos hoy, cerrados al final. */
export function ordenarGrupo(filas: FilaGrupo[]): FilaGrupo[] {
  return [...filas].sort((a, b) => {
    if (a.hoy.cerrado !== b.hoy.cerrado) return a.hoy.cerrado ? 1 : -1
    return b.hoy.ocupacion - a.hoy.ocupacion || a.local.nombre.localeCompare(b.local.nombre, 'es')
  })
}

/** Estado en palabra de un día: «Lleno», «Casi lleno», «Cerrado» o nada. */
export function estadoDelDia(d: Pick<CifrasDia, 'cerrado' | 'ocupacion'>): 'Cerrado' | 'Lleno' | 'Casi lleno' | null {
  if (d.cerrado) return 'Cerrado'
  if (d.ocupacion >= 1) return 'Lleno'
  if (d.ocupacion > 0.9) return 'Casi lleno'
  return null
}
