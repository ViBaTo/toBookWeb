import Link from 'next/link'
import type { ReactNode } from 'react'
import { Icono } from './Icono'
import estilos from './FilaEnlace.module.css'

export function FilaEnlace({ href, children, dato }: { href: string; children: ReactNode; dato?: ReactNode }) {
  return (
    <li>
      <Link href={href} className={estilos.fila}>
        <span className={estilos.texto}>{children}</span>
        {dato ? <span className={`sub ${estilos.dato}`}>{dato}</span> : null}
        <Icono nombre="chev-right" pequeno />
      </Link>
    </li>
  )
}
