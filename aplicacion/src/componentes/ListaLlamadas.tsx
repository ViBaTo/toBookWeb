'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { FILTROS, type QueHizo } from '@/lib/dominio/llamadas'
import { Icono } from './Icono'
import estilos from './Llamadas.module.css'

export type FilaLlamada = {
  id: string
  quien: string
  numero: string | null
  dia: string
  hora: string
  duracion: string
  resultado: string
  que: QueHizo
  enCurso: boolean
  web: boolean
}

const TONO: Record<QueHizo, string> = { reserva: 'ok', cambio: 'ok', cancelacion: 'bad', recado: 'wait', nada: 'noshow' }

/** La lista de llamadas, agrupada por día, con filtros por lo que hizo el agente. */
export function ListaLlamadas({ filas }: { filas: FilaLlamada[] }) {
  const ruta = usePathname()
  const [filtro, setFiltro] = useState<QueHizo | 'todas'>('todas')
  const cuenta = (v: QueHizo | 'todas') => (v === 'todas' ? filas.length : filas.filter((f) => f.que === v).length)
  const vistas = filtro === 'todas' ? filas : filas.filter((f) => f.que === filtro)
  const dias: { dia: string; filas: FilaLlamada[] }[] = []
  for (const f of vistas) {
    const ultimo = dias[dias.length - 1]
    if (ultimo && ultimo.dia === f.dia) ultimo.filas.push(f)
    else dias.push({ dia: f.dia, filas: [f] })
  }
  return (
    <>
      <div className={estilos.filtros} role="group" aria-label="Qué hizo el agente">
        {FILTROS.filter((x) => x.valor === 'todas' || cuenta(x.valor) > 0).map((x) => (
          <button key={x.valor} type="button" aria-pressed={filtro === x.valor} onClick={() => setFiltro(x.valor)}>
            {x.texto} <span>{cuenta(x.valor)}</span>
          </button>
        ))}
      </div>
      {dias.length === 0 ? <p className="sub">No hay llamadas de este tipo.</p> : null}
      {dias.map((d) => (
        <section key={d.dia} aria-label={d.dia}>
          <h2 className="section-title">{d.dia}</h2>
          <ul className={estilos.lista}>
            {d.filas.map((f) => {
              const actual = ruta === `/llamadas/${encodeURIComponent(f.id)}`
              return (
                <li key={f.id}>
                  <Link href={`/llamadas/${encodeURIComponent(f.id)}`} className={estilos.fila} aria-current={actual ? 'page' : undefined}>
                    <span className={estilos.hora}>{f.hora}</span>
                    <span className={estilos.cuerpo}>
                      <span className={estilos.quien}>{f.quien}</span>
                      <span className="sub">
                        {f.numero && f.numero !== f.quien ? `${f.numero} · ` : ''}
                        {f.duracion}
                      </span>
                    </span>
                    <span className={`tag tag--${f.enCurso ? 'wait' : TONO[f.que]} ${estilos.resultado}`}>
                      {f.web ? <Icono nombre="wave" pequeno /> : null}
                      {f.enCurso ? 'En curso' : f.resultado}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </>
  )
}
