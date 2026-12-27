// POST /retell/cancelar
//   args: { fecha_texto, hora?, telefono?, nombre? }
//   -> { ok:true, canceladas:n, reservas:[{fecha, fecha_hablada, hora, hora_hablada, comensales}],
//        opciones:[{fecha, fecha_hablada, hora, hora_hablada, comensales}], pendiente_restaurante?, mensaje_para_agente }
//   -> { ok:false, motivo: 'fecha_no_entendida'|'telefono_no_valido'|'error', mensaje_para_agente }
//
// SEGURIDAD (teléfono de confianza = from_number de la llamada; ver telefonosDeLlamada en comun.js):
//   - sin teléfono dictado, o dictado IGUAL al de la llamada: se buscan las reservas de ese
//     teléfono O de ESTA llamada (call_id);
//   - dictado DISTINTO (o llamada sin from_number, p. ej. web): SOLO las de ESTA llamada. La base
//     nunca recibe el teléfono dictado, así que no se cancela, no se dice si existe y no se
//     enseña nada de una reserva ajena. Si no hay nada de esta llamada que cancelar, sale un aviso
//     'recado' al restaurante («quiere cancelar… llama desde…; compruébelo y anúlela a mano»,
//     uno por llamada + día + teléfono) y la respuesta lleva pendiente_restaurante:true.
// Qué se cancela (lo decide tobook_cancelar en la base, en una sola operación):
//   - con `hora`, solo la de esa hora;
//   - NUNCA más de una sin que el cliente diga cuál: si hay varias (comida y cena) y no dio
//     hora, o la hora no coincide, no se cancela nada y vuelven en `opciones` para preguntar
//     (opciones = solo reservas del teléfono de confianza o de esta llamada).
// Aviso 'cancelada' por cada reserva cancelada. Sin coincidencia: canceladas:0 y sin aviso.
// Si la base falla: ok:false 'error' y un aviso 'recado' al restaurante («quiere cancelar, llámele»),
// uno por cada día+teléfono que falle en la llamada.

import { resolverFecha } from '../lib/fechas.js'
import { telefonoParaAviso } from '../lib/telefono.js'
import {
  abrir, respuesta, avisarUnaVez, enviarConGuardia, avisarEnSegundoPlano, apuntarAccionEnSegundoPlano, registrarFallo, fechaHablada, horaPedida, textoPlano, mensajeNoCabe,
  telefonosDeLlamada, desdeDonde, reservaParaAgente, leerReservas,
  MENSAJE_CANCELAR_ERROR, MENSAJE_CANCELAR_ERROR_SIN_AVISO,
} from '../lib/comun.js'
import { numeroDeLlamada } from '../lib/local.js'

const RUTA = '/retell/cancelar'

export const MENSAJE_CANCELAR_OTRO_NUMERO =
  'No puedo anularla desde aquí porque llama desde otro número. Dile que se lo he pasado al restaurante y que ellos la anulan y le confirman.'
const MENSAJE_CANCELAR_OTRO_NUMERO_SIN_AVISO =
  'No puedo anularla desde aquí porque llama desde otro número, y el aviso al restaurante NO ha salido. NO digas que está anulada. Usa recado (tipo recado) con su nombre, el teléfono de la reserva y el día. Si recado responde ok:true, di que el restaurante la anulará y le confirmará; si no, pide disculpas y que vuelva a llamar más tarde.'

// Lo cancelado por cada llamada: si Retell reintenta, la segunda vez la base dice 0 y el
// agente diría «no encuentro su reserva». Así repite lo que ya se canceló (sin re-avisar).
const canceladoEnLlamada = new Map()

export async function cancelar({ rawBody, headers, deps }) {
  const entrada = await abrir(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { llamada, ahora, referencia } = entrada
  const { call_id, args } = llamada

  const fecha = resolverFecha(args.fecha_texto, referencia, entrada.local ? { local: entrada.local } : {})
  const tels = telefonosDeLlamada(llamada)
  const hora = horaPedida(args.hora)

  // Fallo del sistema: aviso «no se pudo cancelar» una vez por llamada Y pedido (día + teléfono):
  // dos cancelaciones distintas que fallan son dos avisos. Solo se promete que el restaurante
  // llamará si el aviso salió por algún canal con un teléfono útil; si no, el agente usa recado.
  async function falloSistema(local, fase, e) {
    if (fase !== 'buscar_local') registrarFallo(RUTA, call_id, fase, e) // ese ya lo registra abrir()
    const tel = telefonoParaAviso(textoPlano(args.telefono), llamada.from_number)
    const dia = fecha ? fechaHablada(fecha, ahora) : textoPlano(args.fecha_texto, 60) ?? 'sin día'
    const cuando = hora ? `${dia} a las ${hora}` : dia
    let avisado = false
    if (local) {
      const salio = await avisarUnaVez({
        clave: call_id && tel.valido ? `cancelar_fallo:${call_id}:${fecha ?? cuando}|${tel.telefono}` : null,
        enviar: () =>
          enviarConGuardia({
            deps,
            local,
            datos: {
              nombre: textoPlano(args.nombre, 120),
              telefono: tel.telefono,
              recado: `NO SE PUDO CANCELAR (fallo del sistema). Quiere cancelar su reserva del ${cuando}. Llámele y anúlela a mano.`,
            },
            tipo: 'recado',
            ruta: RUTA,
            call_id,
            fase: 'aviso_recado',
            numero: numeroDeLlamada(llamada),
          }),
        ruta: RUTA,
        call_id,
        fase: 'aviso_recado',
      })
      avisado = salio && tel.valido
    }
    return respuesta(
      200,
      {
        ok: false,
        motivo: 'error',
        mensaje_para_agente: avisado ? MENSAJE_CANCELAR_ERROR : MENSAJE_CANCELAR_ERROR_SIN_AVISO,
      },
      call_id
    )
  }

  if (entrada.errorBase) return falloSistema(entrada.localConocido, 'buscar_local', entrada.errorBase)
  const { local } = entrada

  if (!fecha) {
    return respuesta(200, { ok: false, motivo: 'fecha_no_entendida', mensaje_para_agente: mensajeNoCabe('fecha_no_entendida') }, call_id)
  }
  if (!tels.dictadoValido) {
    return respuesta(200, { ok: false, motivo: 'telefono_no_valido', mensaje_para_agente: mensajeNoCabe('telefono_no_valido') }, call_id)
  }
  // Sin teléfono de confianza, sin dictado y sin call_id no hay nada por lo que buscar.
  if (!tels.busqueda && !tels.dictado && !call_id) {
    return respuesta(200, { ok: false, motivo: 'telefono_no_valido', mensaje_para_agente: mensajeNoCabe('telefono_no_valido') }, call_id)
  }

  // El teléfono que llega a la base: SOLO el de confianza (o null = solo esta llamada).
  const telefono = tels.busqueda
  let r
  try {
    r = await deps.db.cancelar(local.id, fecha, telefono, { hora, call_id })
  } catch (e) {
    return falloSistema(local, 'cancelar', e)
  }
  if (
    !r || r.ok !== true || !Number.isInteger(r.canceladas) || r.canceladas < 0 || !Array.isArray(r.reservas) ||
    (r.opciones !== undefined && !Array.isArray(r.opciones))
  ) {
    return falloSistema(local, 'respuesta_rara', new Error('respuesta_rara'))
  }

  let reservas = r.reservas.filter((x) => x && typeof x === 'object')
  const opciones = (r.opciones ?? []).filter((x) => x && typeof x === 'object')
  let canceladas = r.canceladas
  const clave = call_id ? `${call_id}|${local.id}|${fecha}|${telefono ?? 'llamada'}|${tels.dictado ?? ''}|${hora ?? ''}` : null

  if (canceladas > 0) {
    for (const reserva of reservas) {
      avisarEnSegundoPlano({ deps, local, reserva, tipo: 'cancelada', ruta: RUTA, call_id, numero: numeroDeLlamada(llamada) })
    }
    apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: 'cancelacion' })
    if (clave) {
      canceladoEnLlamada.set(clave, { canceladas, reservas, ts: Date.now() })
      if (canceladoEnLlamada.size > 2000) canceladoEnLlamada.delete(canceladoEnLlamada.keys().next().value)
    }
  } else if (clave && canceladoEnLlamada.has(clave)) {
    ;({ canceladas, reservas } = canceladoEnLlamada.get(clave))
  }

  // Pide anular algo que NO es de esta llamada con un teléfono que no es el suyo: no se toca la
  // base por ese teléfono; el restaurante lo comprueba y la anula a mano.
  if (canceladas === 0 && !tels.deConfianza) {
    const dia = fechaHablada(fecha, ahora)
    const nombre = textoPlano(args.nombre, 120)
    const texto =
      `Quiere cancelar su reserva del ${dia}${hora ? ` a las ${hora}` : ''}` +
      `${nombre ? ` a nombre de ${nombre}` : ''}, teléfono ${tels.dictado}. ` +
      `Llama desde ${desdeDonde(llamada)}. Compruébelo y anúlela a mano.`
    const salio = await avisarUnaVez({
      clave: call_id ? `cancelar_otro_numero:${call_id}:${fecha}|${tels.dictado}` : null,
      enviar: () =>
        enviarConGuardia({
          deps, local, datos: { nombre, telefono: tels.dictado, recado: texto }, tipo: 'recado',
          ruta: RUTA, call_id, fase: 'aviso_cancelar_otro_numero', numero: numeroDeLlamada(llamada),
        }),
      ruta: RUTA,
      call_id,
      fase: 'aviso_cancelar_otro_numero',
    })
    return respuesta(
      200,
      {
        ok: true,
        canceladas: 0,
        reservas: [],
        opciones: [],
        pendiente_restaurante: salio,
        mensaje_para_agente: salio ? MENSAJE_CANCELAR_OTRO_NUMERO : MENSAJE_CANCELAR_OTRO_NUMERO_SIN_AVISO,
      },
      call_id
    )
  }

  const paraAgente = (xs) => xs.map((x) => reservaParaAgente(x, ahora))
  const lista = paraAgente(reservas)
  const listaOpciones = canceladas === 0 ? paraAgente(opciones) : []
  const leer = leerReservas
  const mensaje =
    canceladas > 0
      ? `Cancelada${canceladas > 1 ? 's' : ''}: ${leer(lista)}. Díselo al cliente tal cual.`
      : listaOpciones.length > 0
        ? `NO se ha cancelado nada todavía. Ese día tiene ${listaOpciones.length > 1 ? 'estas reservas' : 'esta reserva'}: ${leer(listaOpciones)}. Pregunta cuál quiere anular y vuelve a llamar a cancelar con su hora.`
        : telefono
          ? 'No hay ninguna reserva con ese teléfono ese día. NO digas que se ha cancelado nada. Pregunta si la reserva está a otro teléfono o en otro día.'
          : 'No hay ninguna reserva hecha en esta llamada ese día. NO digas que se ha cancelado nada. Pide el teléfono de la reserva y vuelve a llamar a cancelar con él (y el día).'

  return respuesta(200, { ok: true, canceladas, reservas: lista, opciones: listaOpciones, mensaje_para_agente: mensaje }, call_id)
}

export default cancelar
