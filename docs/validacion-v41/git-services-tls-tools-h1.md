# Git, servicios, TLS y herramientas: auditoría H1 (RF-15, RF-22, UX-42, CA-08)

Refs #172 #175 #170. Base: `origin/main` @ `7e15f06df1c3f0c27c8d8b267bf27e56b302be47`. La rama parte de su descendiente `902847e`, que no toca ninguno de los archivos auditados (fecha: 2026-12-14).
Alcance: `git.rs`, `services.rs`, `tools.rs`, `contexto.rs`, `cert_tool.rs`, `remote_tls.rs`, `huella.rs` y `window.rs`.
No se tocaron `lib.rs`, `src/`, `delivery/*`, `integrations/*` ni otros `remote_*.rs`.

## Pruebas añadidas

`src-tauri/tests/git_services_tls_tools_h1/` tiene 6 módulos con 10 pruebas, ninguna con `#[ignore]`. Cada módulo se enlaza con
`#[cfg(test)] #[path]` desde su módulo de origen. Las pruebas usan directorios temporales y SQLite `:memory:`.
No usan la red, perfiles reales ni la aplicación instalada. Las pruebas con disco cierran la conexión (`drop(db)`) antes de llamar a `remove_dir_all`.

| Módulo | Pruebas |
|---|---|
| `git_h1.rs` | `a_base_that_looks_like_an_option_is_rejected_and_writes_nothing` |
| `services_h1.rs` | `h1_save_and_remove_release_the_db_while_waiting_for_the_process_registry`, `h1_has_running_never_waits_for_a_busy_registry` |
| `tools_h1.rs` | `osc_hyperlinks_and_control_bytes_never_reach_the_detail`, `credentials_printed_by_a_cli_are_redacted_from_detail_and_update_output` |
| `remote_tls_h1.rs` | `the_pinned_fingerprint_is_normalised_and_still_verified`, `a_malformed_fingerprint_is_rejected_before_dialing_with_its_own_error`, `a_well_formed_but_different_fingerprint_fails_as_a_certificate_mismatch` (guarda) |
| `huella_h1.rs` | `hidden_entries_do_not_spend_the_per_folder_budget` |
| `window_h1.rs` | `traffic_lights_follow_the_approved_norm_and_the_tauri_position` (guarda) |

En rojo, antes de corregir, fallaron 8 de las 9 primeras pruebas por la causa que describen. La guarda TLS pasó desde el principio.
La prueba de `window` se añadió con la extracción de constantes y es una guarda, no un defecto.

## Defectos (rojo → verde)

| ID | Módulo | Defecto | Rojo observado | Corrección |
|---|---|---|---|---|
| D1 | `git.rs` | `status_since`, `status_at` y `diff_texts_at` pasaban la base sin validar a `git diff` y `git cat-file`. Con una base `--output=<ruta>`, Git escribía un archivo fuera del repositorio. | `status_since` aceptó una opción como base | `valid_ref` en las tres funciones, como ya hacían `compare_branch_at` y `diff_ref_at` |
| D2 | `services.rs` (H1/B-05) | `save` y `act` retenían `state.db` mientras esperaban al registro de procesos. Ese registro lo retiene otra acción mientras lanza o detiene un servicio, es decir, durante un subproceso. `Remove` y la edición también comprobaban el proceso, con `kill_tree` (`/bin/kill`), mientras retenían la base. | `state.db siguió bloqueada mientras se esperaba al registro de procesos` | El orden ahora es registro → base. La base solo se toma para resolver, leer y escribir. El registro serializa la configuración, así que se mantienen «Detén el servicio primero» y la propiedad por proyecto y servicio |
| D3 | `services.rs` | Con D2 corregido, `update_blockers` (que llama a `has_running` con `state.db` tomada) invertiría el orden de los bloqueos y podría bloquearse mutuamente con `act` | `has_running` esperó al registro ocupado | `has_running` usa `try_lock`. Si el registro está ocupado, hay una acción en curso y responde `true`, lo que bloquea la actualización |
| D4 | `tools.rs` | `strip_ansi` solo quitaba CSI. Los enlaces OSC 8 (`ESC ] 8;;url BEL`) y los bytes de control llegaban al detalle de la interfaz | `left: "]8;;https://…Iniciar sesión…"` | Quita OSC (terminado en BEL o ST), escapes de dos bytes y controles salvo `\t\n\r` |
| D5 | `tools.rs` | `first_line` y `last_line` mostraban en la interfaz los tokens que una CLI imprimiera en un error | `first_line filtró ghp_…` | `redact` sustituye `ghp_/gho_/ghu_/ghs_/ghr_/github_pat_/sk-/xox[bpa]-/glpat-` seguidos de 16 o más caracteres por `[token oculto]` |
| D6 | `remote_tls.rs` (RF-22/CA-08) | `client_config` aceptaba cualquier cadena como huella. Una huella en mayúsculas o con espacios fallaba al conectar como `ApplicationVerificationFailure`, igual que un host suplantado. Una huella mal formada solo fallaba al marcar | El apretón de manos falló con la huella en mayúsculas, y la huella mal formada fue aceptada | `pinned_fingerprint`: recorta espacios, pasa a minúsculas y exige 64 dígitos hexadecimales. Si no, devuelve `remote_fingerprint_invalid` antes de marcar. Una huella válida pero distinta sigue siendo `InvalidCertificate(ApplicationVerificationFailure)` |
| D7 | `huella.rs` | Las entradas ocultas consumían el tope `MAX_ENTRIES`. Con muchas entradas ocultas, un marcador visible dependía del orden de `read_dir` | `left: ["cargo"]`, es decir, sin `Package.swift` anidado, en APFS | Se filtran las ocultas antes de `take(MAX_ENTRIES)` |

El rojo de D7 depende del orden del sistema de archivos: se reprodujo en APFS. El verde es determinista porque las entradas ocultas ya no cuentan.

## Revisado sin defecto

- **H1 en `git.rs`.** `repo()` suelta la base al terminar la expresión. `git_switch` y `git_branch_inventory` sueltan la base antes de llamar a `git`. Rutas: `relative` solo admite componentes `Normal`, y la lectura de disco pasa por `paths::inside`. Las referencias de `compare`, `range`, `blob` y `branch_log` ya usaban `valid_ref`.
- **`services.rs`.** El grupo de procesos (`process_group(0)`) y `kill_tree` con `wait` no dejan zombis. Las pruebas existentes del ciclo de vida, la propiedad por proyecto y `expected_run` siguen en verde.
- **`tools.rs`.** Las CLI se lanzan sin `state.db` tomada. Las lecturas de `providers::health` sueltan el bloqueo al terminar la sentencia. `GH_DEBUG` se elimina.
- **`remote_tls.rs`.** Solo TLS 1.3, Ed25519 con claves públicas en bruto (RFC 7250), sin reanudación. El host exige la prueba de posesión de la clave del cliente; la autorización corresponde a `remote_host`. Las tramas están acotadas.
- **`contexto.rs`.** El hash depende solo de los segmentos y no hay cortes por bytes, así que no puede entrar en pánico con UTF-8. Los nativos son nombres fijos.
- **`cert_tool.rs`.** Solo se compila con `debug_assertions` y la función `cert-tool`. Exige el identificador aislado, lee el token sin eco y solo desde un terminal, y no guarda archivos privados de certificados. No aplica `#[cfg(unix)]` a permisos porque no escribe claves.

## Límites N/V

- `cert_tool.rs` no entra en `cargo test --lib` ni en `clippy --all-targets` sin `--features cert-tool`. Su única prueba es `#[ignore]` y es anterior a este trabajo, porque usa el llavero real. Revisión solo de código.
- **`contexto::manifiesto_pm`.** Hace dos `is_file` con la conexión del llamante tomada (`capabilities.rs`, fuera del ámbito). Para corregirlo hay que cambiar el llamante.
- **`huella::de`.** Retiene su caché propia (no `state.db`) mientras recorre el disco, así que serializa las huellas de proyectos distintos. No se demostró en rojo y no se cambió.
- **UX-42 visual.** La guarda comprueba 16/23 puntos y que `trafficLightPosition` coincida con la norma. La posición tras salir de pantalla completa y en Retina necesita una comprobación visual en macOS: N/V.

## Verificación

- `pnpm install --frozen-lockfile`: correcto.
- `pnpm build`: correcto.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib`: `913 passed; 0 failed; 34 ignored`. Las 34 ignoradas son anteriores, y ninguna está en este módulo.
- `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`: correcto.
