import type { Local, Reserva } from './tipos'

export const casaLola: Local = {
  id: '00000000-0000-4000-8000-000000000001',
  nombre: 'Casa Lola',
  estado: 'activo',
  activo: true,
  turnos: [
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '13:00', hasta: '16:00', aforo: 40 },
    { dias: [1, 2, 3, 4, 5, 6, 7], desde: '20:00', hasta: '23:00', aforo: 40 },
  ],
  dias_cerrados: [],
  grupo_max: 10,
  antelacion_min_minutos: 60,
}

let n = 0
export function reserva(p: Partial<Reserva>): Reserva {
  n++
  return {
    id: p.id ?? `r${n}`,
    fecha: '2026-12-12',
    hora: '21:00:00',
    comensales: 2,
    nombre: 'Cliente',
    telefono: '600000001',
    notas: null,
    estado: 'confirmada',
    origen: 'agente',
    no_presentado: false,
    call_id: null,
    sustituye_a: null,
    creado_en: '2026-12-12T10:00:00Z',
    ...p,
  }
}

// Las reservas del sábado 12 de la maqueta hoy.html (Nuria Prieto en 10 personas).
export function sabado(): Reserva[] {
  const f = '2026-12-12'
  return [
    reserva({ fecha: f, hora: '13:30', comensales: 4, origen: 'personal' }),
    reserva({ fecha: f, hora: '13:30', comensales: 6 }),
    reserva({ fecha: f, hora: '14:00', comensales: 6 }),
    reserva({ fecha: f, hora: '14:00', comensales: 2, no_presentado: true }),
    reserva({ fecha: f, hora: '14:30', comensales: 8, origen: 'personal' }),
    reserva({ fecha: f, hora: '15:00', comensales: 4, estado: 'cancelada' }),
    reserva({ fecha: f, hora: '20:30', comensales: 2 }),
    reserva({ fecha: f, hora: '20:30', comensales: 4 }),
    reserva({ fecha: f, hora: '21:00', comensales: 4 }),
    reserva({ fecha: f, hora: '21:00', comensales: 10, nombre: 'Nuria Prieto' }),
    reserva({ fecha: f, hora: '21:15', comensales: 5 }),
    reserva({ fecha: f, hora: '21:30', comensales: 6, estado: 'sin_confirmar' }),
    reserva({ fecha: f, hora: '21:30', comensales: 6 }),
    reserva({ fecha: f, hora: '22:00', comensales: 7 }),
    reserva({ fecha: f, hora: '22:00', comensales: 3, estado: 'cancelada' }),
  ]
}
