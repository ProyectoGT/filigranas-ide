# Contratos de H4 para la interfaz

Sacado del código de `sesion/transformacion-h4`. Los envoltorios y tipos completos están en `src/ipc.ts`; aquí, lo que no se ve en los tipos. Los errores son texto con la forma `codigo: detalle`: compara por el prefijo.

## Prioridad alta: pantallas que faltan

| Pantalla | Envoltorio | Desbloquea |
|---|---|---|
| Conectar Dokploy | `dokploy` | Uso normal y #153 sin utilidad de terminal |
| Conectar Cloudflare | `cloudflare` | Uso normal y certificación DNS |
| Remote: servidor, invitar, emparejar, permisos, revocar | `remotePairing`, `remoteHosts` | Uso entre equipos |
| Sandboxes: crear, detener, exportar, eliminar | `sandboxes` | Recuperar el trabajo tras una parada |

## Conexiones

**Dokploy.** `saveInstance({ instanceId?, name, endpointUrl, apiToken })` guarda el token en el llavero; nunca se vuelve a leer desde la interfaz. Después: `testInstance` → `discoverServices` → `saveLink`.
- Estados de instancia: `configured`, `connected`, `degraded`, `revoked`.
- `endpointUrl` exige `https://`, salvo loopback. Errores: `dokploy_invalid_url`, `dokploy_tls_required`, `dokploy_ssrf_blocked`, `dokploy_auth_unauthorized`, `dokploy_api_token_missing`.
- Un despliegue `uncertain` no se repite: `reconcileDeployment`.

**Cloudflare.** `importConnection(connectionId, apiToken)` → `discoverZones` → `saveZone`.
- Importar un token distinto con el mismo `connectionId` da `cloudflare_credential_conflict`: usa otro identificador.
- Plan DNS: `planned` → `approved` → `applied`; si hay duda, `uncertain` → `reconcileDnsPlan`. Solo A, AAAA y CNAME.
- `rollback` crea un plan nuevo sin aprobar. Si antes no existía el registro, falla con `cloudflare_rollback_delete_requires_explicit_review`.

**Secretos.** Campo de contraseña; vacíalo al terminar. No lo guardes en el estado global, `localStorage` ni registros. Formato: ASCII visible, sin espacios, hasta 1280 caracteres (`integration_secret_invalid`).

**Credenciales heredadas.** `legacyCredentials.status()` devuelve `affected` (tokens que estuvieron en claro y conviene rotar; `current: false` es uno antiguo guardado aparte) y `pending` (archivos sin limpiar; se reintentan al arrancar). Nunca incluye valores.

## Sandboxes

- `status`: `created`, `running`, `stopped`, `removed`, `failed`. Con `requiresReconciliation: true` no se puede ejecutar.
- `provider`: `shell` o `claude`. Codex y ACP dan `sandbox_requerido` o `sandbox_provider_unsupported`.
- `exportDiff` exige el worktree limpio y en la misma base (`sandbox_host_worktree_dirty`, `sandbox_host_worktree_diverged`). Límite: 500 archivos y 8 MB.
- `remove` sin exportar falla, salvo con `discardUnexported: true`: pide confirmación, porque pierde el trabajo.
- **Tras una parada global:** reanudar → `stop` → `exportDiff` → `remove`.

## Remote

- **Anfitrión:** `serverStart()` escucha solo en loopback; `serverStart('lan')` abre el puerto 47615 a la red privada y debe ser una acción explícita.
- `createInvite().link` es un secreto de un uso que caduca a los 5 minutos. El equipo entra sin proyectos: hay que llamar a `grantProject` con `read` o `control`.
- Los terminales están apagados hasta `terminalPolicy(true)`.
- **Cliente:** estados `connected`, `reconnecting`, `offline`, `incompatible`, `revoked`, `disconnected`. El evento `remote-host` trae `{ hostId, kind, value }`; con `resync`, pide otra instantánea.
- `command` usa una `key` idempotente: si se pierde la respuesta, repite con la misma clave o consulta `command.status`. Una clave reutilizada con otro contenido da `remote_key_reused`.
- Errores: `remote_invite_used`, `remote_invite_expired`, `remote_project_forbidden`, `remote_device_revoked`, `remote_lease_busy`, `remote_file_conflict`, `remote_path_forbidden`, `remote_terminal_write_disabled`.
- Límites: archivos de 32 MB, 8 conexiones por equipo y lease de terminal de 60 s renovable.

## Studio

- **Pantallas y capturas** (`design`): `list`, `save`, `shots`, `import` (PNG en base64, hasta 4 MB), `image` (devuelve base64), `review`, `send`. Referencias: 2 MB cada una, 6 por pantalla y 4 por envío.
- **Artefactos** (`studioArtifacts`): hasta 10 MB. Revisión: `draft`, `approved`, `changes_requested`, `discarded`.
- **Vista previa HTML:** no la montes hasta que la sonda pase en macOS (estado en 3.17 del documento maestro). Cuando pase, usa el resultado sin cambios: `srcdoc = preview.htmlDocument`, `sandbox = preview.iframeSandbox` y `referrerpolicy="no-referrer"`. Nunca añadas `allow-same-origin`.

## Parada y aprobaciones

- `integrations.killSwitch(true)` para todo al momento y devuelve un resultado por integración: `report` (`stopped`, `uncertain`) o `error`. Con `error`, la pausa sigue activa, pero esa parada no está confirmada.
- `killSwitch(false)` solo reanuda; no relanza trabajos ni reabre Remote. Pide confirmación.
- `remote` puede mostrar `stopped: 0` aunque cierre el servidor: cuenta trabajos, no conexiones.
- **Aprobar:** `integrations.review` devuelve `{ id, message, code }`; la persona escribe `code` y se envía `approve(project, actionId, { id, typed })`. Un uso y 5 minutos.
- Un plan incompleto da `integration_plan_incomplete` o `integration_environment_unclassified`: muéstralo y no ofrezcas aprobar.
- Estados de acción: `reserved`, `running`, `succeeded`, `failed`, `cancelled`, `uncertain`. Una acción `uncertain` nunca se repite: `resume` la consulta en el destino.
- Necesitan atención: `uncertain`, y `reserved` con `needsApproval`. Ya lo calcula `attentionActions` en `src/app/control/controlLogic.ts`.
- `setJev` falla con `integration_gate_pending`: todas las puertas de Jev están cerradas.
