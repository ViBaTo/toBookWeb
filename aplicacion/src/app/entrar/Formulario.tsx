'use client'
import { useActionState, useState } from 'react'
import { comprobarCodigo, enviarCodigo, type EstadoEntrar } from './acciones'
import estilos from './entrar.module.css'

export function Formulario() {
  const [correo, enviar, enviando] = useActionState(enviarCodigo, { paso: 'correo', email: '' } as EstadoEntrar)
  const [otroCorreo, setOtroCorreo] = useState(false)
  // Cada código pedido abre un paso nuevo: así no se arrastra el error de un código anterior.
  const [intento, setIntento] = useState(0)
  const enCodigo = correo.paso === 'codigo' && !otroCorreo
  const email = correo.email

  if (!enCodigo) {
    return (
      <form
        action={enviar}
        className={estilos.form}
        onSubmit={() => {
          setOtroCorreo(false)
          setIntento((n) => n + 1)
        }}
      >
        <div className="group">
          <label className="field field--stack">
            <span className={estilos.etiqueta}>Correo</span>
            <input className="field__input" type="email" name="email" autoComplete="email" inputMode="email" required defaultValue={email} />
          </label>
        </div>
        {correo.error ? (
          <p className={estilos.error} role="alert">
            {correo.error}
          </p>
        ) : null}
        <button type="submit" className="btn btn--primary btn--block" disabled={enviando}>
          Enviar código
        </button>
      </form>
    )
  }

  return <PasoCodigo key={intento} email={email} alOtroCorreo={() => setOtroCorreo(true)} />
}

function PasoCodigo({ email, alOtroCorreo }: { email: string; alOtroCorreo: () => void }) {
  const [codigo, comprobar, comprobando] = useActionState(comprobarCodigo, { paso: 'codigo', email: '' } as EstadoEntrar)
  return (
    <form action={comprobar} className={estilos.form}>
      <p className="sub">Te hemos enviado un código de 6 cifras a {email}. Escríbelo aquí.</p>
      <input type="hidden" name="email" value={email} />
      <div className="group">
        <label className="field field--stack">
          <span className={estilos.etiqueta}>Código</span>
          <input className="field__input" name="codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} required autoFocus />
        </label>
      </div>
      {codigo.error ? (
        <p className={estilos.error} role="alert">
          {codigo.error}
        </p>
      ) : null}
      {codigo.aviso ? (
        <p className="sub" role="status">
          {codigo.aviso}
        </p>
      ) : null}
      <button type="submit" className="btn btn--primary btn--block" disabled={comprobando}>
        Entrar
      </button>
      <button type="submit" name="otro" value="1" formNoValidate className="btn btn--text btn--block" disabled={comprobando}>
        Enviar otro código
      </button>
      <button type="button" className="btn btn--text btn--block" onClick={alOtroCorreo}>
        Usar otro correo
      </button>
    </form>
  )
}
