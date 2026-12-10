'use client'
import { useState } from 'react'
import type { GrupoTurno } from '@/lib/dominio/dia'
import { FilaReserva } from './FilaReserva'
import estilos from './ListaDelDia.module.css'

type Filtro = 'todas' | 'sin_confirmar' | 'canceladas'

/** Filtros («Todas», «Sin confirmar», «Canceladas») y los turnos con cabecera pegajosa. */
export function ListaDelDia({ grupos, titulo = 'Reservas' }: { grupos: GrupoTurno[]; titulo?: string }) {
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const todas = grupos.flatMap((g) => g.filas)
  const cuenta = {
    todas: todas.length,
    sin_confirmar: todas.filter((f) => f.estado === 'sin_confirmar').length,
    canceladas: todas.filter((f) => f.estado === 'cancelada').length,
  }
  const pasa = (e: string) => filtro === 'todas' || (filtro === 'sin_confirmar' ? e === 'sin_confirmar' : e === 'cancelada')
  const boton = (f: Filtro, texto: string) => (
    <button type="button" className={estilos.chip} aria-pressed={filtro === f} onClick={() => setFiltro(f)}>
      {texto} <span>{cuenta[f]}</span>
    </button>
  )

  return (
    <section aria-labelledby="lista-reservas">
      <h2 className="section-title" id="lista-reservas">
        {titulo}
      </h2>
      <div className={estilos.chips} role="group" aria-label="Filtrar reservas">
        {boton('todas', 'Todas')}
        {boton('sin_confirmar', 'Sin confirmar')}
        {boton('canceladas', 'Canceladas')}
      </div>
      {grupos.map((g) => {
        const filas = g.filas.filter((f) => pasa(f.estado))
        if (filtro !== 'todas' && filas.length === 0) return null
        const id = `turno-${g.desde || 'fuera'}`
        const reservasVivas = g.filas.filter((f) => f.estado === 'confirmada' || f.estado === 'no_presentado').length
        return (
          <section key={id} className={estilos.turno} aria-labelledby={id}>
            <div className={estilos.cabeza}>
              <h3 id={id}>{g.nombre}</h3>
              <p className="small">
                {reservasVivas === 1 ? '1 reserva' : `${reservasVivas} reservas`}
                {g.ocupacion ? ` · ${g.ocupacion.estado === 'bloqueado' ? 'Bloqueado · ' : ''}${g.ocupacion.ocupados} de ${g.ocupacion.aforo}` : ''}
              </p>
            </div>
            {filas.length ? (
              <ul className="group">
                {filas.map((f) => (
                  <FilaReserva key={f.reserva.id} reserva={f.reserva} estado={f.estado} enlace={`/reservas/${f.reserva.id}`} />
                ))}
              </ul>
            ) : (
              <p className={`sub ${estilos.nada}`}>Sin reservas en este turno.</p>
            )}
          </section>
        )
      })}
    </section>
  )
}
