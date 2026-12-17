
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "tobook_bloqueos": {
                  Row: {
                    "creado_en": string,"creado_por": string | null,"desde": string,"fecha": string,"hasta": string,"id": string,"local_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "creado_en"?: string,"creado_por"?: string | null,"desde": string,"fecha": string,"hasta": string,"id"?: string,"local_id": string
                  }
                  Update: {
                    "creado_en"?: string,"creado_por"?: string | null,"desde"?: string,"fecha"?: string,"hasta"?: string,"id"?: string,"local_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_bloqueos_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_contactos_notas": {
                  Row: {
                    "actualizado_en": string,"actualizado_por": string | null,"local_id": string,"nota": string,"telefono": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actualizado_en"?: string,"actualizado_por"?: string | null,"local_id": string,"nota": string,"telefono": string
                  }
                  Update: {
                    "actualizado_en"?: string,"actualizado_por"?: string | null,"local_id"?: string,"nota"?: string,"telefono"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_contactos_notas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_cuentas": {
                  Row: {
                    "creado_en": string,"id": string,"nombre": string
                  }
                  ComputedFields: never
                  Insert: {
                    "creado_en"?: string,"id"?: string,"nombre": string
                  }
                  Update: {
                    "creado_en"?: string,"id"?: string,"nombre"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tobook_llamadas": {
                  Row: {
                    "a": string | null,"acciones": (string)[],"audio_url": string | null,"call_id": string,"creado_en": string,"desde": string | null,"duracion_s": number | null,"fin": string | null,"inicio": string | null,"local_id": string | null,"motivo_fin": string | null,"resumen": string | null,"sentimiento": string | null,"telefono_norm": string | null,"tipo": string | null,"transcripcion": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "a"?: string | null,"acciones"?: (string)[],"audio_url"?: string | null,"call_id": string,"creado_en"?: string,"desde"?: string | null,"duracion_s"?: number | null,"fin"?: string | null,"inicio"?: string | null,"local_id"?: string | null,"motivo_fin"?: string | null,"resumen"?: string | null,"sentimiento"?: string | null,"telefono_norm"?: never,"tipo"?: string | null,"transcripcion"?: Json | null
                  }
                  Update: {
                    "a"?: string | null,"acciones"?: (string)[],"audio_url"?: string | null,"call_id"?: string,"creado_en"?: string,"desde"?: string | null,"duracion_s"?: number | null,"fin"?: string | null,"inicio"?: string | null,"local_id"?: string | null,"motivo_fin"?: string | null,"resumen"?: string | null,"sentimiento"?: string | null,"telefono_norm"?: never,"tipo"?: string | null,"transcripcion"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_llamadas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_locales": {
                  Row: {
                    "activo": boolean,"antelacion_min_minutos": number,"como_llegar": string | null,"creado_en": string,"cuenta_id": string | null,"dias_cerrados": (string)[],"direccion": string | null,"email_aviso": string | null,"estado": string,"extras": string | null,"extras_lista": (string)[],"grupo_max": number,"horario_hablado": string | null,"id": string,"nombre": string,"nombre_hablado": string | null,"numero_agente": string | null,"operador": string | null,"programa_reservas": string | null,"retell_agent_id": string | null,"telefono_aviso": string | null,"telefono_publico": string | null,"turnos": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "activo"?: boolean,"antelacion_min_minutos"?: number,"como_llegar"?: string | null,"creado_en"?: string,"cuenta_id"?: string | null,"dias_cerrados"?: (string)[],"direccion"?: string | null,"email_aviso"?: string | null,"estado"?: string,"extras"?: string | null,"extras_lista"?: (string)[],"grupo_max": number,"horario_hablado"?: string | null,"id"?: string,"nombre": string,"nombre_hablado"?: string | null,"numero_agente"?: string | null,"operador"?: string | null,"programa_reservas"?: string | null,"retell_agent_id"?: string | null,"telefono_aviso"?: string | null,"telefono_publico"?: string | null,"turnos"?: NonNullable<Json>
                  }
                  Update: {
                    "activo"?: boolean,"antelacion_min_minutos"?: number,"como_llegar"?: string | null,"creado_en"?: string,"cuenta_id"?: string | null,"dias_cerrados"?: (string)[],"direccion"?: string | null,"email_aviso"?: string | null,"estado"?: string,"extras"?: string | null,"extras_lista"?: (string)[],"grupo_max"?: number,"horario_hablado"?: string | null,"id"?: string,"nombre"?: string,"nombre_hablado"?: string | null,"numero_agente"?: string | null,"operador"?: string | null,"programa_reservas"?: string | null,"retell_agent_id"?: string | null,"telefono_aviso"?: string | null,"telefono_publico"?: string | null,"turnos"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_locales_cuenta_id_fkey"
      columns: ["cuenta_id"]
isOneToOne: false
      referencedRelation: "tobook_cuentas"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_mesas": {
                  Row: {
                    "activa": boolean,"creado_en": string,"forma": string,"id": string,"local_id": string,"nombre": string,"orden": number,"plazas": number,"x": number,"y": number,"zona_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activa"?: boolean,"creado_en"?: string,"forma"?: string,"id"?: string,"local_id": string,"nombre": string,"orden"?: number,"plazas": number,"x"?: number,"y"?: number,"zona_id": string
                  }
                  Update: {
                    "activa"?: boolean,"creado_en"?: string,"forma"?: string,"id"?: string,"local_id"?: string,"nombre"?: string,"orden"?: number,"plazas"?: number,"x"?: number,"y"?: number,"zona_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_mesas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tobook_mesas_zona_del_local"
      columns: ["zona_id","local_id"]
isOneToOne: false
      referencedRelation: "tobook_zonas"
      referencedColumns: ["id","local_id"]
    }
                  ]
                },"tobook_miembros": {
                  Row: {
                    "creado_en": string,"cuenta_id": string,"email": string | null,"id": string,"local_id": string | null,"papel": string,"usuario_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "creado_en"?: string,"cuenta_id": string,"email"?: string | null,"id"?: string,"local_id"?: string | null,"papel": string,"usuario_id": string
                  }
                  Update: {
                    "creado_en"?: string,"cuenta_id"?: string,"email"?: string | null,"id"?: string,"local_id"?: string | null,"papel"?: string,"usuario_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_miembros_cuenta_id_fkey"
      columns: ["cuenta_id"]
isOneToOne: false
      referencedRelation: "tobook_cuentas"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tobook_miembros_local_de_la_cuenta"
      columns: ["local_id","cuenta_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id","cuenta_id"]
    }
                  ]
                },"tobook_numeros": {
                  Row: {
                    "creado_en": string,"e164": string,"local_id": string | null,"notas": string | null,"twilio_sid": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "creado_en"?: string,"e164": string,"local_id"?: string | null,"notas"?: string | null,"twilio_sid"?: string | null
                  }
                  Update: {
                    "creado_en"?: string,"e164"?: string,"local_id"?: string | null,"notas"?: string | null,"twilio_sid"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_numeros_local_id_fkey"
      columns: ["local_id"]
isOneToOne: true
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_pendientes": {
                  Row: {
                    "atendido_en": string | null,"atendido_por": string | null,"call_id": string | null,"creado_en": string,"id": string,"local_id": string,"nombre": string | null,"telefono": string | null,"texto": string,"tipo": string
                  }
                  ComputedFields: never
                  Insert: {
                    "atendido_en"?: string | null,"atendido_por"?: string | null,"call_id"?: string | null,"creado_en"?: string,"id"?: string,"local_id": string,"nombre"?: string | null,"telefono"?: string | null,"texto": string,"tipo": string
                  }
                  Update: {
                    "atendido_en"?: string | null,"atendido_por"?: string | null,"call_id"?: string | null,"creado_en"?: string,"id"?: string,"local_id"?: string,"nombre"?: string | null,"telefono"?: string | null,"texto"?: string,"tipo"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_pendientes_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_reservas": {
                  Row: {
                    "call_id": string | null,"cancelada_en": string | null,"comensales": number,"creada_por": string | null,"creado_en": string,"estado": string,"fecha": string,"hora": string,"id": string,"local_id": string,"mesa_a_mano": boolean,"mesa_id": string | null,"no_presentado": boolean,"nombre": string,"notas": string | null,"origen": string,"recordatorio_en": string | null,"recordatorio_estado": string | null,"recordatorio_sid": string | null,"respuesta_cliente": string | null,"respuesta_en": string | null,"sustituye_a": string | null,"telefono": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "call_id"?: string | null,"cancelada_en"?: string | null,"comensales": number,"creada_por"?: string | null,"creado_en"?: string,"estado"?: string,"fecha": string,"hora": string,"id"?: string,"local_id": string,"mesa_a_mano"?: boolean,"mesa_id"?: string | null,"no_presentado"?: boolean,"nombre": string,"notas"?: string | null,"origen"?: string,"recordatorio_en"?: string | null,"recordatorio_estado"?: string | null,"recordatorio_sid"?: string | null,"respuesta_cliente"?: string | null,"respuesta_en"?: string | null,"sustituye_a"?: string | null,"telefono"?: string | null
                  }
                  Update: {
                    "call_id"?: string | null,"cancelada_en"?: string | null,"comensales"?: number,"creada_por"?: string | null,"creado_en"?: string,"estado"?: string,"fecha"?: string,"hora"?: string,"id"?: string,"local_id"?: string,"mesa_a_mano"?: boolean,"mesa_id"?: string | null,"no_presentado"?: boolean,"nombre"?: string,"notas"?: string | null,"origen"?: string,"recordatorio_en"?: string | null,"recordatorio_estado"?: string | null,"recordatorio_sid"?: string | null,"respuesta_cliente"?: string | null,"respuesta_en"?: string | null,"sustituye_a"?: string | null,"telefono"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_reservas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tobook_reservas_mesa_del_local"
      columns: ["mesa_id","local_id"]
isOneToOne: false
      referencedRelation: "tobook_mesas"
      referencedColumns: ["id","local_id"]
    },{
      foreignKeyName: "tobook_reservas_sustituye_a_fkey"
      columns: ["sustituye_a"]
isOneToOne: false
      referencedRelation: "tobook_reservas"
      referencedColumns: ["id"]
    }
                  ]
                },"tobook_zonas": {
                  Row: {
                    "activa": boolean,"creado_en": string,"id": string,"local_id": string,"nombre": string,"orden": number
                  }
                  ComputedFields: never
                  Insert: {
                    "activa"?: boolean,"creado_en"?: string,"id"?: string,"local_id": string,"nombre": string,"orden"?: number
                  }
                  Update: {
                    "activa"?: boolean,"creado_en"?: string,"id"?: string,"local_id"?: string,"nombre"?: string,"orden"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "tobook_zonas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "tobook_contactos": {
                  Row: {
                    "canceladas": number | null,"llamadas": number | null,"local_id": string,"no_presentados": number | null,"nombre": string | null,"nota": string | null,"proxima_fecha": string | null,"reservas": number | null,"telefono": string | null,"ultima_fecha": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "tobook_reservas_local_id_fkey"
      columns: ["local_id"]
isOneToOne: false
      referencedRelation: "tobook_locales"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "tobook_apuntar_recordatorio":
{ Args: { "p_estado": string,"p_reserva": string,"p_sid"?: string }; Returns: undefined
                           },
"tobook_buscar_reservas":
{ Args: { "p_limite"?: number,"p_local": string,"p_texto": string }; Returns: {
              "call_id": string | null,
"cancelada_en": string | null,
"comensales": number,
"creada_por": string | null,
"creado_en": string,
"estado": string,
"fecha": string,
"hora": string,
"id": string,
"local_id": string,
"mesa_a_mano": boolean,
"mesa_id": string | null,
"no_presentado": boolean,
"nombre": string,
"notas": string | null,
"origen": string,
"recordatorio_en": string | null,
"recordatorio_estado": string | null,
"recordatorio_sid": string | null,
"respuesta_cliente": string | null,
"respuesta_en": string | null,
"sustituye_a": string | null,
"telefono": string | null
            }[]
                          SetofOptions: {
        from: "*"
        to: "tobook_reservas"
        isOneToOne: false
        isSetofReturn: true
      } },
"tobook_cambiar":
{ Args: { "p_aforo": number,"p_call_id": string,"p_comensales": number,"p_desde": string,"p_fecha": string,"p_fecha_original": string,"p_forzar"?: boolean,"p_hasta": string,"p_hora": string,"p_hora_original": string,"p_local": string,"p_nombre": string,"p_notas": string,"p_reserva_id"?: string,"p_solo_sin_cambios"?: boolean,"p_telefono": string,"p_telefono_nuevo": string }; Returns: Json
                           },
"tobook_cancelar":
{ Args: { "p_call_id"?: string,"p_fecha": string,"p_hora"?: string,"p_local": string,"p_telefono": string }; Returns: Json
                           },
"tobook_coger_recordatorios":
{ Args: { "p_ahora": string,"p_limite"?: number,"p_solo_a"?: (string)[] }; Returns: Json
                           },
"tobook_elegir_mesa":
{ Args: { "p_comensales": number,"p_excluir": string,"p_fecha": string,"p_hora": string,"p_local": string,"p_notas": string,"p_preferida": string }; Returns: string
                           },
"tobook_guardar_plano":
{ Args: { "p_local": string,"p_plano": Json }; Returns: Json
                           },
"tobook_locales_de_usuario":
{ Args: Record<PropertyKey, never>; Returns: string[]
                           },
"tobook_mesa_libre":
{ Args: { "p_desde": string,"p_excluir": string,"p_fecha": string,"p_hasta": string,"p_mesa": string }; Returns: boolean
                           },
"tobook_normalizar_telefono":
{ Args: { "p_telefono": string }; Returns: string
                           },
"tobook_ocupacion":
{ Args: { "p_fecha_desde": string,"p_fecha_hasta": string,"p_local": string }; Returns: {
              "comensales": number,"fecha": string,"hora": string
            }[]
                           },
"tobook_poner_mesa":
{ Args: { "p_forzar"?: boolean,"p_local": string,"p_mesa": string,"p_reserva": string }; Returns: Json
                           },
"tobook_reactivar":
{ Args: { "p_aforo": number,"p_desde": string,"p_forzar"?: boolean,"p_hasta": string,"p_local": string,"p_reserva": string }; Returns: Json
                           },
"tobook_reserva_de_llamada":
{ Args: { "p_call_id": string,"p_comensales": number,"p_fecha": string,"p_hora": string,"p_local": string }; Returns: Json
                           },
"tobook_reservar":
{ Args: { "p_aforo": number,"p_call_id": string,"p_comensales": number,"p_creada_por"?: string,"p_desde": string,"p_fecha": string,"p_forzar"?: boolean,"p_hasta": string,"p_hora": string,"p_local": string,"p_nombre": string,"p_notas": string,"p_origen"?: string,"p_telefono": string }; Returns: Json
                           },
"tobook_respuesta_cliente":
{ Args: { "p_ahora": string,"p_mensaje"?: string,"p_reserva": string,"p_respuesta": string,"p_telefono": string,"p_texto"?: string }; Returns: Json
                           },
"tobook_resumen_mes":
{ Args: { "p_local": string,"p_mes": string }; Returns: Json
                           },
"tobook_solo_palabras":
{ Args: { "p_texto": string }; Returns: string
                           },
"tobook_turno_de_hora":
{ Args: { "p_fecha": string,"p_hora": string,"p_turnos": Json }; Returns: {
              "desde": string,"hasta": string
            }[]
                           },
"tobook_turno_pasado":
{ Args: { "p_ahora": string,"p_fecha": string,"p_hora": string,"p_local": string }; Returns: boolean
                           },
"tobook_turnos_validos":
{ Args: { "p_turnos": Json }; Returns: boolean
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
