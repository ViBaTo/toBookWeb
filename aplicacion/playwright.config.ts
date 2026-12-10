import { defineConfig, devices } from '@playwright/test'

// Pruebas de navegador: en la CI (trabajo «navegador»), contra un Supabase local con los datos de
// e2e/siembra.ts, el servidor de voz de pruebas (e2e/servidor-pruebas.mjs) y la aplicación construida.
// Reloj fijo: sábado 12-dic-2026, 18:00 de Madrid.
export const AHORA_PRUEBAS = '2026-12-12T17:00:00Z'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './e2e/global.setup.ts',
  use: {
    baseURL: process.env.E2E_URL ?? 'http://localhost:3000',
    ...devices['iPhone 13'],
    browserName: 'chromium',
    viewport: { width: 390, height: 844 },
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    trace: 'off',
  },
  webServer: process.env.E2E_URL
    ? undefined
    : {
        command: 'npm run start',
        url: 'http://localhost:3000/entrar',
        reuseExistingServer: true,
        timeout: 120_000,
        env: { TOBOOK_AHORA_PRUEBAS: AHORA_PRUEBAS, PORT: '3000' },
      },
})
