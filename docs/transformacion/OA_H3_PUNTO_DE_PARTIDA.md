# OA-H3 · Punto de partida de la orquestación

| Campo | Valor |
|---|---|
| Fecha de cierre de OA-H1 | 2026-12-07 |
| Estado | OA-H1.0–H1.4 integrados en `main` (PR #141, `d66b892`). La intervención del agente 2 en H1 ha terminado. H3 **no** ha empezado |
| Especificación | [OA v1.0](./FILIGRANAS_2.0_ESPECIFICACION_ORQUESTACION_AGENTICA.md), §17.4 (paquetes OA-H3.1–H3.7 y `G-OA3`) |
| Evidencias de H1 | [OA_H1_EVIDENCIAS_G-OA1.md](./OA_H1_EVIDENCIAS_G-OA1.md) |
| Coordinación | [COORDINACION_ORQUESTACION_PLAN_MAESTRO.md](./COORDINACION_ORQUESTACION_PLAN_MAESTRO.md) |

Este documento sirve para retomar la orquestación en H3 sin releer la conversación de H1. No autoriza a empezar H3: eso exige `G-H2` y la decisión del usuario.

## 1. Lo que H1 deja en el código

Todo lo nuevo funciona en modo **observar** o **sombra**. Jev no toma ninguna decisión nueva.

| Pieza | Archivo | Qué hace hoy | Qué espera H3 |
|---|---|---|---|
| Huella del proyecto | `src-tauri/src/huella.rs` | Detecta tecnologías por marcadores (raíz y un nivel, sin leer contenidos), con caché de 60 s | Entrada de la admisión y de la selección completa (OA-H3.1, H3.2) |
| Catálogo de roles | `src-tauri/src/skills.rs` (`Role::canonical`, `parse_any`, `CATALOG`) | 8 claves en inglés derivadas al leer. `xcode` solo en proyectos Apple | Persistir `sessions.role_v2` y `especializacion` (existen desde v6, hoy `NULL`) |
| Registro único de skills | `src-tauri/src/registro.rs` | Esquema común de skills internas, de catálogo e importadas. `seleccionar` propone en sombra (`inline` o `indice`) | Activar la selección, modos `indice`/`nativa` y acuse `consultada/aplicada` (OA-H3.2) |
| Clasificación del tipo | `src-tauri/src/capabilities.rs` (`classify`, `is_negated_before`) | Palabra completa, raíces con `*`, negación en la misma cláusula (también «don't») | Clasificador único compartido con el supervisor (OA-H3.4) |
| Compositor de contexto | `src-tauri/src/contexto.rs` | Única fuente de S1 (políticas), S2 (reglas o política del PM) e identidad de sesión para Claude, Codex y ACP. Manifiesto con huella y tokens por segmento | Presupuestos, reinyección y orden decididos por S-OA3; reglas de Brain (`brain_entries.regla`) como nivel 2 |
| Diario de Jev | `src-tauri/src/jev/diario.rs` | `D-PROV`, `D-PERF` y `D-SKILL` en `observar`, y `D-SKILL` en `sombra`. Un fallo de escritura nunca corta el turno | `proponer → actuar` por tipo de decisión, `jev_outcomes` y `jev_pins` (OA-H3.6) |
| Enrutado | `src-tauri/src/routing.rs` | Familia del catálogo real (`luna`, `sol`, `astra`), versión más alta, Fable como máximo de Claude, Antigravity con su modelo por defecto | Decisión de Jev sobre proveedor y modelo, con `jev_pins` |
| Banco y suite dorada | `src-tauri/src/capabilities/oa_banco.rs`, `src-tauri/tests/orquestacion/` | 24 encargos sin red ni proveedores. La suite dorada falla ante cualquier cambio de prompt o de decisión | Banco B con proveedores reales frente a A; sombra sobre ≥ 50 encargos reales |

**Datos disponibles al empezar H3:** `jev_decisions` y `context_manifests` (v6) se rellenan en cada turno desde que se instale una versión con PR #141. Son la base del informe de discrepancias de la sombra exigido por `G-OA3`.

## 2. Decisiones que H3 hereda

1. Los cambios de esquema de OA-H3 van en **v7**. v5 y v6 son de H1 y del agente 1.
2. **OA-T15** se cubre en OA-H3.2, con el evento de compactación de los adaptadores.
3. Las columnas v6 `sessions.role_v2`, `sessions.especializacion`, `brain_entries.regla` y la tabla `jev_pins` existen pero **no se escriben** en H1.
4. Los modelos `gpt-6.x` son reales. Se elige por familia, nunca por un ID fijo (`HALL-094` corregido).
5. El gate del turno 1 del `builder` es de 1.200 tokens, con objetivo de 1.000. Medido en H1: **1.026** sin extensiones (Claude, subsesión).
6. Las subsesiones no pueden hacer `commit`, `push`, `merge` ni `rebase` (`autoapprove::evaluate_for_session`). La entrega la prepara el usuario o Larry.
7. Ningún proceso hijo hereda `GIT_DIR` ni las demás variables locales de Git (`cli::command`).

## 3. Pendientes heredados

| Punto | Responsable | Bloquea |
|---|---|---|
| Verificación de `G-OA1` por un agente distinto del implementador y aprobación del usuario del diff de prompts (evidencias §5.2) | Usuario y verificador | Declarar `G-H1` |
| Ajustes del Plan Maestro (coordinación §6.1–6.3) | Agente 1 | Coherencia documental |
| S-OA3 (orden de segmentos y caché). Necesita proveedores reales; no se ejecutó en H1 | Agente 2, al empezar H3 | Orden final del compositor y política de reinyección |
| S-OA5 con las CLI reales: MCP y *hooks* personales activos en el chat directo (evidencias §9.2) | Agente 1 (adaptadores) | Garantía de políticas en chats directos; OA-H3.1 |
| S-OA1 confirmado con ejecución real | Agente 2 (banco B) | Comparar tokens de producción con el banco |
| Evento de compactación o reinicio de hilo en los adaptadores | Agente 1 | OA-T15 |
| Cliente HTTP para TypeSafe sin `curl` (`Cargo.toml`) | Agente 1 | S-OA4 |
| `sh -c "git commit"` anidado no lo analiza el guard de subsesiones | Agente 1, con el alcance por encargo | OA-H3.1 |

## 4. Cómo retomar

1. Confirmar que `G-H1` está declarado y que `G-H2` reserva la ficha de encargo, las filas de Pulso y la zona EQUIPO (§17.3).
2. Comprobar el estado de partida desde un worktree propio:
   ```sh
   cd src-tauri
   cargo test --locked --offline --lib -q oa_          # escenarios OA de H1 y suite dorada
   OA_BANCO_OUT=/tmp/banco.json cargo test --locked --offline --lib -q -- --ignored --exact capabilities::oa_banco::oa_banco
   ```
   El informe debe coincidir con [`oa-h1/banco-OA-H1.json`](./oa-h1/banco-OA-H1.json) salvo cambios deliberados aprobados.
3. Ejecutar los *spikes* de inicio de H3: S-OA2 (skills nativas) y S-OA3 (caché). Después, S-OA4 cuando exista el cliente HTTP.
4. Seguir el orden del §17.4: OA-H3.1 primero; H3.2, H3.3 y H3.4 dependen de él; H3.5 de H3.3; H3.6 de H3.4; H3.7 de todo y de `G-H2`.
5. Cualquier cambio de prompt o de decisión hace fallar la suite dorada. Se regenera con `OA_DORADA_ACTUALIZAR=1` solo tras clasificarlo como equivalente o deliberado (§13.4) y listarlo en las evidencias.
