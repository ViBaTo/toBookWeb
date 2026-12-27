import { describe, it, expect } from 'vitest'
import { comprobarHueco, calcularAlternativas, ocupadosEnTurno } from '../servidor/lib/aforo.js'

// «La Demo»: comida 13:00-16:00 y cena 20:00-23:30 de martes a domingo,
// aforo 40 por turno, grupo máximo 10, lunes cerrado, 60 min de antelación.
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

// Sábado 12-dic-2026 a las 11:00 de Madrid (invierno, UTC+1).
const ahora = new Date('2026-12-12T10:00:00Z')
// Sábado 12-dic-2026 a las 12:30 de Madrid.
const mediodia_12_30 = new Date('2026-12-12T11:30:00Z')

const COMIDA = { desde: '13:00', hasta: '16:00', aforo: 40 }
const CENA = { desde: '20:00', hasta: '23:30', aforo: 40 }

describe('comprobarHueco — pruebas del plan (tarea 2, paso 1)', () => {
  it('sábado 14:00, 4 pers, turno vacío → cabe', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora).cabe).toBe(true)
  })
  it('38 ocupados + 4 > 40 → sin_aforo', () => {
    expect(comprobarHueco(demo, 38, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora).motivo).toBe('sin_aforo')
  })
  it('lunes → cerrado', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-14', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('cerrado')
  })
  it('18:00 entre turnos → fuera_de_horario', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '18:00', comensales: 2 }, ahora).motivo).toBe('fuera_de_horario')
  })
  it('12 comensales > grupo_max 10 → grupo_grande', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 12 }, ahora).motivo).toBe('grupo_grande')
  })
  it('11:30 antes de abrir → fuera_de_horario', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '11:30', comensales: 2 }, ahora).motivo).toBe('fuera_de_horario')
  })
  it('a las 12:30 para las 13:00 (30 min < 60) → poca_antelacion', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '13:00', comensales: 2 }, mediodia_12_30).motivo).toBe('poca_antelacion')
  })
  it('ayer → pasado', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-11', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('pasado')
  })
})

describe('comprobarHueco — resultado cuando cabe', () => {
  it('devuelve el turno de comida y ningún motivo', () => {
    const r = comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora)
    expect(r.cabe).toBe(true)
    expect(r.turno).toEqual(COMIDA)
    expect(r.motivo).toBeUndefined()
  })
  it('devuelve el turno de cena', () => {
    const r = comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '21:00', comensales: 4 }, ahora)
    expect(r.cabe).toBe(true)
    expect(r.turno).toEqual(CENA)
  })
  it('cuando no cabe por aforo, cabe es false', () => {
    const r = comprobarHueco(demo, 38, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora)
    expect(r.cabe).toBe(false)
  })
  it('domingo está abierto', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-13', hora: '14:00', comensales: 2 }, ahora).cabe).toBe(true)
  })
})

describe('comprobarHueco — bordes de turno [desde, hasta)', () => {
  const pedir = (hora) => comprobarHueco(demo, 0, { fecha: '2026-12-12', hora, comensales: 2 }, ahora)
  it('13:00 (inicio de comida) dentro', () => expect(pedir('13:00').cabe).toBe(true))
  it('15:30 dentro', () => expect(pedir('15:30').cabe).toBe(true))
  it('15:59 dentro', () => expect(pedir('15:59').cabe).toBe(true))
  it('16:00 (fin de comida) fuera', () => expect(pedir('16:00').motivo).toBe('fuera_de_horario'))
  it('12:59 fuera', () => expect(pedir('12:59').motivo).toBe('fuera_de_horario'))
  it('20:00 (inicio de cena) dentro', () => expect(pedir('20:00').cabe).toBe(true))
  it('23:29 dentro', () => expect(pedir('23:29').cabe).toBe(true))
  it('23:30 (fin de cena) fuera', () => expect(pedir('23:30').motivo).toBe('fuera_de_horario'))
})

describe('comprobarHueco — aforo exacto', () => {
  it('36 + 4 = 40 cabe', () => {
    expect(comprobarHueco(demo, 36, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora).cabe).toBe(true)
  })
  it('37 + 4 = 41 no cabe → sin_aforo', () => {
    expect(comprobarHueco(demo, 37, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora).motivo).toBe('sin_aforo')
  })
  it('grupo exactamente igual a grupo_max (10) no es grupo_grande', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 10 }, ahora).cabe).toBe(true)
  })
})

describe('comprobarHueco — días cerrados', () => {
  const conNochebuenaCerrada = { ...demo, dias_cerrados: ['2026-12-24'] }
  it('jueves 24-dic en dias_cerrados → cerrado', () => {
    expect(comprobarHueco(conNochebuenaCerrada, 0, { fecha: '2026-12-24', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('cerrado')
  })
  it('el jueves anterior (17-dic) sigue abierto', () => {
    expect(comprobarHueco(conNochebuenaCerrada, 0, { fecha: '2026-12-17', hora: '14:00', comensales: 2 }, ahora).cabe).toBe(true)
  })
  it('local sin dias_cerrados (null) no rompe', () => {
    const sinCampo = { ...demo, dias_cerrados: null }
    expect(comprobarHueco(sinCampo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 2 }, ahora).cabe).toBe(true)
  })
})

describe('comprobarHueco — antelación', () => {
  it('exactamente 60 min (12:00 → 13:00) basta', () => {
    const a_las_12 = new Date('2026-12-12T11:00:00Z')
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '13:00', comensales: 2 }, a_las_12).cabe).toBe(true)
  })
  it('59 min no basta', () => {
    const a_las_12_01 = new Date('2026-12-12T11:01:00Z')
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '13:00', comensales: 2 }, a_las_12_01).motivo).toBe('poca_antelacion')
  })
  it('hoy, antes de ahora → pasado (no poca_antelacion)', () => {
    // Local que abre a las 10:00 para que 10:30 esté dentro de horario.
    const desayunos = { ...demo, turnos: [{ dias: [1, 2, 3, 4, 5, 6, 7], desde: '10:00', hasta: '12:00', aforo: 20 }] }
    expect(comprobarHueco(desayunos, 0, { fecha: '2026-12-12', hora: '10:30', comensales: 2 }, ahora).motivo).toBe('pasado')
  })
})

describe('comprobarHueco — cambio de hora', () => {
  // Marzo 2027: domingo 28, a las 02:00 CET pasan a ser las 03:00 CEST.
  // Ahora: sábado 27-mar 23:00 CET (22:00Z). Reserva: domingo 28-mar 13:00 CEST (11:00Z).
  // Faltan 13 h reales (780 min), aunque en el reloj parezcan 14 h.
  const ahoraMarzo = new Date('2027-03-27T22:00:00Z')
  it('marzo 2027: con 840 min de antelación exigida → poca_antelacion (solo faltan 780 reales)', () => {
    const exigente = { ...demo, antelacion_min_minutos: 840 }
    expect(comprobarHueco(exigente, 0, { fecha: '2027-03-28', hora: '13:00', comensales: 2 }, ahoraMarzo).motivo).toBe('poca_antelacion')
  })
  it('marzo 2027: con 780 min exigidos → cabe', () => {
    const justo = { ...demo, antelacion_min_minutos: 780 }
    expect(comprobarHueco(justo, 0, { fecha: '2027-03-28', hora: '13:00', comensales: 2 }, ahoraMarzo).cabe).toBe(true)
  })
  // Octubre 2026: domingo 25, a las 03:00 CEST vuelven a ser las 02:00 CET.
  // Ahora: sábado 24-oct 23:00 CEST (21:00Z). Reserva: domingo 25-oct 13:00 CET (12:00Z) → 900 min reales.
  it('octubre 2026: con 900 min exigidos → cabe (faltan 900 reales, no 840)', () => {
    const exigente = { ...demo, antelacion_min_minutos: 900 }
    expect(comprobarHueco(exigente, 0, { fecha: '2026-10-25', hora: '13:00', comensales: 2 }, new Date('2026-10-24T21:00:00Z')).cabe).toBe(true)
  })
  it('octubre 2026: con 901 min exigidos → poca_antelacion', () => {
    const exigente = { ...demo, antelacion_min_minutos: 901 }
    expect(comprobarHueco(exigente, 0, { fecha: '2026-10-25', hora: '13:00', comensales: 2 }, new Date('2026-10-24T21:00:00Z')).motivo).toBe('poca_antelacion')
  })
})

describe('comprobarHueco — orden de comprobación', () => {
  it('pasado antes que cerrado (lunes ya pasado)', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-07', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('pasado')
  })
  it('cerrado antes que grupo_grande', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-14', hora: '14:00', comensales: 12 }, ahora).motivo).toBe('cerrado')
  })
  it('fuera_de_horario antes que grupo_grande', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '18:00', comensales: 12 }, ahora).motivo).toBe('fuera_de_horario')
  })
  it('grupo_grande antes que poca_antelacion', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '13:00', comensales: 12 }, mediodia_12_30).motivo).toBe('grupo_grande')
  })
  it('poca_antelacion antes que sin_aforo', () => {
    expect(comprobarHueco(demo, 40, { fecha: '2026-12-12', hora: '13:00', comensales: 4 }, mediodia_12_30).motivo).toBe('poca_antelacion')
  })
})

describe('comprobarHueco — datos_invalidos', () => {
  const casos = [
    ['hora 25:00', { fecha: '2026-12-12', hora: '25:00', comensales: 2 }],
    ['hora 14:60', { fecha: '2026-12-12', hora: '14:60', comensales: 2 }],
    ['hora «14h»', { fecha: '2026-12-12', hora: '14h', comensales: 2 }],
    ['hora vacía', { fecha: '2026-12-12', hora: '', comensales: 2 }],
    ['fecha mes 13', { fecha: '2026-13-01', hora: '14:00', comensales: 2 }],
    ['fecha 31 de febrero', { fecha: '2027-02-31', hora: '14:00', comensales: 2 }],
    ['fecha no ISO', { fecha: '12/12/2026', hora: '14:00', comensales: 2 }],
    ['fecha nula', { fecha: null, hora: '14:00', comensales: 2 }],
    ['0 comensales', { fecha: '2026-12-12', hora: '14:00', comensales: 0 }],
    ['comensales negativos', { fecha: '2026-12-12', hora: '14:00', comensales: -3 }],
  ]
  for (const [nombre, pedido] of casos) {
    it(`${nombre} → datos_invalidos`, () => {
      const r = comprobarHueco(demo, 0, pedido, ahora)
      expect(r.cabe).toBe(false)
      expect(r.motivo).toBe('datos_invalidos')
    })
  }
  it('datos_invalidos va antes que pasado (fecha de ayer con 0 comensales)', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-11', hora: '14:00', comensales: 0 }, ahora).motivo).toBe('datos_invalidos')
  })
})

// calcularAlternativas puede devolver 'HH:MM' (mismo día que el pedido) o {fecha, hora}.
// Se normaliza a {fecha, hora}: si propone otro día, tiene que decir cuál.
const normalizar = (pedido, alternativas) =>
  alternativas.map((a) => (typeof a === 'string' ? { fecha: pedido.fecha, hora: a } : { fecha: a.fecha, hora: a.hora }))

describe('calcularAlternativas', () => {
  it('comida llena el sábado → ofrece la cena del mismo día, la más cercana primero', () => {
    const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00', comensales: 20 },
      { fecha: '2026-12-12', hora: '14:30', comensales: 18 }, // comida: 38
      { fecha: '2026-12-12', hora: '21:00', comensales: 30 }, // cena: 30 (+4 cabe)
      { fecha: '2026-12-13', hora: '14:00', comensales: 40 }, // otro día: no cuenta
    ]
    expect(normalizar(pedido, calcularAlternativas(demo, reservas, pedido, ahora))).toEqual([
      { fecha: '2026-12-12', hora: '20:00' },
      { fecha: '2026-12-12', hora: '20:30' },
    ])
  })

  it('los dos turnos del sábado llenos → domingo, a la hora pedida y la siguiente', () => {
    const pedido = { fecha: '2026-12-12', hora: '13:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00', comensales: 38 },
      { fecha: '2026-12-12', hora: '21:00', comensales: 38 },
    ]
    expect(normalizar(pedido, calcularAlternativas(demo, reservas, pedido, ahora))).toEqual([
      { fecha: '2026-12-13', hora: '13:00' },
      { fecha: '2026-12-13', hora: '13:30' },
    ])
  })

  it('domingo lleno → salta el lunes (cerrado) y ofrece el martes', () => {
    const pedido = { fecha: '2026-12-13', hora: '13:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-13', hora: '13:00', comensales: 40 },
      { fecha: '2026-12-13', hora: '20:00', comensales: 40 },
    ]
    expect(normalizar(pedido, calcularAlternativas(demo, reservas, pedido, ahora))).toEqual([
      { fecha: '2026-12-15', hora: '13:00' },
      { fecha: '2026-12-15', hora: '13:30' },
    ])
  })

  it('piden el lunes (cerrado) → ofrece el martes', () => {
    const pedido = { fecha: '2026-12-14', hora: '20:00', comensales: 2 }
    expect(normalizar(pedido, calcularAlternativas(demo, [], pedido, ahora))).toEqual([
      { fecha: '2026-12-15', hora: '20:00' },
      { fecha: '2026-12-15', hora: '20:30' },
    ])
  })

  it('poca antelación → huecos del mismo turno que sí la cumplen', () => {
    // A las 12:30 piden las 13:00: 13:30 (60 min justos) y 14:00 sí valen.
    const pedido = { fecha: '2026-12-12', hora: '13:00', comensales: 2 }
    expect(normalizar(pedido, calcularAlternativas(demo, [], pedido, mediodia_12_30))).toEqual([
      { fecha: '2026-12-12', hora: '13:30' },
      { fecha: '2026-12-12', hora: '14:00' },
    ])
  })

  it('fuera de horario (17:00) → los huecos más cercanos, sin pasar de las 16:00', () => {
    // 15:30 (a 90 min), 15:00 (a 120 min); 20:00 queda a 180 min. 16:00 no es hueco.
    const pedido = { fecha: '2026-12-12', hora: '17:00', comensales: 2 }
    expect(normalizar(pedido, calcularAlternativas(demo, [], pedido, ahora))).toEqual([
      { fecha: '2026-12-12', hora: '15:30' },
      { fecha: '2026-12-12', hora: '15:00' },
    ])
  })

  it('no ofrece horas ya pasadas ni sin antelación (sábado a las 21:10)', () => {
    const a_las_21_10 = new Date('2026-12-12T20:10:00Z')
    const pedido = { fecha: '2026-12-12', hora: '21:00', comensales: 2 }
    expect(normalizar(pedido, calcularAlternativas(demo, [], pedido, a_las_21_10))).toEqual([
      { fecha: '2026-12-12', hora: '22:30' },
      { fecha: '2026-12-12', hora: '23:00' },
    ])
  })

  it('respeta max', () => {
    const pedido = { fecha: '2026-12-12', hora: '13:00', comensales: 2 }
    const r = normalizar(pedido, calcularAlternativas(demo, [], pedido, mediodia_12_30, 1))
    expect(r).toEqual([{ fecha: '2026-12-12', hora: '13:30' }])
  })

  it('grupo más grande que el máximo → ninguna alternativa', () => {
    const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 12 }
    expect(calcularAlternativas(demo, [], pedido, ahora)).toEqual([])
  })

  it('busca hasta 7 días adelante: el sábado siguiente (+7) sí entra', () => {
    const cerrado13a18 = {
      ...demo,
      dias_cerrados: ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'],
    }
    const pedido = { fecha: '2026-12-12', hora: '13:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00', comensales: 40 },
      { fecha: '2026-12-12', hora: '20:00', comensales: 40 },
    ]
    expect(normalizar(pedido, calcularAlternativas(cerrado13a18, reservas, pedido, ahora))).toEqual([
      { fecha: '2026-12-19', hora: '13:00' },
      { fecha: '2026-12-19', hora: '13:30' },
    ])
  })

  it('más allá de 7 días no busca → lista vacía', () => {
    const cerrado13a19 = {
      ...demo,
      dias_cerrados: ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'],
    }
    const pedido = { fecha: '2026-12-12', hora: '13:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00', comensales: 40 },
      { fecha: '2026-12-12', hora: '20:00', comensales: 40 },
    ]
    expect(calcularAlternativas(cerrado13a19, reservas, pedido, ahora)).toEqual([])
  })
})

describe('fallo cerrado: si algo del sistema falla, nunca «cabe» (motivo error)', () => {
  const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 4 }
  it.each([
    ['undefined (consulta fallida)', undefined],
    ['null', null],
    ['NaN', NaN],
    ['texto', '12'],
    ['negativo', -10],
    ['decimal', 3.5],
  ])('ocupados %s → error', (_, ocupados) => {
    expect(comprobarHueco(demo, ocupados, pedido, ahora)).toEqual({ cabe: false, turno: COMIDA, motivo: 'error' })
  })
  it('turno sin aforo → error', () => {
    const roto = { ...demo, turnos: [{ dias: MAR_A_DOM, desde: '13:00', hasta: '16:00' }] }
    expect(comprobarHueco(roto, 0, pedido, ahora).motivo).toBe('error')
  })
  it('turno con aforo 0 → error', () => {
    const roto = { ...demo, turnos: [{ dias: MAR_A_DOM, desde: '13:00', hasta: '16:00', aforo: 0 }] }
    expect(comprobarHueco(roto, 0, pedido, ahora).motivo).toBe('error')
  })
  it('ahora Invalid Date → error', () => {
    expect(comprobarHueco(demo, 0, pedido, new Date('no'))).toEqual({ cabe: false, motivo: 'error' })
  })
  it('ahora undefined → error (no lanza)', () => {
    expect(comprobarHueco(demo, 0, pedido, undefined)).toEqual({ cabe: false, motivo: 'error' })
  })
  it('ocupación ilegible no tapa los motivos reales: lunes → cerrado', () => {
    expect(comprobarHueco(demo, undefined, { ...pedido, fecha: '2026-12-14' }, ahora).motivo).toBe('cerrado')
  })
  it('calcularAlternativas con un turno sin aforo no ofrece ese turno', () => {
    const roto = { ...demo, turnos: [{ dias: MAR_A_DOM, desde: '13:00', hasta: '16:00' }, demo.turnos[1]] }
    const alt = calcularAlternativas(roto, [], pedido, ahora)
    expect(alt.every((a) => a.hora >= '20:00')).toBe(true)
  })
})

describe('ocupadosEnTurno — filas tal como las devuelve Postgres', () => {
  it('hora «HH:MM:SS» (columna time) cuenta', () => {
    expect(ocupadosEnTurno([{ fecha: '2026-12-12', hora: '14:00:00', comensales: 38 }], '2026-12-12', COMIDA)).toBe(38)
  })
  it('«16:00:00» es fin de turno: no cuenta en la comida', () => {
    expect(ocupadosEnTurno([{ fecha: '2026-12-12', hora: '16:00:00', comensales: 5 }], '2026-12-12', COMIDA)).toBe(0)
  })
  it('comprobarHueco acepta pedido con segundos y lo normaliza', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00:00', comensales: 2 }, ahora).cabe).toBe(true)
  })
  it('una reserva de ese día con hora ilegible lanza (no se cuenta como 0)', () => {
    expect(() => ocupadosEnTurno([{ fecha: '2026-12-12', hora: '14h', comensales: 4 }], '2026-12-12', COMIDA)).toThrow(/ilegible/)
  })
  it('una reserva de ese día con comensales ilegibles lanza', () => {
    expect(() => ocupadosEnTurno([{ fecha: '2026-12-12', hora: '14:00', comensales: null }], '2026-12-12', COMIDA)).toThrow(/ilegible/)
  })
  it('filas de otros días no se miran', () => {
    expect(ocupadosEnTurno([{ fecha: '2026-12-13', hora: 'x', comensales: null }], '2026-12-12', COMIDA)).toBe(0)
  })
  it('turno lleno con horas «HH:MM:SS» → alternativas al día siguiente', () => {
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00:00', comensales: 40 },
      { fecha: '2026-12-12', hora: '20:00:00', comensales: 40 },
    ]
    expect(calcularAlternativas(demo, reservas, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora)).toEqual([
      { fecha: '2026-12-13', hora: '14:00' },
      { fecha: '2026-12-13', hora: '13:30' },
    ])
  })
})

describe('calcularAlternativas — max ausente: undefined o null = 2', () => {
  it('max null no devuelve [] en silencio: da las mismas 2 que sin max', () => {
    const pedido = { fecha: '2026-12-14', hora: '20:00', comensales: 2 }
    const sin = calcularAlternativas(demo, [], pedido, ahora)
    expect(sin.length).toBe(2)
    expect(calcularAlternativas(demo, [], pedido, ahora, null)).toEqual(sin)
    expect(calcularAlternativas(demo, [], pedido, ahora, undefined)).toEqual(sin)
  })
  it('max 0 → []', () => {
    expect(calcularAlternativas(demo, [], { fecha: '2026-12-14', hora: '20:00', comensales: 2 }, ahora, 0)).toEqual([])
  })
})
