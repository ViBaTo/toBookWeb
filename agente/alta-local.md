# Alta de un local nuevo

Para Vicente. Meta: **menos de 3 horas por local**, de la llamada con el dueño al agente activado.

Antes de empezar, **para un local de pago**: contrato de servicio y de tratamiento de datos firmados (tarea 10). Sin eso no se activa. Para una demo no hace falta.

---

## Las 10 preguntas al dueño (llamada de 30-45 minutos)

Apunta las respuestas tal cual; luego se pasan a la ficha.

1. **Horario por turno.** «¿Qué días abrís? En cada turno, comidas y cenas, ¿a qué hora es la primera reserva y a qué hora la última?» Apunta la hora de la **última reserva** que admitís, no la de cierre de cocina. Si un turno pasa de medianoche, se corta a las 23:59.
   **Ojo al pasarlo a la ficha:** en `hasta` NO va la última reserva, sino la primera hora que ya NO se admite. El sistema admite cualquier hora desde `desde` hasta justo antes de `hasta`, y ofrece huecos cada media hora. Regla: `hasta` = última reserva **+ 30 minutos**. Ejemplo: «la última a las 15:30» → `"hasta":"16:00"`; «la última a las 23:00» → `"hasta":"23:30"`. Si pones `"hasta":"15:30"`, el agente dirá que a las 15:30 no hay servicio. Turno que llega a medianoche (última a las 23:30 o más tarde): `"hasta":"23:59"`.
2. **Mesas por turno para el teléfono.** «¿Cuántas personas, como mucho, queréis que el agente meta en cada turno?» Si usan programa de reservas, es el cupo que guardan solo para el teléfono.
3. **Grupo máximo.** «¿Hasta cuántas personas puede reservar el agente solo? A partir de ahí os pasa los datos y llamáis vosotros.»
4. **Días cerrados.** Descanso semanal y fechas sueltas que ya sepan (vacaciones, festivos, eventos).
5. **Antelación mínima.** «¿Con cuánto tiempo, como mínimo, se puede reservar? Por ejemplo, una hora antes.»
6. **Terraza.** ¿Tienen? ¿Se puede pedir? (El agente la apunta como preferencia, nunca la garantiza.) Aprovecha para tronas, aparcamiento, accesibilidad, perros.
7. **Alérgenos.** Explicar: el agente **no informa** de alérgenos ni de la carta; si el cliente tiene una alergia, la apunta en la reserva y el restaurante la confirma. Preguntar si les parece bien y quién lo mira en el local.
8. **Móvil y correo de aviso.** «¿A qué móvil y a qué correo os llegan las reservas?» Que el móvil tenga ese correo configurado con notificaciones.
9. **Programa de reservas.** «¿Dónde apuntáis hoy las reservas? Libreta, CoverManager, TheFork, Zenchef, otro.» Apuntar también en la hoja de seguimiento.
10. **Teléfono y operador para el desvío.** «¿Qué número coge el cliente? ¿Es fijo, móvil o centralita? ¿Qué operador?» Y quién lo puede tocar.

Además, de paso: la **dirección** como quieren que se diga y cómo se pronuncia el **nombre** del local.

---

## Pasos del alta, en orden

| Paso | Qué | Tiempo |
|---|---|---|
| 1 | Llamada con el dueño (las 10 preguntas) | 45 min |
| 2 | Ficha en la base | 15 min |
| 3 | Respaldo en Railway | 5 min |
| 4 | Agente en Retell | 30 min |
| 5 | Número y desvío | 20 min (más la espera del número) |
| 6 | 3 llamadas de prueba | 20 min |
| 7 | Enseñárselo al dueño y activar | 20 min |
| | **Total** | **~2 h 35 min** |

### 1. Llamada con el dueño
Las 10 preguntas de arriba.

### 2. Ficha en la base (Supabase, proyecto tobook)
En el editor SQL, cambiando los datos. Turnos: `dias` del 1 (lunes) al 7 (domingo); `aforo` = personas por turno.

```sql
insert into public.tobook_locales
  (nombre, telefono_aviso, email_aviso, turnos, dias_cerrados, grupo_max,
   antelacion_min_minutos, direccion, horario_hablado, extras, activo)
values (
  'Casa Pepe',
  '+34600112233',                      -- móvil del aviso
  'reservas@casapepe.es',              -- correo del aviso (el SUYO)
  '[{"dias":[2,3,4,5,6,7],"desde":"13:00","hasta":"16:00","aforo":40},
    {"dias":[5,6],"desde":"20:00","hasta":"23:30","aforo":40}]'::jsonb,
  array['2026-12-25','2027-01-01']::date[],
  10,
  60,
  'Calle Colón 12, Valencia',
  'De martes a domingo, para comer se reserva de una a tres y media; viernes y sábado, para cenar, de ocho a once. Los lunes cerramos.',
  'Tenemos terraza, pero no se puede garantizar mesa fuera. Hay tronas.',
  false                                 -- se activa en el paso 7
)
returning id;
```

- `horario_hablado`: lo que el agente dice del horario. Que diga las horas a las que **se puede reservar** (de la primera a la última reserva), no las de cierre: si dice «cenas hasta las once y media» y `hasta` es 23:30, el cliente pedirá las 23:30 y el agente le dirá que no. En el ejemplo, comidas 13:00-16:00 → «de una a tres y media».
- `extras`: solo lo que el agente puede decir. **Nunca** precios, platos ni alérgenos.
- Apunta el `id` que devuelve.

### 3. Respaldo en Railway
En Railway → servicio → Variables → `LOCALES_RESPALDO`: añadir la entrada del local (se completa en el paso 4 con su `agent_id`), con el mismo móvil y correo que en la ficha. Sirve para que el aviso «sin confirmar» llegue aunque la base no conteste. No quitar la entrada `"*"` (guardia).

### 4. Agente en Retell (cuenta de **Vibato**, nunca la de kliniKOS)
1. Copiar el agente «tobook · La Demo» (y su Retell LLM) con el nombre «tobook · {nombre del local}».
2. En el prompt y en el saludo, sustituir `{nombre_local}`, `{direccion}`, `{horario_hablado}` y `{extras}` por lo de la ficha (texto en `agente/guion-restaurante.md`). Después, buscar `{` en el prompt y en el saludo: solo pueden quedar las variables de Retell de **dos** llaves (`{{current_time_Europe/Madrid}}`, `{{current_calendar_Europe/Madrid}}`, `{{call_type}}`).
3. Comprobar en las 5 funciones: URL con el dominio de Railway, **«Payload: args only» apagado**, timeout como en la tabla del guion (disponibilidad 12 s, recado 15 s, el resto 20 s).
4. Palabras reforzadas (`boosted_keywords`): el nombre del local.
5. Publicar el agente y copiar su `agent_id`. Guardarlo en la ficha y en `LOCALES_RESPALDO`:

```sql
update public.tobook_locales
set retell_agent_id = 'agent_xxxxxxxx'
where id = '<id del paso 2>';
```

### 5. Número y desvío condicional
1. **Número del agente.** Twilio: los +34 no se compran, se piden por el formulario «Exclusive Numbers» y tardan; pedirlo en cuanto el dueño diga que sí. Cuando llegue, va al trunk «tobook» y **Vicente lo conecta en Retell** al agente del local. Guardarlo:
   ```sql
   update public.tobook_locales set numero_agente = '+34960XXXXXX' where id = '<id>';
   ```
2. **Desvío condicional** (solo si no contestan o comunica; nunca desvío total). En el teléfono del local:
   - **Móvil** (la mayoría de operadores, códigos GSM estándar):
     - si no contesta: `**61*+34960XXXXXX**20#` y llamar (20 = segundos de tono antes de pasar);
     - si comunica: `**67*+34960XXXXXX#`;
     - si está apagado o sin cobertura: `**62*+34960XXXXXX#`.
     - Para **quitarlo todo**: `##004#`.
   - **Fijo o centralita**: cada operador lo hace distinto. Llamar con el dueño a su operador o mirar el manual de la centralita. No dar códigos de memoria.
   - Preguntar al operador si la llamada desviada tiene coste con su tarifa.
3. Dejarle al dueño escrito **cómo quitar el desvío él solo**. Es su botón de parada.

### 6. Tres llamadas de prueba (desde un móvil, no desde el navegador)
Con el local todavía sin activar no reserva: activarlo un momento (`activo = true`) solo para las pruebas, o hacerlas en el paso 7 con el dueño delante. Avisar antes al dueño de que le van a llegar avisos de prueba.

1. **Reserva normal** en un turno abierto → el agente repite la fecha completa → aviso «RESERVA» al móvil y al correo **del local**.
2. **Cancelar** esa reserva desde el mismo móvil → aviso «CANCELADA».
3. **Grupo más grande que el máximo** → no reserva; aviso «RECADO» con nombre y teléfono.

**Si no llega ningún aviso** (ni el de la reserva ni el del recado), lo primero es la firma: `RETELL_API_KEY` en Railway tiene que ser la clave con distintivo «webhook» del **mismo** espacio de Retell donde vive el agente. Si no, todas las funciones dan 401 (también recado), el agente dice «el restaurante le llamará» y no le llega nada. **No se activa el desvío hasta ver llegar el aviso de prueba.**

Si algo falla, corregir y repetir esa llamada. Después, cancelar las reservas de prueba que queden para que no ocupen sitio.

### 7. Enseñar y activar
1. El dueño (o el encargado) hace una llamada él mismo y ve llegar el aviso.
2. Activar:
   ```sql
   update public.tobook_locales set activo = true where id = '<id>';
   ```
3. El dueño pone el desvío condicional (paso 5).
4. Una última llamada al número **del local** sin cogerla: tiene que acabar en el agente.
5. Apuntar en la hoja de seguimiento: fecha de activación, programa de reservas, operador.

---

## Cambios después del alta
- Horario, aforo, días cerrados o grupo máximo: `update` de la ficha. Si cambia el horario, cambiar también `horario_hablado` **y** el texto del prompt en Retell.
- Pausar el agente sin tocar Retell: `activo = false` (el agente no reservará; cada pedido llega como «sin confirmar» al móvil y correo del local en `LOCALES_RESPALDO`, o a la guardia si no está). Lo más rápido para el dueño: quitar el desvío.
- Cambio de móvil o correo de aviso: ficha **y** `LOCALES_RESPALDO`.
