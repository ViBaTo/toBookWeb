import { test as base, expect } from '@playwright/test'
import { AHORA_PRUEBAS } from '../playwright.config'
import { SESIONES } from './global.setup'
import { sembrar } from './siembra'

/** Cada prueba empieza con los datos recién sembrados y el reloj del navegador en el sábado 12, 18:00. */
export const test = base.extend<{ papel: 'dueno' | 'encargado' | null }>({
  papel: ['encargado', { option: true }],
  storageState: async ({ papel }, usar) => {
    await usar(papel ? SESIONES[papel] : { cookies: [], origins: [] })
  },
  page: async ({ page }, usar) => {
    await sembrar()
    await page.clock.setFixedTime(new Date(AHORA_PRUEBAS))
    await usar(page)
  },
})

export { expect }

/** Sin desplazamiento lateral. */
export async function sinDesbordar(page: import('@playwright/test').Page) {
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(ancho[0]).toBeLessThanOrEqual(ancho[1])
}
