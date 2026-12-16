# Validación v4.1: publishing y distribución (RF-19, LAR-10, CA-11; Refs #173 #175 #170)

- **Referencias:** RF-19, LAR-10, CA-11 · Refs #173 #175 #170
- **Base:** `origin/main` @ `c7d4b42`
- **Alcance:** los scripts de `scripts/release/` y sus pruebas. No se tocaron `src/`, `src-tauri/` ni `.github/workflows/`.
- **Estado:** auditoría completa de los 14 scripts y cinco defectos reales corregidos, cada uno demostrado en rojo y después en verde. Quedan sin verificar (N/V) la publicación real en GitHub, la firma y la notarización de plataforma, Linux y la integración en la UI (ver [límites](#límites-nv)).

## Cómo se comprobó

Las pruebas son deterministas. No usan red, `gh`, `curl` ni GitHub. La API remota se sustituye por un doble en memoria que registra cada llamada (`reserve`, `create`, `upload`, `publish` y `pointer`). Así se puede afirmar que un fallo no produjo ningún efecto remoto. Los scripts Python se ejecutan con `python3` sobre ZIP, `tar.gz`, PE y SQLite generados por la propia prueba. Las firmas minisign usan claves Ed25519 efímeras.

| Suite | Pruebas | Resultado |
| --- | --- | --- |
| `tests/publishingRf19.test.ts` (nueva) | 13 | 13 correctas |
| `tests/publishing.test.ts` | 17 | 17 correctas (fixture ajustado: `latest.json` pasa a ser JSON con versión) |
| `tests/release.test.ts` | 12 | 12 correctas |
| `pnpm test` completo | 292 | 291 correctas, 1 omitida que ya existía (Chromium real, ajena a este trabajo) |

`pnpm install --frozen-lockfile` y `pnpm build` terminaron correctamente.

## Matriz de cobertura

| Requisito | Garantía | Script | Prueba |
| --- | --- | --- | --- |
| RF-19 · SHA exacto | Sin CI correcta sobre ese SHA en `main`, se rechaza. Con CI pendiente, espera un número limitado de intentos y no reintenta los fallos de código o API. | `validate-source.mjs` | `release.test.ts` (Development/Stable), `publishing.test.ts` (espera de CI) |
| RF-19 · SHA exacto | Stable solo promociona una candidata Development publicada. Si su tag se movió, se rechaza. | `validate-source.mjs`, `verify-public-release.mjs` | `release.test.ts` (Stable) |
| RF-19 · SHA exacto | El tag remoto apunta al commit validado antes de subir y antes de publicar. Si se mueve durante la subida, el borrador no se publica. | `publish.mjs`, `verify-upload.mjs` | `publishing.test.ts` (tag movido), `publishingRf19.test.ts` (tag movido durante la subida, tag irresoluble) |
| RF-19 · SHA exacto | `release-info.json` y `latest.json` empaquetados coinciden con el SHA, la versión y el canal validados **antes de** cualquier efecto remoto. | `publish.mjs` | `publishingRf19.test.ts` (procedencia empaquetada) **D1** |
| RF-19 · artefactos | La ejecución de origen es `release.yml` en `main`, lanzada a mano. La matriz es exacta (3 destinos) y los artefactos tienen digest y jobs de firma correctos. | `download-artifacts.mjs` | `publishing.test.ts` (procedencia de artefactos) |
| RF-19 · digest | Un asset remoto con otro SHA-256 o tamaño deja el borrador sin publicar y no mueve el canal. El reintento no sobrescribe ni borra. | `publish.mjs` | `publishingRf19.test.ts` (digest remoto), `publishing.test.ts` (assets distintos) |
| RF-19 · monotonía | Rechaza un canal con una versión igual o anterior, el cruce entre canales y una ejecución antigua que se adelanta a una nueva. | `channel-guard.mjs`, `check-monotonic.mjs` | `release.test.ts`, `publishing.test.ts` (guardia, intercaladas) |
| RF-19 · monotonía | La versión solo se deriva de un número de ejecución decimal canónico. | `prepare.mjs` | `publishingRf19.test.ts` (secuencias no canónicas) **D2** |
| RF-19 · sin efectos parciales | Un borrador interrumpido se reanuda sin duplicar la release ni el tag. La recuperación idéntica de una release ya publicada no sube, publica ni mueve punteros. | `publish.mjs` | `publishing.test.ts`, `publishingRf19.test.ts` (recuperación idéntica ×3) |
| RF-19 · recuperación | Solo reintenta un fallo de asignación de runner macOS. Se bloquea si la publicación pudo empezar, si existe un borrador o en el tercer intento. Para aplicar, `main` o la PR deben seguir en el SHA de la ejecución. | `recover-run.mjs` | `publishingRf19.test.ts` (2 pruebas) |
| LAR-10 | El tag no se confunde con la release: se reserva el tag del SHA y la release se crea como borrador. Solo se hace pública tras verificar todos los hashes y el tag. | `publish.mjs`, `verify-upload.mjs` | `release.test.ts` (borrador y hashes), `publishing.test.ts` |
| CA-11 · matriz | macOS arm64/Intel (`.app.tar.gz`, `.sig`, `.dmg`) y Windows x64 (`setup.exe`, `.sig`). Se rechaza un asset de más o de menos y una plataforma Linux en el manifiesto. | `manifest.mjs`, `verify-public-release.mjs` | `release.test.ts` (manifiesto), `publishingRf19.test.ts` (verificación pública) |
| CA-11 · firma y versión | minisign verifica el contenido y el comentario de confianza. Rechaza la versión firmada ajena, la clave ajena y las firmas cruzadas entre plataformas. | `verify-artifacts.mjs`, `verify-public-release.mjs` | `publishing.test.ts` (minisign), `publishingRf19.test.ts` |
| CA-11 · hash | `SHASUMS256.txt` cubre los 10 assets. Se rechaza un `.dmg` alterado y un paquete sustituido aunque se regenere `SHASUMS256.txt`, porque la firma no coincide. | `verify-public-release.mjs` | `publishingRf19.test.ts` |
| CA-11 · metadatos | El bundle macOS se comprueba por versión, identificador y arquitectura Mach-O. Se rechazan un `tar` truncado, un binario ausente y un `Info.plist` duplicado. En Windows se comprueban la arquitectura PE, la versión y un PE truncado. | `verify-package-metadata.py` | `release.test.ts` (PE), `publishingRf19.test.ts` |
| CA-11 · plataforma | Un destino fuera de la matriz vigente (Linux, Windows ARM o desconocido) se rechaza de forma explícita. | `verify-package-metadata.py`, `extract-artifact.py` | `publishingRf19.test.ts` **D3** |
| CA-11 · extracción | Rechaza traversal, symlinks, duplicados y procedencia mezclada. Un ZIP con CRC corrupto, JSON ilegible o una entrada ajena falla sin dejar extracción parcial. | `extract-artifact.py` | `publishing.test.ts`, `publishingRf19.test.ts` **D4** |
| CA-11 · A→B | El respaldo es privado (carpeta 0700 y archivos 0600) y el inventario no contiene texto de las conversaciones. La comparación detecta identidades perdidas y filas cambiadas. No sobrescribe evidencia previa. | `profile-snapshot.py` | `publishingRf19.test.ts` |
| CA-11 · A→B | Un perfil ausente o corrupto falla con un mensaje explícito y sin crear la carpeta de evidencia. Comparar sin inventario también falla de forma explícita. | `profile-snapshot.py` | `publishingRf19.test.ts` **D5** |

## Defectos encontrados y corregidos

Cada prueba nueva se ejecutó antes de corregir el código y falló: 6 de 13 en rojo. Después de la corrección, las 13 pasan.

| # | Defecto | Efecto | Corrección |
| --- | --- | --- | --- |
| D1 | `publishRelease` no comprobaba que `release-info.json` y `latest.json` correspondieran a la `info` validada. Además, `assertSourceTag(undefined)` fallaba con un `TypeError` genérico cuando el tag no se resolvía después de reservarlo. | Un llamador podía publicar una procedencia o un manifiesto de otro SHA o de otra versión bajo el tag validado. El fallo del tag no explicaba la causa. | `assertPackagedProvenance` se ejecuta antes de la guardia y de cualquier escritura remota. `assertSourceTag` tolera una referencia ausente y da el error explícito. |
| D2 | `prepare.mjs` aceptaba `RELEASE_SEQUENCE` como `1e3`, `0x10`, `014` o ` 14`, porque `Number()` los convierte. | La versión publicada se separaba del número de ejecución (`1e3` → `0.2.1000`), lo que rompía la monotonía y la relación con la ejecución de origen. | Solo acepta `^[1-9][0-9]*$`. La entrada inválida se rechaza antes de escribir ningún archivo. |
| D3 | `verify-package-metadata.py` enviaba cualquier destino que no fuera `apple-darwin` a la rama de Windows. | Un destino Linux o `aarch64-pc-windows-msvc` con un PE x64 válido pasaba como instalador verificado. | Lista cerrada de los tres destinos, con el error `Unsupported release target`. |
| D4 | `extract-artifact.py` no validaba el argumento de destino y dejaba archivos extraídos si el ZIP fallaba a mitad. | Con `../escape`, escribía fuera de la carpeta de salida. Un ZIP corrupto dejaba restos. | Lista cerrada de destinos y borrado de la carpeta del destino ante cualquier error. |
| D5 | `profile-snapshot.py` creaba la carpeta de salida antes de abrir SQLite. Si la base faltaba o estaba corrupta, quedaba una carpeta sin `inventory.json` y una traza de Python. | El reintento chocaba con «El destino ya existe» y `compare` fallaba con una traza. | Comprueba primero el origen, cierra las conexiones, borra la carpeta ante cualquier error y da un mensaje explícito. `compare` también da un mensaje explícito si falta el inventario. |

`recover-run.mjs` se reorganizó para hacerlo comprobable (`assessRecovery` y `assertRecoveryCurrent`), sin cambiar sus reglas.

## Revisado sin defecto

- **`channel-guard.mjs`:** las releases publicadas impiden avanzar a una ejecución antigua aunque su puntero no se haya actualizado. La recuperación idéntica (misma versión, SHA y canal) está permitida.
- **`check-monotonic.mjs`:** sigue la precedencia semver de prerelease.
- **`validate-source.mjs`:** exige CI `success` sobre `head_sha` exacto, rama `main` y evento `push` o `workflow_dispatch`.
- **`download-artifacts.mjs`:** ata la versión a `run_number`, el SHA a `origin/main` y la clave de verificación a la del updater configurado. También comprueba el digest del ZIP.
- **`verify-upload.mjs`:** exige un único borrador y todos los digests antes de publicar.
- **`verify-artifacts.mjs`:** exige exactamente una firma por destino.
- **`manifest.mjs`:** rechaza una matriz incompleta, una versión obsoleta y un asset vacío.

## Límites (N/V)

| Límite | Motivo |
| --- | --- |
| Publicación real en GitHub (staging o release pública), `gh`, CDN y bloqueo `filigranas-releases` | Prohibido usar red externa o publicar de verdad. La API se simuló con un doble en memoria. Los flujos `githubRemote`, `downloadArtifacts` y `verifyPublishedRelease` contra GitHub siguen sin verificar. |
| Firma y notarización reales de macOS (Developer ID, `notarytool`) y Authenticode de Windows | Hacen falta certificados y runners de plataforma. Solo se verificaron minisign del updater con claves efímeras y los metadatos de los paquetes. |
| Actualización A→B instalada | Prohibido crear o instalar `.app`. Solo se probó la herramienta de respaldo y comparación del perfil. |
| Permisos privados del respaldo en Windows | `profile-snapshot.py` aplica permisos POSIX `0o700` (carpeta) y `0o600` (archivos), que se verifican automáticamente en macOS y POSIX. En Windows `chmod` no restringe el acceso (el modo leído es siempre `0o666`). La restricción por ACL NTFS no está implementada ni verificada (N/V en Windows). La prueba solo comprueba los bits fuera de Windows. El resto de aserciones (inventario sin texto, no sobrescritura y comparación) se ejecuta en todas las plataformas. |
| Instalador Linux | Pendiente de **DEC-09**. Ahora un destino Linux se rechaza de forma explícita en lugar de declararse soportado. |
| Integración de Publishing en la UI (`Tools.tsx`) y su separación de Larry | Pendiente de **DEC-04**. `src/` queda fuera de este encargo. |
| Workflows (`release.yml`, `installers.yml`) | Fuera de la reserva. Solo se leyeron para confirmar cómo usan los scripts: `prepare.mjs` en el job `prepare` se ejecuta sobre el checkout del controlador y no sobre el SHA, y por eso no se le exige `HEAD == RELEASE_SOURCE_SHA`. |

## Comprobación de la release Development del 16 de diciembre

`node scripts/release/verify-public-release.mjs v0.2.81-dev.0` verificó los artefactos públicos para macOS arm64, macOS Intel y Windows x64, sus hashes y las firmas del actualizador. `release-info.json` vincula la versión a `0c53cbc8d2a2f6fb45e8525055c53f22659c3342`. El nuevo `main@b13467a` posterior a la #280 tiene CI correcta y queda pendiente una release construida desde ese SHA. [Release Development 0.2.81](https://github.com/ProyectoGT/filigranas-ide/releases/tag/v0.2.81-dev.0) · [CI de main](https://github.com/ProyectoGT/filigranas-ide/actions/runs/49881115239)

`Get-AuthenticodeSignature` devolvió `NotSigned` para el instalador Windows de esa release. La firma Tauri se verificó como parte del canal de actualización. Siguen pendientes la firma Authenticode del instalador, la comprobación de notarización macOS y la instalación y actualización nativas de la candidata H5.

La prueba de red `published_updater_downloads_all_targets` descargó y validó los tres destinos con el plugin real de Tauri. También comprobó que la versión actual evita descargas repetidas y que Stable ignora la prerelease de Development. El ensayo terminó antes de extraer o ejecutar los instaladores.

### Verificar las firmas de plataforma del paquete publicado

Ejecutar en Windows o macOS, con la etiqueta exacta de la candidata:

```sh
node scripts/release/verify-public-release.mjs v0.2.81-dev.0 --platform-signatures
```

La opción comprueba la firma Authenticode incluida en el instalador Windows o, en macOS, las firmas de los dos DMG, la evaluación de Gatekeeper y sus tickets de notarización. Se revisan los mismos archivos que pasan las comprobaciones públicas de procedencia, hashes y firmas del actualizador. El comando usa archivos temporales y devuelve un error si la plataforma o el instalador no pasan la comprobación. [Authenticode en PowerShell](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature?view=powershell-5.1) · [Firma y notarización en Apple](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)

En Windows, el control positivo con un ejecutable de Chrome con firma incluida pasó. El instalador publicado de Filigranas 0.2.81-dev.0 pasó la comprobación de descargas y firmas del actualizador y fue rechazado por Authenticode con `NotSigned`. Los 45 casos de las suites de distribución, incluida la comprobación simulada de ambos DMG, pasaron. Falta ejecutar la opción sobre los DMG desde macOS y verificar el binario instalado y la experiencia de instalación en ambas plataformas.

### Comprobar firmas en una candidata local

El verificador local lee `release-info.json` y la carpeta de los artefactos de una compilación
Stable. Con el destino en `TARGET` y su clave pública en `FILIGRANAS_UPDATER_PUBLIC_KEY`:

```sh
node scripts/release/platform-signature-proof.mjs release-artifacts
```

En Windows se pasa el ejecutable compilado en `RELEASE_NATIVE_BINARY`. Se verifican el NSIS
y el ejecutable con Authenticode. En macOS se verifican el DMG y el `.app` extraído del paquete
del actualizador con las herramientas nativas. Cada comprobante vincula los hashes de los
archivos examinados al destino, versión y controlador de compilación. La opción `--check`
coteja ese comprobante con los bytes de la carpeta de artefactos.

Se comprobó en Windows que el verificador acepta una firma Authenticode incluida y rechaza el
NSIS local sin firma. Las pruebas automatizadas simulan las herramientas de macOS y comprueban
que un cambio de contenido o procedencia invalida el comprobante. Queda pendiente ejecutar el
verificador en macOS sobre artefactos notarizados de Filigranas y activar su uso en publicación.

## Ensayo nativo de rotación en Windows

El ensayo construye tres instaladores NSIS de depuración: A (`0.2.901`), puente (`0.2.902`) y
B (`0.2.903`). Firma A y el puente con la clave efímera original y B con la nueva. A consulta el
canal de primera generación. El puente acepta las dos claves y consulta la segunda generación.
B conserva la clave nueva. Las claves privadas se mantienen en la memoria del proceso de
compilación. El manifiesto de artefactos contiene solo material público y sus huellas.

Desde la raíz del worktree de ensayo, con Node 26 y las dependencias de Rust disponibles
localmente, ejecutar:

```powershell
node scripts/validacion-v41/windows-h5-updater-build.mjs
```

El generador indica la carpeta temporal que contiene `packages.json` y los instaladores. Para
validar los saltos, instalar primero A bajo el nombre «Filigranas H5 actualizador» en un directorio
nuevo con `/S /D=<directorio-nuevo>`. El propio arnés arranca A y reserva el perfil relativo
`h5-updater-profile` junto a ese ejecutable.

```powershell
node scripts/validacion-v41/windows-h5-updater.mjs <ruta-a-packages.json> <ruta-a-filigranas.exe>
```

El recorrido comprueba el rechazo de la clave nueva antes de instalar el puente y el rechazo de
un paquete alterado. Usa el IPC de Filigranas para descargar e instalar las actualizaciones.
Comprueba el arranque en cada versión, el proyecto del perfil y la integridad SQLite de los
dos respaldos previos y de la base final. `rotation-evidence.json` guarda las comprobaciones y
las solicitudes al canal local. El canal de bucle local está limitado a la variante Windows de
depuración con la opción `h5-updater`, el identificador de ensayo y el perfil relativo indicado.

### Resultado en Windows x64

Se validaron las versiones incrustadas y las firmas de actualización de los tres NSIS. El
primer intento rechazó correctamente la clave desconocida y luego expiró al consultar de nuevo
el manifiesto local. Se desactivó el escaneo de dependencias de Vite en el arnés y se repitió
con los mismos instaladores en otra carpeta.

| Versión | Canal consultado | SHA-256 del NSIS |
| --- | --- | --- |
| A · 0.2.901 | `channel-stable` | `e9d30b60ed34ddb5b237df050f091790345d6ab0b0e1cf45b26a02928cd3fb0b` |
| Puente · 0.2.902 | `channel-stable-v2` | `2f922cbf18a0cd1dc548c7f4a9b805b2aa02e32cbd3e51ad69ba4969ae9ad41a` |
| B · 0.2.903 | `channel-stable-v2` | `06cf23bee2533bb605858b05a090201e6853fcbf13ff5c37b9381b797beae111` |

A rechazó B cuando se le ofreció directamente con la clave nueva y aceptó el puente firmado
con la clave original. Tras el reinicio, el puente consultó dos veces el manifiesto para
seleccionar la clave nueva y rechazó la descarga con un byte añadido. Instaló después el paquete
firmado correcto. B arrancó automáticamente, conservó solo la clave nueva y dejó de ofrecerse
como actualización. El registro de Windows y los metadatos PE confirmaron la versión B instalada.

El proyecto sintético reapareció tras ambos saltos. Los dos respaldos `pre-update` y la base
final devolvieron `ok` en `PRAGMA integrity_check` y conservaron la raíz del proyecto. Se
desinstaló la variante de ensayo, se verificó la retirada de su registro y se conservaron el
perfil sintético y `rotation-evidence.json` en la carpeta temporal.

La certificación H5 requiere repetir el recorrido con artefactos publicados y firmas de
plataforma, en Windows y macOS y con un perfil histórico de uso real.

## Evaluación Linux para H5 (HALL-149 / DEC-09)

La matriz que construye y verifica instaladores en esta revisión solo contiene macOS arm64, macOS Intel y Windows x64. Los jobs Ubuntu preparan la release, auditan dependencias y publican. El manifiesto y el verificador rechazan paquetes Linux. El frontend y parte del núcleo tienen rutas compatibles con Unix, incluido el lector de CPU y RAM de Linux. El almacén de credenciales del núcleo devuelve «Almacén seguro no disponible» en Linux, así que las integraciones que dependen de él tienen un requisito de implementación pendiente.

En el Ubuntu 22.04.3 x64 de WSL2 se confirmó WSLg y la ausencia de `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev` y `pkg-config`. Rust y Node tampoco se encontraron en el PATH del entorno de prueba. Se inventarió la distribución existente y no se instalaron dependencias. El proyecto necesita un banco de compilación con esas dependencias y un escritorio para verificar el arranque, el llavero, los terminales, la migración y el actualizador. [Prerrequisitos de Tauri](https://v2.tauri.app/es/start/prerequisites/) · [Distribución Debian con Tauri](https://v2.tauri.app/es/distribute/debian/)

Resultado de la evaluación: la candidata H5 de macOS y Windows conserva su matriz actual. La incorporación de Linux a la distribución sigue pendiente de DEC-09 y de una validación de escritorio real. Las ramas Linux de diagnóstico se conservan; su presencia acredita implementación parcial.
