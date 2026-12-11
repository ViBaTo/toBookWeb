// Rutas del mapa de mesas (supabase/tobook_mesas.sql). Misma puerta y mismo orden que el resto del
// panel (rutas/panel.js, abrirPanel): sesión (401; 503 si Auth no contesta) -> JSON y local_id
// (400) -> el local es suyo (403, SIN tocar la base) -> el local (404; 503) -> la operación.
// Errores de forma con 4xx y `error`; de negocio con 200 y `motivo`. Si algo falla: nunca ok:true.
//
//   POST /panel/plano  { local_id, plano: { zonas: [ { id?, nombre, mesas: [ { id?, nombre, plazas, x?, y?, forma? } ] } ] } }
//        Solo el dueño (un encargado recibe 403 solo_dueno). Guarda el plano entero de una vez: lo
//        que no viene se quita (las reservas pasadas siguen sabiendo su mesa) y las reservas de hoy
//        en adelante que se quedan sin sitio se recolocan solas.
//        -> { ok:true, zonas, mesas, sin_mesa } | datos_invalidos | nombre_repetido (nombre?)
//           | no_encontrada (un id que no es de este local) | error
//   POST /panel/mesa   { local_id, reserva_id, mesa_id (uuid o null = sin mesa), forzar? }
//        El encargado mueve una reserva de mesa. Desde ese momento toBook ya no la mueve sola.
//        forzar (juntar grupos: el personal conoce su sala) salta mesa_pequena y mesa_ocupada.
//        -> { ok:true, mesa_id } | mesa_pequena (plazas) | mesa_ocupada (ocupada_por: { id, hora, comensales })
//           | mesa_no_existe | no_encontrada | error
//
// Leer el mapa no pasa por aquí: el panel lee tobook_zonas, tobook_mesas y tobook_reservas
// (mesa_id) con su sesión; las políticas por fila le dejan ver solo sus locales.

import { respuesta, registrarFallo } from '../lib/comun.js'
import { leerPlano } from '../lib/mesas.js'
import { abrirPanel } from './panel.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const no = (motivo, extra = {}) => respuesta(200, { ok: false, motivo, ...extra })
const esEnteroNoNeg = (n) => Number.isInteger(n) && n >= 0

// ─── /panel/plano ────────────────────────────────────────────────────────────────────

export async function panelPlano({ rawBody, headers, deps }) {
  const RUTA = '/panel/plano'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps }, { soloDueno: true })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local } = entrada

  const leido = leerPlano(cuerpo.plano)
  if (!leido.plano) return no(leido.motivo, leido.nombre ? { nombre: leido.nombre } : {})

  let r
  try {
    r = await deps.db.guardarPlano(local.id, leido.plano)
  } catch (e) {
    registrarFallo(RUTA, null, 'guardar_plano', e)
    return no('error')
  }
  if (r?.ok === true && esEnteroNoNeg(r.zonas) && esEnteroNoNeg(r.mesas) && esEnteroNoNeg(r.sin_mesa)) {
    return respuesta(200, { ok: true, zonas: r.zonas, mesas: r.mesas, sin_mesa: r.sin_mesa })
  }
  if (r?.ok === false && r.motivo === 'nombre_repetido') {
    return no('nombre_repetido', typeof r.nombre === 'string' ? { nombre: r.nombre } : {})
  }
  if (r?.ok === false && r.motivo === 'no_encontrada') return no('no_encontrada')
  return no('error')
}

// ─── /panel/mesa ─────────────────────────────────────────────────────────────────────

export async function panelMesa({ rawBody, headers, deps }) {
  const RUTA = '/panel/mesa'
  const entrada = await abrirPanel(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { cuerpo, local } = entrada

  const reserva_id = typeof cuerpo.reserva_id === 'string' ? cuerpo.reserva_id.trim() : ''
  if (!UUID.test(reserva_id)) return respuesta(400, { ok: false, error: 'reserva_no_valida' })
  // mesa_id tiene que venir: null es «sin mesa»; si falta, no se adivina.
  if (!Object.hasOwn(cuerpo, 'mesa_id')) return respuesta(400, { ok: false, error: 'mesa_no_valida' })
  const mesa_id = cuerpo.mesa_id === null ? null : typeof cuerpo.mesa_id === 'string' ? cuerpo.mesa_id.trim().toLowerCase() : ''
  if (mesa_id !== null && !UUID.test(mesa_id)) return respuesta(400, { ok: false, error: 'mesa_no_valida' })

  let r
  try {
    r = await deps.db.ponerMesa({ local_id: local.id, reserva_id, mesa_id, forzar: cuerpo.forzar === true })
  } catch (e) {
    registrarFallo(RUTA, null, 'poner_mesa', e)
    return no('error')
  }
  if (r?.ok === true) return respuesta(200, { ok: true, mesa_id })
  switch (r?.motivo) {
    case 'mesa_pequena':
      return no('mesa_pequena', Number.isInteger(r.plazas) ? { plazas: r.plazas } : {})
    case 'mesa_ocupada': {
      const o = r.ocupada_por
      const ocupada_por =
        o && typeof o.id === 'string' && typeof o.hora === 'string' && Number.isInteger(o.comensales)
          ? { id: o.id, hora: o.hora, comensales: o.comensales }
          : null
      return no('mesa_ocupada', ocupada_por ? { ocupada_por } : {})
    }
    case 'mesa_no_existe':
    case 'no_encontrada':
      return no(r.motivo)
    default:
      return no('error')
  }
}
