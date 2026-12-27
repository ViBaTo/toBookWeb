import Link from 'next/link'
import { hhmm } from '@/lib/dominio/fechas'
import { avisoWhatsapp, origenVisible, type EstadoVisible } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import type { Reserva } from '@/lib/dominio/tipos'
import { Etiqueta } from './Etiqueta'
import { Icono } from './Icono'
import estilos from './FilaReserva.module.css'

export function FilaReserva({ reserva, estado, enlace, conDia }: { reserva: Reserva; estado: EstadoVisible; enlace: string; conDia?: string }) {
  const cancelada = estado === 'cancelada'
  const whatsapp = avisoWhatsapp(reserva)
  return (
    <li className={`row-res ${estilos.fila} ${cancelada ? 'row-res--cancelled' : ''}`} data-estado={estado}>
      <time className="row-res__time">{hhmm(reserva.hora)}</time>
      <div className="row-res__body">
        <p className="row-res__name">
          <Link href={enlace} className={estilos.enlace}>
            {reserva.nombre}
          </Link>
        </p>
        <p className="row-res__meta">
          {conDia ? `${conDia} · ` : ''}
          {personas(reserva.comensales)}
        </p>
        {reserva.notas ? <p className="row-res__note">{reserva.notas}</p> : null}
        {whatsapp ? (
          <p className={`${estilos.whatsapp} ${estilos[whatsapp.tono]}`} data-whatsapp={reserva.respuesta_cliente ?? 'enviado'}>
            {whatsapp.texto}
          </p>
        ) : null}
        <div className="row-foot">
          <span className="row-res__src">
            <Icono nombre={reserva.origen === 'personal' ? 'person' : 'wave'} />
            {origenVisible(reserva.origen)}
          </span>
          <Etiqueta estado={estado} />
        </div>
      </div>
    </li>
  )
}
