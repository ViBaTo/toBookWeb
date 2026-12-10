import { test } from './ayuda'

// Capturas a 390 px de cada pantalla, para revisarlas sin abrir el móvil (se suben como artefacto).
const PANTALLAS = [
  ['hoy', '/hoy'],
  ['reservas', '/reservas'],
  ['reservas-lunes', '/reservas?dia=2026-12-14'],
  ['cifras', '/cifras'],
  ['cifras-grupo', '/cifras/grupo'],
  ['mas', '/mas'],
] as const

test.describe('capturas', () => {
  test.use({ papel: 'dueno', deviceScaleFactor: 2 })
  for (const [nombre, ruta] of PANTALLAS) {
    test(nombre, async ({ page }) => {
      await page.goto(ruta)
      await page.waitForLoadState('networkidle')
      await page.screenshot({ path: `test-results/capturas/${nombre}.png`, fullPage: true })
    })
  }
  test('reserva-nueva', async ({ page }) => {
    await page.goto('/hoy')
    await page.getByRole('button', { name: 'Reserva nueva' }).click()
    const hoja = page.getByRole('dialog')
    await hoja.getByRole('button', { name: '6', exact: true }).click()
    await hoja.getByRole('button', { name: /^21:00/ }).click()
    await hoja.getByLabel('Nombre').fill('Grupo Pérez')
    await page.getByRole('button', { name: 'Guardar reserva' }).click()
    await hoja.getByText('Pasa del aforo').waitFor()
    await page.screenshot({ path: 'test-results/capturas/reserva-nueva-aforo.png' })
  })
})
