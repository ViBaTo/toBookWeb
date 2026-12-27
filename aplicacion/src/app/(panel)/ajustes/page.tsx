import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerAjustes } from '@/lib/lecturas/ajustes'
import { leerEquipo } from '@/acciones/ajustes'
import { ahora } from '@/lib/dominio/reloj'
import { hoyEnMadrid } from '@/lib/dominio/fechas'
import { Cargando } from '@/componentes/Cargando'
import { Vacio } from '@/componentes/Vacio'
import { FichaLocal } from '@/componentes/FichaLocal'
import { Equipo } from '@/componentes/Equipo'
import estilos from '@/componentes/Ajustes.module.css'

export const metadata = { title: 'Ajustes · toBook' }

export default function PaginaAjustes() {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoAjustes />
    </Suspense>
  )
}

async function ContenidoAjustes() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  if (sesion.papel !== 'dueno') {
    return (
      <>
        <h1 className="large-title">Ajustes</h1>
        <Vacio icono="lock" titulo="Solo el dueño cambia los ajustes" texto="Pídeselo al dueño del local." />
      </>
    )
  }
  const [ajustes, equipo] = await Promise.all([leerAjustes(sesion.activo.id), leerEquipo()])
  if (!ajustes) redirect('/entrar')
  return (
    <div className="ancho">
      <h1 className="large-title">Ajustes de {sesion.activo.nombre}</h1>
      <p className="sub">Lo que el agente dice por teléfono, cuándo da mesa y a quién avisa. Los cambios valen desde la próxima llamada.</p>
      <div className={estilos.columnas}>
        <FichaLocal key={sesion.activo.id} inicial={ajustes} nombre={ajustes.nombre} hoy={hoyEnMadrid(ahora())} />
        <Equipo key={`e-${sesion.activo.id}`} inicial={equipo.ok ? equipo.personas : []} local={sesion.activo.nombre} error={equipo.ok ? undefined : equipo.texto} />
      </div>
    </div>
  )
}
