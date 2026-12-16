import { test, expect, sinDesbordar } from './ayuda'
import { IDS, URL_BASE } from './siembra'

test('Hoy enseña la ocupación, los pendientes y las 15 filas', async ({ page }) => {
  await page.goto('/hoy')
  await expect(page.getByText('26 de 40').first()).toBeVisible()
  await expect(page.getByText('Quedan 14')).toBeVisible()
  await expect(page.getByText('Casi lleno')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Pendientes\s*2/ })).toBeVisible()
  await expect(page.locator('li.row-res')).toHaveCount(15)
  await expect(page.locator('li.row-res').getByText('María del Carmen Fernández-Villaverde')).toBeVisible()
  await expect(page.getByText('En 2 h 30 min')).toBeVisible()
  await sinDesbordar(page)
})

test('«Hecho» en un pendiente, «Deshacer» lo devuelve, y con los dos hechos: «Nada pendiente»', async ({ page }) => {
  await page.goto('/hoy')
  await page.getByRole('button', { name: 'Hecho: Diego Romero' }).click()
  await expect(page.getByText('Marcado como hecho')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Pendientes\s*1/ })).toBeVisible()
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(page.getByRole('heading', { name: /Pendientes\s*2/ })).toBeVisible()
  await page.getByRole('button', { name: 'Hecho: Diego Romero' }).click()
  await expect(page.getByRole('heading', { name: /Pendientes\s*1/ })).toBeVisible()
  await page.getByRole('button', { name: 'Hecho: Llamó Javier Ortega' }).click()
  await expect(page.getByText('Nada pendiente. Todo al día.')).toBeVisible()
})

test('tocar «Llamó Javier Ortega» abre la hoja con «Llamar»', async ({ page }) => {
  await page.goto('/hoy')
  await page.getByRole('button', { name: 'Llamó Javier Ortega', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Llamar' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('el filtro «Canceladas» deja 2 filas', async ({ page }) => {
  await page.goto('/hoy')
  await page.getByRole('button', { name: /^Canceladas/ }).click()
  await expect(page.locator('li.row-res')).toHaveCount(2)
})

test('otra sesión apunta una reserva y aparece sin recargar (riesgo 4)', async ({ page }) => {
  await page.goto('/hoy')
  await expect(page.locator('li.row-res')).toHaveCount(15)
  // Lo que llega antes de estar unido al canal se pierde: primero, unido.
  await expect(page.locator('html')).toHaveAttribute('data-envivo', 'SUBSCRIBED', { timeout: 15_000 })
  // Escribe directamente en la base, como haría el agente por su lado.
  const r = await fetch(`${URL_BASE}/rest/v1/tobook_reservas`, {
    method: 'POST',
    headers: { apikey: process.env.SUPABASE_PRUEBAS_SECRET_KEY ?? '', Authorization: `Bearer ${process.env.SUPABASE_PRUEBAS_SECRET_KEY ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ local_id: IDS.casaLola, fecha: '2026-12-12', hora: '22:45', comensales: 2, nombre: 'Rocío Vega', telefono: '600000080' }),
  })
  expect(r.ok).toBe(true)
  await expect(page.locator('li.row-res').getByText('Rocío Vega')).toBeVisible({ timeout: 15_000 })
})

test('a 360 px no hay desplazamiento lateral', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.goto('/hoy')
  await expect(page.locator('li.row-res').first()).toBeVisible()
  await sinDesbordar(page)
})

test('el tablero: cifras del día y «Acaba de entrar»', async ({ page }) => {
  await page.goto('/hoy')
  await expect(page.getByRole('heading', { name: 'Acaba de entrar' })).toBeVisible()
  await expect(page.getByText('Del agente')).toBeVisible()
})

test('en el iPad en horizontal, lo de hoy y lo que entra van lado a lado', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto('/hoy')
  await expect(page.locator('li.row-res').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Acaba de entrar' })).toBeVisible()
  const lista = await page.locator('li.row-res').first().boundingBox()
  const recien = await page.getByRole('heading', { name: 'Acaba de entrar' }).boundingBox()
  expect(recien!.x).toBeGreaterThan(lista!.x + lista!.width - 1)
  await sinDesbordar(page)
})
