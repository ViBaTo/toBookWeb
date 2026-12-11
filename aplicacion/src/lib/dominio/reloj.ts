// La única forma de leer la hora en la aplicación.
// En las pruebas de navegador (CI) la hora es fija: TOBOOK_AHORA_PRUEBAS, nunca en Railway ni en Vercel.
export function ahora(): Date {
  const fija = process.env.TOBOOK_AHORA_PRUEBAS
  if (fija && !process.env.VERCEL && !process.env.RAILWAY_ENVIRONMENT) {
    const d = new Date(fija)
    if (!Number.isNaN(d.getTime())) return d
  }
  return new Date()
}
