'use server'
import { redirect } from 'next/navigation'
import { crearClienteServidor } from '@/lib/supabase/servidor'

export type EstadoEntrar = { paso: 'correo' | 'codigo'; email: string; error?: string; aviso?: string }

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Manda el código. Mismo mensaje exista o no el correo (no se dice quién tiene cuenta). */
export async function enviarCodigo(_previo: EstadoEntrar, datos: FormData): Promise<EstadoEntrar> {
  const email = String(datos.get('email') ?? '').trim().toLowerCase()
  if (!CORREO.test(email)) return { paso: 'correo', email, error: 'Escribe un correo válido.' }
  const supabase = await crearClienteServidor()
  await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
  return { paso: 'codigo', email }
}

export async function comprobarCodigo(_previo: EstadoEntrar, datos: FormData): Promise<EstadoEntrar> {
  const email = String(datos.get('email') ?? '').trim().toLowerCase()
  const codigo = String(datos.get('codigo') ?? '').replace(/\D/g, '')
  if (datos.get('otro') === '1') {
    const supabase = await crearClienteServidor()
    await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
    return { paso: 'codigo', email, aviso: 'Te hemos enviado otro código.' }
  }
  if (codigo.length !== 6) return { paso: 'codigo', email, error: 'Ese código no vale. Pide otro.' }
  const supabase = await crearClienteServidor()
  const { error } = await supabase.auth.verifyOtp({ email, token: codigo, type: 'email' })
  if (error) return { paso: 'codigo', email, error: 'Ese código no vale. Pide otro.' }
  redirect('/hoy')
}
