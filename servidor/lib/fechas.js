// Fechas en hora de Madrid, sin librerías: solo Intl.DateTimeFormat.
//
// Convenciones:
//   - una «fecha» es un texto 'YYYY-MM-DD' de calendario (sin hora ni zona);
//   - una «hora» es un texto 'HH:MM' de reloj de pared en Madrid;
//   - un «instante» es un Date (momento absoluto, UTC por dentro).
// Las cuentas de días se hacen sobre la fecha de calendario (no sobre
// instantes), así el cambio de hora no puede desplazar un día.

export const ZONA = 'Europe/Madrid'

const formateador = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function partesEnMadrid(instante) {
  const p = {}
  for (const { type, value } of formateador.formatToParts(instante)) p[type] = value
  // Algunos motores antiguos escriben la medianoche como «24».
  const hora = p.hour === '24' ? '00' : p.hour
  return {
    anio: Number(p.year),
    mes: Number(p.month),
    dia: Number(p.day),
    hora: Number(hora),
    minuto: Number(p.minute),
    segundo: Number(p.second),
  }
}

const dos = (n) => String(n).padStart(2, '0')

export function formatearFecha(anio, mes, dia) {
  return `${String(anio).padStart(4, '0')}-${dos(mes)}-${dos(dia)}`
}

/** Días que tiene un mes (mes 1..12). */
export function diasDelMes(anio, mes) {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate()
}

/** ¿Es una fecha de calendario real con formato 'YYYY-MM-DD'? */
export function esFechaValida(fecha) {
  if (typeof fecha !== 'string') return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha)
  if (!m) return false
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])]
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasDelMes(anio, mes)
}

/**
 * ¿Es una hora válida (00:00-23:59)? Admite «9:30» y también «14:00:00»,
 * que es como PostgREST devuelve las columnas `time` de Postgres.
 */
export function esHoraValida(hora) {
  if (typeof hora !== 'string') return false
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hora)
  if (!m) return false
  return Number(m[1]) <= 23 && Number(m[2]) <= 59 && (m[3] == null || Number(m[3]) <= 59)
}

/** ¿Es un Date utilizable (no «Invalid Date»)? */
export function esInstanteValido(instante) {
  return instante instanceof Date && Number.isFinite(instante.getTime())
}

/** '9:30' -> '09:30', '14:00:00' -> '14:00' (los segundos se descartan). Supone hora válida. */
export function normalizarHora(hora) {
  const [h, m] = hora.split(':')
  return `${dos(Number(h))}:${m}`
}

/** 'HH:MM' -> minutos desde las 00:00. */
export function horaAMinutos(hora) {
  const [h, m] = hora.split(':').map(Number)
  return h * 60 + m
}

/** minutos desde las 00:00 -> 'HH:MM'. */
export function minutosAHora(min) {
  return `${dos(Math.floor(min / 60))}:${dos(min % 60)}`
}

function partirFecha(fecha) {
  const [a, m, d] = fecha.split('-').map(Number)
  return { anio: a, mes: m, dia: d }
}

/** Suma (o resta) días a una fecha de calendario. */
export function sumarDias(fecha, n) {
  const { anio, mes, dia } = partirFecha(fecha)
  const t = new Date(Date.UTC(anio, mes - 1, dia + n))
  return formatearFecha(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

/** Día de la semana de una fecha de calendario: 1 = lunes … 7 = domingo. */
export function diaSemanaDe(fecha) {
  const { anio, mes, dia } = partirFecha(fecha)
  const d = new Date(Date.UTC(anio, mes - 1, dia)).getUTCDay() // 0 = domingo
  return d === 0 ? 7 : d
}

/** Fecha, hora y día de la semana de un instante, en Madrid. */
export function ahoraEnMadrid(instante = new Date()) {
  // Sin argumento = ahora. null (o cualquier cosa que no sea un Date válido)
  // es un reloj roto: Intl tomaba null como 0 y daba 1-ene-1970 en silencio.
  // Se lanza; quien llama falla cerrado (nunca se confirma con un reloj malo).
  if (!esInstanteValido(instante)) throw new RangeError(`ahoraEnMadrid: instante no válido (${String(instante)})`)
  const p = partesEnMadrid(instante)
  const fecha = formatearFecha(p.anio, p.mes, p.dia)
  return { fecha, hora: `${dos(p.hora)}:${dos(p.minuto)}`, diaSemana: diaSemanaDe(fecha) }
}

/** Desfase de Madrid respecto a UTC en ese instante, en milisegundos (+1 h o +2 h). */
function desfaseMs(instanteMs) {
  const p = partesEnMadrid(new Date(instanteMs))
  const comoUtc = Date.UTC(p.anio, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo)
  return comoUtc - Math.floor(instanteMs / 1000) * 1000
}

/**
 * Instante real de una fecha + hora de reloj de Madrid.
 * Las horas que no existen (salto de marzo, 02:00-02:59) o que se repiten
 * (octubre, 02:00-02:59) dan un instante aproximado (±1 h): ningún
 * restaurante tiene turnos a esas horas.
 */
export function instanteDeMadrid(fecha, hora) {
  const { anio, mes, dia } = partirFecha(fecha)
  const [h, m] = hora.split(':').map(Number)
  const local = Date.UTC(anio, mes - 1, dia, h, m)
  // Dos pasadas: el desfase depende del instante, que depende del desfase.
  const primera = local - desfaseMs(local - 2 * 3600_000)
  const segunda = local - desfaseMs(primera)
  return new Date(segunda)
}

/** Minutos reales (contando el cambio de hora) desde `ahora` hasta fecha+hora de Madrid. */
export function minutosHasta(ahora, fecha, hora) {
  return (instanteDeMadrid(fecha, hora).getTime() - ahora.getTime()) / 60000
}

/** Minutos reales entre dos instantes (b - a). */
export function minutosEntre(a, b) {
  return (b.getTime() - a.getTime()) / 60000
}

// ---------------------------------------------------------------------------
// resolverFecha: lo que dice el cliente -> 'YYYY-MM-DD' en Madrid, o null.
// ---------------------------------------------------------------------------

const DIAS = { lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6, domingo: 7 }
const MESES = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7,
  agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
}

function limpiar(texto) {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // quita tildes (y la virgulilla de la ñ)
    .toLowerCase()
    .replace(/[.,;!?¿¡]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Primera fecha válida >= hoy para ese día y mes, empezando en el año dado. */
function proximaConDiaYMes(dia, mes, hoy) {
  const { anio } = partirFecha(hoy)
  // Hasta 8 años por si es 29 de febrero.
  for (let a = anio; a <= anio + 8; a++) {
    if (dia > diasDelMes(a, mes)) continue
    const f = formatearFecha(a, mes, dia)
    if (f >= hoy) return f
  }
  return null
}

function conAnio(dia, mes, anioTexto, hoy) {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null
  if (anioTexto != null) {
    let anio = Number(anioTexto)
    if (anioTexto.length === 2) anio += 2000
    const f = formatearFecha(anio, mes, dia)
    return esFechaValida(f) ? f : null
  }
  // Sin año: si el día no existe nunca en ese mes (31 de abril, 30 de febrero), null.
  const maximo = mes === 2 ? 29 : diasDelMes(2001, mes)
  if (dia > maximo) return null
  return proximaConDiaYMes(dia, mes, hoy)
}

function turnosDelDia(local, diaSemana) {
  const turnos = Array.isArray(local?.turnos) ? local.turnos : []
  return turnos.filter((t) => t && Array.isArray(t.dias) && t.dias.includes(diaSemana) && typeof t.hasta === 'string' && esHoraValida(t.hasta))
}

/**
 * @param {string} texto lo que dijo el cliente («el sábado», «mañana», «el 24»…)
 * @param {Date} ahora instante actual
 * @param {{local?: object} | null} [opciones] undefined, null o {} valen igual.
 *        Con local: «el sábado» / «este sábado» dicho un sábado cuando ya han
 *        terminado todos los turnos de hoy -> el sábado siguiente.
 *
 * Día de la semana dicho ESE MISMO día (p. ej. un sábado):
 *   - «el sábado que viene», «el próximo sábado», «el sábado próximo», «este próximo sábado»
 *     -> el de la semana siguiente (+7), nunca hoy: quien quiere hoy dice «hoy», «este sábado»
 *     o «el sábado».
 *   - «el sábado», «este sábado» -> hoy (o +7 si opciones.local y ya cerró hoy).
 * Cualquier otro día, todas esas formas dan el más cercano.
 *
 * «El sábado de la semana que viene» (criterio español habitual: la semana va de lunes a
 * domingo) = el sábado de la semana SIGUIENTE a la de hoy, aunque el más cercano caiga en esta:
 * dicho el lunes 7 -> el sábado 19 (no el 12); dicho el sábado 12 -> el 19; dicho el domingo 13
 * -> el 19 (la semana que viene empieza mañana). Distinto de «el sábado que viene», que es el
 * más cercano (el 12 si se dice el lunes 7).
 */
export function resolverFecha(texto, ahora, opciones) {
  // `opciones = {}` en la firma solo cubre undefined: con null, `opciones.local`
  // lanzaba. Se normaliza aquí y la llamada recursiva pasa el mismo objeto.
  const opc = opciones ?? {}
  if (typeof texto !== 'string' || !esInstanteValido(ahora)) return null
  // «para el sábado», «para mañana»: el «para» no cambia la fecha.
  const t = limpiar(texto).replace(/^para /, '')
  if (!t) return null

  const { fecha: hoy, hora: horaAhora, diaSemana: dowHoy } = ahoraEnMadrid(ahora)
  let m

  // ISO
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) return esFechaValida(t) ? t : null

  // Relativas
  if (t === 'hoy') return hoy
  if (t === 'manana') return sumarDias(hoy, 1)
  if (t === 'pasado manana') return sumarDias(hoy, 2)

  // «el sábado de la semana que viene»: el de la semana (lunes-domingo) siguiente a la de hoy.
  m = /^(?:el )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo) de la (?:semana que viene|semana proxima|proxima semana)$/.exec(t)
  if (m) return sumarDias(hoy, 8 - dowHoy + (DIAS[m[1]] - 1))

  // Día de la semana: «el sábado», «este sábado», «el próximo martes», «este próximo martes»,
  // «el martes próximo», «el martes que viene»
  m = /^(?:el )?(este |este proximo |proximo )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)( que viene| proximo)?$/.exec(t)
  if (m) {
    const objetivo = DIAS[m[2]]
    const delta = (objetivo - dowHoy + 7) % 7
    // «que viene» / «próximo» mandan: «este sábado que viene» dicho un sábado = el de la semana siguiente.
    const siguiente = m[1] === 'proximo ' || m[1] === 'este proximo ' || m[3] != null
    if (delta === 0) {
      if (siguiente) return sumarDias(hoy, 7)
      const turnosHoy = turnosDelDia(opc.local, dowHoy)
      const todosAcabados = turnosHoy.length > 0 && turnosHoy.every((tu) => normalizarHora(tu.hasta) <= horaAhora)
      return todosAcabados ? sumarDias(hoy, 7) : hoy
    }
    return sumarDias(hoy, delta)
  }

  // «el sábado 19», «el sábado 19 de diciembre», «sábado día 19»: se resuelve
  // la fecha y, si no cae en ese día de la semana, null (el cliente se ha
  // liado y el agente debe preguntar, no elegir por él).
  m = /^(?:el )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo) ((?:dia )?\d.*)$/.exec(t)
  if (m) {
    const fecha = resolverFecha(m[2], ahora, opc)
    return fecha != null && diaSemanaDe(fecha) === DIAS[m[1]] ? fecha : null
  }

  // «el 24 de diciembre», «24 de diciembre de 2027», «24 diciembre», «24 diciembre 2027»
  m = /^(?:el )?(?:dia )?(\d{1,2})(?: de)? ([a-z]+)(?:(?: de)? (\d{4}))?$/.exec(t)
  if (m) {
    const mes = MESES[m[2]]
    if (!mes) return null
    return conAnio(Number(m[1]), mes, m[3] ?? null, hoy)
  }

  // «24/12», «24-12», «5/1/2027»
  m = /^(?:el )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/.exec(t)
  if (m) return conAnio(Number(m[1]), Number(m[2]), m[3] ?? null, hoy)

  // «el 24»: este mes si no ha pasado; si no, el mes siguiente (o null si no tiene ese día)
  m = /^(?:el )?(?:dia )?(\d{1,2})$/.exec(t)
  if (m) {
    const dia = Number(m[1])
    if (dia < 1 || dia > 31) return null
    const { anio, mes } = partirFecha(hoy)
    if (dia <= diasDelMes(anio, mes)) {
      const f = formatearFecha(anio, mes, dia)
      if (f >= hoy) return f
    }
    const [a2, m2] = mes === 12 ? [anio + 1, 1] : [anio, mes + 1]
    return dia <= diasDelMes(a2, m2) ? formatearFecha(a2, m2, dia) : null
  }

  return null
}
