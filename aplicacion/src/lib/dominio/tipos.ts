// Formas de los datos tal como llegan de la base (lo que usa la lógica del panel).

export type TurnoBase = { dias: number[]; desde: string; hasta: string; aforo: number }

export type LocalReglas = {
  turnos: TurnoBase[]
  dias_cerrados: string[]
  grupo_max?: number
  antelacion_min_minutos?: number
}

export type Local = LocalReglas & {
  id: string
  nombre: string
  estado: string
  activo: boolean
}

export type EstadoReserva = 'confirmada' | 'cancelada' | 'sin_confirmar'

export type Reserva = {
  id: string
  local_id?: string
  fecha: string
  hora: string
  comensales: number
  nombre: string
  telefono: string | null
  notas: string | null
  estado: EstadoReserva | string
  origen: 'agente' | 'personal' | 'enlace' | string
  no_presentado: boolean
  call_id: string | null
  sustituye_a: string | null
  creado_en?: string
  cancelada_en?: string | null
  /** Recordatorio por WhatsApp (supabase/tobook_recordatorios.sql). */
  recordatorio_estado?: 'enviando' | 'enviado' | 'fallo' | string | null
  respuesta_cliente?: 'voy' | 'cambiar' | 'no_voy' | string | null
  respuesta_en?: string | null
}

export type Bloqueo = { fecha: string; desde: string; hasta: string }

export type Pendiente = {
  id: string
  tipo: 'recado' | 'sin_confirmar' | 'whatsapp' | string
  nombre: string | null
  telefono: string | null
  texto: string
  call_id: string | null
  atendido_en: string | null
  creado_en: string
}

export type Llamada = {
  call_id: string
  local_id: string | null
  tipo: string | null
  inicio: string | null
  creado_en: string
  duracion_s: number | null
  acciones: string[]
}
