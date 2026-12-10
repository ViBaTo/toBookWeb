'use client'
import { useOptimistic, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { marcarPendiente } from '@/acciones/pendientes'
import type { Pendiente } from '@/lib/dominio/tipos'
import { AvisoDeshacer } from './AvisoDeshacer'
import { Hoja } from './Hoja'
import { Icono } from './Icono'
import estilos from './Pendientes.module.css'

const horaDe = (iso: string) => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

function titulo(p: Pendiente): string {
  if (p.tipo === 'recado') return p.nombre ? `Llamó ${p.nombre}` : 'Recado'
  if (p.tipo === 'whatsapp') return p.nombre ? `WhatsApp de ${p.nombre}` : 'WhatsApp'
  return p.nombre ?? 'Sin confirmar'
}

/** Pendientes arriba en Hoy: toda la fila abre el detalle; a la derecha, «Hecho». */
export function Pendientes({ pendientes }: { pendientes: Pendiente[] }) {
  const router = useRouter()
  const [, empezar] = useTransition()
  const [ocultos, ocultar] = useOptimistic<string[], string>([], (prev, id) => [...prev, id])
  const [quitados, setQuitados] = useState<string[]>([])
  const [abierto, setAbierto] = useState<Pendiente | null>(null)
  const [aviso, setAviso] = useState<{ texto: string; deshacer?: () => void } | null>(null)
  const visibles = pendientes.filter((p) => !ocultos.includes(p.id) && !quitados.includes(p.id))

  const hecho = (p: Pendiente) => {
    setAbierto(null)
    empezar(async () => {
      ocultar(p.id)
      const r = await marcarPendiente(p.id, true)
      if (r.ok) {
        setQuitados((q) => [...q, p.id])
        setAviso({
          texto: 'Marcado como hecho',
          deshacer: () =>
            empezar(async () => {
              setQuitados((q) => q.filter((x) => x !== p.id))
              const d = await marcarPendiente(p.id, false)
              if (!d.ok) setAviso({ texto: d.texto })
              router.refresh()
            }),
        })
      } else {
        setAviso({ texto: r.texto })
      }
      router.refresh()
    })
  }

  return (
    <section aria-labelledby="pendientes-t">
      <h2 className={`section-title ${estilos.cabeza}`} id="pendientes-t">
        Pendientes <span className={estilos.cuenta}>{visibles.length}</span>
      </h2>
      {visibles.length ? (
        <ul className="group">
          {visibles.map((p) => (
            <li key={p.id} className={estilos.fila}>
              <span className={estilos.icono}>
                <Icono nombre={p.tipo === 'sin_confirmar' ? 'clock' : 'phone'} />
              </span>
              <div>
                {p.tipo === 'sin_confirmar' ? (
                  <span className={`tag tag--wait ${estilos.tag}`}>
                    <Icono nombre="clock" />
                    Sin confirmar
                  </span>
                ) : null}
                <p className={estilos.titulo}>
                  <button type="button" className={estilos.abrir} onClick={() => setAbierto(p)}>
                    {titulo(p)}
                  </button>
                </p>
                <p className={estilos.motivo}>
                  <time>{horaDe(p.creado_en)}</time> · {p.texto}
                </p>
              </div>
              <button type="button" className={`btn btn--secondary ${estilos.hecho}`} aria-label={`Hecho: ${titulo(p)}`} onClick={() => hecho(p)}>
                <Icono nombre="check" pequeno />
                Hecho
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={estilos.vacio}>
          <Icono nombre="check-circle" />
          Nada pendiente. Todo al día.
        </p>
      )}
      {abierto ? (
        <Hoja
          titulo={titulo(abierto)}
          alCerrar={() => setAbierto(null)}
          pie={
            <button type="button" className="btn btn--primary btn--block" onClick={() => hecho(abierto)}>
              Hecho
            </button>
          }
        >
          <p className="sub">{horaDe(abierto.creado_en)}</p>
          <p className={estilos.texto}>{abierto.texto}</p>
          {abierto.telefono ? (
            <a className="btn btn--secondary btn--block" href={`tel:${abierto.telefono}`}>
              <Icono nombre="phone" pequeno />
              Llamar
            </a>
          ) : null}
        </Hoja>
      ) : null}
      {aviso ? <AvisoDeshacer texto={aviso.texto} alDeshacer={aviso.deshacer} alAcabar={() => setAviso(null)} /> : null}
    </section>
  )
}
