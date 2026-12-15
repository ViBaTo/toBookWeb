import { Suspense, type ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerContactos } from '@/lib/lecturas/contactos'
import { ordenarContactos } from '@/lib/dominio/contactos'
import { diaRelativo, hoyEnMadrid } from '@/lib/dominio/fechas'
import { telefonoVisible } from '@/lib/dominio/llamadas'
import { ahora } from '@/lib/dominio/reloj'
import { Cargando } from '@/componentes/Cargando'
import { ListaDetalle } from '@/componentes/ListaDetalle'
import { ListaContactos, type FilaContacto } from '@/componentes/ListaContactos'
import { Vacio } from '@/componentes/Vacio'

export const metadata = { title: 'Contactos · toBook' }

export default function LayoutContactos({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Cargando />}>
      <Contenido>{children}</Contenido>
    </Suspense>
  )
}

async function Contenido({ children }: { children: ReactNode }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const hoy = hoyEnMadrid(ahora())
  const contactos = ordenarContactos(await leerContactos(sesion.activo.id))
  const filas: FilaContacto[] = contactos.map((c) => ({
    ...c,
    numero: telefonoVisible(c.telefono),
    cuando: c.proxima_fecha ? `viene ${diaRelativo(c.proxima_fecha, hoy).toLowerCase()}` : c.ultima_fecha ? `vino ${diaRelativo(c.ultima_fecha, hoy).toLowerCase()}` : null,
  }))
  const lista = (
    <>
      <h1 className="large-title">Contactos</h1>
      {filas.length === 0 ? (
        <Vacio icono="people" titulo="Todavía no hay clientes" texto="Cada persona que reserve, por teléfono o en la sala, aparecerá aquí con sus visitas y su nota." />
      ) : (
        <ListaContactos filas={filas} />
      )}
    </>
  )
  return (
    <ListaDetalle base="/contactos" lista={lista} vacio={<p>Elige un cliente para ver sus reservas, sus llamadas y su nota.</p>}>
      {children}
    </ListaDetalle>
  )
}
