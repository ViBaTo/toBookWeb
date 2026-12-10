'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { crearClienteNavegador } from '@/lib/supabase/navegador'

/**
 * Aviso en vivo: se une al canal privado local:<id>. Con cada «cambio» relee la pantalla
 * (agrupando los que lleguen en 300 ms). También relee al volver a primer plano y al reconectar.
 * Por el canal no viaja ningún dato de cliente: solo «algo ha cambiado».
 */
export function EnVivo({ localId }: { localId: string }) {
  const router = useRouter()
  useEffect(() => {
    const supabase = crearClienteNavegador()
    let espera: ReturnType<typeof setTimeout> | null = null
    let vivo = true
    const releer = () => {
      if (espera) clearTimeout(espera)
      espera = setTimeout(() => vivo && router.refresh(), 300)
    }
    let canal: ReturnType<typeof supabase.channel> | null = null
    ;(async () => {
      const { data } = await supabase.auth.getSession()
      if (!vivo) return
      await supabase.realtime.setAuth(data.session?.access_token ?? null)
      let antes = false
      canal = supabase
        .channel(`local:${localId}`, { config: { private: true } })
        .on('broadcast', { event: 'cambio' }, releer)
        .subscribe((estado) => {
          // Estado del canal a la vista (las pruebas esperan a «SUBSCRIBED» antes de escribir).
          document.documentElement.dataset.envivo = estado
          if (estado === 'SUBSCRIBED') {
            if (antes) releer()
            antes = true
          }
        })
    })()
    const alVolver = () => {
      if (document.visibilityState === 'visible') releer()
    }
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('online', releer)
    return () => {
      vivo = false
      if (espera) clearTimeout(espera)
      document.removeEventListener('visibilitychange', alVolver)
      window.removeEventListener('online', releer)
      if (canal) supabase.removeChannel(canal)
    }
  }, [localId, router])
  return null
}
