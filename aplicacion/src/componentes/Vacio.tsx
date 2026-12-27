import type { ReactNode } from 'react'
import { Icono, type NombreIcono } from './Icono'
import estilos from './Vacio.module.css'

export function Vacio({ icono, titulo, texto, children }: { icono: NombreIcono; titulo: string; texto?: string; children?: ReactNode }) {
  return (
    <div className={estilos.vacio}>
      <Icono nombre={icono} />
      <p className={estilos.titulo}>{titulo}</p>
      {texto ? <p className="sub">{texto}</p> : null}
      {children}
    </div>
  )
}
