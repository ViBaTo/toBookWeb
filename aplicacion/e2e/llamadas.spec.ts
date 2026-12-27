import { test, expect, sinDesbordar } from './ayuda'

test('la lista de llamadas: quién, qué hizo el agente y filtros', async ({ page }) => {
  await page.goto('/llamadas')
  await expect(page.getByRole('heading', { name: 'Llamadas', level: 1 })).toBeVisible()
  // La llamada de la reserva lleva el nombre de quien llamó; la de prueba desde la web, aparte.
  await expect(page.getByRole('link', { name: /Lucía Martín/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Prueba desde la web/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /En curso/ })).toBeVisible()
  await page.getByRole('button', { name: /^Recados/ }).click()
  await expect(page.locator('ul li a[href^="/llamadas/"]')).toHaveCount(1)
  await sinDesbordar(page)
})

test('la ficha de una llamada enseña el resumen y la reserva que salió de ella', async ({ page }) => {
  await page.goto('/llamadas')
  await page.getByRole('link', { name: /Lucía Martín/ }).click()
  await expect(page.getByRole('heading', { name: 'Reserva hecha', level: 1 })).toBeVisible()
  await expect(page.getByText('Reserva para 4 el sábado a las 21:00.')).toBeVisible()
  await page.getByRole('link', { name: /Lucía Martín.*4 personas/ }).click()
  await expect(page).toHaveURL(/\/reservas\//)
})

test('en el ordenador, la lista y la ficha a la vez', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/llamadas')
  await expect(page.getByText('Elige una llamada')).toBeVisible()
  await page.getByRole('link', { name: /Lucía Martín/ }).click()
  await expect(page.getByRole('heading', { name: 'Reserva hecha', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: /Prueba desde la web/ })).toBeVisible()
  await sinDesbordar(page)
})

test('una llamada que no existe', async ({ page }) => {
  await page.goto('/llamadas/no-existe')
  await expect(page.getByText('No existe esa llamada.')).toBeVisible()
})
