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
- **Aviso de llamada entrante** (`POST /retell/entrante`, el `inbound_webhook_url` del número): devuelve la ficha del local (nombre como se pronuncia, horario hablado, extras, modo) como variables del guion. Contesta siempre 200: si el número no es de ningún local, con la ficha vacía («el restaurante», modo `sin_local`: el agente se disculpa y cuelga); si la base falla o tarda, con la ficha sin datos (`fichaSinDatos`: «el restaurante», modo `normal`): el agente atiende y las funciones buscan el local por el número marcado. Los valores por defecto del LLM en Retell son los de `fichaSinDatos()`, no los de `fichaDeLocal(null)`.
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
| `RESEND_API_KEY` | Clave de Resend | Para correo |
| `AVISO_EMAIL_FROM` | Remitente del correo. Si no se pone: `tobook <reservas@tobook.ai>` | No |
| `LOCALES_RESPALDO` | A quién avisar si la base no contesta (ver abajo). JSON en una línea | Muy recomendable |
| `PORT` | La pone Railway sola. No tocar. | — |

### `LOCALES_RESPALDO`

Copia, fuera de la base, de a quién avisar por cada **número marcado** (desde la pieza 1: hay un solo agente para todos, así que ya no va por `agent_id`). Solo se usa para mandar el aviso «sin confirmar» o un recado cuando Supabase no contesta, cuando el número no tiene local o cuando un aviso «nueva»/«cancelada» no sale; nunca para reservar. **La entrada `"*"` (guardia) es imprescindible**: sin ella esos fallos solo quedan en el registro. Hay que añadir cada local nuevo aquí también (su número en formato `+34…`, igual que en `tobook_numeros`, y el mismo `telefono_aviso` y `email_aviso` que en la base). La entrada `"*"` es el contacto de guardia (por ejemplo, Vicente) para un número que no esté en la lista y para las llamadas web; el aviso lleva el número para saber de qué local es. **Al desplegar la pieza 1 hay que cambiar las claves `agent_…` por los números**: si no, todo va a la guardia.

```
{"+34960000000":{"nombre":"La Demo","telefono_aviso":"+34600000000","email_aviso":"dueno@lademo.es"},"*":{"nombre":"tobook guardia","telefono_aviso":"+34600000000","email_aviso":"guardia@tobook.ai"}}
```

Si falta o está mal escrita, el servidor lo dice en el registro al arrancar (`falta_respaldo`) o al usarla (`LOCALES_RESPALDO_no_valido`).

Nunca se escriben claves en el repositorio. Si faltan variables, el servidor arranca igual y lo dice en el registro; sin las de Supabase o Retell no podrá reservar (y no confirmará nada).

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
