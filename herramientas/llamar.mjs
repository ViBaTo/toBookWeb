#!/usr/bin/env node
// Pantalla interna de Vicente para llamar al agente único desde el navegador, como si fuera un
// cliente de La Demo o del Pato Mareao. Node 22, sin dependencias.
//
//   node herramientas/llamar.mjs      (desde la raíz del repo) → abrir http://localhost:8787
//
// Cómo funciona:
//   1. Al arrancar lee INTERNO_TOKEN de Railway (`railway variables --kv` desde servidor/, el CLI
//      tiene que estar enlazado al servicio). Solo vive en la memoria de este proceso: no se
//      escribe en disco ni se imprime.
//   2. El botón del navegador pide /llamar?local=demo|pato a ESTE servidor local.
//   3. Este servidor llama a /interno/llamada-web de Railway con la cabecera X-Tobook-Interno y
//      devuelve al navegador solo lo que pide startCall() de Retell (call_id, access_token,
//      transport, ice_servers). El token interno nunca llega al navegador.
//   4. El navegador arranca la llamada con el SDK web de Retell (retell-client-js-sdk 3.x por CDN).
//      Cada llamada gasta minutos de Retell.

import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const PUERTO = Number(process.env.PUERTO_LLAMAR) || 8787
const SERVIDOR = 'https://tobookweb-production.up.railway.app'
const LOCALES = {
  demo: { id: 'a435c0db-3295-4b2d-ab04-274a810c2059', nombre: 'La Demo' },
  pato: { id: 'd6533783-738c-462f-9f05-d44fd81daeae', nombre: 'El Pato Mareao' },
}
const SDK = 'https://esm.sh/retell-client-js-sdk@3.0.5'

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function leerTokenInterno() {
  let salida
  try {
    salida = execFileSync('railway', ['variables', '--kv'], {
      cwd: path.join(raiz, 'servidor'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
    })
  } catch {
    throw new Error('No se pudo leer las variables de Railway (¿`railway login` y `railway link` hechos en servidor/?).')
  }
  const linea = salida.split('\n').find((l) => l.startsWith('INTERNO_TOKEN='))
  const valor = linea ? linea.slice('INTERNO_TOKEN='.length).trim() : ''
  if (valor.length < 16) throw new Error('INTERNO_TOKEN no está en Railway (o es demasiado corto).')
  return valor
}

const PAGINA = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tobook · llamar al agente</title>
<style>
  body { font: 16px/1.4 system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; color: #1d1d1f; }
  h1 { font-size: 1.3rem; }
  button { font: inherit; padding: .7rem 1.1rem; margin: .3rem .3rem .3rem 0; border-radius: .6rem; border: 1px solid #ccc; background: #fff; cursor: pointer; }
  button.llamar { background: #0a7d32; color: #fff; border-color: #0a7d32; }
  button.colgar { background: #c62828; color: #fff; border-color: #c62828; }
  button:disabled { opacity: .45; cursor: default; }
  #estado { margin-top: 1rem; min-height: 1.4em; }
  small { color: #666; }
</style>
</head>
<body>
<h1>Llamar al agente de tobook</h1>
<p><small>Llamada desde el navegador con el agente único («tobook · agente»). Gasta minutos de Retell. Hace falta permitir el micrófono.</small></p>
<div>
  <button class="llamar" data-local="demo">Llamar a La Demo</button>
  <button class="llamar" data-local="pato">Llamar al Pato Mareao</button>
</div>
<div><button class="colgar" id="colgar" disabled>Colgar</button></div>
<p id="estado">Lista.</p>
<script type="module">
  import { RetellWebClient } from '${SDK}'
  const estado = document.getElementById('estado')
  const colgar = document.getElementById('colgar')
  const llamar = [...document.querySelectorAll('button.llamar')]
  const cliente = new RetellWebClient()
  const poner = (t) => { estado.textContent = t }
  const enLlamada = (si) => { llamar.forEach((b) => { b.disabled = si }); colgar.disabled = !si }

  cliente.on('call_started', () => poner('En llamada. Hable ahora.'))
  cliente.on('call_ended', () => { poner('Llamada terminada.'); enLlamada(false) })
  cliente.on('error', (e) => { poner('Error en la llamada: ' + e); cliente.stopCall(); enLlamada(false) })

  for (const b of llamar) {
    b.addEventListener('click', async () => {
      enLlamada(true)
      poner('Abriendo la llamada…')
      try {
        const r = await fetch('/llamar?local=' + encodeURIComponent(b.dataset.local), { headers: { 'X-Llamar': '1' } })
        const d = await r.json().catch(() => ({}))
        if (!r.ok || !d.access_token) throw new Error(d.error || ('HTTP ' + r.status))
        await cliente.startCall({
          callId: d.call_id,
          accessToken: d.access_token,
          transport: d.transport || undefined,
          iceServers: Array.isArray(d.ice_servers) && d.ice_servers.length ? d.ice_servers : undefined,
        })
      } catch (e) {
        poner('No se pudo llamar: ' + (e && e.message ? e.message : e))
        enLlamada(false)
      }
    })
  }
  colgar.addEventListener('click', () => { cliente.stopCall(); poner('Colgando…') })
</script>
</body>
</html>
`

function enviar(res, status, cuerpo, tipo = 'application/json; charset=utf-8') {
  const datos = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)
  res.writeHead(status, { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  res.end(datos)
}

export function crearServidorLocal({ token, fetchFn = fetch, puerto = PUERTO }) {
  const hostsValidos = new Set([`localhost:${puerto}`, `127.0.0.1:${puerto}`])
  return http.createServer(async (req, res) => {
    // Solo desde este Mac y con su nombre (evita que otra web abra llamadas por DNS rebinding).
    if (!hostsValidos.has(req.headers.host ?? '')) return enviar(res, 403, { error: 'host_no_valido' })
    const url = new URL(req.url ?? '/', `http://localhost:${puerto}`)

    if (req.method === 'GET' && url.pathname === '/') return enviar(res, 200, PAGINA, 'text/html; charset=utf-8')

    if (req.method === 'GET' && url.pathname === '/llamar') {
      // Cabecera propia: una página de otro origen no la puede mandar sin preflight (que aquí no se contesta).
      if (req.headers['x-llamar'] !== '1') return enviar(res, 403, { error: 'falta_cabecera' })
      const local = LOCALES[url.searchParams.get('local') ?? '']
      if (!local) return enviar(res, 400, { error: 'local_no_valido' })
      let r
      try {
        r = await fetchFn(`${SERVIDOR}/interno/llamada-web`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Tobook-Interno': token },
          body: JSON.stringify({ local_id: local.id }),
          signal: AbortSignal.timeout(15000),
        })
      } catch {
        return enviar(res, 502, { error: 'servidor_no_responde' })
      }
      const d = await r.json().catch(() => null)
      if (!r.ok || !d || typeof d.access_token !== 'string') {
        return enviar(res, 502, { error: `servidor_${r.status}${d?.error ? '_' + d.error : d?.motivo ? '_' + d.motivo : ''}` })
      }
      return enviar(res, 200, {
        local: local.nombre,
        call_id: d.call_id,
        access_token: d.access_token,
        transport: d.transport ?? null,
        ice_servers: Array.isArray(d.ice_servers) ? d.ice_servers : [],
      })
    }

    return enviar(res, 404, { error: 'no_existe' })
  })
}

const ejecutadoDirectamente = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (ejecutadoDirectamente) {
  let token
  try {
    token = leerTokenInterno()
  } catch (e) {
    console.error(e.message)
    process.exit(1)
  }
  crearServidorLocal({ token }).listen(PUERTO, '127.0.0.1', () => {
    console.log(`Abre http://localhost:${PUERTO} (Ctrl+C para parar).`)
  })
}
