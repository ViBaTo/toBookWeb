'use client'
import { useEffect, useRef } from 'react'
import estilos from './AvisoDeshacer.module.css'

export const DURA_MS = 6000

/** «Marcado como hecho · Deshacer»: dura 6 s y el foco pasa a «Deshacer». */
export function AvisoDeshacer({ texto, alDeshacer, alAcabar }: { texto: string; alDeshacer?: () => void; alAcabar: () => void }) {
  const boton = useRef<HTMLButtonElement>(null)
  const usado = useRef(false)
  const acabar = useRef(alAcabar)
  useEffect(() => {
    acabar.current = alAcabar
  }, [alAcabar])
  useEffect(() => {
    boton.current?.focus()
    const t = setTimeout(() => acabar.current(), DURA_MS)
    return () => clearTimeout(t)
  }, [texto])
  return (
    <div className={estilos.toast} role="status">
      <span>{texto}</span>
      {alDeshacer ? (
        <button
          ref={boton}
          type="button"
          onClick={() => {
            if (usado.current) return
            usado.current = true
            alDeshacer()
            acabar.current()
          }}
        >
          Deshacer
        </button>
      ) : null}
    </div>
  )
}
