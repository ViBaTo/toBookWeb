'use server'
import { revalidatePath } from 'next/cache'
import { llamarServidor } from '@/lib/servidor-voz'
import { avisoDeAforo, avisoDeRegla, textoDeMotivo } from '@/lib/dominio/textos'
import { turnosDelDia, enTurno } from '@/lib/dominio/turnos'
import { hoyEnMadrid } from '@/lib/dominio/fechas'
import { ahora } from '@/lib/dominio/reloj'
import { sesionActual } from '@/lib/sesion'
import { crearClienteServidor } from '@/lib/supabase/servidor'
import { aLocal, COLUMNAS_LOCAL } from '@/lib/lecturas/comun'
import { deTransporte, type Resultado } from './resultado'

export type DatosReserva = {
  fecha: string
  hora: string
  comensales: number
  nombre?: string
  telefono?: string
  notas?: string
  forzar?: boolean
}

type RespuestaPanel = {
  ok?: boolean
  reserva_id?: string
  existente?: boolean
  motivo?: string
  bloqueado?: boolean
  ocupados?: number | null
  aforo?: number | null
  puede_haberse_guardado?: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Aviso de «Guardar igualmente» para un «no» que el personal puede saltarse. */
async function avisoPara(motivo: string, datos: DatosReserva, ocupados: number | null | undefined, aforo: number | null | undefined, bloqueado: boolean) {
  const sesion = await sesionActual()
  if (!sesion) return undefined
  const s = await crearClienteServidor()
  const { data } = await s.from('tobook_locales').select(COLUMNAS_LOCAL).eq('id', sesion.activo.id).maybeSingle()
  if (!data) return undefined
  const local = aLocal(data)
  if (motivo === 'sin_aforo') {
    const turno = turnosDelDia(local, datos.fecha).find((t) => enTurno(datos.hora, t))
    let ocu = typeof ocupados === 'number' ? ocupados : null
    let afo = typeof aforo === 'number' ? aforo : turno?.aforo ?? null
    if (ocu === null || afo === null) {
      const d = await llamarServidor<RespuestaPanel>('/panel/disponibilidad', { fecha: datos.fecha, hora: datos.hora, comensales: datos.comensales })
      if (d.tipo === 'ok') {
        ocu = d.datos.ocupados ?? ocu
        afo = d.datos.aforo ?? afo
      }
    }
    return avisoDeAforo({
      ocupados: ocu ?? 0,
      aforo: afo ?? 0,
      comensales: datos.comensales,
      turno: turno?.nombre ?? 'turno',
      bloqueado,
      esHoy: datos.fecha === hoyEnMadrid(ahora()),
    })
  }
  return avisoDeRegla(motivo, local) ?? undefined
}

const SE_PUEDE_FORZAR = new Set(['sin_aforo', 'grupo_grande', 'poca_antelacion'])

async function respuestaDeGuardar(r: Awaited<ReturnType<typeof llamarServidor<RespuestaPanel>>>, datos: DatosReserva): Promise<Resultado<{ reservaId: string }>> {
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo !== 'ok') return { ok: false, texto: textoDeMotivo('error') }
  const d = r.datos
  if (d.ok === true && d.reserva_id) {
    revalidatePath('/', 'layout')
    return { ok: true, reservaId: d.reserva_id }
  }
  const motivo = d.motivo ?? 'error'
  if (!datos.forzar && SE_PUEDE_FORZAR.has(motivo)) {
    const aviso = await avisoPara(motivo, datos, d.ocupados, d.aforo, d.bloqueado === true)
    if (aviso) return { ok: false, texto: aviso.titulo, aviso, motivo }
  }
  if (motivo === 'ya_guardada' || motivo === 'no_encontrada' || motivo === 'cambiada') return { ok: false, texto: textoDeMotivo(motivo), motivo, releer: true }
  if (motivo === 'error' && d.puede_haberse_guardado) return { ok: false, texto: 'No sabemos si se ha guardado. Mira la lista antes de repetir.', releer: true }
  return { ok: false, texto: textoDeMotivo(motivo), motivo }
}

function limpiar(datos: DatosReserva) {
  return {
    fecha: String(datos.fecha),
    hora: String(datos.hora),
    comensales: Number(datos.comensales),
    nombre: (datos.nombre ?? '').trim(),
    telefono: (datos.telefono ?? '').trim() || undefined,
    notas: (datos.notas ?? '').trim() || undefined,
    ...(datos.forzar === true ? { forzar: true } : {}),
  }
}

export async function guardarReserva(datos: DatosReserva, clave: string): Promise<Resultado<{ reservaId: string }>> {
  if (!UUID.test(clave)) return { ok: false, texto: textoDeMotivo('error') }
  const c = limpiar(datos)
  if (!c.nombre) return { ok: false, texto: 'Falta el nombre.' }
  const r = await llamarServidor<RespuestaPanel>('/panel/reservar', { ...c, clave })
  return respuestaDeGuardar(r, datos)
}

export async function cambiarReserva(id: string, datos: DatosReserva): Promise<Resultado<{ reservaId: string }>> {
  if (!UUID.test(id)) return { ok: false, texto: textoDeMotivo('no_encontrada') }
  const r = await llamarServidor<RespuestaPanel>('/panel/cambiar', { reserva_id: id, ...limpiar(datos) })
  return respuestaDeGuardar(r, datos)
}

async function simple(ruta: '/panel/cancelar' | '/panel/no-presentado' | '/panel/reactivar' | '/panel/reserva-datos', cuerpo: object): Promise<Resultado> {
  const r = await llamarServidor<RespuestaPanel>(ruta, cuerpo)
  const t = deTransporte(r)
  if (t) return t
  if (r.tipo === 'ok' && r.datos.ok === true) {
    revalidatePath('/', 'layout')
    return { ok: true }
  }
  const motivo = r.tipo === 'ok' ? r.datos.motivo ?? 'error' : 'error'
  return { ok: false, texto: textoDeMotivo(motivo), motivo, ...(motivo === 'no_encontrada' || motivo === 'cambiada' ? { releer: true as const } : {}) }
}

export async function cancelarReserva(id: string): Promise<Resultado> {
  if (!UUID.test(id)) return { ok: false, texto: textoDeMotivo('no_encontrada') }
  return simple('/panel/cancelar', { reserva_id: id })
}

export async function reactivarReserva(id: string, forzar = false): Promise<Resultado> {
  if (!UUID.test(id)) return { ok: false, texto: textoDeMotivo('no_encontrada') }
  return simple('/panel/reactivar', { reserva_id: id, ...(forzar ? { forzar: true } : {}) })
}

export async function marcarNoPresentado(id: string, valor: boolean): Promise<Resultado> {
  if (!UUID.test(id) || typeof valor !== 'boolean') return { ok: false, texto: textoDeMotivo('no_encontrada') }
  return simple('/panel/no-presentado', { reserva_id: id, valor })
}

export async function guardarDatosReserva(id: string, datos: { nombre?: string; telefono?: string; notas?: string }): Promise<Resultado> {
  if (!UUID.test(id)) return { ok: false, texto: textoDeMotivo('no_encontrada') }
  // Solo los campos que vienen: un campo que no se manda no se toca.
  const cuerpo: Record<string, string> = { reserva_id: id }
  for (const k of ['nombre', 'telefono', 'notas'] as const) if (typeof datos[k] === 'string') cuerpo[k] = datos[k]
  return simple('/panel/reserva-datos', cuerpo)
}

export type TurnoHoja = { nombre: string; desde: string; hasta: string; aforo: number; ocupados: number; bloqueado: boolean }

/** Turnos de un día del local activo con lo que ya hay dentro (para las horas de la hoja). */
export async function turnosParaHoja(fecha: string): Promise<{ cerrado: boolean; turnos: TurnoHoja[] }> {
  const sesion = await sesionActual()
  if (!sesion || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { cerrado: true, turnos: [] }
  const { leerDia } = await import('@/lib/lecturas/dia')
  const datos = await leerDia(sesion.activo.id, fecha)
  if (!datos) return { cerrado: true, turnos: [] }
  const { ocupacionDeTurno } = await import('@/lib/dominio/turnos')
  const turnos = turnosDelDia(datos.local, fecha).map((t) => {
    const o = ocupacionDeTurno(datos.reservas, { ...t, fecha }, datos.bloqueos)
    return { nombre: t.nombre, desde: t.desde, hasta: t.hasta, aforo: t.aforo, ocupados: o.ocupados, bloqueado: o.estado === 'bloqueado' }
  })
  return { cerrado: turnos.length === 0, turnos }
}
