# Validación v4.1 · Contexto real en Workspace (RF-03/26, UX-43, CA-04/12)

**Base:** `origin/main @ b3be122` · **Fecha:** 2026-12-12 · **Refs:** #171
**Hallazgo:** #203 (`Context` en `src/next3/views/Workspace.tsx` mostraba siempre el checklist PM completado y `APTO · 1 nota baja · índice en permission_grants`, incluso en modo real).
**Requisitos:** RF-03 (Workspace y contexto de sesión), RF-26 (observabilidad veraz por dueño y valor desconocido etiquetado), UX-43 (estados semánticos con texto independiente del color) y CA-04/CA-12 (sin confirmación ni mocks en producción).

## Causa y corrección

| Problema | Corrección |
|---|---|
| `Context` en [Workspace.tsx](../../src/next3/views/Workspace.tsx) renderizaba literales fijos de PM y `APTO · 1 nota baja · índice en permission_grants` sin distinguir modo real ni datos del proyecto | Se extrae la proyección pura [contextoReal.ts](../../src/next3/data/contextoReal.ts) con `buildContextoRealVista` y `buildContextoDemoVista` |
| En modo real o producción no había separación entre datos vacíos, carga, error o snapshot de otro proyecto | `buildContextoRealVista` exige `sync.project === projectId` y `sync.core === 'ok'` antes de mostrar tareas, decisión o equipo; ante ausencia de `sync`, snapshot ajeno, `cargando` o `error` muestra estado explícito (`No verificable`, `Cargando`, `No disponible`) sin clase `.ok` |
| Checklist PM no reflejaba tareas vinculadas a la sesión | En modo real solo se muestran tareas de `w.tasks` con `t.sessionId === session.id`, con su fase/estado real (`faseTarea`) y sus `criteria` cuando existen; sin vínculo muestra `Sin tareas vinculadas` |
| Veredicto Jev presentaba `APTO` fijo como si certificara la sesión | En modo real proyecta `w.review` explícitamente acotado como `Última decisión registrada del proyecto`; sin registro muestra `Sin decisión registrada` (sin `.ok`) y con `ok: false` muestra `<veredicto> · No aprobada` (sin `.ok`) |
| Mocks alcanzaban el bundle de producción | En `Workspace.tsx`, `buildContextoDemoVista` solo se invoca bajo `import.meta.env.DEV && !a.real`; el bundle de producción (`dist/assets/index-*.js`) elimina los literales demo por tree-shaking |

## Recorrido comprobado

Pruebas ejecutadas sobre la proyección pura y sobre el componente real `Context` montado con SolidJS + Vite en Chromium headless (`tests/contextoReal.test.ts`), sin llamar a proveedores de IA ni modificar `real.ts`, `backend.ts`, `store.ts` ni CSS compartido:

| Caso | Resultado | Verificación |
|---|---|---|
| Datos vacíos en modo real (`tasks: []`, `review: undefined`, `sync.core: 'ok'`) | Verde | `Sin tareas vinculadas`, `Sin decisión registrada`, sin `.ok`, sin `APTO` ni `permission_grants` |
| Proyecto A con tarea vinculada + criterio + tarea de otra sesión + `w.review` registrada | Verde | Solo aparece la tarea de `sA` con su fase y `Criterios: …`; Jev muestra `ROUTE` + `Última decisión registrada del proyecto · …` |
| Cambio A → B con snapshot aún perteneciente a A (`sync.project !== projectId`) | Verde | `No verificable · El snapshot cargado pertenece a otro proyecto`, cero restos de A, sin `.ok` |
| Proyecto B con decisión no aprobada (`ok: false`) y tarea sin `sessionId` | Verde | `Sin tareas vinculadas`; Jev muestra `NO_APTO · No aprobada` + alcance de proyecto, sin `.ok` |
| Regreso B → A | Verde | Recupera tarea y decisión de A sin restos de B |
| Error de carga (`sync.core: 'error'`) y falta de propiedad (`sync: undefined`) | Verde | `No disponible` / `No verificable`, oculta datos previos y sin `.ok` |
| Modo demo en desarrollo (`!real && DEV`) vs producción (`!DEV`) | Verde | Demo explícito (`Modo demo · …`) solo en DEV; producción nunca muestra mocks y `dist/assets/index-*.js` queda libre de literales demo |

## Comandos

```sh
pnpm install --frozen-lockfile                                          # OK
pnpm build                                                              # OK (tsc --noEmit && vite build)
grep -l "permission_grants\|Definir esquema de permisos" dist/assets/index-*.js  # sin coincidencias
node --experimental-strip-types --test tests/contextoReal.test.ts       # 7 passed, 0 failed (incluye Chromium+Vite)
pnpm test                                                               # 232 passed, 0 failed, 1 skipped (browserQaRuntime opt-in)
```

## Límites

- `World.review` no porta `project`, `sessionId` ni marca temporal propios, y `World.tasks` no porta `projectId` ni marca de cumplimiento por criterio individual (en `real.ts`, `Task.sessionId` proyecta únicamente `t.sessions[0]`). La propiedad se verifica mediante `w.sync.project === projectId` y `w.sync.core === 'ok'`; si falta `w.sync`, se muestra como `No verificable` sin ampliar backend ni esquema.
- `w.review` representa la última decisión registrada en `jev_decisions` para el proyecto, no una certificación de toda la sesión.
- No se han tocado `src/next3/data/real.ts`, `src/next3/data/backend.ts`, `src/next3/store.ts`, `src/next3/patches/*` ni hojas CSS compartidas.
- La prueba de componente real en Chromium+Vite se ejecuta automáticamente cuando existe Chromium/Chrome local (como en esta validación); en entornos sin navegador se omite salvo `FILIGRANAS_REQUIRE_CHROMIUM=1`, manteniendo siempre activas las 6 pruebas unitarias de `buildContextoVista`.
