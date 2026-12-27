import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { localesDelGrupo, sesionActual } from '@/lib/sesion'
import { leerCifras, DIAS_ADELANTE, DIAS_ATRAS } from '@/lib/lecturas/cifras'
import { ahora } from '@/lib/dominio/reloj'
import { diaRelativo, formatearDia, sumarDias } from '@/lib/dominio/fechas'
import { apuntadasEl, cifrasDeDias, cifrasDeLlamadas, cifrasDelDia, ordenarGrupo, porcentaje, sumarCifras, type CifrasDia, type FilaGrupo } from '@/lib/dominio/cifras'
import { personas } from '@/lib/dominio/textos'
import { Cargando } from '@/componentes/Cargando'
import { FilaDia, Numeros } from '@/componentes/Cifras'
import { FilaLocalGrupo } from '@/componentes/FilaLocalGrupo'
import { SoloAncho } from '@/componentes/SoloAncho'
import { TablaGrupo } from '@/componentes/TablaGrupo'
import estilos from '../cifras.module.css'

export const metadata = { title: 'Todos los locales · toBook' }

export default function Grupo() {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoGrupo />
    </Suspense>
  )
}

async function ContenidoGrupo() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const ids = localesDelGrupo(sesion).map((l) => l.id)
  if (ids.length < 2) redirect('/cifras')
  const datos = await leerCifras(ids, ahora())
  const { hoy } = datos
  const desdeSemana = sumarDias(hoy, -DIAS_ATRAS)

  const porLocal = datos.locales.map((local) => {
    const reservas = datos.reservas.filter((r) => r.local_id === local.id)
    const bloqueos = datos.bloqueos.filter((b) => b.local_id === local.id)
    return {
      local,
      reservas,
      hoy: cifrasDelDia(local, hoy, reservas, bloqueos),
      proximos: cifrasDeDias(local, hoy, DIAS_ADELANTE, reservas, bloqueos),
      semana: sumarCifras(cifrasDeDias(local, desdeSemana, DIAS_ATRAS, reservas, bloqueos)),
    }
  })
  const filas: FilaGrupo[] = ordenarGrupo(
    porLocal.map((p) => ({ local: { id: p.local.id, nombre: p.local.nombre, estado: p.local.estado }, hoy: p.hoy, semana: p.semana, pendientes: datos.pendientes[p.local.id] ?? 0 })),
  )
  const totalHoy = sumarCifras(porLocal.map((p) => p.hoy))
  const apuntadas = apuntadasEl(datos.reservas, hoy)
  const llamadasHoy = cifrasDeLlamadas(datos.llamadas, hoy, hoy)
  const semana = sumarCifras(porLocal.map((p) => p.semana))
  // Próximos 7 días del grupo: suma día a día.
  const proximos: Array<Pick<CifrasDia, 'fecha' | 'cerrado' | 'ocupacion' | 'reservas' | 'personas' | 'aforo'>> = Array.from({ length: DIAS_ADELANTE }, (_, i) => {
    const delDia = porLocal.map((p) => p.proximos[i])
    const t = sumarCifras(delDia)
    return { fecha: delDia[0]?.fecha ?? sumarDias(hoy, i), cerrado: delDia.every((d) => d.cerrado), ocupacion: t.ocupacion, reservas: t.reservas, personas: t.personas, aforo: t.aforo }
  })
  const pendientesTotal = Object.values(datos.pendientes).reduce((s, n) => s + n, 0)

  return (
    <div className={`ancho ${estilos.grupo}`}>
      <h1 className="large-title">Cifras</h1>
      <nav className={estilos.segmento} aria-label="Ver">
        <Link href="/cifras">{sesion.activo.nombre}</Link>
        <Link href="/cifras/grupo" aria-current="page">
          Todos los locales
        </Link>
      </nav>

      <section aria-labelledby="g-hoy-t">
        <h2 className="section-title" id="g-hoy-t">
          Hoy en {datos.locales.length} locales · {formatearDia(hoy, 'corto')}
        </h2>
        <Numeros
          items={[
            { valor: totalHoy.reservas, texto: 'Reservas' },
            { valor: totalHoy.personas, texto: 'Personas' },
            { valor: porcentaje(totalHoy.ocupacion), texto: 'Ocupación' },
          ]}
        />
        <Numeros
          items={[
            { valor: apuntadas.reservas, texto: 'Apuntadas hoy' },
            { valor: llamadasHoy.cogidas, texto: 'Llamadas' },
            { valor: pendientesTotal, texto: 'Pendientes' },
          ]}
        />
        <p className="group__footer">«Apuntadas hoy» son las que se han reservado hoy, sean para el día que sean ({personas(apuntadas.personas)}).</p>
      </section>

      <section aria-labelledby="g-locales-t">
        <h2 className="section-title" id="g-locales-t">
          Hoy por local
        </h2>
        <SoloAncho
          sino={
            <ul className="group">
              {filas.map((f) => (
                <FilaLocalGrupo key={f.local.id} fila={f} />
              ))}
            </ul>
          }
        >
          <TablaGrupo filas={filas} />
        </SoloAncho>
        <p className="group__footer">Toca un local para ver su día.</p>
      </section>

      <section aria-labelledby="g-proximos-t">
        <h2 className="section-title" id="g-proximos-t">
          Próximos 7 días, todo el grupo
        </h2>
        <ul className="group">
          {proximos.map((d) => (
            <FilaDia key={d.fecha} dia={d} etiqueta={diaRelativo(d.fecha, hoy)} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="g-semana-t">
        <h2 className="section-title" id="g-semana-t">
          Últimos 7 días, todo el grupo
        </h2>
        <Numeros
          items={[
            { valor: semana.personas, texto: 'Personas' },
            { valor: porcentaje(semana.ocupacion), texto: 'Ocupación' },
            { valor: semana.noVinieron, texto: 'No vinieron' },
          ]}
        />
        <p className="group__footer">Sin contar hoy. {semana.delAgente} reservas las cogió el agente.</p>
      </section>
    </div>
  )
}
