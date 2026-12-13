# UX-34 · Temas Claro, Noche y Negro intenso

Refs #175 #176 #170 · `UX-34`, `UX-43`, `CA-05` · base `origin/main` @ `c7d4b42`.

## Qué cambia

- **Un solo modelo de tema.** Next usa `ThemeId = 'claro' | 'noche' | 'negro'` (`src/next3/types.ts`), que se corresponde uno a uno con el tema del núcleo `light | dark | amoled` (`src/app/store.ts`). `RealBackend.theme()` y `setTheme()` (`src/next3/data/real.ts`) traducen en los dos sentidos.
- **Negro intenso es el antiguo «Tema Codex».** `amoled` ahora pinta `data-fil="negro"`. Sigue existiendo la regla `[data-fil=codex]` en `patches/after.css` y además `styles.css` aplica a `codex` los mismos tokens que a `negro`. Así cualquier documento que aún marque `codex` se ve igual.
- **Ajustes → Preferencias** muestra tres tarjetas: Claro, Noche y Negro intenso. Tienen `aria-pressed` y `data-theme-id`. Se ha retirado el interruptor duplicado «Tema Codex» de `RealPreferencias` (`Conexiones.tsx`).
- **Paleta de comandos:** muestra «Tema <nombre>» para los dos temas que no están activos. Se ha retirado el comando aparte «Tema Codex (AMOLED)».
- **Barra lateral:** el botón recorre Claro → Noche → Negro intenso. El título y la etiqueta accesible indican el tema siguiente.
- **Editor:** `setEditorTheme` acepta los tres temas y usa Monaco oscuro (`contraluz-dark`) en Noche y en Negro intenso.

## Migración y fallback

| Valor guardado | Dónde | Resultado |
|---|---|---|
| `amoled` | `filigranas.ui.v1` o v0 (`contraluz.themePref`, `filigranas.contraluz.prefs`…) | Negro intenso (`normalizeTheme` ya existente) |
| `codex` / `negro` | `filigranas.ui.v1` | Negro intenso. `storedLegacyTheme` lo rescata antes de que el esquema v1, que solo acepta `light/dark/amoled`, lo convierta en `dark` |
| `codex` / `amoled` / `dark` / `light` | `fn3.theme` (Next sin núcleo) | Se traduce al tema de Next equivalente |
| desconocido (`turquesa`…) | `filigranas.ui.v1` | Noche (fallback del núcleo). Las demás preferencias (calma, borradores, etc.) se conservan |
| desconocido | `fn3.theme` | Claro. El valor guardado no se reescribe hasta que el usuario elige un tema |

## Tokens `[data-fil=negro]`

`--bg #000` · `--paper #0a0a0a` · `--raise #141414` · `--ink #ededed` · `--ink2 #b0b0b0` · `--ink3 #8a8a8a` · `--line #262626` · `--bad #ff8b7e` · `--warn #e8b45f` · `--ok #95cf9f` · `--light: none` · `color-scheme: dark`.

Los colores semánticos son hex fijos y no dependen de `--h`, el tono dinámico de cada proyecto que usa `Glyph`.

## Contraste medido en Chromium (colores resueltos por el navegador)

| Par | Ratio | Umbral exigido |
|---|---|---|
| ink / bg | 17.94 | ≥ 7 |
| ink / raise | 15.74 | ≥ 7 |
| ink2 / bg | 9.68 | ≥ 4.5 |
| ink3 / bg | 6.08 | ≥ 4.5 |
| ink3 / raise | 5.34 | ≥ 4.5 |
| bad / bg | 9.25 | ≥ 4.5 |
| warn / bg | 11.12 | ≥ 4.5 |
| ok / bg | 11.70 | ≥ 4.5 |

## Evidencia: `tests/temaNegroIntenso.test.ts`

La prueba monta `Ajustes` real con `createApp`, `RealBackend` y `appActions`, sobre un IPC de Tauri controlado y con `styles.css` y `after.css` de producción. Usa `runBrainMountHarness`, con una caché de Vite aislada y `hmr: false`. Hace cuatro cargas reales de la página (`location.reload`), encadenadas mediante `sessionStorage`:

1. Parte de `theme: 'codex'` guardado. Comprueba que se abre en Negro intenso (`appState.theme === 'amoled'`, `data-fil="negro"`, tarjeta activa) y que el borrador guardado se conserva. Comprueba también que hay exactamente tres tarjetas, «Claro | Noche | Negro intenso», y que no aparecen ni «Tema Codex» ni «AMOLED». Después cambia de tema haciendo clic en las tarjetas Claro, Noche y Negro intenso. En cada cambio verifica que coinciden el núcleo, `data-fil`, Next, `localStorage`, `color-scheme` y `aria-pressed`. Mide los contrastes de la tabla anterior. Por último cambia `--h` de 0 a 210 en un contenedor y en `<html>`: el color del proyecto cambia, pero `--bad`, `--warn` y `--ok` no, y un error dentro del contenedor del proyecto sigue usando `--bad`.
2. Tras recargar, se restaura Negro intenso con el fondo en `rgb(0, 0, 0)`.
3. Con `theme: 'turquesa'` guardado, el fallback es Noche, y `calma` y los borradores se mantienen.
4. Con `contraluz.themePref = "amoled"` (formato v0), el resultado es Negro intenso.

Verificación local: `pnpm install --frozen-lockfile`, `pnpm build` y `pnpm test` dan 280 pruebas: 279 ✔, 0 ✖ y 1 omitida, que ya estaba omitida en la base. En la primera ejecución completa fallaron dos arneses de Chromium ajenos a este cambio (`opencodeUi` y `quickRunCabecera`). Pasan ejecutados por separado y en la segunda ejecución completa. Lo atribuyo a la carga de ejecutar en paralelo.

## Límites

- **Falta la captura en la ventana nativa** de Tauri/WKWebView en macOS. La prueba usa Chromium headless, así que ni el semáforo de 48 pt ni el vibrancy nativo se han comprobado visualmente en Negro intenso. Ninguno de los dos se ha tocado.
- No es un editor de temas: solo hay tres temas fijos. El color de cada proyecto sigue siendo el `hue` que ya existía.
- El arnés no cubre el modo `themePref: 'system'` del núcleo, que no ha cambiado.
- `src/next3/data/backend.ts` cambia solo en sus tipos (`theme?()` y `setTheme?()` pasan a usar `ThemeId`). Es necesario para que `RealBackend` compile con el tercer tema.
