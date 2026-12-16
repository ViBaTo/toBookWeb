export function personas(n: number): string {
  return n === 1 ? '1 persona' : `${n} personas`
}

const MOTIVOS: Record<string, string> = {
  cerrado: 'Ese día está cerrado.',
  fuera_de_horario: 'A esa hora no hay turno.',
  pasado: 'Esa hora ya ha pasado.',
  grupo_grande: 'Pasa del grupo máximo.',
  poca_antelacion: 'Queda menos tiempo del que pides de antelación.',
  local_no_activo: 'Este local no está activo.',
  no_encontrada: 'Esta reserva ha cambiado. Te enseñamos cómo está ahora.',
  cambiada: 'Esta reserva ha cambiado. Te enseñamos cómo está ahora.',
  ya_guardada: 'Esta reserva ha cambiado. Te enseñamos cómo está ahora.',
  falta_nombre: 'Falta el nombre.',
  telefono_no_valido: 'Ese teléfono no parece correcto.',
  telefono_obligatorio: 'Esta reserva necesita un teléfono.',
}

export function textoDeMotivo(motivo: string): string {
  return MOTIVOS[motivo] ?? 'No se ha podido guardar. Inténtalo otra vez.'
}

export type Aviso = { titulo: string; lineas: string[] }

export function avisoDeAforo(o: { ocupados: number; aforo: number; comensales: number; turno: string; bloqueado?: boolean; esHoy?: boolean }): Aviso {
  const turno = o.turno.toLowerCase()
  if (o.bloqueado) {
    const cuando = o.esHoy === false ? ' de ese día' : ' de hoy'
    return {
      titulo: 'Turno bloqueado',
      lineas: [`La ${turno}${cuando} está bloqueada: el agente no da mesa. Si quieres, guárdala igualmente.`],
    }
  }
  const total = o.ocupados + o.comensales
  const pasa = total - o.aforo
  const quien = o.comensales === 1 ? 'con esta persona' : `con estas ${o.comensales} personas`
  return {
    titulo: 'Pasa del aforo',
    lineas: [
      `Con esta mesa, la ${turno} queda en ${total} de ${o.aforo}`,
      `En la ${turno} ya hay ${o.ocupados} de ${o.aforo}; ${quien} se pasa en ${pasa}.`,
      'Tú conoces tu sala: si te cabe, guárdala igualmente.',
    ],
  }
}

export function avisoDeRegla(motivo: string, local: { grupo_max?: number }): Aviso | null {
  if (motivo === 'grupo_grande') {
    return { titulo: 'Grupo grande', lineas: [`Pasa del grupo máximo de ${local.grupo_max}. Si te cabe, guárdala igualmente.`] }
  }
  if (motivo === 'poca_antelacion') {
    return { titulo: 'Poca antelación', lineas: ['Queda menos de la antelación mínima. Si te viene bien, guárdala igualmente.'] }
  }
  return null
}
