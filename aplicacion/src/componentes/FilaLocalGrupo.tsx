'use client'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { cambiarLocal } from '@/acciones/local'
import { estadoDelDia, porcentaje, type FilaGrupo } from '@/lib/dominio/cifras'
import { personas } from '@/lib/dominio/textos'
import { Icono } from './Icono'
import estilos from '@/app/(panel)/cifras/cifras.module.css'

/** Un local en la vista de grupo: tocarlo lo hace activo y abre su día. */
export function FilaLocalGrupo({ fila }: { fila: FilaGrupo }) {
  const router = useRouter()
  const [ocupado, empezar] = useTransition()
  const { hoy } = fila
  const estado = estadoDelDia(hoy)
  return (
    <li>
      <button
        type="button"
        className={estilos.local}
        disabled={ocupado}
        onClick={() =>
          empezar(async () => {
            const r = await cambiarLocal(fila.local.id)
            if (r.ok) router.push('/hoy')
          })
        }
      >
        <span className={estilos.localDatos}>
          <span className={estilos.localNombre}>{fila.local.nombre}</span>
          <span className="sub">{hoy.cerrado ? 'Cerrado hoy' : `${hoy.reservas === 1 ? '1 reserva' : `${hoy.reservas} reservas`} · ${personas(hoy.personas)}`}</span>
          {hoy.cerrado ? null : (
            <span className={estilos.barra} aria-hidden="true">
              <span style={{ width: `${Math.min(100, Math.round(hoy.ocupacion * 100))}%` }} data-lleno={hoy.ocupacion > 0.9 || undefined} />
            </span>
          )}
          {fila.pendientes ? <span className={estilos.pend}>{fila.pendientes === 1 ? '1 pendiente' : `${fila.pendientes} pendientes`}</span> : null}
        </span>
        <span className={estilos.pct}>
          {hoy.cerrado ? '' : porcentaje(hoy.ocupacion)}
          {estado && !hoy.cerrado ? <span className={estilos.palabra}>{estado}</span> : null}
        </span>
        <Icono nombre="chev-right" pequeno />
      </button>
    </li>
  )
}
