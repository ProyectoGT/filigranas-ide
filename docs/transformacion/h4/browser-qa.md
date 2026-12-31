# H4.3 · Browser QA

## Implementado

Motor real Chromium/Edge en proceso y perfil efímero propios. Node es el broker
sin dependencias JS adicionales; CDP usa descriptores heredados, sin puerto TCP.
El Browser manual nunca se transforma implícitamente en una sesión automática.
Se retiró el ACK por `document.title`; el endpoint antiguo devuelve
`qa_isolated_runtime_required`. Los títulos vuelven a ser solo metadatos de página.

Contratos preparados para Contraluz VI en `src/ipc.ts`: `browserQa.start`,
`command`, `finish`, `stop`, `capabilities`, `grantPublicOrigin`. No hay cambios en
`src/app/**`, `src/styles/**` ni en la instalación del usuario. La página examinada
no recibe un puente IPC privilegiado. Las respuestas del mock rechazan QA: no
fabrican resultados ni capturas.

Acciones: navegación, historial, click, escritura con inputs del navegador,
select, teclas acotadas, scroll, drag, inspección de elemento, árbol de
accesibilidad acotado, assertions de texto/espera, captura PNG y comparación
visual exacta SHA-256. Los localizadores CSS deben resolver un solo elemento
visible, habilitado y alcanzable antes de click/fill/select. No hay fallback a
coordenadas globales. La comparación visual exacta requiere una referencia
estable; no pretende medir similitud perceptual ni certificar accesibilidad.

El guante reutiliza `src/qaCursor.ts` (56 px, hotspot 12/4 en la punta del índice),
con silueta propia, tres costuras dorsales, puño marcado (`#303734` con botón `#D4AF6A`)
y halo dual (`#FCFBF7` + trazo grafito `#1F2328`) para contraste nítido sobre fondos
claros y oscuros. Apunta al tercio inferior del control cuando es accionable para no
tapar su etiqueta, no intercepta eventos y anima el desplazamiento (140 ms) y la
pulsación con anillo en la punta (180 ms) salvo `prefers-reduced-motion`/Calma. Las
capturas de aceptación y `assertVisual` lo eliminan antes de capturar; las fotos de
actividad lo incluyen explícitamente.

## Permisos, red y ciclo

- Identidad de run, sesión, actor, generación de lease y secuencia monotónica.
  Grants mutantes de un solo uso ligados a actor/acción/selector/parámetros/origen.
  Cambiar el control invalida los grants y las nuevas acciones; un supervisor de
  150 ms termina el proceso ante pausa, revocación, cancelación, pérdida del
  navegador o kill-switch global. No se repiten mutaciones inciertas.
- Ledger y presupuesto comunes de `automation`; máximo dos verificaciones por
  incidente, conservando el historial al cambiar de SHA. El contrato común
  `ExternalCapability` está registrado; `jev_gate()` sigue en `None`.
  `browser_qa.run` valida antes la reserva común mediante `call.check_reservation(conn)`
  sin abrir una segunda acción en `automation`, y observa un run abierto explícitamente
  y vinculado al proyecto y SHA; no inicia automatización desde navegación manual.
- Target local: un origen HTTP numérico `127.0.0.1:<puerto>` incluido en la
  allowlist de la sesión y en los servicios configurados del proyecto. El proxy
  conecta directamente a esa IP, sin resolver nombres. Bloquea otros puertos,
  alias DNS, metadatos, esquemas, CONNECT y upgrades ajenos al target.
- Target público: un origen HTTPS:443, con grant UI explícito, actor y generación
  de lease, duración cinco minutos. La resolución común valida todas las IP y
  fija una pública para el túnel CONNECT del único hostname. El navegador verifica
  TLS de extremo a extremo; no se ignoran certificados. Fetch intercepta cada
  target antes de ejecutar scripts y permite solamente GET/HEAD del origen
  concedido. No se habilitan clicks ni inputs mutantes en público. Redirecciones
  a otro origen, DNS rebinding hacia el host, WebSockets y descargas se bloquean.
- Límites: cinco minutos, 200 pasos, 200 diagnósticos de consola/red, 32 MiB de
  transferencia, 8 MiB por PNG y 32 MiB de PNG por run. DOM máximo 100 nodos.
  Evidencias JSON de hasta 64 KiB por paso; seis runs retenidos por perfil,
  vencimiento tras siete días y expulsión del más antiguo terminado al alcanzar
  el límite. Nunca se expulsa un run activo. Se rechazan nuevos runs si todos los
  espacios están ocupados por runs activos; la limpieza verifica rutas generadas
  por el host. La conciliación de evidencia expirada no puede devolver éxito.
- Cada ejecución exige checkout limpio; registra el HEAD real y lo vuelve a
  comprobar antes de actuar y finalizar. Un cambio de revisión requiere otro
  run. Capturas y JSON están en disco bajo `qa-evidence/<runId>`; SQLite guarda
  referencias y estado, sin BLOB binario. Se registra intención pendiente antes
  del efecto. Un run sin assertions o con errores no puede terminar en verde.
  Reiniciar el host marca runs anteriores interrumpidos y requiere conciliación.
- No se guardan argumentos de consola, bodies, headers, cookies, valores de
  formularios ni query strings en los diagnósticos. Las capturas/DOM pueden
  mostrar datos de la página: usar datos y cuentas de prueba autorizados.

## Probado automáticamente

Las pruebas dirigidas de `qa_policy` cubren grants no reutilizables, cesión al
usuario, generaciones, proyectos competidores, kill-switch global, vínculo del
puerto al proyecto, migración idempotente y ausencia de BLOBs. Se añaden casos
de grant público ligado al actor, revocación y contrato común sin activar Jev.
`tests/browserQaRuntime.test.ts` prueba el proxy hermético y contiene un recorrido
real opt-in (`FILIGRANAS_REAL_BROWSER_QA=1`); omitirlo nunca se presenta como QA real.

Comandos de reproducción desde la raíz:

```powershell
$env:CARGO_PROFILE_DEV_DEBUG='0'
$env:CARGO_PROFILE_TEST_DEBUG='0'
$env:CARGO_INCREMENTAL='0'
$env:CARGO_BUILD_JOBS='2'
pnpm install --frozen-lockfile
pnpm build
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
$env:FILIGRANAS_REAL_BROWSER_QA='1'
node --experimental-strip-types --test tests/browserQaRuntime.test.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml real_public_https_browser -- --ignored --nocapture
```

## Comprobado en infraestructura real

Windows, Node v24.13.0 y Edge instalado en el equipo, sin instalar software y sin
abrir el perfil personal. El recorrido sirve una aplicación HTTP local de reservas
con datos sintéticos. Inyecta un defecto deliberado en su handler real, observa
la assertion fallida, corrige el handler y vuelve a navegar/rellenar/enviar y
comprobar «Reserva confirmada». No es una regresión descubierta en Filigranas ni
una simulación del resultado: DOM, inputs, HTTP y PNG salen del navegador real.

Además comprueba selección, consola de error y respuesta HTTP 500, secuencia
duplicada rechazada, comparación visual positiva/negativa, cookies persistentes
dentro de un perfil y ausentes en otro, y una redirección al puerto de un segundo
servidor: **cero peticiones recibidas** por ese destino no autorizado. La primera
ejecución detectó también `ERR_PROXY_CONNECTION_FAILED` en nuestro motor: se
corrigió la exclusión DNS del propio proxy y se volvió a ejecutar el recorrido.

Las fotos PNG y manifiestos finales se guardan fuera de Git en
`%USERPROFILE%\.t3\qa-evidence-h4-browser-qa\`:
- Recorrido local real (claro + oscuro): `activity-light.png`, `activity-dark.png` y `local-cycle.json` (3/3 pruebas reales en `tests/browserQaRuntime.test.ts` con `FILIGRANAS_REAL_BROWSER_QA=1`, `forbiddenHits: 0`, `assertVisual` positivo/negativo sin alteración por el cursor).
- Smoke público HTTPS real de solo lectura: `public\public-smoke.json` (`cargo test --locked --lib --manifest-path src-tauri/Cargo.toml real_public_https_browser -- --ignored --nocapture` en verde; `https://example.com` por IP fijada vía `http::pinned_addresses`, TLS 1.3 `secure`, mutación bloqueada con `qa_public_https_read_only`).
- Suite completa Rust: 509/509 pruebas unitarias en verde (19 ignoradas de infraestructura/red externa). Frontend: `pnpm build` en verde y 177/178 pruebas JS en verde (1 fallo ajeno en `tests/publishing.test.ts` por ausencia de `python3` en este host Windows; cubierto en CI).

## Capacidades y bloqueantes

| Plataforma | Motor disponible | Verificación realizada | Pendiente |
|---|---|---|---|
| Windows | Chrome/Edge (Chromium) externo, perfil dedicado y pipe | Recorrido local real, PNG, aislamiento, red, assertions | Superficie Contraluz y certificación nativa WebView2 |
| macOS | Chrome/Edge instalado; Safari no es adaptador CDP | Contrato y compilación en CI | Recorrido real macOS y captura/automatización nativa WKWebView |

Sin Node o sin Chrome/Edge (Chromium), `health_check` devuelve `Unavailable` y el motivo
concreto. Tener solo Safari no activa ningún fallback. Con dependencias presentes
pero sin sesión, devuelve `NotConfigured`; `Ready` exige respuesta del navegador
vivo por el pipe. Estas dependencias deben prepararse mediante instalación
autorizada; este cambio no las instala ni las descarga.

No se certifican WebSockets, subida/bajada de archivos, iframes interactivos,
transporte remoto de frames ni el control de la aplicación nativa Tauri completa.
La superficie de permisos/frames en Contraluz VI está deliberadamente pendiente.
La política del Browser manual nativo no equivale al aislamiento de este runtime;
esta evidencia acredita exclusivamente los runs QA aislados.

El smoke público HTTPS inocuo se registra por separado de la certificación de
staging: faltan el target Coolify/Cloudflare y su revisión desplegada para cerrar
la última etapa real H4. No se declara superado G-H4 ni G-OA3 ni se inicia H5.
