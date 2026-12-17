import { describe, expect, it } from 'vitest'
import { cambiosEntre, diasTexto, problemaDeTurnos, turnosParaGuardar } from './ajustes'
import { formatearDia, hoyEnMadrid, horaEnMadrid, instanteMadrid, minutosHasta, esFecha, diaSemana } from './fechas'
import { etiquetaDeHora, horasDeTurno, ocupacionDeTurno, turnosDelDia } from './turnos'
import { avisoWhatsapp, estadoVisible, idsSustituidos, llamadaDeReserva, origenVisible, reservaViva } from './reservas'
import { conversacion, duracion, minutero, queHizo, quienLlamo, resultadoDeLlamada, telefonoVisible } from './llamadas'
import { avisoDeAforo, avisoDeRegla, personas, textoDeMotivo } from './textos'
import { casaLola, reserva, sabado } from './fixtures.test-util'
import { delAgente, haceCuanto } from './dia'

describe('fechas en Madrid', () => {
  it('a las 00:30 de Madrid ya es el día siguiente (riesgo 3)', () => {
    expect(hoyEnMadrid(new Date('2026-12-12T23:30:00Z'))).toBe('2026-12-13')
    expect(hoyEnMadrid(new Date('2026-06-30T22:30:00Z'))).toBe('2026-07-01')
    expect(horaEnMadrid(new Date('2026-12-12T17:00:00Z'))).toBe('18:00')
  })
  it('el día del cambio de hora cuenta los minutos reales', () => {
    const a = new Date(instanteMadrid('2026-10-25', '01:30'))
    expect(a.toISOString()).toBe('2026-10-24T23:30:00.000Z')
    expect(minutosHasta(a, '2026-10-25', '03:30')).toBe(180)
  })
  it('escribe el día como la maqueta', () => {
    expect(formatearDia('2026-12-12', 'largo')).toBe('Sábado, 12 de diciembre')
    expect(formatearDia('2026-12-12', 'corto')).toBe('sáb 12 dic')
    expect(diaSemana('2026-12-14')).toBe(1)
  })
  it('reconoce fechas buenas y malas', () => {
    expect(esFecha('2026-12-14')).toBe(true)
    expect(esFecha('2026-02-30')).toBe(false)
    expect(esFecha('hola')).toBe(false)
  })
})

describe('turnos y ocupación', () => {
  const [comida, cena] = turnosDelDia(casaLola, '2026-12-12')
  it('nombra los turnos', () => {
    expect(comida.nombre).toBe('Comida')
    expect(cena.nombre).toBe('Cena')
    expect(turnosDelDia({ ...casaLola, dias_cerrados: ['2026-12-12'] }, '2026-12-12')).toEqual([])
  })
  it('dos cenas no se llaman igual', () => {
    const dias = [0, 1, 2, 3, 4, 5, 6]
    const dosPases = {
      ...casaLola,
      turnos: [
        { dias, desde: '20:00', hasta: '22:00', aforo: 30 },
        { dias, desde: '22:00', hasta: '23:59', aforo: 30 },
      ],
    }
    expect(turnosDelDia(dosPases, '2026-12-12').map((t) => t.nombre)).toEqual(['Turno de 20:00', 'Turno de 22:00'])
  })
  it('comida 26 de 40 y cena 38 de 40 con la siembra de la maqueta', () => {
    const rs = sabado()
    expect(ocupacionDeTurno(rs, { ...comida, fecha: '2026-12-12' })).toEqual({ ocupados: 26, aforo: 40, quedan: 14, estado: 'libre' })
    const o = ocupacionDeTurno(rs, { ...cena, fecha: '2026-12-12' })
    expect(o.ocupados).toBe(38)
    expect(o.estado).toBe('casi_lleno')
    const llena = [...rs, reserva({ fecha: '2026-12-12', hora: '22:30', comensales: 2 })]
    expect(ocupacionDeTurno(llena, { ...cena, fecha: '2026-12-12' }).estado).toBe('lleno')
    const bloq = [{ fecha: '2026-12-12', desde: '20:00:00', hasta: '23:00:00' }]
    expect(ocupacionDeTurno(rs, { ...cena, fecha: '2026-12-12' }, bloq).estado).toBe('bloqueado')
  })
  it('etiqueta de cada hora', () => {
    expect(etiquetaDeHora({ ocupados: 38, aforo: 40 }, 6)).toBe('llena')
    expect(etiquetaDeHora({ ocupados: 30, aforo: 40 }, 8)).toBe('casi llena')
    expect(etiquetaDeHora({ ocupados: 10, aforo: 40 }, 2)).toBeNull()
  })
  it('horas de 15 en 15 hasta antes del cierre', () => {
    const h = horasDeTurno({ desde: '20:00', hasta: '23:00' })
    expect(h).toHaveLength(12)
    expect(h[0]).toBe('20:00')
    expect(h.at(-1)).toBe('22:45')
  })
})

describe('reservas', () => {
  it('una cancelada que otra sustituye es «cambiada» (riesgo 5)', () => {
    const vieja = reserva({ id: 'v', estado: 'cancelada', call_id: 'X' })
    const nueva = reserva({ id: 'n', sustituye_a: 'v', call_id: 'panel:abc', origen: 'agente' })
    const s = idsSustituidos([vieja, nueva])
    expect(estadoVisible(vieja, s)).toBe('cambiada')
    expect(estadoVisible(reserva({ no_presentado: true }), s)).toBe('no_presentado')
    expect(reservaViva([vieja, nueva], 'v')?.id).toBe('n')
    expect(llamadaDeReserva([vieja, nueva], 'n')).toBe('X')
  })
  it('origen en palabras', () => {
    expect(origenVisible('enlace')).toBe('Cliente')
    expect(origenVisible('personal')).toBe('Personal')
    expect(origenVisible('agente')).toBe('Agente')
  })
  it('recordatorio por WhatsApp: manda lo que contestó el cliente', () => {
    expect(avisoWhatsapp(reserva({}))).toBeNull()
    expect(avisoWhatsapp(reserva({ recordatorio_estado: 'fallo' }))).toBeNull()
    expect(avisoWhatsapp(reserva({ recordatorio_estado: 'enviado' }))?.texto).toBe('Recordatorio enviado, sin respuesta')
    expect(avisoWhatsapp(reserva({ recordatorio_estado: 'enviado', respuesta_cliente: 'voy' }))).toEqual({ texto: 'Confirmó por WhatsApp', tono: 'ok' })
    expect(avisoWhatsapp(reserva({ recordatorio_estado: 'enviado', respuesta_cliente: 'cambiar' }))?.tono).toBe('wait')
    expect(avisoWhatsapp(reserva({ estado: 'cancelada', recordatorio_estado: 'enviado', respuesta_cliente: 'no_voy' }))?.texto).toBe('Canceló por WhatsApp')
    // Reactivada por el restaurante después de cancelar por WhatsApp: no se dice «canceló».
    expect(avisoWhatsapp(reserva({ estado: 'confirmada', recordatorio_estado: 'enviado', respuesta_cliente: 'no_voy' }))).toBeNull()
    // Cancelada por el restaurante tras el recordatorio: no se dice «sin respuesta».
    expect(avisoWhatsapp(reserva({ estado: 'cancelada', recordatorio_estado: 'enviado' }))).toBeNull()
  })
})

describe('textos', () => {
  it('resultado de la llamada', () => {
    expect(resultadoDeLlamada(['recado', 'reserva'])).toBe('Reserva hecha')
    expect(resultadoDeLlamada([])).toBe('Sin reserva')
    expect(duracion(92)).toBe('1 min 32 s')
    expect(duracion(null)).toBe('En curso')
    expect(personas(1)).toBe('1 persona')
  })
  it('aviso de aforo literal', () => {
    expect(avisoDeAforo({ ocupados: 38, aforo: 40, comensales: 6, turno: 'cena' })).toEqual({
      titulo: 'Pasa del aforo',
      lineas: ['Con esta mesa, la cena queda en 44 de 40', 'En la cena ya hay 38 de 40; con estas 6 personas se pasa en 4.', 'Tú conoces tu sala: si te cabe, guárdala igualmente.'],
    })
    expect(avisoDeAforo({ ocupados: 38, aforo: 40, comensales: 6, turno: 'cena', bloqueado: true }).titulo).toBe('Turno bloqueado')
  })
  it('avisos de regla y motivos', () => {
    expect(avisoDeRegla('grupo_grande', { grupo_max: 10 })?.lineas[0]).toBe('Pasa del grupo máximo de 10. Si te cabe, guárdala igualmente.')
    expect(avisoDeRegla('cerrado', {})).toBeNull()
    expect(textoDeMotivo('lo_que_sea')).toBe('No se ha podido guardar. Inténtalo otra vez.')
  })
})

describe('Hoy como tablero', () => {
  const ahora = new Date('2026-12-12T17:00:00Z')
  it('dice cuánto hace que entró una reserva', () => {
    expect(haceCuanto('2026-12-12T16:59:40Z', ahora)).toBe('Ahora')
    expect(haceCuanto('2026-12-12T16:55:00Z', ahora)).toBe('Hace 5 min')
    expect(haceCuanto('2026-12-12T14:00:00Z', ahora)).toBe('Hace 3 h')
    expect(haceCuanto('2026-12-11T12:00:00Z', ahora)).toBe('Ayer')
    expect(haceCuanto('2026-12-09T12:00:00Z', ahora)).toBe('Hace 3 días')
  })
  it('cuenta las reservas vivas que cogió el agente', () => {
    const filas = [
      { reserva: reserva({ origen: 'agente' }), estado: 'confirmada' },
      { reserva: reserva({ origen: 'agente' }), estado: 'cancelada' },
      { reserva: reserva({ origen: 'personal' }), estado: 'confirmada' },
      { reserva: reserva({ origen: 'agente' }), estado: 'sin_confirmar' },
    ]
    expect(delAgente(filas)).toBe(2)
  })
})

describe('Llamadas', () => {
  it('clasifica lo que hizo el agente', () => {
    expect(queHizo(['reserva'])).toBe('reserva')
    expect(queHizo(['sin_confirmar'])).toBe('reserva')
    expect(queHizo(['cambio', 'recado'])).toBe('cambio')
    expect(queHizo(['cancelacion'])).toBe('cancelacion')
    expect(queHizo(['recado'])).toBe('recado')
    expect(queHizo([])).toBe('nada')
  })
  it('enseña el teléfono legible y quién llamó', () => {
    expect(telefonoVisible('+34600000021')).toBe('600 00 00 21')
    expect(telefonoVisible('960322413')).toBe('960 32 24 13')
    expect(telefonoVisible('+447700900123')).toBe('+447700900123')
    expect(telefonoVisible(null)).toBe('Número oculto')
    expect(quienLlamo({ tipo: 'phone_call', desde: '+34600000021', nombre: 'Lucía Martín' })).toBe('Lucía Martín')
    expect(quienLlamo({ tipo: 'web_call', desde: null, nombre: null })).toBe('Prueba desde la web')
  })
  it('lee la conversación y aguanta lo que no entiende', () => {
    const t = conversacion([
      { role: 'agent', content: 'Buenas, le atiende toBook.', words: [{ word: 'Buenas', start: 0.4 }] },
      { role: 'user', content: ' Quería reservar. ', words: [] },
      { role: 'tool_call_invocation', content: 'x' },
      { role: 'user', content: '' },
      null,
    ])
    expect(t).toEqual([
      { quien: 'Agente', texto: 'Buenas, le atiende toBook.', segundo: 0.4 },
      { quien: 'Cliente', texto: 'Quería reservar.', segundo: null },
    ])
    expect(conversacion('nada')).toEqual([])
    expect(minutero(92)).toBe('1:32')
    expect(minutero(5.7)).toBe('0:05')
  })
})

describe('ajustes', () => {
  it('dice los días como se dicen en la sala', () => {
    expect(diasTexto([1, 2, 3, 4, 5])).toBe('L a V')
    expect(diasTexto([6, 7])).toBe('S y D')
    expect(diasTexto([1, 3, 5])).toBe('L, X, V')
    expect(diasTexto([7, 1, 2, 3, 4, 5, 6])).toBe('Todos los días')
  })
  it('avisa de turnos vacíos, al revés o que se pisan', () => {
    expect(problemaDeTurnos([])).toMatch(/al menos un turno/)
    expect(problemaDeTurnos([{ dias: [], desde: '13:00', hasta: '16:00', aforo: 40 }])).toMatch(/ningún día/)
    expect(problemaDeTurnos([{ dias: [1], desde: '16:00', hasta: '13:00', aforo: 40 }])).toMatch(/acaba antes/)
    expect(problemaDeTurnos([{ dias: [1], desde: '13:00', hasta: '16:00', aforo: 0 }])).toMatch(/aforo/)
    expect(
      problemaDeTurnos([
        { dias: [1, 2], desde: '13:00', hasta: '16:00', aforo: 40 },
        { dias: [2], desde: '15:30', hasta: '17:00', aforo: 40 },
      ])
    ).toMatch(/1 y 2 se pisan/)
    expect(
      problemaDeTurnos([
        { dias: [1, 2], desde: '13:00:00', hasta: '16:00:00', aforo: 40 },
        { dias: [1, 2], desde: '20:00', hasta: '23:30', aforo: 40 },
      ])
    ).toBeNull()
  })
  it('manda los turnos limpios y solo lo que cambia', () => {
    expect(turnosParaGuardar([{ dias: [3, 1, 1], desde: '13:00:00', hasta: '16:00:00', aforo: 4 }])).toEqual([{ dias: [1, 3], desde: '13:00', hasta: '16:00', aforo: 4 }])
    expect(cambiosEntre({ a: 1, b: [1] }, { a: 1, b: [1, 2] })).toEqual({ b: [1, 2] })
  })
})
