// Datos inventados para las pruebas de navegador (lista cerrada). Se escriben con la clave secreta
// del Supabase local de la CI. Nunca contra la base de verdad.
//
// Cuenta «Grupo Lola»: Casa Lola (comida 13-16 y cena 20-23, aforo 40), Lola Playa y Lola Mercado
// (este último añadido para la vista de todos los locales). Un dueño, un encargado de Casa Lola y un
// encargado de otra cuenta (Bar Otro). Sábado 12-dic: las 15 filas de hoy.html, con Nuria Prieto en 10.

export const URL_BASE = process.env.SUPABASE_PRUEBAS_URL ?? 'http://127.0.0.1:54321'
const CLAVE = process.env.SUPABASE_PRUEBAS_SECRET_KEY ?? ''

if (/dttafgkugrfszmkoafbb/.test(URL_BASE)) throw new Error('Las pruebas nunca van contra la base de verdad')

export const IDS = {
  cuenta: '0e000000-0000-4000-8000-000000000001',
  otraCuenta: '0e000000-0000-4000-8000-000000000002',
  casaLola: '0e000000-0000-4000-8000-0000000000a1',
  lolaPlaya: '0e000000-0000-4000-8000-0000000000a2',
  lolaMercado: '0e000000-0000-4000-8000-0000000000a3',
  barOtro: '0e000000-0000-4000-8000-0000000000b1',
  reservaOtro: '0e000000-0000-4000-8000-0000000000f1',
}

export const CORREOS = {
  dueno: 'dueno@example.com',
  encargado: 'encargado@example.com',
  otro: 'otro@example.com',
}

const TURNOS = [
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:00', aforo: 40 },
]

async function pedir(ruta: string, init: { metodo?: string; cuerpo?: unknown; prefer?: string } = {}) {
  const r = await fetch(`${URL_BASE}${ruta}`, {
    method: init.metodo ?? 'GET',
    headers: {
      apikey: CLAVE,
      Authorization: `Bearer ${CLAVE}`,
      'Content-Type': 'application/json',
      ...(init.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init.cuerpo === undefined ? undefined : JSON.stringify(init.cuerpo),
  })
  const texto = await r.text()
  if (!r.ok) throw new Error(`${init.metodo ?? 'GET'} ${ruta.split('?')[0]} -> ${r.status} ${texto.slice(0, 300)}`)
  return texto ? JSON.parse(texto) : null
}

const insertar = (tabla: string, filas: unknown) => pedir(`/rest/v1/${tabla}`, { metodo: 'POST', cuerpo: filas, prefer: 'return=minimal,resolution=merge-duplicates' })

/** Crea (o encuentra) un usuario con el correo ya confirmado. */
export async function usuario(email: string): Promise<string> {
  const lista = await pedir(`/auth/v1/admin/users?per_page=1000`)
  const ya = (lista.users ?? []).find((u: { email: string }) => u.email === email)
  if (ya) return ya.id
  const u = await pedir('/auth/v1/admin/users', { metodo: 'POST', cuerpo: { email, email_confirm: true } })
  return u.id
}

/** El código de 6 cifras para entrar (API de administración: generate_link -> email_otp). */
export async function codigoDe(email: string): Promise<string> {
  const r = await pedir('/auth/v1/admin/generate_link', { metodo: 'POST', cuerpo: { type: 'magiclink', email } })
  const otp = r.email_otp ?? r.properties?.email_otp
  if (!otp) throw new Error('generate_link no devolvió email_otp')
  return otp
}

const LOCALES = [IDS.casaLola, IDS.lolaPlaya, IDS.lolaMercado, IDS.barOtro]

type R = { fecha: string; hora: string; comensales: number; nombre: string; telefono?: string; notas?: string; estado?: string; origen?: string; no_presentado?: boolean; local_id?: string; creado_en?: string; id?: string; call_id?: string }

function reservasSabado(): R[] {
  const f = '2026-12-12'
  const t = (n: number) => `6000000${String(n).padStart(2, '0')}`
  return [
    { fecha: f, hora: '13:30', comensales: 4, nombre: 'Andrés Gil', telefono: t(1), origen: 'personal' },
    { fecha: f, hora: '13:30', comensales: 6, nombre: 'Rosa Navarro', telefono: t(2), notas: 'Una trona.' },
    { fecha: f, hora: '14:00', comensales: 6, nombre: 'Pablo Ruiz', telefono: t(3) },
    { fecha: f, hora: '14:00', comensales: 2, nombre: 'Elena Sanz', telefono: t(4), no_presentado: true },
    { fecha: f, hora: '14:30', comensales: 8, nombre: 'Tomás Herrera', telefono: t(5), origen: 'personal', notas: 'Comida de empresa. Quieren factura a nombre de la empresa.' },
    { fecha: f, hora: '15:00', comensales: 4, nombre: 'Clara Vidal', telefono: t(6), estado: 'cancelada', notas: 'Canceló por teléfono a las 11:20.' },
    { fecha: f, hora: '20:30', comensales: 2, nombre: 'Irene Castro', telefono: t(7) },
    { fecha: f, hora: '21:00', comensales: 4, nombre: 'Lucía Martín', telefono: t(21), notas: 'Cumpleaños.', call_id: 'e2e-llamada-21' },
    { fecha: f, hora: '21:00', comensales: 3, nombre: 'María del Carmen Fernández-Villaverde', telefono: t(8), origen: 'personal', notas: 'Celíaca. Su madre va en silla de ruedas: mesa sin escalón, junto a la puerta. Traen tarta.' },
    { fecha: f, hora: '21:15', comensales: 5, nombre: 'Javier Ortega', telefono: t(9), notas: 'Viene con un bebé.' },
    { fecha: f, hora: '21:30', comensales: 6, nombre: 'Diego Romero', telefono: t(10), estado: 'sin_confirmar', notas: 'Pidió terraza. Falta confirmar la mesa.' },
    { fecha: f, hora: '21:30', comensales: 10, nombre: 'Nuria Prieto', telefono: t(11), origen: 'personal' },
    { fecha: f, hora: '22:00', comensales: 8, nombre: 'Alberto Lozano', telefono: t(12), notas: 'Cena de amigos. Menú cerrado.' },
    { fecha: f, hora: '22:00', comensales: 6, nombre: 'Marta Iglesias', telefono: t(13) },
    { fecha: f, hora: '22:30', comensales: 2, nombre: 'Carlos Peña', telefono: t(14), estado: 'cancelada' },
  ]
}

/** Borra y vuelve a crear todos los datos de prueba. */
export async function sembrar() {
  const lista = LOCALES.join(',')
  for (const tabla of ['tobook_pendientes', 'tobook_llamadas', 'tobook_bloqueos', 'tobook_contactos_notas']) {
    await pedir(`/rest/v1/${tabla}?local_id=in.(${lista})`, { metodo: 'DELETE' })
  }
  // Primero las que sustituyen a otra (clave ajena sustituye_a).
  await pedir(`/rest/v1/tobook_reservas?local_id=in.(${lista})&sustituye_a=not.is.null`, { metodo: 'DELETE' })
  await pedir(`/rest/v1/tobook_reservas?local_id=in.(${lista})`, { metodo: 'DELETE' })

  await insertar('tobook_cuentas', [
    { id: IDS.cuenta, nombre: 'Grupo Lola' },
    { id: IDS.otraCuenta, nombre: 'Otra cuenta' },
  ])
  const local = (id: string, nombre: string, cuenta: string) => ({
    id, nombre, cuenta_id: cuenta, estado: 'activo', activo: true, turnos: TURNOS, dias_cerrados: [], grupo_max: 10, antelacion_min_minutos: 0, email_aviso: 'avisos@example.com',
  })
  await insertar('tobook_locales', [
    local(IDS.casaLola, 'Casa Lola', IDS.cuenta),
    local(IDS.lolaPlaya, 'Lola Playa', IDS.cuenta),
    local(IDS.lolaMercado, 'Lola Mercado', IDS.cuenta),
    local(IDS.barOtro, 'Bar Otro', IDS.otraCuenta),
  ])

  const [dueno, encargado, otro] = await Promise.all([usuario(CORREOS.dueno), usuario(CORREOS.encargado), usuario(CORREOS.otro)])
  await pedir(`/rest/v1/tobook_miembros?usuario_id=in.(${dueno},${encargado},${otro})`, { metodo: 'DELETE' })
  await insertar('tobook_miembros', [
    { usuario_id: dueno, cuenta_id: IDS.cuenta, papel: 'dueno', local_id: null, email: CORREOS.dueno },
    { usuario_id: encargado, cuenta_id: IDS.cuenta, papel: 'encargado', local_id: IDS.casaLola, email: CORREOS.encargado },
    { usuario_id: otro, cuenta_id: IDS.otraCuenta, papel: 'encargado', local_id: IDS.barOtro, email: CORREOS.otro },
  ])

  const base = { estado: 'confirmada', origen: 'agente', no_presentado: false, notas: null, call_id: null, creado_en: '2026-12-10T10:00:00Z' }
  const filas = [
    ...reservasSabado().map((r) => ({ ...base, local_id: IDS.casaLola, ...r })),
    { ...base, local_id: IDS.casaLola, fecha: '2026-12-11', hora: '14:00', comensales: 2, nombre: 'Lucía Martín', telefono: '600000021', notas: 'Mesa junto a la ventana.' },
    { ...base, local_id: IDS.casaLola, fecha: '2026-12-14', hora: '14:00', comensales: 2, nombre: 'José Pérez', telefono: '600000030' },
    // Apuntadas hoy (sábado) para otros días: «cuánto he reservado hoy».
    { ...base, local_id: IDS.casaLola, fecha: '2026-12-19', hora: '21:00', comensales: 4, nombre: 'Sara Molina', telefono: '600000040', creado_en: '2026-12-12T12:10:00Z' },
    { ...base, local_id: IDS.casaLola, fecha: '2026-12-13', hora: '14:00', comensales: 6, nombre: 'Hugo Ramos', telefono: '600000041', creado_en: '2026-12-12T15:45:00Z', origen: 'personal' },
    // Lola Playa y Lola Mercado: algo de movimiento para la vista de grupo.
    { ...base, local_id: IDS.lolaPlaya, fecha: '2026-12-12', hora: '21:00', comensales: 30, nombre: 'Grupo Ana Ruiz', telefono: '600000050' },
    { ...base, local_id: IDS.lolaPlaya, fecha: '2026-12-12', hora: '14:00', comensales: 12, nombre: 'Pedro Sanz', telefono: '600000051' },
    { ...base, local_id: IDS.lolaMercado, fecha: '2026-12-12', hora: '13:30', comensales: 4, nombre: 'Laura Gil', telefono: '600000052' },
  ]
  // PostgREST exige las mismas columnas en todas las filas de una inserción.
  await insertar('tobook_reservas', filas)
  await insertar('tobook_reservas', [
    { ...base, local_id: IDS.barOtro, id: IDS.reservaOtro, fecha: '2026-12-12', hora: '21:00', comensales: 2, nombre: 'Cliente de otro bar', telefono: '600000060' },
  ])

  await insertar('tobook_pendientes', [
    { local_id: IDS.casaLola, tipo: 'sin_confirmar', nombre: 'Diego Romero', telefono: '600000010', texto: 'Pidió terraza y el agente no pudo cerrarla: está casi llena; llámale y ofrécele sala', creado_en: '2026-12-12T16:23:00Z' },
    { local_id: IDS.casaLola, tipo: 'recado', nombre: 'Javier Ortega', telefono: '600000009', texto: 'Pregunta si hay tronas; tiene mesa para 5 a las 21:15', creado_en: '2026-12-12T15:58:00Z' },
  ])

  await insertar('tobook_llamadas', [
    { call_id: 'e2e-llamada-21', local_id: IDS.casaLola, tipo: 'phone_call', desde: '+34600000021', inicio: '2026-12-12T11:00:00Z', duracion_s: 92, acciones: ['reserva'], resumen: 'Reserva para 4 el sábado a las 21:00.' },
    { call_id: 'e2e-llamada-recado', local_id: IDS.casaLola, tipo: 'phone_call', desde: '+34600000009', inicio: '2026-12-12T15:57:00Z', duracion_s: 61, acciones: ['recado'], resumen: 'Pregunta por tronas.' },
    { call_id: 'e2e-llamada-curso', local_id: IDS.casaLola, tipo: 'phone_call', desde: '+34600000070', inicio: '2026-12-12T16:59:00Z', duracion_s: null, acciones: [], resumen: null },
    { call_id: 'e2e-llamada-web', local_id: IDS.casaLola, tipo: 'web_call', desde: null, inicio: '2026-12-12T10:00:00Z', duracion_s: 300, acciones: [], resumen: null },
  ])
}
