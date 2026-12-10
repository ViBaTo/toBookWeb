import { describe, expect, it } from 'vitest'
import {
  anchoDe,
  borradorDelPlano,
  colocar,
  mapaDelTurno,
  mesasParaPasar,
  nombreCorto,
  planoParaGuardar,
  problemaDelPlano,
  siguienteNombre,
  type Mesa,
  type MesaBorrador,
  type ReservaConMesa,
  type Zona,
  type ZonaBorrador,
} from './mesas'
import { reserva } from './fixtures.test-util'

const cena = { desde: '20:00', hasta: '23:30' }
const zonas: Zona[] = [
  { id: 'zt', nombre: 'Terraza', orden: 1 },
  { id: 'zs', nombre: 'Sala', orden: 0 },
]
const mesa = (p: Partial<Mesa> & { id: string }): Mesa => ({ zona_id: 'zs', nombre: p.id, plazas: 4, x: 0, y: 0, forma: 'cuadrada', orden: 0, ...p })
const mesas: Mesa[] = [
  mesa({ id: 'm1', nombre: '1', plazas: 2, x: 0 }),
  mesa({ id: 'm2', nombre: '2', plazas: 4, x: 1 }),
  mesa({ id: 'm7', nombre: '7', plazas: 10, forma: 'larga', x: 2, y: 1 }),
  mesa({ id: 't1', nombre: 'T1', plazas: 4, zona_id: 'zt' }),
]
const conMesa = (p: Partial<ReservaConMesa>): ReservaConMesa => ({ ...reserva(p), mesa_id: null, mesa_a_mano: false, ...p })

describe('mapa del turno', () => {
  const reservas = [
    conMesa({ id: 'a', nombre: 'Ana Torres', hora: '21:00:00', comensales: 2, mesa_id: 'm1' }),
    conMesa({ id: 'b', nombre: 'Diego Romero', hora: '20:30:00', comensales: 8, mesa_id: 'm7', mesa_a_mano: true }),
    conMesa({ id: 'c', nombre: 'Nuria Prieto', hora: '22:00:00', comensales: 12 }),
    conMesa({ id: 'd', nombre: 'Marta Gil', hora: '14:00:00', mesa_id: 'm2' }), // comida: no cuenta en la cena
    conMesa({ id: 'e', nombre: 'Pablo Ruiz', estado: 'cancelada', mesa_id: 't1' }),
    conMesa({ id: 'f', nombre: 'Luis Sanz', hora: '21:30:00', mesa_id: 'borrada' }), // mesa que ya no está en el plano
  ]
  const mapa = mapaDelTurno(cena, zonas, mesas, reservas)

  it('ordena las zonas y pone cada reserva en su mesa', () => {
    expect(mapa.zonas.map((z) => z.nombre)).toEqual(['Sala', 'Terraza'])
    const sala = mapa.zonas[0]
    expect(sala.mesas.find((m) => m.id === 'm1')?.reservas.map((r) => r.id)).toEqual(['a'])
    expect(sala.mesas.find((m) => m.id === 'm7')?.reservas.map((r) => r.id)).toEqual(['b'])
    expect(sala.mesas.find((m) => m.id === 'm2')?.reservas).toEqual([])
    expect(sala.ocupadas).toBe(2)
  })
  it('solo cuenta las confirmadas de ese turno', () => {
    expect(mapa.zonas[1].mesas[0].reservas).toEqual([])
    expect(mapa.ocupadas).toBe(2)
    expect(mapa.total).toBe(4)
  })
  it('sin mesa: las que no tienen y las de una mesa que ya no está, por hora', () => {
    expect(mapa.sinMesa.map((r) => r.id)).toEqual(['f', 'c'])
  })
  it('la cuadrícula cabe con las mesas largas', () => {
    const sala = mapa.zonas[0]
    expect(sala.columnas).toBe(5)
    expect(sala.filas).toBe(2)
  })
  it('mesas para pasar: libres, donde caben y de menor a mayor', () => {
    expect(mesasParaPasar(mapa, { id: 'x', comensales: 3 }).map((m) => m.nombre)).toEqual(['2', 'T1'])
    expect(mesasParaPasar(mapa, { id: 'c', comensales: 12 })).toEqual([])
  })
})

describe('textos de la mesa', () => {
  it('nombre corto', () => {
    expect(nombreCorto('Ana Torres Gil')).toBe('Ana T.')
    expect(nombreCorto('  Ana  ')).toBe('Ana')
  })
  it('ancho en el plano', () => {
    expect(anchoDe({ forma: 'cuadrada', plazas: 4 })).toBe(1)
    expect(anchoDe({ forma: 'larga', plazas: 6 })).toBe(2)
    expect(anchoDe({ forma: 'larga', plazas: 10 })).toBe(3)
  })
})

describe('editar el plano', () => {
  const m = (nombre: string, plazas = 4, forma: MesaBorrador['forma'] = 'cuadrada'): MesaBorrador => ({ clave: nombre, nombre, plazas, forma, x: 9, y: 9 })

  it('coloca en filas de cinco casillas', () => {
    const c = colocar([m('1'), m('2'), m('3', 6, 'larga'), m('4', 10, 'larga'), m('5')])
    expect(c.map((x) => [x.x, x.y])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [3, 1],
    ])
  })
  it('el plano para el servidor lleva los ids que existen y los nombres sin espacios', () => {
    const p = planoParaGuardar([{ id: 'zs', clave: 'zs', nombre: ' Sala ', mesas: [{ ...m(' 1 '), id: 'm1' }, m('2')] }])
    expect(p).toEqual({
      zonas: [
        {
          id: 'zs',
          nombre: 'Sala',
          mesas: [
            { id: 'm1', nombre: '1', plazas: 4, x: 0, y: 0, forma: 'cuadrada' },
            { nombre: '2', plazas: 4, x: 1, y: 0, forma: 'cuadrada' },
          ],
        },
      ],
    })
  })
  it('avisa de nombres vacíos, repetidos o largos y de plazas fuera de rango', () => {
    const z = (nombre: string, ms: MesaBorrador[]): ZonaBorrador => ({ clave: nombre + ms.length, nombre, mesas: ms })
    expect(problemaDelPlano([z('Sala', [m('1')])])).toBeNull()
    expect(problemaDelPlano([z(' ', [])])).toMatch(/nombre/)
    expect(problemaDelPlano([z('Sala', []), z('sala', [])])).toMatch(/dos zonas/)
    expect(problemaDelPlano([z('Sala', [m('1')]), z('Terraza', [m('1')])])).toMatch(/dos mesas/)
    expect(problemaDelPlano([z('Sala', [m('Mesa del fondo')])])).toMatch(/largo/)
    expect(problemaDelPlano([z('Sala', [m('1', 0)])])).toMatch(/entre 1 y 40/)
  })
  it('sin plano empieza con una sala de cuatro mesas; con plano, lo carga en orden', () => {
    const nuevo = borradorDelPlano([], [])
    expect(nuevo.map((z) => z.nombre)).toEqual(['Sala'])
    expect(nuevo[0].mesas.map((x) => `${x.nombre}:${x.plazas}`)).toEqual(['1:2', '2:2', '3:4', '4:4'])
    const cargado = borradorDelPlano(zonas, mesas)
    expect(cargado.map((z) => z.nombre)).toEqual(['Sala', 'Terraza'])
    expect(cargado[0].mesas.map((x) => x.nombre)).toEqual(['1', '2', '7'])
    expect(cargado[0].mesas[2]).toMatchObject({ id: 'm7', forma: 'larga', plazas: 10 })
  })
  it('nombre de la mesa nueva: el primer número libre', () => {
    expect(siguienteNombre([{ clave: 'a', nombre: 'Sala', mesas: [m('1'), m('2')] }])).toBe('3')
    expect(siguienteNombre([{ clave: 'a', nombre: 'Sala', mesas: [m('1'), m('3')] }])).toBe('2')
    expect(siguienteNombre([{ clave: 'a', nombre: 'Sala', mesas: [m('T1'), m('2')] }])).toBe('1')
  })
})
