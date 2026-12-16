import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { buscarReservas, leerDia } from '@/lib/lecturas/dia'
import { ahora } from '@/lib/dominio/reloj'
import { esFecha, formatearDia, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { agruparDia } from '@/lib/dominio/dia'
import { cifrasDelDia } from '@/lib/dominio/cifras'
import { estadoVisible, idsSustituidos } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { BotonReservaNueva } from '@/componentes/BotonReservaNueva'
import { Cargando } from '@/componentes/Cargando'
import { FilaReserva } from '@/componentes/FilaReserva'
import { ListaDelDia } from '@/componentes/ListaDelDia'
import { Medidor } from '@/componentes/Medidor'
import { TiraDeDias } from '@/componentes/TiraDeDias'
import { Vacio } from '@/componentes/Vacio'
import { Icono } from '@/componentes/Icono'
import { Semana } from '@/componentes/Semana'
import { SoloAncho } from '@/componentes/SoloAncho'
import estilos from './reservas.module.css'

export const metadata = { title: 'Reservas · toBook' }

type Busqueda = Promise<{ dia?: string; q?: string }>

export default function Reservas({ searchParams }: { searchParams: Busqueda }) {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoReservas searchParams={searchParams} />
    </Suspense>
  )
}

async function ContenidoReservas({ searchParams }: { searchParams: Busqueda }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const { dia: diaPedido, q } = await searchParams
  const t = ahora()
  const hoy = hoyEnMadrid(t)
  const dia = esFecha(diaPedido) ? diaPedido : hoy
  const texto = (q ?? '').trim()

  return (
    <div className={`ancho ${estilos.columnas}`}>
      <div className={estilos.principal}>
      <div className={estilos.titulo}>
        <h1 className="large-title">Reservas</h1>
        {!texto && dia >= hoy ? <BotonReservaNueva hoy={hoy} horaAhora={horaEnMadrid(t)} dia={dia} /> : null}
      </div>
      <form className={estilos.buscar} role="search" action="/reservas">
        <Icono nombre="search" pequeno />
        <label className="visually-hidden" htmlFor="q">
          Buscar por nombre o teléfono
        </label>
        <input id="q" name="q" type="search" placeholder="Buscar por nombre o teléfono" defaultValue={texto} className={estilos.campo} enterKeyHint="search" />
        {!texto && dia !== hoy ? <input type="hidden" name="dia" value={dia} /> : null}
      </form>
      {texto ? <Resultados localId={sesion.activo.id} texto={texto} /> : <Dia localId={sesion.activo.id} dia={dia} hoy={hoy} />}
      </div>
      {texto ? null : (
        <SoloAncho>
          <aside className={estilos.lado}>
            <Semana localId={sesion.activo.id} dia={dia} hoy={hoy} />
          </aside>
        </SoloAncho>
      )}
    </div>
  )
}

async function Resultados({ localId, texto }: { localId: string; texto: string }) {
  const encontradas = await buscarReservas(localId, texto)
  const sustituidos = idsSustituidos(encontradas)
  const filas = encontradas.map((r) => ({ r, e: estadoVisible(r, sustituidos) })).filter((x) => x.e !== 'cambiada')
  if (!filas.length) return <Vacio icono="search" titulo="No hay reservas con ese nombre o teléfono." />
  return (
    <section aria-label="Resultados">
      <h2 className="section-title">{filas.length === 1 ? '1 reserva' : `${filas.length} reservas`}</h2>
      <ul className="group">
        {filas.map(({ r, e }) => (
          <FilaReserva key={r.id} reserva={r} estado={e === 'cambiada' ? 'cancelada' : e} enlace={`/reservas/${r.id}`} conDia={formatearDia(r.fecha, 'corto')} />
        ))}
      </ul>
    </section>
  )
}

async function Dia({ localId, dia, hoy }: { localId: string; dia: string; hoy: string }) {
  const datos = await leerDia(localId, dia)
  if (!datos) redirect('/entrar')
  const cifras = cifrasDelDia(datos.local, dia, datos.reservas, datos.bloqueos)
  const grupos = agruparDia(datos.local, dia, datos.reservas, datos.bloqueos)
  const hay = grupos.some((g) => g.filas.length)
  return (
    <>
      <TiraDeDias dia={dia} hoy={hoy} />
      <p className={`sub ${estilos.diaLargo}`}>
        <time dateTime={dia}>{formatearDia(dia, 'largo')}</time>
        {hay ? ` · ${cifras.reservas === 1 ? '1 reserva' : `${cifras.reservas} reservas`} · ${personas(cifras.personas)}` : ''}
      </p>
      {cifras.cerrado && !hay ? (
        <Vacio icono="calendar" titulo="Ese día está cerrado." />
      ) : cifras.cerrado ? (
        <>
          <p className="sub" role="status">
            Ese día está cerrado, pero hay reservas apuntadas.
          </p>
          <ListaDelDia grupos={grupos} />
        </>
      ) : (
        <>
          <Medidor turnos={cifras.turnos} />
          {hay ? <ListaDelDia grupos={grupos} /> : <Vacio icono="calendar" titulo="No hay reservas este día" />}
        </>
      )}
    </>
  )
}
