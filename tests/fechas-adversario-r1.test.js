// Revisión adversaria (ronda 1) del frente «fechas»: opciones null/undefined/{}
// sin lanzar y «que viene» / «próximo» / «este» dichos el mismo día.
import { describe, it, expect } from 'vitest'
import { resolverFecha } from '../servidor/lib/fechas.js'
import { comprobarHueco, calcularAlternativas, ocupadosEnTurno } from '../servidor/lib/aforo.js'

const MAR_A_DOM = [2, 3, 4, 5, 6, 7]
const local = {
  turnos: [
    { dias: MAR_A_DOM, desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: MAR_A_DOM, desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
}
// Mismo local, con las horas como las devuelve PostgREST (columna time / texto con segundos).
const localConSegundos = {
  ...local,
  turnos: local.turnos.map((t) => ({ ...t, desde: `${t.desde}:00`, hasta: `${t.hasta}:00` })),
}

const NOMBRES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const LUNES = '2026-12-07' // en invierno: Madrid = UTC+1
const masDias = (f, n) => {
  const t = new Date(`${f}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

const SABADO_11H = new Date('2026-12-12T10:00:00Z')

describe('opciones: undefined, null y {} no lanzan y dan lo mismo', () => {
  const textos = [
    'el sábado', 'este sábado', 'el sábado que viene', 'el próximo sábado', 'el domingo',
    'sábado 19', 'el sábado 12', 'mañana', 'hoy', 'el 24', '24/12', '2026-12-24', 'no sé',
  ]
  for (const texto of textos) {
    it(`«${texto}»`, () => {
      const base = resolverFecha(texto, SABADO_11H)
      for (const opc of [undefined, null, {}, { local: undefined }, { local: null }]) {
        expect(() => resolverFecha(texto, SABADO_11H, opc)).not.toThrow()
        expect(resolverFecha(texto, SABADO_11H, opc)).toBe(base)
      }
    })
  }
  it('null también por la rama recursiva («sábado 19») y con reloj roto', () => {
    expect(resolverFecha('el sábado 19 de diciembre', SABADO_11H, null)).toBe('2026-12-19')
    expect(resolverFecha('mañana', new Date('x'), null)).toBe(null)
    expect(resolverFecha(null, SABADO_11H, null)).toBe(null)
  })
  it('un local sin turnos ({}) o con turnos null no lanza y da hoy', () => {
    const tarde = new Date('2026-12-12T22:45:00Z')
    expect(resolverFecha('el sábado', tarde, { local: {} })).toBe('2026-12-12')
    expect(resolverFecha('el sábado', tarde, { local: { turnos: null } })).toBe('2026-12-12')
  })
})

describe('«que viene» / «próximo» dichos ESE día: nunca hoy, a cualquier hora', () => {
  // De 00:00:30 a 23:59:30 de Madrid del mismo sábado.
  const momentos = ['2026-12-11T23:00:30Z', '2026-12-12T10:00:00Z', '2026-12-12T22:59:30Z']
  for (const iso of momentos) {
    for (const texto of ['el sábado que viene', 'el próximo sábado', 'sábado que viene', 'próximo sábado']) {
      for (const [nombre, opc] of [['sin opciones', undefined], ['null', null], ['con local', { local }]]) {
        it(`${iso} «${texto}» (${nombre}) → 2026-12-19`, () => {
          expect(resolverFecha(texto, new Date(iso), opc)).toBe('2026-12-19')
        })
      }
    }
  }
  it('viernes 23:59 de Madrid: «el sábado que viene» → mañana (el más cercano)', () => {
    expect(resolverFecha('el sábado que viene', new Date('2026-12-11T22:59:00Z'))).toBe('2026-12-12')
  })
  it('mayúsculas, tildes y puntuación no cambian nada', () => {
    for (const texto of ['EL PRÓXIMO SÁBADO', 'El Sábado Que Viene', 'el proximo sabado', 'el sábado que viene.', '¿el próximo sábado?', 'para el próximo sábado', '  el   sábado   que   viene  ']) {
      expect(resolverFecha(texto, SABADO_11H, { local })).toBe('2026-12-19')
    }
  })
  it('«el sábado» / «este sábado» con la misma variación de escritura → hoy por la mañana', () => {
    for (const texto of ['EL SÁBADO', 'Este Sábado', 'este sabado', 'para este sábado', 'el sábado.']) {
      expect(resolverFecha(texto, SABADO_11H, { local })).toBe('2026-12-12')
    }
  })
})

describe('matriz con local y todos los turnos de hoy ya acabados (23:45)', () => {
  for (let hoyN = 0; hoyN < 7; hoyN++) {
    const hoy = masDias(LUNES, hoyN)
    const instante = new Date(`${hoy}T22:45:00Z`) // 23:45 Madrid
    for (let objN = 0; objN < 7; objN++) {
      const dia = NOMBRES[objN]
      const delta = (objN - hoyN + 7) % 7
      const abreHoy = hoyN !== 0 // lunes cerrado: sin turnos hoy → no hay «turnos acabados»
      const mismoDia = delta === 0
      const proximaSemana = masDias(hoy, mismoDia ? 7 : delta)
      const elEste = mismoDia ? (abreHoy ? masDias(hoy, 7) : hoy) : masDias(hoy, delta)
      const formas = [
        [`el ${dia} que viene`, proximaSemana],
        [`el próximo ${dia}`, proximaSemana],
        [`este ${dia}`, elEste],
        [`el ${dia}`, elEste],
      ]
      for (const [texto, esperado] of formas) {
        it(`${NOMBRES[hoyN]} ${hoy} 23:45: «${texto}» → ${esperado}`, () => {
          expect(resolverFecha(texto, instante, { local })).toBe(esperado)
          expect(resolverFecha(texto, instante, { local: localConSegundos })).toBe(esperado)
        })
      }
    }
  }
})

describe('frontera del último turno (hasta 23:30, intervalo [desde, hasta))', () => {
  const a = (hhmm) => new Date(`2026-12-12T${String(Number(hhmm.slice(0, 2)) - 1).padStart(2, '0')}:${hhmm.slice(3)}:00Z`)
  for (const l of [local, localConSegundos]) {
    it(`23:29 → «el sábado» hoy; 23:30 y 23:31 → +7 (${l === local ? 'HH:MM' : 'HH:MM:SS'})`, () => {
      expect(resolverFecha('el sábado', a('23:29'), { local: l })).toBe('2026-12-12')
      expect(resolverFecha('el sábado', a('23:30'), { local: l })).toBe('2026-12-19')
      expect(resolverFecha('el sábado', a('23:31'), { local: l })).toBe('2026-12-19')
      // «que viene» no depende de la hora: siempre +7, nunca +14.
      expect(resolverFecha('el sábado que viene', a('23:29'), { local: l })).toBe('2026-12-19')
      expect(resolverFecha('el sábado que viene', a('23:31'), { local: l })).toBe('2026-12-19')
    })
  }
  it('entre turnos (17:00, queda la cena) → «el sábado» = hoy', () => {
    expect(resolverFecha('el sábado', a('17:00'), { local })).toBe('2026-12-12')
  })
})

describe('cambio de hora y cambio de año', () => {
  it('domingo 28-mar-2027 (salto de hora): «el domingo que viene» → 4-abr, «el domingo» → hoy', () => {
    const d = new Date('2027-03-28T10:00:00Z')
    expect(resolverFecha('el domingo que viene', d)).toBe('2027-04-04')
    expect(resolverFecha('el próximo domingo', d, null)).toBe('2027-04-04')
    expect(resolverFecha('el domingo', d, null)).toBe('2027-03-28')
  })
  it('domingo 31-oct-2027 (vuelta de hora): «el domingo que viene» → 7-nov', () => {
    const d = new Date('2027-10-31T10:00:00Z')
    expect(resolverFecha('el domingo que viene', d, { local })).toBe('2027-11-07')
    expect(resolverFecha('este domingo', d, { local })).toBe('2027-10-31')
  })
  it('jueves 31-dic-2026: «el jueves que viene» → 7-ene-2027', () => {
    const d = new Date('2026-12-31T10:00:00Z')
    expect(resolverFecha('el jueves que viene', d, null)).toBe('2027-01-07')
    expect(resolverFecha('el jueves', d, null)).toBe('2026-12-31')
  })
})

describe('aforo.js: opciones/argumentos ausentes no lanzan ni dan «cabe»', () => {
  const ahora = SABADO_11H
  const pedido = { fecha: '2026-12-19', hora: '14:00', comensales: 2 }
  it('comprobarHueco con pedido null/undefined → datos_invalidos', () => {
    expect(comprobarHueco(local, 0, null, ahora)).toEqual({ cabe: false, motivo: 'datos_invalidos' })
    expect(comprobarHueco(local, 0, undefined, ahora)).toEqual({ cabe: false, motivo: 'datos_invalidos' })
  })
  it('comprobarHueco con local null/undefined → no cabe (cerrado)', () => {
    expect(comprobarHueco(null, 0, pedido, ahora).cabe).toBe(false)
    expect(comprobarHueco(undefined, 0, pedido, ahora).cabe).toBe(false)
  })
  it('comprobarHueco con ocupación null/undefined → error, nunca cabe', () => {
    expect(comprobarHueco(local, null, pedido, ahora)).toMatchObject({ cabe: false, motivo: 'error' })
    expect(comprobarHueco(local, undefined, pedido, ahora)).toMatchObject({ cabe: false, motivo: 'error' })
  })
  it('calcularAlternativas: max null = undefined = 2; reservas null; pedido null → []', () => {
    const conUndef = calcularAlternativas(local, [], pedido, ahora)
    expect(conUndef).toHaveLength(2)
    expect(calcularAlternativas(local, [], pedido, ahora, null)).toEqual(conUndef)
    expect(calcularAlternativas(local, null, pedido, ahora, null)).toEqual(conUndef)
    expect(calcularAlternativas(local, [], null, ahora)).toEqual([])
    expect(calcularAlternativas(null, [], pedido, ahora)).toEqual([])
  })
  it('ocupadosEnTurno con reservas null/undefined → 0', () => {
    const turno = local.turnos[0]
    expect(ocupadosEnTurno(null, '2026-12-19', turno)).toBe(0)
    expect(ocupadosEnTurno(undefined, '2026-12-19', turno)).toBe(0)
  })
})
