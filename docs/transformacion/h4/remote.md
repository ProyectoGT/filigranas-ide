# H4.2 · Remote

Cubre `HALL-062`, `HALL-063`, `HALL-162`, `HALL-187` y `RM-01..05`. `RM-06` queda pendiente de equipos reales.

## Decisiones

- **Transporte.** TLS 1.3 mutuo con claves Ed25519 fijadas (RFC 7250, claves públicas sin certificado). La invitación lleva la huella del host; el host reconoce a cada equipo por la suya. No hay autoridad certificadora, caducidad de certificados ni crates nuevos: `rustls` y `ring` ya estaban en `Cargo.lock`. El HTTP en claro con token y HMAC y su parser manual se eliminan; los dispositivos emparejados con ese sistema quedan revocados por la migración.
- **Runtime (ADR-T05, RM-04).** El proceso que tiene el cerrojo del perfil es el único dueño de SQLite, agentes, terminales y cola. Con el segundo plano activado (opt-in), cerrar la ventana la oculta y el proceso sigue como daemon. La bandeja ofrece «Abrir» y «Detener runtime…», que confirma si hay trabajo. Volver a abrir la app muestra la ventana del proceso vivo por un socket de loopback con testigo. `--background` arranca sin ventana.
- **Alcance de red.** Por defecto, loopback. `lan` es una acción explícita del usuario: escucha en `0.0.0.0:47615` y solo atiende direcciones privadas, de enlace local o CGNAT (Tailscale).
- **Descubrimiento.** UDP en el puerto 47615, solo con `lan`. El host contesta únicamente a quien ya conoce su huella; la respuesta da una dirección y la identidad la prueba TLS.
- **Kill-switch.** `revoke_and_stop` cierra el acceso, suelta leases y anula órdenes sin ejecutar. Volver a abrirlo es manual en el host. Remote no ofrece operaciones mutantes a Jev.

### Sin desacoplar

La ventana y el runtime comparten proceso. Un fallo del proceso, instalar una actualización o ⌘Q detienen los trabajos. Separar la interfaz en otro proceso exige llevar unos 250 comandos IPC a otro transporte; no se ha hecho. Tampoco hay arranque automático con el sistema ni inhibición de la suspensión.

## Implementado

| Área | Comportamiento |
|---|---|
| Emparejar | Invitación de un uso y 5 minutos; el equipo entra sin proyectos. Clave privada en el llavero. Caduca a los 90 días sin conectarse. |
| Autorizar | Dispositivo, proyecto y rol (`read`/`control`) se comprueban en cada petición. Revocar corta las conexiones abiertas. |
| Sesiones | Catálogo, instantánea y eventos vivos con cursor; si hay hueco, `resync`. Enviar, dirigir, cancelar y contestar permisos usan los servicios de la ventana local. |
| Órdenes | Clave idempotente: perder el acuse no repite el efecto. Tras una caída, lo que estaba en ejecución queda `uncertain`. |
| Terminales | Opt-in del host, rol `control` y lease de escritor de 60 s renovable. El usuario del host tiene prioridad mientras escribe. La política de órdenes mira la línea acumulada; es una barrera contra accidentes, no un aislamiento. |
| Archivos | Rutas relativas confinadas, sin enlaces, `.git` ni credenciales. Máximo 32 MB, huella SHA-256, sustitución atómica y conflicto si cambió la versión. |
| Límites | 32 conexiones, 8 sin autenticar (5 s), 8 por equipo, tramas de 8 MB. |

Fallos previos corregidos: los turnos remotos se guardaban sin tarea y la cola nunca los despachaba; cancelar o dirigir una sesión de Codex buscaba el ámbito equivocado; cancelar cerraba el turno y soltaba su lease antes de que parase el agente; una orden pendiente de antes de un reinicio podía ejecutarse en otro terminal con el mismo número.

En Windows, un terminal cuyo shell había terminado seguía figurando como abierto, porque ConPTY no cierra la salida. Ahora se retira en unos 250 ms. Lo destapó la CI: un Ctrl+C en los primeros milisegundos puede terminar `cmd.exe` mientras arranca.

## Probado automáticamente

`cargo test --lib remote` arranca el host en otro proceso, con su perfil y su clave, y lo usa desde el proceso de pruebas por loopback.

- Suite completa de Rust en Windows, con la base `cd56944`: 573 correctas, 0 fallos y 23 ignoradas (una es el proceso anfitrión auxiliar). Clippy sin avisos.
- JavaScript: 175 de 176. Falla la extracción ZIP de `publishing.test.ts` porque este equipo no tiene `python3`; no toca Remote.
- 200 acciones entre procesos por loopback: p50 2,6 ms y p95 3,5 ms. Recuperación tras un corte, 118 ms; tras reiniciar el host, 79 ms (objetivo: 5 s). Revocación, 126 ms.
- Cubierto: invitación de un uso, desconocidos que bloquean la conexión, cambio de dirección del host, clave idempotente, lease único, terminal que sobrevive al cliente, rutas confinadas y conflicto de versión.

## Comprobado en ejecución real

8 de diciembre de 2026, Windows 11. Dos Filigranas reales (compilación de desarrollo de esta rama, identificadores, perfiles y claves distintos) conectadas por `127.0.0.1` y manejadas por su IPC desde un guion, porque aún no hay pantallas.

| Comprobación | Resultado |
|---|---|
| Emparejar y reutilizar la invitación | Emparejado; el segundo uso se rechaza |
| Proyectos antes de conceder permiso | Ninguno |
| Terminal sin opt-in / escribir sin lease | Rechazados |
| Cerrar la ventana del host | Mismo proceso vivo; el mismo shell responde al cliente |
| Volver a abrir la app | Reaparece la ventana del mismo proceso; la segunda instancia sale con código 0 |
| Descargar y subir un archivo | Correcto, con huella verificada |
| Subir con versión antigua / salir del proyecto | Rechazados |
| 100 acciones de app a app | p50 9,6 ms y p95 16,0 ms (objetivo: 250 ms) |
| Revocar | Cliente desconectado en 128 ms; la siguiente petición se rechaza |

Credenciales, perfiles y proyecto de prueba se borraron al terminar.

## Pendiente y bloqueantes

- **RM-06 / T56, T62, T64 y T101:** no hay un Mac accesible desde este equipo. Nada de lo anterior certifica Mac–Windows.
- **LAN real:** no se ha escuchado fuera de loopback ni se ha tocado el firewall; requiere autorización. La difusión UDP y los 250 ms en LAN están sin medir.
- **Interfaz:** `src/app/**` es de Contraluz VI (PR #148). Están los contratos `remotePairing`, `remoteHosts` y `hostRuntime` en `src/ipc.ts`, sin pantallas.
- **Turno remoto con proveedor real:** no se ha gastado cuota; la prueba comprueba el encolado único, no la respuesta de un agente.
- **Fuera de este incremento:** enviar al PM en remoto, Git y diff, Studio, reenvío de puertos para previews y editor remoto integrado (`RM-05` parcial).
