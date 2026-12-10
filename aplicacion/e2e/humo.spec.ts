import { test, expect } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

test('/entrar responde con el logo y el campo «Correo»', async ({ page }) => {
  await page.goto('/entrar')
  await expect(page.getByRole('img', { name: 'toBook' })).toBeVisible()
  await expect(page.getByLabel('Correo')).toBeVisible()
})
