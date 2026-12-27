import type { TurnoBase } from './tipos'

// Ajustes del local (solo el dueño): lo que se enseña y se comprueba antes de mandarlo al servidor.
// El servidor (servidor/rutas/panel-ajustes.js) vuelve a comprobarlo todo: esto es para avisar antes.

export type Ajustes = {
  nombre: string
  nombre_hablado: string | null
  direccion: string | null
  como_llegar: string | null
  extras_lista: string[]
  turnos: TurnoBase[]
  dias_cerrados: string[]
  grupo_max: number
  antelacion_min_minutos: number
  telefono_aviso: string | null
  email_aviso: string | null
}

/** Día de la semana como lo guarda la base: 1 = lunes … 7 = domingo. */
export const DIAS: { n: number; corto: string; largo: string }[] = [
  { n: 1, corto: 'L', largo: 'lunes' },
  { n: 2, corto: 'M', largo: 'martes' },
  { n: 3, corto: 'X', largo: 'miércoles' },
  { n: 4, corto: 'J', largo: 'jueves' },
  { n: 5, corto: 'V', largo: 'viernes' },
  { n: 6, corto: 'S', largo: 'sábado' },
  { n: 7, corto: 'D', largo: 'domingo' },
]

/** La misma lista cerrada que el check de la base (tobook_locales_extras_lista_validos). */
export const EXTRAS: { clave: string; texto: string }[] = [
  { clave: 'terraza', texto: 'Terraza' },
  { clave: 'tronas', texto: 'Tronas' },
  { clave: 'accesible', texto: 'Accesible' },
  { clave: 'wifi', texto: 'Wifi' },
  { clave: 'tarjeta', texto: 'Tarjeta' },
  { clave: 'efectivo', texto: 'Efectivo' },
  { clave: 'bizum', texto: 'Bizum' },
  { clave: 'aparcamiento', texto: 'Aparcamiento' },
]

/** Con cuánto tiempo hay que reservar, en minutos. */
export const ANTELACIONES: { minutos: number; texto: string }[] = [
  { minutos: 0, texto: 'Hasta el último momento' },
  { minutos: 30, texto: '30 minutos antes' },
  { minutos: 60, texto: '1 hora antes' },
  { minutos: 120, texto: '2 horas antes' },
  { minutos: 180, texto: '3 horas antes' },
  { minutos: 360, texto: '6 horas antes' },
  { minutos: 1440, texto: 'El día antes' },
  { minutos: 2880, texto: 'Dos días antes' },
]

const HORA = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

/** 'HH:MM' de un turno (la base puede guardar 'HH:MM:SS'). */
export const horaCorta = (h: string) => h.slice(0, 5)

/** «L a V», «S y D», «L, X, V» o «Todos los días». */
export function diasTexto(dias: number[]): string {
  const d = [...new Set(dias)].sort((a, b) => a - b)
  if (d.length === 7) return 'Todos los días'
  if (d.length === 0) return 'Ningún día'
  const corto = (n: number) => DIAS[n - 1]?.corto ?? String(n)
  const seguidos = d.every((n, i) => i === 0 || n === d[i - 1] + 1)
  if (seguidos && d.length >= 3) return `${corto(d[0])} a ${corto(d[d.length - 1])}`
  if (d.length === 2) return `${corto(d[0])} y ${corto(d[1])}`
  return d.map(corto).join(', ')
}

/** El primer problema de los turnos, en palabras, o null si valen. */
export function problemaDeTurnos(turnos: TurnoBase[]): string | null {
  if (turnos.length === 0) return 'Pon al menos un turno: sin turnos el agente no puede dar mesa.'
  for (const [i, t] of turnos.entries()) {
    const n = `El turno ${i + 1}`
    if (t.dias.length === 0) return `${n} no tiene ningún día.`
    if (!HORA.test(horaCorta(t.desde)) || !HORA.test(horaCorta(t.hasta))) return `${n} tiene una hora que no vale.`
    if (horaCorta(t.desde) >= horaCorta(t.hasta)) return `${n} acaba antes de empezar. Si cierra pasada la medianoche, pon 23:59.`
    if (!Number.isInteger(t.aforo) || t.aforo < 1 || t.aforo > 999999) return `${n} necesita un aforo de al menos 1 persona.`
  }
  for (let i = 0; i < turnos.length; i++) {
    for (let j = i + 1; j < turnos.length; j++) {
      const a = turnos[i]
      const b = turnos[j]
      if (a.dias.some((d) => b.dias.includes(d)) && horaCorta(a.desde) < horaCorta(b.hasta) && horaCorta(b.desde) < horaCorta(a.hasta)) {
        return `Los turnos ${i + 1} y ${j + 1} se pisan el mismo día.`
      }
    }
  }
  return null
}

/** Turnos limpios para mandar: horas 'HH:MM', días ordenados sin repetir. */
export function turnosParaGuardar(turnos: TurnoBase[]): TurnoBase[] {
  return turnos.map((t) => ({ dias: [...new Set(t.dias)].sort((a, b) => a - b), desde: horaCorta(t.desde), hasta: horaCorta(t.hasta), aforo: t.aforo }))
}

/** Lo que ha cambiado entre dos versiones (solo esas claves se mandan). */
export function cambiosEntre<T extends Record<string, unknown>>(antes: T, ahora: T): Partial<T> {
  const c: Partial<T> = {}
  for (const k of Object.keys(ahora) as (keyof T)[]) {
    if (JSON.stringify(antes[k]) !== JSON.stringify(ahora[k])) c[k] = ahora[k]
  }
  return c
}

/** Texto vacío -> null (así el servidor lo borra). */
export const textoONulo = (v: string) => (v.trim() === '' ? null : v.trim())
