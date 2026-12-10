import { test, expect } from './ayuda'
import { entrarComo } from './global.setup'
import { CORREOS } from './siembra'

test.describe('sin sesión', () => {
  test.use({ papel: null })

  test('/hoy lleva a /entrar', async ({ page }) => {
    await page.goto('/hoy')
    await expect(page).toHaveURL(/\/entrar$/)
  })

  test('un correo desconocido ve el mismo mensaje y no entra', async ({ page }) => {
    await page.goto('/entrar')
    await page.getByLabel('Correo').fill('nadie@example.com')
    await page.getByRole('button', { name: 'Enviar código' }).click()
    await expect(page.getByText('Te hemos enviado un código de 6 cifras a nadie@example.com. Escríbelo aquí.')).toBeVisible()
    await page.getByLabel('Código').fill('123456')
    await page.getByRole('button', { name: 'Entrar' }).click()
    await expect(page.getByText('Ese código no vale. Pide otro.')).toBeVisible()
  })

  test('con el código correcto entra en Hoy con «Casa Lola» arriba', async ({ page }) => {
    await entrarComo(page, CORREOS.encargado)
    await expect(page.locator('.topbar')).toContainText('Casa Lola')
  })
})

test.describe('dueño', () => {
  test.use({ papel: 'dueno' })
  test('cambia a «Lola Playa» y la cabecera cambia', async ({ page }) => {
    await page.goto('/hoy')
    await page.getByRole('button', { name: /Cambiar de local/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Lola Playa' }).click()
    await expect(page.locator('.topbar')).toContainText('Lola Playa')
  })
})

test.describe('encargado', () => {
  test('no ve la flecha de cambio de local', async ({ page }) => {
    await page.goto('/hoy')
    await expect(page.getByRole('button', { name: /Cambiar de local/ })).toHaveCount(0)
  })

  test('«Cerrar sesión» vuelve a /entrar y /hoy ya no abre', async ({ page, browser }) => {
    // Sesión propia para no cerrar la guardada.
    const ctx = await browser.newContext()
    const p = await ctx.newPage()
    await entrarComo(p, CORREOS.encargado)
    await p.goto('/mas')
    await p.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(p).toHaveURL(/\/entrar$/)
    await p.goto('/hoy')
    await expect(p).toHaveURL(/\/entrar$/)
    await ctx.close()
    void page
  })
})
