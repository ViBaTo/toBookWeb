import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerCifras, DIAS_ADELANTE, DIAS_ATRAS } from '@/lib/lecturas/cifras'
import { ahora } from '@/lib/dominio/reloj'
import { diaRelativo, formatearDia, sumarDias } from '@/lib/dominio/fechas'
import { apuntadasEl, cifrasDeDias, cifrasDeLlamadas, cifrasDelDia, porcentaje, sumarCifras } from '@/lib/dominio/cifras'
import { personas } from '@/lib/dominio/textos'
import { Cargando } from '@/componentes/Cargando'
import { FilaDia, Numeros, reservasTexto } from '@/componentes/Cifras'
import { Medidor } from '@/componentes/Medidor'
import estilos from './cifras.module.css'

export const metadata = { title: 'Cifras · toBook' }

export default function Cifras() {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoCifras />
    </Suspense>
  )
}

async function ContenidoCifras() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const datos = await leerCifras([sesion.activo.id], ahora())
  const local = datos.locales[0]
  if (!local) redirect('/entrar')
  const { hoy } = datos
  const bloqueos = datos.bloqueos
  const dia = cifrasDelDia(local, hoy, datos.reservas, bloqueos)
  const apuntadas = apuntadasEl(datos.reservas, hoy)
  const llamadasHoy = cifrasDeLlamadas(datos.llamadas, hoy, hoy)
  const proximos = cifrasDeDias(local, hoy, DIAS_ADELANTE, datos.reservas, bloqueos)
  const pasados = cifrasDeDias(local, sumarDias(hoy, -DIAS_ATRAS), DIAS_ATRAS, datos.reservas, bloqueos)
  const semana = sumarCifras(pasados)
  const llamadasSemana = cifrasDeLlamadas(datos.llamadas, sumarDias(hoy, -DIAS_ATRAS), sumarDias(hoy, -1))
  const grupo = sesion.locales.length > 1 && sesion.papel === 'dueno'

  return (
    <>
      <h1 className="large-title">Cifras</h1>
      {grupo ? (
        <nav className={estilos.segmento} aria-label="Ver">
          <Link href="/cifras" aria-current="page">
            {local.nombre}
          </Link>
          <Link href="/cifras/grupo">Todos los locales</Link>
        </nav>
      ) : null}

      <section aria-labelledby="hoy-t">
        <h2 className="section-title" id="hoy-t">
          Hoy · {formatearDia(hoy, 'corto')}
        </h2>
        <Numeros
          items={[
            { valor: dia.reservas, texto: 'Reservas' },
            { valor: dia.personas, texto: 'Personas' },
            { valor: dia.cerrado ? '—' : porcentaje(dia.ocupacion), texto: 'Ocupación' },
          ]}
        />
        {dia.cerrado ? <p className="group__footer">Hoy está cerrado.</p> : <Medidor turnos={dia.turnos} />}
        <p className="group__footer">
          {dia.sinConfirmar} sin confirmar · {dia.canceladas === 1 ? '1 cancelada' : `${dia.canceladas} canceladas`} · {dia.noVinieron === 1 ? '1 no vino' : `${dia.noVinieron} no vinieron`}
          {dia.reservas ? ` · ${dia.delAgente} de ${dia.reservas} las cogió el agente` : ''}
        </p>
      </section>

      <section aria-labelledby="apuntadas-t">
        <h2 className="section-title" id="apuntadas-t">
          Apuntadas hoy
        </h2>
        <Numeros
          items={[
            { valor: apuntadas.reservas, texto: 'Reservas' },
            { valor: apuntadas.personas, texto: 'Personas' },
            { valor: apuntadas.delAgente, texto: 'Por el agente' },
          ]}
        />
        <p className="group__footer">Lo que se ha reservado hoy, sea para el día que sea.</p>
      </section>

      <section aria-labelledby="llamadas-t">
        <h2 className="section-title" id="llamadas-t">
          Llamadas de hoy
        </h2>
        <Numeros
          items={[
            { valor: llamadasHoy.cogidas, texto: 'Cogidas' },
            { valor: llamadasHoy.conReserva, texto: 'Con reserva' },
            { valor: llamadasHoy.recados, texto: 'Recados' },
          ]}
        />
      </section>

      <section aria-labelledby="proximos-t">
        <h2 className="section-title" id="proximos-t">
          Próximos 7 días
        </h2>
        <ul className="group">
          {proximos.map((d) => (
            <FilaDia key={d.fecha} dia={d} etiqueta={diaRelativo(d.fecha, hoy)} href={`/reservas?dia=${d.fecha}`} />
          ))}
        </ul>
        <p className="group__footer">
          {reservasTexto(sumarCifras(proximos).reservas)} · {personas(sumarCifras(proximos).personas)} en toda la semana.
        </p>
      </section>

      <section aria-labelledby="pasados-t">
        <h2 className="section-title" id="pasados-t">
          Últimos 7 días
        </h2>
        <Numeros
          items={[
            { valor: semana.personas, texto: 'Personas' },
            { valor: porcentaje(semana.ocupacion), texto: 'Ocupación' },
            { valor: semana.noVinieron, texto: 'No vinieron' },
          ]}
        />
        <Numeros
          items={[
            { valor: semana.delAgente, texto: 'Del agente' },
            { valor: llamadasSemana.cogidas, texto: 'Llamadas' },
            { valor: llamadasSemana.minutos, texto: 'Minutos' },
          ]}
        />
        <p className="group__footer">Sin contar hoy. toBook cuenta reservas y personas; la caja no pasa por aquí.</p>
      </section>
    </>
  )
}
