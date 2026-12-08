// POST /retell/disponibilidad — NO guarda nada ni avisa.
//   args: { fecha_texto, hora, comensales }
//   -> { cabe, fecha, fecha_hablada, es_hoy, es_manana, hora, hora_hablada, comensales, motivo?,
//        alternativas: [{fecha, fecha_hablada, hora, hora_hablada}], mensaje_para_agente }
// Si la base falla: cabe:false, motivo:'error' (nunca cabe:true sin haber leído la ocupación).

import { resolverFecha } from '../lib/fechas.js'
import {
  abrir, respuesta, evaluar, registrarFallo, fechaHablada, horaPedida, comensalesPedidos, mensajeNoCabe,
  horaHablada, diaRelativo, diaParaDecir, MENSAJE_ERROR_SIN_AVISO, MENSAJE_SOLO_RECADOS,
} from '../lib/comun.js'

const RUTA = '/retell/disponibilidad'

export async function disponibilidad({ rawBody, headers, deps }) {
  const entrada = await abrir(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { llamada, ahora, referencia } = entrada
  const { call_id, args } = llamada

  // Contra el inicio de la llamada: reservar dará el mismo día aunque pase la medianoche.
  const fecha = resolverFecha(args.fecha_texto, referencia, entrada.local ? { local: entrada.local } : {})
  const hora = horaPedida(args.hora)
  const comensales = comensalesPedidos(args.comensales)
  const base = {
    fecha: fecha ?? null,
    fecha_hablada: fecha ? fechaHablada(fecha, ahora) : null,
    ...(fecha ? diaRelativo(fecha, ahora) : { es_hoy: false, es_manana: false }),
    hora,
    hora_hablada: horaHablada(hora),
    comensales,
  }
  const salida = (cuerpo) => respuesta(200, { ...base, alternativas: [], ...cuerpo }, call_id)
  const error = () =>
    salida({ cabe: false, motivo: 'error', mensaje_para_agente: `No se ha podido comprobar. NO prometas mesa. ${MENSAJE_ERROR_SIN_AVISO}` })

  // Local en impago, de baja o desactivado: no se mira el hueco; el agente toma recado.
  if (entrada.soloRecados) return salida({ cabe: false, motivo: 'error', mensaje_para_agente: MENSAJE_SOLO_RECADOS })
  if (entrada.errorBase) return error()
  const { local } = entrada

  if (!fecha) return salida({ cabe: false, motivo: 'fecha_no_entendida', mensaje_para_agente: mensajeNoCabe('fecha_no_entendida') })
  if (!hora || !comensales) return salida({ cabe: false, motivo: 'datos_invalidos', mensaje_para_agente: mensajeNoCabe('datos_invalidos') })

  const ev = await evaluar(deps.db, local, { fecha, hora, comensales }, ahora)
  if (ev.estado === 'error') {
    registrarFallo(RUTA, call_id, ev.fase, ev.error)
    return error()
  }
  if (ev.estado === 'no_cabe') {
    return salida({
      cabe: false,
      motivo: ev.motivo,
      alternativas: ev.alternativas,
      mensaje_para_agente: mensajeNoCabe(ev.motivo, { alternativas: ev.alternativas, local }),
    })
  }
  return salida({
    cabe: true,
    mensaje_para_agente:
      `Hay sitio ${diaParaDecir(fecha, ahora)} a ${base.hora_hablada} para ${comensales}, pero AÚN NO está reservado. ` +
      'Si solo preguntaba, díselo y pregúntale si quiere que se la reserve. ' +
      'Si el cliente quiere reservar, pide nombre y teléfono si faltan, repite la fecha completa con la hora y las personas, espera un sí claro y llama a reservar con esta fecha. ' +
      'NO confirmes nada hasta que reservar devuelva ok:true.',
  })
}

export default disponibilidad
