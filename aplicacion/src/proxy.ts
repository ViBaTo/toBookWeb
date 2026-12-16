import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// Refresca la sesión en cada petición y manda a /entrar a quien no la tiene.
export async function proxy(request: NextRequest) {
  let respuesta = NextResponse.next({ request })
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(aPoner, cabeceras) {
        for (const { name, value } of aPoner) request.cookies.set(name, value)
        respuesta = NextResponse.next({ request })
        for (const { name, value, options } of aPoner) respuesta.cookies.set(name, value, options)
        for (const [k, v] of Object.entries(cabeceras ?? {})) respuesta.headers.set(k, v)
      },
    },
  })

  const { data } = await supabase.auth.getClaims()
  const conSesion = Boolean(data?.claims?.sub)
  const ruta = request.nextUrl.pathname
  const enEntrar = ruta === '/entrar' || ruta.startsWith('/entrar/')

  const redirigir = (a: string) => {
    const url = request.nextUrl.clone()
    url.pathname = a
    url.search = ''
    const r = NextResponse.redirect(url)
    for (const c of respuesta.cookies.getAll()) r.cookies.set(c)
    return r
  }
  if (!conSesion && !enEntrar) return redirigir('/entrar')
  if (conSesion && enEntrar) return redirigir('/hoy')
  return respuesta
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|manifest|logo-toBook.png|.*\\.(?:png|jpg|svg|ico|webmanifest)$).*)'],
}
