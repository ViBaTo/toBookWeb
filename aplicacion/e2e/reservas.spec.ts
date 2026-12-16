import { test, expect, sinDesbordar } from './ayuda'

test('el lunes 14 enseña sus reservas y no las del sábado', async ({ page }) => {
  await page.goto('/reservas?dia=2026-12-14')
  await expect(page.getByText('José Pérez')).toBeVisible()
  await expect(page.getByText('Irene Castro')).toHaveCount(0)
})

test('buscar «jose» encuentra a José Pérez y «600 000 021» a Lucía Martín', async ({ page }) => {
  await page.goto('/reservas')
  await page.getByRole('searchbox').fill('jose')
  await page.getByRole('searchbox').press('Enter')
  await expect(page.getByText('José Pérez')).toBeVisible()
  await page.getByRole('searchbox').fill('600 000 021')
  await page.getByRole('searchbox').press('Enter')
  await expect(page.getByText('Lucía Martín').first()).toBeVisible()
})

test('un día mal escrito enseña hoy; un día pasado se ve y no ofrece el «+»', async ({ page }) => {
  await page.goto('/reservas?dia=2026-13-45')
  await expect(page.getByText('Sábado, 12 de diciembre')).toBeVisible()
  await page.goto('/reservas?dia=2026-12-11')
  await expect(page.getByText('Lucía Martín')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reserva nueva' })).toHaveCount(0)
})

test('en el ordenador: la semana al lado y, en la ficha, el resto del día', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/reservas')
  await expect(page.getByRole('heading', { name: 'La semana' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'La semana' }).locator('a[aria-current="date"]')).toHaveCount(1)
  await page.locator('li.row-res').getByRole('link', { name: /Lucía Martín/ }).first().click()
  await expect(page.getByRole('heading', { name: 'Lucía Martín', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Ese día' })).toBeVisible()
  await sinDesbordar(page)
})
