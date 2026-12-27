# tobook: el producto completo — diseño

Fecha: 7 de diciembre de 2026. Pensado con Vicente en una sola conversación. Cada «Decidido por Vicente» es una respuesta suya; cada «Decisión de quien escribe» es una propuesta que él vio y no tumbó, o un detalle que se deja dicho para que lo pueda corregir.

Sustituye, en lo que choquen, al diseño del 6 de diciembre (`2026-12-06-relanzamiento-tobook-design.md`). Siguen valiendo de aquel: precio, cliente, marca, marketing y números.

## 1. Qué cambia y por qué

**Decidido por Vicente (7-dic):** se construye todo el producto ya, sin esperar a la reunión con el dueño del grupo ni a tener 3 locales pagando. Sus palabras: «esto es algo que va a funcionar sí o sí, así que tenemos que tener todo construido». La regla 4 del diseño anterior («se vende antes de construir») queda anulada.

Lo que no cambia: nadie ha pagado todavía por tobook; Vicente tiene 10 horas a la semana; kliniKOS va primero. De ahí salen dos criterios que deciden cualquier duda de este diseño:

1. **Que no dependa de las horas de Vicente.** Alta, cambios de horario y venta tienen que poder ocurrir sin él.
2. **Lo probado no se rompe.** La parte de voz ya pasa 12 pruebas; se cambia lo imprescindible.

## 2. Qué es tobook cuando esté terminado

Un restaurante entra en tobook.ai, contesta unas diez preguntas desde el móvil y a los cinco minutos habla con un agente que dice el nombre de su local y conoce su horario. Si le convence, firma y paga ahí mismo. Desde ese día:

- el agente coge las llamadas que el local no puede coger y reserva, cambia, cancela y toma recados;
- el personal abre tobook en el móvil o la tableta y ve las reservas del día, las llamadas (con audio), los pendientes y los contactos, y apunta ahí también las reservas que coge él;
- el cliente recibe un WhatsApp de confirmación y un recordatorio con enlace para cancelar o cambiar;
- el dueño recibe cada mes un resumen de lo que tobook le ha cogido.

### Objetivos

- Un solo agente de voz para todos los restaurantes.
- tobook como libro de reservas del local, no solo como visor de lo que hace el agente.
- Alta sin Vicente en todo lo que se pueda automatizar.
- Pantallas muy cuidadas (apartado 9).

### No es objetivo (queda fuera)

Plano de mesas, pedidos para llevar, reservar por WhatsApp, cobro de señal al cliente, app de tienda (iOS/Android), conexión con TheFork/CoverManager/Zenchef, hoteles, chatbots, inglés y valenciano garantizados.

### Sería un fracaso aunque funcione

- Que el agente confirme una reserva que no existe o que no cabe.
- Que un cambio de guion rompa a todos los restaurantes a la vez sin haberse probado antes.
- Que dar de alta un local siga costando una tarde de Vicente.
- Que algo de tobook toque cuentas, bases, agentes o números de kliniKOS.

## 3. Reglas que se mantienen

**Del producto (de Vicente, ya vigentes):**
- Si una función falla o tarda, el agente nunca confirma una reserva.
- Una sola reserva por llamada; un cambio se hace en un solo paso y, si no cabe, se conserva la reserva anterior.
- El agente no informa de carta, precios ni alérgenos: lo apunta.

**Límites de trabajo (de Vicente):**
- Nada de kliniKOS. El +34960326401 es de la clínica Bello: prohibido.
- Solo el proyecto Supabase «tobook» (ref `dttafgkugrfszmkoafbb`); nunca VIBATO.
- Todo entra por PR. No se fusiona a master nada que cambie la web pública sin su OK.
- No se envían mensajes ni correos a restaurantes, no se publica en redes, no se crean cobros reales sin su OK.
- No se le piden claves por chat ni se escriben en el repo.
- No se sube `src/assets/images/Group 1000004217.png`.
- En su Mac solo el test suelto (`npx vitest run <archivo>`); lo pesado, en CI.

## 4. Decisiones de producto

### 4.1 Un solo agente para todos (Decidido por Vicente)

Como LuzIA en kliniKOS: «un agente para todas, un número por clínica».

- Hay **dos agentes en total, nunca más**: el de verdad y el de pruebas.
- Cada restaurante tiene **su número** (un 960). El número marcado decide de qué local es la llamada.
- Al entrar la llamada, tobook busca el local por el número y le pasa al agente su **ficha**: nombre como se pronuncia, saludo, dirección, horario hablado y extras. El guion lleva huecos, no datos de un local.
- Las reglas de reserva (turnos, aforo, días cerrados, grupo máximo, antelación) siguen en la base, como hoy.
- En una llamada desde el navegador (demo y prueba del alta) no hay número marcado: el local se indica al abrir la llamada.
- Un cambio de guion se ensaya en el agente de pruebas con las 12 llamadas antes de pasar al de verdad.

Hoy está hecho al revés (un agente por local, y el servidor reconoce el local por el `agent_id`). Los agentes «tobook · La Demo» y «tobook · El Pato Mareao» se sustituyen por el agente único; sus locales se conservan.

Errores que kliniKOS ya pagó y se evitan desde el diseño:
- el nombre se escribe como suena (campo aparte del nombre escrito);
- la primera prueba se hace al número del agente, nunca al público del local;
- el desvío se pone al final;
- un número de transferencia nunca puede ser el público del local (bucle). **Decisión de quien escribe:** tobook no transfiere llamadas en esta versión.

### 4.2 tobook es el libro de reservas (Decidido por Vicente)

- Se cuenta **por personas y turno**, como hoy. Sin plano de mesas.
- El personal añade, cambia y cancela reservas a mano. El agente cuenta con ellas al decir si hay sitio.
- Cada reserva guarda de dónde vino: agente, personal o enlace del cliente.
- El personal puede marcar «no se presentó».
- Desde el panel se cambian horarios, turnos, aforo, días cerrados y grupo máximo, y se bloquea un turno. Vale desde la llamada siguiente.

### 4.3 El panel del restaurante

**Decidido por Vicente:** el encargado ve todas las llamadas, las reservas y los contactos.

**Decisión de quien escribe**, pantalla a pantalla:

| Pantalla | Qué enseña |
|---|---|
| Hoy | Ocupación de cada turno, reservas del día en orden, y arriba los **pendientes** |
| Reservas | Cualquier día; añadir, cambiar, cancelar, marcar «no se presentó»; buscar |
| Pendientes | Recados, «sin confirmar» y respuestas de WhatsApp, hasta que alguien los marca como atendidos |
| Llamadas | Lista con resultado (reserva, cambio, cancelación, recado, nada) y duración; al abrir una: resumen primero, audio, y la conversación escrita |
| Contactos | Ficha por cliente: nombre, teléfono, sus reservas y llamadas, nota fija («celíaca»), veces que no se presentó |
| Resumen | Cifras del mes: llamadas cogidas, reservas del agente, recados, minutos gastados |
| Ajustes | Ficha del agente (lo que dice), reglas de reserva, a quién se avisa, usuarios, suscripción |

- **Pensado primero para el móvil**, sin app que instalar: una web. En pleno servicio nadie se sienta en un ordenador.
- **Una cuenta puede tener varios locales.** El dueño de un grupo entra una vez y cambia de local arriba; el encargado solo ve el suyo. Dos papeles: dueño (todo, incluida la suscripción) y encargado (el día a día de su local).
- El panel se actualiza solo cuando entra una reserva o un pendiente.
- El resumen del mes se manda también por correo al dueño.

### 4.4 El alta (Decidido por Vicente)

- **Un único cuestionario**, de una pregunta en una, pensado para el móvil. Lo rellena Vicente o el restaurante: es la misma pantalla.
- Preguntas (decisión de quien escribe): nombre del local; cómo se pronuncia; dirección; turnos y horas de reserva; aforo por turno; días cerrados; grupo máximo; antelación mínima; extras que el agente puede contar (terraza, tronas, aparcamiento); a quién se avisa (móvil y correo); qué programa de reservas usa hoy; teléfono y operador del local.
- Al terminar, **«Llamar a mi agente»**: lo oye contestar desde el navegador con su nombre y su horario, antes de tener número.
- **Reserva de números:** tobook guarda números 960 ya pedidos y conectados al agente. Dar número a un local es asignarle uno libre.
- El **desvío** lo activa el local con su operador; el cuestionario le da las instrucciones según el operador y se prueba al final.
- **Pantalla interna de Vicente:** todos los locales con su estado (en prueba, pendiente de número, pendiente de desvío, activo, impago), sus minutos y sus pagos; la reserva de números; y las tareas manuales de cada alta para que no se olvide ninguna.

### 4.5 La web (Decidido por Vicente: opción «crear su agente y oírlo»)

- Acción principal: **«Prueba tobook con tu restaurante»** → el cuestionario → oír su agente → firmar y pagar.
- Arriba, además, el número de demo para quien no quiera rellenar nada.
- Solo restaurantes y voz; precio a la vista; marca tobook, sin la cara de Vicente.
- Contra el abuso (decisión de quien escribe): correo verificado antes de la prueba; 10 minutos de llamada por prueba; los locales en prueba que no pagan se borran solos a los 7 días.

### 4.6 WhatsApp al cliente (Decidido por Vicente)

- Al colgar: **confirmación** con día, hora y personas. El día antes: **recordatorio** con enlace para cancelar o cambiar sin llamar. Si cancela, el hueco se libera y el restaurante lo ve.
- **Un solo WhatsApp de tobook para todos los restaurantes**, como en kliniKOS. El mensaje empieza con el nombre del local.
- El texto es fijo (plantilla aprobada por Meta, solo cambian los huecos). Un restaurante no puede tener «su» redacción.
- **Lo que el cliente conteste** llega al restaurante como recado en Pendientes, y el cliente recibe un «se lo pasamos al restaurante». El agente de WhatsApp queda para más adelante; se construye de forma que se pueda añadir sin rehacer.
- Lecciones de kliniKOS que se aplican: las respuestas se atan al mensaje concreto contestado, no al teléfono; las plantillas se piden a Meta todas juntas; nunca se manda una plantilla con más huecos de los que rellena el código.

### 4.7 Avisos al restaurante (Decisión de quien escribe)

Tres canales: el panel (al momento), un WhatsApp al encargado desde el número de tobook, y el correo como respaldo. Hasta que Meta apruebe el WhatsApp, panel y correo.

### 4.8 Grabaciones (Decidido por Vicente)

- Las llamadas se guardan y se escuchan en el panel.
- El saludo dice que atiende un **asistente virtual** y que **la llamada se graba**. Ejemplo: «Buenas, le atiende el asistente virtual del Pato Mareao. La llamada se graba. ¿En qué le ayudo?»
- Propuesta de quien escribe: los audios se borran a los 30 días.
- **Pendiente de su asesor legal** antes de la primera llamada real: los dos avisos, el plazo de borrado y el contrato de tratamiento de datos. Quien escribe no es abogado.

### 4.9 Cobro

- **Decidido por Vicente:** minutos incluidos en el precio; al pasarse **solo se avisa**, no se cobra. Los minutos se miden desde el primer día y con dos o tres meses de datos reales se fija la cifra.
- **Decisión de quien escribe:** suscripción con tarjeta en Stripe, mensual o anual, con los precios del diseño anterior (249 €/mes; 2.388 €/año; 300 € de alta; fundadores sin alta). El pago va al final del cuestionario; el número real se activa con pago y contrato firmado. Si un pago falla: aviso al dueño y a Vicente, y 7 días de margen antes de parar el agente.
- Antes de crear nada en Stripe se comprueba qué cuenta está conectada. Si es la de kliniKOS, no se crea nada y se avisa a Vicente.

### 4.10 Conexiones con otros programas

No se construye ninguna. El requisito de Vicente de una API propia se cumple así: agente, panel y WhatsApp pasan por **la misma puerta** para mirar hueco, reservar, cambiar y cancelar. Esa puerta no se abre a terceros todavía.

### 4.11 Aclaraciones tras la revisión (Decisión de quien escribe, salvo donde se dice)

1. **Reservas del personal.** «Aforo» pasa a ser el total del turno del local, no un cupo para el teléfono (consecuencia de 4.2). El agente obedece siempre las reglas. El personal puede saltárselas con un aviso en pantalla («este turno queda en 44 de 40»): conoce su sala. Para el personal el teléfono es opcional; para el agente sigue siendo obligatorio.
2. **Saludo.** Vale el de 4.8 (decidido por Vicente el 7-dic por la tarde); la nota de `agente/guion-restaurante.md` que dice «sin aviso de grabación» queda anulada y se corrige en la pieza 1. Las 12 pruebas se repiten de todos modos al pasar al agente único. Hasta el OK legal solo hay llamadas de prueba propias.
3. **Local no activo.** Impago pasados los 7 días o local desactivado: el agente no reserva, toma solo recados y lo dice («ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante»), y se avisa al dueño para que quite el desvío. Número sin local asignado: frase corta de disculpa y cuelga. Un local en prueba no tiene número.
4. **Asignación de número.** La hace el sistema solo al quedar firmado y pagado, si hay número libre. Si no lo hay, el alta queda «pendiente de número» y se avisa a Vicente; también se le avisa cuando quedan menos de dos libres. La cuota mensual empieza a contar el día que el número queda activo, no el día del pago.
5. **WhatsApp al cliente.** Va al teléfono de la reserva (el de la llamada o el dictado). Si es un fijo, no se manda nada. El agente lo dice al cerrar la reserva («le llega un WhatsApp con la confirmación»). En las reservas que apunta el personal se manda si hay móvil y el local lo tiene activado en Ajustes. El permiso del cliente para recibirlo es un punto más para el asesor legal (apartado 7).
6. **Qué puede escribir el restaurante en lo que dice el agente.** El horario hablado se genera solo a partir de los turnos; no se escribe a mano. Los extras son una lista cerrada (terraza, tronas, accesible, wifi, formas de pago, aparcamiento) más un campo corto de «cómo llegar o aparcar». Nada de carta, precios ni alérgenos: no hay campo donde ponerlos. Se publica sin revisión de Vicente.
7. **Fundadores y suscripción.** Fundador = un código que da Vicente, con 5 usos. Los 300 € de alta se cobran en el primer pago. Una suscripción por local: el impago de un local no para los demás del grupo. Stripe: el MCP conectado es «VIBATO sandbox» (modo de prueba); se confirma con Vicente antes de la pieza 5.
8. **Dónde se prueba y se despliega.** La aplicación nueva es un proyecto aparte en Vercel, en un subdominio (propuesta: `app.tobook.ai`); la web pública de `master` no se toca hasta la pieza 7. Rama base: `tobook/fase-0`, por PR. **Decidido por Vicente (7-dic):** una segunda base solo para pruebas (proyecto Supabase «tobook-pruebas»; decirle el coste mensual antes de crearlo) y las pruebas automáticas del repo en sus máquinas de Google, con corredores propios para tobook, sin tocar los de kliniKOS.

## 5. Cómo se construye

### Formas consideradas

| | 1. Todo en una aplicación nueva | 2. Aplicación nueva para pantallas + servidor de voz actual | 3. Ampliar la web actual |
|---|---|---|---|
| Qué es | Web, panel y agente juntos | Web, panel y pantalla interna nuevos; el servidor de Railway sigue con el agente | Seguir sobre la web Vite |
| A favor | Lo más ordenado | No se reescribe lo probado; las reglas siguen en un solo sitio | Nada que montar |
| En contra | Reescribir y volver a probar la voz | Dos despliegues | Web vieja, sin usuarios con contraseña |

**Elegida: la 2.** Vicente dejó el cómo a quien escribe y dio su OK a esta forma y al orden del apartado 6.

### Piezas técnicas (decisión de quien escribe; Vicente no es técnico)

- **Base de datos:** proyecto Supabase «tobook». Hoy tiene `tobook_locales` y `tobook_reservas` y las funciones `tobook_reservar`, `tobook_cambiar`, `tobook_cancelar`, `tobook_ocupacion`. Esas funciones guardan sin pisarse (dos a la vez por la última mesa), pero las reglas de «cabe o no cabe» (turnos, días cerrados, grupo máximo, antelación, alternativas) viven en `servidor/lib/aforo.js`, cubiertas por las pruebas. **La puerta única es el servidor de voz:** la aplicación nueva lee de la base directamente, pero para mirar hueco, reservar, cambiar y cancelar llama a rutas nuevas del servidor, con su propia autenticación, que usan esa misma lógica. Así no se reescribe lo probado.
- **Servidor de voz:** `servidor/` en Railway (Node sin dependencias). Cambia para: reconocer el local por el número marcado (o por el dato de la llamada web) en vez de por `agent_id`; atender el aviso de llamada entrante de Retell y devolver la ficha del local; y recibir el aviso de fin de llamada para guardar la llamada (resumen, audio, transcripción, minutos).
- **Aplicación nueva:** Next.js en Vercel, con el inicio de sesión y el tiempo real de Supabase. Una sola aplicación con tres zonas: web pública, panel del restaurante y zona interna de Vicente. Va en este mismo repo, en carpeta propia; la web Vite actual se retira cuando la nueva esté aprobada.
- **Retell:** cuenta «vicente» (MCP `retell-vicente`). Agente único + agente de pruebas, con el guion de `agente/guion-restaurante.md` convertido a huecos dinámicos.
- **WhatsApp:** API oficial de Meta con un número de tobook. El proveedor concreto lo elige quien construya, tras mirar la documentación actual.
- **Stripe:** suscripciones y portal del cliente.
- Antes de escribir código contra Retell, Twilio, Stripe, Supabase, Meta o Next.js se consulta su documentación actual.

### Datos nuevos (orientativo; el esquema exacto es del constructor)

Cuentas y usuarios con papel; relación usuario-local; números (libre / asignado a un local); ficha del agente por local; llamadas; contactos; pendientes; mensajes de WhatsApp enviados y recibidos; estado de la suscripción y minutos por mes. En `tobook_reservas`: origen de la reserva y «no se presentó».

Seguridad: cada usuario solo ve los locales de su cuenta. Hoy las tablas no tienen políticas y solo entra la clave de servicio; el panel exige políticas por fila.

## 6. Orden de las piezas

Cada pieza es un chat aparte (Opus + ultracode), con su propio plan.

| Nº | Pieza | Deja hecho | Depende de |
|---|---|---|---|
| 1 | Cimientos | Agente único por número, ficha del local, cuentas con varios locales, llamadas guardadas, puerta única | — |
| 2 | Aspecto | Estilo de tobook y las 4-5 pantallas clave dibujadas con referencias de Mobbin, aprobadas por Vicente | — |
| 3 | Panel | Hoy, Reservas, Pendientes, Llamadas, Contactos, Resumen, Ajustes | 1 y 2 |
| 4 | Alta | Cuestionario, prueba desde el navegador, zona interna, reserva de números | 1 y 2 |
| 5 | Cobro | Suscripción, firma, impago | 4 |
| 6 | WhatsApp | Confirmación, recordatorio, enlace de cancelar/cambiar, respuestas como recado, aviso al encargado | 1 y aprobación de Meta |
| 7 | Web nueva | Web pública con «Prueba tobook con tu restaurante» | 2 y 4 |

1 y 2 pueden ir a la vez; después, 3 y 4.

**Hecho cuando:** un restaurante de prueba se da de alta solo desde la web, oye su agente, paga en modo de prueba, recibe un número, y una llamada real a ese número acaba en una reserva que se ve en el panel, con su audio, y en un WhatsApp al cliente; todo ello sin que Vicente toque nada (el número se asigna solo si hay uno libre). Y las 12 pruebas del agente siguen en verde con el agente único.

## 7. Lo que le toca a Vicente (tarda: empezar ya)

- Pedir a Twilio una tanda de números 960 por el formulario «Exclusive Numbers». Propuesta: 5 (uno de demo, cuatro de reserva). Los conecta él en Retell.
- Verificar Vibato en Meta y dar de alta el número de WhatsApp de tobook. Quien construya le prepara los textos para pedirlos en una sola tanda.
- Su asesor legal: avisos del saludo, borrado de audios, permiso del cliente para recibir el WhatsApp, contrato de servicio y de tratamiento de datos.
- Dar el OK al coste de la base de pruebas cuando se le diga la cifra.

**Aprobado por Vicente el 7 de diciembre de 2026.**
- Confirmar con el dueño del Pato Mareao el aforo (40) y las horas de reserva.
- Aprobar el aspecto (pieza 2) y cada plan.

## 8. Riesgos

1. **Las horas de Vicente.** Construir no le cuesta, pero revisar siete piezas sí. Por eso cada pieza acaba en algo que se puede probar en diez minutos.
2. **Nadie ha pagado aún.** Se construye por decisión suya; el punto de control de final de febrero de 2027 del diseño anterior sigue siendo buen momento para mirar si entran clientes.
3. **Un fallo en el agente único afecta a todos.** Mitigado con el agente de pruebas y las 12 llamadas.
4. **Meta puede tardar o rechazar plantillas.** El producto funciona sin WhatsApp (panel y correo); la pieza 6 va la última por eso.
5. **Pruebas gratis en la web = gasto.** Mitigado con correo verificado, 10 minutos y borrado a 7 días; la zona interna enseña el gasto en pruebas.
6. **Doble apunte.** El restaurante que ya usa otro programa tendrá que apuntar en dos sitios hasta que haya conexión. Se dice en la venta.

## 9. El aspecto (Decidido por Vicente)

- Los diseños se basan en referencias de **Mobbin** (MCP conectado), diciendo de qué app sale cada idea.
- «Súper bonito y profesional, que suene a Apple». Traducción de quien escribe: mucho blanco, tipografía grande y limpia, pocos colores, sin adornos, y cada pantalla con una sola cosa importante.
- Primeras referencias vistas: Fresha (portada con «lo que acaba de entrar» y «lo próximo de hoy»), GoDaddy (lista por día con añadir reserva, bloquear horas y cambiar disponibilidad), Amie y Fireflies (ficha de llamada: resumen primero, audio, conversación). Ninguna es de restaurantes: en la pieza 2 se buscan también apps de restaurantes.

## 10. Lo que queda a quien lo construya

- El esquema exacto de las tablas nuevas y sus políticas.
- Cómo se pasa la ficha al agente en una llamada web.
- El proveedor de WhatsApp y el texto exacto de las plantillas.
- Cómo se firma el contrato dentro del alta.
- Cuántos minutos se anuncian como incluidos mientras no haya datos.
- El diseño de cada pantalla, dentro del estilo que Vicente apruebe en la pieza 2.
- Qué se hace con los papeles de venta desfasados (`venta/oferta.md` y `venta/guion-demo-15min.md` hablan de avisos solo por correo, de «sin panel» y de dos avisos por cambio).
