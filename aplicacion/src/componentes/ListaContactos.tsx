'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useDeferredValue, useState } from 'react'
import { FILTROS_CONTACTO, buscaContacto, cumpleFiltro, etiquetaContacto, iniciales, type Contacto, type FiltroContacto } from '@/lib/dominio/contactos'
import { Icono } from './Icono'
import estilos from './Contactos.module.css'

export type FilaContacto = Contacto & { numero: string; cuando: string | null }

/** Lista de clientes del local con buscador y filtros. Cada fila abre su ficha. */
export function ListaContactos({ filas }: { filas: FilaContacto[] }) {
  const ruta = usePathname()
  const [filtro, setFiltro] = useState<FiltroContacto>('todos')
  const [q, setQ] = useState('')
  const busca = useDeferredValue(q)
  const cuenta = (f: FiltroContacto) => filas.filter((c) => cumpleFiltro(c, f)).length
  const vistas = filas.filter((c) => cumpleFiltro(c, filtro) && buscaContacto(c, busca))
  return (
    <>
      <label className={estilos.buscar}>
        <Icono nombre="search" pequeno />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre o teléfono" aria-label="Buscar cliente" autoComplete="off" />
      </label>
      <div className={estilos.filtros} role="group" aria-label="Qué clientes ver">
        {FILTROS_CONTACTO.filter((x) => x.valor === 'todos' || cuenta(x.valor) > 0).map((x) => (
          <button key={x.valor} type="button" aria-pressed={filtro === x.valor} onClick={() => setFiltro(x.valor)}>
            {x.texto} <span>{cuenta(x.valor)}</span>
          </button>
        ))}
      </div>
      {vistas.length === 0 ? <p className="sub">{busca ? `Nadie con «${busca}».` : 'No hay clientes de este tipo.'}</p> : null}
      <ul className={estilos.lista} aria-label="Clientes">
        {vistas.map((c) => {
          const href = `/contactos/${encodeURIComponent(c.telefono)}`
          const e = etiquetaContacto(c)
          return (
            <li key={c.telefono}>
              <Link href={href} className={estilos.fila} aria-current={ruta === href || (ruta && decodeURIComponent(ruta) === `/contactos/${c.telefono}`) ? 'page' : undefined}>
                <span className={estilos.inicial} aria-hidden="true">
                  {iniciales(c.nombre)}
                </span>
                <span className={estilos.cuerpo}>
                  <span className={estilos.nombre}>{c.nombre ?? c.numero}</span>
                  <span className="sub">
                    {c.nombre ? `${c.numero} · ` : ''}
                    {c.reservas === 1 ? '1 reserva' : `${c.reservas} reservas`}
                    {c.cuando ? ` · ${c.cuando}` : ''}
                  </span>
                  {c.nota ? <span className={`small ${estilos.notaCorta}`}>{c.nota}</span> : null}
                </span>
                {e ? <span className={`tag tag--${e.tono}`}>{e.texto}</span> : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}
