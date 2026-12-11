import Link from 'next/link'
import type { ReactNode } from 'react'
import { estadoDelDia, porcentaje, type CifrasDia } from '@/lib/dominio/cifras'
import { personas } from '@/lib/dominio/textos'
import { Icono } from './Icono'
import estilos from './Cifras.module.css'

/** Fila de cifras grandes: número arriba y palabra debajo. */
export function Numeros({ items }: { items: Array<{ valor: ReactNode; texto: string }> }) {
  return (
    <dl className={`group ${estilos.numeros}`} style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      {items.map((i) => (
        <div key={i.texto} className={estilos.numero}>
          <dt className="small">{i.texto}</dt>
          <dd className={estilos.valor}>{i.valor}</dd>
        </div>
      ))}
    </dl>
  )
}

export function reservasTexto(n: number) {
  return n === 1 ? '1 reserva' : `${n} reservas`
}

/** Una fila por día: reservas y personas, y la ocupación con barra y palabra. */
export function FilaDia({ dia, etiqueta, href }: { dia: Pick<CifrasDia, 'cerrado' | 'ocupacion' | 'reservas' | 'personas' | 'aforo'>; etiqueta: string; href?: string }) {
  const estado = estadoDelDia(dia)
  const ancho = Math.min(100, Math.round(dia.ocupacion * 100))
  const cuerpo = (
    <>
      <span className={estilos.diaNombre}>{etiqueta}</span>
      <span className={estilos.diaDatos}>
        <span className="sub">{dia.cerrado ? 'Cerrado' : `${reservasTexto(dia.reservas)} · ${personas(dia.personas)}`}</span>
        {dia.cerrado ? null : (
          <span className={estilos.barra} aria-hidden="true">
            <span style={{ width: `${ancho}%` }} data-lleno={dia.ocupacion > 0.9 || undefined} />
          </span>
        )}
      </span>
      <span className={estilos.diaPct}>
        {dia.cerrado ? '' : porcentaje(dia.ocupacion)}
        {estado && !dia.cerrado ? <span className={estilos.palabra}>{estado}</span> : null}
      </span>
      {href ? <Icono nombre="chev-right" pequeno /> : null}
    </>
  )
  return <li>{href ? <Link href={href} className={estilos.dia}>{cuerpo}</Link> : <div className={estilos.dia}>{cuerpo}</div>}</li>
}
