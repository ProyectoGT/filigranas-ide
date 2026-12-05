# Guía reproducible de recorrido nativo (`GAE-4`) y pilotos (`GAE-5`)

**Última actualización:** 2026-12-06  
**Base:** `origin/main` (`139d2fa`+)  
**Objetivo:** ejecutar y registrar las evidencias nativas y de pilotos reales pendientes de certificación en [IMPLEMENTACION_Y_EVIDENCIAS.md](IMPLEMENTACION_Y_EVIDENCIAS.md).

---

## 1. Preparación en la carpeta principal (macOS)

```bash
git pull && pnpm install --frozen-lockfile && pnpm app
```

> No crear una segunda `.app` ni sustituir `/Applications/Filigranas.app` sin autorización expresa.

---

## 2. Recorrido nativo `GAE-4` (`AE-T43`, `AE-T44`, `AE-T46`)

1. **Modo directo silencioso (`AE-T01`, `AE-33`):**
   - Abrir un proyecto existente en Workspace y escribir un borrador en el compositor sin enviar.
   - Comprobar que la superficie de Ingeniería no aparece ni añade barra inferior nueva, y que el chat sigue en el centro.
2. **Apertura contextual, foco y borrador (`AE-T43`):**
   - Abrir **Ingeniería agéntica** desde `⌘K` o desde el menú de sesión.
   - Recorrer las 4 pestañas (*Alcance y requisitos*, *Decisiones (ADRs)*, *Autonomía y consultas*, *Evidencias y gate*).
   - Pulsar `Escape` para cerrar y confirmar que el foco vuelve al elemento previo y el borrador del compositor sigue intacto.
3. **Teclado, temas y movimiento reducido (`AE-T44`):**
   - Navegar con `Tab` / `Shift+Tab` por las pestañas y controles; cambiar entre los temas de Contraluz y activar *Reducir movimiento* en macOS.
   - Verificar que no hay recortes, solapamientos con el semáforo macOS ni pérdida de controles.
4. **Rendimiento y coste (`AE-T46`):**
   - Confirmar que consultar *¿Qué nos falta?*, *¿Por qué elegimos esto?* y *¿Podemos entregar?* responde al instante desde SQLite sin disparar turnos ni llamadas a proveedores LLM.

---

## 3. Piloto brownfield (`AE-T47`)

1. Seleccionar un repositorio existente con documentación y tests.
2. En **Alcance y requisitos**, pulsar **Inventario brownfield**: verificar hechos observados vs. incógnitas históricas sin modificar ningún archivo del repo.
3. Importar una especificación Markdown (`REQ-*`, `CRIT-*`, `ADR-*`) y aprobar baseline `R1`.
4. Proponer un cambio de requisito, comprobar desviaciones en **Autonomía y consultas**, registrar evidencia sobre `SHA` limpio en **Evidencias y gate**, evaluar **Comprobar entrega + cross-review** y aceptar candidata.
5. Verificar que la aceptación técnica no ejecuta merge, push ni despliegue.

---

## 4. Piloto de proyecto nuevo con agentes reales (`AE-T48`)

1. Capturar una idea en la Bandeja rápida y promoverla a Engineering Mode.
2. Definir requisito + criterio + ADR, aprobar baseline `R1` y delegar con el PM (implementador + revisor en solo lectura).
3. Inyectar un fallo de QA y confirmar que el gate permanece `blocked`; probar **Pausar automatización** / **Revocar delegación** en **Autonomía y consultas** y confirmar que `delegate` rechaza nuevos despachos antes de efectos.
4. Reiniciar la app, verificar que contrato, revisiones, ADRs y fallo histórico siguen intactos.
5. Reparar el fallo, registrar evidencia sobre `SHA` limpio + revisión cruzada aprobada y aceptar candidata (parcial o completa según disponibilidad de proveedores externos).

---

## 5. Registro de cierre
Anotar fecha, SHA exacto, entorno macOS y resultado de cada escenario (`correcto`, `parcial`, `bloqueado` o `defectuoso`) en [IMPLEMENTACION_Y_EVIDENCIAS.md](IMPLEMENTACION_Y_EVIDENCIAS.md).
