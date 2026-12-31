# Relevo: papeles y opciones de reparto

Issues #402 y #404. Todo está en `feat/402-papeles`, sin PR ni fusión.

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

- Aprobación del usuario: `politica.md`, `roles/documenter.md` y la frase nueva del consentimiento en `Cuentas.tsx`. Los textos de los agentes se aprueban en el documento único de reglas; si difieren, manda ese documento.
- `cargo clippy` y revisión independiente de los cambios de #404.
- Probar la app nativa, una delegación real con `opciones` y una consulta real a TypeSafe.
- Rehacer la rama de prueba conjunta `test/400-401-402-registro-conjunta`: no incluye #404.

## Comprobado

- Núcleo: 1084 pruebas pasan y falla una, `migracion_v8_tests::v7_to_v8_aborts_cleanly…`, que exige no ejecutar como root.
- `tsc` sin errores. En las pruebas de interfaz solo fallan la de Monaco y las de espera de cookies, que ya fallaban en Linux con `main`.
