// Tipos de la base «tobook» (esquema public, lo que lee el panel).
// Lo genera `supabase gen types typescript --local` en la CI (trabajo «navegador»); si no coincide,
// la CI sube el generado como artefacto «tipos» y falla: se baja y se sustituye este fichero.
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

type Tabla<R> = { Row: R; Insert: Partial<R>; Update: Partial<R>; Relationships: [] }

export type Database = {
  public: {
    Tables: {
      tobook_cuentas: Tabla<{ id: string; nombre: string; creado_en: string }>
      tobook_miembros: Tabla<{
        id: string
        usuario_id: string
        cuenta_id: string
        papel: string
        local_id: string | null
        email: string | null
        creado_en: string
      }>
      tobook_locales: Tabla<{
        id: string
        nombre: string
        cuenta_id: string | null
        estado: string
        activo: boolean
        turnos: Json
        dias_cerrados: string[]
        grupo_max: number
        antelacion_min_minutos: number
        nombre_hablado: string | null
        direccion: string | null
        telefono_aviso: string | null
        email_aviso: string | null
        creado_en: string
      }>
      tobook_reservas: Tabla<{
        id: string
        local_id: string
        fecha: string
        hora: string
        comensales: number
        nombre: string
        telefono: string | null
        notas: string | null
        estado: string
        origen: string
        no_presentado: boolean
        call_id: string | null
        sustituye_a: string | null
        creada_por: string | null
        creado_en: string
        cancelada_en: string | null
      }>
      tobook_llamadas: Tabla<{
        call_id: string
        local_id: string | null
        tipo: string | null
        desde: string | null
        a: string | null
        inicio: string | null
        fin: string | null
        duracion_s: number | null
        acciones: string[]
        resumen: string | null
        audio_url: string | null
        creado_en: string
      }>
      tobook_pendientes: Tabla<{
        id: string
        local_id: string
        tipo: string
        nombre: string | null
        telefono: string | null
        texto: string
        call_id: string | null
        atendido_en: string | null
        atendido_por: string | null
        creado_en: string
      }>
      tobook_bloqueos: Tabla<{
        id: string
        local_id: string
        fecha: string
        desde: string
        hasta: string
        creado_por: string | null
        creado_en: string
      }>
    }
    Views: { [_ in never]: never }
    Functions: {
      tobook_buscar_reservas: {
        Args: { p_local: string; p_texto: string; p_limite?: number }
        Returns: Database['public']['Tables']['tobook_reservas']['Row'][]
      }
      tobook_resumen_mes: { Args: { p_local: string; p_mes: string }; Returns: Json }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
