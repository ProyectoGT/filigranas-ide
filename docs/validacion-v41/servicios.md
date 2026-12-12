# Validación v4.1 — núcleo de servicios (RF-15, CA-02/04/08)

Fecha: 12 de diciembre de 2026. Base: `origin/main` en `8026266`. Refs #173 y #171.

## Alcance

Esta validación cubre la propiedad y el ciclo de vida del runtime de servicios existente (`src-tauri/src/services.rs`, comandos `services_list`, `service_save` y `service_action`). Quick Run completo queda fuera: botón único, detección de comandos y puertos, vista previa, recarga en caliente y envío de errores al chat siguen pendientes.

## Resultado

No se reprodujo ningún fallo de propiedad ni de ciclo de vida. El código de ejecución no cambia. Solo se separó el cuerpo de cada comando en una función que recibe la base de datos y el registro de procesos. Así las pruebas ejercitan la lógica real de los comandos sin replicarla ni comprobar el texto fuente.

## Evidencia

Pruebas privadas del módulo con dos proyectos temporales (`alpha` y `beta`) en una carpeta raíz desechable, SQLite en memoria y procesos propios. Cada servicio deja un proceso nieto en su grupo, para comprobar la limpieza del árbol completo:

| Requisito | Prueba | Resultado |
|---|---|---|
| Dos proyectos con servicios web y API, mismo nombre en ambos | `lifecycle_stays_with_the_owning_project_and_service` | Pasa |
| Arrancar dos veces más no crea otro proceso | Mismo PID, mismo nieto y una sola línea de registro | Pasa |
| Stop solo afecta al servicio dueño | Web de `alpha` y su nieto mueren; la API de `alpha` y los servicios de `beta` mantienen PID | Pasa |
| Restart solo sustituye al servicio dueño | API de `beta` con PID nuevo y el anterior muerto; el resto sin cambios | Pasa |
| Logs y salida pertenecen a su servicio | Cada registro contiene solo su dueño y `PORT`; tras reiniciar, solo la nueva ejecución | Pasa |
| Un proyecto no controla servicios de otro | Stop con el id de `alpha` desde `beta` se rechaza y no aparece en su lista | Pasa |
| Cierre y limpieza reales sin tocar procesos ajenos | `shutdown` mata servicios y nietos; un `sleep` externo sigue vivo | Pasa |
| La configuración no se sobrescribe durante la ejecución | `configuration_is_locked_while_running_and_failures_are_reported`: editar y eliminar en ejecución se rechazan y el comando persistido no cambia | Pasa |
| Los errores no simulan éxito | Salida 7 queda en `failed` con su código y su salida; id desconocido y proyecto inexistente devuelven error | Pasa |

Mutaciones de control, ejecutadas y revertidas: sin `kill_tree` en Stop, con Start duplicando procesos o guardando sin exigir parada, la prueba correspondiente falla.

## Comandos

- `cargo test --locked --lib services::` (3 pruebas, pasan)
- `cargo clippy --locked --all-targets` (sin avisos)
- `pnpm install --frozen-lockfile` y `pnpm build` en la raíz

## Límites

- Solo Unix. La ruta de Windows (`taskkill /T`) no se ejecutó.
- Un proceso que cree su propio grupo o sesión (`setsid`, demonios) queda fuera del grupo que se detiene.
- Cuando un servicio termina por sí solo, se señala su grupo justo después de recogerlo. En teoría, si el grupo ya está vacío y el PID se reutiliza al instante como líder de otro grupo, la señal podría alcanzarlo. No se reprodujo, y evitarlo exige otro mecanismo de espera fuera de este encargo.
- Sin aplicación nativa ni `.app`: la validación es del runtime en Rust, no de la interfaz.
