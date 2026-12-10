import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { crearClienteServidor } from './supabase/servidor'

export const COOKIE_LOCAL = 'tb_local'

export type LocalResumen = { id: string; nombre: string; estado: string; cuentaId: string | null }
export type Papel = 'dueno' | 'encargado'
export type Sesion = {
  usuarioId: string
  email: string
  locales: LocalResumen[]
  activo: LocalResumen
  papel: Papel
  /** Papel en cada local (el dueño lo es de todos los de su cuenta). */
  papeles: Record<string, Papel>
}

type Miembro = { cuenta_id: string; papel: string; local_id: string | null }

/** El local activo: el de la cookie si es suyo; si no, el primero por nombre. */
export function elegirActivo(locales: LocalResumen[], deCookie: string | undefined): LocalResumen | undefined {
  const ordenados = [...locales].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  return ordenados.find((l) => l.id === deCookie) ?? ordenados[0]
}

export function papelesDe(locales: LocalResumen[], miembros: Miembro[]): Record<string, Papel> {
  const p: Record<string, Papel> = {}
  for (const l of locales) {
    const dueno = miembros.some((m) => m.papel === 'dueno' && m.cuenta_id === l.cuentaId)
    p[l.id] = dueno ? 'dueno' : 'encargado'
  }
  return p
}

/** Los locales de los que es dueño: la vista «Todos los locales» sale solo con dos o más. */
export function localesDelGrupo(sesion: Pick<Sesion, 'locales' | 'papeles'>): LocalResumen[] {
  return sesion.locales.filter((l) => sesion.papeles[l.id] === 'dueno')
}

/** Usuario, sus locales, su papel y el local activo. null sin sesión o sin locales. */
export const sesionActual = cache(async (): Promise<Sesion | null> => {
  const supabase = await crearClienteServidor()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub) return null

  const [loc, miem] = await Promise.all([
    supabase.from('tobook_locales').select('id, nombre, estado, cuenta_id').order('nombre'),
    supabase.from('tobook_miembros').select('cuenta_id, papel, local_id'),
  ])
  if (loc.error || miem.error) throw new Error('No se han podido leer tus locales')
  const locales: LocalResumen[] = (loc.data ?? []).map((l) => ({ id: l.id, nombre: l.nombre, estado: l.estado, cuentaId: l.cuenta_id }))
  const almacen = await cookies()
  const activo = elegirActivo(locales, almacen.get(COOKIE_LOCAL)?.value)
  if (!activo) return null
  const papeles = papelesDe(locales, miem.data ?? [])
  return { usuarioId: claims.sub, email: typeof claims.email === 'string' ? claims.email : '', locales, activo, papel: papeles[activo.id], papeles }
})
