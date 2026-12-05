# ADR-002 · Arquitectura de Engineering Mode, autoridad documental y persistencia

**Fecha:** 2026-12-05  
**Base verificada:** `48134ab` (`origin/main`, PR `#128`, cierre local v1.3)  
**Relación:** Extiende [ADR-001](../consolidacion/ADR-001_RUNTIME.md) sin crear un segundo runtime ni una segunda base de datos.  
**Estado:** Aceptada para AE0/AE1 (reversible antes de migraciones con usuarios reales).

---

## 1. Contexto

Engineering Mode introduce un contrato de ingeniería vivo (modos de trabajo, perfil de riesgo, revisiones de alcance, requisitos, criterios de aceptación, decisiones/ADRs, evidencias inmutables y gates derivados) dentro del Workspace de Filigranas.

En `48134ab`, el núcleo local v1.3 ya dispone de:
- Runtime único en `AppState` (`src-tauri/src/lib.rs`) con SQLite WAL + `foreign_keys=ON` + `secure_delete=ON` + `PRAGMA user_version = 2` (`src-tauri/src/db.rs`).
- Multi-workspace y reservas de escritor (`work.rs`, `writer_lease.rs`), bandeja de ideas (`inbox.rs`), tareas DAG (`tasks.rs`), ejecución y presupuestos (`runs.rs`, `automation.rs`, `context_economy.rs`, `handoff_tx.rs`), Studio (`studio_artifacts.rs`), revisión cruzada por SHA (`cross_review.rs`), aprobación por SHA (`approval.rs`, `larry.rs`) y memoria (`brain.rs`).

## 2. Decisiones tomadas

### 2.1 Autoridad única y sincronización con Git/Markdown (`AE-05`, `AE-06`, `AE-30`)
- **Autoridad operativa:** SQLite gestionada por el runtime Rust (`src-tauri/src/engineering.rs`) es la única fuente de verdad para modos, perfiles de riesgo, revisiones, estados de requisitos/criterios, decisiones, evidencias y gates.
- **Git / Markdown como fuente y snapshot:** los documentos Markdown del repositorio se importan conservando ruta, hash SHA-256 y referencia de origen. Una edición externa nunca sobrescribe en silencio una revisión activa: se importa como una nueva propuesta (`proposed`) con verificación de `expected_revision_id` (concurrencia optimista).
- **Acotación de round-trip (`AE-06`):** en v1.0/v1.1 no se implementa un reconciliador bidireccional de Markdown arbitrario. La exportación genera Markdown estructurado con encabezados/anclajes canónicos por ID estable (`REQ-*`, `CRIT-*`, `ADR-*`) más manifiesto JSON estructurado opcional; la importación extrae determinísticamente esos bloques y conserva el texto no estructurado como anexo original.

### 2.2 Modelo de dominio mínimo de AE1 (`AE-29`, `AE-31`)
Se incorporan tablas aditivas idempotentes (`CREATE TABLE IF NOT EXISTS`) en `src-tauri/src/engineering.rs`, invocadas desde `db::open` bajo `foreign_keys=ON` y `PRAGMA integrity_check`:
- `engineering_workspace_state`: modo (`exploration | direct | engineering`) y perfil de riesgo (`light | standard | critical`) por `(project, workspace_key)` con historial de motivos de cambio.
- `engineering_contracts`: contrato lógico por proyecto (`id`, `project`, `title`, `active_revision_id`).
- `engineering_revisions`: revisiones inmutables/versionadas (`id`, `contract_id`, `parent_revision_id`, `revision_no`, `status`: `draft | proposed | approved | rejected | superseded`, `scope_included`, `scope_excluded`, `constraints_text`, `risk_profile`, `source_ref`, `source_hash`, `raw_markdown`, `approved_by`, `approved_at`, `approval_reason`).
- `engineering_requirements`: requisitos con ID estable (`req_key`, p. ej. `REQ-001`), `contract_id`, `revision_id`, `title`, `description`, `req_type` (`functional | non_functional | constraint`), `priority` (`P0 | P1 | P2`), `definition_status` (`draft | approved | deprecated`), `source_anchor`.
- `engineering_criteria`: criterios verificables hijos de un requisito (`crit_key`, `requirement_id`, `description`, `kind`, `required`, `verification_method`).
- `engineering_decisions`: ADRs / decisiones (`decision_key`, `contract_id`, `revision_id`, `title`, `context`, `alternatives`, `decision`, `consequences`, `status`: `proposed | accepted | rejected | superseded`, `superseded_by`, `decided_by`, `decided_at`).
- `engineering_events`: bitácora transaccional y auditable de mutaciones con clave de idempotencia opcional (`idempotency_key`) para garantizar `AE-T12` / `AE-30`.

Las entregas posteriores (`AE2`, `AE3`) enlazan estas identidades con `tasks(id)`, `runs`, `cross_reviews(id)`, `automation_roots` y evidencias con payloads en blob en disco (reutilizando el esquema de blobs de `attachments.rs`).

### 2.3 Separación determinista vs. asistida por agente (`AE-03`, `AE-32`, `AE-36`)
- **Determinista en Rust (coste 0 LLM):** clasificación base de riesgo por rutas/patrones sensibles (`auth`, `security`, `secret`, `migration`, `db.rs`, `approval`, `deploy`, `cloudflare`, `dokploy`, `sandbox`, `remote_pairing`), validación de concurrencia por `expected_revision_id`, rechazo de rebaja de perfil sin motivo/autoridad humana, conteos y evaluación de gates.
- **Autoridad de actor (`AE-32`):** toda operación mutante recibe un `actor_kind` validado en backend (`user | agent | system`). Un `agent` puede crear borradores, propuestas de revisión, propuestas de ADR y sugerencias de clasificación, pero **el backend rechaza** que un `agent` apruebe un baseline, rebaje un perfil de riesgo, modifique criterios de una revisión aprobada o marque un gate como aceptado.
- **Working tree sucio vs. commit limpio (`AE-24`, `AE-25`):** las ejecuciones locales registran `base_sha` y `dirty_tree_hash` (opcional). Una evidencia sobre árbol sucio sirve para diagnóstico, pero nunca habilita un gate de aceptación de candidata (`clean_sha` obligatorio).

### 2.4 Visibilidad UX (`AE-01`, `AE-03`, `AE-33`)
- El selector de **Modo** es explícito del usuario (por objetivo/workspace).
- El **Perfil de riesgo** se infiere automáticamente y permanece silencioso en modo `direct` salvo que escale a `critical` o bloquee un efecto protegido.
- En perfiles existentes, todos los workspaces arrancan en modo `direct` sin migración forzada ni llamadas a LLM.

## 3. Alternativas descartadas
1. **Usar archivos Markdown en Git como única base editable:** impide transacciones atómicas, concurrencia optimista, trazabilidad por ID estable y consultas rápidas sin parseo continuo.
2. **Crear una segunda base SQLite para Engineering Mode:** rompería la integridad referencial con `tasks`, `work_sessions`, `cross_reviews` y la copia atómica de `db.rs`.
3. **Permitir que prompts o respuestas del agente aprueben revisiones:** vulnera `AE-32` ante inyección indirecta desde repositorios o documentos importados.

## 4. Consecuencias
- Migración 100% aditiva e idempotente sobre perfiles existentes (`user_version = 2`), verificada por `PRAGMA integrity_check` y `PRAGMA foreign_key_check`.
- Cero overhead en chats libres cuando no se abre ni activa Engineering Mode.
- Todas las pruebas de `AE1` (`AE-T01..AE-T14`, `AE-T40..AE-T42`) pueden ejecutarse en local en Rust y TypeScript sin proveedores externos.
