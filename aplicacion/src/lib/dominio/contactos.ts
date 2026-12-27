// Contactos: cada teléfono que ha reservado en el local, con lo que se sabe de él.
// Sale de la vista tobook_contactos (una fila por local y teléfono).

export type Contacto = {
  telefono: string
  nombre: string | null
  reservas: number
  no_presentados: number
  canceladas: number
  llamadas: number
  ultima_fecha: string | null
  proxima_fecha: string | null
  nota: string | null
}

export type FiltroContacto = 'todos' | 'vienen' | 'habituales' | 'no_vienen' | 'con_nota'

export const FILTROS_CONTACTO: { valor: FiltroContacto; texto: string }[] = [
  { valor: 'todos', texto: 'Todos' },
  { valor: 'vienen', texto: 'Vienen pronto' },
  { valor: 'habituales', texto: 'Habituales' },
  { valor: 'no_vienen', texto: 'No se presentaron' },
  { valor: 'con_nota', texto: 'Con nota' },
]

/** A partir de cuántas reservas confirmadas es «habitual». */
export const HABITUAL = 3

export function cumpleFiltro(c: Contacto, f: FiltroContacto): boolean {
  switch (f) {
    case 'vienen':
      return c.proxima_fecha !== null
    case 'habituales':
      return c.reservas >= HABITUAL
    case 'no_vienen':
      return c.no_presentados > 0
    case 'con_nota':
      return !!c.nota
    default:
      return true
  }
}

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Busca por nombre (sin acentos ni mayúsculas) o por cifras del teléfono. */
export function buscaContacto(c: Contacto, q: string): boolean {
  const t = q.trim()
  if (!t) return true
  const cifras = t.replace(/\D/g, '')
  if (cifras.length >= 3 && c.telefono.replace(/\D/g, '').includes(cifras)) return true
  return !!c.nombre && sinAcentos(c.nombre).includes(sinAcentos(t))
}

/** Primero los que vienen (el más cercano antes), luego por la última vez que vinieron. */
export function ordenarContactos(cs: Contacto[]): Contacto[] {
  return [...cs].sort((a, b) => {
    if (a.proxima_fecha && b.proxima_fecha) return a.proxima_fecha.localeCompare(b.proxima_fecha)
    if (a.proxima_fecha) return -1
    if (b.proxima_fecha) return 1
    return (b.ultima_fecha ?? '').localeCompare(a.ultima_fecha ?? '') || (a.nombre ?? '').localeCompare(b.nombre ?? '', 'es')
  })
}

/** Lo más útil de un vistazo: aviso si falla, «Habitual» o «Nuevo». */
export function etiquetaContacto(c: Contacto): { texto: string; tono: 'bad' | 'ok' | 'noshow' } | null {
  if (c.no_presentados > 0) return { texto: c.no_presentados === 1 ? 'No vino 1 vez' : `No vino ${c.no_presentados} veces`, tono: 'bad' }
  if (c.reservas >= HABITUAL) return { texto: 'Habitual', tono: 'ok' }
  if (c.reservas <= 1 && c.ultima_fecha === null) return { texto: 'Nuevo', tono: 'noshow' }
  return null
}

/** Iniciales para el círculo: «María del Carmen Fernández» -> «MF». */
export function iniciales(nombre: string | null): string {
  if (!nombre) return '#'
  const p = nombre.split(/\s+/).filter((x) => x && x[0] === x[0].toUpperCase() && /\p{L}/u.test(x[0]))
  if (p.length === 0) return nombre.slice(0, 1).toUpperCase()
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase()
}
