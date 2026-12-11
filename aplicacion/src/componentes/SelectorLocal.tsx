'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cambiarLocal } from '@/acciones/local'
import { Hoja } from './Hoja'
import { Icono } from './Icono'
import estilos from './SelectorLocal.module.css'

type L = { id: string; nombre: string }

/** Nombre del local arriba; con más de uno, abre la hoja para cambiar (con un visto en el activo). */
export function SelectorLocal({ activo, locales, verGrupo }: { activo: string; locales: L[]; verGrupo: boolean }) {
  const [abierta, setAbierta] = useState(false)
  const [pendiente, empezar] = useTransition()
  const router = useRouter()
  const actual = locales.find((l) => l.id === activo)
  if (locales.length <= 1) return <p className="topbar__venue">{actual?.nombre}</p>

  return (
    <>
      <button type="button" className="topbar__venue" aria-haspopup="dialog" aria-label={`Local: ${actual?.nombre}. Cambiar de local`} onClick={() => setAbierta(true)}>
        {actual?.nombre}
        <Icono nombre="chev-down" />
      </button>
      {abierta ? (
        <Hoja titulo="Tus locales" alCerrar={() => setAbierta(false)}>
          {verGrupo ? (
            <ul className="group">
              <li>
                <Link href="/cifras/grupo" className={estilos.fila} onClick={() => setAbierta(false)}>
                  <Icono nombre="chart" />
                  <span className={estilos.nombre}>Ver todos los locales</span>
                  <span className="sub">{locales.length}</span>
                </Link>
              </li>
            </ul>
          ) : null}
          <ul className={`group ${estilos.lista}`}>
            {locales.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  className={estilos.fila}
                  aria-current={l.id === activo ? 'true' : undefined}
                  disabled={pendiente}
                  onClick={() =>
                    empezar(async () => {
                      if (l.id !== activo) await cambiarLocal(l.id)
                      setAbierta(false)
                      router.refresh()
                    })
                  }
                >
                  <Icono nombre="store" />
                  <span className={estilos.nombre}>{l.nombre}</span>
                  {l.id === activo ? <Icono nombre="check" /> : null}
                </button>
              </li>
            ))}
          </ul>
        </Hoja>
      ) : null}
    </>
  )
}
