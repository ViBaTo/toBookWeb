// Pruebas de la raíz (servidor, base y agente). La aplicación del panel (aplicacion/) tiene las suyas.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
  },
})
