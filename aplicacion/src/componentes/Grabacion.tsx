'use client'
import { useEffect, useRef, useState } from 'react'
import { minutero, type Turno } from '@/lib/dominio/llamadas'
import estilos from './Llamadas.module.css'

const VELOCIDADES = [1, 1.5, 2]

/**
 * La grabación y la conversación juntas: tocar una frase salta a ese momento, y mientras suena
 * se marca la frase que se está oyendo. Sin grabación, la conversación se lee igual.
 */
export function Grabacion({ audio, turnos, duracion }: { audio: string | null; turnos: Turno[]; duracion: number | null }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [suena, setSuena] = useState(false)
  const [ahora, setAhora] = useState(0)
  const [total, setTotal] = useState(duracion ?? 0)
  const [velocidad, setVelocidad] = useState(1)
  const [fallo, setFallo] = useState(false)

  useEffect(() => {
    if (ref.current) ref.current.playbackRate = velocidad
  }, [velocidad])

  const ir = (segundo: number, tocar = true) => {
    const a = ref.current
    if (!a) return
    a.currentTime = segundo
    setAhora(segundo)
    if (tocar) void a.play().catch(() => setFallo(true))
  }
  // La frase que suena: la última que empezó antes de ahora.
  const sonando = suena || ahora > 0 ? turnos.reduce((sel, t, i) => (t.segundo !== null && t.segundo <= ahora + 0.2 ? i : sel), -1) : -1
  const conAudio = !!audio && !fallo

  return (
    <>
      {audio ? (
        <section aria-labelledby="grabacion-t" className={estilos.seccion}>
          <h2 className="section-title" id="grabacion-t">
            Grabación
          </h2>
          {fallo ? (
            <p className="sub">No se ha podido cargar la grabación.</p>
          ) : (
            <div className="player">
              <audio
                ref={ref}
                src={audio}
                preload="metadata"
                onPlay={() => setSuena(true)}
                onPause={() => setSuena(false)}
                onEnded={() => setSuena(false)}
                onTimeUpdate={(e) => setAhora(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setTotal(e.currentTarget.duration)}
                onError={() => setFallo(true)}
              />
              <button
                type="button"
                className="player__play"
                aria-label={suena ? 'Pausar la grabación' : 'Reproducir la grabación'}
                onClick={() => {
                  const a = ref.current
                  if (!a) return
                  if (a.paused) void a.play().catch(() => setFallo(true))
                  else a.pause()
                }}
              >
                {suena ? (
                  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: 'currentColor', stroke: 'none' }}>
                    <rect x="5.75" y="4" width="4.5" height="16" rx="1.25" />
                    <rect x="13.75" y="4" width="4.5" height="16" rx="1.25" />
                  </svg>
                ) : (
                  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" style={{ fill: 'currentColor', stroke: 'none' }}>
                    <path d="M8.5 5.2c0-.8.9-1.3 1.6-.9l10.3 6.8c.6.4.6 1.4 0 1.8L10.1 19.7c-.7.4-1.6-.1-1.6-.9z" />
                  </svg>
                )}
              </button>
              <input
                className={estilos.barra}
                type="range"
                min={0}
                max={Math.max(total, 1)}
                step={0.1}
                value={Math.min(ahora, Math.max(total, 1))}
                aria-label="Posición de la grabación"
                aria-valuetext={`${minutero(ahora)} de ${minutero(total)}`}
                onChange={(e) => ir(Number(e.target.value), false)}
                style={{ ['--hecho' as string]: `${total ? (ahora / total) * 100 : 0}%` }}
              />
              <p className="player__time">
                {minutero(ahora)} / {minutero(total)}
              </p>
              <button
                type="button"
                className="player__speed"
                aria-label={`Velocidad ${velocidad}×. Cambiar`}
                onClick={() => setVelocidad(VELOCIDADES[(VELOCIDADES.indexOf(velocidad) + 1) % VELOCIDADES.length])}
              >
                {velocidad}×
              </button>
            </div>
          )}
        </section>
      ) : null}

      {turnos.length > 0 ? (
        <section aria-labelledby="conversacion-t" className={estilos.seccion}>
          <h2 className="section-title" id="conversacion-t">
            Conversación
          </h2>
          {conAudio ? <p className="visually-hidden">Toca una frase para escucharla desde ese momento.</p> : null}
          <ol className={estilos.conversacion}>
            {turnos.map((t, i) => {
              const contenido = (
                <>
                  <span className={estilos.quienHabla}>
                    {t.quien}
                    {t.segundo !== null ? ` · ${minutero(t.segundo)}` : ''}
                  </span>
                  <span className={estilos.frase}>{t.texto}</span>
                </>
              )
              return (
                <li key={i} className={t.quien === 'Cliente' ? estilos.cliente : estilos.agente}>
                  {conAudio && t.segundo !== null ? (
                    <button type="button" className={estilos.burbuja} aria-current={sonando === i ? 'true' : undefined} onClick={() => ir(t.segundo as number)}>
                      {contenido}
                    </button>
                  ) : (
                    <p className={estilos.burbuja}>{contenido}</p>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      ) : null}
    </>
  )
}
