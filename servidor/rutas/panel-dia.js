// Rutas del día a día del panel (pieza 3, tarea 3). Misma puerta, mismo orden y mismas respuestas
// de entrada que rutas/panel.js (abrirPanel): sesión (401; 503 si Auth no contesta) -> JSON y
// local_id (400) -> el local es suyo (403, SIN tocar la base) -> el local (404; 503) -> la operación.
// Errores de forma con 4xx y `error`; de negocio con 200 y `motivo`. Si algo falla o tarda: nunca
// ok:true. El registro de fallos (registrarFallo) no lleva nombres ni teléfonos.
//
//   POST /panel/reserva-datos      { local_id, reserva_id, nombre?, telefono?, notas? }
//        sustituye (no añade) nombre, teléfono y nota de una reserva no cancelada, aunque su hora
//        haya pasado. Clave ausente = no se toca; telefono '' o null = quitarlo (solo en las del
//        personal); notas '' o null = borrarla.
//        -> { ok:true } | falta_nombre | telefono_no_valido | telefono_obligatorio | no_encontrada
//           | cambiada | datos_invalidos (nada que cambiar) | error
//   POST /panel/reactivar          { local_id, reserva_id, forzar? }
//        deshace una cancelación con las reglas de reservar (forzar salta sin_aforo, grupo_grande y
//        poca_antelacion; nunca cerrado, fuera_de_horario ni pasado). La reserva vuelve con su id.
//        Deshacer es igual de fácil que cancelar: si su hora ya pasó pero su turno no ha terminado
//        (como bloquear-turno), se reactiva igual y sin mirar la antelación; `pasado` solo cuando el
//        turno ya acabó.
//        -> { ok:true, reserva_id } | sin_aforo (ocupados, aforo, bloqueado?) | pasado | cerrado
//           | fuera_de_horario | grupo_grande | poca_antelacion | cambiada | no_encontrada | error
//   POST /panel/pendiente-atendido { local_id, pendiente_id, valor } -> { ok:true } | no_encontrada | error
//   POST /panel/contacto-nota      { local_id, telefono, nota }  (nota '' o null = se borra)
//        -> { ok:true } | telefono_no_valido | datos_invalidos (más de 500, o sin el campo nota:
//           nunca se borra una nota por una petición a la que le falta) | error
//   POST /panel/bloquear-turno     { local_id, fecha, desde, valor }  (desde = inicio de un turno de ese día)
//        -> { ok:true, reservas_en_turno } | pasado (el turno ya terminó) | datos_invalidos | error
//        Bloquear es que el agente no dé más mesas en ese turno; lo que ya hay se queda.

import { comprobarHueco, ocupadosEnTurno } from '../lib/aforo.js'
import { esFechaValida, diaSemanaDe, normalizarHora, minutosHasta, instanteDeMadrid } from '../lib/fechas.js'
import { leerTelefono } from '../lib/telefono.js'
import { respuesta, registrarFallo, reglasLegibles, horaPedida, textoPlano, leerBloqueos } from '../lib/comun.js'
import { abrirPanel, porReserva } from './panel.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_NOTA_CONTACTO = 500
const SE_PUEDE_FORZAR = new Set(['sin_aforo', 'grupo_grande', 'poca_antelacion'])
const esEnteroPositivo = (n) => Number.isInteger(n) && n > 0
const no = (motivo, extra = {}) => respuesta(200, { ok: false, motivo, ...extra })

// Solo un error de PostgREST CON código asegura que la base deshizo la escritura (ver panel.js).
const seguroQueNoSeGuardo = (e) => e?.name === 'ErrorBase' && typeof e.codigo === 'string' && /^http_\d{3}_[A-Za-z0-9]+$/.test(e.codigo)

// ─── /panel/reserva-datos ────────────────────────────────────────────────────────────

export function panelReservaDatos(peticion) {
  return porReserva('/panel/reserva-datos', peticion, async (local, reserva_id, cuerpo) => {
    const cambios = {}
    if (Object.hasOwn(cuerpo, 'nombre')) {
      const nombre = textoPlano(cuerpo.nombre, 120)
      if (!nombre) return { fin: no('falta_nombre') }
      cambios.nombre = nombre
    }
    if (Object.hasOwn(cuerpo, 'telefono')) {
      const dicho = textoPlano(cuerpo.telefono, 40)
      if (!dicho) cambios.telefono = null
      else {
        const t = leerTelefono(dicho)
        if (!t.valido) return { fin: no('telefono_no_valido') }
        cambios.telefono = t.telefono
      }
    }
    if (Object.hasOwn(cuerpo, 'notas')) cambios.notas = textoPlano(cuerpo.notas)
    if (Object.keys(cambios).length === 0) return { fin: no('datos_invalidos') }

    const r = await peticion.deps.db.datosReserva(local.id, reserva_id, cambios)
    if (r?.ok === false && r.motivo === 'telefono_obligatorio') return { fin: no('telefono_obligatorio') }
    return r
  })
}

// ─── /panel/reactivar ────────────────────────────────────────────────────────────────

// comprobarHueco para deshacer una cancelación. Si su hora ya pasó pero su turno sigue (se canceló
// por error a las 21:05 una reserva de las 21:00), se mira como a la hora de la reserva y sin
// antelación mínima (es para quien reserva con tiempo, no para quien ya está en el local): siguen
// valiendo día cerrado, horario, grupo, bloqueo y aforo. Con el turno terminado, `pasado`.
function reglaDeReactivar(local, ocupados, pedido, ahora, bloqueos) {
  const regla = comprobarHueco(local, ocupados, pedido, ahora, bloqueos)
  if (regla.motivo !== 'pasado') return regla
  const enSuHora = comprobarHueco({ ...local, antelacion_min_minutos: 0 }, ocupados, pedido, instanteDeMadrid(pedido.fecha, pedido.hora), bloqueos)
  if (!enSuHora.turno || minutosHasta(ahora, pedido.fecha, normalizarHora(enSuHora.turno.hasta)) <= 0) return regla
  return enSuHora
}

export async function panelReactivar({ rawBody, headers, deps }) {
  const RUTA = '/panel/reactivar'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local, ahora } = entrada
  const reserva_id = typeof cuerpo.reserva_id === 'string' ? cuerpo.reserva_id.trim() : ''
  if (!UUID.test(reserva_id)) return respuesta(400, { ok: false, error: 'reserva_no_valida' })
  const forzar = cuerpo.forzar === true
  if (!reglasLegibles(local)) return no('error')

  let reserva
  try {
    reserva = await deps.db.reservaPorId(local.id, reserva_id)
  } catch (e) {
    registrarFallo(RUTA, null, 'leer_reserva', e)
    return no('error')
  }
  if (!reserva || typeof reserva !== 'object') return no('no_encontrada')
  // Doble toque: ya está confirmada (es la misma reserva, con su id).
  if (reserva.estado === 'confirmada') return respuesta(200, { ok: true, reserva_id })
  if (reserva.estado !== 'cancelada') return no('no_encontrada')
  if (reserva.sustituida === true) return no('cambiada')

  const pedido = { fecha: reserva.fecha, hora: horaPedida(reserva.hora), comensales: reserva.comensales }
  if (!esFechaValida(pedido.fecha) || !pedido.hora || !esEnteroPositivo(pedido.comensales)) return no('error')

  const regla = reglaDeReactivar(local, 0, pedido, ahora)
  if (regla.motivo === 'error') return no('error')
  if (!regla.cabe && !SE_PUEDE_FORZAR.has(regla.motivo)) return no(regla.motivo)
  if (!regla.cabe && !forzar && regla.motivo !== 'sin_aforo') return no(regla.motivo)
  const turno = regla.turno
  if (!turno || !esEnteroPositivo(turno.aforo)) return no('error')

  // Sin forzar: la ocupación y los bloqueos de ese día, como /panel/disponibilidad, para poder
  // decir «la cena queda en 44 de 40» o «Turno bloqueado» antes de escribir.
  let ocupados = null
  if (!forzar) {
    let filas
    let bloqueos
    try {
      ;[filas, bloqueos] = await Promise.all([
        deps.db.ocupacion(local.id, pedido.fecha, pedido.fecha),
        leerBloqueos(deps.db, local.id, pedido.fecha, pedido.fecha),
      ])
      if (!Array.isArray(filas)) throw new Error('respuesta_rara')
      ocupados = ocupadosEnTurno(filas, pedido.fecha, turno)
    } catch (e) {
      registrarFallo(RUTA, null, 'ocupacion', e)
      return no('error')
    }
    const final = reglaDeReactivar(local, ocupados, pedido, ahora, bloqueos)
    if (final.motivo === 'error') return no('error')
    if (!final.cabe) {
      return no(final.motivo, {
        ...(final.motivo === 'sin_aforo' ? { ocupados, aforo: turno.aforo } : {}),
        ...(final.bloqueado === true ? { bloqueado: true } : {}),
      })
    }
  }

  let r
  try {
    r = await deps.db.reactivar({ local_id: local.id, reserva_id, aforo: turno.aforo, desde: turno.desde, hasta: turno.hasta, forzar })
  } catch (e) {
    registrarFallo(RUTA, null, 'reactivar', e)
    return no('error', seguroQueNoSeGuardo(e) ? {} : { puede_haberse_guardado: true })
  }
  if (r?.ok === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') return respuesta(200, { ok: true, reserva_id: r.reserva_id })
  if (r?.ok === false && r.motivo === 'sin_aforo') {
    // Otro se llevó el sitio entre la lectura y la escritura: la base dice cuánto hay ahora.
    const oc = Number.isInteger(r.ocupados) ? r.ocupados : ocupados
    return no('sin_aforo', { ocupados: oc, aforo: turno.aforo })
  }
  if (r?.ok === false && (r.motivo === 'no_encontrada' || r.motivo === 'cambiada')) return no(r.motivo)
  if (r?.ok === false && r.motivo === 'local_desconocido') return no('local_no_activo')
  registrarFallo(RUTA, null, 'respuesta_rara', new Error('respuesta_rara'))
  return no('error', r?.ok === false ? {} : { puede_haberse_guardado: true })
}

// ─── /panel/pendiente-atendido ───────────────────────────────────────────────────────

export async function panelPendienteAtendido({ rawBody, headers, deps }) {
  const RUTA = '/panel/pendiente-atendido'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { usuario, cuerpo, local, ahora } = entrada
  const pendiente_id = typeof cuerpo.pendiente_id === 'string' ? cuerpo.pendiente_id.trim() : ''
  if (!UUID.test(pendiente_id)) return respuesta(400, { ok: false, error: 'pendiente_no_valido' })
  if (typeof cuerpo.valor !== 'boolean') return respuesta(400, { ok: false, error: 'valor_no_valido' })
  if (Number.isNaN(ahora.getTime())) return no('error')

  let r
  try {
    r = await deps.db.pendienteAtendido(local.id, pendiente_id, cuerpo.valor, usuario.usuario_id, ahora.toISOString())
  } catch (e) {
    registrarFallo(RUTA, null, 'escribir', e)
    return no('error')
  }
  if (r?.ok === true) return respuesta(200, { ok: true })
  return no(r?.ok === false && r.motivo === 'no_encontrada' ? 'no_encontrada' : 'error')
}

// ─── /panel/contacto-nota ────────────────────────────────────────────────────────────

export async function panelContactoNota({ rawBody, headers, deps }) {
  const RUTA = '/panel/contacto-nota'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { usuario, cuerpo, local, ahora } = entrada

  const tel = leerTelefono(typeof cuerpo.telefono === 'string' ? cuerpo.telefono : '')
  if (!tel.valido) return no('telefono_no_valido')
  if (!Object.hasOwn(cuerpo, 'nota') || (cuerpo.nota !== null && typeof cuerpo.nota !== 'string')) return no('datos_invalidos')
  const nota = typeof cuerpo.nota === 'string' && cuerpo.nota.trim() !== '' ? cuerpo.nota.trim() : null
  if (nota !== null && nota.length > MAX_NOTA_CONTACTO) return no('datos_invalidos')
  if (Number.isNaN(ahora.getTime())) return no('error')

  try {
    await deps.db.notaContacto(local.id, tel.telefono, nota, usuario.usuario_id, ahora.toISOString())
  } catch (e) {
    registrarFallo(RUTA, null, 'escribir', e)
    return no('error')
  }
  return respuesta(200, { ok: true })
}

// ─── /panel/bloquear-turno ───────────────────────────────────────────────────────────

export async function panelBloquearTurno({ rawBody, headers, deps }) {
  const RUTA = '/panel/bloquear-turno'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { usuario, cuerpo, local, ahora } = entrada
  if (typeof cuerpo.valor !== 'boolean') return respuesta(400, { ok: false, error: 'valor_no_valido' })

  const fecha = typeof cuerpo.fecha === 'string' ? cuerpo.fecha.trim() : ''
  const desde = horaPedida(cuerpo.desde)
  if (!esFechaValida(fecha) || !desde) return no('datos_invalidos')
  if (!reglasLegibles(local)) return no('error')

  // `desde` tiene que ser el inicio de un turno de ese día (día cerrado: no hay turnos).
  const cerrados = Array.isArray(local.dias_cerrados) ? local.dias_cerrados : []
  const dia = diaSemanaDe(fecha)
  const turno = cerrados.includes(fecha)
    ? null
    : local.turnos.find((t) => t.dias.includes(dia) && normalizarHora(t.desde) === desde)
  if (!turno) return no('datos_invalidos')
  const hasta = normalizarHora(turno.hasta)
  if (Number.isNaN(ahora.getTime())) return no('error')
  // Un turno ya terminado no se toca; el que está en curso sí (para cortar a mitad de servicio).
  if (minutosHasta(ahora, fecha, hasta) <= 0) return no('pasado')

  let reservas_en_turno
  try {
    reservas_en_turno = await deps.db.reservasEnTurno(local.id, fecha, desde, hasta)
    if (!Number.isInteger(reservas_en_turno) || reservas_en_turno < 0) throw new Error('respuesta_rara')
    await deps.db.bloquearTurno({ local_id: local.id, fecha, desde, hasta, valor: cuerpo.valor, usuario_id: usuario.usuario_id })
  } catch (e) {
    registrarFallo(RUTA, null, 'escribir', e)
    return no('error')
  }
  return respuesta(200, { ok: true, reservas_en_turno })
}
