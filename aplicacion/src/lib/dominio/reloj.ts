// La única forma de leer la hora en la aplicación.
// En las pruebas de navegador (CI) la hora es fija: TOBOOK_AHORA_PRUEBAS, nunca en Vercel.
export function ahora(): Date {
  const fija = process.env.TOBOOK_AHORA_PRUEBAS
  if (fija && !process.env.VERCEL) {
    const d = new Date(fija)
    if (!Number.isNaN(d.getTime())) return d
  }
  return new Date()
}
