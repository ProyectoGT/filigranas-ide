# H2 · Spike ADR-T01 — Benchmark Comparativo Real (`SolidJS` vs `Svelte 5`)

- **Fecha:** 2026-12-07
- **Entorno de medición:** macOS arm64, Google Chrome Headless (CDP real), Node.js v26.14.0, Vite 8.4.1 (`target: safari16`).
- **Protocolo aplicado (ADR-T01):** Dos prototipos herméticos idénticos de la vista Workbench con **500 turnos** (texto + bloques de código), dos contenedores imperativos reales (`xterm-host` y `monaco-host`), ráfaga de **300 deltas de streaming** con *layout flush* síncrono (`offsetHeight`) y conmutación por los **3 temas Contraluz** (*Papel mineral* `light`, *Grafito* `dark`, *Negro profundo* `amoled`).

---

## 1. Resultados Empíricos Medidos

| Criterio ADR-T01 | Peso | Umbral | **SolidJS `1.9.5`** | **Svelte 5 `5.25.0`** | Ganador |
| :--- | :---: | :--- | :--- | :--- | :--- |
| Tamaño bundle producción (gzip / raw) | 15 % | `≤ 45 kB` | **`7.03 kB` gzip** (`17.75 kB` raw, 7 módulos) | `17.02 kB` gzip (`42.85 kB` raw, 112 módulos) | **SolidJS (2,42× menor)** |
| Streaming 500 turnos × 300 deltas (`p50` / `p95` / `p99` / `max`) | 35 % | `p95 ≤ 16 ms` · `O(1)` | **`0.5 ms` / `1.2 ms` / `1.6 ms` / `1.9 ms`** | `0.5 ms` / `1.3 ms` / `1.6 ms` / `1.8 ms` | **SolidJS** |
| Fluidez sostenida (`requestAnimationFrame`) | — | `≥ 58 fps` | **`60.6 fps`** | `60.6 fps` | Empate |
| Interoperabilidad imperativa (`xterm.js` / Monaco) | 25 % | 0 recreaciones | **1 montaje (`sameNode = true`)** | 1 montaje (`sameNode = true`) | Empate |
| Compatibilidad Vite 8 + `tsc --noEmit` estricto | 15 % | 100 % nativo | **Nativo en `.tsx`, 0 avisos de Vite 8** | Aviso *"Support for vite 8 beta in vite-plugin-svelte is experimental"* + `peer dependency` mismatch + requiere `svelte-check` | **SolidJS** |
| Fricción Strangler Fig desde TS/CSS Contraluz | 10 % | Mínima | **JSX/TSX directo sobre tokens CSS globales Contraluz VI** | Requiere compilador `.svelte` y tooling paralelo | **SolidJS** |

---

## 2. Decisión Definitiva de ADR-T01

Se selecciona **`SolidJS` (`solid-js` + `vite-plugin-solid`)** para **Filigranas 2.0 (H2)** por:
1. Rendimiento `O(1)` verificado en navegador real (`p95 = 1.2 ms`, `60.6 fps` sobre 500 turnos) y **0 recreaciones** de nodos imperativos (`xterm.js`, Monaco).
2. Bundle **2,42× más ligero** (`7.03 kB` gzip) y compilación limpia con **Vite 8** y **`tsc --noEmit`** sin dependencias experimentales ni herramientas paralelas de typecheck.
3. Integración directa con los tokens CSS globales de **Contraluz VI** (3 temas, AmbientField, Liquid Glass, Focus, consola inferior y reserva 48 pt del semáforo macOS) sin Shadow DOM.
