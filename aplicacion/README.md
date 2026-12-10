# toBook · aplicación del panel

El panel del restaurante (Next.js 16, App Router). Lee de la base «tobook» con la sesión del usuario
(las políticas por fila deciden qué ve) y **escribe siempre por el servidor de voz** (`servidor/`).

## Pantallas

- `/entrar`: correo y código de 6 cifras.
- `/hoy`: ocupación por turno, pendientes, lo próximo y las reservas del día.
- `/reservas`: cualquier día (tira de 7 días) y búsqueda por nombre o teléfono. `/reservas/[id]`: la ficha.
- `/cifras`: reservas, personas y ocupación del local (hoy, apuntadas hoy, llamadas, próximos y últimos 7 días).
- `/cifras/grupo`: lo mismo para todos los locales del dueño, uno por fila.
- `/llamadas` y `/contactos`: llegan en la tanda 3c.

## Variables (Railway)

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SERVIDOR_VOZ_URL`. Solo los nombres
van en `.env.example`.

## Cómo se prueba

En la CI (`.github/workflows/pruebas.yml`): trabajo `aplicacion` (lint, tipos, pruebas y build) y
trabajo `navegador` (Supabase local, servidor de voz con reloj fijo y Playwright; sube capturas a 390 px
como artefacto `navegador`). Si `package-lock.json` o `src/lib/base.tipos.ts` no cuadran, la CI sube el
bueno como artefacto (`package-lock` o `tipos`): se baja con `gh run download <id> -n <nombre>` y se sube.

## Desplegar en Railway (una vez)

En el mismo proyecto de Railway que el servidor de voz: **New → GitHub Repo** → el repo de toBook. En el
servicio nuevo, **Settings**: Root Directory = `/aplicacion`, Railway Config File = `/aplicacion/railway.json`,
rama = `tobook/fase-0`. **Variables**: las tres de arriba (`SERVIDOR_VOZ_URL` = la dirección pública del
servidor de voz). **Networking → Generate Domain**. Cada cambio en `aplicacion/` fusionado en `tobook/fase-0` se despliega solo.
