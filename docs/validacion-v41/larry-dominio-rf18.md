# Validación v4.1 — Dominio Larry (`RF-18`)

- **Fecha:** 2026-12-13
- **Base:** `origin/main @ c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-larry-dominio-rf18`
- **Modelo efectivo:** Gemini 4 Neon (Medium)
- **Alcance:** 100 % dominio TypeScript / Node puro (`src/next3/data/larryResumen.ts`, `src/next3/data/entrega.ts`, `src/next3/data/larryCambios.ts`, `src/next3/data/larryRevision.ts`). Sin compilar Rust, sin tocar `src-tauri/`, `src/next3/views/*` (incluido `Tools.tsx`), `src/ipc.ts` ni Chromium.
- **Referencias:** `RF-18`, `LAR-02`, `LAR-03`, `LAR-04`, `LAR-06`, `LAR-08`, `CA-08` (`Refs #173 #175 #170`).

---

## 1. Matriz auditada

| Requisito | Módulo(s) de dominio | Estado dominio TS | Pruebas deterministas | Límites N/V |
|---|---|---|---|---|
| `RF-18` (dominio) | `larryResumen.ts`, `entrega.ts`, `larryCambios.ts`, `larryRevision.ts` | Corregido y verificado en unidad TS | `larryDominioRf18`, `larry-resumen`, `larry-cambios`, `larry-revision`, `entrega` | UI `Tools.tsx` (`#222`/`#223`, `DEC-04`), backend Rust y comandos reales `git`/`gh` |
| `LAR-02` Cambios | `larryCambios.ts` | Corregido y verificado en unidad TS | `larry-cambios` (9), `larryDominioRf18` (3) | Diff real de `git`, binarios en disco y navegación al editor nativo |
| `LAR-03` Revisión | `larryRevision.ts` | Corregido y verificado en unidad TS | `larry-revision` (4), `larryDominioRf18` (1) | `git add`/`git reset` reales y selección por fragmento |
| `LAR-04` Ramas | `larryResumen.ts` | Corregido y verificado en unidad TS | `larry-resumen` (10), `larryDominioRf18` (5) | Inventario real de worktrees y escritores concurrentes en checkout compartido |
| `LAR-06` Git local | `larryResumen.ts`, `larryCambios.ts`, `larryRevision.ts` | Verificado en invariantes puras | `larry-resumen`, `larry-cambios`, `larry-revision`, `larryDominioRf18` | `fetch`/`pull`/`push`/stash reales con credenciales |
| `LAR-08` PR | `entrega.ts`, `larryResumen.ts` | Corregido y verificado en unidad TS | `entrega` (7), `larryDominioRf18` (5) | Creación/actualización/merge real de PR vía `gh` desde la app |
| `CA-08` Seguridad (invariantes cliente) | `entrega.ts`, `larryRevision.ts` | Corregido y verificado en unidad TS | `entrega`, `larry-revision`, `larryDominioRf18` | Aislamiento/secretos/approval en backend Rust (`src-tauri/`) |

---

## 2. Defectos reales hallados y corregidos (rojo → verde)

Todos los defectos se reprodujeron primero en rojo en `tests/larryDominioRf18.test.ts` (13/13 fallos iniciales) y quedaron en verde manteniendo 100 % de retrocompatibilidad con `tests/larry-cambios.test.ts`, `tests/larry-resumen.test.ts`, `tests/larry-revision.test.ts` y `tests/entrega.test.ts`.

### `src/next3/data/larryResumen.ts`
1. **`prDeRama()` ocultaba PR abierta/borrador tras una PR cerrada/fusionada previa:** `prs.find(...)` devolvía la primera coincidencia del arreglo. Ahora prioriza PRs activas (`open`/`draft`, sin distinguir mayúsculas) sobre `merged` y sobre `closed`/otros, desempatando por coincidencia exacta de rama (`p.branch === branch`) frente a prefijo de fork (`owner:branch`).
2. **`estadoArbol()` podía emitir falso `'limpio'`:** comprobaba `total === 0` antes de `preparados > 0` o `sinPreparar > 0`. Ahora evalúa `conflictos`, `mixto`, `preparado` y `sin-preparar` antes de declarar `'limpio'`.
3. **`describirDivergencia()` devolvía texto roto ante `NaN`/`Infinity`/negativos:** ahora comprueba `Number.isFinite` y valores no negativos, devolviendo `'Divergencia desconocida'` sin inventar ceros ni falsos estados verdes.
4. **`construirResumen()` atribuía el `upstream` de otra rama:** cuando `inventory.activeBranch` no tenía referencia remota y `args.branch` era otra rama con `upstream`, usaba `args.ahead`/`args.behind` de esa otra rama. Ahora exige que `args.branch` coincida con la rama activa (`!rama || !args.branch || args.branch === rama`).
5. **`contarCambios()` contaba espacios en blanco en `staged`/`unstaged`:** ahora normaliza con `.trim()`.

### `src/next3/data/entrega.ts`
6. **Carreras asíncronas durante `await descartar()` en `cargar()`, `revisar()` y `cancelar()`:** antes de esperar `deps.cancel(id)`, `s.fase` permanecía en `'confirmando'` y `s.review` seguía poblado, permitiendo dobles cancelaciones, lecturas obsoletas y que una operación antigua sobrescribiera el estado o invocara `deps.draft()`/`deps.review()` tras perder el turno. Ahora la limpieza de `congelado`, captura de `review.id` y transición de fase son síncronas antes de `await deps.cancel(id)`, y tras el `await` se revalida `mio === turno`.
7. **Congelamiento tardío/mutable de `draft` y `edicion` en `revisar()`:** antes se copiaba `edicion` después de `await deps.review(...)` y `draft` no se clonaba. Ahora `draft` (incluyendo `bases` y `commits`) y `edicion` se clonan antes de llamar a `deps.review(...)`, garantizando que `confirmar()` publica exactamente lo revisado.
8. **Validación de `review.id` y `review.code`, y limpieza de `draft` tras fallo de `cargar()`:** si el backend devuelve `id` o `code` vacíos o en blanco, `revisar()` descarta la revisión y vuelve a `'edicion'` con error en lugar de permitir confirmar con cadena vacía; `confirmar()` normaliza `typed.trim()`; `cargar()` limpia `draft` e `info` al iniciar para no dejar un borrador obsoleto editable si falla la recarga.
   - **Nota sobre `review.expiresAt`:** el tipo `Review` en `src/ipc.ts` (`{ id: string; message: string; code: string }`) no expone `expiresAt`. Dado que `src/ipc.ts` y `src-tauri/` están fuera de reserva, no se añade ni inventa caducidad en el contrato.

### `src/next3/data/larryCambios.ts`
9. **`unirCambiosPorRuta()` perdía conflictos (`status === '!'`) y `orig` en el segundo registro:** ahora preserva `status: '!'` si cualquiera de los registros es conflicto, preserva `orig: previous.orig ?? c.orig`, y normaliza espacios en `staged`/`unstaged`.
10. **`resumenLineas()` aceptaba `NaN`, `Infinity` y negativos como conocidos:** ahora exige `Number.isFinite` y `>= 0`, manteniendo `0` como recuento conocido (`+0 −0`).
11. **`existeEnDisco()`, `estadoArchivo()` y `contarFuentes()`:** normalización de espacios en `staged`/`unstaged`; `existeEnDisco()` distingue borrado en árbol (`unstaged === 'D'` → `false`), presencia en árbol (`unstaged` no-`D` → `true`) y conflictos (`true`), cubriendo `staged: 'A', unstaged: 'D'` y `staged: 'D', unstaged: 'M'/'U'`.

### `src/next3/data/larryRevision.ts`
12. **`seleccionIndice()` ante registros divididos `D`+`U` y renames con `orig` en blanco:** ahora unifica previamente con `unirCambiosPorRuta(changes)` para que un archivo eliminado en índice y recreado sin seguimiento sea seleccionable tanto en `'preparar'` como en `'retirar'`, normaliza espacios en `side` y exige `c.orig?.trim()` antes de añadir la ruta de origen en renames.

---

## 3. Límites explícitos N/V (No Verificados en este encargo)

- **Montaje UI de `Tools.tsx`:** pendiente de `#222`/`#223` y `DEC-04`. No se ha tocado ni montado `src/next3/views/Tools.tsx`.
- **Comandos reales `git`/`gh` y backend Rust (`src-tauri/`):** no se ha compilado Rust ni ejecutado `cargo test`; las pruebas validan únicamente las funciones puras y máquinas de estado del dominio TS con dependencias deterministas inyectadas.
- **Ventana nativa macOS / Chromium / `.app`:** no se abrió la aplicación nativa ni Chromium, ni se generó ningún paquete `.app`.
- **Coautoría y trailers (`LAR-CA-*`):** fuera de este encargo; los commits de esta rama siguen la práctica operativa vigente sin `Co-authored-by`.

---

## 4. Verificación ejecutada

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

- `pnpm install --frozen-lockfile`: OK (sin cambios en lockfile).
- `pnpm build`: OK (`tsc --noEmit` + Vite).
- `pnpm test`: OK — suite completa en verde, incluyendo `tests/larryDominioRf18.test.ts` (14/14), `tests/larry-cambios.test.ts` (9/9), `tests/larry-resumen.test.ts` (10/10), `tests/larry-revision.test.ts` (4/4) y `tests/entrega.test.ts` (7/7).
