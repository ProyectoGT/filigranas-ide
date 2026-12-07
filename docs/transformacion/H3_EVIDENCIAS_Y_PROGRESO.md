# H3 · Integración Técnica e Ingeniería Agéntica — Evidencias y Progreso

| Campo | Valor |
|---|---|
| Fecha | 2026-12-07 |
| Base | `origin/main @ f78e7fc` (H2 aceptado, Contraluz VI consolidado sobre SolidJS) |
| Rama Agente 1 (integrador técnico) | `sesion/transformacion-h3` |
| Coordinación Agente 2 (OA / Jev) | [COORDINACION_H3_AGENTE1_AGENTE2.md](./COORDINACION_H3_AGENTE1_AGENTE2.md) |
| Estado de `G-H3` / `G-OA3` | **En progreso — Base técnica del Agente 1 completa y verificada; pendiente integración de la rama OA-H3 del Agente 2 para la candidata conjunta final** |

## 1. Entregables del Agente 1 completados y verificados

1. **Acuerdo de coordinación y fronteras (`COORDINACION_H3_AGENTE1_AGENTE2.md`):**
   - Propiedad exclusiva de archivos fijada sin solapamientos entre Agente 1 (núcleo, migraciones v7, admisión, seguridad, Contraluz VI SolidJS, integración final) y Agente 2 (`jev/*`, `registro.rs`, `huella.rs`, `contexto.rs`, `routing.rs`, `skills.rs`, `capabilities.rs`, `resources/`, `tests/orquestacion/`).
2. **Migración SQLite `v6 → v7` atómica e idempotente (`src-tauri/src/db.rs`, `SCHEMA_VERSION = 7`):**
   - Copia automática `pre-v7` (`0o600`), idempotente, sin pérdida de datos sobre perfiles v6 poblados.
   - Nuevas tablas: `encargo_events`, `budget_ledger`, `jev_outcomes`, `brain_vectors`.
   - Columnas aditivas en `engineering_envelopes`: `budget_tokens`, `budget_usd`, `isolation_mode`, `admission_status`, `admission_reason`, `handoff_tx_id`, `recipe`, `parent_encargo_id`.
   - Prueba de migración poblada y rollback atómico ante fallo inyectado: `db::host_tests::h3_v6_to_v7_populated_upgrade_preserves_data_and_atomic_rollback` (**PASS**).
3. **Motor único de admisión, presupuestos, relevos ante cuota y `sbx` fail-closed (`src-tauri/src/admission.rs`):**
   - Traza persistente `Intención → Encargo → Admisión → Ejecución → Relevo → Evidencias → Entrega` en `encargo_events`.
   - **Aislamiento `sbx` fail-closed:** en el host actual `sbx` no está instalado y Docker Engine sí está presente; cualquier encargo con `isolation_mode = 'sandbox'` se bloquea con `blocked_sbx` (`sbx_missing_docker_engine_fallback_forbidden`) sin caer nunca a ejecución insegura en el host ni en Docker Engine ordinario, mientras el resto de H3 continúa operativo.
   - **Anti-escalada de privilegios y riesgo crítico:** deniega cualquier solicitud por encima del techo aprobado, deniega escritura en encargos `read_only` y bloquea `risk_profile = 'critical'` sin aprobación explícita.
   - **Presupuesto + umbral `+25 %`:** `evaluate_budget` señala `intervention_required` al superar `+25 %` sobre la estimación inicial, pero bloquea tajantemente (`blocked_budget`) al alcanzar `max_budget_cents`.
   - **Relevos entre proveedores (`plan_quota_relay`):** distingue efectos locales observables con checkpoint SHA verificado (relevo seguro preservando techo de permisos) de efectos externos inciertos (bloqueo y escalado a Pulso).
   - **Autonomía de Jev desactivada por defecto (`observe_only`):** verificado en `h3_supervision_snapshot_defaults_jev_autonomy_off`.
4. **Endurecimiento de subshells anidadas (`src-tauri/src/autoapprove.rs`) y eliminación de `preflight_delegation` descartado (`src-tauri/src/delegate.rs`):**
   - `is_subsession_git_mutation` ahora desenvuelve subshells anidadas (`sh -c`, `bash -lc`, `zsh -c`, `cmd /c`) bloqueando mutaciones Git de entrega en subsesiones sin falsos positivos en consultas benignas (`sh -c "git status"`).
   - `delegate::validate_side_effects` devuelve y propaga la cabecera de contrato de `engineering_flow::preflight_delegation` al prompt delegado y registra la transición `ejecucion` en `encargo_events`.
5. **Conexión con superficies Contraluz VI sobre SolidJS (0 rediseño, 0 paneles genéricos):**
   - Contratos IPC tipados 100 % en paridad (`src-tauri/src/lib.rs` ↔ `src/ipc.ts` ↔ `src/mock.ts`).
   - Cajón `EQUIPO` muestra estado real de `sbx` (fail-closed) y modo de autonomía de Jev (`observe_only`).
   - Cajón `OBJETIVO` muestra contabilidad real de `budget_ledger`, aviso `+25 %` y eventos recientes de `encargo_events`.
   - Compositor flotante `.composer.inst` incorpora el popover inline `@` (`.e3-at`) sobre archivos reales, requisitos de Spec viva y notas de Brain.

## 2. Resultados de validación

- `pnpm build`: **PASS** (`0` errores TS, `0 !important` en CSS).
- `pnpm test`: **176/176 PASS** (incluida paridad 100 % IPC `tests/ipcParity.test.ts` y contrato `tests/ipcContract.test.ts`).
- `cargo test`: **447/447 PASS** (`0` fallos; 16/16 en `db::`, 5/5 en `admission::tests`, 11/11 en `oa_`, regresión de subshells anidadas en `autoapprove::tests`).

## 3. Pendiente para cerrar `G-H3` y `G-OA3`

- **Integración del Agente 2 (OA-H3):** al consultar `git fetch --all` sobre el repositorio remoto (`2026-12-07 22:48`), todavía no existe una rama remota publicada del Agente 2 (`sesion/oa-h3` / `sesion/orquestacion-agentica`). En cuanto el Agente 2 publique su rama, el Agente 1 la integrará sobre `sesion/transformacion-h3`, ejecutará la suite conjunta + pruebas reales (banco B / sombra) + revisión independiente de `G-H3` y `G-OA3`, y actualizará la Draft PR conjunta sin fusionar a `main` ni activar autonomía de Jev por defecto.
