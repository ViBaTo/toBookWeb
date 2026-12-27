// El mapa de mesas de un turno: qué mesa tiene cada reserva y qué reservas se han quedado sin mesa.
// La mesa la pone la base (supabase/tobook_mesas.sql); aquí solo se pinta.
import { enTurno, type Turno } from './turnos'
import type { Reserva } from './tipos'

export type Forma = 'cuadrada' | 'redonda' | 'larga'
export type Zona = { id: string; nombre: string; orden: number }
export type Mesa = { id: string; zona_id: string; nombre: string; plazas: number; x: number; y: number; forma: Forma | string; orden: number }
export type ReservaConMesa = Reserva & { mesa_id: string | null; mesa_a_mano: boolean }

export type MesaEnMapa = Mesa & { reservas: ReservaConMesa[] }
export type ZonaEnMapa = Zona & { mesas: MesaEnMapa[]; ocupadas: number; columnas: number; filas: number; desdeX: number; desdeY: number }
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
    // Un plano guardado antes de que las mesas largas crecieran con sus plazas puede traer mesas que ahora
    // se pisan: se apartan solo para pintarlas (lo guardado no cambia hasta que el dueño guarde el plano).
    const guardadas = mesas.filter((m) => m.zona_id === z.id).sort(porOrden)
    // En el mismo orden que el editor (de lectura), para que el mapa y el editor las aparten igual.
    const enLectura = [...guardadas].sort((a, b) => a.y - b.y || a.x - b.x || porOrden(a, b))
    const sitios = new Map(separar(enLectura.map((m) => ({ clave: m.id, forma: m.forma, plazas: m.plazas, x: m.x, y: m.y }))).map((p) => [p.clave, p]))
    const deZona = guardadas.map((m) => ({ ...m, x: sitios.get(m.id)?.x ?? m.x, y: sitios.get(m.id)?.y ?? m.y, reservas: porMesa.get(m.id) ?? [] }))
    const desdeX = deZona.length ? Math.min(...deZona.map((m) => m.x)) : 0
    const desdeY = deZona.length ? Math.min(...deZona.map((m) => m.y)) : 0
    return {
      ...z,
      mesas: deZona,
      ocupadas: deZona.filter((m) => m.reservas.length > 0).length,
      // El plano se pinta sin el margen vacío de arriba y de la izquierda: lo dibujado, pegado al borde.
      desdeX,
      desdeY,
      columnas: Math.max(COLUMNAS_PLANO, ...deZona.map((m) => m.x - desdeX + anchoDe(m))),
      filas: Math.max(1, ...deZona.map((m) => m.y - desdeY + 1)),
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

/** Ancho de la mesa en el plano (casillas): las largas crecen con las plazas (de 8 → 2, de 12 → 3, de 20 → 5, de 30 o más → 8). */
export const anchoDe = (m: Pick<Mesa, 'forma' | 'plazas'>) => (m.forma === 'larga' ? (m.plazas >= 10 ? Math.min(8, Math.ceil(m.plazas / 4)) : 2) : 1)

/** A partir de aquí una mesa cuadrada o redonda ya no se entiende en el dibujo: pasa a larga. */
export const PLAZAS_MESA_CORTA = 12
export const PLAZAS_MAX = 40

// ─── Editar el plano ─────────────────────────────────────────────────────────────────

export type MesaBorrador = { id?: string; clave: string; nombre: string; plazas: number; forma: Forma; x: number; y: number }
export type ZonaBorrador = { id?: string; clave: string; nombre: string; mesas: MesaBorrador[] }
export const COLUMNAS_PLANO = 5

/** Coloca las mesas de una zona en filas, en el orden de la lista (para el plano de ejemplo). */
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

/** El plano tal como lo espera POST /panel/plano: cada mesa donde la dejó el dueño, en orden de lectura. */
export function planoParaGuardar(zonas: ZonaBorrador[]) {
  return {
    zonas: zonas.map((z) => ({
      ...(z.id ? { id: z.id } : {}),
      nombre: z.nombre.trim(),
      mesas: [...z.mesas]
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((m) => ({ ...(m.id ? { id: m.id } : {}), nombre: m.nombre.trim(), plazas: m.plazas, x: m.x, y: m.y, forma: m.forma })),
    })),
  }
}

// ─── El plano dibujado con el dedo: casillas, choques y huecos ─────────────────────────

/** Lo mínimo de una mesa para saber qué casillas ocupa (vale para el borrador y para la mesa guardada). */
export type Pieza = { clave: string; forma: string; plazas: number; x: number; y: number }

/** El plano guardado es de 24 × 24 casillas; cada mesa ocupa una fila y una, dos o tres columnas. */
export const LADO_PLANO = 24

/** ¿Cabe la mesa en (x, y) dentro del plano? */
export const dentro = (m: Pick<Pieza, 'forma' | 'plazas'>, x: number, y: number) =>
  x >= 0 && y >= 0 && y < LADO_PLANO && x + anchoDe(m) <= LADO_PLANO

/** ¿Pisa la mesa, puesta en (x, y), a otra de la zona? (se ignora a sí misma por su clave) */
export function choca(mesas: Pieza[], m: Pick<Pieza, 'clave' | 'forma' | 'plazas'>, x: number, y: number): boolean {
  const ancho = anchoDe(m)
  return mesas.some((o) => o.clave !== m.clave && o.y === y && x < o.x + anchoDe(o) && o.x < x + ancho)
}

/** El sitio libre más cercano a (x, y) donde cabe la mesa; null si el plano está lleno. */
export function huecoCerca(mesas: Pieza[], m: Pick<Pieza, 'clave' | 'forma' | 'plazas'>, x: number, y: number): { x: number; y: number } | null {
  let mejor: { x: number; y: number; d: number } | null = null
  for (let yy = 0; yy < LADO_PLANO; yy++) {
    for (let xx = 0; xx < LADO_PLANO; xx++) {
      if (!dentro(m, xx, yy) || choca(mesas, m, xx, yy)) continue
      // Se prefiere quedarse en la misma fila: las filas pesan un poco más que las columnas.
      const d = Math.abs(xx - x) + Math.abs(yy - y) * 1.1
      if (!mejor || d < mejor.d) mejor = { x: xx, y: yy, d }
    }
  }
  return mejor ? { x: mejor.x, y: mejor.y } : null
}

/** Quita los choques (planos viejos o mesas que han crecido): cada mesa que pisa a otra pasa al hueco más cercano. */
export function separar<T extends Pieza>(mesas: T[]): T[] {
  const puestas: T[] = []
  for (const m of mesas) {
    const sitio = dentro(m, m.x, m.y) && !choca(puestas, m, m.x, m.y) ? { x: m.x, y: m.y } : huecoCerca(puestas, m, m.x, m.y)
    puestas.push(sitio ? { ...m, ...sitio } : m)
  }
  return puestas
}

/** Columnas y filas que se ven del plano: lo usado y un margen para seguir dibujando. */
export function tamanoVisible(mesas: Pick<MesaBorrador, 'x' | 'y' | 'forma' | 'plazas'>[], minColumnas = 8, minFilas = 6) {
  const columnas = Math.max(minColumnas, ...mesas.map((m) => m.x + anchoDe(m) + 2))
  const filas = Math.max(minFilas, ...mesas.map((m) => m.y + 3))
  return { columnas: Math.min(LADO_PLANO, columnas), filas: Math.min(LADO_PLANO, filas) }
}

/** Dónde van las sillas alrededor de la mesa, en fracciones de su caja (0–1) y su giro en grados. */
export type Silla = { x: number; y: number; giro: number }
export function sillasDe(m: Pick<MesaBorrador, 'forma' | 'plazas'>): Silla[] {
  // En las largas caben todas a la vista; en las de una casilla, hasta 16 (el resto lo dice el número).
  const n = Math.min(m.plazas, m.forma === 'larga' ? PLAZAS_MAX : 16)
  if (m.forma === 'redonda') {
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2
      return { x: 0.5 + Math.cos(a) * 0.43, y: 0.5 + Math.sin(a) * 0.43, giro: (a * 180) / Math.PI + 90 }
    })
  }
  // Lados: arriba, abajo, izquierda, derecha. En la larga van casi todas a lo largo.
  const lados = [0, 0, 0, 0]
  if (m.forma === 'larga') {
    const puntas = n >= 6 ? 2 : 0
    lados[2] = puntas / 2
    lados[3] = puntas / 2
    lados[0] = Math.ceil((n - puntas) / 2)
    lados[1] = n - puntas - lados[0]
  } else {
    const orden = [0, 1, 2, 3]
    for (let i = 0; i < n; i++) lados[orden[i % 4]]++
  }
  const sillas: Silla[] = []
  const reparte = (k: number) => Array.from({ length: k }, (_, i) => (i + 1) / (k + 1))
  for (const t of reparte(lados[0])) sillas.push({ x: t, y: 0.06, giro: 0 })
  for (const t of reparte(lados[1])) sillas.push({ x: t, y: 0.94, giro: 180 })
  for (const t of reparte(lados[2])) sillas.push({ x: 0.04, y: t, giro: 270 })
  for (const t of reparte(lados[3])) sillas.push({ x: 0.96, y: t, giro: 90 })
  return sillas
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
        mesas: colocar([2, 2, 4, 4].map((plazas, i) => ({ clave: `m${i + 1}`, nombre: String(i + 1), plazas, forma: 'cuadrada' as Forma, x: 0, y: 0 }))).map((m) => ({
          ...m,
          // Dejar un pasillo entre mesas: se ve mejor y deja sitio para las sillas.
          x: m.x * 2 + 1,
          y: m.y * 2 + 1,
        })),
      },
    ]
  }
  return [...zonas].sort(porOrden).map((z) => ({
    id: z.id,
    clave: z.id,
    nombre: z.nombre,
    mesas: separar(
      mesas
      .filter((m) => m.zona_id === z.id)
      // El orden del plano: por filas y, dentro de cada fila, de izquierda a derecha.
      .sort((a, b) => a.y - b.y || a.x - b.x || porOrden(a, b))
      .map((m) => ({ id: m.id, clave: m.id, nombre: m.nombre, plazas: m.plazas, forma: aForma(m.forma), x: m.x, y: m.y })),
    ),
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

// ─── Plantillas de salón ─────────────────────────────────────────────────────────────

export type Plantilla = { clave: string; texto: string; detalle: string; piezas: { forma: Forma; plazas: number }[] }

const repetir = (n: number, p: { forma: Forma; plazas: number }) => Array.from({ length: n }, () => ({ ...p }))

/** Salones típicos para empezar de un toque; luego cada mesa se mueve o se cambia como cualquier otra. */
export const PLANTILLAS: Plantilla[] = [
  {
    clave: 'comedor',
    texto: 'Comedor',
    detalle: '4 de 2, 6 de 4 y 2 redondas de 6',
    piezas: [...repetir(4, { forma: 'cuadrada', plazas: 2 }), ...repetir(6, { forma: 'cuadrada', plazas: 4 }), ...repetir(2, { forma: 'redonda', plazas: 6 })],
  },
  { clave: 'terraza', texto: 'Terraza', detalle: '8 mesas de 4', piezas: repetir(8, { forma: 'cuadrada', plazas: 4 }) },
  {
    clave: 'grupos',
    texto: 'Salón de grupos',
    detalle: '2 de 20 y 3 de 8',
    piezas: [...repetir(2, { forma: 'larga', plazas: 20 }), ...repetir(3, { forma: 'larga', plazas: 8 })],
  },
]

/**
 * Pone unas mesas nuevas en filas con pasillo (una casilla entre mesas y una fila libre entre
 * filas), por debajo de lo que ya hay. Lo que no quepa así va al hueco libre más cercano; lo que
 * no quepa en ningún sitio se queda fuera (se devuelve cuántas).
 */
export function colocarPiezas(
  mesas: MesaBorrador[],
  piezas: { forma: Forma; plazas: number }[],
  nombre: (ya: MesaBorrador[]) => string,
  clave: () => string,
): { mesas: MesaBorrador[]; fuera: number } {
  const todas = [...mesas]
  let y = mesas.length ? Math.max(...mesas.map((m) => m.y)) + 2 : 1
  let x = 1
  let fuera = 0
  for (const p of piezas) {
    const nueva = { clave: clave(), nombre: '', forma: p.forma, plazas: p.plazas, x: 0, y: 0 }
    const w = anchoDe(nueva)
    if (x + w > LADO_PLANO - 1) {
      x = 1
      y += 2
    }
    const sitio = y < LADO_PLANO && dentro(nueva, x, y) && !choca(todas, nueva, x, y) ? { x, y } : huecoCerca(todas, nueva, x, Math.min(y, LADO_PLANO - 1))
    if (!sitio) {
      fuera++
      continue
    }
    const puesta = { ...nueva, ...sitio, nombre: nombre(todas) }
    todas.push(puesta)
    if (sitio.x === x && sitio.y === y) x += w + 1
  }
  return { mesas: todas, fuera }
}

/** Plazas de una mesa larga de `w` casillas (la inversa de anchoDe para las largas). */
export function plazasDeLarga(w: number): number {
  return w <= 2 ? 8 : Math.min(PLAZAS_MAX, w * 4)
}
