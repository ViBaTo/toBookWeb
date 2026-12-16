'use server'
import { revalidatePath } from 'next/cache'
import { llamarServidor } from '@/lib/servidor-voz'
import { sesionActual } from '@/lib/sesion'
import { problemaDeTurnos, turnosParaGuardar, type Ajustes } from '@/lib/dominio/ajustes'
import { deTransporte, type Resultado } from './resultado'

type Cambios = Partial<Omit<Ajustes, 'nombre'>>
type RespuestaAjustes = { ok?: boolean; motivo?: string; campo?: string; afectadas?: number }
type RespuestaUsuarios = { ok?: boolean; motivo?: string; usuarios?: { miembro_id: string; email: string | null; papel: string; local_id: string | null }[] }

export type Persona = { id: string; email: string; papel: 'dueno' | 'encargado'; local: string | null }

const NOMBRES: Record<string, string> = {
  nombre_hablado: 'el nombre que dice el agente',
  direccion: 'la dirección',
  como_llegar: 'cómo llegar',
  extras_lista: 'lo que tiene el local',
  turnos: 'los turnos',
  dias_cerrados: 'los días cerrados',
  grupo_max: 'el grupo más grande',
  antelacion_min_minutos: 'la antelación',
  telefono_aviso: 'el móvil de avisos',
  email_aviso: 'el correo de avisos',
}

async function soloDueno(): Promise<string | null> {
  const sesion = await sesionActual()
  if (!sesion) return 'Tu sesión ha caducado. Vuelve a entrar.'
  if (sesion.papel !== 'dueno') return 'Solo el dueño puede cambiar los ajustes.'
  return null
}

/**
 * Guarda los cambios del local activo. Si tocan turnos o días cerrados y dejan reservas fuera,
 * vuelve con motivo 'hay_afectadas' y cuántas: con confirmar se guarda igual y no se cancela nada.
 */
export async function guardarAjustes(cambios: Cambios, confirmar = false): Promise<Resultado<object> & { afectadas?: number }> {
  const no = await soloDueno()
  if (no) return { ok: false, texto: no }
  if (Object.keys(cambios).length === 0) return { ok: true }
  const limpio = { ...cambios }
  if (limpio.turnos) {
    const problema = problemaDeTurnos(limpio.turnos)
    if (problema) return { ok: false, texto: problema }
    limpio.turnos = turnosParaGuardar(limpio.turnos)
  }
  const r = await llamarServidor<RespuestaAjustes>('/panel/ajustes', { cambios: limpio, confirmar })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se han podido guardar los ajustes.' }
  const d = r.datos
  if (d.ok) {
    revalidatePath('/', 'layout')
    return { ok: true }
  }
  switch (d.motivo) {
    case 'hay_afectadas': {
      const n = d.afectadas ?? 0
      return {
        ok: false,
        motivo: d.motivo,
        afectadas: n,
        texto: `${n === 1 ? 'Hay 1 reserva confirmada' : `Hay ${n} reservas confirmadas`} que quedaría${n === 1 ? '' : 'n'} fuera del horario nuevo. toBook no las cancela: avisa tú a esos clientes.`,
      }
    }
    case 'sin_destino_aviso':
      return { ok: false, motivo: d.motivo, texto: 'Deja al menos un móvil o un correo para los avisos.' }
    case 'datos_invalidos':
      return { ok: false, motivo: d.motivo, texto: d.campo && NOMBRES[d.campo] ? `Revisa ${NOMBRES[d.campo]}.` : 'Hay algo que no vale. Revísalo.' }
    default:
      return { ok: false, texto: 'No se han podido guardar los ajustes.' }
  }
}

/** Quién entra en la cuenta: el dueño y los encargados de cada local. */
export async function leerEquipo(): Promise<Resultado<{ personas: Persona[] }>> {
  const sesion = await sesionActual()
  if (!sesion) return { ok: false, texto: 'Tu sesión ha caducado. Vuelve a entrar.' }
  if (sesion.papel !== 'dueno') return { ok: false, texto: 'Solo el dueño ve el equipo.' }
  const r = await llamarServidor<RespuestaUsuarios>('/panel/usuarios', { accion: 'listar' })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok' || !r.datos.ok || !Array.isArray(r.datos.usuarios)) return { ok: false, texto: 'No se ha podido leer el equipo.' }
  const nombres = new Map(sesion.locales.map((l) => [l.id, l.nombre]))
  const personas: Persona[] = r.datos.usuarios
    .map((u) => ({
      id: u.miembro_id,
      email: u.email ?? 'Sin correo',
      papel: u.papel === 'dueno' ? ('dueno' as const) : ('encargado' as const),
      local: u.local_id ? (nombres.get(u.local_id) ?? 'Otro local') : null,
    }))
    .sort((a, b) => (a.papel === b.papel ? (a.local ?? '').localeCompare(b.local ?? '', 'es') || a.email.localeCompare(b.email) : a.papel === 'dueno' ? -1 : 1))
  return { ok: true, personas }
}

/** Da entrada a un encargado en el local activo. Entra con el código que le llega al correo. */
export async function anadirEncargado(email: string): Promise<Resultado> {
  const no = await soloDueno()
  if (no) return { ok: false, texto: no }
  const r = await llamarServidor<RespuestaUsuarios>('/panel/usuarios', { accion: 'anadir', email: email.trim() })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se ha podido añadir.' }
  if (r.datos.ok) return { ok: true }
  if (r.datos.motivo === 'email_no_valido') return { ok: false, texto: 'Ese correo no está bien escrito.' }
  if (r.datos.motivo === 'ya_esta') return { ok: false, texto: 'Esa persona ya entra en este local.' }
  return { ok: false, texto: 'No se ha podido añadir.' }
}

/** Quita la entrada de un encargado (su usuario sigue existiendo, pero ya no ve el local). */
export async function quitarEncargado(miembroId: string): Promise<Resultado> {
  const no = await soloDueno()
  if (no) return { ok: false, texto: no }
  const r = await llamarServidor<RespuestaUsuarios>('/panel/usuarios', { accion: 'quitar', miembro_id: miembroId })
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: 'No se ha podido quitar.' }
  if (r.datos.ok || r.datos.motivo === 'no_encontrada') return { ok: true }
  if (r.datos.motivo === 'no_se_puede') return { ok: false, texto: 'Al dueño no se le puede quitar.' }
  return { ok: false, texto: 'No se ha podido quitar.' }
}
