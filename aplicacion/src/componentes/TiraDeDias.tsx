import Link from 'next/link'
import { diaCorto, lunesDe, sumarDias } from '@/lib/dominio/fechas'
import { Icono } from './Icono'
import estilos from './TiraDeDias.module.css'

/** Tira de 7 días (de lunes a domingo) con flechas de semana. El día va en la dirección. */
export function TiraDeDias({ dia, hoy, ruta = '/reservas' }: { dia: string; hoy: string; ruta?: string }) {
  const lunes = lunesDe(dia)
  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i))
  return (
    <nav className={estilos.tira} aria-label="Elegir día">
      <Link href={`${ruta}?dia=${sumarDias(lunes, -7)}`} className={estilos.flecha} aria-label="Semana anterior">
        <Icono nombre="chev-left" />
      </Link>
      <ol className={estilos.dias}>
        {dias.map((d) => {
          const c = diaCorto(d)
          return (
            <li key={d}>
              <Link href={`${ruta}?dia=${d}`} className={estilos.dia} aria-current={d === dia ? 'date' : undefined} data-hoy={d === hoy || undefined}>
                <span className={estilos.semana}>{c.semana}</span>
                <span className={estilos.numero}>{c.numero}</span>
              </Link>
            </li>
          )
        })}
      </ol>
      <Link href={`${ruta}?dia=${sumarDias(lunes, 7)}`} className={estilos.flecha} aria-label="Semana siguiente">
        <Icono nombre="chev-right" />
      </Link>
    </nav>
  )
}
