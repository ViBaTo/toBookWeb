import { describe, expect, it, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Etiqueta } from './Etiqueta'
import { Hoja } from './Hoja'
import { AvisoDeshacer, DURA_MS } from './AvisoDeshacer'
import { Medidor } from './Medidor'

afterEach(cleanup)

describe('piezas del estilo', () => {
  it('cada estado lleva icono y su palabra', () => {
    for (const [estado, palabra] of [
      ['confirmada', 'Confirmada'],
      ['sin_confirmar', 'Sin confirmar'],
      ['cancelada', 'Cancelada'],
      ['no_presentado', 'No se presentó'],
    ] as const) {
      const { container } = render(<Etiqueta estado={estado} />)
      expect(container.textContent).toBe(palabra)
      expect(container.querySelector('svg')).not.toBeNull()
      cleanup()
    }
  })

  it('la hoja se cierra con Escape y devuelve el foco a quien la abrió', () => {
    const boton = document.createElement('button')
    document.body.appendChild(boton)
    boton.focus()
    const cerrar = vi.fn()
    const { unmount } = render(
      <Hoja titulo="Prueba" alCerrar={cerrar}>
        <p>Hola</p>
      </Hoja>,
    )
    expect(screen.getByRole('dialog', { name: 'Prueba' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(cerrar).toHaveBeenCalledTimes(1)
    unmount()
    expect(document.activeElement).toBe(boton)
    boton.remove()
  })

  it('el aviso de deshacer dura 6 s y «Deshacer» se llama una sola vez', () => {
    vi.useFakeTimers()
    const acabar = vi.fn()
    const deshacer = vi.fn()
    render(<AvisoDeshacer texto="Marcado como hecho" alDeshacer={deshacer} alAcabar={acabar} />)
    const b = screen.getByRole('button', { name: 'Deshacer' })
    expect(document.activeElement).toBe(b)
    fireEvent.click(b)
    fireEvent.click(b)
    expect(deshacer).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(DURA_MS))
    expect(acabar).toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('el medidor dice «Casi lleno» con palabra, no solo color', () => {
    render(<Medidor turnos={[{ nombre: 'Cena', desde: '20:00', hasta: '23:00', ocupados: 38, aforo: 40, quedan: 2, estado: 'casi_lleno' }]} />)
    expect(screen.getByText('38 de 40')).toBeTruthy()
    expect(screen.getByText('Casi lleno')).toBeTruthy()
  })

  it('ningún .module.css usa colores sueltos: solo variables de estilo.css', () => {
    const dir = join(__dirname)
    const css = readdirSync(dir).filter((f) => f.endsWith('.module.css'))
    for (const f of css) {
      const texto = readFileSync(join(dir, f), 'utf8')
      expect(texto, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    }
  })
})
