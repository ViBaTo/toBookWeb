import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerMesas } from '@/lib/lecturas/mesas'
import { ahora } from '@/lib/dominio/reloj'
import { esFecha, formatearDia, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { turnosDelDia } from '@/lib/dominio/turnos'
import { mapaDelTurno } from '@/lib/dominio/mesas'
import { Cargando } from '@/componentes/Cargando'
import { Icono } from '@/componentes/Icono'
import { Vacio } from '@/componentes/Vacio'
import { MapaMesas } from '@/componentes/MapaMesas'
import estilos from './mesas.module.css'

export const metadata = { title: 'Mesas · toBook' }

type Busqueda = Promise<{ dia?: string; turno?: string; zona?: string }>

export default function Mesas({ searchParams }: { searchParams: Busqueda }) {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoMesas searchParams={searchParams} />
    </Suspense>
  )
}

async function ContenidoMesas({ searchParams }: { searchParams: Busqueda }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const { dia: diaPedido, turno: turnoPedido, zona: zonaPedida } = await searchParams
  const t = ahora()
  const hoy = hoyEnMadrid(t)
  const dia = esFecha(diaPedido) ? diaPedido : hoy
  const datos = await leerMesas(sesion.activo.id, dia)
  if (!datos) redirect('/entrar')
  const dueno = sesion.papel === 'dueno'

  const cabecera = (
    <>
      <p className={`topbar__day ${estilos.dia}`}>
        <Link href="/hoy" className={estilos.volver}>
          <Icono nombre="chev-left" pequeno />
          Hoy
        </Link>
        <time dateTime={dia}>{formatearDia(dia, 'largo')}</time>
      </p>
      <div className={estilos.titulo}>
        <h1 className="large-title">Mesas</h1>
        {dueno && datos.mesas.length > 0 ? (
          <Link href="/mesas/plano" className="btn btn--text">
            Cambiar plano
          </Link>
        ) : null}
      </div>
    </>
  )

  if (datos.mesas.length === 0) {
    return (
      <>
        {cabecera}
        <Vacio
          icono="grid"
          titulo="Aún no hay plano"
          texto={
            dueno
              ? 'Dibuja la sala y la terraza con sus mesas. Desde ese momento toBook dará mesa a cada reserva, también a las que ya tienes.'
              : 'El dueño del local tiene que dibujar el plano con sus mesas.'
          }
        >
          {dueno ? (
            <Link href="/mesas/plano" className="btn btn--primary">
              Dibujar el plano
            </Link>
          ) : null}
        </Vacio>
      </>
    )
  }

  const turnos = turnosDelDia(datos.local, dia)
  if (turnos.length === 0) {
    return (
      <>
        {cabecera}
        <Vacio icono="calendar" titulo="Ese día está cerrado." texto="No hay turnos, así que no hay mesas que enseñar." />
      </>
    )
  }
  // El turno: el pedido; si no, hoy el que está en marcha o el siguiente; otro día, el primero.
  const horaAhora = horaEnMadrid(t)
  const turno =
    turnos.find((x) => x.desde === turnoPedido) ?? (dia === hoy ? turnos.find((x) => x.hasta > horaAhora) : undefined) ?? (dia === hoy ? turnos[turnos.length - 1] : turnos[0])
  const mapa = mapaDelTurno(turno, datos.zonas, datos.mesas, datos.reservas)
  const zona = mapa.zonas.find((z) => z.id === zonaPedida) ?? mapa.zonas.find((z) => z.mesas.length > 0) ?? mapa.zonas[0]
  const enlace = (cambio: { turno?: string; zona?: string }) => {
    const p = new URLSearchParams()
    if (dia !== hoy) p.set('dia', dia)
    p.set('turno', cambio.turno ?? turno.desde)
    if (cambio.zona ?? zona?.id) p.set('zona', (cambio.zona ?? zona?.id) as string)
    return `/mesas?${p.toString()}`
  }

  return (
    <>
      {cabecera}
      {turnos.length > 1 ? (
        <nav className={estilos.turnos} aria-label="Turno">
          {turnos.map((x) => (
            <Link key={x.desde} href={enlace({ turno: x.desde })} className={estilos.turno} aria-current={x.desde === turno.desde ? 'true' : undefined}>
              {x.nombre}
            </Link>
          ))}
        </nav>
      ) : null}
      <p className={`sub ${estilos.resumen}`}>
        {turno.nombre} · {mapa.ocupadas} de {mapa.total} mesas ocupadas
        {mapa.sinMesa.length > 0 ? ` · ${mapa.sinMesa.length === 1 ? '1 reserva sin mesa' : `${mapa.sinMesa.length} reservas sin mesa`}` : ''}
      </p>
      {mapa.zonas.length > 1 ? (
        <nav className={estilos.zonas} aria-label="Zonas">
          {mapa.zonas.map((z) => (
            <Link key={z.id} href={enlace({ zona: z.id })} className={estilos.zona} aria-current={z.id === zona?.id ? 'true' : undefined}>
              {z.nombre} <span>{z.ocupadas} de {z.mesas.length}</span>
            </Link>
          ))}
        </nav>
      ) : null}
      <MapaMesas mapa={mapa} zonaId={zona?.id ?? null} />
    </>
  )
}
