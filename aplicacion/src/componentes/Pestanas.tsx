'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Icono, type NombreIcono } from './Icono'
import estilos from './Pestanas.module.css'

type Seccion = { href: string; texto: string; icono: NombreIcono; tambien?: string[] }

/** En el móvil: cinco pestañas abajo. Lo que no cabe (contactos, cifras, ajustes) está en «Más». */
const ABAJO: Seccion[] = [
  { href: '/hoy', texto: 'Hoy', icono: 'today' },
  { href: '/reservas', texto: 'Reservas', icono: 'calendar' },
  { href: '/mesas', texto: 'Mesas', icono: 'grid' },
  { href: '/llamadas', texto: 'Llamadas', icono: 'phone' },
  { href: '/mas', texto: 'Más', icono: 'more', tambien: ['/cifras', '/contactos', '/ajustes'] },
]

/** En el iPad y el ordenador: menú lateral con todas las secciones a la vista. */
const LATERAL: Seccion[] = [
  { href: '/hoy', texto: 'Hoy', icono: 'today' },
  { href: '/reservas', texto: 'Reservas', icono: 'calendar' },
  { href: '/mesas', texto: 'Mesas', icono: 'grid' },
  { href: '/llamadas', texto: 'Llamadas', icono: 'phone' },
  { href: '/contactos', texto: 'Contactos', icono: 'people' },
  { href: '/cifras', texto: 'Cifras', icono: 'chart' },
]
const LATERAL_PIE: Seccion[] = [{ href: '/mas', texto: 'Más', icono: 'more', tambien: ['/ajustes'] }]

const dentro = (ruta: string, href: string) => ruta === href || ruta.startsWith(`${href}/`)
const esActiva = (ruta: string | null, s: Seccion) => !!ruta && [s.href, ...(s.tambien ?? [])].some((h) => dentro(ruta, h))

/** Navegación del panel. El número rojo de «Hoy» cuenta los pendientes sin atender (con 0 no sale). */
export function Pestanas({ pendientes }: { pendientes: number }) {
  const ruta = usePathname()
  return <BarraPestanas pendientes={pendientes} ruta={ruta} />
}

/** La navegación sin leer la dirección (para lo que se pinta antes de tener la sesión). */
export function BarraPestanas({ pendientes, ruta }: { pendientes: number; ruta: string | null }) {
  const enlace = (s: Seccion, clase: string) => (
    <Link key={s.href} href={s.href} className={clase} aria-current={esActiva(ruta, s) ? 'page' : undefined}>
      <Icono nombre={s.icono} />
      <span className={estilos.texto}>{s.texto}</span>
      {s.href === '/hoy' && pendientes > 0 ? (
        <>
          <span className={`tabbar__badge ${estilos.badge}`} aria-hidden="true">
            {pendientes}
          </span>
          <span className="visually-hidden">, {pendientes === 1 ? '1 pendiente' : `${pendientes} pendientes`}</span>
        </>
      ) : null}
    </Link>
  )
  return (
    <>
      <nav className={`tabbar ${estilos.abajo}`} aria-label="Secciones">
        {ABAJO.map((s) => enlace(s, `tabbar__item ${estilos.item}`))}
      </nav>
      <nav className={estilos.lateral} aria-label="Secciones">
        <span className={estilos.marca} aria-hidden="true">
          toBook
        </span>
        <div className={estilos.grupo}>{LATERAL.map((s) => enlace(s, estilos.opcion))}</div>
        <div className={`${estilos.grupo} ${estilos.pie}`}>{LATERAL_PIE.map((s) => enlace(s, estilos.opcion))}</div>
      </nav>
    </>
  )
}
