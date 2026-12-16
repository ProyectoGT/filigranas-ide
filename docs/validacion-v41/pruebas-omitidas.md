# HALL-166 · Pruebas Rust fuera de la batería ordinaria

El inventario incluye las marcas `#[ignore]` de `src-tauri/src` y `src-tauri/tests`, incluso las que se compilan solo en un sistema o con una característica de Cargo. La CI coteja esta tabla con el código. Un entorno indicado como manual exige verificar el resultado antes de darlo por certificado.

Para un caso de biblioteca, usar `cargo +1.100.0 test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --exact RUTA_DEL_TEST --nocapture`. El nombre completo se obtiene con `cargo +1.100.0 test --locked --manifest-path src-tauri/Cargo.toml --lib -- --ignored --list`. Ejecutar cada prueba por nombre completo. Los casos con cuota, credenciales personales o infraestructura real requieren su entorno específico. [Procedimiento H4](../transformacion/h4/ENSAYOS.md) y [proveedores reales](aceptacion-proveedores-reales.md).

| Archivo en `src-tauri/` | Función | Motivo y entorno |
| --- | --- | --- |
| `src/acp.rs` | `real_opencode_turn` | Manual. CLI OpenCode autenticada y turno de proveedor. |
| `src/antigravity.rs` | `macos_policy_is_effective_for_native_operations_and_descendants` | Manual macOS. Kernel y Seatbelt nativos, sin modelo. |
| `src/antigravity.rs` | `real_antigravity_does_not_autostart_workspace_mcp` | Manual macOS. CLI Antigravity autenticada y Seatbelt, sin prompt. |
| `src/antigravity.rs` | `studio_policy_contains_descendants_without_a_model` | Manual macOS. Política de Studio con Seatbelt, sin modelo. |
| `src/antigravity.rs` | `real_studio_structured_turn` | Manual macOS. CLI Antigravity autenticada y turno de proveedor. |
| `src/brain_canvas.rs` | `migra_una_copia_real_sin_perder_recuerdos` | Manual. Copia anonimizada de SQLite con Brain, ruta en `FILIGRANAS_CANVAS_DB`. |
| `src/browser/qa_runtime.rs` | `real_public_https_browser` | Manual. Node y Chromium instalados, acceso HTTPS público para lectura. |
| `src/capabilities/oa_banco.rs` | `oa_banco` | CI Desktop macOS y Windows. Informe OA con repositorios sintéticos. |
| `src/capabilities/oa_banco_h3.rs` | `oa_h3_banco_comparado` | CI Desktop macOS y Windows. Comparativa sintética entre off, sombra y on, sin modelos. |
| `src/capabilities/tests.rs` | `measure_context` | CI Desktop macOS y Windows. Mide tamaño de contexto aproximado por rol. |
| `src/capabilities/tests.rs` | `real_catalog_installs_with_pinned_hashes` | Manual. Descarga el catálogo externo en un directorio temporal y verifica hashes. |
| `src/cert_tool.rs` | `hidden_tokens_reach_only_the_os_vault` | CI Desktop macOS, `ensayo.mjs probar-tokens` con `cert-tool` y llavero temporal. |
| `src/claude.rs` | `real_claude_permission` | Manual. CLI Claude autenticada y turno que solicita permiso. |
| `src/codex.rs` | `real_codex_sandbox_command_exec_enforces_readonly_and_workspace_write` | Manual. CLI Codex y app-server, sin hilo ni modelo. |
| `src/codex.rs` | `real_codex_turn` | Manual. CLI Codex autenticada y turno de proveedor. |
| `src/composer.rs` | `real_claude_light_improves_without_widening_scope` | Manual. CLI Claude autenticada y solicitud al modelo para el compositor. |
| `src/composer.rs` | `real_claude_light_suggestion_and_cancellation` | Manual. CLI Claude autenticada, sugerencia real y cancelación. |
| `src/containers.rs` | `real_containers` | Manual. Docker activo, con la ruta histórica de Bitacola que la prueba tiene fijada. |
| `src/delivery/capability.rs` | `real_github_read_only_verification` | Manual. `gh` autenticado y repositorio con Issues, PR y checks, solo lectura. |
| `src/delivery/github_issues.rs` | `real_github_issues_read_only` | Manual. `gh` autenticado y Issues reales, solo lectura. |
| `src/delivery/pr.rs` | `real_draft_on_this_repo` | Manual. Checkout con remoto y referencia `main`, para comprobar el borrador local. |
| `src/delivery/pr.rs` | `real_github_pull` | Manual. `gh` autenticado y PR de prueba en `ProyectoGT/filigranas-h4-ensayo-ci`, solo lectura. |
| `src/integrations/secrets.rs` | `real_os_vault_roundtrip` | CI Desktop macOS y Windows. Alta, sustitución y borrado de la entrada desechable del almacén nativo. |
| `src/jev/credential.rs` | `real_keychain_roundtrip` | Manual. Llavero macOS y entrada desechable de Jev. |
| `src/jev/mod.rs` | `real_typesafe_personal_api` | Manual. Llavero macOS, credencial personal y turno facturable TypeSafe. |
| `src/migracion_v8_tests.rs` | `migrate_external_v7_db_and_prepare_restore` | Manual. Copia de ensayo SQLite v7 en `FILIGRANAS_MIGRATION_V8_DB`. |
| `src/remote_tests.rs` | `host_process` | Auxiliar. Lo invocan como subproceso los casos ordinarios Remote; no tiene aserción autónoma cuando se arranca sin su fixture. |
| `src/remote_tests.rs` | `lan_client` | Manual. Windows cliente real con invitación temporal del anfitrión macOS en LAN privada. |
| `src/remote_tests.rs` | `lan_host` | Manual. Mac anfitrión real con cliente Windows en LAN privada. |
| `src/sandbox.rs` | `real_sbx_claude_policy_and_diff_lifecycle` | Manual. Docker y sbx v0.55.0, imagen Claude fijada, sin cuota API. |
| `src/sandbox.rs` | `real_sbx_claude_single_paid_turn` | Manual. Docker, sbx v0.55.0 y secreto de ensayo. Turno facturable con aprobación expresa. |
| `src/sandbox.rs` | `real_sbx_isolation_lifecycle` | Manual. Docker y sbx reales, microVM y proyecto sintético, sin modelo. |
| `src/studio/design.rs` | `captures_real_local_page_at_the_requested_size` | Manual. Chrome instalado y servidor temporal en loopback. |
| `src/tools.rs` | `real_tools` | Manual. Comprueba presencia y estado de las CLI instaladas, sin ejecutar turnos. |
| `src/updates.rs` | `release_artifacts_verify` | CI Installers. Valida la firma del actualizador con artefactos y clave pública de distribución. |
| `tests/updater_download.rs` | `published_updater_downloads_all_targets` | CI Verify Updater, con release publicada. Descarga y valida las firmas en los destinos soportados. |

El presupuesto de H5 exige evidencia nativa y ejecución en el entorno pertinente. El cotejo del inventario y los bancos internos cubren trazabilidad y regresiones. La evidencia de cada prueba manual debe adjuntarse a su requisito.

## Verificación local en Windows

El 16 de diciembre de 2026 se ejecutaron los tres informes y el ciclo del Administrador de credenciales sobre `c923f34`. Los cuatro casos pasaron. El binario de pruebas de biblioteca para Windows enumeró 29 exclusiones según sus opciones de compilación. El inventario cotejó las 36 marcas del árbol. También se ensayó el cotejo con una exclusión nueva y una fila obsoleta. En ambos casos devolvió un error.

| Banco OA-H3 en 28 casos sintéticos | Contexto máximo estimado (bytes ÷ 4) | Mediana de preparación | p95 de preparación |
| --- | ---: | ---: | ---: |
| `off` | 923 | 10,61 ms | 13,40 ms |
| `sombra` | 923 | 15,81 ms | 20,38 ms |
| `on` | 923 | 15,84 ms | 20,51 ms |

Para conservar el JSON del banco, definir `OA_H3_OUT` con una ruta temporal y `OA_COMMIT` con el SHA probado antes de ejecutar `capabilities::oa_banco_h3::oa_h3_banco_comparado`. Las cifras miden la preparación en este equipo con repositorios sintéticos. La sombra con 50 encargos reales, el banco B con proveedores y los pilotos en proyectos reales siguen pendientes en [G-OA3](../transformacion/OA_H3_EVIDENCIAS_G-OA3.md#6-estado-de-g-oa3-174).
