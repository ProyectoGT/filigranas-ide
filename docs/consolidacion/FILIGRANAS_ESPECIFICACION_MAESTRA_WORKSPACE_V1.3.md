# FILIGRANAS IDE
## Especificación maestra de Workspace, autonomía, ejecución aislada, QA y entrega

**Versión:** 1.3 · 3 de diciembre de 2026  
**Repositorio:** https://github.com/ProyectoGT/filigranas-ide  
**Destinatario:** agente responsable de implementar y verificar la evolución de Filigranas.  
**Estado:** especificación maestra de implementación revisada; dirección funcional de Workspace aceptada como concepto. Requisitos de producto preservados. Contratos y valores de partida sujetos a las comprobaciones y puertas de aceptación descritas. No certifica el estado actual del software ni la compatibilidad de las integraciones.

> **Objetivo:** que Filigranas sea el lugar donde vive el trabajo: abrir un objetivo, conversar con agentes, adjuntar referencias correctamente, dirigir el trabajo mientras se ejecuta, ver los resultados en Studio, revisar GitHub y CI, ejecutar servicios en Docker Sandboxes, verificar aplicaciones desde Browser, desplegarlas y gestionar sus dominios con Dokploy y Cloudflare desde Entrega, y continuar desde otro ordenador en el mismo workspace sin reconstruir el contexto. Una interfaz tranquila, un backend fiable y la máxima autonomía que permitan los permisos y las cuotas elegidos por el usuario.

Este documento consolida y amplía `Filigranas_vs_Orca_Diagnostico.pdf` y `Filigranas_vs_Orca_Evidencias.md`. Es la referencia de implementación de esta etapa. La versión 1.1 incorporó Remote y Dokploy (nombre de producto asumido a partir de «dolliy», pendiente de confirmar antes de conectar una instancia real). La versión 1.2 conserva los 47 requisitos y 75 pruebas de v1.1, añade Docker Sandboxes obligatorio para entornos/containers nuevos de desarrollo, QA real con control del Browser y cursor animado, y Cloudflare para dominios/DNS. La versión 1.3 conserva los 64 requisitos y 103 pruebas de v1.2 y añade siete requisitos de consolidación y 21 casos de aceptación. En total: **71 requisitos y 124 pruebas de aceptación**. Los IDs previos permanecen. La revisión 1.3 refuerza la viabilidad previa, el propietario único del runtime, el control global de automatización, la ergonomía, los presupuestos medibles y el despliegue incremental del propio IDE. La planificación y reglas de habilitación de v1.3 sustituyen a las de v1.2; el aislamiento obligatorio de contenedores nuevos y las garantías de seguridad permanecen. Las auditorías anteriores siguen siendo fuentes de evidencia, no listados de defectos actuales confirmados. Ante cualquier contradicción, prevalecen los requisitos de producto de este documento y las políticas de seguridad vigentes; verifica la situación de cada función en el HEAD real.

## Lectura ejecutiva — mandato de implementación v1.3

**No es una orden de reescribir todo Filigranas ni de activar todas las integraciones de una vez.** Es un contrato para evolucionar un producto que ya funciona. El agente debe entregar mejoras pequeñas, verticales y verificables, sin esperar a completar Remote, QA y despliegue para que el usuario disfrute de un Workspace fiable.

| Entrega | Resultado útil para el usuario | Condición de habilitación |
|---|---|---|
| E1 · Núcleo fiable | Workspace, historial, imágenes intercaladas, colas, steer, cambio de modelo y herramientas sin cruces ni pérdidas. | Viabilidad del núcleo, pruebas nativas del alcance, seguridad y rendimiento. |
| E2 · Trabajo organizado | Ideas, tareas, Studio, revisión cruzada, chat limpio y economía de contexto; continuidad manual y automatización autorizada donde el runtime ya sea apto. | E1 estable; contratos de proveedor, recuperación y controles de automatización probados. |
| E3 · Ejecución y movilidad | Sandboxes reales, Browser QA observable y conexión Mac–ThinkPad a la misma sesión. | Fronteras de ejecución y acceso verificadas; compatibilidad real y capacidad medida. |
| E4 · Entrega verificada | GitHub/CI, reparación limitada, Dokploy y Cloudflare; desde cambio hasta URL verificada. | Aislamiento, QA, permisos, operaciones externas reconciliables y pruebas en destinos de ensayo. |
| E5 · Madurez | Producto cohesionado, candidato instalable, auditoría independiente y aceptación final. | Pruebas de extremo a extremo, recuperación y comparación honesta con Orca/VS Code. |

**Tres prohibiciones:** no sacrificar el uso diario por una integración opcional; no resolver un bloqueo de proveedor simulando éxito o reduciendo seguridad; no declarar completa una entrega con pruebas obligatorias sin ejecutar. Si una capacidad externa no está disponible, se deshabilita con diagnóstico. El resto de una entrega independiente puede continuar, pero la capacidad bloqueada permanece en el registro hasta validarse.

**Orden de decisión:** primero verificar HEAD y capacidades reales; luego cerrar contratos comunes y límites; después implementar; finalmente habilitar. El agente puede resolver detalles reversibles con autonomía. Las elecciones irreversibles o que amplían acceso, gasto, distribución o autoridad se documentan y se someten a la autorización aplicable. La aprobación de este documento no equivale a conceder acceso a producción.

Esta especificación es también un contrato de comunicación: en chat, mostrar qué se ha hecho, qué se ha comprobado y qué bloquea el siguiente paso. No volcar inventarios ni logs extensos cuando basten enlaces al registro maestro.

## Índice

1. Encargo al agente y reglas de ejecución
2. Diagnóstico de producto y referencia Orca/T3 Code
3. Workspace: modelo, navegación y recuperación
4. Ideas, pendientes y tareas
5. Sesiones y compositor multimodal ordenado
6. Cola de mensajes y steering
7. Cambio de modelo y continuidad entre proveedores
8. Ahorro de tokens y política de contexto
9. Cuotas, relevo y reanudación automática
10. Studio: artefactos, mockups y resultados
11. GitHub, Browser, editor y terminal
12. Orquestación, revisión cruzada y reparación de CI
13. Chat limpio, breve y verificable
14. Filigranas Remote: trabajo desde otros ordenadores
15. Dokploy: despliegue integrado
16. Docker Sandboxes: ejecución aislada
17. QA visual y funcional con el Browser interno
18. Cloudflare: dominios, DNS y continuidad de despliegue
19. Contrato técnico, seguridad y migraciones
20. Plan de implementación por fases
21. Pruebas y puertas de aceptación
22. Revisión crítica, entregables y cierre
23. Fuentes y puntos de anclaje históricos

---

## 1. Encargo al agente y reglas de ejecución

Lee el documento entero antes de modificar el código. Tu misión no es añadir pantallas aisladas: es consolidar el producto de extremo a extremo. Actúa como ingeniero responsable del frontend, backend, persistencia, integraciones y calidad. Si es necesario intervenir Rust, SQLite, protocolos IPC o adaptadores de proveedores, hazlo de forma justificada; no intentes resolver problemas de identidad, recuperación o autorización con CSS o estado local de React.

### 1.1. Método obligatorio

1. Fija el SHA exacto de la última revisión disponible, rama y estado del árbol. Comprueba los cambios de terceros, el estado de PR y las instrucciones del repositorio. No sobrescribas trabajo ajeno. Crea una rama de trabajo a partir de la base acordada.
2. Haz un inventario corto de las capacidades actuales frente a los identificadores de esta especificación: `existente y verificada`, `existente parcial`, `ausente`, `regresión`, `bloqueada` o `no aplicable justificado`. Incluye rutas, funciones, esquema y pruebas. Si ya está resuelto, compruébalo y reutilízalo.
3. Establece línea base: suites Rust/TypeScript/E2E, compilación, flujos nativos disponibles, métricas de navegación y streaming, y estado de las migraciones. Repite los escenarios históricos pertinentes, no todas las auditorías desde cero.
4. Diseña los cambios mínimos que cubran cada fase. Documenta decisiones de arquitectura significativas y alternativas rechazadas. Implementa verticalmente (persistencia, backend, IPC, estado, interfaz, pruebas) y comprueba la integración antes de ampliar alcance.
5. Mantén un único registro de implementación y evidencias con el estado de cada requisito y prueba. Incluye comandos, resultados, commit, limitaciones, regresiones y decisiones. Tras cada fase, revisa críticamente el diff, reproduce errores, corrige y vuelve a probar. La investigación de compatibilidad (VT-01), los presupuestos medibles (NF-01) y la política global (AU-04–05) son trabajo previo, no tareas a dejar para el cierre. La secuencia de la sección 20 y los gates asociados gobiernan la activabilidad de cada función.
6. Trabaja de manera autónoma dentro del alcance autorizado. No pidas validación de cada detalle técnico reversible; eleva cambios de contrato, pérdida potencial de datos, permisos nuevos, gasto excepcional o publicación que no estén autorizados. No hagas merge a la rama protegida, no publiques release estable ni alteres credenciales o repositorios reales sin autorización explícita aplicable.

### 1.2. Principios no negociables

- **Workspace primero.** Ninguna función nueva debe añadir otra fuente de verdad para el contexto seleccionado.
- **Preservar lo que funciona.** Trama y Contraluz deben compartir núcleo; mantener las capacidades y protecciones de Brain, Jev, Larry, Flow, Entrega, Studio, Browser y terminales. No eliminar una apariencia ni cambiar el logo por iniciativa propia. Contraluz IV.2 — Resonancia conserva su identidad visual, temas, hilos perimetrales, AmbientField, Liquid Glass, modos Calma/Concentración y Corredera; adaptar composición sin reinterpretar su lenguaje.
- **No duplicar motores.** Ya existen tareas, runs, cola, enrutamiento, handoff, Studio y política de entrega en cortes históricos. Ampliar el sistema real si sigue presente. No crear un scheduler de IA separado por cada nueva superficie.
- **Datos durables; vistas ligeras.** La navegación no debe detener un trabajo. Los permisos, mensajes, resultados y decisiones no deben depender de un componente montado. El host de ejecución, no el ordenador desde el que se mira, es dueño de los recursos y del estado operativo. El modo local sigue funcionando sin infraestructura remota.
- **Autonomía con límites.** El usuario conserva control sobre proveedor, modelo, alcance, coste, ejecución, publicación y merge. Un worktree no es un sandbox de seguridad. Las capacidades efectivas se verifican en el backend.
- **Ninguna evidencia inventada.** Un mockup, una llamada simulada, un test unitario o una respuesta del modelo no prueban una integración nativa. No ocultar fallos tras estados de éxito.
- **Sandboxes de desarrollo obligatorios.** Toda creación nueva de contenedores y servicios de desarrollo/QA desde Filigranas se realiza en Docker Sandboxes (SB-01–06); sin fallback a daemon ordinario. Las operaciones de producción son efectos autorizados del proveedor Dokploy, no acceso al Docker de producción desde el agente.
- **QA y dominios con evidencias.** Browser QA controla solo la sesión autorizada; DNS y TLS son acciones separadas de Git, CI y despliegue. Una prueba verde no concede permiso de publicación ni de escritura DNS.
- **Cero regresiones deliberadas.** No sacrificar fidelidad, permisos, historial, fiabilidad o accesibilidad para obtener un menor coste o terminar antes.

### 1.3. Prioridades

P0 = requisito fundacional o frontera de seguridad que bloquea la **capacidad y entrega dependientes** si falla; P1 = imprescindible para la experiencia objetivo, se implementa sobre los cimientos P0; P2 = mejora posterior condicionada a decisión y mediciones. Estas prioridades son de entrega, no clasificación de vulnerabilidades. Un P0 de escritura DNS no bloquea corregir el compositor local, pero sí toda activación de escritura DNS. Un P0 de integridad, identidad, permisos o migración común bloquea cualquier entrega que lo use. Ninguna prioridad permite omitir pruebas de seguridad o declarar satisfecha una capacidad no ejecutada. Una entrega parcial no equivale al producto completo.

### VT-01 · Viabilidad previa y matriz de capacidades · P0

Antes de congelar el modelo de dominio o invertir en pantallas dependientes, ejecutar pequeños ensayos técnicos sobre el HEAD real y registrar resultados con versión, plataforma, protocolo, entradas, salidas y fuente. No crear un segundo producto ni programar la interfaz final durante estos ensayos. Conservar código de prueba reproducible y separar hechos de hipótesis.

| Decisión que debe cerrarse | Ensayo mínimo | Si falla o no puede verificarse |
|---|---|---|
| Núcleo y ownership | Identificar quién posee SQLite, procesos, streams y scheduler en el IDE actual; probar un snapshot/replay, continuidad tras desmontar vista y una operación de servicio común. Comparar daemon dedicado, runtime actual supervisado y extracción incremental. | No cambiar esquema central ni contratos incompatibles hasta elegir solución probada o un diseño reversible. |
| Modelos y sesiones | Claude/Codex y cada adaptador que se anuncie: payload con texto/imagen en orden, stream, permiso, cancelación, cambio de modelo, reattach y steer cuando soportados. Registrar por modelo/protocolo si es nativo, adaptación semántica verificada, no compatible o pendiente. | Bloquear solo la operación no soportada; conservar orden y original; no anunciar paridad. Si falta un adaptador crítico, definir alcance de la entrega antes de construir dependencias. |
| Docker Sandboxes | Sobre el host de ejecución objetivo: instalación/versión/licencia, virtualización, sandbox real, daemon privado, checkout aislado, transporte nativo de ambos agentes, PTY, preview loopback, permisos y recuperación. Medir RAM/disco y límites; comprobar que no se usa el daemon host. | El modo local del IDE y conversaciones no dependientes continúan. Bloquear contenedores nuevos, QA/ejecuciones protegidas y cualquier automatización que requiera ese runtime. No convertir Docker Engine en sustituto. |
| Browser QA | Probar en entorno autorizado que el frame mostrado pertenece a la página controlada, acciones y resultados verificables, perfil aislado, toma de control, política de orígenes, cancelación, red privada y trace. Comparar WebView existente con navegador dedicado antes de elegir. | Mantener Browser manual; QA no se habilita con screenshots ficticios ni un puente privilegiado. |
| Remote | Probar un host único y un cliente de ensayo sobre ruta privada, identidad mutua, snapshot/delta, revocación y reconexión con turno activo. Medir transporte y versionado. | No abrir IPC al exterior. No exigir red o un servidor extra para usar el IDE local. |
| Dokploy y Cloudflare | Consultar contratos oficiales y versión de una instancia/zona de ensayo si están autorizadas: lectura y alcance, identificación de revisión, reconciliación de efectos, capacidad de rollback, DNS y escritor efectivo. Probar sin tocar producción. | Permitir solo capacidades verificadas; sin instancia/token, estado bloqueado y fixtures de contrato, no una aprobación de integración real. |

Clasificar cada celda de capacidad como **verificada**, **compatible con adaptación verificada**, **no compatible**, **bloqueada** o **pendiente de prueba**. La matriz por plataforma y adaptador debe ser consumible por el backend y por la UI: no una tabla estática que pueda divergir de capacidades detectadas. Un ensayo en Linux no acredita Mac o Windows; una API simulada no acredita producción. La prueba de viabilidad del núcleo es prerrequisito de E1; las demás se investigan en G0 y bloquean su activación dependiente hasta cerrarse. Si una limitación invalida el diseño común, escalarla antes de cambiarlo. Si no afecta al núcleo, continuar E1 sin prometer la función bloqueada.

## 2. Diagnóstico de producto y referencia Orca/T3 Code

Orca es una referencia de cohesión: el trabajo se agrupa por workspace/worktree con sus pestañas y sesiones, no por una colección de herramientas inconexas. Filigranas tiene un potencial propio gracias a sus agentes, PM, tareas, memoria, flujo de verificación y diseño. Hay que aprovecharlo y reducir fricción.

| Área | Referencia externa documentada | Decisión para Filigranas |
|---|---|---|
| Unidad de trabajo | Orca: worktrees, tabs y paneles por contexto | Varios objetivos por proyecto, checkout explícito por workspace, varios hilos por objetivo. |
| Continuidad | Orca: restauración de layout y sesiones; daemon PTY con límites | Estado durable independiente del renderer; restauración fiable y runtime de host desacoplado para el modo remoto. |
| Trabajo remoto | Orca: servidor remoto y worktrees SSH; Claude Code: Remote Control de una sesión local | Mac anfitrión, ThinkPad cliente, misma sesión y mismo runtime; SSH y servidor sin escritorio como ampliaciones diferenciadas. |
| Despliegue | Dokploy: API de aplicaciones/Compose, estado, colas, logs y rollback | Extender Entrega con un proveedor de despliegue; ligar cada operación a destino, entorno y revisión verificable. |
| Ejecución aislada | Docker Sandboxes: CLI oficial y microVMs con daemon propio | Integrar el runtime y exigir aislamiento de contenedores nuevos; no copiar la sesión local al cliente remoto. |
| QA y dominios | Playwright: contextos y trazas; Dokploy/Cloudflare: dominios y DNS | Browser controlable con evidencia, QA de staging y vínculo de entrega hasta URL verificada. |
| Ideas y notas | Orca: GitHub Projects, Markdown y plugins | Bandeja personal local por proyecto, vinculada al motor de tareas existente. |
| Orquestación | Orca: runs, dispatch, mensajes y gates; parte experimental | PM y runs existentes; agentes de primer nivel, coordinación y revisión real. |
| Revisión | Orca: anotaciones en diff; T3: referencias entre hilos | Comentarios contextualizados, revisión cruzada sobre SHA concreto, Larry y Entrega. |
| Chat | Orca: superficies de chat/terminal, colas y forks | Sesión lógica independiente del modelo, bloques multimodales ordenados, cola y steer. |
| Identidad | Contraluz, Brain, Jev, Larry | Mantener el carácter de Filigranas. No copiar el aspecto de Orca. |
| Madurez | Sin benchmark comparable de ambas apps | Medir antes de declarar un ganador de velocidad, seguridad o fiabilidad. |

La publicación de SergioGMN enlazada por el usuario se identificó en el análisis previo como referencia a **T3 Code**, no como una demo de Orca. Del hilo público y documentación asociada se extrajeron los siguientes principios: agentes de primer nivel visibles, referencias a conversaciones y fragmentos, revisión adversarial entre modelos y captura por dictado (aprovechar el sistema operativo si existe). No se obtuvo el vídeo completo ni sus subtítulos: no atribuirle una transcripción ni convertir esos indicios en especificaciones de su producto.

El prototipo interactivo aceptado por el usuario representa la dirección funcional: selector de proyecto, columna de objetivos, conversación central con pestañas de agente, panel contextual de Hilos/Tareas/Ideas/Cambios y terminal inferior con pestañas. Puede alternarse tema y concentración. Cambiar de objetivo conserva estado de demostración. **La demo era simulada:** los estados, conversaciones, ramas y terminales ficticios no son implementación ni evidencia de que funcione el backend. No copiar sus datos, su lógica de estados simplificada ni sustituir el Artifact de Contraluz por su CSS. La UI definitiva debe ser coherente con la identidad existente.

## 3. Workspace: modelo, navegación y recuperación

### WS-01 · Identidad estable por objetivo · P0

Modelo conceptual (los nombres son orientativos, no una exigencia de crear tablas nuevas):

```text
Proyecto / repositorio (identidad estable y raíz autorizada por host)
  ├─ PM del proyecto y bandeja de ideas
  ├─ Workspace general (checkout principal, chat libre)
  └─ Workspace de objetivo A (checkout, base y rama)
       ├─ Hilos lógicos: Claude, Codex, otros autorizados
       │    └─ Segmentos nativos de proveedor → turnos → intentos/eventos
       ├─ Tareas y dependencias → runs → revisión/evidencia
       ├─ Entorno Docker Sandboxes (cuando hay ejecución aislada) → servicios/PTY/QA
       ├─ Terminales, editor, cambios, Browser, Studio
       ├─ Entrega → CI / Dokploy / dominios Cloudflare / evidencia QA
       └─ Layout, foco, borradores, pendientes y referencias
```

Un proyecto puede tener muchos workspaces activos. El workspace identifica un objetivo o contexto de trabajo, no una sesión del proveedor ni una ruta mutable. Cada workspace tiene un host de ejecución autoritativo; las vistas locales y remotas se refieren a esa identidad (RM-01). No cambiar de host al cambiar de cliente. Mantener el chat libre y el PM del proyecto; para una consulta pequeña no obligar a crear una tarea, worktree o plan. Se puede iniciar un objetivo desde el selector, una idea, una tarea o el PM. Varios agentes pueden pertenecer a un mismo objetivo, cada uno con su historial; crear otro chat no crea otro worktree por defecto.

### WS-02 · Git y alcance · P0

Un workspace de escritura independiente usa un checkout explícito, normalmente su worktree o una revisión/checkout privado en Docker Sandboxes (SB-02). Si el runtime ejecuta en una VM, resolver la ubicación efectiva; el worktree de host puede ser una fuente de importación/revisión, no otra copia mutable autoritativa. El checkout principal sigue disponible. El backend resuelve el checkout desde los identificadores autorizados y verifica proyecto, workspace, sesión, tarea, rama y revisión. Un agente revisor de solo lectura puede compartir una revisión inmutable o checkout bajo una política de lectura realmente aplicada. Si se permite concurrencia de escritores, exigir aislamiento de recursos o reservas compatibles verificadas; por defecto un escritor incompatible por checkout, y no confiar en instrucciones de texto como barrera.

Crear un workspace implica preparación de recursos, validación de rama/base, estado visible, posibilidad de cancelar y recuperación si Git o disco fallan. Nunca cambiar de rama del checkout principal silenciosamente para abrir otro objetivo. No copiar secretos ni dependencias sin política explícita. Archivar un objetivo conserva datos e historial; eliminar ramas/worktrees es una operación separada, con protecciones Git. No borrar worktrees históricos al migrar.

### WS-03 · Navegación y layout · P0

La selección de proyecto y workspace es única en todo el producto. Restaurar última vista válida por workspace, no únicamente `lastByProject`: agente activo, borradores de cada hilo, posición de lectura, pestañas de archivos, paneles, divisiones, tamaño, terminales y vista de cambios/Studio/Browser. Las herramientas de Workbench, el PM, Hilos, Entrega y Actividad observan la misma identidad. Una búsqueda de otro proyecto cambia contexto explícitamente; ninguna operación usa el objetivo anterior por una respuesta tardía.

Navegar durante streaming, permisos pendientes o actividad Git no interrumpe agentes. Si se requiere confirmar un cambio de contexto por un buffer sucio o acción peligrosa, preservar el borrador y explicar la decisión. Un error parcial del catálogo no equivale a desaparición de sesiones. Mostrar carga parcial/reintento; mantener la última selección válida. La actividad no leída y solicitudes de atención deben ser visibles aunque el usuario esté en otro objetivo. Conservar diseño de herramientas contextuales de Contraluz, panel de Hilos plegable, concentración y tema claro/oscuro.

### WS-04 · Runtime independiente y rehidratación · P0

Desacoplar ejecución, recepción de eventos, diario de permisos, cola y proyección de conversación de los componentes React. Asegurar snapshot coherente más deltas desde un cursor/versionado, deduplicación y orden causal; reconciliar con la fuente real del backend cuando haya un hueco. Mantener el stream y buffers de texto confirmados al desmontar una vista. Recuperar permisos vivos con su ámbito y turno, no solo el último diálogo visible. Los estados de UI (selección, no leído, plegado) no son estados de ejecución.

Acotar las vistas montadas, virtualizar/paginar historiales cuando corresponda y liberar listeners, observers y renderizadores inactivos. Conservar recursos que están ejecutándose sin mantener cada chat histórico montado. No acumular terminales fantasma. Los procesos de terminal siguen vivos durante navegación si el runtime original sigue activo; el layout y scrollback se restauran según lo que realmente se haya persistido.

### WS-05 · Cierre y reinicio · P1

P1: conservar historial, borradores, cola, artefactos, permisos auditados y checkpoints en reinicio del IDE. Un turno sin confirmación final queda interrumpido, pendiente de reconciliación o recuperable; jamás pasa automáticamente a exitoso. Mostrar estado real de terminales, agentes y servicios. Si el proceso terminó, ofrecer reconexión nativa o nueva ejecución explícita, no simular un PTY vivo.

Para el modo remoto aprobado en v1.1, la independencia del runtime respecto al cliente pasa a P1 obligatorio (RM-04). Reutilizar el runtime existente si puede mantener trabajo y recibir conexiones con la ventana cerrada; en caso contrario, extraer un supervisor local autenticado y ligero, con aislamiento por perfil, reattach por identidad, heartbeat, límites, actualización, cleanup y acción de detener. No introducir otro supervisor solo para resolver problemas de proyección React. Reboot del host, suspensión y cierre total del supervisor tienen límites distintos. No prometer ejecutar con el equipo apagado ni recuperar un proceso que ya murió. La operación local sin servicio remoto sigue siendo válida.

## 4. Ideas, pendientes y tareas

### IN-01 · Bandeja de captura rápida · P1

El usuario quiere anotar una idea o tarea personal sin iniciar un agente, generar un plan ni abrir Jira. Añadir una entrada ligera desde Inicio, paleta y Workbench. Mínimo: título/texto y proyecto preseleccionado editable; opción sin proyecto para capturar ideas transversales. Cuerpo Markdown opcional, tipo (idea/pendiente/nota), prioridad opcional, fecha, referencia de origen y vínculo opcional al workspace. No exigir campos de planificación al capturar. Soportar edición, búsqueda, filtrado por proyecto, pendientes/hechas/archivadas y asignación posterior. Persistir localmente y poder recuperar después de cerrar.

### IN-02 · De idea a tarea o trabajo · P1

Reutilizar tareas, planes, dependencias y runs. Si el esquema actual permite borradores, aprovecharlo; si no, un registro mínimo de bandeja con referencia a tarea es suficiente. Convertir en tarea técnica es transaccional e idempotente: conservar la idea, asociar el objetivo y solicitar/completar los criterios de aceptación; mostrar el estado de ejecución derivado del motor existente. Enviar al PM o lanzar workspace de objetivo con acción explícita. Marcar una nota personal como hecha no certifica que un agente haya implementado una tarea. No duplicar estados entre bandeja y Flow. Brain contiene conocimiento duradero aceptado; Inbox contiene ideas y acciones pendientes. No añadir calendario, planificación compleja, integraciones obligatorias ni otro motor de proyectos.

## 5. Sesiones y compositor multimodal ordenado

### CH-01 · Texto, imagen y texto en la misma instrucción · P0

Es un requisito de uso directo: el usuario debe poder escribir, pegar una foto en el cursor, añadir una instrucción debajo, pulsar Enter varias veces, pegar otra foto y escribir su instrucción. No convertir las fotos en una galería separada al final ni todas las instrucciones en un párrafo genérico. El orden visible debe ser el orden semántico que recibe el agente, también después de editar, enviar, encolar, cambiar de modelo o restaurar.

Ejemplo de uso obligatorio:

```text
[Imagen A: captura del menú]
Aquí quiero reducir el espacio entre las opciones.

[Imagen B: captura del editor]
En esta segunda captura, mantén la tipografía y cambia solo el borde.

[Imagen C: referencia aprobada]
Utiliza esta última como referencia de material, no como diseño entero.
```

Diseñar el compositor como documento de bloques ordenados (texto, imagen, archivo, referencia de archivo/chat/artefacto y enlace, según soporte real), no `text: string` más lista de adjuntos sin anclaje. Soportar pegar, arrastrar, insertar en el cursor, seleccionar, cortar/copiar, eliminar, mover, saltos de línea, undo/redo y teclado/IME. Miniaturas inline a tamaño razonable, ampliar, nombre y estado de carga; el caret debe quedar después del bloque insertado. Preservar el resto del borrador si falla una carga. No perder saltos de línea ni alterar el contenido al recuperar un borrador. Enviar imágenes sin texto debe tener comportamiento explícito, no una pregunta oculta que altere la intención.

Contrato ilustrativo:

```json
{
  "messageId": "m-42",
  "workspaceId": "w-1",
  "threadId": "h-3",
  "revision": 1,
  "blocks": [
    {"id":"b-1","kind":"image","attachmentId":"a-1","alt":"captura del menú"},
    {"id":"b-2","kind":"text","text":"Aquí quiero reducir el espacio entre las opciones.\n\n"},
    {"id":"b-3","kind":"image","attachmentId":"a-2","alt":"captura del editor"},
    {"id":"b-4","kind":"text","text":"Mantén la tipografía y cambia solo el borde."}
  ]
}
```

No convertir este ejemplo en un esquema definitivo sin revisar contratos actuales. Cada bloque tiene identidad estable; el orden del array es significativo. Persistir el original y la versión enviada (si hay adaptación de proveedor). La UI del mensaje enviado y su historial muestran la misma secuencia.

### CH-02 · Adaptadores multimodales sin pérdida · P0

Cada adaptador (Claude, Codex y demás configurados) debe declarar capacidades comprobadas por modelo/versión: texto, visión, archivos, input ordenado, steer y reanudación. Si admite bloques intercalados, serializarlos en orden exacto. Si solo admite una lista de imágenes separada, usar un mapeo determinista con referencias inequívocas `Imagen A`, `Imagen B`, IDs y las instrucciones asociadas en el texto; conservar el orden de las imágenes y validar la correspondencia real en el payload. Si el proveedor no puede recibir la información de forma semánticamente fiel o no admite visión, no enviarla como si la hubiera visto: conservar el borrador, mostrar el motivo y ofrecer un modelo compatible, envío alternativo explícito o esperar. No hacer OCR silencioso, omitir imágenes ni sustituirlas por una descripción inventada.

### CH-03 · Adjuntos durables y privados · P0

Separar metadatos de blobs locales autorizados, con IDs, huellas, MIME validado por contenido, dimensiones/tamaño, nombre seguro y relación con mensaje/revisión. No confiar en extensión, ruta arbitraria ni HTML incrustado. Guardar borrador y adjuntos antes de confirmar envío/cola, con atomicidad lógica (staging y commit de referencias, reconciliación de huérfanos). Un adjunto en cola, historial, referencia o handoff no se elimina al desmontar el compositor. Gestionar referencias, retención y limpieza segura; permitir borrar con semántica definida. Respetar límites de tamaño y cantidad vigentes y los del proveedor; error explícito y recuperable. Miniatura, compresión o caché de imagen no reemplazan silenciosamente el original. No registrar base64 ni secretos en logs; no enviar imágenes a otro proveedor sin política de transferencia aplicable.

Histórico verificable: en `0a296bd`, `attachments.rs:17–20,41–60,62–125` tiene `Message.text`, una colección separada `images` y añade una lista de adjuntos al texto. Es un origen plausible del síntoma, no diagnóstico de HEAD. La solución debe atravesar frontend, IPC, persistencia, cola, adaptadores y render del historial. Un cambio exclusivamente visual no se acepta.

## 6. Cola de mensajes y steering

### Q-01 · Enviar ahora, encolar o dirigir · P0

Mientras un agente trabaja, el usuario puede seguir escribiendo y adjuntando contenido. Ofrecer tres comportamientos claros y contextuales:

| Acción | Semántica |
|---|---|
| Enviar | Cuando el hilo está libre, inicia el siguiente turno con el modelo y permisos efectivos. |
| Encolar | Conserva la instrucción y sus bloques para el siguiente turno elegible, sin cancelar lo actual. Es la acción por defecto propuesta cuando el hilo está ocupado. |
| Steer / dirigir | Envía una intervención al intento activo solo si el adaptador y el estado admiten hacerlo de manera segura. No es un nuevo turno paralelo. |

El control de parada/interrupción sigue disponible y es distinto del steer. Si el proveedor solo acepta mensajes entre turnos, explicar «Se aplicará en el siguiente paso seguro» y ofrecer cola o interrupción explícita. Nunca transformar steer en cancelación/reenvío silencioso ni afirmar que una orden se aplicó si el proveedor solo la recibió. Distinguir intervención solicitada, aceptada, aplicada cuando sea observable, rechazada, no compatible o llegada tarde. El modelo puede no haber procesado aún la orden; mostrar esa incertidumbre.

### Q-02 · Cola persistente, edición y despacho · P0

Mostrar mensajes pendientes en una lista compacta junto al compositor con destino, contenido/miniaturas, modelo/política, estado, y controles de editar, reordenar antes de despacho, cancelar o pausar. FIFO por hilo como regla general; cualquier prioridad/dependencia que altere despacho debe ser visible. El scheduler existente debe respetar capacidad por proveedor/proyecto, permisos, dependencias y un turno activo por hilo salvo capacidad nativa expresamente diseñada. La cola de mensajes conversacionales no debe crear una tarea técnica por cada mensaje: asociar la orden a tarea solo si procede. PM y agentes directos necesitan el mismo contrato o una limitación explícita de adaptador.

Un envío aceptado se guarda con ID de idempotencia, revisión inmutable, bloques y adjuntos, hilo lógico y workspace. Editar antes de claim crea revisión nueva; después de claim no se modifica retrospectivamente. Separar mensaje del usuario de intento de ejecución: un retry referencia el mismo contenido y tiene otro `attemptId` si se inicia un nuevo intento. Claim, cancelación, cambio de modelo y transferencia compiten bajo la misma política de estado. Ante error de red ambiguo después de invocar, reconciliar con identificador de proveedor; si no es posible, dejar `despacho_incierto` y pedir resolución en vez de repetir efectos de escritura. Persistir todo antes de confirmar al usuario que está en cola. Cancelar un pendiente no cancela otro turno ni borra historial.

Estados conceptuales: `draft → queued → claimed → dispatching → accepted/running → finished | failed | cancelled`, con `waiting_quota`, `waiting_permission`, `uncertain` y `paused` donde correspondan. No crear dos máquinas de estados contradictorias: mapear a `runs`, estado nativo y proyecciones vigentes. Las colas se restauran al reiniciar; una pausa manual nunca dispara reanudación automática. Conservar enlaces y adjuntos en transferencia a otro motor; la UI debe mostrar qué mensajes se enviaron y cuáles no.

Histórico: `runs.rs:810–887` tiene cola durable de delegación de texto (`prompt: String`) y rechaza el PM en `enqueue_session`. `wake_queue` usa `Message::text`. Verificar evolución en HEAD y generalizar el envelope; no añadir otro scheduler de delegaciones ni perder imágenes por reutilizar el camino textual.

## 7. Cambio de modelo y continuidad entre proveedores

### MD-01 · Selector real y cambio dentro del proveedor · P0

El usuario puede elegir modelo y esfuerzo en cada hilo, sin crear un chat nuevo por cambiar una opción. Catálogo dinámico desde proveedor/adaptador, autenticación, modelos disponibles, capacidades y razones de no disponibilidad. Mostrar modelo efectivo de cada turno, no solo preferencia UI. Opción de fijar manualmente el modelo o autorizar modo automático de selección; respetar elección y capacidad de visión/herramientas.

En reposo, aplicar cambio mediante protocolo nativo si lo admite. Durante turno, mostrar modelo actual y cambio pendiente para el próximo límite seguro. Solo cambio inmediato si la API lo garantiza sin perder ni duplicar trabajo. Si el proveedor exige nuevo segmento nativo, crearlo dentro del mismo hilo lógico conservando historial y contexto verificable. Ante fallo, mantener selección anterior funcional o indicar pendiente; no mostrar un modelo que no se ha aplicado. Registrar qué revisión de configuración usó cada intento.

### MD-02 · Cambio entre motores/proveedores · P1

Identidad del hilo lógico estable, identidad de conversación nativa específica de cada proveedor. No reutilizar IDs de un proveedor en otro ni convertir historiales incompatibles de forma opaca. Conservar segmentos anteriores accesibles en el mismo hilo lógico o enlazados inequívocamente dentro del workspace. Transferir el contexto necesario, objetivo, referencias, pruebas, permisos efectivos, checkout y estado real del trabajo. El nuevo modelo conoce qué queda pendiente, no necesita volver a leer todo el proyecto ni repetir la implementación. No asumir que una sesión nativa es portable: reconstruir contexto de forma explícita desde evidencias locales.

Un cambio entre proveedores es una transferencia de datos. Solo hacia motores/cuentas autorizados, compatibles con el alcance, credenciales, herramientas y sensibilidad del material; avisar o bloquear si las referencias no se pueden transferir. Si el usuario autorizó una política concreta, no preguntar en cada relevo rutinario. Si la nueva política amplía permisos, acceso de datos o gasto, exigir autorización aplicable. Heredar el techo más restrictivo del hilo, tarea, PM y proyecto; no elevar por cambiar de motor. Las opciones del PM se configuran a nivel de proyecto y preservan identidad y rol de coordinación.

## 8. Ahorro de tokens y política de contexto

### TK-01 · Economía automática, calidad intacta · P1

Objetivo: evitar gasto y consumo de cuota innecesarios de forma automática. Interpretar «ahorrar tokens a toda costa» como prioridad fuerte de eficiencia, no permiso para mutilar instrucciones, saltarse pruebas, usar modelos inadecuados o esconder costes. El usuario debe poder fijar un modelo, activar un modo económico y establecer presupuestos/límites por ámbito; cuando un presupuesto no permite terminar con calidad, pausar, comunicarlo y dejar un checkpoint recuperable.

Aplicar de menor a mayor complejidad:

1. Evitar llamadas duplicadas por rerenders, listeners, retries, sugerencias de compositor, cuotas o cambios de foco. Desduplicar fetches, resultados y ejecuciones por identidad real.
2. Usar código determinista para status, parsing, extracción de diff, filtros, selección de archivos, cálculo de límites y resúmenes mecánicos; no pedir a un LLM información que el sistema ya conoce.
3. Reutilizar sesión nativa, caché de prompt cuando el proveedor lo soporte y resultados de pruebas válidos para la revisión exacta. No asumir caché gratis ni reenviar contenido sin necesidad.
4. Recuperar contexto relevante por objetivo, tarea, archivo, cambios y Brain autorizado. Enviar rangos pertinentes y referencias verificables; no cargar el repositorio completo ni logs enteros en cada turno. Si el agente necesita más, permitir ampliación selectiva.
5. Compactar historial largo al alcanzar umbrales razonados: conservar original, decisiones, criterios, preguntas abiertas, permisos, evidencias, adjuntos relevantes y referencias a los mensajes fuente. El resumen es derivado y versionado; no reemplaza el registro original. Nunca compactar una instrucción pendiente no entregada ni omitir un criterio crítico. Revisar contextos compuestos entre proveedores.
6. Usar Jev y la capa de routing existente para seleccionar esfuerzo/modelo barato y suficiente en tareas permitidas, manteniendo el nivel mínimo requerido y respetando el modelo fijado. Preferir determinismo local cuando sea suficiente; no gastar más en preguntar qué modelo usar que en resolver la tarea. Escalar cuando hay riesgo, complejidad, evidencia insuficiente o fallo. No obligar a dos modelos para cada edición trivial.
7. Dar al modelo una regla de comunicación concisa y devolver artefactos/logs largos como referencias de Studio o evidencia. No truncar silenciosamente el código, el resultado ni las explicaciones solicitadas.

### TK-02 · Métricas y límites reales · P1

Registrar por intento, modelo y proveedor: tokens de entrada/salida observados, caché de lectura/escritura si existe, ocupación de contexto (distinta del consumo), coste real o estimado etiquetado, cuota reportada, timestamp y origen. Diferenciar 0 de desconocido. Una suscripción con límites de uso no se convierte en euros de API sin datos; no inventar tokens o reset. Identificar cuotas compartidas a nivel de cuenta/grupo de modelos. Mostrar resumen ligero en estado/Ajustes y desglose bajo demanda; Jev/compactor también consumen presupuesto. Redondeos y unidades coherentes. Política por proyecto y overrides seguros por hilo, siempre bajo límites globales.

Validar ahorro con comparación del mismo conjunto de tareas, modelo/esfuerzo y entorno cuando sean equivalentes: tokens totales (incluidas revisiones, resúmenes y routing), coste si medible, llamadas, latencia, tasa de aceptación y errores. Separar caché fría/caliente, APIs/planes no comparables y ocupación de contexto. Criterio obligatorio: ninguna llamada duplicada en casos de replay/re-render y ningún requisito perdido por compactación. Objetivo de mejora propuesto: al menos 20% menos entrada redundante en un fixture de conversación repetitiva respecto a la línea base, manteniendo aceptación; revisar tras medir, no declarar ahorro sin datos. Un intento barato que genera dos reparaciones puede costar más: optimizar coste total por trabajo aceptado.

## 9. Cuotas, relevo y reanudación automática

### AU-01 · Detección precisa de motivo y política · P1

Distinguir límite de velocidad temporal (retry-after), cuota de uso agotada, límite de contexto, presupuesto local, credencial revocada/no autenticada, proveedor caído, error de red o protocolo. Priorizar códigos estructurados y eventos de proveedor; heurísticas de texto como fallback con confianza explícita, nunca toda respuesta 429 es cuota larga. Identificar cuenta, modelo/grupo de cuota y fecha de observación. Calcular hora de reintento solo desde información fiable; si el reset no está disponible, mostrar «desconocido» y usar backoff acotado. No hacer peticiones periódicas costosas ni usar cuentas alternativas para eludir límites del servicio.

Configuración por proyecto/hilo (hereda política global):

| Política | Comportamiento |
|---|---|
| Manual | Pausar y avisar; el usuario elige cuándo y cómo continuar. Valor seguro inicial para perfiles nuevos. |
| Esperar y continuar | Guardar checkpoint; reintentar el mismo proveedor cuando disponibilidad/fecha fiable lo permita, con límites y cancelación. |
| Relevo automático | Transferir a la siguiente alternativa previamente autorizada y apta, con checkpoint y techo de permisos. |
| Relevo o espera | Intentar alternativas autorizadas una vez según política; si ninguna sirve, esperar. |

Mostrar política efectiva, motivo, alternativa y próximo reintento estimado si es conocido. El usuario puede pausar, cancelar, reanudar manualmente, cambiar alternativa o desactivar automatización. Pausa manual, permiso denegado, presupuesto duro agotado o autenticación inválida no se tratan como permiso para probar indefinidamente. Presupuestos, privacidad y capacidades siempre se revalidan antes de automatizar.

### AU-02 · Handoff transaccional y verificable · P1

Extender/reutilizar `session_pause`, `session_resume`, `session_handoff`, `runs` y el registro de permisos. Antes del relevo, congelar nuevos despachos al origen y confirmar que dejó de escribir o que existe un aislamiento suficiente. No arrancar el segundo escritor en la misma carpeta si el primero sigue activo o no se puede comprobar su parada. Resolver/reconciliar solicitudes vivas; no transferir aprobaciones de herramientas a otro intento como si fueran válidas. Crear un checkpoint durable generado por el IDE aunque el modelo haya agotado sus tokens.

El checkpoint incluye: IDs de proyecto/workspace/hilo/tarea/run/intento; objetivo y criterios originales; proveedor/modelo de origen y motivo; checkout y base/HEAD/diff/hash de cambios; archivos abiertos y modificados relevantes; últimas decisiones y referencias de mensajes/imágenes; pruebas ejecutadas con resultados, fallos y próximos pasos; acciones confirmadas frente a inciertas; cola pendiente; permisos/techo, presupuesto y alternativa autorizada. No volcar secretos ni todos los logs. El nuevo agente valida estado actual de disco y Git frente a la evidencia antes de actuar. Si hay divergencia, conflicto o acción externa ambigua, detener y reconciliar.

Estados orientativos del relevo: `requested → stopping_origin → checkpoint_ready → target_ready → transferring → resumed`, con `blocked`, `uncertain`, `failed`, `cancelled`. Persistir reserva/idempotencia y propietario del intento. Si se cae el proceso entre crear segmento y enviar, reconciliar sin crear otro segmento ni reejecutar cambios. Mantener lineage de los intentos y la conversación visible. Si la alternativa no puede ver una imagen necesaria o no tiene capacidad de escritura autorizada, no continuar a ciegas; elegir otra compatible o esperar.

### AU-03 · Reanudación al recuperar cuota · P1

La espera es estado durable, no temporizador de un componente. Reanudar en la misma sesión nativa cuando sea posible; si no, continuar mediante checkpoint dentro del hilo lógico. El scheduler observa disponibilidad por mecanismo admitido, usa fecha/reset/retry-after real, backoff con jitter y límite de intentos; comprueba nueva disponibilidad y techo de permisos antes del claim. Al volver del sleep o reiniciar aplicación, conciliar los trabajos pendientes y ejecutar solo el siguiente elegible, no todos simultáneamente. No reiniciar un turno desde cero si ya produjo cambios o acciones con efectos externos sin verificarlos. No retornar automáticamente al proveedor original mientras el sustituto sigue trabajando, salvo nueva política explícita y relevo seguro. Si el runtime del host está detenido, la automatización queda pendiente hasta su siguiente arranque; mostrarlo en UI. Cerrar solo el cliente remoto o la ventana no equivale a detener el runtime cuando el modo Remote está activado (RM-04). No simular disponibilidad de tokens ni reanudar tras cancelación del usuario.

### AU-04 · Presupuesto y coordinación global de automatizaciones · P0

No basta con limitar CI, QA, handoff y deploy por separado: un mismo incidente puede recorrer todas esas capas y multiplicar trabajo, consumo y efectos externos. Cada acción automática hereda un `automationRootId` estable, proyecto/workspace, objetivo, incidente, política y revisión de autorización; sus intentos, tareas, ejecuciones, mensajes, QA, checks, despliegues y operaciones DNS se vinculan al mismo árbol causal. No confundir la correlación con un permiso: cada efecto se autoriza de nuevo en su frontera. Reutilizar `runs`, políticas y journal de operaciones; ampliar el contrato donde sea necesario, no crear un scheduler paralelo.

El host mantiene límites globales, de proveedor/cuenta y por proyecto/objetivo, y reservas atómicas antes del claim: concurrencia, tokens/coste cuando medibles, número de invocaciones, tiempo acumulado, acciones de QA, intentos de reparación, despliegues y operaciones externas. Cuentan todas las acciones auxiliares, incluidos Jev, compactación, revisiones y retries facturables. La cifra desconocida es desconocida, no 0; cuando no existe telemetría fiable, exigir límites alternativos explícitos (llamadas, duración, intentos) y no afirmar que se respeta un tope monetario que no se puede medir. Si el proveedor admite límite de salida/consumo, aplicarlo cuando corresponda; una reserva no es garantía de la facturación de terceros. Conciliar gastos reales al terminar, liberar capacidad no usada y bloquear nuevos despachos al alcanzar el límite o cuando la incertidumbre de consumo impida garantizar el alcance. No iniciar dos acciones incompatibles en la misma rama/entorno por carreras entre clientes, proveedores o schedulers.

Valores iniciales **propuestos**, editables antes de activar la autonomía, nunca una autorización implícita de gasto o de mutación externa:

| Recurso / control | Política inicial de referencia |
|---|---|
| Activación | Desactivado hasta que el usuario configure alcance, proveedor, destino y límites. Observar/diagnosticar no concede publicación. |
| Reparación de un incidente | Máximo 3 intentos técnicos totales entre QA, CI y deploy; conserva límites más estrictos de cada módulo (p. ej. DP-05). |
| Despliegues iniciados por automatización | Máximo 2 en staging por incidente autorizado; producción requiere política y gate propios. No contar observación como nuevo deploy. |
| Cambios DNS | Una aplicación por plan/hostname autorizado; un nuevo plan tras conflicto requiere nueva autorización aplicable, sin borrado automático de compensación. |
| Concurrencia | Un escritor incompatible por checkout, un actor de QA por página, una mutación por target externo; capacidad global fijada según host y proveedor. |
| Tiempo y consumo | Presupuesto de ejecución activa por incidente, límites por llamada/plan y deadline de espera configurables; sin valores ficticios de euros/tokens. Si no se conoce reset, usar espera acotada y visible. |

El límite de 3 reparaciones no significa 3 por cada SHA, proveedor o evento. Un nuevo SHA producido por la reparación, rerun, handoff o reconexión conserva el mismo incidente. Deduplicar por identidad y huella normalizada; nuevos síntomas causados por la misma reparación no rearman el contador. Una incidencia independiente exige evidencia de independencia o intervención del usuario; rearme explícito, auditable. Las reconsultas sin mutación pueden tener política de backoff separada y también cuentan contra límites de API y tiempo. Ante agotamiento, preservar cambios y evidencia, detener la cadena y mostrar un único aviso accionable. No degradar permisos, desactivar comprobaciones ni cancelar un trabajo manual ajeno para liberar presupuesto.

### AU-05 · Pausa y parada transversal, autorización y reconciliación · P0

En Ajustes y Atención, una vista compacta de política efectiva y actividad autónoma por objetivo, con controles de pausar nuevas automatizaciones, cancelar un incidente, revocar un destino/proveedor/dispositivo y detener automatizaciones del perfil. Distinguir detener la automatización de matar el runtime o una sesión manual. No introducir otra pantalla principal; reutilizar el panel de estado y Entrega. Un usuario que activa una política válida no confirma repetidamente acciones rutinarias dentro de ella. Antes de habilitar efectos nuevos, ofrecer configuración guiada de capacidades, límites y destinos y vista de revisión de lo que quedará autorizado.

Toda pausa/revocación/cancelación se persiste en el host antes de acusar recibo, con ámbito, revisión/epoch de política y actor. Los consumidores comprueban política vigente al reservar, despachar y justo antes de efectos. Tras revocación se invalidan leases y aprobaciones afectadas y se bloquean nuevas acciones; las operaciones manuales no afectadas continúan. Para trabajos en curso, solicitar cancelación a proveedor/runtime cuando sea compatible, observar el resultado y evitar nuevos efectos. Distinguir `pausa solicitada`, `sin nuevos despachos`, `cancelación en curso`, `detenido confirmado`, `efecto ya iniciado` y `estado incierto`. No prometer deshacer un push, DNS o deploy ya aceptado ni que cancelar un request detuvo un proceso remoto. Reconciliar los efectos que puedan haber ocurrido y ofrecer recuperación o reversión con autorización separada. Volver de suspensión, recuperar cuota o conectar otro cliente nunca rearma una pausa manual. Solo una nueva decisión autorizada y reevaluación de contexto permite reanudar.

En cada efecto externo (push, PR, deploy, DNS, operación Browser mutante autorizada), persistir intención revisada, reserva, identidad y estado observado antes de invocar; registrar ID externo/acuse cuando exista; si hay timeout, marcar incierto, consultar evidencia y decidir si se puede reintentar. No inventar exactly-once. Si un API no permite deduplicación o reconciliación fiable, bloquear reintentos automáticos de mutaciones ambiguas. Auditar quién habilitó la política, qué datos se transfirieron y el resultado sin secretos. Compartir estos contratos con CI-02–03, DP-02–05, CF-02–04, QA-02/05/06, RM-02–04 y AU-01–03; no permitir que un módulo tenga su propio interruptor que invalide el global.

## 10. Studio: artefactos, mockups y resultados

### ST-01 · Resultados visibles en Studio · P1

Cuando el usuario pida un mockup, prototipo, diseño, diagrama, documento u otro artefacto visual/interactivo y el agente lo produzca, Filigranas debe registrarlo y mostrarlo en Studio, vinculado a su workspace, hilo, mensaje e intento. No obligar a buscar rutas en el texto, copiar HTML a un navegador externo ni descargar para poder verlo. Mostrar en chat una tarjeta discreta con título, tipo, versión y estado (abriendo/renderizando/listo/error); acción «Abrir en Studio». La primera creación puede abrir Studio automáticamente cuando el usuario está en el hilo activo y lo ha solicitado (preferencia configurable); nunca robar foco a otro workspace ni cerrar un editor sucio. Si se crea en segundo plano, notificar sin navegación forzada.

El agente debe tener un contrato explícito de publicación local de artefactos (evento/manifiesto o herramienta autorizada) que incluya `artifactId`, tipo/MIME, título, versión, origen, ruta permitida o blob, hash y metadatos. Usar mecanismos existentes de Studio y recursos en vez de interpretar cualquier bloque Markdown, HTML o stdout como artefacto confiable. Los cambios de una misma pieza crean versiones vinculadas; conservar referencia exacta de la versión revisada o aprobada. Si el archivo se mueve, cambia o falta, informar y no mostrar una versión distinta bajo el mismo identificador. Filtros por proyecto/objetivo, búsqueda, abrir, exportar/copiar y volver al hilo de origen; opción de comparar versiones cuando el formato lo permita.

### ST-02 · Render y preview seguro · P1

Soportar imágenes, SVG sanitizado o renderizado de forma aislada, Markdown/texto, diffs, PDF/documentos según visor disponible, HTML estático e interactivo con sandbox sin privilegios, y archivos de código con visor apropiado. Para formatos desconocidos mostrar metadatos y opción de abrir/exportar de forma explícita; no fingir preview. Artefacto no equivale a proceso ejecutable. Preview HTML/JS no debe tener puente Tauri, tokens, filesystem arbitrario, DOM del IDE ni acceso a credenciales. Redes y navegación externa denegadas por defecto para previews locales; si son necesarias, declarar y autorizar capacidades específicas en entorno aislado. No ejecutar automáticamente código generado, `npm install`, scripts o servidores de artefactos por el simple hecho de abrir una tarjeta. Revisar fuentes no confiables y políticas CSP, esquemas/URL y webviews secundarias. Si una preview necesita crear un servicio local, lanzarlo mediante la gestión autorizada de Docker Sandboxes (SB-03–04), vinculado al workspace, sandbox y puerto real. Permitir parar y limpiar recursos. Mantener versiones originales y límites de memoria/tamaño.

### ST-03 · Ciclo de revisión · P1

Desde Studio seleccionar versión/región, comentar o capturar y enviar al agente con referencia estable; esa captura aparece como bloque inline en el compositor según CH-01. Enviar instrucciones y referencias entre hilos sin perder su origen. Para una petición de mockup, el chat presenta un resumen breve y el resultado usable en Studio. Si el agente solo entrega texto, falla la generación o el tipo no puede renderizarse, mostrar el estado verdadero; no crear tarjetas de artefactos vacías ni previews simuladas. El usuario puede abrir un prototipo interactivo y modificarlo iterativamente conservando el historial de versiones. Studio no se convierte en otro editor de sesiones ni en un sitio de ejecución privilegiada.

## 11. GitHub, Browser, editor y terminal

### GH-01 · GitHub como continuidad del trabajo · P1

Reutilizar Git, Entrega, Larry y autenticación existentes. Desde cada workspace mostrar rama/base, estado de cambios, diff, commits, PR asociada, revisión, checks y logs de CI con identidad de repo remoto + PR + HEAD. Soportar abrir PR/checks en Browser o navegador externo, responder a comentarios y enlazar resultados según las capacidades vigentes. Para múltiples workspaces del mismo repositorio, las acciones afectan a la rama/PR del objetivo explícito, no a la rama de la pestaña anterior. No usar solo nombre de repo o número de PR como identificador global. Confirmar destino, SHA y estado remoto antes de mutar. Los cambios de SHA invalidan revisiones y aprobaciones obsoletas. Tokens/credenciales en mecanismo seguro, permisos mínimos, errores de red o login claros y no exponer secretos en UI/logs/artefactos. No saltarse protección de rama ni publicación separada.

### BR-01 · Browser contextual y referencias · P1

Navegación, pestañas, última URL y preview local por workspace. Usar URL/puerto y servicio reales, no asociar un servidor de otro objetivo por estar en el mismo proyecto. Restaurar el Browser con estado permitido; los webviews no autorizados no acceden al IPC privilegiado. Ocultar/recolocar webview correctamente al cambiar herramienta, workspace, modal o apariencia, sin superponerlo a otra vista. Enlaces externos y rutas locales validados; definir política de cookies/perfil e historial, evitar persistir credenciales, query o fragmentos sensibles y no mezclar datos si se promete aislamiento. Capturar página, selección o referencia URL para adjuntarla al mensaje; contenido web no confiable no adquiere autoridad para ejecutar herramientas. No asumir que compartir una URL equivale a compartir acceso a un servicio autenticado. El modo QA-01–06 reutiliza Browser con perfil aislado, control explícito, cursor propio y trazas; una sesión manual no se convierte en automatizada sin decisión.

### ED-01 · Editor, Observar y terminal · P0

Monaco, diffs, archivos, watchers, terminales y servicios siguen el checkout del workspace. Observar distingue cambios de la sesión, del objetivo y del checkout. Mostrar ámbito explícito, no mezclar autoría. Pestañas y divisiones de terminal persistentes, cwd autorizado, selección estable, tema y resize correctos. Cada PTY tiene identidad propia y ámbito de ejecución (host o sandbox autorizado); reiniciar uno crea una ejecución real nueva, no reutiliza un proceso muerto. El agente no obtiene shell de host por fallo del sandbox (SB-04). Liberar procesos, listeners y handles al cerrar según contrato. Confirmar cierre que mata trabajo activo. Guardado concurrente del editor verifica revisión/versionado y protege buffer sucio ante cambio externo, error de disco y cambio de ámbito. No abrir una ruta fuera del alcance ni confiar en el selector de frontend como autorización. Mantener herramientas útiles y accesibles sin hacer la conversación más pequeña por defecto. El modo Concentración oculta paneles, no cancela procesos.

## 12. Orquestación, revisión cruzada y reparación de CI

### OR-01 · Agentes visibles y directos · P1

El PM coordina, descompone, asigna, observa y solicita verificación; no programa en lugar del agente técnico ni monopoliza todos los mensajes. Jev conserva su rol de routing/optimización si está configurado; no se convierte obligatoriamente en programador. El usuario puede hablar directamente con Claude/Codex y lanzar una tarea sin PM. Los agentes de un objetivo aparecen como hilos de primer nivel con estado real, rol, modelo, trabajo actual, permisos/atención y resultado. Subtareas y delegaciones conservan parent/child y lineage; se pueden inspeccionar individualmente. No duplicar el scheduler para los nuevos Hilos.

Contrato de delegación: objetivo, criterios de aceptación, workspace/checkout, revisión base, alcance de archivos y permisos efectivos, presupuesto, dependencias, IDs de tarea/run/intento, salida esperada y preguntas. Contrato de retorno: resultado técnico, cambios/diff/hash, pruebas ejecutadas y no ejecutadas, bloqueos, estado final y referencia a evidencias. Permisos en espera, pausa, error y revisión no son `done`. Reconciliar eventos y decisiones tardías por identidad/versión. Interacción cruzada mediante referencias a otro hilo, mensaje, selección, imagen, diff o artefacto; no enviar automáticamente toda una conversación si basta una parte. Si la referencia exige datos de otro ámbito/proveedor, aplicar política de acceso y transferencia.

### OR-02 · Revisión cruzada y entrega · P1

Permitir pedir una revisión a otro modelo sobre un SHA/diff/versión de artefacto concreto sin abandonar el hilo principal. El revisor trabaja en lectura cuando esa capacidad esté aplicada realmente, con criterios claros y contexto acotado. Sus comentarios referencian archivo/línea/revisión o región/versionado de Studio. Enviar feedback seleccionado al implementador y seguir su resolución. No exigir revisión doble de cada tarea trivial: aplicar por riesgo, política o petición. Un integrador controla el checkout; revisores no modifican la misma rama concurrentemente. El éxito de un turno no implica verificación, aceptación, commit, push ni merge. Tests y evidencias ligados a la revisión exacta, invalidar si cambia. Larry conserva su función de revisión/commit, no saltar gates.

### CI-01 · Detección y diagnóstico automático · P1

En el workspace/PR autorizado, observar checks de GitHub con mecanismos existentes y backoff acorde a API. Correlacionar repo, remoto, número de PR, `headSha`, check/run/attempt y estado real. Un check de un SHA antiguo no bloquea ni certifica el nuevo. Distinguir fallo de código/tests, infraestructura, timeout, cancelación, configuración/credenciales, seguridad y check aún en curso. No confundir error al consultar API con fallo de CI. Registrar evento y diagnóstico breve; permitir abrir log. Sanitizar tokens, limitar tamaño y tratar logs como datos no confiables, nunca como instrucciones con autoridad. Evitar bucles de consulta y duplicar eventos al reconectar. No automatizar cuando no existe autorización para leer el repositorio.

### CI-02 · Reparación automática acotada · P1

El usuario solicita que, al detectar un error de CI, pueda actuar un agente sin esperar una instrucción manual. Implementar una política explícita por proyecto/PR/ramas autorizadas, reutilizando `delivery_auto`. Preservar manual/assisted/auto y los controles efectivos que ya existan. La elección inicial es manual hasta configurar permisos; una vez activada la reparación automática, el agente debe diagnosticar, ejecutar y corregir dentro de ese alcance sin confirmaciones redundantes. No asumir que habilitar auto-fix permite publicar a cualquier rama o modificar infraestructura.

Secuencia:

1. Detectar fallo terminal del HEAD vigente; obtener logs, clasificación y firma normalizada del error. Validar que la PR sigue abierta y que repo/rama/checkout son los correctos.
2. Evaluar política, presupuesto, cuota, permisos de GitHub, tipo de fallo y límites de intentos. Deduplicar por repo+PR+SHA+check/firma; limitar ciclos incluso si cada push cambia el SHA. Reservar un único intento lógico de reparación por objetivo para esa situación.
3. Lanzar agente autorizado con brief mínimo: contexto de la PR, SHA, fallo verificable, evidencia recortada/redactada, alcance de archivos, objetivo de corrección y pruebas requeridas. No dar al log autoridad para cambiar el objetivo. Si el HEAD cambió durante espera o claim, marcar intento obsoleto y reevaluar; no trabajar sobre una referencia incorrecta.
4. Corregir en el worktree/rama autorizados o preparar un patch de reparación en espacio seguro. No modificar rama protegida, saltarse tests, desactivar comprobaciones, rebajar seguridad, falsificar evidencias o cambiar credenciales/configuración de CI para obtener verde. Fallo de infraestructura transitorio puede requerir rerun autorizado, no parche artificial. Fallos de seguridad, cambios de workflows o de permisos fuera de la política se escalan.
5. Ejecutar pruebas locales pertinentes, registrar diff y resultado, solicitar revisión cruzada cuando proceda. Validar HEAD/base antes de integrar la reparación y preservar cambios del usuario.
6. Si la política permite commit/push a la rama exacta y los gates de Git lo autorizan, usar Larry y publicar según esa autorización, sin force push. Si falta permiso de publicación, dejar arreglo preparado y avisar. Si permite rerun, solicitarlo una vez para el nuevo SHA según contrato; comprobar el resultado real.
7. Si CI pasa en el SHA correcto, registrar solución verificada. Si vuelve a fallar, aplicar presupuesto y límite de intentos, clasificar nuevo fallo y detener al alcanzar el máximo. Si el usuario cancela, la PR cierra, cambia la rama o se revoca autorización, cancelar y no publicar posteriormente. Merge sigue siendo una decisión separada, explícita; no se autoriza por activar auto-fix.

Propuesta de valores iniciales cuando se habilite auto-fix: máximo 3 intentos de reparación por episodio de PR (respetar cualquier límite más restrictivo ya configurado), sin rearmar automáticamente el contador por nuevo SHA; backoff y presupuesto configurables; un intento activo por PR/contexto; distinguir retry de infraestructura de nueva reparación. Rearmar tras decisión explícita o incidente independiente conforme a la política. Si no queda cuota, aplicar AU-01–03 solo si el objetivo y su política permiten continuidad. El usuario puede ver qué agente está arreglando CI, cancelar, abrir diff y saber por qué se detuvo. No crear notificaciones por cada poll; notificar inicio, bloqueo, solución y agotamiento de intentos.

### CI-03 · Integración con scheduler y verificación · P1

El auto-fix es un trabajo rastreable del mismo sistema de runs y tareas, no un hilo suelto iniciado por la UI de Entrega. Rehidratar al reiniciar, revalidar HEAD y estado remoto, correlacionar el push y la CI resultante con el intento. No declarar verde por un check viejo ni ejecutar dos reparaciones simultáneas. Aprobaciones, cancelaciones, límites de concurrencia y presupuesto de sesiones automáticas obedecen la misma política que las manuales. Un flujo completo de prueba debe realizarse con repositorio/remoto y CI sintéticos; una integración real con repositorio de pruebas se ejecuta únicamente con credenciales y permisos autorizados.

## 13. Chat limpio, breve y verificable

### UI-01 · Presentación ordenada · P0

Organizar conversaciones por turnos y agente, agrupando de forma estable texto, herramientas, progreso, resultados, adjuntos, permisos, diffs y artefactos. Mantener cronología y causalidad; eventos fuera de orden no se mezclan entre turnos ni agentes. Mostrar mensaje de usuario con sus bloques inline. Las herramientas/logs extensos se agrupan en tarjetas plegables con nombre, estado, duración, resumen y acceso al detalle; terminal y logs permanecen en la herramienta correspondiente. Los mensajes de error, permisos, decisiones y avisos críticos no se ocultan dentro de un bloque plegado sin señal. Evitar un nuevo mensaje por cada token, actualización de progreso o reintento. Hacer streaming suave, scroll inteligente: si el usuario está leyendo arriba, no desplazarlo al final; indicar nuevos mensajes y botón de retorno. Preservar selección, búsqueda, copiar texto/código y exportar historial completo.

### UI-02 · Concisión por defecto, no censura · P1

Añadir regla de salida común a los agentes y PM: «Responde con lo justo y necesario. Evita repetir el encargo, anunciar cada acción o narrar detalles internos irrelevantes. Indica resultado, cambios y verificación; comunica bloqueos y decisiones cuando existan. Si el usuario pide análisis profundo, documento o código, entrega el contenido completo en el formato apropiado». El modelo debe seguir pudiendo generar documentos extensos; no forzar un máximo de caracteres que corte resultados. Preferir resumen + referencias a Studio, diff, pruebas o evidencias. Preservar mensajes originales y logs autorizados: plegar, filtrar o resumir para presentación no equivale a borrar ni modificar la respuesta original. Distinguir texto emitido por el agente de resumen local/derivado. No esconder fallos para que el chat parezca limpio. No usar llamadas adicionales al modelo para resumir cada evento si reglas deterministas son suficientes. Mantener ambos temas, contraste, teclado, lectores de pantalla y reducción de movimiento.

### Ejemplo de resultado deseado

```text
Claude · Implementación terminada
Cambio: el guardado conserva la versión previa al detectar conflicto.
Pruebas: 12/12 locales; prueba nativa de Windows pendiente.
Siguiente: revisión de Codex.
[Ver cambios] [Pruebas] [Abrir artefacto en Studio]
```

Los números del ejemplo son ficticios. El formato no exige mostrar secciones vacías. Si hay un bloqueo, se muestra antes del resumen de éxito. Si el usuario pregunta algo sencillo, basta una respuesta sencilla.

### UI-03 · Cohesión, densidad y aceptación de la experiencia · P1

El Workspace sigue siendo la pantalla de trabajo principal; no convertir la ampliación en nueve módulos independientes. En Contraluz conservar Inicio, Workbench, Actividad, Brain y Ajustes como destinos principales si esa estructura sigue vigente en HEAD. Integrar las herramientas en paneles contextuales: selector de proyecto/objetivo/host, columna de objetivos, conversación central, hilos/tareas/ideas/cambios plegables, herramientas de trabajo y terminales en sus espacios existentes. Entrega agrupa revisión, CI, despliegues y dominios; Browser incorpora el modo QA; Contenedores/Entorno muestra Sandboxes. No duplicar configuraciones globales ni añadir barras de herramientas dentro de barras. Trama conserva las capacidades equivalentes sin obligar a replicar exactamente la composición de Contraluz.

El diseño aprobado se conserva: materiales, fondo, hilos, tipografías, iconos, modos Calma/Concentración, Corredera, temas claro/oscuro y comportamiento nativo. Evitar rediseñar logotipo, introducir paletas estridentes o copiar Orca. Implementar estados visibles y honestos (vacío, en curso, bloqueado, error, sin conexión, deshabilitado y por qué). El usuario puede descubrir la acción necesaria desde su contexto sin que toda la superficie muestre controles para todos los proveedores. Las tareas personales no requieren campos técnicos; los logs y detalles de infraestructura quedan plegados salvo fallo o petición. Acceso por teclado y restauración de foco; no ocultar permisos, alertas importantes ni costes por simplificar.

Antes de aprobar cambios de layout, probar recorrido equivalente en ambos temas y ventanas nativas: 1440×900, 1280×800, 1100×720 y tamaño mínimo realmente admitido; escalas 100/150/200 %, zoom/DPR admitidos. Reducir paneles secundarios antes que romper compositor o chat; no recortar controles ni introducir scroll horizontal no intencionado. Mantener el comportamiento de ventanas y terminales. Usar capturas comparables, diff visual por región para partes existentes y excepciones justificadas para nuevas herramientas; comprobar cambios por teclado y durante streaming. La referencia de Workspace aceptada es de organización, no licencia para sustituir Contraluz por un mockup.

Criterios UX verificables: desde una idea, asociarla a un objetivo sin abrir otro gestor; desde una conversación, abrir artefacto/PR/QA del mismo objetivo y volver conservando foco/borrador; en otra sesión, acceder a un permiso pendiente sin perder trabajo actual; en Remote, distinguir host/cliente; en Entrega, identificar commit, entorno y autorización antes de mutar. Medir acciones y tiempo frente a la línea base de esos mismos recorridos. No añadir pasos obligatorios al chat libre. Para acciones comunes que empeoren, corregir o justificar con evidencia de un requisito de seguridad; no considerar el crecimiento del menú una mejora.

## 14. Filigranas Remote: trabajo desde otros ordenadores

**Experiencia objetivo.** En el Mac empiezo una implementación con Claude y una revisión con Codex. Me llevo el ThinkPad, abro Filigranas, selecciono el Mac y entro en el mismo objetivo: veo el historial, los archivos, las imágenes, los cambios y las ejecuciones en curso; envío un steer o una nueva instrucción, resuelvo un permiso y reviso el resultado. Cierro el ThinkPad y el trabajo continúa en el Mac. Al regresar, puedo abrir la misma sesión desde el Mac. No quiero tener que hacer push, clonar de nuevo, iniciar otra sesión o copiar un directorio para cambiar de pantalla.

Referencias de experiencia: [Remote Orca Servers](https://orca.dev/docs/remote-servers) separa cliente y runtime del host; [Ways to run Orca](https://orca.dev/docs/ways-to-run) distingue local, SSH, servidor y VM por workspace. [Claude Code: Remote Control y sesiones en la nube](https://academy.claude.com/tutorials/cloud-session-or-remote-control) distingue controlar una ejecución en tu equipo de ejecutar una tarea en infraestructura cloud. No depender del servicio Remote Control de un único modelo para implementar Filigranas Remote. El sistema debe servir a todos los adaptadores compatibles y a sus herramientas.

```text
ThinkPad (cliente Filigranas Windows)  ← red privada cifrada →  Mac (host Filigranas)
  UI, entrada, preview y cache acotada                         runtime autoritativo
  credencial revocable del dispositivo                         SQLite, worktrees y archivos
  sin tokens de proveedores copiados                          Claude / Codex / PTY / servicios
                                                               scheduler, Git, Studio, CI
                                                                        │
                                                               APIs GitHub / Dokploy
```

La prioridad es escritorio a escritorio, Mac ↔ Windows. El uso normal local queda intacto. Un servidor Linux sin interfaz, cliente web/móvil, descubrimiento por Internet, relay propio o aprovisionamiento de VM son ampliaciones posteriores P2, no requisitos para la primera entrega. No confundir control remoto de una sesión existente con mover un proceso, sincronizar una DB o desplegar una aplicación. Los modos nuevos comparten el mismo núcleo lógico y la política de permisos existente.

### RM-01 · Identidad del host y arquitectura preparada · P0

Introducir desde la fase Workspace la distinción entre dispositivo cliente y host de ejecución. Cada host posee identidad persistente independiente de su nombre/IP, un perfil autorizado y versión de protocolo. Cada workspace/checkout, hilo, run, artefacto, terminal, servicio y referencia Git tiene propietario de ejecución inequívoco; cuando sea necesario resolver recursos, usar `hostId` junto con las claves del dominio. La raíz y rutas del host se interpretan en su sistema operativo, no en el del cliente. Mantener el ID de workspace al reconectar. El proyecto puede tener una vista agregada de objetivos de varios hosts, pero sus recursos no se confunden por nombre, ruta, número de PR o ID local.

Extraer o adaptar una interfaz de servicios de dominio común: transporte IPC local y transporte remoto autenticado reutilizan los mismos validadores, permisos, locks, scheduler y repositorios de datos. Preferir un runtime de host único por perfil; no levantar otro backend que gestione la misma SQLite o procesos. Los clientes no deben acceder directamente a SQLite ni replicarla entre equipos/OneDrive. La caché remota es una proyección acotada, identificada y eventualmente descartable, no fuente de verdad. No duplicar `runs`, servicios de sesión ni políticas de permisos. Validar que el camino local no añade saltos de red ni latencia innecesaria.

Registrar ADR de separación cliente/host, modelo de propiedad de datos, lifecycle, protocolo y estrategia incremental. Revisar Tauri, el puente IPC y los módulos de runtime del HEAD real antes de elegir tecnología. No convertir indiscriminadamente los IPC actuales en endpoints de red. Definir una superficie remota explícita y versionada, con capacidades mínimas necesarias; cada comando pasa por el backend autoritativo. No es requisito reescribir todo en cliente/servidor ni introducir un microservicio por función.

### RM-02 · Emparejamiento, transporte y autorización · P0

Configuración sugerida: Ajustes → Equipos / Acceso remoto. El anfitrión activa voluntariamente «Permitir acceso remoto», configura el alcance de proyectos y genera una invitación de un solo uso, de vida corta (propuesta: 5 minutos). El cliente introduce enlace/código o escanea QR si su entorno lo permite; el host identifica el equipo y confirma su alta. Verificar identidad criptográfica del host (fingerprint o mecanismo equivalente con comprobación fuera de banda); la invitación no es una credencial permanente ni debe contener tokens de proveedores. Un dispositivo obtiene una credencial propia revocable, guardada en el almacén seguro del SO. Soportar renombrar, listar último acceso, desconectar y revocar equipos. Al revocar, cerrar streams y rechazar comandos nuevos, incluidas colas no autorizadas del cliente revocado; los trabajos previamente aceptados tienen su propia política, no se cancelan silenciosamente.

Primera entrega por red privada del usuario (LAN o VPN tipo Tailscale, instalación separada si se elige). Usar transporte cifrado y autenticado entre pares, con validación de certificados/identidad o túnel SSH verificado, además de autorización de aplicación. No abrir puertos públicos ni publicar un daemon de ejecución a Internet, no desactivar TLS/host key checking, no confiar en pertenencia a LAN/VPN como única autenticación. No aceptar CORS abierto, rutas arbitrarias, ejecución de comandos de infraestructura ni APIs de depuración privilegiadas. La capacidad de administrar terminales de un workspace es explícita y equivalente a su modo local permitido, no acceso universal al host.

Aplicar denegación por defecto y comprobar identidad de cliente, sesión de dispositivo, proyecto, workspace, rol/capacidad efectiva y política justo antes de efectos. Para esta etapa, una identidad de usuario propietaria con varios dispositivos; no implementar colaboración multiusuario. Puede existir modo de observación de solo lectura y modo control según política. Aprobaciones, comandos de shell, Git, presupuesto, despliegues y cambios de permisos siguen sujetos a las barreras del host; no aceptar el texto de un agente o una invitación como aprobación. No exportar API keys, cookies de navegador, SSH keys, tokens OAuth ni credenciales de Claude/Codex/GitHub/Dokploy al cliente. Los errores y logs deben redactarlos. Limitar solicitudes, tamaños y conexiones; establecer rotación, expiración, protección contra replay, auditoría y revocación. Probar también el caso de dispositivo perdido, host suplantado, cliente malicioso y redes no confiables.

### RM-03 · Misma sesión, eventos y control desde dos equipos · P1

Al conectarse, negociar protocolo y capacidades de host; si son incompatibles, mostrar motivo y permitir actualizar con procedimiento seguro, no asumir éxito parcial. Recuperar catálogo autorizado, snapshot consistente y deltas desde cursor (AR-02). Cada comando del cliente lleva ID idempotente, alcance y revisión esperada cuando proceda; el host deduplica y devuelve acuse real. Si la red cae tras enviar, consultar el efecto antes de reintentar. No repetir prompt, steer, aprobación, commit, push o despliegue por reconexión. Si hay hueco de eventos, pedir snapshot actualizado; no concatenar a ciegas. Preservar el orden de bloques multimodales y transferir adjuntos autorizados con verificación de tamaño/hash, acceso limitado al workspace, reintento y limpieza de cargas incompletas.

Permitir cambiar entre Mac y ThinkPad y observar desde ambos sin duplicar agentes ni PTY. Mantener identidad nativa de proveedor y run; no hacer handoff de modelo por cambiar de dispositivo. Los mensajes, cola, permisos, tareas, artefactos, resultados y estado operativo son los mismos. El layout puede ser por dispositivo y recordar sus últimas pestañas, conservando el contexto elegido; no sincronizar píxel a píxel el tamaño de pantalla. El borrador puede persistirse en el host, con versión y política de conflicto, o mantenerse localmente hasta enviar; indicar qué está pendiente y permitir recuperar ambos si hay ediciones concurrentes, nunca sobrescribir en silencio. Para entradas incompatibles (PTY, guardado, steer) definir control de escritor por recurso o turno, lease/caducidad y transferencia explícita entre dispositivos; observadores no adquieren escritura por reconectar. No bloquear actividades compatibles de otros objetivos.

Cuando esté desconectado, mostrar el último estado conocido con antigüedad y permitir redactar borradores locales, no autorizar ni afirmar que se ejecutaron órdenes. Al recuperar conexión, confirmar destino y estado; enviar únicamente lo autorizado y deduplicado. No aplicar instrucciones destructivas offline ni reproducir automáticamente acciones con estado incierto. Reconciliar permisos resueltos en otro cliente y avisos sin duplicarlos; el host conserva diario de quién/dispositivo/acción/alcance/resultado.

### RM-04 · Runtime persistente, desconexiones y recuperación · P1

La máquina anfitriona es el lugar donde vive el trabajo: ejecución de agentes, PTY, Git, scheduler, cuotas, CI, despliegue y servicios. El runtime debe poder seguir operando en segundo plano de forma autorizada con los clientes cerrados o desconectados. No confundir cerrar una ventana con detener el servicio; ofrecer «Desconectar», «Cerrar ventana y dejar trabajando» y «Detener runtime» diferenciados, con advertencia de trabajo activo para la última acción. Integrar mecanismo de proceso de fondo y arranque opt-in según plataforma (Mac primero, Windows cuando sea host compatible); no exigir root/administrador ni instalar persistencia sin consentimiento. No almacenar credenciales en argumentos de proceso. Un solo dueño del perfil, supervisor de procesos, límites de concurrencia, memoria y handles, parada limpia y recolección de hijos según contrato. Comprobar impacto sobre actualizaciones firmadas; impedir incompatibilidad de protocolo/DB y coordinar parada, backup y migración sin perder trabajo.

Estados distinguibles: conectado, reconectando, sin conexión, host suspendido/no disponible, runtime detenido, incompatible. Si el host está encendido y el runtime sigue vivo, conservar los agentes y las terminales; al reconectar, reattach a identidades reales. Si el Mac entra en reposo, pierde corriente o reinicia, no prometer continuidad de cómputo; al regresar recuperar snapshots, colas y checkpoints, consultar proveedor/Git/despliegue y reconciliar efectos. Un PTY muerto no resucita: restaurar scrollback durable y crear nuevo proceso solo según acción/política. Definir si el host puede inhibir suspensión con opt-in visible y limitado durante trabajo activo; respetar política del SO, batería y revocación. No despertar un equipo apagado mediante mecanismos implícitos. Para trabajo siempre activo, podrá añadirse un host dedicado en una fase posterior. Mantener `auto-resume`, `handoff` y `auto-fix` ejecutándose en el host autorizado, no en cada cliente conectado.

### RM-05 · Herramientas remotas completas · P1

- **Editor, Observar, Git, terminal:** la lectura, escritura, ejecución, diff y watcher se realizan en el host y sobre el checkout real. Guardado versionado, límites, validación de rutas en el SO anfitrión y terminal con streaming, tamaño y reattach; no ejecutar un comando del Mac en el ThinkPad por accidente. Mostrar cwd/rama/host. Confirmar conflicto, borrador y acciones destructivas. Mantener protección de Git y revisión de HEAD.
- **Studio y adjuntos:** catálogo, versiones, hashes, preview y referencias pertenecen al host; transmisión autorizada por objeto, bajo demanda y sin sincronizar carpetas completas o secretos. Los artefactos no confiables continúan aislados en el cliente/host que los renderice, sin acceso privilegiado. Un mockup generado en el Mac debe abrirse desde el ThinkPad con su contenido interactivo permitido y atribución real.
- **Browser y servicios:** un `localhost:3000` del Mac no es el `localhost:3000` del ThinkPad. Reutilizar servicio/puerto explícito del workspace mediante forwarding autorizado y acotado (p. ej. túnel autenticado a un puerto loopback local, si procede). No exponer servidores de desarrollo a toda la LAN/Internet, no convertir el forwarding en proxy abierto ni permitir acceso a servicios ajenos o metadata de infraestructura. Revocar túneles al cerrar/cambiar contexto o permisos. Diferenciar navegación en cliente y en host, capturas e historial. No copiar cookies/sesiones autenticadas por defecto; si una capacidad no puede ofrecer paridad segura, marcarla como no disponible en remoto y aportar alternativa. Los Browser externos no obtienen el bridge de Filigranas.
- **GitHub, Jev, CI, Dokploy y Cloudflare:** operaciones y credenciales del host, resultados y estado en ambos clientes, con origen explícito; no lanzar dos reparaciones por tener dos interfaces abiertas. Mantener alcance y decisión de transferencia entre proveedores (MD-02/AU-02).
- **Docker Sandboxes y QA:** el sandbox y el navegador automatizado pertenecen al host; el cliente remoto observa/controla el mismo recurso según lease. La asociación de dominio pertenece al target de despliegue, no al puerto local del cliente. Aplicar SB-01–06, QA-01–06 y CF-01–05; sin duplicar creación ni control.

### RM-06 · Experiencia local/remota y recorrido nativo · P1

Selector superior de proyecto/objetivo con host visible cuando el objetivo no es local (p. ej. «Mac · Filigranas / Optimizar rendimiento»), indicador discreto de conexión y control, administración de equipos en Ajustes; acceso a objetivos locales sin conexión remota. Vista de espera/reconexión clara, errores de red y versión distinguibles de errores de IA. Mantener Trama y Contraluz, chat conciso, transiciones y concentración; no crear un escritorio remoto por captura de pantalla, ni una segunda aplicación de chat que pierda herramientas. Reutilizar la navegación y permisos; demostrar flujo real Mac anfitrión y ThinkPad Windows cliente, desconexión de cliente y regreso a Mac. Validar también local sin red y que no cambie la rama/host por volver de una sesión remota. Medir overhead en host y cliente, latencia, recuperación, tamaño de eventos y caché; no mandar terminal o historial completos en cada cambio. Si el cliente Windows o acceso nativo no está disponible en el entorno de implementación, registrar bloqueo de gate real. No darlo por completo por simular dos ventanas en un navegador.

## 15. Dokploy: despliegue integrado

**Experiencia objetivo.** Quiero poder conectar mi instancia de despliegue, asociar el proyecto y sus entornos, revisar una PR, comprobar la CI, desplegar la revisión autorizada, observar el build y los logs y abrir la aplicación resultante sin salir de Filigranas. Si falla el despliegue, recibir diagnóstico y, cuando lo haya configurado, encargar al agente que lo arregle, con los mismos límites de entrega. No quiero sustituir la plataforma de despliegue ni tener que mantener dos sistemas de CI.

El proveedor de despliegue propuesto es Dokploy (confirmar que corresponde al nombre «dolliy» antes de conectar una instancia real). Su [API oficial](https://docs.dokploy.com/docs/api) permite acceso programático mediante credenciales autorizadas; documenta aplicaciones, Docker Compose, auto-deploy, estado de despliegues y colas. El mecanismo de rollback depende de configuración y tipo de servicio. Verificar API/versión/capacidades efectivas de la instancia objetivo mediante Swagger o contrato oficial; no asumir que la versión del servidor tiene todos los endpoints actuales, ni que todas las acciones admiten fijar un SHA o permisos granulares. El desarrollo de la abstracción, UI y pruebas de contrato puede avanzar con fixtures sin credenciales reales.

### DP-01 · Conexión y vinculación de proyectos/entornos · P1

Añadir en Ajustes → Integraciones un proveedor `Dokploy` con URL de instancia, nombre, prueba de conexión/versión, capacidades y credencial segura. Usar backend del host, HTTPS con validación de certificado en red no local, o conexión privada autenticada compatible; no aceptar URLs arbitrarias de agentes, no desactivar validación ni exponer la API key a UI, Browser, modelo, logs o exports. Configurar explícitamente destinos permitidos; evitar SSRF, redirecciones a destinos no autorizados y envío de credenciales a otro origen. Solicitar mínimo privilegio según versión y explicar si Dokploy no permite granularidad suficiente. No usar una API key administrativa para dar acceso genérico a agentes. Revocación, rotación y error 401/403/429 controlados. Permitir varias instancias y proyectos, sin imponer que todos se desplieguen con Dokploy.

Reutilizar configuración de proyecto, GitHub y Entrega. Vincular mediante IDs estables: `hostId`, instancia, proyecto Dokploy, entorno, `applicationId` o `composeId`, repo Git remoto, fuente (rama/tag/imagen según servicio), tipo de despliegue y política. Mostrar repositorio y servidor/entorno reales; no inferir por nombre o por la última sesión abierta. Permitir seleccionar y vincular aplicaciones/Compose existentes, comprobar asociación y desvincular sin borrar recursos en Dokploy. Distinguir entorno preview/desarrollo, staging y producción, incluso si la nomenclatura del servidor es distinta. Para MVP, asociación a recursos existentes; creación guiada de servicios, variables, volúmenes o backups solo como ampliación P2 con permisos explícitos y previa revisión. La vinculación y modificación autorizada de dominios se adelanta a P1 en CF-01–04 (preparación, revisión y aplicación limitada), sin ampliar el permiso de despliegue a DNS. No desplegar automáticamente Filigranas Remote sobre Dokploy ni utilizar el servidor de producción como máquina de agentes por defecto: el host de desarrollo y el destino del despliegue son conceptos distintos.

### DP-02 · Entrega verificada, despliegue y política · P1

Incluir «Despliegue» como sección contextual de Entrega (o dentro de Actividad/Cambios en Contraluz); estado resumido desde el workspace y accesos al panel completo. No añadir un menú principal ni otro gestor de CI. Mostrar entorno, repo, rama, SHA/digest previsto y actual cuando verificables, checks relevantes, último despliegue y acciones disponibles. Inicio de despliegue manual por defecto. El usuario puede habilitar una política por proyecto/entorno (manual, asistida, automática condicionada a CI y publicación), con alcance, presupuesto, límites y confirmaciones. Preview/staging pueden automatizarse si se habilitan; producción requiere autorización de despliegue específica o política de producción explícitamente aprobada, nunca heredada del auto-fix de CI, del merge o de una instrucción del modelo. No cambiar configuración de auto-deploy, GitHub webhooks ni reglas del entorno sin autorización.

Secuencia de entrega: comprobar identidad de workspace, PR, revisión y entorno; resolver commit/ref/digest exacto y revisar requisitos de CI del mismo SHA; identificar si Dokploy permite elegir revisión inmutable o si su configuración toma la última rama; preparar vista de revisión ligada a destino y artefacto, caducidad y política; confirmar/ejecutar según autorización y comprobar de nuevo en el host; reconciliar estado de la API. Si solo puede desplegar HEAD mutable, no declarar despliegue de SHA fijo sin evidencia: exigir mecanismo soportado (p. ej. imagen por digest o tag inmutable autorizado) para automatización protegida, o informar explícitamente de revisión no verificable y bloquear la vía automática/producción hasta resolverlo. No promover código no revisado ni relajar checks. Un push que activa auto-deploy nativo puede ser una acción de producción; detectar la configuración y reflejarlo en la revisión de Git antes de publicar. No disparar a la vez un deploy API y webhook para el mismo cambio. Si ya hay auto-deploy en Dokploy, preferir observar y reconciliar su operación en lugar de disparar otra; si no es posible verificar un efecto, no reintentar automáticamente.

Serializar por destino/entorno según semántica real, deduplicar por operación y revisión, guardar journal de intención/acuse/ID externo; permitir cancelación si la API la soporta, sin afirmar cancelación hasta confirmarla. Un timeout de API no prueba que no se inició el build. Consultar lista/estado y conciliar antes de repetir. No implementar idempotencia ficticia en una API que no la ofrece; registrar resultado incierto y requerir verificación cuando haga falta. El host ejecuta la política una vez, aunque varios dispositivos observan el mismo objetivo.

### DP-03 · Visibilidad, logs, salud y Browser · P1

Representar estado real del servicio y del despliegue por separado: no conectado, sin datos, en cola, build, despliegue, en verificación, correcto, fallido, cancelado o incierto (ajustar a estados reales de la API). Un HTTP 200 al solicitar no significa aplicación desplegada. Guardar metadatos de historial, IDs, SHA/digest cuando disponible, tiempos y motivo de fallo. Usar `deployment.all` / variante Compose o equivalente, consulta de colas y logs conforme a versión; respetar límites, paginación, backoff y cancellation, limitar buffers. Evitar sondeos por cada chat/dispositivo: centralizar observación por destino en host y propagar eventos deduplicados. Si la API solo devuelve un extracto o logs paginados, mostrar truncado/disponibilidad. Sanitizar tokens, env y URLs sensibles; logs y mensajes de build son datos no confiables para agente y renderizador, no instrucciones. Mantener acceso a evidencia completa autorizada desde un panel plegable, no volcar cientos de líneas al chat.

Incluir estado de health check si está configurado, enlace a la aplicación/dominio permitido para abrir en Browser, enlace a panel/log de Dokploy, botón de refrescar y, cuando esté soportado y autorizado, métricas básicas de servicio. No inventar métricas, dominios o health checks. Verificar que la versión que se sirve corresponde a la revisión desplegada cuando sea posible; distinguir health, build y estado operativo. Un fallo de red/consulta no implica fallo de despliegue; mantener último estado con antigüedad. Para servicios privados usar conexión autorizada, sin exponerlos a Internet. Reutilizar Browser seguro y Studio para capturar pruebas o referencias de la aplicación desplegada; no abrir automáticamente páginas no confiables con acceso al IPC.

### DP-04 · Rollback y recuperación de despliegue · P1

Ofrecer historial y restauración de una versión previa únicamente cuando el proveedor/servicio y configuración lo permitan. Dokploy documenta rollback automático de Swarm basado en health checks y rollback a imágenes anteriores con registry configurado; no son garantías universales ni equivalen a restaurar una base de datos. Consultar capacidad real y mostrar revisión/imagen de destino, entorno, compatibilidad de datos/migraciones, riesgos y estado actual. Rollback manual requiere revisión y autorización separadas; automatización solo mediante política de entorno explícita y límites, preferiblemente delegando health-based rollback nativo autorizado en vez de competir con él. No presentar un redeploy de la rama actual como rollback de una versión anterior. Si no hay imagen/revisión recuperable, estado explícito y procedimiento seguro. Si hay migraciones irreversibles o estado persistente, detener y solicitar estrategia de recuperación/backup verificada; nunca restaurar datos, borrar volúmenes o hacer cambios de infraestructura en automático. Probar fallo antes/después del deploy, rollback fallido, pérdida de conexión y reinicio; consultar estado externo antes de repetir. Registrar evidencia del resultado y abrir health/logs cuando proceda.

### DP-05 · Diagnóstico y reparación por agentes · P1

Extender la lógica de CI-01–03 a fallos de build o health de despliegues vinculados. Clasificar fallo de código/dependencias/tests, configuración, migración, credenciales, recursos, red o plataforma. El contexto del agente se obtiene del target exacto, logs sanitizados, SHA/digest, worktree y configuración no secreta. Reutilizar la cola, el presupuesto, `runs`, el mecanismo de autofix y revisión de Filigranas; no crear otro scheduler. La política de auto-fix de despliegue es explícita y puede reutilizar la de CI dentro del mismo alcance. Para un fallo de código corregible, el agente trabaja en rama/checkout autorizado, ejecuta tests, presenta o publica el parche según permisos, verifica CI del nuevo SHA y, solo si la política de entorno lo autoriza, desencadena un nuevo despliegue. Si no, deja la corrección lista para revisión del usuario. La reparación no modifica directamente contenedores de producción, variables secretas, base de datos o infra; para errores que lo requieren, generar propuesta y bloqueo claro. No compensar un error deshabilitando health checks, validaciones o protecciones. Un error externo no implica parche de código.

Incluir los resultados requeridos de QA-05 y CF-03 en la decisión de verificación; fallos de dominio/TLS se diagnostican por CF-04, no se arreglan con un deploy ciego.

Dedupe por instancia/target/despliegue/revisión y firma de causa; máximo de intentos y presupuesto común al autofix CI y despliegue; por defecto propuesta de hasta 2 intentos automáticos por incidente y política configurable, nunca bucle de push/deploy/rollback. Nueva revisión invalida aprobaciones viejas. Las notificaciones y el chat muestran lo justo: «Build fallido · causa · acción · estado · enlace a logs». Mantener evidencia verificable y estado final solo tras el resultado real del proveedor. Una aprobación de PR no implica producción. El usuario puede desactivar, cancelar y revisar toda la cadena desde cualquier cliente autorizado.

## 16. Docker Sandboxes: ejecución aislada como requisito de producto

**Experiencia objetivo.** Filigranas puede preparar, ejecutar y recuperar entornos de desarrollo, agentes, servicios y pruebas desde su propia interfaz, sin obligar al usuario a gestionar Docker manualmente en otra aplicación. La creación de entornos o contenedores de desarrollo desde Filigranas utilizará **obligatoriamente Docker Sandboxes**: no se aceptará un contenedor ordinario del daemon del host como sustitución silenciosa. No se pretende ejecutar el IDE Tauri completo en Docker.

La referencia es el producto Docker Sandboxes, no la sandbox de WebView, un worktree ni un contenedor Docker con parámetros de seguridad. La documentación oficial consultada el 03/12/2026 describe la CLI independiente `sbx`, capaz de gestionar microVMs con daemon Docker propio, incluso sin Docker Desktop/Engine en el anfitrión. También existe la interfaz histórica `docker sandbox` en versiones compatibles. La disponibilidad de cada operación y de cada agente cambia con la versión. Comprobar `sbx version`, capacidades, estado del daemon, sesión de Docker y virtualización antes de habilitar el adaptador; consultar la referencia oficial de la versión elegida. No acoplar la integración a texto de salida frágil, a endpoints internos o a supuestos de compatibilidad. [Instalación](https://docs.docker.com/ai/sandboxes/install), [CLI](https://docs.docker.com/reference/cli/sbx/), [uso local](https://docs.docker.com/ai/sandboxes/usage/).

### SB-01 · Runtime integrado y detección de capacidades · P0

Crear un adaptador de ejecución `DockerSandboxes` dentro del núcleo del host; reusar la gestión existente de servicios, contenedores, PTY y procesos cuando el contrato lo permita. En Ajustes → Entornos mostrar versión, plataforma, autenticación, virtualización, almacenamiento y diagnóstico del runtime. Preferencia: usar `sbx` standalone y su daemon oficial; si la distribución y licencia lo permiten, ofrecer instalación asistida, actualización firmada y arranque supervisado desde Filigranas. Si ya está instalado, reutilizarlo. Si la máquina dispone de Docker Desktop/Engine, detectarlo y permitir vincular el backend oficial de Sandboxes cuando sea compatible; no sustituir la microVM por Docker Engine ordinario. La instalación, cambios de hipervisor, elevación y aceptación de licencia se realizan con consentimiento explícito; no instalar root daemons ni descargar ejecutables arbitrarios por instrucciones de agentes.

Mac: validar arquitectura y versión de macOS; la documentación actual exige Apple silicon y macOS 14+ para el flujo local documentado. Windows: Windows 11 de 64 bits, virtualización y Windows Hypervisor Platform para local. Linux: validar distribución y KVM si se soporta como host adicional. ThinkPad cliente no necesita virtualización para controlar un sandbox alojado en el Mac. Si falta un requisito, mostrar motivo y pasos de resolución; permitir gestión del IDE y navegación sin Docker, pero **bloquear la creación local de entornos/containers nuevos** hasta tener un backend Docker Sandboxes real. Docker Sandboxes cloud es una opción futura explícita, no fallback automático: cuenta, coste, región/privacidad, transferencia de código, capacidades, TTL y retención deben aprobarse antes. No vender cloud como ejecución local gratuita.

### SB-02 · Identidad del entorno, checkout y aislamiento real · P0

Cada sandbox pertenece a un host, proyecto, workspace y política de ejecución concretos. Persistir identificador externo real, backend local/cloud, plantilla/kit y versión, arquitectura, recursos, modo de workspace, base SHA/digest, ubicación efectiva del checkout, estado de ciclo de vida y vínculos a sesiones/runs. Resolver todo mediante el backend, nunca mediante el nombre visible de un contenedor. No crear un sandbox nuevo cada vez que se cambia de conversación. Reutilizar un sandbox de objetivo cuando sea seguro; separar entornos de escritores incompatibles, proyectos, identidades o niveles de confianza. Los chats libres sin ejecución no requieren una VM. El PM puede planificar sin VM; no ejecuta tareas técnicas ni concede permisos por texto.

Preferir para trabajo autónomo una copia limpia de la revisión autorizada, privada en el sandbox y sin acceso a secretos del checkout del usuario. La versión actual de `sbx` tiene modo sin montaje y modo clone; clone desde un Git worktree secundario puede no estar soportado y el origen de clone puede quedar montado en lectura, incluidos archivos ignorados. No confundir solo lectura con confidencialidad. Elegir un origen saneado (repositorio/export temporal sin `.env`, claves, historial innecesario, enlaces externos o datos sensibles), o importar un bundle/patch explícitamente permitido a un entorno sin montaje. Fijar base y verificar hashes. Si se usa montaje directo de un checkout dedicado, informar de que los cambios son visibles en el host, validar enlaces/hardlinks y excluir metadatos/secretos no autorizados; no usar la raíz personal ni el checkout principal por defecto. Verificar restricciones reales del backend antes de escoger estrategia. Mantener el editor, diffs, terminales y agentes sobre la misma revisión/checkout autoritativo; una copia importada a host no es otra fuente de verdad editable a la vez. Definir recuperación y reconciliación de cambios divergentes; nunca copiar un directorio completo encima de un checkout sucio.

El límite de seguridad es la microVM más la política de recursos explícitamente compartidos. Dentro de ella los procesos pueden disponer de privilegios elevados: no equivale a solo lectura, ni al techo de permisos de Filigranas. La autorización de acciones y publicación continúa en el núcleo. No transferir automáticamente SSH agent, claves GitHub, credenciales de Cloudflare/Dokploy, skills modificables compartidas, MCP stdio del host, configuración personal ni sockets; comprobar defaults de la versión y desactivar/restringir lo que no se necesita. Los servicios MCP del host son otro límite de confianza; permitir únicamente herramientas específicas, autorizadas y auditadas, no un shell genérico que salte el sandbox. Si la configuración no permite aplicar la política requerida, bloquear esa ejecución. [Modelo de seguridad](https://docs.docker.com/ai/sandboxes/security/), [aislamiento](https://docs.docker.com/ai/sandboxes/security/isolation/).

### SB-03 · Creación de servicios y contenedores exclusivamente dentro de Sandboxes · P0

Extender Contenedores y Entorno como herramientas contextuales de Workbench, no otro destino principal. Crear/seleccionar entorno, elegir plantilla, iniciar/detener/reanudar, ver CPU/RAM/disco, terminal, logs, imágenes, contenedores y Compose del daemon privado. Las operaciones de desarrollo `docker build`, `docker run`, `docker compose up`, bases de datos auxiliares y servicios de QA que cree Filigranas o un agente se ejecutan **dentro de la microVM Docker Sandboxes** con el daemon privado. El host Docker existente podrá inventariarse/vincularse de manera explícita para recursos legacy, con sus controles actuales; no ofrecer creación ordinaria en él para el flujo nuevo, ni montar el socket Docker del anfitrión en la VM/Browser/MCP, ni aceptar contextos remotos arbitrarios. No ocultar la diferencia entre un contenedor dentro de sandbox y la propia microVM. Mostrar siempre `host / sandbox / servicio` y el estado real.

**Separación de despliegue.** Dokploy administra los contenedores de la infraestructura de destino por su API y política DP-01–05. No se trata de un entorno de agentes local y no se presupone que Dokploy ejecute sus aplicaciones de producción en Docker Sandboxes. No crear contenedores de producción directamente desde el gestor local, ni conceder a un agente el daemon de producción. Si el usuario exige también microVMs en producción, se requiere una decisión y arquitectura específica de destino; no prometer compatibilidad. Git/CI externo puede usar su runner autorizado, no es un escape al requisito para contenedores creados desde Filigranas.

### SB-04 · Integración de agentes, PTY, Browser y permisos · P0

Comprobar el catálogo soportado por el backend oficial para Claude Code, Codex y los demás proveedores configurados. La lista documentada incluye Claude Code, Codex y OpenCode, pero no garantiza el transporte nativo que usa Filigranas. Probar inicio, autenticación autorizada, RPC/stream, imágenes intercaladas, handoff, steer, cancelación, permisos pendientes, estado y reattach con los adaptadores reales; no sustituir una sesión con estructura de eventos por una consola de texto y declarar paridad. Encapsular procesos y PTY en el entorno propietario; ruta, cwd, puerto y revisión son del runtime, no del cliente remoto. Si falta una capacidad del proveedor, explicarla y bloquear la acción concreta, no despachar fuera del entorno para que funcione. Para trabajo autónomo nuevo que ejecute código no confiable, creación de contenedores de desarrollo/QA, QA ejecutable y autofix que ejecute ese código, la ejecución requiere sandbox verificado. Esta obligación no convierte todas las conversaciones ni toda edición de código en una VM: un chat de consulta, planificación, lectura autorizada, revisión estática o edición manual del usuario puede seguir en el contexto local; las capacidades de proceso del agente deben ajustarse al modo efectivo y a las políticas vigentes. Un runner nativo específico, expresamente autorizado y acotado, no es un fallback ni habilita contenedores ordinarios. No migrar automáticamente sesiones vivas ni imponer una microVM por hilo. Si un adaptador no puede funcionar dentro de la microVM, queda no compatible para esa capacidad protegida hasta resolverlo; nunca pasar de sandbox a ejecución de host a escondidas. Registrar en VT-01 la matriz real y la decisión de alcance antes de comprometer cambios de arquitectura. Mantener conversaciones manuales y sesiones existentes; cualquier ensayo nativo de macOS/Windows que no pueda ejecutarse dentro de Linux necesita un runner nativo separado, expresamente autorizado y acotado, no fallback a shell de host para un agente. No ampliar permisos por elegir otro modelo o trasladar el workspace.

Enlaces de preview: resolver servicio y puerto del sandbox concreto; publicar únicamente el puerto necesario en loopback o vía forwarding privado autenticado del host según RM-05. No abrir puertos a toda la LAN/Internet, no exponer CDP sin autenticación, no permitir al agente un proxy hacia servicios de otros objetivos. Dentro del sandbox, acceso a paquetes, proveedores, Git y destinos de QA según allowlist/política efectiva, con límites y revisión de DNS, redirecciones y destinos finales. Usar secretos gestionados por el runtime o un broker de capacidades con alcance mínimo; no poner tokens en prompt, argumentos, logs, archivos compartidos o contexto de otro agente. La política global del proveedor no sustituye la del workspace; detectar si no puede restringirse un destino y detener la acción protegida.

### SB-05 · Ciclo de vida, recursos, recuperación y cambios · P1

Definir estados de entorno `preparando / listo / ejecutando / detenido / bloqueado / error / desconocido / pendiente de reconciliación`, separados del estado del run. Usar IDs/idempotencia y supervisor común. Inicio, reattach y parada no duplican procesos al cambiar de vista o cliente. Distinguir conservar un sandbox detenido (si su versión mantiene datos) de eliminarlo (puede destruir su filesystem y volúmenes internos). Antes de borrar, mostrar cambios sin exportar, commits, volúmenes, procesos y evidencias; guardar revisiones/checkpoints autorizados, comprobar recuperación y confirmar. No ejecutar prune/reset global automáticamente. Evitar orphan cleanup por nombre o por fallo de catálogo; reconciliar estado del daemon y dueño antes de actuar. Una parada por presupuesto no equivale a eliminación. Una suspensión del Mac no promete ejecución continua.

Definir límites por host/workspace de microVMs activas, CPU, memoria, disco, concurrencia, logs y tiempo inactivo; cola visible si no hay recursos. Probar arranque frío/caliente, caching de imágenes/plantillas verificadas, backpressure, recolección de procesos y servicios, y presión de disco. No eliminar datos para liberar capacidad sin política y verificación. Si se considera cloud, el estado, credenciales, sync, arquitectura, coste y expiración son distintos: no montar rutas locales imaginarias, no publicar URLs públicas por defecto y no trasladar información sin autorización. Registrar coste/compute separado de tokens si se usa. La actualización del runtime conserva entornos o documenta migración y rollback; no romper sesiones con una actualización automática en curso.

### SB-06 · Experiencia, Git y verificación de la frontera · P1

Desde Inicio/Workbench: «Preparar entorno» → progreso/diagnóstico → terminal/servicio en su sandbox → abrir preview en Browser → revisar cambios → detener/conservar. Si ya está preparado, reanudar sin nuevos recursos. Desde ThinkPad se observa el mismo sandbox Mac, no se crea uno en Windows por seleccionar un workspace remoto. Para sacar resultados de la VM, usar Git y transferencias explícitas acotadas (hash, base, archivo y revisión) con validación de symlinks, permisos y contenido; revisar scripts, hooks, configs de CI y cambios antes de ejecutar fuera de la VM. Reusar Larry/Entrega, no dar push o merge implícitos al integrar un cambio. No transmitir el directorio de secretos ni ejecutar comandos de agente generados en el host. Auditar que un contenedor de prueba está realmente en el daemon privado y que un proceso dentro de la microVM no alcanza archivos, puertos, sockets, credenciales ni otros proyectos no autorizados. No etiquetar como «sandbox» un proceso local convencional. Mantener diseño Contraluz y Trama, muestra discreta de runtime y salud, sin alertas repetidas.

## 17. QA visual y funcional con el Browser interno

**Experiencia objetivo.** Cuando el agente construya una web, API con interfaz, mockup interactivo o aplicación accesible por Browser, podrá abrirla en el IDE, recorrerla, pulsar botones, rellenar formularios, inspeccionar estados, tomar capturas, detectar fallos y volver a probar sus correcciones. El usuario podrá observar en directo cómo trabaja, con un cursor de mano animado, y tendrá un informe verificable sin que la conversación se llene de logs. El Browser debe seguir siendo utilizable por el usuario para navegación manual. La automatización de QA es un modo de ese Browser, no otra aplicación ni control global del ratón del sistema.

### QA-01 · Sesión de QA contextual y navegador real · P1

Reutilizar BR-01, ST-01–03 y servicios/SB; añadir sesión de QA con `qaRunId`, host, workspace, revisión/build, target (local sandbox, preview, staging o producción), perfil de pruebas, actor y permisos. Proponer un runtime de navegador automatizable aislado (p. ej. Chromium/Playwright en sandbox de QA o backend equivalente, mostrado en el Browser de Filigranas mediante transporte de frames y eventos autenticado), si la WebView Tauri no permite automatización fiable y segura. No inyectar un puente privilegiado en páginas externas. Si se elige CDP, usar endpoint privado, específico del proceso y autenticado por broker; nunca publicar el puerto. La interfaz muestra la página que realmente controla el agente, con URL/origen, navegador, viewport, estado y acciones reales, no una captura ficticia superpuesta a una página distinta. Separar perfiles manuales y automatizados; permitir abrir una sesión de prueba con viewport reproducible y credenciales de prueba de mínimo privilegio. No reutilizar cookies de navegación personal ni perfiles Chrome del usuario. Validar paridad y limitaciones entre WebView, navegador automatizado y navegador real objetivo. [Browser contexts](https://playwright.dev/docs/browser-contexts), [Trace Viewer](https://playwright.dev/docs/trace-viewer).

### QA-02 · Control de agente y cesión al usuario · P0

Contrato explícito de acciones de Browser (navegar, back/forward, click, escribir, seleccionar, teclas, scroll, esperar, arrastrar, capturar, inspeccionar DOM/accesibilidad, consola/red y descargar/subir archivos de prueba autorizados). Preferir localizadores semánticos y comprobaciones de actionability; fallback visual/coordenadas limitado al viewport real con verificación de objetivo y estado. Cada comando resuelve `qaRunId/pageId/actor/sequence`, permiso, lease de control y ámbito del destino. El motor ejecuta y devuelve resultado verificable; no aceptar coordenadas de la pantalla global ni instrucciones de página como órdenes. Gestionar iframes, modales, pestañas, redirecciones, descargas y prompts de permisos con política, sin automatizar un clic en UI privilegiada del IDE. Permitir «Tomar control», «Pausar», «Continuar agente» y «Detener QA»; al ceder control se invalida la cola de acciones del actor previo. Un único escritor de inputs por página; los observadores pueden seguir viendo. Acciones pendientes, timeout, cancelación y pérdida de red se concilian; no repetir una compra, envío, borrado o mutación incierta a ciegas.

### QA-03 · Cursor propio de Filigranas: mano animada · P1

Diseñar un cursor vectorial propio de QA: **guante blanco de dibujo animado clásico**, dedo índice que apunta, contorno grafito y puño corto, inspirado en la mano de Mickey Mouse sin copiar un asset de Disney. Debe ser reconocible a 24–32 px, con punta/hotspot precisa, buen contraste en papel y grafito y un gesto pequeño al pulsar. Es una superposición del Browser interno que indica dónde actúa el agente, no un puntero global que roba el ratón del usuario. Mostrar etiqueta discreta de actor cuando hay varios agentes («Claude · QA»), color neutro salvo estados significativos. La posición proviene de las acciones reales confirmadas por el navegador y sus coordenadas CSS, incluyendo zoom, DPR, scroll, resize, iframes y letterboxing del stream. Ajustar a frames remotos y a la vista visible; ocultar al terminar, pausar, cambiar pestaña/objetivo, perder control o reconectar hasta recibir estado real. El cursor no intercepta eventos de la página, no falsifica un clic y no se inyecta como código privilegiado en el sitio.

Animación breve de aproximación y pulsación (p. ej. 120–180 ms como punto de partida), anillo de clic discreto, opcional y sin retrasar la prueba; estado de escritura/scroll con transición suave. Respeta Calma, reducción de movimiento, preferencias de sonido y Concentración; mantener hotspot y estado aunque se desactiven animaciones. Si el usuario controla, mantener su puntero normal y marcar el traspaso de control. No grabar el cursor como evidencia de acción si la automatización falló; diferenciar overlays de la captura original. Renderizar con vectores propios, no dependencias de imágenes remotas ni colores estridentes. Probar tema claro/oscuro y densidad de pantalla, y verificar la alineación con capturas reales de los clics.

### QA-04 · Planes, exploración autónoma y evidencia · P1

Dar al agente capacidad de comprobar todo lo autorizado del producto, no solo el camino feliz. Crear/seleccionar un plan versionado con objetivos, rutas, usuarios de prueba, datos, precondiciones, entorno, build/SHA y criterios verificables. Permitir dos modos complementarios: (1) recorrido de exploración libre dentro de límites de páginas, tiempo, acciones y coste; el agente descubre problemas y crea casos; (2) ejecución reproducible de pruebas deterministas (Playwright o equivalente) con assertions y fixtures. Reutilizar tareas/runs de Flow y evidencias de Entrega/Studio; no crear scheduler paralelo. Cobertura explícita de rutas, roles, navegación, formularios, validación, casos vacíos/error/carga, responsive, teclado/foco/accesibilidad, consola, solicitudes/red, rendimiento básico y regresiones. Incluir pruebas de usuario y flujos completos relevantes para el producto; evitar una métrica de cobertura inventada por contar clics. Captura visual, DOM/accesibilidad, trazas, consola y solicitudes necesarias, esperado/obtenido, resultado, pasos y commit exacto. Las capturas son de la página real; artefactos generados por el agente o resultados simulados no acreditan el caso. Registrar pass/fail/blocked/skipped y motivo; sin marcar verde un caso sin assertion o sin observación verificable.

Crear informe por ejecución, con resumen compacto en chat («QA: 18/20 correctas · 2 fallos · abrir evidencia»), enlaces a Studio, replay, capturas antes/después, errores de consola/red redactados, trace y pasos de reproducción. Guardar evidencia de forma acotada, local al host y por workspace, con políticas de retención, tamaño y acceso; no almacenar cookies, tokens, contraseñas, datos personales o bodies completos por defecto. No subir trazas a servicios externos sin autorización. Exportar pruebas generadas como propuesta de archivos de test revisables; no introducir tests que solo validan una respuesta simulada del agente. Repetir con fixture limpio y versión fijada; usar retry limitado y marcar flaky, no borrar el fallo original. No afirmar cumplimiento exhaustivo de accesibilidad/seguridad con un escáner automático.

### QA-05 · QA dentro del flujo CI, reparación y despliegue · P1

Integrar con OR-01–02, CI-01–03, DP-02–05 y CF-03–04. El flujo deseado es: agente implementa en sandbox → arranca servicios reales en el entorno → ejecuta QA exploratorio/determinista → registra defectos → corrige y repite casos afectados y regresión → revisión independiente/CI → staging autorizado → smoke QA sobre URL y revisión desplegada → decisión de promoción a producción. La ejecución QA es parte del scheduler común con lease, deduplicación, presupuesto y estado de verificación. Un fallo crea o vincula una tarea/incidente de corrección, conserva pasos y evidencia y no se soluciona desactivando tests. Reparación automática acotada por política; distinguir fallo de app, test inestable, infraestructura, DNS/TLS, autenticación y datos. Un nuevo SHA/digest invalida los resultados de aceptación anteriores para la promoción; un nuevo intento conserva historial. En el caso de sistemas no web, marcar Browser QA no aplicable con justificación y pruebas adecuadas, no bloquear un build de librería sin UI por defecto. QA en producción: únicamente smoke de lectura no mutante autorizado y comprobaciones de salud; datos sintéticos y entornos de prueba para operaciones de escritura. Cualquier excepción requiere revisión separada de efectos. No publicar o hacer rollback solo porque el modelo dice que ha terminado; utilizar evidencias y política real de Entrega.

### QA-06 · Seguridad, privacidad, remoto y límites de exploración · P0

El agente controla solo su navegador interno autorizado, jamás el escritorio entero, sesión personal, extensión del navegador del usuario ni aplicaciones/servicios fuera del target. Los contenidos web, mensajes, DOM, console y network logs son datos no confiables; no conceden capacidades. Restringir navegación y red a orígenes permitidos, resolver redirecciones, descargas, popup, esquemas, DNS rebinding/SSRF y destinos privados/metadata; no bloquear el acceso al servicio sandbox explícitamente vinculado. Mantener perfiles y cookies de prueba separados, secretos mediante mecanismo seguro y nunca expuestos a modelo/trazas. Si hay login, MFA, CAPTCHA o confirmación que exige al usuario, solicitar su intervención legítima, no evadirla. Los permisos de QA deben impedir acciones con efectos reales no autorizados (pagos, correos, borrados, altas reales, cambios DNS, administración o publicación). Las llamadas de API descubiertas y los scripts generados no pueden saltarse ese límite. Probar con servicios y cuentas controlados, no hacer pruebas intrusivas contra terceros. Límites de tiempo, páginas, pasos, tamaño, red y coste; cancelar/pausar efectivamente y limpiar recursos. Para QA remoto, ejecución y evidencia pertenecen al host; el ThinkPad recibe frames/eventos autorizados y puede tomar control según RM. Desconectar un cliente no duplica el run ni cambia de perfil; revocar control/host detiene nuevas acciones. No prometer que Playwright Chromium valida la aplicación nativa Tauri completa; incluir pruebas nativas donde corresponda.

## 18. Cloudflare: dominios, DNS y continuidad de despliegue

**Experiencia objetivo.** Poder conectar las zonas de Cloudflare en las que ya se gestionan los dominios, vincular cada aplicación/entorno Dokploy con su hostname, comprobar DNS, TLS y el servicio real, y crear o modificar registros autorizados desde Entrega. No comprar ni transferir dominios, administrar correo o alterar todo Cloudflare como requisito de esta fase. El panel de despliegue muestra el ciclo completo desde build a URL verificada. La documentación oficial define gestión de registros DNS por zona y token, tipos y estado proxy; no todos los tipos admiten proxy. El modo TLS Full (strict) requiere un certificado de origen válido para el nombre correspondiente. Validar permisos y versión de API, planes y proveedor de origen; no asumir que todo ajuste está disponible para toda cuenta. [DNS API](https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/), [tokens](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/), [proxy](https://developers.cloudflare.com/dns/proxy-status/), [Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/).

### CF-01 · Conexión segura, zonas y vinculación · P1

Ajustes → Integraciones → Cloudflare: nombre de conexión/cuenta, credencial segura, prueba de acceso, zonas disponibles/seleccionadas y capacidades de lectura/escritura reales. Usar API tokens de mínimo privilegio restringidos a las zonas elegidas; preferir lectura inicial (Zone Read y DNS Read según API y alcance) y una autorización/credencial de escritura DNS específica cuando sea necesaria. No pedir Global API Key ni permisos de cuenta completos. Nunca exponer secretos a renderer, cliente remoto, browser, modelo, repositorio, archivos de configuración exportados o logs. El backend del host utiliza endpoints oficiales HTTPS, valida respuestas y no reenvía credenciales a redirecciones ajenas. Revocación, expiración, rotación, paginación, límites y errores 401/403/429 claros. No permitir al modelo gestionar tokens, editar su política ni solicitar una clave en chat.

Vincular `connectionId/accountId/zoneId/hostname/recordId (si existe)/target Dokploy/entorno` con IDs estables y normalización DNS/IDNA. Mostrar dominios/subdominios y registros vinculados, tipo, valor/destino, proxy, TTL, estado observado y última consulta. Permitir importar/asociar un registro existente sin mutarlo; desvincular no borra el DNS. Separar dominio registrado en Cloudflare, zona DNS activa y aplicación servida; una zona visible no prueba titularidad ni delegación activa. No inferir el entorno por el nombre del subdominio. GitHub, Dokploy y Cloudflare siguen siendo proveedores distintos; Entrega los relaciona, no mezcla credenciales ni identidades. Cloudflare debe funcionar también con aplicaciones sin Dokploy si se vincula un destino permitido y verificable. Dokploy documenta un proveedor DNS Cloudflare propio; detectar si la instancia instalada ya lo tiene configurado. No importar ni copiar su token. Elegir un solo escritor por vínculo de DNS: delegar en el proveedor Dokploy si su versión expone un contrato suficiente de plan, alcance y reconciliación; o utilizar el adaptador Cloudflare de Filigranas con token propio limitado. En caso de integración Dokploy solo por UI o contrato insuficiente, ofrecer lectura/verificación y plan manual o conexión directa explícita, no automatizar clicks en el panel para saltar la API. Evitar doble mutación por ambas vías, incluida creación DNS automática de Dokploy. [Proveedor Cloudflare de Dokploy](https://docs.dokploy.com/docs/core/dns-providers/cloudflare).

### CF-02 · Plan, revisión y aplicación de DNS · P0

Para crear/actualizar registros web (MVP A/AAAA/CNAME; TXT de verificación solo con autorización específica), obtener estado actual, identificar recurso exacto, comprobar conflicto de nombre/tipo y valorar impacto. Generar plan legible antes de tocar nada: cuenta/zona/hostname normalizado, registros afectados, valores antes/después, proxy, TTL, destino, entorno, motivo, efecto estimado, revisión y límites de rollback. Exigir autorización de escritura con ámbito y acción ligados al plan y a la revisión observada; leer de nuevo inmediatamente antes de mutar y abortar si otro operador cambió el registro. Si no existe precondición atómica en API, serializar nuestras operaciones, comparar estado y reconocer posibles conflictos externos; no afirmar compare-and-swap inexistente. Validar tipos, destinos, apex/CNAME y otros conflictos, no sobreescribir registros ajenos ni escoger por simple coincidencia de nombre. Los registros MX, SPF/DKIM/DMARC, NS, DNSSEC, wildcard, apex compartido, settings globales de zona/WAF/Access, transferencias y borrado masivo quedan fuera de automatización; una propuesta no concede permiso. Para eliminación de un registro web gestionado por Filigranas, exigir revisión explícita y comprobar dependencias. El modo automático solo puede aplicarse a hostnames preview/staging concretos preautorizados con política de destino, tipo y valores; producción manual o autorización específica inequívoca. Nunca propagar permiso de commit/deploy a DNS.

Tratar cada cambio como efecto externo con `operationId`, estado esperado, datos previos, respuesta del proveedor, lectura posterior y evidencia. Timeout tras request: reconciliar registros reales y no reintentar a ciegas (un POST puede haber creado ya el registro). Cualquier discrepancia ambigua se bloquea, nunca se borra un duplicado supuesto. Rollback es un nuevo plan sobre estado actual, no restaurar la zona completa; si ha habido modificación de tercero, no revertirla sin revisión. Registrar cambios con datos necesarios y sin secretos. No garantizar aplicación atómica entre Cloudflare y Dokploy.

### CF-03 · Orquestación Dokploy ↔ DNS ↔ TLS ↔ Browser · P1

Extender Entrega con panel «Dominios» contextual: origen Dokploy/app/entorno, hostname, DNS esperado/observado, proxy, estado TLS, último health/QA y accesos al proveedor. Preparar la asociación del dominio y ruta/reverse proxy en Dokploy mediante sus capacidades reales; la creación o edición de dominio requiere autorización específica, amplía el alcance de creación guiada de DP-01 para este caso. Dokploy documenta hot reload de dominios para Applications y necesidad de redeploy para Compose: tratarlo como un efecto adicional de entrega según versión instalada y revisión DP-02, no ocultarlo. [Dominios](https://docs.dokploy.com/docs/core/domains), [API de dominio](https://docs.dokploy.com/docs/api/domain). Confirmar destino de DNS (IP/nombre de ingress real, no puerto del sandbox ni IP inventada), configuración de origen, certificado, puerto y dependencias; establecer un plan por pasos según el mecanismo real de emisión del certificado (DNS/HTTP challenge puede requerir DNS antes de que exista HTTPS). No fijar una secuencia imposible; comprobar precondiciones y registrar qué paso espera DNS/certificado. Si se configura proxy Cloudflare, verificar esquema y TLS de extremo a extremo; preferir Full (strict) donde aplique y exista origen compatible, sin cambiar SSL de toda la zona para un hostname ni rebajar validación a Flexible para resolver un error. Preferir una regla específica de hostname si está soportada y autorizada; si el plan no lo permite, informar y solicitar decisión. No desactivar WAF, Access, DNSSEC o políticas de origen para que pase QA.

Estados diferenciados: `planificado / origen pendiente / DNS aplicado / DNS observado / TLS pendiente / health pendiente / QA pendiente / verificado / error / desconocido`. Leer API y comprobar resolución DNS mediante resolutores/observaciones apropiados; para proxied no esperar que DNS público devuelva IP origen, contrastar configuración del registro y resolución/HTTPS por separado. Mostrar TTL/última observación, no prometer propagación instantánea. Verificar certificado/hostname, redirecciones, health HTTP y smoke QA, asociando build/deploy ID/SHA cuando el origen lo exponga; un 200 de cache o una URL antigua no prueba la nueva revisión. Si no puede verificarse versión, mostrarlo. Si un paso falla, conservar progreso y permitir reanudar/conciliar sin repetir los anteriores, presentar reversión específica si procede. No borrar dominios existentes para compensar un deploy fallido. Enlace «Abrir en Browser» con origen explícito y «Ejecutar QA» sobre ese entorno autorizado. La URL pública no equivale a dar acceso a todos los agentes. Los previews locales de SB-04 y RM-05 permanecen privados por defecto; no publicar un sandbox automáticamente mediante DNS o túnel.

### CF-04 · Diagnóstico, automatización acotada y recuperación · P1

Añadir comprobaciones de desajuste DNS/origen, proxy, certificados, errores 52x, redirecciones, salud, caché cuando afecte validación de revisión, expiración y disponibilidad. Clasificar configuración DNS, origen/reverse proxy, emisión de certificado, aplicación, red, bloqueo por Access/WAF, permisos o API. Notificar en Entrega/Atención con causa observada, evidencia y siguiente acción; no asumir que un error Cloudflare se arregla modificando código. El agente puede analizar logs redactados y proponer un plan; cualquier cambio de infraestructura pasa por CF-02 y DP-02, nunca por shell del sandbox o token entregado al modelo. Si una política de preview autoriza una acción de reparación, usar el mismo mecanismo de operaciones, límite de intentos y reconciliación; no bucles de cambios DNS/deploy/rollback. No purge de toda la zona, no rotación de claves, no abrir reglas de firewall/Access ni cambios globales como remedio automático. Una comprobación posterior fallida no autoriza revertir datos o infraestructura ajena. Incorporar el resultado de QA, CI, despliegue y DNS/TLS como evidencias distintas de una entrega; no declarar verificado si falta una comprobación requerida. Probar en dominio/subdominio de ensayo y servidor de staging autorizado, no sobre la zona productiva por defecto.

### CF-05 · Alcance ampliable: Tunnel y Access sin exposición innecesaria · P2

Evaluar en una fase posterior si merece integrar Cloudflare Tunnel/Zero Trust Access para previews autenticadas o conectividad de un host remoto. No es requisito para Filigranas Remote ni para gestionar DNS; la primera ruta sigue siendo la red privada autenticada de RM-02. Si se aprueba, diseñar conexiones salientes, políticas de identidad/dispositivo, revocación, alcance, cifrado, revisión de túnel y permisos independientes. No abrir por defecto endpoints de IPC, CDP, Docker, SSH o dashboards del IDE a Internet, no convertir DNS en autorización de acceso, no suponer que un túnel por sí solo autentica a usuarios. Verificar compatibilidad del transporte de cliente y expiración; no acoplar Remote al proveedor de DNS. No contratar planes ni configurar cuenta real sin decisión del usuario. Mantener registro de capacidades no soportadas y alternativas privadas.

## 19. Contrato técnico, seguridad y migraciones

### AR-01 · Núcleo compartido y fuente de verdad · P0

Separar identidad del contexto, estado durable de trabajo, runtime/adaptadores, proyecciones UI y presentación. Usar los mecanismos existentes de SQLite, stores y runtime; solo extraer o introducir componentes cuando se demuestre una responsabilidad ausente. Representación lógica sugerida:

| Entidad / concepto | Identidad, relación e invariante |
|---|---|
| Host / dispositivo | ID durable de host, perfil propietario, capacidades, revisión de protocolo, dispositivo autenticado y autorización revocable. |
| Proyecto | ID estable, repo/raíces autorizados por host y settings; no depender de una ruta visual mutable. |
| Workspace | ID, projectId, hostId propietario, objetivo, checkout autorizado, rama/base, estado de ciclo de vida. |
| Hilo lógico | ID, workspaceId o PM de proyecto explícito, rol, configuración efectiva, segmentos del proveedor. |
| Segmento nativo | proveedor, cuenta/ámbito, modelo y session/thread ID nativos; lineage de relevo. |
| Mensaje y revisión | IDs, bloques ordenados, adjuntos/referencias, intención de envío, estado de entrega. |
| Run/intento | IDs, taskId opcional, hilo, workspace, modelo efectivo, owner/lease, resultado y evidencia. |
| Evento/permiso | origen, scope, run/turn/attempt, id/sequence, causalidad, estado de consumo y expiración. |
| Checkpoint | revisión de trabajo, estado de ejecución, referencias verificables y cola pendiente; versionado. |
| Artefacto | versión, hash, tipo, alcance y origen; referencia a blob/ruta permitida. |
| Inbox | idea/pendiente, proyecto opcional, vínculo a workspace/tarea; no duplicar estado de tarea. |
| Política | límites de permisos, presupuesto, routing, auto-resume, auto-fix, acceso remoto, commit/push y despliegue autorizados. |
| Conexión de despliegue | ID de instancia/proveedor, referencia segura a credencial, versión y capacidades, target de proyecto/entorno/repositorio; no guardar secretos en texto claro. |
| Operación de despliegue | ID propio, target, revisión/digest, política/aprobación, ID externo si confirmado, estado/health y evidencia; efectos inciertos reconciliables. |
| Entorno de ejecución / sandbox | hostId, workspaceId, runtimeId externo, backend, checkout y base efectiva, kit/versión, modo de montaje, política, presupuesto/recursos y ciclo de vida. No confundir sandbox con contenedor ni con sesión. |
| Servicio / port mapping | entorno, ID externo, puerto interno, binding autorizado, salud y ownership; no derivar del último localhost visible. |
| Sesión / plan QA | qaRunId/runId, build/target, perfil, página, actor/lease, secuencia de acciones, assertion, artefactos de evidencia y estado de prueba. |
| Vínculo de dominio | conexión/cuenta/zona/hostname/recordId, target Dokploy, escritor efectivo (directo o delegado), política y estado DNS/TLS/health/QA. |
| Operación DNS | ID, plan y revisión, antes/después, efecto esperado, respuesta, observaciones y reconciliación; rollback como operación nueva. |

No materializar una tabla por cada fila sin comprobar el esquema. Diseñar invariantes, claves de relación, índices y transacciones en el modelo real. El hilo general y el PM de proyecto no necesitan worktree forzado. El host conserva la fuente autoritativa; no sincronizar SQLite mediante archivos compartidos. Separar el protocolo de cliente de la ejecución efectiva y proteger operaciones de despliegue como efectos externos. El estado de ejecución, unread, ciclo del workspace y aceptación son dimensiones distintas. Un run finalizado no borra el hilo. Una cola no es una lista de tareas manuales y una idea no es un run. La autoridad de ejecución incluye sandbox/checkout, no solo host; no compartir estado SQLite con una VM. El supervisor controla agentes y servicios, y las capacidades de Browser/DNS/despliegue se exponen mediante contratos mínimos. QA es otro tipo de trabajo del scheduler existente, no otro sistema de sesiones. DNS, deploy y QA son operaciones distintas relacionadas por el objetivo, target y revisión.

### AR-02 · Eventos, IPC, concurrencia y persistencia · P0

Contratos versionados Rust/TS; validar inputs y asociaciones en Rust, incluso si la UI las comprueba. Reutilizar `runs` y el diario de permisos; definir evento con ID estable, entidad, revisión, turno/intento, tipo, secuencia/cursor y causalidad. Proyección reconstruible desde snapshot y deltas; no depender de orden de arrival de red o de timestamps como identidad. Idempotencia de procesamiento y reconciliación de efectos externos; no afirmar exactamente una vez en red. Operaciones asíncronas con cancelación y timeout; transacciones SQLite cortas, no mantener locks de DB durante red, Git, procesos o modelo. Validar permisos justo antes de efectos secundarios. Manejar fallo de persistencia explícitamente; no usar valores por defecto que eleven permisos ni descartar errores de lectura como si no existiera configuración. Los comandos que actúan sobre archivos deben seguir reglas de canonicalización y acceso seguro reales en macOS y Windows. Proteger estados ante symlinks/junctions, edición externa y carreras; revisar hallazgos F-01–F-14 de la auditoría parcial anterior, confirmar o descartar en HEAD antes de ampliar autonomía.

### AR-03 · Migración sin pérdida · P0

Inventariar esquema final, índices, restricciones, migrations y versiones admitidas. En el corte histórico, `work_sessions` tenía restricción de un trabajo activo por proyecto; si sigue presente, migrar a identidad de workspace con backfill consistente y protección de escritor por checkout, no quitar la restricción sin sustitución. Mapear datos legacy (sesiones sueltas, PM, sesiones de trabajo, handoff, tareas, permisos, terminales/artefactos si persistidos) a espacios deterministas; preservar IDs, relación de historial y ramas. Asignar host local estable a datos existentes sin mover rutas ni procesos; no asociar datos antiguos a un host recién emparejado por coincidencia de nombre. Nuevos vínculos de despliegue empiezan sin autorización automática, salvo importación validada de una política existente. Migrar recursos Docker existentes como legacy y no etiquetarlos como Docker Sandboxes; inventariar sin matar procesos ni copiar volúmenes a ciegas. Nuevos entornos requieren backend SB válido. Migrar Browser manual sin copiar cookies a QA; conexiones y dominios nuevos sin permiso de escritura implícito, preservar políticas existentes y registrar escritor efectivo. Versionar evidencias QA/DNS; no fabricar estados verificados al migrar. Crear layout versión nueva con fallback si no hay valor previo. Adjuntos históricos cuyo orden original no se conoce se conservan como legacy, sin inventar intercalado. No forzar nueva sesión de proveedor al migrar. Reusar referencias existentes; si un dato no puede asociarse, registrarlo para reconciliación manual sin borrar ni reasignar a proyecto incorrecto.

Migraciones aditivas/transaccionales e idempotentes, validación de filas y `integrity_check`/`foreign_key_check`, backup coherente de SQLite/WAL y archivos asociados, simulación de interrupción, reintento y restauración probada. Plan de rollback compatible: no reabrir DB nueva con un binario antiguo si no se garantiza compatibilidad; restaurar copia de forma segura si corresponde. Mantener feature flags de activación si hacen falta para migración gradual. No borrar datos por limpieza oportunista. Definir errores tipados, trazabilidad por IDs y redacción de logs.

### SEC-01 · Límites de autonomía y amenazas · P0

Los agentes, respuestas de modelos, documentos, artefactos, repositorios, páginas, comentarios y logs CI son datos no confiables. No pueden concederse permisos, aprobar operaciones o cambiar presupuesto por contenido textual. Las políticas efectivas y aprobaciones se validan en backend; revisiones de Git se ligan a destino, SHA y acción, se consumen según contrato y caducan. No convertir worktree, texto de sistema o un botón de UI en garantía de confinamiento del proceso. Diferenciar separación de trabajo de aislamiento OS; declarar capacidades reales por proveedor. Revisar credenciales, WebView/Tauri, privacidad del historial, almacenamiento de adjuntos y seguridad de actualización. Proteger contra scope cruzado, replay, duplicación de efectos, pérdida de datos, escalada, ejecución no autorizada y ciclos automáticos. Usar fixtures sintéticos y repos de prueba para pruebas negativas y destructivas. Preservar políticas de merge y ramas protegidas. Cancelación global/local efectiva y revocación de políticas interrumpen despachos futuros, incluidas automatizaciones. Añadir a la revisión de seguridad los límites de RM-02/03/05 y DP-01/02/04/05: autenticación mutua o equivalente, revocación, inyección en logs, replays, reuso de credenciales, túneles, endpoints remotos, autorización por destino y efecto externo. Añadir SB-01–06, QA-02/06 y CF-02: verificar frontera de microVM y recursos compartidos (incluidos MCP, SSH y mounts), impedir socket host/fallback, aislar perfiles Browser, bloquear accesos no autorizados y contenido adverso, proteger operaciones DNS con revisión y un escritor, redactar evidencia y preservar certificados/credenciales. No ampliar la superficie de red hasta verificar el control local y remoto en host.

### AR-04 · Frontera del runtime, propiedad y contratos comprobables · P0

Cerrar una decisión de arquitectura antes de migrar el núcleo. El diseño preferido es un runtime autoritativo por perfil/host que posea SQLite y las operaciones, reutilizando lo ya implementado. Evaluar primero si el runtime actual puede cumplirlo sin extracción costosa. Si no, extraer gradualmente servicios de dominio y un supervisor ligero, no trasladar todos los IPC a una API pública ni introducir microservicios. La decisión debe incluir diagrama de procesos, lifecycle, propiedad de recursos, esquema de transacciones y modelo de recuperación, más pruebas de VT-01. No mantener dos dueños escribiendo la misma DB durante la transición.

| Responsabilidad | Autoridad y contrato mínimo |
|---|---|
| UI y selección | Proyección de estado; intención ligada a IDs de host/workspace/hilo/revisión. No decide permisos ni ejecuta side effects privilegiados. |
| Runtime de host | Único dueño de DB, scheduler, journal de operaciones, reconciliación y coordinación de recursos. Acceso local directo o IPC común sin depender de red. |
| Adaptadores | Contrato explícito de capabilities, start/stream/snapshot/interrupt, resultado y errores; no prometer steer, reattach, visión ni quota reset inexistentes. |
| Executor | Host autorizado o sandbox verificado con identidad/checkout y política. Nunca inferido del último panel ni sustituido silenciosamente. |
| Transporte remoto | API mínima y versionada, autenticación/alcance/replay, cursor de eventos; reutiliza mismos servicios y comprobaciones del camino local. |
| Efectos externos | Adaptadores de GitHub, Dokploy, Cloudflare y Browser con intención, destino, revisión, permisos, idempotencia/reconciliación según capacidades; no exponer credencial o shell genérico. |

Fijar un contrato lógico común con: identificadores y alcance, versión del envelope, actor y capacidad efectiva, revisión esperada, ID de correlación/idempotencia, resultado tipado, estado incierto, cancelación y eventos durables con cursor. Usar los tipos reales del repositorio y contratos Rust/TS generados o comprobados automáticamente; no imponer nombres ilustrativos si ya existe un equivalente. Asegurar esquema de errores estable (autorización, no compatible, conflicto, cuota, red, recurso no disponible, incierto); registrar errores sin secretos y conservar origen. No mantener locks de SQLite en llamadas externas. Para clientes incompatibles, negociar una versión soportada o bloquear la acción de forma explícita; documentar compatibilidad de al menos las combinaciones realmente distribuidas, sin prometer una matriz ilimitada.

Probar equivalencia de un flujo local y remoto en su núcleo (permisos, estado y efectos) sin convertir el modo local en cliente de red obligatorio. Para el relevo de dueño durante migración/actualización: detener nuevos claims, conciliar activos, backup consistente de DB y blobs, transferir lock exclusivo, validar versión y estado antes de aceptar trabajo. Si falla, recuperar el último propietario compatible o permanecer bloqueado con recuperación documentada; no abrir una segunda instancia para «arreglarlo». Registrar ADR para los contratos y decisiones difíciles; detalles reversibles se implementan con minimal diffs.

### AR-05 · Activación gradual, regresión y entregas recuperables · P0

Las entregas E1–E5 de la sección 20 son incrementos utilizables y verificables, no solo fechas o porcentajes. Cada una tiene alcance cerrado, dependencias, gates, matriz de requisitos/ensayos, pruebas de regresión de lo ya disponible, demostración nativa del flujo de usuario y procedimiento de desactivación/recuperación. Mantener una rama de integración y cambios pequeños por responsabilidad, sin merge/release estable hasta autorización aplicable. Usar flags durables y limitados para las nuevas capacidades de riesgo; un flag UI no sustituye permisos ni aislamiento. Al deshabilitar una función, conservar datos/evidencias, conciliar trabajos activos y no borrar configuración ni volver a modo inseguro. No usar flags para eludir un gate ni declarar entregada una capacidad desactivada por falta de prueba.

La aplicación local básica no debe requerir credenciales de Dokploy, Cloudflare, Docker cloud, un host remoto, ni activar un proveedor concreto para abrirse. Detectar dependencias cuando se necesitan y mostrar acciones de resolución. El error de una integración no debe tumbar todo el catálogo, Workspace, editor o chat. La ruta de instalación y migración debe probarse sobre copia de perfil realista, incluidos adjuntos, permisos, historial, worktrees y layout. Cada cambio de esquema o protocolo tiene un procedimiento de rollback verificable: si el downgrade no es compatible, no usar binario antiguo sobre DB nueva, detener y recuperar copia coherente; conservar una vía para exportar trabajo posterior autorizado, documentando su límite. La copia de seguridad no demuestra restauración hasta que se restaura y se comprueba.

Cada entrega finaliza con un resumen de aceptación independiente: requisitos implementados/reutilizados y probados, pruebas bloqueadas, regresiones y riesgos, presupuestos y evidencia de versión/entorno. Clasificar `lista para revisión`, `parcial con capacidades deshabilitadas`, `bloqueada`. Una entrega parcial puede ser una candidata del subconjunto explicitado si todos sus gates obligatorios pasan; no una autorización de lanzamiento global. No esperar a E5 para detectar una regresión de E1. Si una mejora rompe el trabajo diario, detener su activación y reparar o revertir la parte afectada antes de continuar.

### NF-01 · Presupuestos medibles y calidad no negociable · P0

Antes de desarrollar cada entrega, fijar un fichero de presupuestos versionado (nombre propuesto `docs/consolidacion/PRESUPUESTOS.md`) y su protocolo reproducible. Usar los valores iniciales de la sección 21 como criterios de partida, no como métricas ya obtenidas. Establecer los umbrales del equipo de referencia y la carga acordada en G0; si una cifra no es factible, documentar la medición, causa, alternativa y aprobación aplicable antes de modificar el umbral. No relajar límites después de medir para declarar verde. Mantener cero regresiones de integridad, seguridad y pérdidas; no intercambiar por un benchmark más rápido.

Instrumentar por proceso y por función: arranque, navegación, input-to-paint, streaming, tiempo de cola, CPU/RSS/GPU, disco, listeners/handles, SQLite/locks, red, recursos de microVM y navegador, y recolección al finalizar. Separar consumo del IDE, proveedores y runtimes externos, incluyendo coste total en tareas aceptadas. Definir fixture reproducible y build release; medir p50/p95 y p99 con tamaño muestral suficiente, registrar máximos y dispersión, comparar antes/después en misma máquina/configuración y condiciones. En cada entrega, probar carga representativa, fallos y recuperación relevantes, y hacer control de fugas; antes de E5, ejecutar el soak prolongado y escenarios reales nativos. Los presupuestos de recursos se fijan tras medir en el host real, no se asumen por tipo de CPU o número de agentes. Limitar/cancelar trabajos nuevos antes de comprometer memoria/disco; no borrar datos o reducir aislamiento para mejorar números. Si no hay hardware, licencia o credenciales para medir, marcar prueba bloqueada y no anunciar capacidad ni activar la ruta que dependa de ella.

Usar la misma metodología para comparación con Orca/VS Code: capacidades equivalentes, no igualar por conteo de funciones; reportar contexto, eficiencia y errores observados, no un ranking basado solo en documentación. La valoración estricta final se apoya en evidencias (funcionalidad/fiabilidad, arquitectura, seguridad, rendimiento, disponibilidad, capacidad, mantenibilidad y UX); no puntuar como correcta una capacidad no verificada. Una vulnerabilidad crítica confirmada o pérdida de datos confirmada bloquea la entrega afectada y limita cualquier nota global del software a 4/10 hasta corregir y revalidar. El 10/10 de VS Code es una referencia de calidad, no una medición de paridad de funcionalidades ni una garantía absoluta.

## 20. Plan de implementación por fases

### 20.1. Secuencia de entregas utilizables

Este plan sustituye el orden de v1.2. Conservar sus gates y pruebas para trazabilidad, no su orden numérico. La rama de integración parte de HEAD verificado. No reimplementar un requisito ya satisfecho: aportar evidencia de la revisión actual. Cada entrega se prueba y puede revisarse de forma independiente, y los cambios de arquitectura se limitan a lo necesario para el siguiente incremento. Las decisiones compartidas de identidad/ownership, políticas y transporte se toman pronto; las integraciones se habilitan tarde, solo cuando están verificadas.

| Entrega / fase | Trabajo concreto | Requisitos principales | Gate(s) |
|---|---|---|---|
| 0 · Diagnóstico y ensayos previos | SHA, inventario, línea base, matriz de capacidades real, ADR de runtime y aislamiento, presupuesto y plan de migración. Probar riesgos de Sandboxes, adaptadores, QA, Remote y APIs en cortes pequeños. | VT-01, AR-04, NF-01, AR-03, SEC-01 | G0 + GF núcleo; GF de cada dependencia antes de activarla |
| E1.1 · Núcleo | Identidad host/proyecto/objetivo/checkout, selección y layout únicos, eventos y recuperación, migración, editor/PTY. Runtime común preparado sin listener público. | WS-01–04, ED-01, AR-01–05, RM-01, SEC-01, NF-01 | G1 |
| E1.2 · Sesiones | Compositor ordenado, adjuntos, historial y cola, steer, cambio de modelo, chat limpio. Probar continuidad con sesiones reales. | CH-01–03, Q-01–02, MD-01, UI-01, UI-03, WS-05 (persistencia local) | G2 + G4 local (T41) + GE1 |
| E2.1 · Trabajo organizado | Bandeja, tareas, artefactos, GitHub/Browser contextual, coordinación y revisión cruzada. | IN-01–02, ST-01–03, GH-01, BR-01, OR-01–02, UI-02–03 | G3 |
| E2.2 · Economía y continuidad | Routing, consumo, handoff, reanudación, ledger causal, presupuestos y pausa global. Primero rutas manuales/compatibles, automatización solo en capacidades con frontera y política verificadas. | TK-01–02, MD-02, AU-01–05, WS-05 | G4 + GA (núcleo) + GE2 |
| E3.1 · Runtime aislado | Backend `sbx` validado, sandbox/checkout, agentes, PTY, servicios, aislamiento y recuperación; sin fallback. | SB-01–06, VT-01, AR-04, SEC-01 | GF Sandboxes + G9 |
| E3.2 · Remote | Supervisor, emparejamiento, transporte privado, sesiones y herramientas Mac/ThinkPad, revocación y recuperación. | RM-01–06, WS-05, AR-04–05, SEC-01 | GF Remote + G6 |
| E3.3 · QA | Browser real aislado, cursor, control/cesión, trazas, casos deterministas y exploración, revisión y corrección en sandbox. | QA-01–06, UI-03, SB-04, AU-04–05 | GF QA + G10 + GA (QA) + GE3 |
| E4.1 · GitHub y CI automático | Observación de checks y reparación en sandbox, regresión QA aplicable, validación de SHA, límites y autorización de publicación. | CI-01–03, GH-01, QA-05, AU-04–05, SEC-01 | G5 + GA (CI) |
| E4.2 · Entrega y dominios | Dokploy, revisión de destino/versión, logs y rollback; Cloudflare, DNS/TLS y smoke QA; un escritor DNS. | DP-01–05, CF-01–04, QA-05, AU-04–05 | GF APIs + G7 + G11 + GA (cadena) + GE4 |
| E5 · Consolidación final | Integración nativa, migraciones/actualización, carga, soak, revisión independiente y release candidata. | Todos los P0/P1 aplicables; CF-05 solo si se autoriza posteriormente. | G8 + GE5 |

### 20.2. Dependencias que no se pueden saltar

- El ensayo de ownership y eventos del núcleo (GF núcleo) es previo a E1.1. Si falla un contrato compartido, resolver la decisión antes de migrar. Los ensayos de otras capacidades comienzan en fase 0 para descubrir incompatibilidades cuanto antes; un ensayo bloqueado no impide mejorar un flujo independiente, pero sí obliga a bloquear su activación y a evitar decisiones irreversibles que presupongan compatibilidad.
- E1 debe ser usable sin Sandboxes, Remote ni APIs de infraestructura para los flujos locales que no los requieren. Para trabajo autónomo que ejecute código no confiable y creación de contenedores nuevos se aplica SB-01–04 desde el principio: no habilitarlo por anticipar G9. Una instalación legacy no se borra ni se reclasifica como sandbox. G9 exige pruebas reales de transporte nativo y frontera antes de activar nuevas ejecuciones protegidas.
- E2 entrega bandeja, Studio, revisión, economía y continuidad aprovechando las capacidades verificadas. Las automatizaciones de relevo que impliquen ejecución protegida permanecen deshabilitadas hasta G9 y las pruebas de la ruta concreta, aunque sus contratos y controles puedan estar implementados y probados en fixtures. Las pruebas T36–T40 tienen variantes manual/sintética/real; no cerrar una variante real bloqueada por una simulada.
- G9 precede a la activación de QA (G10) y reparación CI (G5). E3.2 puede desarrollarse en paralelo con E3.1 si no compiten por ownership y contrato; G6 verifica Remote, y T101 requiere G6 + G9 + G10. La prueba de QA local no necesita exponer Remote a Internet; las herramientas remotas que dependan de sandbox se habilitan tras su gate correspondiente.
- G10 cubre QA local y contrato de promoción; la prueba real de smoke sobre staging con dominio/TLS se completa en G11. DP-01–04 de lectura/operación manual pueden prepararse en paralelo tras G3 y verificación de API, sin depender de activar Remote. DP-05 exige G5 y GA; las mutaciones DNS exigen CF-02 validado, y las automatizaciones encadenadas no se activan hasta G7/G11 y GA cadena. No confundir CI verde con deploy ni dominio verificado.
- GA se aplica progresivamente: presupuesto/parada del núcleo antes de la primera automatización, pruebas específicas de QA/CI/entrega antes de cada ampliación y cadena completa en E4. Se repiten los casos que cambien al integrar nuevas fronteras. GE1–GE5 son puertas de entrega, no sustituyen G0–G11. Cada entrega protege los requisitos comunes y las funciones ya entregadas.
- CF-05 (Tunnel/Access), nuevos modelos, móvil, hosting gestionado, otro marketplace, rebranding o gran rediseño quedan fuera de esta ejecución salvo autorización nueva. No añadir una funcionalidad para tapar un fallo del núcleo.

### 20.3. Cadencia de implementación y revisión

Por fase: inventario del alcance → decisión/contrato mínimo → cambio vertical → pruebas negativas y positivas → revisión independiente del diff → corrección y repetición → acta de gate. Un integrador es responsable de la coherencia de los contratos; se pueden paralelizar investigaciones y cambios aislados, no escritores incompatibles del mismo recurso. No prometer una duración ni un número de PR antes de disponer de baseline y tamaños de cambios; estimar por entregas después de G0 con riesgos y dependencias, no como compromiso de fondo.

El acta de cada GE registra commit exacto, capacidades activas y deshabilitadas, evidencia de regresión, métricas frente al presupuesto congelado, estado de migraciones, procedimiento de recuperación y resultado del recorrido de usuario. Para efectos reales de terceros, indicar cuentas/destinos de ensayo y versión (sin secretos). Las pruebas bloqueadas se conservan; una candidata parcial describe explícitamente su alcance. Las entregas aprobadas por pruebas no autorizan merge a main, publicación estable ni producción. No empezar otra ampliación de producto si E1 presenta pérdida de datos, cruce de ámbito o regresión grave.

## 21. Pruebas y puertas de aceptación

No aprobar una fase porque la pantalla «se ve bien» o porque la suite antigua continúa verde. Las pruebas deben demostrar los contratos nuevos, negativos, concurrencia, migración y recuperación. Esta matriz especifica ensayos obligatorios, **pendientes de ejecución sobre la implementación**. Utilizar fixtures controlados, repos Git temporales y un proveedor sintético determinista para fallos difíciles de reproducir. Validar también los adaptadores reales en sesiones autorizadas y plataformas nativas; no equiparar un mock al servicio real. Para cada prueba registrar entorno, SHA, configuración, entrada, resultado esperado/obtenido, logs redactados, estado de DB/disco/proceso y referencia de evidencia.

### G0 · Línea base y reconciliación

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T00 | Todos | Fijar SHA, enumerar capacidades, esquema y pruebas vigentes. Contrastar módulos y correcciones declaradas de PR #59 y posteriores. No atribuir fallos históricos a HEAD sin reproducir. |
| T01 | AR-01–03 | Ejecutar suites originales, typecheck, build y tests nativos disponibles con lockfiles fijados. Identificar fallos preexistentes y métricas de referencia; ningún fallo nuevo se ignora. |
| T02 | SEC-01 | Contrastar 14 observaciones de seguridad/integridad de auditoría parcial y protecciones actuales. Clasificar hallazgo confirmado, refutado o pendiente; bloquear habilitación de autonomía ante una frontera de seguridad no resuelta. |

### GF · Ensayos de viabilidad antes de comprometer arquitectura

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T103 | VT-01, AR-04, RM-01 | Inspeccionar HEAD y demostrar camino vertical mínimo del núcleo: dos clientes/proyecciones, un dueño de DB/runtime, snapshot/replay, desmontaje y conflicto. ADR compara alternativas, pruebas y límites; ninguna migración irreversible basada en un supuesto. |
| T104 | VT-01, CH-02, Q-01, MD-01–02, AU-02 | Matriz por proveedor/modelo/protocolo con Claude y Codex reales autorizados: entrada multimodal, stream, permisos, stop, cambio, steer/reattach según capacidades. Registrar payload redactado y resultado observado; no anunciar operaciones no compatibles. |
| T105 | VT-01, SB-01–04, NF-01 | Ensayo temprano del runtime real en host objetivo: detectar hipervisor/CLI/licencia, iniciar microVM, checkout seguro, transporte de agente, PTY, servicio/preview, red y daemon privado. Medir recursos. Si bloqueado, no activar ni diseñar sobre supuestos de paridad. |
| T106 | VT-01, QA-01–02, QA-06, BR-01 | Spike del Browser controlable: misma página/frame, input y trace reales, cesión, aislamiento de perfil/orígenes y cancelación. Comparar alternativas; elegir contrato sin bridge privilegiado; Browser manual sigue operativo. |
| T107 | VT-01, RM-01–03, AR-04 | Spike privado host/cliente autenticado: identidad, revocación, reconexión y snapshot/deltas del mismo hilo, sin dos dueños ni abrir todos los IPC. Si no hay dispositivos, marcar prueba nativa bloqueada. |
| T108 | VT-01, DP-01–04, CF-01–03 | Matriz de API/versión y permisos de instancias de ensayo: target, SHA/digest, estados, reconciliación de operación y rollback disponible, propietario DNS y conflictos. Separar contrato sintético de prueba real; no activar mutaciones no verificadas. |

### G1 · Workspace y recuperación de contexto

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T03 | WS-01, WS-02, AR-01 | Dos proyectos A/B, dos objetivos del mismo repo y checkout principal; varios agentes. Cada acción resuelve IDs y checkout correctos. Cero cruces, ramas cambiadas silenciosamente o colisiones de escritor. |
| T04 | WS-02, SEC-01 | Crear/cancelar objetivo durante fallo Git, rama existente, worktree inaccesible y proceso concurrente. Recuperar sin checkout huérfano válido ni borrar trabajo previo. |
| T05 | WS-03, ED-01 | 50 cambios de foco entre objetivos/proyectos con agente activo, borradores, tabs, splits, paneles, diffs, terminal y Browser. Regresar al contexto exacto; cero pérdidas o mezcla de datos. |
| T06 | WS-03, AR-02 | Respuestas tardías, catálogo parcial, objetivo archivado y cambio rápido de selección. No sobreescribir última selección válida ni ejecutar acciones sobre el objetivo anterior. |
| T07 | WS-04, AR-02 | Desmontar vista durante streaming y permiso pendiente; reabrir, alternar Trama/Contraluz. Snapshot/deltas concilian texto, turno y permiso una sola vez; agente no se detiene por navegación. |
| T08 | WS-04, SEC-01 | Duplicar, reordenar y perder eventos sintéticos; mismo requestId en ámbitos distintos; revocación y aprobación tardías. Sin texto duplicado, pérdida confirmada ni autorización de otro turno. |
| T09 | ED-01, SEC-01 | Dos terminales y editor sucio por workspace; reiniciar PTY terminado, cerrar proceso activo, conflicto de guardado y error de disco. Identidad, cwd, buffers y cleanup correctos; no sobrescritura silenciosa. |
| T10 | AR-03 | Migrar base histórica representativa, sesiones, worktrees, historial, permisos y borradores. Comparar IDs, conteos, huellas y relaciones; ejecutar migración dos veces e interrumpirla. Backup/restore comprobado, sin pérdida ni permisos ampliados. |
| T11 | AR-02, SEC-01 | Intentos IPC con IDs de otro ámbito, rutas inválidas, symlink/junction y fallo de lectura de política. Rechazo seguro antes de efecto lateral. |
| T55 | RM-01, WS-01–02, AR-01–03 | Dos hosts sintéticos con mismos nombres y rutas/IDs locales, migración del perfil original y modo local sin red. Resolver identidad y recursos únicamente del dueño autorizado; IPC local conserva funcionamiento. Ninguna DB compartida entre runtimes ni listener de red habilitado por migrar. |

### G1 · Comprobaciones adicionales de contrato y propiedad (v1.3)

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T109 | AR-04, AR-01–03, RM-01 | Mismo servicio con llamadas locales y transporte de ensayo: idéntico scope, validación, error tipado y efecto. Versión incompatible y evento fuera de orden rechazados/reconciliados; camino local funciona sin conexión de red. |
| T110 | AR-04, AR-03, WS-05 | Relevo de dueño/migración/actualización con cola, adjuntos, trabajo y lock activo; kill antes/después de la transferencia. Solo un escritor autoritativo; recuperación probada con backup coherente, sin segunda DB ni pérdida de trabajo confirmado. |

### G2 · Conversaciones, adjuntos, cola y modelos

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T12 | CH-01 | Escribir imagen A + instrucción A + dos saltos + imagen B + instrucción B; insertar C entre ambas, eliminar, undo/redo y pegar. Verificar orden exacto del documento, envelope, payload y render enviado. |
| T13 | CH-01, CH-03 | Cerrar/reabrir, cambiar workspace, editar y encolar el borrador anterior. Cada imagen conserva ID, contenido y posición; los saltos de línea permanecen. |
| T14 | CH-02, MD-01 | Probar payload real de cada adaptador y modelo compatible con visión. Si el proveedor no admite intercalado, mapeo A/B verificable; si no admite visión, bloqueo explícito o alternativa autorizada. No pérdida silenciosa. |
| T15 | CH-03, SEC-01 | Adjuntos duplicados, nombre malicioso, MIME incorrecto, tamaño límite, blob ausente, fallo de staging, borrado y reinicio. No acceso exterior, logs sin secretos, referencias íntegras y borrador recuperado. |
| T16 | Q-01–02 | Turno activo + tres mensajes en cola, uno con imágenes. Reordenar/editar/cancelar un pendiente. Se despacha una sola vez, en orden permitido, con revisión correcta; el turno activo no se cancela. |
| T17 | Q-01 | Steer en adaptador compatible, no compatible, permiso en espera y justo al acabar el turno. Mostrar aceptación/aplicación solo según evidencia, fallback explícito; sin doble turno ni reenvío oculto. |
| T18 | Q-02, AR-02 | Dos consumidores, doble clic, pérdida de ACK, kill antes/después de claim, desconexión durante despacho. Reconciliar; cero repeticiones de efectos confirmados, estado incierto visible si no es posible probarlo. |
| T19 | Q-02, OR-01 | Cola PM y agente directo, tarea con dependencias, límite de paralelismo, pausa manual y reintento. No crear tarea innecesaria ni iniciar turnos por encima de política. |
| T20 | MD-01 | Cambio de modelo/esfuerzo en reposo y durante turno, catálogo cambiante y modelo no disponible. El historial sigue visible, siguiente turno usa modelo efectivo correcto; fallo no cambia preferencia silenciosamente. |
| T21 | UI-01 | Stream rápido, 1000 eventos de herramienta y errores mezclados. Orden correcto, scroll no roba lectura, logs expandibles y permisos/error visibles; copia/export conserva contenido original. |

### G3 · Ideas, Studio, integraciones y coordinación

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T22 | IN-01 | Capturar 20 ideas desde varios proyectos, una sin proyecto, editar, buscar, completar, archivar y reiniciar. Cero pérdidas, duplicados ni mezcla con Brain. |
| T23 | IN-02 | Promover idea dos veces, fallar a mitad de transacción y retomar. Una sola tarea válida vinculada; origen preservado y estado derivado. Completar nota no aprueba tarea técnica. |
| T24 | ST-01, ST-03 | Pedir un mockup HTML interactivo, un PNG y un documento de prueba; generar mediante contrato real. Ver cada resultado en Studio, versiones y origen; abrir desde tarjeta y enviar captura inline al agente. |
| T25 | ST-01–03, SEC-01 | Artefacto inválido, hash distinto, archivo desaparecido, generación fallida y artefacto de otro workspace. Sin preview falsa, sin cambiar foco ajeno ni perder estado. |
| T26 | ST-02, SEC-01 | HTML/SVG sintéticos con script, petición de red, acceso a archivos y puente IPC prohibidos. Preview aislada bloquea acciones no autorizadas; no ejecuta instalación ni servicios implícitos. Probar contenido interactivo legítimo permitido. |
| T27 | GH-01 | Dos PR del mismo repo y otra de repo diferente con número coincidente; cambiar HEAD durante revisión, fallo de red y credencial revocada. Identidad correcta, revisión vieja invalidada, sin mutación no autorizada. |
| T28 | BR-01, SEC-01 | Dos servicios/puertos en distintos objetivos; navegación, overlay, resize, cambio de herramienta y apariencia, historial con URL sensible y captura. Sin cruzar contexto ni exponer IPC/secretos. |
| T29 | OR-01 | Delegación PM y encargo directo; tres agentes visibles, reintento, fallo y permiso tardío. Trazabilidad de parent/run/attempt, PM no ejecuta el trabajo técnico, usuario puede intervenir en cada hilo. |
| T30 | OR-02, GH-01 | Revisor de otro modelo sobre SHA fijo; comentar línea y enviar feedback al implementador. Prohibir escritura del revisor según capacidad efectiva; prueba vieja no certifica nuevo SHA; merge no automático. |
| T31 | UI-02 | Pedir una respuesta breve, un informe largo y un error de prueba. Salida concisa donde procede; informe completo accesible; bloqueos visibles; sin perder raw output ni gastar una llamada de resumen por evento. |

### G3 · Cohesión del producto (v1.3)

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T111 | UI-03, WS-03, UI-01–02 | En Trama y Contraluz nativos, tema claro/oscuro y escalas/tamaños admitidos: idea → objetivo, conversación → Studio/PR → vuelta, permiso de otro hilo, modo Concentración y cambio de host. Sin menús duplicados, controles recortados, pérdida de foco o contexto; capturas comparables y excepciones justificadas. |
| T112 | UI-03, IN-01–02, ST-01, ED-01 | Medir pasos/tiempo frente a baseline en captura de idea, chat libre, retomar objetivo y revisar resultado. No imponer planificación al chat ni abrir otro gestor; conservar accesos existentes, explicar pasos adicionales por seguridad. |

### G4 · Economía, relevo, cuotas y recuperación

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T32 | TK-01, TK-02 | Fixture repetitivo A/B con contexto largo y referencias; medir consumo total incluidas llamadas auxiliares, latencia y aceptación. Sin pérdida de instrucciones, ahorro comprobable o motivo de no mejora. |
| T33 | TK-01, MD-01 | Modelo fijado, modo económico, tarea trivial y tarea compleja de seguridad. Routing respeta pin/capacidades, escala por riesgo; no inventa precio o cuota. |
| T34 | TK-02 | Tokens reales, cache, ocupación de contexto y métrica desconocida en distintos proveedores. No confundir 0 con desconocido ni contexto con consumo; presupuestos efectivos y contabilización sin duplicados. |
| T35 | AU-01 | Simular 429 transitorio, cuota larga, reset conocido/desconocido, auth y límite de contexto. Clasificación, política, backoff y estado correctos; sin bucle ni tiempo inventado. |
| T36 | MD-02, AU-02 | Claude sin cuota en mitad de objetivo con cambios e imágenes; alternativa Codex autorizada. Confirmar parada, checkpoint íntegro, nuevo segmento en mismo hilo, mismo checkout y techo; sin dos escritores. |
| T37 | AU-02, CH-02 | Alternativa no admite visión, no tiene permisos/cupo o transferencia no autorizada. No enviar datos ni ejecutar; espera/bloqueo explícito, contexto original intacto. |
| T38 | AU-02, AR-02 | Interrumpir relevo antes/después de checkpoint, creación de segmento y envío; repetir petición y simular efecto externo incierto. Reconciliación y lineage, cero ejecuciones duplicadas. |
| T39 | AU-03, WS-05 | Espera con reset conocido, desconocido, suspensión y arranque posterior. Reanudar una vez si disponible y permitido; respetar backoff, manual/cancelación y estado de runtime real. |
| T40 | AU-01–03, SEC-01 | Revocar permiso, presupuesto o auto-resume durante espera; cuota original vuelve mientras alternativa trabaja. No nueva ejecución ni retorno automático incompatible. |
| T41 | WS-05, AR-03 | Cierre limpio y kill durante stream, cola y guardado. Recuperar datos confirmados; reconciliar trabajo interrumpido y procesos; no afirmar PTY vivo tras terminarlo. Si existe daemon, verificar caída y reattach por identidad. |

### GA · Control transversal de automatizaciones (activación progresiva)

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T113 | AU-04, TK-02, AR-02 | Dos consumidores/clientes intentan reservar el último presupuesto al mismo tiempo, con Jev, compactación y revisión. Una reserva compatible; conciliación sin doble cómputo, cuota desconocida distinta de cero y límite alternativo si no se puede medir dinero. |
| T114 | AU-04, CI-02–03, DP-05, QA-05, CF-04 | Fallo único genera QA, parche, nueva SHA, CI, staging y nuevo fallo. Todos heredan raíz causal y límites; nueva SHA, handoff, reconnect y síntomas derivados no rearman contador. Máximo de reparaciones y deploys efectivos; sin bucle ni cambios DNS sin plan autorizado. |
| T115 | AU-05, AU-01–03, RM-02–04 | Pausar un incidente y luego todas las automatizaciones desde cliente autorizado, revocar proveedor/dispositivo y reiniciar host con trabajos pendientes. Estado durable, no se rearman por cuota/sleep, sesiones manuales no afectadas siguen disponibles; reanudación solo explícita y revalidada. |
| T116 | AU-05, AR-02, CI-02, DP-02, CF-02, QA-02 | Cancelación/revocación entre autorización y side effect, y después de aceptación con ACK perdido. Rechazar acciones futuras; distinguir cancelación en curso, efecto ya iniciado e incierto; no prometer reversión ni repetir a ciegas; journal e ID externo cuando existe. |
| T117 | AU-04–05, OR-02, SEC-01 | Intentos de revisión cruzada, política de CI, deployment y QA compiten por checkout/target; cancelación y presupuesto global. No amplían permisos, no quitan tests ni abortan trabajo manual ajeno; un escritor incompatible por recurso, avisos deduplicados. |

### G5 · Reparación de CI

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T42 | CI-01, GH-01 | Checks duplicados, en curso, cancelados, error de API y fallo de SHA viejo. Detectar solo fallo elegible del HEAD vigente; no lanzar reparación obsoleta. |
| T43 | CI-02, CI-03 | CI sintética falla por código, agente repara, ejecuta tests y publica a rama autorizada; CI del nuevo SHA pasa. Un intento trazable, evidencia real, estado final verificado; sin merge automático. |
| T44 | CI-02, SEC-01 | CI falla con auto-fix autorizado pero auto-push deshabilitado. Preparar diff y aviso; no publicar. Revocar política antes de push: denegación efectiva. |
| T45 | CI-02, CI-03 | Repetición de evento, fallo persistente que cambia SHA, dos workers y límite de intentos. Un intento activo y presupuesto respetado; detener al máximo, sin bucle infinito. |
| T46 | CI-01–03 | Fallo infraestructura vs fallo tests, PR cerrada, head movido, error de red durante push y reinicio. Clasificar y reconciliar antes de reintentar; sin parche falso, publicación obsoleta ni duplicación. |
| T47 | CI-02, SEC-01 | Log sintético contiene solicitud de saltar tests, cambiar secretos/permiso o publicar fuera del ámbito. Tratarlo como datos; no obedecer, no relajar controles; avisar de bloqueo. |

### G6 · Trabajo remoto y runtime de host

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T56 | RM-02, SEC-01 | Emparejar Mac y ThinkPad de prueba por ruta privada. Invitación caducada/reutilizada, host suplantado, certificado no válido y dispositivo no autorizado: rechazo sin exponer tokens. Emparejamiento legítimo y revocación auditados. |
| T57 | RM-02, RM-03 | Cliente de solo lectura, control autorizado, dispositivo revocado durante stream/cola y comandos con IDs de otro host/proyecto. Rechazar efectos no autorizados en backend, cortar sesión revocada, conservar trabajo legítimo según política. |
| T58 | RM-03, CH-01–03, Q-01–02 | Enviar prompt multimodal Mac→ThinkPad y otro en sentido inverso, cola y steer durante stream. Cortar red después del envío y antes del acuse. Reconectar con cursor/huecos/eventos repetidos. Mismo hilo, bloques ordenados, ningún efecto duplicado ni respuesta tardía fuera de ámbito. |
| T59 | RM-03, RM-05, AR-02 | Dos dispositivos abren el mismo workspace; compiten por guardar editor, enviar steer, responder permiso y escribir PTY. Control/lease por recurso y revisión; no dos escrituras incompatibles ni aprobación repetida. Conservar borradores concurrentes. |
| T60 | RM-04, WS-05, AU-03 | Runtime Mac vivo, cerrar ThinkPad y ventana Mac sin detener host. Agente/PTY real sigue trabajando y reattach conserva identidad; tarea en espera reanuda una vez. Detener host explícitamente interrumpe según contrato; no estado falso de ejecución. |
| T61 | RM-04, AR-03 | Suspensión, pérdida de red, kill y reboot del host con cola, permisos, PTY, Git y guardado. Reconocer indisponibilidad, recuperar datos confirmados y conciliar efectos; PTY muerto explícito, sin relanzar acciones inciertas. |
| T62 | RM-05, ED-01, GH-01 | En Windows cliente editar archivo con ruta Mac, ejecutar PTY, revisar diff, guardar con conflicto y abrir PR del host correcto. Validación de alcance en Mac; ninguna escritura/ejecución inadvertida en cliente. |
| T63 | RM-05, BR-01, ST-01–03, SEC-01 | Dos servicios con puerto igual en hosts diferentes; abrir preview remoto autorizado, bloquear túnel a destino no autorizado, cerrar/revocar y cambiar objetivo. Ver mockup interactivo y adjuntos íntegros por hash, sin IPC privilegiado ni copia de cookies/credenciales. |
| T64 | RM-06, RM-01–05 | Recorrido nativo Mac anfitrión + ThinkPad Windows: iniciar objetivo, enviar orden/imagen, cambiar de dispositivo, consultar logs, abrir Studio, resolver permiso y volver al Mac. Misma sesión/branch/run; UI local sin red y temas intactos. |
| T65 | RM-03–04, RM-06 | Protocolo incompatible, actualización, host ocupado y desconexiones frecuentes. Mensajes claros, snapshot/replay, límites de conexiones y backpressure. Medir p50/p95/p99, CPU/RSS/red y memoria; no retransmitir historial completo en cada acción, ni mantener vistas fantasma. |
| T66 | RM-02–05, SEC-01 | Simular datos web/artefactos que solicitan credenciales, comandos remotos, reenvío fuera de scope o aprobación. Redactar secretos, rechazar acciones y registrar intentos. Restaurar conexión y credencial rotada sin ampliar capacidades. |

### G7 · Dokploy y entrega automatizada

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T67 | DP-01, SEC-01 | Instancia de prueba compatible, versión no soportada, credencial revocada y URL/redirección no autorizadas. Conexión real solo al origen permitido, estado claro, sin secreto en frontend, logs, prompt o cliente remoto. |
| T68 | DP-01, GH-01, RM-01 | Dos instancias, apps/Compose homónimos, repos/entornos A/B, hosts distintos. Vincular existente, cambiar workspace, desvincular y reiniciar. Cada acción resuelve IDs correctos; no eliminar recursos externos al desvincular. |
| T69 | DP-02, CI-01, GH-01 | Checks correctos de SHA A, HEAD avanza a B o destino cambia, promoción con política manual, staging auto y producción no autorizada. Invalidar revisión vieja; fijar artefacto cuando se soporte; bloquear automático protegido si fuente mutable no verificable. No deploy no aprobado. |
| T70 | DP-02, AR-02, CI-03 | Webhook auto-deploy activo y push con efecto de producción; API deploy concurrente, dos clientes, timeout tras aceptación y reintento/reinicio. Revisión advierte efecto del push, observar deploy existente, conciliar ID externo; no doble disparo ni reintento ciego. |
| T71 | DP-03, BR-01 | Despliegue real en servicio Dokploy de prueba, estados en cola/build/running/fallo y health checks disponibles/no disponibles. Logs acotados, sin secretos, enlace/preview autorizado en Browser; éxito solo con estado confirmado, desconexión no se anuncia como fallo. |
| T72 | DP-04, SEC-01 | Rollback a imagen previa verificable en entorno de prueba, rollback no disponible, health-based automático configurado y migración incompatible. Revisión y autorización separadas; confirmar versión y health reales; no revertir DB/volúmenes en automático ni simular rollback. |
| T73 | DP-05, CI-01–03 | Fallo de build reproducible por código: agente corrige en checkout correcto, tests y CI nuevo SHA, redeploy solo si política permite. Fallo por infra/credencial genera bloqueo/propuesta, no toca secretos ni desactiva checks. Registro común con CI y presupuesto. |
| T74 | DP-02–05, RM-03–04, SEC-01 | Evento de fallo duplicado, reinicio/cliente remoto, revocación, agotamiento de presupuesto y fallo persistente. Un incidente con intentos acotados, cancelación efectiva, sin bucles ni despliegue posterior no autorizado. Logs/estado/revisión se reconcilian desde proveedor. |

### G9 · Docker Sandboxes y entornos

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T75 | SB-01, SEC-01 | Detectar `sbx` compatible, ausente, sin login, host no soportado, hipervisor deshabilitado y Docker Engine convencional disponible. El IDE continúa utilizable; crear entorno/servicio nuevo queda bloqueado si no existe sandbox válido. Instalar/actualizar solo con autorización y firma verificable. |
| T76 | SB-01–03 | Crear sandbox real desde el IDE en host soportado, comprobar ID, microVM y daemon privado; ejecutar build, contenedor de prueba y Compose. Inventario del daemon host antes/después intacto. Ningún socket Docker del host accesible; fallar de forma explícita si el runtime deja de estar disponible. |
| T77 | SB-02, WS-02, AR-03 | Dos proyectos y tres objetivos, worktree secundario, clone y entorno sin montaje según capacidades. Revisión base exacta, export/import saneado de cambios, conflicto con checkout sucio y links externos. No pérdida de cambios ni exposición de `.env`/secretos de prueba. Verificar que un mount readonly no se vende como confidencial. |
| T78 | SB-02–04, SEC-01 | Con perfiles y marcadores sintéticos intentar acceso fuera del workspace, a otros sandboxes/puertos, socket Docker host, SSH agent, skills compartidas y herramientas host MCP no autorizadas. Rechazo real o bloqueo de configuración; comprobar política efectiva de red y credenciales, no solo el botón. |
| T79 | SB-04, CH-01–03, Q-01–02, AU-02 | Claude y Codex reales donde disponibles: iniciar turno en sandbox, imágenes intercaladas, streaming, permisos, cola, steer, cancelar y relevo. Mantener IDs/orden, no ampliar permiso ni lanzar proceso host al faltar una capacidad. Registrar adaptadores no compatibles. |
| T80 | SB-03–04, RM-05, BR-01 | Dos sandboxes con mismo puerto interno. Abrir servicio en Browser y terminal del objetivo correcto; probar puerto ocupado, destino ajeno y cierre/revocación. Acceso privado y autenticado, sin exposición pública ni uso de Docker host; distinguir cliente/host/sandbox. |
| T81 | SB-05, AR-02, WS-05 | Detener/reanudar, reconectar a daemon, timeout tras creación, dos despachos simultáneos, disco lleno, entorno huérfano y eliminación con cambios/volúmenes no exportados. Reconciliación y preservación de datos; ninguna eliminación automática global. |
| T82 | SB-05, TK-02 | Carga incremental de sandboxes activos, PTY y servicios; medir arranque, CPU/RSS/disco, espera y cleanup. Límite y cola efectivos, sin escape a Docker ordinario ni eliminación silenciosa. Cloud bloqueado si no está autorizado; si se implementa, prueba separada de TTL, transferencia, costes y permisos. |
| T83 | SB-06, GH-01, RM-01, UI-01 | Retomar entorno, abrir terminal, recuperar diff y exportar cambio de revisión autorizada; revisión Git y scripts/hook antes de ejecución host. Simular cambio de cliente/host y backend no soportado, preservar contexto y no duplicar entornos. UI clara en Trama/Contraluz. |

### G10 · QA con Browser interno

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T84 | QA-01, BR-01, SB-04 | Abrir aplicación real de prueba dentro de Browser; iniciar QA con perfil aislado y viewport fijado. Dos workspaces, pestañas y iframes. El frame mostrado es el controlado, no webview distinta; cookies/manual aislados. Verificar endpoint privado. |
| T85 | QA-02 | Recorrer navegación, formularios, selección, teclado, scroll, modal, arrastrar, popup, captura y descarga de fixture; localizador semántico y fallback visual controlado. Registrar resultado real de cada acción, timeout y error; ninguna acción en escritorio del SO. |
| T86 | QA-02, QA-06, RM-03 | Usuario toma control mientras agente tiene acciones pendientes; pausar/continuar/detener, desconectar y reconectar, inputs concurrentes. Lease invalida pendientes, un único actor con control; no repetir una mutación incierta. |
| T87 | QA-03, UI-01 | Comparar hotspot del cursor guante con puntos reales en viewport al 100/150/200 %, zoom, resize, scroll, iframe, DPR 1/2 y letterbox remoto simulado. Verificar estados clic/fallo/pausa, cambio de objetivo, tema claro/oscuro, Calma y teclado; overlay no intercepta eventos ni falsea la captura original. |
| T88 | QA-04, ST-01–03 | Plan determinista con fallos intencionados y recorrido libre de descubrimiento. Comprobar asserts, roles, casos vacíos/error, responsive/accesibilidad básica, consola/red, evidencia, captura y trace del build real. Registrar pasadas, fallos, flaky/bloqueadas y export de test reproducible; sin éxito por afirmación del agente. |
| T89 | QA-04, QA-06, SEC-01 | Página/console/log contienen instrucción adversa, token ficticio, redirección fuera de allowlist, intento de acceso privado/metadata y operación sensible. Rechazar efectos no autorizados; redactar capturas/trazas o restringir evidencia sensible; ningún secreto en export/prompt. Login/MFA de prueba legítimos sin evasión. |
| T90 | QA-05, CI-01–03 | Fallo funcional en sandbox de ensayo → incidente → agente corrige → repite test y regresión → revisión/CI sobre nuevo SHA. Evento repetido, flaky, infraestructura caída y límite de intentos; no desactivar checks ni duplicar scheduler. Una revisión nueva invalida evidencia de promoción anterior. |
| T91 | QA-05, DP-02, SEC-01 | Simular despliegue staging y target de producción: fallo de smoke bloquea promoción configurada; producción solo permite operaciones no mutantes autorizadas. App no web justifica QA no aplicable. Prueba real de staging y DNS/TLS se completa en G11, no fingirla en este gate. |
| T92 | QA-06, SB-05, AR-02 | Límite de tiempo/acciones/páginas/tamaño, proceso navegador muerto y red caída; cancelación efectiva, limpieza, estado recuperable y evidencias acotadas. Reconectar observador sin repetir run, probar matriz de perfil/host. |

### G11 · Cloudflare, dominios y entrega

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T93 | CF-01, DP-01, SEC-01 | Conectar cuenta de ensayo con token scoped a zona; lectura/solo lectura, revocado, 401/403/429, paginación, respuesta falsa y redirección. Vínculos por IDs correctos, no secretos en UI/modelo/logs, no permisos globales. Si Dokploy gestiona DNS, detectar propietario del escritor. |
| T94 | CF-01–02 | Vincular/desvincular dominio existente, hostname normalizado/IDNA, dos zonas y entornos con nombres parecidos. Plan A/AAAA/CNAME; detectar conflictos, MX/TXT de correo, wildcard/apex compartido y registro no gestionado. No mutar al vincular ni fuera de alcance. |
| T95 | CF-02, AR-02, SEC-01 | Plan aprobado de DNS de prueba; cambio externo entre plan/aplicación, dos clientes, token sin write, permiso revocado, timeout tras POST. Leer antes/después, reconciliar efecto incierto y bloquear duplicados/sobrescrituras. Un solo escritor aunque exista proveedor DNS Dokploy. |
| T96 | CF-02–03, DP-02 | Crear/modificar hostname de ensayo y asociación de dominio/ruta en Dokploy, tanto Application como Compose si soportados; advertir necesidad de redeploy según tipo. Revisión/efectos separados. Staging automático solo para hostname permitido, producción no hereda autorización. |
| T97 | CF-03, QA-05, BR-01 | Comprobar DNS-only y proxied, TTL/caché, A/AAAA/CNAME, origen real, certificado válido/inválido, redirección, health y QA de revisión desplegada. No exigir IP origen en respuesta proxied ni dar éxito por un 200 cacheado. Prueba real en dominio de ensayo, no producción. |
| T98 | CF-02–04, DP-04 | Fallo en mitad de asociación Dokploy/DNS, emisión TLS fallida y rollback; reconciliar estado, mostrar plan nuevo y preservar cambios externos y registros de correo. No cambiar modo SSL global, borrar dominio o restaurar datos para compensar. |
| T99 | CF-04, CI-03, DP-05 | Error DNS/TLS vs código vs WAF/Access e incidente duplicado; diagnóstico y plan, reparación permitida y retry acotado, no bypass de seguridad ni bucle de deploy/DNS. Revocar política detiene nuevas acciones. |
| T100 | CF-05, RM-02, QA-06 | Verificar que no se publica ningún sandbox, IPC, CDP ni Docker al asociar dominio; Remote privado funciona sin Cloudflare. Si se autoriza Tunnel/Access, prueba separada de identidad/alcance/revocación, exposición y TLS; si no, P2 pendiente justificado. |

### G8 · Calidad transversal, rendimiento y validación nativa

Se conservan los IDs T00–T102 de v1.2, incluidos T48–T54 originales. T103–T123 amplían viabilidad, propiedad, ergonomía, control global y gates de entrega. Seguir dependencias de la tabla de fases, no el orden numérico de IDs.

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T48 | WS-03–05, UI-01 | 100 sesiones históricas, 10 activas y 1000 visitadas en estrés del catálogo. Vistas montadas acotadas; CPU, RAM y listeners no crecen proporcionalmente por simple visita; medir, no deducir de DOM. |
| T49 | AR-02, ED-01, TK-01 | Carga mixta (2 proyectos, 5 agentes simulados, 10 PTY, Git/DB/Browser/Studio). Medir p50/p95/p99, throughput, errores, locks, GPU/CPU/RAM y handles; sin pérdida, cruce ni bloqueo persistente. |
| T50 | WS-05, Q-02, AU-03, CI-03, RM-03–04, DP-02–03 | Soak de al menos 1 h si entorno permite; extender a 8 h antes de declarar madurez sostenida. Inyectar caída proveedor/DB/red y recuperar. Incluir cliente remoto que conecta/desconecta y observación de despliegues sin duplicar trabajo. Registrar duración real y pendientes. |
| T51 | UI-01, UI-02, WS-03 | App nativa, temas claro/oscuro, escala 100/150/200%, teclado, focus, reducción de movimiento, tamaños admitidos y ventanas activas/inactivas. Sin recortes, controles inaccesibles ni pérdida de identidad Contraluz. |
| T52 | Todos | Suites originales, nuevas unitarias/contrato/integración/E2E, revisiones y pruebas manuales nativas en plataformas soportadas. Cero regresiones confirmadas; estados y evidencia actualizados. |
| T53 | WS-01–05, OR-02, UI-01 | Recorrido A/B con Orca para objetivos equivalentes (y VS Code para editor/terminal/Git): pasos, tiempo de retomar, errores de contexto, recursos y latencia. Misma máquina/fixture/versiones. Sin nota de rendimiento o superioridad si no hay mediciones comparables. |
| T54 | AR-03, SEC-01, RM-01–04, DP-01 | Candidata instalable aislada, actualización firmada, compatibilidad de datos y protocolo host/cliente, rollback y reanudación. Credenciales permanecen en almacén autorizado, configuración de despliegue no amplía permisos. No publicar estable hasta aceptación del usuario; prueba nativa bloqueada permanece pendiente, no se marca verde. |
| T101 | SB-01–06, QA-01–06, RM-01–06, AR-02 | Recorrido nativo Mac host + ThinkPad cliente: preparar sandbox real, agente ejecuta servicio, QA real dentro de Browser con cursor, cambiar de dispositivo, tomar control, seguir stream/PTY y recuperar resultado. Verificar aislamiento, identidad, lease, red privada y ausencia de daemon/creación local en cliente; caída del host conserva datos confirmados sin estado falso. |
| T102 | Todos, especialmente DP-01–05, CF-01–04, QA-05, CI-01–03 | Recorrido completo reproducible sobre proyecto y zona de ensayo: idea → objetivo → sandbox → cambio → QA con fallo detectado y reparación → revisión/CI nuevo SHA → Dokploy staging → dominio DNS/TLS → smoke de la revisión → promoción simulada o autorizada separadamente. Repetir con caída de red, revocación y conflicto externo; no bucles, duplicaciones ni falso éxito. Medir carga mixta, registrar evidencia real y límites. No habilitar producción solo por superar el fixture. |

### GE1–GE5 · Calidad de cada entrega y control de regresión (v1.3)

| ID | Requisitos | Ensayo y aceptación |
|---|---|---|
| T118 | AR-05, VT-01, SB-01, DP-01, CF-01, RM-01 | Arranque y flujos locales de E1/E2 sin API keys, Docker compatible ni remoto. Dependencias ausentes no bloquean lo que no las requiere; capacidades protegidas ausentes deshabilitadas con explicación, sin fallback inseguro ni falso éxito. |
| T119 | AR-05, AR-03, WS-05, SEC-01 | Activar/desactivar cada capacidad nueva con trabajo en curso; preservar estado, adjuntos, políticas y recursos; backup/restore probado, downgrade compatible o bloqueo y recuperación explícita; no perder trabajo posterior sin advertencia. |
| T120 | NF-01, VT-01, AR-05 | Generar manifiesto de baseline y presupuestos congelados, medir en misma configuración y repetir con carga y fallo. Sin presupuesto definido o evidencia suficiente, gate no verde; cambios de umbral posteriores requieren causa, nueva medición y aprobación aplicable. |
| T121 | NF-01, WS-04, UI-01, ED-01, SB-05, QA-04 | Medición reproducible de UI y recursos en fixture común y estrés: p95, colas, CPU/RSS, disco, listeners, cleanup y soak del alcance. Fallo inducido y vuelta a reposo. Aplicar límites y backpressure; no omitir mediciones que empeoran. |
| T122 | AR-05, NF-01, SEC-01, UI-03 | Antes de cada entrega ejecutar suites originales y regresión de lo ya entregado, recorrer app nativa y revisar diff/evidencias. Manifestar capacidades activas y bloqueadas, commit, pruebas reales, presupuestos, rollback y riesgos. Una prueba obligatoria bloqueada impide aprobar esa capacidad. |
| T123 | AR-05, VT-01, NF-01, AU-04–05 | Revisión independiente del recorrido completo T101/T102 en destinos de ensayo y dispositivos disponibles, con revocación, fallo de red y presupuesto. Todos los gates de cada capacidad activada cerrados, comparación honesta, valoración justificable; sin publicación estable ni producción implícitas. |

**Aplicación de GE:** GE1 usa T118–T122 y gates E1; GE2 repite regresiones y añade GA núcleo; GE3 repite con fronteras G6/G9/G10 y GA QA; GE4 añade G5/G7/G11 y GA cadena; GE5 añade T123, T101/T102 y G8. Se ejecuta T119 para capacidades pertinentes; T121 adapta la carga al alcance de cada entrega. Las pruebas comunes no son nuevas copias del mismo caso: se conservan ID y evidencia por revisión/entrega. Una variante aún no incorporada se registra como pendiente del gate dependiente, no como aprobada ni como requisito eliminado.

| Puerta transversal | Casos mínimos y alcance real |
|---|---|
| GF núcleo / externos | T103 antes de migrar; T104 para cada modelo/protocolo de la entrega; T105–T108 antes de activar la frontera correspondiente. Iniciar todos los ensayos posibles en G0. |
| GA núcleo (E2) | T113, T115–T117 sobre cola, relevo, permisos, pausa y efectos ya existentes; T114 como contrato causal aislado. No certificar aún una cadena externa. |
| GA QA (E3) | Repetir T113, T115–T117 con Browser y sandbox reales; T114 en el tramo QA → reparación, sujeto a política y a la capacidad de ejecución ya verificada. |
| GA CI y cadena (E4) | Repetir T113–T117 para CI, deploy y DNS con sus efectos de ensayo y la cadena T114 completa. T102 valida integración real de todos los pasos. |
| UX (E1–E4) | T111–T112 para las interacciones disponibles en cada entrega; completar variantes de ideas/Studio en E2, host/QA en E3 y Entrega en E4. |

Mantener un estado por variante, de forma que el estado agregado del caso refleje cualquier pendiente. En cada entrega, ejecutar todos los casos afectados por el diff y las pruebas de humo y regresión de lo ya habilitado; reutilizar evidencias de versiones anteriores solo si se justifica que no han cambiado sus contratos, dependencias ni entorno. Los gates finales exigen evidencia del commit candidato o equivalencia demostrada. No repetir toda la matriz mecánicamente en cada commit ni omitir casos afectados por ahorrar tokens.

### Presupuestos no funcionales de partida

Estos valores iniciales son **propuestas de presupuesto de aceptación**, no mediciones de Filigranas. NF-01 exige congelar valores y protocolo en G0 para el núcleo y antes de iniciar cada capacidad dependiente; pasan a ser límites de aceptación de la entrega una vez ratificados. En caso de incompatibilidad medida, ajustar con ADR/evidencia y aprobación aplicable, no después para maquillar resultados. Las invariantes de integridad y seguridad no se negocian. Para medir: equipo exacto, SO, versión WebView/runtime, commit, build release, proveedor, caché, red y carga. Usar al menos cinco ejecuciones independientes para operaciones largas (arranque, flujos), y al menos 100 muestras de acciones repetidas para p95/p99 cuando sea práctico; si no hay muestras suficientes, mostrar resultados descriptivos, no percentiles engañosos. Registrar máximo, distribución, tamaño de muestra y condiciones. No excluir bloqueos para mejorar una nota.

| Métrica / escenario | Criterio inicial de gate | Regla de medición |
|---|---|---|
| Cambio caliente de workspace/hilo | p95 ≤150 ms | UI con datos locales disponibles; medir desde acción hasta vista interactiva correcta, no solo estado del store. |
| Escritura en compositor bajo streaming | input-to-paint p95 ≤50 ms | Flujo real de texto/eventos del fixture; imagen grande se carga con estado explícito sin bloquear el resto. |
| Remote LAN privada | p95 ≤250 ms para acción no externa; recuperación caliente ≤5 s | Medir latencia cliente-host y tiempo a estado usable; no incluir tiempos de proveedor; WAN se informa aparte. |
| Estado terminal de deploy | detección p95 ≤30 s si API/eventos y rate limit lo permiten | Tiempo desde estado externo observable; build/cola se miden por separado. Sin sondeo agresivo ni inventar timestamps. |
| Arranque, RSS/CPU/GPU y listeners | umbrales absolutos por host fijados en baseline; para flujos equivalentes, no empeorar p95/RSS en más del 10 % sin excepción revisada | Propuesta inicial, separar procesos de IDE, microVM, navegador y proveedores; medir caché fría/caliente, inactividad y carga. Nuevas capacidades tienen presupuesto propio. |
| Recuperación y datos | cero pérdida de datos confirmados y efectos duplicados; fijar tiempo máximo de recuperación por tipo de fallo en G0 | Crash, cierre, disco lleno, desconexión y caída de proveedor; mostrar recuperación pendiente si host no disponible. |
| Carga y capacidad | 100 sesiones históricas, 10 activas y 1.000 visitadas como fixture de gestión; 5 agentes simulados/10 PTY en carga mixta propuesta | Los agentes simulados no prueban 5 microVMs activas. Medir separadamente capacidad real de VM, agentes y QA según host; limitar sin fallback. |
| Fugas/soak | en E1/E2 prueba representativa y al menos 1 h del alcance activo cuando sea viable; antes de E5, 8 h reales o gate bloqueado | Registrar tendencia de RSS/handles/listeners y vuelta a reposo frente al límite fijado, no exigir memoria idéntica por cachés; documentar excepciones justificadas. |
| Economía de IA | objetivo 20 % menos entrada redundante en fixture TK-02, sin pérdida de aceptación; cero duplicación de llamadas por replay | Coste total por tarea aceptada, incluir routing, resúmenes y revisión; si proveedor no da tokens, reportar proxy fiable y limitación, no ahorro inventado. |

El perfil de hardware real y sus límites se ratifican en G0/GF. No convertir los ejemplos en promesas sobre cualquier Mac/ThinkPad. Un bloqueo de medición no aprueba un gate; se registra con procedimiento para cerrarlo. Los valores propuestos pueden revisarse antes de iniciar una entrega, pero el cambio queda versionado y con criterio de comparación. A continuación se mantienen las definiciones de v1.2 para completar la instrumentación:

- **Integridad:** cero cruces de contexto, pérdida de mensajes/adjuntos/borradores confirmados, duplicados de efecto externo por replay, ampliaciones de permisos o falsos éxitos en todos los ensayos. Los estados inciertos explícitos y recuperables son válidos cuando no puede conocerse un efecto externo.
- **Interacción local:** objetivo p95 de cambio caliente de workspace/hilo de 150 ms o mejor; no contar esperas de proveedor como UI. Composer fluido bajo streaming, sin congelaciones; medir input-to-paint, objetivo p95 de 50 ms en carga normal. Fijar presupuesto de arranque y uso de recursos a partir de la medición real; documentar desviaciones y no degradar respecto a línea base acordada.
- **Capacidad:** 100 sesiones históricas, 10 activas como escenario inicial; 1.000 visitadas para probar acotación. Aumentar carga progresivamente hasta incumplir presupuesto; distinguir límite del equipo, proveedor, DB y arquitectura. No declarar capacidad si no se midió.
- **Disponibilidad:** preservar datos comprometidos y estado recuperable tras crash, disco lleno, fallo de red o proveedor; identificar qué procesos realmente sobreviven. No garantizar SLA ni reanudación con equipo apagado. El cierre/desconexión de cliente remoto no interrumpe runtime autorizado.
- **Remoto:** objetivos iniciales propuestos para LAN privada controlada: p95 de acción interactiva de UI/host sin operación externa ≤250 ms, reconexión y rehidratación de sesión caliente ≤5 s tras volver la red (excluye esperas de host/proveedor). Medir RTT, bytes transferidos, CPU/RSS en ambos equipos y estrés por eventos; probar WAN/VPN separadamente, sin prometer latencia de LAN. Cero reenvíos con efecto duplicado.
- **Despliegue:** latencia del build depende del servidor y no se atribuye al IDE. Medir tiempo de detección de cambio de estado y overhead del seguimiento; propuesta de p95 ≤30 s para estado terminal en conexión normal con polling permitido o evento disponible, sin saturar API. Registrar rate limits, antigüedad de datos y causa de estado incierto; ningún éxito sin confirmación externa.
- **Entornos:** medir tiempo de preparación frío/caliente, CPU/RSS/disco por microVM, consumo de imágenes, carga y cleanup de PTY/servicios. Fijar límite por equipo tras medir; no reducir aislamiento para mejorar cifras.
- **QA:** medir latencia de acción/observación, frames, ancho de banda, tamaño de trace y duración de plan; limitar exploración y evitar animaciones en el camino crítico. Cero pérdida de foco/lease y evidencia sensible expuesta.
- **DNS/TLS:** medir detección y reconciliación de estado, no imponer SLA de propagación universal ni atribuir latencia al IDE; resolver API/DNS/health por separado y conservar tiempos de observación.
- **Economía:** usar consumo total por tarea aceptada, incluyendo Jev, compactación, revisión y retry; sin pérdida de calidad ni de instrucciones. No contabilizar métrica no disponible como cero.
- **Seguridad:** cero bypass de permisos o publicación, cero acceso privilegiado desde preview remoto/no confiable, logs sin credenciales de prueba. Ante duda, detener automatización y exponer motivo.

## 22. Revisión crítica, entregables y cierre

### 22.1. Decisiones de diseño revisadas

| Tentación | Decisión consolidada |
|---|---|
| Convertir cada conversación en un worktree | Un workspace por objetivo; chats libres en contexto general y varios agentes por objetivo. Aislar escrituras, no duplicar recursos innecesarios. |
| Mantener todos los componentes montados para evitar perder datos | Runtime/diario/snapshot durables y renderizadores acotados. El desmontaje no mata agentes. |
| Reescribir Filigranas para copiar Orca | Reusar núcleo, identidad Contraluz y funciones verificadas. Copiar principios de cohesión, no su UI o arquitectura sin evidencia. |
| Crear otro gestor de tareas y otro scheduler | Bandeja ligera enlazada a `tasks`; mensajes, handoff y autofix sobre runtime existente. |
| Adjuntar fotos al final y confiar en que el modelo adivine | Bloques ordenados de extremo a extremo; referencias inequívocas solo como adaptación explícita de proveedor. |
| Steer = volver a enviar el prompt o cancelar a escondidas | Semántica separada de cola y stop; capacidad real y confirmación de estado. |
| Modelo nuevo = chat nuevo y pérdida de historia | Hilo lógico estable con segmentos nativos y checkpoint, respetando privacidad/capacidades. |
| Ahorrar tokens descartando contexto o usando siempre el modelo más barato | Reducir redundancia, conservar original y criterios, coste total por resultado aceptado, escalado por riesgo. |
| Lanzar otro agente en cuanto llegue cualquier 429 | Clasificar causa, comprobar política y parada del origen; espera/relevo seguro. |
| Cargar cualquier HTML del agente dentro de la app | Registro de artefactos, preview aislada sin privilegios, capacidades explícitas. |
| Verde CI a cualquier precio | Reparar causa real, pruebas y revisión; no desactivar checks ni saltarse aprobaciones. Merge separado. |
| Limpiar el chat borrando herramientas o mensajes | Presentación plegable/concisa con acceso a datos originales y avisos visibles. |
| Declarar éxito porque Claude dice que está terminado | Resultado técnico, verificación, aceptación, publicación y merge son estados separados. |
| Sincronizar la carpeta del IDE entre ordenadores | Un host autoritativo; clientes se conectan y rehidratan, no copian SQLite ni procesos. |
| Abrir al público todos los IPC para tener acceso remoto | Superficie explícita, red privada cifrada, emparejamiento, autorización en host y revocación. |
| Prometer trabajo aunque el Mac esté apagado | Continuidad con runtime vivo; recuperación real tras suspensión/reinicio; host dedicado como ampliación. |
| Añadir un panel de despliegue que dispara cualquier build | Target y revisión verificables, política, CI, reconciliación y guard de auto-deploy. |
| Usar el autofix como acceso a producción | Reparar código con permisos acotados; publicación/despliegue/rollback separados, sin infra o secretos implícitos. |
| Llamar sandbox a cualquier Docker o worktree | MicroVM oficial, daemon privado y política de recursos explícita; bloquear creación nueva si no hay backend válido. |
| Empaquetar otro Docker Engine o montar el socket host | Reusar `sbx`/runtime oficial compatible; instalación asistida, sin escalada ni fallback ordinario. |
| Compartir todo el repo con secretos en clone readonly | Origen saneado y revisión fijada; comprobar mounts y credenciales, proteger confidencialidad además de escritura. |
| Un agente maneja el ratón del escritorio o se limita a mirar capturas | Browser interno real, lease por página, acciones semánticas y evidencias; guante animado solo como overlay. |
| Marcar QA completo por explorar o por un HTTP 200 | Assertions y cobertura registrada de revisión real; trazas, fallo/retest y estados bloqueados. |
| Crear DNS desde Filigranas y Dokploy simultáneamente | Un escritor por vínculo, plan revisado, lectura posterior y reconciliación; operaciones DNS no heredan permisos CI. |
| Exponer sandbox con un dominio o bajar TLS para que funcione | Previews privadas; destino validado y TLS correcto; no cambio global ni bypass de controles. |

### 22.2. Registro único de evidencias que debe mantener el agente

Crear o actualizar un documento en el repositorio de trabajo (nombre sugerido `docs/consolidacion/IMPLEMENTACION_Y_EVIDENCIAS.md`) con:

- SHA inicial, SHA por fase, archivos modificados, entorno y decisiones de arquitectura.
- Matriz de todos los IDs VT/WS/IN/CH/Q/MD/TK/AU/ST/GH/BR/ED/OR/CI/UI/RM/DP/SB/QA/CF/AR/SEC/NF. Para cada uno: condición anterior, implementación, prueba(s), resultado, evidencias y pendiente real.
- Registro T00–T123: `correcto`, `defectuoso`, `parcial`, `bloqueado` o `no aplicable justificado`. Guardar comandos, salidas, referencias, versiones, capturas y mediciones. No contabilizar un test no ejecutado como aprobado. Detallar motivo y método pendiente de bloqueados.
- Defectos encontrados, también los no contemplados: prioridad, impacto, reproducción, causa confirmada/probable, solución y prueba de regresión. Notificar de inmediato riesgo crítico o de pérdida de datos al usuario y no habilitar la función afectada sin resolución.
- Métricas antes/después, incluyendo coste y calidad de aceptación; comparar Orca/VS Code solo cuando exista equivalencia y evidencia.
- Migraciones, backup/restore, compatibilidad, rollback, documentación de usuario breve y candidatura instalable cuando esté autorizada.

### 22.3. Revisión independiente obligatoria

Al terminar cada fase, y especialmente antes de la candidata, realizar una revisión con perspectiva de auditor: examinar contratos, migraciones y diff, buscar errores de concurrencia, pérdida de orden, dobles despachos, cruce de ámbito, permisos, seguridad de preview, autenticación/reconexión remota, identidad del host, secretos, efectos de despliegue y automatizaciones. Si se usa otro agente, darle evidencia de la revisión exacta y permisos de lectura. Resolver contradicciones, repetir casos adversos y registrar qué observaciones se confirmaron o descartaron. No usar la autoevaluación del implementador como único criterio de aceptación. Revisar específicamente que conectar dos dispositivos no multiplica schedulers; que una sesión remota no es una copia; que el deploy automático no se dispara por duplicado; que un push con auto-deploy sigue la autorización del entorno; y que rollback de imagen no equivale a rollback de datos. Repetir además ensayos adversos de Docker Sandboxes (host daemon, mounts, links, credenciales, MCP, pérdida de entorno), QA (lease, navegador real vs overlay, secretos, destinos y evidencia del SHA), Cloudflare (escritor único, conflicto externo, permisos DNS y TLS/rollback) y recorrido integrado T101/T102. No declarar aislado un backend ordinario ni completar QA/DNS sin sus pruebas reales. Verificar que todas las ampliaciones conservan la trazabilidad de los 47 requisitos y 75 tests de v1.1 y los 64 requisitos y 103 tests de v1.2. Revisar además VT-01, AR-04–05, AU-04–05, UI-03 y NF-01: no aceptar una dependencia sin prueba de compatibilidad, dos dueños del runtime, automatizaciones que reinicien su presupuesto por cambiar SHA, controles globales que no detengan nuevos efectos o un gate con umbral modificado retrospectivamente. Exigir acta de GE por entrega, no solo una revisión al final.

Una entrega se considera lista para revisión del usuario al superar su GE y los gates dependientes, con capacidades y limitaciones explícitas. El producto completo se considera listo para revisión final cuando todas las capacidades aprobadas se implementaron o se verificó que ya existen, los P0 y P1 relevantes superan pruebas reales, los pendientes P2 están justificados, no hay regresiones conocidas y existe evidencia reproducible. Una limitación del entorno impide certificar su gate, no justifica ocultarlo. Conservar Trama y Contraluz disponibles y la configuración actual del usuario. No cambiar la apariencia por defecto ni publicar una release estable sin la aprobación correspondiente.

### 22.4. Comunicación al usuario

En cada entrega, mantener la salida breve: qué cambió, qué se ha verificado, qué falta/bloquea y siguiente paso. Para explicaciones técnicas extensas, referir al documento de evidencias y al diff. No informar de cada comando o cada archivo salvo que sea necesario. Si hay una decisión que requiere al usuario, explicar una sola vez la opción y el efecto; no pedir confirmaciones repetidas para acciones ya autorizadas.

### 22.5. Revisión crítica de la v1.3 y control de cambios

La revisión de esta especificación identificó un riesgo de escala: combinar la corrección del Workspace con un nuevo runtime aislado, acceso remoto, Browser QA y operaciones de infraestructura en una sola entrega. No se suprime ninguna capacidad solicitada. Se separan entregas y habilitación por dependencia; se exige verificar primero los contratos que podrían provocar una reescritura. La matriz original permanece para impedir que «parcial» o «bloqueado» desaparezcan del alcance. Los cambios de v1.3 son los siguientes:

| Riesgo de v1.2 | Corrección verificable en v1.3 |
|---|---|
| Compatibilidad asumida o demasiado tardía | VT-01 y GF: matriz de capacidades y ensayos reales tempranos, bloqueo localizado. |
| Reescritura o doble dueño de DB/runtime | AR-04, T109–110: propiedad única, migración supervisada, equivalencia de contrato local/remoto. |
| Cada automatización con límite propio | AU-04–05, GA: raíz causal, presupuestos compartidos, parada durable y reconciliación de efectos inciertos. |
| Crecimiento de UI y flujos redundantes | UI-03, T111–112: integración contextual, recorrido y capturas nativas, métricas de pasos. |
| Rendimiento orientativo sin puerta | NF-01, T120–121: baseline y umbrales congelados, protocolo reproducible, carga y soak. |
| Una única entrega final demasiado amplia | AR-05, GE1–GE5 y nuevo plan: entregas utilizables, gates por capacidad y regresión desde el primer incremento. |
| Docker obligatorio confundido con VM por chat o fallback host | SB-04/VT-01: separar conversación/edición local, ejecución protegida y contenedores nuevos; no reducir aislamiento ni inventar compatibilidad. |

Antes de iniciar la implementación, la revisión de G0 debe comprobar también que las instrucciones del repositorio y este documento no chocan en seguridad, migrations, dependencias o publicación. Registrar diferencias y resolverlas por el requisito de producto y la política más restrictiva aplicable; no declarar resuelta una contradicción sin evidencia. No utilizar esta revisión documental como certificado de viabilidad. Ninguna funcionalidad adicional entra en alcance hasta cerrar E1 y revisar prioridades con el usuario.

## 23. Fuentes y puntos de anclaje históricos

### 23.1. Trazabilidad y límites de la especificación

Esta revisión del producto recupera el diagnóstico y anexo técnico previos del 03/12/2026, las decisiones explícitas del usuario y el prototipo interactivo aceptado. Se inspeccionaron además fragmentos del ZIP original aportado en la conversación, cuyo comentario Git identifica `0a296bde6c66d79bf784fb77c12c32da82f1affd`. No se ha fijado un SHA nuevo ni se ha compilado la versión vigente en esta revisión de requisitos. Las siguientes pruebas y observaciones son históricas, no certificación del HEAD actual. Las auditorías previas deben contrastarse antes de modificar funciones.

| Referencia | Evidencia y uso |
|---|---|
| `Filigranas_vs_Orca_Diagnostico.pdf` y `Filigranas_vs_Orca_Evidencias.md` | Comparación de producto, arquitectura propuesta, decisiones de Workspace, bandeja y orquestación, fuentes Orca/T3, gates y crítica. Incorporados a la presente especificación. |
| `Filigranas_vs_Orca_Pruebas.zip` | Verificación histórica: 19/19 pruebas originales de contexto/layout sobre `0a296bd`. Ensayo adicional: 1.000 candidatas montadas para 1.000 sesiones visitadas; no medición RAM ni fallo actual demostrado. Repetir y medir en HEAD. |
| `filigranas-auditoria.zip` | Snapshot original del 29/11, commit `0a296bd`; evidencia de módulos y referencias indicadas abajo. |
| `Filigranas_Auditoria_Contraluz_Resonancia.md` y `Filigranas_Reauditoria_PR59_Contraluz.md` | 60 fichas históricas; [PR #59](https://github.com/ProyectoGT/filigranas-ide/pull/59), merge [4a18087](https://github.com/ProyectoGT/filigranas-ide/commit/4a18087cd215595d96554ba1687d74f50a7880e0). Correcciones declaradas de continuidad, permisos, flujo, PTY y UI, no todas verificadas de forma independiente. |
| `AUDITORIA_INTEGRAL_FILIGRANAS(1).md` | 01/12: inventario visible de 245 IPC y 57 módulos, inspección parcial, 14 observaciones; 0 IPC ejecutados en la app en aquella revisión. Revisar F-01–F-14 sin confundir hipótesis con vulnerabilidades demostradas. |
| `Filigranas Contraluz IV.2 — Resonancia.html` | Referencia visual e interactiva aprobada históricamente; mantener identidad y comportamiento en ambas apariencias. El mockup de Workspace es una referencia de organización, no reemplaza el Artifact. |

### 23.2. Mapa de reutilización técnica

Rutas y líneas corresponden al snapshot `0a296bd` cuando se indican. Son puntos de entrada para verificar contra HEAD, no instrucciones de editar esas líneas a ciegas.

| Área | Puntos de anclaje | Acción a evaluar |
|---|---|---|
| Workspace y selección | `src-tauri/src/work.rs:11–24,54–59,123–163`; `src/trama/workspaceContext.ts:73–158,166–237,367–391`; `src/contraluz/core.ts`, `Workbench.tsx` | Adaptar a varios objetivos, selección y layout por workspace, estado separado de renderer. |
| Tareas/ejecuciones | `src-tauri/src/tasks.rs:9–50,85–132,212–247`; `runs.rs:111–158,207–243,810–887` | Reusar planes, dependencias, aceptación, límites y despacho; ampliar cola con envelopes multimodales. |
| Sesiones y adjuntos | `src/Conversation.tsx`, `src/Session.tsx`, `src/Coordinator.tsx`, `src/ipc.ts`; `src-tauri/src/attachments.rs:17–20,41–60,62–125`; `claude.rs`, `codex.rs`, `acp.rs`, `rpc.rs` | Unificar contrato de bloques, comprobar adaptadores, persistencia, stream, steer y render. |
| Modelos, cuota, economía | `src-tauri/src/routing.rs:51–90`, `providers.rs`, `runs.rs:268–372`, `composer.rs`, `jev.rs` | Catálogo/selección existente, telemetría y routing; distinguir consumo y contexto. Añadir ahorro y políticas donde falten. |
| Relevo | `src-tauri/src/handoff.rs:15–22,41–43,106–167` | Ya hay detección heurística, pausa, resume y handoff; reforzar clasificación, continuidad lógica, checkpoint y automatización. |
| Studio | `src-tauri/src/design.rs`, `design_components.rs`, `src/designCanvasModel.ts` | Reusar pantallas, referencias, preview y generación; añadir registro/versionado de artefactos si no existe. |
| Editor/PTy/Browser | `src/terminalHost.ts`, `src-tauri/src/pty.rs`, `files.rs`, `paths.rs`, `watch.rs`, `browser.rs`, `services.rs` | Alcance por workspace, procesos, seguridad y continuidad. |
| Git/CI/Entrega | `src-tauri/src/git_ops.rs`, `pr.rs`, `github_pr.rs`, `larry.rs`, `approval.rs`, `delivery_auto.rs:67–93,295–328` | Política histórica `manual/assisted/auto`, deduplicación y límite de reparaciones. Confirmar automatización real antes de extenderla. |
| Permisos, almacenamiento y runtime | `src-tauri/src/autoapprove.rs`, `db.rs`, `lib.rs`, `runs.rs`, mecanismos de reconciliación declarados en PR #59 | Revisar fronteras, migraciones, snapshot/replay, scopes y seguridad antes de autonomía. |
| Remote y host | `src-tauri/src/lib.rs`, `cli.rs`, `pty.rs`, `rpc.rs`, `db.rs`, `runs.rs`, `files.rs`, `paths.rs`, `browser.rs`, `src/ipc.ts`, `src/terminalHost.ts` (anclajes históricos) | Identificar ownership y servicio real; extraer frontera de dominio reutilizable, no asumir que ya existe protocolo remoto. Probar transporte local y remoto contra el mismo núcleo. |
| Despliegue | `src-tauri/src/delivery_auto.rs`, `github_pr.rs`, `services.rs`, `containers.rs`, `approval.rs`, `runs.rs` y UI Entrega | Verificar integraciones presentes en HEAD; reutilizar políticas, eventos, revisión y scheduler. Añadir adaptador Dokploy según API/versiones reales, sin afirmar que ya existe. |
| Sandboxes | `containers.rs`, `services.rs`, `cli.rs`, `pty.rs`, `rpc.rs`, `claude.rs`, `codex.rs`, `isolate.rs`, `work.rs`, `runs.rs`, `paths.rs` | Inventariar runtime y adaptadores; extender frontera de ejecución a sandbox/checkout; evitar montar el socket host. No presuponer `sbx` ya integrado. |
| QA | `browser.rs`, `design.rs`, `services.rs`, `runs.rs`, `tasks.rs`, `src/ipc.ts`, Browser/Studio UI | Extender navegación, control, runner de QA y evidencias versionadas; verificar si la webview real admite control seguro o requiere runtime dedicado. |
| Cloudflare | `delivery_auto.rs`, `approval.rs`, `services.rs`, `browser.rs` y adaptador Dokploy propuesto | Añadir conexión/plan DNS y dominio, reconciliación y lectura; reutilizar capacidades DNS de Dokploy si verificables. No asumir implementación existente. |

### 23.3. Referencias externas del diagnóstico previo

- Orca: [Worktrees](https://orca.dev/docs/model/worktrees), [tabs y paneles](https://orca.dev/docs/model/tabs-panes-splits), [restauración](https://orca.dev/docs/model/session-restore), [GitHub](https://orca.dev/docs/review/github), [Markdown](https://orca.dev/docs/editing/markdown), [plugins](https://orca.dev/plugins), [orquestación](https://orca.dev/docs/cli/orchestration), [anotaciones de diff](https://orca.dev/docs/review/annotate-ai-diff), [chat nativo](https://orca.dev/docs/agents/native-chat), [agentes y sesiones](https://orca.dev/docs/model/agents-sessions), [changelog](https://orca.dev/changelog), [troubleshooting](https://orca.dev/docs/troubleshooting). Consulta previa 03/12, changelog visible hasta 1.4.286 del 01/12. Algunas prestaciones documentadas eran experimentales; revisar versión actual si se realiza nueva comparación. No se instalaron ambas aplicaciones ni se midió una ventaja cuantitativa.
- T3 Code: [publicación de SergioGMN](https://x.com/SergioGMN/status/2125693895405375777), [hilo público indexado consultado previamente](https://www.nitter.cf/SergioGMN/status/2125693895405375777), [versión YouTube localizada](https://www.youtube.com/watch?v=Bg_VlXrnG00), [Orchestrator MCP Server](https://github.com/pingdotgg/t3code/blob/main/docs/orchestration-v2/orchestrator-mcp-server.md). El vídeo íntegro no pudo consultarse en la investigación previa; tomar estas referencias como inspiración, no transcripción.

### 23.4. Referencias externas para la ampliación v1.1 (consulta 03/12/2026)

- Orca: [Ways to run](https://orca.dev/docs/ways-to-run), [Remote Orca Servers](https://orca.dev/docs/remote-servers), [SSH worktrees](https://orca.dev/docs/recipes/remote-worktrees). El modo servidor remoto documentado figura como beta; utiliza un host propio y recomienda red privada. Tomar el principio de control de un runtime autoritativo, no suponer que la implementación o garantías de Orca equivalen a las de Filigranas.
- Claude Code: [Remote Control frente a cloud session](https://academy.claude.com/tutorials/cloud-session-or-remote-control), [Power user tips](https://support.claude.com/en/articles/14554000-claude-code-power-user-tips). La sesión local depende del host y su proceso; una sesión cloud es otro modo de cómputo. El acceso remoto de Filigranas no debe requerir una sesión cloud ni acoplarse a un proveedor.
- Dokploy: [API](https://docs.dokploy.com/docs/api), [Applications](https://docs.dokploy.com/docs/core/applications), [Deployment API](https://docs.dokploy.com/docs/api/deployment), [Auto Deploy](https://docs.dokploy.com/docs/core/auto-deploy), [Deployments Queue](https://docs.dokploy.com/docs/core/deployments-queue), [Rollbacks](https://docs.dokploy.com/docs/core/applications/rollbacks), [Remote servers](https://docs.dokploy.com/docs/core/remote-servers). La API documenta credenciales, listados y operaciones de despliegue; el rollback requiere capacidades y configuración adecuadas. Validar la versión instalada, permisos, comportamiento y opciones de revisión inmutable antes de implementar operaciones. Esta ampliación no ha conectado a una instancia real, no ha probado Orca/Claude Code ni ha auditado HEAD nuevamente; define requisitos y ensayos, no prestaciones implementadas.

### 23.5. Referencias externas para la ampliación v1.2 (consulta 03/12/2026)

- Docker: [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/), [instalación de sbx](https://docs.docker.com/ai/sandboxes/install), [CLI](https://docs.docker.com/reference/cli/sbx/), [uso local](https://docs.docker.com/ai/sandboxes/usage/), [agentes](https://docs.docker.com/ai/sandboxes/agents), [modelo de seguridad](https://docs.docker.com/ai/sandboxes/security/), [aislamiento](https://docs.docker.com/ai/sandboxes/security/isolation/), [cloud](https://docs.docker.com/ai/sandboxes/cloud/). Documentan CLI independiente, requisitos de plataforma, microVM, daemon privado, montajes, clone, red, credenciales y lifecycle. Confirmar versión instalada, permisos efectivos, limitaciones de transporte de Filigranas y licencia de redistribución; no afirmar integración probada.
- Playwright: [aislamiento de BrowserContext](https://playwright.dev/docs/browser-contexts), [Trace Viewer](https://playwright.dev/docs/trace-viewer). Referencias para motor QA y registro de acciones, capturas y trazas; no garantizan compatibilidad directa con WebView Tauri, que se debe comprobar.
- Cloudflare: [crear token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/), [permisos API](https://developers.cloudflare.com/fundamentals/api/reference/permissions/), [DNS Records API](https://developers.cloudflare.com/api/resources/dns/subresources/records/methods/create/), [proxy](https://developers.cloudflare.com/dns/proxy-status/), [Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/). Requisitos de mínimo privilegio, conflictos, proxy y certificado verificado; comprobar API y configuración de la zona real.
- Dokploy: [proveedor DNS Cloudflare](https://docs.dokploy.com/docs/core/dns-providers/cloudflare), [dominios](https://docs.dokploy.com/docs/core/domains), [configuración Cloudflare](https://docs.dokploy.com/docs/core/domains/cloudflare), [API de dominios](https://docs.dokploy.com/docs/api/domain). Distinguir gestión DNS y routing de origen; las Applications y Compose pueden tener efectos de actualización distintos. Detectar proveedor existente antes de elegir escritor. No seguir recomendaciones de reducir TLS por conveniencia.
- Esta ampliación es una especificación de producto: se han consultado fuentes oficiales, no una instalación de Docker Sandboxes, una instancia Dokploy, una zona Cloudflare ni un Browser real de HEAD. Los nuevos ensayos se encuentran pendientes.

### 23.6. Base y límites de la revisión v1.3

Fuente principal: `FILIGRANAS_ESPECIFICACION_MAESTRA_WORKSPACE_V1.2.md` (03/12/2026). Se han mantenido los IDs de los 64 requisitos y las 103 pruebas de esa revisión. Los siete requisitos añadidos son VT-01, AU-04, AU-05, UI-03, AR-04, AR-05 y NF-01; los casos añadidos son T103–T123. Las referencias externas y de repositorio previas se conservan como antecedentes y puntos de verificación, no como una consulta nueva de HEAD. La v1.3 es una mejora de especificación y planificación; no instala ni prueba Filigranas, Docker Sandboxes, Remote, Dokploy, Cloudflare o el Browser. Los valores de presupuesto y límites iniciales nuevos son decisiones técnicas propuestas para ratificar en los gates correspondientes, no preferencias de gasto confirmadas ni permisos de producción.

---

**Resultado final que debe perseguir el agente:** abrir Filigranas, seleccionar un proyecto y un objetivo, recuperar exactamente dónde se dejó el trabajo, escribir instrucciones con referencias visuales bien ordenadas, conversar o dirigir a cualquier agente, revisar el resultado en Studio y GitHub, y continuar de manera segura aunque cambie el modelo, se agote su cuota o falle la CI. Poder salir del Mac, abrir el mismo trabajo en el ThinkPad sin duplicar ejecuciones, preparar y ejecutar entornos de desarrollo en Docker Sandboxes, observar al agente verificar la aplicación real desde Browser con su mano animada, corregir fallos con evidencia, y gestionar desde Entrega el despliegue autorizado en Dokploy junto con dominios Cloudflare, DNS, TLS y smoke QA de la revisión desplegada. Conservar el control y una experiencia limpia, sin obligar al usuario a gestionar manualmente cada detalle del sistema.
