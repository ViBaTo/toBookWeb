import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerLlamada } from '@/lib/lecturas/llamadas'
import { ahora } from '@/lib/dominio/reloj'
import { diaRelativo, formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { conversacion, duracion, quienLlamo, resultadoDeLlamada, telefonoVisible } from '@/lib/dominio/llamadas'
import { estadoVisible, idsSustituidos } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { Grabacion } from '@/componentes/Grabacion'
import { Icono } from '@/componentes/Icono'
import { Vacio } from '@/componentes/Vacio'
import estilos from '@/componentes/Llamadas.module.css'

export const metadata = { title: 'Llamada · toBook' }

export default function FichaLlamada({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Cargando filas={4} />}>
      <Contenido params={params} />
    </Suspense>
  )
}

async function Contenido({ params }: { params: Promise<{ id: string }> }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const id = decodeURIComponent((await params).id)
  const l = id.length <= 200 ? await leerLlamada(sesion.activo.id, id) : null
  const volver = (
    <p className="volver-movil">
      <Link href="/llamadas" className="btn btn--text">
        <Icono nombre="chev-left" pequeno />
        Llamadas
      </Link>
    </p>
  )
  if (!l) {
    return (
      <>
        {volver}
        <Vacio icono="phone" titulo="No existe esa llamada." texto="Puede que sea de otro local." />
      </>
    )
  }
  const hoy = hoyEnMadrid(ahora())
  const cuando = new Date(l.inicio ?? l.creado_en)
  const quien = quienLlamo(l)
  const numero = l.tipo === 'web_call' ? null : telefonoVisible(l.desde)
  const turnos = conversacion(l.transcripcion)
  const sustituidos = idsSustituidos(l.reservas)

  return (
    <article>
      {volver}
      <header className={estilos.cabeza}>
        <p className={estilos.llamo}>
          {quien}
          {numero && numero !== quien ? <span> · {numero}</span> : null}
        </p>
        <p className={`sub ${estilos.cuando}`}>
          {diaRelativo(hoyEnMadrid(cuando), hoy)}, {horaEnMadrid(cuando)} · {duracion(l.duracion_s)}
        </p>
      </header>
      <h1 className={`large-title ${estilos.titulo}`}>{l.duracion_s === null ? 'Llamada en curso' : resultadoDeLlamada(l.acciones)}</h1>
      {l.resumen ? <p className={estilos.resumen}>{l.resumen}</p> : l.duracion_s === null ? <p className="sub">El agente está hablando ahora. El resumen sale al colgar.</p> : null}

      {l.reservas.length > 0 ? (
        <section aria-labelledby="reservas-t" className={estilos.seccion}>
          <h2 className="section-title" id="reservas-t">
            {l.reservas.length === 1 ? 'Reserva' : 'Reservas'}
          </h2>
          <ul className="group">
            {l.reservas.map((r) => {
              const e = estadoVisible(r, sustituidos)
              return (
                <li key={r.id}>
                  <Link className="row-res" href={`/reservas/${r.id}`}>
                    <span className="row-res__time">{hhmm(r.hora)}</span>
                    <span className="row-res__body">
                      <span className="row-res__name">{r.nombre}</span>
                      <span className="row-res__meta">
                        {formatearDia(r.fecha, 'corto')} · {personas(r.comensales)}
                      </span>
                    </span>
                    <span className="row-res__aside">
                      <Etiqueta estado={e === 'cambiada' ? 'cancelada' : e} />
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {l.pendientes.length > 0 ? (
        <section aria-labelledby="pendientes-t" className={estilos.seccion}>
          <h2 className="section-title" id="pendientes-t">
            Recado para el restaurante
          </h2>
          {l.pendientes.map((p) => (
            <p key={p.id} className={estilos.pendiente}>
              {p.texto}
              {p.atendido_en ? <span className="sub"> · Atendido</span> : null}
            </p>
          ))}
        </section>
      ) : null}

      <Grabacion audio={l.audio_url} turnos={turnos} duracion={l.duracion_s} />

      {numero && l.desde ? (
        <div className={estilos.acciones}>
          <a className="btn btn--secondary" href={`tel:${l.desde}`}>
            <Icono nombre="phone" />
            Llamar a {l.nombre ?? numero}
          </a>
        </div>
      ) : null}
    </article>
  )
}
