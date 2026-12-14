# Validación v4.1 · Coautoría de modelos y procedencia verificable (LAR-CA-01..10)

- **Fecha:** 2026-12-14
- **Base:** `origin/main` @ `d0e5d9f84767b3e0c026daafdff7fac34ee450c2`
- **Rama:** `BilalGates/v41-coautoria-lar-ca`
- **Refs:** #173 #175 #170 (no se cierran)
- **Requisitos:** RF-18, LAR-CA-01..LAR-CA-10, DEC-05, CA-04, CA-07 y CA-08.
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`, esfuerzo medio).
- **Alcance:** backend Rust y contratos IPC. Archivos: `src-tauri/src/delivery/{coauthor,larry,github,mod}.rs`, el registro en `generate_handler![]` de `src-tauri/src/lib.rs`, `src/ipc.ts`, `src/mock.ts`, `src-tauri/tests/coautoria_lar_ca/casos.rs` y este documento. No se tocan `package.json`, `pnpm-lock.yaml`, `src/next3/`, `src-tauri/src/db.rs` ni `src-tauri/tests/escritorio_nucleo_v41/`. No se crea ninguna `.app`.

> **Política operativa del repositorio:** los commits del equipo de Filigranas siguen usando solo la cuenta del usuario, sin `Co-authored-by`, hasta que el usuario decida lo contrario. Este trabajo implementa el **requisito de producto** de Larry para los proyectos de los usuarios. No cambia esa política.

## 1. Modelo de datos (`migrate_github`)

| Tabla | Contenido | Lo que no guarda (LAR-CA-10) |
|---|---|---|
| `commit_provenance` | Una fila por archivo atribuible: `project`, `checkout`, `provider`, `model` (NULL si se desconoce) y `model_known`. También `session_id`, `task_id`, `run_id`, la ruta relativa `path`, `consumed_oid` y `recorded_at`. | Prompts, tokens, rutas absolutas o personales, ni el contenido de los chats. Los campos con secretos se rechazan. Las rutas tienen que ser relativas y sin `..`. |
| `coauthor_identities` | `(provider, model_pattern) → (display_name, email, enabled, is_default)`. El patrón puede ser exacto, un prefijo con `*` o `*`. `{model}` en el nombre se sustituye por el modelo efectivo. | Cuentas humanas o correos inventados. |
| `commit_attribution` | El modo de cada commit creado o verificado (`ai`, `manual`, `confirmed`, `unverified` o `native`) y los coautores esperados. | — |

Las migraciones son aditivas, idempotentes (`CREATE … IF NOT EXISTS`) y corren dentro del `SAVEPOINT migrate_github` que ya existía. Las identidades por defecto se siembran con `INSERT OR IGNORE`, así que nunca pisan la configuración del usuario.

## 2. Matriz LAR-CA

| ID | Estado | Evidencia | Prueba |
|---|---|---|---|
| LAR-CA-01 | implementado (backend) | `coauthor.rs::record_provenance`. Si el modelo no se revela (`None`, `unknown`, `desconocido`…), se guarda NULL con `model_known=0` y no se inventa. | `caso_06` (modelo desconocido), `caso_11` (rechazo de secretos y rutas) |
| LAR-CA-02 | implementado (backend) | Hay un trailer `Co-authored-by: NAME <EMAIL>` por cada identidad distinta, detrás de una línea en blanco. El autor Git se mantiene. `jev`, `typesafe` y `type-safe` se rechazan como proveedor o identidad. La procedencia registra solo a quien contribuye: un revisor no deja procedencia. | `caso_01` (autor humano intacto), `caso_02`, `caso_11` (Jev rechazado) |
| LAR-CA-03 | implementado (backend); **DEC-05 abierto** | `identities`, `save_identity` y `reset_identities`. Los valores por defecto están **desactivados** y usan correos `.invalid` (RFC 2606). No se puede activar uno sin cambiar antes el correo. | `identidades_por_defecto_son_marcadores_configurables` |
| LAR-CA-04 | implementado (backend); UI pendiente | `preview_for` devuelve `subject`, `body`, `coauthors`, `manualNoAi`, `needsHumanConfirmation`, `reasons`, `staged`, `unattributed` y `message`. Deduplica por correo sin distinguir mayúsculas y conserva los coautores previos. | `caso_02`, `caso_03` |
| LAR-CA-05 | implementado (backend) | Solo cuenta `git diff --cached --name-only` cruzado con la procedencia de ese `project`+`checkout`. Si no hay procedencia o identidad, marca `needsHumanConfirmation`. En `larry_commit` con `coauthorship` explícito, el commit no se crea sin `humanConfirmed`. Los llamadores anteriores (`coauthorship = null`) crean el commit, pero queda `unverified` con un aviso en `notes`. | `caso_04`, `caso_06`, `ca_04_aislamiento…` |
| LAR-CA-06 | parcial | Validador común `validate_outgoing`, que se ejecuta en Larry antes de cada commit. El hook `commit-msg` gestionado y opcional (`install_hook`) exige consentimiento expreso, nunca sobrescribe un hook existente y respeta `core.hooksPath` mediante `git rev-parse --git-path`. **N/V:** verificación en CI y protección de rama. | `lar_ca_06_hook_gestionado…` |
| LAR-CA-07 | implementado (helper + IPC) | `merge_trailers` y `reconcile_messages` conservan `Signed-off-by`, los `Co-authored-by` previos y el resto de trailers. Larry nunca hace `amend`, rebase ni squash: el helper sirve a esos caminos cuando los ejecuta el usuario o un agente. | `caso_03`, `caso_08` (amend), `caso_09` (squash) |
| LAR-CA-08 | implementado (backend) | Tras crear cada commit, Larry lee el mensaje real del objeto (`git cat-file commit`) con `verify_head_message`. Si falta un trailer o aparece un secreto, se detiene sin declarar éxito. `verify_commit` comprueba commits externos o nativos y nunca inventa un modelo: un commit sin procedencia queda `incumple`. | `caso_01`, `caso_07`, `caso_10` |
| LAR-CA-09 | implementado (backend) | `manualNoAi` registra `manual` sin trailer de IA. Si hay procedencia de IA en lo preparado, se rechaza. La falta de procedencia nunca se convierte en «manual» por defecto. | `caso_05`, `caso_06` |
| LAR-CA-10 | implementado (backend) | `scrub` redacta tokens (`ghp_`, `github_pat_`, `sk-ant-`, `sk-`, `xox[bp]-`, `glpat-`, `AKIA…`), credenciales `clave=valor` y `Bearer`, claves privadas, líneas de prompt y rutas personales (`/Users/`, `/home/`, `C:\Users\`). `~/` no revela el usuario y no se redacta en mensajes, aunque se rechaza como ruta de procedencia. La vista previa redacta y lo explica; Larry rechaza el commit. | `caso_11` |

**Aislamiento (CA-04):** la procedencia se consulta siempre por `project` + `checkout` + ruta. El mismo `a.rs` en otro proyecto u otro checkout no hereda coautores (`ca_04_aislamiento_entre_proyectos_y_checkouts`).

**Commit firmado:** Larry no toca firmas (`commit.gpgsign` y `-S` siguen la configuración del usuario) y no reescribe la historia publicada. **N/V:** no hay prueba con firma real porque no hay claves en el entorno de prueba.

## 3. Contratos IPC nuevos

| Comando Rust | Wrapper (`src/ipc.ts`) | Devuelve |
|---|---|---|
| `delivery_record_provenance(project, session, input)` | `coauthorship.recordProvenance` | número de archivos registrados |
| `delivery_coauthor_identities()` | `coauthorship.identities` | `CoauthorIdentity[]` |
| `delivery_save_coauthor_identity(identity)` | `coauthorship.saveIdentity` | `CoauthorIdentity[]` |
| `delivery_reset_coauthor_identities()` | `coauthorship.resetIdentities` | `CoauthorIdentity[]` (los valores por defecto) |
| `delivery_preview_coauthors(project, session, subject, body, manualNoAi)` | `coauthorship.preview` | `CoauthorPreview` |
| `delivery_verify_commit_policy(project, session, rev)` | `coauthorship.verifyCommit` | `CommitPolicyVerification` (`conforme`, `manual`, `pendiente` o `incumple`) |
| `delivery_reconcile_trailers(base, others)` | `coauthorship.reconcileTrailers` | mensaje reconciliado |
| `delivery_coauthor_hook_install(project, session, consent)` | `coauthorship.installHook` | `CoauthorHookOutcome` |
| `larry_commit(…, coauthorship?)` | `larry.commit(…, coauthorship = null)` | `LarryOutcome` con `notes` |

La compatibilidad se mantiene: `Commit { message, files }` no cambia. El parámetro `coauthorship` es opcional y `Outcome.notes` es aditivo. Los simuladores de `src/mock.ts` devuelven marcadores desactivados y una vista previa que exige confirmación: nunca inventan coautores.

## 4. Puntos abiertos de DEC-05

1. El correo concreto de cada modelo: una cuenta documentada o autorizada, o un correo sin cuenta de GitHub. Hoy son marcadores `configura-*@coautoria.invalid` desactivados.
2. Si se quiere un trailer específico para los commits manuales (LAR-CA-09). Por ahora no se emite ninguno.
3. Qué hacer con los modelos sin cuenta asociada. Hoy se exige confirmación humana y no se emite trailer.
4. Si la política se aplica también a los commits del propio repositorio de Filigranas. Hoy no: los commits del equipo siguen sin `Co-authored-by`.

## 5. Comandos y resultados reales

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib delivery::` | 91 pasan, 0 fallan, 4 ignoradas (ya existían; ninguna de este trabajo) |
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | 855 pasan, 0 fallan, 34 ignoradas (ya existían) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | sin avisos |
| `pnpm install --frozen-lockfile && pnpm build` | correcto |
| `node --experimental-strip-types --test tests/ipcParity.test.ts tests/ipcContract.test.ts` | 4 pasan, 0 fallan |

Pruebas de `src-tauri/tests/coautoria_lar_ca/casos.rs` (15, sin `#[ignore]`): `caso_01`..`caso_11`, `ca_04_aislamiento_entre_proyectos_y_checkouts`, `identidades_por_defecto_son_marcadores_configurables`, `reconciliacion_y_formato_de_trailers` y `lar_ca_06_hook_gestionado_con_consentimiento_y_sin_sobrescribir`. Usan SQLite en memoria y repositorios Git temporales.

## 6. Límites (N/V)

- **UI editable pendiente:** falta la vista previa, la edición de coautores y la confirmación en `src/next3/views/Tools.tsx`, y la pantalla del mapa de identidades. `src/next3/` estaba fuera de la reserva.
- **Registro automático de procedencia** desde las sesiones reales de Claude, Codex u OpenCode: el comando existe, pero los proveedores todavía no lo llaman al terminar cada turno.
- **Asociación con perfiles de GitHub:** depende de DEC-05 y de que el correo sea válido para una cuenta. No se ha verificado contra GitHub.
- **Hooks con proveedores reales y CI:** el hook es local y `--no-verify` lo omite. Faltan la verificación de trailers en CI y la protección de rama.
- **Cherry-pick y merge:** `reconcile_messages` sirve igual para ambos, pero no hay prueba específica. Tampoco la hay con un commit firmado real.
