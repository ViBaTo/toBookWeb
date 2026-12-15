import { test, expect, sinDesbordar } from './ayuda'

test.describe('encargado', () => {
  test('cifras de su local y sin vista de grupo', async ({ page }) => {
    await page.goto('/cifras')
    const hoy = page.getByRole('region', { name: /^Hoy/ })
    await expect(hoy.getByText('12', { exact: true })).toBeVisible()
    await expect(hoy.getByText('64', { exact: true })).toBeVisible()
    await expect(hoy.getByText('80 %')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Todos los locales' })).toHaveCount(0)
    await page.goto('/cifras/grupo')
    await expect(page).toHaveURL(/\/cifras$/)
    await sinDesbordar(page)
  })

  test('«Apuntadas hoy» cuenta lo reservado hoy para otros días', async ({ page }) => {
    await page.goto('/cifras')
    const ap = page.getByRole('region', { name: 'Apuntadas hoy' })
    await expect(ap.getByText('2', { exact: true }).first()).toBeVisible()
    await expect(ap.getByText('10', { exact: true })).toBeVisible()
  })
})

test.describe('dueño', () => {
  test.use({ papel: 'dueno' })
  test('todos los locales: totales y un local por fila', async ({ page }) => {
    await page.goto('/cifras/grupo')
    await expect(page.getByRole('heading', { name: /Hoy en 3 locales/ })).toBeVisible()
    const lista = page.getByRole('region', { name: 'Hoy por local' })
    await expect(lista.getByRole('button')).toHaveCount(3)
    // Casa Lola (64 de 80) va antes que Lola Mercado (4 de 80).
    const nombres = await lista.locator('button').allInnerTexts()
    expect(nombres[0]).toContain('Casa Lola')
    await lista.getByRole('button', { name: /Lola Playa/ }).click()
    await expect(page).toHaveURL(/\/hoy$/)
    await expect(page.locator('.topbar')).toContainText('Lola Playa')
    await sinDesbordar(page)
  })

  test('en el ordenador, los locales van en una tabla que se ordena', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/cifras/grupo')
    const tabla = page.getByRole('table')
    await expect(tabla.getByRole('row')).toHaveCount(4)
    await tabla.getByRole('button', { name: 'Local', exact: true }).click()
    await expect(tabla.getByRole('rowheader').first()).toHaveText('Casa Lola')
    await tabla.getByRole('button', { name: 'Local', exact: true }).click()
    await expect(tabla.getByRole('rowheader').first()).toHaveText('Lola Playa')
    await tabla.getByRole('button', { name: 'Lola Mercado' }).click()
    await expect(page).toHaveURL(/\/hoy$/)
    await sinDesbordar(page)
  })
})
