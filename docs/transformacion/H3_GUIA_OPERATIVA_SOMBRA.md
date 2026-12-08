# Guía Operativa H3 · Acumulación de 50 encargos genuinos en modo `sombra`

> **Objetivo:** Completar el criterio operativo de `G-OA3` acumulando **≥ 50 encargos reales en 2 proyectos** durante el trabajo habitual, con **coste adicional 0 €** y manteniendo Jev en **`off` por defecto** en el resto de proyectos.

## 1. Activación segura por proyecto

1. Mantén `jev.t2` (asesores externos) **desactivado** (valor por defecto) para no generar consumo adicional.
2. En **Ajustes → Jev** (o vía IPC `jev_mando_fijar_modo(proyecto, "sombra")`), selecciona **`sombra`** únicamente en **2 proyectos activos** donde vayas a trabajar normalmente.
3. En modo `sombra`:
   - Jev planifica, selecciona receta/skills y registra su recomendación en `jev_decisions` y `jev_outcomes`.
   - **No altera turnos, no cambia de modelo ni ejecuta acciones autónomas.**
   - Si se activa el kill-switch global de H4, el modo efectivo pasa automáticamente a `off`.

## 2. Seguimiento del progreso (sin alterar la base)

Puedes comprobar cuántos encargos genuinos se han acumulado en `filigranas.db` en solo lectura:

```bash
sqlite3 -readonly "$HOME/Library/Application Support/com.filigranas.ide/filigranas.db" "
SELECT project_path, COUNT(*) AS encargos
FROM jev_outcomes
GROUP BY project_path
ORDER BY encargos DESC;
"
```

## 3. Criterios de cierre para `G-OA3`

- **Sombra:** ≥ 50 encargos genuinos repartidos en ≥ 2 proyectos reales, sin regresiones ni bloqueos indebidos.
- **Revisión de calidad:** comparar recomendaciones en `jev_decisions` frente a resultados en `jev_outcomes` (`relevos`, `intervenciones`, `tests_delta`, `hallazgos`, `defecto_posterior`).
- **Banco B frente a A y pilotos `on` / `S-OA4`:** requieren autorización explícita de presupuesto/cuota; no se ejecutan automáticamente.
