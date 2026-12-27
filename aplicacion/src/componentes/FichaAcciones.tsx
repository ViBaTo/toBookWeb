'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cancelarReserva, guardarDatosReserva, marcarNoPresentado, reactivarReserva } from '@/acciones/reservas'
import type { EstadoVisible } from '@/lib/dominio/reservas'
import type { Reserva } from '@/lib/dominio/tipos'
import { AvisoDeshacer } from './AvisoDeshacer'
import { Icono } from './Icono'
import { ReservaNueva } from './ReservaNueva'
import estilos from './FichaAcciones.module.css'

type Props = { reserva: Reserva; estado: EstadoVisible; yaPaso: boolean; hoy: string; horaAhora: string; llamada: string | null }

export function FichaAcciones({ reserva, estado, yaPaso, hoy, horaAhora, llamada }: Props) {
  const router = useRouter()
  const [ocupado, empezar] = useTransition()
  const [cambiando, setCambiando] = useState(false)
  const [nota, setNota] = useState(reserva.notas ?? '')
  const [editandoNota, setEditandoNota] = useState(false)
  const [aviso, setAviso] = useState<{ texto: string; deshacer?: () => void } | null>(null)
  const viva = estado === 'confirmada' || estado === 'no_presentado'

  const cancelar = () =>
    empezar(async () => {
      const r = await cancelarReserva(reserva.id)
      if (!r.ok) return setAviso({ texto: r.texto })
      setAviso({
        texto: 'Reserva cancelada',
        deshacer: () =>
          empezar(async () => {
            const d = await reactivarReserva(reserva.id, true)
            setAviso({ texto: d.ok ? 'Reserva recuperada' : d.texto })
            router.refresh()
          }),
      })
      router.refresh()
    })

  const recuperar = () =>
    empezar(async () => {
      const d = await reactivarReserva(reserva.id)
      setAviso({ texto: d.ok ? 'Reserva recuperada' : d.texto })
      router.refresh()
    })

  const noVino = (valor: boolean) =>
    empezar(async () => {
      const r = await marcarNoPresentado(reserva.id, valor)
      if (!r.ok) setAviso({ texto: r.texto })
      router.refresh()
    })

  const guardarNota = () =>
    empezar(async () => {
      const r = await guardarDatosReserva(reserva.id, { notas: nota })
      if (r.ok) {
        setEditandoNota(false)
        setAviso({ texto: 'Nota guardada' })
      } else setAviso({ texto: r.texto })
      router.refresh()
    })

  return (
    <>
      <section aria-labelledby="nota-t">
        <h2 className="section-title" id="nota-t">
          Nota
        </h2>
        {editandoNota ? (
          <div className="group">
            <label className="field field--stack">
              <span className="visually-hidden">Nota</span>
              <textarea className={`field__input ${estilos.area}`} value={nota} onChange={(e) => setNota(e.target.value)} maxLength={500} autoFocus />
            </label>
          </div>
        ) : (
          <p className={estilos.nota}>{reserva.notas || 'Sin nota.'}</p>
        )}
        {estado !== 'cancelada' ? (
          editandoNota ? (
            <div className={estilos.fila}>
              <button type="button" className="btn btn--secondary" onClick={() => (setEditandoNota(false), setNota(reserva.notas ?? ''))}>
                Cancelar
              </button>
              <button type="button" className="btn btn--secondary" disabled={ocupado} onClick={guardarNota}>
                Guardar nota
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn--text" onClick={() => setEditandoNota(true)}>
              Editar nota
            </button>
          )
        ) : null}
      </section>

      {viva && yaPaso ? (
        <div className={`group ${estilos.interruptor}`}>
          <label className="field">
            <span className="field__label">No se presentó</span>
            <input type="checkbox" role="switch" className={estilos.switch} checked={estado === 'no_presentado'} disabled={ocupado} onChange={(e) => noVino(e.target.checked)} />
          </label>
        </div>
      ) : null}

      <div className={estilos.botones}>
        {reserva.telefono ? (
          <a className="btn btn--secondary btn--block" href={`tel:${reserva.telefono}`}>
            <Icono nombre="phone" pequeno />
            Llamar
          </a>
        ) : null}
        {llamada ? (
          <Link className="btn btn--secondary btn--block" href={`/llamadas/${encodeURIComponent(llamada)}`}>
            Ver su llamada
          </Link>
        ) : null}
        {viva && !yaPaso ? (
          <button type="button" className="btn btn--secondary btn--block" onClick={() => setCambiando(true)}>
            Cambiar
          </button>
        ) : null}
        {viva && !yaPaso ? (
          <button type="button" className={`btn btn--secondary btn--block ${estilos.peligro}`} disabled={ocupado} onClick={cancelar}>
            Cancelar reserva
          </button>
        ) : null}
        {estado === 'cancelada' && !yaPaso ? (
          <button type="button" className="btn btn--secondary btn--block" disabled={ocupado} onClick={recuperar}>
            Recuperar reserva
          </button>
        ) : null}
      </div>

      {cambiando ? (
        <ReservaNueva
          hoy={hoy}
          horaAhora={horaAhora}
          diaInicial={reserva.fecha}
          reserva={reserva}
          alCerrar={() => setCambiando(false)}
          alGuardar={(t) => {
            setCambiando(false)
            setAviso({ texto: t })
          }}
        />
      ) : null}
      {aviso ? <AvisoDeshacer texto={aviso.texto} alDeshacer={aviso.deshacer} alAcabar={() => setAviso(null)} /> : null}
    </>
  )
}
