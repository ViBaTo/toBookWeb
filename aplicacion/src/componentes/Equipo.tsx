'use client'
import { useState, useTransition } from 'react'
import { anadirEncargado, leerEquipo, quitarEncargado, type Persona } from '@/acciones/ajustes'
import { Icono } from './Icono'
import estilos from './Ajustes.module.css'

/** Quién entra al panel. El dueño da entrada a encargados del local activo; entran con un código al correo. */
export function Equipo({ inicial, local, error: errorInicial }: { inicial: Persona[]; local: string; error?: string }) {
  const [personas, setPersonas] = useState(inicial)
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(errorInicial ?? null)
  const [hecho, setHecho] = useState<string | null>(null)
  const [quitando, setQuitando] = useState<string | null>(null)
  const [ocupado, empezar] = useTransition()

  function anadir() {
    const correo = email.trim().toLowerCase()
    if (!correo) return
    empezar(async () => {
      const r = await anadirEncargado(correo)
      if (!r.ok) {
        setError(r.texto)
        setHecho(null)
        return
      }
      // Se vuelve a leer el equipo para tener su id de verdad (y poder quitarlo luego).
      const otra = await leerEquipo()
      if (otra.ok) setPersonas(otra.personas)
      else setPersonas((p) => [...p, { id: `nuevo-${correo}`, email: correo, papel: 'encargado', local }])
      setEmail('')
      setError(null)
      setHecho(`${correo} ya puede entrar: que abra panel.tobook.ai, ponga su correo y le llegará un código.`)
    })
  }

  function quitar(p: Persona) {
    empezar(async () => {
      const r = await quitarEncargado(p.id)
      setQuitando(null)
      if (!r.ok) {
        setError(r.texto)
        return
      }
      setPersonas((x) => x.filter((y) => y.id !== p.id))
      setError(null)
      setHecho(`${p.email} ya no entra en ${p.local ?? 'el local'}.`)
    })
  }

  return (
    <section aria-labelledby="aj-equipo" className={estilos.equipo}>
      <h2 className="section-title" id="aj-equipo">
        Equipo
      </h2>
      <p className={`small ${estilos.nota}`}>Los encargados ven y llevan las reservas de su local. Los ajustes, el plano y las cifras de todos los locales son solo tuyos.</p>
      <ul className="group">
        {personas.map((p) => (
          <li key={p.id} className={`field ${estilos.persona}`}>
            <span className={estilos.quien}>
              <span className={estilos.correo}>{p.email}</span>
              <span className="small">{p.papel === 'dueno' ? 'Dueño · todos los locales' : `Encargado · ${p.local ?? 'otro local'}`}</span>
            </span>
            {p.papel === 'encargado' && !p.id.startsWith('nuevo-') ? (
              quitando === p.id ? (
                <span className={estilos.siNo}>
                  <button type="button" className="btn btn--text" disabled={ocupado} onClick={() => quitar(p)}>
                    Quitar
                  </button>
                  <button type="button" className="btn btn--text" disabled={ocupado} onClick={() => setQuitando(null)}>
                    No
                  </button>
                </span>
              ) : (
                <button type="button" className={estilos.quitar} aria-label={`Quitar a ${p.email}`} onClick={() => setQuitando(p.id)}>
                  <Icono nombre="x" pequeno />
                </button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      <form
        className={estilos.anadir}
        onSubmit={(e) => {
          e.preventDefault()
          anadir()
        }}
      >
        <input
          className={estilos.campo}
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          placeholder="correo@restaurante.es"
          aria-label={`Correo del encargado de ${local}`}
          onChange={(e) => {
            setEmail(e.target.value)
            setError(null)
          }}
        />
        <button type="submit" className="btn btn--secondary" disabled={ocupado || !email.trim()}>
          Dar entrada
        </button>
      </form>
      <p className="small">Entra como encargado de {local}.</p>
      <div aria-live="polite">{error ? <p className={estilos.error}>{error}</p> : hecho ? <p className={estilos.ok}>{hecho}</p> : null}</div>
    </section>
  )
}
