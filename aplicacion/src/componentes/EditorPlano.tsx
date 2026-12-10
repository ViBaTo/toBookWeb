'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { guardarPlano } from '@/acciones/mesas'
import { claveNueva, problemaDelPlano, siguienteNombre, type Forma, type MesaBorrador, type ZonaBorrador } from '@/lib/dominio/mesas'
import { Icono } from './Icono'
import estilos from './EditorPlano.module.css'

const FORMAS: { valor: Forma; texto: string }[] = [
  { valor: 'cuadrada', texto: 'Cuadrada' },
  { valor: 'redonda', texto: 'Redonda' },
  { valor: 'larga', texto: 'Larga' },
]

/** El dueño escribe sus zonas y mesas; al guardar, toBook vuelve a dar mesa a las reservas que vienen. */
export function EditorPlano({ inicial }: { inicial: ZonaBorrador[] }) {
  const router = useRouter()
  const [zonas, setZonas] = useState<ZonaBorrador[]>(inicial)
  const [error, setError] = useState<string | null>(null)
  const [guardando, empezar] = useTransition()

  const cambiarZona = (clave: string, cambio: (z: ZonaBorrador) => ZonaBorrador) => setZonas((zs) => zs.map((z) => (z.clave === clave ? cambio(z) : z)))
  const cambiarMesa = (zona: string, mesa: string, cambio: Partial<MesaBorrador>) =>
    cambiarZona(zona, (z) => ({ ...z, mesas: z.mesas.map((m) => (m.clave === mesa ? { ...m, ...cambio } : m)) }))
  const anadirMesa = (zona: string) =>
    setZonas((zs) =>
      zs.map((z) =>
        z.clave === zona ? { ...z, mesas: [...z.mesas, { clave: claveNueva(), nombre: siguienteNombre(zs), plazas: 4, forma: 'cuadrada', x: 0, y: 0 }] } : z,
      ),
    )
  const anadirZona = () =>
    setZonas((zs) => [...zs, { clave: claveNueva(), nombre: zs.some((z) => z.nombre.trim().toLowerCase() === 'terraza') ? '' : 'Terraza', mesas: [] }])

  const guardar = () => {
    const problema = problemaDelPlano(zonas)
    if (problema) return setError(problema)
    setError(null)
    empezar(async () => {
      const r = await guardarPlano(zonas)
      if (!r.ok) return setError(r.texto)
      router.push('/mesas')
      router.refresh()
    })
  }

  return (
    <div className={estilos.editor}>
      {zonas.map((z) => (
        <section key={z.clave} className={estilos.zona} aria-label={z.nombre.trim() || 'Zona sin nombre'}>
          <div className={estilos.cabeza}>
            <label className={estilos.nombreZona}>
              <span className="visually-hidden">Nombre de la zona</span>
              <input
                className="field__input"
                value={z.nombre}
                maxLength={40}
                placeholder="Sala, Terraza…"
                onChange={(e) => cambiarZona(z.clave, (x) => ({ ...x, nombre: e.target.value }))}
              />
            </label>
            {zonas.length > 1 ? (
              <button
                type="button"
                className={`btn btn--text ${estilos.quitar}`}
                onClick={() => setZonas((zs) => zs.filter((x) => x.clave !== z.clave))}
              >
                Quitar zona
              </button>
            ) : null}
          </div>
          <ul className="group">
            {z.mesas.map((m) => (
              <li key={m.clave} className={estilos.mesa}>
                <label className={estilos.nombreMesa}>
                  <span className="visually-hidden">Nombre de la mesa</span>
                  <input className="field__input" value={m.nombre} maxLength={12} onChange={(e) => cambiarMesa(z.clave, m.clave, { nombre: e.target.value })} />
                </label>
                <span className={estilos.stepper}>
                  <button
                    type="button"
                    aria-label={`Una plaza menos en la mesa ${m.nombre}`}
                    disabled={m.plazas <= 1}
                    onClick={() => cambiarMesa(z.clave, m.clave, { plazas: m.plazas - 1 })}
                  >
                    −
                  </button>
                  <output aria-live="polite">{m.plazas === 1 ? '1 plaza' : `${m.plazas} plazas`}</output>
                  <button
                    type="button"
                    aria-label={`Una plaza más en la mesa ${m.nombre}`}
                    disabled={m.plazas >= 40}
                    onClick={() => cambiarMesa(z.clave, m.clave, { plazas: m.plazas + 1 })}
                  >
                    +
                  </button>
                </span>
                <label className={estilos.forma}>
                  <span className="visually-hidden">Forma de la mesa {m.nombre}</span>
                  <select className="field__input" value={m.forma} onChange={(e) => cambiarMesa(z.clave, m.clave, { forma: e.target.value as Forma })}>
                    {FORMAS.map((f) => (
                      <option key={f.valor} value={f.valor}>
                        {f.texto}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={estilos.borrar}
                  aria-label={`Quitar la mesa ${m.nombre}`}
                  onClick={() => cambiarZona(z.clave, (x) => ({ ...x, mesas: x.mesas.filter((y) => y.clave !== m.clave) }))}
                >
                  <Icono nombre="x" pequeno />
                </button>
              </li>
            ))}
            <li>
              <button type="button" className={estilos.anadir} onClick={() => anadirMesa(z.clave)}>
                <Icono nombre="plus" pequeno />
                Añadir mesa
              </button>
            </li>
          </ul>
        </section>
      ))}

      {zonas.length < 20 ? (
        <button type="button" className={`btn btn--text ${estilos.otraZona}`} onClick={anadirZona}>
          <Icono nombre="plus" pequeno />
          Añadir zona
        </button>
      ) : null}

      <p className={`small ${estilos.aviso}`}>
        Al guardar, toBook vuelve a repartir las mesas de las reservas que vienen. Las que habéis puesto a mano se quedan donde están si su mesa sigue en el plano.
      </p>
      {error ? (
        <p className={estilos.error} role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="btn btn--primary btn--block" disabled={guardando} onClick={guardar}>
        {guardando ? 'Guardando…' : 'Guardar plano'}
      </button>
    </div>
  )
}
