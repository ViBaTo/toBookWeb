// POST /retell/reservar
//   args: { fecha_texto, hora, comensales, nombre, telefono?, notas? }
//   -> { ok:true, reserva_id, fecha, fecha_hablada, es_hoy, es_manana, hora, hora_hablada, comensales, mensaje_para_agente }
//   -> { ok:false, motivo, alternativas?, mensaje_para_agente }
//
// REGLA QUE NO SE NEGOCIA: si algo falla o tarda (base, red, respuesta rara), NUNCA ok:true.
// Sale ok:false, motivo:'error', y un aviso 'sin_confirmar' al restaurante (una vez por llamada y
// pedido). Si la base no contesta ni para saber qué local es, el aviso va a LOCALES_RESPALDO.
// Si al local no le llega por ningún canal, el mismo aviso va a la guardia «*» (enviarConGuardia).
// Si el fallo fue al GUARDAR y no se sabe si la base llegó a hacerlo (timeout, red, respuesta rara),
// el aviso lo dice («puede haber quedado guardada»): esa reserva ocuparía aforo sin que el
// restaurante lo sepa. Si después la misma llamada la recupera, sale además el aviso «nueva».
//
// UNA reserva por llamada: si esta llamada ya tiene una confirmada y pide otra distinta, sale
// ok:false 'ya_reservado_en_llamada' ANTES que cualquier «no hay sitio» (si no, quien sube de 4 a
// 6 oiría «lleno» porque su propia reserva cuenta). Para cambiarla, el agente usa /retell/cambiar
// (una sola operación). Dos reservas distintas en una llamada no se soportan en la fase 0: el
// restaurante le llamará (recado).

import { resolverFecha } from '../lib/fechas.js'
import { leerTelefono, telefonoParaAviso } from '../lib/telefono.js'
import {
  abrir, respuesta, evaluar, alternativasTrasLleno, avisosEnviados, avisarUnaVez, enviarConGuardia, avisarEnSegundoPlano, registrarFallo,
  claveSinConfirmar, claveHuboSinConfirmar, apuntarAccionEnSegundoPlano, guardarPendienteEnSegundoPlano, textoSinConfirmar,
  fechaHablada, horaPedida, comensalesPedidos, textoPlano, mensajeNoCabe, horaHablada, aLaHora, diaRelativo, diaParaDecir,
  MENSAJE_ERROR_RESERVA, MENSAJE_ERROR_SIN_AVISO, MENSAJE_SOLO_RECADOS, seGuardaLlamada,
} from '../lib/comun.js'
import { enSegundoPlano } from '../lib/pendientes.js'
import { numeroDeLlamada } from '../lib/local.js'

const RUTA = '/retell/reservar'

const MENSAJE_FALTA_TELEFONO =
  'No tengo su teléfono (llama con número oculto o sin número). NO confirmes nada. Pide un teléfono de contacto, cifra a cifra, y vuelve a llamar a reservar con él.'

export async function reservar({ rawBody, headers, deps }) {
  const entrada = await abrir(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { llamada, ahora, referencia } = entrada
  const { call_id, args } = llamada

  // Fecha resuelta contra el inicio de la llamada (ver referenciaDeLlamada en comun.js).
  const fecha = resolverFecha(args.fecha_texto, referencia, entrada.local ? { local: entrada.local } : {})
  const { telefono, valido: telefonoValido } = leerTelefono(textoPlano(args.telefono) ?? llamada.from_number)
  const pedido = {
    nombre: textoPlano(args.nombre, 120),
    telefono,
    fecha,
    hora: horaPedida(args.hora) ?? textoPlano(args.hora, 20),
    comensales: comensalesPedidos(args.comensales) ?? textoPlano(args.comensales, 20),
    notas: textoPlano(args.notas),
  }

  // Fallo del sistema: aviso sin_confirmar (una vez por llamada y pedido) y nunca ok:true.
  //   dudosa: la base pudo guardar la reserva antes de que cortáramos -> el aviso lo dice.
  //   El aviso lleva un teléfono al que se pueda llamar (el dictado o, si no vale, el de la
  //   llamada). Solo se da por avisado al restaurante si salió por algún canal Y con un teléfono
  //   útil; si no, el agente usa recado (MENSAJE_ERROR_SIN_AVISO).
  async function falloSistema(local, fase, e, { dudosa = false } = {}) {
    if (fase !== 'buscar_local') registrarFallo(RUTA, call_id, fase, e) // ese ya lo registra abrir()
    const tel = telefonoParaAviso(textoPlano(args.telefono), llamada.from_number)
    const datos = { ...pedido, telefono: tel.telefono, ...(dudosa ? { dudosa: true } : {}) }
    let avisado = false
    if (local) {
      // Sin teléfono útil no se deduplica: un reintento con el teléfono bueno debe volver a avisar.
      const salio = await avisarUnaVez({
        clave: tel.valido ? claveSinConfirmar(call_id, pedido) : null,
        // Si al local no le llega por ningún canal, a la guardia «*» (la reserva puede incluso
        // haber quedado guardada: dudosa).
        enviar: () =>
          enviarConGuardia({ deps, local, datos, tipo: 'sin_confirmar', ruta: RUTA, call_id, fase: 'aviso_sin_confirmar', numero: numeroDeLlamada(llamada) }),
        ruta: RUTA,
        call_id,
        fase: 'aviso_sin_confirmar',
      })
      avisado = salio && tel.valido
      if (salio && call_id) avisosEnviados.set(claveHuboSinConfirmar(call_id), true)
      // El restaurante tiene que llamarle: queda en la llamada y en sus pendientes (en segundo
      // plano; misma clave que el aviso, así el recado sin_confirmar del agente no lo repite).
      if (avisado) {
        apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: 'sin_confirmar' })
        guardarPendienteEnSegundoPlano({
          deps, ruta: RUTA, call_id, local, tipo: 'sin_confirmar', nombre: pedido.nombre, telefono: tel.telefono,
          texto: textoSinConfirmar(datos), clave: claveSinConfirmar(call_id, pedido),
        })
      }
    }
    return respuesta(
      200,
      {
        ok: false,
        motivo: 'error',
        mensaje_para_agente: avisado ? MENSAJE_ERROR_RESERVA : MENSAJE_ERROR_SIN_AVISO,
      },
      call_id
    )
  }

  // Local en impago, de baja o desactivado: no se reserva ni se mira el aforo; el agente toma recado.
  if (entrada.soloRecados) return respuesta(200, { ok: false, motivo: 'error', mensaje_para_agente: MENSAJE_SOLO_RECADOS }, call_id)
  // abrir() ya registró el fallo (base caída, número sin local, local sin destino de aviso).
  if (entrada.errorBase) return falloSistema(entrada.localConocido, 'buscar_local', entrada.errorBase)
  const { local } = entrada

  const noCabe = (motivo, extra = {}) =>
    respuesta(
      200,
      {
        ok: false,
        motivo,
        fecha: fecha ?? null,
        fecha_hablada: fecha ? fechaHablada(fecha, ahora) : null,
        alternativas: extra.alternativas ?? [],
        ...(extra.reserva ? { reserva: extra.reserva } : {}),
        mensaje_para_agente: extra.mensaje ?? mensajeNoCabe(motivo, { alternativas: extra.alternativas, local }),
      },
      call_id
    )

  if (!fecha) return noCabe('fecha_no_entendida')
  if (!telefonoValido) {
    // Sin teléfono dictado y la llamada no trae un número de una persona (número oculto, llamada
    // web): no hay a quién devolver la llamada. Se pide; nunca se guarda el pseudo-número.
    return noCabe('telefono_no_valido', textoPlano(args.telefono) ? {} : { mensaje: MENSAJE_FALTA_TELEFONO })
  }
  if (!pedido.nombre) return noCabe('falta_nombre')
  if (!horaPedida(args.hora) || !comensalesPedidos(args.comensales)) return noCabe('datos_invalidos')

  const ev = await evaluar(deps.db, local, pedido, ahora)
  if (ev.estado === 'error') return falloSistema(local, ev.fase, ev.error)
  if (ev.estado === 'no_cabe') {
    // «Lleno» según la ocupación leída: antes de decirlo, ¿esta llamada ya tiene reserva? Si es
    // otra -> ya_reservado_en_llamada (que use cambiar); si es esta misma (reintento de Retell
    // después de guardar) -> es la suya, no «no hay sitio». Lo dice la base (solo lectura); si no
    // contesta, se queda en sin_aforo (que tampoco confirma nada).
    if (ev.motivo === 'sin_aforo' && call_id) {
      const previa = await reservaPreviaDeLlamada()
      if (previa) return responder(previa)
    }
    return noCabe(ev.motivo, { alternativas: ev.alternativas })
  }

  let r
  try {
    r = await deps.db.reservar({
      local_id: local.id,
      fecha,
      hora: pedido.hora,
      comensales: pedido.comensales,
      nombre: pedido.nombre,
      telefono,
      notas: pedido.notas,
      call_id,
      aforo: ev.turno.aforo,
      desde: ev.turno.desde,
      hasta: ev.turno.hasta,
    })
  } catch (e) {
    // Solo un error de PostgREST CON código (SQLSTATE o PGRST…, db.js lo pone como
    // http_<status>_<código>) garantiza que la transacción se deshizo. Un 502/504/52x de la
    // pasarela (Supabase, Cloudflare) sin ese código, un timeout, un corte de red o una
    // respuesta ilegible no lo garantizan: pudo quedar guardada -> aviso «dudosa».
    const seguroQueNo = e?.name === 'ErrorBase' && typeof e.codigo === 'string' && /^http_\d{3}_[A-Za-z0-9]+$/.test(e.codigo)
    return falloSistema(local, 'guardar', e, { dudosa: !seguroQueNo })
  }

  return responder(r)

  async function reservaPreviaDeLlamada() {
    if (typeof deps.db.reservaDeLlamada !== 'function') return null
    try {
      const v = await deps.db.reservaDeLlamada({
        local_id: local.id, call_id, fecha, hora: pedido.hora, comensales: pedido.comensales,
      })
      const esLaMisma = v?.ok === true && typeof v.reserva_id === 'string' && v.reserva_id !== '' && v.existente === true
      const esOtra = v?.ok === false && v.motivo === 'ya_reservado_en_llamada'
      return esLaMisma || esOtra ? v : null
    } catch (e) {
      registrarFallo(RUTA, call_id, 'reserva_de_llamada', e)
      return null
    }
  }

  function responder(r) {
    if (r && r.ok === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') {
      const existente = r.existente === true
      // Aviso «nueva»: una vez por RESERVA (no por llamada: si el cliente cancela y vuelve a
      // reservar en la misma llamada, la segunda reserva también se avisa).
      //   existente:false -> reserva recién creada: se avisa.
      //   existente:true  -> reintento de la misma reserva: solo se avisa si en esta llamada salió
      //                      un sin_confirmar (la base guardó pero cortamos) y aún no se avisó.
      const claveNueva = `nueva:${call_id ?? ''}:${r.reserva_id}`
      const huboSinConfirmar = call_id ? avisosEnviados.has(claveHuboSinConfirmar(call_id)) : false
      if (!avisosEnviados.has(claveNueva) && (!existente || huboSinConfirmar)) {
        avisosEnviados.set(claveNueva, true)
        // No retrasa la respuesta, pero si no sale se reintenta y acaba en la guardia (comun.js).
        avisarEnSegundoPlano({ deps, local, reserva: { ...pedido, fecha, telefono }, tipo: 'nueva', ruta: RUTA, call_id, numero: numeroDeLlamada(llamada) })
        // WhatsApp de confirmación al cliente (pieza 6), con la misma regla de «una vez por reserva».
        // Las simulaciones de Retell ('playground') no mandan nada. Si no sale, el cliente ya oyó
        // la confirmación en la llamada: se registra y se sigue (sin reintentos ni guardia).
        if (typeof deps.whatsapp === 'function' && seGuardaLlamada(call_id)) {
          const datosWhatsapp = { ...pedido, fecha, telefono }
          enSegundoPlano(
            (async () => {
              try {
                await deps.whatsapp(local, datosWhatsapp)
              } catch (e) {
                registrarFallo(RUTA, call_id, 'whatsapp_confirmacion', e)
              }
            })()
          )
        }
      }
      // Queda en la llamada (tobook_llamadas.acciones). Repetirlo no duplica nada.
      apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: 'reserva' })
      const fh = fechaHablada(fecha, ahora)
      return respuesta(
        200,
        {
          ok: true,
          reserva_id: r.reserva_id,
          fecha,
          fecha_hablada: fh,
          ...diaRelativo(fecha, ahora),
          hora: pedido.hora,
          hora_hablada: horaHablada(pedido.hora),
          comensales: pedido.comensales,
          mensaje_para_agente: `Reserva CONFIRMADA: ${diaParaDecir(fecha, ahora)} ${aLaHora(pedido.hora)}, ${pedido.comensales} personas, a nombre de ${pedido.nombre}. Ya puedes confirmársela al cliente.`,
        },
        call_id
      )
    }

    if (r && r.ok === false && r.motivo === 'sin_aforo') {
      const alternativas = alternativasTrasLleno(local, ev.filas, pedido, ev.turno, ahora, ev.bloqueos)
      return noCabe('sin_aforo', { alternativas })
    }

    if (r && r.ok === false && r.motivo === 'ya_reservado_en_llamada') {
      const previa = r.reserva && typeof r.reserva === 'object' ? r.reserva : null
      const hora = horaPedida(previa?.hora) ?? previa?.hora
      const reserva = previa
        ? { fecha: previa.fecha, fecha_hablada: fechaHablada(previa.fecha, ahora), hora, hora_hablada: horaHablada(hora), comensales: previa.comensales }
        : undefined
      const detalle = reserva ? ` (${reserva.fecha_hablada} ${aLaHora(reserva.hora)}, ${reserva.comensales} personas)` : ''
      return noCabe('ya_reservado_en_llamada', {
        reserva,
        mensaje:
          `En esta llamada ya hay una reserva hecha${detalle}. NO confirmes otra. ` +
          'Si el cliente quiere CAMBIARLA (otro día, otra hora u otro número de personas), usa la función cambiar con esa reserva como la original: es una sola operación y, si no cabe, conserva la que tiene. ' +
          'Si de verdad quiere DOS reservas distintas, no se pueden hacer en la misma llamada: usa recado con su nombre, teléfono, día, hora y personas de la segunda y, SOLO si recado devuelve ok:true, di que el restaurante le llamará para la segunda. Si recado no devuelve ok:true, NO lo prometas: pide disculpas y que vuelva a llamar más tarde.',
      })
    }

    // Cualquier otra respuesta (null, {}, ok como texto, sin reserva_id, local_desconocido…).
    // La base contestó al guardar pero no con algo entendible: no se sabe si guardó.
    // Un ok:false explícito (p. ej. local_desconocido) es un «no» seguro; lo demás, dudoso.
    return falloSistema(local, 'respuesta_rara', new Error('respuesta_rara'), { dudosa: !(r && r.ok === false) })
  }
}

export default reservar
