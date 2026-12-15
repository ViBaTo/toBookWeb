import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerMesas } from '@/lib/lecturas/mesas'
import { ahora } from '@/lib/dominio/reloj'
import { hoyEnMadrid } from '@/lib/dominio/fechas'
import { borradorDelPlano } from '@/lib/dominio/mesas'
import { Cargando } from '@/componentes/Cargando'
import { Icono } from '@/componentes/Icono'
import { Vacio } from '@/componentes/Vacio'
import { EditorPlano } from '@/componentes/EditorPlano'
import estilos from '../mesas.module.css'

export const metadata = { title: 'Plano · toBook' }

export default function Plano() {
  return (
    <Suspense fallback={<Cargando />}>
      <ContenidoPlano />
    </Suspense>
  )
}

async function ContenidoPlano() {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const datos = await leerMesas(sesion.activo.id, hoyEnMadrid(ahora()))
  if (!datos) redirect('/entrar')
  const cabecera = (
    <p className={`topbar__day ${estilos.dia}`}>
      <Link href="/mesas" className={estilos.volver}>
        <Icono nombre="chev-left" pequeno />
        Mesas
      </Link>
    </p>
  )
  if (sesion.papel !== 'dueno') {
    return (
      <>
        {cabecera}
        <Vacio icono="lock" titulo="Solo el dueño cambia el plano" texto="Pídeselo al dueño del local." />
      </>
    )
  }
  const borrador = borradorDelPlano(datos.zonas, datos.mesas)
  // Sin plano se enseña uno de ejemplo, y un plano viejo puede abrirse con mesas recolocadas: eso aún no está guardado.
  const pendiente =
    datos.zonas.length === 0 ||
    borrador.some((z) => z.mesas.some((m) => datos.mesas.some((o) => o.id === m.id && (o.x !== m.x || o.y !== m.y))))
  return (
    <div className={estilos.ancho}>
      {cabecera}
      <h1 className="large-title">{datos.mesas.length > 0 ? 'Cambiar plano' : 'Dibujar el plano'}</h1>
      <p className="sub">
        Dibuja {datos.local.nombre} como es: pon las mesas, arrástralas a su sitio y dile a cada una cuántas sillas tiene. Una zona por sala o terraza.
      </p>
      <EditorPlano inicial={borrador} pendiente={pendiente} />
    </div>
  )
}
