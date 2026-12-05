# Presupuestos de Engineering Mode (`AE-36` / `GAE-0`)

**Fecha:** 2026-12-05  
**Base:** `48134ab` (`origin/main`)  
**Referencia NF-01:** [docs/consolidacion/PRESUPUESTOS.md](../consolidacion/PRESUPUESTOS.md)

## 1. Presupuestos congelados para AE0–AE4

| Dimensión | Presupuesto obligatorio | Método de verificación |
|---|---|---|
| Chat libre sin Engineering Mode | **0** confirmaciones adicionales, **0** llamadas auxiliares a LLM, modo por defecto `direct` | `AE-T01` (Rust + TS) |
| Cálculo de estados, contadores y gates | **0** llamadas a LLM; cálculo 100% determinista en Rust desde SQLite | `AE-T36`, `AE-T45` |
| Latencia de operaciones locales SQLite | Lectura de contrato/revisión/contadores **< 10 ms** p95 en perfil local (< 500 requisitos) | Benchmark unitario Rust |
| Integridad y migración de perfiles | **0** pérdida de datos, **0** mutación de sesiones/worktrees previos, `integrity_check = ok` y `foreign_key_check` vacío | `AE-T41`, tests `db::` |
| Almacenamiento de evidencias | Metadatos en SQLite; payloads pesados (logs/capturas) en blobs externos (no inline en DB) | `AE-24` en `AE3` |
| Navegación y streaming UI | Sin regresión sobre los presupuestos vigentes en [PRESUPUESTOS.md](../consolidacion/PRESUPUESTOS.md) | `AE-T44`, `AE-T46` |
| Consumo de contexto y tokens | Contexto acotado por tarea (`AE-17`); sin reenvío del contrato completo en cada turno | Medición A/B en `AE2`/`AE4` |

## 2. Regla de medición honesta
- No se afirman porcentajes de mejora de productividad o reducción de retrabajo sin fixture equivalente medido antes y después (`AE-T46`).
- Toda métrica medida se registra con fecha, SHA, entorno y comando reproducible en [IMPLEMENTACION_Y_EVIDENCIAS.md](IMPLEMENTACION_Y_EVIDENCIAS.md).
