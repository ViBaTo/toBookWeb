import { describe, expect, it } from 'vitest'
import { apuntadasEl, cifrasDeDias, cifrasDeLlamadas, cifrasDelDia, estadoDelDia, ordenarGrupo, porcentaje, sumarCifras, type FilaGrupo } from './cifras'
import { casaLola, reserva, sabado } from './fixtures.test-util'

describe('cifras del día', () => {
  it('el sábado de la maqueta', () => {
    const c = cifrasDelDia(casaLola, '2026-12-12', sabado())
    expect(c.reservas).toBe(12)
    expect(c.personas).toBe(64)
    expect(c.aforo).toBe(80)
    expect(porcentaje(c.ocupacion)).toBe('80 %')
    expect(c.sinConfirmar).toBe(1)
    expect(c.canceladas).toBe(2)
    expect(c.noVinieron).toBe(1)
    expect(c.personasNoVinieron).toBe(2)
    expect(c.delAgente).toBe(10)
    expect(c.turnos.map((t) => `${t.nombre} ${t.ocupados} de ${t.aforo}`)).toEqual(['Comida 26 de 40', 'Cena 38 de 40'])
  })
  it('un cambio de hora no cuenta como cancelada ni como dos reservas', () => {
    const vieja = reserva({ id: 'v', estado: 'cancelada', comensales: 4 })
    const nueva = reserva({ id: 'n', sustituye_a: 'v', comensales: 4, hora: '22:00' })
    const c = cifrasDelDia(casaLola, '2026-12-12', [vieja, nueva])
    expect(c.canceladas).toBe(0)
    expect(c.reservas).toBe(1)
    expect(c.personas).toBe(4)
  })
  it('día cerrado', () => {
    const c = cifrasDelDia({ ...casaLola, dias_cerrados: ['2026-12-13'] }, '2026-12-13', [])
    expect(c.cerrado).toBe(true)
    expect(c.aforo).toBe(0)
    expect(estadoDelDia(c)).toBe('Cerrado')
  })
  it('siete días seguidos y su suma', () => {
    const dias = cifrasDeDias(casaLola, '2026-12-12', 7, [...sabado(), reserva({ fecha: '2026-12-14', comensales: 2 })])
    expect(dias.map((d) => d.fecha)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'])
    const t = sumarCifras(dias)
    expect(t.reservas).toBe(13)
    expect(t.personas).toBe(66)
    expect(t.aforo).toBe(560)
  })
})

describe('apuntadas hoy', () => {
  it('cuenta lo que se apuntó ese día de Madrid, sea para cuando sea', () => {
    const rs = [
      reserva({ fecha: '2026-12-20', creado_en: '2026-12-12T10:00:00Z', comensales: 4 }),
      reserva({ fecha: '2026-12-12', creado_en: '2026-12-12T22:59:00Z', comensales: 2, origen: 'personal' }),
      reserva({ fecha: '2026-12-12', creado_en: '2026-12-12T23:30:00Z', comensales: 6 }), // ya es día 13 en Madrid
      reserva({ creado_en: '2026-12-12T11:00:00Z', estado: 'sin_confirmar' }),
      reserva({ id: 'n2', creado_en: '2026-12-12T12:00:00Z', sustituye_a: 'otra' }),
    ]
    expect(apuntadasEl(rs, '2026-12-12')).toEqual({ reservas: 2, personas: 6, delAgente: 1 })
  })
})

describe('llamadas', () => {
  it('solo las de teléfono y en hora de Madrid', () => {
    const l = (p: Partial<Parameters<typeof cifrasDeLlamadas>[0][number]>) => ({
      call_id: Math.random().toString(), local_id: null, tipo: 'phone_call', inicio: '2026-12-12T12:00:00Z', creado_en: '2026-12-12T12:00:00Z', duracion_s: 61, acciones: [], ...p,
    })
    const c = cifrasDeLlamadas(
      [l({ acciones: ['reserva'], duracion_s: 92 }), l({ acciones: ['recado'], duracion_s: 61 }), l({ tipo: 'web_call', duracion_s: 300 }), l({ inicio: '2026-12-12T23:30:00Z' }), l({ duracion_s: null })],
      '2026-12-12',
      '2026-12-12',
    )
    expect(c).toEqual({ cogidas: 3, conReserva: 1, recados: 1, minutos: 3 })
  })
})

describe('grupo', () => {
  it('los más llenos primero y los cerrados al final', () => {
    const fila = (nombre: string, ocupacion: number, cerrado = false): FilaGrupo => ({
      local: { id: nombre, nombre, estado: 'activo' },
      hoy: { ...cifrasDelDia(casaLola, '2026-12-12', []), ocupacion, cerrado },
      semana: sumarCifras([]),
      pendientes: 0,
    })
    expect(ordenarGrupo([fila('A', 0.2), fila('B', 0, true), fila('C', 0.9)]).map((f) => f.local.nombre)).toEqual(['C', 'A', 'B'])
  })
})
