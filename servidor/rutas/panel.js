// Rutas del panel del restaurante: la MISMA puerta que el agente para mirar hueco, reservar,
// cambiar y cancelar (diseño 4.10 y 5). Las reglas de «cabe o no cabe» son las de aforo.js y las
// escrituras van por las mismas funciones de la base (tobook_reservar, tobook_cambiar), así una
// reserva del personal cuenta para el agente y al revés.
//
//   POST /panel/disponibilidad  { local_id, fecha, hora, comensales }
//        -> { cabe, motivo?, bloqueado?, ocupados, aforo, alternativas }
//   POST /panel/reservar        { local_id, fecha, hora, comensales, nombre, telefono?, notas?, forzar?, clave? }
//        -> { ok, reserva_id?, existente?, motivo?, alternativas? }   (origen 'personal', creada_por = el usuario)
//        clave (uuid, pieza 3): la pone el panel una vez por formulario. Se guarda como call_id
//        'panel:<clave>', así un doble toque o un reintento tras un corte de red no crea otra reserva
//        (tobook_reservar es idempotente por call_id): la misma petición -> ok:true, existente:true;
//        la misma clave con otro día, hora o personas -> ok:false 'ya_guardada' con el reserva_id.
//   POST /panel/cambiar         { local_id, reserva_id, fecha, hora, comensales, nombre?, telefono?, notas?, forzar? }
//        -> { ok, reserva_id?, motivo? }
//   POST /panel/cancelar        { local_id, reserva_id } -> { ok, motivo? }   (motivo: no_encontrada | cambiada | error)
//   POST /panel/no-presentado   { local_id, reserva_id, valor } -> { ok, motivo? }
//
// Contrato de cada ruta: fn({ rawBody, headers, deps }) -> Promise<{ status, body }>, como las del agente.
// Orden: sesión (401; 503 si Supabase Auth no contesta) -> JSON y local_id (400) -> el local es
// suyo (403, SIN tocar la base de reservas) -> el local (404; 503 si la base falla) -> la operación.
// Fechas en ISO ('2026-12-13') y horas 'HH:MM': el panel no habla, no hay «el domingo».
//
// forzar (diseño 4.11.1): el personal conoce su sala y puede saltarse sin_aforo, grupo_grande y
// poca_antelacion (el panel avisa: «este turno queda en 44 de 40»). NUNCA cerrado,
// fuera_de_horario ni pasado. Sin forzar, las mismas reglas que el agente. El teléfono, opcional.
//
// Turno bloqueado (tobook_bloqueos, pieza 3): para el agente es sin_aforo. El panel recibe además
// bloqueado:true (para enseñar «Turno bloqueado» y «Guardar igualmente»); con forzar se salta como
// cualquier sin_aforo. Si los bloqueos no se pueden leer: motivo 'error', nunca ok:true.
// REGLA QUE NO SE NEGOCIA (como en el agente): si algo falla o tarda, nunca ok:true.

import { comprobarHueco, ocupadosEnTurno, calcularAlternativas } from '../lib/aforo.js'
import { esFechaValida, sumarDias } from '../lib/fechas.js'
import { leerTelefono } from '../lib/telefono.js'
import { usuarioDe } from '../lib/sesion.js'
import {
  respuesta, evaluar, alternativasTrasLleno, conHablada, registrarFallo, reglasLegibles, horaPedida, comensalesPedidos, textoPlano,
  leerBloqueos, aforoDeTurnoBloqueado,
} from '../lib/comun.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DIAS_ALTERNATIVAS = 7
// Lo que el personal puede saltarse con forzar:true. El resto (cerrado, fuera_de_horario, pasado,
// datos_invalidos, error) no se salta nunca.
const SE_PUEDE_FORZAR = new Set(['sin_aforo', 'grupo_grande', 'poca_antelacion'])

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const esEnteroPositivo = (n) => Number.isInteger(n) && n > 0
const ahoraDe = (deps) => {
  const a = typeof deps?.ahora === 'function' ? deps.ahora() : new Date()
  return a instanceof Date ? a : new Date(NaN)
}

// Solo un error de PostgREST CON código (SQLSTATE o PGRST…) asegura que la base deshizo la
// escritura (ver reservar.js). Lo demás (tiempo, red, 5xx de la pasarela) puede haber guardado.
const seguroQueNoSeGuardo = (e) => e?.name === 'ErrorBase' && typeof e.codigo === 'string' && /^http_\d{3}_[A-Za-z0-9]+$/.test(e.codigo)

/**
 * Entrada común: sesión, cuerpo, local_id del usuario y el local.
 *   { fin }  respuesta ya decidida (401/400/403/404/503)
 *   { usuario, cuerpo, local, ahora }
 * opciones.soloDueno (rutas del dueño, rutas/panel-ajustes.js): quien no es dueño de ese local
 * -> 403 solo_dueno, también ANTES de tocar la base.
 */
export async function abrirPanel(ruta, { rawBody, headers, deps }, opciones = {}) {
  let usuario
  try {
    usuario = await usuarioDe(headers, deps)
  } catch (e) {
    registrarFallo(ruta, null, 'sesion', e)
    return { fin: respuesta(503, { ok: false, motivo: 'error' }) }
  }
  if (!usuario) return { fin: respuesta(401, { ok: false, error: 'no_autorizado' }) }

  let cuerpo
  try {
    cuerpo = JSON.parse(rawBody)
  } catch {
    return { fin: respuesta(400, { ok: false, error: 'json_no_valido' }) }
  }
  if (!esObjeto(cuerpo)) return { fin: respuesta(400, { ok: false, error: 'json_no_valido' }) }
  const local_id = typeof cuerpo.local_id === 'string' ? cuerpo.local_id.trim() : ''
  if (!UUID.test(local_id)) return { fin: respuesta(400, { ok: false, error: 'local_no_valido' }) }
  // Antes de tocar la base: un local que no es suyo no se mira ni se toca.
  if (!usuario.locales.includes(local_id)) return { fin: respuesta(403, { ok: false, error: 'sin_acceso' }) }
  if (opciones.soloDueno === true && usuario.papelEn(local_id) !== 'dueno') return { fin: respuesta(403, { ok: false, error: 'solo_dueno' }) }

  let local
  try {
    local = await deps.db.obtenerLocalPorId(local_id)
  } catch (e) {
    registrarFallo(ruta, null, 'buscar_local', e)
    return { fin: respuesta(503, { ok: false, motivo: 'error' }) }
  }
  if (!local || typeof local !== 'object') return { fin: respuesta(404, { ok: false, error: 'local_no_existe' }) }
  return { usuario, cuerpo, local, ahora: ahoraDe(deps) }
}

/** { fecha, hora, comensales } del cuerpo, o el motivo por el que no vale. */
function pedidoDe(cuerpo) {
  const fecha = typeof cuerpo.fecha === 'string' ? cuerpo.fecha.trim() : ''
  const hora = horaPedida(cuerpo.hora)
  const comensales = comensalesPedidos(cuerpo.comensales)
  if (!esFechaValida(fecha) || !hora || !comensales) return { motivo: 'datos_invalidos' }
  return { pedido: { fecha, hora, comensales } }
}

/** clave del panel: ausente -> null; uuid -> el uuid en minúsculas; cualquier otra cosa -> false. */
function claveDe(v) {
  if (v === undefined || v === null) return null
  return typeof v === 'string' && UUID.test(v.trim()) ? v.trim().toLowerCase() : false
}

/**
 * Respuesta de la base para una petición con clave que ya estaba guardada (tobook_reservar o
 * tobook_reserva_de_llamada): la misma -> ok:true existente:true; otra con la misma clave ->
 * ya_guardada con su id. Cualquier otra cosa -> null (sigue el camino normal).
 */
function deClave(r) {
  if (r?.ok === true && r.existente === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') {
    return respuesta(200, { ok: true, reserva_id: r.reserva_id, existente: true })
  }
  if (r?.ok === false && r.motivo === 'ya_reservado_en_llamada') {
    const id = typeof r.reserva?.id === 'string' ? r.reserva.id : null
    return respuesta(200, { ok: false, motivo: 'ya_guardada', ...(id ? { reserva_id: id } : {}) })
  }
  return null
}

/** Teléfono opcional: sin teléfono -> null; dado pero imposible -> { invalido: true }. */
function telefonoDe(v) {
  const dicho = textoPlano(v, 40)
  if (!dicho) return { telefono: null }
  const t = leerTelefono(dicho)
  return t.valido ? { telefono: t.telefono } : { invalido: true }
}

// ─── /panel/disponibilidad ───────────────────────────────────────────────────────────

export async function panelDisponibilidad({ rawBody, headers, deps }) {
  const RUTA = '/panel/disponibilidad'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local, ahora } = entrada
  const salida = (c) => respuesta(200, { cabe: false, ocupados: null, aforo: null, alternativas: [], ...c })

  const { pedido, motivo } = pedidoDe(cuerpo)
  if (!pedido) return salida({ motivo })
  if (!reglasLegibles(local)) return salida({ motivo: 'error' })

  const previo = comprobarHueco(local, 0, pedido, ahora)
  if (previo.motivo === 'error') return salida({ motivo: 'error' })

  let filas
  let bloqueos
  try {
    // Ocupación y turnos bloqueados, a la vez y para el mismo rango de días (como evaluar).
    const hasta = sumarDias(pedido.fecha, DIAS_ALTERNATIVAS)
    ;[filas, bloqueos] = await Promise.all([
      deps.db.ocupacion(local.id, pedido.fecha, hasta),
      leerBloqueos(deps.db, local.id, pedido.fecha, hasta),
    ])
    if (!Array.isArray(filas)) throw new Error('respuesta_rara')
  } catch (e) {
    registrarFallo(RUTA, null, 'ocupacion', e)
    return salida({ motivo: 'error' })
  }
  const alternativas = () => {
    // Para un grupo más grande que el máximo no hay hueco que ofrecer (como en evaluar).
    if (previo.motivo === 'grupo_grande') return []
    try {
      return conHablada(calcularAlternativas(local, filas, pedido, ahora, 2, bloqueos), ahora)
    } catch {
      return []
    }
  }
  // Sin turno (cerrado, fuera de horario, pasado): no hay ocupación que enseñar.
  if (!previo.turno) return salida({ motivo: previo.motivo, alternativas: alternativas() })

  let ocupados
  try {
    ocupados = ocupadosEnTurno(filas, pedido.fecha, previo.turno)
  } catch (e) {
    registrarFallo(RUTA, null, 'ocupacion', e)
    return salida({ motivo: 'error' })
  }
  const final = comprobarHueco(local, ocupados, pedido, ahora, bloqueos)
  if (final.motivo === 'error') return salida({ motivo: 'error' })
  const base = { ocupados, aforo: previo.turno.aforo }
  if (final.cabe) return salida({ cabe: true, ...base })
  return salida({ motivo: final.motivo, ...(final.bloqueado === true ? { bloqueado: true } : {}), ...base, alternativas: alternativas() })
}

// ─── /panel/reservar ─────────────────────────────────────────────────────────────────

export async function panelReservar({ rawBody, headers, deps }) {
  const RUTA = '/panel/reservar'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { usuario, cuerpo, local, ahora } = entrada
  const no = (motivo, extra = {}) => respuesta(200, { ok: false, motivo, ...extra })

  const clave = claveDe(cuerpo.clave)
  if (clave === false) return respuesta(400, { ok: false, error: 'clave_no_valida' })
  const call_id = clave ? `panel:${clave}` : null

  const { pedido, motivo } = pedidoDe(cuerpo)
  if (!pedido) return no(motivo)
  const nombre = textoPlano(cuerpo.nombre, 120)
  if (!nombre) return no('falta_nombre')
  const tel = telefonoDe(cuerpo.telefono)
  if (tel.invalido) return no('telefono_no_valido')
  const forzar = cuerpo.forzar === true
  if (!reglasLegibles(local)) return no('error')

  let turno
  let filas = null
  let bloqueos = []
  // Un «no» con clave: antes de decirlo, ¿esta misma petición ya se guardó? (doble toque, o un
  // reintento tras un corte de red que llega lleno, pasada la antelación o pasada la hora). Lo dice
  // la base (solo lectura). -> la respuesta de la reserva ya guardada | null (no estaba) |
  // no('error') si la base no contesta: nunca un «no» que puede ser mentira (la reserva puede estar dentro).
  const comprobarClavePrevia = async () => {
    if (!call_id || typeof deps.db.reservaDeLlamada !== 'function') return null
    let previa
    try {
      previa = await deps.db.reservaDeLlamada({
        local_id: local.id, call_id, fecha: pedido.fecha, hora: pedido.hora, comensales: pedido.comensales,
      })
    } catch (e) {
      registrarFallo(RUTA, null, 'reserva_de_llamada', e)
      return no('error')
    }
    return deClave(previa)
  }

  if (forzar) {
    const regla = comprobarHueco(local, 0, pedido, ahora)
    if (regla.motivo === 'error') return no('error')
    if (!regla.cabe && !SE_PUEDE_FORZAR.has(regla.motivo)) return (await comprobarClavePrevia()) ?? no(regla.motivo)
    turno = regla.turno
  } else {
    const ev = await evaluar(deps.db, local, pedido, ahora)
    if (ev.estado === 'error') {
      registrarFallo(RUTA, null, ev.fase, ev.error)
      return no('error')
    }
    if (ev.estado === 'no_cabe') {
      const yaEsta = await comprobarClavePrevia()
      if (yaEsta) return yaEsta
      return no(ev.motivo, { ...(ev.bloqueado === true ? { bloqueado: true } : {}), alternativas: ev.alternativas ?? [] })
    }
    turno = ev.turno
    filas = ev.filas
    bloqueos = ev.bloqueos ?? []
  }
  if (!turno || !esEnteroPositivo(turno.aforo)) return no('error')

  let r
  try {
    r = await deps.db.reservar({
      local_id: local.id,
      fecha: pedido.fecha,
      hora: pedido.hora,
      comensales: pedido.comensales,
      nombre,
      telefono: tel.telefono,
      notas: textoPlano(cuerpo.notas),
      call_id,
      aforo: turno.aforo,
      desde: turno.desde,
      hasta: turno.hasta,
      origen: 'personal',
      creada_por: usuario.usuario_id,
      ...(forzar ? { forzar: true } : {}),
    })
  } catch (e) {
    registrarFallo(RUTA, null, 'guardar', e)
    return no('error', seguroQueNoSeGuardo(e) ? {} : { puede_haberse_guardado: true })
  }

  const yaEsta = call_id ? deClave(r) : null
  if (yaEsta) return yaEsta
  if (r && r.ok === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') {
    return respuesta(200, { ok: true, reserva_id: r.reserva_id })
  }
  if (r && r.ok === false && r.motivo === 'sin_aforo') {
    // Otro (agente o personal) se llevó el sitio entre la consulta y el guardado.
    return no('sin_aforo', { alternativas: alternativasTrasLleno(local, filas ?? [], pedido, turno, ahora, bloqueos) })
  }
  if (r && r.ok === false && r.motivo === 'local_desconocido') return no('local_no_activo')
  registrarFallo(RUTA, null, 'respuesta_rara', new Error('respuesta_rara'))
  return no('error', r && r.ok === false ? {} : { puede_haberse_guardado: true })
}

// ─── /panel/cambiar ──────────────────────────────────────────────────────────────────

export async function panelCambiar({ rawBody, headers, deps }) {
  const RUTA = '/panel/cambiar'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local, ahora } = entrada
  const no = (motivo, extra = {}) => respuesta(200, { ok: false, motivo, ...extra })

  const reserva_id = typeof cuerpo.reserva_id === 'string' ? cuerpo.reserva_id.trim() : ''
  if (!UUID.test(reserva_id)) return respuesta(400, { ok: false, error: 'reserva_no_valida' })
  const { pedido, motivo } = pedidoDe(cuerpo)
  if (!pedido) return no(motivo)
  const tel = telefonoDe(cuerpo.telefono)
  if (tel.invalido) return no('telefono_no_valido')
  const forzar = cuerpo.forzar === true
  if (!reglasLegibles(local)) return no('error')

  // Reglas del local para la nueva, sin aforo: el aforo lo cuenta la base SIN la reserva vieja
  // (tobook_cambiar), en la misma transacción que el cambio. Con forzar, ni eso. Sin forzar, en un
  // turno bloqueado no puede entrar más gente: la base recibe como aforo lo que ya hay dentro
  // (aforoDeTurnoBloqueado), así una reserva de ese turno se corrige o baja de personas sin forzar.
  // Con forzar se salta, así que ni se leen los bloqueos.
  let bloqueos = []
  if (!forzar) {
    try {
      bloqueos = await leerBloqueos(deps.db, local.id, pedido.fecha, pedido.fecha)
    } catch (e) {
      registrarFallo(RUTA, null, 'bloqueos', e)
      return no('error')
    }
  }
  const regla = comprobarHueco(local, 0, pedido, ahora, bloqueos)
  if (regla.motivo === 'error') return no('error')
  const bloqueado = regla.bloqueado === true
  let aforo = regla.turno?.aforo
  if (bloqueado && !forzar) {
    if (!regla.turno || !esEnteroPositivo(regla.turno.aforo)) return no('error')
    try {
      aforo = await aforoDeTurnoBloqueado(deps.db, local, pedido.fecha, regla.turno)
    } catch (e) {
      registrarFallo(RUTA, null, 'ocupacion', e)
      return no('error')
    }
    // Turno vacío: la reserva no está dentro y entrar sería sumar gente.
    if (aforo === 0) return no('sin_aforo', { bloqueado: true })
  } else if (!regla.cabe && !(forzar && SE_PUEDE_FORZAR.has(regla.motivo))) {
    return no(regla.motivo)
  }
  const turno = regla.turno
  if (!turno || !esEnteroPositivo(turno.aforo) || !esEnteroPositivo(aforo)) return no('error')

  let r
  try {
    r = await deps.db.cambiar({
      local_id: local.id,
      reserva_id,
      call_id: null,
      telefono: null,
      fecha_original: null,
      hora_original: null,
      fecha: pedido.fecha,
      hora: pedido.hora,
      comensales: pedido.comensales,
      nombre: textoPlano(cuerpo.nombre, 120),
      telefono_nuevo: tel.telefono,
      notas: textoPlano(cuerpo.notas),
      aforo,
      desde: turno.desde,
      hasta: turno.hasta,
      ...(forzar ? { forzar: true } : {}),
    })
  } catch (e) {
    registrarFallo(RUTA, null, 'cambiar', e)
    return no('error', seguroQueNoSeGuardo(e) ? {} : { puede_haberse_guardado: true })
  }

  if (r && r.ok === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') {
    return respuesta(200, { ok: true, reserva_id: r.reserva_id })
  }
  if (r && r.ok === false && r.motivo === 'sin_aforo') return no('sin_aforo', bloqueado ? { bloqueado: true } : {})
  // Con reserva_id no hay «varias»: si sale, es que la reserva no es de este local o ya no está.
  if (r && r.ok === false && (r.motivo === 'no_encontrada' || r.motivo === 'varias')) return no('no_encontrada')
  if (r && r.ok === false && r.motivo === 'local_desconocido') return no('local_no_activo')
  registrarFallo(RUTA, null, 'respuesta_rara', new Error('respuesta_rara'))
  return no('error', r && r.ok === false ? {} : { puede_haberse_guardado: true })
}

// ─── /panel/cancelar y /panel/no-presentado ──────────────────────────────────────────

export async function porReserva(RUTA, { rawBody, headers, deps }, hacer) {
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local } = entrada
  const reserva_id = typeof cuerpo.reserva_id === 'string' ? cuerpo.reserva_id.trim() : ''
  if (!UUID.test(reserva_id)) return respuesta(400, { ok: false, error: 'reserva_no_valida' })
  let r
  try {
    r = await hacer(local, reserva_id, cuerpo)
  } catch (e) {
    registrarFallo(RUTA, null, 'escribir', e)
    return respuesta(200, { ok: false, motivo: 'error' })
  }
  if (r?.fin) return r.fin
  if (r?.ok === true) return respuesta(200, { ok: true, ...(r.ya_estaba === true ? { ya_estaba: true } : {}) })
  // 'cambiada': la reserva se pasó a otra (sigue viva con otro id); el panel refresca la lista.
  const conocido = r?.motivo === 'no_encontrada' || r?.motivo === 'cambiada'
  return respuesta(200, { ok: false, motivo: conocido ? r.motivo : 'error' })
}

export function panelCancelar(peticion) {
  // Un solo UPDATE filtrado por id Y local (db.cancelarPorId): la de otro local no se toca.
  return porReserva('/panel/cancelar', peticion, (local, reserva_id) => peticion.deps.db.cancelarPorId(local.id, reserva_id))
}

export function panelNoPresentado(peticion) {
  return porReserva('/panel/no-presentado', peticion, (local, reserva_id, cuerpo) => {
    if (typeof cuerpo.valor !== 'boolean') return { fin: respuesta(400, { ok: false, error: 'valor_no_valido' }) }
    return peticion.deps.db.marcarNoPresentado(local.id, reserva_id, cuerpo.valor)
  })
}
