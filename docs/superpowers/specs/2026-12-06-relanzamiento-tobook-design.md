# Relanzamiento de tobook: plan a 12 meses hasta 10.000 € de MRR

Fecha: 6 de diciembre de 2026. Mes 1 del plan = enero de 2027. Diciembre de 2026 es preparación.

**Revisado el 6 de diciembre por la tarde.** Vicente aclaró que en 2025 no llegó a cerrar con ningún restaurante: hubo algún piloto y nada más. Cambian el punto de partida (apartados 1 y 3), de dónde salen los primeros clientes (apartado 8) y el orden: primero se vende con lo mínimo y el panel, la API y la web nueva se construyen cuando haya 3 locales pagando (apartados 7 y 9).

## 1. Qué es y por qué

tobook es un agente de voz que coge el teléfono de un restaurante y cierra la reserva. Vicente lo lanzó en 2025, visitó restaurantes a puerta fría, hizo algún piloto y lo paró porque le surgió kliniKOS, antes de cerrar con ninguno. Nadie llegó a pagar: no falló, pero tampoco quedó probado que un restaurante pague por esto.

Lo relanza ahora porque cree que el mercado ya lo está buscando, y porque quiere **un ingreso asegurado**: recurrente, propio y que no dependa de sus horas.

De ese porqué salen las tres reglas que deciden cualquier duda del plan:

1. Que los clientes se queden importa más que crecer rápido.
2. Lo que dependa de las horas de Vicente tiene que ir desapareciendo.
3. kliniKOS sigue siendo lo primero; tobook cabe en las horas que queden.
4. Se vende antes de construir. Hasta que 3 locales paguen, solo se hace lo imprescindible para cobrar. *Añadida el 6-dic, aceptada por Vicente.*

## 2. Objetivos

- **Meta:** 10.000 € de ingresos recurrentes al mes en el mes 12 (diciembre de 2027), con unos 45 locales activos.
- **No es objetivo:** hoteles, chatbots, pedidos para llevar, vender a otros sectores, vender fuera de España, integrarse con todos los programas de reservas.
- **Sería un fracaso aunque se llegue a la cifra:**
  - que tobook le quite a kliniKOS horas que kliniKOS necesita;
  - que cada cliente nuevo siga costando una tarde de trabajo en el mes 12;
  - que los clientes entren y se vayan a los tres meses;
  - que tobook se mezcle con la imagen de Vicente en kliniKOS.

## 3. Condiciones de partida

- **Una persona sola.** Vicente, por ahora sin ayuda.
- **Horas:** 10 a la semana. *Confirmado por Vicente el 6-dic.*
- **Facturación:** desde Vibato, la empresa propia de Vicente. *Confirmado por Vicente el 6-dic.*
- **Lo que ya existe:**
  - la web comercial de tobook (repo `ViBaTo/toBookWeb`, Vite + React, en Vercel, dominio tobook.ai). Solo es web; no hay producto, ni panel, ni cobros;
  - el proceso con el que Vicente da de alta agentes de voz en Retell para las clínicas de kliniKOS (LuzIA). Es la misma maquinaria con otro guion.
- **Punto de partida comercial** *(aclarado por Vicente el 6-dic)*: cero clientes de pago hasta hoy. De 2025 quedan pilotos sin cerrar y un dueño al que Vicente puede escribir mañana.
- **Lo que no se sabe:** si un restaurante paga 249 € al mes por esto. Es lo primero que hay que averiguar.

## 4. Caminos considerados

| | A. Muchos baratos, alta sola | B. Pocos a buen precio, alta hecha por Vicente | C. Vender a través de otros |
|---|---|---|---|
| Precio | ~99 €/mes | ~249 €/mes + alta | reparto con el socio |
| Locales para 10K | ~100 | ~45 | depende |
| A favor | no depende de sus horas | vende desde el mes 1 con lo que ya sabe hacer; el cliente se queda más | casi sin horas de venta |
| En contra | meses de construcción antes de vender; a 99 € casi no hay margen; más bajas y más soporte | cada alta cuesta horas | ingreso repartido y dependiente de un tercero; deja las redes en segundo plano |

**Elegido por Vicente: B, automatizando el alta por el camino.** Se empieza cobrando y, cada vez que un paso del alta se repite, se convierte en automático, hasta que hacia el mes 6-8 el alta casi no cueste tiempo.

El camino A quedó además descartado por los números: el coste real de las llamadas (apartado 6) se come casi todo un precio de 99 €.

## 5. El cliente y la oferta

- **Cliente:** restaurantes en España. Al principio, los que apuntan las reservas en papel, libreta o agenda, porque para ellos no hace falta integración. Preferencia por grupos con varios locales: cierran menos y pagan por cada local.
- **Qué se vende:** el servicio hecho y atendido por una persona, no una herramienta. Es lo que justifica estar por encima del precio de la competencia.
- **Precio** *(propuesta de quien escribe; Vicente la aceptó sin discutirla y no está probada con clientes)*:
  - 249 €/mes por local, con un tope de minutos incluido;
  - 199 €/mes si pagan el año por adelantado;
  - 300 € de alta, una sola vez.
- **El precio es una hipótesis que se puede probar** *(decisión de quien escribe)*:
  - los 5 primeros locales entran como «fundadores»: sin cuota de alta a cambio de un testimonio grabado;
  - el plan mensual no tiene permanencia; el compromiso solo existe en el plan anual;
  - si en las primeras 10 demos el precio es la objeción principal, se revisa en el punto de control del mes 3.
- **Qué promete «atendido por una persona»** *(decisión de quien escribe)*:
  - Vicente hace el alta y deja el agente funcionando;
  - soporte por WhatsApp en días laborables, con respuesta en 24 horas;
  - los cambios de horario, días cerrados y aforo los hace el restaurante en su panel, no Vicente (mientras no exista el panel, los pide por WhatsApp y los hace Vicente);
  - si el agente falla, la llamada vuelve sola al teléfono del restaurante, para que nunca dependa de que Vicente esté disponible un sábado por la noche.
- **A quién se busca primero** *(decisión de quien escribe)*: en los meses 1-3, restaurantes independientes que apuntan en papel. Los grupos con varios locales se buscan a partir de la primera integración, porque casi todos usan ya un programa de reservas.
- **Referencias de mercado** (webs y comparativas de terceros, diciembre de 2026): Fonio y CloudTalk en torno a 99 €/mes; Bookline desde unos 170 €/mes según una ficha de Capterra, sin tarifa oficial; CoverManager, Zenchef, AInora y Qamarero con presupuesto a medida.

## 6. Los números

**Coste por cliente.** En las últimas 100 llamadas de LuzIA, el minuto sale a unos 0,145 $. Suponiendo 400-700 minutos de llamadas al mes por restaurante, cada local cuesta unos 55-95 € al mes. *Los minutos de un restaurante son una suposición; el coste por minuto viene de clínicas.*

**Camino mes a mes.** Supone un ingreso medio de 225 € por local (mezcla de mensual y anual) y cinco bajas en el año.

| Mes | Altas | Bajas | Locales activos | MRR |
|---|---|---|---|---|
| 1 (ene) | 1 | 0 | 1 | 225 € |
| 2 (feb) | 2 | 0 | 3 | 675 € |
| 3 (mar) | 3 | 0 | 6 | 1.350 € |
| 4 (abr) | 3 | 0 | 9 | 2.025 € |
| 5 (may) | 4 | 1 | 12 | 2.700 € |
| 6 (jun) | 4 | 0 | 16 | 3.600 € |
| 7 (jul) | 5 | 1 | 20 | 4.500 € |
| 8 (ago) | 5 | 0 | 25 | 5.625 € |
| 9 (sep) | 5 | 1 | 29 | 6.525 € |
| 10 (oct) | 6 | 0 | 35 | 7.875 € |
| 11 (nov) | 6 | 1 | 40 | 9.000 € |
| 12 (dic) | 6 | 1 | 45 | 10.125 € |

Son 50 altas en el año. Aparte, las cuotas de alta suman unos 15.000 € no recurrentes.

**Lo que queda limpio.** 10.000 € de MRR no son 10.000 € de ingreso. Con unos 75 € de coste de llamadas por local, 45 locales cuestan unos 3.400 € al mes, así que quedan unos 6.700 € antes de herramientas, impuestos y cualquier ayuda que se contrate. Si la meta real son 10.000 € limpios, hacen falta unos 65-70 locales.

## 7. El producto

**Fase 0 (diciembre y hasta tener 3 locales pagando): lo mínimo para cobrar.**

- El agente de voz por restaurante: coge la llamada, comprueba que cabe según las reglas del local (horario, días cerrados, aforo por turno), toma la reserva y la confirma al cliente.
- El aviso de cada reserva al restaurante por WhatsApp o correo. El restaurante la apunta en su libreta, como hace hoy.
- El número público de demostración (apartado 8).
- El cobro con un enlace de pago mensual.
- Nada más. Sin panel, sin API y sin web nueva.

**Al llegar a 3 locales pagando: el producto.** Objetivo: terminado unos dos meses después.

- Un panel por restaurante: ve sus reservas y sus llamadas, y cambia horarios, días cerrados y aforo.
- El libro de reservas propio de tobook, que es donde caen las reservas mientras no haya integraciones.
- La API propia de tobook por debajo. Todo (agente, panel e integraciones futuras) pasa por ella, para que añadir un programa de reservas sea enchufar una pieza y no rehacer el producto. *Requisito expreso de Vicente; se retrasa, no se quita.*
- Cobro recurrente con tarjeta.
- La web nueva.
- Las solicitudes de partner a TheFork y a Zenchef se envían cuando haya locales pagando que usen ese programa. *Observación de Vicente: estos programas solo dan acceso a quien ya trae restaurantes.*

**Meses 3-5: primera integración.**

- Desde la primera demo se apunta qué programa de reservas usa cada restaurante interesado.
- Cuando uno se repite tres o cuatro veces, se integra ese y solo ese.
- Candidatos, por orden de facilidad según lo encontrado:
  - **TheFork Manager:** permite crear, consultar y modificar reservas; documentación para partners en docs.thefork.io; hay que ser aceptado como partner y activar restaurante a restaurante.
  - **Zenchef:** disponibilidad y crear, modificar y cancelar reservas; acceso por petición del restaurante o como partner oficial.
  - **CoverManager:** tiene API; la clave se pide a su soporte; sin documentación oficial pública encontrada.
- Avisos: ninguna es de entrar y conectar; CoverManager y Zenchef venden su propio agente de voz y pueden no tener prisa. Nada de esto se ha probado: sale de documentación y webs de terceros.

**Meses 3-8: quitar horas del alta.** Cada paso repetido del alta se automatiza. Meta: que el alta de un local cueste menos de una hora de Vicente en el mes 8. Sin esto, el ritmo de 5-6 altas al mes del final del año no cabe en 10 horas semanales.

**Después:** una integración nueva solo cuando la demanda la justifique.

**Decisiones técnicas** *(de quien escribe; Vicente no las ha visto)*:

- Voz y telefonía con lo que ya usa en kliniKOS (Retell y Twilio), en un espacio separado del de kliniKOS.
- Panel y API en el mismo tipo de herramientas que ya maneja (Next.js, Supabase, Vercel) y cobros con Stripe.
- La web actual se rehace en vez de ampliarse.

## 8. El marketing

- **Marca propia.** tobook tiene sus cuentas y su voz. Vicente está detrás sin esconderse (demo, correos, «quiénes somos»), pero no sale en los vídeos ni habla de tobook en su perfil personal, que sigue siendo de kliniKOS. LinkedIn queda fuera de tobook.
- **Redes:** Instagram y TikTok; el mismo vídeo vertical va también a YouTube Shorts.
- **Ritmo:** 4 vídeos a la semana, hechos en una sola tanda semanal de 2-3 horas.
- **Formatos, todos sin cara:**
  1. la llamada real: el agente cierra una reserva en 40 segundos, con audio y subtítulos (recreada o con permiso; nunca grabaciones de clientes sin consentimiento);
  2. la llamada perdida: «llamamos a 20 restaurantes un sábado a las 21:00; contestaron 6»;
  3. la pantalla del panel con reservas entrando con el local cerrado;
  4. las cuentas: lo que cuesta una mesa de cuatro que no se coge, en texto animado;
  5. el cliente habla: el dueño cuenta su caso.
- **Todos los vídeos acaban igual:** «Llama a este número y habla con el agente».
- **La demo es un teléfono.** Un número público donde cualquiera prueba a reservar en un restaurante de mentira. A quien le convence, reserva 15 minutos con Vicente.
- **Valencia primero, solo en el contenido.** Datos y ejemplos locales, y primeros clientes cerca para grabar testimonios. Se vende a toda España desde el primer día.
- **Meses 1-3, también en directo,** porque las redes tardan 3-4 meses en traer gente de forma constante:
  - escribir al dueño del piloto de 2025 y a 10-15 restaurantes del entorno de Vicente (sitios donde come, conocidos, los que presente el del piloto): mensaje corto, demo de 15 minutos con el agente contestando como si fuera su restaurante, y la oferta cerrada del apartado 5;
  - escribir por Instagram a 10 restaurantes por semana con un audio del agente hecho con su nombre.
- **Web:** mientras no haya 3 locales pagando, solo se limpia la actual: fuera hoteles y chatbots, y el número de demo arriba *(decisión de quien escribe)*. Después se rehace solo para restaurantes y voz, con el precio visible.
- **Retener:** compromiso anual con descuento y prioridad a grupos con varios locales.

## 9. Calendario

| Cuándo | Producto | Venta y marketing | Señal de que va bien |
|---|---|---|---|
| Dic 2026 | Agente, número de demo, aviso de reservas por WhatsApp y enlace de pago | Cuentas de tobook abiertas, primera tanda de vídeos, mensaje al del piloto y a 10-15 restaurantes del entorno | Número de demo funcionando y primeras demos hechas |
| Meses 1-2 | Nada nuevo hasta 3 locales pagando; al llegar, empiezan panel, libro propio, API, cobros y web nueva | 4 vídeos/semana + 10 mensajes directos/semana + demos | 3 locales pagando |
| Meses 3-5 | Panel y API terminados; solicitudes de partner; primera integración; empieza la automatización del alta | Primer testimonio grabado; las redes empiezan a traer demos | 12 locales; al menos una demo semanal llega sola desde redes |
| Meses 6-8 | Alta por debajo de una hora | Se deja el contacto en frío si las redes bastan | 25 locales; bajas por debajo de una al mes |
| Meses 9-12 | Segunda integración si la demanda la pide | Testimonios y grupos | 45 locales, 10.000 € de MRR |

**Primer punto de control: final de febrero de 2027.** Si tras 15 demos no hay 3 locales pagando, no se construye nada: se revisa precio, oferta o tipo de cliente con lo que hayan dicho los dueños.

**Puntos de revisión.** Al cerrar los meses 3, 6 y 9 se compara con la tabla del apartado 6. Si los locales activos van por debajo de la mitad de lo previsto, se para y se revisa precio, canal o cliente antes de seguir igual.

## 10. Riesgos

1. **Las horas.** Es el mayor. 10 horas semanales tienen que dar para construir, grabar, vender, dar altas y atender. Los dos primeros meses son los más cargados.
2. **El precio.** 249 € está por encima de la competencia conocida y no se ha probado. Nadie ha pagado todavía por tobook, a ningún precio.
3. **Las redes pueden tardar más** de lo previsto o no traer dueños de restaurante.
4. **Las integraciones dependen de terceros** que en parte son competencia.
5. **El coste por local es una estimación.** Si un restaurante habla el doble de minutos, el margen baja; por eso el precio lleva tope de minutos.
6. **Las bajas.** La tabla supone cinco en el año; en hostelería pueden ser más.

## 11. Lo que queda a quien lo construya

- En la fase 0, cómo lleva el agente la cuenta de las mesas ya reservadas (una hoja compartida basta).

- El diseño del panel y de la web nueva.
- El guion del agente y cómo confirma la reserva al cliente.
- El tope de minutos concreto y qué pasa cuando se supera.
- El orden exacto de automatización del alta.
- El calendario de vídeos semana a semana.

## 12. Pendiente de Vicente

- Si sus socios de kliniKOS tienen que saber de tobook (se factura desde Vibato, aparte de kliniKOS).
- Lo legal antes del primer cliente: aviso de grabación de llamadas y contrato de tratamiento de datos con cada restaurante. Hay que revisarlo con quien lleve lo legal; aquí no está resuelto.
