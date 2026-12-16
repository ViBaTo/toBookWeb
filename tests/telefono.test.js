// Tarea 3 — normalizar el teléfono del cliente.
//
// Contrato (servidor/lib/telefono.js):
//   normalizarTelefono(texto) -> string | null
//     Español (+34/0034 o 9 cifras): las 9 cifras. Extranjero (dictado con '+' o '00'): '+' y
//     sus cifras, para que NUNCA sea igual a un español (+687 75 12 34 ≠ 687 75 12 34).
//     Sin dígitos -> null.
//   esTelefonoValido(normalizado) -> boolean
//     Español: 9 dígitos que empiezan por 6, 7, 8 o 9. Extranjero: '+' y 6 a 15 dígitos,
//     sin empezar por 0.
//
// CONTRATO COMPARTIDO con supabase/tobook_fase0.sql (función tobook_normalizar_telefono):
// estos casos están en su bloque de autocomprobación; tests/cierre.test.js lee ese bloque
// entero y comprueba que telefono.js da lo mismo. Si cambia uno, hay que cambiar los dos.

import { describe, it, expect } from 'vitest'
import { normalizarTelefono, esTelefonoValido, leerTelefono } from '../servidor/lib/telefono.js'

describe('normalizarTelefono — contrato compartido con la base', () => {
  it.each([
    ['+34 600 11 22 33', '600112233'],
    ['0034600112233', '600112233'],
    ['34600112233', '600112233'],
    ['600112233', '600112233'],
    ['+44 20 7946 0958', '+442079460958'],
    ['0044 20 7946 0958', '+442079460958'],
    ['', null],
  ])('%s -> %s', (entrada, esperado) => {
    expect(normalizarTelefono(entrada)).toBe(esperado)
  })
})

describe('normalizarTelefono — formas habituales al dictarlo', () => {
  it.each([
    ['600-11-22-33', '600112233'],
    ['600.11.22.33', '600112233'],
    ['+34-600-112-233', '600112233'],
    ['0034 600 11 22 33', '600112233'],
    ['(+34) 961 23 45 67', '961234567'],
    ['  611 22 33 44  ', '611223344'],
  ])('%s -> %s', (entrada, esperado) => {
    expect(normalizarTelefono(entrada)).toBe(esperado)
  })

  it('sin dígitos o sin valor -> null', () => {
    expect(normalizarTelefono('no lo sé')).toBe(null)
    expect(normalizarTelefono(null)).toBe(null)
    expect(normalizarTelefono(undefined)).toBe(null)
  })
})

describe('esTelefonoValido', () => {
  it('móvil y fijo españoles de 9 dígitos', () => {
    expect(esTelefonoValido('600112233')).toBe(true)
    expect(esTelefonoValido('961234567')).toBe(true)
  })
  it('extranjero: solo con «+» (se dictó con + o 00), de 6 a 15 dígitos', () => {
    expect(esTelefonoValido('+442079460958')).toBe(true)
    expect(esTelefonoValido('442079460958')).toBe(false)
  })
  it('sin prefijo y sin 9 cifras -> no vale (número español mal oído)', () => {
    expect(esTelefonoValido('61122334')).toBe(false)
    expect(esTelefonoValido('6112233445')).toBe(false)
  })
  it('+34 que no deja 9 cifras -> no vale aunque lleve prefijo', () => {
    expect(leerTelefono('+34 611 22 33 4').valido).toBe(false)
    expect(leerTelefono('+34 611 22 33 44')).toEqual({ telefono: '611223344', valido: true })
    expect(leerTelefono('+44 20 7946 0958')).toEqual({ telefono: '+442079460958', valido: true })
    expect(leerTelefono('0044 20 7946 0958')).toEqual({ telefono: '+442079460958', valido: true })
    expect(leerTelefono('44 20 7946 0958').valido).toBe(false)
  })
  it('rechaza lo que no puede ser un teléfono', () => {
    expect(esTelefonoValido('12')).toBe(false)
    expect(esTelefonoValido('60011')).toBe(false) // 5 dígitos
    expect(esTelefonoValido('1234567890123456')).toBe(false) // 16 dígitos
    expect(esTelefonoValido('+1234567890123456')).toBe(false) // 16 dígitos con +
    expect(esTelefonoValido(null)).toBe(false)
    expect(esTelefonoValido('')).toBe(false)
  })
})
