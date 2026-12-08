// POST /retell/recado — camino de emergencia: NO toca reservas en la base.
//   args: { nombre, telefono?, texto, tipo?: 'recado'|'sin_confirmar', fecha_texto?, hora?, comensales? }
//   -> { ok: true|false, motivo?, mensaje_para_agente }   ok:true si salió al menos un canal (SMS o correo).
// Sin un teléfono al que devolver la llamada (llamada web sin número dictado, número oculto, número
// dictado que no vale) NO se manda nada: ok:false motivo 'telefono_no_valido' y el agente lo pide.
// Un aviso sin forma de contacto no le sirve al restaurante y el cliente creería que le llamarán.
// Cada recado sale UNA vez por llamada y contenido (tipo, nombre, teléfono, texto…): si Retell o el
// agente lo repiten, el restaurante no recibe tres SMS iguales; la respuesta es la misma (ok:true).
// Lo usa el agente para recados (proveedores, quejas, eventos) y cuando reservar falla o tarda.
// Un tipo distinto de 'sin_confirmar' se manda como 'recado': el agente nunca puede generar un
// aviso de reserva «nueva» ni «cancelada» (sería una confirmación falsa).
// Si la base no contesta al buscar el local, se avisa con los datos de respaldo de ese agente
// (memoria del proceso o la variable LOCALES_RESPALDO): este camino no depende de la base.
// El sin_confirmar se deduplica por llamada Y contenido (día, hora, personas): si el cliente
// cambia de hora tras un fallo, el restaurante recibe también el pedido nuevo.

import { createHash } from 'node:crypto'
import { resolverFecha } from '../lib/fechas.js'
import { telefonoParaAviso } from '../lib/telefono.js'
import {
  abrir, respuesta, avisosEnviados, avisarUnaVez, enviarConGuardia, horaPedida, comensalesPedidos, textoPlano,
  claveSinConfirmar, claveHuboSinConfirmar, apuntarAccionEnSegundoPlano, guardarPendienteEnSegundoPlano, textoSinConfirmar,
} from '../lib/comun.js'
import { numeroDeLlamada } from '../lib/local.js'

const RUTA = '/retell/recado'

const normal = (v) => (v === null || v === undefined ? '' : String(v).trim().toLowerCase().replace(/\s+/g, ' '))
const claveRecado = (call_id, a) =>
  call_id ? `recado:${call_id}:${createHash('sha256').update([a.nombre, a.telefono, a.recado].map(normal).join('\u0000')).digest('hex')}` : null

export async function recado({ rawBody, headers, deps }) {
  const entrada = await abrir(RUTA, { rawBody, headers, deps })
  if (entrada.fin) return entrada.fin
  const { llamada, referencia } = entrada
  const { call_id, args } = llamada
  const local = entrada.local ?? entrada.localConocido

  if (!local) {
    return respuesta(
      200,
      {
        ok: false,
        motivo: 'error',
        mensaje_para_agente:
          'No se ha podido avisar al restaurante. NO confirmes nada. Pide disculpas y di al cliente que vuelva a llamar más tarde.',
      },
      call_id
    )
  }

  const tipo = args.tipo === 'sin_confirmar' ? 'sin_confirmar' : 'recado'
  // Teléfono al que el restaurante pueda llamar: el dictado si vale; si no, el de la llamada.
  const tel = telefonoParaAviso(textoPlano(args.telefono), llamada.from_number)
  if (!tel.valido) {
    return respuesta(
      200,
      {
        ok: false,
        motivo: 'telefono_no_valido',
        mensaje_para_agente: textoPlano(args.telefono)
          ? 'El teléfono no es válido y NO se ha pasado nada al restaurante. NO prometas que le llamarán. Pide el teléfono otra vez, cifra a cifra, y vuelve a llamar a recado con él.'
          : 'No tengo un teléfono al que puedan devolverle la llamada (llama sin número o con número oculto) y NO se ha pasado nada al restaurante. NO prometas que le llamarán. Pide el teléfono, cifra a cifra, y vuelve a llamar a recado con él.',
      },
      call_id
    )
  }
  const telefono = tel.telefono
  const texto = textoPlano(args.texto, 1000)
  const fechaTexto = textoPlano(args.fecha_texto, 60)
  const fecha = fechaTexto ? resolverFecha(fechaTexto, referencia, { local }) : null

  const aviso = { nombre: textoPlano(args.nombre, 120), telefono, recado: texto }
  if (tipo === 'sin_confirmar') {
    aviso.fecha = fecha
    aviso.hora = horaPedida(args.hora) ?? textoPlano(args.hora, 20)
    aviso.comensales = comensalesPedidos(args.comensales) ?? textoPlano(args.comensales, 20)
    const notas = [fechaTexto && !fecha ? `Día dicho: ${fechaTexto}` : null, texto].filter(Boolean).join(' · ')
    aviso.notas = notas || null
  }

  // Si reservar (o un recado anterior) ya mandó ESTE mismo pedido sin confirmar, no se repite.
  // Un recado se repite solo si cambia algo de lo que lleva (mismo call_id + mismo contenido = uno).
  const clave = tipo === 'sin_confirmar' ? claveSinConfirmar(call_id, aviso) : claveRecado(call_id, aviso)
  const MENSAJE_OK =
    tipo === 'sin_confirmar'
      ? 'Aviso enviado al restaurante. NO confirmes la reserva; di al cliente que el restaurante le llamará para confirmarla.'
      : 'Recado enviado al restaurante. Di al cliente que se lo has pasado y que, si hace falta, le llamarán.'
  // Recado que llegó al restaurante: queda en la llamada (acciones) y en los pendientes del local,
  // en segundo plano y sin cambiar la respuesta. Misma clave que el aviso: una repetición (o el
  // «sin confirmar» que ya mandó reservar) no deja otra fila.
  const dejarConstancia = () => {
    apuntarAccionEnSegundoPlano({ deps, ruta: RUTA, call_id, local, accion: tipo })
    guardarPendienteEnSegundoPlano({
      deps, ruta: RUTA, call_id, local, tipo, nombre: aviso.nombre, telefono,
      texto: tipo === 'sin_confirmar' ? textoSinConfirmar(aviso) : aviso.recado ?? 'Recado sin texto: llámele.',
      clave,
    })
  }

  // Ya salió (repetición): misma respuesta que la primera vez, sin volver a mandarlo.
  if (clave && avisosEnviados.has(clave)) {
    dejarConstancia()
    return respuesta(200, { ok: true, mensaje_para_agente: MENSAJE_OK }, call_id)
  }

  // Mismo mecanismo que reservar: si ese aviso está saliendo ahora mismo, se espera su resultado.
  const salio = await avisarUnaVez({
    clave,
    // Si al local no le llega por ningún canal, a la guardia «*»: el recado es el último recurso
    // cuando todo lo demás falló, tiene que llegar a alguien.
    enviar: () =>
      enviarConGuardia({ deps, local, datos: aviso, tipo, ruta: RUTA, call_id, fase: `aviso_${tipo}`, numero: numeroDeLlamada(llamada) }),
    ruta: RUTA,
    call_id,
    fase: `aviso_${tipo}`,
  })
  if (salio && tipo === 'sin_confirmar' && call_id) avisosEnviados.set(claveHuboSinConfirmar(call_id), true)
  if (salio) dejarConstancia()

  const mensaje = salio
    ? MENSAJE_OK
    : 'No se ha podido avisar al restaurante. NO confirmes nada. Pide disculpas y di al cliente que vuelva a llamar más tarde.'
  return respuesta(200, { ok: salio, mensaje_para_agente: mensaje }, call_id)
}

export default recado
