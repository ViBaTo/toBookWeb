import Link from 'next/link'
import { leerDias } from '@/lib/lecturas/dia'
import { cifrasDeDias, estadoDelDia } from '@/lib/dominio/cifras'
import { diaCorto, lunesDe, sumarDias } from '@/lib/dominio/fechas'
import estilos from './Semana.module.css'

/** La semana de un vistazo: una fila por día con sus reservas, personas y lo lleno que va cada turno. */
export async function Semana({ localId, dia, hoy }: { localId: string; dia: string; hoy: string }) {
  const lunes = lunesDe(dia)
  const datos = await leerDias(localId, lunes, sumarDias(lunes, 6))
  if (!datos) return null
  const dias = cifrasDeDias(datos.local, lunes, 7, datos.reservas, datos.bloqueos)
  return (
    <section aria-labelledby="semana-t" className={estilos.semana}>
      <h2 className="section-title" id="semana-t">
        La semana
      </h2>
      <ol className={estilos.dias}>
        {dias.map((d) => {
          const c = diaCorto(d.fecha)
          const estado = estadoDelDia(d)
          return (
            <li key={d.fecha}>
              <Link href={`/reservas?dia=${d.fecha}`} className={estilos.dia} aria-current={d.fecha === dia ? 'date' : undefined}>
                <span className={estilos.fecha}>
                  <span className="small">{c.semana}</span>
                  <b className={d.fecha === hoy ? estilos.hoy : ''}>{c.numero}</b>
                </span>
                <span className={estilos.cuerpo}>
                  <span className={estilos.linea}>
                    {d.cerrado ? (
                      <span className="sub">Cerrado</span>
                    ) : (
                      <>
                        <strong>{d.reservas === 1 ? '1 reserva' : `${d.reservas} reservas`}</strong>
                        <span className="sub">{d.personas} pers.</span>
                      </>
                    )}
                    {estado && estado !== 'Cerrado' ? <span className={`small ${estilos.aviso}`}>{estado}</span> : null}
                  </span>
                  {d.cerrado ? null : (
                    <span className={estilos.turnos}>
                      {d.turnos.map((t) => (
                        <span key={t.desde} className={estilos.turno} title={`${t.nombre}: ${t.ocupados} de ${t.aforo}`}>
                          <span className="visually-hidden">
                            {t.nombre}: {t.ocupados} de {t.aforo}.
                          </span>
                          <i style={{ width: `${Math.min(100, Math.round((t.ocupados / Math.max(t.aforo, 1)) * 100))}%` }} aria-hidden="true" />
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
