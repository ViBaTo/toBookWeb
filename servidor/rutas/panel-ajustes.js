// Rutas del dueño (pieza 3, tarea 4; decisión 2 del plan: solo el dueño cambia la ficha del
// agente, las reglas, a quién se avisa y los usuarios). Misma puerta y mismo orden que
// rutas/panel.js (abrirPanel con soloDueno): sesión (401; 503 si Auth no contesta) -> JSON y
// local_id (400) -> el local es suyo (403 sin_acceso) -> es su DUEÑO (403 solo_dueno; las dos SIN
// tocar la base) -> el local (404; 503) -> la operación.
// Errores de forma con 4xx y `error`; de negocio con 200 y `motivo`. Si algo falla o tarda: nunca
// ok:true. El registro de fallos (registrarFallo) no lleva correos, nombres ni teléfonos.
//
//   POST /panel/ajustes   { local_id, cambios, confirmar? }
//        cambios: solo nombre_hablado, direccion, extras_lista, como_llegar, turnos, dias_cerrados,
//        grupo_max, antelacion_min_minutos, telefono_aviso, email_aviso (otra clave -> 400
//        campo_no_permitido; así nadie cambia estado, cuenta, agente ni `activo` desde aquí).
//        -> { ok:true }
//         | { ok:false, motivo:'datos_invalidos', campo }   (el primero que no vale)
//         | { ok:false, motivo:'datos_invalidos' }          (la base lo rechazó por un check)
//         | { ok:false, motivo:'sin_destino_aviso' }        (quedaría sin móvil ni correo de aviso)
//         | { ok:false, motivo:'hay_afectadas', afectadas } (decisión 5: el cambio de turnos o días
//              cerrados deja fuera reservas confirmadas de hoy en adelante, sin contar las de hoy
//              cuya hora ya pasó; con confirmar:true se guarda y NO se cancela nada)
//         | { ok:false, motivo:'error' }
//        El horario que dice el agente sale de los turnos en cada llamada (ficha.js): no hay nada
//        más que tocar. LOCALES_RESPALDO (Railway) NO se actualiza sola al cambiar el aviso.
//
//   POST /panel/usuarios  { local_id, accion, email?, miembro_id? }
//        accion 'listar' -> { ok:true, usuarios:[{ miembro_id, email, papel, local_id }] } (su cuenta)
//        accion 'anadir' { email } -> crea o localiza el usuario en Supabase Auth con el correo ya
//              confirmado (sin correo de invitación: entra con su código) y lo da de alta como
//              encargado de ESE local. -> { ok:true } | email_no_valido | ya_esta | error
//        accion 'quitar' { miembro_id } -> borra esa fila de tobook_miembros (no el usuario).
//              -> { ok:true } | no_encontrada | no_se_puede (un dueño, o de otra cuenta) | error

import { destinoSms, destinosCorreo, tieneDestinoAviso } from '../lib/aviso.js'
import { esFechaValida, diaSemanaDe, ahoraEnMadrid } from '../lib/fechas.js'
import { respuesta, registrarFallo, reglasLegibles, horaPedida, turnosValidos } from '../lib/comun.js'
import { abrirPanel } from './panel.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const no = (motivo, extra = {}) => respuesta(200, { ok: false, motivo, ...extra })
const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

// La misma lista cerrada que el check tobook_locales_extras_lista_validos (supabase/tobook_pieza1.sql).
const EXTRAS = ['terraza', 'tronas', 'accesible', 'wifi', 'tarjeta', 'efectivo', 'bizum', 'aparcamiento']
const MAX_ANTELACION = 30 * 24 * 60 // 30 días en minutos
const MAX_DIAS_CERRADOS = 1000
// Fecha real y en un rango con sentido: esFechaValida acepta el año 0000, que Postgres no tiene
// (el PATCH fallaría con 22008 y saldría `error` en vez de datos_invalidos). Con AAAA-MM-DD ya
// comprobado, comparar textos ordena igual que comparar fechas.
const diaCerradoValido = (f) => esFechaValida(f) && f >= '2000-01-01' && f <= '2100-12-31'
const MAX_EMAIL = 254
// Un solo correo: sin espacios, comas, punto y coma ni comillas, con @ y un punto en el dominio.
const EMAIL = /^[^\s@,;<>"'()]+@[^\s@,;<>"'()]+\.[^\s@,;<>"'()]+$/

// ─── /panel/ajustes ─────────────────────────────────────────────────────────────────

/** Texto opcional: null o '' -> null; texto sin caracteres de control y de hasta `max` -> limpio. */
const textoOpcional = (max) => (v) => {
  if (v === null || (typeof v === 'string' && v.trim() === '')) return { valor: null }
  if (typeof v !== 'string' || CONTROL.test(v) || v.trim().length > max) return null
  return { valor: v.trim() }
}
const entero = (min, max) => (v) => (Number.isInteger(v) && v >= min && v <= max ? { valor: v } : null)

// Cada campo que el dueño puede cambiar y cómo se valida: -> { valor } (lo que se guarda) | null.
const CAMPOS = {
  nombre_hablado: textoOpcional(120),
  direccion: textoOpcional(300),
  extras_lista(v) {
    if (!Array.isArray(v) || !v.every((x) => EXTRAS.includes(x))) return null
    return { valor: [...new Set(v)] }
  },
  como_llegar: textoOpcional(300),
  turnos(v) {
    if (!turnosValidos(v)) return null
    return { valor: v.map((t) => ({ dias: [...t.dias], desde: t.desde, hasta: t.hasta, aforo: t.aforo })) }
  },
  dias_cerrados(v) {
    if (!Array.isArray(v) || v.length > MAX_DIAS_CERRADOS || !v.every(diaCerradoValido)) return null
    return { valor: [...new Set(v)].sort() }
  },
  grupo_max: entero(1, 999999),
  antelacion_min_minutos: entero(0, MAX_ANTELACION),
  telefono_aviso(v) {
    if (v === null || (typeof v === 'string' && v.trim() === '')) return { valor: null }
    if (typeof v !== 'string' || v.length > 40) return null
    const d = destinoSms(v)
    return d.to ? { valor: d.to } : null
  },
  email_aviso(v) {
    if (v === null || (typeof v === 'string' && v.trim() === '')) return { valor: null }
    if (typeof v !== 'string' || v.length > 1000) return null
    const partes = v.split(/[,;]/).map((x) => x.trim()).filter(Boolean)
    const buenos = destinosCorreo(partes.join(','))
    // Todos tienen que valer: uno mal escrito no se tira en silencio (el aviso no le llegaría).
    if (partes.length === 0 || buenos.length !== partes.length) return null
    return { valor: buenos.join(', ') }
  },
}
const PERMITIDOS = Object.keys(CAMPOS)

/** ¿Entra una reserva (fecha, 'HH:MM') en estas reglas? Día cerrado o fuera de todo turno -> no. */
function dentro(reglas, fecha, hora) {
  const cerrados = Array.isArray(reglas.dias_cerrados) ? reglas.dias_cerrados : []
  if (cerrados.includes(fecha)) return false
  const dia = diaSemanaDe(fecha)
  return reglas.turnos.some((t) => t.dias.includes(dia) && hora >= horaPedida(t.desde) && hora < horaPedida(t.hasta))
}

export async function panelAjustes({ rawBody, headers, deps }) {
  const RUTA = '/panel/ajustes'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps }, { soloDueno: true })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local, ahora } = entrada

  const pedidos = cuerpo.cambios
  if (!esObjeto(pedidos)) return respuesta(400, { ok: false, error: 'cambios_no_validos' })
  const claves = Object.keys(pedidos)
  if (claves.some((k) => !PERMITIDOS.includes(k))) return respuesta(400, { ok: false, error: 'campo_no_permitido' })
  if (claves.length === 0) return no('datos_invalidos')

  const cambios = {}
  for (const campo of PERMITIDOS) {
    if (!Object.hasOwn(pedidos, campo)) continue
    const r = CAMPOS[campo](pedidos[campo])
    if (!r) return no('datos_invalidos', { campo })
    cambios[campo] = r.valor
  }

  // Quien recibe los avisos: si el cambio los toca, tiene que quedar al menos uno que sirva.
  if (('telefono_aviso' in cambios || 'email_aviso' in cambios) && !tieneDestinoAviso({ ...local, ...cambios })) {
    return no('sin_destino_aviso')
  }

  // Decisión 5: cambiar turnos o días cerrados no cancela nada, pero antes se dice cuántas
  // reservas confirmadas de hoy en adelante quedarían fuera (y que antes estaban dentro). Las de
  // hoy con hora anterior a la de ahora en Madrid ya pasaron: no se cuentan.
  if (('turnos' in cambios || 'dias_cerrados' in cambios) && cuerpo.confirmar !== true) {
    let afectadas = 0
    try {
      const { fecha: hoy, hora: horaAhora } = ahoraEnMadrid(ahora)
      const reservas = await deps.db.reservasDesde(local.id, hoy)
      if (!Array.isArray(reservas)) throw new Error('respuesta_rara')
      const antes = reglasLegibles(local) ? { turnos: local.turnos, dias_cerrados: local.dias_cerrados } : null
      const despues = { turnos: cambios.turnos ?? local.turnos, dias_cerrados: cambios.dias_cerrados ?? local.dias_cerrados }
      if (!reglasLegibles(despues)) throw new Error('reglas_ilegibles')
      for (const r of reservas) {
        const hora = horaPedida(r?.hora)
        if (!esFechaValida(r?.fecha) || !hora) throw new Error('respuesta_rara')
        if (r.fecha === hoy && hora < horaAhora) continue
        if ((antes === null || dentro(antes, r.fecha, hora)) && !dentro(despues, r.fecha, hora)) afectadas++
      }
    } catch (e) {
      registrarFallo(RUTA, null, 'reservas', e)
      return no('error')
    }
    if (afectadas > 0) return no('hay_afectadas', { afectadas })
  }

  let r
  try {
    r = await deps.db.actualizarLocal(local.id, cambios)
  } catch (e) {
    registrarFallo(RUTA, null, 'escribir', e)
    // Un check de la base (p. ej. un local activo sin aviso): no se guardó nada.
    if (e?.codigo === 'http_400_23514') return no('datos_invalidos')
    return no('error')
  }
  if (r?.ok === true) return respuesta(200, { ok: true })
  return no('error')
}

// ─── /panel/usuarios ────────────────────────────────────────────────────────────────

const ACCIONES = ['listar', 'anadir', 'quitar']

/** Correo del cuerpo en minúsculas, o null si no es UN correo bien escrito. */
function emailDe(v) {
  if (typeof v !== 'string') return null
  const e = v.trim().toLowerCase()
  return e.length <= MAX_EMAIL && EMAIL.test(e) ? e : null
}

/** El usuario de Auth con ese correo: lo busca y, si no está, lo crea ya confirmado. */
async function usuarioParaCorreo(db, email) {
  const hay = await db.usuarioPorEmail(email)
  if (hay?.id) return hay
  try {
    return await db.crearUsuarioConfirmado(email)
  } catch (e) {
    // 422 = el correo ya existe (otro lo creó entre la búsqueda y el alta): se vuelve a buscar.
    if (typeof e?.codigo === 'string' && e.codigo.startsWith('http_422')) {
      const otra = await db.usuarioPorEmail(email)
      if (otra?.id) return otra
    }
    throw e
  }
}

export async function panelUsuarios({ rawBody, headers, deps }) {
  const RUTA = '/panel/usuarios'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps }, { soloDueno: true })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local } = entrada
  const db = deps.db

  if (!ACCIONES.includes(cuerpo.accion)) return respuesta(400, { ok: false, error: 'accion_no_valida' })
  const cuenta = typeof local.cuenta_id === 'string' && UUID.test(local.cuenta_id) ? local.cuenta_id : null
  if (!cuenta) return no('error')

  if (cuerpo.accion === 'listar') {
    let filas
    try {
      filas = await db.miembrosDeCuenta(cuenta)
      if (!Array.isArray(filas)) throw new Error('respuesta_rara')
    } catch (e) {
      registrarFallo(RUTA, null, 'listar', e)
      return no('error')
    }
    const usuarios = filas
      .filter((m) => esObjeto(m) && m.cuenta_id === cuenta && typeof m.id === 'string')
      .map((m) => ({ miembro_id: m.id, email: typeof m.email === 'string' ? m.email : null, papel: m.papel, local_id: m.local_id ?? null }))
    return respuesta(200, { ok: true, usuarios })
  }

  if (cuerpo.accion === 'anadir') {
    const email = emailDe(cuerpo.email)
    if (!email) return no('email_no_valido')
    try {
      const usuario = await usuarioParaCorreo(db, email)
      if (typeof usuario?.id !== 'string' || !UUID.test(usuario.id)) throw new Error('respuesta_rara')
      // ¿Ya entra a este local? (dueño de la cuenta, o ya encargado de este local)
      const filas = await db.miembrosDeCuenta(cuenta)
      if (!Array.isArray(filas)) throw new Error('respuesta_rara')
      const yaEntra = filas.some(
        (m) => esObjeto(m) && m.usuario_id === usuario.id && m.cuenta_id === cuenta && (m.papel === 'dueno' || m.local_id === local.id)
      )
      if (yaEntra) return no('ya_esta')
      const r = await db.anadirMiembro({ usuario_id: usuario.id, cuenta_id: cuenta, papel: 'encargado', local_id: local.id, email })
      if (r?.ok === true) return respuesta(200, { ok: true })
      if (r?.ok === false && r.motivo === 'ya_esta') return no('ya_esta')
      throw new Error('respuesta_rara')
    } catch (e) {
      registrarFallo(RUTA, null, 'anadir', e)
      return no('error')
    }
  }

  // quitar
  const miembro_id = typeof cuerpo.miembro_id === 'string' ? cuerpo.miembro_id.trim() : ''
  if (!UUID.test(miembro_id)) return respuesta(400, { ok: false, error: 'miembro_no_valido' })
  try {
    const m = await db.miembroPorId(miembro_id)
    if (m === null || m === undefined) return no('no_encontrada')
    if (!esObjeto(m)) throw new Error('respuesta_rara')
    if (m.cuenta_id !== cuenta || m.papel !== 'encargado') return no('no_se_puede')
    const r = await db.quitarMiembro(miembro_id, cuenta)
    if (r?.ok === true) return respuesta(200, { ok: true })
    if (r?.ok === false && r.motivo === 'no_encontrada') return no('no_encontrada')
    throw new Error('respuesta_rara')
  } catch (e) {
    registrarFallo(RUTA, null, 'quitar', e)
    return no('error')
  }
}
