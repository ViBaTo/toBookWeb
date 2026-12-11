// La ficha que oye el agente: lo que se mete en los huecos del guion único ({{nombre_hablado}},
// {{horario_hablado}}, {{extras}}…) a partir de la fila de `tobook_locales`. Lógica pura, sin red ni base.
//
// Reglas (diseño 4.1, 4.8 y 4.11):
// - El horario hablado se genera de los turnos; nunca se escribe a mano.
// - Los extras salen de una lista cerrada más un «cómo llegar» corto: nada de carta, precios ni alérgenos.
// - Todo lo que sale son cadenas sin llaves: una «{» o «}» en un hueco se leería en voz alta.
// - Un local en impago, de baja o desactivado no reserva: solo recados. Sin local: «el restaurante».
// - El saludo va entero en `saludo`, con «de el» ya contraído en «del» (Retell no lo pasa por el modelo).

import { horaHablada } from './comun.js'
import { PASO_MINUTOS } from './aforo.js'
import { esHoraValida, normalizarHora, horaAMinutos, minutosAHora } from './fechas.js'

// El `begin_message` del LLM. Retell lo dice tal cual, sin pasar por el modelo, así que el texto
// llega entero y ya contraído en la variable `saludo` de la ficha (ver saludoPara).
export const SALUDO = '{{saludo}}'

/**
 * Saludo único (diseño 4.8): dice que es un asistente virtual (Reglamento europeo de IA, art. 50.1).
 * Sin aviso de grabación (decisión de Vicente, 10-dic). «de» + artículo «el» se contrae: «de el Pato Mareao» -> «del Pato Mareao»,
 * «de El Pato» -> «del Pato», «de el restaurante» -> «del restaurante». Sin llaves.
 */
export function saludoPara(nombreHablado) {
  const nombre = limpio(nombreHablado, 200) || 'el restaurante'
  const m = /^el\s+(\S.*)$/i.exec(nombre)
  const tras = m ? `del ${m[1]}` : `de ${nombre}`
  return `Buenas, le atiende el asistente virtual ${tras}. ¿En qué le ayudo?`
}

const DIAS = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const DIAS_PLURAL = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos']
const SIGUIENTE = (d) => (d % 7) + 1
const ANTERIOR = (d) => ((d + 5) % 7) + 1

// Un turno que empieza antes de las 17:00 es «comer»; si no, «cenar».
const LIMITE_CENAR = 17 * 60

/** Quita llaves y espacios de sobra; lo que no es texto -> ''. */
function limpio(v, max = 500) {
  if (typeof v !== 'string' && typeof v !== 'number') return ''
  return String(v).replace(/[{}]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
}

const unir = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`)
const mayuscula = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t)

/**
 * Tramos de días seguidos de un conjunto (1 = lunes … 7 = domingo), dando la vuelta a la semana:
 * {7,1,2,3,4} es un solo tramo «de domingo a jueves». Ordenados por el día en que empiezan.
 */
function tramos(dias) {
  const s = new Set(dias)
  if (s.size === 7) return [[1, 2, 3, 4, 5, 6, 7]]
  const res = []
  for (const d of [...s].sort((a, b) => a - b)) {
    if (s.has(ANTERIOR(d))) continue
    const t = [d]
    for (let x = SIGUIENTE(d); s.has(x); x = SIGUIENTE(x)) t.push(x)
    res.push(t)
  }
  return res
}

/**
 * Días en que se abre, como se dicen: «todos los días», «de martes a domingo», «viernes y sábado»,
 * «lunes, miércoles y viernes», «de lunes a miércoles y viernes».
 */
function diasAbiertos(dias) {
  if (new Set(dias).size === 7) return 'todos los días'
  const ts = tramos(dias)
  if (ts.length === 1 && ts[0].length === 2) return `${DIAS[ts[0][0]]} y ${DIAS[ts[0][1]]}`
  return unir(ts.flatMap((t) => (t.length >= 3 ? [`de ${DIAS[t[0]]} a ${DIAS[t[t.length - 1]]}`] : t.map((d) => DIAS[d]))))
}

/** Días cerrados: «Los lunes cerramos.», «De domingo a jueves cerramos.», «Los sábados y los domingos cerramos.» */
function diasCerrados(dias) {
  if (dias.length === 0) return ''
  const partes = tramos(dias).flatMap((t) =>
    t.length >= 3 ? [`de ${DIAS[t[0]]} a ${DIAS[t[t.length - 1]]}`] : t.map((d) => `los ${DIAS_PLURAL[d]}`),
  )
  return `${mayuscula(unir(partes))} cerramos.`
}

// 'la una de la tarde' -> { hora: 'la una', franja: 'de la tarde' }
function partirHora(hh) {
  const m = /^(.*) (de la \S+|del mediodía)$/.exec(hh)
  return m ? { hora: m[1], franja: m[2] } : { hora: hh, franja: '' }
}

/** «desde la una hasta las tres y media de la tarde» (la franja una sola vez si es la misma). */
function desdeHasta(desde, ultima) {
  const a = partirHora(horaHablada(desde))
  const b = partirHora(horaHablada(ultima))
  const inicio = a.franja === b.franja ? a.hora : `${a.hora} ${a.franja}`
  return `desde ${inicio} hasta ${b.hora} ${b.franja}`.trim()
}

/**
 * Un turno legible: días 1..7 (sin repetir) y horas válidas con `hasta` > `desde`. La última hora que se
 * puede reservar es `hasta` menos PASO_MINUTOS (nunca antes de `desde`). Lo ilegible -> null (no se dice).
 * Los turnos que cruzan la medianoche no están soportados (como en aforo.js): se ignoran.
 */
function turnoLegible(t) {
  if (!t || !Array.isArray(t.dias)) return null
  const dias = [...new Set(t.dias.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b)
  if (dias.length === 0) return null
  if (typeof t.desde !== 'string' || typeof t.hasta !== 'string') return null
  if (!esHoraValida(t.desde.trim()) || !esHoraValida(t.hasta.trim())) return null
  const desde = horaAMinutos(normalizarHora(t.desde.trim()))
  const hasta = horaAMinutos(normalizarHora(t.hasta.trim()))
  if (hasta <= desde) return null
  const ultima = Math.max(desde, hasta - PASO_MINUTOS)
  return { dias, desde, ultima, comida: desde < LIMITE_CENAR ? 'comer' : 'cenar' }
}

/**
 * Horario como lo dice el agente, a partir de los turnos del local. Primero los de comer y luego
 * los de cenar; al final, los días que no hay ningún turno. Sin turnos legibles -> ''.
 */
export function horarioHablado(turnos) {
  const legibles = (Array.isArray(turnos) ? turnos : [])
    .map(turnoLegible)
    .filter(Boolean)
    .sort((a, b) => (a.comida === b.comida ? a.desde - b.desde || a.dias[0] - b.dias[0] : a.comida === 'comer' ? -1 : 1))
  if (legibles.length === 0) return ''

  const frases = legibles.map((t, i) => {
    const horas = desdeHasta(minutosAHora(t.desde), minutosAHora(t.ultima))
    const dias = diasAbiertos(t.dias)
    return i === 0 ? `Para ${t.comida} se puede reservar ${dias}, ${horas}.` : `Para ${t.comida}, ${dias}, ${horas}.`
  })

  const abiertos = new Set(legibles.flatMap((t) => t.dias))
  const cerrados = [1, 2, 3, 4, 5, 6, 7].filter((d) => !abiertos.has(d))
  const cierre = diasCerrados(cerrados)
  return cierre ? `${frases.join(' ')} ${cierre}` : frases.join(' ')
}

// Lista cerrada de extras (diseño 4.11.6), en el orden en que se dicen.
const FRASES_EXTRA = {
  terraza: 'Tenemos terraza, pero no se puede garantizar mesa fuera.',
  tronas: 'Hay tronas.',
  accesible: 'El local es accesible.',
  wifi: 'Hay wifi gratis.',
}
const FORMAS_PAGO = [
  ['tarjeta', 'con tarjeta'],
  ['efectivo', 'en efectivo'],
  ['bizum', 'con Bizum'],
]

/**
 * Lo que el agente puede contar del local además de la dirección y el horario. Valores fuera de la
 * lista cerrada se ignoran. Las formas de pago van en una sola frase («Se puede pagar con tarjeta y
 * con Bizum.»). `como_llegar` (máximo 300 caracteres) va al final, sin llaves y con punto final.
 */
export function extrasHablados(extras_lista, como_llegar) {
  const lista = new Set(Array.isArray(extras_lista) ? extras_lista.filter((x) => typeof x === 'string') : [])
  const frases = []
  for (const clave of ['terraza', 'tronas', 'accesible', 'wifi']) if (lista.has(clave)) frases.push(FRASES_EXTRA[clave])
  const pagos = FORMAS_PAGO.filter(([clave]) => lista.has(clave)).map(([, dicho]) => dicho)
  if (pagos.length) frases.push(`Se puede pagar ${unir(pagos)}.`)
  if (lista.has('aparcamiento')) frases.push('Hay aparcamiento cerca.')
  const llegar = limpio(como_llegar, 300)
  if (llegar) frases.push(/[.!?]$/.test(llegar) ? llegar : `${llegar}.`)
  return frases.join(' ')
}

/**
 * Qué puede hacer el agente con este local:
 * - 'sin_local': número sin local (o local no encontrado): disculpa corta y cuelga.
 * - 'solo_recados': local desactivado (`activo` falso), en impago o de baja: no reserva, toma recados y lo dice.
 * - 'normal': el resto (también «pendiente_desvio» y «pendiente_numero»).
 */
export function modoDe(local) {
  if (local == null) return 'sin_local'
  if (local.activo === false) return 'solo_recados'
  if (local.estado === 'impago' || local.estado === 'baja') return 'solo_recados'
  return 'normal'
}

/**
 * Variables dinámicas para el agente. Todo cadenas, sin llaves. `nombre_hablado` nunca queda vacío:
 * si no hay nombre como se pronuncia, el nombre escrito; si tampoco, «el restaurante».
 */
export function fichaDeLocal(local) {
  if (local == null) {
    return {
      local_id: '',
      nombre_local: '',
      nombre_hablado: 'el restaurante',
      direccion: '',
      horario_hablado: '',
      extras: '',
      modo: 'sin_local',
      saludo: saludoPara('el restaurante'),
    }
  }
  return fichaConLocal(local)
}

/**
 * Ficha cuando NO SE SABE de qué local es la llamada (la base falló o tardó en el aviso de llamada
 * entrante), que no es lo mismo que «el número no es de ningún local» (fichaDeLocal(null)). Modo
 * 'normal' y sin datos («el restaurante», sin horario ni extras): el agente atiende y las funciones
 * vuelven a buscar el local por el número marcado (localDeLlamada); si tampoco pueden, nunca
 * confirman. Con 'sin_local' el agente diría «este número no está en servicio» y colgaría a un
 * cliente de un restaurante que sí existe. Sirve también de valores por defecto del LLM en Retell
 * (cuando el aviso de llamada entrante ni siquiera contesta y Retell conecta la llamada igual).
 */
export function fichaSinDatos() {
  return { ...fichaDeLocal(null), modo: 'normal' }
}

function fichaConLocal(local) {
  const nombre_local = limpio(local.nombre, 200)
  const nombre_hablado = limpio(local.nombre_hablado, 200) || nombre_local || 'el restaurante'
  return {
    local_id: limpio(local.id, 100),
    nombre_local,
    nombre_hablado,
    direccion: limpio(local.direccion, 300),
    horario_hablado: horarioHablado(local.turnos),
    extras: extrasHablados(local.extras_lista, local.como_llegar),
    modo: modoDe(local),
    saludo: saludoPara(nombre_hablado),
  }
}
