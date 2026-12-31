# Relevo: papeles y opciones de reparto

Issues #402 y #404. PR #412 sigue abierta desde `feat/402-papeles`. Este worktree integró `origin/main` (#411) localmente; las correcciones de revisión aún no se publican.

## Hecho

- **Papeles (#402)**: fuera los nombres de persona. Orquestador, Planificador, Programador, Auditor, Tester y Documentador, más Investigador y Diseñador. Larry y Jev se quedan. Las claves internas no cambian (`pm`, `architect`, `senior`…), porque los datos guardados dependen de ellas.
- **Coolify** en lugar de Dokploy. `dokploy_delegated` y sus tablas solo sirven para abrir perfiles antiguos.
- **Opciones para Jev (#404)**, en `src-tauri/src/jev/opciones.rs`, `jev/mod.rs` (`choose_option`) y `delegate.rs` (`dispatch_delegation`).

## Opciones que decide Jev

Antes, al delegar, Jev solo elegía el proveedor (`provider_choice`). El esfuerzo se decidía aparte (`route`).

Ahora `delegar` admite `opciones`, de dos a cuatro. Cada una indica agentes y papel, sesión nueva o abierta, contexto, archivos, orden o paralelo, proveedor, modelo, nivel y esfuerzo.

1. El núcleo descarta las inviables, las que bajan del mínimo por riesgo y las que cambian lo fijado por el usuario.
2. Jev elige una de las restantes, con confianza mínima de 0,65.
3. Si no puede o no lo tiene claro, se usa la más barata que cumple y se dice.
4. La decisión queda en el diario como `D-EQUIPO`.

- El gasto se compara con la mediana de al menos ocho turnos del proyecto. Sin esa muestra consta como desconocido.
- A TypeSafe solo van categorías y tramos, nunca textos, rutas ni nombres. Hace falta volver a autorizar en Ajustes (`jev.opciones.v1`); hasta entonces se decide en local.
- En una opción con agentes en orden solo se envía el primero; el Orquestador delega el siguiente al terminar.
- `TOOLS_VERSION` es 11. Las llamadas sin `opciones` siguen funcionando.

## Falta

- Review independiente del nuevo HEAD antes de actualizar la PR.
- Aprobación de los textos de `politica.md` y `roles/documenter.md`; no se modificaron. Si difieren del documento único de reglas, manda ese documento.
- Probar la app nativa, una delegación real con `opciones` y una consulta real a TypeSafe; no se ejecutaron por el alcance de esta revisión.
- Rehacer la rama de prueba conjunta `test/400-401-402-registro-conjunta`: no incluye las correcciones actuales de #404.

## Comprobado en el relevo previo a #411

- Núcleo: 1084 pruebas pasan y falla una, `migracion_v8_tests::v7_to_v8_aborts_cleanly…`, que exige no ejecutar como root.
- `tsc` sin errores. En las pruebas de interfaz solo fallan la de Monaco y las de espera de cookies, que ya fallaban en Linux con `main`.

## Validación local de la revisión #412 (31 de diciembre de 2026)

- `origin/main` (#411, `0d94238c`) integrado con merge local `a7e6d1ef`; se conserva el formulario de hilo de #411 y el cambio no se ha publicado.
- Las opciones reutilizan el suelo de `routing.rs`, exigen rutas relativas normalizadas para paralelo y comparan solapamientos con la lógica conservadora de `work.rs` (incluye mayúsculas/minúsculas). Un modelo solo se ofrece a Jev si se confirma en el catálogo.
- El consentimiento explica el indicador paralelo y la categoría de cantidad de archivos; no se envían rutas ni contenidos. `D-EQUIPO` registra `actuar`, `sombra` u `observar` según la fuente. No cambian claves persistidas ni medidas del semáforo macOS.
- Verificado: instalación congelada; `tsc`; `pnpm build`; `pnpm test --test-concurrency=2` (695 correctas, 0 fallidas, 8 omitidas); `cargo test --manifest-path src-tauri/Cargo.toml --lib --locked --quiet` (1089 correctas, 0 fallidas, 35 ignoradas); `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings` sin avisos. Cargo usa `/Users/bilalwriach/repositorios/filigranas-ide-worktrees/.shared-cargo-target`.
- Sin app nativa, proveedor real, consulta de TypeSafe, push ni revisión externa del nuevo HEAD.
- Firma y hooks locales: no hay `commit.gpgsign`, clave ni `gpg`; el directorio de hooks contiene solo muestras. Se usó `git commit` normal como se indicó; `a7e6d1ef` y `72510c32` son commits sin firma. No se cambió la configuración.
