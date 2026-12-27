import { chromium, type FullConfig } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { codigoDe, CORREOS, sembrar } from './siembra'

export const SESIONES = { dueno: 'e2e/.sesiones/dueno.json', encargado: 'e2e/.sesiones/encargado.json' }

/** Entra por la pantalla con el código de 6 cifras (lo da la API de administración). */
export async function entrarComo(page: import('@playwright/test').Page, email: string) {
  await page.goto('/entrar')
  await page.getByLabel('Correo').fill(email)
  await page.getByRole('button', { name: 'Enviar código' }).click()
  await page.getByLabel('Código').waitFor()
  await page.getByLabel('Código').fill(await codigoDe(email))
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL('**/hoy')
}

export default async function globalSetup(config: FullConfig) {
  await sembrar()
  mkdirSync('e2e/.sesiones', { recursive: true })
  const baseURL = config.projects[0].use.baseURL
  const navegador = await chromium.launch()
  for (const papel of ['dueno', 'encargado'] as const) {
    const contexto = await navegador.newContext({ baseURL })
    const page = await contexto.newPage()
    await entrarComo(page, CORREOS[papel])
    await contexto.storageState({ path: SESIONES[papel] })
    await contexto.close()
  }
  await navegador.close()
}
