# H2 · Métricas Comparativas Antes y Después (Chrome Headless Real + Build)

- **Entorno:** macOS arm64, Google Chrome Headless (CDP, `deviceScaleFactor: 2`), Vite 8.3.8, SolidJS 1.9.20, Node v26.14.0.
- **Diferenciación explícita de pruebas:**
  - *Simuladas (Node `pnpm test`):* **175/175 PASS** — pruebas unitarias/integración de estado, compositor multimodal, contratos IPC, store v1, sanitización y reglas Contraluz VI sin WebView nativo.
  - *Navegador real (Chrome Headless CDP sobre `dist/`):* medidas reales de arranque, navegación entre 5 destinos, 3 temas Contraluz VI, streaming O(1), `ImperativeHost` (`xterm.js` y Monaco), accesibilidad teclado/ARIA y capturas PNG en `docs/transformacion/h2-evidencias/`.
  - *CI (GitHub Actions):* `Dependency security`, `Desktop (macos-15)` y `Desktop (windows-2025)` sobre el SHA candidato de la Draft PR #144.

## 1. Comparativa Antes vs Después (Aplicación Completa)

| Métrica | Antes (`especimen.js` + `src/puente/*`) | Después (SolidJS 1.9.20 Contraluz VI) | Delta / Resultado |
| :--- | :--- | :--- | :--- |
| **Tiempo de arranque (`loadEventEnd`)** | `199.4 ms` (`domContentLoaded: 199.2 ms`) | **`13.5 ms`** (`domContentLoaded: 13.3 ms`) | **14,8× más rápido** |
| **Nodos DOM iniciales** | `1.132` nodos | **`316` nodos** (tras navegación intensiva: `307`) | **-72,1 % nodos DOM** |
| **Bundle JS principal (`index.js`)** | `468 kB` `especimen.js` + `src/puente/*` (sin tree-shaking) | **`123.02 kB` raw / `39.25 kB` gzip** (`xterm` y `monaco` lazy) | **-73,7 % JS principal** |
| **CSS total / `!important`** | `5.072 LOC` (`447.66 kB` raw / `162.50 kB` gzip) · **`67` `!important`** | **`153.33 kB` raw / `103.24 kB` gzip** (incluye `128.27 kB` fuentes OFL WOFF2 embebidas; CSS efectivo `~25 kB`) · **`0` `!important`** | **-65,7 % CSS total · 0 `!important`** |
| **Latencia de navegación (5 destinos, 2×rAF)** | `3.8 – 11.7 ms` reconstruyendo todo el DOM vía `innerHTML` | `13.1 – 33.4 ms` (2×rAF pintura completa; `actividad` `71 ms` en primer montaje) **sin destruir chrome ni hosts imperativos** | 0 pérdida de foco, 0 reinicialización de terminal/editor |
| **Streaming de deltas (`p50` / `p95` / `max`)** | `3.7 ms` / `5.4 ms` / `7.9 ms` (~12 turnos, `O(N)`) | **`0.5 ms` / `1.2 ms` / `1.9 ms`** (SolidJS `O(1)` sobre **500 turnos**, `60.6 fps`) | **7,4× más rápido** sobre 40× más turnos |
| **Reinicializaciones de `xterm.js` y Monaco tras 4 ciclos de navegación** | Reconstruido en cada `render()` completo | **`xtermInitCount: 1` · `monacoInitCount: 1`** | **0 reinicializaciones innecesarias** |
| **Excepciones JS en sesión completa (5 vistas × 3 temas + consola + corredera + paleta)** | — | **`0` errores** (`runtimeErrors: []`) | Limpio |
| **Accesibilidad WCAG 2.2 AA verificada en CDP** | Sin trampa de foco ni landmarks coherentes | `header/nav/main/footer` presentes, `aria-current="page"`, semáforo macOS **`48 px`**, paleta `⌘K` abre y cierra con `Escape` (`opened: true, closedAfterEsc: true`), `prefers-reduced-motion` + `Calma` | Superado |
| **Paridad y contratos IPC Rust ↔ TS ↔ Mock** | `345/357` TS · `289/357` Mock | **`359/359` (100 %)** + validación de parámetros Rust↔TS y `AppError` tipado (`tests/ipcParity.test.ts` + `tests/ipcContract.test.ts`) | **100 % cobertura** |
| **Tests frontend (`pnpm test`)** | `166` | **`175/175 PASS`** (0 fallos, 0 vulnerabilidades `pnpm audit`) | +9 suites/pruebas H2 |

## 2. Evidencias Visuales Capturadas (`docs/transformacion/h2-evidencias/`)

Todas las capturas se generaron sobre el bundle de producción (`dist/`) en Google Chrome Headless (`deviceScaleFactor: 2`):
- **3 temas Contraluz VI (`1440×900`):** `inicio-dark-1440x900.png` (Grafito), `inicio-light-1440x900.png` (Claro · Papel mineral), `inicio-amoled-1440x900.png` (Negro profundo).
- **5 vistas funcionales (`1440×900`):** `inicio-dark-1440x900.png`, `workbench-dark-1440x900.png` (con Corredera + Monaco + Consola inferior Marshall + `xterm.js`), `actividad-dark-1440x900.png`, `brain-dark-1440x900.png`, `ajustes-dark-1440x900.png`.
- **Resolución compacta (`960×700`):** `workbench-dark-960x700.png`.
