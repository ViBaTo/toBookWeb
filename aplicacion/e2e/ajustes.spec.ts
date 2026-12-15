import { test, expect, sinDesbordar } from './ayuda'
import { CORREOS } from './siembra'

test('el encargado no cambia los ajustes', async ({ page }) => {
  await page.goto('/ajustes')
  await expect(page.getByText('Solo el dueño cambia los ajustes')).toBeVisible()
})

test.describe('dueño', () => {
  test.use({ papel: 'dueno' })

  test('cambia cómo llegar, lo guarda y ve el equipo', async ({ page }) => {
    await page.goto('/mas')
    await page.getByRole('link', { name: 'Ajustes y equipo' }).click()
    await expect(page.getByRole('heading', { name: /^Ajustes de / })).toBeVisible()
    const equipo = page.getByRole('region', { name: 'Equipo' })
    await expect(equipo.getByText(CORREOS.dueno)).toBeVisible()
    await expect(equipo.getByText(CORREOS.encargado)).toBeVisible()
    const guardar = page.getByRole('button', { name: 'Guardar', exact: true })
    await expect(guardar).toBeDisabled()
    // Hasta que React se engancha a la página, lo escrito no cuenta: se repite hasta que «Guardar» se enciende.
    await expect(async () => {
      // Vaciar antes: si se escribió antes de engancharse React, repetir lo mismo no avisa del cambio.
      await page.getByLabel('Cómo llegar').fill('')
      await page.getByLabel('Cómo llegar').fill('Frente al mercado, con aparcamiento en la plaza.')
      await expect(guardar).toBeEnabled({ timeout: 1000 })
    }).toPass()
    await guardar.click()
    await expect(page.getByText('Guardado. El agente ya lo usa en la próxima llamada.')).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Cómo llegar')).toHaveValue('Frente al mercado, con aparcamiento en la plaza.')
    await sinDesbordar(page)
  })

  test('cerrar un día con reservas avisa antes y no guarda', async ({ page }) => {
    await page.goto('/ajustes')
    const cerrar = page.getByRole('button', { name: 'Cerrar ese día' })
    await expect(async () => {
      await page.getByLabel('Día que cierra').fill('')
      await page.getByLabel('Día que cierra').fill('2026-12-19')
      await expect(cerrar).toBeEnabled({ timeout: 1000 })
    }).toPass()
    await cerrar.click()
    await page.getByRole('button', { name: 'Guardar', exact: true }).click()
    await expect(page.getByText(/Hay 1 reserva confirmada que quedaría fuera/)).toBeVisible()
    await page.getByRole('button', { name: 'Revisarlo' }).click()
    await page.reload()
    await expect(page.getByText('No hay ningún día cerrado por delante.')).toBeVisible()
  })

  test('un turno que se pisa con otro no se manda', async ({ page }) => {
    await page.goto('/ajustes')
    await page.getByRole('button', { name: 'Añadir turno' }).click()
    await expect(page.getByText(/se pisan el mismo día/)).toBeVisible()
  })
})
