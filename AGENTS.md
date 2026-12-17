# Instrucciones del proyecto

- Aplica las [reglas de trabajo](src-tauri/resources/reglas.md).
- Respeta la [norma obligatoria del semáforo macOS](src-tauri/resources/skills/design-loop/references/semaforo-macos.md).
- Consulta el [inventario de aceptación](docs/aceptacion-v1.md) antes de cambiar flujos de V1. Abre solo la skill pertinente en [`src-tauri/resources/skills`](src-tauri/resources/skills).
- Usa una sola instalación de Filigranas en macOS. Para verificar cambios, usa las pruebas, el navegador o el modo de desarrollo desde el repositorio. Crear otra aplicación `.app` o reemplazar la instalada requiere autorización expresa del usuario.
- Usa `pnpm install --frozen-lockfile` y `pnpm build` desde la raíz del repositorio.

## Filosofía: mantenimiento y mejora continua

Filigranas está en mantenimiento: se perfecciona la aplicación que existe en lugar de reinventarla.

- Estabilidad antes que funcionalidades nuevas; refinamiento antes que rediseño; simplificación antes que complejidad.
- Se trabaja sobre necesidades reales con evidencias, no sobre ideas especulativas ni suposiciones.
- La experiencia de usuario pesa más que una métrica técnica aislada.
- Los cambios son incrementales y preservan lo que ya funciona.
- Decide el usuario; los agentes ejecutan.
- No se abren bloques funcionales nuevos, rediseños ni arquitecturas nuevas sin una necesidad demostrada y una issue que el usuario haya creado o aceptado expresamente.
- No se amplía el alcance por iniciativa propia: lo que aparezca fuera de alcance se registra como issue nueva.

## Flujo obligatorio

**Issue → rama/worktree → implementación → pruebas → PR → code review independiente → correcciones → aprobación del usuario → merge → cierre de la issue → limpieza.**

Ninguna tarea empieza sin issue y ninguna PR se integra sin code review independiente y sin autorización del usuario. Es compatible con «ejecuta cambios simples directamente» (`reglas.md`): dentro de una issue, lo simple se hace sin plan previo.

### 1. Issues: fuente de verdad del trabajo

- Antes de empezar, busca una issue que cubra el trabajo (`gh issue list --search`). Reutilízala o actualízala y crea una nueva solo si no existe.
- Una issue por unidad de trabajo coherente, no por commit. Usa las [plantillas](.github/ISSUE_TEMPLATE): contexto, objetivo, alcance, criterios de aceptación, dependencias y evidencias de validación.
- Etiquetas: un tipo (`bug`, `enhancement`, `documentation`, `proceso`) y una prioridad justificada en el cuerpo:
  - `P0`: bloquea el uso diario o arriesga datos.
  - `P1`: necesario para la versión estable.
  - `P2`: mejora incremental.
- Añade si corresponde un estado: `validación pendiente`, `bloqueado` (credenciales, acceso o decisión) o `pospuesto` (decisión de producto).
- El agente crea, actualiza, vincula y cierra sus issues. Registra las evidencias como comentarios: comandos, resultados, enlaces a la CI y capturas.
- Una issue se cierra solo cuando se cumplen **todos** sus criterios con evidencia. Lo pospuesto o bloqueado queda abierto con su etiqueta; no se marca como hecho.

### 2. Ramas, worktrees y commits

- La carpeta principal `filigranas-ide` es del usuario: está en `main` y ahí ejecuta `pnpm app`. Ninguna sesión cambia de rama ni edita archivos en ella.
- Cada issue se trabaja en su propio worktree, creado desde `main`:
  `git fetch && git worktree add ../filigranas-ide-worktrees/filigranas-<n>-<tema> -b <tipo>/<n>-<tema> origin/main`, y después `pnpm install --frozen-lockfile` dentro del worktree.
  Ejemplo para la issue #310: rama `fix/310-quick-run-startup`, worktree `filigranas-310-quick-run`.
- Las ramas existentes (`sesion/<tema>`) no se renombran.
- Commits: el propio agente revisa el diff, agrupa los cambios y crea commits locales, con los hooks activos y sin desactivar la firma configurada (los repositorios temporales de los tests pueden prescindir de ella). No depende de herramientas externas como GitHub Copilot.
  - Separa los cambios independientes por tipo y unidad funcional (`feat`, `fix`, `refactor`, `docs`, `test`, `build` o `chore`). Para agrupar y redactar, sigue la [referencia de Larry](src-tauri/resources/skills/github-flow/references/larry.md). Su sección «Seguridad» también se aplica aquí (rutas concretas en `git add`, nada de `--no-verify`, `amend` ni `reset --hard`), salvo en el push y el rebase, que en este repositorio se rigen por la sección 4.
  - Mantén juntos los cambios inseparables y omite siempre `Co-authored-by`.
  - Añade el número de la issue al final del mensaje, dentro del límite de 72 caracteres: `fix(quick-run): handle missing command (#310)`.
- Los cambios son pequeños, trazables y reversibles. Comprueba después los commits nuevos, las rutas de cada uno y el estado del árbol de trabajo.

### 3. Pruebas antes de la PR

- Ejecuta las comprobaciones de la [plantilla de PR](.github/pull_request_template.md) que correspondan a la zona tocada.
- Un fallo se clasifica como regresión o como preexistente comparándolo con `main`. Nunca se borra ni se desactiva un test para conseguir una CI verde.

### 4. Pull Request

- Pon la rama al día: `git fetch` y, después, `git rebase origin/main` si no estaba publicada o `git merge origin/main` si ya lo estaba.
- El push de la rama de trabajo y la apertura de la PR contra `main`, con la [plantilla](.github/pull_request_template.md), forman parte del flujo. Requieren autorización expresa del usuario el merge, el push a `main`, las releases y cualquier otra publicación.
- La PR incluye la issue, el objetivo, la justificación técnica, las pruebas con sus resultados, los riesgos, las validaciones pendientes y capturas si hay cambios visuales.
- `Closes #n` solo si la PR cumple todos los criterios de aceptación. Si queda alguna validación (nativa, macOS, credenciales), usa `Refs #n` y la issue sigue abierta.

### 5. Code review independiente

- El implementador nunca es el único que valida su trabajo, y una CI verde no equivale a una review aprobada.
- Pídela con lo que haya disponible: la review de Copilot en GitHub, otro agente o sesión que no haya escrito el código (por ejemplo, `/code-review` de Claude Code o Codex en un contexto limpio) o una persona.
- El revisor analiza el diff real con su contexto: criterios de aceptación, corrección, seguridad, rendimiento, regresiones y cobertura de pruebas.
- Los hallazgos quedan registrados en la PR con `gh pr review --comment`, identificando al revisor real (agente, modelo y commit revisado). Si es posible, los bloqueantes se publican además como comentarios en la línea del diff (`gh api repos/<repo>/pulls/<n>/reviews` con `comments`), para que queden como conversaciones que hay que resolver. Cada conversación la resuelve quien la abrió o el usuario, no quien implementa la corrección. Nunca se simula una review ni una aprobación.
- Los hallazgos bloqueantes se corrigen antes de integrar y su respuesta queda en la PR. Si después de la review hay cambios sustanciales, se pide otra.
- Si no se puede conseguir una review independiente, la PR queda abierta y se informa del bloqueo.

### 6. Integración y limpieza

- **Ninguna PR se fusiona ni ninguna release se publica sin autorización expresa del usuario.** Antes de pedirla, comprueba la CI, la review y los criterios de aceptación.
- Todas las PR se publican con la cuenta del usuario, así que GitHub no puede registrar su aprobación como review. La aprobación es su autorización expresa: antes de fusionar, quien lo hace la deja anotada en la PR («Merge autorizado por el usuario el <fecha>», citando o enlazando la autorización).
- Tras el merge, verifica que la issue se cerró (o ciérrala con la evidencia) solo si no quedan criterios pendientes.
- Limpia desde la carpeta principal después de comprobar que la PR está fusionada (`gh pr view <n> --json state,mergedAt`; con squash, `git branch --merged` no lo detecta) y que no queda trabajo sin publicar: `git fetch --prune`, `git worktree remove ../filigranas-ide-worktrees/<worktree>` y `git branch -D <rama>`.
- Las reglas de protección y los permisos del repositorio solo los cambia el usuario.

### 7. Continuidad entre sesiones

- Al cerrar la sesión, deja en cada issue abierta un comentario con el estado, lo pendiente y el siguiente paso exacto. La siguiente sesión empieza por `gh issue list` y `gh pr list`.
