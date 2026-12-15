'use client'
import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { guardarAjustes } from '@/acciones/ajustes'
import { ANTELACIONES, DIAS, EXTRAS, cambiosEntre, diasTexto, horaCorta, problemaDeTurnos, textoONulo, type Ajustes } from '@/lib/dominio/ajustes'
import { formatearDia } from '@/lib/dominio/fechas'
import type { TurnoBase } from '@/lib/dominio/tipos'
import { Icono } from './Icono'
import estilos from './Ajustes.module.css'

type Borrador = Omit<Ajustes, 'nombre' | 'nombre_hablado' | 'direccion' | 'como_llegar' | 'telefono_aviso' | 'email_aviso'> & {
  nombre_hablado: string
  direccion: string
  como_llegar: string
  telefono_aviso: string
  email_aviso: string
}

const aBorrador = (a: Ajustes): Borrador => ({
  nombre_hablado: a.nombre_hablado ?? '',
  direccion: a.direccion ?? '',
  como_llegar: a.como_llegar ?? '',
  extras_lista: [...a.extras_lista].sort(),
  turnos: a.turnos.map((t) => ({ ...t, desde: horaCorta(t.desde), hasta: horaCorta(t.hasta), dias: [...t.dias].sort((x, y) => x - y) })),
  dias_cerrados: [...a.dias_cerrados].sort(),
  grupo_max: a.grupo_max,
  antelacion_min_minutos: a.antelacion_min_minutos,
  telefono_aviso: a.telefono_aviso ?? '',
  email_aviso: a.email_aviso ?? '',
})

/** Lo que se manda: textos vacíos como null, y solo lo que ha cambiado. */
function paraMandar(antes: Borrador, ahora: Borrador) {
  const c = cambiosEntre(antes as unknown as Record<string, unknown>, ahora as unknown as Record<string, unknown>) as Partial<Borrador>
  const fuera: Record<string, unknown> = { ...c }
  for (const k of ['nombre_hablado', 'direccion', 'como_llegar', 'telefono_aviso', 'email_aviso'] as const) {
    if (k in c) fuera[k] = textoONulo(c[k] as string)
  }
  return fuera
}

const TURNO_NUEVO: TurnoBase = { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 }

/** La ficha del local: lo que el agente dice, el horario, las reglas de reserva y a quién se avisa. */
export function FichaLocal({ inicial, nombre, hoy }: { inicial: Ajustes; nombre: string; hoy: string }) {
  const router = useRouter()
  const [base, setBase] = useState(() => aBorrador(inicial))
  const [b, setB] = useState(base)
  const [error, setError] = useState<string | null>(null)
  const [afectadas, setAfectadas] = useState<string | null>(null)
  const [hecho, setHecho] = useState(false)
  const [cerradoNuevo, setCerradoNuevo] = useState('')
  const [guardando, empezar] = useTransition()

  const cambios = useMemo(() => paraMandar(base, b), [base, b])
  const hayCambios = Object.keys(cambios).length > 0
  const problemaTurnos = problemaDeTurnos(b.turnos)

  const poner = <K extends keyof Borrador>(k: K, v: Borrador[K]) => {
    setB((x) => ({ ...x, [k]: v }))
    setHecho(false)
    setError(null)
    setAfectadas(null)
  }
  const ponerTurno = (i: number, t: Partial<TurnoBase>) => poner('turnos', b.turnos.map((x, j) => (j === i ? { ...x, ...t } : x)))

  function guardar(confirmar = false) {
    if (problemaTurnos) {
      setError(problemaTurnos)
      return
    }
    empezar(async () => {
      const r = await guardarAjustes(cambios, confirmar)
      if (r.ok) {
        setBase(b)
        setHecho(true)
        setAfectadas(null)
        setError(null)
        router.refresh()
        return
      }
      if (r.motivo === 'hay_afectadas') setAfectadas(r.texto)
      else setError(r.texto)
    })
  }

  const proximos = b.dias_cerrados.filter((d) => d >= hoy)
  const pasados = b.dias_cerrados.length - proximos.length

  return (
    <form
      className={estilos.ficha}
      onSubmit={(e) => {
        e.preventDefault()
        guardar()
      }}
    >
      <section aria-labelledby="aj-local">
        <h2 className="section-title" id="aj-local">
          Lo que dice el agente
        </h2>
        <div className="group">
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Nombre al coger el teléfono</span>
            <input className="field__input" value={b.nombre_hablado} placeholder={nombre} maxLength={120} onChange={(e) => poner('nombre_hablado', e.target.value)} />
          </label>
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Dirección</span>
            <input className="field__input" value={b.direccion} placeholder="Calle, número y pueblo" maxLength={300} onChange={(e) => poner('direccion', e.target.value)} />
          </label>
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Cómo llegar</span>
            <textarea className={`field__input ${estilos.area}`} value={b.como_llegar} placeholder="Junto al mercado; aparcamiento en la plaza" maxLength={300} onChange={(e) => poner('como_llegar', e.target.value)} />
          </label>
        </div>
        <p className={`small ${estilos.nota}`}>Lo que tiene el local (el agente lo cuenta si se lo preguntan):</p>
        <div className={estilos.extras} role="group" aria-label="Lo que tiene el local">
          {EXTRAS.map((x) => {
            const si = b.extras_lista.includes(x.clave)
            return (
              <button
                key={x.clave}
                type="button"
                className={estilos.chip}
                aria-pressed={si}
                onClick={() => poner('extras_lista', si ? b.extras_lista.filter((y) => y !== x.clave) : [...b.extras_lista, x.clave].sort())}
              >
                {x.texto}
              </button>
            )
          })}
        </div>
      </section>

      <section aria-labelledby="aj-turnos">
        <h2 className="section-title" id="aj-turnos">
          Horario y aforo
        </h2>
        <p className={`small ${estilos.nota}`}>El agente solo da mesa dentro de un turno y mientras quepa gente. El aforo es de personas por turno.</p>
        <ol className={estilos.turnos}>
          {b.turnos.map((t, i) => (
            <li key={i} className={estilos.turno}>
              <div className={estilos.turnoCabeza}>
                <strong>Turno {i + 1}</strong>
                <span className="sub">
                  {diasTexto(t.dias)} · {t.desde}–{t.hasta}
                </span>
                <button type="button" className={estilos.quitar} aria-label={`Quitar el turno ${i + 1}`} onClick={() => poner('turnos', b.turnos.filter((_, j) => j !== i))}>
                  <Icono nombre="x" pequeno />
                </button>
              </div>
              <div className={estilos.dias} role="group" aria-label={`Días del turno ${i + 1}`}>
                {DIAS.map((d) => {
                  const si = t.dias.includes(d.n)
                  return (
                    <button
                      key={d.n}
                      type="button"
                      className={estilos.chip}
                      aria-pressed={si}
                      aria-label={d.largo}
                      onClick={() => ponerTurno(i, { dias: si ? t.dias.filter((x) => x !== d.n) : [...t.dias, d.n].sort((x, y) => x - y) })}
                    >
                      {d.corto}
                    </button>
                  )
                })}
              </div>
              <div className={estilos.horas}>
                <label>
                  <span className="small">Desde</span>
                  <input type="time" className={estilos.campo} value={t.desde} onChange={(e) => ponerTurno(i, { desde: e.target.value })} aria-label={`Turno ${i + 1}, desde`} />
                </label>
                <label>
                  <span className="small">Hasta</span>
                  <input type="time" className={estilos.campo} value={t.hasta} onChange={(e) => ponerTurno(i, { hasta: e.target.value })} aria-label={`Turno ${i + 1}, hasta`} />
                </label>
                <label>
                  <span className="small">Aforo</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={999999}
                    className={estilos.campo}
                    value={Number.isFinite(t.aforo) ? t.aforo : ''}
                    onChange={(e) => ponerTurno(i, { aforo: e.target.value === '' ? NaN : Math.floor(Number(e.target.value)) })}
                    aria-label={`Turno ${i + 1}, aforo en personas`}
                  />
                </label>
              </div>
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn--text" onClick={() => poner('turnos', [...b.turnos, TURNO_NUEVO])}>
          <Icono nombre="plus" pequeno /> Añadir turno
        </button>
        {problemaTurnos ? <p className={estilos.error}>{problemaTurnos}</p> : null}
      </section>

      <section aria-labelledby="aj-cerrado">
        <h2 className="section-title" id="aj-cerrado">
          Días cerrados
        </h2>
        <p className={`small ${estilos.nota}`}>Vacaciones, festivos o un evento privado: ese día el agente no da mesa.</p>
        {proximos.length > 0 ? (
          <ul className={estilos.cerrados}>
            {proximos.map((d) => (
              <li key={d}>
                <span>{formatearDia(d, 'largo')}</span>
                <button type="button" className={estilos.quitar} aria-label={`Abrir el ${formatearDia(d, 'largo')}`} onClick={() => poner('dias_cerrados', b.dias_cerrados.filter((x) => x !== d))}>
                  <Icono nombre="x" pequeno />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sub">No hay ningún día cerrado por delante.</p>
        )}
        {pasados > 0 ? <p className="small">Y {pasados === 1 ? '1 día ya pasado' : `${pasados} días ya pasados`}.</p> : null}
        <div className={estilos.anadir}>
          <input type="date" className={estilos.campo} value={cerradoNuevo} min={hoy} onChange={(e) => setCerradoNuevo(e.target.value)} aria-label="Día que cierra" />
          <button
            type="button"
            className="btn btn--secondary"
            disabled={!cerradoNuevo || cerradoNuevo < hoy || b.dias_cerrados.includes(cerradoNuevo)}
            onClick={() => {
              poner('dias_cerrados', [...b.dias_cerrados, cerradoNuevo].sort())
              setCerradoNuevo('')
            }}
          >
            Cerrar ese día
          </button>
        </div>
      </section>

      <section aria-labelledby="aj-reglas">
        <h2 className="section-title" id="aj-reglas">
          Reservas por teléfono
        </h2>
        <div className="group">
          <label className="field">
            <span className="field__label">Grupo más grande</span>
            <input
              className="field__input num"
              type="number"
              inputMode="numeric"
              min={1}
              value={Number.isFinite(b.grupo_max) ? b.grupo_max : ''}
              onChange={(e) => poner('grupo_max', e.target.value === '' ? NaN : Math.floor(Number(e.target.value)))}
            />
          </label>
          <label className="field">
            <span className="field__label">Reservar como tarde</span>
            <select className={`field__input ${estilos.select}`} value={b.antelacion_min_minutos} onChange={(e) => poner('antelacion_min_minutos', Number(e.target.value))}>
              {ANTELACIONES.some((a) => a.minutos === b.antelacion_min_minutos) ? null : <option value={b.antelacion_min_minutos}>{b.antelacion_min_minutos} minutos antes</option>}
              {ANTELACIONES.map((a) => (
                <option key={a.minutos} value={a.minutos}>
                  {a.texto}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className={`small ${estilos.nota}`}>Si piden para más personas, el agente no confirma: lo deja apuntado para que llaméis vosotros.</p>
      </section>

      <section aria-labelledby="aj-avisos">
        <h2 className="section-title" id="aj-avisos">
          A quién avisa toBook
        </h2>
        <div className="group">
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Móvil (SMS)</span>
            <input className="field__input" type="tel" inputMode="tel" value={b.telefono_aviso} placeholder="600 00 00 00" maxLength={40} onChange={(e) => poner('telefono_aviso', e.target.value)} />
          </label>
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Correos (separados por comas)</span>
            <input className="field__input" type="text" inputMode="email" value={b.email_aviso} placeholder="sala@restaurante.es" maxLength={1000} onChange={(e) => poner('email_aviso', e.target.value)} />
          </label>
        </div>
        <p className={`small ${estilos.nota}`}>Llega un aviso con cada reserva nueva, cambio o cancelación, y cuando algo queda pendiente.</p>
      </section>

      <div className={estilos.pie} aria-live="polite">
        {afectadas ? (
          <div className={estilos.confirmar} role="alert">
            <p>{afectadas}</p>
            <div>
              <button type="button" className="btn btn--primary" disabled={guardando} onClick={() => guardar(true)}>
                Guardar igual
              </button>
              <button type="button" className="btn btn--secondary" disabled={guardando} onClick={() => setAfectadas(null)}>
                Revisarlo
              </button>
            </div>
          </div>
        ) : (
          <>
            {error ? <p className={estilos.error}>{error}</p> : hecho ? <p className={estilos.ok}>Guardado. El agente ya lo usa en la próxima llamada.</p> : null}
            <div className={estilos.botones}>
              {hayCambios ? (
                <button type="button" className="btn btn--secondary" disabled={guardando} onClick={() => setB(base)}>
                  Deshacer cambios
                </button>
              ) : null}
              <button type="submit" className="btn btn--primary" disabled={!hayCambios || guardando}>
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </>
        )}
      </div>
    </form>
  )
}
