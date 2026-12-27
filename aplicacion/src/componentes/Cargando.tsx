import estilos from './Cargando.module.css'

/** Líneas grises con la forma de la lista, mientras llega. */
export function Cargando({ filas = 6 }: { filas?: number }) {
  return (
    <div className={estilos.cargando} role="status" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className={estilos.fila}>
          <span className={estilos.hora} />
          <span className={estilos.texto} />
        </div>
      ))}
    </div>
  )
}
