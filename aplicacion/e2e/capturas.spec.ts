import { expect, sinDesbordar, test } from './ayuda'

// Capturas de cada pantalla en el móvil, el iPad y el ordenador, para revisarlas sin abrir cada
// aparato (se suben como artefacto). De paso se comprueba que ninguna se sale por el lado.
const PANTALLAS = [
  ['hoy', '/hoy'],
  ['reservas', '/reservas'],
  ['reservas-lunes', '/reservas?dia=2026-12-14'],
  ['mesas', '/mesas'],
  ['plano', '/mesas/plano'],
  ['llamadas', '/llamadas'],
  ['contactos', '/contactos'],
  ['cifras', '/cifras'],
  ['cifras-grupo', '/cifras/grupo'],
  ['ajustes', '/ajustes'],
  ['mas', '/mas'],
] as const

const TAMANOS = [
  ['movil', { width: 390, height: 844 }, true],
  ['ipad', { width: 820, height: 1180 }, false],
  ['ordenador', { width: 1280, height: 800 }, false],
] as const

for (const [tamano, viewport, movil] of TAMANOS) {
  test.describe(`capturas ${tamano}`, () => {
    test.use({ papel: 'dueno', deviceScaleFactor: 2, viewport, isMobile: movil, hasTouch: true })
    for (const [nombre, ruta] of PANTALLAS) {
      test(nombre, async ({ page }) => {
        await page.goto(ruta)
        await page.waitForLoadState('networkidle')
        await sinDesbordar(page)
        await page.screenshot({ path: `test-results/capturas/${tamano}/${nombre}.png`, fullPage: true })
      })
    }
  })
}

test.describe('navegación', () => {
  test.use({ papel: 'dueno' })
  test('en el móvil, pestañas abajo con Mesas', async ({ page }) => {
    await page.goto('/hoy')
    const nav = page.getByRole('navigation', { name: 'Secciones' })
    await expect(nav).toHaveCount(1)
    await nav.getByRole('link', { name: 'Mesas' }).click()
    await expect(page.getByRole('heading', { name: 'Mesas', level: 1 })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Mesas' })).toHaveAttribute('aria-current', 'page')
  })
  test('en el ordenador, menú lateral con todas las secciones', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/hoy')
    const nav = page.getByRole('navigation', { name: 'Secciones' })
    await expect(nav).toHaveCount(1)
    for (const s of ['Hoy', 'Reservas', 'Mesas', 'Llamadas', 'Contactos', 'Cifras', 'Más']) await expect(nav.getByRole('link', { name: new RegExp(`^${s}`) })).toBeVisible()
    await nav.getByRole('link', { name: 'Cifras' }).click()
    await expect(nav.getByRole('link', { name: 'Cifras' })).toHaveAttribute('aria-current', 'page')
  })
})

test.describe('reserva nueva', () => {
  test.use({ papel: 'dueno', deviceScaleFactor: 2 })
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
