// Pieza 1, tarea 3: la ficha que oye el agente (horario hablado, extras, modo y huecos del guion).
import { describe, it, expect } from 'vitest'
import { horarioHablado, extrasHablados, modoDe, fichaDeLocal, fichaSinDatos, saludoPara, SALUDO } from '../servidor/lib/ficha.js'

const demo = [
  { dias: [2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
const pato = [
  { dias: [1, 2, 3, 4, 5, 6], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
]

describe('horarioHablado', () => {
  it('La Demo: comer y cenar de martes a domingo, lunes cerrado', () => {
    expect(horarioHablado(demo)).toBe(
      'Para comer se puede reservar de martes a domingo, desde la una hasta las tres y media de la tarde. ' +
        'Para cenar, de martes a domingo, desde las ocho de la tarde hasta las once de la noche. Los lunes cerramos.',
    )
  })

  it('El Pato: comer de lunes a sábado, cenar todos los días, sin día cerrado', () => {
    expect(horarioHablado(pato)).toBe(
      'Para comer se puede reservar de lunes a sábado, desde la una hasta las tres y media de la tarde. ' +
        'Para cenar, todos los días, desde las ocho de la tarde hasta las once de la noche.',
    )
  })

  it('dos días seguidos y días cerrados que dan la vuelta a la semana', () => {
    expect(horarioHablado([{ dias: [5, 6], desde: '20:00', hasta: '23:30', aforo: 20 }])).toBe(
      'Para cenar se puede reservar viernes y sábado, desde las ocho de la tarde hasta las once de la noche. ' +
        'De domingo a jueves cerramos.',
    )
  })

  it('sin turnos no dice nada', () => {
    expect(horarioHablado([])).toBe('')
    expect(horarioHablado(null)).toBe('')
    expect(horarioHablado(undefined)).toBe('')
  })

  it('días sueltos se enumeran; varios días cerrados sueltos van en plural', () => {
    expect(horarioHablado([{ dias: [1, 3, 5], desde: '13:00', hasta: '15:00', aforo: 10 }])).toBe(
      'Para comer se puede reservar lunes, miércoles y viernes, desde la una hasta las dos y media de la tarde. ' +
        'Los martes, los jueves, los sábados y los domingos cerramos.',
    )
    expect(horarioHablado([{ dias: [1, 2, 3, 4, 5], desde: '13:00', hasta: '16:00', aforo: 10 }])).toBe(
      'Para comer se puede reservar de lunes a viernes, desde la una hasta las tres y media de la tarde. ' +
        'Los sábados y los domingos cerramos.',
    )
  })

  it('turnos ilegibles se ignoran (nunca se dice «undefined» ni «null»)', () => {
    const t = horarioHablado([
      { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:30', aforo: 40 },
      { dias: [1], desde: 'mediodía', hasta: '16:00', aforo: 40 },
      null,
      { dias: 'todos', desde: '13:00', hasta: '16:00', aforo: 40 },
    ])
    expect(t).toBe('Para cenar se puede reservar todos los días, desde las ocho de la tarde hasta las once de la noche.')
    expect(t).not.toMatch(/undefined|null|NaN/)
  })
})

describe('extrasHablados', () => {
  it('terraza, tronas y cómo llegar', () => {
    expect(extrasHablados(['terraza', 'tronas'], 'Parking público en la plaza de al lado.')).toBe(
      'Tenemos terraza, pero no se puede garantizar mesa fuera. Hay tronas. Parking público en la plaza de al lado.',
    )
  })

  it('vacío -> cadena vacía', () => {
    expect(extrasHablados([], null)).toBe('')
    expect(extrasHablados(null, undefined)).toBe('')
  })

  it('formas de pago en una sola frase; valores desconocidos y repetidos fuera', () => {
    expect(extrasHablados(['bizum', 'tarjeta', 'carta', 'tarjeta', 'aparcamiento', 'wifi', 'accesible'], '')).toBe(
      'El local es accesible. Hay wifi gratis. Se puede pagar con tarjeta y con Bizum. Hay aparcamiento cerca.',
    )
    expect(extrasHablados(['efectivo'], null)).toBe('Se puede pagar en efectivo.')
  })
})

describe('modoDe', () => {
  it('sin local, solo recados y normal', () => {
    expect(modoDe(null)).toBe('sin_local')
    expect(modoDe(undefined)).toBe('sin_local')
    expect(modoDe({ activo: true, estado: 'impago' })).toBe('solo_recados')
    expect(modoDe({ activo: true, estado: 'baja' })).toBe('solo_recados')
    expect(modoDe({ activo: false, estado: 'activo' })).toBe('solo_recados')
    expect(modoDe({ activo: true, estado: 'pendiente_desvio' })).toBe('normal')
    expect(modoDe({ activo: true, estado: 'activo' })).toBe('normal')
  })
})

describe('fichaDeLocal', () => {
  it('sin local: «el restaurante», modo sin_local y el resto vacío', () => {
    expect(fichaDeLocal(null).nombre_hablado).toBe('el restaurante')
    expect(fichaDeLocal(null)).toEqual({
      local_id: '',
      nombre_local: '',
      nombre_hablado: 'el restaurante',
      direccion: '',
      horario_hablado: '',
      extras: '',
      modo: 'sin_local',
      saludo: 'Buenas, le atiende el asistente virtual del restaurante. La llamada se graba. ¿En qué le ayudo?',
    })
  })

  it('sin nombre_hablado usa el nombre escrito', () => {
    expect(fichaDeLocal({ id: 'x', nombre: 'El Pato Mareao', nombre_hablado: null, turnos: pato }).nombre_hablado).toBe('El Pato Mareao')
  })

  it('ficha completa, todo cadenas', () => {
    const f = fichaDeLocal({
      id: 'abc',
      nombre: 'La Demo',
      nombre_hablado: 'La Demo',
      direccion: 'Calle Mayor 1, Valencia',
      turnos: demo,
      extras_lista: ['terraza'],
      como_llegar: null,
      activo: true,
      estado: 'activo',
    })
    expect(f).toEqual({
      local_id: 'abc',
      nombre_local: 'La Demo',
      nombre_hablado: 'La Demo',
      direccion: 'Calle Mayor 1, Valencia',
      horario_hablado: horarioHablado(demo),
      extras: 'Tenemos terraza, pero no se puede garantizar mesa fuera.',
      modo: 'normal',
      saludo: 'Buenas, le atiende el asistente virtual de La Demo. La llamada se graba. ¿En qué le ayudo?',
    })
    for (const v of Object.values(f)) expect(typeof v).toBe('string')
  })

  it('local en impago -> modo solo_recados', () => {
    expect(fichaDeLocal({ id: 'y', nombre: 'Bar', activo: true, estado: 'impago', turnos: demo }).modo).toBe('solo_recados')
  })

  it('ningún valor lleva llaves aunque el local las traiga (se leerían en voz alta)', () => {
    const f = fichaDeLocal({
      id: '{id}',
      nombre: 'Casa {{nombre_hablado}} Pepe',
      nombre_hablado: '{{x}}',
      direccion: 'Calle {A} 2',
      turnos: demo,
      extras_lista: ['tronas'],
      como_llegar: 'Aparca en {{la plaza}}.',
      activo: true,
      estado: 'activo',
    })
    for (const v of Object.values(f)) {
      expect(typeof v).toBe('string')
      expect(v).not.toMatch(/[{}]/)
    }
    expect(f.nombre_local).toBe('Casa nombre_hablado Pepe')
    expect(f.extras).toBe('Hay tronas. Aparca en la plaza.')
  })

  it('nombre_hablado que queda vacío tras limpiar cae al nombre y, si no, a «el restaurante»', () => {
    expect(fichaDeLocal({ id: 'z', nombre: 'Casa Pepe', nombre_hablado: '{{}}' }).nombre_hablado).toBe('Casa Pepe')
    expect(fichaDeLocal({ id: 'z', nombre: '  ', nombre_hablado: '' }).nombre_hablado).toBe('el restaurante')
  })
})

describe('SALUDO y saludo de la ficha', () => {
  // Retell dice el begin_message tal cual, sin pasar por el modelo: la contracción «de el» -> «del»
  // tiene que llegar hecha en la variable {{saludo}}.
  it('el begin_message es solo la variable {{saludo}}', () => {
    expect(SALUDO).toBe('{{saludo}}')
  })

  it('La Demo -> «…asistente virtual de La Demo…»', () => {
    expect(fichaDeLocal({ id: 'a', nombre: 'La Demo', nombre_hablado: 'La Demo' }).saludo).toBe(
      'Buenas, le atiende el asistente virtual de La Demo. La llamada se graba. ¿En qué le ayudo?',
    )
  })

  it('Pato con nombre_hablado «el Pato Mareao» -> «…del Pato Mareao…»', () => {
    expect(fichaDeLocal({ id: 'p', nombre: 'El Pato Mareao', nombre_hablado: 'el Pato Mareao' }).saludo).toBe(
      'Buenas, le atiende el asistente virtual del Pato Mareao. La llamada se graba. ¿En qué le ayudo?',
    )
  })

  it('nombre que empieza por «El » también se contrae: «de El Pato» -> «del Pato»', () => {
    expect(fichaDeLocal({ id: 'p', nombre: 'El Pato Mareao', nombre_hablado: null }).saludo).toBe(
      'Buenas, le atiende el asistente virtual del Pato Mareao. La llamada se graba. ¿En qué le ayudo?',
    )
  })

  it('sin datos y sin local -> «…del restaurante…»', () => {
    const t = 'Buenas, le atiende el asistente virtual del restaurante. La llamada se graba. ¿En qué le ayudo?'
    expect(fichaSinDatos().saludo).toBe(t)
    expect(fichaDeLocal(null).saludo).toBe(t)
  })

  it('solo se contrae el artículo «el» como palabra suelta', () => {
    expect(saludoPara('Elena')).toContain('asistente virtual de Elena.')
    expect(saludoPara('El')).toContain('asistente virtual de El.')
    expect(saludoPara('la Tasca')).toContain('asistente virtual de la Tasca.')
    expect(saludoPara('EL  Rincón')).toContain('asistente virtual del Rincón.')
  })

  it('el saludo nunca lleva llaves', () => {
    expect(fichaDeLocal({ id: 'z', nombre: 'Casa {{x}} Pepe' }).saludo).not.toMatch(/[{}]/)
    expect(fichaSinDatos().saludo).not.toMatch(/[{}]/)
  })
})
