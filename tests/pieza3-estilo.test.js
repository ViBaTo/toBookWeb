// Pieza 3, tarea 6: la aplicación del panel usa el estilo aprobado sin separarse de él.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const leer = (p) => readFileSync(new URL(`../${p}`, import.meta.url))

describe('aplicacion/ y el estilo aprobado', () => {
  it('estilo.css es idéntico al de diseno/maquetas', () => {
    expect(leer('aplicacion/src/estilos/estilo.css').equals(leer('diseno/maquetas/estilo.css'))).toBe(true)
  })
  it('el logo es idéntico al de diseno/maquetas', () => {
    expect(leer('aplicacion/public/logo-toBook.png').equals(leer('diseno/maquetas/img/logo-toBook.png'))).toBe(true)
  })
  it('sin Tailwind y con versiones exactas en next, react, react-dom y @supabase/ssr', () => {
    const p = JSON.parse(leer('aplicacion/package.json').toString())
    const todas = { ...p.dependencies, ...p.devDependencies }
    expect(Object.keys(todas).some((k) => k.includes('tailwind'))).toBe(false)
    for (const k of ['next', 'react', 'react-dom', '@supabase/ssr']) expect(todas[k]).toMatch(/^\d+\.\d+\.\d+$/)
  })
  it('el vitest de la raíz solo incluye tests/**/*.test.js', async () => {
    const { default: c } = await import('../vitest.config.js')
    expect(c.test.include).toEqual(['tests/**/*.test.js'])
  })
})
