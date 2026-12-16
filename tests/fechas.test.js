import { describe, it, expect } from 'vitest'
import { resolverFecha, ahoraEnMadrid } from '../servidor/lib/fechas.js'

// Sábado 12-dic-2026 a las 11:00 de Madrid (= 10:00Z).
const ahora = new Date('2026-12-12T10:00:00Z')

const MAR_A_DOM = [2, 3, 4, 5, 6, 7]
const demo = {
  id: 'demo',
  nombre: 'La Demo',
  turnos: [
    { dias: MAR_A_DOM, desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: MAR_A_DOM, desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
  activo: true,
}

describe('resolverFecha — pruebas del plan (tarea 2, paso 1)', () => {
  it('mañana', () => expect(resolverFecha('mañana', ahora)).toBe('2026-12-13'))
  it('el sábado (hoy es sábado) → hoy', () => expect(resolverFecha('el sábado', ahora)).toBe('2026-12-12'))
  it('el viernes → el próximo', () => expect(resolverFecha('el viernes', ahora)).toBe('2026-12-18'))
  it('el 24 → este mes', () => expect(resolverFecha('el 24', ahora)).toBe('2026-12-24'))
  it('el 5 → ya pasó, el mes siguiente', () => expect(resolverFecha('el 5', ahora)).toBe('2027-01-05'))
  it('el 24 de diciembre', () => expect(resolverFecha('el 24 de diciembre', ahora)).toBe('2026-12-24'))
  it('no sé → null', () => expect(resolverFecha('no sé', ahora)).toBe(null))
})

describe('resolverFecha — palabras relativas', () => {
  it('hoy', () => expect(resolverFecha('hoy', ahora)).toBe('2026-12-12'))
  it('manana (sin tilde)', () => expect(resolverFecha('manana', ahora)).toBe('2026-12-13'))
  it('MAÑANA (mayúsculas)', () => expect(resolverFecha('MAÑANA', ahora)).toBe('2026-12-13'))
  it('pasado mañana', () => expect(resolverFecha('pasado mañana', ahora)).toBe('2026-12-14'))
  it('pasado manana', () => expect(resolverFecha('pasado manana', ahora)).toBe('2026-12-14'))
  it('Pasado Mañana', () => expect(resolverFecha('Pasado Mañana', ahora)).toBe('2026-12-14'))
  it('espacios alrededor', () => expect(resolverFecha('  mañana  ', ahora)).toBe('2026-12-13'))
})

describe('resolverFecha — días de la semana (ahora = sábado 12-dic)', () => {
  const casos = [
    ['domingo', '2026-12-13'],
    ['el domingo', '2026-12-13'],
    ['el lunes', '2026-12-14'],
    ['el martes', '2026-12-15'],
    ['el miércoles', '2026-12-16'],
    ['el miercoles', '2026-12-16'],
    ['jueves', '2026-12-17'],
    ['este viernes', '2026-12-18'],
    ['sabado', '2026-12-12'],
    ['este sábado', '2026-12-12'],
    ['El Sábado', '2026-12-12'],
    ['el próximo martes', '2026-12-15'],
    ['proximo martes', '2026-12-15'],
    ['el martes que viene', '2026-12-15'],
    ['EL MIÉRCOLES', '2026-12-16'],
  ]
  for (const [texto, esperado] of casos) {
    it(`«${texto}» → ${esperado}`, () => expect(resolverFecha(texto, ahora)).toBe(esperado))
  }
})

describe('resolverFecha — el día de hoy con opciones.local', () => {
  it('a las 11:00, con turnos aún por llegar → hoy', () => {
    expect(resolverFecha('el sábado', ahora, { local: demo })).toBe('2026-12-12')
  })
  it('a las 23:00, con la cena aún abierta (hasta 23:30) → hoy', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-12T22:00:00Z'), { local: demo })).toBe('2026-12-12')
  })
  it('a las 23:45, todos los turnos de hoy acabados → el sábado siguiente', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-12T22:45:00Z'), { local: demo })).toBe('2026-12-19')
  })
  it('a las 23:45 sin opciones.local → hoy', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-12T22:45:00Z'))).toBe('2026-12-12')
  })
  it('a las 23:45 otro día de la semana no cambia (el domingo → mañana)', () => {
    expect(resolverFecha('el domingo', new Date('2026-12-12T22:45:00Z'), { local: demo })).toBe('2026-12-13')
  })
  it('«hoy» sigue siendo hoy aunque los turnos hayan acabado', () => {
    expect(resolverFecha('hoy', new Date('2026-12-12T22:45:00Z'), { local: demo })).toBe('2026-12-12')
  })
})

describe('resolverFecha — día del mes', () => {
  it('el 12 (hoy) → hoy', () => expect(resolverFecha('el 12', ahora)).toBe('2026-12-12'))
  it('el 31', () => expect(resolverFecha('el 31', ahora)).toBe('2026-12-31'))
  it('el 11 (ayer) → enero', () => expect(resolverFecha('el 11', ahora)).toBe('2027-01-11'))
  it('el 0 → null', () => expect(resolverFecha('el 0', ahora)).toBe(null))
  it('el 32 → null', () => expect(resolverFecha('el 32', ahora)).toBe(null))
  it('el 30 a 31-ene-2027: ya pasó y febrero no tiene 30 → null', () => {
    expect(resolverFecha('el 30', new Date('2027-01-31T10:00:00Z'))).toBe(null)
  })
  it('el 28 a 31-ene-2027 → 28-feb-2027', () => {
    expect(resolverFecha('el 28', new Date('2027-01-31T10:00:00Z'))).toBe('2027-02-28')
  })
})

describe('resolverFecha — día y mes', () => {
  const casos = [
    ['el 24 de Diciembre', '2026-12-24'],
    ['24 de diciembre', '2026-12-24'],
    ['12 de diciembre', '2026-12-12'], // hoy
    ['10 de diciembre', '2027-12-10'], // ya pasó este año
    ['el 5 de enero', '2027-01-05'], // cambio de año
    ['1 de enero', '2027-01-01'],
    ['24 de diciembre de 2027', '2027-12-24'],
    ['el 3 de marzo de 2027', '2027-03-03'],
    ['24/12', '2026-12-24'],
    ['24-12', '2026-12-24'],
    ['5/1', '2027-01-05'],
    ['05/01', '2027-01-05'],
  ]
  for (const [texto, esperado] of casos) {
    it(`«${texto}» → ${esperado}`, () => expect(resolverFecha(texto, ahora)).toBe(esperado))
  }
})

describe('resolverFecha — ISO', () => {
  it('2026-12-20', () => expect(resolverFecha('2026-12-20', ahora)).toBe('2026-12-20'))
  it('2027-02-28', () => expect(resolverFecha('2027-02-28', ahora)).toBe('2027-02-28'))
  it('2027-02-30 imposible → null', () => expect(resolverFecha('2027-02-30', ahora)).toBe(null))
  it('2026-13-01 imposible → null', () => expect(resolverFecha('2026-13-01', ahora)).toBe(null))
})

describe('resolverFecha — fechas imposibles y texto no entendido', () => {
  const nulos = [
    '31 de febrero',
    '30 de febrero de 2027',
    '31/02',
    '30-02',
    '31 de abril',
    '24 de diciembro',
    '',
    'cuando sea',
    'la semana que viene',
    'el finde',
  ]
  for (const texto of nulos) {
    it(`«${texto}» → null`, () => expect(resolverFecha(texto, ahora)).toBe(null))
  }
  it('null → null', () => expect(resolverFecha(null, ahora)).toBe(null))
  it('undefined → null', () => expect(resolverFecha(undefined, ahora)).toBe(null))
})

describe('resolverFecha — cambio de año (la fecha es la de Madrid, no la UTC)', () => {
  it('31-dic 11:00 → mañana = 1-ene-2027', () => {
    expect(resolverFecha('mañana', new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-01')
  })
  it('31-dic 11:00 → pasado mañana = 2-ene-2027', () => {
    expect(resolverFecha('pasado mañana', new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-02')
  })
  it('31-dic 23:30Z ya es 1-ene 00:30 en Madrid: hoy = 2027-01-01', () => {
    expect(resolverFecha('hoy', new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
  })
  it('31-dic 23:30Z: mañana = 2027-01-02', () => {
    expect(resolverFecha('mañana', new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-02')
  })
})

describe('resolverFecha — cambio de hora', () => {
  // Marzo 2027: el domingo 28 a las 02:00 CET se pasa a 03:00 CEST (ese día dura 23 h).
  it('sábado 27-mar 23:30 CET: mañana = 28-mar', () => {
    expect(resolverFecha('mañana', new Date('2027-03-27T22:30:00Z'))).toBe('2027-03-28')
  })
  it('sábado 27-mar 23:30 CET: pasado mañana = 29-mar', () => {
    expect(resolverFecha('pasado mañana', new Date('2027-03-27T22:30:00Z'))).toBe('2027-03-29')
  })
  it('domingo 28-mar 00:30 CET (23:30Z del 27): hoy = 28-mar', () => {
    expect(resolverFecha('hoy', new Date('2027-03-27T23:30:00Z'))).toBe('2027-03-28')
  })
  it('lunes 29-mar 00:30 CEST (22:30Z del 28): hoy = 29-mar, mañana = 30-mar', () => {
    const t = new Date('2027-03-28T22:30:00Z')
    expect(resolverFecha('hoy', t)).toBe('2027-03-29')
    expect(resolverFecha('mañana', t)).toBe('2027-03-30')
  })
  it('sábado 27-mar: el domingo = 28-mar, el lunes = 29-mar', () => {
    const t = new Date('2027-03-27T11:00:00Z')
    expect(resolverFecha('el domingo', t)).toBe('2027-03-28')
    expect(resolverFecha('el lunes', t)).toBe('2027-03-29')
  })
  // Octubre 2026: el domingo 25 a las 03:00 CEST se vuelve a 02:00 CET (ese día dura 25 h).
  it('domingo 25-oct 00:30 CEST (22:30Z del 24): hoy = 25-oct, mañana = 26-oct', () => {
    const t = new Date('2026-10-24T22:30:00Z')
    expect(resolverFecha('hoy', t)).toBe('2026-10-25')
    expect(resolverFecha('mañana', t)).toBe('2026-10-26')
  })
  it('domingo 25-oct 23:30 CET (22:30Z del 25): mañana = 26-oct', () => {
    expect(resolverFecha('mañana', new Date('2026-10-25T22:30:00Z'))).toBe('2026-10-26')
  })
})

describe('ahoraEnMadrid', () => {
  it('sábado 12-dic-2026 10:00Z → 11:00, día 6', () => {
    expect(ahoraEnMadrid(ahora)).toEqual({ fecha: '2026-12-12', hora: '11:00', diaSemana: 6 })
  })
  it('domingo = 7', () => {
    expect(ahoraEnMadrid(new Date('2026-12-13T10:00:00Z')).diaSemana).toBe(7)
  })
  it('lunes = 1', () => {
    expect(ahoraEnMadrid(new Date('2026-12-14T10:00:00Z')).diaSemana).toBe(1)
  })
  it('cambio de año: 31-dic 23:30Z → 1-ene-2027 00:30, viernes (5)', () => {
    expect(ahoraEnMadrid(new Date('2026-12-31T23:30:00Z'))).toEqual({ fecha: '2027-01-01', hora: '00:30', diaSemana: 5 })
  })
  it('verano (UTC+2): 1-jul-2027 22:30Z → 2-jul 00:30, viernes (5)', () => {
    expect(ahoraEnMadrid(new Date('2027-07-01T22:30:00Z'))).toEqual({ fecha: '2027-07-02', hora: '00:30', diaSemana: 5 })
  })
  it('marzo 2027: 00:59Z → 01:59; 01:00Z → 03:00 (salta la hora)', () => {
    expect(ahoraEnMadrid(new Date('2027-03-28T00:59:00Z')).hora).toBe('01:59')
    expect(ahoraEnMadrid(new Date('2027-03-28T01:00:00Z')).hora).toBe('03:00')
  })
  it('octubre 2026: 00:59Z → 02:59; 01:00Z → 02:00 (repite la hora)', () => {
    expect(ahoraEnMadrid(new Date('2026-10-25T00:59:00Z')).hora).toBe('02:59')
    expect(ahoraEnMadrid(new Date('2026-10-25T01:00:00Z')).hora).toBe('02:00')
  })
  it('medianoche se escribe 00:00, no 24:00', () => {
    expect(ahoraEnMadrid(new Date('2026-12-12T23:00:00Z'))).toEqual({ fecha: '2026-12-13', hora: '00:00', diaSemana: 7 })
  })
})

describe('resolverFecha — formas habituales añadidas tras la revisión', () => {
  it('«para el sábado» → como «el sábado»', () => expect(resolverFecha('para el sábado', ahora)).toBe('2026-12-12'))
  it('«para mañana»', () => expect(resolverFecha('para mañana', ahora)).toBe('2026-12-13'))
  it('«para el 24»', () => expect(resolverFecha('para el 24', ahora)).toBe('2026-12-24'))
  it('«sábado 19»', () => expect(resolverFecha('sábado 19', ahora)).toBe('2026-12-19'))
  it('«el sábado 19 de diciembre»', () => expect(resolverFecha('el sábado 19 de diciembre', ahora)).toBe('2026-12-19'))
  it('«para el sábado día 19»', () => expect(resolverFecha('para el sábado día 19', ahora)).toBe('2026-12-19'))
  it('día de la semana que no cuadra con la fecha («viernes 19») → null', () => {
    expect(resolverFecha('viernes 19', ahora)).toBe(null)
  })
  it('«el sábado mañana» (no es una fecha) → null', () => expect(resolverFecha('el sábado mañana', ahora)).toBe(null))
  it('«24 diciembre» (sin «de»)', () => expect(resolverFecha('24 diciembre', ahora)).toBe('2026-12-24'))
  it('«24 diciembre 2027»', () => expect(resolverFecha('24 diciembre 2027', ahora)).toBe('2027-12-24'))
  it('«24 diciembre de 2027»', () => expect(resolverFecha('24 diciembre de 2027', ahora)).toBe('2027-12-24'))
  it('«24 marzoo» (mes mal) → null', () => expect(resolverFecha('24 marzoo', ahora)).toBe(null))
  it('ahora Invalid Date → null (no lanza)', () => expect(resolverFecha('mañana', new Date('no'))).toBe(null))
  it('ahora undefined → null (no lanza)', () => expect(resolverFecha('mañana', undefined)).toBe(null))
})

// ---------------------------------------------------------------------------
// Frente «fechas» (6-dic): «que viene» / «próximo» / «este» / «el» para cada
// día de la semana, dichos cada día de la semana (semana del lun 7 al dom 13-dic-2026).
// Regla: «el X que viene» y «el próximo X» dichos UN X = el X de la semana
// siguiente (+7), nunca hoy. «el X» y «este X» dichos un X = hoy. Cualquier
// otro día, todas las formas = el X más cercano.
// ---------------------------------------------------------------------------

const NOMBRES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
// Lunes 7-dic-2026 … domingo 13-dic-2026, a las 11:00 de Madrid (10:00Z).
const LUNES = '2026-12-07'
const diaN = (n) => `2026-12-${String(7 + n).padStart(2, '0')}` // n = 0 (lunes) … 6 (domingo)
const masDias = (fecha, n) => {
  const t = new Date(fecha + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

describe('resolverFecha — matriz «que viene» / «próximo» / «este» / «el» (sin local)', () => {
  for (let hoyN = 0; hoyN < 7; hoyN++) {
    const hoy = diaN(hoyN)
    const instante = new Date(`${hoy}T10:00:00Z`)
    for (let objN = 0; objN < 7; objN++) {
      const dia = NOMBRES[objN]
      const delta = (objN - hoyN + 7) % 7
      const cercano = masDias(hoy, delta)
      const siguienteSiEsHoy = masDias(hoy, delta === 0 ? 7 : delta)
      const formas = [
        [`el ${dia} que viene`, siguienteSiEsHoy],
        [`${dia} que viene`, siguienteSiEsHoy],
        [`el próximo ${dia}`, siguienteSiEsHoy],
        [`próximo ${dia}`, siguienteSiEsHoy],
        [`este ${dia}`, cercano],
        [`el ${dia}`, cercano],
      ]
      for (const [texto, esperado] of formas) {
        it(`dicho el ${NOMBRES[hoyN]} ${hoy}: «${texto}» → ${esperado}`, () => {
          expect(resolverFecha(texto, instante)).toBe(esperado)
        })
      }
    }
  }
  it('la semana de la matriz empieza en lunes', () => expect(ahoraEnMadrid(new Date(`${LUNES}T10:00:00Z`)).diaSemana).toBe(1))
})

describe('resolverFecha — «que viene» / «próximo» dichos el mismo día, con opciones.local', () => {
  const tarde = new Date('2026-12-12T22:45:00Z') // sábado 23:45: todos los turnos de hoy acabados
  it('«el sábado que viene» un sábado por la mañana con local → +7 (nunca hoy)', () => {
    expect(resolverFecha('el sábado que viene', ahora, { local: demo })).toBe('2026-12-19')
  })
  it('«el próximo sábado» un sábado por la mañana con local → +7', () => {
    expect(resolverFecha('el próximo sábado', ahora, { local: demo })).toBe('2026-12-19')
  })
  it('«el sábado que viene» con los turnos de hoy acabados → +7 (no +14)', () => {
    expect(resolverFecha('el sábado que viene', tarde, { local: demo })).toBe('2026-12-19')
  })
  it('«el próximo sábado» con los turnos de hoy acabados → +7 (no +14)', () => {
    expect(resolverFecha('el próximo sábado', tarde, { local: demo })).toBe('2026-12-19')
  })
  it('«este sábado» con los turnos de hoy acabados → +7 (como «el sábado»)', () => {
    expect(resolverFecha('este sábado', tarde, { local: demo })).toBe('2026-12-19')
  })
  it('«este sábado» con turnos aún por llegar → hoy', () => {
    expect(resolverFecha('este sábado', ahora, { local: demo })).toBe('2026-12-12')
  })
  it('«para el sábado que viene» → +7', () => {
    expect(resolverFecha('para el sábado que viene', ahora)).toBe('2026-12-19')
  })
  it('«el lunes que viene» en lunes con el local cerrado ese día → +7', () => {
    expect(resolverFecha('el lunes que viene', new Date('2026-12-14T10:00:00Z'), { local: demo })).toBe('2026-12-21')
  })
  it('«el próximo domingo» dicho un sábado → mañana (el más cercano)', () => {
    expect(resolverFecha('el próximo domingo', ahora, { local: demo })).toBe('2026-12-13')
  })
})

describe('opciones ausentes: undefined, null o {} no lanzan y valen igual', () => {
  const casos = ['el sábado', 'el sábado que viene', 'sábado 19', 'mañana', 'el 24']
  for (const texto of casos) {
    it(`«${texto}» con opciones null = sin opciones`, () => {
      const sin = resolverFecha(texto, ahora)
      expect(() => resolverFecha(texto, ahora, null)).not.toThrow()
      expect(resolverFecha(texto, ahora, null)).toBe(sin)
      expect(resolverFecha(texto, ahora, {})).toBe(sin)
      expect(resolverFecha(texto, ahora, undefined)).toBe(sin)
    })
  }
  it('«el sábado» a las 23:45 con { local: null } → hoy (sin local no se adivina el cierre)', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-12T22:45:00Z'), { local: null })).toBe('2026-12-12')
  })
  it('ahoraEnMadrid(null) lanza (reloj roto), no da 1-ene-1970; sin argumento = ahora', () => {
    expect(() => ahoraEnMadrid(null)).toThrow()
    expect(() => ahoraEnMadrid(new Date('no'))).toThrow()
    expect(ahoraEnMadrid().fecha).not.toBe('1970-01-01')
  })
})
