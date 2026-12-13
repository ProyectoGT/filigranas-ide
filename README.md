# Filigranas IDE

**Tu proyecto, tus agentes y la entrega, en un mismo escritorio.**

Filigranas es una aplicación de escritorio para desarrollar software con agentes de IA. Reúne conversaciones, código, terminal, tareas y Git para que puedas pasar de una idea a una entrega revisada sin perder el contexto entre herramientas.

Está pensada para quienes trabajan con varios proyectos y quieren coordinar agentes, revisar sus cambios y conservar las decisiones del trabajo.

[Descargar para macOS y Windows](https://github.com/ProyectoGT/filigranas-ide/releases) · [Primeros pasos](#primeros-pasos) · [Ejecutar desde el código](#desarrollo) · [Reportar un problema](https://github.com/ProyectoGT/filigranas-ide/issues)

> **En desarrollo activo.** Hay instaladores del canal Development; son versiones de prueba. Este README describe el código de la rama principal, que puede incluir funciones posteriores al instalador publicado. Consulta las notas de cada versión antes de instalar.

## Qué puedes hacer

| Lo que necesitas | Lo que ofrece Filigranas |
| --- | --- |
| Trabajar con agentes en tu proyecto | Conversaciones con proveedores como Codex y Claude Code, adjuntos, respuestas en directo y solicitudes de permiso dentro de la aplicación. |
| Organizar el trabajo | **PM & Flow** reúne planes, tareas y especificaciones. **Equipo** permite consultar las sesiones y los agentes que están trabajando. |
| Revisar y modificar el código | **Workspace** integra archivos y editor Monaco; el terminal permite ejecutar las herramientas de tu proyecto. |
| Preparar una entrega | **Larry** muestra el resumen del repositorio, las ramas y worktrees de las tareas, los diffs exactos del índice y del árbol de trabajo, la selección por archivo para preparar o retirar del índice, y la preparación de commits. La integración con GitHub permite gestionar pull requests y consultar sus comprobaciones. |
| Conservar el contexto | **Brain** guarda notas, decisiones y referencias del proyecto, con búsqueda y control sobre qué compartes con los agentes. |
| Revisar una interfaz | **Studio** reúne pantallas, vistas previas y anotaciones. **Browser** incorpora herramientas de inspección y QA. |
| Concentrarte en la conversación | Modo Focus, temas Claro, Noche y Codex, y una paleta para acceder a sesiones y herramientas con el teclado. |

Filigranas también incluye módulos para Jev (coordinación de agentes), contenedores y sandboxes, dispositivos remotos y conexiones con **Coolify** y **Cloudflare**. Coolify es la integración de despliegues vigente y Cloudflare cubre DNS. Son capacidades avanzadas que requieren configuración e infraestructura propias; su validación por plataforma y servicio sigue en curso y no se presentan como certificadas de forma nativa. Los perfiles SQLite y las credenciales de la época Dokploy se conservan como legado y se migran sin reinterpretarse como Coolify. Consulta el [estado de las integraciones](docs/transformacion/H4_DOCUMENTO_MAESTRO.md) y el [recorrido de certificación](docs/transformacion/h4/CERTIFICACION_REAL.md).

## Instalar

Abre la página de [versiones y descargas](https://github.com/ProyectoGT/filigranas-ide/releases), elige una versión y despliega **Assets**. Descarga el instalador que corresponda a tu equipo:

| Equipo | Archivo que debes elegir | Instalación |
| --- | --- | --- |
| Mac con Apple Silicon (M1 o posterior) | `.dmg` con `aarch64` en el nombre | Abre la imagen y copia Filigranas a Aplicaciones. |
| Mac con procesador Intel | `.dmg` con `x64` en el nombre | Abre la imagen y copia Filigranas a Aplicaciones. |
| Windows de 64 bits (x64) | `x64-setup.exe` | Ejecuta el instalador y sigue sus pasos. |

Los archivos `.sig`, `.tar.gz`, los manifiestos y **Source code** no son el instalador de escritorio. Las notas de la versión indican el canal y la revisión que contiene. La matriz de distribución actual cubre macOS arm64, macOS Intel y Windows x64; no hay instalador Linux en ese flujo.

**No necesitas Node.js ni Rust para compilar la aplicación si usas un instalador.** Sí necesitas las herramientas externas de las funciones que vayas a utilizar:

- **Git 2.38 o posterior** para trabajar con repositorios.
- **La CLI del agente elegido, instalada y autenticada.** Por ejemplo, `codex` para Codex o `claude` para Claude Code. El consumo y el acceso a los modelos dependen de tu cuenta con ese proveedor; el instalador no incluye una suscripción.
- **GitHub CLI (`gh`) autenticada** si vas a utilizar las funciones de GitHub. No hace falta para editar archivos o trabajar con Git local.
- **WebView2 en Windows**, normalmente incluido en Windows 11.

No hace falta configurar todos los proveedores ni las conexiones avanzadas para empezar. Las CLI pueden necesitar su propio entorno, incluido Node.js. Filigranas busca las herramientas en el PATH del shell de inicio de sesión.

### Actualizar

En **Ajustes → General → Actualizaciones**, pulsa **Comprobar**. La disponibilidad depende del canal configurado y de las versiones publicadas. El [procedimiento de distribución](docs/actualizaciones.md) documenta los canales y la verificación de los paquetes.

## Primeros pasos

1. **Comprueba tu proveedor.** Instala e inicia sesión en su CLI siguiendo las instrucciones del proveedor. En Filigranas, abre **Ajustes → Proveedores** y utiliza **Comprobar** o **Probar** para revisar la conexión.
2. **Selecciona tu proyecto** en el lateral. Las conversaciones y las herramientas utilizan el proyecto activo.
3. **Abre una conversación** desde el botón **+**. En la interfaz actual, esta acción crea una sesión de Claude Code, por lo que necesitas su CLI autenticada para ese recorrido.
4. **Describe un objetivo concreto.** Por ejemplo: «Revisa cómo se inicia este proyecto y explícame qué necesito para ejecutarlo». Revisa las solicitudes de permiso cuando aparezcan.
5. **Inspecciona el resultado.** Abre **Workspace** para consultar los archivos, el terminal para ejecutar comprobaciones y **Larry** para revisar los diffs antes de preparar commits o una PR.
6. **Guarda las decisiones útiles en Brain** para recuperarlas en el siguiente trabajo.

> **Límite del primer arranque en la interfaz actual:** el lateral muestra proyectos ya registrados, pero todavía no ofrece un selector para configurar la carpeta raíz desde una instalación vacía. Si aparece «Sin proyectos registrados todavía», el recorrido anterior no puede completarse desde esa pantalla. Es una carencia del onboarding pendiente de resolver antes de una distribución general.

### Atajos útiles

En macOS usa `⌘`; en Windows, `Ctrl` para los atajos indicados como `⌘ / Ctrl`.

| Acción | Atajo |
| --- | --- |
| Buscar sesiones, proyectos y herramientas | `⌘ / Ctrl + K` |
| Activar o salir de Focus | `⌘ / Ctrl + .` |
| Mostrar u ocultar el panel de herramientas | `⌘ / Ctrl + J` |
| Abrir Ajustes | `⌘ / Ctrl + ,` |
| Abrir el centro de control | `⌘ / Ctrl + Mayús + X` |

## Tus datos y tus permisos

Los ajustes, proyectos, sesiones y la memoria se guardan localmente en SQLite, dentro del directorio de datos de la aplicación:

- **macOS:** `~/Library/Application Support/com.filigranas.ide`
- **Windows:** `%APPDATA%\com.filigranas.ide`

La aplicación trabaja sobre archivos y repositorios de tu equipo. Las conversaciones con agentes y las integraciones conectadas se comunican con sus respectivos servicios: los datos locales no implican inferencia local. Revisa qué contexto compartes y las autorizaciones de cada operación. La publicación y el merge en GitHub tienen aprobaciones separadas.

En los flujos que comparten carpeta y rama, el reparto de archivos coordina a los agentes mediante instrucciones; no equivale a aislamiento del sistema operativo. Las funciones de sandbox requieren su configuración específica.

## Desarrollo

Para ejecutar el código actual necesitas:

- **Node.js 26** y **pnpm 11.13.1**, fijado en `package.json`.
- **Rust estable** mediante `rustup` y **Git 2.38 o posterior**.
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Windows:** Visual Studio Build Tools con «Desarrollo para el escritorio con C++» y WebView2.

```sh
git clone https://github.com/ProyectoGT/filigranas-ide.git
cd filigranas-ide
pnpm install --frozen-lockfile
pnpm app
```

Si utilizas Corepack, `corepack enable pnpm` activa el gestor declarado por el proyecto. `pnpm app` arranca Tauri con recarga en caliente: los cambios de interfaz se actualizan al guardar y los de Rust recompilan la aplicación.

`pnpm app` usa el perfil de desarrollo `com.filigranas.ide.dev`. Su base SQLite, bloqueo de instancia y datos locales están separados del perfil instalado `com.filigranas.ide`; en macOS, la base de desarrollo queda en `~/Library/Application Support/com.filigranas.ide.dev/filigranas.db`. Empieza vacío: no se copian ni migran los datos de uso diario. Ejecuta las pruebas con datos sintéticos.

En compilaciones de desarrollo, las actualizaciones automáticas de las CLI empiezan desactivadas; puedes activarlas expresamente en Ajustes. Las CLI instaladas, sus sesiones autenticadas y el llavero del sistema siguen compartidos: este perfil separado no es un sandbox de credenciales.

Para explorar la interfaz en el navegador:

```sh
pnpm dev
```

Abre la dirección que indique Vite. El navegador utiliza un núcleo simulado con datos de demostración; no ejecuta las operaciones nativas ni acredita una conexión real a los agentes.

### Comprobaciones

Ejecuta desde la raíz del repositorio:

```sh
pnpm build
pnpm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Las pruebas Rust marcadas `#[ignore]` requieren herramientas, servicios o credenciales externos; algunas consumen turnos de agentes. Consulta cada prueba y ejecútala por nombre cuando corresponda.

### Estructura del proyecto

Filigranas utiliza **Tauri 2, Rust, SQLite, SolidJS y TypeScript**, con Monaco y xterm.js para el editor y el terminal.

- `src/app/`: interfaz, estado y módulos de la aplicación; `src/ipc.ts` define el contrato con el escritorio y `src/mock.ts` el núcleo simulado.
- `src-tauri/src/`: comandos nativos, persistencia, proveedores e integraciones.
- `src-tauri/resources/`: instrucciones, skills y recursos incluidos.
- `tests/`: pruebas del frontend y de los contratos.
- `docs/`: especificaciones, decisiones y evidencias de validación.

## Estado y participación

La presencia de una función en el código no significa que todos sus recorridos estén certificados en cada sistema y proveedor. El [inventario de aceptación](docs/aceptacion-v1.md) conserva la evidencia de versiones anteriores; los [documentos de transformación](docs/transformacion/FILIGRANAS_2.0_PLAN_MAESTRO_DE_TRANSFORMACION.md) y el [estado de H4](docs/transformacion/H4_DOCUMENTO_MAESTRO.md) detallan la evolución y las comprobaciones pendientes.

Para comunicar un fallo o proponer una mejora, abre una [issue](https://github.com/ProyectoGT/filigranas-ide/issues) e incluye la versión, el sistema operativo, los pasos para reproducirlo y el resultado esperado. Antes de contribuir código, consulta las [instrucciones del proyecto](AGENTS.md). Evita incluir claves, tokens o conversaciones privadas en los informes.
