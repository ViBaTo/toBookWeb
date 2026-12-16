// POST /retell/cambiar — cambiar UNA reserva en una sola operación (otro día, otra hora u otro
// número de personas).
//   args: { fecha_original_texto, hora_original?, fecha_texto, hora, comensales,
//           nombre?, telefono?, telefono_nuevo?, notas? }
//     fecha_original_texto / hora_original: la reserva que ya tiene (sin hora si solo hay una ese día)
//     fecha_texto / hora / comensales: cómo la quiere ahora (sin fecha_texto = el mismo día)
//     telefono: el de la reserva (misma regla de seguridad que cancelar)
//     telefono_nuevo: otro teléfono de contacto para la reserva nueva (opcional)
//   -> { ok:true, reserva_id, fecha, fecha_hablada, es_hoy, es_manana, hora, hora_hablada, comensales,
//        anterior:{fecha, fecha_hablada, hora, hora_hablada, comensales}, nota_apuntada?, contacto_guardado?,
//        mensaje_para_agente }
//   -> { ok:false, motivo, alternativas?, opciones?, pendiente_restaurante?, mensaje_para_agente }
//
// Por qué existe: antes el cambio eran dos pasos sueltos (cancelar y volver a reservar). Entre uno
// y otro otra llamada podía llevarse la mesa (el cliente se quedaba sin ninguna), y subir de 4 a 6
// en el mismo turno contaba sus propias 4 plazas como ocupadas. tobook_cambiar (SQL, sección 4b)
// lo hace en UNA transacción: cuenta el aforo del turno nuevo SIN la reserva vieja y, si cabe,
// anula la vieja e inserta la nueva; si no cabe, la vieja sigue intacta.
//
// Orden:
//   1) reglas del local para la NUEVA (cerrado, horario, grupo, antelación, pasado y turno
//      bloqueado, que es sin_aforo; los bloqueos se leen antes, y si no se pueden leer es un fallo
//      del sistema) sin tocar la base: si no vale, ok:false con ese motivo y la vieja sigue igual.
//      En un turno bloqueado no puede ENTRAR más gente, pero lo que ya está dentro se puede
//      mover dentro del turno o bajar de personas: la base recibe como aforo lo que ya hay en el
//      turno (aforoDeTurnoBloqueado) y, al contar sin la vieja, solo deja pasar lo que no suma.
//      El aforo NO se mira aquí (la ocupación leída incluye la reserva vieja y diría «lleno» de más): lo decide la
//      base, sin la vieja, en la misma transacción que el cambio.
//   2) db.cambiar (tobook_cambiar). La reserva vieja se busca solo por ESTA llamada o por el
//      teléfono de confianza (from_number). Con un teléfono dictado distinto, solo por la llamada;
//      si no está, recado al restaurante («quiere cambiar… llama desde…»).
//   3) ok:true -> UN aviso 'cambio' (antes -> después). Reintento de Retell (existente:true) ->
//      sin aviso nuevo, salvo que en esta llamada ya saliera un recado por fallo (la base pudo
//      hacer el cambio mientras cortábamos).
//   4) Mismo día, hora y personas con una NOTA nueva (alergia, trona…) o un CONTACTO nuevo
//      (telefono_nuevo u otro nombre): la base lo guarda en la reserva (sin_cambios +
//      notas_actualizadas / contacto_actualizado) y sale un aviso 'cambio' sin cambio de mesa
//      (solo_notas / solo_contacto). Si la base no dice que lo guardó (SQL sin este arreglo), va
//      al restaurante como recado y solo se dice «apuntado» si el recado salió: nunca se pierde.
//      Las reglas del paso 1 (antelación, horario…) son de un cambio de día, hora o personas: si
//      no se cumplen pero el pedido puede ser la misma reserva, la base actúa SOLO si ya es así
//      (solo_sin_cambios) y, si no, contesta requiere_reglas sin tocar nada.
//   En un cambio de verdad, las notas de antes se conservan y la nueva se añade (lo hace la base).
//
// REGLA QUE NO SE NEGOCIA: si algo falla o tarda, NUNCA ok:true. ok:false 'error', aviso 'recado'
// («quiere cambiar su reserva de X a Y, llámele») y un mensaje que no confirma nada.

import { resolverFecha, sumarDias } from '../lib/fechas.js'
import { leerTelefono, telefonoParaAviso } from '../lib/telefono.js'
import { comprobarHueco, calcularAlternativas } from '../lib/aforo.js'
import {
  abrir, respuesta, avisosEnviados, avisarUnaVez, enviarConGuardia, avisarEnSegundoPlano, apuntarAccionEnSegundoPlano, registrarFallo,
  alternativasTrasLleno, conHablada, leerBloqueos, aforoDeTurnoBloqueado,
  fechaHablada, horaPedida, comensalesPedidos, textoPlano, mensajeNoCabe, telefonosDeLlamada, desdeDonde, listaAlternativas,
  horaHablada, aLaHora, diaRelativo, diaParaDecir, reservaParaAgente, leerReservas,
} from '../lib/comun.js'
import { numeroDeLlamada } from '../lib/local.js'

const RUTA = '/retell/cambiar'
const DIAS_ALTERNATIVAS = 7

export const MENSAJE_CAMBIAR_ERROR =
  'Ha fallado el sistema. NO confirmes ningún cambio. Di al cliente que el restaurante ya tiene el aviso y le llamará para hacer el cambio.'
export const MENSAJE_CAMBIAR_ERROR_SIN_AVISO =
  'Ha fallado el sistema y el restaurante NO ha recibido el aviso. NO confirmes ningún cambio. Usa recado (tipo recado) con su nombre, teléfono, la reserva que tiene y cómo la quiere. Si recado responde ok:true, di que el restaurante le llamará para hacer el cambio; si no, pide disculpas y que vuelva a llamar más tarde.'
const MENSAJE_CAMBIAR_OTRO_NUMERO =
  'No puedo cambiarla desde aquí porque llama desde otro número. NO confirmes ningún cambio. Dile que se lo he pasado al restaurante y que ellos le llaman para cambiarla.'
const MENSAJE_CAMBIAR_OTRO_NUMERO_SIN_AVISO =
  'No puedo cambiarla desde aquí porque llama desde otro número, y el aviso al restaurante NO ha salido. NO confirmes ningún cambio. Usa recado (tipo recado) con su nombre, el teléfono de la reserva, la reserva que tiene y cómo la quiere. Si recado responde ok:true, di que el restaurante le llamará para cambiarla; si no, pide disculpas y que vuelva a llamar más tarde.'

const claveHuboFalloCambio = (call_id) => (call_id ? `hubo_fallo_cambio:${call_id}` : null)

export async function cambiar({ rawBody, headers, deps }) {
  const entrada = await abrir(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { llamada, ahora, referencia } = entrada
  const { call_id, args } = llamada
  const opcionesFecha = entrada.local ? { local: entrada.local } : {}

  const fechaOriginal = resolverFecha(args.fecha_original_texto, referencia, opcionesFecha)
  const textoFechaNueva = textoPlano(args.fecha_texto)
  const fecha = textoFechaNueva ? resolverFecha(textoFechaNueva, referencia, opcionesFecha) : fechaOriginal
  const horaOriginalDicha = textoPlano(args.hora_original, 20)
  const horaOriginal = horaPedida(args.hora_original)
  const tels = telefonosDeLlamada(llamada)
  const nombre = textoPlano(args.nombre, 120)
  const nuevo = {
    fecha,
    hora: horaPedida(args.hora) ?? textoPlano(args.hora, 20),
    comensales: comensalesPedidos(args.comensales) ?? textoPlano(args.comensales, 20),
    notas: textoPlano(args.notas),
  }

  // Textos para el agente y el restaurante: «sábado 12 de diciembre a las 14:00».
  const diaDe = (f, texto) => (f ? fechaHablada(f, ahora) : textoPlano(texto, 60) ?? 'sin día')
  // hablada: para el agente («a las nueve de la noche»); sin ella, para el restaurante («a las 21:00»).
  const antesTexto = (anterior, { hablada = false } = {}) => {
    const f = anterior?.fecha ?? fechaOriginal
    const h = horaPedida(anterior?.hora) ?? horaOriginal ?? horaOriginalDicha
    return `${diaDe(f, args.fecha_original_texto)}${h ? (hablada ? ` ${aLaHora(h)}` : ` a las ${h}`) : ''}`
  }
  const despuesTexto = () =>
    `${diaDe(fecha, args.fecha_texto ?? args.fecha_original_texto)}${nuevo.hora ? ` a las ${nuevo.hora}` : ''}` +
    `${nuevo.comensales ? `, ${nuevo.comensales} personas` : ''}`

  // Recado al restaurante (fallo del sistema u otro número): una vez por llamada y pedido; si al
  // local no le llega por ningún canal, a la guardia «*» (enviarConGuardia).
  async function recadoCambio(local, motivoClave, texto, telefono) {
    if (!local) return false
    return avisarUnaVez({
      clave: call_id && telefono ? `cambiar_${motivoClave}:${call_id}:${fechaOriginal ?? ''}|${horaOriginal ?? ''}>${fecha ?? ''}|${nuevo.hora ?? ''}|${nuevo.comensales ?? ''}|${telefono}` : null,
      enviar: () =>
        enviarConGuardia({
          deps, local, datos: { nombre, telefono, recado: texto }, tipo: 'recado',
          ruta: RUTA, call_id, fase: `aviso_recado_${motivoClave}`, numero: numeroDeLlamada(llamada),
        }),
      ruta: RUTA,
      call_id,
      fase: `aviso_recado_${motivoClave}`,
    })
  }

  async function falloSistema(local, fase, e, { dudosa = false } = {}) {
    if (fase !== 'buscar_local') registrarFallo(RUTA, call_id, fase, e) // ese ya lo registra abrir()
    const tel = telefonoParaAviso(textoPlano(args.telefono), llamada.from_number)
    const texto =
      `NO SE PUDO CAMBIAR (fallo del sistema). Quiere cambiar su reserva del ${antesTexto()} al ${despuesTexto()}. ` +
      (dudosa ? 'Puede que el cambio haya quedado hecho: compruébelo. ' : 'Su reserva de antes sigue como estaba. ') +
      'Llámele.'
    const salio = await recadoCambio(local, 'fallo', texto, tel.valido ? tel.telefono : null)
    const avisado = salio && tel.valido
    if (salio && call_id) avisosEnviados.set(claveHuboFalloCambio(call_id), true)
    return respuesta(
      200,
      { ok: false, motivo: 'error', mensaje_para_agente: avisado ? MENSAJE_CAMBIAR_ERROR : MENSAJE_CAMBIAR_ERROR_SIN_AVISO },
      call_id
    )
  }

  if (entrada.errorBase) return falloSistema(entrada.localConocido, 'buscar_local', entrada.errorBase)
  const { local } = entrada

  const noCambia = (motivo, extra = {}) =>
    respuesta(
      200,
      {
        ok: false,
        motivo,
        fecha: fecha ?? null,
        fecha_hablada: fecha ? fechaHablada(fecha, ahora) : null,
        alternativas: extra.alternativas ?? [],
        ...(extra.opciones ? { opciones: extra.opciones } : {}),
        ...(extra.pendiente ? { pendiente_restaurante: true } : {}),
        mensaje_para_agente: extra.mensaje,
      },
      call_id
    )
  // «Sigue teniendo su reserva de X» SOLO con una reserva que la base ha devuelto (sin_aforo):
  // si no se ha consultado, puede no existir o ser de otro teléfono, y afirmarla haría que el
  // cliente se presentase ese día (regla 1: si no se sabe, no se confirma).
  const sigue = (anterior) => `NO se ha cambiado nada: sigue teniendo su reserva del ${antesTexto(anterior, { hablada: true })}.`
  const SIN_COMPROBAR =
    'NO se ha cambiado nada. Su reserva actual NO se ha consultado: no le digas que la tiene ni que no la tiene.'

  if (!fechaOriginal || !fecha) {
    return noCambia('fecha_no_entendida', { mensaje: mensajeNoCabe('fecha_no_entendida') })
  }
  if (!tels.dictadoValido) {
    return noCambia('telefono_no_valido', { mensaje: mensajeNoCabe('telefono_no_valido') })
  }
  const telNuevoTexto = textoPlano(args.telefono_nuevo)
  const telNuevo = telNuevoTexto ? leerTelefono(telNuevoTexto) : null
  if (telNuevo && !telNuevo.valido) {
    return noCambia('telefono_no_valido', { mensaje: mensajeNoCabe('telefono_no_valido') })
  }
  if ((horaOriginalDicha && !horaOriginal) || !horaPedida(args.hora) || !comensalesPedidos(args.comensales)) {
    return noCambia('datos_invalidos', { mensaje: `${mensajeNoCabe('datos_invalidos')} ${SIN_COMPROBAR}` })
  }

  // 1) Reglas del local para la nueva (sin aforo: ese lo cuenta la base sin la reserva vieja).
  // Los turnos bloqueados (el agente no pasa por evaluar) se leen antes, para el mismo rango de
  // días que las alternativas: un turno bloqueado es sin_aforo y nunca sale como alternativa.
  let bloqueos
  try {
    bloqueos = await leerBloqueos(deps.db, local.id, fecha, sumarDias(fecha, DIAS_ALTERNATIVAS))
  } catch (e) {
    return falloSistema(local, 'bloqueos', e)
  }
  let regla
  try {
    regla = comprobarHueco(local, 0, nuevo, ahora, bloqueos)
  } catch (e) {
    return falloSistema(local, 'reglas', e)
  }
  if (regla.motivo === 'error') return falloSistema(local, 'reglas', new Error('reglas'))
  // Turno bloqueado con gente dentro: puede ser la misma reserva. Se deja decidir a la base con
  // el aforo de lo que ya hay (nunca más que el aforo real). Turno vacío: la vieja no está dentro,
  // así que no cabe nadie y mandan las reglas de abajo (sin_aforo, o solo_sin_cambios).
  let aforo = regla.turno?.aforo ?? null
  if (regla.bloqueado === true) {
    let ocupados
    try {
      ocupados = await aforoDeTurnoBloqueado(deps.db, local, fecha, regla.turno)
    } catch (e) {
      return falloSistema(local, 'ocupacion', e)
    }
    if (ocupados > 0) {
      aforo = ocupados
      regla = { cabe: true, turno: regla.turno, bloqueado: true }
    }
  }
  // Ni con el turno vacío cabe (sin_aforo aquí = más personas que el aforo entero) o lo impiden
  // las reglas: no se cambia nada. Alternativas si se pueden calcular.
  const respuestaReglas = async () => {
    const alternativas =
      regla.motivo === 'datos_invalidos' || regla.motivo === 'grupo_grande' ? [] : await alternativasDe(null)
    return noCambia(regla.motivo, {
      alternativas,
      mensaje: `${mensajeNoCabe(regla.motivo, { alternativas, local, para: 'cambiar' })} ${SIN_COMPROBAR}`,
    })
  }
  // Las reglas (antelación, horario, grupo…) son de un CAMBIO de día, hora o personas. Si el
  // pedido trae algo que añadir (nota, teléfono nuevo, nombre) y puede ser la MISMA reserva
  // (mismo día y misma hora; las personas solo las sabe la base), no se le aplican: la base
  // actúa solo si la reserva ya es así (solo_sin_cambios) y, si de verdad cambiaría, contesta
  // requiere_reglas sin tocar nada. Así una alergia avisada 45 minutos antes llega al
  // restaurante en vez de oír «hace falta más antelación» y que le propongan mover la reserva.
  // Sin nada que añadir, no hay nada que hacer en la misma reserva: mandan las reglas sin
  // tocar la base.
  let soloSinCambios = false
  if (!regla.cabe) {
    const algoQueAnadir = Boolean(nuevo.notas || telNuevo || nombre)
    const puedeSerLaMisma =
      algoQueAnadir && regla.motivo !== 'datos_invalidos' && fecha === fechaOriginal && (!horaOriginal || horaOriginal === nuevo.hora)
    if (!puedeSerLaMisma) return respuestaReglas()
    soloSinCambios = true
  }

  // 2) El cambio, en una sola operación.
  let r
  try {
    r = await deps.db.cambiar({
      local_id: local.id,
      call_id,
      telefono: tels.busqueda, // SOLO el de confianza; null = solo lo de esta llamada
      fecha_original: fechaOriginal,
      hora_original: horaOriginal,
      fecha,
      hora: nuevo.hora,
      comensales: nuevo.comensales,
      nombre,
      telefono_nuevo: telNuevo?.telefono ?? null,
      notas: nuevo.notas,
      aforo,
      desde: regla.turno?.desde ?? null,
      hasta: regla.turno?.hasta ?? null,
      ...(soloSinCambios ? { solo_sin_cambios: true } : {}),
    })
  } catch (e) {
    // Igual que reservar: solo un error de PostgREST con código asegura que se deshizo.
    const seguroQueNo = e?.name === 'ErrorBase' && typeof e.codigo === 'string' && /^http_\d{3}_[A-Za-z0-9]+$/.test(e.codigo)
    return falloSistema(local, 'cambiar', e, { dudosa: !seguroQueNo })
  }

  const paraAgente = (xs) =>
    (Array.isArray(xs) ? xs : [])
      .filter((x) => x && typeof x === 'object')
      .map((x) => reservaParaAgente(x, ahora))
  const leer = leerReservas

  // Con solo_sin_cambios: si la base dice que lo pedido SÍ cambiaría la reserva, mandan las
  // reglas (no se ha tocado nada). Un ok:true que no sea «ya es así» ni un reintento querría decir
  // que la base hizo un cambio que no debía: fallo del sistema (dudoso), nunca un «hecho».
  if (soloSinCambios) {
    if (r && r.ok === false && r.motivo === 'requiere_reglas') return respuestaReglas()
    if (r && r.ok === true && r.sin_cambios !== true && r.existente !== true) {
      return falloSistema(local, 'respuesta_rara', new Error('respuesta_rara'), { dudosa: true })
    }
  }

  if (r && r.ok === true && typeof r.reserva_id === 'string' && r.reserva_id !== '') {
    const anterior = r.anterior && typeof r.anterior === 'object' ? r.anterior : null
    const antes = anterior
      ? { fecha: anterior.fecha, hora: horaPedida(anterior.hora) ?? anterior.hora, comensales: anterior.comensales }
      : { fecha: fechaOriginal, hora: horaOriginal, comensales: null }
    const existente = r.existente === true
    const huboFallo = call_id ? avisosEnviados.has(claveHuboFalloCambio(call_id)) : false
    const telefonoReserva = textoPlano(r.telefono, 30) ?? telNuevo?.telefono ?? tels.busqueda ?? tels.dictado
    const nombreReserva = textoPlano(r.nombre, 120) ?? nombre
    const fh = fechaHablada(fecha, ahora)
    const cuerpo = (mensaje, extra = {}) =>
      respuesta(
        200,
        {
          ok: true,
          reserva_id: r.reserva_id,
          fecha,
          fecha_hablada: fh,
          ...diaRelativo(fecha, ahora),
          hora: nuevo.hora,
          hora_hablada: horaHablada(nuevo.hora),
          comensales: nuevo.comensales,
          anterior: {
            fecha: antes.fecha ?? null,
            fecha_hablada: antes.fecha ? fechaHablada(antes.fecha, ahora) : null,
            hora: antes.hora ?? null,
            hora_hablada: horaHablada(antes.hora),
            comensales: antes.comensales ?? null,
          },
          ...extra,
          mensaje_para_agente: mensaje,
        },
        call_id
      )
    const asi = `${diaParaDecir(fecha, ahora)} ${aLaHora(nuevo.hora)}, ${nuevo.comensales} personas`

    if (r.sin_cambios === true && (nuevo.notas || telNuevo || r.contacto_actualizado === true)) {
      // La reserva no cambia de día, hora ni personas, pero trae una nota nueva (B1) y/o un
      // contacto nuevo (teléfono u otro nombre). Cada cosa: guardada en la base, ya estaba, o la
      // base no dice que la guardó (SQL sin el arreglo) -> recado al restaurante: nunca se pierde
      // y nunca se dice «hecho» si no salió.
      let nota = null // 'apuntada' | 'ya_estaba' | 'sin_guardar'
      if (nuevo.notas) {
        if (r.notas_actualizadas === true || (r.notas_ya_estaban === true && huboFallo)) nota = 'apuntada'
        else if (r.notas_ya_estaban === true) nota = 'ya_estaba'
        else nota = 'sin_guardar'
      }
      let contacto = null // 'guardado' | 'ya_estaba' | 'sin_guardar'
      if (r.contacto_actualizado === true || (telNuevo && r.contacto_ya_estaba === true && huboFallo)) contacto = 'guardado'
      else if (telNuevo) contacto = r.contacto_ya_estaba === true ? 'ya_estaba' : 'sin_guardar'

      if (nota === 'apuntada' || contacto === 'guardado') {
        // La reserva cambió (nota o contacto): queda en la llamada. Repetirlo no duplica nada.
        apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: 'cambio' })
        const notaAviso = nota === 'apuntada' ? nuevo.notas : null
        const ca = r.contacto_anterior && typeof r.contacto_anterior === 'object' ? r.contacto_anterior : null
        const contactoAnterior =
          contacto === 'guardado' && ca ? [textoPlano(ca.nombre, 120), textoPlano(ca.telefono, 30)].filter(Boolean).join(' · ') : null
        const claveDatos = `datos:${call_id ?? ''}:${r.reserva_id}:${notaAviso ?? ''}|${contacto === 'guardado' ? `${nombreReserva ?? ''}|${telefonoReserva ?? ''}` : ''}`
        if (!avisosEnviados.has(claveDatos)) {
          avisosEnviados.set(claveDatos, true)
          avisarEnSegundoPlano({
            deps,
            local,
            reserva: {
              fecha, hora: nuevo.hora, comensales: nuevo.comensales, nombre: nombreReserva, telefono: telefonoReserva,
              notas: notaAviso, anterior: antes, solo_notas: true,
              ...(contacto === 'guardado' ? { solo_contacto: true, contacto_anterior: contactoAnterior } : {}),
            },
            tipo: 'cambio',
            ruta: RUTA,
            call_id,
          })
        }
      }

      // Lo que la base no dice que guardó va al restaurante como recado.
      let recadoSalio = null
      if (nota === 'sin_guardar' || contacto === 'sin_guardar') {
        const piezas = [
          nota === 'sin_guardar' ? `nota: ${nuevo.notas}` : null,
          contacto === 'sin_guardar' ? `nuevo teléfono de contacto: ${telNuevo.telefono}` : null,
        ].filter(Boolean)
        const texto = `Para la reserva${nombreReserva ? ` de ${nombreReserva}` : ''} del ${fh} a las ${nuevo.hora} (${nuevo.comensales} pers): ${piezas.join('; ')}`
        recadoSalio = await avisarUnaVez({
          clave: call_id ? `cambiar_datos:${call_id}:${r.reserva_id}:${piezas.join('|')}` : null,
          enviar: () =>
            enviarConGuardia({
              deps, local, datos: { nombre: nombreReserva, telefono: telefonoReserva, recado: texto }, tipo: 'recado',
              ruta: RUTA, call_id, fase: 'aviso_recado_nota', numero: numeroDeLlamada(llamada),
            }),
          ruta: RUTA,
          call_id,
          fase: 'aviso_recado_nota',
        })
      }

      const frases = []
      if (nota === 'apuntada') frases.push(`Nota APUNTADA en su reserva: «${nuevo.notas}».`)
      if (nota === 'ya_estaba') frases.push('Esa nota ya estaba apuntada en su reserva.')
      if (contacto === 'guardado') frases.push('Datos de contacto GUARDADOS en su reserva (el teléfono o el nombre nuevos).')
      if (contacto === 'ya_estaba') frases.push('Ese teléfono ya era el de contacto de su reserva.')
      const pasadas = [nota === 'sin_guardar' ? `la nota «${nuevo.notas}»` : null, contacto === 'sin_guardar' ? 'el teléfono nuevo' : null]
        .filter(Boolean)
        .join(' y ')
      if (pasadas && recadoSalio) frases.push(`Se ha pasado al restaurante ${pasadas}.`)
      if (pasadas && !recadoSalio) {
        frases.push(
          `NO se ha podido pasar al restaurante ${pasadas}: NO digas que está apuntado ni cambiado. Pide disculpas y que vuelva a llamar más tarde para decirlo.`
        )
      }
      const avisado = nota === 'apuntada' || contacto === 'guardado' ? ' El restaurante recibe el aviso.' : ''
      return cuerpo(`Su reserva sigue igual (${asi}). ${frases.join(' ')}${avisado} Díselo al cliente.`, {
        nota_apuntada: nota === 'apuntada' || nota === 'ya_estaba' || (nota === 'sin_guardar' && recadoSalio === true),
        ...(telNuevo || contacto ? { contacto_guardado: contacto === 'guardado' || contacto === 'ya_estaba' || (contacto === 'sin_guardar' && recadoSalio === true) } : {}),
      })
    }

    // Cambio hecho (no «ya era así»): queda en la llamada. Repetirlo no duplica nada.
    if (r.sin_cambios !== true) apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: 'cambio' })
    const claveCambio = `cambio:${call_id ?? ''}:${r.reserva_id}`
    if (r.sin_cambios !== true && !avisosEnviados.has(claveCambio) && (!existente || huboFallo)) {
      avisosEnviados.set(claveCambio, true)
      avisarEnSegundoPlano({
        deps,
        local,
        reserva: {
          fecha,
          hora: nuevo.hora,
          comensales: nuevo.comensales,
          nombre: nombreReserva,
          telefono: telefonoReserva,
          // Las de la base (las de antes · la nueva): el restaurante no pierde una alergia ya
          // apuntada. Sin ese dato (SQL viejo), la nueva.
          notas: textoPlano(r.notas) ?? nuevo.notas,
          anterior: antes,
        },
        tipo: 'cambio',
        ruta: RUTA,
        call_id,
      })
    }
    const mensaje =
      r.sin_cambios === true
        ? `Su reserva ya es así: ${asi}. No hacía falta cambiar nada; díselo al cliente.`
        : `Cambio HECHO y CONFIRMADO: ahora su reserva es ${asi}. La de antes (${antesTexto(antes, { hablada: true })}) ya está anulada. Díselo al cliente.`
    return cuerpo(mensaje)
  }

  if (r && r.ok === false && r.motivo === 'sin_aforo') {
    const alternativas = await alternativasDe(regla.turno)
    const alts = alternativas.length
      ? ` Ofrece estas alternativas: ${listaAlternativas(alternativas)}. Si quiere una, vuelve a llamar a cambiar (con la misma reserva original) con esa fecha y hora; NO uses reservar, porque su reserva actual seguiría en pie y tendría dos.`
      : ' NO uses reservar para esto. Si quiere, el restaurante le puede llamar (usa recado).'
    return noCambia('sin_aforo', { alternativas, mensaje: `No hay sitio a esa hora. ${sigue(r.anterior)}${alts}` })
  }

  if (r && r.ok === false && r.motivo === 'varias') {
    const opciones = paraAgente(r.opciones)
    return noCambia('varias', {
      opciones,
      mensaje: `NO se ha cambiado nada todavía. Ese día tiene estas reservas: ${leer(opciones)}. Pregunta cuál quiere cambiar y vuelve a llamar a cambiar con su hora (hora_original).`,
    })
  }

  if (r && r.ok === false && r.motivo === 'no_encontrada') {
    if (!tels.deConfianza) {
      // Con un teléfono que no es el suyo no se busca por teléfono: se lo pasa al restaurante.
      const texto =
        `Quiere cambiar su reserva del ${antesTexto()}${nombre ? ` a nombre de ${nombre}` : ''}, teléfono ${tels.dictado}, ` +
        `al ${despuesTexto()}. Llama desde ${desdeDonde(llamada)}. Compruébelo y llámele.`
      const salio = await recadoCambio(local, 'otro_numero', texto, tels.dictado)
      return noCambia('no_encontrada', {
        pendiente: salio,
        mensaje: salio ? MENSAJE_CAMBIAR_OTRO_NUMERO : MENSAJE_CAMBIAR_OTRO_NUMERO_SIN_AVISO,
      })
    }
    const opciones = paraAgente(r.opciones)
    return noCambia('no_encontrada', {
      ...(opciones.length ? { opciones } : {}),
      mensaje: opciones.length
        ? `NO se ha cambiado nada. A esa hora no tiene reserva; ese día tiene: ${leer(opciones)}. Pregunta cuál quiere cambiar y vuelve a llamar a cambiar con su hora.`
        : `No encuentro ninguna reserva suya el ${antesTexto(null, { hablada: true })}. NO se ha cambiado nada y NO confirmes nada. Pregunta si la reserva está a otro teléfono o en otro día.`,
    })
  }

  if (r && r.ok === false && r.motivo === 'ya_reservado_en_llamada') {
    // La vieja es de otra llamada y esta ya tiene otra reserva: dos por llamada no se soportan.
    const tel = telefonoParaAviso(textoPlano(args.telefono), llamada.from_number)
    const texto = `Quiere cambiar su reserva del ${antesTexto()} al ${despuesTexto()} (en esta llamada ya hizo otra reserva). Compruébelo y llámele.`
    const salio = await recadoCambio(local, 'dos_reservas', texto, tel.valido ? tel.telefono : null)
    return noCambia('ya_reservado_en_llamada', {
      pendiente: salio,
      mensaje: salio
        ? 'NO se ha cambiado nada y NO confirmes ningún cambio. En esta llamada ya hizo otra reserva; dile que el restaurante le llamará para hacer el cambio.'
        : MENSAJE_CAMBIAR_ERROR_SIN_AVISO,
    })
  }

  // Cualquier otra respuesta (null, {}, ok como texto, local_desconocido…): fallo del sistema.
  // Un ok:false explícito es un «no» seguro; lo demás, dudoso (pudo hacerse el cambio).
  return falloSistema(local, 'respuesta_rara', new Error('respuesta_rara'), { dudosa: !(r && r.ok === false) })

  // Alternativas para el día nuevo. Con `turnoLleno`, ese turno se da por lleno (la base dijo
  // sin_aforo). Si no se puede leer la ocupación, sin alternativas (nunca se inventan).
  async function alternativasDe(turnoLleno) {
    try {
      const filas = await deps.db.ocupacion(local.id, fecha, sumarDias(fecha, DIAS_ALTERNATIVAS))
      if (turnoLleno) return alternativasTrasLleno(local, filas, nuevo, turnoLleno, ahora, bloqueos)
      return conHablada(calcularAlternativas(local, filas, nuevo, ahora, 2, bloqueos), ahora)
    } catch {
      return []
    }
  }
}

export default cambiar
