# Correcciones locales verificadas sobre la candidata `48134ab`

Esta carpeta documenta defectos **confirmados en la candidata** `48134ab0eb90f50da11c86ffd8bd6a3cfd38d456` y las correcciones aplicadas en el worktree `sesion/qa-v13-definitiva`. Ninguna corrección está publicada; la app instalada sigue intacta. No se certifica aceptación v1.3.

## Estado de verificación (2026-12-05)

- `pnpm build`: correcto.
- Pruebas TypeScript: 137/137.
- `cargo test`: 394 correctas / 21 ignoradas / 0 fallos.
- `cargo clippy --all-targets`: sin avisos.

## Defectos corregidos y prueba

| ID | Defecto | Corrección | Evidencia |
|----|---------|------------|-----------|
| QA-ACK-01 (T85, T106) | Clic DOM real sin ACK; selector inexistente sin error | Restauración diferida del título y espera fuera del executor async en `browser.rs` | `native-qa-dom-failure.json`, `native-qa-dom-fixed-pty-providers.json` |
| DB-MIG-01 (T10, T110, T119) | Adiciones v1.3 fuera de migración versionada/transacción; fallo deja tablas parciales | `SCHEMA_VERSION=3`, adiciones dentro de transacción con backup; pruebas actualizadas | `migration-before.log`, `migration-after.log` |
| CHAT-DRAFT-01 (T13, T41) | Borrador del compositor se pierde tras reiniciar | `src/puente/borradores.ts` con IndexedDB por host/raíz/proyecto/hilo | `native-draft-lost.json`, `native-draft-restored.json` |
| WS-UI-01 (T03, T05, T111) | Objetivos persistidos no aparecen ni se seleccionan en Workspace | `src/puente/objetivos.ts` + selección compartida y apertura por checkout (`work_open_session`) | `native-workspace-ui-failure.json`, `native-50-objective-switches.json` |
| SB-CONTRACT-01 (T105) | `sbx create --workdir`/`--mount` inexistentes y sin agente/kit; `rm` interactivo | `build_create_args` usa `create --no-progress --name <id> shell <checkout> [paths...]`; `rm --no-input --force` | `sbx-contract-e2e.log` |

## Matiz de honestidad

Las suites automatizadas y los recorridos nativos prueban los subrecorridos indicados, no todos los criterios completos de cada escenario. Los escenarios siguen marcados de forma conservadora en `matriz.json` salvo `T105`, actualizado a `parcial` con la evidencia real del runtime y del contrato CLI. Siguen bloqueados: soak de 8 h, benchmark equivalente Orca/VS Code, integraciones externas (Windows, Dokploy staging, Cloudflare staging, CI remota) e instaladores firmados.
