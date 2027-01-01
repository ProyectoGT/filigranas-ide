# Relevo: Inicio, «Proyecto» y bienvenida

- Issue: #405.
- Rama: `feat/inicio`. Parte de `feat/registro-pantalla` (e5d4bdd1), que ya trae hilos y chat (#401) y el registro del proyecto. Sin PR ni merge.
- Estado: núcleo escrito; **interfaz sin empezar**. Nada de lo nuevo se ve todavía en la app.

## Diseño que manda

- Primera vuelta, aprobada en lista, filtro, pie y pantalla entera: https://claude.ai/artifact/J7DzStUhgKBr6FSjPbXRYh
- Segunda vuelta, 9 de 10 aprobadas: https://claude.ai/artifact/UE7rq9GY3cy2jceLdo2CCh
- Único cambio pedido por el usuario, en «crear»: «me mola, pero la barra no ha de ser tan grande, en altura». En el dibujo revisado medía 68 px con letra de 22; dejarla en unos 48 px con letra de 16.
- Lo que no está dibujado no se añade sin avisar al usuario, y ninguna función desaparece.

## Hecho (núcleo, `src-tauri/src/`)

| Archivo | Qué hace |
| --- | --- |
| `proyectos.rs` (nuevo) | `github_repos`, `project_remotes`, `browse_folders`, `projects_in`, `project_open_folder`, `project_clone`, `project_clone_cancel`. |
| `conexion_agentes.rs` (nuevo) | `agent_connect`, `agent_connect_status`, `agent_connect_cancel`: instalar e iniciar sesión en claude, codex, opencode y agy; `gh` solo se instala. |
| `workspace.rs` | Proyectos fuera de la raíz (ajuste `outside_projects`), `workspace_adopt`, raíz por defecto `~/repositorios`; `create_project` devuelve `Opened`. |
| `cli.rs`, `providers.rs`, `tools.rs`, `files.rs`, `project_identity.rs`, `lib.rs` | Apoyo a lo anterior y registro de los comandos. |

Contratos que necesita la interfaz:

- `Opened` = el `Workspace` de siempre más `path`. Lo devuelven `create_project`, `project_clone` y `project_open_folder`. **`src/ipc.ts` aún espera la forma antigua.**
- Evento `project-clone`: `{ phase: connecting | receiving | preparing, percent }`. Cancelar hace que `project_clone` falle con el texto exacto `cancelado`.
- Paso de un agente: `{ id, phase: checking | installing | browser | terminal | done | cancelled | error, message }`. Se consulta con `agent_connect_status`.
- `workspace_adopt(root, selected)` archiva los proyectos no elegidos; no toca sus carpetas.

## Falta (interfaz, `src/`)

1. `ipc.ts` y `mock.ts`: tipos, funciones y simulación de los comandos nuevos. Opción `?bienvenida` en `main.ts`, solo en desarrollo.
2. `next3/data/projects.ts`: al crear, clonar o abrir, cargar el proyecto, seleccionarlo y avisar «X, listo» con «Volver a Inicio».
3. `next3/views/Proyecto.tsx` (nuevo): barra única. Una ruta lista carpetas; un enlace o `dueño/repo` clona; un texto busca en GitHub y ofrece crear. Filtro por organización, progreso y cancelar, conectar GitHub con código, abrir y soltar una carpeta.
4. `next3/data/conexiones.ts` (nuevo): estado común de agentes y GitHub para la barra, la bienvenida y Ajustes. Si falta `gh`, instalarlo antes.
5. `next3/views/Bienvenida.tsx` (nuevo): agentes, GitHub, proyectos encontrados y aspecto. Solo en la app real, sin raíz, sin proyectos y sin haberla completado antes.
6. `next3/views/Home.tsx`: rehacer como lista (Te esperan, En marcha, En reposo, Hecho), con filtro, Ideas y Actividad plegadas. Conservar `homeKanban.ts` y los atributos `data-session`, `data-project` y `data-attention`. Estilos en `next3/inicio.css`; quitar los `.hv-*` que queden sin uso.
7. Accesos: «+» de `Sidebar.tsx`, «Proyecto» en `Palette.tsx`, ⌘⇧P en `Desk.tsx` y botón Conectar o Instalar en Ajustes (`Tools.tsx`).
8. Pruebas que habrá que adaptar: `primerArranqueCarpetaRaizMontaje`, `homeKanbanMontaje`, `deskPaletteSimpleMontaje`, quizá `cuentasMontaje`; también `tests/panelesSolapeFinal.mjs` y `scripts/validacion-v41/comparar-mockup-v4.mjs`. Añadir pruebas de la barra y de la bienvenida, y comparar con el dibujo en los dos temas.

## Cómo probarlo

```bash
pnpm install --frozen-lockfile
mkdir -p dist   # Tauri lo exige aunque no se compile la interfaz
cd src-tauri
cargo test --lib -- proyectos conexion_agentes workspace files project_identity
```

Resultado: 84 pruebas en verde y 1 omitida (31-12-2026, Linux). La única que falló en esa tanda se corrigió y se repitió sola con las de `proyectos`.

En Linux, la interfaz se prueba con `xvfb-run -a pnpm test`. Ya fallaban antes `cargasDiferidasMontaje` y `cookieStoreReadiness`; `editorSaltosMezcladosMontaje` falla a veces.

## Sin comprobar

- `pnpm build`, `pnpm test`, clippy y la batería completa de Rust con estos cambios.
- La app nativa, en Mac y en Windows.
- Instalaciones, inicios de sesión y clonados privados reales. No probarlos con las cuentas del usuario sin su permiso.

## Avisar al usuario al entregar

- El inicio de sesión de OpenCode termina en la terminal del sistema.
- Una carpeta sin Git no se puede abrir como proyecto.
- Los proyectos que no se elijan en la bienvenida quedan archivados.
