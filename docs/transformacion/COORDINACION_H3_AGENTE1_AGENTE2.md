# Coordinación H3 · Agente 1 (Integración técnica) ↔ Agente 2 (Inteligencia operativa de Jev / OA)

| Campo | Valor |
|---|---|
| Fecha | 2026-12-07 |
| Base común | `origin/main @ f78e7fc` (H2 aceptado, Contraluz VI consolidado sobre SolidJS) |
| Rama Agente 1 (integrador técnico) | `sesion/transformacion-h3` (worktree `../filigranas-ide-worktrees/transformacion-h3`) |
| Rama esperada Agente 2 (OA-H3) | `sesion/oa-h3` o `sesion/orquestacion-agentica` (sin fusión directa a `main`) |
| Estado de autonomía Jev por defecto | **`observar` / desactivada por defecto** hasta aprobación explícita del usuario en `G-H3` / `G-OA3` |
| Estado de `sbx` en host actual | `sbx` no instalado (Docker Engine detectado, fallback prohibido → bloqueo fail-closed solo para encargos con `isolation_mode = 'sandbox'`) |

## 1. Propiedad exclusiva de archivos (0 conflictos de edición)

| Propietario | Módulos / Rutas | Responsabilidad |
|---|---|---|
| **Agente 1 (Integrador exclusivo)** | `src-tauri/src/db.rs` (`SCHEMA_VERSION = 7`), `src-tauri/src/admission.rs`, `src-tauri/src/engineering*.rs`, `src-tauri/src/runs.rs`, `src-tauri/src/work.rs`, `src-tauri/src/writer_lease.rs`, `src-tauri/src/handoff_tx.rs`, `src-tauri/src/quota_policy.rs`, `src-tauri/src/cross_review.rs`, `src-tauri/src/pr.rs`, `src-tauri/src/larry.rs`, `src-tauri/src/sandbox.rs`, `src-tauri/src/autoapprove.rs`, `src-tauri/src/delegate.rs`, `src-tauri/src/brain.rs`, `src-tauri/src/lib.rs`, `src/ipc.ts`, `src/app/*`, `src/ui/*`, `src/styles/*` | Migración SQLite `v6 → v7`, admisión/supervisión/presupuestos/relevos/`sbx` fail-closed, conexión real con superficies Contraluz VI, integración de la rama del Agente 2 y candidata final `G-H3` + `G-OA3`. |
| **Agente 2 (OA / Jev)** | `src-tauri/src/jev/*`, `src-tauri/src/registro.rs`, `src-tauri/src/huella.rs`, `src-tauri/src/contexto.rs`, `src-tauri/src/routing.rs`, `src-tauri/src/skills.rs`, `src-tauri/src/capabilities.rs`, `src-tauri/resources/{politicas,reglas,roles,coordinadores,skills,extensions,recetas}`, `src-tauri/tests/orquestacion/` | Inteligencia operativa de Jev (`OA-H3.1..H3.6`), selección progresiva de skills, recetas como datos, supervisor de progreso, asesores T2 opcionales y ledger `jev_outcomes`. |

## 2. Contrato de esquema SQLite `v6 → v7` (propiedad exclusiva Agente 1)

El Agente 1 entrega en `src-tauri/src/db.rs` (`SCHEMA_VERSION = 7`, copia automática `pre-v7` `0o600`, idempotente y con prueba de reversión sobre bases v6 pobladas):

1. **Extensiones aditivas sobre `engineering_envelopes`:**
   - `budget_tokens INTEGER`
   - `budget_usd REAL`
   - `isolation_mode TEXT NOT NULL DEFAULT 'worktree'` (`'worktree' | 'shared_readonly' | 'sandbox'`)
   - `admission_status TEXT NOT NULL DEFAULT 'pending'` (`'pending' | 'admitted' | 'blocked_sbx' | 'blocked_budget' | 'blocked_killswitch' | 'blocked_lease' | 'blocked_policy'`)
   - `admission_reason TEXT`
   - `handoff_tx_id TEXT`
   - `recipe TEXT NOT NULL DEFAULT 'directa'`
   - `parent_encargo_id INTEGER`
2. **Tabla `encargo_events`** (traza persistente `Intención → Encargo → Admisión → Ejecución → Evidencias → Entrega`):
   - `id`, `encargo_id`, `project`, `stage`, `status`, `detail`, `actor`, `created_at`.
3. **Tabla `budget_ledger`** (contabilidad real de tokens/coste/cuota con umbral de intervención configurable `+25 %` que nunca autoriza superar el presupuesto aprobado):
   - `id`, `project`, `encargo_id`, `run_id`, `provider`, `tokens_in`, `tokens_cached`, `tokens_out`, `cost_cents`, `estimated_cents`, `created_at`.
4. **Tabla `jev_outcomes`** (consumida y escrita por Agente 2 en `OA-H3.6`):
   - `id`, `encargo_id`, `run_id`, `decision_id`, `provider`, `model`, `role_v2`, `recipe`, `outcome`, `tokens_in`, `tokens_cached`, `tokens_out`, `cost_cents`, `duration_ms`, `created_at`.
5. **Tabla `brain_vectors`** (soporte híbrido local Brain 2.0 con degradación limpia a FTS5):
   - `entry_id INTEGER PRIMARY KEY REFERENCES brain_entries(id) ON DELETE CASCADE`, `model TEXT NOT NULL`, `dims INTEGER NOT NULL`, `vector_json TEXT NOT NULL`, `updated_at INTEGER NOT NULL`.

## 3. Reglas de seguridad e integración

1. **Autoridad del runtime:** Jev y el PM solo proponen; `admission::admit_encargo` en Rust decide admisión, techo de permisos, presupuesto, kill-switch (`automation.rs`), `writer_lease` y aislamiento `sbx`.
2. **Sin escalada de privilegios:** Ninguna skill, subagente, nota de Brain ni propuesta de Jev puede ampliar permisos ni sortear `autoapprove::evaluate_for_session` (incluidos comandos anidados `sh -c "git commit..."`).
3. **Aislamiento `sbx` fail-closed:** Si `isolation_mode == 'sandbox'`, el runtime exige `sandbox::detect_host_sandbox().available == true`. Si falta `sbx`, devuelve `blocked_sbx` y **nunca** ejecuta en el host ni en Docker Engine ordinario.
4. **Orden de integración:**
   1. Agente 1 consolida `v6 → v7`, `admission.rs`, integración real de `handoff_tx`/`quota_policy`/`cross_review`/`larry`/`pr`/`engineering_flow` y superficies Contraluz VI en `sesion/transformacion-h3`.
   2. Agente 2 rebasa su trabajo sobre `sesion/transformacion-h3` (o entrega en su rama sobre `f78e7fc` usando el contrato v7 anterior).
   3. Agente 1 integra ambas ramas, ejecuta la suite completa + pruebas reales + revisión independiente `G-H3` y `G-OA3`, y entrega una única candidata conjunta sin fusionar a `main`.
