# Validación v4.1: Remote, emparejamiento y revocación (RF-22 · RF-29 · CA-08)

- **Fecha:** 2026-12-13
- **Base:** `origin/main` @ `c7d4b422221cf2a0e1cef65eb36e26d0917b0dea`
- **Rama:** `BilalGates/v41-remote-rf22`
- **Issues:** Refs #173 #170 (no se cierran)
- **Modelo efectivo:** Claude Opus 5.5 (`claude-opus-5-5`). El esfuerzo Medium viene del encargo y no se puede comprobar desde la sesión.
- **Alcance:** backend Rust (`remote_pairing`, `remote_host`, `remote_client`, `remote_tls` y `remote_tests`). Todo corre por loopback con mTLS, con perfiles y claves temporales. No se usan Tailscale, SSH externo, perfiles reales ni red externa, y no se crea ninguna `.app`.

## 1. Auditoría frente a RF-22

| Ámbito | Pieza | Estado |
|---|---|---|
| Invitación de un solo uso con caducidad de 5 min | `create_invite` / `accept_invite` (`remote_pairing.rs`): guarda el hash del código, consume la invitación dentro de una transacción `IMMEDIATE` y caduca con `now > expires_at` | Correcto. El borde exacto de 300 s se acepta y 301 s se rechaza. Una invitación caducada no se marca como consumida |
| Identidad del host | El cliente fija la huella SPKI de la invitación (`remote_tls`). `accept_invite` compara la huella en tiempo constante | Correcto. Un host suplantado no supera TLS |
| Identidad del dispositivo y protocolo | `verify_device` se ejecuta en `hello` y otra vez **en cada petición** (`Host::serve`). Un protocolo distinto se rechaza con `remote_incompatible` | Correcto |
| TLS mutuo | El servidor exige certificado de cliente. El cliente sin clave recibe `remote_auth_denied` y el HTTP en claro no recibe respuesta | Correcto (pruebas previas en `remote_tests.rs`) |
| Permisos por proyecto y rol | `Session::authorize` consulta el rol vigente en cada petición. `read` no puede escribir ni dar órdenes. `root()` vuelve a validar el proyecto con `workspace::project_path` | Correcto |
| Escape de rutas y archivos sensibles | `relative()` rechaza `..`, rutas absolutas, unidades, ADS, nombres de dispositivo, `~` y controles. `private_name` bloquea `.env*`, `.git`, claves y credenciales. `paths::inside_strict` rechaza enlaces | Correcto |
| `revoke_device_project` | Borraba solo la cadena recibida | **Defecto 1** (corregido) |
| Lease de escritor | `acquire_lease` fecha el lease. `current_lease` lo da por caducado a los 60 s | **Defecto 2** (corregido): el uso no renovaba el lease |
| Continuidad ante desconexión | El lease pertenece al dispositivo y no a la conexión. El PTY vive en el host y `Link` reconecta y reintenta las órdenes idempotentes | Correcto |
| Revocación de dispositivo | `revoke_device` marca `revoked_at` y libera los leases del dispositivo. `remote_device_revoke` corta solo sus conexiones (`Host::disconnect(Some(id))`) y la espera de `events`/`terminal.read` vuelve a comprobar el estado | Correcto |

### Defecto 1: la revocación de proyecto podía no surtir efecto sin avisar

`remote_project_grant` guarda la ruta normalizada por `workspace::project_path`, pero `remote_project_revoke` → `revoke_device_project` borraba solo la cadena recibida. Con otra grafía del mismo proyecto (barra final, `.`, enlace en la ruta) devolvía `Ok(())` y el equipo **conservaba el acceso y su lease**.

Corrección: `revoke_device_project` revoca la ruta recibida y además su forma normalizada, si el proyecto existe. Un proyecto ya borrado se sigue pudiendo revocar por su ruta guardada.

### Defecto 2: el lease de escritor caducaba en plena sesión

El lease solo se fechaba al adquirirlo y ningún cliente lo renovaba. Un titular que seguía escribiendo lo perdía a los 60 s: sus órdenes fallaban con `remote_lease_required` o `remote_lease_lost`, y otro equipo autorizado podía quitárselo a mitad de la sesión. Eso contradice RM-03 («un lease **sin uso** caduca»).

Corrección: `enqueue_remote_command` renueva `acquired_at` cuando el titular encola una orden nueva bajo su lease. La generación no cambia. Repetir una orden ya conocida, al reintentar tras perder el acuse, no cuenta como uso nuevo.

### Rojo → verde

Antes de corregir (mismas pruebas, código de `origin/main`):

```text
test remote_pairing::remote_rf22::writer_lease_is_renewed_by_use_and_expires_only_when_idle ... FAILED
test remote_pairing::remote_rf22::project_revoke_matches_the_normalized_project_path ... FAILED
assertion `left == right` failed: en uso a 1040   left: None   right: Some((1, 1))
assertion `left == right` failed: la revocación no surtió efecto   left: Some("control")   right: None
test result: FAILED. 6 passed; 2 failed
```

Después: `cargo test --lib remote` da 35 pruebas correctas, ninguna fallida y 3 ignoradas, que son las previas: el proceso anfitrión auxiliar y el ensayo manual LAN.

## 2. Pruebas añadidas

Las pruebas están en `src-tauri/tests/remote_rf22/` y se enlazan con `#[cfg(test)] #[path]`, así que `lib.rs` no cambia. `pairing.rs` es un submódulo de `remote_pairing` y `e2e.rs` de `remote_tests`, cuyo `HostProcess` reutiliza. Ninguna lleva `#[ignore]` y cada una crea y borra su propio directorio temporal.

| Prueba | Verifica |
|---|---|
| `pairing::invite_expires_exactly_after_five_minutes_and_unknown_codes_are_rejected` | Borde de 300 s; caducada no consumida; código inventado, `hostId` inválido, nombre vacío y clave desconocida rechazados |
| `pairing::repairing_a_revoked_key_starts_without_projects_or_leases` | Volver a emparejar una clave revocada empieza sin proyectos ni leases. Revocar un id inexistente devuelve un error |
| `pairing::project_revoke_isolates_device_and_project_and_frees_only_that_lease` | Rol inválido y proyecto vacío rechazados. Revocar `/r/demo` no toca `/r/demo-2` (mismo prefijo) ni a otro dispositivo, y libera solo ese lease. El equipo revocado ya no encola órdenes |
| `pairing::project_revoke_matches_the_normalized_project_path` | **Defecto 1.** Revocar con barra final quita el rol y el lease. El otro proyecto conserva su rol. Un proyecto borrado del disco se revoca |
| `pairing::writer_lease_is_renewed_by_use_and_expires_only_when_idle` | **Defecto 2.** Las órdenes cada 40 s mantienen el lease más allá de 60 s y el otro equipo recibe `remote_lease_busy`. Un reintento idempotente no renueva. Sin uso, el lease caduca y el otro equipo lo toma con la generación +1 |
| `e2e::rf22_project_revoke_cuts_that_project_at_once_and_keeps_the_link_and_other_grants` | Dos procesos y mTLS. `read` no escribe. Con acceso a dos proyectos no se cruza de uno a otro (`../secreto`) ni se lee `.env`/`.ENV.local`. Tras revocar, la siguiente petición por la misma conexión da `remote_project_forbidden` en sesiones, lectura y escritura. El enlace sigue `Connected`, el otro proyecto sigue visible y el archivo sigue intacto en el host |
| `e2e::rf22_the_writer_keeps_shell_and_lease_across_a_network_cut` | El host corta todas las conexiones. El cliente reconecta solo y escribe en el mismo PTY sin volver a pedir el lease. El otro equipo sigue con `remote_lease_busy` y lee la salida de antes y de después del corte |
| `e2e::rf22_revoking_one_device_hands_the_live_shell_to_another_without_losing_output` | Revocar el Mac lo pasa a `Revoked` en menos de 3 s, y tanto `projects` como `command` dan `remote_device_revoked`. El PC sigue `Connected`, toma el lease **al momento** (sin esperar el TTL), lee la salida previa del Mac en el mismo shell y escribe. En el host el Mac queda revocado y el PC no |

Las pruebas que ya existían en `remote_tests.rs` (emparejar, suplantación del host, idempotencia, latencia p95, corte y caída del host, archivos confinados, terminales con consentimiento y escritor único, descubrimiento y protocolos ajenos) siguen en verde sin cambios. Solo se añadió al anfitrión auxiliar la orden `ungrant`.

## 3. Matriz de cobertura RF-22 / RF-29 / CA-08

| Criterio | Cobertura | Evidencia |
|---|---|---|
| Invitación de un uso, caducidad, huella del host | Verificado (unidad + e2e) | `pairing::invite_*`, `remote_pairing::tests::invite_*` y `two_processes_pair_work_recover_and_revoke` |
| Rechazo de identidad desconocida y de protocolo no autorizado | Verificado (e2e) | `stalled_strangers_and_other_protocols_do_not_block_paired_devices` |
| TLS mutuo | Verificado (e2e, loopback) | Ídem y `two_processes_*` (host suplantado) |
| Permisos por proyecto y rol, aislamiento entre proyectos | Verificado | `pairing::project_revoke_isolates_*` y `e2e::rf22_project_revoke_*` |
| Escape de rutas y archivos sensibles | Verificado | `relative_paths_*`, `files_are_confined_versioned_and_verified` y `e2e::rf22_project_revoke_*` |
| `revoke_device_project` inmediato | Verificado, **defecto 1 corregido** | `pairing::project_revoke_matches_*` y `e2e::rf22_project_revoke_*` |
| Continuidad de sesión/PTY ante desconexión y reconexión | Verificado (loopback) | `e2e::rf22_the_writer_keeps_*`, `two_processes_*` y `terminals_*_outlive_the_client` |
| Traspaso de lease entre dos clientes sin matar el shell | Verificado: liberación explícita y revocación | `terminals_*` y `e2e::rf22_revoking_*` |
| Lease que no caduca en uso y sí en reposo | Verificado, **defecto 2 corregido** | `pairing::writer_lease_*` |
| Revocación de dispositivo: pérdida inmediata, sin pérdida de datos ni efecto sobre otros | Verificado (loopback) | `e2e::rf22_revoking_*` y `two_processes_*` |

## 4. Límites explícitos (N/V)

- **Continuidad física Mac–Windows (RM-06): N/V.** Todo se ejecutó por loopback en macOS. `lan_host`/`lan_client` siguen siendo el ensayo manual entre dos equipos y no se ejecutaron.
- **Linux: N/V.** No se ha compilado ni probado en Linux.
- **Tailscale y SSH externos: N/V.** Quedan fuera por el encargo (sin red externa).
- **Cliente UI remoto: N/V.** No se tocó el frontend. Ningún cliente renueva el lease por su cuenta: la corrección lo renueva con el uso en el host. Un titular que solo **lee** durante más de 60 s lo pierde, y ese comportamiento es intencionado.
- **Traspaso por desconexión sin liberar:** si el titular desaparece sin liberar ni ser revocado, el otro equipo espera hasta `LEASE_TTL_SECS` (60 s). No se cubre con una prueba e2e por su duración; la caducidad está cubierta en la prueba unitaria con reloj simulado.
- `src-tauri/src/remote_client.rs` y `remote_tls.rs` se auditaron sin cambios.

## 5. Verificación

| Orden | Resultado |
|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` | 721 correctas, 0 fallidas, 34 ignoradas (previas) |
| `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Sin avisos |
| `pnpm install --frozen-lockfile` y `pnpm build` | Correctos |
