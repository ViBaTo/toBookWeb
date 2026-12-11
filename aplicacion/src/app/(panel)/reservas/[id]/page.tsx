import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerReserva } from '@/lib/lecturas/dia'
import { ahora } from '@/lib/dominio/reloj'
import { formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { estadoVisible, idsSustituidos, llamadaDeReserva, origenVisible, reservaViva } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { FichaAcciones } from '@/componentes/FichaAcciones'
import { Vacio } from '@/componentes/Vacio'
import estilos from './ficha.module.css'

export const metadata = { title: 'Reserva · toBook' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default function Ficha({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Cargando filas={4} />}>
      <ContenidoFicha params={params} />
    </Suspense>
  )
}

async function ContenidoFicha({ params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const { id } = await params
  const datos = UUID.test(id) ? await leerReserva(sesion.activo.id, id) : null
  if (!datos) return <Vacio icono="calendar" titulo="No existe esa reserva." texto="Puede que sea de otro local o que se haya borrado." />
  const viva = reservaViva(datos.cadena, id)
  // Una fila vieja de un cambio: se enseña la reserva como está ahora.
  if (viva && viva.id !== id) redirect(`/reservas/${viva.id}`)
  const r = datos.reserva
  const estado = estadoVisible(r, idsSustituidos(datos.cadena))
  const t = ahora()
  const hoy = hoyEnMadrid(t)
  const horaAhora = horaEnMadrid(t)
  const yaPaso = r.fecha < hoy || (r.fecha === hoy && hhmm(r.hora) <= horaAhora)
  const llamada = llamadaDeReserva(datos.cadena, r.id)

  return (
    <>
      <h1 className="large-title">{r.nombre}</h1>
      <p className={estilos.estado}>
        <Etiqueta estado={estado === 'cambiada' ? 'cancelada' : estado} />
      </p>
      <dl className={`group ${estilos.datos}`}>
        <div className="field">
          <dt className="field__label">Día</dt>
          <dd className="field__value">{formatearDia(r.fecha, 'largo')}</dd>
        </div>
        <div className="field">
          <dt className="field__label">Hora</dt>
          <dd className="field__value">{hhmm(r.hora)}</dd>
        </div>
        <div className="field">
          <dt className="field__label">Personas</dt>
          <dd className="field__value">{personas(r.comensales)}</dd>
        </div>
        <div className="field">
          <dt className="field__label">Teléfono</dt>
          <dd className="field__value">{r.telefono ? <a href={`tel:${r.telefono}`}>{r.telefono}</a> : 'Sin teléfono'}</dd>
        </div>
        <div className="field">
          <dt className="field__label">Origen</dt>
          <dd className="field__value">{origenVisible(r.origen)}</dd>
        </div>
      </dl>
      <FichaAcciones reserva={r} estado={estado} yaPaso={yaPaso} hoy={hoy} horaAhora={horaAhora} llamada={llamada} />
    </>
  )
}
