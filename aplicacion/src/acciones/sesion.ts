'use server'
import { redirect } from 'next/navigation'
import { crearClienteServidor } from '@/lib/supabase/servidor'

export async function cerrarSesion() {
  const supabase = await crearClienteServidor()
  // Solo este aparato: el móvil de la barra sigue dentro aunque se cierre en el ordenador.
  await supabase.auth.signOut({ scope: 'local' })
  redirect('/entrar')
}
