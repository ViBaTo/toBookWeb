import Image from 'next/image'
import { Formulario } from './Formulario'
import estilos from './entrar.module.css'

export const metadata = { title: 'Entra en toBook' }

export default function Entrar() {
  return (
    <main className={`screen ${estilos.entrar}`}>
      <Image src="/logo-toBook.png" alt="toBook" width={86} height={40} priority className={estilos.logo} />
      <h1 className="large-title">Entra en toBook</h1>
      <Formulario />
    </main>
  )
}
