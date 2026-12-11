import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerDia } from '@/lib/lecturas/dia'
import { ahora } from '@/lib/dominio/reloj'
import { formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { agruparDia, enCuanto, loProximo } from '@/lib/dominio/dia'
import { cifrasDelDia } from '@/lib/dominio/cifras'
import { origenVisible } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { BotonReservaNueva } from '@/componentes/BotonReservaNueva'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { Icono } from '@/componentes/Icono'
import { ListaDelDia } from '@/componentes/ListaDelDia'
import { Medidor } from '@/componentes/Medidor'
import { Pendientes } from '@/componentes/Pendientes'
import { Vacio } from '@/componentes/Vacio'
import estilos from './hoy.module.css'

export const metadata = { title: 'Hoy · toBook' }

export default function Hoy() {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoHoy />
    </Suspense>
  )
}

async function ContenidoHoy() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const t = ahora()
  const hoy = hoyEnMadrid(t)
  const datos = await leerDia(sesion.activo.id, hoy)
  if (!datos) redirect('/entrar')
  const cifras = cifrasDelDia(datos.local, hoy, datos.reservas, datos.bloqueos)
  const grupos = agruparDia(datos.local, hoy, datos.reservas, datos.bloqueos)
  const hayReservas = grupos.some((g) => g.filas.length > 0)
  const proxima = loProximo(datos.reservas, hoy, t)
  const horaAhora = horaEnMadrid(t)

  return (
    <>
      <p className={`topbar__day ${estilos.dia}`}>
        <time dateTime={hoy}>{formatearDia(hoy, 'largo')}</time>
      </p>
      <div className={estilos.titulo}>
        <h1 className="large-title">Hoy</h1>
        {hayReservas && !cifras.cerrado ? <BotonReservaNueva hoy={hoy} horaAhora={horaAhora} dia={hoy} /> : null}
      </div>

      {cifras.cerrado && !hayReservas ? (
        <>
          <Vacio icono="calendar" titulo="Hoy está cerrado." texto="No hay turnos hoy. El agente ofrece otro día a quien llame." />
          <Pendientes pendientes={datos.pendientes} />
        </>
      ) : (
        <>
          {cifras.cerrado ? (
            // Cerrado, pero con reservas de antes del cierre: se enseñan para poder llamar y moverlas.
            <p className={`small ${estilos.resumen}`} role="status">
              Hoy está cerrado, pero hay reservas apuntadas.
            </p>
          ) : (
            <section aria-labelledby="ocupacion-t">
              <h2 className="visually-hidden" id="ocupacion-t">
                Ocupación
              </h2>
              <Medidor turnos={cifras.turnos} />
              <p className={`small ${estilos.resumen}`}>
                {cifras.reservas === 1 ? '1 reserva' : `${cifras.reservas} reservas`} · {personas(cifras.personas)}
                {' · '}
                <Link href="/cifras" className={estilos.enlace}>
                  Ver cifras
                </Link>
                {' · '}
                <Link href="/mesas" className={estilos.enlace}>
                  Ver mesas
                </Link>
              </p>
            </section>
          )}

          <Pendientes pendientes={datos.pendientes} />

          {proxima ? (
            <section aria-labelledby="proxima-t">
              <h2 className="section-title" id="proxima-t">
                Lo próximo
              </h2>
              <Link className={estilos.proxima} href={`/reservas/${proxima.reserva.id}`}>
                <span className={estilos.proximaArriba}>
                  <span className="sub">{enCuanto(proxima.minutos)}</span>
                  <Etiqueta estado="confirmada" />
                </span>
                <span className={estilos.proximaMedio}>
                  <time className={estilos.proximaHora}>{hhmm(proxima.reserva.hora)}</time>
                  <span className={estilos.proximaNombre}>{proxima.reserva.nombre}</span>
                </span>
                <span className={estilos.proximaMeta}>
                  <span className="sub">{personas(proxima.reserva.comensales)}</span>
                  <span className="row-res__src">
                    <Icono nombre={proxima.reserva.origen === 'personal' ? 'person' : 'wave'} />
                    {origenVisible(proxima.reserva.origen)}
                  </span>
                </span>
                {proxima.reserva.notas ? <span className={`sub ${estilos.proximaNota}`}>{proxima.reserva.notas}</span> : null}
              </Link>
            </section>
          ) : null}

          {hayReservas ? (
            <ListaDelDia grupos={grupos} />
          ) : (
            <Vacio icono="calendar" titulo="Hoy no hay reservas" texto="Las que coja el agente o apuntes tú aparecerán aquí al momento.">
              <BotonReservaNueva hoy={hoy} horaAhora={horaAhora} dia={hoy} forma="bloque" />
            </Vacio>
          )}
        </>
      )}
    </>
  )
}
