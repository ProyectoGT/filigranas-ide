# Validación de Migración SQLite v7 → v8 · H4.10

- **Sesión:** H4.10 (`sesion/h4-certificacion`)
- **Fecha de ejecución:** 2026-12-08 (UTC `00:30:47Z`)
- **Base v7 real de origen:** `origin/main @ a83bb8a` (`SCHEMA_VERSION = 7`)
- **Destino v8 evaluado:** `sesion/h4-certificacion` sobre `sesion/transformacion-h4 @ 90ace13` (`SCHEMA_VERSION = 8`)
- **Suite nueva de pruebas:** `src-tauri/src/migracion_v8_tests.rs` (registrada bajo `#[cfg(test)]` en `src-tauri/src/lib.rs`)
- **Evidencia de ejecución (fuera de Git):**
  - Log real: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\migracion-v8-real.log`
  - Captura PNG del log real: `C:\Users\marcm\AppData\Local\Filigranas-H4-evidence\migracion-v8-ejecucion.png`

> **Nota sobre datos:** Todas las pruebas se ejecutaron exclusivamente sobre bases sintéticas desechables en directorio temporal. **No se abrió ni copió la base real del usuario.**

---

## 1. Matriz de pruebas ejecutadas y resultados reales

### 1.1 Ensayo cruzado real `origin/main @ a83bb8a` (v7) → `sesion/h4-certificacion` (v8) → restauración en `origin/main @ a83bb8a`

Se compiló y ejecutó el código real de `origin/main @ a83bb8a` en un worktree temporal aislado (eliminado al concluir) para crear una base v7 auténtica con:
- **Proyectos y sesiones:** 2 proyectos (`/proyectos/alpha`, `/proyectos/beta`), 2 sesiones (`claude`, `codex`) y 2 historiales en `chat_history`.
- **Tareas:** 1 plan (`task_plans`), 2 tareas (`tasks`) y 2 vínculos (`task_sessions`).
- **Brain:** 2 entradas (`brain_entries`) y 1 borrador (`brain_inferences`).
- **Aprobaciones y automatización:** 2 modos en `session_permission_modes`, 1 raíz y 1 acción en `automation_*`, 1 vínculo y 1 aprobación en `dokploy_*`, 1 sesión y 1 aprobación en `qa_*`.
- **Remote:** 1 invitación (`remote_invites`), 2 dispositivos (`remote_devices`: 1 heredado no-mTLS + 1 `spki:` mTLS), 1 lease (`remote_leases`) y 2 grants (`remote_device_projects`).
- **Tokens heredados en `settings` (sintéticos):** `dokploy.api_token`, `dokploy.token.staging-eu`, `cloudflare.api_token` y `ui.theme`.
- **Capturas de Studio de varios MiB:**
  - `design_shots #1`: PNG RGBA `800×760` de **2 433 013 bytes (~2,32 MiB)**, SHA-256 `509b1cd6da2f794590b7c7f0155eea9937a722d660c5f4ab3d97f9243a85e864`.
  - `design_shots #2`: PNG RGBA `900×840` de **3 025 138 bytes (~2,88 MiB)**, SHA-256 `58586f8bd558e3dc11bc8242243dabb73a1df090027bd4d914dab53e8e227bae`.
  - `design_references #1`: BLOB de **1 250 000 bytes (~1,19 MiB)** + 1 registro en `studio_artifacts`.
  - **Total Studio BLOBs en v7:** `6 708 151` bytes (~6,40 MiB).
- **WAL pendiente sin checkpoint:** `wal_pending_sentinel = presente-solo-en-wal-v7` retenido con un lector abierto (`filigranas.db-wal` de **8 272 bytes** antes de migrar).

| Fase | Código ejecutado | Resultado real | Detalle verificado |
|---|---|---|---|
| **Fase 1** | `origin/main @ a83bb8a` (`db::open`) | **APROBADO** (`2,13 s`) | Base v7 real creada (`user_version = 7`), `wal_bytes = 8272`, 2 PNGs (5 458 151 B total) + resto de tablas sintéticas |
| **Fase 2** | `sesion/h4-certificacion` (`db::open` + `migrate_external_v7_db_and_prepare_restore`) | **APROBADO** (`0,86 s`) | Migración a `user_version = 8`, `integrity_check = ok`, `foreign_key_check` vacío, 100 % conteos y SHA-256 idénticos antes y después, 1 copia `.pre-v8-*.sqlite3` completa y legible con WAL incluido |
| **Fase 3a** | `origin/main @ a83bb8a` (`db::open` sobre copia `.pre-v8-*.sqlite3` restaurada) | **APROBADO** (`0,78 s`) | `restored_open = ok`, `user_version = 7`, `integrity_check = ok`, `foreign_key_check` vacío, `wal_pending_sentinel` y `dokploy.api_token` intactos, SHA-256 exacto de ambos PNGs (`2 433 013 B` y `3 025 138 B`) |
| **Fase 3b** | `origin/main @ a83bb8a` (`db::open` directamente sobre la base v8 migrada) | **APROBADO** (rechazo limpio) | Rechaza sin modificar ni respaldar: `"versión SQLite 8 no compatible (máximo 7)"` |

### 1.2 Suite automatizada en `src-tauri/src/migracion_v8_tests.rs` (5 pruebas en CI)

Ejecución: `cargo test --manifest-path src-tauri/Cargo.toml --lib migracion_v8_tests -- --nocapture` → **5 passed; 0 failed; 1 ignored (`6,67 s`)**.

| Prueba | Qué comprueba | Resultado |
|---|---|---|
| `v7_to_v8_full_synthetic_profile_preserves_data_wal_and_studio_blobs` | Base v7 poblada completa (> 5 MiB PNG + WAL pendiente), copia `.pre-v8-*.sqlite3` completa y legible (`0o600` en Unix), `integrity_check`, `foreign_key_check`, conteos y SHA-256 exactos antes/después, columnas e índice único v8 | **OK** |
| `v7_to_v8_is_idempotent_on_reopen_and_repeated_migration` | Reabrir 2 veces en v8 sin crear copias redundantes ni alterar datos; repetir `integrations::migrations::run` de forma idempotente | **OK** |
| `v7_to_v8_aborts_cleanly_when_backup_fails_or_destination_is_unwritable` | Fallo al reservar copia de seguridad (simulación de disco lleno / destino sin permiso de escritura; `0o500` en Unix): aborta antes de tocar SQLite, `user_version` queda en 7, 0 copias parciales | **OK** |
| `v7_to_v8_rolls_back_atomically_on_mid_migration_failure_and_simulated_crash` | (A) Colisión inyectada a mitad de v8 tras `add_columns`: rollback atómico completo (`user_version = 7`, 0 columnas parciales, copia previa conservada). (B) Corte abrupto sin commit (simulación de caída eléctrica / `SIGKILL`): SQLite revierte a v7 íntegro y una reapertura posterior migra limpiamente a v8 | **OK** |
| `v7_backup_restore_recovers_externalized_tokens_and_studio_blobs_for_main_v7` | Tras migrar a v8 y externalizar un token al llavero OS + un PNG de > 2 MiB a disco (`artifacts/<sha256>`, dejando `X''` en SQLite), restaurar `.pre-v8-*.sqlite3` recupera íntegramente ambos en SQLite para `main` (v7) | **OK** |

---

## 2. Semántica de vuelta a v7 (`main`) con datos externalizados fuera de SQLite

La transacción SQLite de `db::open` es atómica solo sobre SQLite. En H4 existen dos familias de datos que salen de SQLite tras migrar a v8 (además de la revocación de dispositivos Remote no-mTLS):

| Dato externalizado | Qué ocurre en v8 | Qué ocurre al restaurar `.pre-v8-*.sqlite3` y volver a `main` (v7) | Limpieza recomendada al volver a v7 |
|---|---|---|---|
| **Tokens heredados** (`settings`: `dokploy.api_token`, `dokploy.token.*`, `cloudflare.api_token`) | Se trasladan al llavero OS (`Filigranas IDE/<integración>/<nombre>`) y se borran de `settings` | La copia `.pre-v8-*.sqlite3` se tomó **antes** de migrar, por lo que **conserva los valores originales en `settings`** y `main` (v7) vuelve a leerlos sin pérdida. Las entradas ya escritas en el llavero OS quedan como credenciales huérfanas | Opcionalmente borrar las entradas `Filigranas IDE/dokploy/*` o `cloudflare/*` en Credential Manager (Windows) / Acceso a Llaveros (macOS) si no se volverá a v8 |
| **Capturas Studio > 64 KiB** (`design_shots.png`, `design_references.bytes` — diseño acordado con H4.8) | `studio::migrate_h4` hace solo DDL aditivo; `studio::extract_legacy_blobs` corre **fuera** de la transacción por fila (temp + `sync_all` + rename + SHA-256 antes de `X''`) | La copia `.pre-v8-*.sqlite3` **conserva los BLOBs PNG íntegros** en SQLite; `main` (v7) los lee sin pérdida. Los ficheros ya extraídos en `<perfil>/artifacts/<sha256>` quedan como huérfanos inocuos en disco | Borrar `<perfil>/artifacts/` solo si se abandona definitivamente v8 y se confirma que la base restaurada v7 funciona |
| **Dispositivos Remote heredados** (`remote_devices` no-mTLS en H4.2) | `remote_pairing::migrate_h4` marca `revoked_at` en tokens no `spki:` y limpia sus `remote_leases` | La copia `.pre-v8-*.sqlite3` conserva los registros y leases v7 intactos | Ninguna adicional |

---

## 3. Hallazgos de migración reportados a sus propietarios

Ninguno bloquea el cierre de H4.10 ni modifica código ajeno desde esta rama; se dejan registrados para los propietarios de `db.rs` (H4.7) y `dokploy.rs` (H4.5):

1. **`src-tauri/src/db.rs` (`backup_database_snapshot`, líneas 95–107 · propietario H4.7):**
   - `let file = options.open(&backup)?;` mantiene abierto el handle `file` hasta el final de la función. Si `VACUUM main INTO ?1` falla (p. ej. disco lleno a mitad de copia), `std::fs::remove_file(&backup)` en línea 106 se ejecuta con `file` todavía abierto. En Windows, eliminar un archivo con handle abierto puede fallar silenciosamente (`let _ =`) y dejar un archivo `.sqlite3` vacío huérfano.
   - **Recomendación:** hacer `drop(file);` explícito antes de `if result.is_err() { let _ = std::fs::remove_file(&backup); }`.
2. **`src-tauri/src/dokploy.rs` (`migrate_h4` en `origin/sesion/h4-dokploy` · propietario H4.5):**
   - `dokploy::migrate_h4` invoca `let _ = migrate_legacy_tokens(conn);` dentro de la transacción v8. Si un paso posterior falla y SQLite revierte, la escritura al llavero OS no se revierte (y `let _ =` silencia posibles fallos del llavero).
   - **Recomendación:** mantener `dokploy::migrate_h4` como DDL puro aditivo (como se acordó con H4.8 Studio) y ejecutar `migrate_legacy_tokens` tras `db::open` de forma idempotente y con registro explícito de error.

---

## 4. Procedimiento de ensayo sobre una copia de la base real del usuario (SOLO con autorización explícita)

> **Prohibición vigente:** Este procedimiento **no se ha ejecutado**. Solo puede ejecutarse si el usuario autoriza expresamente realizar una copia aislada de su perfil.

1. **Cerrar Filigranas** completamente para que no haya escritores activos sobre el perfil real.
2. **Crear una copia coherente en carpeta temporal aislada** (nunca modificar el archivo original ni copiar solo `.db` olvidando `-wal` y `-shm`):
   ```powershell
   $origen = "<RUTA_PERFIL_USUARIO>\filigranas.db"
   $ensayo = Join-Path $env:TEMP ("filigranas-ensayo-usuario-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
   New-Item -ItemType Directory -Path $ensayo -Force | Out-Null
   # Copiar .db, -wal y -shm si existen (en solo lectura sobre origen)
   foreach ($suffix in @("", "-wal", "-shm")) {
     $src = "$origen$suffix"
     if (Test-Path $src) { Copy-Item $src (Join-Path $ensayo ("filigranas.db$suffix")) -Force }
   }
   ```
3. **Ejecutar el ensayo cruzado contra la copia aislada** (sin abrir la app con el perfil real):
   ```powershell
   $env:CARGO_PROFILE_TEST_DEBUG=0; $env:CARGO_INCREMENTAL=0; $env:CARGO_BUILD_JOBS=2
   $env:FILIGRANAS_MIGRATION_V8_DB = Join-Path $ensayo "filigranas.db"
   cargo test --manifest-path src-tauri/Cargo.toml --lib migracion_v8_tests::migrate_external_v7_db_and_prepare_restore -- --ignored --nocapture
   ```
4. **Verificar:**
   - Salida `CROSS_V7_TO_V8 ok=true` con 0 diferencias de conteos/SHA-256.
   - `PRAGMA integrity_check = ok` y `PRAGMA foreign_key_check` vacío tanto en la base migrada como en `.pre-v8-*.sqlite3`.
   - Opcionalmente abrir `$ensayo\restored-for-main-v7.db` en solo lectura con `origin/main` para confirmar compatibilidad de vuelta.
5. **Limpieza obligatoria tras el ensayo:**
   ```powershell
   Remove-Item -Recurse -Force $ensayo
   ```
   No guardar nunca capturas, trazas ni contenidos de la base real del usuario en el repositorio.
