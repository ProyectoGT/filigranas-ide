# H3 · Candidata Conjunta (Agente 1 + Agente 2) — Evidencias y Estado de `G-H3` / `G-OA3`

| Campo | Valor |
|---|---|
| Fecha | 2026-12-07 |
| Base | `origin/main @ f78e7fc` (H2 aceptado, Contraluz VI consolidado sobre SolidJS) |
| Candidata conjunta | **Draft PR #147** (`sesion/transformacion-h3`), integrando `sesion/orquestacion-h3 @ 053c95d` (15 commits del agente 2) + resolución integral de las 11 peticiones de `OA_H3_EVIDENCIAS_G-OA3.md` §7 |
| Autonomía de Jev por defecto | **`off`** en todos los proyectos (nunca activada globalmente; subordinada a restricciones superiores del runtime) |
| Estado de `sbx` en host actual | `sbx` no instalado (Docker Engine detectado, fallback prohibido → bloqueo fail-closed `blocked_sbx` solo para encargos `sandbox`) |

---

## 1. Implementación terminada (Agente 1 + Agente 2 integrados)

- **Integración limpia sin conflictos** de los 15 commits de `sesion/orquestacion-h3 @ 053c95d` (planificador T0, 11 recetas en datos, skills progresivas, supervisor con escalera 0–5, Brain como conocimiento citado, asesores T2 seleccionables/presupuestados, ledger operativo y controles `jev::mando`).
- **Resolución de las 11 peticiones de traspaso (`OA_H3_EVIDENCIAS_G-OA3.md` §7):**
  - **T-1:** Registrados los 9 comandos `jev::mando` en `src-tauri/src/lib.rs`, tipados en `src/ipc.ts` y `src/mock.ts` (100 % paridad IPC) y conectados en `Ajustes → Proveedores y Jev` (selector por proyecto `off / sombra / on`, congelar/olvidar T1, lista y retirada de fijaciones).
  - **T-2:** Modo efectivo unificado en `admission::effective_jev_mode(conn, project)`: deriva de `orquestacion.v2:<proyecto>` y respeta siempre restricciones superiores (kill-switch, política pausada/revocada o bloqueo global imponen `off`).
  - **T-3:** Columnas de calidad añadidas a `jev_outcomes` en migración v7 (`relevos`, `intervenciones`, `tests_delta`, `hallazgos`, `defecto_posterior`, `fuente_aceptacion`).
  - **T-4:** Tabla `jev_signals` creada en v7 con retención de 30 días y persistencia verificada (`oa_t21_intencion_duplicada_entre_sesiones` confirma grabación automática + explícita).
  - **T-5:** `runs::finish` registra inmediatamente el resultado en `jev::ledger::registrar` al cerrar cada turno (idempotente).
  - **T-6:** `routing::prepare` aplica el esfuerzo decidido por Jev (`jev::orquestacion::perfil_aplicado` en modo `actuar`) cuando el turno no trae esfuerzo explícito.
  - **T-7:** `admission::evaluate_admission` rechaza encargos duplicados activos (`blocked_duplicate`) y `plan_quota_relay` separa efectos locales observables con checkpoint verificado (relevo seguro) de efectos externos inciertos (escalado a Pulso).
  - **T-8:** `jev::orquestacion::estado` alimenta `supervisor::Estado` con señales reales del runtime (`cuota_agotada`, `permiso_pendiente`, `activo`, `ultimo_evento_ms`).
  - **T-9:** Purga de retención en `jev::diario::purgar` (180 días `jev_decisions`, 30 días `jev_signals`) invocada en cada turno.
  - **T-10:** Contrato `asesor::Estructurado` preservado con `jev.t2` desactivado por defecto y presupuesto acotado (≤ 2 % del encargo, ≤ 20/día); S-OA4 con proveedor real queda pendiente de ejecución operativa controlada (§3).
  - **T-11:** `admission::record_budget_usage` refactorizado a `BudgetUsageEntry` → `cargo clippy --locked --all-targets -- -D warnings` **0 warnings**.
- **Seguridad y arquitectura preservadas:**
  - Migración SQLite `v6 → v7` aditiva, idempotente, con backup `pre-v7` (`0o600`) y rollback atómico probado.
  - Endurecimiento de subshells anidadas (`sh -c`, `sh -c --`, `bash -lc`, `zsh -c`, `cmd /c`) con límite de profundidad fail-closed en `autoapprove.rs`.
  - Techo de presupuesto estricto `min(solicitud, política)` + aviso `+25 %` que nunca autoriza superar el tope aprobado.
  - Contraluz VI sobre SolidJS intacto (0 rediseño, 0 `!important`, referencias `@` inline conectadas al compositor).

---

## 2. Validación técnica completada

| Comprobación | Resultado | Detalle |
|---|---|---|
| `pnpm build` (TS estricto + Vite) | **PASS** | 0 errores de tipo, 0 `!important` en CSS |
| `pnpm test` | **176/176 PASS** | Incluye paridad 100 % IPC (`lib.rs` ↔ `ipc.ts` ↔ `mock.ts`) para los 14 nuevos comandos H3/Jev |
| `cargo clippy --locked --all-targets -- -D warnings` | **PASS** | 0 warnings en todo el workspace Rust |
| `cargo test --locked --offline --lib` | **502/502 PASS** | 0 fallos (migración v6→v7 y rollback, admisión/`sbx`/presupuestos/relevos, subshells, 24+ escenarios OA-T) |
| Pruebas controladas con proveedores reales (reutilizadas de OA-H3) | **PASS** | `S-OA3` (Claude 37 llamadas, caché), `OA-T15` (evento real `compact_boundary`), `S-OA1` (Codex `exec --json`); datos en `docs/transformacion/oa-h3/` |

---

## 3. Aceptación operativa pendiente (NO completada artificialmente)

Siguiendo las reglas de honestidad y `G-OA3` (§6 de `OA_H3_EVIDENCIAS_G-OA3.md`):

1. **Sombra sobre ≥ 50 encargos reales en 2 proyectos:** requiere trabajo auténtico del usuario activando `sombra` por proyecto en `Ajustes → Proveedores y Jev` (no se han generado encargos artificiales).
2. **Banco B real frente a A (3 repeticiones) y pilotos `on` + S-OA4:** requieren ejecución controlada con presupuesto autorizado sobre repositorios reales.
3. **Verificación nativa de `sbx`:** bloqueada en este host por ausencia del binario `sbx` (el bloqueo fail-closed está verificado; activar capacidades `sandbox` requiere instalar `sbx`).
4. **Fusión de PR #147 y activación de Jev:** pendientes de revisión y autorización expresa del usuario. No se fusiona, no se activa autonomía por defecto, no se inicia H4 ni se publican releases.
