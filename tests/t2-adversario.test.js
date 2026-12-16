// Revisión adversaria de la tarea 2 (aforo y fechas).
// Cada prueba ataca un caso que la especificación cubre o que rompe una de las
// dos reglas que no se negocian (nunca confirmar si algo falla).
import { describe, it, expect } from 'vitest'
import { comprobarHueco, calcularAlternativas, ocupadosEnTurno } from '../servidor/lib/aforo.js'
import { resolverFecha, ahoraEnMadrid, minutosHasta, instanteDeMadrid } from '../servidor/lib/fechas.js'

const MAR_A_DOM = [2, 3, 4, 5, 6, 7]
const demo = {
  turnos: [
    { dias: MAR_A_DOM, desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: MAR_A_DOM, desde: '20:00', hasta: '23:30', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
}
const ahora = new Date('2026-12-12T10:00:00Z') // sábado 11:00 Madrid
const COMIDA = { desde: '13:00', hasta: '16:00', aforo: 40 }

describe('fallo mudo: reservas leídas de Postgres (columna time → "HH:MM:SS")', () => {
  // PostgREST devuelve las columnas `time` como "14:00:00". Si se ignoran,
  // el turno parece vacío y el agente ofrece/afirma huecos que no existen.
  it('ocupadosEnTurno cuenta una reserva con hora "14:00:00"', () => {
    const reservas = [{ fecha: '2026-12-12', hora: '14:00:00', comensales: 38 }]
    expect(ocupadosEnTurno(reservas, '2026-12-12', COMIDA)).toBe(38)
  })
  it('calcularAlternativas no ofrece un turno lleno cuyas reservas vienen con segundos', () => {
    const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00:00', comensales: 40 },
      { fecha: '2026-12-12', hora: '20:00:00', comensales: 40 },
    ]
    const alt = calcularAlternativas(demo, reservas, pedido, ahora)
    expect(alt.every((a) => a.fecha !== '2026-12-12')).toBe(true)
  })
})

describe('fallo abierto: si la ocupación no se pudo leer, nunca «cabe»', () => {
  const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 4 }
  it('ocupados undefined (consulta fallida) → no cabe', () => {
    expect(comprobarHueco(demo, undefined, pedido, ahora).cabe).toBe(false)
  })
  it('ocupados NaN → no cabe', () => {
    expect(comprobarHueco(demo, NaN, pedido, ahora).cabe).toBe(false)
  })
  it('ocupados texto basura → no cabe', () => {
    expect(comprobarHueco(demo, 'error', pedido, ahora).cabe).toBe(false)
  })
  it('ocupados negativo no regala plazas (−10 + 45 > 40)', () => {
    const local = { ...demo, grupo_max: null }
    expect(comprobarHueco(local, -10, { ...pedido, comensales: 45 }, ahora).cabe).toBe(false)
  })
  it('ahora inválido (Invalid Date) → no cabe', () => {
    let r
    try {
      r = comprobarHueco(demo, 0, pedido, new Date('no'))
    } catch {
      r = { cabe: false }
    }
    expect(r.cabe).toBe(false)
  })
})

describe('turno con aforo ausente no es «aforo infinito»', () => {
  it('turno sin aforo → no cabe', () => {
    const roto = { ...demo, turnos: [{ dias: MAR_A_DOM, desde: '13:00', hasta: '16:00' }] }
    expect(comprobarHueco(roto, 500, { fecha: '2026-12-12', hora: '14:00', comensales: 4 }, ahora).cabe).toBe(false)
  })
})

describe('comprobarHueco — entradas que no deben lanzar', () => {
  it('pedido undefined → datos_invalidos', () => {
    expect(comprobarHueco(demo, 0, undefined, ahora).motivo).toBe('datos_invalidos')
  })
  it('local null → cerrado (no lanza)', () => {
    expect(comprobarHueco(null, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('cerrado')
  })
  it('comensales decimales → datos_invalidos', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '14:00', comensales: 2.5 }, ahora).motivo).toBe('datos_invalidos')
  })
  it('hora con un dígito «9:30» se normaliza (fuera de horario, no inválida)', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-13', hora: '9:30', comensales: 2 }, ahora).motivo).toBe('fuera_de_horario')
  })
})

describe('orden de comprobación: pasado gana a fuera_de_horario y a cerrado', () => {
  it('hoy 10:00 (antes de ahora y fuera de horario) → pasado', () => {
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '10:00', comensales: 2 }, ahora).motivo).toBe('pasado')
  })
  it('día en dias_cerrados que ya pasó → pasado', () => {
    const l = { ...demo, dias_cerrados: ['2026-12-10'] }
    expect(comprobarHueco(l, 0, { fecha: '2026-12-10', hora: '14:00', comensales: 2 }, ahora).motivo).toBe('pasado')
  })
  it('sin_aforo es lo último: grupo grande + lleno → grupo_grande', () => {
    expect(comprobarHueco(demo, 40, { fecha: '2026-12-12', hora: '14:00', comensales: 11 }, ahora).motivo).toBe('grupo_grande')
  })
})

describe('cambio de hora de marzo 2027 (domingo 28)', () => {
  it('sábado 27 a las 13:00 CET para domingo 28 13:00 CEST = 23 h reales', () => {
    expect(minutosHasta(new Date('2027-03-27T12:00:00Z'), '2027-03-28', '13:00')).toBe(23 * 60)
  })
  it('instante de domingo 28-mar-2027 13:00 Madrid = 11:00Z', () => {
    expect(instanteDeMadrid('2027-03-28', '13:00').toISOString()).toBe('2027-03-28T11:00:00.000Z')
  })
  it('instante de sábado 27-mar-2027 22:00 Madrid = 21:00Z', () => {
    expect(instanteDeMadrid('2027-03-27', '22:00').toISOString()).toBe('2027-03-27T21:00:00.000Z')
  })
  it('instante de domingo 25-oct-2026 13:00 Madrid = 12:00Z', () => {
    expect(instanteDeMadrid('2026-10-25', '13:00').toISOString()).toBe('2026-10-25T12:00:00.000Z')
  })
  it('a las 01:30Z del 28-mar (03:30 CEST) «hoy» es el 28 y es domingo', () => {
    expect(ahoraEnMadrid(new Date('2027-03-28T01:30:00Z'))).toEqual({ fecha: '2027-03-28', hora: '03:30', diaSemana: 7 })
  })
  it('alternativas el domingo del cambio: las 13:00 CEST con 60 min de antelación a las 11:30 CEST', () => {
    const a_las_11_30 = new Date('2027-03-28T09:30:00Z')
    const pedido = { fecha: '2027-03-28', hora: '13:00', comensales: 2 }
    expect(calcularAlternativas(demo, [], pedido, a_las_11_30)).toEqual([
      { fecha: '2027-03-28', hora: '13:00' },
      { fecha: '2027-03-28', hora: '13:30' },
    ])
  })
})

describe('calcularAlternativas — más ataques', () => {
  it('nunca ofrece la hora de fin del turno (16:00 ni 23:30)', () => {
    const pedido = { fecha: '2026-12-12', hora: '23:30', comensales: 2 }
    const alt = calcularAlternativas(demo, [], pedido, ahora, 10)
    expect(alt.map((a) => a.hora)).not.toContain('23:30')
    expect(alt.map((a) => a.hora)).not.toContain('16:00')
  })
  it('cada alternativa pasa comprobarHueco con la ocupación real', () => {
    const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 4 }
    const reservas = [
      { fecha: '2026-12-12', hora: '13:00', comensales: 37 },
      { fecha: '2026-12-12', hora: '21:00', comensales: 36 },
    ]
    const alt = calcularAlternativas(demo, reservas, pedido, ahora, 20)
    expect(alt.length).toBeGreaterThan(0)
    for (const a of alt) {
      const turno = demo.turnos.find((t) => a.hora >= t.desde && a.hora < t.hasta)
      const occ = ocupadosEnTurno(reservas, a.fecha, turno)
      expect(comprobarHueco(demo, occ, { fecha: a.fecha, hora: a.hora, comensales: 4 }, ahora).cabe).toBe(true)
    }
  })
  it('día de dias_cerrados pedido → salta al siguiente abierto', () => {
    const l = { ...demo, dias_cerrados: ['2026-12-24'] }
    const pedido = { fecha: '2026-12-24', hora: '14:00', comensales: 2 }
    expect(calcularAlternativas(l, [], pedido, ahora)).toEqual([
      { fecha: '2026-12-25', hora: '14:00' },
      { fecha: '2026-12-25', hora: '13:30' },
    ])
  })
  it('cambio de año: 31-dic lleno → 1-ene-2027', () => {
    const pedido = { fecha: '2026-12-31', hora: '21:00', comensales: 2 }
    const reservas = [
      { fecha: '2026-12-31', hora: '13:00', comensales: 40 },
      { fecha: '2026-12-31', hora: '20:00', comensales: 40 },
    ]
    expect(calcularAlternativas(demo, reservas, pedido, ahora)).toEqual([
      { fecha: '2027-01-01', hora: '21:00' },
      { fecha: '2027-01-01', hora: '20:30' },
    ])
  })
  it('comensales inválidos → lista vacía (no lanza)', () => {
    expect(calcularAlternativas(demo, [], { fecha: '2026-12-12', hora: '14:00', comensales: 0 }, ahora)).toEqual([])
  })
  it('reservasConfirmadas null no lanza', () => {
    expect(calcularAlternativas(demo, null, { fecha: '2026-12-13', hora: '14:00', comensales: 2 }, ahora).length).toBe(2)
  })
})

describe('resolverFecha — más ataques', () => {
  it('cambio de año: «mañana» el 31-dic', () => {
    expect(resolverFecha('mañana', new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-01')
  })
  it('«el 24» el 31-dic → 24-ene del año siguiente', () => {
    expect(resolverFecha('el 24', new Date('2026-12-31T10:00:00Z'))).toBe('2027-01-24')
  })
  it('«el 31» el 30-abr: abril no tiene 31 y mayo sí → 31-may', () => {
    expect(resolverFecha('el 31', new Date('2027-04-30T10:00:00Z'))).toBe('2027-05-31')
  })
  it('«el 31» el 1-abr: abril no tiene 31 → mayo', () => {
    expect(resolverFecha('el 31', new Date('2027-04-01T10:00:00Z'))).toBe('2027-05-31')
  })
  it('«29 de febrero» desde dic-2026 → 2028-02-29 (próximo que existe)', () => {
    expect(resolverFecha('29 de febrero', ahora)).toBe('2028-02-29')
  })
  it('«29/02/2027» → null', () => expect(resolverFecha('29/02/2027', ahora)).toBe(null))
  it('«31 de febrero de 2028» → null', () => expect(resolverFecha('31 de febrero de 2028', ahora)).toBe(null))
  it('«el sábado» en Madrid el sábado a las 00:30 (viernes 23:30Z) → ese sábado', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-11T23:30:00Z'))).toBe('2026-12-12')
  })
  it('«el domingo» dicho el sábado 23:30 del cambio de hora de marzo → 28-mar', () => {
    expect(resolverFecha('el domingo', new Date('2027-03-27T22:30:00Z'))).toBe('2027-03-28')
  })
  it('turnos acabados con local cuyo último turno termina a las 16:00: «el sábado» a las 17:00 → +7', () => {
    const soloComidas = { ...demo, turnos: [{ dias: MAR_A_DOM, desde: '13:00', hasta: '16:00', aforo: 40 }] }
    expect(resolverFecha('el sábado', new Date('2026-12-12T16:00:00Z'), { local: soloComidas })).toBe('2026-12-19')
  })
  it('justo a la hora de fin (23:30) cuenta como terminado → +7', () => {
    expect(resolverFecha('el sábado', new Date('2026-12-12T22:30:00Z'), { local: demo })).toBe('2026-12-19')
  })
  it('local cerrado hoy (sin turnos hoy) no salta 7 días: «el lunes» en lunes → hoy', () => {
    expect(resolverFecha('el lunes', new Date('2026-12-14T22:00:00Z'), { local: demo })).toBe('2026-12-14')
  })
  it('«PASADO MAÑANA» y «pasado  mañana» (doble espacio)', () => {
    expect(resolverFecha('PASADO MAÑANA', ahora)).toBe('2026-12-14')
    expect(resolverFecha('pasado  mañana', ahora)).toBe('2026-12-14')
  })
  // Reescrita a propósito (frente «fechas», 6-dic): antes decía «→ hoy (según la
  // especificación)». La regla de producto cambia: quien dice «el sábado que viene»
  // o «el próximo sábado» UN SÁBADO habla del de la semana siguiente, nunca de hoy.
  // Misma intención (qué significan esas dos formas dichas en sábado), nuevo resultado.
  it('«el sábado que viene» y «el próximo sábado» dichos en sábado → el sábado siguiente (+7), nunca hoy', () => {
    expect(resolverFecha('el sábado que viene', ahora)).toBe('2026-12-19')
    expect(resolverFecha('el próximo sábado', ahora)).toBe('2026-12-19')
  })
  it('«24 de diciembre de 2027» y «24/12» desde el 25-dic → año siguiente', () => {
    expect(resolverFecha('24 de diciembre de 2027', ahora)).toBe('2027-12-24')
    expect(resolverFecha('24/12', new Date('2026-12-25T10:00:00Z'))).toBe('2027-12-24')
  })
  it('«00/12», «12/00», «32/01» → null', () => {
    expect(resolverFecha('00/12', ahora)).toBe(null)
    expect(resolverFecha('12/00', ahora)).toBe(null)
    expect(resolverFecha('32/01', ahora)).toBe(null)
  })
  it('números no texto no lanzan', () => {
    expect(resolverFecha(24, ahora)).toBe(null)
    expect(resolverFecha({}, ahora)).toBe(null)
  })
  it('opciones.local con turnos sin «dias» no lanza', () => {
    expect(resolverFecha('el sábado', ahora, { local: { turnos: [{ desde: '13:00', hasta: '16:00' }] } })).toBe('2026-12-12')
  })
  it('ahora inválido no lanza (devuelve null)', () => {
    let r
    try {
      r = resolverFecha('mañana', new Date('no'))
    } catch (e) {
      r = 'LANZA: ' + e.message
    }
    expect(r).toBe(null)
  })
})

// ---------------------------------------------------------------------------
// Ronda 2 de la revisión adversaria
// ---------------------------------------------------------------------------

describe('ronda 2 — cambio de hora: ida y vuelta exhaustiva 2026-2027', () => {
  it('instanteDeMadrid(ahoraEnMadrid(x)) === x cada 15 min (salvo la hora 02:xx de los cambios)', () => {
    let malos = 0
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 15 * 60000) {
      const { fecha, hora } = ahoraEnMadrid(new Date(t))
      if (hora >= '02:00' && hora < '03:00') continue
      if (instanteDeMadrid(fecha, hora).getTime() !== t) malos++
    }
    expect(malos).toBe(0)
  })
  it('octubre 2026: sábado 24 13:00 CEST → domingo 25 13:00 CET = 25 h reales', () => {
    expect(minutosHasta(new Date('2026-10-24T11:00:00Z'), '2026-10-25', '13:00')).toBe(25 * 60)
  })
  it('fin de año en Madrid con UTC aún en el día anterior: «hoy» y «mañana»', () => {
    const nochevieja = new Date('2026-12-31T23:30:00Z') // 00:30 del 1-ene-2027 en Madrid
    expect(resolverFecha('hoy', nochevieja)).toBe('2027-01-01')
    expect(resolverFecha('mañana', nochevieja)).toBe('2027-01-02')
    expect(resolverFecha('el viernes', nochevieja)).toBe('2027-01-01')
  })
  it('«el 24» dicho a las 00:30 del 25 en Madrid (23:30Z del 24) → mes siguiente', () => {
    expect(resolverFecha('el 24', new Date('2026-12-24T23:30:00Z'))).toBe('2027-01-24')
  })
  it('comprobarHueco a las 00:30 Madrid del domingo con UTC aún en sábado: el sábado es «pasado»', () => {
    const ahora2 = new Date('2026-12-12T23:30:00Z')
    expect(comprobarHueco(demo, 0, { fecha: '2026-12-12', hora: '23:00', comensales: 2 }, ahora2).motivo).toBe('pasado')
  })
})

describe('ronda 2 — alternativas: orden y bordes', () => {
  it('18:00 (entre turnos): 20:00 primero; a igual distancia (15:30 y 20:30) la más temprana', () => {
    const alt = calcularAlternativas(demo, [], { fecha: '2026-12-12', hora: '18:00', comensales: 2 }, ahora)
    expect(alt).toEqual([
      { fecha: '2026-12-12', hora: '20:00' },
      { fecha: '2026-12-12', hora: '15:30' },
    ])
  })
  it('todos los días de los próximos 7 cerrados → [] (no inventa)', () => {
    const dias = Array.from({ length: 8 }, (_, i) => `2026-12-${String(15 + i).padStart(2, '0')}`)
    const l = { ...demo, dias_cerrados: dias }
    expect(calcularAlternativas(l, [], { fecha: '2026-12-15', hora: '14:00', comensales: 2 }, ahora)).toEqual([])
  })
  it('ahora inválido → [] (nunca ofrece huecos sin reloj)', () => {
    expect(calcularAlternativas(demo, [], { fecha: '2026-12-13', hora: '14:00', comensales: 2 }, new Date('x'))).toEqual([])
  })
  it('última plaza: 39 ocupados y piden 2 → el turno no se ofrece; piden 1 → sí', () => {
    const reservas = [{ fecha: '2026-12-13', hora: '14:00', comensales: 39 }]
    const p2 = calcularAlternativas(demo, reservas, { fecha: '2026-12-13', hora: '14:00', comensales: 2 }, ahora)
    expect(p2.every((a) => a.hora >= '20:00')).toBe(true)
    const p1 = calcularAlternativas(demo, reservas, { fecha: '2026-12-13', hora: '14:00', comensales: 1 }, ahora)
    expect(p1[0]).toEqual({ fecha: '2026-12-13', hora: '14:00' })
  })
  it('reservas de otro día no ocupan el pedido', () => {
    const reservas = [{ fecha: '2026-12-12', hora: '14:00', comensales: 40 }]
    expect(calcularAlternativas(demo, reservas, { fecha: '2026-12-13', hora: '14:00', comensales: 2 }, ahora)[0])
      .toEqual({ fecha: '2026-12-13', hora: '14:00' })
  })
})

describe('ronda 2 — resolverFecha: que no lance', () => {
  it('opciones null no lanza («el sábado» dicho en sábado)', () => {
    let r
    try {
      r = resolverFecha('el sábado', ahora, null)
    } catch (e) {
      r = 'LANZA: ' + e.message
    }
    expect(r).toBe('2026-12-12')
  })
  it('«el lunes 14 de diciembre» comprueba el día de la semana', () => {
    expect(resolverFecha('el lunes 14 de diciembre', ahora)).toBe('2026-12-14')
    expect(resolverFecha('el martes 14 de diciembre', ahora)).toBe(null)
  })
  it('«24-12» y «el 24/12/2027»', () => {
    expect(resolverFecha('24-12', ahora)).toBe('2026-12-24')
    expect(resolverFecha('el 24/12/2027', ahora)).toBe('2027-12-24')
  })
})

// ---------------------------------------------------------------------------
// Frente «fechas» (6-dic): opciones null/undefined/{} y defaults que no toleran null
// ---------------------------------------------------------------------------

describe('resolverFecha — opciones null, undefined o {} no lanzan', () => {
  const textos = ['el sábado', 'este sábado', 'el próximo sábado', 'el sábado que viene', 'sábado 19', 'mañana', 'el 24']
  for (const opciones of [null, undefined, {}]) {
    for (const texto of textos) {
      it(`«${texto}» con opciones = ${JSON.stringify(opciones) ?? 'undefined'} no lanza y da lo mismo que sin opciones`, () => {
        let r
        try {
          r = resolverFecha(texto, ahora, opciones)
        } catch (e) {
          r = 'LANZA: ' + e.message
        }
        expect(r).toBe(resolverFecha(texto, ahora))
      })
    }
  }
  it('opciones null a las 23:45 de un sábado: sin local, «el sábado» → hoy (no salta 7 días)', () => {
    let r
    try {
      r = resolverFecha('el sábado', new Date('2026-12-12T22:45:00Z'), null)
    } catch (e) {
      r = 'LANZA: ' + e.message
    }
    expect(r).toBe('2026-12-12')
  })
  it('opciones { local: null } no lanza', () => {
    expect(resolverFecha('el sábado', ahora, { local: null })).toBe('2026-12-12')
  })
})

describe('otras funciones exportadas con valores por defecto que no toleran null', () => {
  it('calcularAlternativas con max = null se comporta como sin max (2 huecos), no devuelve [] en silencio', () => {
    const pedido = { fecha: '2026-12-12', hora: '14:00', comensales: 2 }
    const porDefecto = calcularAlternativas(demo, [], pedido, ahora)
    expect(porDefecto.length).toBe(2)
    expect(calcularAlternativas(demo, [], pedido, ahora, null)).toEqual(porDefecto)
    expect(calcularAlternativas(demo, [], pedido, ahora, undefined)).toEqual(porDefecto)
  })
  it('ahoraEnMadrid(null) no devuelve en silencio el 1-ene-1970: lanza', () => {
    expect(() => ahoraEnMadrid(null)).toThrow()
  })
})
