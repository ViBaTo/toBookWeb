import { Suspense, type ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { sesionActual } from '@/lib/sesion'
import { leerLlamadas } from '@/lib/lecturas/llamadas'
import { ahora } from '@/lib/dominio/reloj'
import { diaRelativo, horaEnMadrid, hoyEnMadrid } from '@/lib/dominio/fechas'
import { duracion, queHizo, quienLlamo, resultadoDeLlamada, telefonoVisible } from '@/lib/dominio/llamadas'
import { Cargando } from '@/componentes/Cargando'
import { ListaDetalle } from '@/componentes/ListaDetalle'
import { ListaLlamadas, type FilaLlamada } from '@/componentes/ListaLlamadas'
import { Vacio } from '@/componentes/Vacio'

export const metadata = { title: 'Llamadas · toBook' }

export default function LayoutLlamadas({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Cargando />}>
      <Contenido>{children}</Contenido>
    </Suspense>
  )
}

async function Contenido({ children }: { children: ReactNode }) {
  const sesion = await sesionActual()
  if (!sesion) redirect('/entrar')
  const llamadas = await leerLlamadas(sesion.activo.id)
  const hoy = hoyEnMadrid(ahora())
  const filas: FilaLlamada[] = llamadas.map((l) => {
    const cuando = new Date(l.inicio ?? l.creado_en)
    return {
      id: l.call_id,
      quien: quienLlamo(l),
      numero: l.tipo === 'web_call' ? null : telefonoVisible(l.desde),
      dia: diaRelativo(hoyEnMadrid(cuando), hoy),
      hora: horaEnMadrid(cuando),
      duracion: duracion(l.duracion_s),
      resultado: resultadoDeLlamada(l.acciones),
      que: queHizo(l.acciones),
      enCurso: l.duracion_s === null,
      web: l.tipo === 'web_call',
    }
  })
  const lista = (
    <>
      <h1 className="large-title">Llamadas</h1>
      {filas.length === 0 ? (
        <Vacio icono="phone" titulo="Todavía no hay llamadas" texto="Cada llamada que atienda el agente aparecerá aquí con su resumen, la conversación y la grabación." />
      ) : (
        <ListaLlamadas filas={filas} />
      )}
    </>
  )
  return (
    <ListaDetalle base="/llamadas" lista={lista} vacio={<p>Elige una llamada para ver qué se habló y qué hizo el agente.</p>}>
      {children}
    </ListaDetalle>
  )
}
