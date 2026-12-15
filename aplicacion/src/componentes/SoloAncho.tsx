'use client'
import { useEffect, useState, type ReactNode } from 'react'

/**
 * Pinta lo de dentro solo en pantallas anchas (iPad en horizontal, ordenador). En el móvil no
 * llega ni a estar en la página: lo que enseña se ve en su propia pestaña.
 */
export function SoloAncho({ desde = 1024, children }: { desde?: number; children: ReactNode }) {
  const [ancho, setAncho] = useState(false)
  useEffect(() => {
    const m = window.matchMedia(`(min-width: ${desde}px)`)
    const ver = () => setAncho(m.matches)
    ver()
    m.addEventListener('change', ver)
    return () => m.removeEventListener('change', ver)
  }, [desde])
  return ancho ? <>{children}</> : null
}
