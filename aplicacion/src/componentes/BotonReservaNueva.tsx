'use client'
import { useState } from 'react'
import { AvisoDeshacer } from './AvisoDeshacer'
import { Icono } from './Icono'
import { ReservaNueva } from './ReservaNueva'
import estilos from './BotonReservaNueva.module.css'

/** «+» junto al título (o el botón azul del día vacío) y la hoja de reserva nueva. */
export function BotonReservaNueva({ hoy, horaAhora, dia, forma = 'mas' }: { hoy: string; horaAhora: string; dia: string; forma?: 'mas' | 'bloque' }) {
  const [abierta, setAbierta] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  return (
    <>
      {forma === 'mas' ? (
        <button type="button" className={estilos.mas} aria-label="Reserva nueva" title="Reserva nueva" onClick={() => setAbierta(true)}>
          <Icono nombre="plus" />
        </button>
      ) : (
        <button type="button" className="btn btn--primary" onClick={() => setAbierta(true)}>
          Añadir reserva
        </button>
      )}
      {abierta ? (
        <ReservaNueva
          hoy={hoy}
          horaAhora={horaAhora}
          diaInicial={dia}
          alCerrar={() => setAbierta(false)}
          alGuardar={(t) => {
            setAbierta(false)
            setAviso(t)
          }}
        />
      ) : null}
      {aviso ? <AvisoDeshacer texto={aviso} alAcabar={() => setAviso(null)} /> : null}
    </>
  )
}
