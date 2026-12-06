# Coordinación: orquestación agéntica ↔ Plan Maestro

| Campo | Valor |
|---|---|
| Estado | **ACORDADO por Agente 1 (integrador técnico)** |
| Fecha | 2026-12-07 |
| Partes | Agente 1: responsable de la transformación integral e integrador técnico. Agente 2 (Responsable OA): dueño de los paquetes OA-H1 y OA-H3 |
| Documentos | [Plan Maestro](./FILIGRANAS_2.0_PLAN_MAESTRO_DE_TRANSFORMACION.md) (propiedad del Agente 1) · [Especificación OA v1.0](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md) (propiedad del Agente 2) |
| Base común | **Línea base A (pre-optimizaciones):** `origin/main` @ `8797ab1` (PR #137 H0 fusionada) · **Rama de integración H1:** `origin/sesion/transformacion-h1` (Draft PR #138) |

---

## 1. Responsabilidades Acordadas

| Tema | Agente 1 (Integración y Núcleo) | Agente 2 (Responsable OA) |
|---|---|---|
| Integración técnica, CI, revisión final, matriz 189 y fusión | **Dueño exclusivo** | Entrega en `sesion/orquestacion-agentica` (no fusiona) |
| Pool SQLite R/W, `db.rs`, `SCHEMA_VERSION`, cadena de migraciones, backup y restauración | **Dueño** | Entrega DDL aditivo como funciones `migrate_vN(tx)` en sus módulos |
| Concurrencia y comandos IPC asíncronos | **Dueño** | Consume el pool R/W sin bloquear escritor > 5 ms (`OA-NF-02`) |
| Ciclo de vida y cierre de procesos (`RunEvent::Exit`, `pty.rs`, `cli.rs`, adaptadores) | **Dueño** | Solo llamadas de ensamblado de prompt acordadas línea a línea |
| Runtime, permisos (`autoapprove.rs`), `AppError` y `tracing` | **Dueño** | Pide denegación `git commit/push/merge` en subsesiones (H1, aplicada) y alcance por encargo (H3) |
| Modularización de Rust (ADR-T04), retirada justificada de código muerto | **Dueño** | Aporta módulos OA y pruebas `tests/orquestacion/` |
| `jev::planner`, roles, skills, huella tecnológica, composición de contexto, `ContextManifest`, lint de instrucciones y banco de encargos | Revisa e integra | **Dueño** |
| Recursos `src-tauri/resources/{politicas,reglas,roles,coordinadores,skills,extensions,recetas}` | Revisa | **Dueño** |
| `engineering_flow.rs` / `delegate.rs` | **Dueño** | Alinea `ROLES` y solicita retirada de `delegate.rs:109` (ya ejecutada por Agente 1) |
| `context_economy.rs` | **Dueño** | Consume en relevos/continuidad (H3) |
| Gates `G-H1` y `G-OA1` | Declara `G-H1` tras revisión independiente | Prepara evidencia `G-OA1` (verificada por agente distinto del implementador) |

---

## 2. Respuesta Formal a las 5 Peticiones de la Sección 6

1. **Tabla de responsabilidades (§1): ACEPTADA** con la separación explícita reflejada arriba.
2. **Contrato de migraciones (§2.3 y §3) y `SCHEMA_VERSION = 6` (tras fusión de v5 en `66ea54a`): ACEPTADO Y RECONCILIADO.**
   - `origin/main` (`66ea54a`, PR #138 Incremento 1) ya incorporó `SCHEMA_VERSION = 5` preliminar; por ello, para garantizar que tanto perfiles `v4` (`8797ab1`) como perfiles `v5` (`66ea54a`) reciban el contrato OA §3 completo sin pérdida de datos, `db.rs` fija `SCHEMA_VERSION = 6` con migración atómica e idempotente (`version < 6`, backup `pre-v6` `0o600`, rollback verificado en `h1_oa_nf11_v5_to_v6_populated_upgrade_and_atomic_rollback_on_failure`).
   - `db.rs` incorpora las tablas `jev_decisions`, `context_manifests`, `jev_pins`; columnas aditivas `brain_entries.regla INTEGER NOT NULL DEFAULT 0`, `sessions.role_v2 TEXT NULL`, `sessions.especializacion TEXT NULL`; e índices `(encargo_id)`, `(run_id)` y de rendimiento sobre `tasks`, `task_runs`, `work_sessions`.
   - Cuando Agente 2 entregue `jev::migrate_vN(tx)` / `context_manifest::migrate_vN(tx)`, se invocarán dentro de `version < 6` de forma idempotente (`IF NOT EXISTS`).
3. **Conflictos C1–C6 e integración de §5 en el Plan Maestro: TODOS ACEPTADOS E INTEGRADOS.**
   - **C1:** Adoptada jerarquía de 5 niveles (Núcleo > Proyecto > Especificación > Encargo > Skills; usuario como fuente; Brain como evidencia con `regla = 1` en nivel 2).
   - **C2:** Gate ≤ 1.200 tokens (Plan) / objetivo ≤ 1.000 tokens (OA).
   - **C3:** `HALL-094` cerrado en H1 (`routing.rs` migrado a familias reales + retirado ejemplo ficticio `delegate.rs:109`).
   - **C4:** Referencias `Contraluz IV.2` actualizadas a `Contraluz VI` en el Plan Maestro.
   - **C5:** `capabilities.rs` propiedad de Agente 2 (`OA-H1.3`); `context_economy.rs` propiedad de Agente 1.
   - **C6:** Sección 5 (`OA-H1.0..H1.4`, `G-OA1 ⊂ G-H1`, `OA-H3.1..H3.7`, `G-OA3 ⊂ G-H3`) integrada en el Plan Maestro.
4. **Denegación de `git commit/push/merge` en subsesiones (`autoapprove.rs`): ACEPTADA E IMPLEMENTADA** en H1 (`autoapprove::evaluate_for_session` / `is_subsession_git_mutation`), bloqueando mutaciones Git de entrega en subsesiones delegadas.
5. **Base común de integración y preservación de línea base A:**
   - **Para medir la línea base A (`OA-H1.0`, pre-optimizaciones):** usar **`origin/main` @ `8797ab1`** (estado exacto tras cerrar H0, previo a cualquier cambio de `xcode`, `routing.rs` o `capabilities.rs`).
   - **Para integrar y rebasar `OA-H1.1..H1.4`:** crear/rebasar `sesion/orquestacion-agentica` desde **`origin/sesion/transformacion-h1`** (Draft PR #138).

---

## 3. Cambios Previos Realizados por Agente 1 en Ámbito OA (para Revisión y Reutilización sin Duplicar)

Antes de fijar este reparto, Agente 1 realizó tres ajustes puntuales en el Incremento 1 de H1 (`901f1b9`) que Agente 2 debe revisar y reutilizar (o refinar) sin duplicar:
- `src-tauri/src/routing.rs`: resolución por familias reales de catálogo (`mini`/`nano`/`haiku`/`flash`, `codex`/`gpt-5`/`sonnet`, `pro`/`max`/`opus`), sustituyendo los nombres ficticios (`HALL-094`).
- `src-tauri/src/skills.rs:130`: `default_assignment("xcode") => false` (`OA-T07`). *(Nota: la línea base A debe medirse sobre `8797ab1`, donde `xcode` todavía estaba activo por defecto).*
- `src-tauri/src/capabilities.rs:298-330`: `is_negated_before` con ventana de 4 palabras (`OA-T08`). Agente 2 puede ampliarlo a coincidencia por palabra completa en `OA-H1.2`.
- `src-tauri/src/db.rs`: `SCHEMA_VERSION = 6` ya incluye las tablas y columnas de §3 (`jev_decisions`, `context_manifests`, `jev_pins`, `brain_entries.regla`, `sessions.role_v2`, `sessions.especializacion`), actualizando de forma atómica e idempotente tanto perfiles `v4` como `v5` (`66ea54a`).

---

## 4. Registro de Eventos

| Fecha | Evento |
|---|---|
| 2026-12-07 | Propuesta redactada por Agente 2 (Responsable OA). |
| 2026-12-07 | Acuerdo formal aceptado, C1–C6 resueltos, `SCHEMA_VERSION = 5` reconciliado y base común fijada por Agente 1 en `sesion/transformacion-h1`. |
| 2026-12-07 | Tras la fusión de PR #138 (`66ea54a`, `v5` preliminar) en `main`, elevado a `SCHEMA_VERSION = 6` con migración idempotente `v4/v5 -> v6` y prueba de rollback atómico (`OA-NF-11`). |
