import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '@/estilos/estilo.css'

export const metadata: Metadata = {
  title: 'toBook',
  description: 'Las reservas de tu restaurante, al día.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#FFFFFF',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  )
}
