'use client'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import estilos from './ListaDetalle.module.css'

/**
 * Lista a la izquierda y ficha a la derecha (iPad en horizontal y ordenador). En el móvil se ve
 * una cosa cada vez: la lista en `base` y la ficha en `base/…`, como dos pantallas.
 */
export function ListaDetalle({ base, lista, vacio, children }: { base: string; lista: ReactNode; vacio: ReactNode; children: ReactNode }) {
  const ruta = usePathname()
  const conFicha = !!ruta && ruta !== base && ruta.startsWith(`${base}/`)
  return (
    <div className={`ancho ${estilos.marco}`} data-ficha={conFicha ? 'si' : 'no'}>
      <div className={estilos.lista}>{lista}</div>
      <div className={estilos.ficha}>{conFicha ? children : <div className={estilos.vacio}>{vacio}</div>}</div>
    </div>
  )
}
