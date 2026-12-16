# CI y actualizaciones de Filigranas

Procedimiento actualizado el 5 de diciembre de 2026. Repositorio público: `ProyectoGT/filigranas-ide`. Evidencia y límites de la reparación en [Publicación del 5 de diciembre](publishing-2026-12-05.md).

## Funcionamiento

CI (`ci.yml`) valida automáticamente cada PR y cada push a main en macOS y Windows: TypeScript, Vite, pruebas Node, Rust, Clippy, sintaxis de Actions y auditorías de dependencias. También puede ejecutarse manualmente. Cancela validaciones sustituidas de la misma PR/rama; no comparte exclusión con publicación. Los nombres de los checks obligatorios se conservan.

La compilación firmada vive en el workflow reutilizable `installers.yml`: macOS arm64, macOS x86_64 y Windows x86_64 NSIS. Solo recibe SHA, canal y secuencia del orquestador `release.yml`; conserva el entorno `release-signing`, las pruebas completas, la firma Tauri, la comprobación de versión firmada y codesign. Intel se compila desde Apple Silicon; su ejecución nativa sigue requiriendo un equipo Intel. Los artefactos de Actions se retienen treinta días. Las cachés separan OS, target, toolchain y lockfile, con claves por revisión y restauración compatible.

Release se ejecuta **solo bajo demanda desde main**. Development toma el último `origin/main` al comenzar la preparación si no se fija `revision`. Congela ese SHA y espera hasta veinte minutos si su CI está pendiente; una CI fallida, ausente o un error de API bloquean la solicitud. Una revisión explícita debe pertenecer a main y tener CI correcta sobre ese SHA exacto. Stable exige además un tag Development publicado, procedencia concordante, tag sin mover y descarga pública verificada de sus once assets, checksums y tres firmas Tauri. Se recompila ese código con versión Stable y se verifican sus firmas. Ni CI correcta ni un merge publican por sí mismos.

El esquema sigue siendo `0.2.RUN_NUMBER-dev.0` y `0.2.RUN_NUMBER`, con el contador histórico de `release.yml` compartido entre canales. No renombrar/recrear ese workflow ni reiniciar su contador sin migrar el esquema. Las versiones se ajustan solo en checkouts efímeros. Cada release conserva SHA, canal, PR, notas, manifiesto y `SHASUMS256.txt`.

La publicación conserva `release-publishing` y sus revisores. Se serializa globalmente con `cancel-in-progress: false` y la cola predeterminada de una pendiente, sin `queue: max`. Las solicitudes sin revisión se agrupan por canal/main: una activa y como máximo una pendiente, sustituida por la petición más reciente. Al empezar, la pendiente toma el main vigente. Las solicitudes con revisión explícita se agrupan por esa revisión/canal. El orden de la cola no se presupone. Bajo el bloqueo, antes de crear la release y otra vez antes de sustituir el manifiesto, se exige versión superior y continuidad del historial Git, o identidad exacta de versión/SHA/canal para una recuperación idempotente. Se inspeccionan también las releases publicadas aunque una ejecución anterior no alcanzara a mover el canal. Datos ausentes, errores de API o procedencia inconsistente bloquean la operación. Así una ejecución antigua no puede retroceder un canal aunque sea aprobada tarde.

La matriz contiene exactamente dos DMG, dos tar.gz macOS, un NSIS Windows y sus tres firmas. Antes de publicar se cotejan los tres ZIP con los digests de Actions, el workflow/run/SHA de procedencia, los jobs de firma correctos y la metadata individual de cada plataforma. Se verifican otra vez las firmas Tauri y su versión, Info.plist y arquitectura Mach-O; en Windows se comprueban los recursos de versión NSIS y, en el runner, el PE x64 del ejecutable nativo. El lanzador NSIS puede ser x86 aunque transporte la aplicación x64. macOS verifica codesign y la integridad del DMG.

El tag se reserva atómicamente sin mover refs existentes. Una release existente se encuentra mediante listado autenticado paginado, incluidos borradores. La recuperación conserva los bytes coincidentes, sube solo assets ausentes y rechaza hashes, tags o procedencias distintos. Solo permite retirar un asset `starter` de cero bytes de un borrador, residuo de una transferencia incompleta. No borra tags ni releases ni reemplaza paquetes versionados. Un manifiesto anterior válido conserva sus bytes; el nuevo usa una fecha determinista del commit.

Se cotejan los once digests antes de publicar el borrador, se descargan después los once assets sin autenticación y se verifican sus hashes. Solo entonces se actualiza y vuelve a descargar el puntero del canal. Una interrupción tras publicar se recupera con los mismos instaladores y aprobación, sin recompilar. No es una transacción atómica entre release y canal; ambos estados parciales se reconocen y recuperan bajo el bloqueo global.

### Publicación bajo demanda

1. Integrar mediante PR y esperar los tres checks de CI de **main** para el SHA elegido. Para una revisión anterior sin esa evidencia, no reutilizar checks de PR: validar mediante una CI de main o elegir una nueva revisión validada.
2. En Actions → Release → Run workflow, seleccionar `main` y `development`, dejando `revision` vacía: es el botón **Preparar Development**. Equivalente: `gh workflow run release.yml -R ProyectoGT/filigranas-ide --ref main -f channel=development`. Para fijar una revisión, añadir `-f revision=SHA_COMPLETO`. `RELEASES_ENABLED=true` sigue siendo requisito. No hay un worker permanente ni un disparador por merge.
3. Revisar las tres compilaciones y aprobar el entorno de publicación. Comprobar la prerelease, los once assets y el canal Development. Validar funcionalmente esa versión antes de promoverla.
4. Para promover: `gh workflow run release.yml --ref main -f channel=stable -f candidate=v0.2.N-dev.0`. Se publica una versión Stable nueva del SHA de la candidata, con aprobación propia. El campo revision no selecciona el código en este caso.
5. Si falla publicación, inspeccionar borrador, assets y puntero. Solicitar `gh workflow run release.yml -R ProyectoGT/filigranas-ide --ref main -f channel=development -f recovery_run=RUN_ORIGINAL`. La ejecución original debe estar terminada; sus tres artefactos deben seguir disponibles, no caducados y ser verificables. Se conserva su versión y se omiten los runners de compilación/firma. Una recuperación Stable requiere también su `candidate` original. La aprobación de `release-publishing` sigue siendo obligatoria. No ejecutar el controlador de publicación local para eludirla.
6. Para inspección sin escribir en GitHub: `node scripts/release/verify-public-release.mjs v0.2.N-dev.0`. Con los artefactos ya descargados, `publish.mjs --verify-only` verifica un reintento idéntico y falla si haría falta cualquier mutación. Las credenciales y variables de estos scripts se suministran por el entorno; no se guardan en la aplicación.

### Recuperación acotada de macOS

`timeout-minutes` limita ejecución, pero no garantiza el tiempo de adquisición del runner. Revisar jobs, anotaciones, cuotas de concurrencia y [GitHub Status](https://www.githubstatus.com/) antes de recuperar. No cambiar arquitectura ni pasar a un runner propio con credenciales como fallback improvisado.

`node scripts/release/recover-run.mjs RUN_ID` muestra un ensayo sin mutaciones. Solo propone jobs macOS fallidos sin runner asignado y con anotaciones explícitas de capacidad/adquisición. `--apply` solicita **un** reintento de ese job y sus dependientes, conserva las aprobaciones y limita la ejecución a tres intentos totales. No recupera workflows de publicación antiguos sin protección del canal, revisiones obsoletas de main, ejecuciones abiertas, fallos de código/seguridad ni publicaciones que pudieran haber comenzado. Un borrador existente también bloquea. Esperar al menos diez minutos y comprobar capacidad antes del segundo reintento; tras dos recuperaciones fallidas, escalar a GitHub y posponer la candidata. No hay bucle programado ni reintento de publicación.

Para limpiar cola, inspeccionar cada ejecución inmediatamente antes de cancelarla: jobs de publicación sin pasos iniciados y ausencia de borradores. Si publicar empezó, detener la limpieza y cotejar assets y canal. Cancelar solo las ejecuciones automáticas sustituidas o solicitudes abandonadas; nunca cancelar una publicación activa para liberar runners. La [auditoría del 4 de diciembre](ci-cd-2026-12-04.md) registra el saneamiento inicial.

La app consulta por HTTPS un manifiesto fijo por canal en las Releases channel-stable y channel-development. Solo acepta paquetes bajo el repositorio aprobado (ver Traslado a ProyectoGT). El plugin oficial verifica la firma al descargar y al instalar, incluida la versión firmada. Estable rechaza toda versión prerelease aunque aparezca en su manifiesto. El canal elegido se guarda en SQLite y empieza en estable.

Ajustes → Actualizaciones permite buscar, ver notas, descargar, posponer y autorizar instalación y reinicio. Hay consulta al arrancar y cada seis horas. La campana utiliza el centro de notificaciones de Trama. Las descargas verificadas permanecen en memoria durante la sesión. Reiniciar exige descargarlas de nuevo.

La instalación vuelve a comprobar turnos/tareas persistidos, Claude y agentes ACP abiertos, terminales, servicios, actualizaciones de CLI, comprobaciones externas, arranque de Codex, operaciones estructuradas de Codex y operaciones Git. Se bloquea el arranque concurrente de terminales/servicios y las reservas de nuevos turnos durante la instalación. Los procesos de agente abiertos pueden exigir cerrar su sesión aunque estén esperando entrada. Codex utiliza las reservas de turnos de SQLite para distinguir actividad de su servidor persistente en reposo. El actualizador conserva el identificador com.filigranas.ide, el directorio de datos y SQLite. Ejecuta un checkpoint WAL antes del reemplazo. Con archivos sin guardar en el editor la instalación queda pospuesta; cerrar la ventana o salir de la app con cambios pide Guardar, Conservar borrador o Descartar, y un borrador conservado se recupera al volver a abrir el archivo (no cubre caídas ni cierres forzosos).

## Traslado a ProyectoGT

El repositorio pasó de BilalGates/filigranas-ide a ProyectoGT/filigranas-ide. GitHub redirige las URL antiguas, pero esa redirección se pierde si alguien vuelve a crear BilalGates/filigranas-ide. La transición se hace en dos pasos para no dejar sin actualizaciones a ninguna versión instalada.

1. Hecho. La app consulta el manifiesto en ProyectoGT y acepta descargas de los dos orígenes (TRUSTED_ORIGINS en src-tauri/src/updates.rs). El manifiesto (scripts/release/manifest.mjs) sigue publicando URL de BilalGates, porque las versiones anteriores solo aceptan ese origen.
2. Cuando todas las instalaciones tengan una versión que acepte los dos orígenes, en el mismo cambio el manifiesto pasa a publicar URL de ProyectoGT y se retira BilalGates de TRUSTED_ORIGINS.

## Configuración de GitHub

Crear el entorno release-signing y el entorno release-publishing. Configurar revisores obligatorios en release-publishing durante el despliegue inicial. Conservar los revisores obligatorios. Development y Stable requieren solicitudes manuales; Stable requiere una candidata validada.

Configurar en el repositorio o en release-signing la variable UPDATER_PUBLIC_KEY con el contenido base64 de la clave pública generada por Tauri. La misma clave pública queda incorporada en plugins.updater.pubkey de tauri.conf.json. El cliente utiliza esa configuración también en compilaciones locales. FILIGRANAS_UPDATER_PUBLIC_KEY permite al workflow comprobar que su clave de verificación coincide con la incorporada en la app. Una discrepancia detiene la compilación publicable.

Guardar en release-signing los secretos siguientes.

| Nombre | Contenido |
| --- | --- |
| TAURI_SIGNING_PRIVATE_KEY | Clave privada de actualización Tauri, contenido completo |
| TAURI_SIGNING_PRIVATE_KEY_PASSWORD | Contraseña de esa clave, vacía si se creó sin contraseña |
| APPLE_CERTIFICATE | Opcional, certificado Developer ID Application con su clave privada en p12 codificado base64 |
| APPLE_CERTIFICATE_PASSWORD | Contraseña del p12 |
| APPLE_SIGNING_IDENTITY | Identidad Developer ID Application correspondiente |
| APPLE_ID | Apple ID para notarización |
| APPLE_PASSWORD | Contraseña específica de aplicación del Apple ID |
| APPLE_TEAM_ID | Equipo Apple Developer |

El par de claves se generó una sola vez fuera del checkout con pnpm tauri signer generate y se comprobó con una firma real y un rechazo tras alterar el archivo. Se custodia en ~/.config/filigranas/updater con directorio 0700, clave privada y contraseña aleatoria en archivos 0600. Conservar una copia privada segura en otro medio. No regenerarlo entre versiones. La pérdida de la clave impide actualizar las instalaciones que confían en ella. No añadir claves privadas, p12 ni contraseñas al repositorio. La firma Tauri es obligatoria. Para el uso personal solicitado, el workflow usa firma ad hoc mediante APPLE_SIGNING_IDENTITY=- cuando no se aporta identidad Apple. Verifica el bundle con codesign antes de subirlo. Gatekeeper puede bloquear la primera apertura y pedir aprobación en Ajustes del Sistema → Privacidad y seguridad. La firma Apple y la notarización se aplicarían al aportar el juego completo de credenciales Apple. Windows necesita firma Authenticode adicional para distribución sin advertencias de SmartScreen.

El token efímero de Actions tiene contents read salvo en el trabajo de publicación, que recibe contents write y pull-requests read. No se incorpora ningún token al cliente. Habilitar Actions y permitir las acciones fijadas por SHA. Las ramas deben requerir CI antes de fusionar. La variable de repositorio RELEASES_ENABLED debe valer true para habilitar la preparación y publicación. Con esa variable desactivada, CI sigue validando PR y main; la preparación de releases queda bloqueada.

La publicación comprueba de nuevo que el repositorio es público. Si pasa a privado, se bloquea. Las descargas privadas requerirían un servicio autenticado o URLs temporales y una decisión de distribución. Un PAT embebido en la app expondría el acceso. No cambiar el repositorio a público como mecanismo de despliegue.

## Preparación de la rotación Minisign (HALL-137)

La clave principal sigue en `plugins.updater.pubkey`. La compilación de transición puede incluir más claves públicas en la lista opcional `plugins.updater.rotationPubkeys`, con el mismo formato base64 que genera Tauri. La aplicación selecciona una clave incorporada por el identificador de la firma. Tauri comprueba después la firma del paquete y la versión incluida en el comentario firmado. Si la selección requiere volver a consultar el manifiesto, el cliente exige la misma versión, URL y firma en las dos lecturas. Una firma nueva también invalida una descarga anterior guardada en memoria.

Para preparar el primer corte, añadir `channelGeneration: 2` y `channelBridge: true` a `plugins.updater` en la versión puente, con la clave principal A y B en `rotationPubkeys`. Firmar esa versión con A. El puente consulta `channel-development-v2` o `channel-stable-v2`. El publicador verifica el manifiesto nuevo antes de mover el canal anterior al puente. Se puede recuperar el mismo corte tras un fallo de subida.

Publicar el puente de Desarrollo y promover esa candidata a Estable mientras el entorno de firma aún utiliza A. Tras verificar los dos manifiestos de cada canal, cambiar la clave y su variable pública en `release-signing` con la aprobación de publicación habitual. La siguiente versión mantiene `channelGeneration: 2`, elimina `channelBridge` y usa B como `pubkey`. La CI comprueba que B estaba incorporada en el puente y deja el canal anterior apuntando al puente. Una ejecución obsoleta no puede devolver el canal a una generación anterior. El canal Estable puede sembrar ambos manifiestos en su primera publicación, si nunca hubo una versión Estable previa.

Para verificar las descargas, seleccionar la generación y versión exactas en **Verify updater**. La comprobación obtiene la clave de firma del código del tag y verifica los bytes y la versión autenticada. Tras el corte se prueba el puente en el canal anterior y la versión nueva en su canal versionado. La prueba de instalación A → puente → B y reapertura de SQLite sigue siendo necesaria en macOS y Windows.

El ensayo local usa `cargo +1.100.0 test --locked --manifest-path src-tauri/Cargo.toml --lib updates::tests::updater_key_rotation_verifies_both_versions_with_the_real_plugin -- --exact`. Las claves públicas y las firmas en `src-tauri/tests/updater-rotation.json` corresponden a dos archivos de texto de prueba firmados con `tauri signer sign --app-version`. El ensayo ejecuta el plugin real con un servidor local y un identificador de versión simulado. La aceptación de H5 requiere además paquetes de aplicación firmados, instalación A→puente→B y reapertura de SQLite. [Documentación del actualizador Tauri](https://v2.tauri.app/plugin/updater/)

El 16 de diciembre de 2026 la prueba de Windows descargó dos cargas sintéticas con sus claves respectivas. Rechazó bytes alterados, una clave desconocida y una versión anunciada superior a la firmada. También detectó un cambio de manifiesto entre consultas. En GitHub, los tres destinos de Development `v0.2.81-dev.0` anunciaron el identificador de la clave principal incorporada. La URL pública de Stable devolvió 404 y GitHub no encontró la release `channel-stable`.

El ensayo local de publicación del 16 de diciembre pasó en Desarrollo y Estable con releases simuladas. El reintento reparó un manifiesto de puente interrumpido antes y después de retirar el anterior. El canal antiguo siguió ofreciendo el puente al publicar la versión firmada con B. Pasaron 48 comprobaciones de publicación y 6 pruebas Rust del actualizador. El verificador público cotejó el SHA, hashes y firmas de los tres destinos de Development `v0.2.81-dev.0` con la clave obtenida del tag de esa versión. El plugin real de Tauri también descargó y verificó los tres paquetes con la comprobación de versión firmada activada.

## Activación y primera instalación

1. Revisar e integrar los cambios mediante el flujo habitual del IDE. Configurar entornos, variables, secretos y protección de rama.
2. Activar RELEASES_ENABLED y fusionar una PR en main. Esperar CI sobre el SHA integrado y solicitar Development manualmente como se indica arriba. Revisar las tres compilaciones y firmas y autorizar release-publishing.
3. Revisar la prerelease v0.2.N-dev.0 y sus paquetes. Una app antigua sin plugin necesita instalar una primera compilación con actualizador. Reemplazar la instalación existente requiere la autorización expresa del usuario. No crear una segunda aplicación local.
4. Elegir Desarrollo en Ajustes para probar una actualización posterior de desarrollo. Descargarla y verificar la firma. Intentar instalar con un agente, terminal y servicio activos por separado. Debe posponerse sin perder la descarga.
5. Terminar procesos, guardar archivos y autorizar instalar/reiniciar. Comprobar versión nueva, proyectos, conversaciones, sesiones y reapertura de SQLite.
6. Ejecutar Release manualmente desde main con channel stable y candidate igual al tag de desarrollo validado. Se genera una nueva versión estable superior.
7. Comprobar en Estable que detecta esa versión y que ignora prereleases. Repetir Buscar actualizaciones usando ya la última versión.

No borrar los paquetes referenciados por manifiestos. Si hay que retirar una versión, publicar una versión corregida superior y actualizar el canal mediante el workflow. El mecanismo no permite downgrades automáticos.

## Evidencia y aceptación pendiente

Las pruebas locales cubren el versionado sincronizado, la matriz incompleta, las URLs por arquitectura y el rechazo de orígenes ajenos. Las suites habituales cubren migraciones y persistencia existentes. Las pruebas del generador usan archivos sintéticos y no acreditan una firma ni publicación real.

La prueba release_artifacts_verify permanece ignorada en la suite local porque requiere artefactos firmados y la clave pública. El workflow la ejecuta explícitamente antes de subir cada plataforma.

La comprobación del 5 de diciembre acredita las descargas públicas de la 70, sus hashes y firmas, y la detección/descarga por el plugin Tauri real para las tres claves de plataforma, sin instalar. La nueva candidata 71 y la integración del controlador tienen su estado fechado en la auditoría enlazada. La instalación/reinicio y persistencia de la aplicación empaquetada, la ejecución nativa Intel/Windows, notarización y Authenticode requieren aceptación propia. Requieren configurar credenciales y autorizar el reemplazo de la instalación habitual. pnpm tauri dev no acredita esa aceptación.

Fuentes consultadas el 27 de noviembre de 2026. [Cola de concurrencia de GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency). [Actualizador oficial Tauri](https://v2.tauri.app/plugin/updater/) y [firma y notarización macOS](https://v2.tauri.app/distribute/sign/macos/). La integración utiliza tauri-plugin-updater 2.14.1 y la CLI 2.12.4 fijada en pnpm-lock.yaml.


## Estado histórico de activación del 27 de noviembre de 2026

Este apartado conserva evidencia fechada; el funcionamiento vigente es el descrito al inicio y en la auditoría del 4 de diciembre.

- Actions habilitado y repositorio público, con permisos de administración comprobados.
- Entornos release-signing y release-publishing creados y restringidos a la rama main.
- release-publishing requiere aprobación de BilalGates, incluida la posibilidad de aprobar sus propias ejecuciones.
- Secretos TAURI_SIGNING_PRIVATE_KEY y TAURI_SIGNING_PRIVATE_KEY_PASSWORD cargados en release-signing. GitHub permite comprobar su existencia, pero no recuperar su valor.
- Variable UPDATER_PUBLIC_KEY configurada y comprobada contra la clave local. La clave pública también está en la configuración de Tauri.
- RELEASES_ENABLED está explícitamente en false.
- La firma de un archivo real de preflight se verificó con la clave pública. Una modificación del archivo fue rechazada. Esta prueba todavía no acredita la instalación de una aplicación.
- El ruleset activo main · CI obligatoria exige PR y los checks Desktop (macos-15), Desktop (windows-2025) y Dependency security. Sus nombres coinciden con CI. El resultado real de los nuevos workflows sigue pendiente antes de autorizar la publicación.
- La implementación está en el checkout local. GitHub todavía solo informa del workflow CI y no tiene Releases publicadas.
- La instalación actual utiliza com.filigranas.ide y versión 0.1.0. Se obtuvo un respaldo consistente de su SQLite con integrity_check correcto en /private/tmp/filigranas-before-updater-activation. Ese respaldo es local y privado.

El usuario ha decidido continuar sin Apple Developer por ahora. La alternativa preparada combina firma ad hoc para el bundle y firma Tauri para los paquetes de actualización. Una cuenta Apple gratuita tampoco permite notarizar. Developer ID y notarización quedarían como mejora futura para reducir las intervenciones de Gatekeeper. También se puede mantener la instalación manual de paquetes ad hoc revisados mientras se valida el actualizador. No se debe desactivar Gatekeeper globalmente.

## Prueba real A → B preparada

La prueba utiliza dos ejecuciones del workflow sobre el mismo commit integrado. El contador da versiones diferentes y evita introducir un commit artificial solo para probar la actualización.

1. Tras autorizar push y merge, integrar el código y comprobar CI en GitHub. Mantener RELEASES_ENABLED en false durante esa revisión. Inspeccionar el diff, la clave pública y la configuración de los entornos.
2. Con autorización expresa para activar y publicar, fijar RELEASES_ENABLED=true y ejecutar Release desde main con channel=development. Revisar las tres compilaciones, verificación de firmas y bundle macOS. El entorno release-publishing espera la aprobación del usuario. Esta es la versión A.
3. Descargar el paquete A. Verificar la firma Tauri, la versión firmada y codesign. Con autorización expresa, guardar los archivos, finalizar turnos y reemplazar la única instalación de /Applications/Filigranas.app. Aprobar su primera apertura en Privacidad y seguridad si macOS lo solicita.
4. Abrir A y comprobar proyectos, conversaciones, sesiones y datos. Seleccionar Desarrollo en Ajustes. Obtener un respaldo e inventario de referencia A con el script profile-snapshot.py.
5. Con la autorización correspondiente, volver a ejecutar Release desde main con channel=development. Confirmar que B tiene versión superior, el mismo origen previsto y firma válida. Aprobar su publicación y comprobar que el manifiesto development apunta a B.
6. En A, Buscar actualizaciones debe anunciar B en la campana. Comprobar notas y versión. Descargar B y verificar que la interfaz indica descarga verificada.
7. Intentar instalar con un terminal abierto, con un servicio, con un turno de agente activo y con un archivo sin guardar, por separado. La instalación debe quedar pospuesta. Terminar esos procesos y comprobar que la descarga sigue disponible.
8. Guardar los borradores. Finalizar todos los turnos, incluido el PM si está ejecutándose dentro de Filigranas. El usuario autoriza Instalar y reiniciar desde la interfaz. Un PM activo no debe eludir la protección de sesiones para instalar su propia actualización.
9. Tras reiniciar en B, comprobar la versión, proyectos y conversaciones visibles, y obtener un segundo respaldo. Comparar integridad, identidades y contenido de SQLite. Las diferencias de metadatos por cierre/reapertura se revisan explícitamente. Buscar actualizaciones debe indicar que ya se utiliza la última versión.
10. Comprobar que el canal Estable no anuncia B como actualización de desarrollo. La promoción a estable requiere su validación y autorización propias.

El script local scripts/release/profile-snapshot.py abre SQLite en modo lectura, realiza un respaldo consistente y genera inventarios con hashes. El respaldo contiene datos personales y debe permanecer fuera del repositorio con permisos privados. compare informa cambios y no declara automáticamente aprobada la migración.

Ejemplo de respaldo, usando una carpeta nueva cada vez.

```sh
python3 scripts/release/profile-snapshot.py snapshot --database "$HOME/Library/Application Support/com.filigranas.ide/filigranas.db" --output /private/tmp/filigranas-update-before-A
python3 scripts/release/profile-snapshot.py compare /private/tmp/filigranas-update-before-A /private/tmp/filigranas-update-after-B
```

La aceptación operativa exige observar realmente A → B con instalación y reinicio. Las pruebas de firma, compilación y configuración por sí solas dejan esta aceptación pendiente.


## Evidencia local de paquetes A y B

Se generaron, con autorización del usuario, dos paquetes reales macOS arm64 desde una copia del checkout con versiones sincronizadas 0.2.0-dev.1 y 0.2.0-dev.2. Ambos bundles pasaron codesign --verify --deep --strict y ambos archivos de actualización pasaron la verificación Tauri con su versión firmada. El rechazo de un archivo de prueba alterado también se comprobó. Los artefactos y su manifest.json están en /private/tmp/filigranas-packaged-preflight-6tvfaox0. El manifiesto registra el SHA base, la huella de los archivos del checkout y los hashes de cada paquete. Son candidatos de prueba locales.

La evaluación real spctl del bundle ad hoc devolvió rejected. Su identidad de bundle es com.filigranas.ide, arquitectura arm64 y Signature=adhoc. Esto confirma que el paquete necesita aprobación manual en macOS. La aplicación instalada conserva la versión 0.1.0 durante esta preparación. Todavía falta descargar una actualización por el plugin, autorizar su instalación, observar el reinicio y comparar el perfil después de la actualización.

## Presentación de releases y deployments

- Las descargas de producto usan tags `v<versión>` y el título `Filigranas <versión> · Development` o `· Stable`. Development siempre es prerelease; solo Stable puede marcarse como Latest.
- `channel-development` y `channel-stable` son referencias técnicas del actualizador. Su título empieza por «Actualizador» y sus notas aclaran que no son instaladores. Conservan sus tags y las URLs de `latest.json`.
- Se conservan las releases versionadas con paquetes: las instalaciones existentes y la procedencia de las actualizaciones pueden depender de sus URLs. No se renombran tags ni se reemplazan assets firmados para hacer limpieza visual.
- Los entornos `release-signing` y `release-publishing` organizan secretos y protecciones de distribución; no representan servicios desplegados. Los jobs usan `environment.deployment: false` para evitar registros de deployments. Se conservan las restricciones de rama, los secretos y los revisores obligatorios. Véase [GitHub: usar entornos sin deployments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#using-environments-without-deployments).
- El historial técnico de firma y publicación se consulta en Actions. Antes de retirar releases vacías, tags obsoletos o registros técnicos de deployments, se guarda un inventario externo y una copia de las referencias Git. No se eliminan los entornos ni sus protecciones.
