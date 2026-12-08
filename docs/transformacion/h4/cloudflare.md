# H4.6 · Cloudflare

## Implementado en esta rama

- Planes web A/AAAA/CNAME: hostname canónico ASCII/IDNA, validación del destino, rechazo de apex, wildcard, correo y nombres fuera de zona.
- Actualización parcial con PATCH, conservando TTL y proxy cuando no forman parte del cambio.
- Una escritura sin confirmación conserva `uncertain`; requiere conciliación. La conciliación exige una coincidencia única.
- Exclusión local por hostname mientras existe una operación incierta. No se afirma compare-and-swap frente a operadores externos.
- Reversión de actualizaciones mediante un nuevo plan sin aprobar, con valor anterior e identidad del registro. El borrado para revertir una creación requiere otro flujo explícito.
- Descubrimiento paginado y acotado de zonas. Errores sin reflejar el cuerpo del proveedor.
- Cliente HTTP común con TLS, IP fijadas, respuesta acotada y sin redirecciones. Ya no se usa `system_curl` en Cloudflare.
- Conexiones por identificador estable y token en el llavero. La importación del token legado conserva un secreto existente y rechaza sustituirlo por otro distinto. Los IPC de uso normal reciben `connectionId`.
- Vista previa obtenida del proveedor, incluyendo ID, tipo, nombre, valor, TTL y proxy; comparación inmediatamente anterior a escribir y hash del plan para el dispatcher. Lectura posterior del registro exacto antes de marcar `applied`.
- Asociación local de dominio con `read_verified_deployment_for_domain` de Dokploy. Se revalida el ingress al crear/aplicar un plan. No crea dominios ni cambia el reverse proxy de Dokploy.
- Observaciones DNS mediante DoH y HTTPS mediante el cliente común, sin token. Se distinguen HTTP, errores de origen/TLS, redirecciones y falta de evidencia de revisión/QA; un HTTP 200 no declara verificado el despliegue.

## Probado automáticamente

- `pnpm install --frozen-lockfile`: correcto.
- `pnpm build`: correcto (2026-12-08).
- Diez pruebas Rust filtradas de Cloudflare correctas en el estado previo a completar la instantánea y el contrato actualizado del dispatcher. Incluyen migración de secretos (llavero de pruebas en memoria), escritor único, reconciliación, vinculación a despliegue verificado y kill-switch. Validación final todavía pendiente.
- Clippy con `-D warnings` correcto antes de incorporar el contrato de Dokploy; pendiente repetir al finalizar.
- `pnpm test`: fallo de entorno en pruebas de publicación, porque `python3.exe` resuelve al alias de Microsoft Store; `python.exe` sí está instalado. No se ha instalado software ni cambiado la configuración del host.
- Añadidos casos de nombres fuera de zona, apex, tipos/destinos incompatibles, normalización y reversión pendiente de aprobación.

## Comprobado en infraestructura real

Nada todavía. No se ha escrito DNS ni cambiado TLS de ninguna zona.

## Dependencias y bloqueantes

- Incorporada la base común H4.0 `6cd3831` y los commits de Dokploy `c548e8e`/`5920d62`. Pendiente incorporar la ampliación anunciada `Invocation.action_id` + `check_reservation`.
- La ruta manual reserva y reconcilia su propia acción. En la ruta del dispatcher, el módulo valida la reserva recibida y solo modifica su plan DNS; quien reserva reconcilia la acción común.
- En Windows el ejecutable de pruebas necesitó incorporar `tests/windows.manifest` con `mt.exe` ya instalado para evitar `STATUS_ENTRYPOINT_NOT_FOUND` (`0xc0000139`). H4.0 está corrigiendo `build.rs`; no se ha cambiado ese archivo desde esta sesión.
- El helper nativo de captura de Windows no conecta (`native pipe unavailable`) tras dos intentos y reinicio. La evidencia PNG mostrará el log real de las pruebas, indicando expresamente datos sintéticos, si el navegador instalado permite capturarlo.
- Prueba real pendiente de zona de ensayo y token restringido. El usuario permite elegir la zona, pero no hay conexión disponible en este entorno. Se confirmará el hostname y cambio exactos antes de escribir.
- PR, CI, captura PNG real y suite final pendientes. Este documento no certifica G-H4 ni G-OA3.

## Contraste con documentación oficial

- [Actualizar registro DNS](https://developers.cloudflare.com/api/typescript/resources/dns/subresources/records/methods/edit/): PATCH `/zones/{zone_id}/dns_records/{dns_record_id}` permite actualizar parcialmente.
- [Zonas](https://developers.cloudflare.com/api/resources/zones/): descubrimiento de zonas separado de la prueba de delegación y disponibilidad de la aplicación.
- [Configuración de zona](https://developers.cloudflare.com/api/typescript/resources/zones/subresources/settings/methods/get/): GET `/zones/{zone_id}/settings/ssl`; `strict` describe el modo de zona, no acredita por sí solo el certificado o la revisión servida.
- [DNS sobre HTTPS JSON](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/): consulta de solo lectura a `cloudflare-dns.com/dns-query` con `Accept: application/dns-json`.

No se modifican ajustes TLS globales como remedio automático. Tunnel y Access quedan fuera del alcance.
