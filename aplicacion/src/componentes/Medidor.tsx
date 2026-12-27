import type { TurnoConOcupacion } from '@/lib/dominio/cifras'
import { Icono } from './Icono'
import estilos from './Medidor.module.css'

const ESTADO: Record<TurnoConOcupacion['estado'], string | null> = {
  libre: null,
  casi_lleno: 'Casi lleno',
  lleno: 'Lleno',
  bloqueado: 'Bloqueado',
}

/** Medidores de ocupación por turno, lado a lado (hoy.html). */
export function Medidor({ turnos }: { turnos: TurnoConOcupacion[] }) {
  return (
    <div className={`group ${estilos.occ}`} style={{ gridTemplateColumns: `repeat(${Math.max(turnos.length, 1)}, 1fr)` }}>
      {turnos.map((t) => {
        const aviso = ESTADO[t.estado]
        const ancho = Math.min(100, Math.round((t.ocupados / Math.max(t.aforo, 1)) * 100))
        return (
          <div key={t.desde} className={`${estilos.turno} ${aviso ? estilos.lleno : ''}`}>
            <p className={estilos.cabeza}>
              <span className="sub">{t.nombre}</span>
              <span className={estilos.valor}>
                {t.ocupados} de {t.aforo}
              </span>
            </p>
            <div className={estilos.barra} aria-hidden="true">
              <span style={{ width: `${ancho}%` }} />
            </div>
            <p className={`small ${estilos.estado}`}>
              {aviso ? (
                <>
                  <Icono nombre={t.estado === 'bloqueado' ? 'lock' : 'gauge'} pequeno />
                  {aviso}
                </>
              ) : (
                `Quedan ${t.quedan}`
              )}
            </p>
          </div>
        )
      })}
    </div>
  )
}
