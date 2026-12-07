# tobook, fase 0: lo mínimo para cobrar — plan de ejecución

> **Para quien lo ejecute (agente):** SUB-SKILL OBLIGATORIA: superpowers:subagent-driven-development o superpowers:executing-plans, tarea a tarea. Los pasos llevan casilla (`- [ ]`) para seguirlos.

**Objetivo:** tener en diciembre de 2026 un agente de voz que coge reservas de un restaurante, un número de demo al que cualquiera puede llamar, el aviso de cada reserva al restaurante y un enlace de pago, para conseguir 3 locales pagando antes de final de febrero de 2027.

**Cómo se monta:** el agente vive en Retell (misma maquinaria que LuzIA, otro guion) y llama a tres funciones pequeñas alojadas en el Vercel de este repo. Las funciones guardan reglas y reservas en dos tablas de Supabase y avisan al restaurante. No hay panel, ni API pública, ni web nueva: eso llega con 3 locales pagando.

**Herramientas:** Retell + Twilio (voz y número), Vercel Functions en este repo (Node, `api/`), Supabase proyecto VIBATO (dos tablas `tobook_*`), Resend (correo de aviso), Twilio SMS (aviso inmediato), Stripe de Vibato (enlaces de pago), Vitest (pruebas de la lógica).

**Diseño:** `docs/superpowers/specs/2026-12-06-relanzamiento-tobook-design.md`. Este plan cubre solo su «Fase 0» (apartados 7, 8 y 9) y se lee junto a él.

## Reglas para todo el plan

- Se vende antes de construir: nada de panel, API pública, libro de reservas con pantalla ni web nueva en este plan.
- tobook va aparte de kliniKOS: espacio propio en Retell (cuenta de Vibato), trunk propio en Twilio, cobros en el Stripe de Vibato, tablas con prefijo `tobook_`. Nada se crea en cuentas, proyectos o bases de kliniKOS.
- Precio, copiado del diseño: 249 €/mes por local; 199 €/mes si pagan el año por adelantado (2.388 € al año); 300 € de alta una sola vez. Los 5 primeros locales («fundadores») no pagan alta a cambio de un testimonio grabado. Plan mensual sin permanencia.
- Solo restaurantes y voz. Fuera hoteles y chatbots.
- Zona horaria de todo: `Europe/Madrid`.
- El desvío del restaurante hacia el agente es **condicional** (si no contestan o comunican). Así, si el agente falla, el restaurante queda como hoy y nunca peor.
- Nunca se usan grabaciones de llamadas reales de clientes en vídeos ni demos sin consentimiento.
- Este Mac no aguanta pruebas pesadas: en local solo el test suelto de la lógica; el build lo hace Vercel al subir.
- Antes de escribir código contra Retell, Twilio, Resend, Stripe o Supabase, consultar su documentación actual (Context7). Lo que este plan dice de sus APIs es intención, no firma exacta.

## Dónde mirar con más cuidado al revisar

1. **Fechas dichas de palabra** («el sábado», «mañana», «el 24»): el agente debe convertirlas a una fecha real en hora de Madrid y repetirla al cliente antes de confirmar. Prueba en la tarea 2 (`resolverFecha`).
2. **Dos llamadas a la vez por la última mesa:** solo una reserva puede entrar. Prueba en la tarea 3 (la comprobación y el guardado van en una sola operación de base de datos).
3. **La función no responde:** el agente no inventa una confirmación; toma nombre, teléfono y petición, dice que el restaurante le llamará y el aviso sale marcado «SIN CONFIRMAR». Prueba en la tarea 5.
4. **Grupo más grande que el máximo del local, o día cerrado:** el agente no reserva; ofrece alternativa o dice que el restaurante le llamará. Prueba en la tarea 2.
5. **El cliente llama para cancelar o cambiar:** el agente encuentra la reserva por teléfono y fecha y la cancela; el restaurante recibe el aviso de cancelación. Prueba en la tarea 3.

---

## Mapa de archivos

| Archivo | Para qué |
|---|---|
| `api/_lib/aforo.js` | Lógica pura: ¿cabe esta reserva según las reglas del local? |
| `api/_lib/fechas.js` | Lógica pura: convertir «el sábado» en una fecha de Madrid |
| `api/_lib/db.js` | Leer reglas y guardar o cancelar reservas en Supabase |
| `api/_lib/aviso.js` | Mandar el aviso al restaurante (SMS y correo) |
| `api/_lib/retell.js` | Comprobar que la llamada viene de Retell |
| `api/retell/disponibilidad.js`, `reservar.js`, `cancelar.js` | Las tres funciones que usa el agente |
| `tests/aforo.test.js`, `tests/fechas.test.js`, `tests/reservar.test.js` | Pruebas |
| `supabase/tobook_fase0.sql` | Las dos tablas y la función de reservar |
| `agente/guion-restaurante.md` | El guion del agente (plantilla con huecos por local) |
| `agente/alta-local.md` | Lista de pasos y preguntas para dar de alta un local |
| `venta/` | Mensajes, guion de demo, oferta de una página, hoja de seguimiento |
| `vercel.json` | Que `/api/*` no lo capture la web |

---

### Tarea 1: Tablas de reglas y reservas

**Archivos:** crear `supabase/tobook_fase0.sql`. Aplicar en el proyecto Supabase VIBATO.

**Produce:**
- `tobook_locales`: `id uuid`, `nombre text`, `numero_agente text`, `retell_agent_id text`, `telefono_aviso text`, `email_aviso text`, `turnos jsonb` (lista de `{dias:[1..7], desde:"13:00", hasta:"16:00", aforo:40}`; 1 = lunes), `dias_cerrados date[]`, `grupo_max int`, `antelacion_min_minutos int default 60`, `activo boolean`.
- `tobook_reservas`: `id uuid`, `local_id uuid`, `fecha date`, `hora time`, `comensales int`, `nombre text`, `telefono text`, `notas text`, `estado text` (`confirmada` | `cancelada` | `sin_confirmar`), `call_id text unique`, `creado_en timestamptz`.
- Función SQL `tobook_reservar(p_local uuid, p_fecha date, p_hora time, p_comensales int, p_nombre text, p_telefono text, p_notas text, p_call_id text, p_aforo int, p_desde time, p_hasta time) returns jsonb`: bloquea el local, suma los comensales confirmados del turno y solo inserta si caben. Devuelve `{ok:true, reserva_id}` o `{ok:false, motivo:"sin_aforo"}`. Si el `call_id` ya existe, devuelve la reserva existente.

- [x] **Paso 1:** escribir el SQL. Seguridad por filas activada en las dos tablas, sin políticas (solo entra la clave de servicio desde las funciones). — *Hecho 7-dic: `supabase/tobook_fase0.sql` (incluye también `tobook_cancelar`, `tobook_cambiar` atómico, `tobook_ocupacion`, normalización de teléfonos y rechazo de números ocultos).*
- [x] **Paso 2:** mirar las tablas que ya hay en VIBATO para confirmar que no existe nada con prefijo `tobook_`. — *Hecho 7-dic: **cambio:** no va en VIBATO sino en un proyecto Supabase NUEVO «tobook» (ref dttafgkugrfszmkoafbb), vacío antes de aplicar.*
- [x] **Paso 3:** aplicar y comprobar con una consulta que las dos tablas y la función existen. — *Hecho 7-dic: aplicado en el proyecto «tobook»; 2 tablas y 7 funciones; el código de cada función en la base coincide con el fichero (huella md5); anon y authenticated no pueden leer ni ejecutar nada.*
- [x] **Paso 4:** insertar el local de demostración «La Demo»: comida 13:00-16:00 y cena 20:00-23:30 de martes a domingo, aforo 40 por turno, grupo máximo 10, lunes cerrado. — *Hecho 7-dic: activo, avisos al correo de Vicente hasta que haya restaurante real.*
- [x] **Paso 5:** commit. — *Hecho 7-dic: commit 99c6b95.*

### Tarea 2: Lógica de aforo y de fechas

**Archivos:** crear `api/_lib/aforo.js`, `api/_lib/fechas.js`, `tests/aforo.test.js`, `tests/fechas.test.js`; modificar `package.json` (añadir `vitest` y el script `test`).

**Produce:**
- `comprobarHueco(local, ocupadosEnTurno, {fecha, hora, comensales}, ahora) -> {cabe: boolean, turno?: {desde, hasta, aforo}, motivo?: 'cerrado'|'fuera_de_horario'|'sin_aforo'|'grupo_grande'|'poca_antelacion'|'pasado'}`
- `resolverFecha(texto, ahora) -> 'YYYY-MM-DD' | null` para: «hoy», «mañana», «pasado mañana», día de la semana («el sábado» = el próximo, nunca hoy si ya pasó el turno), «el 24», «el 24 de diciembre», y fecha ya en formato ISO.

- [x] **Paso 1: pruebas que fallan.** Con el local «La Demo» y `ahora` = sábado 12-dic-2026 a las 11:00 de Madrid:

```js
// aforo
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-12', hora:'14:00', comensales:4},  ahora).cabe).toBe(true)
expect(comprobarHueco(demo, 38, {fecha:'2026-12-12', hora:'14:00', comensales:4},  ahora).motivo).toBe('sin_aforo')
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-14', hora:'14:00', comensales:2},  ahora).motivo).toBe('cerrado')          // lunes
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-12', hora:'18:00', comensales:2},  ahora).motivo).toBe('fuera_de_horario')
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-12', hora:'14:00', comensales:12}, ahora).motivo).toBe('grupo_grande')
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-12', hora:'11:30', comensales:2},  ahora).motivo).toBe('fuera_de_horario')
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-12', hora:'13:00', comensales:2},  mediodia_12_30).motivo).toBe('poca_antelacion')
expect(comprobarHueco(demo, 0,  {fecha:'2026-12-11', hora:'14:00', comensales:2},  ahora).motivo).toBe('pasado')
// fechas
expect(resolverFecha('mañana', ahora)).toBe('2026-12-13')
expect(resolverFecha('el sábado', ahora)).toBe('2026-12-12')
expect(resolverFecha('el viernes', ahora)).toBe('2026-12-18')
expect(resolverFecha('el 24', ahora)).toBe('2026-12-24')
expect(resolverFecha('el 5', ahora)).toBe('2027-01-05')
expect(resolverFecha('el 24 de diciembre', ahora)).toBe('2026-12-24')
expect(resolverFecha('no sé', ahora)).toBe(null)
```

- [x] **Paso 2:** ejecutar `npx vitest run tests/aforo.test.js tests/fechas.test.js` y ver que fallan porque las funciones no existen.
- [x] **Paso 3:** escribir las dos funciones. Sin librerías de fechas: `Intl.DateTimeFormat` con `timeZone: 'Europe/Madrid'`.
- [x] **Paso 4:** ejecutar de nuevo y ver que pasan.
- [x] **Paso 5:** commit.

### Tarea 3: Las tres funciones que usa el agente

**Archivos:** crear `api/_lib/db.js`, `api/_lib/retell.js`, `api/retell/disponibilidad.js`, `api/retell/reservar.js`, `api/retell/cancelar.js`, `tests/reservar.test.js`; modificar `vercel.json`.

**Usa:** `comprobarHueco`, `resolverFecha` (tarea 2); `tobook_reservar` (tarea 1); `avisar` (tarea 4, aquí se simula en las pruebas).

**Produce** (todas reciben `POST` de Retell; el local se identifica por el `agent_id` de la llamada, nunca por un dato que diga el cliente):
- `disponibilidad`: entra `{fecha_texto, hora, comensales}` → sale `{cabe, fecha, motivo?, alternativas: ["13:30","20:30"]}` (hasta 2 horas con hueco ese día o el siguiente abierto).
- `reservar`: entra `{fecha_texto, hora, comensales, nombre, telefono, notas?}` → sale `{ok, reserva_id?, fecha, motivo?}`. Si `ok`, llama a `avisar(local, reserva, 'nueva')`.
- `cancelar`: entra `{telefono, fecha_texto}` → sale `{ok, canceladas: n}`. Si `ok`, llama a `avisar(local, reserva, 'cancelada')`.
- `verificarRetell(req) -> boolean` en `api/_lib/retell.js`: firma de Retell según su documentación actual. Sin firma válida, 401.

- [x] **Paso 1: pruebas que fallan** en `tests/reservar.test.js`, con `db.js` y `aviso.js` simulados:
  - reserva válida → `ok:true` y `avisar` llamado una vez con tipo `'nueva'`;
  - `tobook_reservar` devuelve `sin_aforo` → `ok:false`, `avisar` no se llama;
  - mismo `call_id` dos veces → una sola reserva y un solo aviso;
  - `agent_id` desconocido → 200 `ok:false` motivo `error` (fallo del sistema: nunca reserva) y aviso a la guardia «*» de `LOCALES_RESPALDO`; firma inválida → 401;
  - `fecha_texto` que no se entiende → `ok:false, motivo:'fecha_no_entendida'`;
  - cancelar con teléfono y fecha que coinciden → `canceladas:1` y aviso `'cancelada'`; sin coincidencia → `canceladas:0`, sin aviso;
  - el teléfono se compara normalizado (`+34 600 11 22 33` = `600112233`).
- [x] **Paso 2:** ejecutar `npx vitest run tests/reservar.test.js` y ver que falla.
- [x] **Paso 3:** escribir `db.js`, `retell.js` y las tres funciones. Claves por variables de entorno de Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `RETELL_API_KEY`. — *Hecho 7-dic: **cambio:** el servidor va en **Railway** (carpeta `servidor/`, Node sin dependencias), no en Vercel; la clave se llama `SUPABASE_SECRET_KEY`. Además de las tres funciones hay `/retell/cambiar` (atómico) y `/retell/recado`.*
- [x] **Paso 4:** en `vercel.json`, hacer que la regla que manda todo a `index.html` no capture `/api/*`. — *Hecho 7-dic: **no aplica:** al ir en Railway, la web de Vercel no se toca.*
- [x] **Paso 5:** ejecutar las pruebas y ver que pasan. — *Hecho 7-dic: 25 ficheros de pruebas en verde.*
- [x] **Paso 6:** prueba real de «dos a la vez»: contra la base, lanzar dos `tobook_reservar` simultáneos de 4 comensales con 38 ocupados sobre 40; esperado: una `ok:true` y otra `sin_aforo`. Borrar después las filas de prueba. — *Hecho 7-dic: **cambio:** con 36 ocupados, no 38 (con 38 ninguna de 4 cabe y la prueba no demuestra nada). Lanzadas a la vez desde la base con pg_cron (salieron con 1 ms de diferencia): una `ok:true`, la otra esperó al bloqueo y dio `sin_aforo`; ocupación final 40/40. Filas de prueba borradas y pg_cron quitado.*
- [ ] **Paso 7:** commit, subir rama, abrir PR y comprobar en la vista previa de Vercel que `POST /api/retell/disponibilidad` sin firma devuelve 401.

### Tarea 4: Aviso al restaurante

**Archivos:** crear `api/_lib/aviso.js`, `tests/aviso.test.js`.

**Produce:** `avisar(local, reserva, tipo: 'nueva'|'cancelada'|'sin_confirmar') -> {sms: boolean, correo: boolean}`. No lanza error nunca: si un canal falla, lo registra y sigue con el otro.

Texto exacto del SMS (máximo 160 caracteres):
- nueva: `tobook · RESERVA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233 · Notas: terraza`
- cancelada: `tobook · CANCELADA sáb 12-dic 14:00 · 4 pers · Marta López · 600112233`
- sin_confirmar: `tobook · LLAMAR A CLIENTE (sin confirmar) · Marta López · 600112233 · Pide: sáb 14:00, 4 pers`

- [x] **Paso 1: pruebas que fallan:** los tres textos exactos de arriba; notas largas recortadas para no pasar de 160; si el SMS falla, el correo sale igual y la función devuelve `{sms:false, correo:true}`; local sin `telefono_aviso` → solo correo.
- [x] **Paso 2:** ejecutar `npx vitest run tests/aviso.test.js` y ver que falla.
- [x] **Paso 3:** escribir `avisar`. SMS por Twilio con remitente `tobook`; correo por Resend desde `reservas@tobook.ai`. Variables: `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`, `RESEND_API_KEY`. Comprobar antes en la documentación de Twilio si España admite remitente con nombre sin registro; si no, usar el número de demo como remitente. — *Hecho 7-dic: el SMS con remitente «tobook» exige registro en España (hasta 4 semanas) y los fijos 9xx no envían SMS: **el correo es el canal que funciona ya**; SMS cuando se apruebe el remitente.*
- [x] **Paso 4:** ejecutar y ver que pasa.
- [ ] **Paso 5:** prueba real: una reserva de prueba al móvil y al correo de Vicente; confirmar con él que llegan los dos.
- [x] **Paso 6:** commit. — *Hecho 7-dic: commit 99c6b95.*
- [ ] **En paralelo, sin bloquear:** pedir el alta de remitente de WhatsApp Business para tobook. Tarda por Meta; cuando llegue, sustituye al SMS.

### Tarea 5: El agente y el número de demo

**Archivos:** crear `agente/guion-restaurante.md`, `agente/alta-local.md`.

**Usa:** las tres funciones de la tarea 3, ya desplegadas.

- [x] **Paso 1:** en la cuenta de Retell de Vibato (no la de kliniKOS), crear el agente «tobook · La Demo» a partir de la configuración de voz de LuzIA v2 (misma voz, idioma y ajustes de turno de palabra). Confirmar antes con Vicente cuál de los dos accesos a Retell es el de Vibato.
- [x] **Paso 2:** escribir el guion en `agente/guion-restaurante.md`, con huecos `{nombre_local}`, `{direccion}`, `{horario_hablado}`, `{extras}` (terraza, tronas, alérgenos, aparcamiento). Reglas fijas del guion: — *Hecho 7-dic: con 5 funciones (disponibilidad, reservar, cambiar, cancelar, recado).*
  - saluda con el nombre del local y avisa de que la llamada puede grabarse;
  - pide día, hora, número de personas, nombre y teléfono, de uno en uno;
  - llama a `disponibilidad` antes de prometer nada y repite la fecha completa («sábado 12 de diciembre a las dos») antes de `reservar`;
  - si no cabe, ofrece las `alternativas`; si el grupo es grande o el motivo es `cerrado`, lo dice y ofrece que el restaurante le llame;
  - si una función falla o tarda, no confirma: toma los datos y dice «el restaurante le llamará para confirmar» (aviso `sin_confirmar`);
  - para cancelar, pide el teléfono y el día y llama a `cancelar`;
  - lo que no sea reserva (proveedores, quejas, eventos) lo apunta como recado y lo manda como aviso; no improvisa precios ni carta.
- [x] **Paso 3:** registrar en Retell las tres funciones del agente apuntando a `https://www.tobook.ai/api/retell/...`.
- [ ] **Paso 4: número.** Pedir a Twilio dos números 960 por el formulario «Exclusive Numbers» (uno para la demo, uno para el primer cliente): los +34 no se compran, se piden y tardan. Crear el trunk «tobook» apuntando a `sip.retellai.com`. Mientras llegan, la demo usa el número de demo que ya existe en la cuenta (trunk «34960326401»), si Vicente confirma que está libre. Vicente conecta el número en Retell. *(7-dic: hechos el agente `agent_4c9929f9939f040bbcbad1258c` en el Retell de tobook (retell-vicente), con voz Gabriela Sainz y claude-5-sonnet; las cinco funciones apuntan a Railway `https://tobookweb-production.up.railway.app/retell/...`; trunk «tobook» `TKfd8f9f05fe793117e65ae448c6178d4e` con destino `sip:sip.retellai.com`. Falta: que Vicente pida los dos 960. El 34960326401 es de la clínica Bello: no se usa. La demo de esta semana va por llamada web desde el navegador.)*
- [x] **Paso 5: 12 llamadas de prueba,** apuntando el resultado de cada una en `agente/pruebas-demo.md`: reserva normal; «para el sábado» y «para mañana»; turno lleno (llenarlo antes a mano); lunes cerrado; grupo de 14; hora fuera de horario; cancelar una reserva hecha; cliente que cambia de idea a mitad; cliente que pregunta por alérgenos; ruido de fondo y habla rápida; un recado de proveedor; y una con la función apagada a propósito (debe salir aviso «sin confirmar», nunca una confirmación falsa).
- [x] **Paso 6:** corregir el guion con lo que falle y repetir solo las llamadas falladas hasta que las 12 salgan bien.
- [x] **Paso 7:** escribir `agente/alta-local.md`: las 10 preguntas que se hacen al dueño (horario por turno, aforo por turno, grupo máximo, días cerrados, antelación mínima, terraza, alérgenos, móvil y correo de aviso, qué programa de reservas usa hoy, cómo activar el desvío condicional con su operador) y los pasos del alta en orden. Meta: menos de 3 horas de Vicente por local.
- [ ] **Paso 8:** commit.

### Tarea 6: Cobro

- [ ] **Paso 1:** confirmar con Vicente que el Stripe conectado es el de Vibato y no el de kliniKOS. Si no lo es, parar aquí hasta tener el correcto.
- [ ] **Paso 2:** crear el producto «tobook · agente de reservas (1 local)» con dos precios: 249 € al mes y 2.388 € al año; y el producto «tobook · alta», 300 € una sola vez.
- [ ] **Paso 3:** crear tres enlaces de pago: mensual + alta; anual + alta; mensual fundador (sin alta). IVA añadido al precio.
- [ ] **Paso 4:** pagar uno en modo de prueba y comprobar que crea la suscripción.
- [ ] **Paso 5:** guardar los tres enlaces en `venta/oferta.md`.

### Tarea 7: Limpiar la web actual

**Archivos:** modificar `src/App.jsx`, `src/pages/home/navBar.jsx`, `src/pages/home/hero.jsx`, `src/pages/home/forWho.jsx`, `src/pages/home/footer.jsx`, `src/pages/pricing/packages.jsx`, `index.html`, `package.json` (descripción).

- [ ] **Paso 1:** quitar del menú, de las rutas y del pie la sección de chatbots (los archivos de `src/pages/chatBots/` se quedan, sin enlazar).
- [ ] **Paso 2:** quitar toda mención a hoteles en textos visibles y en la descripción de la página.
- [ ] **Paso 3:** en la cabecera de la portada, encima de todo: «Llama y pruébalo: 960 XX XX XX» con enlace `tel:` (el número de la tarea 5) y debajo «Reserva una mesa en un restaurante de mentira. Te atiende el agente.»
- [ ] **Paso 4:** en precios, dejar un solo plan con las cifras de «Reglas para todo el plan».
- [ ] **Paso 5:** `npx eslint src` sin errores; subir, abrir PR y revisar la vista previa de Vercel en móvil: no aparece «hotel» ni «chatbot», y el número se puede pulsar.
- [ ] **Paso 6:** enseñar la vista previa a Vicente; con su OK, fusionar.

### Tarea 8: Material de venta (lo redacta Claude, lo envía Vicente)

**Archivos:** crear `venta/mensaje-piloto.md`, `venta/mensaje-entorno.md`, `venta/guion-demo-15min.md`, `venta/oferta.md`, `venta/seguimiento.csv`.

- [ ] **Paso 1:** Vicente dicta la lista: el dueño del piloto y 10-15 restaurantes de su entorno, con nombre del local, persona, cómo le conoce y por dónde le escribe.
- [ ] **Paso 2:** redactar el mensaje al del piloto (retoma lo de 2025, dice que ahora está listo, propone 15 minutos) y el mensaje al entorno, cada uno en menos de 80 palabras y con el número de demo.
- [x] **Paso 3:** redactar el guion de la demo de 15 minutos: 2 de preguntas (cuántas llamadas pierden, quién coge el teléfono en servicio), 5 de llamada en directo al agente con el nombre de su restaurante, 3 enseñando el aviso que le llega, 5 de oferta y cierre. — *Hecho 7-dic: `venta/guion-demo-15min.md`.*
- [x] **Paso 4:** redactar la oferta de una página: qué hace, qué no hace, precio, condición de fundador, sin permanencia, alta en una semana. — *Hecho 7-dic: `venta/oferta.md`.*
- [ ] **Paso 5:** crear la hoja de seguimiento con columnas: local, persona, fecha de contacto, respondió, demo hecha, **programa de reservas que usa**, objeción principal, resultado, siguiente paso.
- [ ] **Paso 6:** Vicente revisa los textos y envía. Los mensajes salen de su mano, no automáticos.
- [ ] **Paso 7:** para cada demo, preparar antes el agente con el nombre y horario de ese restaurante (20 minutos por local, con `agente/alta-local.md`).

### Tarea 9: Contenido, en pequeño

- [ ] **Paso 1:** Vicente abre las cuentas de tobook en Instagram y TikTok (marca propia, sin su cara, fuera de su LinkedIn).
- [ ] **Paso 2:** primera tanda de 4 vídeos verticales con los formatos 1 a 4 del diseño (la llamada real recreada, la llamada perdida, el aviso entrando con el local cerrado, las cuentas de una mesa perdida). Todos acaban en «Llama a este número y habla con el agente».
- [ ] **Paso 3:** Vicente los aprueba antes de publicar; nada se publica sin su OK.
- [ ] **Paso 4:** a partir de enero, 4 por semana en una tanda semanal de 2-3 horas.

### Tarea 10: Lo legal, antes del primer cobro

- [ ] **Paso 1:** redactar el borrador del contrato de servicio y del contrato de tratamiento de datos entre Vibato y el restaurante (los datos de los clientes que llaman son del restaurante; Vibato los trata por su encargo).
- [ ] **Paso 2:** confirmar que el saludo del agente avisa de la grabación (tarea 5, paso 2) y decidir cuánto tiempo se guardan grabaciones y reservas.
- [ ] **Paso 3:** Vicente lo revisa con quien le lleve lo legal. Sin esto no se activa el primer local de pago. Las demos sí pueden hacerse antes.

---

## Orden y quién hace qué

| Semana | Claude | Vicente |
|---|---|---|
| 7-13 dic | Tareas 1-4; pedir números; borradores de la tarea 8 | Confirmar cuentas (Retell, Stripe de Vibato); dictar la lista; abrir cuentas de redes |
| 14-20 dic | Tareas 5, 6 y 7; primera tanda de vídeos | Conectar el número; llamadas de prueba; enviar el mensaje al del piloto |
| 21 dic-10 ene | Preparar el agente de cada demo; tarea 10 | Enviar mensajes al entorno; primeras demos |
| Ene-feb | Altas de los que digan que sí; 4 vídeos por semana | Demos y cierres |

**Hecho cuando:** el número de demo contesta y reserva bien las 12 llamadas de prueba, el aviso llega, los tres enlaces de pago cobran en modo de prueba, la web ya no habla de hoteles ni chatbots y los mensajes están enviados.

**Control:** final de febrero de 2027. Con 3 locales pagando se abre el plan del panel y la API. Sin ellos tras 15 demos, se revisa la oferta con lo apuntado en la hoja de seguimiento.
