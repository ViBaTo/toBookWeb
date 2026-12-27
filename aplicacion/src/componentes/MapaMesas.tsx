'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { ponerMesa } from '@/acciones/mesas'
import { hhmm } from '@/lib/dominio/fechas'
import { anchoDe, mesasParaPasar, nombreCorto, type Mapa, type MesaEnMapa, type ReservaConMesa } from '@/lib/dominio/mesas'
import { personas } from '@/lib/dominio/textos'
import { AvisoDeshacer } from './AvisoDeshacer'
import { Hoja } from './Hoja'
import { Icono } from './Icono'
import estilos from './MapaMesas.module.css'

type Abierta = { tipo: 'reserva'; reserva: ReservaConMesa } | { tipo: 'libre'; mesa: MesaEnMapa }

/** El plano de una zona con lo que ha puesto toBook, las reservas sin mesa y la hoja para cambiar de mesa. */
export function MapaMesas({ mapa, zonaId, conLista = false, enlaceZona }: { mapa: Mapa; zonaId: string | null; conLista?: boolean; enlaceZona?: Record<string, string> }) {
  const router = useRouter()
  const [ocupado, empezar] = useTransition()
  const [abierta, setAbierta] = useState<Abierta | null>(null)
  const [aviso, setAviso] = useState<{ texto: string; deshacer?: () => void } | null>(null)
  // La mesa que se resalta al pasar por una reserva de la lista (y la reserva al pasar por su mesa).
  const [resaltada, setResaltada] = useState<string | null>(null)
  const zona = mapa.zonas.find((z) => z.id === zonaId) ?? null
  const mesaDe = (id: string | null) => mapa.zonas.flatMap((z) => z.mesas).find((m) => m.id === id) ?? null
  const zonaDe = (m: MesaEnMapa) => mapa.zonas.find((z) => z.id === m.zona_id)?.nombre ?? ''

  const mover = (reserva: ReservaConMesa, destino: MesaEnMapa | null) =>
    empezar(async () => {
      const antes = reserva.mesa_id
      const r = await ponerMesa(reserva.id, destino?.id ?? null)
      setAbierta(null)
      if (!r.ok) {
        setAviso({ texto: r.texto })
        router.refresh()
        return
      }
      setAviso({
        texto: destino ? `${reserva.nombre} pasa a la mesa ${destino.nombre}` : `${reserva.nombre} se queda sin mesa`,
        deshacer: () =>
          empezar(async () => {
            const d = await ponerMesa(reserva.id, antes, true)
            setAviso({ texto: d.ok ? 'Mesa devuelta' : d.texto })
            router.refresh()
          }),
      })
      router.refresh()
    })

  const etiqueta = (m: MesaEnMapa) => {
    const base = `Mesa ${m.nombre}, ${m.plazas === 1 ? '1 plaza' : `${m.plazas} plazas`}`
    const r = m.reservas[0]
    if (!r) return `${base}, libre`
    return `${base}, ocupada: ${hhmm(r.hora)}, ${r.nombre}, ${personas(r.comensales)}${r.mesa_a_mano ? '. Puesta a mano' : ''}`
  }

  const plano = (
    <>
      {zona ? (
        zona.mesas.length === 0 ? (
          <p className={`sub ${estilos.vacia}`}>En {zona.nombre} no hay mesas.</p>
        ) : (
          <div
            className={estilos.plano}
            role="list"
            aria-label={`Plano de ${zona.nombre}`}
            style={{ gridTemplateColumns: `repeat(${zona.columnas}, minmax(${zona.columnas > 6 ? '60px' : '0'}, 1fr))`, gridTemplateRows: `repeat(${zona.filas}, 52px)` }}
          >
            {zona.mesas.map((m) => {
              const r = m.reservas[0]
              const ancho = anchoDe(m)
              const clases = [estilos.mesa, m.forma === 'redonda' ? estilos.redonda : '', r ? estilos.ocupada : '', r?.mesa_a_mano ? estilos.mano : '', resaltada === m.id ? estilos.resaltada : ''].join(' ')
              return (
                <button
                  key={m.id}
                  type="button"
                  role="listitem"
                  className={clases}
                  style={{ gridColumn: `${m.x - zona.desdeX + 1} / span ${ancho}`, gridRow: m.y - zona.desdeY + 1 }}
                  aria-label={etiqueta(m)}
                  onClick={() => setAbierta(r ? { tipo: 'reserva', reserva: r } : { tipo: 'libre', mesa: m })}
                  onPointerEnter={() => setResaltada(m.id)}
                  onPointerLeave={() => setResaltada((x) => (x === m.id ? null : x))}
                >
                  <span className={estilos.n}>
                    {m.nombre} <small>· {m.plazas}</small>
                  </span>
                  <span className={estilos.q}>
                    {r ? (
                      <>
                        <time>{hhmm(r.hora)}</time>
                        {ancho > 1 ? ` ${nombreCorto(r.nombre)} · ${r.comensales}` : ''}
                        {m.reservas.length > 1 ? ` +${m.reservas.length - 1}` : ''}
                      </>
                    ) : (
                      'Libre'
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        )
      ) : null}

      <p className={`small ${estilos.leyenda}`} aria-hidden="true">
        <span>
          <i className={estilos.lOcupada} /> Ocupada
        </span>
        <span>
          <i className={estilos.lLibre} /> Libre
        </span>
        <span>
          <Icono nombre="person" pequeno /> Puesta a mano
        </span>
      </p>

      {mapa.sinMesa.length > 0 && !conLista ? (
        <section aria-labelledby="sin-t">
          <h2 className="section-title" id="sin-t">
            Sin mesa · {mapa.sinMesa.length}
          </h2>
          <ul className="group">
            {mapa.sinMesa.map((r) => {
              const caben = mesasParaPasar(mapa, r).length > 0
              return (
                <li key={r.id} className={`row-res ${estilos.sin}`}>
                  <time className="row-res__time">{hhmm(r.hora)}</time>
                  <div className="row-res__body">
                    <p className="row-res__name">
                      <Link href={`/reservas/${r.id}`}>{r.nombre}</Link>
                    </p>
                    <p className="row-res__meta">
                      {personas(r.comensales)}
                      {caben ? '' : ` · no queda mesa de ${r.comensales} libre`}
                    </p>
                  </div>
                  <button type="button" className="btn btn--secondary" onClick={() => setAbierta({ tipo: 'reserva', reserva: r })}>
                    Poner mesa
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

    </>
  )

  // Todas las reservas del turno por hora, cada una con su mesa (o «Sin mesa»).
  const delTurno = conLista
    ? [...mapa.zonas.flatMap((z) => z.mesas.flatMap((m) => m.reservas)), ...mapa.sinMesa].sort((a, b) => a.hora.localeCompare(b.hora) || a.nombre.localeCompare(b.nombre, 'es'))
    : []
  const lista = conLista ? (
    <section aria-labelledby="turno-t" className={estilos.listaTurno}>
      <h2 className="section-title" id="turno-t">
        Reservas del turno · {delTurno.length}
      </h2>
      {delTurno.length === 0 ? <p className="sub">No hay reservas en este turno.</p> : null}
      <ul className={estilos.filasTurno}>
        {delTurno.map((r) => {
          const m = mesaDe(r.mesa_id)
          const enOtra = m && zona && m.zona_id !== zona.id
          const donde = m ? `Mesa ${m.nombre}${enOtra ? ` · ${zonaDe(m)}` : ''}` : 'Sin mesa'
          return (
            <li key={r.id} className={m && resaltada === m.id ? estilos.filaResaltada : ''}>
              <button
                type="button"
                className={estilos.filaTurno}
                onClick={() => setAbierta({ tipo: 'reserva', reserva: r })}
                onPointerEnter={() => setResaltada(m?.id ?? null)}
                onPointerLeave={() => setResaltada(null)}
                onFocus={() => setResaltada(m?.id ?? null)}
                onBlur={() => setResaltada(null)}
              >
                <time>{hhmm(r.hora)}</time>
                <span className={estilos.filaNombre}>
                  <strong>{r.nombre}</strong>
                  <span className="sub">{personas(r.comensales)}</span>
                </span>
                <span className={m ? estilos.filaMesa : estilos.filaSin}>{donde}</span>
              </button>
              {enOtra && enlaceZona?.[m.zona_id] ? (
                <Link className={`small ${estilos.irZona}`} href={enlaceZona[m.zona_id]}>
                  Ver {zonaDe(m)}
                </Link>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  ) : null

  return (
    <>
      {conLista ? (
        <div className={estilos.conLista}>
          <div className={estilos.columnaPlano}>{plano}</div>
          {lista}
        </div>
      ) : (
        plano
      )}
      <p className={`small ${estilos.nota}`}>
        toBook da a cada reserva la mesa libre más pequeña donde caben. Si pone «terraza» en la nota, busca primero en la terraza. Si mueves una reserva, toBook ya no la cambia.
      </p>

      {abierta?.tipo === 'reserva' ? (
        <HojaReserva
          reserva={abierta.reserva}
          mesa={mesaDe(abierta.reserva.mesa_id)}
          zonaDe={zonaDe}
          libres={mesasParaPasar(mapa, abierta.reserva)}
          ocupado={ocupado}
          alMover={(destino) => mover(abierta.reserva, destino)}
          alCerrar={() => setAbierta(null)}
        />
      ) : null}
      {abierta?.tipo === 'libre' ? (
        <HojaLibre
          mesa={abierta.mesa}
          zona={zonaDe(abierta.mesa)}
          candidatas={mapa.sinMesa.filter((r) => r.comensales <= abierta.mesa.plazas)}
          ocupado={ocupado}
          alPoner={(r) => mover(r, abierta.mesa)}
          alCerrar={() => setAbierta(null)}
        />
      ) : null}
      {aviso ? <AvisoDeshacer texto={aviso.texto} alDeshacer={aviso.deshacer} alAcabar={() => setAviso(null)} /> : null}
    </>
  )
}

function HojaReserva({
  reserva,
  mesa,
  zonaDe,
  libres,
  ocupado,
  alMover,
  alCerrar,
}: {
  reserva: ReservaConMesa
  mesa: MesaEnMapa | null
  zonaDe: (m: MesaEnMapa) => string
  libres: MesaEnMapa[]
  ocupado: boolean
  alMover: (destino: MesaEnMapa | null) => void
  alCerrar: () => void
}) {
  const titulo = mesa ? `Mesa ${mesa.nombre} · ${zonaDe(mesa)}` : 'Sin mesa'
  return (
    <Hoja titulo={titulo} alCerrar={alCerrar} cerrarTexto="Listo">
      {mesa ? <p className="sub">{mesa.plazas === 1 ? '1 plaza' : `${mesa.plazas} plazas`}</p> : null}
      <ul className={`group ${estilos.grupo}`}>
        <li className="row-res">
          <time className="row-res__time">{hhmm(reserva.hora)}</time>
          <div className="row-res__body">
            <p className="row-res__name">
              <Link href={`/reservas/${reserva.id}`}>{reserva.nombre}</Link>
            </p>
            <p className="row-res__meta">{personas(reserva.comensales)}</p>
            {reserva.notas ? <p className="row-res__note">{reserva.notas}</p> : null}
            {mesa ? (
              <div className="row-foot">
                <span className="row-res__src">
                  <Icono nombre={reserva.mesa_a_mano ? 'person' : 'wave'} />
                  {reserva.mesa_a_mano ? 'Mesa puesta a mano' : 'Mesa puesta por toBook'}
                </span>
              </div>
            ) : null}
          </div>
        </li>
      </ul>
      <h3 className={`section-title ${estilos.subtitulo}`}>{mesa ? 'Pasar a otra mesa' : 'Poner en una mesa'}</h3>
      {libres.length > 0 ? (
        <div className={estilos.elegir}>
          {libres.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={ocupado}
              aria-label={`Mesa ${m.nombre}, ${zonaDe(m)}, ${m.plazas} plazas`}
              onClick={() => alMover(m)}
            >
              {m.nombre}
              <small>{m.plazas} pl.</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="sub">No queda ninguna mesa libre donde quepan {reserva.comensales} en este turno.</p>
      )}
      {mesa ? (
        <div className={estilos.acciones}>
          <button type="button" className="btn btn--text" disabled={ocupado} onClick={() => alMover(null)}>
            Dejar sin mesa
          </button>
        </div>
      ) : null}
    </Hoja>
  )
}

function HojaLibre({
  mesa,
  zona,
  candidatas,
  ocupado,
  alPoner,
  alCerrar,
}: {
  mesa: MesaEnMapa
  zona: string
  candidatas: ReservaConMesa[]
  ocupado: boolean
  alPoner: (r: ReservaConMesa) => void
  alCerrar: () => void
}) {
  return (
    <Hoja titulo={`Mesa ${mesa.nombre} · ${zona}`} alCerrar={alCerrar} cerrarTexto="Listo">
      <p className="sub">
        {mesa.plazas === 1 ? '1 plaza' : `${mesa.plazas} plazas`} · libre en este turno
      </p>
      {candidatas.length > 0 ? (
        <>
          <h3 className={`section-title ${estilos.subtitulo}`}>Poner aquí una reserva sin mesa</h3>
          <ul className="group">
            {candidatas.map((r) => (
              <li key={r.id} className={`row-res ${estilos.sin}`}>
                <time className="row-res__time">{hhmm(r.hora)}</time>
                <div className="row-res__body">
                  <p className="row-res__name">{r.nombre}</p>
                  <p className="row-res__meta">{personas(r.comensales)}</p>
                </div>
                <button type="button" className="btn btn--secondary" disabled={ocupado} onClick={() => alPoner(r)}>
                  Poner aquí
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={`small ${estilos.nota}`}>Cuando entre una reserva que quepa, toBook puede ponerla aquí.</p>
      )}
    </Hoja>
  )
}
