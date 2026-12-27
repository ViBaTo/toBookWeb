import { test as base, expect } from '@playwright/test'
import { SESIONES } from './global.setup'
import { sembrar } from './siembra'

/**
 * Cada prueba empieza con los datos recién sembrados. La hora fija (sábado 12, 18:00) la pone el servidor
 * (TOBOOK_AHORA_PRUEBAS). El reloj del navegador NO se toca: con él adelantado, Supabase cree caducada
 * la sesión, la renueva y gasta la renovación que comparten todas las pruebas, y las siguientes se quedan sin sesión.
 */
export const test = base.extend<{ papel: 'dueno' | 'encargado' | null }>({
  papel: ['encargado', { option: true }],
  storageState: async ({ papel }, usar) => {
    await usar(papel ? SESIONES[papel] : { cookies: [], origins: [] })
  },
  page: async ({ page }, usar) => {
    await sembrar()
    await usar(page)
  },
})

export { expect }

/** Sin desplazamiento lateral. */
export async function sinDesbordar(page: import('@playwright/test').Page) {
  const ancho = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(ancho[0]).toBeLessThanOrEqual(ancho[1])
}
