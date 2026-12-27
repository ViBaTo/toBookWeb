'use client'
import { useEffect, useRef, type ReactNode } from 'react'
import estilos from './Hoja.module.css'

/** Hoja que sube: diálogo modal, foco atrapado, Escape la cierra y el foco vuelve a quien la abrió. */
export function Hoja({ titulo, alCerrar, pie, children, cerrarTexto = 'Cerrar' }: { titulo: string; alCerrar: () => void; pie?: ReactNode; children: ReactNode; cerrarTexto?: string }) {
  const caja = useRef<HTMLDivElement>(null)
  const cerrar = useRef(alCerrar)
  useEffect(() => {
    cerrar.current = alCerrar
  }, [alCerrar])

  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null
    const nodo = caja.current
    const enfocables = () =>
      Array.from(nodo?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter((e) => !e.hasAttribute('disabled'))
    enfocables()[0]?.focus()
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        cerrar.current()
      } else if (e.key === 'Tab') {
        const lista = enfocables()
        if (!lista.length) return
        const primero = lista[0]
        const ultimo = lista[lista.length - 1]
        if (e.shiftKey && document.activeElement === primero) {
          e.preventDefault()
          ultimo.focus()
        } else if (!e.shiftKey && document.activeElement === ultimo) {
          e.preventDefault()
          primero.focus()
        }
      }
    }
    document.addEventListener('keydown', tecla)
    const desplazamiento = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', tecla)
      document.body.style.overflow = desplazamiento
      previo?.focus?.()
    }
  }, [])

  return (
    <>
      <div className="sheet-backdrop" onClick={() => cerrar.current()} aria-hidden="true" />
      <div ref={caja} className={`sheet ${estilos.hoja}`} role="dialog" aria-modal="true" aria-label={titulo}>
        <div className={estilos.cabeza}>
          <button type="button" className={`btn btn--text ${estilos.cerrar}`} onClick={() => cerrar.current()}>
            {cerrarTexto}
          </button>
          <h2 className={estilos.titulo}>{titulo}</h2>
          <span />
        </div>
        <div className={estilos.cuerpo}>{children}</div>
        {pie ? <div className={`sheet__footer ${estilos.pie}`}>{pie}</div> : null}
      </div>
    </>
  )
}
