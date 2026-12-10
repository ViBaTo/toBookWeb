import { test, expect } from './ayuda'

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
