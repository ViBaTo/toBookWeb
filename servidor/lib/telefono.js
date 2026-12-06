// Teléfono del cliente: siempre se guarda y se compara normalizado.
//
// CONTRATO COMPARTIDO con supabase/tobook_fase0.sql (tobook_normalizar_telefono; su bloque de
// autocomprobación y tests/cierre.test.js atan las dos reglas a la MISMA lista de casos):
//   1) se quedan solo las cifras y el '+' (s); las cifras solas son d;
//   2) es internacional si s empieza por '+' o d empieza por '00' (y entonces se quita ese '00');
//   3) internacional y empieza por '34' -> se quita el 34 (español: lo que queda);
//      internacional y otro país -> '+' + cifras (E.164: '+44…', '+687…');
//   4) sin prefijo: '34' + 9 cifras -> las 9; el resto, las cifras tal cual;
//   5) sin cifras -> null.
// Así un extranjero SIEMPRE lleva '+' y un español nunca: '+687 75 12 34' (Nueva Caledonia) da
// '+687751234' y nunca puede coincidir con el móvil español 687 75 12 34 ('687751234'). Antes
// los dos daban '687751234' y quien llamaba desde +687… veía y tocaba las reservas del otro.
// '+44 20…' y '0044 20…' y el from_number de Retell dan lo mismo: cancelar desde ese número
// encuentra la reserva. Si cambia aquí, cambia allí a la vez.

/** '+34 600 11 22 33' -> '600112233'; '0044 20 7946 0958' -> '+442079460958'; '' -> null. */
export function normalizarTelefono(texto) {
  if (texto === null || texto === undefined) return null
  const s = String(texto).replace(/[^0-9+]/g, '')
  const digitos = s.replace(/[^0-9]/g, '')
  // Ningún número español empieza por 0: un '00' delante es siempre el prefijo internacional.
  const internacional = s.startsWith('+') || digitos.startsWith('00')
  const d = digitos.startsWith('00') ? digitos.slice(2) : digitos
  if (d === '') return null
  if (internacional) {
    if (d.startsWith('34')) return d.slice(2) === '' ? null : d.slice(2)
    return '+' + d
  }
  if (d.startsWith('34') && d.length === 11) return d.slice(2)
  return d
}

/**
 * ¿Sirve para guardar? (normalizado)
 * - Español: 9 cifras que empiezan por 6, 7, 8 o 9.
 * - Extranjero: '+' y de 6 a 15 cifras (E.164; el rango que acepta la base), sin empezar por 0.
 *   Solo puede salir de un número dictado con '+' o '00' (o del from_number de Retell).
 * Sin prefijo y sin 9 cifras ('611 22 33 4', '44 20 7946 0958') -> false: el agente lo vuelve a
 * pedir. Si no, se guardaría un teléfono imposible y el restaurante no podría devolver la llamada.
 * Un '+34' que no deja 9 cifras se queda sin '+' (paso 3) y no vale: es un español mal oído.
 */
export function esTelefonoValido(normalizado) {
  if (typeof normalizado !== 'string') return false
  if (/^[6-9][0-9]{8}$/.test(normalizado)) return true
  return /^\+[1-9][0-9]{5,14}$/.test(normalizado)
}

/**
 * Números que NO identifican a una persona: los que pone la red (Twilio, por debajo de Retell)
 * como From cuando quien llama oculta su número. Se escriben como palabras en el teclado:
 *   +266696687 ANONYMOUS · +7378742833 RESTRICTED · +86282452253 UNAVAILABLE ·
 *   +8686824825 (otro «no disponible») · +2562533 BLOCKED · +8656696 UNKNOWN
 * Todos los que llaman con número oculto comparten el mismo, así que NUNCA valen como teléfono:
 * ni de confianza (cancelar/cambiar verían las reservas de otro) ni para guardar en una reserva
 * (el restaurante no podría devolver la llamada). Ya normalizados (solo dígitos).
 */
export const NUMEROS_OCULTOS = Object.freeze(['266696687', '7378742833', '86282452253', '8686824825', '2562533', '8656696'])

/** ¿Es uno de los pseudo-números de «número oculto»? (acepta el texto tal cual o ya normalizado) */
export function esNumeroOculto(texto) {
  return esOcultoNormalizado(normalizarTelefono(texto))
}
// Se compara solo por las cifras: '+266696687', '00266696687' y '266696687' son el mismo.
const esOcultoNormalizado = (t) => t !== null && NUMEROS_OCULTOS.includes(t.replace('+', ''))

/**
 * Lo que dice el cliente (o el from_number) -> { telefono: normalizado|null, valido }.
 * Pseudo-número de «número oculto» -> { telefono: null, valido: false, oculto: true } (no es de nadie).
 */
export function leerTelefono(texto) {
  const telefono = normalizarTelefono(texto)
  if (esOcultoNormalizado(telefono)) return { telefono: null, valido: false, oculto: true }
  return { telefono, valido: esTelefonoValido(telefono) }
}

/** Para registros: nunca el teléfono completo. '600112233' -> '***233'. */
export function telefonoOculto(normalizado) {
  if (typeof normalizado !== 'string' || normalizado.length < 3) return '***'
  return '***' + normalizado.slice(-3)
}

/**
 * Teléfono para un AVISO de emergencia (sin_confirmar, «no se pudo cancelar», recado):
 * el restaurante tiene que poder devolver la llamada. Orden: el dictado si es válido; si no,
 * el número desde el que llama (from_number de Retell) si es válido; si ninguno lo es,
 * lo dictado tal cual con valido:false (quien llama no debe dar el aviso por útil). Un
 * pseudo-número de «número oculto» nunca sale como teléfono (leerTelefono lo deja en null).
 * -> { telefono, valido, deLaLlamada }
 */
export function telefonoParaAviso(dictado, fromNumber) {
  const d = typeof dictado === 'string' && dictado.trim() !== '' ? leerTelefono(dictado) : null
  if (d?.valido) return { telefono: d.telefono, valido: true, deLaLlamada: false }
  const f = typeof fromNumber === 'string' && fromNumber.trim() !== '' ? leerTelefono(fromNumber) : null
  if (f?.valido) return { telefono: f.telefono, valido: true, deLaLlamada: true }
  return { telefono: d?.telefono ?? f?.telefono ?? null, valido: false, deLaLlamada: false }
}
