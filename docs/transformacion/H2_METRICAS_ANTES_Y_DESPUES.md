# H2 · Métricas Comparativas Antes y Después (Chrome Headless Real + Build)

- **Entorno:** macOS arm64, Google Chrome Headless (CDP), Vite 8.3.8, Node v26.14.0.
- **Diferenciación explícita de pruebas:**
  - *Simuladas (Node `pnpm test`):* pruebas unitarias/integración sin WebView nativo.
  - *Navegador real (Chrome Headless CDP sobre `dist/`):* medidas de arranque, navegación, streaming, DOM y heap JS reales.
  - *CI (GitHub Actions):* `Dependency security`, `Desktop (macos-15)` y `Desktop (windows-2025)`.

| Métrica | Antes (Línea base `especimen.js` + `puente/*`) | Después (Objetivo / Medido en H2) | Notas |
| :--- | :--- | :--- | :--- |
| **Tiempo de arranque (`loadEventEnd`)** | `199.4 ms` (`domContentLoaded: 199.2 ms`) | *Se actualizará tras retirada de `especimen.js`* | Medido sobre `dist/` en Chrome Headless |
| **Latencia de navegación (5 destinos)** | `3.8 – 11.7 ms` (destruye todo el DOM vía `innerHTML`) | *Se actualizará en H2.5–H2.6* | `inicio 5.2 ms`, `workbench 11.7 ms`, `actividad 6.7 ms`, `brain 4.0 ms`, `ajustes 3.8 ms` |
| **Render de delta de streaming (`p50` / `p95` / `max`)** | `3.7 ms` / `5.4 ms` / `7.9 ms` (con solo ~12 turnos; `O(N)` y destruye foco) | **`0.5 ms` / `1.2 ms` / `1.9 ms`** (SolidJS `O(1)` sobre **500 turnos**, `60.6 fps`) | **7,4× más rápido en mediana** sobre 40× más turnos |
| **Memoria JS Heap (`usedJSHeapSize`)** | `6.22 MB` (`1.132` nodos DOM) | *Se actualizará tras retirada de `especimen.js`* | — |
| **CSS total / `!important`** | `5.072 LOC` (`447.66 kB` raw / `162.50 kB` gzip) · **`67` `!important`** | Objetivo `< 120 kB`, `0 !important` | 13 archivos CSS heredados |
| **Paridad IPC Rust ↔ TS ↔ Mock** | `345/357` TS · `289/357` Mock (68 huecos) | **`359/359` (100 %)** verificado en CI (`tests/ipcParity.test.ts`) | +2 comandos solo-lectura H3 Jev |
| **Tests frontend (`pnpm test`)** | `166` | **`172+`** (0 fallos) | Incluye paridad IPC, store v1, sanitizador y visibilidad |
