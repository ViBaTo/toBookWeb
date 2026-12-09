# toBook, pieza 3: el panel del restaurante — plan de ejecución

> **Para quien lo ejecute (agente):** SUB-SKILL OBLIGATORIA: superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans, tarea a tarea. Los pasos llevan casilla (`- [ ]`).

**Objetivo:** que el personal de un restaurante abra toBook en el móvil, entre con su correo y lleve desde ahí su día: ver las reservas y los pendientes al momento, apuntar, cambiar y cancelar reservas, escuchar las llamadas, consultar sus contactos, ver las cifras del mes y cambiar sus ajustes sin llamar a Vicente.

**Cómo se monta:** una aplicación nueva (Next.js) en la carpeta `aplicacion/` del mismo repo, desplegada en Vercel. Lee de la base «tobook» con la sesión del usuario (las políticas por fila ya existen) y **escribe siempre a través del servidor de voz** (`servidor/`, Railway), que gana las rutas que le faltan. El navegador nunca habla con Railway: lo hace el servidor de la aplicación reenviando la sesión. La base gana lo que el panel necesita (bloqueo de turno, nota de contacto, cifras del mes, búsqueda, aviso en vivo).

**Herramientas:** Next.js 16 (App Router, TypeScript), React 19, `@supabase/ssr`, CSS plano (el `estilo.css` aprobado), Vitest, Playwright, Supabase (Auth, PostgREST, Realtime), Node 22 en `servidor/` y Node 24 en `aplicacion/`, GitHub Actions en los corredores `gcp-tobook`.

**Diseño:** `docs/superpowers/specs/2026-12-07-tobook-producto-completo-design.md` (apartados 3, 4.2, 4.3, 4.7, 4.8, 4.11, 5, 9 y 10). Aspecto: `diseno/maquetas/estilo.css` (manda), `diseno/estilo.md`, `diseno/referencias.md` y las maquetas `hoy.html`, `reserva-nueva.html`, `llamada.html`. Este plan se lee junto a ellos.

## Reglas para todo el plan

- Nada de kliniKOS: ni cuentas, ni bases, ni agentes, ni números, ni sus corredores. El +34960326401 es de la clínica Bello: prohibido.
- Solo el proyecto Supabase «tobook» (ref `dttafgkugrfszmkoafbb`) y el Supabase local de la CI. Nunca VIBATO.
- Todo por PR contra `tobook/fase-0`, en tres tandas: `tobook/pieza-3a` (base y servidor), `tobook/pieza-3b` (aplicación y día a día), `tobook/pieza-3c` (resto de pantallas). Cada tanda sale de `tobook/fase-0` ya fusionada con la anterior y **abre su PR en borrador con el primer push** (tareas 1, 6 y 13): la CI y la vista previa de Vercel cuelgan de ese PR. Al acabar la tanda, el PR se marca como listo para revisar. No se toca `master` ni `src/` (la web vieja).
- La tanda 3a tiene que estar fusionada y desplegada en Railway antes de que la aplicación use sus rutas (qué rama despliega Railway se comprueba en la tarea 5).
- No hay base de pruebas alojada (decisión de Vicente del 8-dic; corrige el diseño 4.11.8): la CI usa un Supabase local de usar y tirar, y la vista previa de Vercel usa la base «tobook» con el local de demostración.
- Cualquier cambio de `aplicacion/package.json` obliga a regenerar su `package-lock.json` por el camino de la tarea 6. Cualquier cambio de SQL, a regenerar `base.tipos.ts` por el mismo camino.
- No se sube `src/assets/images/Group 1000004217.png`.
- No se piden claves por chat ni se escriben en el repo: van en variables de Vercel, de Railway o de GitHub. En el repo solo `aplicacion/.env.example` con los nombres.
- En el Mac de Vicente no se instala nada ni se lanza nada pesado: ni `npm install`, ni `next dev`, ni `next build`, ni `tsc`, ni Playwright, ni Docker. Solo un fichero de pruebas suelto de la raíz (`npx vitest run tests/<archivo>`). Todo lo de `aplicacion/` se comprueba en CI y se mira en la vista previa de Vercel. Vale también para subagentes.
- Lo probado no se rompe: los 30 ficheros de `tests/` siguen en verde. Si una prueba hay que tocarla, se cambia su entrada, no su expectativa.
- Si algo falla o tarda, nunca se enseña «guardada»: solo con `ok:true` del servidor.
- Deshacer es igual de fácil que hacer: marcar hecho, cancelar, «no se presentó» y bloquear un turno se deshacen con un toque.
- Escribir solo por el servidor de voz. El usuario con sesión sigue sin poder insertar, cambiar ni borrar nada en la base (la autocomprobación del SQL lo exige).
- El servidor sigue sin dependencias de npm y con su estilo: errores de forma y permiso con 4xx y `error`; de negocio con 200 y `motivo`; base caída, 503.
- Aspecto: manda `estilo.css`. Móvil primero (390 px; tiene que caber a 360). Fondo blanco, listas de borde a borde, sin tarjetas, radios 3/6/8/12 (redondos solo el botón de reproducir, el icono de pendiente y el interruptor), sin sombras salvo hoja, aviso e interruptor, un solo botón azul por pantalla, letra mínima 12 px, zona de toque mínima 44 px, estado con icono y palabra (nunca solo color), hora en 24 h, solo versión clara. En ordenador, columna centrada de 460 px. Sin Tailwind ni librerías de componentes.
- Textos: de tú, frases cortas, sin exclamaciones, sin inglés ni tecnicismos, cada frase con un dato o una acción. El nombre se escribe «toBook». Los textos de las maquetas aprobadas se conservan literales.
- Datos de ejemplo siempre inventados (Casa Lola, 600 000 0xx). Ningún nombre ni teléfono real en pruebas ni en capturas.
- Pantallas sin maqueta: antes de construir cada una se eligen 2 o 3 referencias de Mobbin (MCP conectado) y se apuntan en `diseno/referencias.md` con qué se toma y qué no. Se copia la estructura, nunca la marca.
- Antes de escribir código contra Next.js, Supabase, Vercel o Playwright se consulta su documentación actual (Context7). Lo comprobado el 9-dic-2026 está abajo.
- A Vicente se le habla en llano y con una sola recomendación. **Permiso ya dado (9-dic-2026, literal: «No quiero dar permiso para aplicar nada, lo acepto todo ya»):** quien ejecuta no se para a pedir OK para nada de lo que este plan describe. Sin preguntar: aplicar `supabase/tobook_pieza3.sql` en «tobook», crear su usuario, sembrar y borrar los datos inventados del local de demostración, configurar el borrado de grabaciones a 30 días en los dos agentes de toBook, y fusionar cada tanda en `tobook/fase-0` con la CI en verde. El permiso vale solo para lo escrito aquí: lo que el plan no describe, se pregunta. Siguen en pie sin excepción: nada de kliniKOS, nada de `master` ni `src/`, ninguna clave por el chat ni en el repo, nada pesado en su Mac. Solo se espera a Vicente en lo que nadie más puede hacer: pegar claves (correo de salida, Vercel) y probar en su iPhone. Sus pruebas en el iPhone no bloquean la fusión: lo que no le guste se corrige en un PR posterior.

## Datos comprobados (9-dic-2026)

- **Versiones exactas** (sin `^` en `next`, `react`, `react-dom`, `@supabase/ssr`): `next` 16.5.1 (hay parche de seguridad anunciado para el 15-dic: subir a ese), `react` y `react-dom` 19.3.1, `typescript` 6.0.3 (la 7 no vale con `eslint-config-next`), `eslint` 10.16.0 + `eslint-config-next` 16.5.1, `@supabase/supabase-js` 2.120.0, `@supabase/ssr` 0.12.7, `vitest` 5.1.2, `jsdom` 31.0.1, `@vitejs/plugin-react` 6.3.1, `vite-tsconfig-paths` 6.1.1, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `@testing-library/user-event` 14.6.14, `@types/react` 19.3.3, `@types/react-dom` 19.3.0, `@playwright/test` 1.65.2, `server-only` 0.0.1, `@types/node` 24. De `vite` (la 8, que exige `@vitejs/plugin-react`) y de `@axe-core/playwright` se fija la versión exacta que dé el registro el día que se escriba el `package.json`. Node 24.x (lo exigen Vitest 5 y jsdom 31).
- **Next 16:** `middleware.ts` ya no existe, es `proxy.ts` (función `proxy`). `cookies()`, `headers()`, `params` y `searchParams` son asíncronos. `next build` no pasa el lint y `next lint` no existe. Con `cacheComponents: true` toda lectura de sesión o de datos va dentro de `<Suspense>`. Con `cacheComponents`, la hora (`new Date()`) solo se lee en el servidor después de leer la sesión (o de `await connection()`), y siempre dentro de `<Suspense>`; si no, `next build` falla. Una acción de servidor es una puerta pública: comprueba sesión y permiso dentro.
- **Supabase Auth:** `createServerClient` / `createBrowserClient` de `@supabase/ssr` con la clave publicable. `getClaims()` para proteger; `getSession()` solo para sacar el `access_token` y reenviarlo. En el `proxy`, devolver el mismo objeto de respuesta y copiar las cabeceras anticaché del segundo argumento de `setAll`. Código de 6 cifras: `signInWithOtp({ email, options: { shouldCreateUser: false } })` y `verifyOtp({ email, token, type: 'email' })`; caduca a la hora; uno cada 60 s. El correo incluido de Supabase manda 2 por hora en todo el proyecto: hace falta SMTP propio.
- **Supabase Realtime:** recomendado hoy, aviso desde la base por canal privado: disparador que llama a `realtime.send(payload jsonb, event text, topic text, private boolean)`, política `select` en `realtime.messages` y cliente con `config: { private: true }` tras `supabase.realtime.setAuth()`. Si ese día no hay partición en `realtime.messages`, el envío falla: hay que probar que no tumba la escritura. `realtime.messages` y `realtime.send` las crea el servicio de tiempo real al arrancar, no la imagen de la base.
- **Servidor de voz** (leído del código): rutas `POST /panel/disponibilidad`, `/panel/reservar`, `/panel/cambiar`, `/panel/cancelar`, `/panel/no-presentado` con `Authorization: Bearer <token de sesión>`. `forzar:true` salta `sin_aforo`, `grupo_grande` y `poca_antelacion`; nunca `cerrado`, `fuera_de_horario` ni `pasado`. Un cambio de día, hora o personas crea una reserva nueva (`sustituye_a`) y cancela la vieja. Un 503 no es «sin sesión». `tobook_reservar` es idempotente por `call_id` (misma llamada y mismos datos → la misma reserva; misma llamada y otros datos → `ya_reservado_en_llamada`) y hay un índice único de `call_id` entre las confirmadas. `/retell/cambiar` no pasa por `evaluar`: llama a `comprobarHueco` por su cuenta. `porReserva` existe en `panel.js` pero no está exportada. `reglasLegibles` no detecta turnos solapados: eso solo lo hace el check de la base. El audio es la URL de Retell tal cual (hoy pública y sin caducidad).
- **Base de verdad «tobook»:** 2 locales, 1 cuenta, 1 llamada, 0 miembros, 0 números, 0 reservas, 0 pendientes. Hoy nadie puede entrar al panel y las únicas llamadas de prueba posibles son desde el navegador (`web_call`).
- **CI:** un trabajo `vitest` en `[self-hosted, gcp-tobook]` (2 corredores), Supabase local `supabase@3.5.0` sin tiempo real, SQL aplicado a mano en orden. Los corredores no traen navegador; tienen `sudo`. Un `workflow_dispatch` solo se puede lanzar si su fichero está en `master`, que no se toca: nada de trabajos manuales. Lo que sube un trabajo con el token del repo no vuelve a disparar la CI.

## Decisiones de quien escribe (aceptadas todas por Vicente el 9-dic-2026)

1. **Entrar:** cada persona con su correo y un código de 6 cifras que le llega al correo. Sin contraseñas. La sesión no caduca en su móvil.
2. **Papeles:** el encargado hace el día a día (reservas, pendientes, llamadas, contactos, bloquear un turno). Solo el dueño cambia la ficha del agente, las reglas, a quién se avisa y los usuarios.
3. **Usuarios:** el dueño añade a un encargado escribiendo su correo en Ajustes. Sin correo de invitación: el encargado entra con su código.
4. **Bloquear un turno:** deja de entrar gente por el agente (dice que está completo y ofrece otra hora). Las reservas que ya había se quedan. El personal puede seguir apuntando a mano, con un aviso de «Turno bloqueado» y «Guardar igualmente».
5. **Cambiar reglas con reservas ya hechas:** se avisa de cuántas quedan fuera y se guarda si el dueño confirma. No se cancela nada solo.
6. **Contactos:** por local y por teléfono. Una reserva apuntada sin teléfono no crea contacto.
7. **Zona (terraza, sala):** no existe el dato; la fila enseña solo las personas. Si alguien la pide, va en la nota.
8. **Etiquetas «llena» y «casi llena» de las horas:** el aforo es por turno, así que se calculan con el turno entero y las personas elegidas. Por eso la segunda línea del aviso de aforo dice «En la cena ya hay 38 de 40» en vez de «A las 21:00 ya hay 38 de 40», como ponía la maqueta.
9. **Número rojo de la barra:** la maqueta aprobada lo dibuja en «Llamadas» con un 1, sin explicar qué cuenta. Se propone moverlo a «Hoy» y que cuente los pendientes sin atender, porque es donde se atienden. Cambio sobre la maqueta, aceptado por Vicente el 9-dic.
10. **Pendientes:** sección arriba en Hoy y, además, pantalla propia con «Hechos» para recuperar uno ya marcado.
11. **«Más»:** Resumen, Ajustes y Cerrar sesión.
12. **Minutos del Resumen:** segundos reales sumados y redondeados al minuto hacia arriba. Las llamadas de prueba desde el navegador no cuentan.
13. **Grabaciones:** se escuchan desde el enlace de Retell. La frase «Las grabaciones se borran a los 30 días» solo se enseña cuando Retell las borre de verdad a los 30 días (se configura en la tarea 13).
14. **Local en impago o de baja:** el panel sigue funcionando (es su libro de reservas) y enseña arriba «El agente no está cogiendo reservas».
15. **Una reserva sin confirmar no ocupa plaza** (la maqueta la sumaba; el servidor no la cuenta). Para que los ejemplos sigan en «38 de 40», en los datos de prueba Nuria Prieto pasa de 4 a 10 personas.
16. **El personal se salta con aviso** el aforo, el grupo máximo y la antelación mínima (diseño 4.11.1). Día cerrado, fuera de horario y hora pasada no se pueden guardar.
17. **Llamadas de prueba desde el navegador:** salen en la lista con la palabra «Prueba». Solo el Resumen las deja fuera.
18. **Pantallas sin maqueta:** se construyen con las piezas aprobadas y referencias de Mobbin, y Vicente las revisa en su iPhone en la vista previa de Vercel al cerrar cada tanda.

## Dónde mirar con más cuidado al revisar

1. **Doble toque o corte de red al guardar:** una sola reserva, y nunca «guardada» sin `ok:true`. Si hay duda, se dice y se relee la lista. Un 503 no cierra la sesión. Prueba en las tareas 3, 7 y 11.
2. **Alguien intenta ver o tocar un local que no es suyo:** cambiando la cookie del local, pegando el id de otra reserva en la dirección, llamando a una acción a mano, o un encargado entrando en Ajustes. Prueba en las tareas 4, 7 y 16.
3. **El día es el de Madrid:** el servidor de Vercel va en UTC. A las 00:30 de Madrid «Hoy» es el día nuevo; «En 25 min» y «pasado» se calculan en hora de Madrid, también el día del cambio de hora. Prueba en la tarea 8.
4. **El aviso en vivo falla:** sin nadie conectado ese día, o con Realtime caído, el agente sigue reservando. Un móvil que vuelve de segundo plano relee. Prueba en las tareas 1 y 10.
5. **Datos a medias:** una reserva cambiada (dos filas) no sale como cancelada; una llamada recién entrada (sin duración ni resumen) no rompe la lista; una grabación que ya no existe dice que no está. Prueba en las tareas 8 y 13.

---

## Mapa de archivos

| Archivo | Para qué |
|---|---|
| `supabase/tobook_pieza3.sql` | Bloqueos, nota de contacto, vista de contactos, cifras del mes, búsqueda, reactivar, aviso en vivo |
| `servidor/lib/aforo.js`, `comun.js`, `db.js`, `index.js` | Se modifican: bloqueos, `turnosValidos`, métodos de base nuevos, rutas nuevas |
| `servidor/rutas/panel.js`, `cambiar.js`, `reservar.js` | Se modifican: clave contra duplicados, `porReserva` exportada, bloqueos en el camino del agente |
| `servidor/rutas/panel-dia.js` | Rutas nuevas del día a día (pendiente, datos, reactivar, nota, bloquear) |
| `servidor/rutas/panel-ajustes.js` | Rutas de dueño: ajustes y usuarios |
| `tests/pieza3-*.test.js` | Pruebas de base y de servidor |
| `vitest.config.js`, `eslint.config.js`, `.gitignore` | Se modifican: aislar `aplicacion/` de la raíz |
| `.github/workflows/pruebas.yml` | Se modifica: SQL nuevo, trabajos `aplicacion` y `navegador`, sin ejecuciones dobles |
| `aplicacion/package.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.mts`, `playwright.config.ts`, `.env.example` | La aplicación y sus herramientas |
| `aplicacion/src/proxy.ts` | Refresca la sesión y manda a `/entrar` |
| `aplicacion/src/estilos/estilo.css` | Copia exacta de `diseno/maquetas/estilo.css` (una prueba vigila que no se separen) |
| `aplicacion/src/lib/supabase/servidor.ts`, `navegador.ts` | Clientes de Supabase |
| `aplicacion/src/lib/sesion.ts` | Usuario, sus locales, su papel y el local activo |
| `aplicacion/src/lib/servidor-voz.ts` | Única puerta hacia Railway |
| `aplicacion/src/lib/base.tipos.ts` | Tipos de la base, generados |
| `aplicacion/src/lib/dominio/*.ts` | Lógica pura: día de Madrid, turnos, ocupación, estados, textos |
| `aplicacion/src/componentes/*` | Las piezas del estilo como componentes |
| `aplicacion/src/acciones/*.ts` | Acciones de servidor (una por operación) |
| `aplicacion/src/app/entrar/` | Entrar con código |
| `aplicacion/src/app/(panel)/…` | `hoy`, `reservas`, `reservas/[id]`, `pendientes`, `llamadas`, `llamadas/[id]`, `contactos`, `contactos/[telefono]`, `mas`, `mas/resumen`, `mas/ajustes/*` |
| `aplicacion/e2e/*.spec.ts`, `e2e/siembra.ts`, `e2e/global.setup.ts`, `e2e/servidor-pruebas.mjs` | Pruebas de navegador, sus datos, las sesiones guardadas y el servidor de voz con reloj fijo |
| `diseno/referencias.md` | Se amplía con las referencias de las pantallas nuevas |

---

## Tanda 3a — base y servidor (rama `tobook/pieza-3a`)

### Tarea 1: Lo que la base necesita para el panel

**Archivos:** crear `supabase/tobook_pieza3.sql`, `tests/pieza3-base.test.js`; modificar `.github/workflows/pruebas.yml` (añadir el fichero a la lista de SQL; arrancar el Supabase local **con** tiempo real).

**Produce** (todo aditivo, en una transacción, idempotente, con `revoke` explícito y autocomprobación al final, como `tobook_pieza1.sql`):

- `tobook_bloqueos`: `id uuid pk`, `local_id uuid not null` (→ `tobook_locales`, restrict), `fecha date not null`, `desde time not null`, `hasta time not null` (`desde < hasta`), `creado_por uuid null` (→ `auth.users`, set null), `creado_en timestamptz`. Único por (`local_id`, `fecha`, `desde`). RLS con lectura de los locales propios.
- `tobook_contactos_notas`: `local_id uuid`, `telefono text` (mismo formato que `tobook_reservas.telefono`), `nota text` (máximo 500), `actualizado_en`, `actualizado_por`. Clave (`local_id`, `telefono`). RLS con lectura de los locales propios.
- `tobook_miembros`: columnas nuevas `id uuid not null default gen_random_uuid()` (clave primaria) y `email text null`.
- `tobook_llamadas.telefono_norm text` generada con `tobook_normalizar_telefono(desde)`, e índice (`local_id`, `telefono_norm`). Índices `tobook_reservas (local_id, telefono)` y `tobook_reservas (sustituye_a) where sustituye_a is not null`.
- Vista `tobook_contactos` (`security_invoker = true`, lectura para `authenticated`): una fila por (`local_id`, `telefono`) con `nombre` (el de la reserva más reciente), `reservas`, `no_presentados`, `canceladas` (canceladas de verdad: sin otra reserva que la sustituya), `ultima_fecha`, `proxima_fecha`, `llamadas`, `nota`.
- `tobook_resumen_mes(p_local uuid, p_mes date) returns jsonb` (`stable`, `security invoker`, ejecutable por `authenticated`): `{ llamadas, minutos, reservas_agente, recados }` del mes de `p_mes` en hora de Madrid. `llamadas` y `minutos`: solo `tipo = 'phone_call'`, mes de `coalesce(inicio, creado_en)`, `minutos = ceil(sum(duracion_s) / 60.0)`. `reservas_agente`: reservas con `origen = 'agente'` y `creado_en` en ese mes, sin contar las canceladas que otra sustituye. `recados`: pendientes `tipo = 'recado'` por `creado_en`.
- `tobook_buscar_reservas(p_local uuid, p_texto text, p_limite int default 50) returns setof tobook_reservas` (`stable`, `security invoker`, ejecutable por `authenticated`): por nombre sin distinguir mayúsculas ni acentos (`create extension if not exists unaccent with schema extensions`, llamada como `extensions.unaccent`) o por teléfono: se quitan del texto los caracteres que no son cifras y, si quedan 3 o más, `telefono like '%' || cifras || '%'`. No llama a `tobook_normalizar_telefono` (el usuario con sesión no puede ejecutarla, y así sigue). Las más recientes primero.
- `tobook_reactivar(p_local uuid, p_reserva uuid, p_aforo int, p_desde time, p_hasta time, p_forzar boolean default false) returns jsonb` (solo `service_role`, mismo bloqueo que `tobook_reservar`): devuelve una cancelada a `confirmada` si cabe. `{ok:true, reserva_id}` · `{ok:false, motivo:'no_encontrada'|'cambiada'|'sin_aforo'}`. Si ya hay otra reserva confirmada con el mismo `call_id` (el cliente canceló y volvió a reservar en la misma llamada), la reactivada vuelve con `call_id` nulo: no se pierde la reserva, sí su enlace con la llamada.
- Aviso en vivo: función de disparador `tobook_avisar_cambio()` (`security definer`, `search_path = ''`) que manda `realtime.send(jsonb_build_object('tabla', TG_TABLE_NAME, 'op', TG_OP), 'cambio', 'local:' || local_id, true)` **dentro de un bloque que captura cualquier error y sigue**; disparadores `after insert or update or delete` en `tobook_reservas`, `tobook_pendientes`, `tobook_llamadas` y `tobook_bloqueos` (sin `local_id`, no avisa). Política `select` en `realtime.messages` para `authenticated`: solo temas `local:<id>` de sus locales (`tobook_locales_de_usuario()`). Por el canal no viaja ningún dato de cliente. El fichero falla con un mensaje claro si `realtime.messages` no existe.
- Si existe `public.rls_auto_enable()`, se le quita el permiso de ejecución a `public`, `anon` y `authenticated`.

- [ ] **Paso 1: pruebas que fallan** en `tests/pieza3-base.test.js` (mismo molde que `pieza1-base.test.js`: `fetch` nativo, se salta sin variables, falla si la URL es la de la base de verdad):
  - con la sesión de un encargado del local A: lee los bloqueos, las notas y los contactos de A; de B, cero filas;
  - `authenticated` no puede insertar, cambiar ni borrar en `tobook_bloqueos`, `tobook_contactos_notas` ni `tobook_miembros` (4xx y la base intacta);
  - `tobook_contactos`: cuatro filas del 600000021 — A confirmada, B confirmada con `no_presentado` y `sustituye_a = D`, C cancelada sin sucesora, D cancelada (la sustituye B) → `reservas: 2`, `no_presentados: 1`, `canceladas: 1`; una llamada con `desde = '+34600000021'` cuenta en `llamadas: 1`;
  - `tobook_resumen_mes`: llamadas de 61 s y 30 s (`phone_call`) y una `web_call` de 300 s → `llamadas: 2`, `minutos: 2`; una llamada a las 23:30 UTC del día 30 cuenta en el mes siguiente de Madrid;
  - `tobook_buscar_reservas('jose')` encuentra «José Pérez»; `('600 000 021')` y `('000 021')` encuentran la del 600000021; `('60')` no busca por teléfono; nunca devuelve las de otro local;
  - `tobook_reactivar`: cancelada que cabe → `ok:true` y vuelve a contar en `tobook_ocupacion`; turno lleno sin forzar → `sin_aforo`; con forzar → `ok:true`; reserva que fue cambiada por otra → `cambiada`; cancelada cuyo `call_id` ya usa otra confirmada → `ok:true` y `call_id` nulo; la llama `authenticated` → rechazada;
  - **con el servicio de tiempo real en marcha y sin ningún cliente conectado, reservar guarda la reserva** (riesgo 4); y, leyendo el fichero, la llamada a `realtime.send` está dentro de un bloque `exception when others`;
  - `anon` no puede ejecutar ninguna función nueva.
- [ ] **Paso 2:** crear la rama `tobook/pieza-3a`, subir solo las pruebas, abrir el PR en borrador contra `tobook/fase-0` y ver que el fichero nuevo falla en CI (faltan tablas y funciones).
- [ ] **Paso 3:** escribir el SQL y, en el mismo commit, añadirlo a la lista de `pruebas.yml`, quitar `realtime` del `-x` del trabajo `vitest` (mirar el nombre exacto del servicio en la CLI 3.5.0) y, antes de aplicar el SQL, esperar hasta 60 s a que `select to_regclass('realtime.messages')` no sea nulo (si no aparece, el paso falla con ese mensaje). Consultar antes la documentación actual de Realtime (firma de `realtime.send`, política en `realtime.messages`, `realtime.topic()`) y de la extensión `unaccent`. La autocomprobación final: `authenticated` sin escritura en ninguna tabla `tobook_*`, `anon` sin nada, vistas con `security_invoker`.
- [ ] **Paso 4:** CI en verde (el fichero nuevo y los 30 de siempre).
- [ ] **Paso 5:** commit.

### Tarea 2: El turno bloqueado lo obedece el agente

**Archivos:** modificar `servidor/lib/aforo.js`, `servidor/lib/comun.js`, `servidor/lib/db.js`, `servidor/rutas/panel.js`, `servidor/rutas/cambiar.js`, `servidor/rutas/reservar.js`; crear `tests/pieza3-bloqueos.test.js`.

**Produce:**
- `db.bloqueos(local_id, desde, hasta) -> Promise<Array<{ fecha, desde, hasta }>>` (fechas ISO, incluidas las dos).
- `comprobarHueco(local, ocupadosEnTurno, pedido, ahora, bloqueos = [])`: si el turno del pedido está bloqueado ese día, `{ cabe:false, motivo:'sin_aforo', bloqueado:true, turno }`. El motivo es `sin_aforo` a propósito: el agente ya sabe decir «está completo» y ofrecer otra hora, y no hay que tocar el guion.
- `calcularAlternativas(local, reservas, pedido, ahora, max, bloqueos = [])`: nunca ofrece un turno bloqueado.
- El bloqueo se comprueba después de `grupo_grande` y `poca_antelacion`, justo antes del aforo.
- `evaluar` lee ocupación y bloqueos a la vez y devuelve también `bloqueos`. `alternativasTrasLleno(local, filas, pedido, turno, ahora, bloqueos = [])`.
- `/retell/cambiar` (que no pasa por `evaluar`) lee los bloqueos antes de su `comprobarHueco` y los pasa también a sus alternativas. Añadir nota o contacto a la misma reserva sin moverla sigue permitido.
- `/panel/disponibilidad` añade `bloqueado: true` cuando toca. `/panel/reservar` y `/panel/cambiar` sin `forzar` a un turno bloqueado → `sin_aforo`; con `forzar` lo saltan.
- Si `deps.db.bloqueos` no es una función, se toma como sin bloqueos (mismo criterio que `reservaDeLlamada` en `reservar.js`); si existe y falla o no devuelve una lista, `motivo:'error'`. Las bases simuladas de las pruebas existentes no se tocan.

- [ ] **Paso 1: pruebas que fallan:**
  - cena del 12-dic bloqueada, agente pide 2 a las 21:00 → `sin_aforo`, y las alternativas no incluyen esa cena;
  - comida del mismo día sin bloquear → cabe;
  - personal con `forzar:true` en la cena bloqueada → `ok:true`; sin `forzar` → `sin_aforo` con `bloqueado:true`;
  - el agente cambia una reserva de la comida a la cena bloqueada → `sin_aforo`, la vieja sigue igual y `db.cambiar` no se llama;
  - tras un `sin_aforo` de la base, las alternativas no ofrecen la cena bloqueada de mañana;
  - con una base simulada sin método `bloqueos`, `tests/reservar.test.js` y `tests/pieza1-panel.test.js` dan lo mismo que hoy;
  - **la lectura de bloqueos falla → `motivo:'error'`, nunca `cabe:true`**;
  - sin bloqueos, los resultados de `tests/aforo.test.js` no cambian (los parámetros nuevos van al final y con valor por defecto).
- [ ] **Paso 2:** `npx vitest run tests/pieza3-bloqueos.test.js` → falla.
- [ ] **Paso 3:** escribir el código. Los bloqueos se leen para el mismo rango de días que la ocupación.
- [ ] **Paso 4:** el fichero suelto en verde; en CI, toda la batería.
- [ ] **Paso 5:** commit.

### Tarea 3: Rutas del día a día

**Archivos:** crear `servidor/rutas/panel-dia.js`, `tests/pieza3-panel-dia.test.js`; modificar `servidor/rutas/panel.js`, `servidor/lib/db.js`, `servidor/index.js` (`RUTAS_PANEL`).

**Usa:** `abrirPanel` (ya exportada) y `porReserva`, que se exporta en esta tarea y vale solo para rutas con respuesta `{ok}` / `no_encontrada` / `cambiada` (`reserva-datos`); `/panel/reactivar` compone su respuesta completa a partir de `abrirPanel`. `evaluar` de `comun.js`, `db.reservaDeLlamada`, `tobook_reactivar` (tarea 1), `db.bloqueos` (tarea 2).

**Produce** (todas `POST`, con sesión, mismas respuestas de entrada que las rutas que ya hay):

| Ruta | Entrada | Respuesta |
|---|---|---|
| `/panel/reservar` (se amplía) | añade `clave?: uuid` | con `clave`, guarda con `call_id = 'panel:' + clave`: repetir la misma petición devuelve `{ok:true, reserva_id, existente:true}` sin crear otra, **también si la primera llenó el turno** (si `evaluar` dice `sin_aforo`, antes de contestar se mira `db.reservaDeLlamada` con esa clave). Misma `clave` con otro día, hora o personas → `{ok:false, motivo:'ya_guardada', reserva_id}`. `clave` mal formada → `400 clave_no_valida` |
| `/panel/reserva-datos` | `{ local_id, reserva_id, nombre?, telefono?, notas? }` | sustituye (no añade) nombre, teléfono y nota de una reserva no cancelada, aunque su hora ya haya pasado. `{ok:true}` · `falta_nombre` · `telefono_no_valido` · `telefono_obligatorio` (quitar el teléfono a una reserva que no es del personal) · `no_encontrada` |
| `/panel/reactivar` | `{ local_id, reserva_id, forzar? }` | deshace una cancelación con las mismas reglas que reservar. `{ok:true, reserva_id}` · `sin_aforo` (con `ocupados`, `aforo` y `bloqueado?`) · `pasado` · `cerrado` · `fuera_de_horario` · `cambiada` · `no_encontrada` |
| `/panel/pendiente-atendido` | `{ local_id, pendiente_id, valor: boolean }` | pone o quita `atendido_en` y `atendido_por`. `{ok:true}` · `no_encontrada` |
| `/panel/contacto-nota` | `{ local_id, telefono, nota }` | guarda la nota fija (vacía = se borra). `{ok:true}` · `telefono_no_valido` · `datos_invalidos` (más de 500) |
| `/panel/bloquear-turno` | `{ local_id, fecha, desde, valor: boolean }` | `desde` tiene que ser el inicio de un turno de ese día. `{ok:true, reservas_en_turno}` · `pasado` · `datos_invalidos` |

- [ ] **Paso 1: pruebas que fallan.** Para cada ruta: sin token → 401; local ajeno → 403 **sin llamar a ninguna función de la base**; la base falla → `motivo:'error'`. Además:
  - reservar dos veces con la misma `clave` → una sola reserva, la segunda con `existente:true`; sin `clave`, igual que hoy;
  - turno en 38 de 40, dos peticiones de 2 personas con la misma `clave` → la segunda `ok:true, existente:true`, no `sin_aforo` (riesgo 1);
  - misma `clave` y otra hora → `ya_guardada` con el `reserva_id` de la primera;
  - `reserva-datos` con nota nueva sobre una reserva de ayer → `ok:true` y la nota queda sustituida;
  - `reserva-datos` sobre una reserva de otro local → `no_encontrada`;
  - cancelar y `reactivar` → la reserva vuelve con el mismo `id` y `origen`;
  - `reactivar` con el turno lleno → `sin_aforo` con `ocupados` y `aforo`; con `forzar:true` → `ok:true`;
  - `pendiente-atendido` con `valor:true` y luego `false` → `atendido_en` vuelve a nulo;
  - `bloquear-turno` con `desde:'20:00'` un día cuyo turno empieza a las 20:30 → `datos_invalidos`; bloquear dos veces → `ok:true` las dos; desbloquear uno que no existe → `ok:true`.
- [ ] **Paso 2:** `npx vitest run tests/pieza3-panel-dia.test.js` → falla.
- [ ] **Paso 3:** escribir las rutas. Toda escritura por id lleva el filtro `local_id` en la misma petición. Ningún registro de fallo lleva nombres ni teléfonos.
- [ ] **Paso 4:** fichero suelto en verde; CI entera en verde.
- [ ] **Paso 5:** commit.

### Tarea 4: Rutas del dueño (ajustes y usuarios)

**Archivos:** crear `servidor/rutas/panel-ajustes.js`, `tests/pieza3-panel-ajustes.test.js`; modificar `servidor/lib/db.js`, `servidor/index.js`.

**Usa:** `usuario.papelEn(local_id)` de `sesion.js`; validadores de `aviso.js` (`destinoSms`, `destinosCorreo`, `tieneDestinoAviso`).

**Produce:**
- `turnosValidos(turnos): boolean` en `comun.js`, con las mismas reglas que `tobook_turnos_validos` de la base: lista; `dias` no vacío, de 1 a 7; horas `HH:MM`; `desde < hasta`; aforo de 1 a 999999; sin solape entre turnos que comparten día. Si aun así la base rechaza por un check (`http_400_23514`), la ruta contesta `datos_invalidos` sin `campo`.
- `POST /panel/ajustes` `{ local_id, cambios, confirmar? }`. Solo dueño (`403 solo_dueno`). `cambios` admite solo: `nombre_hablado`, `direccion`, `extras_lista`, `como_llegar`, `turnos`, `dias_cerrados`, `grupo_max`, `antelacion_min_minutos`, `telefono_aviso`, `email_aviso`; cualquier otra clave → `400 campo_no_permitido`. Respuestas: `{ok:true}` · `{ok:false, motivo:'datos_invalidos', campo}` · `{ok:false, motivo:'sin_destino_aviso'}` · `{ok:false, motivo:'hay_afectadas', afectadas: n}` cuando el cambio de `turnos` o `dias_cerrados` deja fuera reservas confirmadas de hoy en adelante y no viene `confirmar:true`.
- `POST /panel/usuarios` `{ local_id, accion, email?, miembro_id? }`. Solo dueño. `accion:'listar'` → `{ok:true, usuarios:[{ miembro_id, email, papel, local_id }]}` de su cuenta. `'anadir'` (con `email`) → crea o localiza el usuario en Supabase Auth con el correo ya confirmado y lo da de alta como `encargado` de ese local; `{ok:true}` · `email_no_valido` · `ya_esta`. `'quitar'` (con `miembro_id`) → borra esa fila de `tobook_miembros` (no el usuario); `{ok:true}` · `no_encontrada` · `no_se_puede` (un dueño, o un miembro de otra cuenta).

- [ ] **Paso 1: pruebas que fallan:**
  - un encargado llama a `/panel/ajustes` o a `/panel/usuarios` → `403 solo_dueno` sin tocar la base (riesgo 2);
  - `cambios: { estado: 'activo' }` o `{ cuenta_id: … }` → `400 campo_no_permitido`;
  - turnos solapados → `datos_invalidos` con `campo:'turnos'`; `extras_lista: ['piscina']` → `datos_invalidos`; `como_llegar` de 301 caracteres → `datos_invalidos`;
  - quitar el móvil y el correo de aviso a la vez → `sin_destino_aviso`;
  - quitar el turno de cena con 3 reservas confirmadas de mañana → `hay_afectadas` con `afectadas: 3`; con `confirmar:true` → `ok:true` y las reservas siguen ahí;
  - `anadir` un correo que ya es encargado de ese local → `ya_esta`; `quitar` un miembro de otra cuenta → `no_se_puede`;
  - `listar` no devuelve usuarios de otra cuenta.
- [ ] **Paso 2:** fichero suelto → falla.
- [ ] **Paso 3:** escribir las rutas. Consultar antes la documentación actual de la API de administración de Supabase Auth (crear usuario confirmado, buscar por correo). El horario que dice el agente sale solo de los turnos nuevos en la llamada siguiente: no hay nada más que tocar. En `servidor/README.md`, una línea: al cambiar a quién se avisa desde el panel, `LOCALES_RESPALDO` no se actualiza sola.
- [ ] **Paso 4:** fichero suelto en verde; CI entera en verde.
- [ ] **Paso 5:** commit y marcar el PR de `tobook/pieza-3a` como listo para revisar.

### Tarea 5: Ponerlo en la base de verdad y dejar entrar al primero

- [ ] **Paso 1:** aplicar `supabase/tobook_pieza3.sql` en «tobook» (permiso ya dado). Antes, una consulta de solo lectura confirma que las firmas de `tobook_reservar` y `tobook_cambiar` son las de `tobook_pieza1_funciones.sql` y que en «tobook» existen `realtime.messages` y `realtime.send`.
- [ ] **Paso 2:** aplicar el SQL y comprobar por lectura: tablas, vista, funciones, disparadores y política; el asesor de seguridad sin avisos nuevos.
- [ ] **Paso 3:** comprobar qué rama despliega Railway (si no se puede ver sin él, es lo único que se le pregunta; si no es `tobook/fase-0`, parar). Fusionar el PR 3a con la CI en verde. **Nunca se fusiona 3a sin el paso 2 hecho:** con el código nuevo y sin la tabla `tobook_bloqueos`, el agente dejaría de reservar. Tras el despliegue de Railway: `GET /salud` → 200 y `POST /panel/pendiente-atendido` sin token → 401.
- [ ] **Paso 4:** crear el usuario de Vicente con el correo de su sesión (no se escribe en el repo) y su fila de `dueno` en la cuenta de demostración.
- [ ] **Paso 5 (Vicente):** en Supabase, Authentication: poner el correo de salida propio (el mismo servicio que ya manda los avisos del servidor) y dejar la plantilla de acceso con el código de 6 cifras (`{{ .Token }}`), comprobando que el código mide 6 cifras. Se le guía paso a paso; las claves las pega él.

---

## Tanda 3b — la aplicación y el día a día (rama `tobook/pieza-3b`)

### Tarea 6: La carpeta nueva y su CI

**Archivos:** crear `aplicacion/` (`package.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.mts`, `playwright.config.ts`, `.env.example`, `src/app/layout.tsx`, `src/app/entrar/page.tsx` (versión mínima, sin lógica: logo y campo «Correo»), `public/logo-toBook.png`, `src/estilos/estilo.css`, `e2e/humo.spec.ts`), `vitest.config.js` (raíz), `tests/pieza3-estilo.test.js`; modificar `eslint.config.js`, `.gitignore`, `.github/workflows/pruebas.yml`.

**Produce:**
- `aplicacion/` con su propio `package.json` y `package-lock.json`, sin workspaces. `engines.node: "24.x"`. Scripts: `dev`, `build`, `start`, `lint` (`eslint .`), `tipos` (`tsc --noEmit`), `test` (`vitest run`), `e2e` (`playwright test`). Versiones exactas del apartado «Datos comprobados», incluida `@axe-core/playwright` (se usa en la tarea 17, pero entra ya para no rehacer el lock). Sin Tailwind.
- `next.config.ts`: `cacheComponents: true`, `partialPrefetching: true`, y las cabeceras `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `src/estilos/estilo.css` idéntico byte a byte a `diseno/maquetas/estilo.css`, importado una sola vez en `src/app/layout.tsx`. `public/logo-toBook.png` idéntico a `diseno/maquetas/img/logo-toBook.png`. Lo propio de cada componente va en su `*.module.css` usando las mismas variables.
- Variables (`.env.example`, solo nombres): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SERVIDOR_VOZ_URL`.
- Raíz: `vitest.config.js` con `test.include = ['tests/**/*.test.js']`; `aplicacion` en los `ignores` de ESLint; `.next/`, `out/`, `next-env.d.ts`, `*.tsbuildinfo`, `test-results/`, `playwright-report/` en `.gitignore` (sin tocar las líneas de `servidor/.env*`).
- **Ficheros generados, sin instalar nada en el Mac y sin trabajos manuales:** salen de la CI del propio PR como artefactos. Trabajo `aplicacion`: si falta `aplicacion/package-lock.json` o `npm ci` dice que no cuadra con `package.json`, ejecuta `npm install --package-lock-only`, sube el resultado como artefacto `package-lock` y falla con el mensaje «baja el artefacto y súbelo». Trabajo `navegador`: si `src/lib/base.tipos.ts` no coincide con lo que genera la base (`supabase gen types typescript`), sube el generado como artefacto `tipos` y falla. El ejecutor baja el artefacto con `gh run download <id> -n <nombre>` (descargar un fichero no es instalar), lo coloca y hace commit: ese push sí dispara la CI.
- `pruebas.yml`: `push` solo en `tobook/fase-0` y `pull_request` para lo demás (se acaban las ejecuciones dobles). Trabajo nuevo `aplicacion` (Node 24, `working-directory: aplicacion`, caché de npm con `cache-dependency-path: aplicacion/package-lock.json` cuando el lock exista): `npm ci` → `npm run lint` → `npm run tipos` → `npm test` → `npm run build` con variables de relleno. Trabajo nuevo `navegador`: Supabase local con tiempo real y con el buzón local (`realtime` y `mailpit` fuera del `-x`), todo el SQL, comprobar que `base.tipos.ts` coincide con lo que genera la base, construir la aplicación, `npx playwright install --with-deps chromium`, `npm run e2e`, y subir el informe si falla. En esta tarea solo pasa `e2e/humo.spec.ts`; sembrar datos y arrancar el servidor de voz se añaden en la tarea 7.

- [ ] **Paso 1: pruebas que fallan:** `tests/pieza3-estilo.test.js` — `aplicacion/src/estilos/estilo.css` es idéntico a `diseno/maquetas/estilo.css` y `aplicacion/public/logo-toBook.png` al de `diseno/`; `aplicacion/package.json` no tiene `tailwindcss` ni ninguna versión con `^` en `next`, `react`, `react-dom` ni `@supabase/ssr`; el `vitest.config.js` de la raíz solo incluye `tests/**/*.test.js`. Y una prueba de humo de navegador `e2e/humo.spec.ts`: `/entrar` responde y enseña el logo y el campo «Correo».
- [ ] **Paso 2:** `npx vitest run tests/pieza3-estilo.test.js` → falla.
- [ ] **Paso 3:** crear la rama `tobook/pieza-3b` y abrir el PR en borrador. Escribir los ficheros a mano (no se puede lanzar `create-next-app` en el Mac). Obtener el `package-lock.json` y `base.tipos.ts` por los artefactos de la CI, como se dice arriba. Consultar antes la documentación actual de Next (instalación, `proxy`, Cache Components) y de Playwright en CI.
- [ ] **Paso 4:** los tres trabajos de la CI en verde.
- [ ] **Paso 5 (Vicente, solo lo que exija su cuenta):** crear en Vercel un proyecto nuevo con la carpeta `aplicacion` como raíz y `tobook/fase-0` como rama de producción, solo construir cuando cambie esa carpeta, y poner las tres variables (las pega él o se ponen sin pasar por el chat). En vista previa y en producción apuntan al proyecto «tobook» (dirección y clave publicable) y a `https://tobookweb-production.up.railway.app`. El proyecto de la web vieja no se toca. Comprobar que el PR enseña su vista previa.
- [ ] **Paso 6:** commit.

### Tarea 7: Entrar, el local activo y la puerta al servidor

**Archivos:** crear `aplicacion/src/proxy.ts`, `src/lib/supabase/servidor.ts`, `src/lib/supabase/navegador.ts`, `src/lib/sesion.ts`, `src/lib/servidor-voz.ts`, `src/app/entrar/acciones.ts`, `src/app/(panel)/layout.tsx`, `src/app/(panel)/mas/page.tsx`, `src/app/(panel)/llamadas/page.tsx` y `contactos/page.tsx` (provisionales), `src/acciones/local.ts`, `src/acciones/sesion.ts`, `src/lib/dominio/reloj.ts`, `src/lib/servidor-voz.test.ts`, `src/lib/sesion.test.ts`, `e2e/entrar.spec.ts`, `e2e/siembra.ts`, `e2e/global.setup.ts`, `e2e/servidor-pruebas.mjs`; completar `src/app/entrar/page.tsx` (ya existe); modificar `.github/workflows/pruebas.yml` (sembrar y arrancar el servidor de voz en el trabajo `navegador`).

**Produce:**
- `crearClienteServidor(): Promise<SupabaseClient<Database>>` y `crearClienteNavegador(): SupabaseClient<Database>`.
- `proxy(request)`: refresca la sesión con `getClaims()`; sin sesión, manda a `/entrar` (salvo `/entrar` y los ficheros estáticos); con sesión en `/entrar`, manda a `/hoy`.
- `sesionActual(): Promise<Sesion | null>` con `Sesion = { usuarioId: string; email: string; locales: LocalResumen[]; activo: LocalResumen; papel: 'dueno' | 'encargado' }` y `LocalResumen = { id: string; nombre: string; estado: string }`. Los locales se leen de la base con la sesión del usuario; el activo sale de la cookie `tb_local` **solo si está entre sus locales**, y si no, el primero por nombre.
- `cambiarLocal(localId: string): Promise<void>` (acción): valida que es suyo y guarda la cookie.
- `llamarServidor<T>(ruta: RutaPanel, cuerpo: object): Promise<Respuesta<T>>` con `Respuesta<T> = { tipo: 'ok'; datos: T } | { tipo: 'sin_sesion' } | { tipo: 'no_disponible' } | { tipo: 'duda' }`. Solo servidor (`import 'server-only'`). Comprueba la sesión, saca el token en cada llamada, añade `local_id` del local activo (nunca el que venga del navegador), corta a los 10 s. 401 → `sin_sesion`; 503 y 5xx → `no_disponible`; tiempo agotado o corte de red → `duda`.
- `/entrar`: dos pasos en la misma pantalla, correo y código. Textos: «Entra en toBook», «Correo», «Enviar código», «Te hemos enviado un código de 6 cifras a {correo}. Escríbelo aquí.», «Código», «Entrar», «Enviar otro código». Mismo mensaje exista o no el correo. Código malo o caducado: «Ese código no vale. Pide otro.»
- `(panel)/layout.tsx`: cabecera con el nombre del local (abre la hoja de locales si hay más de uno, con un visto en el activo), barra de pestañas «Hoy · Reservas · Llamadas · Contactos · Más» con `aria-current` en la activa y el número de pendientes sin atender en «Hoy» (con 0 no sale), y el aviso «El agente no está cogiendo reservas» si el local está en `impago` o `baja`.
- `/mas` con «Cerrar sesión» (`cerrarSesion()` en `src/acciones/sesion.ts`) y el correo con el que ha entrado; la tarea 15 le añade «Resumen» y «Ajustes». `/llamadas` y `/contactos` provisionales con una frase: «Todavía no está. Llega en la siguiente tanda.»
- `ahora(): Date` en `src/lib/dominio/reloj.ts`: la única forma de leer la hora en la aplicación. Devuelve la hora real, salvo que exista `TOBOOK_AHORA_PRUEBAS` y no se esté en Vercel (`process.env.VERCEL` vacío).
- **Reloj de las pruebas de navegador: fijo en `2026-12-12T17:00:00Z`** (sábado 12-dic, 18:00 de Madrid). El trabajo `navegador` arranca el servidor de voz con `e2e/servidor-pruebas.mjs`, que importa `crearServidor` de `servidor/index.js` y le pasa ese `ahora` y un `avisar` que no envía nada (`servidor/index.js` no se toca); la aplicación arranca con `TOBOOK_AHORA_PRUEBAS`; y en el navegador, `page.clock.setFixedTime` con el mismo instante.
- `e2e/siembra.ts`, lista cerrada. Cuenta «Grupo Lola» con dos locales (Casa Lola, con comida 13:00-16:00 y cena 20:00-23:00, aforo 40; y Lola Playa), un dueño, un encargado de Casa Lola y un encargado de otra cuenta. Sábado 12: las 15 filas de `hoy.html`, con Nuria Prieto en 10 personas (así la cena suma 38 confirmadas y la comida 26) y Diego Romero como fila `sin_confirmar` y como pendiente `sin_confirmar`; el pendiente de recado de Javier Ortega. Viernes 11: Lucía Martín, 2 personas, 14:00, con nota. Lunes 14: José Pérez, 2 personas, 14:00, 600 000 030. Llamadas de diciembre: la del 600 000 021 de 92 s con reserva y conversación, una de 61 s con recado, una sin `duracion_s` ni `resumen`, y una `web_call` de 300 s. `sembrar()` borra y vuelve a crear los datos del local antes de cada prueba. Si una tarea posterior necesita un dato nuevo, se añade aquí y se dice en el commit.
- `e2e/global.setup.ts` crea una vez una sesión guardada por papel (`storageState`); solo `entrar.spec.ts` entra por la pantalla. `entrarComo(page, email)`: escribe el correo, pulsa «Enviar código», pide el código con la API de administración de Auth (`generate_link`, campo `email_otp`) y lo teclea. Confirmar antes en la documentación actual que ese código vale con `verifyOtp({ type: 'email' })`; si no, leerlo del buzón local.

- [ ] **Paso 1: pruebas que fallan:**
  - `servidor-voz.test.ts`: 401 → `sin_sesion`; **503 → `no_disponible` (no cierra sesión)**; tiempo agotado → `duda`; el `local_id` enviado es el activo aunque el cuerpo traiga otro; la cabecera es `Authorization: Bearer <token>`;
  - `sesion.test.ts`: cookie `tb_local` con un local que no es suyo → se ignora y vale el primero (riesgo 2);
  - `e2e/entrar.spec.ts`: sin sesión, `/hoy` lleva a `/entrar`; correo desconocido → mismo mensaje y no entra; código correcto → `/hoy` con «Casa Lola» arriba; el dueño cambia a «Lola Playa» y la cabecera cambia; el encargado no ve la flecha de cambio; «Cerrar sesión» en «Más» vuelve a `/entrar` y `/hoy` ya no abre; el build pasa con el layout leyendo la sesión dentro de `<Suspense>`.
- [ ] **Paso 2:** verlas fallar en CI.
- [ ] **Paso 3:** escribir el código. Referencias de Mobbin para la pantalla de entrar (2 o 3, apuntadas en `diseno/referencias.md`). El logo va solo aquí.
- [ ] **Paso 4:** CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 8: La lógica del panel, sin pantallas

**Archivos:** crear `aplicacion/src/lib/dominio/fechas.ts`, `turnos.ts`, `reservas.ts`, `llamadas.ts`, `textos.ts` y sus `*.test.ts`.

**Usa:** `ahora()` de `reloj.ts` (tarea 7) solo en quien llama: estas funciones reciben la hora como parámetro.

**Produce** (funciones puras; las pantallas no calculan nada por su cuenta):
- `hoyEnMadrid(ahora: Date): string` (`'YYYY-MM-DD'`), `horaEnMadrid(ahora: Date): string`, `minutosHasta(ahora: Date, fecha: string, hora: string): number`, `formatearDia(fecha: string, forma: 'largo' | 'corto'): string` («Sábado, 12 de diciembre» / «sáb 12 dic»).
- `turnosDelDia(local, fecha): Turno[]` con `Turno = { desde: string; hasta: string; aforo: number; nombre: string }`. Nombre: «Comida» si empieza antes de las 17:00, «Cena» si no; con más de dos turnos, «Turno de HH:MM». Día cerrado → `[]`.
- `horasDeTurno(turno): string[]`: cada 15 minutos desde `desde` hasta la última anterior a `hasta` (el servidor admite cualquier hora de `[desde, hasta)`).
- `ocupacionDeTurno(reservas, turno, bloqueos): { ocupados: number; aforo: number; quedan: number; estado: 'libre' | 'casi_lleno' | 'lleno' | 'bloqueado' }`. Cuentan las `confirmada` (también las de «no se presentó»); no las `cancelada` ni las `sin_confirmar`. «Casi lleno» por encima del 90 %. El estado `bloqueado` se escribe «Bloqueado» en el medidor y en la cabecera del turno.
- `etiquetaDeHora(ocupacion, comensales): 'llena' | 'casi llena' | null`: «llena» si `ocupados + comensales > aforo`; «casi llena» si quedarían 3 o menos.
- `estadoVisible(reserva, idsSustituidos: Set<string>): 'confirmada' | 'sin_confirmar' | 'cancelada' | 'no_presentado' | 'cambiada'`. Una cancelada que otra reserva sustituye es `cambiada` y no sale en las listas.
- `reservaViva(reservas, id): Reserva`: sigue `sustituye_a` hacia delante hasta la fila que nadie sustituye. `llamadaDeReserva(reservas, id): string | null`: sigue `sustituye_a` hacia atrás hasta el primer `call_id` que no empiece por `panel:`.
- `origenVisible(origen): string`: `agente` → «Agente», `personal` → «Personal», `enlace` → «Cliente».
- `resultadoDeLlamada(acciones: string[]): string`: «Reserva sin confirmar», «Reserva hecha», «Reserva cambiada», «Reserva cancelada», «Recado» (en ese orden de preferencia si hay varias) y «Sin reserva» si no hay ninguna.
- `duracion(segundos: number | null): string` («1 min 32 s»; nulo → «En curso»), `personas(n): string` («1 persona» / «4 personas»).
- `textoDeMotivo(motivo: string): string`: `cerrado` → «Ese día está cerrado.» · `fuera_de_horario` → «A esa hora no hay turno.» · `pasado` → «Esa hora ya ha pasado.» · `grupo_grande` → «Pasa del grupo máximo.» · `poca_antelacion` → «Queda menos tiempo del que pides de antelación.» · `local_no_activo` → «Este local no está activo.» · `no_encontrada`, `cambiada` y `ya_guardada` → «Esta reserva ha cambiado. Te enseñamos cómo está ahora.» · cualquier otro → «No se ha podido guardar. Inténtalo otra vez.»
- `avisoDeAforo(o: { ocupados; aforo; comensales; turno; bloqueado? }): { titulo: string; lineas: string[] }`. Título «Pasa del aforo» y tres líneas: «Con esta mesa, la cena queda en 44 de 40» · «En la cena ya hay 38 de 40; con estas 6 personas se pasa en 4.» (con 1: «con esta persona») · «Tú conoces tu sala: si te cabe, guárdala igualmente.» Con `bloqueado`: título «Turno bloqueado» y una línea, «La cena de hoy está bloqueada: el agente no da mesa. Si quieres, guárdala igualmente.»
- `avisoDeRegla(motivo, local): { titulo; lineas } | null`: `grupo_grande` → «Pasa del grupo máximo de {n}. Si te cabe, guárdala igualmente.»; `poca_antelacion` → «Queda menos de la antelación mínima. Si te viene bien, guárdala igualmente.»; cualquier otro motivo → `null` (no se puede guardar).

- [ ] **Paso 1: pruebas que fallan** (con los valores de la maqueta):
  - `hoyEnMadrid(new Date('2026-12-12T23:30:00Z'))` → `'2026-12-13'`; `hoyEnMadrid(new Date('2026-06-30T22:30:00Z'))` → `'2026-07-01'` (riesgo 3);
  - `minutosHasta` el 25-oct-2026 (cambio de hora) entre las 01:30 y las 03:30 de Madrid → 180;
  - comida 13:00-16:00 aforo 40 con las 6 reservas de la maqueta → `{ ocupados: 26, quedan: 14, estado: 'libre' }`; cena con las 9 filas sembradas (una sin confirmar de 6 y una cancelada) → `ocupados: 38` y `casi_lleno`; con 40 → `lleno`; con un bloqueo de ese turno → `bloqueado`;
  - `etiquetaDeHora` con 38 de 40 y 6 personas → `'llena'`; con 30 de 40 y 8 → `'casi llena'`; con 10 de 40 y 2 → `null`;
  - `estadoVisible` de una cancelada cuyo `id` está en `idsSustituidos` → `'cambiada'` (riesgo 5); confirmada con `no_presentado` → `'no_presentado'`;
  - `resultadoDeLlamada(['recado','reserva'])` → «Reserva hecha»; `([])` → «Sin reserva»;
  - `avisoDeAforo({ ocupados: 38, aforo: 40, comensales: 6, turno: 'cena' })` → las tres líneas literales de arriba; con `bloqueado: true` → título «Turno bloqueado»;
  - `avisoDeRegla('grupo_grande', { grupo_max: 10 })` → «Pasa del grupo máximo de 10. Si te cabe, guárdala igualmente.»; `avisoDeRegla('cerrado', …)` → `null`;
  - `horasDeTurno({ desde: '20:00', hasta: '23:00' })` da 12 horas, de `'20:00'` a `'22:45'`, como la maqueta;
  - el agente reserva (`call_id` X), el personal la cambia de hora → `reservaViva` de la vieja da la nueva y `llamadaDeReserva` de la nueva da X;
  - `origenVisible('enlace')` → «Cliente»;
  - `textoDeMotivo('lo_que_sea')` → «No se ha podido guardar. Inténtalo otra vez.»
- [ ] **Paso 2:** verlas fallar en CI.
- [ ] **Paso 3:** escribir las funciones (con `Intl` y la zona `Europe/Madrid`, sin librerías de fechas).
- [ ] **Paso 4:** CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 9: Las piezas del estilo como componentes

**Archivos:** crear en `aplicacion/src/componentes/`: `Icono.tsx`, `Boton.tsx`, `Grupo.tsx`, `FilaReserva.tsx`, `Etiqueta.tsx`, `FilaPendiente.tsx`, `Medidor.tsx`, `Filtros.tsx`, `Opciones.tsx`, `Campo.tsx`, `Hoja.tsx`, `AvisoEnLinea.tsx`, `AvisoDeshacer.tsx`, `Vacio.tsx`, `FilaEnlace.tsx`, `Interruptor.tsx`, `Cargando.tsx`, sus `*.module.css` y `componentes.test.tsx`.

**Produce:** un componente por pieza de `estilo.css` y de los `<style>` de las maquetas (lista completa en el informe de diseño: `.row-res`, `.tag`, `.card-pend`/`.pend-row`, `.occ`, `.chips`, `.chip` de opción, `.field`, `.sheet`, `.alert`, `.toast`, `.empty`, `.link-row`, `.switch`). Nombres distintos para lo que chocaba: `Filtros` (el `.chip` de Hoy) y `Opciones` (el `.chip` de Reserva nueva). Un solo juego de iconos en `Icono.tsx` (trazo 1.75, puntas redondas, `currentColor`), con los dibujos de `hoy.html`.
- `FilaReserva({ reserva, estado, enlace })`: hora, nombre (corta a 2 líneas), personas, nota, origen (`origenVisible`) y estado. Sin zona.
- `Hoja({ titulo, alCerrar, pie, children })`: `role="dialog"`, `aria-modal`, foco atrapado, se cierra con Escape, devuelve el foco a quien la abrió.
- `AvisoDeshacer({ texto, alDeshacer })`: dura 6000 ms, `role="status"`, el foco pasa a «Deshacer».
- `Cargando`: líneas grises con la forma de la lista (para `loading.tsx`); pantalla de error común: «No se ha podido cargar.» y «Reintentar».

- [ ] **Paso 1: pruebas que fallan:**
  - `FilaReserva` con «María del Carmen Fernández-Villaverde» y una nota de 120 caracteres: se pinta entera sin desbordar la rejilla (clases de corte presentes) y el estado lleva icono y palabra;
  - `Etiqueta` de cada estado enseña su palabra literal: «Confirmada», «Sin confirmar», «Cancelada», «No se presentó»;
  - `Hoja`: Escape la cierra y el foco vuelve al botón que la abrió;
  - `AvisoDeshacer`: a los 6000 ms desaparece; «Deshacer» llama a `alDeshacer` una sola vez;
  - ningún `*.module.css` usa un color, un radio o un espacio que no sea una variable de `estilo.css` (la prueba lee los ficheros y falla con `#`, `px` de radio o `rgb(` sueltos, salvo `0`, `0.5px`, `1px`, `50%`, `inherit` y lo que lleva `Interruptor.module.css`: radio de 16 px y la sombra del botón, tal como están en `alta-pregunta.html`).
- [ ] **Paso 2:** verlas fallar en CI.
- [ ] **Paso 3:** escribir los componentes pasando el CSS de las maquetas a módulos sin cambiar valores; donde una maqueta lleve un color suelto que ya es una variable (el `#FAFAFC` de `.link-row` → `var(--bg-soft)`), se usa la variable.
- [ ] **Paso 4:** CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 10: Hoy, en vivo

**Archivos:** crear `aplicacion/src/app/(panel)/hoy/page.tsx`, `loading.tsx`, `error.tsx`, `src/componentes/EnVivo.tsx`, `src/acciones/pendientes.ts`, `src/lib/lecturas/dia.ts`, `e2e/hoy.spec.ts`.

**Usa:** tareas 7, 8 y 9; ruta `/panel/pendiente-atendido`; canal `local:<id>` (tarea 1).

**Produce:**
- `leerDia(localId, fecha): Promise<{ local; reservas; bloqueos; pendientes }>` (lectura con la sesión del usuario).
- La pantalla de `hoy.html`, en su orden: medidores de ocupación por turno, «Pendientes» con número, «Lo próximo» (la siguiente reserva confirmada, «En 25 min»), «Reservas» con filtros («Todas», «Sin confirmar», «Canceladas») y turnos con cabecera pegajosa («Cena · 9 reservas · 38 de 40»). Con 0 pendientes: «Nada pendiente. Todo al día.» Día sin reservas: «Hoy no hay reservas», su frase y «Añadir reserva» como único botón azul, sin el «+» de arriba. Día cerrado: «Hoy está cerrado.» Turno bloqueado: «Bloqueado» en su medidor y en su cabecera.
- Tocar la fila de un pendiente abre una `Hoja` con el texto entero, la hora, «Llamar» (si hay teléfono), el enlace a su llamada y «Hecho». La misma hoja se usa en `/pendientes` (tarea 15). El título «Pendientes» no enlaza hasta la tarea 15.
- `marcarPendiente(pendienteId: string, valor: boolean)` (acción): al marcar sale «Marcado como hecho · Deshacer».
- `EnVivo({ localId })` (cliente), montado una sola vez en `(panel)/layout.tsx`: vale para todas las pantallas y para el número de la barra. Se une al canal privado `local:<localId>`; con cada aviso `cambio` relee (`router.refresh()`, agrupando los que lleguen en 300 ms); relee también al volver la pestaña a primer plano y al reconectar.

- [ ] **Paso 1: pruebas que fallan** (`e2e/hoy.spec.ts`, móvil de 390 px, con la siembra):
  - se ven «26 de 40», «Quedan 14», «Casi lleno», «Pendientes 2», las 15 filas y el nombre largo sin romper la fila;
  - «Hecho» en el pendiente de Diego Romero → desaparece, el contador baja a 1 y sale «Marcado como hecho»; «Deshacer» lo devuelve; al marcar los dos sale «Nada pendiente. Todo al día.»;
  - tocar «Llamó Javier Ortega» abre la hoja con «Llamar»;
  - estando en `/reservas`, entra un pendiente y el número de «Hoy» sube sin recargar;
  - **otra sesión (el servidor de pruebas) apunta una reserva → aparece en la lista sin recargar** (riesgo 4);
  - con el canal cortado, al volver a primer plano la lista se pone al día;
  - el filtro «Canceladas» deja 2 filas y esconde el turno que se queda vacío;
  - una reserva cambiada de hora sale una vez, en su hora nueva, no como cancelada;
  - a 360 px no hay desplazamiento lateral.
- [ ] **Paso 2:** verlas fallar en CI.
- [ ] **Paso 3:** escribir la pantalla. Lecturas dentro de `<Suspense>` con `Cargando`.
- [ ] **Paso 4:** CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 11: Apuntar una reserva y su ficha

**Archivos:** crear `aplicacion/src/componentes/ReservaNueva.tsx`, `src/app/(panel)/reservas/[id]/page.tsx`, `src/acciones/reservas.ts`, `src/app/api/disponibilidad/route.ts`, `e2e/reserva.spec.ts`.

**Usa:** `/panel/disponibilidad`, `/panel/reservar` (con `clave`), `/panel/cambiar`, `/panel/cancelar`, `/panel/reactivar`, `/panel/no-presentado`, `/panel/reserva-datos`.

**Produce:**
- Hoja «Reserva nueva» como `reserva-nueva.html`: Personas (1 a 9 y «10+», que abre el campo «¿Cuántas?», de 10 a 60), Día («Hoy», «Mañana», «Otro día» con el selector de fecha del sistema), Hora (las de `horasDeTurno`, agrupadas por turno con su nombre), Nombre, Teléfono «opcional», Nota. Botón «Guardar reserva»; si pasa del aforo, el aviso en línea y «Guardar igualmente» (manda `forzar:true`). «Elegir otra hora» lleva a la más cercana que cabe. Lo mismo con el turno bloqueado, el grupo máximo y la antelación mínima (`avisoDeRegla`): aviso en línea y «Guardar igualmente». Solo `cerrado`, `fuera_de_horario` y `pasado` impiden guardar. La frase del WhatsApp no se enseña (es de la pieza 6).
- `POST /api/disponibilidad` (Route Handler con sesión): reenvía a `/panel/disponibilidad`.
- Acciones: `guardarReserva(datos, clave)`, `cambiarReserva(id, datos)`, `cancelarReserva(id)`, `reactivarReserva(id)`, `marcarNoPresentado(id, valor)`, `guardarDatosReserva(id, datos)`. Todas devuelven `{ ok: true } | { ok: false; texto: string; aviso?: AvisoAforo; releer?: true }`. La `clave` se crea al abrir la hoja y se reutiliza en cada intento; tras `duda` o `ya_guardada` se cierra la hoja y se relee, y al volver a abrirla se crea otra.
- Ficha de reserva: día, hora, personas, nombre, teléfono (con «Llamar»), nota, origen y estado; «Cambiar» (abre la hoja con sus datos), «Cancelar reserva» (con «Reserva cancelada · Deshacer»), «No se presentó» (interruptor, solo si su hora ya pasó), enlace a su llamada (`llamadaDeReserva`) y a su contacto si tiene teléfono. Referencias de Mobbin apuntadas antes.
- Respuesta `duda`: «No sabemos si se ha guardado. Mira la lista antes de repetir.» y se relee.

- [ ] **Paso 1: pruebas que fallan** (`e2e/reserva.spec.ts`):
  - 2 personas, hoy, 21:00, «Javier Ortega» → sale en Hoy como «Personal» y «Confirmada»;
  - 6 personas a las 21:00 con 38 de 40 → aviso «Con esta mesa, la cena queda en 44 de 40» y botón «Guardar igualmente»; al guardar, el medidor dice «44 de 40»;
  - **doble toque en «Guardar reserva» → una sola fila** (riesgo 1);
  - 12 personas con grupo máximo 10 → el aviso de grupo y se guarda con «Guardar igualmente»;
  - «10+» y 14 en «¿Cuántas?» → se guarda con 14 personas;
  - el servidor tarda más de 10 s → el texto de duda, sin «guardada», y la lista releída;
  - un día cerrado → «Ese día está cerrado.» y no deja guardar;
  - cancelar → «Reserva cancelada»; «Deshacer» → vuelve a «Confirmada» con el mismo origen;
  - cambiar de 21:00 a 22:00 → una fila a las 22:00 y ninguna cancelada a las 21:00;
  - editar la nota de una reserva de ayer → queda la nota nueva, no las dos;
  - `/reservas/<id de otro local>` → «No existe esa reserva.» (riesgo 2).
- [ ] **Paso 2:** verlas fallar en CI.
- [ ] **Paso 3:** escribir el código.
- [ ] **Paso 4:** CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 12: Reservas de cualquier día y búsqueda

**Archivos:** crear `aplicacion/src/app/(panel)/reservas/page.tsx`, `loading.tsx`, `src/componentes/TiraDeDias.tsx`, `e2e/reservas.spec.ts`.

**Produce:** tira de 7 días con el de hoy marcado y flechas de semana (el día va en la dirección: `/reservas?dia=2026-12-14`), la misma lista por turnos de Hoy con su ocupación, el «+» de reserva nueva con ese día ya elegido, y un campo «Buscar por nombre o teléfono» que usa `tobook_buscar_reservas` y enseña los resultados con su día. Sin resultados: «No hay reservas con ese nombre o teléfono.» Referencias de Mobbin ya apuntadas en `referencias.md` §1.

- [ ] **Paso 1: pruebas que fallan:** el lunes 14 enseña sus reservas y no las del sábado; «jose» encuentra «José Pérez»; «600 000 021» encuentra a Lucía Martín; un `dia` mal escrito en la dirección enseña hoy; un día pasado se puede ver y no ofrece el «+».
- [ ] **Paso 2-4:** fallar, escribir, CI en verde.
- [ ] **Paso 5:** commit y marcar el PR de `tobook/pieza-3b` como listo para revisar.
- [ ] **Paso 6:** sembrar en el local de demostración de «tobook», con datos inventados, las reservas de hoy hasta 38 de 40 en la cena y 2 pendientes. Se anota qué filas son, para borrarlas al cerrar la pieza.
- [ ] **Paso 7 (Vicente):** abrir la vista previa en el iPhone, entrar con su correo y probar: ver Hoy, apuntar una reserva, pasarse del aforo, cancelar y deshacer, marcar un pendiente. La tanda se fusiona con la CI en verde, sin esperarle; lo que no le guste se corrige en un PR posterior.

---

## Tanda 3c — el resto de pantallas (rama `tobook/pieza-3c`)

### Tarea 13: Llamadas

**Archivos:** crear `aplicacion/src/app/(panel)/llamadas/page.tsx`, `llamadas/[id]/page.tsx`, `src/componentes/Reproductor.tsx`, `src/componentes/Conversacion.tsx`, `src/lib/dominio/conversacion.ts` y su prueba, `e2e/llamadas.spec.ts`.

**Produce:**
- Lista por días («Hoy», «Ayer», «lunes 7 dic»): hora, duración, quién (nombre del contacto si se conoce, si no el teléfono, si no «Número oculto»), resultado (`resultadoDeLlamada`) y una línea del resumen. Salen todas las llamadas del local; las hechas desde el navegador llevan la palabra «Prueba» junto a la hora. 50 por tanda con «Ver más».
- Ficha como `llamada.html`: quién y cuándo, el resultado como título, el resumen, la reserva enlazada (`reservaViva` de la que tiene ese `call_id`), «Grabación» y «Conversación», y los botones «Llamar» y «Ver contacto». Sin botón azul.
- `turnosDeConversacion(transcripcion: unknown): Array<{ quien: 'Agente' | 'Cliente'; texto: string; segundo: number }>`: tolera `null` y formas desconocidas devolviendo `[]`.
- `Reproductor({ url, duracion })`: `<audio preload="none">` propio con los controles de la maqueta (reproducir, posición con `role="slider"`, velocidad 1× / 1,5× / 2×, flechas ±5 s). Si el audio falla: «Esta grabación ya no está disponible.» Tocar una frase salta a su segundo.
- Llamada sin resumen todavía: «Se está preparando el resumen.» Sin grabación: no se enseña el reproductor.

- [ ] **Paso 1: pruebas que fallan:** `turnosDeConversacion(null)` → `[]`; con la forma real de Retell (consultar su documentación actual y la única llamada guardada en «tobook», por lectura; de ella solo se copia la forma, y el texto, el nombre y el teléfono de la prueba son inventados) → turnos con su segundo; la `web_call` sembrada sale con «Prueba»; la lista enseña «Reserva hecha» y «1 min 32 s»; una llamada sin `duracion_s` ni `resumen` sale como «En curso» y su ficha no se rompe (riesgo 5); un `audio_url` que da 404 → «Esta grabación ya no está disponible.»; `/llamadas/<id de otro local>` → «No existe esa llamada.»
- [ ] **Paso 2-4:** crear la rama `tobook/pieza-3c` y abrir el PR en borrador; fallar, escribir, CI en verde.
- [ ] **Paso 5:** configurar que Retell borre las grabaciones a los 30 días, solo en los dos agentes de toBook (nunca en los de kliniKOS), y comprobar por lectura que quedó puesto; entonces la ficha enseña «Las grabaciones se borran a los 30 días.» Si no se puede configurar, la frase no sale.
- [ ] **Paso 6:** commit.

### Tarea 14: Contactos

**Archivos:** crear `aplicacion/src/app/(panel)/contactos/page.tsx`, `contactos/[telefono]/page.tsx`, `src/acciones/contactos.ts`, `e2e/contactos.spec.ts`.

**Produce:** lista de `tobook_contactos` del local por nombre, con buscador y, en cada fila, nombre, teléfono y «5 reservas · 1 vez no vino». Ficha: iniciales, nombre, teléfono, «Llamar» y «Nueva reserva» (abre la hoja con nombre y teléfono puestos), tres cifras («Reservas», «No vino», «Canceladas»), la nota fija con «Editar» (`guardarNota(telefono, nota)` → `/panel/contacto-nota`), y debajo sus reservas y sus llamadas en una sola lista por fecha. Vacío: «Todavía no hay contactos. Aparecen solos con la primera reserva con teléfono.» Referencias de Mobbin: `referencias.md` §7 y dos nuevas para la lista.

- [ ] **Paso 1: pruebas que fallan:** Lucía Martín sale con «2 reservas»; guardar la nota «Celíaca» → se ve en la ficha y al recargar; borrarla → desaparece; un teléfono de otro local en la dirección → «No existe ese contacto.»; una nota de 501 caracteres → «La nota es demasiado larga.»
- [ ] **Paso 2-4:** fallar, escribir, CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 15: Pendientes, Más y Resumen

**Archivos:** crear `aplicacion/src/app/(panel)/pendientes/page.tsx`, `mas/resumen/page.tsx`, `e2e/mas.spec.ts`; modificar `mas/page.tsx` (añadir «Resumen» y «Ajustes») y `hoy/page.tsx` (el título «Pendientes» enlaza a `/pendientes`).

**Produce:**
- `/pendientes` (se llega desde el título «Pendientes» de Hoy): dos vistas, «Por hacer» y «Hechos». Cada pendiente con su icono por tipo (recado, sin confirmar, WhatsApp), quién, el texto, la hora, «Llamar» si hay teléfono y enlace a su llamada. En «Hechos», «Volver a pendiente».
- `/mas`: «Resumen» y «Ajustes» por encima de «Cerrar sesión» y del correo, que ya están (tarea 7).
- `/mas/resumen`: el mes en curso y flechas para los anteriores. Cuatro cifras de `tobook_resumen_mes`: «Llamadas cogidas», «Reservas del agente», «Recados», «Minutos». Mes sin datos: ceros y «Aún no hay llamadas este mes.» Referencias de Mobbin nuevas apuntadas antes.

- [ ] **Paso 1: pruebas que fallan:** un pendiente marcado en Hoy sale en «Hechos» y «Volver a pendiente» lo devuelve a Hoy; el Resumen de diciembre enseña «3» llamadas cogidas, «3» minutos (92 s + 61 s; la de prueba no cuenta), «1» recado y las reservas del agente que salen de la siembra (el número exacto se calcula de la lista de la tarea 7 y se escribe literal en la prueba); un mes futuro no se ofrece.
- [ ] **Paso 2-4:** fallar, escribir, CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 16: Ajustes

**Archivos:** crear `aplicacion/src/app/(panel)/mas/ajustes/page.tsx`, `ajustes/agente/page.tsx`, `ajustes/reglas/page.tsx`, `ajustes/bloqueos/page.tsx`, `ajustes/avisos/page.tsx`, `ajustes/usuarios/page.tsx`, `ajustes/suscripcion/page.tsx`, `src/acciones/ajustes.ts`, `e2e/ajustes.spec.ts`.

**Usa:** `/panel/ajustes`, `/panel/usuarios`, `/panel/bloquear-turno`; `Sesion.papel`.

**Produce** (lista agrupada con filas «dato + Cambiar», como el alta dibujada):
- **Lo que dice el agente** (dueño): nombre como se pronuncia, dirección, extras (lista cerrada: terraza, tronas, accesible, wifi, tarjeta, efectivo, Bizum, aparcamiento) y «Cómo llegar o aparcar» (300 caracteres). Pie: «El horario lo dice solo, a partir de tus turnos.» Sin campo para carta, precios ni alérgenos.
- **Reglas de reserva** (dueño): turnos por día de la semana (desde, hasta, aforo), días cerrados, grupo máximo y antelación mínima. Si el cambio deja reservas fuera: «Hay 3 reservas que quedan fuera con este cambio. No se cancelan solas.» y «Guardar igualmente». Pie: «Vale desde la llamada siguiente.»
- **Bloquear un turno** (dueño y encargado): los turnos de los próximos 14 días con un interruptor cada uno. Al bloquear uno con reservas: «Este turno ya tiene 4 reservas. Se quedan como están; solo dejan de entrar más.»
- **A quién se avisa** (dueño): un móvil y un correo.
- **Usuarios** (dueño): la lista con su papel, «Añadir encargado» (correo) y «Quitar».
- **Suscripción:** solo el estado del local en palabras («Activo», «En prueba», «Pago pendiente»…). El resto es de la pieza 5.
- El encargado ve solo «Bloquear un turno»; lo demás no aparece, y si escribe la dirección a mano: «Esto solo lo puede cambiar el dueño.»

- [ ] **Paso 1: pruebas que fallan:**
  - el dueño cambia el aforo de la cena a 44 → Hoy dice «38 de 44»;
  - turnos solapados → «Los turnos no pueden solaparse.» y no guarda;
  - quitar la cena con reservas → el aviso con su número, y con «Guardar igualmente» se guarda y las reservas siguen;
  - el encargado bloquea la cena de mañana → en Reservas ese turno dice «Bloqueado» y, al apuntar ahí una reserva, sale «Turno bloqueado» con «Guardar igualmente»; lo desbloquea con el mismo interruptor;
  - **el encargado abre `/mas/ajustes/reglas` → «Esto solo lo puede cambiar el dueño.»; y la acción llamada a mano responde lo mismo** (riesgo 2);
  - el dueño añade `encargada@example.com` → sale en la lista; la quita → desaparece y esa persona ya no entra a ese local;
  - dejar vacíos el móvil y el correo de aviso → «Tiene que quedar al menos un sitio donde avisarte.»
- [ ] **Paso 2-4:** fallar, escribir, CI en verde.
- [ ] **Paso 5:** commit.

### Tarea 17: En la pantalla de inicio del móvil, accesible y cerrado

**Archivos:** crear `aplicacion/src/app/manifest.ts`, `src/app/icon.png`, `src/app/apple-icon.png`, `public/icono-192.png`, `public/icono-512.png`, `src/componentes/NotaInstalar.tsx`, `e2e/accesible.spec.ts`, `e2e/recorrido.spec.ts`, `aplicacion/README.md`; modificar `README.md` (raíz), `docs/superpowers/plans/2026-12-09-tobook-pieza-3-panel.md` (casillas).

**Produce:**
- Manifiesto (`name: 'toBook'`, `display: 'standalone'`, `start_url: '/hoy'`, fondo y tema blancos) e iconos cuadrados con la onda del logo (recortada del PNG; sin la palabra, que a ese tamaño no se lee). `viewport` con `viewport-fit=cover`.
- `NotaInstalar`: en iPhone y sin instalar, una vez, en «Más»: «Para tenerlo a mano: Compartir y luego Añadir a pantalla de inicio.» Sin avisos emergentes.
- `aplicacion/README.md`: qué es, variables, cómo se prueba (CI) y cómo se mira (vista previa), y cómo regenerar los tipos y el `package-lock.json` (por los artefactos de la CI, tarea 6).

- [ ] **Paso 1: pruebas que fallan:**
  - `e2e/accesible.spec.ts`: cada pantalla pasa el análisis de accesibilidad (`@axe-core/playwright`) sin fallos graves; todo lo que se pulsa mide 44 px o más; se llega a todo con el teclado;
  - `e2e/recorrido.spec.ts`, de un tirón: entrar → apuntar una reserva → cambiarla → cancelarla y deshacer → marcar un pendiente → abrir una llamada → poner una nota a un contacto → ver el Resumen → bloquear un turno → cerrar sesión;
  - ninguna pantalla tiene desplazamiento lateral a 360 px ni texto por debajo de 12 px.
- [ ] **Paso 2-4:** fallar, escribir, CI en verde.
- [ ] **Paso 5:** capturas a 390 px de cada pantalla nueva, publicadas para Vicente junto a las maquetas.
- [ ] **Paso 6 (Vicente):** revisar en el iPhone las pantallas de esta tanda (Llamadas, Contactos, Pendientes, Resumen, Ajustes) y añadirla a la pantalla de inicio. El PR de `tobook/pieza-3c` se fusiona con la CI en verde y se borran las filas sembradas en el local de demostración, sin esperarle.
- [ ] **Paso 7:** commit final con las casillas del plan marcadas.

---

## Orden y quién hace qué

| | Claude | Vicente |
|---|---|---|
| Tareas 1-4 | Base y servidor, con pruebas, en CI | — |
| Tarea 5 | Aplica el SQL, crea su usuario y fusiona 3a | Pegar las claves del correo de salida en Supabase |
| Tareas 6-12 | Aplicación, Hoy, reservas; fusiona 3b | Proyecto de Vercel y sus variables; probar en el iPhone |
| Tareas 13-17 | Llamadas, contactos, pendientes, resumen, ajustes, borrado de grabaciones a 30 días, cierre; fusiona 3c | Probar en el iPhone |

**Hecho cuando:** Vicente entra desde su iPhone con su correo y un código; ve Hoy con las reservas de un local de demostración; apunta una reserva que pasa del aforo y la guarda igualmente; la cancela y la recupera; una reserva hecha por el agente en una llamada de prueba aparece sola en su pantalla sin recargar, con su llamada, su resumen y su audio; pone una nota a ese contacto; bloquea un turno y el agente deja de dar mesa en él; un encargado de prueba no puede abrir las reglas ni ver otro local; y la CI (servidor, aplicación y navegador) está en verde.

**Lo que este plan no hace:** el cuestionario de alta, «Llamar a mi agente» desde el navegador, la zona interna de Vicente y la reserva de números (pieza 4); la suscripción y el pago (pieza 5); el WhatsApp al cliente y al encargado, y el interruptor de WhatsApp en reservas del personal (pieza 6); el resumen del mes por correo al dueño (necesita envíos programados y el OK de Vicente para escribir a restaurantes: se propone para la pieza 5); la web pública nueva y retirar la web vieja (pieza 7); el dominio `app.tobook.ai` (cuando Vicente lo pida); copiar los audios a un almacén propio (a la espera de su asesor legal); avisos en el móvil con la aplicación cerrada; versión de ordenador más ancha; modo oscuro.
