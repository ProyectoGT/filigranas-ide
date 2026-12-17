<!--
Título: <tipo>(<alcance>): <descripción en imperativo, minúscula, sin punto> (#<issue>)
Tipos: feat, fix, refactor, docs, test, build o chore.
Escribe en español. No incluyas secretos, rutas personales ni datos de clientes.
-->

## Issue

<!-- Closes #n solo si se cumplen todos los criterios de aceptación; si queda alguna validación, Refs #n. -->

## Qué cambia y por qué

<!-- El objetivo y la justificación técnica: por qué esta solución y no otra, en dos o tres frases. -->

## Cambios principales

- 

## Zona afectada

- [ ] Interfaz (`src/`, `public/contraluz/`)
- [ ] Núcleo Rust/Tauri (`src-tauri/`)
- [ ] Comandos nuevos o cambiados del núcleo (nómbralos abajo)
- [ ] Datos guardados o migraciones
- [ ] Permisos, credenciales o acceso a red
- [ ] Documentación o CI

<!-- Comandos del núcleo nuevos o cambiados: -->

## Fidelidad con Contraluz

<!-- Solo si toca la interfaz. -->

- [ ] No se edita el CSS ni el guion del Artifact (`src/contraluz/contraluz.css`, `public/contraluz/especimen.js`)
- [ ] `node tests/fidelidad/comparar.mjs`: todos los estados idénticos
- [ ] Lo nuevo usa el marcado y las clases del Artifact (CSS propio solo en `src/puente/nativo.css`)
- [ ] Capturas antes y después (adjúntalas aquí)

## Pruebas

- [ ] `pnpm build`
- [ ] `pnpm test`
- [ ] `cargo test --locked --manifest-path src-tauri/Cargo.toml`
- [ ] `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- [ ] Probado en la app de escritorio: macOS / Windows (indica cuál y qué se probó)

<!-- Qué se comprobó a mano y con qué resultado. -->

## Riesgos y posibles regresiones

<!-- Qué puede fallar y cómo deshacerlo si hace falta. -->

## Validaciones pendientes

<!-- Lo que no se ha comprobado todavía (ventana nativa, macOS, credenciales externas). Si hay algo, usa Refs y no Closes. -->

## Code review

<!-- Quién revisó (persona, Copilot o agente y modelo en un contexto limpio) y enlace a sus hallazgos.
Una CI verde no sustituye la review. No se integra sin review independiente ni sin autorización del usuario. -->
