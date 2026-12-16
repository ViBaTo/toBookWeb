'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition, type KeyboardEvent, type PointerEvent } from 'react'
import { guardarPlano } from '@/acciones/mesas'
import {
  anchoDe,
  choca,
  claveNueva,
  colocarPiezas,
  PLANTILLAS,
  plazasDeLarga,
  dentro,
  huecoCerca,
  LADO_PLANO,
  PLAZAS_MAX,
  PLAZAS_MESA_CORTA,
  problemaDelPlano,
  siguienteNombre,
  sillasDe,
  tamanoVisible,
  type Forma,
  type MesaBorrador,
  type ZonaBorrador,
} from '@/lib/dominio/mesas'
import { Hoja } from './Hoja'
import { Icono } from './Icono'
import estilos from './EditorPlano.module.css'

const FORMAS: { valor: Forma; texto: string }[] = [
  { valor: 'cuadrada', texto: 'Cuadrada' },
  { valor: 'redonda', texto: 'Redonda' },
  { valor: 'larga', texto: 'Larga' },
]

/** Lo que se puede poner en el plano de un toque. */
const PALETA: { texto: string; plazas: number; forma: Forma }[] = [
  { texto: 'Mesa de 2', plazas: 2, forma: 'cuadrada' },
  { texto: 'Mesa de 4', plazas: 4, forma: 'cuadrada' },
  { texto: 'Redonda de 6', plazas: 6, forma: 'redonda' },
  { texto: 'Larga de 8', plazas: 8, forma: 'larga' },
  { texto: 'Grande de 20', plazas: 20, forma: 'larga' },
]

const ZONAS_TIPICAS = ['Sala', 'Terraza', 'Salón', 'Reservado', 'Barra', 'Comedor', 'Planta alta']

const plazasTexto = (n: number) => (n === 1 ? '1 plaza' : `${n} plazas`)

/** Tamaños a los que se puede ver el plano: de lejos para verlo entero, de cerca para afinar. */
const ZOOMS = [0.6, 0.8, 1, 1.25]
const PASOS_ATRAS = 50
/** Lo más lejos que llega «ver el plano entero»: las 24 casillas caben hasta en un móvil de 320 px. */
const ZOOM_ENTERO_MIN = 0.2

type Arrastre = { clave: string; dx: number; dy: number; x: number; y: number; valido: boolean }
type Inicio = { dedo: number; clave: string; px: number; py: number; sx: number; sy: number; x: number; y: number; celda: number; moviendo: boolean }
type Estirar = { dedo: number; clave: string; px: number; w0: number; w: number; celda: number }
type Abierta = { tipo: 'mesa'; clave: string } | { tipo: 'zona'; nueva: boolean } | null

/**
 * El dueño dibuja su local con el dedo: zonas (sala, terraza…), mesas que se arrastran por el
 * plano y sillas que se ven alrededor. Al guardar, toBook vuelve a dar mesa a las reservas que vienen.
 */
export function EditorPlano({ inicial, pendiente = false }: { inicial: ZonaBorrador[]; pendiente?: boolean }) {
  const router = useRouter()
  const [zonas, setZonas] = useState<ZonaBorrador[]>(inicial)
  const [activa, setActiva] = useState<string>(inicial[0]?.clave ?? '')
  const [elegida, setElegida] = useState<string | null>(null)
  const [abierta, setAbierta] = useState<Abierta>(null)
  const [arrastre, ponerArrastre] = useState<Arrastre | null>(null)
  const arrastreActual = useRef<Arrastre | null>(null)
  const setArrastre = (a: Arrastre | null) => {
    arrastreActual.current = a
    ponerArrastre(a)
  }
  const [recien, setRecien] = useState<string | null>(null)
  // «pendiente»: lo que se ve aún no está guardado (plano de ejemplo o mesas recolocadas al abrir).
  const [cambiado, setCambiado] = useState(pendiente)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [guardando, empezar] = useTransition()
  // Deshacer y rehacer: cada cambio guarda cómo estaba el plano justo antes.
  const [pasado, setPasado] = useState<ZonaBorrador[][]>([])
  const [futuro, setFuturo] = useState<ZonaBorrador[][]>([])
  const fusion = useRef<string | null>(null)
  // El plano tal como se abrió (la página puede volver a mandar otro «inicial» igual pero distinto objeto).
  const abierto = useRef(inicial)
  const [zoom, setZoom] = useState(1)
  // Estirar una mesa larga tirando de su borde: se ve mientras se arrastra y se guarda al soltar.
  const [estirando, setEstirando] = useState<Estirar | null>(null)
  const pellizco = useRef<{ d: number; z: number } | null>(null)
  const [pellizcando, setPellizcando] = useState(false)
  // Lado de una casilla sin zoom: lo fija el CSS (52 en el móvil, 64 desde el iPad) y aquí se lee.
  const [base, setBase] = useState(52)
  const inicio = useRef<Inicio | null>(null)
  const trasArrastre = useRef(false)
  const lienzo = useRef<HTMLDivElement>(null)
  const caja = useRef<HTMLDivElement>(null)

  const zona = zonas.find((z) => z.clave === activa) ?? zonas[0]
  const mesas = zona?.mesas ?? []
  const fantasma = arrastre ? mesas.map((m) => (m.clave === arrastre.clave ? { ...m, x: arrastre.x, y: arrastre.y } : m)) : mesas
  // Mientras se arrastra, el plano puede crecer pero no encoger: si encogiera, la mesa saltaría bajo el dedo.
  const quieto = tamanoVisible(mesas)
  const movido = tamanoVisible(fantasma)
  const columnas = Math.max(quieto.columnas, movido.columnas)
  const filas = Math.max(quieto.filas, movido.filas)
  const totalMesas = zonas.reduce((s, z) => s + z.mesas.length, 0)
  const totalPlazas = zonas.reduce((s, z) => s + z.mesas.reduce((t, m) => t + m.plazas, 0), 0)

  // Que no se pierda un plano a medio dibujar al cerrar la pestaña.
  useEffect(() => {
    if (!cambiado) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', avisar)
    return () => window.removeEventListener('beforeunload', avisar)
  }, [cambiado])

  // Y que tampoco se pierda al irse a otra sección del panel con un enlace.
  useEffect(() => {
    if (!cambiado) return
    const alClic = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank') return
      const destino = new URL(a.href, window.location.href)
      if (destino.origin !== window.location.origin || destino.pathname === window.location.pathname) return
      e.preventDefault()
      e.stopPropagation()
      if (!window.confirm('El plano tiene cambios sin guardar. ¿Salir sin guardarlos?')) return
      // Se sale sustituyendo la entrada de más del historial (si está), para que «atrás» no vuelva al editor.
      const ruta = destino.pathname + destino.search + destino.hash
      if (window.history.state?.__plano) router.replace(ruta)
      else router.push(ruta)
    }
    document.addEventListener('click', alClic, true)
    return () => document.removeEventListener('click', alClic, true)
  }, [cambiado, router])

  // Ni con el botón o el gesto de atrás: se pone una entrada de más en el historial y, al volver
  // atrás, se pregunta. Si se queda, se vuelve a poner; si se va, se sigue hacia atrás de verdad.
  useEffect(() => {
    if (!cambiado) return
    window.history.pushState({ ...window.history.state, __plano: true }, '', window.location.href)
    const alVolver = () => {
      if (window.confirm('El plano tiene cambios sin guardar. ¿Salir sin guardarlos?')) {
        window.removeEventListener('popstate', alVolver)
        window.history.back()
      } else {
        window.history.pushState({ ...window.history.state, __plano: true }, '', window.location.href)
      }
    }
    window.addEventListener('popstate', alVolver)
    // La entrada de más se queda al guardar: quitarla con back() se cruzaría con el paso a /mesas.
    return () => window.removeEventListener('popstate', alVolver)
  }, [cambiado])

  // Pellizco con dos dedos: zoom del plano. Escuchador propio (no pasivo) para que el navegador no
  // desplace ni amplíe la página a la vez; mientras dura, sin animaciones (data-pellizco).
  const zoomActual = useRef(zoom)
  useEffect(() => {
    zoomActual.current = zoom
  }, [zoom])
  useEffect(() => {
    const el = caja.current
    if (!el) return
    const distancia = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const empieza = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      inicio.current = null
      setArrastre(null)
      pellizco.current = { d: distancia(e.touches), z: zoomActual.current }
      setPellizcando(true)
    }
    const mueve = (e: TouchEvent) => {
      const p = pellizco.current
      if (!p || e.touches.length !== 2 || p.d === 0) return
      e.preventDefault()
      const z = (p.z * distancia(e.touches)) / p.d
      setZoom(Math.round(Math.max(ZOOM_ENTERO_MIN, Math.min(ZOOMS[ZOOMS.length - 1], z)) * 100) / 100)
    }
    const acaba = (e: TouchEvent) => {
      if (e.touches.length >= 2) return
      pellizco.current = null
      setPellizcando(false)
    }
    el.addEventListener('touchstart', empieza, { passive: true })
    el.addEventListener('touchmove', mueve, { passive: false })
    el.addEventListener('touchend', acaba)
    el.addEventListener('touchcancel', acaba)
    return () => {
      el.removeEventListener('touchstart', empieza)
      el.removeEventListener('touchmove', mueve)
      el.removeEventListener('touchend', acaba)
      el.removeEventListener('touchcancel', acaba)
    }
  }, [])

  useEffect(() => {
    const medir = () => {
      const v = lienzo.current ? parseFloat(getComputedStyle(lienzo.current).getPropertyValue('--celda-base')) : NaN
      if (v > 0) setBase(v)
    }
    medir()
    window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  }, [])

  // Cambiar de mesa o cerrar la ficha termina el paso de deshacer que se estaba juntando.
  useEffect(() => {
    fusion.current = null
  }, [elegida, abierta])

  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), 2600)
    return () => clearTimeout(t)
  }, [aviso])

  /**
   * Todo cambio del plano pasa por aquí. «junta» une cambios seguidos de lo mismo (escribir un
   * nombre letra a letra) en un solo paso de deshacer.
   */
  const cambiar = (fn: (zs: ZonaBorrador[]) => ZonaBorrador[], junta?: string) => {
    if (!junta || fusion.current !== junta) setPasado((p) => [...p.slice(1 - PASOS_ATRAS), zonas])
    fusion.current = junta ?? null
    setFuturo([])
    setZonas(fn(zonas))
    setCambiado(true)
    setError(null)
  }
  const cambiarMesas = (fn: (ms: MesaBorrador[]) => MesaBorrador[], junta?: string) =>
    cambiar((zs) => zs.map((z) => (z.clave === zona.clave ? { ...z, mesas: fn(z.mesas) } : z)), junta)

  const volver = (de: ZonaBorrador[][], a: ZonaBorrador[][], ponerDe: (v: ZonaBorrador[][]) => void, ponerA: (v: ZonaBorrador[][]) => void) => {
    const otro = de[de.length - 1]
    if (!otro) return
    ponerDe(de.slice(0, -1))
    ponerA([...a, zonas])
    fusion.current = null
    setZonas(otro)
    // Deshecho todo hasta el plano tal como se abrió, ya no queda nada que guardar.
    setCambiado(pendiente || otro !== abierto.current)
    setError(null)
    setAbierta(null)
    setArrastre(null)
    inicio.current = null
  }
  const deshacer = () => volver(pasado, futuro, setPasado, setFuturo)
  const rehacer = () => volver(futuro, pasado, setFuturo, setPasado)

  /** Cambia una mesa; si al crecer pisa a otra, se aparta al hueco más cercano. */
  const cambiarMesa = (clave: string, cambio: Partial<MesaBorrador>) => {
    const m = mesas.find((x) => x.clave === clave)
    if (!m) return
    let nueva = { ...m, ...cambio }
    // Una mesa de 20 no se dibuja en una casilla: al pasar de 12 plazas se vuelve larga (salvo que se elija otra forma).
    if (cambio.plazas !== undefined && cambio.forma === undefined && nueva.plazas > PLAZAS_MESA_CORTA && m.plazas <= PLAZAS_MESA_CORTA) nueva.forma = 'larga'
    if (!dentro(nueva, nueva.x, nueva.y) || choca(mesas, nueva, nueva.x, nueva.y)) {
      const sitio = huecoCerca(mesas, nueva, nueva.x, nueva.y)
      if (!sitio) return setAviso('Así no cabe: no queda hueco en el plano.')
      nueva = { ...nueva, ...sitio }
    }
    const solo = Object.keys(cambio)
    const junta = solo.length === 1 && (solo[0] === 'nombre' || solo[0] === 'plazas') ? `${solo[0]}:${clave}` : undefined
    cambiarMesas((ms) => ms.map((x) => (x.clave === clave ? nueva : x)), junta)
  }
  const duplicarMesa = (m: MesaBorrador) => {
    const copia = { ...m, id: undefined, clave: claveNueva(), nombre: siguienteNombre(zonas) }
    const sitio = huecoCerca(mesas, copia, m.x + anchoDe(m), m.y)
    setAbierta(null)
    if (!sitio) return setAviso('Ya no cabe otra mesa.')
    cambiarMesas((ms) => [...ms, { ...copia, ...sitio }])
    setRecien(copia.clave)
    setElegida(copia.clave)
  }
  const quitarMesa = (m: MesaBorrador) => {
    cambiarMesas((ms) => ms.filter((x) => x.clave !== m.clave))
    setElegida(null)
    setAbierta(null)
  }

  /** Lado de una casilla en píxeles tal como se ve ahora. */
  const celda = () => base * zoom

  const acercar = (paso: 1 | -1) => {
    const sig = paso > 0 ? ZOOMS.find((z) => z > zoom + 0.001) : [...ZOOMS].reverse().find((z) => z < zoom - 0.001)
    if (sig !== undefined) setZoom(sig)
  }
  /** Encoge o agranda el plano hasta que quepa entero a lo ancho. */
  const ajustar = () => {
    const ancho = caja.current?.clientWidth ?? 0
    if (!ancho) return
    const z = Math.floor((ancho / (columnas * base)) * 20) / 20
    // Para ver entero un plano ancho en el móvil se deja alejar más que con el botón de menos.
    setZoom(Math.max(ZOOM_ENTERO_MIN, Math.min(ZOOMS[ZOOMS.length - 1], z)))
    caja.current?.scrollTo({ left: 0, top: 0 })
  }

  /** Pone una mesa nueva en el primer hueco cerca de lo que se ve del plano. */
  const anadir = (p: (typeof PALETA)[number]) => {
    const c = celda()
    const desdeX = Math.floor((caja.current?.scrollLeft ?? 0) / c)
    const desdeY = Math.floor((caja.current?.scrollTop ?? 0) / c)
    const base = { clave: claveNueva(), nombre: siguienteNombre(zonas), plazas: p.plazas, forma: p.forma }
    const sitio = huecoCerca(mesas, base, desdeX + 1, desdeY + 1)
    if (!sitio) return setAviso(`En ${zona.nombre || 'esta zona'} ya no cabe otra mesa.`)
    cambiarMesas((ms) => [...ms, { ...base, ...sitio }])
    setRecien(base.clave)
    setElegida(base.clave)
    setAviso(`Mesa ${base.nombre} puesta. Arrástrala a su sitio.`)
  }

  // ─── Arrastrar con el dedo (o el ratón) ─────────────────────────────────────────────
  const alPulsar = (e: PointerEvent<HTMLButtonElement>, m: MesaBorrador) => {
    // Un solo dedo a la vez: el segundo toque no es el principal y no roba el arrastre que ya hay.
    // (No se mira si quedó un arrastre a medias: si su mesa desapareció sin soltar, el siguiente toque empieza de cero.)
    if (e.button !== 0 || !e.isPrimary) return
    trasArrastre.current = false
    if (arrastreActual.current) setArrastre(null)
    e.currentTarget.setPointerCapture(e.pointerId)
    inicio.current = { dedo: e.pointerId, clave: m.clave, px: e.clientX, py: e.clientY, sx: caja.current?.scrollLeft ?? 0, sy: caja.current?.scrollTop ?? 0, x: m.x, y: m.y, celda: celda(), moviendo: false }
  }
  const alMover = (e: PointerEvent<HTMLButtonElement>, m: MesaBorrador) => {
    const i = inicio.current
    if (!i || i.clave !== m.clave || i.dedo !== e.pointerId) return
    if (!i.moviendo && Math.hypot(e.clientX - i.px, e.clientY - i.py) < 6) return
    i.moviendo = true
    // Cerca del borde del plano, el plano se desplaza solo para poder llevar la mesa más allá.
    const c = caja.current
    if (c) {
      const r = c.getBoundingClientRect()
      const borde = 40
      const paso = (v: number, a: number, b: number) => (v < a + borde ? -12 : v > b - borde ? 12 : 0)
      const px = paso(e.clientX, r.left, r.right)
      const py = paso(e.clientY, r.top, r.bottom)
      if (px || py) c.scrollBy(px, py)
    }
    // El desplazamiento del plano cuenta como movimiento de la mesa.
    const dx = e.clientX - i.px + ((c?.scrollLeft ?? 0) - i.sx)
    const dy = e.clientY - i.py + ((c?.scrollTop ?? 0) - i.sy)
    const ancho = anchoDe(m)
    const x = Math.max(0, Math.min(LADO_PLANO - ancho, Math.round(i.x + dx / i.celda)))
    const y = Math.max(0, Math.min(LADO_PLANO - 1, Math.round(i.y + dy / i.celda)))
    setArrastre({ clave: m.clave, dx, dy, x, y, valido: !choca(mesas, m, x, y) })
    setElegida(m.clave)
  }
  const alSoltar = (e: PointerEvent<HTMLButtonElement>) => {
    const i = inicio.current
    if (i && i.dedo !== e.pointerId) return
    inicio.current = null
    if (!i?.moviendo) return
    trasArrastre.current = true
    const a = arrastreActual.current
    setArrastre(null)
    if (a?.valido && (a.x !== i.x || a.y !== i.y)) cambiarMesa(a.clave, { x: a.x, y: a.y })
    else if (a && !a.valido) setAviso('Ahí ya hay otra mesa.')
  }
  const alCancelar = (e: PointerEvent<HTMLButtonElement>) => {
    if (inicio.current && inicio.current.dedo !== e.pointerId) return
    inicio.current = null
    setArrastre(null)
  }
  const alTocar = (m: MesaBorrador) => {
    if (trasArrastre.current) {
      trasArrastre.current = false
      return
    }
    // El primer toque elige la mesa y saca sus acciones encima; tocarla otra vez abre la ficha entera.
    if (elegida === m.clave) setAbierta({ tipo: 'mesa', clave: m.clave })
    else setElegida(m.clave)
  }
  /** Con el teclado: las flechas mueven la mesa una casilla y Supr la quita. */
  const alTecla = (e: KeyboardEvent<HTMLButtonElement>, m: MesaBorrador) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      return quitarMesa(m)
    }
    const paso = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!paso) return
    e.preventDefault()
    const x = m.x + paso[0]
    const y = m.y + paso[1]
    if (dentro(m, x, y) && !choca(mesas, m, x, y)) cambiarMesa(m.clave, { x, y })
  }

  // ─── Estirar una mesa larga ──────────────────────────────────────────────────────────
  const alPulsarTirador = (e: PointerEvent<HTMLSpanElement>, m: MesaBorrador) => {
    if (e.button !== 0 || !e.isPrimary) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const w = anchoDe(m)
    setEstirando({ dedo: e.pointerId, clave: m.clave, px: e.clientX, w0: w, w, celda: celda() })
  }
  const alMoverTirador = (e: PointerEvent<HTMLSpanElement>, m: MesaBorrador) => {
    if (!estirando || estirando.dedo !== e.pointerId) return
    const w = Math.max(2, Math.min(8, LADO_PLANO - m.x, estirando.w0 + Math.round((e.clientX - estirando.px) / estirando.celda)))
    if (w !== estirando.w) setEstirando({ ...estirando, w })
  }
  const alSoltarTirador = (e: PointerEvent<HTMLSpanElement>, m: MesaBorrador) => {
    if (!estirando || estirando.dedo !== e.pointerId) return
    const { w, w0 } = estirando
    setEstirando(null)
    if (w !== w0) cambiarMesa(m.clave, { plazas: plazasDeLarga(w) })
  }
  /** La mesa como se ve ahora (con el estirado a medias, si lo hay). */
  const vista = (m: MesaBorrador) => (estirando?.clave === m.clave ? { ...m, plazas: plazasDeLarga(estirando.w) } : m)

  // ─── Plantillas ─────────────────────────────────────────────────────────────────────
  const ponerPlantilla = (clave: string) => {
    const p = PLANTILLAS.find((x) => x.clave === clave)
    if (!p || !zona) return
    const otras = zonas.filter((z) => z.clave !== zona.clave)
    const r = colocarPiezas(mesas, p.piezas, (ya) => siguienteNombre([...otras, { ...zona, mesas: ya }]), claveNueva)
    cambiarMesas(() => r.mesas)
    setElegida(null)
    setAviso(r.fuera > 0 ? `No han cabido ${r.fuera} mesas: no queda sitio en ${zona.nombre || 'la zona'}.` : `${p.texto} puesto en ${zona.nombre || 'la zona'}. Mueve cada mesa a su sitio.`)
  }

  // ─── Zonas ──────────────────────────────────────────────────────────────────────────
  const anadirZona = (nombre: string) => {
    const clave = claveNueva()
    cambiar((zs) => [...zs, { clave, nombre, mesas: [] }])
    setActiva(clave)
    setElegida(null)
    setAbierta(null)
  }
  const quitarZona = () => {
    const resto = zonas.filter((z) => z.clave !== zona.clave)
    cambiar(() => resto)
    setActiva(resto[0]?.clave ?? '')
    setAbierta(null)
  }

  const guardar = () => {
    const problema = problemaDelPlano(zonas)
    if (problema) return setError(problema)
    setError(null)
    empezar(async () => {
      const r = await guardarPlano(zonas)
      if (!r.ok) return setError(r.texto)
      setCambiado(false)
      // Guardado: /mesas ocupa la entrada de más del historial, si la hay (así «atrás» no reabre el editor).
      if (window.history.state?.__plano) router.replace('/mesas')
      else router.push('/mesas')
      router.refresh()
    })
  }

  const mesaAbierta = abierta?.tipo === 'mesa' ? mesas.find((m) => m.clave === abierta.clave) : undefined
  const mesaElegida = !arrastre && !abierta ? mesas.find((m) => m.clave === elegida) : undefined

  return (
    <div
      className={estilos.editor}
      onKeyDown={(e) => {
        // Ctrl o Cmd + Z deshace (con Mayús rehace), salvo mientras se escribe en un campo.
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target instanceof HTMLInputElement) return
        e.preventDefault()
        if (e.shiftKey) rehacer()
        else deshacer()
      }}
    >
      <div className={estilos.zonas} role="tablist" aria-label="Zonas del local">
        {zonas.map((z) => {
          const sel = z.clave === zona?.clave
          return (
            <button
              key={z.clave}
              type="button"
              role="tab"
              aria-selected={sel}
              className={`${estilos.zona} ${sel ? estilos.zonaSel : ''}`}
              onClick={() => {
                if (sel) setAbierta({ tipo: 'zona', nueva: false })
                else {
                  setActiva(z.clave)
                  setElegida(null)
                }
              }}
            >
              <span>{z.nombre.trim() || 'Sin nombre'}</span>
              <small>
                {z.mesas.length} · {z.mesas.reduce((s, m) => s + m.plazas, 0)} pl.
              </small>
              {sel ? <span className={estilos.lapiz} aria-hidden="true">✎</span> : null}
            </button>
          )
        })}
        {zonas.length < 20 ? (
          <button type="button" className={estilos.zonaNueva} onClick={() => setAbierta({ tipo: 'zona', nueva: true })}>
            <Icono nombre="plus" pequeno />
            Zona
          </button>
        ) : null}
      </div>

      <div className={estilos.paleta} aria-label="Añadir al plano">
        {PALETA.map((p) => (
          <button key={p.texto} type="button" className={estilos.pieza} onClick={() => anadir(p)} disabled={!zona}>
            <span className={estilos.muestra} style={{ ['--w' as string]: anchoDe(p) }} aria-hidden="true">
              <Dibujo forma={p.forma} plazas={p.plazas} />
            </span>
            {p.texto}
          </button>
        ))}
      </div>

      <div className={estilos.barra} role="toolbar" aria-label="Herramientas del plano">
        <div className={estilos.grupo}>
          <button type="button" className={estilos.util} aria-label="Deshacer" disabled={pasado.length === 0} onClick={deshacer}>
            <Trazo d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
          </button>
          <button type="button" className={estilos.util} aria-label="Rehacer" disabled={futuro.length === 0} onClick={rehacer}>
            <Trazo d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />
          </button>
        </div>
        <div className={estilos.grupo}>
          <button type="button" className={estilos.util} aria-label="Alejar" disabled={zoom <= ZOOMS[0]} onClick={() => acercar(-1)}>
            <Trazo d="M5 12h14" />
          </button>
          <button type="button" className={estilos.tanto} aria-label="Ver a tamaño normal" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className={estilos.util} aria-label="Acercar" disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => acercar(1)}>
            <Trazo d="M12 5v14M5 12h14" />
          </button>
          <button type="button" className={estilos.util} aria-label="Ver el plano entero" onClick={ajustar}>
            <Trazo d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </button>
        </div>
      </div>

      <div
        ref={caja}
        className={estilos.caja}
        style={{ ['--zoom' as string]: zoom }}
        data-pellizco={pellizcando || undefined}
      >
        <div
          ref={lienzo}
          className={estilos.lienzo}
          style={{ ['--cols' as string]: columnas, ['--filas' as string]: filas }}
          role="group"
          aria-label={`Plano de ${zona?.nombre || 'la zona'}. Arrastra las mesas; toca una para cambiarla.`}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setElegida(null)
          }}
        >
          {arrastre ? (
            <span
              className={`${estilos.huella} ${arrastre.valido ? '' : estilos.huellaMal}`}
              style={{ ['--x' as string]: arrastre.x, ['--y' as string]: arrastre.y, ['--w' as string]: anchoDe(mesas.find((m) => m.clave === arrastre.clave) ?? { forma: 'cuadrada', plazas: 1 }) }}
              aria-hidden="true"
            />
          ) : null}
          {mesas.map((m) => {
            const a = arrastre?.clave === m.clave ? arrastre : null
            return (
              <button
                key={m.clave}
                type="button"
                className={[estilos.mesa, elegida === m.clave ? estilos.elegida : '', a ? estilos.arrastrando : '', recien === m.clave ? estilos.recien : ''].join(' ')}
                style={{
                  ['--x' as string]: m.x,
                  ['--y' as string]: m.y,
                  ['--w' as string]: anchoDe(vista(m)),
                  transform: a ? `translate(${a.dx}px, ${a.dy}px) scale(1.06)` : undefined,
                }}
                aria-label={`Mesa ${m.nombre}, ${plazasTexto(m.plazas)}, ${m.forma}. Columna ${m.x + 1}, fila ${m.y + 1}.`}
                onPointerDown={(e) => alPulsar(e, m)}
                onPointerMove={(e) => alMover(e, m)}
                onPointerUp={alSoltar}
                onPointerCancel={alCancelar}
                onClick={() => alTocar(m)}
                onKeyDown={(e) => alTecla(e, m)}
                onAnimationEnd={() => setRecien(null)}
              >
                <Dibujo forma={m.forma} plazas={vista(m).plazas} nombre={m.nombre} />
              </button>
            )
          })}
          {/* Tirador para estirar la mesa larga elegida: se arrastra hacia los lados y gana o pierde sillas */}
          {mesaElegida && mesaElegida.forma === 'larga' && !arrastre && !abierta ? (
            <span
              className={estilos.tirador}
              style={{ ['--x' as string]: mesaElegida.x + anchoDe(vista(mesaElegida)), ['--y' as string]: mesaElegida.y }}
              role="slider"
              tabIndex={0}
              aria-label={`Largo de la mesa ${mesaElegida.nombre}`}
              aria-valuemin={2}
              aria-valuemax={8}
              aria-valuenow={anchoDe(vista(mesaElegida))}
              aria-valuetext={plazasTexto(vista(mesaElegida).plazas)}
              onPointerDown={(e) => alPulsarTirador(e, mesaElegida)}
              onPointerMove={(e) => alMoverTirador(e, mesaElegida)}
              onPointerUp={(e) => alSoltarTirador(e, mesaElegida)}
              onPointerCancel={() => setEstirando(null)}
              onKeyDown={(e) => {
                const w = anchoDe(mesaElegida)
                const n = e.key === 'ArrowRight' ? w + 1 : e.key === 'ArrowLeft' ? w - 1 : null
                if (n === null) return
                e.preventDefault()
                if (n >= 2 && n <= 8) cambiarMesa(mesaElegida.clave, { plazas: plazasDeLarga(n) })
              }}
            />
          ) : null}
          {/* Las acciones van encima de la mesa; si arriba no hay sitio (primeras filas), debajo. */}
          {mesaElegida ? (
            <div
              className={`${estilos.acciones} ${mesaElegida.y * base * zoom < 58 ? estilos.accionesAbajo : ''}`}
              style={{ ['--x' as string]: mesaElegida.x, ['--y' as string]: mesaElegida.y, ['--w' as string]: anchoDe(mesaElegida) }}
              role="toolbar"
              aria-label={`Mesa ${mesaElegida.nombre}`}
            >
              <button type="button" aria-label="Una silla menos" disabled={mesaElegida.plazas <= 1} onClick={() => cambiarMesa(mesaElegida.clave, { plazas: mesaElegida.plazas - 1 })}>
                <Trazo d="M5 12h14" />
              </button>
              <output className={estilos.cuenta} aria-label={plazasTexto(mesaElegida.plazas)}>
                {mesaElegida.plazas}
              </output>
              <button type="button" aria-label="Una silla más" disabled={mesaElegida.plazas >= PLAZAS_MAX} onClick={() => cambiarMesa(mesaElegida.clave, { plazas: mesaElegida.plazas + 1 })}>
                <Trazo d="M12 5v14M5 12h14" />
              </button>
              <span className={estilos.raya} aria-hidden="true" />
              <button type="button" aria-label="Duplicar mesa" onClick={() => duplicarMesa(mesaElegida)}>
                <Trazo d="M9 9h11v11H9zM5 15H4V4h11v1" />
              </button>
              <button type="button" aria-label="Cambiar nombre y forma" onClick={() => setAbierta({ tipo: 'mesa', clave: mesaElegida.clave })}>
                <Trazo d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4" />
              </button>
              <button type="button" className={estilos.peligro} aria-label="Quitar mesa" onClick={() => quitarMesa(mesaElegida)}>
                <Trazo d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
              </button>
            </div>
          ) : null}
          {mesas.length === 0 ? (
            <div className={estilos.vacio}>
              <p>Toca «Mesa de 4» para poner la primera mesa de {zona?.nombre || 'esta zona'}, o empieza con un salón hecho:</p>
              <div className={estilos.plantillas}>
                {PLANTILLAS.map((p) => (
                  <button key={p.clave} type="button" onClick={() => ponerPlantilla(p.clave)}>
                    <strong>{p.texto}</strong>
                    <span className="small">{p.detalle}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <p className={`small ${estilos.ayuda}`}>
        Arrastra cada mesa a su sitio. Tócala para ponerle o quitarle sillas, duplicarla o quitarla. Toca la zona para cambiarle el nombre.
      </p>

      <div className={estilos.pie}>
        <p className={estilos.resumen}>
          <strong>{totalMesas} mesas</strong> · {plazasTexto(totalPlazas)}
          {zonas.length > 1 ? ` en ${zonas.length} zonas` : ''}
        </p>
        {error ? (
          <p className={estilos.error} role="alert">
            {error}
          </p>
        ) : null}
        <button type="button" className={`btn btn--primary ${estilos.guardar}`} disabled={guardando || !cambiado} onClick={guardar}>
          {guardando ? 'Guardando…' : cambiado ? 'Guardar plano' : 'Guardado'}
        </button>
      </div>
      <p className={`small ${estilos.nota}`}>
        Al guardar, toBook vuelve a repartir las mesas de las reservas que vienen. Las que habéis puesto a mano se quedan donde están si su mesa sigue en el plano.
      </p>

      {aviso ? (
        <p className={estilos.aviso} role="status">
          {aviso}
        </p>
      ) : null}

      {mesaAbierta ? (
        <HojaMesa
          mesa={mesaAbierta}
          alCambiar={(c) => cambiarMesa(mesaAbierta.clave, c)}
          alDuplicar={() => duplicarMesa(mesaAbierta)}
          alQuitar={() => quitarMesa(mesaAbierta)}
          alCerrar={() => setAbierta(null)}
        />
      ) : null}
      {abierta?.tipo === 'zona' ? (
        <HojaZona
          nueva={abierta.nueva}
          zona={abierta.nueva ? null : zona}
          usadas={zonas.map((z) => z.nombre.trim().toLowerCase())}
          puedeQuitar={zonas.length > 1}
          alCrear={anadirZona}
          alRenombrar={(nombre) => cambiar((zs) => zs.map((z) => (z.clave === zona.clave ? { ...z, nombre } : z)))}
          alQuitar={quitarZona}
          alCerrar={() => setAbierta(null)}
        />
      ) : null}
    </div>
  )
}

/** Un icono de trazo para las barras de herramientas. */
function Trazo({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  )
}

/** La mesa vista desde arriba con sus sillas alrededor. */
function Dibujo({ forma, plazas, nombre }: { forma: Forma; plazas: number; nombre?: string }) {
  return (
    <span className={`${estilos.dibujo} ${forma === 'redonda' ? estilos.redonda : ''}`}>
      {sillasDe({ forma, plazas }).map((s, i) => (
        <i key={i} className={estilos.silla} style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, transform: `translate(-50%, -50%) rotate(${s.giro}deg)` }} />
      ))}
      <span className={estilos.tablero}>
        {nombre !== undefined ? (
          <>
            <b>{nombre}</b>
            {plazas > 16 ? <small>{plazas}</small> : null}
          </>
        ) : null}
      </span>
    </span>
  )
}

function HojaMesa({
  mesa,
  alCambiar,
  alDuplicar,
  alQuitar,
  alCerrar,
}: {
  mesa: MesaBorrador
  alCambiar: (c: Partial<MesaBorrador>) => void
  alDuplicar: () => void
  alQuitar: () => void
  alCerrar: () => void
}) {
  // Lo que se está escribiendo en el número de sillas (puede estar vacío a medias).
  const [texto, setTexto] = useState(String(mesa.plazas))
  const poner = (n: number) => {
    setTexto(String(n))
    alCambiar({ plazas: n })
  }
  return (
    <Hoja titulo={`Mesa ${mesa.nombre || ''}`.trim()} alCerrar={alCerrar} cerrarTexto="Listo">
      <div className={estilos.vista} aria-hidden="true">
        <span className={estilos.vistaMesa} style={{ ['--w' as string]: anchoDe(mesa) }}>
          <Dibujo forma={mesa.forma} plazas={mesa.plazas} nombre={mesa.nombre} />
        </span>
      </div>

      <label className={estilos.campo}>
        <span className={estilos.etiqueta}>Nombre</span>
        <input className="field__input" value={mesa.nombre} maxLength={12} onChange={(e) => alCambiar({ nombre: e.target.value })} />
      </label>

      <div className={estilos.campo}>
        <span className={estilos.etiqueta} id="sillas-t">
          Sillas
        </span>
        <div className={estilos.sillas} role="group" aria-labelledby="sillas-t">
          <button type="button" className={estilos.paso} aria-label="Una silla menos" disabled={mesa.plazas <= 1} onClick={() => poner(mesa.plazas - 1)}>
            −
          </button>
          <label className={estilos.cuantas}>
            <span className="visually-hidden">Número de sillas</span>
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={texto}
              onChange={(e) => {
                const t = e.target.value.replace(/\D/g, '').slice(0, 2)
                setTexto(t)
                const n = Number(t)
                if (n >= 1 && n <= PLAZAS_MAX) alCambiar({ plazas: n })
              }}
              onBlur={() => setTexto(String(mesa.plazas))}
            />
            <span aria-hidden="true">{mesa.plazas === 1 ? 'plaza' : 'plazas'}</span>
          </label>
          <button type="button" className={estilos.paso} aria-label="Una silla más" disabled={mesa.plazas >= PLAZAS_MAX} onClick={() => poner(mesa.plazas + 1)}>
            +
          </button>
        </div>
        <div className={estilos.rapidas}>
          {[2, 4, 6, 8, 10, 12, 16, 20, 30].map((n) => (
            <button key={n} type="button" aria-pressed={mesa.plazas === n} onClick={() => poner(n)}>
              {n}
            </button>
          ))}
        </div>
        <p className={`small ${estilos.pista}`}>Hasta {PLAZAS_MAX} por mesa. Para un grupo más grande, pon dos mesas juntas.</p>
      </div>

      <div className={estilos.campo}>
        <span className={estilos.etiqueta} id="forma-t">
          Forma
        </span>
        <div className={estilos.formas} role="radiogroup" aria-labelledby="forma-t">
          {FORMAS.map((f) => (
            <button key={f.valor} type="button" role="radio" aria-checked={mesa.forma === f.valor} onClick={() => alCambiar({ forma: f.valor })}>
              <span className={estilos.muestra} style={{ ['--w' as string]: f.valor === 'larga' ? 2 : 1 }} aria-hidden="true">
                <Dibujo forma={f.valor} plazas={f.valor === 'larga' ? 8 : 4} />
              </span>
              {f.texto}
            </button>
          ))}
        </div>
      </div>

      <div className={estilos.accionesMesa}>
        <button type="button" className="btn btn--secondary" onClick={alDuplicar}>
          Duplicar mesa
        </button>
        <button type="button" className={`btn btn--text ${estilos.peligro}`} onClick={alQuitar}>
          Quitar mesa
        </button>
      </div>
    </Hoja>
  )
}

function HojaZona({
  nueva,
  zona,
  usadas,
  puedeQuitar,
  alCrear,
  alRenombrar,
  alQuitar,
  alCerrar,
}: {
  nueva: boolean
  zona: ZonaBorrador | null
  usadas: string[]
  puedeQuitar: boolean
  alCrear: (nombre: string) => void
  alRenombrar: (nombre: string) => void
  alQuitar: () => void
  alCerrar: () => void
}) {
  const [nombre, setNombre] = useState(zona?.nombre ?? '')
  const ideas = ZONAS_TIPICAS.filter((z) => !usadas.includes(z.toLowerCase()))
  const listo = () => {
    const n = nombre.trim()
    if (nueva) {
      if (n) alCrear(n)
      else alCerrar()
    } else {
      if (nombre !== zona?.nombre) alRenombrar(nombre)
      alCerrar()
    }
  }
  return (
    <Hoja
      titulo={nueva ? 'Zona nueva' : 'Zona'}
      alCerrar={nueva ? alCerrar : listo}
      cerrarTexto={nueva ? 'Cancelar' : 'Listo'}
      pie={
        nueva ? (
          <button type="button" className="btn btn--primary btn--block" disabled={!nombre.trim()} onClick={listo}>
            Añadir zona
          </button>
        ) : undefined
      }
    >
      <label className={estilos.campo}>
        <span className={estilos.etiqueta}>Nombre de la zona</span>
        <input
          className="field__input"
          value={nombre}
          maxLength={40}
          placeholder="Sala, Terraza…"
          onChange={(e) => setNombre(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') listo()
          }}
        />
      </label>
      {ideas.length > 0 ? (
        <div className={estilos.rapidas}>
          {ideas.map((z) => (
            <button key={z} type="button" aria-pressed={nombre === z} onClick={() => setNombre(z)}>
              {z}
            </button>
          ))}
        </div>
      ) : null}
      {!nueva && puedeQuitar ? (
        <div className={estilos.accionesMesa}>
          <button type="button" className={`btn btn--text ${estilos.peligro}`} onClick={alQuitar}>
            Quitar {zona?.nombre.trim() || 'la zona'} y sus {zona?.mesas.length ?? 0} mesas
          </button>
        </div>
      ) : null}
    </Hoja>
  )
}
