import { describe, expect, it } from 'vitest'
import { buscaContacto, cumpleFiltro, etiquetaContacto, iniciales, ordenarContactos, type Contacto } from './contactos'

const c = (x: Partial<Contacto>): Contacto => ({ telefono: '+34600000001', nombre: 'Lucía Martín', reservas: 1, no_presentados: 0, canceladas: 0, llamadas: 0, ultima_fecha: null, proxima_fecha: null, nota: null, ...x })

describe('contactos', () => {
  it('busca por nombre sin acentos y por cifras del teléfono', () => {
    expect(buscaContacto(c({}), 'lucia')).toBe(true)
    expect(buscaContacto(c({}), '600 000')).toBe(true)
    expect(buscaContacto(c({}), 'pepe')).toBe(false)
  })
  it('filtra y ordena: primero los que vienen', () => {
    const a = c({ telefono: 'a', proxima_fecha: '2026-12-20' })
    const b = c({ telefono: 'b', proxima_fecha: '2026-12-13' })
    const d = c({ telefono: 'd', ultima_fecha: '2026-12-01', reservas: 4 })
    expect(ordenarContactos([d, a, b]).map((x) => x.telefono)).toEqual(['b', 'a', 'd'])
    expect(cumpleFiltro(d, 'habituales')).toBe(true)
    expect(cumpleFiltro(a, 'habituales')).toBe(false)
  })
  it('etiqueta e iniciales', () => {
    expect(etiquetaContacto(c({ no_presentados: 2, reservas: 5 }))).toEqual({ texto: 'No vino 2 veces', tono: 'bad' })
    expect(etiquetaContacto(c({ reservas: 3, ultima_fecha: '2026-12-01' }))?.texto).toBe('Habitual')
    expect(etiquetaContacto(c({}))?.texto).toBe('Nuevo')
    expect(iniciales('María del Carmen Fernández-Villaverde')).toBe('MF')
    expect(iniciales(null)).toBe('#')
  })
})
