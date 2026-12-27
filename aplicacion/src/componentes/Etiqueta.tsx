import type { EstadoVisible } from '@/lib/dominio/reservas'
import { Icono, type NombreIcono } from './Icono'

const ESTADOS: Record<Exclude<EstadoVisible, 'cambiada'>, { clase: string; icono: NombreIcono; palabra: string }> = {
  confirmada: { clase: 'tag--ok', icono: 'check', palabra: 'Confirmada' },
  sin_confirmar: { clase: 'tag--wait', icono: 'clock', palabra: 'Sin confirmar' },
  cancelada: { clase: 'tag--bad', icono: 'x', palabra: 'Cancelada' },
  no_presentado: { clase: 'tag--noshow', icono: 'noshow', palabra: 'No se presentó' },
}

export function Etiqueta({ estado }: { estado: EstadoVisible }) {
  const e = ESTADOS[estado === 'cambiada' ? 'cancelada' : estado]
  return (
    <span className={`tag ${e.clase}`}>
      <Icono nombre={e.icono} />
      {e.palabra}
    </span>
  )
}
