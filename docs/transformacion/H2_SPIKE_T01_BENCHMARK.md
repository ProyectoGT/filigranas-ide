# H2 · Spike ADR-T01 — Benchmark Comparativo Real (`SolidJS` vs `Svelte 5` vs `Preact` vs `Lit`)

- **Fecha:** 2026-12-07
- **Entorno de medición:** macOS arm64, Google Chrome Headless (CDP real), Node.js v26.14.0, Vite 8.4.1 (`target: safari16`).
- **Protocolo aplicado (ADR-T01):** Cuatro prototipos herméticos idénticos de la vista Workbench con **500 turnos** (texto + bloques de código), dos contenedores imperativos reales (`xterm-host` y `monaco-host`), ráfaga de **300 deltas de streaming** con *layout flush* síncrono (`offsetHeight`) y conmutación por los **3 temas Contraluz** (*Papel mineral* `light`, *Grafito* `dark`, *Negro profundo* `amoled`).

---

## 1. Resultados Empíricos Medidos (4 Alternativas ADR-T01)

| Criterio ADR-T01 | Peso | Umbral | **SolidJS `1.9.20`** | **Svelte 5 `5.25.0`** | **Preact `10.26.0`** | **Lit `3.2.1`** |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| Bundle producción (gzip / raw) | 15 % | `≤ 45 kB` | **`7.03 kB`** (`17.75 kB`, 7 mód.) | `17.02 kB` (`42.85 kB`, 112 mód.) | `6.58 kB` (`15.65 kB`, 7 mód.) | `6.65 kB` (`17.07 kB`, 10 mód.) |
| Streaming 500 turnos × 300 deltas (`p50` / `p95` / `p99` / `max`) | 35 % | `p95 ≤ 16 ms` · `O(1)` | **`0.5` / `1.2` / `1.6` / `1.9 ms`** | `0.5` / `1.3` / `1.6` / `1.8 ms` | `1.1` / `2.0` / `2.5` / `6.0 ms` (VDOM O(N)) | `0.6` / `1.1` / `1.5` / `3.1 ms` |
| Fluidez sostenida (`rAF`) | — | `≥ 58 fps` | **`60.6 fps`** | `60.6 fps` | `60.4 fps` | `60.9 fps` |
| Interoperabilidad imperativa (`xterm.js` / Monaco) | 25 % | 0 recreaciones | **1 montaje (`sameNode = true`)** | 1 montaje (`sameNode = true`) | 1 montaje (`sameNode = true`) | **Bloqueado por Shadow DOM** (`shadowDomBlocksGlobalCss = true`) |
| Compatibilidad Vite 8 + `tsc --noEmit` estricto | 15 % | Nativo sin warnings | **Nativo `.tsx`, 0 avisos Vite 8** | Aviso *"Support for vite 8 beta is experimental"* + peer mismatch + `svelte-check` aparte | Requiere config `oxc.jsx.importSource` + VDOM diff | Requiere wrappers para estilos globales Contraluz |
| Fricción Strangler Fig desde Contraluz VI | 10 % | Mínima | **Óptima (JSX/TSX directo sobre tokens CSS globales)** | Media (`.svelte` + compilador separado) | Media (VDOM penaliza streaming) | Alta (Shadow DOM rompe Liquid Glass y tokens globales) |

---

## 2. Decisión Definitiva de ADR-T01

Se selecciona **`SolidJS` (`solid-js 1.9.20` + `vite-plugin-solid 2.11.17`)** con evidencia empírica concluyente:
1. **Rendimiento `O(1)` real:** `p50 = 0.5 ms`, `p95 = 1.2 ms`, `max = 1.9 ms` a `60.6 fps` sobre 500 turnos (2,2× más rápido en mediana y 3,1× menor pico que Preact VDOM `6.0 ms`).
2. **Sin Shadow DOM:** preserva 100 % de los tokens CSS globales de Contraluz VI, Liquid Glass, AmbientField, `xterm.js` y Monaco (a diferencia de Lit).
3. **2,42× menor bundle y 0 avisos en Vite 8:** `7.03 kB` gzip frente a `17.02 kB` de Svelte 5, con 0 problemas de *peer dependencies* y 0 vulnerabilidades en `pnpm audit --audit-level=high`.
