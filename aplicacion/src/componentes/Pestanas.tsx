'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Icono, type NombreIcono } from './Icono'
import estilos from './Pestanas.module.css'

const PESTANAS: Array<{ href: string; texto: string; icono: NombreIcono }> = [
  { href: '/hoy', texto: 'Hoy', icono: 'today' },
  { href: '/reservas', texto: 'Reservas', icono: 'calendar' },
  { href: '/llamadas', texto: 'Llamadas', icono: 'phone' },
  { href: '/contactos', texto: 'Contactos', icono: 'people' },
  { href: '/mas', texto: 'Más', icono: 'more' },
]

/** Barra de pestañas. El número rojo de «Hoy» cuenta los pendientes sin atender (con 0 no sale). */
export function Pestanas({ pendientes }: { pendientes: number }) {
  const ruta = usePathname()
  return <BarraPestanas pendientes={pendientes} ruta={ruta} />
}

/** La barra sin leer la dirección (para lo que se pinta antes de tener la sesión). */
export function BarraPestanas({ pendientes, ruta }: { pendientes: number; ruta: string | null }) {
  const activa = (href: string) => !!ruta && (ruta === href || ruta.startsWith(`${href}/`) || (href === '/mas' && ruta.startsWith('/cifras')) || (href === '/hoy' && ruta.startsWith('/mesas')))
  return (
    <nav className="tabbar" aria-label="Secciones">
      {PESTANAS.map((p) => (
        <Link key={p.href} href={p.href} className={`tabbar__item ${estilos.item}`} aria-current={activa(p.href) ? 'page' : undefined}>
          <Icono nombre={p.icono} />
          {p.texto}
          {p.href === '/hoy' && pendientes > 0 ? (
            <>
              <span className={`tabbar__badge ${estilos.badge}`} aria-hidden="true">
                {pendientes}
              </span>
              <span className="visually-hidden">, {pendientes === 1 ? '1 pendiente' : `${pendientes} pendientes`}</span>
            </>
          ) : null}
        </Link>
      ))}
    </nav>
  )
}
