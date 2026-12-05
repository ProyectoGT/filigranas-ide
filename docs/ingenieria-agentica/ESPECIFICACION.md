# FILIGRANAS · INGENIERÍA AGÉNTICA
## Especificación independiente de producto e implementación — Engineering Mode

**Versión:** 1.1 · 5 de diciembre de 2026  
**Repositorio de referencia:** https://github.com/ProyectoGT/filigranas-ide  
**Estado:** aprobada para inicio de implementación incremental (`AE0`/`AE1` sobre base v1.3 `48134ab`).  
**Documento relacionado:** `docs/consolidacion/FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.3.md` (71 requisitos, 124 escenarios de aceptación) y `docs/ingenieria-agentica/ADR-002_INGENIERIA_AGENTICA.md`.  
**Ámbito:** metodología, experiencia de trabajo y control de ingeniería dentro de Filigranas. No sustituye la especificación v1.3 ni certifica que sus capacidades estén terminadas.

> La IA escribe, investiga y ejecuta. Filigranas conserva la intención, las decisiones, las restricciones y la evidencia. La persona dirige el producto y mantiene autoridad sobre lo que se acepta, se publica y se pone en funcionamiento.

---

## 0. Resumen ejecutivo

El objetivo de esta iniciativa es evitar que un proyecto que comienza con ingeniería rigurosa termine convertido en una sucesión de prompts, cambios reactivos y afirmaciones de los agentes difíciles de verificar. Filigranas debe hacer que una buena metodología sea la forma más fácil de trabajar, no una disciplina que el usuario tenga que recordar e imponer en cada conversación.

La evolución se denomina **Engineering Mode**. No es un modelo de IA, un agente adicional, una pantalla principal ni un prompt largo de sistema. Es una modalidad de trabajo del Workspace, respaldada por contratos de dominio, políticas y evidencias verificables. Aprovecha el PM, Jev, Flow, Brain, Studio, Larry, GitHub, Browser, Sandboxes, Remote y Entrega definidos en v1.3; no crea sustitutos de estos sistemas.

La aportación principal es una **especificación viva y versionada** que enlaza objetivos, requisitos, decisiones arquitectónicas, trabajo, revisiones y pruebas con el código que realmente se ejecuta. Debe ser posible entender el proyecto desde sus decisiones y resultados, aunque se hayan perdido conversaciones, cambiado de proveedor o transcurrido meses desde la última sesión.

### Resultado que debe experimentar el usuario

1. Explico lo que quiero construir o modificar, con texto, imágenes, documentos y referencias.
2. Filigranas me ayuda a convertir la intención en un alcance verificable, sin imponer formalidad innecesaria.
3. Reviso las decisiones de producto y las consecuencias técnicas que merecen mi intervención.
4. Apruebo una revisión concreta del alcance y de la estrategia de ejecución; puedo delegar decisiones ordinarias dentro de límites explícitos.
5. Los agentes investigan, implementan, prueban y revisan de manera coordinada. Puedo intervenir y hablar con cualquiera de ellos.
6. Veo qué está previsto, qué se ha implementado, qué se ha probado, qué está bloqueado y por qué, a partir de registros reales.
7. Si cambio de opinión, el sistema calcula el impacto, conserva las decisiones anteriores e invalida las evidencias afectadas. No se pierde el control del trabajo.
8. Una entrega solo se presenta como aceptada cuando cumple sus condiciones. La publicación y el despliegue siguen siendo decisiones diferenciadas.

**Principio rector:** la conversación sigue siendo la superficie principal de trabajo. El rigor vive en el núcleo y se hace visible en el contexto adecuado, no en un exceso de formularios, paneles, aprobaciones o informes.

## 1. Mandato, relación con v1.3 y límites

### 1.1. Orden de ejecución

Esta especificación es independiente, para una fase posterior o incremental sobre una base v1.3 validada. No debe utilizarse para posponer el cierre de v1.3, el Artifact de diseño actualmente en revisión ni la corrección de sus defectos.

Antes de implementar una capacidad, fijar el HEAD real, revisar el registro `docs/consolidacion/IMPLEMENTACION_Y_EVIDENCIAS.md`, conocer los contratos existentes y verificar sus dependencias. El hecho de que un requisito v1.3 esté escrito, declarado completo o tenga una PR fusionada no demuestra su funcionamiento. Si la base necesaria no está aceptada, aislar el trabajo de Engineering Mode y no habilitar la función dependiente. Una integración bloqueada no impide investigar o gestionar requisitos locales.

Este documento introduce 36 requisitos propios (`AE-01` a `AE-36`) y 48 escenarios de aceptación (`AE-T01` a `AE-T48`). No renumera los requisitos ni los casos v1.3. Los gates `GAE-0` a `GAE-5` son puertas de esta evolución y no reemplazan los gates de v1.3.

### 1.2. Lo que se conserva de la especificación maestra

| Base v1.3 | Aplicación en Engineering Mode |
|---|---|
| WS-01–05, ED-01, AR-01–05 | Workspace por objetivo, checkout y host autoritativos, runtime independiente, persistencia, recuperación y un dueño por perfil. |
| IN-01–02, OR-01–02 | Ideas, tareas y revisión cruzada se reutilizan; no se crea un segundo gestor de proyectos. |
| CH-01–03, Q-01–02, MD-01–02 | Chat libre, bloques multimodales, cola y continuidad entre modelos. El contrato de ingeniería viaja con el trabajo sin modificar el mensaje original. |
| TK-01–02, AU-01–05 | Contexto selectivo, presupuesto causal, deduplicación, pausa, handoff y revocación comunes. No se crea otro contador de automatizaciones. |
| ST-01–03, GH-01, BR-01, CI-01–03 | Studio, Git y CI contextualizados; las revisiones y evidencias se vinculan a la revisión real. |
| RM-01–06, SB-01–06, QA-01–06 | Ejecución, acceso remoto y QA bajo sus propias fronteras verificadas. No se confunde worktree con sandbox. |
| DP-01–05, CF-01–05 | Entrega externa solo bajo autorización y gates existentes. Tunnel/Access no son requisitos de Engineering Mode. |
| UI-01–03, VT-01, NF-01, SEC-01 | UX cohesionada, viabilidad, presupuestos medidos, no pérdida, seguridad y aceptación nativa. |

### 1.3. Alcance y exclusiones

Incluido: modos de trabajo, ciclo de definición y ejecución, especificación viva, arquitectura y decisiones, planificación adaptativa, roles, contratos de delegación, trazabilidad, evidencias, aceptación, control de cambios, incorporación de proyectos existentes, persistencia y experiencia de Workspace.

Excluido de esta versión: nuevo IDE, modelo de IA propio, gestor empresarial de cartera, CRM, colaboración multiusuario, sistema de facturación, marketplace, infraestructura cloud, otro scheduler, otra base de datos autoritativa, sistema de control de versiones sustitutivo de Git, nuevas integraciones externas y rediseño general de Contraluz (única interfaz activa; `Trama` no existe en el repositorio). El modo tampoco pretende garantizar que un modelo sea infalible ni sustituir el criterio humano.

No se obliga a crear un PRD, una ADR o un worktree para una pregunta trivial. No se obliga a utilizar el PM en cada chat. Las exigencias de diseño son proporcionales al impacto, no al tamaño aparente del prompt.

## 2. Vibe coding e ingeniería agéntica: la diferencia operativa

En Filigranas, estos conceptos no se utilizan para etiquetar a las personas ni para prohibir la experimentación. Sirven para distinguir cómo se decide que un cambio es correcto.

| Dimensión | Trabajo improvisado | Ingeniería agéntica en Filigranas |
|---|---|---|
| Intención | Solo está en el último prompt. | Alcance y objetivo recuperables, con revisión y criterios. |
| Decisiones | Quedan dispersas en el chat. | Decisiones registradas con razones, alternativas y vigencia. |
| Trabajo | El agente modifica lo que considera necesario. | Delegación contextualizada, checkout, límites y resultado esperado. |
| Calidad | La pantalla parece funcionar o la IA afirma que terminó. | Pruebas y revisión de acuerdo con el riesgo y los contratos. |
| Cambios | Repetir instrucciones y corregir sobre la marcha. | Cambio explícito, análisis de impacto y revisión selectiva. |
| Continuidad | Un chat largo o un resumen manual. | Especificación, decisiones, evidencia y checkpoints persistentes. |
| Cierre | Número de tareas o tests verdes. | Cumplimiento de condiciones de aceptación sobre una revisión candidata. |

La disciplina no es una secuencia rígida de fases. Se puede explorar una solución, implementar un ensayo reversible y volver a definir la arquitectura. Lo que no se debe hacer es convertir una hipótesis en un compromiso, una prueba simulada en una aceptación o una decisión delegada en un permiso ilimitado.

## 3. Modos de trabajo y entrada al Workspace

### AE-01 · Tres modalidades de trabajo · P0

El modo pertenece al **objetivo/workspace**, no al modelo, al tema visual ni a un chat aislado. El proyecto puede sugerir un modo por defecto, sin obligar a que todos sus objetivos lo compartan.

| Modalidad | Uso previsto | Contrato |
|---|---|---|
| Exploración | Investigar, experimentar, crear prototipos y Artifacts. | Hipótesis y resultados diferenciados de decisiones aceptadas. Escrituras y pruebas dentro de la política efectiva. |
| Desarrollo directo | Preguntas, correcciones y cambios acotados. | Intención, alcance y verificación proporcional. Reutiliza el flujo habitual; no obliga a elaborar documentación extensa. |
| Ingeniería agéntica | Proyectos, funcionalidades relevantes, migraciones y replanteamientos. | Especificación versionada, decisiones, plan, delegación, evidencia y aceptación según riesgo. |

El modo directo no equivale a desactivar permisos, pruebas obligatorias ni restricciones de ejecución. Exploración tampoco concede acceso adicional. El modo Engineering no modifica por sí mismo permisos, coste, proveedor, sandbox o rama. El selector de modo debe distinguirse del selector de modelo y de la elección enviar/encolar/steer.

### AE-02 · Entrada natural y promoción · P0

Permitir empezar desde Inicio, una idea, un chat existente, un proyecto/repo, una incidencia, una especificación importada o un objetivo de Flow. Un asistente ligero propone el modo adecuado y explica en una línea el motivo. El usuario elige; nunca migrar silenciosamente una sesión o activar automatización.

Convertir una exploración en un objetivo de ingeniería conserva mensajes, adjuntos, Artifacts, decisiones candidatas y cambios existentes. Crear vínculos, no copiar historias completas ni iniciar otro agente por defecto. Volver a modo directo o archivar un objetivo no elimina gates, compromisos, evidencias ni autorizaciones activas. Una operación que sigue perteneciendo a un alcance protegido conserva sus controles aunque cambie la modalidad.

### AE-03 · Rigor proporcional al riesgo · P0

Clasificar cada cambio en un perfil de control, distinto del modo seleccionado. La clasificación inicial puede combinar heurísticas deterministas (rutas, dependencias, esquema, contratos, destino, permisos), reglas del proyecto y una propuesta de agente. Una clasificación incierta exige análisis o revisión, no una reducción silenciosa del rigor.

| Perfil | Ejemplos | Evidencia y controles mínimos |
|---|---|---|
| Ligero | Texto, ajuste visual acotado, bug pequeño y reversible. | Intención/alcance, diff, comprobación pertinente, regresión y salida explícita. |
| Estándar | Funcionalidad, refactor de módulo, cambio de interfaz o integración interna. | Criterios de aceptación, plan breve, contrato si cambia, tests, revisión por riesgo y evidencia. |
| Crítico | Autenticación, autorización, secretos, migraciones, pérdida de datos, contratos incompatibles, automatización, despliegue/infraestructura. | Análisis de riesgos, decisión arquitectónica, plan de recuperación, pruebas negativas, revisión independiente y aprobación aplicable antes de efectos. |

El perfil se puede elevar en cualquier fase. Reducirlo exige razón auditable y autoridad adecuada; no es una forma de evitar un gate. Una modificación pequeña puede ser crítica. Un refactor amplio puede ser estándar si su impacto real y aislamiento están demostrados.

**Exposición en UX y capa determinista:** el usuario elige el **modo** (`AE-01`); el **perfil de riesgo** se infiere automáticamente en Rust a partir de heurísticas deterministas (rutas sensibles, esquemas, permisos, despliegue) y permanece silencioso en modo directo salvo que escale a *Crítico* o active un gate adicional. Los análisis semánticos más profundos (p. ej. contradicción con ADR o impacto conceptual) son asistidos por agente bajo demanda y marcados como propuesta, nunca como verdad determinista.

### AE-04 · Importación de un proyecto existente · P1

No asumir que todos los proyectos comienzan desde cero. Para adoptar Engineering Mode sobre un repo existente, realizar inventario acotado: documentación vigente, rama/HEAD, arquitectura observable, capacidades, contratos, tests, CI y riesgos. Distinguir lo que dice la documentación de lo que hace el código. Identificar decisiones históricas desconocidas como tales; no inventar su justificación.

Generar una línea base de adopción revisable y permitir aceptar el estado actual por áreas. No reescribir todo el repositorio ni reconstruir artificialmente cada requisito histórico. Vincular el código y las evidencias existentes donde sea fiable. Las discrepancias entre intención y comportamiento se registran como deuda, defecto, cambio pendiente o decisión por aclarar, no se arreglan automáticamente durante el inventario.

## 4. Especificación viva, fuentes y decisiones

### AE-05 · Alcance y especificación canónica · P0

El Workspace puede gestionar un contrato de ingeniería del proyecto y revisiones por objetivo. El contrato contiene intención, usuarios/actores, alcance incluido/excluido, restricciones, requisitos, criterios de aceptación, dependencias, riesgos y referencias a Artifacts/decisiones. Debe poder comenzar con una frase y crecer según necesidad; los campos que no sean aplicables pueden quedar explícitamente sin definir.

Mantener una representación estructurada para validar identidades, estados y dependencias, y una representación Markdown legible y exportable. No convertir el Markdown en una plantilla de miles de líneas obligatoria. Reutilizar la documentación del repo y relacionarla con el contrato.

**Fuente de verdad propuesta:** el runtime autoritativo posee el estado operativo y las revisiones registradas del contrato; Git/documentos contienen fuentes y snapshots de especificaciones revisables. No son dos autoridades editables sin reconciliación. Una edición externa se importa como nueva propuesta de revisión, con comparación y aprobación aplicable, nunca sobrescribe silenciosamente una revisión activa. La selección de la implementación concreta debe cerrarse en ADR tras inspeccionar v1.3.

### AE-06 · Importación, exportación estructurada y procedencia · P0

Importar Markdown, referencias a archivos, documentos y requisitos previamente registrados. Conservar archivo original, hash SHA-256, versión, IDs existentes y anclajes verificables. Usar referencias estables a fuente/versión y ubicación; las líneas son orientativas cuando cambia un archivo. No enviar todo el repositorio a un LLM para obtener datos que pueden extraerse determinísticamente.

**Acotación de round-trip (v1.1):** la exportación produce Markdown estructurado con encabezados/anclajes canónicos por ID estable (`REQ-*`, `CRIT-*`, `ADR-*`) y manifiesto estructurado opcional; la importación extrae determinísticamente esos bloques y conserva el texto no estructurado original como anexo sin prometer reconciliación bidireccional sobre Markdown arbitrario editado libremente. Si se utiliza un agente para extraer estructura adicional, su resultado es una propuesta: mostrar ambigüedades, duplicados, omisiones, conflictos y relaciones no demostradas. Permitir revisión antes de aceptar. No inventar criterios ausentes, renumerar IDs de fuentes ni traducir de forma que altere su semántica. Evitar exportar secretos o datos privados por defecto.

### AE-07 · Requisitos y criterios de aceptación · P0

Cada requisito tiene ID estable, objetivo, título, descripción, tipo (funcional/no funcional/restricción), prioridad, criterios verificables, fuentes, estado y revisión. Las historias de usuario, reglas de negocio, contratos, pantallas y requisitos no funcionales pueden coexistir. Los criterios tienen identidad propia y relación explícita con casos de prueba.

Aceptar un requisito significa aprobar su contenido y sus condiciones, no afirmar que está implementado. El estado de la implementación y el de la validación se mantienen separados. Las relaciones requisito–tarea–prueba pueden ser muchos a muchos. No considerar que una tarea completada satisface automáticamente todos sus requisitos.

Los criterios deben cubrir, cuando proceda, casos positivos, negativos, errores, seguridad, persistencia, concurrencia, rendimiento, accesibilidad y recuperación. Si no es posible medir una condición, explicitar observación manual, limitación o decisión pendiente. Un objetivo sin criterios aprobados puede investigarse, no presentarse como aceptado.

### AE-08 · Revisiones y baseline aprobado · P0

La aprobación vincula una revisión inmutable del alcance, requisitos, criterios, restricciones, perfil de control y política aplicable. Registrar actor, momento, revisión, motivo y límites; no equiparar aprobación de alcance con aprobación de publicación, ejecución de comandos o gasto ilimitado.

El usuario puede consultar diff entre revisiones, proponer cambios, aceptar o rechazar por ámbito y comparar el alcance candidato con el aprobado. El trabajo activo conserva su referencia a la revisión original; si una nueva decisión lo afecta, revalidar antes de continuar o reservar una intervención segura. Nunca alterar retrospectivamente el criterio contra el que se verificó un resultado.

### AE-09 · Investigación y viabilidad · P1

Separar hechos, hipótesis, alternativas, información de terceros y decisiones. Permitir que un agente investigue el repo, documentación autorizada, APIs o alternativas técnicas y produzca un resultado con fuentes, fecha, entorno, versión y límites. Antes de comprometer una dependencia o arquitectura crítica, ejecutar ensayos pequeños sobre capacidades reales cuando corresponda.

Una investigación no es automáticamente una decisión aprobada. Un documento generado, una prueba de contrato y un servicio real son tipos de evidencia distintos. Si la información está incompleta, registrar la incógnita y su impacto; evitar que el agente rellene huecos con supuestos no marcados.

### AE-10 · Arquitectura y ADRs proporcionadas · P0

Registrar decisiones relevantes con contexto, alternativas consideradas, decisión propuesta, consecuencias, riesgos, contratos afectados, evidencia y estado. Usar ADRs completas cuando la decisión afecta arquitectura, seguridad, datos, costes relevantes, interoperabilidad o migración. Para decisiones reversibles ordinarias basta un registro breve de la tarea.

Distinguir decisiones propuestas, aceptadas, rechazadas, supersedidas y pendientes. Vincular revisiones a requisitos, componentes y pruebas. Una decisión nueva puede sustituir otra, no borrarla. El agente puede presentar diagramas y contratos desde Studio o archivos Markdown, sin exigir un formato específico. Las decisiones delegadas deben quedar identificadas y justificadas en el alcance permitido.

### AE-11 · Brain como memoria de ingeniería · P1

Brain conserva conocimiento duradero aceptado y referencias a decisiones, restricciones, vocabulario, contratos y aprendizajes. El registro de ingeniería es autoritativo para estado/revisiones; Brain ofrece búsqueda y recuperación, no una segunda copia editable de esos estados.

Separar memoria personal, conocimiento aceptado del proyecto, hipótesis y resultados de un intento. No promocionar automáticamente todos los chats, comentarios o sugerencias de agentes a conocimiento oficial. Una decisión supersedida aparece como histórica y no se inyecta como regla vigente. Mostrar fuente y revisión en cualquier recuperación. Los permisos de acceso y transferencia v1.3 se mantienen.

## 5. Ciclo de ingeniería y control de cambios

### AE-12 · Ciclo adaptable, no cascada rígida · P0

El ciclo lógico es el siguiente. Las fases pueden repetirse, coexistir y solaparse en objetivos independientes si no vulneran dependencias ni permisos.

```mermaid
flowchart TD
  A[Idea o cambio] --> B[Investigar y delimitar]
  B --> C[Especificacion y criterios]
  C --> D[Arquitectura y estrategia]
  D --> E{Baseline y autorizacion aplicables}
  E -->|Aprobados| F[Plan y delegacion]
  E -->|Revisar| B
  F --> G[Implementar en checkout autorizado]
  G --> H[Verificar y revisar]
  H -->|Defecto| G
  H -->|Cambio de contrato| C
  H -->|Evidencia suficiente| I[Aceptacion de revision]
  I --> J[Entrega autorizada]
  J --> K[Observacion y aprendizajes]
  K -->|Nueva necesidad| A
```

La aprobación de una especificación no exige que toda la arquitectura sea conocida de antemano. Se permiten spikes y cambios reversibles explícitos. El núcleo debe impedir que una exploración no aprobada adquiera por sí misma autoridad de ejecución protegida, aceptación o despliegue. Los diagramas describen dependencias, no obligan a desarrollar un motor BPM separado.

### AE-13 · Planificación ejecutable en Flow · P0

Transformar criterios y decisiones en tareas del motor existente de Flow. Cada tarea tiene intención, criterios de finalización, requisitos/decisiones relacionados, dependencias, perfil de control, alcance de archivos/recursos cuando procede, estrategia de verificación, responsable y estimación opcional. Separar esfuerzo estimado de tiempo real; no prometer fechas basadas en la velocidad de un modelo sin datos.

El plan puede ser mínimo o detallado. Permitir dependencias paralelas, trabajo incremental y cambios justificados; validar ciclos, tareas huérfanas, incompatibilidad de escritores y prerequisitos. Las tareas de prueba, revisión y documentación son trabajo real cuando aportan una condición necesaria; no producir cientos de tareas decorativas. No duplicar `tasks`, `runs`, colas o scheduler.

### AE-14 · Contrato de delegación y resultados · P0

Cada encargo de ingeniería genera un envelope identificable ligado a la revisión aprobada, no un prompt como única fuente de verdad. Incluir:

- Identidad de proyecto, host, workspace, checkout, rama/base y objetivo.
- Revisión de alcance, requisitos, decisiones y criterios afectados.
- Tarea, dependencias, rol, proveedor/modelo efectivo y capacidades comprobadas.
- Instrucción del usuario y referencias autorizadas, sin reescribir el original.
- Recursos y operaciones permitidos, perfil de control, límites y presupuesto efectivo.
- Resultados esperados: diff, pruebas ejecutadas/no ejecutadas, evidencias, riesgos y condiciones pendientes.
- IDs de intento, correlación, idempotencia y raíz causal de automatización cuando exista.

Un encargo propuesto por el PM no concede permiso por sí mismo. La respuesta del agente es un resultado candidato con referencias observables, no la autoridad sobre su propio estado. El runtime valida identidad, permisos, leases y límites conforme a v1.3.

### AE-15 · Cambios de alcance y análisis de impacto · P0

El usuario puede replantear un proyecto mediante lenguaje natural, pero un cambio de requisito aceptado genera una propuesta versionada con motivo, diff e impacto. Identificar requisitos/criterios, ADRs, tareas, componentes, pruebas, Artifacts, riesgos y entregas potencialmente afectados. Combinar enlaces explícitos con análisis de dependencias del repo; marcar sugerencias heurísticas como incertidumbre.

Clasificar vínculos confirmados, posibles y desconocidos. No afirmar que no hay impacto si falta información. Mostrar consecuencias del cambio y opciones: aceptar, rechazar, aplazar, limitar o investigar. Un cambio de contrato incompatible, datos o permisos requiere las aprobaciones aplicables. Conservar trabajo anterior y resolver conflictos mediante checkpoints y límites seguros, sin cancelar, borrar o reescribir a ciegas.

### AE-16 · Desviación, deuda y recuperación del control · P1

Detectar desalineación entre baseline, plan, commits/diffs y evidencias: tareas sin requisito ni intención, requisito sin trabajo asignado, criterio sin prueba, cambio fuera de alcance, resultado afirmado sin respaldo, ADR contradicha, evidencias obsoletas o cambios manuales no reconciliados.

No convertir cualquier diferencia en error. El usuario puede introducir cambios manuales, resolver incidencias emergentes o aceptar deuda documentada dentro de su autoridad. Permitir clasificar, asignar y resolver desviaciones. Una desviación crítica de seguridad o integridad impide la aceptación afectada; las demás se tratan según perfil y riesgo. Las excepciones registradas no se contabilizan como pruebas superadas ni alteran los requisitos originales.

### AE-17 · Contexto mínimo y continuidad · P0

El agente recibe un paquete de contexto acotado a la tarea: intención, revisión, decisiones vigentes, criterios, dependencias, referencias, pruebas y restricciones necesarias. Las referencias enlazan a los originales y permiten ampliar selectivamente. No reconstruir todo el proyecto a partir de resúmenes ni reenviar documentación completa en cada turno.

Al cambiar de proveedor, reiniciar, reabrir el Workspace o recuperar un intento, verificar revisión, checkout, efectos confirmados/inciertos y presupuesto. El checkpoint y lineage de v1.3 se amplían con referencias al contrato, no se crea un segundo sistema de handoff. Medir llamadas, tokens y calidad de aceptación; no ahorrar tokens descartando criterios ni secretos mediante un supuesto resumen seguro.

## 6. Equipo de agentes, autonomía y límites

### AE-18 · Roles y responsabilidades · P0

Los roles son capacidades y responsabilidades de un encargo, no nombres de modelos obligatorios. Un proveedor puede desempeñar diferentes roles en intentos distintos si tiene las capacidades y permisos efectivos. Usar la configuración actual del usuario, no imponer nuevos proveedores.

| Rol / componente | Responsabilidad | Límite |
|---|---|---|
| Usuario / responsable de producto | Intención, alcance, prioridades, decisiones de producto y aceptación aplicable. | Puede delegar decisiones ordinarias bajo política explícita; no debe revisar cada línea. |
| PM | Coordinar, proponer descomposición, dependencias, asignaciones y síntesis de resultados. | No programa en lugar del agente técnico ni autoaprueba efectos o gates. |
| Jev | Routing, capacidad, contexto, cuotas y presupuesto. | No es programador obligatorio ni autoridad sobre la validez de un requisito. |
| Investigador / arquitecto | Viabilidad, alternativas, contratos, ADRs y riesgos. | Propuestas no equivalen a decisiones aceptadas. |
| Implementador (p. ej. Claude o Codex) | Cambios técnicos y pruebas en su checkout autorizado. | No certifica unilateralmente los cambios de riesgo ni amplía permisos. |
| Revisor | Contrastar requisitos, arquitectura, diff y pruebas sobre revisión concreta. | Permisos efectivos de lectura cuando corresponda; no modifica el objeto revisado. |
| QA | Ejecutar casos, reproducir fallos y registrar resultados observables. | No sustituye aislamiento o permisos por instrucciones de prompt. |
| Larry / Entrega | Revisión de cambios, preparación de commit, checks y entrega. | Merge, publicación y despliegue mantienen autorización separada. |

PM y agentes directos trabajan sobre el mismo contrato. No exigir un equipo completo para cada objetivo. Una tarea ligera puede resolverse por un solo agente y pruebas deterministas. Cuando se requiera revisión independiente, asignar otro intento/rol y, cuando sea viable, otro agente o modelo; documentar independencia real y limitaciones, no inventar una segunda sesión.

### AE-19 · Autonomía delegada y puntos de decisión · P0

Permitir una política por proyecto/objetivo que autorice decisiones reversibles, ejecución acotada, pruebas, cambios ordinarios y revisiones en el ámbito establecido. Mostrar de forma comprensible lo autorizado, lo excluido, límites de consumo, destinos, duración y mecanismo de pausa/revocación. La autonomía debe reducir confirmaciones repetitivas sin elevar permisos.

Requerir intervención según la política efectiva ante cambio material de alcance, decisión irreversible, riesgo crítico, pérdida de datos, permiso nuevo, gasto fuera del presupuesto, destino externo nuevo o aceptación/publicación no delegadas. Agrupar decisiones relacionadas para evitar interrupciones redundantes. Si falta intervención, el trabajo dependiente espera; el independiente puede continuar. El PM puede recomendar, no sustituir al actor autorizado.

### AE-20 · Paralelismo y ejecución real · P0

El plan usa el scheduler, reservas y leases de v1.3. Reutilizar worktrees por objetivo, con un único escritor incompatible por checkout y revisión coherente para los revisores. Los cambios paralelos sobre contratos compartidos requieren dependencias o un integrador responsable; no crear arquitecturas divergentes en cada agente.

Los agentes pueden trabajar de forma independiente, pero toda ejecución protegida requiere la frontera real verificada (incluido Docker Sandboxes cuando aplique). El Workspace muestra host/checkout/entorno efectivos. Si falta un proveedor, dispositivo, sandbox o permiso, marcar esa capacidad bloqueada y no simular su participación. La independencia de la UI no equivale a garantizar ejecución con el host apagado.

### AE-21 · Revisión cruzada y resolución de discrepancias · P0

Asignar revisión sobre SHA/diff/versión de Artefacto exactos y criterios previamente definidos. El revisor verifica cambios, busca contraejemplos, reproduce fallos y propone observaciones con prioridad, ubicación, causa y evidencia. Distinguir hallazgo confirmado, hipótesis, refutado y pendiente.

Enviar feedback al implementador y conservar la resolución y prueba de regresión. Una nueva revisión del código invalida o requiere revalidación de las observaciones afectadas. Si dos agentes discrepan, obtener evidencia y registrar la decisión del actor autorizado; no resolver por votación, confianza subjetiva o repetición de respuestas. La revisión de seguridad crítica no se omite por falta de un segundo modelo.

### AE-22 · Presupuestos, pausa y recuperación · P0

Reutilizar íntegramente TK-01–02, AU-01–05 y el journal de operaciones de v1.3. Todas las actividades automáticas relacionadas (plan, investigación, compactación, implementación, revisión, QA, retries, CI, deploy) heredan la raíz causal y cuentan dentro de los límites. Cambiar SHA, rol, fase, proveedor o sesión no rearma el presupuesto.

La pausa manual y la revocación se persisten, detienen nuevos efectos conforme a su alcance y se revalidan antes de cualquier despacho. Mostrar diferencia entre trabajo pendiente, aceptado por proveedor, cancelación solicitada, detenido confirmado e incierto. Ante caída o pérdida de ACK, consultar evidencia antes de repetir. No declarar exactamente una vez donde no se puede garantizar. El modo Engineering no necesita un proceso autónomo adicional ni credenciales nuevas para funcionar localmente.

## 7. Verificación, evidencia y aceptación

### AE-23 · Estrategia de verificación por requisito · P0

Definir casos de prueba y criterios antes o durante el diseño de forma proporcional. Los casos tienen ID, requisito/criterio, precondiciones, entorno, entradas, resultado esperado, método y tipo de evidencia exigido. Usar suites existentes y añadir regresiones reales; no duplicar tests por crear otra matriz. TDD es una técnica preferible cuando el contrato es claro, no una ceremonia obligatoria para cualquier cambio.

Distinguir unitario, contrato/fixture, integración, E2E, manual nativo, seguridad, rendimiento y proveedor externo real. Una prueba puede aportar evidencia parcial para un criterio. Si el requisito exige un servicio real, un fixture no completa esa variante. Una regresión de implementación no se tapa modificando los criterios o eliminando las pruebas.

### AE-24 · Evidencias inmutables y trazabilidad · P0

Registrar cada ejecución con identidad, requisito/criterio/caso, intento, revisión de especificación, revisión real del código y cambios locales cuando correspondan, entorno/configuración, comando o método, resultado observado, referencias y límites. Para Artefactos, conservar versión/hash. Para CI, repo + PR/check + SHA + run/attempt. Para operaciones externas, destino/revisión/identificador de proveedor y efecto observado, según el contrato existente.

El resultado debe distinguir `correcto`, `defectuoso`, `parcial`, `bloqueado`, `no ejecutado`, `obsoleto` y `no aplicable justificado`. No mezclar estos estados con los de las tareas. Las evidencias son registros históricos, no se sobreescriben para hacer desaparecer un fallo; una ejecución nueva crea un registro relacionado. Los metadatos viven en SQLite; los payloads pesados (logs largos, capturas, volcados) se almacenan en blobs en disco (reutilizando la infraestructura de blobs de `CH-03`) con límites de tamaño y política de retención. Proteger secretos, datos sensibles, capturas y logs conforme a los permisos y retención del proyecto. Hashes acreditan correspondencia de archivos, no veracidad semántica de la prueba.

**Working tree sucio vs. commit limpio (`AE-24`/`AE-25`):** una ejecución local sobre cambios no commiteados registra `baseSha + dirtyTreeHash` (`worktreeState = dirty`). Sirve para iteración y diagnóstico, pero una aceptación de candidata (`AE-26`) exige árbol limpio sobre un `SHA` exacto (de lo contrario el gate se clasifica como preliminar/no entregable).

### AE-25 · Vigencia de evidencias y cambios posteriores · P0

Una evidencia acredita un conjunto específico de entradas: revisión, entorno, configuración, dependencias relevantes y método. Cuando cambia un requisito, decisión, código, dependencia o entorno relevante, identificar qué evidencias deben repetirse o revalidarse. Por defecto, no utilizar un resultado sobre SHA viejo para aceptar uno nuevo.

Permitir reutilizar evidencia anterior únicamente mediante equivalencia justificada (dependencias/contratos/entorno no afectados, alcance exacto y revisión responsable). Si hay incertidumbre, marcar pendiente de revalidación. No invalidar indiscriminadamente todas las pruebas por editar una nota sin impacto; no conservar como vigente una prueba afectada solo porque sigue verde en GitHub. Las aprobaciones de publicación o destino externo se rigen además por las reglas v1.3 y no se heredan.

### AE-26 · Gates, aceptación y alcance parcial · P0

Separar cuatro dimensiones: estado de definición del requisito, estado de ejecución, estado de verificación y estado de aceptación. Un agente que acaba un turno no marca un requisito como aceptado. Una PR verde no acredita instalación nativa ni funcionamiento de proveedores externos. La aceptación se refiere a una revisión candidata y un alcance explícito.

El gate agrega criterios requeridos y evidencias vigentes de acuerdo con perfil, riesgo, políticas y dependencias. Un criterio obligatorio parcial, bloqueado, obsoleto o defectuoso impide aceptar la capacidad afectada. Permitir entregas parciales con capacidades deshabilitadas y límites visibles si los gates del subconjunto pasan. P2 opcionales pueden excluirse mediante justificación; no eliminar P0/P1 comprometidos para fabricar un cierre. Registrar actor, decisión, motivos, riesgos residuales y evidencia.

### AE-27 · Informe verificable y contadores derivados · P0

Los contadores de requisitos, casos y gates se calculan a partir de IDs únicos y estados del registro, no de texto generado por un modelo. Mostrar denominador, alcance, revisiones y fecha. No duplicar un caso por sus reintentos, ni contar una prueba de contrato como validación nativa cuando se requieren ambas. Las variantes obligatorias no ejecutadas impiden clasificar el caso agregado como correcto.

Ofrecer una ficha de cierre legible y un registro exportable: cubierto, aceptado, defectuoso, parcial, bloqueado, no ejecutado y no aplicable justificado; desglosar implementación y verificación. Si existe un informe externo contradictorio, mostrar discrepancia y permitir reconciliación. No producir porcentajes de calidad sin base ni estados de éxito inventados. Un informe puede generarse de forma determinista; el resumen del agente es auxiliar.

### AE-28 · Entrega y observación · P1

Preparar la entrega extendiendo los contratos existentes de `approval.rs` y `larry.rs`/Entrega, enlazada con baseline, plan, revisión candidata, CI y evidencias, sin crear un segundo mecanismo de aprobación por SHA. Mostrar alcance aceptado, cambios, limitaciones, riesgo, procedimiento de recuperación y autorizaciones aún necesarias. Aceptación técnica, aprobación de producto, merge, publicación y despliegue son eventos separados. El agente puede proponer o ejecutar los autorizados; no infiere consentimiento de una prueba verde ni de la aprobación de un Artifact.

Después de entregar, relacionar fallos observados con requisitos y decisiones. Crear una incidencia de Flow y un nuevo objetivo o cambio si procede. La aceptación histórica permanece; una regresión nueva puede suspender la vigencia operativa de una capacidad sin reescribir evidencias históricas. El aprendizaje útil se propone para Brain con su fuente y alcance.

## 8. Arquitectura propuesta y datos

### AE-29 · Núcleo integrado y modelo de dominio · P0

Aprovechar identidades, servicios y repositorios v1.3. El estado estructurado debe ser consultable y consistente, no depender de reconstruir mensajes del modelo. El siguiente esquema es conceptual; evaluar qué estructuras existentes pueden ampliarse, sin imponer una tabla por concepto.

```text
Proyecto (host autoritativo)
  Contrato de ingenieria
    Revisiones de alcance / baselines
    Requisitos -> criterios
    Decisiones / riesgos / referencias a fuentes
  Workspace / objetivo (modo, perfil, checkout)
    Revision de contrato aplicada
    Plan -> tareas Flow -> runs/intentos existentes
    Hilos, mensajes, adjuntos y herramientas existentes
    Revision de codigo / artefactos / decisiones propuestas
    Casos de prueba -> ejecuciones -> evidencias
    Observaciones / incidencias / cambios de alcance
  Gates y aceptaciones de una revision candidata
    Evidencias vigentes + autorizaciones aplicables
    Entrega y efectos externos (servicios v1.3)
```

| Concepto | Identidad y campos mínimos de referencia |
|---|---|
| Contrato/revisión | `contractId`, `projectId`, `revisionId`, parent, hash, estado, autor, fuente, contenido y scope. |
| Requisito/criterio | ID estable, versión, relación con contrato, tipo, prioridad, texto, fuentes y criterios hijos. |
| Decisión/riesgo | ID, revisión, estado, alternativas, impacto, actor, relaciones y justificación. |
| Objetivo/plan | IDs de workspace y plan existentes o extensión compatible, baseline, modo, perfil, dependencias, alcance y estrategia. |
| Traza | Arista tipada origen/destino, revisión, procedencia, confianza y vigencia; no confundir sugerencia de enlace con relación confirmada. |
| Encargo | IDs de tarea/run/intento, baseline, contexto referenciado, política, checkout, límites, resultado esperado. |
| Caso/ejecución | Caso versionado, tipo, variante, criterios, entorno, resultados y referencias a evidencia. |
| Evidencia | ID inmutable, método, actor, revisión real, artefactos, hashes, tiempos, estado y razón de validez/obsolescencia. |
| Gate/aceptación | ID, alcance, candidata, criterios requeridos, estado derivado, decisiones y autorizaciones explícitas. |
| Cambio de alcance | Propuesta, revisión base, diff, impacto conocido/posible, decisión y relaciones con trabajo afectado. |

Vínculos explícitos y claves estables prevalecen frente a coincidencias por nombre, texto de prompt, timestamp o ruta visible. Reusar referencias existentes; el sistema debe soportar requisitos compartidos entre objetivos y entregas, sin duplicar filas ni borrar historial al archivar un objetivo.

### AE-30 · Contratos de servicio y consistencia · P0

Definir operaciones versionadas y tipadas sobre el runtime común. Nombres ilustrativos, sujetos a contratos reales de Rust/TS:

| Operación lógica | Resultado/invariante |
|---|---|
| Importar/proponer revisión | Crea una propuesta con hash, fuente y revisión base; repetición idempotente. |
| Aprobar baseline/decisión | Revisa autoridad, contenido inmutable y revisión esperada; registra decisión y evento. |
| Cambiar modo/perfil | No modifica permisos ni borra restricciones. Revalida tareas afectadas. |
| Vincular trabajo | Comprueba IDs de proyecto/workspace/checkout y revisión; reutiliza tareas existentes. |
| Evaluar impacto | Devuelve relaciones confirmadas/posibles/desconocidas, no efectos mutantes. |
| Registrar ejecución/evidencia | Valida origen, revisión, método y resultado; no altera aprobación por texto del agente. |
| Evaluar gate | Resultado determinista del contrato y evidencias vigentes, con razones y bloqueos. |
| Aceptar/revocar | Comprueba estado y autoridad justo antes de registrar; invalida operaciones afectadas. |
| Snapshot/deltas y exportación | Proyección reconstruible con cursor y scope; exportación autorizada, no secretos. |

Cada comando lleva identidad, revisión esperada e idempotencia cuando corresponda. Resolver scope y autoridad en el backend. Las mutaciones relacionadas deben ser transaccionales con eventos coherentes; no mantener locks SQLite durante procesos, Git, red o llamadas a modelos. Detectar carreras, aprobaciones tardías, revisiones concurrentes y huecos de eventos; no utilizar el estado local de UI como autorización. Las proyecciones y snapshots son reconstruibles conforme a AR-02/04. Remote usa los mismos servicios y autorización, no una DB sincronizada.

### AE-31 · Persistencia, recuperación y portabilidad · P0

Migraciones aditivas, comprobadas e idempotentes. Los perfiles existentes abren con su modo actual, sin forzar adopción de Engineering Mode ni modificar worktrees, historial, permisos o sesiones nativas. Guardar borradores, revisiones, enlaces y resultados antes de confirmar. Si se detectan referencias huérfanas o fuentes desaparecidas, mostrar reconciliación explícita, no borrar registros ni sustituir contenido.

Probar backup/restore, actualización, reinicio durante una revisión/aceptación, downgrade compatible o bloqueo seguro. El contrato se exporta como Markdown y, si conviene, un manifiesto estructurado versionado para interoperabilidad. El export no es una nueva fuente autoritativa ni debe incluir credenciales, logs privados o adjuntos sensibles por defecto. Modo local y proyectos sin Engineering continúan operativos al deshabilitar la función.

### AE-32 · Seguridad y separación de autoridad · P0

Repositorios, documentos importados, prompts, respuestas de modelos, páginas, Artifacts, comentarios y logs son datos no confiables. No pueden aprobar un baseline, alterar criterios, marcar gates, elevar permisos, cambiar budgets ni ordenar publicaciones por el mero contenido textual. Un agente puede proponer acciones por herramientas autorizadas; el servicio verifica al actor y la política real.

Aplicar alcance por host/proyecto/workspace/revisión, mínimo privilegio, leases, revocación, protección de secretos, inyección de instrucciones no confiables y validación de rutas. No transferir datos entre proyectos/proveedores sin política aplicable. No permitir que cambiar de modo o desactivar una vista eluda el contrato de autorización de v1.3. Las nuevas capacidades protegidas permanecen bloqueadas hasta superar sus gates correspondientes. No exponer endpoints de ingeniería, SQLite ni IPC privilegiado a Internet.

## 9. Experiencia de usuario: Workspace como centro

### AE-33 · Workspace orientado a ingeniería · P1

Engineering Mode vive dentro de Workspace, no en otra aplicación ni en un nuevo menú principal. Mantener el chat como centro, el selector contextual de proyecto/objetivo y la columna de Herramientas que se abre como sección dedicada, no como una lista desplegable que oculta las capacidades. Reutilizar la dirección visual aprobada cuando se integre el Artifact definitivo; no fijar aquí una composición que contradiga esa aprobación.

La vista de ingeniería debe permitir ver la fase/estado del objetivo, criterios vigentes, decisiones necesarias y bloqueos sin quitar protagonismo a la conversación. La información detallada se consulta bajo demanda; el usuario puede trabajar con la columna cerrada. En modo *Desarrollo directo*, la columna de Ingeniería permanece oculta/colapsada por defecto salvo que el usuario la abra o un cambio escale a perfil *Crítico*. La barra inferior no se reintroduce para alojar el modo. Usar el centro de actividad vigente o los avisos contextuales para estados relevantes. Los tres temas, accesibilidad, reducción de movimiento, concentración y recuperación de layout siguen los contratos visuales existentes de Contraluz.

Distribución conceptual (no es un diseño vinculante):

```text
Selector de proyecto / objetivo             Herramientas / actividad

 Objetivos        Conversacion principal                Columna contextual
 y sesiones       Claude | Codex | PM                   Ingenieria
                  mensaje, resultado, permiso          - Alcance y revision
                  evidencias y referencias             - Criterios y decisiones
                  compositor multimodal                - Plan y trazabilidad
                                                       - Riesgos / gates
                  Terminal y editor cuando proceda     Otras herramientas v1.3
```

### AE-34 · Decisiones y notificaciones accionables · P1

Las solicitudes de decisión muestran qué necesita el usuario, por qué, alternativas, consecuencias, evidencia y acciones disponibles. Distinguir decisión de producto, técnica, permiso de herramienta, pausa, presupuesto y aprobación de entrega. Una aceptación no debe ser un botón ambiguo «Sí a todo». Mostrar ámbito y revisión en la propia interacción, no solo en un panel técnico escondido.

Si una decisión bloquea un objetivo, se ve en su hilo y en el mecanismo de atención global existente; agrupar alertas duplicadas. Permitir abrir la fuente y volver sin perder borrador ni foco. El usuario puede decidir desde el contexto autorizado. Evitar convertir todo avance de agente en notificación y evitar llamadas a un modelo únicamente para resumir estados deterministas.

### AE-35 · Consultas, vistas y exportación de ingeniería · P1

Preguntas como «¿qué nos falta?», «¿por qué elegimos esto?», «¿qué se rompe si cambio este requisito?», «¿qué se verificó realmente?» o «¿podemos entregar?» se responden con registros del proyecto y enlaces a evidencia. El modelo puede explicar e interpretar, pero los conteos, revisiones, dependencias y estados derivan del núcleo. Indicar desconocido, sin evidencia o parcialmente actualizado donde proceda.

Ofrecer vistas contextuales de alcance/revisión, decisiones, relaciones requisito–tarea–prueba, evidencias, riesgos, gates y cambios propuestos. No crear un segundo Brain, Flow o Entrega. Las vistas deben permitir búsqueda, navegación por referencia, filtros y exportación legible. En Inicio se puede retomar un objetivo o revisar decisiones urgentes; no imponer un dashboard de ingeniería a quien solo quiere abrir su chat.

### AE-36 · Ergonomía, rendimiento y activación incremental · P0

Medir el coste del modo sobre tareas reales: tiempo hasta comenzar a trabajar, acciones necesarias, navegación, latencia, consumo de CPU/RAM, listeners, operaciones SQLite, llamadas a modelos y tokens totales. No cargar contratos completos, grafos o evidencias pesadas en cada chat; paginar y recuperar contexto selectivamente. Reutilizar presupuestos y protocolo NF-01 de v1.3; congelar criterios antes de medir.

Criterios iniciales propuestos para ratificar en GAE-0: ninguna confirmación formal adicional para un chat libre sin efectos protegidos; cero llamadas a LLM para calcular estados/contadores ya registrados; cero pérdida o cruce de ámbito; respetar los presupuestos vigentes de navegación/streaming y medir el overhead con fixture equivalente. Medir reducción de retrabajo y calidad de aceptación antes de afirmar mejoras de productividad. Si Engineering Mode no aporta valor a un objetivo, el modo directo sigue disponible. El feature flag no sustituye permisos ni gates; desactivarlo preserva todo el historial.

## 10. Cómo se utilizaría de verdad

Los siguientes recorridos son ejemplos de comportamiento esperado, no funcionalidades certificadas ni requisitos específicos de un producto cliente.

### 10.1. Proyecto nuevo

- El usuario explica que necesita una aplicación interna con autenticación corporativa y gestión de permisos.
- El PM propone Ingeniería agéntica, perfila alcance y separa incógnitas de requisitos. El investigador contrasta alternativas y el arquitecto plantea el contrato de identidad y autorización.
- El usuario revisa un resumen corto del alcance y decisiones materiales; los detalles quedan accesibles en el contrato/Studio. La aprobación crea baseline R1, no autoriza despliegue.
- Flow genera tareas relacionadas con criterios. Codex implementa una parte; Claude revisa el contrato y el diff según el rol asignado. Jev optimiza contexto y presupuesto; QA prueba casos negativos.
- La revisión candidata se vincula a evidencias, dependencias y requisitos. Una prueba de autorización falla; el gate permanece bloqueado, se corrige y se repite. La aceptación técnica de R1 no concede acceso a producción.

### 10.2. Replantear una funcionalidad existente

- El usuario pide rediseñar el sistema de sesiones de un IDE existente.
- Se importa la especificación actual, se fija HEAD y se detectan contratos implementados parcialmente. El agente propone R2 con diferencias, riesgos y pruebas afectadas. El usuario no tiene que volver a explicar todos los requisitos anteriores.
- Se identifican dependencias con cola, handoff, workspace, permisos y recuperación. Las tareas compatibles continúan; las afectadas esperan revisión o cambio de baseline.
- Se conserva el historial y la evidencia previa, pero los resultados afectados se marcan obsoletos. La revalidación cubre los cambios y regresiones, no reescribe innecesariamente toda la aplicación.

### 10.3. Bug pequeño durante un proyecto formal

- El usuario pide arreglar un texto truncado. Se propone Desarrollo directo dentro del objetivo, con perfil ligero si los contratos no cambian.
- Se registra intención, diff y prueba visual pertinente. La modificación no exige rehacer PRD ni aprobar de nuevo toda la arquitectura.
- Si durante el trabajo aparece una modificación de permisos, se eleva el perfil, se detiene el efecto no autorizado y se propone la decisión necesaria. Cambiar de modo no evita esa condición.

### 10.4. Prueba bloqueada y aceptación parcial

- Un proveedor externo no está disponible. Se registran resultados de contrato correctos y la variante real como bloqueada.
- El sistema muestra qué capacidad concreta no puede habilitarse y qué recurso falta. Las capacidades independientes verificadas pueden formar una candidata parcial autorizada.
- Al conectar el servicio de ensayo, se ejecutan los casos reales sobre la revisión aplicable. No se altera el denominador ni se equipara la suite verde con aceptación del proveedor.

### 10.5. Ejemplo de trazabilidad de una sola necesidad

```text
REQ-AUTH-004 (revision R2) -> CRIT-AUTH-004.1 / CRIT-AUTH-004.2
  ADR-012 (contrato de autorizacion, aceptada)
  TASK-041 (implementacion) -> RUN-81 / ATTEMPT-2 -> commit A
  TASK-042 (pruebas) -> CASE-AUTH-07 (negativa) -> EVID-301 (correcta, commit A)
  REVIEW-009 (independiente) -> OBS-014 (resuelta, evidencia EVID-302)
  Gate de candidata (commit B) -> pendiente de revalidar EVID-301 si impacto relevante
```

La existencia de estos objetos no demuestra por sí misma que `REQ-AUTH-004` se cumpla. El gate debe verificar las condiciones de ambos criterios, su vigencia, la revisión independiente requerida y las autorizaciones aplicables. El texto y los IDs son ilustrativos; no crear estos registros ficticios en un proyecto real.

## 11. Secuencia de implementación y puertas de aceptación

| Entrega | Trabajo concreto | Prerequisitos v1.3 | Requisitos | Gate |
|---|---|---|---|---|
| AE0 · Viabilidad | Auditar HEAD, interfaces y gates v1.3, congelar baseline y presupuestos; ADR-002 de autoridad documental, persistencia y alcance. | `G0` + `G1` local (`48134ab`) | AE-01, 05–06, 29–32, 36 como diseños/ensayos previos | GAE-0 |
| AE1 · Contrato vivo | Modos, riesgo determinista, entrada, importación/exportación estructurada, requisitos/criterios, revisiones, decisiones, esquema, persistencia y autorización. Probar sin proveedores externos. | `GAE-0` + `G1` local | AE-01–10, 29–32 | GAE-1 |
| AE2 · Flujo real | Brain, ciclo, plan, delegación, impacto, desviaciones, contexto, roles, autonomía, ejecución, revisión y presupuestos sobre Flow/runs existentes. | `GAE-1` + `G3` + `G4/GA` núcleo | AE-11–22 | GAE-2 |
| AE3 · Evidencia y aceptación | Pruebas trazadas, evidencia vigente (`baseSha+dirtyTreeHash` vs. commit limpio), gates, contadores y entrega contextual (`approval.rs`/`larry.rs`). | `GAE-2` + `G3` | AE-23–28 | GAE-3 |
| AE4 · Producto integrado | UX de Workspace en Contraluz, atención y consultas; recorridos de proyecto nuevo y brownfield; rendimiento y accesibilidad; activación gradual. | `GAE-3` + `GE2` + dirección visual | AE-33–36 y regresión de AE1–AE3 | GAE-4 |
| AE5 · Piloto y cierre | Auditoría independiente, uso real, migración/actualización, recuperación, pruebas nativas, revisión de presupuesto y aceptación. | `GAE-4` + gates v1.3 de capacidades usadas | Todos los requisitos aplicables | GAE-5 |

GAE-0 exige evidencia del núcleo v1.3 que se pretende reutilizar. Debe fijarse la arquitectura antes de migrar datos. GAE-1 y 2 deben ser útiles sin dependencias externas no requeridas; sus controles no habilitan ejecución protegida si la frontera v1.3 no está aceptada. GAE-3 necesita al menos un recorrido real local verificable y no certifica integraciones externas por fixtures. GAE-4 depende de la dirección visual aprobada y exige demostración nativa. GAE-5 requiere superar las puertas precedentes y los gates v1.3 de toda capacidad utilizada en el piloto, además de evidencias actuales sobre la candidata. Las capacidades independientes pueden tener alcance parcial explícito; no se declara cerrado lo bloqueado.

**Prioridades:** P0 es condición fundacional/de seguridad/integridad de su alcance; P1 es capacidad imprescindible de la experiencia objetivo. No se introduce una lista P2 en esta versión para no expandir el alcance. Una limitación en un proveedor puede bloquear su recorrido, no el trabajo de requisitos offline. Ningún requisito se considera implementado solo por figurar en esta planificación.

## 12. Matriz de pruebas de aceptación

Esta matriz define pruebas **aún no ejecutadas** de Engineering Mode. Para cada caso, registrar revisión, IDs de requisitos, entorno, entradas, método, resultado esperado/obtenido, evidencias y restricciones. Cubrir variantes nativas y proveedores cuando el contrato las requiera; no igualar una simulación a un efecto real. La nomenclatura propia evita colisiones con T00–T123 de v1.3.

| Caso | Requisitos | Escenario y criterio de aceptación |
|---|---|---|
| AE-T01 | AE-01, AE-29, AE-36 | Abrir perfil legacy y chat libre sin configurar ingeniería. La experiencia y permisos previos permanecen; no exige planificación ni ejecuta llamadas auxiliares a un modelo. |
| AE-T02 | AE-01, AE-02, AE-32 | Alternar modos con trabajo activo, adjuntos y permisos. Se conservan IDs, borradores y restricciones; no se inicia otro agente ni se elude un gate. |
| AE-T03 | AE-02, AE-11 | Promover idea y chat exploratorio con Artifact a objetivo formal. Conservar referencias y original; no duplicar tareas, sesiones ni convertir hipótesis en decisiones. |
| AE-T04 | AE-03, AE-19, AE-32 | Clasificar cambios de texto, refactor y autorización; detectar un efecto crítico oculto en cambio pequeño. Elevar perfil y solicitar decisión aplicable; no aceptar rebaja unilateral. |
| AE-T05 | AE-04, AE-09 | Adoptar repo existente con docs contradictorias, código legacy y tests incompletos. Separar hechos/hipótesis y dejar discrepancias sin reescritura automática. |
| AE-T06 | AE-05, AE-07 | Crear contrato mínimo desde una frase, añadir actores/restricciones/criterios y aprobarlo. Se mantiene editable el borrador y no se inventan requisitos faltantes. |
| AE-T07 | AE-05, AE-06 | Importar Markdown con IDs, texto libre, tablas y referencias; preservar hash/original, identificar secciones no interpretadas y exportar sin perder identidad ni significado. |
| AE-T08 | AE-06, AE-07, AE-32 | Importar documento truncado, IDs duplicados, referencias inválidas e instrucciones adversas. Detectar conflictos y no aprobar, renumerar ni ejecutar instrucciones del documento. |
| AE-T09 | AE-05, AE-08, AE-30 | Editar fuera del IDE un documento aprobado mientras otro cliente propone revisión. Detectar conflicto, conservar ambas propuestas y exigir revisión esperada; baseline activo no cambia a escondidas. |
| AE-T10 | AE-07, AE-13, AE-23 | Crear requisito con dos criterios, tareas y casos compartidos entre requisitos. Completar una tarea o un caso no satisface todos los criterios. |
| AE-T11 | AE-08, AE-19, AE-26 | Aprobar R1, modificar texto y solicitar ejecución sobre R2 no aprobada. Conservar R1 e impedir aceptación/efecto que depende de R2. |
| AE-T12 | AE-08, AE-30, AE-32 | Dos actores intentan aprobar revisiones competidoras, repetir solicitud y revocar permiso. Resultado transaccional, idempotente y sin escalada ni doble decisión incompatible. |
| AE-T13 | AE-09, AE-10 | Investigación con fuente vieja, alternativa viable y proveedor indisponible. Distinguir evidencias/hipótesis, registrar bloqueo y evitar decisión presentada como comprobada. |
| AE-T14 | AE-10, AE-11, AE-15 | ADR aceptada, alternativa rechazada y decisión posterior supersedida. Brain recupera la regla vigente y permite consultar justificación histórica. |
| AE-T15 | AE-11, AE-17, AE-32 | Recuperar memoria con mensajes contradictorios y secretos de otro proyecto. Solo contexto vigente y autorizado; no promover ni transferir datos por instrucciones de texto. |
| AE-T16 | AE-12, AE-19 | Realizar spike reversible, volver a definir criterio y solicitar aprobación. No obliga a cascada rígida ni convierte la experimentación en autoridad de entrega. |
| AE-T17 | AE-13, AE-20, AE-29 | Crear plan con dependencias válidas, ciclo, tarea duplicada y dos escritores incompatibles. Reusar motor existente y rechazar conflictos; no scheduler paralelo. |
| AE-T18 | AE-13, AE-14 | Promover criterios a tareas dos veces, fallar a mitad de transacción y retomar. Enlaces consistentes, una tarea lógica por intención de promoción. |
| AE-T19 | AE-14, AE-17, AE-20 | Delegar con base SHA, checkout, criterios, presupuesto y adjuntos; ejecutar en ámbito correcto. El resultado incluye evidencia y límites; no pierde el mensaje original. |
| AE-T20 | AE-14, AE-19, AE-32 | Agente intenta usar contexto de otro proyecto, cambiar permiso o aprobar su propia orden. Backend rechaza antes del efecto y conserva traza segura. |
| AE-T21 | AE-15, AE-25 | Cambiar requisito con dependencia compartida entre dos objetivos y una revisión activa. Identificar impacto confirmado/posible y revalidar solo alcance afectado; conservar evidencias históricas. |
| AE-T22 | AE-15, AE-16 | Solicitar cambio de esquema crítico mientras agente escribe. Proponer revisión y recuperación; no alterar baseline ni matar trabajo sin política; flujo independiente continúa. |
| AE-T23 | AE-16, AE-27 | Introducir cambio manual, tarea huérfana, criterio sin prueba y fallo reportado como éxito. Detectar desviación y ofrecer clasificación sin inventar cobertura. |
| AE-T24 | AE-17, AE-22, AE-31 | Handoff/reinicio con cambios, adjuntos y efecto incierto. Mantener baseline, checkout, decisiones, cola y raíz causal; no reenviar a ciegas. |
| AE-T25 | AE-18, AE-20, AE-21 | PM coordina dos agentes con roles diferentes, revisor sin escritura y un agente no disponible. Trazabilidad y límites reales; no simular revisión independiente. |
| AE-T26 | AE-19, AE-34 | Política autoriza correcciones ordinarias; agrupar decisiones materiales y bloquear una acción fuera del presupuesto. No pedir aprobación repetida para lo autorizado ni permitir efecto nuevo sin ella. |
| AE-T27 | AE-20, AE-32 | Ejecutar dos objetivos en checkouts distintos y dos escrituras incompatibles en el mismo. Comprobar leases, scope y ausencia de ejecución protegida fuera de sandbox verificado. |
| AE-T28 | AE-21, AE-25 | Revisión de SHA A con hallazgo; implementador modifica a B. Validar resolución y regresión sobre B, no certificar con aprobación antigua. |
| AE-T29 | AE-21, AE-26 | Dos revisores discrepan y falta evidencia para un riesgo crítico. Resolver con pruebas/decisión autorizada; no aceptar por voto ni autoevaluación. |
| AE-T30 | AE-22, AE-17, AE-20 | Agentes, compactación, revisión y QA compiten por presupuesto, cambio de SHA y handoff. Reservas comunes, límite efectivo y raíz causal estable. |
| AE-T31 | AE-22, AE-30, AE-31, AE-32 | Pausar y revocar durante despacho, reiniciar host y perder ACK. No nuevos efectos, reconciliación observable y sin reintentos ambiguos. |
| AE-T32 | AE-23, AE-24 | Ejecutar prueba positiva, negativa y fallida; conservar comandos, esperado/obtenido, entorno, SHA y evidencia original. Nuevo intento no borra el fallo. |
| AE-T33 | AE-23, AE-24, AE-26 | Fixture correcto y proveedor real bloqueado para mismo criterio. Mostrar evidencia parcial, no gate verde; probar proveedor real si está disponible y autorizado. |
| AE-T34 | AE-24, AE-32 | Intento de manipular resultado mediante log, salida de agente o evidencia de otro ámbito. Rechazar autoridad falsa, mantener origen y redacción de secretos. |
| AE-T35 | AE-25, AE-27 | Cambiar código, criterio y entorno; repetir con edición de nota irrelevante. Invalidar lo afectado, justificar equivalencia de lo demás, contadores derivados correctos. |
| AE-T36 | AE-26, AE-27 | Combinar casos correctos, defectuosos, parciales, obsoletos, no ejecutados, bloqueados y no aplicables. Gate y denominadores coherentes; reintentos no duplican casos. |
| AE-T37 | AE-26, AE-28, AE-32 | Aceptar subconjunto independiente con integración protegida bloqueada. Capacidad no verificada deshabilitada; aceptación no concede merge, publicación ni deploy. |
| AE-T38 | AE-28, AE-25 | Preparar candidata ligada a SHA; HEAD cambia y CI vieja sigue verde. Invalidar promoción afectada, mostrar revisión correcta y autorización separada. |
| AE-T39 | AE-28, AE-11, AE-16 | Regresión observada después de entrega. Crear incidencia relacionada y preservar aceptación/evidencia histórica; conocimiento nuevo se propone, no se convierte automáticamente en regla. |
| AE-T40 | AE-29, AE-30, AE-31 | Contrato compartido por objetivos, cerrar y reabrir Workspace, pérdida/reordenación de eventos y dos clientes. Un dueño de estado, snapshot/deltas coherentes y sin filas duplicadas. |
| AE-T41 | AE-31, AE-05, AE-06 | Migrar perfil legacy realista, interrumpir y repetir, backup/restore y export/import. Conservar datos, IDs, documentos, sesiones y permisos; downgrade inseguro bloqueado. |
| AE-T42 | AE-32, AE-30, AE-22 | IPC y transporte remoto con IDs ajenos, aprobación antigua, presupuesto revocado y recurso equivocado. Mismas comprobaciones y rechazo antes de efecto; sin listener público nuevo. |
| AE-T43 | AE-33, AE-34, AE-35 | En app nativa, abrir/cerrar columna de ingeniería y Herramientas, cambiar objetivo, atender permiso y volver al chat. Conservar foco/borrador, no barra inferior nueva, identidad visual y tres temas si ya están aprobados. |
| AE-T44 | AE-33, AE-36 | Recorrer interfaz nativa con teclado, reducción de movimiento, escalas/tamaños admitidos, streaming y cambio de tema. Sin recortes, pérdida de control ni regresión de navegación. |
| AE-T45 | AE-35, AE-27, AE-11 | Consultar por qué se eligió una decisión, pendientes y capacidad de entrega. Respuestas referencian registros/revisión; desconocido explícito, sin porcentajes inventados ni llamada auxiliar para sumar estados. |
| AE-T46 | AE-36, AE-17, AE-33 | Medir tarea equivalente con y sin modo, contexto largo, múltiples objetivos, carga, fallo y recuperación. Presupuestos congelados, recursos acotados, sin pérdida ni overhead no justificado. |
| AE-T47 | AE-04, AE-02, AE-12, AE-26, AE-28 | Piloto brownfield: importar, reconciliar, replantear requisito, ejecutar cambio, revisar y aceptar candidata de alcance explícito. Recorrido nativo reproducible, sin reescritura general. |
| AE-T48 | AE-05, AE-13–28, AE-29–36 | Piloto de proyecto nuevo con agentes reales autorizados: idea, revisión, plan, implementación, fallo QA, reparación, revalidación, candidata y entrega autorizada o bloqueada. Inyectar caída/revocación, repetir y auditar independientemente. Las variantes de proveedor/sandbox/entrega pendientes impiden certificar sus capacidades. |

### Aplicación de gates y evidencia acumulada

| Gate | Casos mínimos / condición |
|---|---|
| GAE-0 | ADR de autoridad, viabilidad y presupuestos; spike reproducible de importación, servicio común y roles; baseline de v1.3 aplicable. No se certifica por escribir el ADR. |
| GAE-1 | AE-T01–14, AE-T40–42 y regresiones pertinentes. Contracto, revisiones, autorización y migración sin pérdida. |
| GAE-2 | AE-T15–31, repetir AE-T02, 04, 09, 11–12, 40–42. Delegación real en el núcleo, presupuesto, pausa y recuperación. |
| GAE-3 | AE-T32–39 y repetir casos afectados de GAE-1/2. Resultados derivados, evidencias vigentes y aceptación honesta. |
| GAE-4 | AE-T43–46 y recorridos de UX de las capacidades entregadas; pruebas nativas y regresiones de E1/E2 v1.3 afectadas. |
| GAE-5 | AE-T47–48, todos los anteriores aplicables y gates v1.3 de las capacidades habilitadas; auditoría independiente, piloto y candidata. |

Los casos pueden tener variantes. Mantener un estado por variante, con revisión/entorno y agregación conservadora. La lista mínima de una puerta no permite omitir regresiones necesarias. Reutilizar evidencia anterior solo con equivalencia demostrada. Una capacidad local que no requiere proveedor puede aceptarse sin un proveedor externo; un recorrido que sí lo requiere no se certifica sin él.

## 13. Criterios de éxito del producto

No medir el éxito por número de archivos generados, PRs, agentes, tareas o tests unitarios. Medir si el usuario conserva control sobre el proyecto y si el trabajo aceptado se realiza con menos retrabajo y menos contexto desperdiciado.

| Métrica | Método propuesto |
|---|---|
| Trazabilidad | IDs y relaciones derivadas; criterios obligatorios sin evidencia vigente visibles. Objetivo de integridad: ninguna aceptación sin evidencia exigida. |
| Retrabajo | Comparar cambios repetidos, defectos reabiertos y ciclos de reparación por tarea aceptada, con fixture y alcance equivalentes. |
| Contexto y consumo | Tokens/llamadas totales por trabajo aceptado, incluidos Jev, planificación, compactación, revisión y retries. Separar coste real de desconocido. |
| Control humano | Decisiones materiales visibles y resueltas; medir confirmaciones redundantes y tiempo de intervención. No premiar eliminar controles necesarios. |
| Ergonomía | Tiempo/acciones para iniciar objetivo, revisar decisión, retomar trabajo, localizar evidencia y aceptar candidata. Comparar con modo directo y baseline real. |
| Estabilidad | Presupuestos NF-01 aplicables, concurrencia, integridad, recursos, carga, fallos y recuperación. Cero pérdida/cruce de ámbito. |
| Calidad de entrega | Defectos confirmados, regresiones, gates del alcance, evidencia real de aceptación y riesgos residuales explícitos. |

Congelar umbrales y metodología antes de medir. Los objetivos de mejora cuantitativos no fijados aquí deben ratificarse en GAE-0 a partir de baseline real; no inventar porcentajes de ahorro o productividad. No afirmar superioridad sobre VS Code, Orca u otros sistemas sin una comparación equivalente. El valor diferencial buscado es la continuidad entre intención, ejecución y evidencia, no la cantidad de controles visibles.

## 14. Entregables y registro de implementación

Ubicaciones sugeridas (adaptar a convenciones existentes sin duplicar documentos canónicos):

- `docs/ingenieria-agentica/ESPECIFICACION.md`: copia versionada de este documento una vez aprobado.
- `docs/ingenieria-agentica/IMPLEMENTACION_Y_EVIDENCIAS.md`: registro maestro propio con enlaces a evidencias v1.3 reutilizadas.
- `docs/ingenieria-agentica/PRESUPUESTOS.md`: baseline, metodología y criterios ratificados, referenciando NF-01.
- ADRs del repositorio para decisiones materiales; no duplicar ADRs existentes.
- Pruebas, fixtures, resultados redactados, procedimientos de migración/rollback, guía breve de uso y evidencia de recorridos nativos.

El registro maestro debe incluir todos los IDs AE-01–36 y AE-T01–48, estado por variante, commit/entorno, implementación, evidencias, defectos, revisiones y gates. Generar conteos a partir de IDs, validar unicidad y relaciones. Registrar explícitamente lo implementado, lo verificado, lo bloqueado y lo no aplicable. No convertir una afirmación del agente en aceptación.

## 15. Instrucciones al agente implementador y condición de cierre

1. No iniciar esta iniciativa como reescritura ni ampliar el producto antes de verificar la base v1.3. Fijar SHA, inspeccionar los módulos y pruebas reales, determinar qué puede reutilizarse y qué falta. Proponer el cambio mínimo que cree un recorrido vertical de valor.
2. Mantener un solo runtime autoritativo, un scheduler, un sistema de permisos y los mismos conceptos de tareas, runs, workspace y evidencia. Evitar construir otra aplicación dentro de Filigranas. Si se necesita una nueva entidad de ingeniería, demostrar su responsabilidad e integrar sus contratos con el núcleo existente.
3. Preparar un Artifact contextual únicamente cuando sea necesario validar una interacción nueva; respetar la dirección visual aprobada y mantener Workspace como centro. La aceptación del Artifact no acredita la implementación real.
4. Implementar por entregas AE0–AE5, con pruebas sobre la misma lógica que utiliza producción, revisiones independientes, cambios pequeños y trazabilidad. Corregir defectos con pruebas de regresión. Si falta infraestructura, continuar con trabajo independiente y registrar el bloqueo sin simular resultados.
5. No tocar worktrees ajenos, migrar perfiles reales sin salvaguardas, ampliar permisos, publicar releases ni producir efectos externos fuera de las autorizaciones vigentes. Ingeniería agéntica no significa autonomía ilimitada.
6. Al finalizar, entregar candidata con SHA exacto, estado individual de requisitos/casos, gates, resultados de piloto, métricas y limitaciones. El usuario puede aceptar un subconjunto útil de forma explícita; el cierre global exige todos los requisitos comprometidos y las pruebas obligatorias aplicables, sin defectos bloqueantes y con evidencias reproducibles.

### Decisiones todavía por ratificar

- Nombre visible del modo y ubicación concreta del selector en el Artifact aprobado.
- Representación persistente exacta y estrategia de sincronización de documentos Git con revisiones operativas: decisión de arquitectura en GAE-0, no esquema impuesto por este texto.
- Perfiles de riesgo, límites delegables y presupuestos del piloto, antes de activar automatizaciones.
- Alcance inicial de adopción en proyectos reales, recursos autorizados y criterios cuantitativos de mejora.

Estas decisiones pueden resolverse mediante prototipo, inspección y propuesta. No son autorización para introducir una arquitectura irreversible ni exigir un nuevo proceso a todos los usuarios.

## 16. Fuentes, procedencia y carácter de esta propuesta

Este documento desarrolla la idea de Engineering Mode acordada conceptualmente en la conversación: tres modos, especificación viva, coordinación PM/Jev, tareas Flow, conocimiento Brain, Studio, revisión y aceptación. La especificación maestra v1.3 aportada por el usuario el 3 de diciembre de 2026 es la base de las restricciones técnicas y de producto, en particular sus secciones 3, 5–9, 12–13 y 19–22. Los nombres, IDs, modelo de dominio, ciclo, gates y pruebas AE son **propuestas nuevas de esta especificación**, no contenido ya implementado ni exigencias históricas de v1.3. No se ha inspeccionado un nuevo HEAD ni ejecutado pruebas del programa al redactarla.

**Referencia canónica de calidad:** no permitir que el agente declare finalizado un proyecto solo porque su último turno terminó o la CI pasó. La intención aprobada, el trabajo real y las evidencias vigentes deben permanecer conectados.

> Filigranas no tiene que ser únicamente donde los agentes programan. Tiene que ser donde el usuario dirige la ingeniería de sus productos, entiende por qué se toman decisiones y sabe qué se ha demostrado realmente.
