// ¿Cabe esta reserva según las reglas del local? Lógica pura, sin red ni base.
//
// local = {
//   turnos: [{ dias: [1..7], desde: 'HH:MM', hasta: 'HH:MM', aforo: n }],  // 1 = lunes … 7 = domingo
//   dias_cerrados: ['YYYY-MM-DD', ...] | null,
//   grupo_max: n | null,
//   antelacion_min_minutos: n | null,
// }
// Un turno cubre [desde, hasta): la hora de fin ya no admite reservas.
// Turnos que cruzan la medianoche (p. ej. 21:00-01:00) NO están soportados en fase 0.

import {
  esFechaValida,
  esHoraValida,
  esInstanteValido,
  normalizarHora,
  horaAMinutos,
  minutosAHora,
  diaSemanaDe,
  minutosHasta,
  sumarDias,
} from './fechas.js'

export const PASO_MINUTOS = 30 // también lo usa ficha.js: la última hora que se dice de un turno es `hasta` menos el paso
const DIAS_ADELANTE = 7

function comensalesValidos(c) {
  const n = typeof c === 'string' && c.trim() !== '' ? Number(c) : c
  return Number.isInteger(n) && n > 0 ? n : null
}

// Lo que viene de la base o del sistema (no del cliente): si no es un número
// sano, no se adivina; se falla cerrado con motivo 'error'.
const esEnteroNoNegativo = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0
const esEnteroPositivo = (n) => typeof n === 'number' && Number.isInteger(n) && n > 0

function turnosDelDia(local, fecha) {
  const dow = diaSemanaDe(fecha)
  const turnos = Array.isArray(local?.turnos) ? local.turnos : []
  return turnos.filter((t) => t && Array.isArray(t.dias) && t.dias.includes(dow))
}

function estaCerrado(local, fecha) {
  const cerrados = Array.isArray(local?.dias_cerrados) ? local.dias_cerrados : []
  return cerrados.includes(fecha) || turnosDelDia(local, fecha).length === 0
}

function turnoDeHora(local, fecha, hora) {
  return turnosDelDia(local, fecha).find((t) => hora >= normalizarHora(t.desde) && hora < normalizarHora(t.hasta))
}

const soloTurno = (t) => ({ desde: t.desde, hasta: t.hasta, aforo: t.aforo })

/**
 * ¿Está bloqueado ese turno ese día? (tobook_bloqueos: el personal cierra un turno al agente).
 * Un bloqueo { fecha, desde, hasta } cierra el turno de ese día con el que se solapa; las horas
 * pueden venir como 'HH:MM' o 'HH:MM:SS' (columna `time` vía PostgREST).
 * -> true | false | null (lista ilegible, o un bloqueo de ese día sin fecha u horas válidas:
 *    no se sabe; quien llama falla cerrado con motivo 'error').
 */
function turnoBloqueado(bloqueos, fecha, turno) {
  if (!Array.isArray(bloqueos)) return null
  const tDesde = normalizarHora(turno.desde)
  const tHasta = normalizarHora(turno.hasta)
  for (const b of bloqueos) {
    if (!b || typeof b !== 'object' || !esFechaValida(b.fecha)) return null
    if (b.fecha !== fecha) continue
    if (!esHoraValida(b.desde) || !esHoraValida(b.hasta)) return null
    const bDesde = normalizarHora(b.desde)
    const bHasta = normalizarHora(b.hasta)
    if (bDesde >= bHasta) return null
    if (bDesde < tHasta && bHasta > tDesde) return true
  }
  return false
}

/**
 * @param {object} local reglas del local
 * @param {number} ocupadosEnTurno comensales ya confirmados en el turno de esa hora
 *        (entero >= 0; cualquier otra cosa —undefined por una consulta fallida,
 *        NaN, texto, negativo— se trata como «no sé la ocupación»: motivo 'error')
 * @param {{fecha: string, hora: string, comensales: number}} pedido
 * @param {Date} ahora
 * @param {{fecha, desde, hasta}[]} [bloqueos] turnos bloqueados (tobook_bloqueos). Si el turno del
 *        pedido lo está ese día: sin_aforo con bloqueado:true (a propósito: el agente ya sabe decir
 *        «está completo» y ofrecer otra hora). Se mira después de grupo_grande y poca_antelacion,
 *        justo antes del aforo. Una lista ilegible es 'error'.
 * @returns {{cabe: boolean, turno?: {desde, hasta, aforo}, motivo?: string, bloqueado?: true}}
 *   motivo: 'error'|'datos_invalidos'|'pasado'|'cerrado'|'fuera_de_horario'|'grupo_grande'|'poca_antelacion'|'sin_aforo'
 *   'error' = fallo del sistema (reloj no válido, ocupación ilegible, turno sin
 *   aforo válido): nunca se dice que cabe; la ruta responde ok:false 'error'.
 */
export function comprobarHueco(local, ocupadosEnTurno, pedido, ahora, bloqueos = []) {
  if (!esInstanteValido(ahora)) return { cabe: false, motivo: 'error' }
  const { fecha, hora: horaTexto, comensales: comensalesTexto } = pedido ?? {}
  const comensales = comensalesValidos(comensalesTexto)
  if (!esFechaValida(fecha) || !esHoraValida(horaTexto) || comensales == null) {
    return { cabe: false, motivo: 'datos_invalidos' }
  }
  const hora = normalizarHora(horaTexto)

  const minutos = minutosHasta(ahora, fecha, hora)
  if (minutos < 0) return { cabe: false, motivo: 'pasado' }

  if (estaCerrado(local, fecha)) return { cabe: false, motivo: 'cerrado' }

  const turno = turnoDeHora(local, fecha, hora)
  if (!turno) return { cabe: false, motivo: 'fuera_de_horario' }

  const grupoMax = local?.grupo_max
  if (grupoMax != null && comensales > grupoMax) {
    return { cabe: false, turno: soloTurno(turno), motivo: 'grupo_grande' }
  }

  const antelacion = local?.antelacion_min_minutos ?? 0
  if (minutos < antelacion) return { cabe: false, turno: soloTurno(turno), motivo: 'poca_antelacion' }

  const bloqueado = turnoBloqueado(bloqueos, fecha, turno)
  if (bloqueado === null) return { cabe: false, turno: soloTurno(turno), motivo: 'error' }
  if (bloqueado) return { cabe: false, motivo: 'sin_aforo', bloqueado: true, turno: soloTurno(turno) }

  if (!esEnteroPositivo(turno.aforo) || !esEnteroNoNegativo(ocupadosEnTurno)) {
    return { cabe: false, turno: soloTurno(turno), motivo: 'error' }
  }
  if (ocupadosEnTurno + comensales > turno.aforo) {
    return { cabe: false, turno: soloTurno(turno), motivo: 'sin_aforo' }
  }

  return { cabe: true, turno: soloTurno(turno) }
}

/**
 * Comensales confirmados en el turno `turno` del día `fecha`.
 * Acepta la hora como 'HH:MM' o 'HH:MM:SS' (columna `time` vía PostgREST).
 * Una reserva de ese día con hora o comensales ilegibles NO se ignora: lanza,
 * porque contarla como 0 haría parecer libre un turno lleno. Quien llama
 * (la ruta) lo captura y responde ok:false 'error'.
 */
export function ocupadosEnTurno(reservasConfirmadas, fecha, turno) {
  const desde = normalizarHora(turno.desde)
  const hasta = normalizarHora(turno.hasta)
  let total = 0
  for (const r of reservasConfirmadas ?? []) {
    if (r?.fecha !== fecha) continue
    const comensales = typeof r.comensales === 'string' && r.comensales.trim() !== '' ? Number(r.comensales) : r.comensales
    if (!esHoraValida(r.hora) || !esEnteroPositivo(comensales)) {
      throw new Error(`reserva ilegible al contar ocupación: ${JSON.stringify({ fecha: r.fecha, hora: r.hora, comensales: r.comensales })}`)
    }
    const h = normalizarHora(r.hora)
    if (h >= desde && h < hasta) total += comensales
  }
  return total
}

function huecosDelDia(local, reservasConfirmadas, fecha, comensales, ahora, bloqueos) {
  const huecos = []
  for (const turno of turnosDelDia(local, fecha)) {
    const ocupados = ocupadosEnTurno(reservasConfirmadas, fecha, turno)
    const fin = horaAMinutos(normalizarHora(turno.hasta))
    for (let m = horaAMinutos(normalizarHora(turno.desde)); m < fin; m += PASO_MINUTOS) {
      const hora = minutosAHora(m)
      if (comprobarHueco(local, ocupados, { fecha, hora, comensales }, ahora, bloqueos).cabe) huecos.push(hora)
    }
  }
  return huecos
}

/**
 * Hasta `max` huecos que sí cumplen todas las reglas, cada 30 min dentro de los turnos.
 * Primero el mismo día, ordenados por cercanía a la hora pedida (a igual distancia,
 * la más temprana). Si ese día no hay ninguno, el siguiente día con hueco, hasta 7
 * días después de la fecha pedida. Nunca mezcla días.
 *
 * Nunca ofrece un turno bloqueado (`bloqueos`, como en comprobarHueco).
 *
 * @returns {{fecha: string, hora: string}[]} siempre con la fecha, para que el agente
 *          diga el día cuando no es el que pidió el cliente.
 */
export function calcularAlternativas(local, reservasConfirmadas, pedido, ahora, max, bloqueos = []) {
  // `max = 2` en la firma solo cubría undefined: con null salía `null <= 0` y
  // devolvía [] sin decirlo. undefined y null = «sin decir» = 2.
  const limite = max ?? 2
  const { fecha, hora: horaTexto } = pedido ?? {}
  const comensales = comensalesValidos(pedido?.comensales)
  if (!esFechaValida(fecha) || comensales == null || !(limite > 0)) return []
  if (local?.grupo_max != null && comensales > local.grupo_max) return []

  const referencia = esHoraValida(horaTexto) ? horaAMinutos(normalizarHora(horaTexto)) : null

  for (let d = 0; d <= DIAS_ADELANTE; d++) {
    const dia = sumarDias(fecha, d)
    if (estaCerrado(local, dia)) continue
    const huecos = huecosDelDia(local, reservasConfirmadas, dia, comensales, ahora, bloqueos)
    if (huecos.length === 0) continue
    if (referencia != null) {
      huecos.sort((a, b) => {
        const da = Math.abs(horaAMinutos(a) - referencia)
        const db = Math.abs(horaAMinutos(b) - referencia)
        return da - db || horaAMinutos(a) - horaAMinutos(b)
      })
    }
    return huecos.slice(0, limite).map((hora) => ({ fecha: dia, hora }))
  }
  return []
}
