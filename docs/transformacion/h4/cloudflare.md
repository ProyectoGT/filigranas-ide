# H4.6 · Cloudflare

## Implementado en esta rama

- Planes web A/AAAA/CNAME: hostname canónico ASCII/IDNA, validación del destino, rechazo de apex, wildcard, correo y nombres fuera de zona.
- Actualización parcial con PATCH, conservando TTL y proxy cuando no forman parte del cambio.
- Una escritura sin confirmación conserva `uncertain`; requiere conciliación. La conciliación exige una coincidencia única y persiste `provider_record_id` si no estaba fijado.
- Un fallo en la lectura previa (`lookup_write_target`) o en las comprobaciones previas a escribir (reserva, origen verificado, revocación/pausa) restaura el plan a `approved`, concilia la acción manual como `failed` y devuelve `Outcome::Failed` sin marcar efecto incierto.
- Exclusión local por hostname mientras existe una operación incierta. No se afirma compare-and-swap frente a operadores externos.
- Reversión de actualizaciones mediante un nuevo plan sin aprobar (`rollback_of_plan_id`), con valor anterior e identidad del registro. El borrado para revertir una creación requiere otro flujo explícito.
- Descubrimiento paginado y acotado de zonas. Errores sin reflejar el cuerpo del proveedor.
- Cliente HTTP común con TLS, IP fijadas, respuesta acotada y sin redirecciones. Ya no se usa `system_curl` en Cloudflare.
- Conexiones por identificador estable y token en el llavero. La importación del token legado conserva un secreto existente y rechaza sustituirlo por otro distinto. Los IPC de uso normal reciben `connectionId`.
- Vista previa obtenida del proveedor, incluyendo ID, tipo, nombre, valor, TTL y proxy; comparación inmediatamente anterior a escribir y hash del plan para el dispatcher. Lectura posterior del registro exacto antes de marcar `applied`.
- Integración con `ExternalCapability` (`cloudflare.apply_dns`, `cloudflare.verify`), `Invocation::action_id` y `call.check_reservation(conn)` sin depender de `AppHandle` (`Context::db`), funcionando tanto en la app como en el dispatcher y pruebas sin ventana.
- Asociación local de dominio con `read_verified_deployment_for_domain` de Dokploy (`origin/sesion/h4-dokploy @ ff5bcb5`, sin cambios propios en `dokploy.rs`). Se revalida el ingress al crear y antes de aplicar un plan. No crea dominios ni cambia el reverse proxy de Dokploy.
- Observaciones DNS mediante DoH y HTTPS mediante el cliente común, sin token. Se distinguen HTTP, errores de origen/TLS, redirecciones y falta de evidencia de revisión/QA; un HTTP 200 no declara verificado el despliegue.

## Probado automáticamente

- `pnpm build`: correcto (`tsc --noEmit && vite build`).
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: correcto (0 avisos).
- `cargo test --manifest-path src-tauri/Cargo.toml --lib cloudflare`: **14 passed, 0 failed**, incluyendo:
  - `dokploy_to_cloudflare_full_lifecycle_verify_and_rollback`: recorrido conjunto Dokploy → Cloudflare sobre servidor HTTP local simulado (despliegue verificado → plan DNS → vista previa → aprobación → reserva del dispatcher y aplicación PATCH + readback → verificación API/TLS/DoH/HTTPS → reversión en plan nuevo sin aprobar y aplicación al valor anterior).
  - `dokploy_to_cloudflare_blocks_changed_target_unverified_deploy_and_reconciles_uncertain`: reserva inválida (`Outcome::Failed`), despliegue no verificado (`Outcome::Failed` antes de red), destino cambiado tras vista previa (`Outcome::Failed` con `cloudflare_snapshot_conflict` antes de escribir) y corte de red en PATCH (`Outcome::Uncertain`, bloqueo de reintento y conciliación GET → `reconciled`).
  - Migración de secretos (llavero de pruebas en memoria), escritor único, exclusión de MX/TXT/NS/wildcards/apex, validación SSRF/H0, paginación de zonas y kill-switch (`revoke_and_stop`).
- Suite completa Rust `cargo test --manifest-path src-tauri/Cargo.toml --lib`: **520 passed, 1 failed, 18 ignored** en ejecución paralela bajo carga (`rpc::tests::timeout_discards_late_response_and_auth_errors_are_delivered`), re-ejecutada aislada con resultado **1 passed, 0 failed** (521/521 pruebas activas verdes).

## Comprobado en infraestructura real

Nada todavía. No se ha escrito DNS ni cambiado TLS de ninguna zona real.

## Dependencias y bloqueantes

- Incorporados `origin/sesion/transformacion-h4` (`90ace13`, con `Invocation::action_id`, `check_reservation` y manifiesto Windows en `build.rs`) y `origin/sesion/h4-dokploy` (`ff5bcb5`) sin modificaciones propias en `dokploy.rs`.
- Prueba real pendiente de zona de ensayo y token restringido a esa zona (solo permisos mínimos DNS/Zone Read). Se confirmará el hostname y registro exactos con el usuario antes de cualquier escritura real.
- Este documento no certifica `G-H4` ni `G-OA3`.

## Contraste con documentación oficial

- [Actualizar registro DNS](https://developers.cloudflare.com/api/typescript/resources/dns/subresources/records/methods/edit/): PATCH `/zones/{zone_id}/dns_records/{dns_record_id}` permite actualizar parcialmente.
- [Zonas](https://developers.cloudflare.com/api/resources/zones/): descubrimiento de zonas separado de la prueba de delegación y disponibilidad de la aplicación.
- [Configuración de zona](https://developers.cloudflare.com/api/resources/zones/subresources/settings/methods/get/): GET `/zones/{zone_id}/settings/ssl`; `strict` describe el modo de zona, no acredita por sí solo el certificado o la revisión servida.
- [DNS sobre HTTPS JSON](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/): consulta de solo lectura a `cloudflare-dns.com/dns-query` con `Accept: application/dns-json`.

No se modifican ajustes TLS globales como remedio automático. Tunnel y Access quedan fuera del alcance.
