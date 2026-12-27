import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerDia, leerReserva } from '@/lib/lecturas/dia'
import { agruparDia } from '@/lib/dominio/dia'
import { ahora } from '@/lib/dominio/reloj'
import { formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { avisoWhatsapp, estadoVisible, idsSustituidos, llamadaDeReserva, origenVisible, reservaViva } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { FichaAcciones } from '@/componentes/FichaAcciones'
import { Vacio } from '@/componentes/Vacio'
import { ListaDelDia } from '@/componentes/ListaDelDia'
import { SoloAncho } from '@/componentes/SoloAncho'
import Link from 'next/link'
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
    <div className={`ancho ${estilos.columnas}`}>
      <SoloAncho>
        <aside className={estilos.dia} aria-label="Las reservas de ese día">
          <p className={estilos.diaTitulo}>
            <Link href={`/reservas?dia=${r.fecha}`}>{formatearDia(r.fecha, 'largo')}</Link>
          </p>
          <DiaDeLaReserva localId={sesion.activo.id} fecha={r.fecha} />
        </aside>
      </SoloAncho>
      <div className={estilos.ficha}>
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
        {avisoWhatsapp(r) ? (
          <div className="field">
            <dt className="field__label">WhatsApp</dt>
            <dd className="field__value">{avisoWhatsapp(r)?.texto}</dd>
          </div>
        ) : null}
      </dl>
      <FichaAcciones reserva={r} estado={estado} yaPaso={yaPaso} hoy={hoy} horaAhora={horaAhora} llamada={llamada} />
      </div>
    </div>
  )
}

/** En pantalla ancha, al lado de la ficha: el resto de reservas de ese día, para saltar de una a otra. */
async function DiaDeLaReserva({ localId, fecha }: { localId: string; fecha: string }) {
  const datos = await leerDia(localId, fecha)
  if (!datos) return null
  return <ListaDelDia grupos={agruparDia(datos.local, fecha, datos.reservas, datos.bloqueos)} titulo="Ese día" />
}
