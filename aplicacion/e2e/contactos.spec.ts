import { test, expect, sinDesbordar } from './ayuda'

test('la lista de clientes busca por nombre y abre la ficha con sus reservas', async ({ page }) => {
  await page.goto('/contactos')
  const lista = page.getByRole('list', { name: 'Clientes' })
  await expect(lista.getByRole('link', { name: /Lucía Martín/ })).toBeVisible()
  await expect(async () => {
    await page.getByLabel('Buscar cliente').fill('')
    await page.getByLabel('Buscar cliente').fill('maria')
    await expect(lista.getByRole('link', { name: /Lucía Martín/ })).toHaveCount(0, { timeout: 1000 })
  }).toPass()
  await expect(lista.getByRole('link', { name: /María del Carmen/ })).toBeVisible()
  await page.getByLabel('Buscar cliente').fill('')
  await lista.getByRole('link', { name: /Lucía Martín/ }).click()
  await expect(page.getByRole('heading', { name: 'Lucía Martín', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Viene' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Antes' })).toBeVisible()
  await sinDesbordar(page)
})

test('la nota del cliente se guarda', async ({ page }) => {
  await page.goto('/contactos')
  await page.getByRole('list', { name: 'Clientes' }).getByRole('link', { name: /Lucía Martín/ }).click()
  await page.getByRole('button', { name: 'Añadir nota' }).click()
  await page.getByRole('textbox', { name: 'Nota del cliente' }).fill('Le gusta la mesa de la ventana.')
  await page.getByRole('button', { name: 'Guardar nota' }).click()
  // «Editar nota» solo sale cuando el servidor ha dicho que está guardada.
  await expect(page.getByRole('button', { name: 'Editar nota' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Nota del cliente' }).getByText('Le gusta la mesa de la ventana.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Nota del cliente' }).getByText('Le gusta la mesa de la ventana.')).toBeVisible()
})

test('en el ordenador, la lista y la ficha van lado a lado', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/contactos')
  await expect(page.getByText('Elige un cliente para ver sus reservas')).toBeVisible()
  await page.getByRole('list', { name: 'Clientes' }).getByRole('link', { name: /Lucía Martín/ }).click()
  await expect(page.getByRole('heading', { name: 'Lucía Martín', level: 1 })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Clientes' })).toBeVisible()
  await sinDesbordar(page)
})
