import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerDia, leerRecientes } from '@/lib/lecturas/dia'
import { leerMesas } from '@/lib/lecturas/mesas'
import { mapaDelTurno } from '@/lib/dominio/mesas'
import { turnosDelDia } from '@/lib/dominio/turnos'
import { ahora } from '@/lib/dominio/reloj'
import { diaRelativo, formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { agruparDia, delAgente, enCuanto, haceCuanto, loProximo } from '@/lib/dominio/dia'
import { cifrasDelDia } from '@/lib/dominio/cifras'
import { idsSustituidos, origenVisible } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { BotonReservaNueva } from '@/componentes/BotonReservaNueva'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { Icono } from '@/componentes/Icono'
import { ListaDelDia } from '@/componentes/ListaDelDia'
import { MapaMesas } from '@/componentes/MapaMesas'
import { SoloAncho } from '@/componentes/SoloAncho'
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
  // Lo de hoy, lo que acaba de entrar (desde ayer a esta hora) y las mesas, a la vez.
  const [datos, recientes, mesas] = await Promise.all([
    leerDia(sesion.activo.id, hoy),
    leerRecientes(sesion.activo.id, new Date(t.getTime() - 24 * 3600 * 1000).toISOString()),
    leerMesas(sesion.activo.id, hoy).catch(() => null),
  ])
  if (!datos) redirect('/entrar')
  const cifras = cifrasDelDia(datos.local, hoy, datos.reservas, datos.bloqueos)
  const grupos = agruparDia(datos.local, hoy, datos.reservas, datos.bloqueos)
  const hayReservas = grupos.some((g) => g.filas.length > 0)
  const proxima = loProximo(datos.reservas, hoy, t)
  const horaAhora = horaEnMadrid(t)
  const filas = grupos.flatMap((g) => g.filas)
  const agente = delAgente(filas)
  // El mapa del turno en marcha (o el siguiente; si ya pasaron todos, el último), solo si hay plano.
  const turnos = turnosDelDia(datos.local, hoy)
  const turnoMapa = turnos.find((x) => x.hasta > horaAhora) ?? turnos[turnos.length - 1]
  const mapa = mesas && mesas.mesas.length > 0 && turnoMapa ? mapaDelTurno(turnoMapa, mesas.zonas, mesas.mesas, mesas.reservas) : null
  const zonaMapa = mapa ? ([...mapa.zonas].sort((a, b) => b.mesas.length - a.mesas.length)[0] ?? null) : null

  // Un cambio deja la fila vieja cancelada y crea otra: solo se enseña la nueva.
  const sustituidas = idsSustituidos(recientes)
  const entradas = recientes.filter((r) => !sustituidas.has(r.id))
  const queEs = (r: (typeof entradas)[number]) =>
    r.estado === 'cancelada' ? 'cancelada' : r.estado === 'sin_confirmar' ? 'sin confirmar' : r.sustituye_a ? 'cambiada' : origenVisible(r.origen).toLowerCase()
  const acabaDeEntrar =
    entradas.length > 0 ? (
      <section aria-labelledby="recien-t" className={estilos.bloque}>
        <h2 className="section-title" id="recien-t">
          Acaba de entrar
        </h2>
        <ul className={estilos.recientes}>
          {entradas.map((r) => (
            <li key={r.id}>
              <Link href={`/reservas/${r.id}`} className={estilos.reciente}>
                <span className={estilos.recienteIcono} aria-hidden="true">
                  <Icono nombre={r.origen === 'personal' ? 'person' : 'wave'} pequeno />
                </span>
                <span className={estilos.recienteTexto}>
                  <strong>
                    {r.nombre} · {personas(r.comensales)}
                  </strong>
                  <span className="sub">
                    {diaRelativo(r.fecha, hoy)} a las {hhmm(r.hora)} · {queEs(r)}
                  </span>
                </span>
                <span className={`small ${estilos.recienteHora}`}>{r.creado_en ? haceCuanto(r.creado_en, t) : ''}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    ) : (
      <section aria-labelledby="recien-t" className={estilos.bloque}>
        <h2 className="section-title" id="recien-t">
          Acaba de entrar
        </h2>
        <p className="sub">Las reservas que coja el agente aparecerán aquí al momento, mientras miras.</p>
      </section>
    )

  const mesasDelTurno =
    mapa && turnoMapa ? (
      <SoloAncho>
        <section aria-labelledby="mapa-t" className={estilos.bloque}>
          <div className={estilos.bloqueCabeza}>
            <h2 className="section-title" id="mapa-t">
              Mesas · {turnoMapa.nombre}
            </h2>
            <Link href="/mesas" className={estilos.enlace}>
              {mapa.ocupadas} de {mapa.total} ocupadas
            </Link>
          </div>
          <MapaMesas mapa={mapa} zonaId={zonaMapa?.id ?? null} />
        </section>
      </SoloAncho>
    ) : null

  return (
    <div className={`ancho ${estilos.tablero}`}>
      <p className={`topbar__day ${estilos.dia}`}>
        <time dateTime={hoy}>{formatearDia(hoy, 'largo')}</time>
      </p>
      <div className={estilos.titulo}>
        <h1 className="large-title">Hoy</h1>
        {hayReservas && !cifras.cerrado ? <BotonReservaNueva hoy={hoy} horaAhora={horaAhora} dia={hoy} /> : null}
      </div>

      {cifras.cerrado && !hayReservas ? (
        <div className={estilos.columnas}>
          <div className={estilos.principal}>
            <Vacio icono="calendar" titulo="Hoy está cerrado." texto="No hay turnos hoy. El agente ofrece otro día a quien llame." />
            <Pendientes pendientes={datos.pendientes} />
          </div>
          <aside className={estilos.lado}>{acabaDeEntrar}</aside>
        </div>
      ) : (
        <>
          <dl className={estilos.cifras} aria-label="Hoy en cifras">
            <div>
              <dt>Reservas</dt>
              <dd>{cifras.reservas}</dd>
            </div>
            <div>
              <dt>Personas</dt>
              <dd>{cifras.personas}</dd>
            </div>
            <div>
              <dt>Del agente</dt>
              <dd>{agente}</dd>
            </div>
            <div className={datos.pendientes.length > 0 ? estilos.cifraAviso : ''}>
              <dt>Sin atender</dt>
              <dd>{datos.pendientes.length}</dd>
            </div>
          </dl>
          <div className={estilos.columnas}>
            <div className={estilos.principal}>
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
            </div>
            <aside className={estilos.lado}>
              {acabaDeEntrar}
              {mesasDelTurno}
            </aside>
          </div>
        </>
      )}
    </div>
  )
}
