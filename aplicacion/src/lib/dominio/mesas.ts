// El mapa de mesas de un turno: qué mesa tiene cada reserva y qué reservas se han quedado sin mesa.
// La mesa la pone la base (supabase/tobook_mesas.sql); aquí solo se pinta.
import { enTurno, type Turno } from './turnos'
import type { Reserva } from './tipos'

export type Forma = 'cuadrada' | 'redonda' | 'larga'
export type Zona = { id: string; nombre: string; orden: number }
export type Mesa = { id: string; zona_id: string; nombre: string; plazas: number; x: number; y: number; forma: Forma | string; orden: number }
export type ReservaConMesa = Reserva & { mesa_id: string | null; mesa_a_mano: boolean }

export type MesaEnMapa = Mesa & { reservas: ReservaConMesa[] }
export type ZonaEnMapa = Zona & { mesas: MesaEnMapa[]; ocupadas: number; columnas: number; filas: number }
export type Mapa = { zonas: ZonaEnMapa[]; sinMesa: ReservaConMesa[]; ocupadas: number; total: number }

const porOrden = <T extends { orden: number; nombre: string }>(a: T, b: T) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es', { numeric: true })

/** Las reservas confirmadas del turno, cada una en su mesa; las que no tienen, aparte (por hora). */
export function mapaDelTurno(turno: Pick<Turno, 'desde' | 'hasta'>, zonas: Zona[], mesas: Mesa[], reservas: ReservaConMesa[]): Mapa {
  const delTurno = reservas
    .filter((r) => r.estado === 'confirmada' && enTurno(r.hora, turno))
    .sort((a, b) => a.hora.localeCompare(b.hora) || a.nombre.localeCompare(b.nombre, 'es'))
  const porMesa = new Map<string, ReservaConMesa[]>()
  const ids = new Set(mesas.map((m) => m.id))
  const sinMesa: ReservaConMesa[] = []
  for (const r of delTurno) {
    if (r.mesa_id && ids.has(r.mesa_id)) porMesa.set(r.mesa_id, [...(porMesa.get(r.mesa_id) ?? []), r])
    else sinMesa.push(r)
  }
  const zonasEnMapa = [...zonas].sort(porOrden).map((z) => {
    const deZona = mesas
      .filter((m) => m.zona_id === z.id)
      .sort(porOrden)
      .map((m) => ({ ...m, reservas: porMesa.get(m.id) ?? [] }))
    return {
      ...z,
      mesas: deZona,
      ocupadas: deZona.filter((m) => m.reservas.length > 0).length,
      columnas: Math.max(COLUMNAS_PLANO, ...deZona.map((m) => m.x + anchoDe(m))),
      filas: Math.max(1, ...deZona.map((m) => m.y + 1)),
    }
  })
  const todas = zonasEnMapa.flatMap((z) => z.mesas)
  return {
    zonas: zonasEnMapa,
    sinMesa,
    ocupadas: todas.filter((m) => m.reservas.length > 0).length,
    total: todas.length,
  }
}

/** Mesas a las que se puede pasar una reserva: libres en el turno y donde caben, de menor a mayor. */
export function mesasParaPasar(mapa: Mapa, reserva: Pick<ReservaConMesa, 'id' | 'comensales'>): MesaEnMapa[] {
  return mapa.zonas
    .flatMap((z) => z.mesas)
    .filter((m) => m.plazas >= reserva.comensales && m.reservas.length === 0)
    .sort((a, b) => a.plazas - b.plazas || porOrden(a, b))
}

/** «Ana T.»: nombre y la inicial del primer apellido, para que quepa en la mesa. */
export function nombreCorto(nombre: string): string {
  const partes = nombre.trim().split(/\s+/)
  if (partes.length < 2) return partes[0] ?? ''
  return `${partes[0]} ${partes[1].charAt(0).toUpperCase()}.`
}

/** Ancho de la mesa en el plano (casillas): las largas ocupan dos. */
export const anchoDe = (m: Pick<Mesa, 'forma' | 'plazas'>) => (m.forma === 'larga' ? (m.plazas >= 10 ? 3 : 2) : 1)

// ─── Editar el plano ─────────────────────────────────────────────────────────────────

export type MesaBorrador = { id?: string; clave: string; nombre: string; plazas: number; forma: Forma; x: number; y: number }
export type ZonaBorrador = { id?: string; clave: string; nombre: string; mesas: MesaBorrador[] }
export const COLUMNAS_PLANO = 5

/** Coloca las mesas de una zona en filas, en el orden de la lista (el plano real es de 24 × 24). */
export function colocar(mesas: MesaBorrador[]): MesaBorrador[] {
  let x = 0
  let y = 0
  return mesas.map((m) => {
    const ancho = anchoDe(m)
    if (x + ancho > COLUMNAS_PLANO) {
      x = 0
      y += 1
    }
    const colocada = { ...m, x, y: Math.min(y, 23) }
    x += ancho
    return colocada
  })
}

/** El plano tal como lo espera POST /panel/plano. */
export function planoParaGuardar(zonas: ZonaBorrador[]) {
  return {
    zonas: zonas.map((z) => ({
      ...(z.id ? { id: z.id } : {}),
      nombre: z.nombre.trim(),
      mesas: colocar(z.mesas).map((m) => ({ ...(m.id ? { id: m.id } : {}), nombre: m.nombre.trim(), plazas: m.plazas, x: m.x, y: m.y, forma: m.forma })),
    })),
  }
}

/** Lo que falla antes de mandar el plano (el servidor lo vuelve a mirar). null si vale. */
export function problemaDelPlano(zonas: ZonaBorrador[]): string | null {
  const zn = new Set<string>()
  const mn = new Set<string>()
  for (const z of zonas) {
    const nz = z.nombre.trim().toLowerCase()
    if (!nz) return 'Cada zona necesita un nombre.'
    if (zn.has(nz)) return `Hay dos zonas que se llaman «${z.nombre.trim()}».`
    zn.add(nz)
    for (const m of z.mesas) {
      const nm = m.nombre.trim().toLowerCase()
      if (!nm) return `Hay una mesa sin nombre en ${z.nombre.trim()}.`
      if (nm.length > 12) return `El nombre «${m.nombre.trim()}» es demasiado largo (12 letras como mucho).`
      if (mn.has(nm)) return `Hay dos mesas que se llaman «${m.nombre.trim()}».`
      mn.add(nm)
      if (!Number.isInteger(m.plazas) || m.plazas < 1 || m.plazas > 40) return `La mesa ${m.nombre.trim()} tiene que tener entre 1 y 40 plazas.`
    }
  }
  return null
}

let contador = 0
/** Clave para React de una zona o mesa que aún no existe en la base. */
export const claveNueva = () => `n${Date.now().toString(36)}${(contador++).toString(36)}`

const FORMAS: Forma[] = ['cuadrada', 'redonda', 'larga']
const aForma = (f: string): Forma => (FORMAS.includes(f as Forma) ? (f as Forma) : 'cuadrada')

/** El plano guardado, listo para editar. Sin plano, una «Sala» con cuatro mesas para empezar. */
export function borradorDelPlano(zonas: Zona[], mesas: Mesa[]): ZonaBorrador[] {
  if (zonas.length === 0) {
    return [
      {
        clave: 'sala',
        nombre: 'Sala',
        mesas: [2, 2, 4, 4].map((plazas, i) => ({ clave: `m${i + 1}`, nombre: String(i + 1), plazas, forma: 'cuadrada' as Forma, x: 0, y: 0 })),
      },
    ]
  }
  return [...zonas].sort(porOrden).map((z) => ({
    id: z.id,
    clave: z.id,
    nombre: z.nombre,
    mesas: mesas
      .filter((m) => m.zona_id === z.id)
      // El orden del plano: por filas y, dentro de cada fila, de izquierda a derecha.
      .sort((a, b) => a.y - b.y || a.x - b.x || porOrden(a, b))
      .map((m) => ({ id: m.id, clave: m.id, nombre: m.nombre, plazas: m.plazas, forma: aForma(m.forma), x: m.x, y: m.y })),
  }))
}

/** Nombre para una mesa nueva: el siguiente número libre de todo el local. */
export function siguienteNombre(zonas: ZonaBorrador[]): string {
  const usados = new Set(zonas.flatMap((z) => z.mesas.map((m) => m.nombre.trim().toLowerCase())))
  let n = zonas.reduce((s, z) => s + z.mesas.length, 0) + 1
  for (let i = 1; i < n; i++) if (!usados.has(String(i))) return String(i)
  while (usados.has(String(n))) n++
  return String(n)
}
