// Plano de mesas de un local (zonas y mesas). Lo usa rutas/panel-mesas.js.
//
//   leerPlano(v) -> { plano } | { motivo }
//     v = { zonas: [ { id?, nombre, mesas: [ { id?, nombre, plazas, x?, y?, forma? } ] } ] }
//     plano: la misma forma, limpia (textos recortados, x/y 0 si faltan, forma 'cuadrada' si falta,
//     id solo si viene). motivo: 'datos_invalidos' | 'nombre_repetido' (con `nombre`).
//
// Los mismos límites que los check de supabase/tobook_mesas.sql: así un plano malo se para aquí,
// con un motivo que el panel sabe decir, y no llega a la base.

export const MAX_ZONAS = 20
export const MAX_MESAS_ZONA = 100
export const MAX_MESAS = 200
export const MAX_NOMBRE_ZONA = 40
export const MAX_NOMBRE_MESA = 12
export const MAX_PLAZAS = 40
export const LADO_PLANO = 24 // casillas: x e y van de 0 a 23
export const FORMAS = ['cuadrada', 'redonda', 'larga']

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const clave = (t) => t.toLowerCase()

function nombreDe(v, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = String(v).replace(/\s+/g, ' ').trim()
  return t !== '' && t.length <= max ? t : null
}

function idDe(v) {
  if (v === undefined || v === null || v === '') return { id: null }
  return typeof v === 'string' && UUID.test(v.trim()) ? { id: v.trim().toLowerCase() } : { malo: true }
}

function casilla(v) {
  if (v === undefined || v === null) return 0
  return Number.isInteger(v) && v >= 0 && v < LADO_PLANO ? v : null
}

export function leerPlano(v) {
  const no = (motivo, extra = {}) => ({ motivo, ...extra })
  if (!esObjeto(v) || !Array.isArray(v.zonas) || v.zonas.length > MAX_ZONAS) return no('datos_invalidos')

  const zonas = []
  const nombresZona = new Set()
  const nombresMesa = new Set()
  const ids = new Set()
  let total = 0

  for (const z of v.zonas) {
    if (!esObjeto(z) || !Array.isArray(z.mesas) || z.mesas.length > MAX_MESAS_ZONA) return no('datos_invalidos')
    const nombre = nombreDe(z.nombre, MAX_NOMBRE_ZONA)
    const zid = idDe(z.id)
    if (!nombre || zid.malo) return no('datos_invalidos')
    if (nombresZona.has(clave(nombre))) return no('nombre_repetido', { nombre })
    nombresZona.add(clave(nombre))
    if (zid.id) {
      if (ids.has(zid.id)) return no('datos_invalidos')
      ids.add(zid.id)
    }

    const mesas = []
    for (const m of z.mesas) {
      if (!esObjeto(m)) return no('datos_invalidos')
      const nm = nombreDe(m.nombre, MAX_NOMBRE_MESA)
      const mid = idDe(m.id)
      const plazas = m.plazas
      const x = casilla(m.x)
      const y = casilla(m.y)
      const forma = m.forma === undefined || m.forma === null ? 'cuadrada' : m.forma
      if (!nm || mid.malo || !Number.isInteger(plazas) || plazas < 1 || plazas > MAX_PLAZAS || x === null || y === null || !FORMAS.includes(forma)) {
        return no('datos_invalidos')
      }
      if (nombresMesa.has(clave(nm))) return no('nombre_repetido', { nombre: nm })
      nombresMesa.add(clave(nm))
      if (mid.id) {
        if (ids.has(mid.id)) return no('datos_invalidos')
        ids.add(mid.id)
      }
      total += 1
      if (total > MAX_MESAS) return no('datos_invalidos')
      mesas.push({ ...(mid.id ? { id: mid.id } : {}), nombre: nm, plazas, x, y, forma })
    }
    zonas.push({ ...(zid.id ? { id: zid.id } : {}), nombre, mesas })
  }
  return { plano: { zonas } }
}
