import { test, expect } from './ayuda'
import { IDS } from './siembra'

async function abrirHoja(page: import('@playwright/test').Page) {
  await page.goto('/hoy')
  await page.getByRole('button', { name: 'Reserva nueva' }).click()
  return page.getByRole('dialog', { name: 'Reserva nueva' })
}

test('2 personas hoy a las 21:00 sale como «Personal» y «Confirmada»', async ({ page }) => {
  const hoja = await abrirHoja(page)
  await hoja.getByRole('button', { name: '2', exact: true }).click()
  await hoja.getByRole('button', { name: /^21:00/ }).click()
  await hoja.getByLabel('Nombre').fill('Pilar Ortega')
  await page.getByRole('button', { name: 'Guardar reserva' }).click()
  await expect(page.getByText('Reserva guardada')).toBeVisible()
  const fila = page.locator('li.row-res', { hasText: 'Pilar Ortega' })
  await expect(fila).toContainText('Personal')
  await expect(fila).toContainText('Confirmada')
})

test('6 personas a las 21:00 con 38 de 40: aviso y «Guardar igualmente»', async ({ page }) => {
  const hoja = await abrirHoja(page)
  await hoja.getByRole('button', { name: '6', exact: true }).click()
  await hoja.getByRole('button', { name: /^21:00/ }).click()
  await hoja.getByLabel('Nombre').fill('Grupo Pérez')
  await page.getByRole('button', { name: 'Guardar reserva' }).click()
  await expect(hoja.getByText('Con esta mesa, la cena queda en 44 de 40')).toBeVisible()
  await page.getByRole('button', { name: 'Guardar igualmente' }).click()
  await expect(page.getByText('44 de 40').first()).toBeVisible()
})

test('doble toque en «Guardar reserva»: una sola fila (riesgo 1)', async ({ page }) => {
  const hoja = await abrirHoja(page)
  await hoja.getByRole('button', { name: '2', exact: true }).click()
  await hoja.getByRole('button', { name: /^20:15/ }).click()
  await hoja.getByLabel('Nombre').fill('Doble Toque')
  const guardar = page.getByRole('button', { name: 'Guardar reserva' })
  await guardar.dblclick()
  await expect(page.getByText('Reserva guardada')).toBeVisible()
  await expect(page.locator('li.row-res', { hasText: 'Doble Toque' })).toHaveCount(1)
})

test('«10+» y 14 personas: aviso de grupo y se guarda igualmente', async ({ page }) => {
  const hoja = await abrirHoja(page)
  await hoja.getByRole('button', { name: '10+' }).click()
  await hoja.getByLabel('¿Cuántas?').fill('14')
  await hoja.getByRole('button', { name: 'Mañana' }).click()
  await hoja.getByRole('button', { name: /^13:00/ }).click()
  await hoja.getByLabel('Nombre').fill('Comunión Ruiz')
  await page.getByRole('button', { name: 'Guardar reserva' }).click()
  await expect(hoja.getByText('Pasa del grupo máximo de 10. Si te cabe, guárdala igualmente.')).toBeVisible()
  await page.getByRole('button', { name: 'Guardar igualmente' }).click()
  await expect(page.getByText('Reserva guardada')).toBeVisible()
})

test('cancelar y deshacer: vuelve a «Confirmada» con el mismo origen', async ({ page }) => {
  await page.goto('/hoy')
  await page.getByRole('link', { name: 'Irene Castro', exact: true }).click()
  await page.getByRole('button', { name: 'Cancelar reserva' }).click()
  await expect(page.getByText('Reserva cancelada')).toBeVisible()
  await expect(page.locator('.tag').first()).toContainText('Cancelada')
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(page.locator('.tag').first()).toContainText('Confirmada')
  await expect(page.locator('.field', { hasText: 'Origen' })).toContainText('Agente')
})

test('cambiar de 21:00 a 22:15: una fila a las 22:15 y ninguna cancelada a las 21:00', async ({ page }) => {
  await page.goto('/hoy')
  await page.locator('li.row-res').getByRole('link', { name: 'Lucía Martín' }).click()
  await page.getByRole('button', { name: 'Cambiar' }).click()
  const hoja = page.getByRole('dialog', { name: 'Cambiar reserva' })
  await hoja.getByRole('button', { name: /^22:15/ }).click()
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByText('Reserva cambiada')).toBeVisible()
  await page.goto('/hoy')
  const filas = page.locator('li.row-res', { hasText: 'Lucía Martín' })
  await expect(filas).toHaveCount(1)
  await expect(filas).toContainText('22:15')
})

test('editar la nota de una reserva de ayer deja solo la nota nueva', async ({ page }) => {
  await page.goto('/reservas?dia=2026-12-11')
  await page.getByRole('link', { name: 'Lucía Martín' }).click()
  await page.getByRole('button', { name: 'Editar nota' }).click()
  await page.getByRole('textbox', { name: 'Nota' }).fill('Prefiere sala.')
  await page.getByRole('button', { name: 'Guardar nota' }).click()
  await expect(page.getByText('Nota guardada')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Prefiere sala.')).toBeVisible()
  await expect(page.getByText('Mesa junto a la ventana.')).toHaveCount(0)
})

test('una reserva de otro local: «No existe esa reserva.» (riesgo 2)', async ({ page }) => {
  await page.goto(`/reservas/${IDS.reservaOtro}`)
  await expect(page.getByText('No existe esa reserva.')).toBeVisible()
})
