# tobook, pieza 1: cimientos — plan de ejecución

> **Para quien lo ejecute (agente):** SUB-SKILL OBLIGATORIA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea a tarea. Los pasos llevan casilla (`- [ ]`).

**Objetivo:** que haya un solo agente de voz para todos los restaurantes (el local sale del número marcado), que cada llamada quede guardada, que existan cuentas con varios locales y que el panel futuro pueda reservar por la misma puerta que el agente.

**Cómo se monta:** el servidor de Railway (`servidor/`, Node 22 sin dependencias) deja de buscar el local por `agent_id` y lo busca por el número marcado; gana tres entradas nuevas (llamada entrante, eventos de llamada, llamada web) y cuatro rutas para el panel que reutilizan la lógica ya probada. La base «tobook» gana tablas de cuentas, miembros, números, llamadas y pendientes, con seguridad por filas. En Retell quedan dos agentes: el de verdad y el de pruebas.

**Herramientas:** Node 22 (módulos nativos, `fetch`), Vitest, Supabase (PostgREST + Auth), Retell (MCP `retell-vicente`), GitHub Actions en runners de Google.

**Diseño:** `docs/superpowers/specs/2026-12-07-tobook-producto-completo-design.md` (apartados 4.1, 4.2, 4.11 y 5). Este plan se lee junto a él.

## Reglas para todo el plan

- Nada de kliniKOS: ni cuentas, ni bases, ni agentes, ni números, ni sus runners. El +34960326401 es de la clínica Bello: prohibido.
- Solo los proyectos Supabase «tobook» (ref `dttafgkugrfszmkoafbb`) y «tobook-pruebas» (tarea 1). Nunca VIBATO.
- Todo por PR. Rama `tobook/pieza-1`, salida de `tobook/fase-0`; el PR apunta a `tobook/fase-0`. No se toca `master`.
- No se sube `src/assets/images/Group 1000004217.png`.
- No se piden claves por chat ni se escriben en el repo: van en variables de Railway, de GitHub o de Supabase.
- En el Mac de Vicente solo el test suelto: `npx vitest run tests/<archivo>`. La batería entera corre en CI.
- Si una función falla o tarda, el agente nunca confirma una reserva. Una reserva por llamada. Un cambio es un solo paso y, si no cabe, se conserva la anterior. El agente no informa de carta, precios ni alérgenos.
- El servidor sigue sin dependencias de npm.
- Los 25 ficheros de `tests/` que ya existen tienen que seguir en verde. Si uno hay que cambiarlo porque comprobaba el `agent_id`, se cambia su entrada (se le añade el número), no su expectativa.
- Las pruebas simuladas de Retell llaman al servidor real: de una en una, y después se borran las reservas con `call_id='playground'`.
- Saludo único (diseño 4.8): «Buenas, le atiende el asistente virtual de {{nombre_hablado}}. La llamada se graba. ¿En qué le ayudo?»
- Antes de escribir código contra Retell o Supabase se consulta su documentación actual (Context7). Lo comprobado el 7-dic-2026 está en «Datos de Retell» abajo.
- A Vicente se le habla en llano; OK suyo antes de: crear el proyecto de pruebas (tiene coste), aplicar SQL en la base «tobook», y borrar los dos agentes viejos.

## Datos de Retell comprobados (7-dic-2026)

- **Llamada entrante** (`inbound_webhook_url` del número): Retell manda `{event:"call_inbound", call_inbound:{call_id, agent_id?, from_number, to_number}}`, espera 10 s y reintenta 2 veces. Se contesta `{call_inbound:{dynamic_variables:{…}, metadata:{…}, agent_override?:{…}}}`. Misma firma `X-Retell-Signature` que las funciones.
- **Eventos de llamada** (`webhook_url` del agente): `call_ended` trae la llamada entera salvo `call_analysis`; `call_analyzed` trae además `call_analysis.call_summary` y `user_sentiment`. Se contesta 204.
- **Funciones**: el cuerpo trae `call` con `call_id`, `agent_id`, `call_type` (`phone_call`|`web_call`), `from_number`, `to_number`, `metadata` y `retell_llm_dynamic_variables`.
- Cuenta: MCP `retell-vicente`. Voz `custom_voice_c3e5212df87e5341a06ad66e66`, modelo `tell-1`, resto de ajustes como el agente `agent_8cca66db38cdcc24da2d681bd2`.

## Dónde mirar con más cuidado al revisar

1. **Número que no es de ningún local, o local sin ficha completa:** el agente no puede decir «{{nombre_hablado}}» en voz alta ni reservar a ciegas. Prueba en las tareas 3 y 4.
2. **El aviso de llamada entrante falla o tarda:** la llamada entra igual sin ficha; las funciones tienen que seguir encontrando el local por el número, y el agente tiene que tener valores por defecto. Prueba en las tareas 4 y 7.
3. **Local en impago o desactivado:** no reserva, solo recados, y lo dice. Prueba en las tareas 3 y 4.
4. **Un usuario de un restaurante intenta ver o tocar otro local** (por la base o por las rutas del panel). Prueba en las tareas 2 y 6.
5. **El mismo evento de Retell llega dos veces, o `call_analyzed` antes que `call_ended`:** una sola fila por llamada, sin perder el resumen. Prueba en la tarea 5.

---

## Mapa de archivos

| Archivo | Para qué |
|---|---|
| `supabase/tobook_pieza1.sql` | Tablas y columnas nuevas, políticas por fila |
| `servidor/lib/ficha.js` | Convierte un local en lo que el agente dice (horario hablado, extras, variables) |
| `servidor/lib/local.js` | Decide de qué local es una llamada |
| `servidor/lib/sesion.js` | Comprueba quién es el usuario del panel y a qué locales llega |
| `servidor/rutas/entrante.js` | Aviso de llamada entrante: devuelve la ficha |
| `servidor/rutas/eventos.js` | Fin de llamada y análisis: guarda la llamada |
| `servidor/rutas/llamada-web.js` | Abre una llamada desde el navegador para un local |
| `servidor/rutas/panel.js` | Mirar hueco, reservar, cambiar y cancelar desde el panel |
| `servidor/lib/db.js`, `comun.js`, `retell.js`, `index.js` | Se modifican: local por número, tablas nuevas, rutas nuevas |
| `agente/guion-restaurante.md` | Se reescribe a huecos dinámicos y saludo único |
| `agente/pruebas-demo.md` | Resultados de las 12 pruebas con el agente único |
| `.github/workflows/pruebas.yml` | La batería en runners de Google |
| `tests/pieza1-*.test.js` | Pruebas nuevas |

---

### Tarea 1: Dónde se ensaya (base de pruebas y CI)

> Hecho 8-dic: corredores en el proyecto GCP propio «tobook-vibato» (VM `tobook-runners-1`, pagado con los créditos de kliniKOS; kit en `~/Developer/vibato/tobook-runner`). Sin proyecto Supabase de pruebas: Supabase local de usar y tirar en cada CI. SQL de la tarea 2 y de la tarea 6 aplicado en «tobook» el 8-dic con OK de Vicente; funciones idénticas al fichero comprobadas por huella.

**Archivos:** crear `.github/workflows/pruebas.yml`.

- [x] **Paso 1:** crear la rama `tobook/pieza-1` desde `tobook/fase-0`.
- [x] **Paso 2 (cambiado el 8-dic por Vicente: no se paga otro proyecto):** en vez de «tobook-pruebas», cada ejecución de la CI levanta un Supabase local de usar y tirar en el Docker del corredor y le aplica `tobook_fase0.sql`, `tobook_pieza1.sql` y `tobook_pieza1_funciones.sql`. Donde este plan dice «tobook-pruebas», léase ese Supabase local. ~~Texto original:~~ averiguar el coste mensual de un proyecto Supabase nuevo en la organización de «tobook» y decírselo a Vicente en una línea. Con su OK, crear el proyecto «tobook-pruebas» en la misma región y aplicar `supabase/tobook_fase0.sql`. Comprobar: 2 tablas y 7 funciones, igual que en «tobook».
- [x] **Paso 3:** mirar si el repo `ViBaTo/toBookWeb` tiene runners propios (`gh api repos/ViBaTo/toBookWeb/actions/runners`). Si no, registrar uno o dos runners para ESTE repo en las VM de Google (datos en la memoria `reference_gcp_creditos_25k_runners.md`), con etiqueta `gcp-tobook`. No se tocan los runners ni la configuración de kliniKOS.
- [x] **Paso 4:** `pruebas.yml`: en cada PR y en cada push a `tobook/**`, `runs-on: [self-hosted, gcp-tobook]`, Node 22, `npm ci`, `npx vitest run`. Las pruebas contra base real (las de `tests/pieza1-base.test.js`, tarea 2) leen `SUPABASE_PRUEBAS_URL` y `SUPABASE_PRUEBAS_SECRET_KEY` de los secretos del repo y se saltan si no existen.
- [x] **Paso 5:** subir, abrir el PR en borrador contra `tobook/fase-0` y ver la batería actual (25 ficheros) en verde en CI.
- [x] **Paso 6:** commit.

### Tarea 2: Tablas nuevas y seguridad por filas

**Archivos:** crear `supabase/tobook_pieza1.sql`, `tests/pieza1-base.test.js`.

**Produce** (todo aditivo; no se borra ni se renombra nada de lo que hay):

- `tobook_cuentas`: `id uuid pk`, `nombre text`, `creado_en timestamptz`.
- `tobook_miembros`: `usuario_id uuid` (de `auth.users`), `cuenta_id uuid`, `papel text` (`dueno`|`encargado`), `local_id uuid null` (obligatorio si `encargado`, nulo si `dueno`). Único por (`usuario_id`, `cuenta_id`, `local_id`).
- `tobook_locales`, columnas nuevas: `cuenta_id uuid null`, `nombre_hablado text null`, `estado text not null default 'activo'` (`prueba`|`pendiente_numero`|`pendiente_desvio`|`activo`|`impago`|`baja`), `extras_lista text[] not null default '{}'` (valores permitidos: `terraza`,`tronas`,`accesible`,`wifi`,`tarjeta`,`efectivo`,`bizum`,`aparcamiento`), `como_llegar text null` (máximo 300 caracteres), `programa_reservas text null`, `telefono_publico text null`, `operador text null`. Las columnas `extras` y `horario_hablado` se conservan sin usar. `retell_agent_id` pasa a ser opcional.
- `tobook_numeros`: `e164 text pk` (formato `+34` y 9 cifras), `local_id uuid null unique`, `twilio_sid text null`, `notas text null`, `creado_en`. Un número sin `local_id` está libre.
- `tobook_llamadas`: `call_id text pk`, `local_id uuid null`, `tipo text` (`phone_call`|`web_call`), `desde text null`, `a text null`, `inicio timestamptz null`, `fin timestamptz null`, `duracion_s int null`, `acciones text[] not null default '{}'`, `resumen text null`, `sentimiento text null`, `transcripcion jsonb null`, `audio_url text null`, `motivo_fin text null`, `creado_en`.
- `tobook_pendientes`: `id uuid pk`, `local_id uuid`, `tipo text` (`recado`|`sin_confirmar`|`whatsapp`), `nombre text null`, `telefono text null`, `texto text`, `call_id text null`, `atendido_en timestamptz null`, `atendido_por uuid null`, `creado_en`.
- `tobook_reservas`, columnas nuevas: `origen text not null default 'agente'` (`agente`|`personal`|`enlace`), `no_presentado boolean not null default false`, `creada_por uuid null`.
- Función `tobook_locales_de_usuario() returns setof uuid` (`security definer`, `stable`): los locales a los que llega `auth.uid()` (todos los de su cuenta si es `dueno`; el suyo si es `encargado`).
- Políticas: `authenticated` puede **leer** de `tobook_locales`, `tobook_reservas`, `tobook_llamadas`, `tobook_pendientes` y `tobook_numeros` solo las filas cuyo local está en `tobook_locales_de_usuario()`; de `tobook_cuentas` y `tobook_miembros`, solo las suyas. `authenticated` **no escribe** en ninguna tabla (las escrituras van por el servidor). `anon` no ve nada.
- Datos: una cuenta «Demo tobook» con los dos locales que hay; `nombre_hablado` de La Demo = «La Demo», del Pato = «el Pato Mareao»; `extras_lista` y `como_llegar` rellenos a partir de sus `extras` actuales.

- [x] **Paso 1: pruebas que fallan** en `tests/pieza1-base.test.js`, contra «tobook-pruebas», creando por la API de administración dos usuarios (A: dueño de la cuenta 1 con locales L1 y L2; B: encargado de L3 en la cuenta 2) y borrándolos al final:
  - A lee L1 y L2 y no L3; B lee L3 y no L1;
  - A lee las reservas, llamadas y pendientes de L1 y ninguna de L3;
  - A intenta `insert`, `update` y `delete` en `tobook_reservas` con su token → rechazado en los tres;
  - sin token (clave pública) → cero filas en todas las tablas;
  - un `encargado` de L1 no lee L2 aunque sea de la misma cuenta.
- [x] **Paso 2:** ejecutarlas en CI y ver que fallan porque las tablas no existen.
- [x] **Paso 3:** escribir el SQL y aplicarlo en «tobook-pruebas».
- [x] **Paso 4:** ver las pruebas en verde.
- [x] **Paso 5:** enseñar a Vicente en cuatro líneas qué cambia en la base de verdad (solo se añade) y, con su OK, aplicarlo en «tobook». Comprobar que el código de cada función en la base coincide con el fichero y que `anon` y `authenticated` siguen sin poder ejecutar las funciones de reserva.
- [x] **Paso 6:** commit.

### Tarea 3: La ficha que oye el agente

**Archivos:** crear `servidor/lib/ficha.js`, `tests/pieza1-ficha.test.js`.

**Usa:** `horaHablada` de `servidor/lib/comun.js`; `PASO_MINUTOS` (30) de `servidor/lib/aforo.js`: la última hora que se puede reservar de un turno es `hasta` menos 30 minutos.

**Produce:**
- `horarioHablado(turnos) -> string`
- `extrasHablados(extras_lista, como_llegar) -> string`
- `modoDe(local) -> 'normal' | 'solo_recados' | 'sin_local'`: `sin_local` si `local` es nulo; `solo_recados` si `activo` es falso o `estado` es `impago` o `baja`; `normal` en el resto.
- `fichaDeLocal(local) -> { local_id, nombre_local, nombre_hablado, direccion, horario_hablado, extras, modo }`, todo cadenas. Con `local` nulo: `nombre_hablado` = «el restaurante», `modo` = `sin_local` y el resto vacío.
- `SALUDO = 'Buenas, le atiende el asistente virtual de {{nombre_hablado}}. La llamada se graba. ¿En qué le ayudo?'`

- [x] **Paso 1: pruebas que fallan:**

```js
const demo = [
  { dias: [2,3,4,5,6,7], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [2,3,4,5,6,7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
expect(horarioHablado(demo)).toBe(
  'Para comer se puede reservar de martes a domingo, desde la una hasta las tres y media de la tarde. ' +
  'Para cenar, de martes a domingo, desde las ocho de la tarde hasta las once de la noche. Los lunes cerramos.')
const pato = [
  { dias: [1,2,3,4,5,6], desde: '13:00', hasta: '16:00', aforo: 40 },
  { dias: [1,2,3,4,5,6,7], desde: '20:00', hasta: '23:30', aforo: 40 },
]
expect(horarioHablado(pato)).toBe(
  'Para comer se puede reservar de lunes a sábado, desde la una hasta las tres y media de la tarde. ' +
  'Para cenar, todos los días, desde las ocho de la tarde hasta las once de la noche.')
expect(horarioHablado([{ dias: [5,6], desde: '20:00', hasta: '23:30', aforo: 20 }])).toBe(
  'Para cenar se puede reservar viernes y sábado, desde las ocho de la tarde hasta las once de la noche. ' +
  'De domingo a jueves cerramos.')
expect(horarioHablado([])).toBe('')
expect(extrasHablados(['terraza','tronas'], 'Parking público en la plaza de al lado.')).toBe(
  'Tenemos terraza, pero no se puede garantizar mesa fuera. Hay tronas. Parking público en la plaza de al lado.')
expect(extrasHablados([], null)).toBe('')
expect(modoDe(null)).toBe('sin_local')
expect(modoDe({ activo: true, estado: 'impago' })).toBe('solo_recados')
expect(modoDe({ activo: true, estado: 'pendiente_desvio' })).toBe('normal')
expect(fichaDeLocal(null).nombre_hablado).toBe('el restaurante')
expect(fichaDeLocal({ id: 'x', nombre: 'El Pato Mareao', nombre_hablado: null, turnos: pato }).nombre_hablado).toBe('El Pato Mareao')
```

  Y una más: ningún valor de `fichaDeLocal` contiene `{` ni `}` aunque `como_llegar` o `nombre` los traigan (se quitan): una llave en un hueco se leería en voz alta.
- [x] **Paso 2:** `npx vitest run tests/pieza1-ficha.test.js` → falla porque el módulo no existe.
- [x] **Paso 3:** escribir `ficha.js`. Un turno es «comer» si empieza antes de las 17:00 y «cenar» si no. Las horas salen de `horaHablada`; si la primera y la última caen en la misma franja («de la tarde»), la franja se dice solo una vez, al final. Un solo día cerrado se dice «Los lunes cerramos.»; varios, «De domingo a jueves cerramos.» (los rangos pueden dar la vuelta a la semana). Días seguidos se dicen como rango («de martes a domingo»), dos días como «viernes y sábado», los siete como «todos los días». Frase de cada extra: `terraza` → «Tenemos terraza, pero no se puede garantizar mesa fuera.»; `tronas` → «Hay tronas.»; `accesible` → «El local es accesible.»; `wifi` → «Hay wifi gratis.»; `tarjeta`/`efectivo`/`bizum` → una sola frase «Se puede pagar con …»; `aparcamiento` → «Hay aparcamiento cerca.»
- [x] **Paso 4:** ver las pruebas en verde.
- [x] **Paso 5:** commit.

### Tarea 4: El local sale del número marcado

**Archivos:** crear `servidor/lib/local.js`, `servidor/rutas/entrante.js`, `tests/pieza1-local.test.js`; modificar `servidor/lib/retell.js`, `servidor/lib/db.js`, `servidor/lib/comun.js`, `servidor/index.js`.

**Usa:** `fichaDeLocal`, `modoDe` (tarea 3); `tobook_numeros` (tarea 2).

**Produce:**
- `extraerLlamada(payload)` devuelve además `to_number`, `call_type`, `metadata` (objeto) y `variables` (objeto).
- En `db.js`: `obtenerLocalPorNumero(e164) -> local | null` y `obtenerLocalPorId(id) -> local | null`. `COLUMNAS_LOCAL` gana `cuenta_id, nombre_hablado, estado, extras_lista, como_llegar, direccion`. `obtenerLocalPorAgente` se elimina.
- `localDeLlamada(llamada, deps) -> Promise<{ local, via: 'numero'|'metadata'|'pruebas'|null }>` en `local.js`, por este orden:
  1. `call_type` es `phone_call` y hay `to_number` → `obtenerLocalPorNumero(to_number)`;
  2. si no, `metadata.local_id` → `obtenerLocalPorId`;
  3. solo si `agent_id` es igual a `env.RETELL_AGENTE_PRUEBAS`: `variables.local_id` → `obtenerLocalPorId`;
  4. nada → `{ local: null, via: null }`.
- `abrir()` de `comun.js` usa `localDeLlamada`. Un local con `modoDe(local) === 'solo_recados'` se trata como hoy un local con `activo=false` (no reserva; todo sale como «sin confirmar» o recado). La memoria de locales conocidos y `LOCALES_RESPALDO` pasan a indexarse por número (`+34…`); la guardia «*» no cambia.
- Ruta `POST /retell/entrante`: firma válida → busca el local por `call_inbound.to_number` → responde `{ call_inbound: { dynamic_variables: fichaDeLocal(local), metadata: { local_id } } }`. Si la base falla o no hay local: 200 con `fichaDeLocal(null)` (nunca un error: la llamada tiene que entrar). Sin firma: 401.

- [x] **Paso 1: pruebas que fallan** en `tests/pieza1-local.test.js`, con `db` simulada:
  - `phone_call` con `to_number` de L1 → L1, `via:'numero'`, aunque `metadata.local_id` diga L2;
  - `web_call` con `metadata.local_id` = L2 → L2;
  - `web_call` sin metadata y con `variables.local_id` = L2: con el `agent_id` de pruebas → L2; con cualquier otro `agent_id` → `null`;
  - número que no está en `tobook_numeros` → `null`, y la ruta `reservar` responde `ok:false` motivo `error` y avisa a la guardia (lo mismo que hoy un `agent_id` desconocido);
  - local con `estado:'impago'` → `reservar` no guarda nada y el `mensaje_para_agente` manda tomar recado;
  - `/retell/entrante` con número de L1 → `dynamic_variables.nombre_hablado` es el de L1 y `metadata.local_id` es L1;
  - `/retell/entrante` con la base caída → 200 y `modo:'sin_local'`;
  - `/retell/entrante` sin firma → 401;
  - `/retell/entrante` dos veces con el mismo `call_id` → misma respuesta, sin efectos.
- [x] **Paso 2:** ejecutar y ver que fallan.
- [x] **Paso 3:** escribir el código. En los 25 ficheros antiguos, donde la llamada simulada solo traía `agent_id`, añadir `call_type:'phone_call'` y un `to_number` que la `db` simulada reconozca.
- [x] **Paso 4:** `npx vitest run tests/pieza1-local.test.js` en verde; la batería entera, en CI, en verde.
- [x] **Paso 5:** commit.

### Tarea 5: Cada llamada queda guardada

**Archivos:** crear `servidor/rutas/eventos.js`, `tests/pieza1-llamadas.test.js`; modificar `servidor/lib/db.js`, `servidor/rutas/reservar.js`, `cambiar.js`, `cancelar.js`, `recado.js`, `servidor/index.js`.

**Produce:**
- En `db.js`: `apuntarAccion(call_id, local_id, accion)` (`accion`: `reserva`|`cambio`|`cancelacion`|`recado`|`sin_confirmar`): crea la fila de `tobook_llamadas` si no existe y añade la acción sin repetirla. `guardarLlamada(datos)`: inserta o actualiza por `call_id` solo los campos que vienen con valor (nunca borra un `resumen` ya guardado). `guardarPendiente({ local_id, tipo, nombre, telefono, texto, call_id })`.
- Cada ruta, cuando su operación sale bien, llama a `apuntarAccion` en segundo plano (`enSegundoPlano` de `pendientes.js`). `recado.js` llama además a `guardarPendiente`. **Un fallo aquí nunca cambia lo que se le contesta a Retell**: se registra y se sigue.
- Ruta `POST /retell/eventos`: firma válida; `call_ended` y `call_analyzed` → `guardarLlamada` con `tipo`, `desde`, `a`, `inicio`, `fin`, `duracion_s`, `motivo_fin`, `transcripcion` (`transcript_object`), `audio_url` (`recording_url`), y, si viene, `resumen` (`call_analysis.call_summary`) y `sentimiento`. El local se resuelve con `localDeLlamada`. Cualquier otro evento: 204 sin hacer nada. Responde 204 siempre que la firma sea válida, aunque guardar falle (se registra).
- Las llamadas con `call_id` `playground` no se guardan.

- [x] **Paso 1: pruebas que fallan:**
  - `reservar` con éxito → `apuntarAccion(call_id, L1, 'reserva')` una vez; si `apuntarAccion` rechaza, la respuesta a Retell es idéntica;
  - `recado` con éxito → una fila en pendientes con tipo, nombre, teléfono y texto;
  - `call_ended` y luego `call_analyzed` → una sola llamada, con duración y con resumen;
  - `call_analyzed` y luego `call_ended` → una sola llamada y el resumen se conserva;
  - el mismo `call_ended` dos veces → una sola llamada;
  - evento sin firma → 401; evento desconocido → 204;
  - `call_id` `playground` → no se guarda nada.
- [x] **Paso 2:** ejecutar y ver que fallan.
- [x] **Paso 3:** escribir el código.
- [x] **Paso 4:** ver las pruebas en verde.
- [x] **Paso 5:** commit.

### Tarea 6: La puerta del panel

**Archivos:** crear `servidor/lib/sesion.js`, `servidor/rutas/panel.js`, `servidor/rutas/llamada-web.js`, `tests/pieza1-panel.test.js`; modificar `servidor/lib/db.js`, `servidor/index.js`.

**Usa:** `evaluar`, `alternativasTrasLleno` y las funciones de `db` que ya usan las rutas de Retell.

**Produce:**
- `usuarioDe(headers, deps) -> Promise<{ usuario_id, locales: string[], papelEn(local_id) } | null>`: lee `Authorization: Bearer <token>`, lo comprueba contra Supabase Auth (`GET /auth/v1/user`) y carga sus locales de `tobook_miembros`. Token ausente o inválido → `null`.
- Rutas, todas `POST`, cuerpo JSON con `local_id`:
  - `/panel/disponibilidad` `{local_id, fecha, hora, comensales}` → `{cabe, motivo?, ocupados, aforo, alternativas}`;
  - `/panel/reservar` `{local_id, fecha, hora, comensales, nombre, telefono?, notas?, forzar?}` → `{ok, reserva_id?, motivo?}`. Guarda con `origen:'personal'` y `creada_por`;
  - `/panel/cambiar` `{local_id, reserva_id, fecha, hora, comensales, nombre?, telefono?, notas?, forzar?}` → `{ok, reserva_id?, motivo?}`;
  - `/panel/cancelar` `{local_id, reserva_id}` → `{ok}`;
  - `/panel/no-presentado` `{local_id, reserva_id, valor}` → `{ok}`.
- **`forzar`** (diseño 4.11.1): con `forzar:true` se saltan `sin_aforo`, `grupo_grande` y `poca_antelacion`; nunca `cerrado`, `fuera_de_horario` ni `pasado`. Sin `forzar`, valen las mismas reglas que para el agente. El teléfono es opcional aquí.
- `/interno/llamada-web` `{local_id, pruebas?}`: mismo usuario con acceso al local, **o** cabecera `X-Tobook-Interno` igual a `env.INTERNO_TOKEN`. Pide a Retell una llamada web con el agente de `env.RETELL_AGENTE` (o `RETELL_AGENTE_PRUEBAS` si `pruebas`), `metadata:{local_id}` y `retell_llm_dynamic_variables` = `fichaDeLocal(local)`. Devuelve `{access_token, call_id}`.
- Cabeceras CORS solo para los orígenes de `env.PANEL_ORIGENES` (lista separada por comas).
- Si para guardar con `origen` y `creada_por` hacen falta parámetros nuevos en `tobook_reservar` y `tobook_cambiar`, se añaden **con valor por defecto**, para que las llamadas del agente no cambien.

- [x] **Paso 1: pruebas que fallan:**
  - sin token → 401 en las seis rutas;
  - usuario de L1 pide `local_id` L2 → 403, y no se llama a la base de reservas;
  - `/panel/reservar` con 38 de 40 ocupados y 4 comensales: sin `forzar` → `ok:false, motivo:'sin_aforo'`; con `forzar:true` → `ok:true`;
  - `/panel/reservar` con `forzar:true` en lunes cerrado → `ok:false, motivo:'cerrado'`;
  - `/panel/reservar` sin teléfono → `ok:true`;
  - `/panel/cancelar` con una `reserva_id` de otro local → `ok:false`, nada cancelado;
  - una reserva hecha por `/panel/reservar` cuenta en la `disponibilidad` del agente (misma `ocupacion`);
  - `/interno/llamada-web` con el token interno correcto → llama a Retell con `metadata.local_id`; con token interno equivocado y sin usuario → 401;
  - petición desde un origen que no está en `PANEL_ORIGENES` → sin cabeceras CORS.
- [x] **Paso 2:** ejecutar y ver que fallan.
- [x] **Paso 3:** escribir el código.
- [x] **Paso 4:** ver las pruebas en verde; la batería entera, en CI.
- [x] **Paso 5:** commit.

### Tarea 7: El agente único en Retell

**Archivos:** modificar `agente/guion-restaurante.md`, `agente/pruebas-demo.md`, `servidor/README.md`.

**Usa:** todo lo anterior, ya desplegado en Railway.

- [x] **Paso 1:** reescribir el guion. Los huecos de una llave pasan a variables de Retell: `{{nombre_local}}`, `{{nombre_hablado}}`, `{{direccion}}`, `{{horario_hablado}}`, `{{extras}}`, `{{modo}}`. Cambios de texto, y solo estos:
  - saludo = `SALUDO` de la tarea 3; «Eres el asistente virtual del restaurante y ya lo dices en el saludo»;
  - regla nueva: si `{{modo}}` es `solo_recados`, no llames a «disponibilidad» ni a «reservar»: di «Ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante» y toma recado. Si es `sin_local`: «Perdone, este número no está en servicio» y cuelga;
  - se quita la nota «sin "automático" ni aviso de grabación» y se deja la decisión del 7-dic por la tarde;
  - valores por defecto de las variables en el LLM (`default_dynamic_variables`): los de `fichaDeLocal(null)`.
- [x] **Paso 2:** desplegar el servidor (Railway despliega la rama del PR o se despliega a mano con el OK de Vicente) y poner las variables nuevas: `RETELL_AGENTE`, `RETELL_AGENTE_PRUEBAS`, `INTERNO_TOKEN`, `PANEL_ORIGENES`. Comprobar `/salud` y que `/retell/entrante` sin firma da 401. *(9-dic: `RETELL_AGENTE`, `RETELL_AGENTE_PRUEBAS` e `INTERNO_TOKEN` puestas; `PANEL_ORIGENES` queda para cuando haya panel, pieza 3.)*
- [x] **Paso 3:** crear en Retell (`retell-vicente`) el LLM y el agente «tobook · pruebas» con los ajustes del Pato, el guion nuevo, las cinco funciones apuntando a Railway y `webhook_url` = `/retell/eventos`. Apuntar su id en `RETELL_AGENTE_PRUEBAS`.
- [x] **Paso 4:** las 12 llamadas de `agente/pruebas-demo.md` como simulaciones contra «tobook · pruebas», de una en una, pasando `local_id` de La Demo en las variables de cada prueba. Más tres nuevas: (13) mismo agente con `local_id` del Pato → dice «el Pato Mareao» y su horario; (14) `modo:'solo_recados'` → no reserva y toma recado; (15) sin `local_id` → se disculpa y cuelga, sin decir ninguna llave en voz alta. Corregir el guion con lo que falle y repetir solo lo fallado. Borrar después las reservas `playground`. Apuntar cada resultado en `agente/pruebas-demo.md`.
- [x] **Paso 5a:** con las 15 en verde, crear «tobook · agente» como copia exacta del de pruebas y apuntar su id en `RETELL_AGENTE`. *(9-dic: `agent_b9748ece73b1d6ea72db74db8e`, LLM `llm_d3606eb395dc5dc2df78b3d5ba88`, prompt idéntico byte a byte; `/salud` ok y 401 tras el redespliegue; `herramientas/llamar.mjs` abre la llamada con este agente.)*
- [ ] **Paso 5b (Vicente):** Una llamada web real a La Demo por `/interno/llamada-web` (la hace Vicente desde el navegador con `node herramientas/llamar.mjs`): comprobar que la llamada aparece en `tobook_llamadas` con duración, resumen y audio, y la reserva en `tobook_reservas` con `origen:'agente'`.
- [x] **Paso 6:** renombrar los dos agentes viejos a «(viejo) …». *(9-dic: hecho.)*
- [ ] **Paso 6b (Vicente):** OK para borrar «(viejo) tobook · La Demo» y «(viejo) tobook · El Pato Mareao».
- [x] **Paso 7:** en `servidor/README.md`, los pasos para conectar un número cuando lleguen los 960: importarlo en Retell con el agente único y `inbound_webhook_url` = `/retell/entrante`, y añadir su fila en `tobook_numeros`. La primera prueba, al número del agente; el desvío, al final.
- [x] **Paso 8:** commit y PR listo para revisar.

---

## Orden y quién hace qué

| | Claude | Vicente |
|---|---|---|
| Tarea 1 | Todo | OK al coste de la base de pruebas |
| Tarea 2 | Todo | OK para aplicar el SQL en la base de verdad |
| Tareas 3-6 | Todo | Nada |
| Tarea 7 | Guion, agentes, 15 pruebas | Una llamada desde el navegador; OK para borrar los agentes viejos |

**Hecho cuando:** un solo agente contesta como La Demo o como el Pato según el local de la llamada; las 15 pruebas están en verde; una llamada web real deja su llamada (resumen y audio) y su reserva en la base; un usuario de un local no puede ver ni tocar otro; y los 25 ficheros antiguos siguen en verde en CI.

**Lo que este plan no hace:** pantallas (pieza 3), cuestionario y asignación automática de números (pieza 4), cobro (5), WhatsApp (6), contactos (se derivan en la pieza 3 de reservas y llamadas).
