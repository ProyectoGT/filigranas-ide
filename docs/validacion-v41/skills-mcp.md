# Validación v4.1: skills, MCP y extensiones (RF-11 · CA-08)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-skills-mcp-rf11`
- **Issues:** Refs #172 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`). El esfuerzo Medium viene del encargo y no se puede comprobar desde la sesión.
- **Alcance:** solo backend Rust (`capabilities.rs`, `skills.rs`). Las pruebas usan SQLite en memoria y carpetas temporales. No se usa la red, no se abre ningún perfil real y no se crea ninguna `.app`.

Criterio de RF-11 en el contrato: activar una skill o un MCP solo para una tarea, no enviarlo a otra, y que una extensión instalada o deshabilitada respete sus permisos.

## 1. Defectos encontrados y corregidos

Cada defecto se demostró con su prueba en rojo antes de corregirlo.

| # | Defecto | Prueba que falló antes | Corrección |
|---|---|---|---|
| D1 | `resolve()` buscaba la compatibilidad con el nombre literal del motor. Si se llamaba con `opencode` o `devin`, `providers` no tenía esa clave y la extensión quedaba bloqueada con «incompatible con opencode». En cambio, `prepare()` y `capabilities_session()` convertían esos motores en `agy` antes de llamar. El resultado dependía de quién llamaba | `acp_engines_resolve_like_the_turn_that_injects_them`: `opencode: incompatible con opencode`, `blocked` ≠ `selected` | `engine_key()` (`capabilities.rs:138`) es la única regla para obtener la clave de compatibilidad: los motores de `acp::ENGINES` usan `agy`. La aplican `Manifest::provider`, `prepare` y `capabilities_session`. No se añade ningún transporte MCP: una extensión con `agy: none` sigue bloqueada en los tres motores ACP |
| D2 | `import_local` leía `SKILL.md` siguiendo enlaces simbólicos y aceptaba archivos de más de 2 MB. Después el recorrido descartaba ese archivo, porque era un enlace o porque superaba el tamaño, y la importación terminaba bien con una extensión sin núcleo. Además, el nombre salía de un archivo de fuera de la carpeta | `local_import_rejects_an_entry_that_is_a_link_or_too_large`: «un SKILL.md enlazado no se importa» | Antes de leerlo se comprueba con `symlink_metadata` que `SKILL.md` es un archivo normal de 2 MB como máximo. Si no lo es, la importación se rechaza |
| D3 | `ignored_fields` no reconocía las claves YAML entre comillas (`"disallowed-tools":`, `'permissions':`). Esos campos nunca se leían, pero el registro no avisaba de ellos | `frontmatter_fields_cannot_escalate_permissions`: faltaban `disallowed-tools` y `permissions` | Se quitan las comillas de la clave antes de compararla |

No hacía falta cambiar `capabilities/tests.rs`: las pruebas existentes siguen pasando.

## 2. Revisión sin defectos

- **Aislamiento por sesión.** `capability_requests` y `session_capabilities` usan `session_id` como clave, con `ON DELETE CASCADE` y `foreign_keys=ON`. La política de ámbito `session:{id}` solo se consulta para esa sesión (`effective_policy`, l. 237). Las sesiones no se borran en producción y la aplicación no crea políticas de ámbito de sesión (solo las pruebas). Por eso no hay restos que un id de sesión reutilizado pueda heredar.
- **Aislamiento entre proyectos.** El ámbito del proyecto es la ruta exacta, sin prefijos, tanto en `extension_policies` como en `skill_assignments`. Si el proyecto está vacío, la consulta salta ese nivel.
- **Precedencia.** En `capabilities`, de más a menos específico: sesión, proyecto y rol, proyecto, global y rol, global, manifiesto. En `skills::methods`: proyecto, global, matriz por defecto.
- **Orden de bloqueos en `resolve`.** Una extensión desactivada por política se bloquea aunque se pida expresamente. Si no lo está, la extensión se bloquea en este orden: motor incompatible, `enabled = 0`, error de instalación, permisos sensibles sin aprobar. Las obligatorias bloqueadas generan un aviso, pero nunca se inyectan.
- **Aprobaciones.** `approve` exige el `content_digest` que vio el usuario y solo admite permisos que la extensión declara. `record_install` y `extensions_rollback` usan `carried_approvals`, que vacía las aprobaciones si cambia el contenido.
- **Integridad.** `build` solo inyecta el núcleo después de verificarlo con `read_verified`, que comprueba el SHA-256 en cada turno. Si el contenido se manipuló, el estado pasa a `failed` y no se inyecta nada. `materialize` vuelve a comprobar cada hash al copiar al almacén, de modo que un cambio del origen después de importar no altera la copia.
- **Importación local.** Se excluyen los enlaces simbólicos (archivos y carpetas), las rutas ocultas (`.`) y `node_modules`. Los archivos de más de 2 MB se omiten. Hay un límite de 250 archivos y 12 MB. Los scripts se marcan como `executable`, lo que exige aprobar `exec:scripts`. El manifiesto importado declara solo `context`, la política `manual` y la evidencia `manual`. Los campos de `IGNORED_FIELDS` no se leen nunca y solo se avisan.

## 3. Matriz de cobertura

Las pruebas nuevas están en `src-tauri/tests/skills_mcp_rf11/` y se enlazan con `#[cfg(test)] #[path]`: `mod.rs` desde `capabilities.rs` y `skills.rs` desde `skills.rs`. `lib.rs` no se modifica. Ninguna lleva `#[ignore]`.

| Prueba | Qué cubre |
|---|---|
| `a_session_request_is_injected_only_in_that_session` | Una solicitud de A1 se inyecta solo en A1, no en A2 (mismo proyecto) ni en B1 (otro proyecto). Una política de sesión solo actúa en su sesión. El tipo asignado a una sesión no afecta a las demás |
| `precedence_is_global_then_project_then_session_and_projects_stay_apart` | Una política global obligatoria llega a A y a B. `disabled` en A no afecta a B. La sesión prevalece solo para sí misma. Proyecto y rol prevalece sobre global. Se comprueba el ámbito que devuelve `effective_policy` |
| `disabled_installation_is_blocked_even_if_mandatory_and_requested` | Con `enabled = 0`, la extensión queda bloqueada aunque sea obligatoria y se pida, y se avisa al agente. Con `disabled` de proyecto ocurre lo mismo |
| `mcp_and_network_permissions_need_an_approval_bound_to_the_content` | Una extensión `mcp` con `mcp` y `net` sin aprobar queda bloqueada. Se rechaza una huella incorrecta o un permiso no declarado. Con una aprobación parcial sigue bloqueada. Con la aprobación completa se carga. Una versión con contenido distinto pierde la aprobación y queda bloqueada (`carried_approvals`) |
| `tampered_store_content_is_never_injected` | Si el núcleo del almacén se manipula, ni el texto original ni el inyectado llegan al agente. El estado es `failed`, con «integridad alterada» |
| `acp_engines_resolve_like_the_turn_that_injects_them` | D1: `resolve` y `prepare` coinciden en `opencode`, `agy` y `devin`. Con `agy: none`, la extensión queda bloqueada en los tres motores |
| `local_import_skips_hidden_files_node_modules_symlinks_and_oversized_files` | Se excluyen archivos ocultos, `node_modules`, archivos y carpetas enlazados y archivos de más de 2 MB. El script queda como `executable` y exige `exec:scripts`. La copia del almacén no cambia si cambia el origen. `read_verified` detecta la manipulación |
| `local_import_enforces_the_file_count_limit` | Con 251 archivos la importación se rechaza |
| `local_import_rejects_an_entry_that_is_a_link_or_too_large` | D2 |
| `frontmatter_fields_cannot_escalate_permissions` | D3. Los 8 campos de `IGNORED_FIELDS`, incluidas claves entre comillas, `hooks.*`, mayúsculas y CRLF, se detectan y no amplían permisos, motores ni política. Una clave en el cuerpo, fuera del frontmatter, no se cuenta |
| `skills::…::project_overrides_win_over_global_and_never_cross_projects` | En los métodos internos, el proyecto prevalece sobre global sin afectar a otros proyectos ni a rutas con el mismo prefijo, y sin afectar a otro rol. Al volver a heredar solo se quita la excepción |

## 4. Verificación

| Comando | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | Correcto: 724 superadas, 0 fallidas y 34 ignoradas. Las ignoradas ya existían y no son de este cambio. Las 11 nuevas pasan |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Correcto, sin avisos |
| `pnpm install --frozen-lockfile` y `pnpm build` | Correcto: lockfile sin cambios y build terminado con código 0 |

## 5. Límites (N/V)

- **Descargas de GitHub** (`import_github`, `extensions_install`, `extensions_update`): necesitan la red y no se ejecutaron. La validación de repositorio, referencia y ruta, y la comprobación de hash en `materialize`, se cubren solo a través de la ruta local.
- **Servidores MCP externos:** no se arrancó ninguno. RF-11 queda cubierto en la resolución e inyección de contexto, los permisos y las aprobaciones. El transporte MCP real por motor no se verificó.
- **`extensions_rollback`, `extensions_enable`, `extensions_uninstall` e `extensions_import`** dependen de `AppHandle`. Se validó su lógica: `carried_approvals`, `enabled = 0` en la tabla e `ignored_fields`. Los comandos Tauri completos no se ejecutaron.
- **UI** (`Tools.tsx`, gestión y exportación): queda fuera del alcance, que es solo backend.
- **Exportación de extensiones:** no hay ningún comando de exportación en `capabilities.rs`. La parte «importar/exportar» de RF-11 sigue N/V.
- **Esfuerzo del modelo:** no se puede comprobar desde la sesión.
