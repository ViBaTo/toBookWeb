'use client'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { cambiarReserva, guardarReserva, turnosParaHoja, type TurnoHoja } from '@/acciones/reservas'
import type { Resultado } from '@/acciones/resultado'
import { formatearDia, hhmm, sumarDias } from '@/lib/dominio/fechas'
import { etiquetaDeHora, horasDeTurno } from '@/lib/dominio/turnos'
import type { Aviso } from '@/lib/dominio/textos'
import type { Reserva } from '@/lib/dominio/tipos'
import { AvisoEnLinea } from './AvisoEnLinea'
import { Hoja } from './Hoja'
import estilos from './ReservaNueva.module.css'

type Props = {
  hoy: string
  horaAhora: string
  diaInicial: string
  /** Para cambiar una reserva: la hoja sale con sus datos. */
  reserva?: Reserva
  alCerrar: () => void
  alGuardar: (texto: string) => void
}

const aMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5))

export function ReservaNueva({ hoy, horaAhora, diaInicial, reserva, alCerrar, alGuardar }: Props) {
  const router = useRouter()
  const clave = useRef<string>(crypto.randomUUID())
  const [comensales, setComensales] = useState<number | null>(reserva?.comensales ?? null)
  const [masDe9, setMasDe9] = useState((reserva?.comensales ?? 0) >= 10)
  const [fecha, setFecha] = useState(reserva?.fecha ?? diaInicial)
  const [hora, setHora] = useState<string | null>(reserva ? hhmm(reserva.hora) : null)
  const [nombre, setNombre] = useState(reserva?.nombre ?? '')
  const [telefono, setTelefono] = useState(reserva?.telefono ?? '')
  const [notas, setNotas] = useState(reserva?.notas ?? '')
  const [dia, setDia] = useState<{ fecha: string; cerrado: boolean; turnos: TurnoHoja[] } | null>(null)
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, empezar] = useTransition()

  useEffect(() => {
    let vivo = true
    turnosParaHoja(fecha).then((d) => vivo && setDia({ fecha, ...d }))
    return () => {
      vivo = false
    }
  }, [fecha])

  const turnos = dia?.fecha === fecha ? dia.turnos : []
  const cerrado = dia?.fecha === fecha && dia.cerrado
  const n = comensales ?? 0
  // Al cambiar una reserva, sus propias personas no cuentan contra ella misma.
  const ocupadosEn = (t: TurnoHoja) =>
    reserva && reserva.fecha === fecha && reserva.estado === 'confirmada' && aMin(hhmm(reserva.hora)) >= aMin(t.desde) && aMin(hhmm(reserva.hora)) < aMin(t.hasta) ? t.ocupados - reserva.comensales : t.ocupados
  const pasada = (h: string) => fecha < hoy || (fecha === hoy && h <= horaAhora)

  const otraHora = () => {
    if (!hora) return
    let mejor: string | null = null
    for (const t of turnos) {
      if (t.bloqueado || etiquetaDeHora({ ocupados: ocupadosEn(t), aforo: t.aforo }, n) === 'llena') continue
      for (const h of horasDeTurno(t)) {
        if (pasada(h)) continue
        if (!mejor || Math.abs(aMin(h) - aMin(hora)) < Math.abs(aMin(mejor) - aMin(hora))) mejor = h
      }
    }
    if (mejor) {
      setHora(mejor)
      setAviso(null)
    } else setError('No queda ninguna hora con sitio ese día.')
  }

  const enviar = (forzar: boolean) => {
    setError(null)
    if (!comensales || comensales < 1) return setError('Elige cuántas personas.')
    if (!hora) return setError('Elige una hora.')
    if (!nombre.trim()) return setError('Falta el nombre.')
    empezar(async () => {
      const datos = { fecha, hora, comensales, nombre, telefono, notas, forzar }
      const r: Resultado<{ reservaId: string }> = reserva ? await cambiarReserva(reserva.id, datos) : await guardarReserva(datos, clave.current)
      if (r.ok) {
        alGuardar(reserva ? 'Reserva cambiada' : 'Reserva guardada')
        router.refresh()
        return
      }
      if (r.aviso) {
        setAviso(r.aviso)
        return
      }
      if (r.releer) {
        alGuardar(r.texto)
        router.refresh()
        return
      }
      setError(r.texto)
    })
  }

  const elegirDia = (f: string) => {
    setFecha(f)
    setHora(null)
    setAviso(null)
  }
  const esOtroDia = fecha !== hoy && fecha !== sumarDias(hoy, 1)

  return (
    <Hoja
      titulo={reserva ? 'Cambiar reserva' : 'Reserva nueva'}
      cerrarTexto="Cancelar"
      alCerrar={alCerrar}
      pie={
        aviso ? (
          <button type="button" className="btn btn--primary btn--block" disabled={guardando} onClick={() => enviar(true)}>
            Guardar igualmente
          </button>
        ) : (
          <button type="button" className="btn btn--primary btn--block" disabled={guardando || cerrado} onClick={() => enviar(false)}>
            {reserva ? 'Guardar cambios' : 'Guardar reserva'}
          </button>
        )
      }
    >
      <div className="group">
        <div className={estilos.bloque}>
          <div className={estilos.cabeza}>
            <span>Personas</span>
            <span className={estilos.valor}>{comensales ?? ''}</span>
          </div>
          <div className={estilos.personas}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => (
              <button key={k} type="button" className={estilos.chip} aria-pressed={!masDe9 && comensales === k} onClick={() => (setMasDe9(false), setComensales(k), setAviso(null))}>
                {k}
              </button>
            ))}
            <button type="button" className={estilos.chip} aria-pressed={masDe9} onClick={() => (setMasDe9(true), setComensales(comensales && comensales >= 10 ? comensales : null), setAviso(null))}>
              10+
            </button>
          </div>
          {masDe9 ? (
            <label className={`field ${estilos.cuantas}`}>
              <span className="field__label">¿Cuántas?</span>
              <input
                className="field__input"
                type="number"
                inputMode="numeric"
                min={10}
                max={60}
                value={comensales ?? ''}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  setComensales(Number.isInteger(v) && v >= 1 && v <= 60 ? v : null)
                  setAviso(null)
                }}
              />
            </label>
          ) : null}
        </div>

        <div className={estilos.bloque}>
          <div className={estilos.cabeza}>
            <span>Día</span>
            <span className={estilos.valor}>{formatearDia(fecha, 'largo')}</span>
          </div>
          <div className={estilos.dias}>
            <button type="button" className={estilos.chip} aria-pressed={fecha === hoy} onClick={() => elegirDia(hoy)}>
              Hoy
            </button>
            <button type="button" className={estilos.chip} aria-pressed={fecha === sumarDias(hoy, 1)} onClick={() => elegirDia(sumarDias(hoy, 1))}>
              Mañana
            </button>
            <label className={estilos.chip} aria-pressed={esOtroDia} data-pulsado={esOtroDia}>
              Otro día
              <input type="date" className={estilos.fechaOculta} min={hoy} value={fecha} onChange={(e) => e.target.value && elegirDia(e.target.value)} aria-label="Otro día" />
            </label>
          </div>
        </div>

        <div className={estilos.bloque}>
          <div className={estilos.cabeza}>
            <span>Hora</span>
            <span className={estilos.valor}>{hora ?? ''}</span>
          </div>
          {cerrado ? <p className="sub">Ese día está cerrado.</p> : null}
          {turnos.map((t) => (
            <div key={t.desde} className={estilos.turno}>
              <p className="small">
                {t.nombre}
                {t.bloqueado ? ' · Bloqueado' : ''}
              </p>
              <div className={estilos.horas}>
                {horasDeTurno(t)
                  .filter((h) => !pasada(h))
                  .map((h) => {
                    const et = t.bloqueado ? 'llena' : n ? etiquetaDeHora({ ocupados: ocupadosEn(t), aforo: t.aforo }, n) : null
                    return (
                      <button key={h} type="button" className={`${estilos.chip} ${et === 'llena' ? estilos.llena : ''}`} aria-pressed={hora === h} onClick={() => (setHora(h), setAviso(null))}>
                        {h}
                        {et ? <span className={estilos.estado}>{t.bloqueado ? 'bloqueada' : et}</span> : null}
                      </button>
                    )
                  })}
              </div>
            </div>
          ))}
          {aviso ? (
            <AvisoEnLinea aviso={aviso}>
              <button type="button" className="btn btn--text" onClick={otraHora}>
                Elegir otra hora
              </button>
            </AvisoEnLinea>
          ) : null}
        </div>
      </div>

      <div className={`group ${estilos.datos}`}>
        <label className="field field--stack">
          <span className={estilos.etiqueta}>Nombre</span>
          <input className="field__input" value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="off" maxLength={120} />
        </label>
        <label className="field field--stack">
          <span className={estilos.etiqueta}>
            Teléfono <span className={estilos.opcional}>opcional</span>
          </span>
          <input className="field__input" type="tel" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} autoComplete="off" maxLength={40} />
        </label>
        <label className="field field--stack">
          <span className={estilos.etiqueta}>Nota</span>
          <textarea className={`field__input ${estilos.area}`} value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={500} />
        </label>
      </div>
      {error ? (
        <p className={estilos.error} role="alert">
          {error}
        </p>
      ) : null}
    </Hoja>
  )
}
