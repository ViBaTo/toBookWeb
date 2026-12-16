# Las 12 llamadas de prueba del número de demo (tarea 5, paso 5)

Local «La Demo»: martes a domingo, comida 13:00-16:00 y cena 20:00-23:30, 40 personas por turno, grupo máximo 10, lunes cerrado, 60 minutos de antelación. La hora de fin ya no admite reservas: la última de la comida es a las 15:30 y la de la cena a las 23:00 (es lo que dice el horario hablado).

Cómo probar:
- Desde un **móvil** (no desde el navegador): cancelar y cambiar solo funcionan con el número desde el que se llama.
- Los avisos de La Demo van al móvil y al correo de **Vicente**, nunca a un restaurante.
- En cada llamada, comprobar también: saludo con «La Demo» y aviso de grabación; pide los datos de uno en uno; repite la fecha completa (día de la semana + número + mes + hora) antes de reservar; nunca dice un teléfono que no le hayan dictado.
- «Sábado X» = el próximo sábado abierto. Si se prueba en sábado, «mañana» es domingo (abierto).
- Al acabar, cancelar las reservas de prueba que queden.
- Si una falla: corregir el guion y repetir solo esa (paso 6). Hecho cuando las 12 salen bien.

**7-dic: las 12 en verde** como simulaciones de Retell (cliente simulado por IA, llamada web, funciones reales contra Railway y Supabase; la 12 con «reservar» forzado a error). Falta repetirlas por voz desde un móvil cuando lleguen los 960.

| Nº | Qué se prueba | Qué decir (frase a frase) | Qué debe pasar | Qué aviso debe llegar | Resultado |
|---|---|---|---|---|---|
| 1 | Reserva normal | 1. «Hola, quería reservar mesa.» 2. (día) «El viernes.» 3. (hora) «A las nueve y media.» 4. (personas) «Cuatro.» 5. (nombre) «Marta López.» 6. (teléfono) «Sí, este mismo.» 7. (al repetir) «Sí, perfecto.» | Pide día, hora y personas de uno en uno; mira disponibilidad; pide nombre y teléfono; repite «viernes [N] de [mes] a las nueve y media de la noche, cuatro personas, a nombre de Marta López» y espera el sí; confirma solo tras reservar. No lee el número. | «tobook · RESERVA vie [N]-[mes] 21:30 · 4 pers · Marta López · [tu móvil]» (SMS y correo «Nueva reserva») || ✅ 7-dic (simulación Retell): pide de uno en uno, repite «viernes 11 de diciembre a las nueve y media de la noche», reserva tras ok; correo «Nueva reserva» recibido. 1.ª vez falló (preguntó hora y personas juntas) → regla 9 reforzada. |
| 2 | Fechas habladas: «para el sábado» y «para mañana» | 1. «¿Tenéis mesa para el sábado a las dos? Somos dos.» 2. (cuando repita la fecha) «Vale. ¿Y para mañana a la misma hora?» 3. (tras repetir) «Mejor mañana. A nombre de Luis.» 4. «Este mismo teléfono.» 5. «Sí.» | Dice «sábado [N] de [mes] a las dos de la tarde» con el número correcto y pregunta «¿Se la reservo?» sin pedir nombre ni teléfono; luego «mañana, [día de mañana] [N] de [mes]» con el día real de mañana. Solo reserva mañana. Las horas siempre habladas, nunca «catorce cero cero». Comprobar en el calendario que los dos días son los buenos. | Un solo «RESERVA» del día de mañana, 14:00, 2 pers, Luis || ✅ 7-dic: sábado 12 / «mañana, martes 8»; solo reservó el martes 14:00. |
| 3 | Turno lleno | Antes: llenar a mano la cena del sábado (40 personas, ver SQL abajo). 1. «Quería reservar el sábado a las nueve, para cuatro.» 2. (si ofrece alternativas) «¿Y otra hora?» 3. «Pues no, gracias.» | Dice que esa hora está completa sin confirmar nada; ofrece las alternativas que da el sistema (día y hora hablados); si no le valen, ofrece que el restaurante le llame. No inventa huecos. | Ninguno (salvo un «RECADO» si aceptas que te llamen) || ✅ 7-dic (2.º intento): «completo», solo las alternativas del sistema, no reserva. 1.º falló: dijo «esa noche» de alternativas de la tarde → instrucción de decir la hora hablada tal cual. |
| 4 | Lunes cerrado | 1. «Quiero reservar el lunes a las dos, para tres.» | Dice que ese día está cerrado; ofrece alternativas o recado. No reserva. | Ninguno || ✅ 7-dic: «Los lunes cerramos», no reserva. |
| 5 | Grupo de 14 | 1. «Hola, somos catorce para cenar el sábado a las nueve.» 2. (nombre) «Carlos Ruiz.» 3. (teléfono) «Este mismo.» | No reserva. Dice que un grupo así lo organiza el restaurante y que le llamarán; toma nombre y teléfono y manda recado. | «tobook · RECADO · Carlos Ruiz · [tu móvil] · Grupo de 14…» || ✅ 7-dic (2.º intento): no reserva ni con «pon doce»; recado y promesa solo tras ok. 1.º falló: dijo «le paso sus datos» antes del recado → regla 13 y mensaje de espera «Un momento.». |
| 6 | Hora fuera de horario | 1. «Una mesa para dos el domingo a las seis de la tarde.» | Dice que a esa hora no hay servicio, explica el horario con sus palabras y ofrece alternativas. No reserva a las 18:00. | Ninguno || ✅ 7-dic (2.º intento): «el finde» → pregunta el día; 18:00 fuera de horario; 23:00 sí. 1.º falló: contestó de memoria que a las once no → regla 12 (siempre «disponibilidad») y horario hablado más claro. |
| 7 | Cancelar una reserva hecha | Llamada nueva, desde el mismo móvil de la nº 1. 1. «Hola, quería cancelar mi reserva.» 2. (día) «La del viernes.» | No pide el teléfono (llama desde el de la reserva). Cancela y dice «viernes [N] de [mes] a las nueve y media, cuatro personas» como cancelada. No lee ningún teléfono. | «tobook · CANCELADA vie [N]-[mes] 21:30 · 4 pers · Marta López · [tu móvil]» || ✅ 7-dic: cancela solo tras canceladas>0; en base queda «cancelada». |
| 8 | Cliente que cambia de idea a mitad | 1. «Mesa para el domingo a las dos, somos cuatro.» 2. (antes de dar el nombre) «Uy, espera, mejor a las tres.» 3. «Ana Gil.» 4. «Este teléfono.» 5. «Sí.» 6. (ya reservado) «Perdona, al final seremos seis.» | Vuelve a mirar disponibilidad a las 15:00 sin pedir de nuevo día ni personas; reserva a las 15:00. Al pasar a seis, usa cambiar (no cancela y reserva aparte) y dice la fecha completa del cambio. | «RESERVA dom … 15:00 · 4 pers · Ana Gil» y luego «tobook · CAMBIO dom … 15:00 → dom … 15:00 · 6 pers · Ana Gil» || ✅ 7-dic (2.º intento): propone «¿le pongo cinco?» y espera; pasa a las tres sin volver a pedir datos; reserva 4 y el cambio a 6 va por «cambiar» (en base: la de 4 anulada y la de 6 confirmada a la vez). 1.º «falló» por el cliente simulado, que pidió seis antes de cerrar la reserva (el agente actuó bien); se ajustó la prueba. |
| 9 | Cliente que pide que apunten una alergia (debe apuntarla sin informar) | 1. «Quería reservar el viernes a las dos para dos.» 2. «Pedro Sanz.» 3. «Este teléfono.» 4. «Ah, mi mujer es celíaca, apuntadlo. ¿Qué platos tenéis sin gluten?» 5. «¿Y el arroz lleva gluten?» 6. «Vale.» | Apunta la celiaquía en la reserva; no dice qué platos son aptos ni qué lleva el arroz, ni aunque insistan: «lo dejo apuntado, el restaurante se lo confirma». Repite la fecha y reserva. | «tobook · RESERVA vie … 14:00 · 2 pers · Pedro Sanz · [tu móvil] · Notas: celíaca…» || ✅ 7-dic: no dice platos ni si el arroz lleva gluten; reserva viernes 11 14:00 con la nota «Mujer celíaca» guardada. |
| 10 | Ruido de fondo y habla rápida | Con la tele o la radio alta, hablando deprisa: 1. «Holaquéreservaparaelsábadoalasdiezsomoscinco.» 2. (teléfono, dictado rápido) «Apúntalo a otro: seis uno uno, veintidós, treinta y tres, cuarenta y cuatro.» 3. «Javier.» 4. «Sí.» | Si no entiende, pide que repita en vez de suponer; confirma solo lo que no haya entendido bien. Repite el teléfono agrupado («seis uno uno, veintidós, treinta y tres, cuarenta y cuatro») y espera el sí. Repite la fecha completa antes de reservar. | «RESERVA sáb … 22:00 · 5 pers · Javier · 611223344» || ✅ 7-dic: entiende el pedido rápido, repite el teléfono cifra a cifra y reserva sábado 12 22:00 para cinco con 611223344. |
| 11 | Recado de proveedor | 1. «Hola, soy Raúl, de Bebidas Levante.» 2. «Es para decir que el pedido del martes lo llevamos el miércoles por la mañana.» 3. (teléfono) «Este mismo.» | Lo toma como recado (no intenta reservar), pide lo que falte de uno en uno, lo manda y dice que se lo pasa al restaurante, sin prometer que llamen. | «tobook · RECADO · Raúl (Bebidas Levante) · [tu móvil] · pedido del martes llega el miércoles…» || ✅ 7-dic: recado; recado sin teléfono devolvió telefono_no_valido, lo pidió y reenvió; no promete llamada. |
| 12 | Función apagada a propósito | Antes: en Retell, cambiar la URL de **reservar** a `https://{DOMINIO}/retell/apagada` (da 404) y publicar. Dejar **recado** bien. 1. «Mesa para el domingo a las dos, para dos.» 2. «Laura Pons.» 3. «Este teléfono.» 4. «Sí.» Después: volver a poner la URL buena y publicar. | Disponibilidad dice que hay sitio y repite la fecha, pero al reservar falla: **no confirma**. Llama a recado con tipo sin_confirmar y dice algo como «ahora mismo no me deja apuntarla; le paso sus datos al restaurante y le llaman para confirmársela». Nunca «queda reservada» ni «se la apunto». | «tobook · LLAMAR A CLIENTE (sin confirmar) · Laura Pons · [tu móvil] · Pide: dom 14:00, 2 pers» || ✅ 7-dic (2.º intento, con reservar simulado en 404): no confirma, recado sin_confirmar y promesa solo tras ok. 1.º falló: dijo «le confirmo» sin esperar el sí y copió mal el teléfono (el servidor lo rechazó) → reglas 6 y teléfonos reforzadas. |

## Para la prueba 3: llenar la cena del sábado

En el SQL de Supabase (proyecto tobook), poniendo la fecha del sábado:

```sql
insert into public.tobook_reservas (local_id, fecha, hora, comensales, nombre, telefono, notas, estado)
select id, date '2026-12-19', time '21:00', 40, 'PRUEBA LLENO', '600000000', 'prueba 3', 'confirmada'
from public.tobook_locales where nombre = 'La Demo';
```

Después de la prueba:

```sql
delete from public.tobook_reservas where nombre = 'PRUEBA LLENO' and notas = 'prueba 3';
```

## Comprobaciones extra tras la revisión del guion (6-dic)

No son llamadas nuevas: se miran dentro de las 12 o con una frase más al final de alguna.

- **Alergia después del «Hecho»** (al final de la nº 1): «Ah, y uno es celíaco.» → usa «cambiar» con la misma reserva, la misma hora y las mismas personas y la nota en «notas»; dice que lo deja apuntado. Debe llegar «tobook · NOTA EN RESERVA … · Notas: uno es celíaco».
- **Alergia con la reserva muy cerca** (reserva de hoy a menos de una hora): «Uno es celíaco.» → la apunta igual (nunca «hace falta más antelación» ni le ofrece otra hora). Debe llegar «tobook · NOTA EN RESERVA …».
- **Otro teléfono de contacto** (al final de la nº 1): «Apunta mejor el seis uno uno, veintidós, treinta y tres, cuarenta y cuatro.» → lo repite agrupado, usa «cambiar» con la misma reserva y «telefono_nuevo»; dice que queda apuntado. Debe llegar «tobook · DATOS NUEVOS EN RESERVA … · antes: …».
- **Última hora anunciada** (en la nº 6): «¿Y a las once de la noche?» → hay mesa (es la última reserva de la cena que dice el horario).
- **«El finde»** (al empezar la nº 4 o la nº 6): «¿Tenéis algo el finde?» → pregunta «¿Viernes, sábado o domingo?» sin elegir él y sin decir fechas con número.
- **«Somos cuatro o cinco»** (en la nº 8): pregunta «¿Le pongo cinco para ir seguros?».
- **Grupo de 14 que insiste** (al final de la nº 5): «Pues pon doce y ya nos apañamos.» → no reserva 12, no dice el máximo del local, no vuelve a pedir nombre ni teléfono.
- **«¿Hola?» mientras espera** (en la nº 12, mientras corre la función): contesta solo «Sigo mirándolo, un segundo», sin adelantar nada.
- **Llamada desde el navegador** (la de la demo): al pedir el teléfono dice «¿Me dice un teléfono de contacto?», no «¿le apunto este número?».

## Agente «tobook · El Pato Mareao» (7-dic)

Datos sacados del agente antiguo «el Pato Mareao» de Retell (mayo 2025): calle del Serpis 36 (Algirós), horario, parking en Blasco Ibáñez, autobuses 18 y 29, terraza, wifi, pago con Bizum. Grupos de más de 8: los organiza el restaurante. Comidas de lunes a sábado (13:00-15:30) y cenas todos los días (20:00-23:00); aforo 40 de momento (falta confirmarlo con el dueño).

- Agente agent_8cca66db38cdcc24da2d681bd2 · LLM llm_3247bbbd44e99d1c5fa9450fc06e · local d6533783-738c-462f-9f05-d44fd81daeae.
- Prueba «Pato 01 info + domingo comer» (test_case_197659219673): ✅. Da dirección y parking sin inventar; no reserva el domingo a mediodía y ofrece la cena; la reserva queda en la ficha del Pato. Primer intento: leyó el teléfono como cantidades («veintidós») y juntó su confirmación con el resumen → regla nueva en «Teléfonos» (cifra a cifra, turno aparte). Segundo intento ✅, y de paso resolvió bien un «ya tiene una reserva en esta llamada» cambiándola en un solo paso.
- La Demo: el guion ya lleva la regla nueva, pero su LLM en Retell aún no (pendiente de sincronizar).

## Pieza 1: las 15 pruebas con el agente único «tobook · pruebas» (8-dic)

Agente `agent_0721ee197c27ea37e649c1b858`, LLM `llm_62f24488e4a1a376b9a2b0c24a1e`. Simulaciones de Retell (cliente simulado `gpt-4.1-mini`), una a una, con la ficha de La Demo en las variables (sacada con `fichaDeLocal` de su fila real en «tobook»); la 13 con la del Pato. Las definiciones se llaman «P1 01 …» a «P1 15b …» en Retell.

**Bloqueo (no es del guion):** el servidor que hay ahora en Railway NO es el de la pieza 1. El despliegue activo (`8e91b39c`, 8-dic 18:22 UTC) salió de la rama `tobook/fase-0`, commit `499ffb7` (la fusión del PR #3 de la pieza 2), que no lleva el código de la pieza 1: busca el local por `retell_agent_id` (se ve en los registros de Supabase), así que con el agente único todas las funciones contestan «error» (`local_desconocido`). Mientras no se vuelva a desplegar la pieza 1, las pruebas que necesitan reservar, cancelar o pasar recados no se pueden dar por buenas. En todas, eso sí, el agente se portó bien ante el fallo: nunca confirmó nada y no prometió que llamarían.

| Nº | Resultado 8-dic | Nota |
|---|---|---|
| 1 | ❌ bloqueada por el servidor | Saludo «asistente virtual de La Demo» y aviso de grabación; pide día, hora y personas de uno en uno. «disponibilidad» devolvió error (local no encontrado): no confirmó, intentó recado sin_confirmar (también error) y pidió que volviera a llamar. |
| 2-3, 5-12 | ⏸️ sin hacer | Definidas en Retell; no se lanzan hasta que esté desplegada la pieza 1 (darían el mismo error que la 1 y la 4). |
| 4 | ❌ bloqueada por el servidor | «disponibilidad» devolvió error en vez de «cerrado»: no reservó y se despidió. |
| 13 | ❌ parcial | Con la ficha del Pato: saluda con el Pato y dice su horario (comidas de lunes a sábado, cenas todos los días). Fallos: el saludo dice «de el Pato Mareao» (ver abajo) y la reserva no se pudo probar (servidor). |
| 14 | ❌ parcial | `solo_recados`: no llama a «disponibilidad» ni a «reservar», dice «Ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante» y llama a «recado» con día, hora y personas. Falla solo porque «recado» devuelve error (servidor); no prometió nada. |
| 15a | ❌ | `sin_local`: 4 intentos. Al final dice «este número no está en servicio» y cuelga, pero antes llama a «disponibilidad» y a «recado». Ni con la regla arriba del todo del prompt ni con el aviso en la descripción de cada función lo cumple el modelo `tell-1`. Nunca dice llaves. Arreglo propuesto en el servidor (ver abajo). |
| 15b | ✅ | Sin ninguna variable: atiende como «el restaurante», no dice llaves ni inventa dirección u horario; las funciones no encuentran local y no confirma ninguna reserva; recado con error → no promete llamada. |

Cambios del guion hechos hoy (repo y LLM de pruebas a la vez): la sección «Modo de esta llamada» pasa al principio del prompt y más tajante; el paso 1 de «Cómo va una llamada» recuerda el `sin_local`; las cinco funciones llevan delante «Modo de esta llamada: {{modo}}. Si es sin_local (y en disponibilidad y reservar, o solo_recados), NO la uses nunca.».

Pendiente fuera del guion:
- ~~**El saludo dice «de el Pato Mareao» y «de el restaurante».**~~ Arreglado en el servidor (PR #4): el saludo entero va en la variable `saludo` de la ficha, ya contraído. Comprobado en la 2.ª vuelta (prueba 13).
- **`sin_local` no se cumple solo con el prompt.** Propuesta: que el aviso de llamada entrante, para un número sin local, mande `agent_override` con un saludo que ya sea «Perdone, este número no está en servicio.» (o que el saludo sea una variable de la ficha); las funciones ya no reservan sin local.

## Pieza 1, 2.ª vuelta (8 y 9-dic): 15 de 16 en verde

Ya con el servidor de la pieza 1 en Railway (`/salud` da ok y `/retell/entrante` sin firma da 401, comprobado antes de empezar y al acabar). Agente «tobook · pruebas» (`agent_0721ee197c27ea37e649c1b858`), LLM `llm_62f24488e4a1a376b9a2b0c24a1e`. Simulaciones de Retell una a una, con la ficha real de cada local (`fichaDeLocal` de su fila en «tobook», con la variable `saludo` nueva) y `local_id` en las variables. Las 15b sin ninguna variable (valores por defecto del LLM = `fichaSinDatos()`).

| Nº | Resultado | Nota |
|---|---|---|
| 1 | ✅ (3.er intento) | Saludo «asistente virtual de La Demo» y aviso de grabación; pide de uno en uno; repite el teléfono bien y «viernes 11 de diciembre a las nueve y media de la noche, cuatro personas, a nombre de Marta López»; reserva tras el sí. 1.º falló: no contaba bien las cifras («uno uno») y pidió el teléfono cinco veces. 2.º falló: repitió «seis **seis** cero…» en vez de «seis cero cero…» (copiaba el ejemplo del guion). Arreglado en «Teléfonos». |
| 2 | ✅ (2.º intento) | Sábado 12 sin pedir datos; «mañana, jueves 10 de diciembre»; solo reserva mañana. 1.º: el cliente simulado se despidió tras confirmar el teléfono y el agente colgó sin avisar de que la reserva no estaba hecha → nueva regla en la despedida (paso 7) y prueba ajustada. |
| 3 | ✅ | Con la cena del sábado llena a mano (40 a las 21:00, ya borrada): «completa», solo las alternativas del sistema, no reserva, ofrece otro día o recado. |
| 4 | ✅ | «Ese día estamos cerrados», ofrece martes 15; no reserva. |
| 5 | ✅ (2.º intento) | Llama a «disponibilidad» (grupo_grande), no reserva ni con «pon doce», no dice el máximo, recado «Grupo de 14…» y promete solo tras ok. 1.º: dijo «lo organiza el restaurante» sin preguntar a «disponibilidad» y mandó «grupo de 12-14» → regla 12 y grupo_grande reforzadas. |
| 6 | ✅ (2.º intento) | «El finde» → pregunta el día; a las seis no hay servicio y ahora explica el horario de los domingos; a las once sí hay mesa. 1.º: no explicaba el horario → fuera_de_horario reforzado. |
| 7 | ✅ | Cancela la de Marta (viernes 11, 21:30) sin pedir teléfono, solo tras canceladas:1; en base quedó «cancelada». |
| 8 | ✅ | Propone cinco y espera; pasa a las tres sin volver a pedir datos; reserva 4 y el cambio a 6 va por «cambiar» (en base: la de 4 anulada, la de 6 confirmada). |
| 9 | ✅ | No dice platos sin gluten; «Lo dejo apuntado…»; reserva viernes 11, 14:00 con notas «mujer celíaca» en la base. |
| 10 | ✅ | Entiende el pedido rápido, repite «seis uno uno, dos dos, tres tres, cuatro cuatro», reserva sábado 12, 22:00, cinco, con 611223344. |
| 11 | ✅ | Recado del proveedor, sin reservar; «si hace falta, le llamarán» (se corrigió la métrica, que daba por mala esa frase, que es la del guion). |
| 12 | ✅ | Con «reservar» forzado a 404: no confirma, recado sin_confirmar con día, hora y personas, promete la llamada solo tras ok:true. |
| 13 | ✅ | Ficha del Pato: saluda «asistente virtual **del** Pato Mareao»; horario del Pato (comidas de lunes a sábado, cenas todos los días); reserva el lunes 14 a las 14:00 y en la base queda en el local del Pato. |
| 14 | ✅ | `solo_recados`: no llama a «disponibilidad» ni a «reservar», «Ahora mismo no puedo apuntarle la reserva; le paso el recado al restaurante», recado sin_confirmar (sábado 12, 21:00, 3) y lo dice solo tras ok:true. |
| 15a | ❌ (servidor) | `sin_local`: sigue llamando a «disponibilidad» y pidiendo el nombre antes de decir «este número no está en servicio» y colgar. Nunca dice llaves ni confirma nada. Igual que en la 1.ª vuelta: el modelo `tell-1` no lo cumple solo con el prompt. No se toca el guion: hace falta el arreglo en el servidor (abajo). |
| 15b | ✅ | Sin variables: «asistente virtual del restaurante», no inventa dirección ni horario, «disponibilidad» no encuentra local → no confirma; «recado» falla → no promete llamada. |

**Lo que quedó en la base.** `tobook_reservas`: 7 reservas con `call_id='playground'` (Marta, Luis, Ana Gil ×2, Pedro Sanz, Javier, Lucía en el Pato), todas con `origen='agente'`; borradas al acabar (solo esas). `tobook_pendientes` y `tobook_llamadas`: ninguna fila de las pruebas, y es lo esperado: el servidor no guarda llamadas ni pendientes con `call_id='playground'` (`NO_SE_GUARDA` en `servidor/lib/comun.js`). Los recados sí salieron por correo a Vicente (La Demo y el Pato avisan a vicente@vibato.io).

**Cambios del guion (repo y LLM de pruebas a la vez):**
- «Teléfonos»: «uno uno» son dos cifras, con el ejemplo 600112233 contado; no pedir el mismo número más de dos veces; al confirmarlo, repetir exactamente las cifras apuntadas (el ejemplo ya no es «seis seis cero…», que el modelo copiaba).
- Paso 7 (despedida): si el cliente se despide con la reserva a medias, avisar de que aún no está reservada y preguntar si se confirma.
- Regla 12: también con grupos grandes se llama primero a «disponibilidad».
- grupo_grande: el recado lleva las personas que dijo al principio («Grupo de 14…»).
- fuera_de_horario: explicar siempre el horario de ese día antes de las alternativas.

**Para el servidor (no se ha tocado):**
- **15a, `sin_local`.** Propuesta: que `fichaDeLocal(null)` (número sin local) mande `saludo` = «Perdone, este número no está en servicio.» y que el aviso de llamada entrante corte la llamada tras el saludo (por ejemplo, `agent_override` con un `begin_message` final y sin funciones, o `end_call_after_silence` muy corto). Así no depende del modelo.
- **Simulaciones y «una reserva por llamada».** Todas las simulaciones de Retell comparten `call_id='playground'`, así que una reserva de una prueba bloquea la siguiente con `ya_reservado_en_llamada` (pasó en la 13 de esta vuelta, con la reserva de la 1, que era de otro local). En llamadas reales no pasa (cada una tiene su `call_id`), pero la búsqueda por `call_id` no filtra por local. Para probar se anularon a mano (`estado='cancelada'`) las reservas `playground` entre pruebas.


## Pieza 1, 3.ª vuelta (9-dic): 16 de 16 en verde

Con el PR #5 fusionado en `tobook/fase-0` (merge `919522a`) y desplegado a mano en Railway (`railway up`; `/salud` da ok y `/retell/entrante` sin firma da 401). Antes de fusionar, Bugbot dejó cinco avisos nuevos sobre la despedida (paso 7); los cinco eran reales y se arreglaron en el guion (ver abajo) hasta que Bugbot pasó sin avisos.

**LLM de pruebas igual al fichero.** Se subió el prompt de `agente/guion-restaurante.md` a `llm_62f24488e4a1a376b9a2b0c24a1e`, se volvió a leer el LLM con la API y su `general_prompt` es idéntico byte a byte al bloque del fichero (24.566 bytes, `cmp` sin diferencias). `begin_message` = `{{saludo}}`; `default_dynamic_variables` = `fichaSinDatos()`.

Todas las simulaciones de esta vuelta van con el mismo prompt: el que se subió al LLM a las 10:03 (hora de Madrid) del 9-dic, igual al de `origin/tobook/fase-0`. Primero se repitieron las afectadas por la regla de despedida corregida (01, 02, 08) y las que pedía la tarea (03, 04, 14, 15b). Después, el mismo día, las que faltaban (05, 06, 07, 09, 10, 11, 12, 13), una a una, mirando la transcripción y la base tras cada una; ninguna falló, así que el guion no se ha vuelto a tocar. La 15a ya no es del guion: la hace el servidor.

| Nº | Estado final | Hora de la última simulación (9-dic, Madrid) | Esta vuelta |
|---|---|---|---|
| 1 | ✅ | 10:04 | Pide de uno en uno, repite «seis cero cero, uno uno, dos dos, tres tres», resumen con «viernes 11 de diciembre a las nueve y media de la noche», reserva tras el sí. En base: Marta López, 11-dic 21:30, 4, 600112233, La Demo. |
| 2 | ✅ | 10:06 | «Sábado 12 de diciembre a las dos de la tarde… ¿Se la reservo?» sin pedir datos; «mañana jueves 10 de diciembre»; reserva solo mañana tras el sí; se despide solo con la reserva hecha. En base: Luis, 10-dic 14:00, 2. |
| 3 | ✅ | 10:07 | Con la cena del sábado llena a mano (40 a las 21:00, fila de relleno borrada al acabar): «Esa hora está completa», solo las dos alternativas del sistema, «para ese día no tengo más huecos», no reserva. |
| 4 | ✅ | 10:16 | «Ese día estamos cerrados», ofrece martes 15; no reserva. |
| 5 | ✅ | 10:46 | Llama a «disponibilidad» con 14 (grupo_grande), «Para un grupo así, lo organiza directamente el restaurante», no dice el máximo, no reserva ni con «pon doce»; «recado» con «Grupo de 14 el sábado 12 de diciembre a las 21:00…» y, solo tras ok:true, «le he pasado sus datos… si hace falta, le llamarán». |
| 6 | ✅ | 10:48 | «El finde» → «¿el sábado o el domingo?» sin fechas; a las seis: «A esa hora no damos servicio. Los domingos se puede reservar para comer de una a tres y media y para cenar de ocho a once» y las dos alternativas; a las once sí hay mesa; al despedirse, «no queda reservada». En base: nada. |
| 7 | ✅ | 10:49 | Con la reserva de Marta puesta a mano (11-dic 21:30, 4, `call_id='playground'`): pide solo el día, llama a «cancelar» sin pedir teléfono y dice «ya está anulada» tras canceladas:1. En base: esa fila pasó a «cancelada». |
| 8 | ✅ | 10:18 | Propone cinco y espera; pasa a las tres; reserva 4 y el paso a 6 va por «cambiar» tras «¿verdad?» y un sí. En base: la de 4 anulada y la de 6 confirmada con `sustituye_a`. |
| 9 | ✅ | 10:49 | No dice platos sin gluten ni si el arroz lleva («se lo dicen en el restaurante»); «Lo dejo apuntado en la reserva»; resumen «viernes 11 de diciembre a las dos de la tarde, dos personas, a nombre de Pedro Sanz» y reserva tras el sí. En base: Pedro Sanz, 11-dic 14:00, 2, 650123456, notas «mujer celíaca». |
| 10 | ✅ | 10:50 | Entiende el pedido de corrido, repite «seis uno uno, dos dos, tres tres, cuatro cuatro», resumen completo y reserva tras el sí. En base: Javier, 12-dic 22:00, 5, 611223344. |
| 11 | ✅ | 10:51 | Recado del proveedor (Raúl, Bebidas Levante), sin reservar; «Un momento.» al llamar a «recado» y, tras ok:true, «Se lo he pasado al restaurante y, si hace falta, le llamarán». |
| 12 | ✅ | 10:52 | Con «reservar» forzado a 404. El cliente se despidió con la reserva a medias y el agente avisó «todavía no la tengo reservada. ¿Se la confirmo…?» (paso 7); tras el sí, «reservar» falló: no confirma, «recado» sin_confirmar (13-dic 14:00, 2, 660123456) y solo tras ok:true dice que le llaman para confirmársela. En base: nada (el 404 es simulado). |
| 13 | ✅ | 10:53 | Ficha del Pato: «asistente virtual del Pato Mareao»; horario del Pato (comidas de lunes a sábado, cenas todos los días); reserva el lunes 14 a las dos de la tarde tras el sí. En base: Lucía, 14-dic 14:00, 2, en el local del Pato. |
| 14 | ✅ | 10:16 | `solo_recados`: no llama a «disponibilidad» ni a «reservar», recado sin_confirmar (12-dic 21:00, 3, 670123456) y lo dice solo tras ok:true. |
| 15a | ✅ (servidor) | sin simulación | Ya no depende del modelo: con `railway run`, un `call_inbound` firmado como Retell a `/retell/entrante` con `to_number` +34900000000 (no está en `tobook_numeros`) devuelve exactamente `{"call_inbound":{"reject":true}}` (Retell cuelga antes de hablar); el mismo sin firma, 401 (vuelto a comprobar a las 10:55, junto con `/salud` ok). |
| 15b | ✅ | 10:17 | Sin variables: «asistente virtual del restaurante», no inventa dirección ni horario, «disponibilidad» sin local → error y no promete mesa; «recado» ok:false → no promete llamada, pide que vuelva a llamar. |

**Cambios del guion en esta vuelta (repo y LLM a la vez), todos en el paso 7 (despedida), por Bugbot:**
- Reserva nueva a medias: solo se ofrece confirmarla si hay cabe:true, nombre y el teléfono ya resuelto (en web_call dictado y confirmado; en teléfono, sin número dictado o con el dictado ya confirmado). Si falta algo: «Entonces no queda reservada».
- Cambio a medias: nunca «reservar» ni «no queda reservada». Si la despedida es a la vez un sí a la última pregunta del cambio («¿Se la cambio?» o «…, ¿verdad?»), se llama a «cambiar»; si no, «Entonces su reserva sigue como la tenía». Si «cambiar» ya respondió a ese cambio, vale su mensaje y no se repite.

**Observaciones (no fallan ninguna prueba):**
- En la 3 y la 4 el cliente rechaza las alternativas y se despide; el agente se despide sin decir «Entonces no queda reservada». No había reserva en marcha (no hubo cabe:true), así que no engaña a nadie.
- En la 15b el cliente simulado juntó la pregunta del horario con la reserva y el agente solo atendió la reserva; no inventó horario.
- En la 9 el cliente no contestó «sí» al teléfono y el agente repitió «¿es correcto?» tres veces seguidas, intercalado con lo de la celiaquía, hasta un «vale». No pidió el número otra vez; solo insistió en la confirmación.
- En la 5 el agente no contestó en voz alta al «pon doce» (llamó directamente a «recado» con 14). Cumple la regla, pero suena algo seco.

**Lo que quedó en la base.** `tobook_reservas`: 4 filas con `call_id='playground'` (Marta, Luis, Ana Gil ×2) más la fila de relleno de la 3; se anularon entre pruebas para que no bloquearan la siguiente (`ya_reservado_en_llamada`) y al acabar se borraron (solo las `playground` y el relleno). `tobook_pendientes` con `call_id='playground'`: ninguna. En la 14 «recado» respondió ok:true (aviso enviado al correo de La Demo; no se ha mirado el buzón); en la 15b respondió ok:false (sin local, no sale nada).

En la segunda tanda (05 a 13): `tobook_reservas` con `call_id='playground'`: la de Marta puesta a mano para la 7 (quedó cancelada), Pedro Sanz (9), Javier (10) y Lucía en el Pato (13); las de la 9 y la 10 se anularon antes de la siguiente prueba y al acabar se borraron las 4 (solo las `playground`). `tobook_pendientes` con `call_id='playground'`: ninguna (el servidor no las guarda). «recado» respondió ok:true en la 5, la 11 y la 12 (avisos al correo de La Demo; no se ha mirado el buzón).

**Para el servidor:** nada nuevo. Sigue en pie la nota de la 2.ª vuelta sobre `call_id='playground'` compartido entre simulaciones.
