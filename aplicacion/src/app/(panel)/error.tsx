'use client'
export default function ErrorPanel({ reset }: { reset: () => void }) {
  return (
    <div style={{ padding: 'var(--sp-7) 0', textAlign: 'center' }}>
      <p style={{ marginBottom: 'var(--sp-4)' }}>No se ha podido cargar.</p>
      <button type="button" className="btn btn--secondary" onClick={() => reset()}>
        Reintentar
      </button>
    </div>
  )
}
