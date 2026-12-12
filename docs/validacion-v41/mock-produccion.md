# Validación v4.1 · Núcleo simulado fuera del build de producción (CA-12)

**Base:** `origin/main @ b3be12246ed69a893ad5197ad8bf5ae07992a047` (incluye PR #199) · **Fecha:** 2026-12-12 · **Refs:** #171
**Requisito:** CA-12 («Mocks no alcanzan producción»), #171 («Garantizar que las implementaciones simuladas no se utilizan en producción» y «Revisar y corregir los datos artificiales») y RF-29/RF-30 en lo que prohíbe conseguir paridad desactivando salvaguardas. No promete retirar todas las demos del producto: cierra solo el punto de entrada de arranque.

## Cambio

`src/main.ts` arrancaba el núcleo simulado (`src/mock.ts` + `@tauri-apps/api/mocks`, `mockWindows('main')` y `api.setRoot('/Users/demo/repositorios')`) siempre que no detectaba Tauri, también en un build de producción servido en navegador. El bloque de arranque ahora distingue tres casos:

- **Tauri:** sin cambios (`void arrancar()`).
- **Desarrollo/verificación en navegador** (`import.meta.env.DEV`): mismo flujo simulado que antes, sin tocar `src/mock.ts`.
- **Producción fuera de Tauri:** no simula ni arranca; escribe un mensaje mínimo en `#app` y registra `console.error`. Sin pantallas ni diseño nuevos.

La barrera `import.meta.env.DEV` se sustituye en compilación: los imports dinámicos del mock quedan en código muerto y Rollup no emite sus chunks. `vite.config.ts` y `package.json` no se han tocado.

## Contraste empaquetado (antes → después)

Build de producción idéntico salvo `src/main.ts` (la línea base se reconstruyó con `git show HEAD:src/main.ts` en un directorio temporal, sin tocar el árbol de trabajo).

| Evidencia | Base `b3be122` | Con la barrera |
|---|---|---|
| Chunk del núcleo simulado | `mock-CoQVo7mN.js` · **2.044,64 kB** | no se emite |
| Chunk de `@tauri-apps/api/mocks` | `mocks-BqZLzJ5v.js` · 1,5 kB | no se emite |
| `Users/demo/repositorios` | en el chunk de entrada y en el mock | ausente de `dist/` |
| `mockWindows` / `mockIPC` / fixture `bitacola/src/lib/queue.ts` | presentes | ausentes de todos los artefactos |
| Mensaje de producción | — | empaquetado en el chunk de entrada |

La existencia del chunk no era prueba de ejecución en Tauri: nunca se ejecuta allí (Rust siempre define el entorno nativo). El problema era el navegador sin Tauri, verificado a continuación.

## Contraste de ejecución (navegador real, Chrome headless con perfil temporal)

| Escenario | Resultado |
|---|---|
| Producción base servida en navegador (`python3 -m http.server` + `--dump-dom`) | Arranca la interfaz completa con datos ficticios: `.desk at-home` y proyectos `bitacola`, `kaza` en el DOM. Defecto de CA-12/#171 reproducido. |
| Producción con la barrera, misma forma | `#app` contiene solo «Esta compilación de Filigranas necesita la aplicación nativa; el navegador solo se usa en desarrollo.». Sin `.desk`, sin fixtures, sin `setRoot` ficticio. |
| Desarrollo (`vite` en 1420) | La interfaz arranca con el núcleo simulado como antes: `.desk` y proyectos del fixture presentes; el mensaje de producción no aparece. |

Ejecución nativa en Tauri no revalidada aquí: no se crea otra `.app` y la rama nativa no cambia de código. La regresión la cubre la suite.

## Guardia de regresión

`tests/mockProduccion.test.ts` (4 pruebas, ~2,7 s, incluidas en `pnpm test`):

- Compila y **ejecuta** el bloque de arranque real de `src/main.ts` (mismo método de costura que `journalStartup.test.ts`), no compara texto fuente: en nativo arranca directo; en desarrollo mantiene `mockWindows('main')` → `setRoot('/Users/demo/repositorios')` → `arrancar()`; en producción sin Tauri no carga el mock, no arranca y muestra el mensaje por `console.error` y en `#app`.
- Ejecuta un **build de producción real** (API de Vite, `outDir` temporal) y comprueba artefactos: control positivo (bundle de la app presente) y ausencia de los cuatro marcadores en todos los ficheros emitidos.

## Comandos

```sh
pnpm install --frozen-lockfile   # OK
pnpm build                       # OK: sin chunk mock; mensaje empaquetado; build en ~2 s
pnpm test                        # OK: 230 pruebas, 229 pasan, 1 omitida preexistente (browserQaRuntime), 0 fallan
```

`cargo test`/Clippy no se ejecutan: el cambio no toca Rust ni contratos IPC. No se consulta CI aquí (lo supervisa la coordinación).

## Límites y rutas restantes (registradas, sin tocar)

- **`src/next3/data/backend.ts` y `src/next3/data/demo.ts`** (DemoBackend «fuera de Tauri»): siguen en el árbol, pero ningún consumidor de valor los importa (solo `import type`), por lo que hoy no se empaquetan. Quedan como ruta de demostración pendiente de decidir, fuera del alcance de este encargo.
- **`scripts/recuperacion/datos-sinteticos-perfil*.sql`** y fixtures de pruebas de navegador: aislados para desarrollo/verificación; no se eliminan (protegen regresiones).
- El modo de verificación en navegador sigue exponiendo datos ficticios deliberadamente (es su función); este cambio solo impide que lleguen a producción.
- `src/mock.ts`, `DemoBackend`, `backend.ts`, `real.ts`, `store.ts`, vistas y fixtures: intactos.
