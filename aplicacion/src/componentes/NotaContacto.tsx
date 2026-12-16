'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { guardarNotaContacto } from '@/acciones/contactos'
import estilos from './Contactos.module.css'

/** La nota del cliente: alergias, mesa preferida, cómo es. Sale en todas sus reservas. */
export function NotaContacto({ telefono, inicial }: { telefono: string; inicial: string | null }) {
  const router = useRouter()
  const [nota, setNota] = useState(inicial ?? '')
  const [guardada, setGuardada] = useState(inicial ?? '')
  const [editando, setEditando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ocupado, empezar] = useTransition()

  function guardar() {
    empezar(async () => {
      const r = await guardarNotaContacto(telefono, nota)
      if (!r.ok) {
        setError(r.texto)
        return
      }
      setGuardada(nota.trim())
      setEditando(false)
      setError(null)
      router.refresh()
    })
  }

  return (
    <section aria-labelledby="nota-c" className={estilos.seccion}>
      <h2 className="section-title" id="nota-c">
        Nota del cliente
      </h2>
      {editando ? (
        <>
          <label className="field field--stack">
            <span className="visually-hidden">Nota del cliente</span>
            <textarea className={`field__input ${estilos.area}`} value={nota} maxLength={500} autoFocus onChange={(e) => setNota(e.target.value)} placeholder="Celíaco. Le gusta la mesa de la ventana." />
          </label>
          <div className={estilos.botones}>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                setNota(guardada)
                setEditando(false)
                setError(null)
              }}
            >
              Cancelar
            </button>
            <button type="button" className="btn btn--primary" disabled={ocupado || nota.trim() === guardada} onClick={guardar}>
              {ocupado ? 'Guardando…' : 'Guardar nota'}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className={estilos.nota}>{guardada || 'Sin nota. Apunta lo que conviene saber cuando vuelva.'}</p>
          <button type="button" className="btn btn--text" onClick={() => setEditando(true)}>
            {guardada ? 'Editar nota' : 'Añadir nota'}
          </button>
        </>
      )}
      {error ? <p className={estilos.error}>{error}</p> : null}
    </section>
  )
}
