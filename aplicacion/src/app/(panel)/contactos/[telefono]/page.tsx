import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerContacto } from '@/lib/lecturas/contactos'
import { iniciales } from '@/lib/dominio/contactos'
import { diaRelativo, formatearDia, hhmm, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { duracion, resultadoDeLlamada, telefonoVisible } from '@/lib/dominio/llamadas'
import { estadoVisible, idsSustituidos } from '@/lib/dominio/reservas'
import { personas } from '@/lib/dominio/textos'
import { ahora } from '@/lib/dominio/reloj'
import { Cargando } from '@/componentes/Cargando'
import { Etiqueta } from '@/componentes/Etiqueta'
import { Icono } from '@/componentes/Icono'
import { NotaContacto } from '@/componentes/NotaContacto'
import { Vacio } from '@/componentes/Vacio'
import estilos from '@/componentes/Contactos.module.css'

export const metadata = { title: 'Cliente · toBook' }

export default function FichaContacto({ params }: { params: Promise<{ telefono: string }> }) {
  return (
    <Suspense fallback={<Cargando filas={4} />}>
      <Contenido params={params} />
    </Suspense>
  )
}

async function Contenido({ params }: { params: Promise<{ telefono: string }> }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const telefono = decodeURIComponent((await params).telefono)
  const f = telefono.length <= 40 ? await leerContacto(sesion.activo.id, telefono) : null
  const volver = (
    <p className="volver-movil">
      <Link href="/contactos" className="btn btn--text">
        <Icono nombre="chev-left" pequeno />
        Contactos
      </Link>
    </p>
  )
  if (!f) {
    return (
      <>
        {volver}
        <Vacio icono="people" titulo="No existe ese cliente." texto="Puede que sea de otro local." />
      </>
    )
  }
  const { contacto: c, reservas, llamadas } = f
  const hoy = hoyEnMadrid(ahora())
  const numero = telefonoVisible(c.telefono)
  const sustituidos = idsSustituidos(reservas)
  // Lo que viene: todo lo de hoy en adelante (también sin confirmar o cancelado), sin las filas viejas de un cambio.
  const vienen = reservas.filter((r) => r.fecha >= hoy && !sustituidos.has(r.id)).sort((a, b) => a.fecha.localeCompare(b.fecha) || a.hora.localeCompare(b.hora))
  const antes = reservas.filter((r) => r.fecha < hoy)
  const recortado = reservas.length >= 100 || llamadas.length >= 30

  const listaReservas = (rs: typeof reservas) => (
    <ul className="group">
      {rs.map((r) => {
        const e = estadoVisible(r, sustituidos)
        return (
          <li key={r.id}>
            <Link className="row-res" href={`/reservas/${r.id}`}>
              <span className="row-res__time">{hhmm(r.hora)}</span>
              <span className="row-res__body">
                <span className="row-res__name">{formatearDia(r.fecha, 'corto')}</span>
                <span className="row-res__meta">
                  {personas(r.comensales)}
                  {r.origen === 'agente' ? ' · por teléfono' : ''}
                  {r.notas ? ` · ${r.notas}` : ''}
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
  )

  return (
    <article>
      {volver}
      <header className={estilos.cabeza}>
        <span className={estilos.inicial} aria-hidden="true">
          {iniciales(c.nombre)}
        </span>
        <div>
          <h1 className="large-title">{c.nombre ?? numero}</h1>
          <p className="sub">{numero}</p>
        </div>
      </header>
      <dl className={estilos.cifras}>
        <div>
          <dt>Reservas</dt>
          <dd>{c.reservas}</dd>
        </div>
        <div className={c.no_presentados > 0 ? estilos.mal : undefined}>
          <dt>No vino</dt>
          <dd>{c.no_presentados}</dd>
        </div>
        <div>
          <dt>Canceló</dt>
          <dd>{c.canceladas}</dd>
        </div>
        <div>
          <dt>Llamadas</dt>
          <dd>{c.llamadas}</dd>
        </div>
      </dl>

      <NotaContacto key={c.telefono} telefono={c.telefono} inicial={c.nota} />

      {vienen.length > 0 ? (
        <section aria-labelledby="vienen-t" className={estilos.seccion}>
          <h2 className="section-title" id="vienen-t">
            Viene
          </h2>
          {listaReservas(vienen)}
        </section>
      ) : null}
      {antes.length > 0 ? (
        <section aria-labelledby="antes-t" className={estilos.seccion}>
          <h2 className="section-title" id="antes-t">
            Antes
          </h2>
          {listaReservas(antes)}
        </section>
      ) : null}

      {llamadas.length > 0 ? (
        <section aria-labelledby="llamadas-c" className={estilos.seccion}>
          <h2 className="section-title" id="llamadas-c">
            Llamadas
          </h2>
          <ul className={estilos.lista}>
            {llamadas.map((l) => {
              const cuando = new Date(l.inicio ?? l.creado_en)
              return (
                <li key={l.call_id}>
                  <Link className={estilos.llamada} href={`/llamadas/${encodeURIComponent(l.call_id)}`}>
                    <strong>{l.duracion_s === null ? 'En curso' : resultadoDeLlamada(l.acciones)}</strong>
                    <span className="sub">
                      {' '}
                      · {diaRelativo(hoyEnMadrid(cuando), hoy)}, {horaEnMadrid(cuando)} · {duracion(l.duracion_s)}
                    </span>
                    {l.resumen ? <span className={`small ${estilos.resumen}`}>{l.resumen}</span> : null}
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      {recortado ? <p className="small">Se enseñan las 100 reservas y las 30 llamadas más recientes.</p> : null}

      <div className={estilos.acciones}>
        <a className="btn btn--secondary" href={`tel:${c.telefono}`}>
          <Icono nombre="phone" />
          Llamar
        </a>
      </div>
    </article>
  )
}
