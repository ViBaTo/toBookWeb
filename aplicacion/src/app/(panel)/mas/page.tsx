import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { localesDelGrupo, sesionActual } from '@/lib/sesion'
import { cerrarSesion } from '@/acciones/sesion'
import { Cargando } from '@/componentes/Cargando'
import { FilaEnlace } from '@/componentes/FilaEnlace'

export const metadata = { title: 'Más · toBook' }

export default function Mas() {
  return (
    <Suspense fallback={<Cargando filas={3} />}>
      <ContenidoMas />
    </Suspense>
  )
}

async function ContenidoMas() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const delGrupo = localesDelGrupo(sesion)
  const grupo = delGrupo.length > 1
  return (
    <>
      <h1 className="large-title">Más</h1>
      <ul className="group">
        <FilaEnlace href="/contactos">Contactos</FilaEnlace>
        <FilaEnlace href="/cifras">Cifras de {sesion.activo.nombre}</FilaEnlace>
        {grupo ? (
          <FilaEnlace href="/cifras/grupo" dato={delGrupo.length}>
            Todos los locales
          </FilaEnlace>
        ) : null}
        {sesion.papel === 'dueno' ? <FilaEnlace href="/ajustes">Ajustes y equipo</FilaEnlace> : null}
      </ul>
      <form action={cerrarSesion} style={{ marginTop: 'var(--sp-6)' }}>
        <button type="submit" className="btn btn--secondary btn--block">
          Cerrar sesión
        </button>
      </form>
      <p className="small" style={{ marginTop: 'var(--sp-2)', textAlign: 'center' }}>
        Has entrado como {sesion.email}
      </p>
    </>
  )
}
