# Servidor del agente de reservas (Railway)

Es el «cerebro» al que llama el agente de voz de Retell durante una llamada. Mira si hay mesa, guarda la reserva, la cancela o pasa un recado al restaurante. La web de tobook sigue en Vercel; esto va aparte, en Railway.

## Qué hace cada dirección

| Dirección | Para qué |
|---|---|
| `POST /retell/disponibilidad` | ¿Hay mesa ese día, a esa hora, para tantas personas? No guarda nada. |
| `POST /retell/reservar` | Guarda la reserva y avisa al restaurante (SMS + correo). |
| `POST /retell/cancelar` | Cancela UNA reserva de ese día (de la propia llamada o del número desde el que llama; con `hora`, la de esa hora) y avisa al restaurante. Si hay varias y no dijo cuál, no cancela nada y devuelve `opciones` para preguntar. |
| `POST /retell/cambiar` | Cambia UNA reserva (otro día, hora o número de personas) en una sola operación: o entra la nueva y se anula la vieja, o no cambia nada. Avisa al restaurante con un solo aviso «CAMBIO antes → después». |
| `POST /retell/recado` | Pasa un recado al restaurante. También es la salida de emergencia cuando reservar falla. |
| `POST /retell/entrante` | Aviso de llamada entrante (`inbound_webhook_url` del número): devuelve la ficha del local como variables del guion. Un número sin local se rechaza (ver abajo). |
| `POST /retell/eventos` | El `webhook_url` del agente: guarda cada llamada (duración, resumen, audio) en `tobook_llamadas`. |
| `POST /panel/disponibilidad`, `/panel/reservar`, `/panel/cambiar`, `/panel/cancelar`, `/panel/no-presentado` | Lo mismo que el agente, para el personal desde el panel. Con la sesión de Supabase (`Authorization: Bearer …`) y solo para sus locales. CORS solo para `PANEL_ORIGENES`. |
| `POST /panel/ajustes`, `/panel/usuarios` | Solo el dueño del local: cambiar la ficha del agente, las reglas, a quién se avisa y los usuarios (añadir un encargado por su correo o quitarlo). Un encargado recibe 403. |
| `POST /panel/plano`, `/panel/mesa` | Mapa de mesas. `plano`: solo el dueño guarda zonas (sala, terraza…) y mesas con sus plazas; las reservas que se quedan sin sitio se recolocan solas. `mesa`: el personal mueve una reserva de mesa o la deja sin mesa. Cada reserva confirmada recibe sola la mesa libre más pequeña en la que cabe, en ese turno (`supabase/tobook_mesas.sql`); si no queda ninguna, entra igual «sin mesa». |
| `POST /interno/llamada-web` | Abre una llamada desde el navegador con el agente único para un local (`{ local_id }`): devuelve `call_id`, `access_token`, `transport` e `ice_servers` para `startCall()` del SDK web de Retell. Puede usarla un usuario del panel con acceso a ese local o una petición de servidor con la cabecera `X-Tobook-Interno` = `INTERNO_TOKEN` (con `pruebas:true`, el agente de pruebas; solo por esta vía). Cada llamada gasta minutos de Retell. |
| `GET /salud` | Responde `{"ok":true}`. Railway lo usa para saber que el servidor ha arrancado. |

Reglas fijas:
- **Si algo falla o tarda, nunca se confirma una reserva.** El agente recibe `ok:false`, `motivo:"error"` y la frase «NO confirmes la reserva». Al restaurante le llega un aviso «LLAMAR A CLIENTE (sin confirmar)» con nombre, teléfono y lo que pedía, y solo entonces el mensaje deja decir «el restaurante le llamará». Si ese aviso NO ha salido (o el fallo es un 500), el mensaje manda usar `recado` y prometer la llamada SOLO si `recado` responde `ok:true`; si falla el propio `recado`, no se promete nada.
  - Si el fallo fue justo al guardar y no se sabe si la base llegó a hacerlo (tardó demasiado), el aviso añade «mirar si quedó guardada»: hay que mirar la lista antes de dar esa mesa a otro.
  - Solo un error de la base con código de Postgres asegura que no se guardó. Un 502/504 de la pasarela sin ese código también lleva «mirar si quedó guardada».
  - Aunque Supabase esté caído y el servidor se acabe de reiniciar, el aviso sale: los datos de a quién avisar se sacan de la variable `LOCALES_RESPALDO` (ver abajo), que no depende de la base.
  - Si el número marcado no tiene local en la base (`tobook_numeros`: número sin dar de alta, local borrado con el número aún conectado) o el local no tiene ni móvil ni correo de aviso válidos: no se reserva y el pedido va como «sin confirmar» a `LOCALES_RESPALDO` (la entrada de ese número o la guardia `"*"`). Lo mismo con `recado`.
  - Local en impago, de baja o desactivado: no se reserva ni se mira el hueco; el agente dice «Ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante» y usa `recado`, que llega al propio restaurante.
- **Aviso de reserva hecha («nueva») y de cancelación:** sale sin hacer esperar al cliente. Si no sale por ningún canal, queda en el registro, se reintenta a los 10 s y a los 30 s y, si sigue sin salir, se manda a la guardia `"*"`. En un redeploy el servidor espera a que terminen (ver `drainingSeconds`).
- **Fechas habladas** («hoy», «mañana», «el sábado») se calculan desde el inicio de la llamada (`start_timestamp` de Retell): si disponibilidad va a las 23:59 y reservar a las 00:00, las dos dan el mismo día.
- **Teléfono del cliente:** si no lleva `+` ni `00` delante, tiene que tener 9 cifras españolas; si no, el agente lo vuelve a pedir. Los extranjeros, con su prefijo (`+44…` o `0044…`, se guardan igual).
- **El restaurante sale del número marcado** (`to_number` de Retell, buscado en `tobook_numeros`); en una llamada web, de `metadata.local_id`, que pone el servidor al abrirla; en el agente de pruebas (`RETELL_AGENTE_PRUEBAS`), también de la variable `local_id`. Nunca de lo que diga el cliente. Hay un solo agente para todos los locales.
- **Aviso de llamada entrante** (`POST /retell/entrante`, el `inbound_webhook_url` del número): devuelve la ficha del local (nombre como se pronuncia, horario hablado, extras, modo) como variables del guion. Contesta siempre 200: si la base confirma que el número no es de ningún local, con `{ call_inbound: { reject: true } }` y Retell cuelga antes de que hable el agente (un número conectado en Retell pero sin fila en `tobook_numeros` se RECHAZA); si la base falla o tarda, con la ficha sin datos (`fichaSinDatos`: «el restaurante», modo `normal`): el agente atiende y las funciones buscan el local por el número marcado. Los valores por defecto del LLM en Retell son los de `fichaSinDatos()`, no los de `fichaDeLocal(null)`.
- **Cancelar o cambiar una reserva ya hecha solo con el número desde el que se llama** (el `from_number` de Retell, «teléfono de confianza»). Si el cliente dicta otro número (o la llamada no trae número, p. ej. una llamada web), solo se puede tocar lo reservado en ESA misma llamada. Para todo lo demás no se busca nada por ese teléfono, no se dice si la reserva existe y el restaurante recibe un recado («quiere cancelar su reserva del … teléfono … Llama desde … Compruébelo y anúlela a mano»); el agente dice que el restaurante la anula y le confirma. Nunca se leen al que llama datos de reservas de otro teléfono.
- **Cambiar es una sola operación** (`tobook_cambiar` en la base): el aforo del turno nuevo se cuenta sin la reserva vieja (subir de 4 a 6 en el mismo turno solo necesita 2 plazas más) y, si no cabe, la vieja sigue como estaba. Antes eran dos pasos (cancelar y volver a reservar) y entre uno y otro se podía perder la mesa.
- **Una reserva por llamada.** Si en la misma llamada se pide otra distinta, `reservar` responde `ya_reservado_en_llamada` (antes que cualquier «no hay sitio») y el agente usa `cambiar`. Dos reservas distintas en una llamada no se soportan: el agente usa `recado` y solo si responde `ok:true` dice que el restaurante le llamará.
- Toda petición tiene que venir **firmada por Retell**. Sin firma válida: 401. Sin la cabecera `X-Retell-Signature` (o con una que no tiene la forma de Retell) el 401 sale al momento, sin leer el cuerpo; un `Content-Length` de más de 4 MB da 413 también al momento. El tope sigue en 4 MB (no 64 KB): Retell manda el `call` con el transcript entero y una llamada de 4-5 minutos ya pasa de 64 KB.
- **Teléfonos**: los españoles se guardan con 9 cifras (`600112233`) y los extranjeros con `+` (`+442079460958`, `+687751234`): así un número extranjero nunca coincide con uno español.
- Cada respuesta lleva `mensaje_para_agente`: una frase corta que dice al agente qué puede y qué NO puede decir.

## Desplegar en Railway (una vez)

1. En Railway: **New Project → Deploy from GitHub repo** → elegir el repo de tobook.
2. En el servicio → **Settings**:
   - **Root Directory** = `/servidor` (así Railway no ve la web de Vite).
   - **Railway Config File** = `/servidor/railway.json` (hay que poner la ruta completa: Railway no la deduce del Root Directory).
   - **Serverless** = apagado (si se duerme, la primera llamada puede fallar).
   - **Draining** = 30 s (ya va en `railway.json` como `drainingSeconds`). Por defecto Railway mata el proceso a los 0 s del SIGTERM; con 30 s el servidor termina las peticiones en curso y los avisos pendientes antes de apagarse.
3. Pestaña **Variables**: añadir las de la tabla de abajo. Las claves, **selladas** (menú ⋮ → Seal).
4. **Settings → Networking → Generate Domain**. Sale algo como `tobook-servidor.up.railway.app`. Más adelante se puede poner `api.tobook.ai` (Railway da un CNAME y un TXT para el DNS; hacen falta los dos).
5. Comprobar: abrir `https://<dominio>/salud` → debe salir `{"ok":true}`. Y una prueba sin firma: `curl -X POST https://<dominio>/retell/disponibilidad -d '{}'` → debe salir 401.

Cada vez que se fusiona un cambio dentro de `servidor/`, Railway vuelve a desplegar. Si el nuevo no responde en `/salud`, Railway mantiene el anterior.

**Primero la base, después el servidor.** Si un cambio del servidor lee una tabla o función nueva, su SQL se aplica en la base «tobook» **antes** de que ese servidor llegue a Railway. El servidor falla cerrado: si no puede leer algo, no confirma nada. Desde la pieza 3, cada reserva, consulta de hueco o cambio, del agente y del panel, lee los turnos bloqueados (`tobook_bloqueos`, de `supabase/tobook_pieza3.sql`). Contra una base sin esa tabla, PostgREST contesta 404, y `/retell/reservar`, `/retell/disponibilidad`, `/retell/cambiar`, `/panel/disponibilidad` y `/panel/reservar` sin forzar responden `motivo: 'error'`: **el agente deja de coger reservas**. En el registro sale la fase `bloqueos` con el código `http_404_…`. Orden:

1. La rama del servidor (`tobook/pieza-3a-servidor`) se junta con la del SQL (`tobook/pieza-3a`) antes de fusionar: la CI con base local tiene que aplicar `tobook_pieza3.sql`.
2. `tobook_pieza3.sql` se aplica en «tobook» y se comprueba: `select to_regclass('public.tobook_bloqueos')` no es nulo.
3. Solo entonces se fusiona en la rama que despliega Railway.
4. Después del despliegue, una prueba de hueco desde el navegador (`herramientas/llamar.mjs`) tiene que ofrecer horas, no «ha fallado el sistema».

## Variables de entorno

| Variable | Qué es | Obligatoria |
|---|---|---|
| `SUPABASE_URL` | `https://dttafgkugrfszmkoafbb.supabase.co` (proyecto «tobook») | Sí |
| `SUPABASE_SECRET_KEY` | Clave secreta nueva de Supabase (`sb_secret_…`), en Project Settings → API Keys | Sí |
| `RETELL_API_KEY` | La API key de Retell **con la marca «webhook»** (la de la cuenta de Vibato) | Sí |
| `TWILIO_ACCOUNT_SID` | Cuenta de Twilio (`AC…`) | Para SMS |
| `TWILIO_API_KEY` | API key de Twilio (`SK…`) | Para SMS |
| `TWILIO_API_SECRET` | Secreto de esa API key | Para SMS |
| `TWILIO_SMS_FROM` | Remitente del SMS: número `+34…`, nombre `tobook` o un Messaging Service `MG…` | Para SMS |
| `WHATSAPP_MODO` | WhatsApp de confirmación al cliente: `apagado` (por defecto, no sale nada), `pruebas` (solo a `WHATSAPP_SOLO_A`) o `activo` (a todos) | No |
| `WHATSAPP_SOLO_A` | En modo `pruebas`, móviles que sí reciben el WhatsApp, separados por comas | Solo en pruebas |
| `WHATSAPP_FROM` | Número de WhatsApp de toBook en Twilio (`+34…`) | Para WhatsApp |
| `WHATSAPP_PLANTILLA_CONFIRMACION` | Identificador `HX…` de la plantilla aprobada por Meta | Para WhatsApp |
| `WHATSAPP_PLANTILLA_RECORDATORIO` | `HX…` de la plantilla del recordatorio con botones. Sin ella no se manda ningún recordatorio | Para el recordatorio |
| `TWILIO_AUTH_TOKEN` | Auth Token de la cuenta de Twilio: comprueba la firma de las respuestas del cliente | Para las respuestas |
| `WHATSAPP_URL_RESPUESTAS` | URL exacta puesta en Twilio para «A message comes in», p. ej. `https://<servidor>/twilio/whatsapp` | Para las respuestas |
| `RESEND_API_KEY` | Clave de Resend | Para correo |
| `AVISO_EMAIL_FROM` | Remitente del correo. Si no se pone: `tobook <reservas@tobook.ai>` | No |
| `LOCALES_RESPALDO` | A quién avisar si la base no contesta (ver abajo). JSON en una línea | Muy recomendable |
| `RETELL_AGENTE` | Id del agente único de Retell («tobook · agente», `agent_b9748ece73b1d6ea72db74db8e`): el que abre `/interno/llamada-web`. | Para llamadas web |
| `RETELL_AGENTE_PRUEBAS` | Id del agente de pruebas («tobook · pruebas», `agent_0721ee197c27ea37e649c1b858`). Con este agente las funciones también aceptan el local de la variable `local_id` (simulaciones). | Para pruebas |
| `INTERNO_TOKEN` | Clave de la cabecera `X-Tobook-Interno` (servidor a servidor y `herramientas/llamar.mjs`). Al menos 16 caracteres; sellada. Nunca en una página. | Para llamadas web internas |
| `PANEL_ORIGENES` | Orígenes del panel que pueden llamar a `/panel/*` y `/interno/llamada-web` desde el navegador, separados por comas (p. ej. `https://app.tobook.ai`). Sin ella, no hay CORS. | Cuando haya panel |
| `PORT` | La pone Railway sola. No tocar. | — |

### `LOCALES_RESPALDO`

Copia, fuera de la base, de a quién avisar por cada **número marcado** (desde la pieza 1: hay un solo agente para todos, así que ya no va por `agent_id`). Solo se usa para mandar el aviso «sin confirmar» o un recado cuando Supabase no contesta, cuando el número no tiene local o cuando un aviso «nueva»/«cancelada» no sale; nunca para reservar. **La entrada `"*"` (guardia) es imprescindible**: sin ella esos fallos solo quedan en el registro. Hay que añadir cada local nuevo aquí también (su número en formato `+34…`, igual que en `tobook_numeros`, y el mismo `telefono_aviso` y `email_aviso` que en la base). La entrada `"*"` es el contacto de guardia (por ejemplo, Vicente) para un número que no esté en la lista y para las llamadas web; el aviso lleva el número para saber de qué local es. **Al desplegar la pieza 1 hay que cambiar las claves `agent_…` por los números**: si no, todo va a la guardia.

```
{"+34960000000":{"nombre":"La Demo","telefono_aviso":"+34600000000","email_aviso":"dueno@lademo.es"},"*":{"nombre":"tobook guardia","telefono_aviso":"+34600000000","email_aviso":"guardia@tobook.ai"}}
```

**Al cambiar a quién se avisa desde el panel (`/panel/ajustes`), `LOCALES_RESPALDO` no se actualiza sola**: hay que cambiar a mano en Railway el `telefono_aviso` y el `email_aviso` de ese local.

Si falta o está mal escrita, el servidor lo dice en el registro al arrancar (`falta_respaldo`) o al usarla (`LOCALES_RESPALDO_no_valido`).

Nunca se escriben claves en el repositorio. Si faltan variables, el servidor arranca igual y lo dice en el registro; sin las de Supabase o Retell no podrá reservar (y no confirmará nada).

## Conectar un número (cuando lleguen los 960)

Hay un solo agente para todos los locales. El local sale del número marcado, así que conectar un número es darlo de alta en dos sitios:

1. **En Retell** (cuenta de Vibato): importar el número (Phone Numbers → Import, o `import-phone-number`) con:
   - agente de entrada = «tobook · agente» (`agent_b9748ece73b1d6ea72db74db8e`), el mismo para todos;
   - `inbound_webhook_url` = `https://tobookweb-production.up.railway.app/retell/entrante`.
2. **En la base «tobook»**: añadir su fila en `tobook_numeros` con el número en formato `+34…` y el `local_id` del local (un local tiene como mucho un número):
   ```sql
   insert into public.tobook_numeros (e164, local_id, notas)
   values ('+34960000000', '<id del local>', 'alta 960');
   ```
   Y añadir el mismo número en `LOCALES_RESPALDO` (ver arriba).
3. **Primera prueba, al número del agente** (no al del restaurante): llamar al 960 desde un móvil. Tiene que saludar con el nombre del local y su horario, y la llamada tiene que salir en `tobook_llamadas` con su local.
4. **El desvío, al final**: solo cuando la prueba sale bien, el restaurante desvía su teléfono al 960 (desvío si no contesta o si comunica).

Ojo: **un número conectado en Retell sin fila en `tobook_numeros` se RECHAZA** (Retell cuelga sin que hable el agente). Si se hace el paso 1 antes que el 2, las llamadas de prueba no entran.

## Llamar al agente desde el navegador (uso interno)

```
node herramientas/llamar.mjs
```

Desde la raíz del repo, con el CLI de Railway con sesión iniciada y enlazado en `servidor/`. Lee `INTERNO_TOKEN` de Railway al arrancar (solo en memoria; nunca llega al navegador) y abre `http://localhost:8787` con «Llamar a La Demo», «Llamar al Pato Mareao» y «Colgar». Cada botón pide a ese servidor local una llamada a `/interno/llamada-web` y el navegador la arranca con el SDK web de Retell (`retell-client-js-sdk` 3.x por CDN). Hay que permitir el micrófono. Gasta minutos de Retell.

## Cómo dar de alta las funciones en Retell

En el agente (tarea 5), cada función es una «custom function»:
- URL: `https://<dominio>/retell/<función>`, método **POST**.
- **Payload: args only = NO** (`args_at_root: false`). Si se activa, no llega el objeto `call` (ni el número marcado ni la metadata): el servidor no reserva nada y avisa a la guardia.
- Con `args_at_root: false` Retell manda el transcript entero en cada petición (~18 KB por minuto de llamada). El servidor acepta hasta 4 MB; en el agente, `max_call_duration_ms` como mucho 1 hora (3600000).
- `timeout_ms`: **20000**. En el peor caso (base colgada) el servidor tarda unos 17 s en responder «no se pudo»: tres consultas a la base de 4 s como mucho cada una + hasta 5 s mandando el aviso «sin confirmar». Con menos tiempo, Retell cortaría antes y el agente no leería el mensaje (el guion debe decir que, si la función falla, no confirme y use `recado`).
- `max_retry`: 0. Si se pone más, no pasa nada grave: una misma llamada no crea dos reservas ni manda dos avisos.
- `speak_during_execution`: sí («un momento, lo miro»).

Parámetros que rellena el agente:
- `disponibilidad`: `fecha_texto` (lo que dijo el cliente: «el sábado», «mañana», «el 24 de diciembre»), `hora` (`HH:MM`), `comensales`.
- `reservar`: lo mismo + `nombre`, `telefono` (opcional: si no lo da, se usa el número desde el que llama) y `notas` (opcional).
- `cancelar`: `fecha_texto`, `hora` (opcional, `HH:MM`: la de la reserva que quiere anular), `telefono` (opcional) y `nombre` (opcional, va en el recado si llama desde otro número). Sin `hora` solo cancela si ese día hay una sola; si hay varias responde `opciones` y el agente pregunta cuál y vuelve a llamar con su `hora`. Si responde `pendiente_restaurante: true`, NO se ha anulado: el agente dice que el restaurante la anula y le confirma.
- `cambiar`: `fecha_original_texto` y `hora_original` (opcional) = la reserva que tiene; `fecha_texto` (si no, el mismo día), `hora` y `comensales` = cómo la quiere; `nombre`, `telefono` (el de la reserva, misma regla que cancelar), `telefono_nuevo` y `notas`, opcionales. Para **añadir solo una nota** (alergia, trona) a una reserva que no cambia: misma `hora` y `comensales`, sin `fecha_texto`, y la nota en `notas`: la base la añade a la reserva y el restaurante recibe «NOTA EN RESERVA …» (`nota_apuntada:true`). Respuestas: `ok:true` (cambio hecho), `sin_aforo` (+ `alternativas`; sigue con la de antes), `varias` (+ `opciones`: preguntar cuál y repetir con `hora_original`), `no_encontrada`, o un motivo de las reglas del local (`cerrado`, `grupo_grande`…). Con fallo: `ok:false`, `motivo:"error"` y el restaurante recibe un recado «quiere cambiar su reserva de X a Y, llámele».
- `recado`: `nombre`, `texto`, `telefono` (opcional), `tipo` (`recado` o `sin_confirmar`) y, si es una reserva que no se pudo hacer, `fecha_texto`, `hora`, `comensales`. Sin un teléfono al que llamar (llamada web sin número dictado, número oculto, número que no vale) no se manda nada: `ok:false`, `motivo:"telefono_no_valido"` y el agente lo pide. El mismo recado repetido en una llamada sale una sola vez.
- Las horas que se devuelven al agente llevan al lado `hora_hablada` («las nueve y media de la noche»), y `disponibilidad`/`reservar` devuelven `es_hoy` y `es_manana`.

## WhatsApp de confirmación al cliente

Cuando el agente guarda una reserva nueva, toBook manda al cliente un WhatsApp con la
confirmación (`servidor/lib/whatsapp.js`). Sale por Twilio, con las mismas claves que el SMS
(`TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY`, `TWILIO_API_SECRET`), desde un solo número de toBook
para todos los restaurantes. Solo a móviles; a un fijo no se manda. Nunca retrasa ni cambia lo
que oye el cliente en la llamada; si no sale, queda en el registro (`whatsapp_confirmacion`).

Plantilla que hay que dar de alta en Twilio (Content Template Builder) y pedir a Meta, categoría
«Utility», idioma español:

> Reserva confirmada en {{1}}: {{2}} a las {{3}}, {{4}}, a nombre de {{5}}.
> Si necesitas cambiarla o cancelarla, llama al restaurante. ¡Te esperamos!

Ejemplo: «Reserva confirmada en El Pato Mareao: sábado 12 de diciembre a las 21:30, 4 personas, a
nombre de Marta López.» El código rellena siempre los 5 huecos; si se cambia la plantilla, hay que
cambiar `huecosConfirmacion()` a la vez.

Para encenderlo: `WHATSAPP_FROM`, `WHATSAPP_PLANTILLA_CONFIRMACION`, y primero
`WHATSAPP_MODO=pruebas` con `WHATSAPP_SOLO_A` = tu móvil. Cuando llegue bien, `WHATSAPP_MODO=activo`.

## Recordatorio por WhatsApp con botones

La tarde antes de cada reserva, toBook manda al cliente un WhatsApp con tres botones: «Sí, allí
estaré», «Cambiar la reserva» y «No puedo ir» (`servidor/lib/recordatorio.js`). El servidor mira
cada 5 minutos a quién toca; las reglas están en la base (`supabase/tobook_recordatorios.sql`):

- Reservada antes de las 18:00 del día anterior: se manda desde esa hora. Si no, 4 horas antes.
- Nunca si se reservó menos de 6 horas antes, ni a menos de 90 minutos de la hora.
- Solo entre las 9:00 y las 22:00, solo a móviles y una vez por reserva.

Lo que contesta el cliente llega a `POST /twilio/whatsapp` (`servidor/rutas/whatsapp-entrante.js`):

- «Sí, allí estaré»: la reserva sale en el panel como confirmada por el cliente.
- «Cambiar la reserva»: pendiente en Hoy («Quiere cambiar su reserva del 19/12 a las 21:00…»).
- «No puedo ir»: la reserva se cancela, la mesa queda libre y el restaurante recibe el aviso de
  cancelación de siempre.
- Un texto escrito contestando al recordatorio: pendiente en Hoy con lo que puso.

Solo se toca la reserva si escribe el mismo número de la reserva.

Plantilla para dar de alta en Twilio (Content Template Builder, tipo **Quick reply**) y pedir a
Meta, categoría «Utility», español:

> Hola {{1}}, te recordamos tu reserva en {{2}}: {{3}} a las {{4}}, {{5}}.
> ¿Nos confirmas que vienes? Si no puedes, avísanos y la mesa le llegará a otra persona.

Botones (título · id): «Sí, allí estaré» · `voy:{{6}}`, «Cambiar la reserva» · `cambiar:{{6}}`,
«No puedo ir» · `no_voy:{{6}}`. {{3}} es «mañana, sábado 19 de diciembre» y {{6}} el id de la
reserva (no se ve; vuelve en el botón).

Para encenderlo:

1. Aplicar `supabase/tobook_recordatorios.sql` en Supabase (después de `tobook_mesas.sql`).
2. En Twilio, en el remitente de WhatsApp, «A message comes in» → `POST https://<servidor>/twilio/whatsapp`.
3. Variables: `WHATSAPP_PLANTILLA_RECORDATORIO`, `TWILIO_AUTH_TOKEN`, `WHATSAPP_URL_RESPUESTAS`
   (la misma URL del paso 2) y, como con la confirmación, primero `WHATSAPP_MODO=pruebas`.

## Registro (logs)

Una línea por petición: dirección, método, resultado, milisegundos y `call_id` de Retell. Nunca teléfonos, nombres ni claves. Los fallos salen como `{"nivel":"error", "fase":..., "error":"timeout"|"red"|"http_500_55P03"...}`.

## Pruebas

Desde la raíz del repo, de una en una (el Mac va justo de memoria):

```
npx vitest run tests/reservar.test.js
npx vitest run tests/servidor.test.js
npx vitest run tests/t3-adversario.test.js
npx vitest run tests/cancelar-cambiar.test.js
```

Para probar en local: `cd servidor && PORT=3000 node index.js` y abrir `http://localhost:3000/salud`. Retell no puede llamar a `localhost`; para probar con el agente hay que usar el dominio de Railway.

## Límites conocidos (fase 0)

- La memoria de «este aviso ya se mandó» y del «último local conocido» vive en el proceso: si Railway reinicia el servidor, se olvida (para el «último local conocido» está `LOCALES_RESPALDO`). Hay que tener **una sola réplica**.
- Turnos que cruzan la medianoche no están soportados (se dan de alta hasta las 23:59 o en dos turnos).
