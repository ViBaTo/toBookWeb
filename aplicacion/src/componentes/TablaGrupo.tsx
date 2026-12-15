'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cambiarLocal } from '@/acciones/local'
import { estadoDelDia, porcentaje, type FilaGrupo } from '@/lib/dominio/cifras'
import estilos from './TablaGrupo.module.css'

type Columna = 'nombre' | 'reservas' | 'personas' | 'ocupacion' | 'pendientes' | 'semana' | 'noVinieron'

const COLUMNAS: { clave: Columna; texto: string; num: boolean }[] = [
  { clave: 'nombre', texto: 'Local', num: false },
  { clave: 'reservas', texto: 'Reservas', num: true },
  { clave: 'personas', texto: 'Personas', num: true },
  { clave: 'ocupacion', texto: 'Ocupación hoy', num: true },
  { clave: 'pendientes', texto: 'Pendientes', num: true },
  { clave: 'semana', texto: 'Ocupación 7 días', num: true },
  { clave: 'noVinieron', texto: 'No vinieron', num: true },
]

const valor = (f: FilaGrupo, c: Columna): number | string => {
  switch (c) {
    case 'nombre':
      return f.local.nombre
    case 'reservas':
      return f.hoy.cerrado ? -1 : f.hoy.reservas
    case 'personas':
      return f.hoy.cerrado ? -1 : f.hoy.personas
    case 'ocupacion':
      return f.hoy.cerrado ? -1 : f.hoy.ocupacion
    case 'pendientes':
      return f.pendientes
    case 'semana':
      return f.semana.ocupacion
    case 'noVinieron':
      return f.semana.noVinieron
  }
}

/** Todos los locales en una tabla (iPad y ordenador): se ordena por cualquier columna y cada fila abre ese local. */
export function TablaGrupo({ filas }: { filas: FilaGrupo[] }) {
  const router = useRouter()
  const [orden, setOrden] = useState<{ col: Columna; desc: boolean } | null>(null)
  const [ocupado, empezar] = useTransition()
  const vistas = orden
    ? [...filas].sort((a, b) => {
        const x = valor(a, orden.col)
        const y = valor(b, orden.col)
        const r = typeof x === 'string' ? x.localeCompare(String(y), 'es') : x - (y as number)
        return orden.desc ? -r : r
      })
    : filas
  const abrir = (id: string) =>
    empezar(async () => {
      const r = await cambiarLocal(id)
      if (r.ok) router.push('/hoy')
    })
  return (
    <table className={estilos.tabla}>
      <caption className="visually-hidden">Hoy y los últimos 7 días por local. Toca un local para ver su día.</caption>
      <thead>
        <tr>
          {COLUMNAS.map((c) => {
            const activa = orden?.col === c.clave
            return (
              <th key={c.clave} scope="col" className={c.num ? estilos.num : undefined} aria-sort={activa ? (orden.desc ? 'descending' : 'ascending') : 'none'}>
                <button type="button" onClick={() => setOrden(activa ? { col: c.clave, desc: !orden.desc } : { col: c.clave, desc: c.num })}>
                  {c.texto}
                  <span aria-hidden="true">{activa ? (orden.desc ? ' ↓' : ' ↑') : ''}</span>
                </button>
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {vistas.map((f) => {
          const estado = estadoDelDia(f.hoy)
          return (
            <tr key={f.local.id}>
              <th scope="row">
                <button type="button" className={estilos.local} disabled={ocupado} onClick={() => abrir(f.local.id)}>
                  {f.local.nombre}
                </button>
              </th>
              <td className={estilos.num}>{f.hoy.cerrado ? '—' : f.hoy.reservas}</td>
              <td className={estilos.num}>{f.hoy.cerrado ? '—' : f.hoy.personas}</td>
              <td className={estilos.num}>
                {f.hoy.cerrado ? (
                  <span className="sub">Cerrado</span>
                ) : (
                  <span className={estilos.ocupacion}>
                    <span className={estilos.barra} aria-hidden="true">
                      <span style={{ width: `${Math.min(100, Math.round(f.hoy.ocupacion * 100))}%` }} data-lleno={f.hoy.ocupacion > 0.9 || undefined} />
                    </span>
                    {porcentaje(f.hoy.ocupacion)}
                    {estado ? <span className={estilos.palabra}> {estado}</span> : null}
                  </span>
                )}
              </td>
              <td className={`${estilos.num} ${f.pendientes ? estilos.pend : ''}`}>{f.pendientes || '—'}</td>
              <td className={estilos.num}>{porcentaje(f.semana.ocupacion)}</td>
              <td className={estilos.num}>{f.semana.noVinieron || '—'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
