// Trabajo que sigue DESPUÉS de responder a Retell (avisos «nueva» y «cancelada» y sus reintentos).
//
// Por qué existe: la reserva ya está guardada y el cliente ya oyó «confirmada»; si el proceso
// muere antes de que salga el aviso (redeploy de Railway: SIGTERM y, tras drainingSeconds,
// SIGKILL), el restaurante no se entera. Así:
//   - todo lo que corre en segundo plano queda apuntado (enSegundoPlano);
//   - al apagar, parar() de index.js llama a apurar() (las esperas entre reintentos se acaban ya)
//     y espera a que termine todo con esperarPendientes(ms), dentro del tiempo de drenaje.

const pendientes = new Set()
const dormidos = new Set()
let apurando = false

/** Apunta una promesa de segundo plano. Nunca deja un rechazo suelto. */
export function enSegundoPlano(promesa) {
  const p = Promise.resolve(promesa).catch(() => {})
  pendientes.add(p)
  p.finally(() => pendientes.delete(p))
  return p
}

/** Espera `ms` o hasta que alguien llame a apurar() (apagado). El temporizador no retiene el proceso. */
export function dormir(ms) {
  if (apurando) return Promise.resolve()
  return new Promise((resolve) => {
    const fin = () => {
      clearTimeout(t)
      dormidos.delete(fin)
      resolve()
    }
    const t = setTimeout(fin, ms)
    t.unref?.()
    dormidos.add(fin)
  })
}

/** Apagado: los reintentos dejan de esperar y salen ya. */
export function apurar() {
  apurando = true
  for (const fin of [...dormidos]) fin()
}

/** Resuelve cuando no queda nada pendiente o pasan `ms` (lo que antes ocurra). Devuelve cuántos quedan. */
export async function esperarPendientes(ms) {
  const limite = Date.now() + ms
  while (pendientes.size > 0 && Date.now() < limite) {
    let reloj
    await Promise.race([
      Promise.allSettled([...pendientes]),
      new Promise((r) => {
        reloj = setTimeout(r, Math.max(0, limite - Date.now()))
      }),
    ])
    clearTimeout(reloj)
  }
  return pendientes.size
}

export const cuantosPendientes = () => pendientes.size
