// Quién es el usuario del panel y a qué locales llega (diseño 4.3: el dueño, todos los de su cuenta;
// el encargado, el suyo). Lo usan las rutas del panel (rutas/panel.js) y la llamada web
// (rutas/llamada-web.js).
//
//   usuarioDe(headers, deps) -> Promise<{ usuario_id, locales: string[], papelEn(local_id) } | null>
//     deps = { db } con db.usuarioDeToken(token) y db.accesosDeUsuario(usuario_id) (lib/db.js)
//
// - Lee `Authorization: Bearer <token>` (el access token de la sesión de Supabase Auth del panel).
// - Lo comprueba contra Supabase Auth (GET /auth/v1/user, en db.usuarioDeToken): el servidor no
//   verifica la firma del JWT por su cuenta, se lo pregunta a quien lo emitió (así una sesión
//   cerrada o un usuario bloqueado dejan de entrar al momento).
// - Token ausente, con forma rara o que Supabase no reconoce -> null (la ruta contesta 401).
// - Si Supabase no contesta (caída, tiempo), el error SUBE: no es «sin sesión» y la ruta contesta
//   503 (si se contestara 401, el panel cerraría la sesión de alguien que sí la tiene).
// - Los locales salen de tobook_miembros (db.accesosDeUsuario) con la clave del servidor, con la
//   misma regla que tobook_locales_de_usuario() en supabase/tobook_pieza1.sql.

// Un JWT: tres trozos base64url separados por puntos. Lo demás no se manda a Supabase.
const FORMA_JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/
const MAX_TOKEN = 8192
const PAPELES = ['dueno', 'encargado']

function cabecera(headers, nombre) {
  if (!headers || typeof headers !== 'object') return undefined
  if (typeof headers.get === 'function') return headers.get(nombre) ?? undefined
  const v = headers[nombre] ?? headers[Object.keys(headers).find((k) => k.toLowerCase() === nombre)]
  return Array.isArray(v) ? v[0] : v
}

/** El token de `Authorization: Bearer <token>`, o null. */
export function tokenDe(headers) {
  const v = cabecera(headers, 'authorization')
  if (typeof v !== 'string') return null
  const m = /^Bearer ([^\s]+)$/i.exec(v.trim())
  if (!m || m[1].length > MAX_TOKEN || !FORMA_JWT.test(m[1])) return null
  return m[1]
}

export async function usuarioDe(headers, deps) {
  const token = tokenDe(headers)
  if (!token) return null
  const db = deps?.db
  const usuario = await db.usuarioDeToken(token)
  const usuario_id = typeof usuario?.id === 'string' && usuario.id.trim() !== '' ? usuario.id.trim() : null
  if (!usuario_id) return null

  const accesos = await db.accesosDeUsuario(usuario_id)
  // Un local puede salir dos veces (dueño de la cuenta y además encargado): manda «dueno».
  const papeles = new Map()
  for (const a of Array.isArray(accesos) ? accesos : []) {
    if (typeof a?.local_id !== 'string' || !PAPELES.includes(a.papel)) continue
    if (papeles.get(a.local_id) !== 'dueno') papeles.set(a.local_id, a.papel)
  }
  return {
    usuario_id,
    locales: [...papeles.keys()],
    papelEn: (local_id) => papeles.get(local_id) ?? null,
  }
}
