# H1 / OA-H1 — Diff Deliberado de Prompts (§5.2) para Aprobación Explícita

- **Rama candidata:** `sesion/transformacion-h1` (**Draft PR #141**, base `origin/main` @ `23aa779`, comparada frente a Línea Base A `8797ab1`)
- **Estado:** **Pendiente de aprobación explícita del usuario** (criterio #5 de `G-OA1`).
- **Principio aplicado:** Cero cambios operativos de Jev (`observar`/`sombra`); solo correcciones de seguridad, eliminación de contradicciones e higiene de contexto del turno 1.

---

## Cambio 1 — `xcode` condicional a marcadores Apple (`OA-T07`, `HALL-096`)

- **Anterior (`8797ab1`, `skills.rs`):** `xcode` se inyectaba en línea por defecto en el turno 1 de **todo** proyecto (`default_assignment("xcode") => true`), independientemente del stack del repositorio.
- **Nuevo (`huella.rs` + `skills.rs`):** `xcode` solo se activa automáticamente cuando `huella::de(project)` detecta marcadores Apple (`.xcodeproj`, `.xcworkspace`, `Package.swift`, `*.swift`, `Podfile`, `Info.plist`). El usuario puede forzarlo u omitirlo por proyecto en `skill_assignments`.
- **Motivo:** Eliminar ~1.000 tokens irrelevantes de guías Apple en proyectos Rust/TS/Web/Datos.
- **Efecto medido sobre los agentes:** Turno 1 de `builder` (Claude subsesión, sin extensiones) en proyectos no-Apple pasa de **2.026 → 1.026 tokens** (−49,4 %, bajo el gate de 1.200). En proyectos Apple se mantiene idéntico a A (**2.057 tokens**, `xcode` activo). Precisión en el banco de 24 encargos: **24/24**.

---

## Cambio 2 — Clasificación de tipo por palabra completa con negación (`OA-T08`, `HALL-098`)

- **Anterior (`8797ab1`, `capabilities.rs`):** Búsqueda por subcadena simple sin negación. Ejemplos rotos en A:
  - *"No toques el logo"* → clasificaba como `logo`.
  - *"No hagas un modelo de amenazas todavía; corrige el bug del login"* → clasificaba como `threat_model` (nivel `maximo`, modelo Fable).
  - `"css"` coincidía falsamente dentro de `"cssom"`.
- **Nuevo (`capabilities.rs`):** Coincidencia por palabra completa (o raíz explícita `*`) + ventana de negación de 4 palabras en la misma cláusula (`no`, `sin`, `nunca`, `ni`, `evita`, `omitir`, `omite`, `without`, `dont`/`don't`, `skip`, con excepción para *"sin embargo"*).
- **Motivo:** Evitar cargar extensiones y niveles de modelo equivocados cuando el usuario niega explícitamente una tarea.
- **Efecto medido sobre los agentes:** En el banco de 24 encargos, `X01` y `X03` pasan a `correccion` (acierto **22/24**; los 2 restantes `R06` y `A04` se analizan en §5 y tienen impacto de seguridad nulo).

---

## Cambio 3 — Políticas del núcleo `S1` en el chat directo y en el PM de Claude (`OA-27`, `OA-T40`)

- **Anterior (`8797ab1`, `claude.rs:170-175` y `368-372`):**
  - Chat directo de Claude:
    > `Eres «{name}», un agente ejecutor dentro de Filigranas IDE. El usuario o el coordinador del proyecto te encargan tareas concretas. Trabaja en la carpeta de la sesión y responde en español. Da prioridad a las instrucciones vigentes de ese proyecto sobre las skills incluidas, dentro de los permisos del entorno. Ejecuta el encargo tú mismo: en una sesión directa no hay herramientas de delegación ni se usan subagentes internos de Claude Code. Si una parte conviene hacerla en paralelo o con otro agente, propónselo al usuario o al Project manager, que son quienes delegan. Deja commit, push, merge y rebase a las acciones de Larry y del usuario.\n\n{rules}` *(NO incluía `politicas.md` `S1`).*
  - PM de Claude:
    > `{policy}\n\nUsa exclusivamente las herramientas MCP de filigranas (...)\n\n{rules}` *(NO incluía `politicas.md` `S1`, y SÍ incluía `{rules}` del ejecutor).*
- **Nuevo (`contexto.rs` `sistema()`):**
  - **Todas** las sesiones (PM, directa y subsesión en Claude, Codex y Antigravity) reciben **`S1` (`resources/politicas.md`) como primer segmento obligatorio**.
- **Motivo:** Garantizar invariante de seguridad `OA-27`: ningún agente opera sin las 7 políticas fundamentales (límites de carpeta, secretos, aprobaciones, no mutar historial Git, verificación real).
- **Efecto medido sobre los agentes:** +380 tokens en chat directo de Claude (**1.073 tokens** totales sin extensiones). Cobertura de `S1`: **100 %** de las sesiones.

---

## Cambio 4 — Retirada de `reglas.md` del ejecutor en el PM de Claude (§3.3 punto 1)

- **Anterior (`8797ab1`, `claude.rs:371`):** El PM de Claude recibía `{rules}` (`resources/reglas.md`, redactado para ejecutores que editan código y ejecutan tests) junto con `coordinadores/politica.md` (que le prohíbe usar herramientas directas).
- **Nuevo (`contexto.rs:78-82`):** `Sesion::Pm` recibe `S1` (`politicas.md`) + `S2` (`coordinadores/politica.md`) + `S2:sesion` (herramientas MCP del PM), **nunca** `reglas.md`.
- **Motivo:** Eliminar la contradicción directa entre reglas de ejecutor y política de coordinador.
- **Efecto medido sobre los agentes:** PM Claude pasa a **1.891 tokens** (+153 netos al añadir `S1` y quitar `reglas.md`), sin instrucciones contradictorias.

---

## Cambio 5 — Formulación única de precedencia y entrega sin dependencia rígida de Larry UI (`HALL-103`, §3.3 puntos 2–3)

- **Anterior (`8797ab1`, `politicas.md` punto 5 + `claude.rs` + `codex.rs`):**
  - `politicas.md` §5:
    > `5. Responsabilidades: el Project Manager coordina y delega; los ejecutores trabajan; Larry agrupa y crea los commits; el usuario autoriza publicación y merge. No hagas commit, push, merge, rebase ni reescrituras de historial.`
  - `claude.rs` / `codex.rs`:
    > `Da prioridad a las instrucciones vigentes de ese proyecto sobre las skills incluidas, dentro de los permisos del entorno. Deja commit, push, merge y rebase a las acciones de Larry y del usuario.`
- **Nuevo (`politicas.md` §5 + `contexto.rs::DELIVERY`):**
  - `politicas.md` §5:
    > `5. Responsabilidades: el Project Manager coordina y delega; los ejecutores trabajan y dejan los cambios sin commit; el usuario, o Larry cuando esté disponible, prepara los commits; el usuario autoriza publicación y merge. No hagas commit, push, merge, rebase ni reescrituras de historial.`
  - `contexto.rs::DELIVERY` (unificada en Claude, Codex y Antigravity):
    > `Deja los cambios sin commit: el commit, el push, el merge y el rebase los prepara el usuario, o Larry cuando esté disponible.`
  - Se elimina la frase redundante de precedencia de la identidad de sesión (la precedencia única vive en `politicas.md` cabecera).
- **Motivo:** Evitar que los ejecutores mencionen o dependan de un flujo de Larry cuando el usuario trabaja manualmente o fuera de ese flujo, y eliminar duplicación de la regla de precedencia (`OA-T18`).
- **Efecto sobre los agentes:** Instrucción uniforme, sin ambigüedad y verificada por el lint estático `oa_t18_prompts_have_one_precedence_one_delivery_rule_and_no_model_ids`.

---

## Cambio 6 — Orden de segmentos por estabilidad (`S1` → `S2` → `S2:sesion`, §7.3)

- **Anterior (`8797ab1`):**
  - En `claude.rs` subsesión: identidad variable (`Eres «{name}»...`) iba **antes** de `POLICIES` y `RULES`.
  - En `codex.rs` PM: `politica.md` iba **antes** de `POLICIES`.
- **Nuevo (`contexto.rs:76-86`):** Siempre `S1` (`politicas.md`) → `S2` (`reglas.md` o `coordinadores/politica.md`) → `S2:sesion` (identidad con nombre).
- **Motivo:** Maximizar el prefijo estable común entre sesiones y turnos para mejorar el aprovechamiento de *prompt caching* de los proveedores.
- **Efecto sobre los agentes:** Sin cambio semántico; mejora determinismo y prefijo cacheable.

---

## Cambio 7 — El PM de Claude declara `asignar_archivos` en su lista de herramientas MCP (§3.3)

- **Anterior (`8797ab1`, `claude.rs:371`):**
  > `Usa exclusivamente las herramientas MCP de filigranas (catalogo_proveedores, delegar, estado_sesiones, esperar_sesion, continuar_sesion)...`
- **Nuevo (`contexto.rs:19`):**
  > `Usa exclusivamente las herramientas MCP de filigranas (catalogo_proveedores, delegar, estado_sesiones, esperar_sesion, continuar_sesion, asignar_archivos)...`
- **Motivo:** `asignar_archivos` ya existía y estaba registrada en el servidor MCP de `delegate.rs`, pero el prompt del PM no la listaba.
- **Efecto sobre los agentes:** El PM puede asignar archivos en sesiones compartidas sin desconocer la herramienta disponible.

---

## Cambio 8 — Enrutado por familia real del catálogo (`routing.rs`, `HALL-094`)

- **Anterior (`8797ab1`):** Identificadores fijos en `routing.rs`; en `23b7976` se introdujeron regresiones temporales (retirada de `fable` y cambio del defecto de Antigravity).
- **Nuevo (`routing.rs`):** Selección por familia real (`luna`, `sol`, `astra` en Codex con mayor versión numérica, excluyendo auxiliares ocultos como `codex-auto-review`; `haiku`/`sonnet`/`opus`/`fable` en Claude; modelo por defecto en Antigravity).
- **Motivo:** Evitar roturas cuando los proveedores publican nuevas versiones de modelo y restaurar exactamente las decisiones de Línea Base A.
- **Efecto medido sobre los agentes:** Decisiones de modelo idénticas a A en todos los encargos salvo `X01`/`X03` (donde corrige el falso positivo por negación).

---

## Cambio 9 — Retirada de ID literal de modelo en esquema de herramienta `delegar` (`delegate.rs:109`, §7.4)

- **Anterior (`8797ab1`, `delegate.rs:109`):**
  > `Opcional: ID exacto ofrecido por el catálogo del proveedor. Requiere agente explícito. Se valida antes de enviar el encargo; por ejemplo gpt-6.1-sol si está disponible.`
- **Nuevo (`delegate.rs:109`):**
  > `Opcional: ID exacto ofrecido por el catálogo del proveedor. Requiere agente explícito y se valida contra el catálogo real antes de enviar el encargo.`
- **Motivo:** Eliminar referencias a identificadores de modelo concretos en prompts/esquemas estáticos (`OA-T18`).
- **Efecto sobre los agentes:** El PM consulta `catalogo_proveedores` en lugar de sesgarse hacia un ID literal del esquema.
