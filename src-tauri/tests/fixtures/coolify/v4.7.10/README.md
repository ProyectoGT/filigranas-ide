# Fixtures del contrato Coolify v4.7.10

Fuente independiente del consumidor (`src-tauri/src/coolify.rs`, `coolify_api.rs`). No contienen datos reales:
los UUID, SHA y nombres son inventados y las respuestas se construyeron a mano a partir de los schemas.

## Procedencia

- Repositorio: <https://github.com/coollabsio/coolify>
- Tag: `v4.7.10` (release estable de 2026-11-28; `v4.8.0-rc.1` es prerelease y no se usa)
- Commit del tag: `f55221789d0f39a1157de2e4728b5538cb916d33`
- Descargado el 2026-12-09 de `https://raw.githubusercontent.com/coollabsio/coolify/v4.7.10/<ruta>`

| Fichero fuente (en el tag) | sha256 del fichero completo |
| --- | --- |
| `openapi.json` | `26acc01aeb1ab786262540aecaa92d70add0ff51798ee74917b7c4b5e13f1256` |
| `openapi.yaml` | `cc2592a9d38a00e93d3d621c6a80dfdafe6c303a08454de0eb098271a2e1fa32` |
| `app/Enums/ApplicationDeploymentStatus.php` | `0ad56d02e3f7155e4d4bbb6bb60996d6986c06b9fb0d1f834a9703659e3f8718` |

## Contenido

- `ApplicationDeploymentStatus.php`: copia literal del enum de estados (`queued`, `in_progress`, `finished`, `failed`, `cancelled-by-user`, `skipped`).
- `openapi-extract.json`: extracto de `openapi.json` (solo las operaciones usadas: `POST /deploy`, `GET /deployments`, `GET /deployments/{uuid}`,
  `POST /deployments/{uuid}/cancel`, `GET /deployments/applications/{uuid}`, `POST /applications/{uuid}/rollback`,
  `GET /applications/{uuid}/rollback-images`, el schema `ApplicationDeploymentQueue` y la propiedad `git_commit_sha` de `PATCH /applications/{uuid}`).
  Sha256 del extracto: `0aca95bd5a7973590a964d5a65a78f1e09c06bca927338a0e2fb518fda95ef1c`.
- `*.json`: respuestas de ejemplo construidas desde el schema. Los ficheros `negative-*` son formas Dokploy que NO pertenecen al contrato y deben rechazarse.
  Las pruebas de `coolify_api.rs` validan cada ejemplo contra el extracto (claves y tipos) para que no puedan derivar del consumidor.

## Hechos del tag relevantes

- `commit` de la cola vale `HEAD` mientras el despliegue está en cola y pasa al SHA de 40 caracteres cuando el job resuelve la rama
  (`app/Jobs/ApplicationDeploymentJob.php`); en un rollback es la etiqueta de imagen indicada.
- `POST /deploy` no admite SHA: Coolify despliega el commit configurado en la aplicación (`git_commit_sha`, fijable con `PATCH /applications/{uuid}`).
- `POST /applications/{uuid}/rollback` existe en este tag (cuerpo `{"commit": "<tag>"}`, respuesta `{message, deployment_uuid}`) y
  `GET /applications/{uuid}/rollback-images` lista las etiquetas disponibles.

## Comportamiento del adaptador comprobado el 2026-12-10

- Antes de `POST /deploy`, Filigranas consulta la aplicación y exige `git_commit_sha` fijo al SHA aprobado (completo en Coolify; la aprobación puede ser un prefijo de al menos siete hexadecimales). `HEAD`, otro SHA o ausencia del campo bloquean el envío con `coolify_revision_not_pinned`; no se hace PATCH ni se modifica la configuración remota. El fallo local es explícito y permite un nuevo plan tras corregir la configuración. En rollback solo se admite una etiqueta SHA completo correspondiente al commit aprobado; una etiqueta mutable no demuestra identidad de commit y se rechaza antes del POST.
- `/deploy` no vincula el envío a un SHA de forma atómica: otro actor puede cambiar la configuración entre preflight y despacho. Por eso el descriptor estático publica `supports_immutable_sha = false`; la comprobación posterior solo acredita el commit observado. Esta carrera requiere control operativo de staging, no queda certificada por los tests locales.
- La respuesta de aceptación identifica el UUID de despliegue de la aplicación concreta. Un 2xx ambiguo queda `uncertain`. No se atribuye una cola ajena por fecha, `HEAD` o similitud de commit; sin UUID confirmado, o si un GET conocido devuelve 404, se conserva la incertidumbre y se bloquea el reintento automático.
- Verificación: UUID exacto, estado `finished`, commit observado completo correspondiente al autorizado y URL de salud 2xx o estado de aplicación `running:healthy`. Sin URL de salud no se inventa `health_checked_at`; el contrato de Cloudflare sigue exigiendo su comprobación explícita. Un digest aprobado no publicado por esta API da `coolify_digest_unverifiable`, nunca éxito.
- Compose se descubre y conserva, pero el despliegue por SHA queda bloqueado explícitamente: su API no publica una cola equivalente verificable. No se simula esa garantía.
- Las fases de lectura/escritura SQLite rodean, pero no incluyen, HTTP de verificación, reconciliación, logs, cancelación y candidatos de rollback. Los resultados tardíos revalidan identidad, estado y, al verificar/reconciliar, la pausa global. La reconciliación de capability exige la misma reserva durable, proyecto, destino, encargo, SHA e idempotencia; no adopta el último despliegue de otro trabajo. Los errores de lectura de estado conservan incertidumbre y no autorizan un segundo despliegue. Los valores remotos se sanean antes de persistir errores y eventos.
- Los ejemplos HTTP y la prueba de mutex son controlados: no certifican una instancia Coolify real ni el SLA p95 sobre staging.
