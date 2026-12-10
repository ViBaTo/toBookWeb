// Servidor de voz para las pruebas de navegador: el de verdad (servidor/index.js), con la hora fija
// de las pruebas y sin mandar avisos. Variables: SUPABASE_URL, SUPABASE_SECRET_KEY, PORT.
import { crearServidor } from '../../servidor/index.js'
import { crearDb } from '../../servidor/lib/db.js'

const AHORA = new Date(process.env.TOBOOK_AHORA_PRUEBAS ?? '2026-12-12T17:00:00Z')
const env = { ...process.env, PANEL_ORIGENES: '' }
const servidor = crearServidor({
  db: crearDb({ url: env.SUPABASE_URL, clave: env.SUPABASE_SECRET_KEY, timeoutMs: 8000 }),
  avisar: async () => ({ ok: true }),
  env,
  ahora: () => new Date(AHORA),
})
const puerto = Number(env.PORT) || 8787
servidor.listen(puerto, '127.0.0.1', () => console.log(`servidor de voz de pruebas en ${puerto}`))
