import type { ReactNode } from 'react'
import type { Aviso } from '@/lib/dominio/textos'
import { Icono } from './Icono'
import estilos from './AvisoEnLinea.module.css'

/** Aviso sin caja, con una raya de color a la izquierda (reserva-nueva.html). */
export function AvisoEnLinea({ aviso, children, tono = 'wait' }: { aviso: Aviso; children?: ReactNode; tono?: 'wait' | 'bad' }) {
  return (
    <div className={`${estilos.alert} ${tono === 'bad' ? estilos.bad : ''}`} role="alert">
      <Icono nombre="alert" />
      <div className={estilos.cuerpo}>
        <p className={estilos.titulo}>{aviso.titulo}</p>
        {aviso.lineas.map((l) => (
          <p key={l} className={estilos.linea}>
            {l}
          </p>
        ))}
        {children}
      </div>
    </div>
  )
}
