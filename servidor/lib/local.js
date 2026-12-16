// De qué local es una llamada (diseño 4.1: un solo agente para todos; el número marcado decide).
//
//   localDeLlamada(llamada, deps) -> Promise<{ local, via: 'numero'|'metadata'|'pruebas'|null }>
//     llamada = extraerLlamada(payload) (servidor/lib/retell.js); deps = { db, env }
//
// Orden (y solo este):
//   1. Llamada de teléfono con número marcado (call_type 'phone_call' + to_number): el local de ese
//      número en tobook_numeros. Si el número no es de ningún local, NO se mira nada más: la metadata
//      de una llamada de teléfono la pone nuestro aviso de llamada entrante con ese mismo número.
//   2. Si no (llamada web): metadata.local_id, que pone el servidor al abrir la llamada web.
//   3. Solo con el agente de pruebas (env.RETELL_AGENTE_PRUEBAS): variables.local_id (las pruebas
//      simuladas de Retell pasan el local en las variables). Con cualquier otro agente, las
//      variables NO deciden el local: las puede rellenar quien lanza la llamada.
//   4. Nada -> { local: null, via: null }.
// El local NUNCA sale de los args (los rellena el LLM con lo que diga el cliente).
// Si la base falla, el error sube: quien llama decide (nunca reserva a ciegas).

const texto = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/** Número marcado de una llamada de teléfono, o null (llamada web, sin número). */
export function numeroDeLlamada(llamada) {
  return llamada?.call_type === 'phone_call' ? texto(llamada?.to_number) : null
}

export async function localDeLlamada(llamada, deps) {
  const db = deps?.db
  const env = deps?.env ?? {}
  const nada = { local: null, via: null }

  const numero = numeroDeLlamada(llamada)
  if (numero) {
    const local = await db.obtenerLocalPorNumero(numero)
    return local ? { local, via: 'numero' } : nada
  }

  const deMetadata = texto(llamada?.metadata?.local_id)
  if (deMetadata) {
    const local = await db.obtenerLocalPorId(deMetadata)
    return local ? { local, via: 'metadata' } : nada
  }

  const agentePruebas = texto(env.RETELL_AGENTE_PRUEBAS)
  const deVariables = texto(llamada?.variables?.local_id)
  if (agentePruebas && deVariables && texto(llamada?.agent_id) === agentePruebas) {
    const local = await db.obtenerLocalPorId(deVariables)
    return local ? { local, via: 'pruebas' } : nada
  }

  return nada
}
