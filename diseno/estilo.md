# Estilo de toBook

**Fecha:** 7 de diciembre de 2026
**Para quién:** para Vicente, que decide si le gusta, y para quien construya las pantallas.
**Qué es:** cómo se ve toBook por dentro (panel del restaurante y alta) y en la web. Letra, colores, espacios y las piezas que se repiten. Cada decisión lleva su porqué en una línea y la app de la que sale. Las referencias completas están en `diseno/referencias.md`.

**Regla:** de las referencias se toma la estructura (dónde va cada cosa, tamaños, orden), nunca la marca: ni logos, ni colores, ni textos.

**Lo que se busca:** que suene a Apple. Mucho blanco, letra grande y limpia, pocos colores, nada de adornos y una sola cosa importante por pantalla.

**Dónde vive:** las variables y las piezas están en `diseno/maquetas/estilo.css`. Ese fichero manda. La app (`src/`) no lo usa todavía.

> **Ronda 2 (8 de diciembre de 2026), por petición de Vicente:** «que no suene a IA, la letra más pequeña, no me gustan los bordes redondeados ni las tarjetas». Cambios aplicados (las tablas de abajo cuentan la ronda 1; donde choquen, manda esto y `estilo.css`):
> - **Letra más pequeña:** título de pantalla 26/32, texto 15/20, secundario 13/18, dato pequeño 12/16. Los títulos de sección pasan a etiqueta gris en mayúsculas de 12 px; los turnos («Comida», «Cena») van a 15 px seminegrita.
> - **Sin tarjetas:** fondo blanco liso. Las listas van de borde a borde, separadas por rayas finas, como Ajustes o Mail del iPhone. Nada de bloques blancos sobre fondo gris.
> - **Esquinas cortas:** botones y selectores con radio de 6 a 8 px; sin cápsulas. La etiqueta de estado ya no lleva fondo de color: icono y palabra en su color.
> - **Barra de pestañas:** fija abajo, de borde a borde, con una raya fina encima (como la de iOS), no flotando.
> - **Botón «+»:** suelto, sin círculo, como en Calendario.
> - **Aviso de aforo:** sin caja; una raya ámbar a la izquierda.

---

## Tipografía

La letra es la del propio teléfono: San Francisco en iPhone y Mac, Inter o la del sistema en el resto. No se descarga ninguna fuente.

| Uso | Tamaño / alto de línea | Peso | Porqué (referencia) |
|---|---|---|---|
| Título de pantalla («Hoy», «Pendientes») | 34 / 41, tracking −0,4 px | 700 | Título grande a la izquierda, sin barra encima, como el «Hoy» de [Apple Store](https://mobbin.com/screens/f793066c-c8d8-487c-b3ed-4ed2977f3522?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp). |
| Título de sección («Lo próximo de hoy») | 20 / 25 | 600 | Cada bloque con su título corto, como las tarjetas de [Whatnot (Seller Hub)](https://mobbin.com/screens/3d9cd38b-74bd-4443-aba7-471f838e791b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp). |
| Texto | 17 / 22 | 400 | El tamaño de lectura del iPhone; en las filas de [ClassPass](https://mobbin.com/screens/3aa7e761-4210-45bb-991c-9c899877e8ac?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) el nombre se lee de un vistazo. |
| Texto secundario | 15 / 20 | 400 | La segunda línea gris («4 personas · Terraza»), como en [Lyft](https://mobbin.com/screens/70a9c4d6-8e37-4b3f-833d-5cda1105c610?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp). |
| Dato pequeño (etiquetas, origen, palabra de pestaña) | 13 / 18 | 400–600 | Es el mínimo: nada baja de 13, aunque iOS use 10–11 en las pestañas, porque en sala se mira de pie y con prisa. |
| Titular de la web | clamp(40 px, 7 vw, 64 px) / 1,05 | 700 | Titular enorme y mucho blanco, como la portada móvil de [Lightyear](https://mobbin.com/screens/45bbe6d2-3b83-489e-b138-f7e03760aeb4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp). |

- Todas las cifras (horas, personas, tiempos del audio) llevan números de ancho fijo, para que las horas queden en columna: así se alinean como en la lista de [ClassPass](https://mobbin.com/screens/3aa7e761-4210-45bb-991c-9c899877e8ac?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Los títulos de sección van en minúscula normal, no en MAYÚSCULAS espaciadas (de [stoic.](https://mobbin.com/screens/0f076ddc-c564-4e6b-a7f3-e5b9dec432e1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) se toma el gris sobrio de los grupos, no sus mayúsculas).

## Color

Solo hay versión clara. El teléfono en modo oscuro no la oscurece.

Casi todo es negro y gris sobre blanco. El azul sale solo en la acción principal de cada pantalla y en la pestaña activa. El color de estado sale solo en las etiquetas de estado. Porqué: un solo color de acento y el rojo solo para lo que sale mal, como [Apple Wallet](https://mobbin.com/screens/d569ad59-a653-4c96-9a20-4b60650c8d6e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) y [Linear Mobile](https://mobbin.com/screens/f8a9de1f-ef1c-45e6-8db3-9239bdd5c690?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

El contraste se ha medido con la fórmula de las normas de accesibilidad (WCAG). Para texto normal hace falta 4,5:1 o más. Todas las parejas pasan; no ha hecho falta oscurecer ningún color.

| Nombre | Valor | Para qué | Contraste medido |
|---|---|---|---|
| Fondo | `#F2F2F7` | Fondo gris de todas las pantallas, detrás de los grupos blancos | — |
| Superficie | `#FFFFFF` | Grupos, tarjetas, hojas, barra de pestañas | — |
| Texto | `#111113` | Todo el texto principal | 16,90:1 sobre fondo · 18,86:1 sobre superficie |
| Texto secundario | `#636366` | Segunda línea, notas, horas de aviso, «No se presentó» | 5,37:1 sobre fondo · 5,99:1 sobre superficie |
| Línea | `#E5E5EA` | Separadores finos entre filas (0,5–1 px) | 1,26:1 (decorativa, no es texto) |
| Borde de botón secundario | `#D1D1D6` | Contorno del botón secundario | 1,52:1 (decorativo: el botón se reconoce por su texto negro) |
| Marca (azul toBook) | `#1F5BD8` | Botón principal y pestaña activa; botón de texto | Blanco encima 5,92:1 · azul sobre superficie 5,92:1 · sobre fondo 5,31:1 |
| Marca suave | `#EAF0FD` | Fondo de la pestaña activa | Azul encima 5,18:1 |
| Confirmada | `#1B7A3A` sobre `#E6F4EA` | Etiqueta «Confirmada» (icono check) | 4,75:1 sobre su fondo · 5,40:1 sobre blanco |
| Sin confirmar | `#8A5300` sobre `#FDF1DC` | Etiqueta «Sin confirmar» (icono reloj) | 5,66:1 sobre su fondo · 6,33:1 sobre blanco |
| Cancelada | `#B42318` sobre `#FCE9E7` | Etiqueta «Cancelada» (icono aspa) y nombre tachado | 5,62:1 sobre su fondo · 6,57:1 sobre blanco |
| No se presentó | `#636366` sobre `#F2F2F7` | Etiqueta «No se presentó» (icono persona tachada) | 5,37:1 |

- El azul `#1F5BD8` sale del azul de la web actual de toBook (`#4284FB`) oscurecido. Con el original, el texto blanco encima solo llega a 3,54:1 y no pasa; con el oscurecido llega a 5,92:1.
- El estado nunca va solo con color: siempre icono que cambia de forma + palabra, y lo cancelado se tacha. Porqué: se entiende sin color, al sol o con daltonismo, como [Linear Mobile](https://mobbin.com/screens/f8a9de1f-ef1c-45e6-8db3-9239bdd5c690?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) y [Apple Wallet](https://mobbin.com/screens/d569ad59-a653-4c96-9a20-4b60650c8d6e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- El origen de la reserva («Agente» con icono de onda, «Personal» con icono de persona) va en gris secundario y sin color, porque no es un estado.
- Prohibido: degradados, palabras del titular en color, barras de acento en tarjetas, emojis como iconos.

## Espacios, radios y sombras

**Espacios:** 4, 8, 12, 16, 20, 24, 32 y 48 px. No se usa ningún otro.
- Márgenes laterales de pantalla: 16 px en la app y 20 px en la web en móvil. Porqué: grupos blancos con margen a los lados sobre fondo gris, como [Apple Wallet](https://mobbin.com/screens/a9ca2c38-278c-4ca2-b670-5982ccc1ef7a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Filas altas y con aire (mínimo 44 px de zona de toque), como [ClassPass](https://mobbin.com/screens/3aa7e761-4210-45bb-991c-9c899877e8ac?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

**Radios:**
- 10 px: campos de formulario. 6 px: etiquetas pequeñas de estado.
- 14 px: tarjetas y grupos, como [Whatnot (Seller Hub)](https://mobbin.com/screens/3d9cd38b-74bd-4443-aba7-471f838e791b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- 22 px: hojas que suben desde abajo, como la de [Resy](https://mobbin.com/screens/dc145896-87af-489f-8b4d-281a40fe3975?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Píldora completa: botones y pestañas.

**Sombras:** casi ninguna. Los grupos y tarjetas van sin sombra, separados solo por el fondo gris ([Apple Wallet](https://mobbin.com/screens/a9ca2c38-278c-4ca2-b670-5982ccc1ef7a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Solo la barra de pestañas flotante y la hoja llevan una sombra muy suave (`0 8px 24px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.06)`), como la barra de [Linear Mobile](https://mobbin.com/screens/da5b1f34-e51d-45c9-90aa-ba08e5684afa?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

**Ancho:** se diseña para un móvil de 390 px. En el ordenador, el panel y el alta se quedan en una columna centrada de 460 px sobre el fondo gris, como una app abierta en la pantalla. La web sí se ensancha, hasta unos 1120 px.

## Piezas

### Botón principal y secundario
- **Principal:** píldora azul toBook, texto blanco 17 px en semi negrita, 50 px de alto. Uno solo por pantalla («Guardar reserva», «Llamar y probar»). Porqué: un único botón fuerte por pantalla, como [Airbnb](https://mobbin.com/flows/ac0a721e-274d-4b18-97eb-403b4c59b394?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) y [Beside](https://mobbin.com/sites/sections/03f765e3-3432-4ac7-ab08-a240654f65db?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- **Secundario:** píldora blanca con borde fino gris y texto negro («Revisar», «Atrás»). Porqué: los demás botones llevan solo un borde fino, para que el principal destaque solo, como en [Monzo](https://mobbin.com/screens/1c92a28d-dd97-441d-8402-1d86460ed5a5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- **De texto:** palabra en azul sin fondo («Editar», «Deshacer»). Porqué: acciones pequeñas que no compiten, como el «Editar» de la nota en [Shopify](https://mobbin.com/screens/c949bb81-635c-49d8-a4f1-5cdda8b069c6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

### Fila de reserva
- A la izquierda, la hora en una columna fija de 56 px (17 px, semi negrita, cifras alineadas). A la derecha, el nombre en 17 px semi negrita (hasta 2 líneas y luego «…»), debajo «4 personas · Terraza» en gris, y la nota en 15 px gris hasta 2 líneas. Al extremo derecho, la etiqueta de estado; el origen («Agente» / «Personal») va pequeño, con icono y palabra, en gris.
- Si no cabe a 360 px, el origen y la etiqueta bajan a la última línea (origen a la izquierda, etiqueta a la derecha: `.row-foot`), para que el nombre y la nota usen todo el ancho. Así van Hoy y Llamada.
- Las filas van dentro de un grupo blanco y la línea que las separa empieza después de la columna de la hora. Al filtrar, la primera fila visible no lleva raya.
- Porqué: hora fija a la izquierda y nombre con detalle debajo, como [ClassPass](https://mobbin.com/screens/3aa7e761-4210-45bb-991c-9c899877e8ac?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); filas sencillas con línea fina y sin recuadros, como [Apple Store](https://mobbin.com/screens/f793066c-c8d8-487c-b3ed-4ed2977f3522?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); estado pequeño a la derecha, como [Luma](https://mobbin.com/screens/714cff52-5dbc-4a9b-82da-fb910da4e4dc?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Ejemplo largo que tiene que caber: «María del Carmen Fernández-Villaverde», con una nota de tres líneas que se corta en la segunda.

### Etiqueta de estado
- Pastilla pequeña (13 px, radio 6) de color pálido con icono de trazo fino y palabra: Confirmada (check), Sin confirmar (reloj), Cancelada (aspa, y el nombre de la fila tachado), No se presentó (persona tachada, en gris).
- Porqué: icono cuya forma cambia con el estado, como [Linear Mobile](https://mobbin.com/screens/f8a9de1f-ef1c-45e6-8db3-9239bdd5c690?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); icono más palabra, como [GetYourGuide](https://mobbin.com/screens/78a66999-d6c2-4d4c-92ae-d7d39f433ae3?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); lo anulado tachado, como [Apple Wallet](https://mobbin.com/screens/d569ad59-a653-4c96-9a20-4b60650c8d6e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

### Tarjeta de pendiente
- Fila dentro de un grupo blanco de radio 14 (todos los pendientes en el mismo grupo, para que «Lo próximo» quepa en la primera pantalla). A la izquierda, un icono redondo según el tipo (llamada, reserva, cambio). En el centro, el título en negro y debajo, en una línea gris, la hora y el motivo. A la derecha, un botón píldora «Hecho» de 44 px siempre visible. «Llamar» y el detalle salen al tocar la fila. Al marcarlo, sale abajo «Hecho · Deshacer» unos segundos.
- Porqué: icono por tipo, título negro, motivo gris y hora al final, como [Linear Mobile](https://mobbin.com/screens/0248e978-f201-4ecc-b2aa-19ff8c38e2e5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); el botón «Hecho» visible porque en sala no siempre saben deslizar, como [Slack](https://mobbin.com/screens/f11e63f9-f7a3-4a8c-a69e-ded25968fc95?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); deshacer igual de fácil que hacer, como [Linear Mobile](https://mobbin.com/screens/3d9ccfd8-2425-49e9-a00b-27189140d3a3?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Sin nada pendiente: «Nada pendiente. Todo al día.» con un icono fino.

### Campo de formulario
- Es una fila de lista agrupada: la etiqueta a la izquierda («Personas», «Hora») y el valor a la derecha en gris; o un campo de texto de 17 px y 44 px de alto como mínimo. Las filas de una línea miden 44 px justos (sin relleno arriba ni abajo, como en iOS); solo la fila apilada (etiqueta encima, como «Nota») lleva 12 px arriba y abajo. Los datos van en grupos blancos (día, hora y personas en uno; nombre y teléfono en otro).
- Porqué: nombre a la izquierda y valor a la derecha, como [Resy](https://mobbin.com/screens/dc145896-87af-489f-8b4d-281a40fe3975?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); datos agrupados en tarjetas, como [Google Health (Fitbit)](https://mobbin.com/screens/38f30c53-d4f4-4541-8202-ec2d25943fe2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); grupos con explicación pequeña debajo, como [Apple Wallet](https://mobbin.com/screens/a9ca2c38-278c-4ca2-b670-5982ccc1ef7a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
- Ejemplo de teléfono: 600 000 012.

### Barra de pestañas inferior
- Cápsula blanca flotante a 12 px de los bordes, con sombra suave, 4 px de relleno y sin hueco entre pestañas (así «Llamadas» no roza su cápsula). Cinco pestañas, cada una con icono de 24 px y palabra de 13 px (no 11: es el mínimo de este estilo). La activa va en azul sobre fondo azul suave, así que no depende solo del color.
- Porqué: cápsula blanca flotante con icono y palabra, y la activa con fondo propio, como [Quo](https://mobbin.com/screens/339f3f52-b26d-493c-9f4d-68ea03944e0f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); sombra muy suave, como [Linear Mobile](https://mobbin.com/screens/da5b1f34-e51d-45c9-90aa-ba08e5684afa?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); siempre con palabra, porque para un restaurante los iconos solos no bastan.

### Cabecera con cambio de local
- Arriba a la izquierda, el nombre del local («Casa Lola») en 15 px semi negrita con una flechita hacia abajo: al tocarlo sube una hoja con los locales y el activo marcado con un visto. A la derecha, el día. Debajo, el título grande y, a su derecha, el botón redondo azul «+» de 44 px para añadir (como en Calendario y Recordatorios de Apple): arriba no tapa nada, y flotando abajo pisaba filtros y tarjetas.
- Porqué: nombre del negocio con flechita que abre el cambio, sin gastar una pestaña, como [Mercury](https://mobbin.com/screens/ebc012c3-f9d6-4e09-b84c-013ba91da31b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); lista de locales en hoja con visto, como [Avec](https://mobbin.com/screens/90181d11-fcb8-4c3e-86ee-166a349361c9?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

### Reproductor de audio
- Todo en una fila: botón redondo de play de 44 px, la onda en barras finas grises, el tiempo «0:42 / 1:32» con cifras alineadas y la velocidad «1×» (toca y pasa a 1,5× y 2×). En negro y gris, sin color.
- Porqué: play, onda, tiempo y velocidad en una fila, como [Slack](https://mobbin.com/screens/68beb003-7824-4bf9-aa4f-ec3de8d0ee7e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); barras muy finas y tiempo «actual / total», como [Once](https://mobbin.com/screens/9585a256-c45c-4689-9271-28ff1d60d360?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); en negro y gris sobre blanco se ve de lujo, como [Hinge](https://mobbin.com/screens/cd311622-847b-44b5-9558-3a24e8213d95?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

### Hoja que sube
- Panel blanco con radio 22 arriba, una rayita para arrastrar y el botón principal fijo abajo. Para añadir una reserva y para avisos graves.
- Porqué: el formulario cabe en media pantalla en una hoja, como [Resy](https://mobbin.com/screens/dc145896-87af-489f-8b4d-281a40fe3975?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp); el aviso de choque encima del botón, sin bloquear, como [Brick](https://mobbin.com/screens/04956d6d-fdf7-4fd3-95fb-d6cf8c9f8ae5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

## Tono de los textos

Frases cortas, de tú al personal del restaurante, verbos claros, sin tecnicismos y sin signos de exclamación. En la web, al dueño también de tú. Al cliente del restaurante, de usted (solo sale en citas de la conversación).

**Bien:**
- «Lucía ha reservado para 4 a las 21:00»
- «Este turno queda en 44 de 40. ¿Lo guardas igualmente?»
- «Nada pendiente. Todo al día.»

**Mal:**
- «¡Reserva creada con éxito!» (exclamación y relleno)
- «Error 409: capacity exceeded» (técnico y en inglés)
- «El sistema ha procedido a registrar la incidencia» (frase larga que no dice nada)

## Dónde las referencias dicen otra cosa (se aplica lo decidido)

- Las referencias proponían el botón principal en **negro** ([Airbnb](https://mobbin.com/flows/ac0a721e-274d-4b18-97eb-403b4c59b394?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [Beside](https://mobbin.com/sites/sections/03f765e3-3432-4ac7-ab08-a240654f65db?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Va en azul toBook, para que la marca se reconozca; el resto de la pantalla sigue en negro y gris.
- La pestaña activa en [Quo](https://mobbin.com/screens/339f3f52-b26d-493c-9f4d-68ea03944e0f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) lleva fondo gris; aquí lleva fondo azul suave. La idea es la misma: no depende solo del color.
- Las referencias hablaban de 3 o 4 pestañas; aquí son 5. Con 5 y palabra de 13 px caben justas en 390 px: las palabras tienen que ser cortas (una sola palabra cada una).
- [stoic.](https://mobbin.com/screens/0f076ddc-c564-4e6b-a7f3-e5b9dec432e1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) pone los títulos de grupo en mayúsculas pequeñas; aquí no, porque están prohibidas las mayúsculas espaciadas.

---

**Aprobación: aprobado por Vicente el 8 de diciembre de 2026**, con la versión de la ronda 2 (letra más pequeña, sin tarjetas, esquinas cortas; ver el apunte del principio). El botón principal sigue en azul.

**Web aprobada por Vicente el 9 de diciembre de 2026**: la portada rehecha sobre webs reales de Mobbin (ver «Ronda 2 de la web» en `referencias.md`). Ha confirmado que son ciertas dos frases: «Pagas por local, cojas diez llamadas o cien» (precio fijo, sin límite de llamadas) y «Contestas doce preguntas» (el alta tiene 12 pasos). Antes de publicarla hay que cambiar las dos fotos de prueba de Wikimedia por fotos propias.
