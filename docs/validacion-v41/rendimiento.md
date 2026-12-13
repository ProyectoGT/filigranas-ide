# Rendimiento medido en equipo de uso (CA-10 · RF-30)

13 de diciembre de 2026 · Apple M4 (Mac16,10), 16 GB RAM, macOS 27.2.1 (26B131) · base `f70e954744029cf7d6c451841893c5f4a4035234` de `origin/main`.

**Requisitos:** CA-10 («Medir tamaño del binario, arranque frío/caliente, RAM/CPU, latencia de interacción, render terminal, procesos e inactividad en equipos de uso. Conservar presupuestos existentes del plan maestro; no imponer nuevos números sin medir») y RF-30 («App/rendimiento/distribución… medir, no prometer»), con Refs #175 #170. La parte de *render terminal* de CA-10 se midió por separado en el arnés `terminal-medir.mjs` (PR #213) y no se repite aquí.

Medición ejecutada con el arnés opt-in `scripts/validacion-v41/rendimiento-medir.mjs`. La evidencia cruda, campo a campo, está en [rendimiento-resultado.json](rendimiento-resultado.json). Este informe no impone umbrales nuevos: registra cifras observadas en un equipo de uso y las contrasta con lo ya documentado. Herramientas: Node v26.14.0, pnpm 11.13.1, cargo/rustc 1.100.0, Google Chrome 159.0.8154.59.

## 1. Resumen

| Medición | Cifra observada |
| --- | --- |
| `pnpm build` | 6,0 s medidos por el arnés (4,3 s en una ejecución de verificación aparte el mismo día) |
| `dist/` completo | 15.464.269 bytes · 104 archivos |
| Chunk mock en producción | **Ausente** (CA-12/#208: sin `mock-*.js` ni `mocks-*.js` en `dist/`) |
| Binario `filigranas` (release) | 13.553.248 bytes (12,9 MiB) · compilación fría en 3 m 26 s |
| Arranque frío (Chromium headless) | `DOMContentLoaded` 50,2 ms · `load` 62,9 ms · primer pintado 64 ms · FCP 80 ms |
| Arranque caliente (mediana de 3) | `DOMContentLoaded` 6,0 ms · `load` 6,8 ms · FCP 20 ms · transferencia 0 bytes |
| Latencia de interacción (mediana de 12) | 0,1 ms (máx. 4,9 ms en la primera repetición) |
| JS heap de la página | 2,6 MB al cargar; estable en 3,68 MB durante el reposo |
| RSS del renderer (`ps`) | 501–669 MiB durante cargas y reposo (incluye páginas compartidas del framework) |
| CPU en reposo (12 s) | 1,58 % el renderer · 12,25 % el conjunto de la instancia headless |
| Limpieza al cerrar | 0 procesos restantes de la instancia; perfil temporal eliminado; cierre limpio por `Browser.close` |

## 2. Metodología

Todo lo ejecutado por el arnés en este equipo, sin tocar código de producto, sin crear ni sustituir ninguna `.app` y sin usar el perfil del usuario.

1. **Build y tamaños.** El arnés ejecuta `pnpm build` (`tsc --noEmit && vite build`) y cronometra la orden completa. Después recorre `dist/` archivo a archivo, suma bytes y enumera los chunks JS/CSS mayores. Comprueba explícitamente que ningún archivo de `dist/` matchea `^mocks?-*.js|css` (chunk del núcleo simulado y de `@tauri-apps/api/mocks`, retirados de producción por CA-12/#208).
2. **Binario.** `cargo build --locked --release --manifest-path src-tauri/Cargo.toml`, con `src-tauri/target/` vacío antes de empezar (compilación fría completa, 298 crates, `codegen-units=1`, `lto=true`, `opt-level="s"`, `strip=true` según `Cargo.toml`). Solo binario de Cargo en `src-tauri/target/release/filigranas`: no se empaquetó `.app`/`.dmg` ni se tocó `/Applications`. El SHA-256 del binario queda en el JSON.
3. **Arranque y latencia de UI.** El arnés sirve el `dist/` real por HTTP local propio (127.0.0.1, puerto efímero, `Cache-Control: public, max-age=3600`) y lo carga en **Chromium headless** (Google Chrome 159 con perfil temporal, controlado por CDP). **Esto no es `WKWebView` nativo ni la `.app` firmada**: es la aproximación disponible sin crear aplicaciones, y así hay que leer todas las cifras de arranque. En producción sin Tauri la página muestra el mensaje mínimo de CA-12 («Esta compilación de Filigranas necesita la aplicación nativa…», confirmado en consola 4 veces, una por navegación) y no arranca el Desk, así que lo medido es la carga del paquete real de producción (HTML + `index-*.js` 706,15 kB + CSS 278,5 kB) y la latencia de su página, no la interacción con widgets del producto.
   - **Frío:** perfil recién creado, primera navegación; caché HTTP y de código V8 vacías (la navegación transfirió 706,45 kB de JS y 278,8 kB de CSS).
   - **Caliente:** 3 navegaciones repetidas en la misma instancia con caché poblada; `transferBytes` 0 en las tres lo confirma.
   - **Primer pintado útil:** `first-paint`/`first-contentful-paint` de Paint Timing; con el mensaje mínimo de producción, el FCP es el pintado útil de la página servida.
4. **Interacción.** 12 `pointerdown` sintéticos (`Input.dispatchMouseEvent` de CDP) y latencia hasta el siguiente `requestAnimationFrame`. Entrada sintética sobre la página de producción servida: mide el bucle de eventos de Chromium headless, no un gesto real del producto.
5. **Memoria.** JS heap reportado por la página (`performance.memory`) y por CDP (`Performance.getMetrics`: `JSHeapUsedSize`, `Documents`, `Nodes`, `LayoutCount`, `RecalcStyleCount`, `ScriptDuration`…), más RSS del proceso renderer y del conjunto de la instancia medidos con `ps`. En macOS el RSS por proceso incluye páginas compartidas del framework de Chromium y la suma de la instancia cuenta dos veces las compartidas; el heap JS (~3,7 MB) es la memoria exclusiva de la página.
6. **Inactividad.** 12 s de reposo con la página cargada y quieta; RSS muestreado cada 3 s y CPU como delta del tiempo acumulado de CPU de `ps` (renderer y conjunto).
7. **Limpieza.** Cierre por `Browser.close` (CDP), verificación con `ps` de que no queda ningún proceso de la instancia (descendencia del PID de Chrome y coincidencia con el perfil temporal), eliminación del perfil y cierre del servidor HTTP. El arnés repite la verificación tras el cierre y registra el resultado; una red de seguridad con `SIGKILL` existe solo para el caso de fallo.
8. **Higiene de disco.** Registrado el tamaño del binario en el JSON y en este informe, se ejecutó `cargo clean --manifest-path src-tauri/Cargo.toml` en el worktree para no retener varios GiB de `target/release`.

## 3. Cifras observadas

### 3.1 Build y tamaños

`pnpm build` duró 6,0 s (6.013 ms) en la ejecución del arnés; una ejecución de verificación aparte el mismo día duró 4,3 s (Vite informa «built in 3,52 s» y «built in 2,09 s» respectivamente). Ambas en el mismo equipo sin carga significativa de fondo; n=2 ejecuciones.

`dist/` pesa 15.464.269 bytes en 104 archivos. Chunks principales (bytes sin comprimir):

| Chunk | Tamaño |
| --- | --- |
| `ts.worker-*.js` | 6,93 MB |
| `editor.api-*.js` | 2,55 MB |
| `monaco-*.js` | 1,61 MB |
| `css.worker-*.js` | 1,08 MB |
| `html.worker-*.js` | 0,74 MB |
| `index-*.js` (entrada) | 0,71 MB |
| `json.worker-*.js` | 0,43 MB |
| `xterm-*.js` | 0,33 MB |
| `index-*.css` | 278,5 kB |
| `editor-*.css` | 99,1 kB |
| `monaco-*.css` | 86,9 kB |

Los workers de Monaco van en chunks propios que se cargan bajo demanda (nota ya presente en `vite.config.ts`); su tamaño es esperado. **Chunk mock ausente:** ningún `mock-*.js` ni `mocks-*.js` existe en `dist/`, consistente con la barrera `import.meta.env.DEV` de #208 verificada también por `tests/mockProduccion.test.ts`.

### 3.2 Binario Rust

`cargo build --locked --release` completó en 3 m 26 s (206.292 ms) con `target/` vacío: una compilación fría completa que incluye las 298 dependencias; una recompilación incremental sería mucho más corta. El binario `src-tauri/target/release/filigranas` ocupa **13.553.248 bytes (12,9 MiB)**, SHA-256 `efe5079b19057262e565418a822d3f0d7e4a03c85b40666789cb702bee44a3c2`. No se empaquetó ninguna `.app` ni `.dmg` (prohibido en este encargo): la figura corresponde al binario de Cargo solo.

### 3.3 Arranque frío y caliente (Chromium headless, dist/ por HTTP local)

| Métrica | Frío | Caliente (mediana de 3) |
| --- | --- | --- |
| Respuesta del servidor (`responseEnd`) | 4,2 ms | 1,2–2,4 ms |
| `DOMContentLoaded` | 50,2 ms | 6,0 ms |
| `load` | 62,9 ms | 6,8 ms |
| `first-paint` | 64 ms | 20 ms |
| Primer pintado útil (FCP) | 80 ms | 20 ms |
| Bytes transferidos (navegación) | 748 B + 706,45 kB JS + 278,8 kB CSS | 0 (caché) |
| Script total (CDP, carga) | 19,4 ms | — |
| Tareas totales (CDP, carga) | 50,1 ms | — |

El FCP frío de 80 ms corresponde al pintado del mensaje mínimo de producción (10 nodos); no hay Desk ni monaco en la página servida. La carga caliente confirma caché plena (`transferBytes` 0 en las tres navegaciones y recursos con duración 0).

### 3.4 Latencia de interacción

12 pointerdown sintéticos → siguiente `requestAnimationFrame`: **mediana 0,1 ms**, mín. 0 ms, máx. 4,9 ms (la primera repetición paga el calentamiento del pipeline de frames). La mediana refleja un bucle de eventos descargado en Chromium headless con la página quieta; no representa interacciones con widgets reales del Desk.

### 3.5 Memoria

| Medida | Cifra |
| --- | --- |
| JS heap usado al cargar (frío) | 2,58 MB (`performance.memory`) · 1,88 MB (CDP `JSHeapUsedSize`) |
| JS heap en reposo (12 s) | 3,679 MB al inicio y 3,680 MB al final (delta 616 bytes) |
| RSS renderer (`ps`) | 581,7 MiB tras la carga fría · 512,1 MiB tras las calientes · 501,2–669,4 MiB durante el reposo |
| RSS conjunto de la instancia | 989,1 MiB tras la carga fría · 885,4 MiB tras las calientes · 911,3–1.040,9 MiB durante el reposo |

El contraste entre ~3,7 MB de heap JS y cientos de MiB de RSS es el esperado: el RSS del renderer en macOS cuenta las páginas compartidas del framework de Chromium (V8/Blink y demás páginas del paquete cargadas por el proceso; el monaco de los workers no se cargó en esta página), y la suma de la instancia cuenta doble las compartidas entre procesos. Ninguna de las dos cifras es «memoria exclusiva de Filigranas»; el heap sí lo es de la página servida.

### 3.6 Inactividad breve

En 12 s de reposo con la página cargada: renderer 1,58 % de CPU; el conjunto de la instancia headless 12,25 % (la mayor parte, composición de 60 Hz del pipeline headless, no la página). Muestras de RSS cada 3 s estables (501,2–669,4 MiB renderer). **Esto no sustituye** una observación de actividad prolongada multi-hora (N/V).

### 3.7 Limpieza de procesos

Tras `Browser.close`: **0 procesos restantes** de la instancia (verificación por descendencia del PID y por el perfil temporal), 0 procesos matados a la fuerza, `forzoCierre: false`, perfil temporal eliminado y servidor HTTP cerrado. El arnés no deja procesos hijos huérfanos en el cierre normal.

## 4. Contraste con presupuestos existentes (solo lectura)

No se han inventado ni impuesto cifras nuevas; lo ya documentado se conserva tal cual:

- **`docs/validacion-v41/estado-requisitos.md`** registraba CA-10 como «no-verificado… Sin medición de binario/arranque/RAM/CPU» y, en límites generales, «Sin mediciones de rendimiento de binario, arranque, RAM, CPU o latencia», con el pendiente n.º 10: «CA-10/CA-05: medir binario, arranque, RAM/CPU y latencia; comparar la app nativa con el mockup». Este informe cubre la parte medible en este equipo (binario, arranque del paquete, RAM/CPU, latencia, procesos, inactividad); la comparación «app nativa vs mockup» sigue pendiente porque exige la `.app` nativa (N/V). RF-30 figuraba (y sigue) como parcial: «Linux/GPU, instalación y update A→B sin ejecutar».
- **`docs/validacion-v41/mock-produccion.md`** documenta las cifras previas que se conservan: el chunk del núcleo simulado `mock-CoQVo7mN.js` (2.044,64 kB) dejó de emitirse tras #208 y `pnpm build` completaba «en ~2 s». Hoy la misma orden completa (`tsc --noEmit && vite build`) se mide en 4,3–6,0 s en este equipo, de los que Vite informa 2,09–3,52 s; la ausencia del chunk verificada hoy coincide con aquella evidencia.
- **`src-tauri/src/sysmon.rs`** no fija ningún presupuesto numérico: es el lector ligero de CPU/RAM del sistema (`system_metrics`, línea 74) que usa la misma fórmula de RAM que el Monitor de Actividad de macOS (`internal - purgeable + wired + compressed`). Este arnés mide el consumo del arnés y del renderer de Chromium; `sysmon.rs` es el mecanismo del producto para observar el sistema y no lo sustituye.
- **Presupuestos del plan maestro (E3):** los presupuestos documentados en `docs/` y el contrato («presupuesto acumulado», RF-06/DEC-07) son de **tokens/contexto** (p. ej. 12.000 tokens por turno por defecto en `docs/capacidades.md`), no de rendimiento. No existe hoy un presupuesto numérico de rendimiento (MB, ms, CPU%) en `docs/`; por eso este informe solo registra cifras observadas y no declara objetivos cumplidos o incumplidos contra umbrales.

## 5. Límites N/V (no verificado aquí)

- **`WKWebView` nativo y `.app` firmada:** el arranque real de la aplicación nativa (ventana, backend real, Desk, SQLite) no se ha medido; las cifras de arranque son Chromium headless con `dist/` por HTTP local. Crear la `.app` requiere autorización expresa y queda fuera de este encargo.
- **Windows/Linux:** solo macOS arm64.
- **GPU nativa:** Chromium headless no usa la GPU real del equipo ni WebGL dentro del `WKWebView`; nada de render por GPU se ha medido.
- **Actividad prolongada multi-hora:** el reposo medido es de 12 s; no hay evidencia de estabilidad de RAM/CPU en sesiones largas.
- **Instalación y actualización A→B** (RF-30): sin ejecutar, igual que en el estado previo.
- **Interacción con widgets del producto:** la entrada es sintética sobre la página de producción servida (mensaje mínimo CA-12); no mide el Desk, monaco ni el terminal.
- **Variabilidad:** n=1 equipo; build n=2 ejecuciones (6,0 s y 4,3 s); arranque frío n=1 y caliente n=3; interacción n=12; reposo 12 s. Las cifras son órdenes de magnitud de un equipo concreto, no promedios ni garantías.

## 6. Reproducción

```sh
pnpm install --frozen-lockfile
node scripts/validacion-v41/rendimiento-medir.mjs
```

El arnés ejecuta las seis fases (build → binario → navegador → interacción → inactividad → limpieza) y **sobrescribe** `docs/validacion-v41/rendimiento-resultado.json` con la ejecución nueva; este informe y ese JSON corresponden a la ejecución del 13 de diciembre de 2026 registrada arriba. `node scripts/validacion-v41/rendimiento-medir.mjs --solo-navegador` repite solo la fase de navegador reutilizando `dist/` (útil para iterar; el JSON queda con `build`/`binario` a null). Tras registrar el tamaño del binario, `cargo clean --manifest-path src-tauri/Cargo.toml` devuelve el disco del worktree.

Nota sobre el JSON: `base.arbolLimpioAlArrancar: false` se debe a que el propio arnés y su salida eran archivos nuevos sin confirmar al medir; el SHA registrado es el del árbol confirmado (`f70e954744…`, rama `sesion/v41-rendimiento-ca10`).
