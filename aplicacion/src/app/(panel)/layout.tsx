import { Suspense, type ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { contarPendientes } from '@/lib/lecturas/dia'
import { SelectorLocal } from '@/componentes/SelectorLocal'
import { BarraPestanas, Pestanas } from '@/componentes/Pestanas'
import { EnVivo } from '@/componentes/EnVivo'
import estilos from './panel.module.css'

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <main className={`screen ${estilos.pantalla}`}>
        <Suspense fallback={<header className="topbar" />}>
          <Cabecera />
        </Suspense>
        {children}
      </main>
      <Suspense fallback={<BarraPestanas pendientes={0} ruta={null} />}>
        <PestanasEnVivo />
      </Suspense>
    </>
  )
}

async function Cabecera() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const parado = sesion.activo.estado === 'impago' || sesion.activo.estado === 'baja'
  return (
    <>
      <header className="topbar">
        <SelectorLocal
          activo={sesion.activo.id}
          locales={sesion.locales.map((l) => ({ id: l.id, nombre: l.nombre }))}
          verGrupo={sesion.locales.length > 1 && Object.values(sesion.papeles).includes('dueno')}
        />
      </header>
      {parado ? (
        <p className={estilos.parado} role="status">
          El agente no está cogiendo reservas
        </p>
      ) : null}
    </>
  )
}

async function PestanasEnVivo() {
  const sesion = await sesionActual()
  if (!sesion) return <Pestanas pendientes={0} />
  const pendientes = await contarPendientes(sesion.activo.id)
  return (
    <>
      <EnVivo localId={sesion.activo.id} />
      <Pestanas pendientes={pendientes} />
    </>
  )
}
