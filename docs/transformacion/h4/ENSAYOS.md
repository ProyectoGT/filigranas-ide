# Ensayos reales de H4

Todo se lanza con `node scripts/h4/ensayo.mjs <orden>` desde la raíz, tras `pnpm install --frozen-lockfile`. Sirve en Windows y macOS.

Usa siempre el perfil aislado `com.filigranas.ide.cert`; rechaza cualquier otro. El código solo existe en compilaciones de depuración con la feature `cert-tool`, así que no entra en la aplicación publicada.

| Orden | Qué hace | Estado |
|---|---|---|
| `preparar` | Compila y crea el perfil de ensayo | Probada en Windows |
| `dokploy <cert-id> <url>` | Pide el token sin mostrarlo, lo guarda en el llavero y da de alta la instancia | Probada en Windows con un token sintético |
| `cloudflare <cert-id>` | Pide el token sin mostrarlo y lo guarda en el llavero | Probada en Windows con un token sintético |
| `abrir` | Abre la app con ese perfil | — |
| `borrar` | Borra las credenciales y el perfil de ensayo | Probada en Windows |
| `probar-tokens` | Autoprueba con tokens sintéticos; borra el perfil de ensayo al acabar | Probada en Windows |
| `sonda` | Aislamiento de la vista previa de Studio | Superada en WebView2 y en WKWebView (runner `macos-15`) |
| `remote-host`, `remote-cliente` | Remote entre dos equipos | Superada en loopback |
| `recorrido <config.json>` | Recorrido completo hasta DNS y vuelta atrás | Sin ejecutar: faltan staging y zona |
| `turno-sbx` | Un turno real con Claude | **No ejecutar: gasto no autorizado** |

## Tokens de Dokploy y Cloudflare

1. `preparar`, una vez. No recompiles después: en macOS, el llavero solo deja leer al binario que guardó el token.
2. `dokploy cert-staging https://panel.ejemplo.test` o `cloudflare cert-zona`. El identificador empieza por `cert-` para no coincidir con los reales.
3. Al terminar, `borrar`, y revoca el token en el proveedor. Si `borrar` falla, elimina a mano las entradas `Filigranas IDE/dokploy/inst-cert-*` y `Filigranas IDE/cloudflare/cert-*` en el Administrador de credenciales o en Acceso a Llaveros.

El token solo se acepta desde un terminal interactivo: nunca por argumentos, variables de entorno, tuberías o registros.

## Remote entre Mac y Windows (`T56`–`T66`)

Los dos equipos, en la misma red privada. Abrir el puerto 47615 en el firewall exige autorización previa.

1. En el anfitrión: `remote-host`. Muestra una invitación de un uso que caduca a los 5 minutos.
2. En el otro equipo: `remote-cliente`; pega la invitación.
3. Repite con los papeles cambiados.

Comprueba invitación de un uso, permisos por rol, archivos confinados y versionados, 100 acciones (p95 ≤ 250 ms), 5 cortes de conexión (≤ 5 s), reenvío sin duplicar y revocación. Guarda un JSON sin direcciones ni claves en la carpeta temporal. Usa claves temporales, no el llavero.

A mano, con la app y cuando existan las pantallas: cerrar la ventana del anfitrión (`T60`), terminales con un solo escritor (`T59`), desconectar la Wi-Fi y suspender el equipo (`T61`).

## Recorrido completo

Requisitos: Dokploy en staging verificado (#153), zona de ensayo con TLS Full (Strict), `sbx` y una PR abierta en un repositorio de ensayo con la CI en verde. El registro DNS debe existir antes, porque la vuelta atrás restaura su valor. El guion comprueba todo primero y se detiene si falta algo.

```json
{
  "root": "C:/ensayo", "project": "C:/ensayo/app", "workspaceId": "ws:1",
  "repo": "cuenta/repo-de-ensayo", "pr": 1, "headSha": "<40 caracteres>",
  "previousSha": "<40 caracteres>", "rollbackId": "<id en Dokploy>", "dokployLinkId": 1,
  "connectionId": "cert-zona", "zoneId": "<zona>", "recordType": "A",
  "recordName": "qa-h4.ejemplo.test", "beforeValue": "203.0.113.1", "afterValue": "203.0.113.2"
}
```

Cada despliegue y cada cambio de DNS piden aprobación en la ventana con el plan exacto. Un resultado incierto detiene el guion; nunca se repite a ciegas.

**No usa la receta `entrega_integrada`:** esa receta exige las puertas de Jev abiertas y un turno de agente completado, y ambas cosas están prohibidas ahora. El guion usa los mismos comandos que lanzaría una persona. La receta solo está probada con destinos simulados.

## Turno real con Claude en `sbx`

`turno-sbx` queda preparado, pero **no se ejecuta**: el usuario no autoriza gasto. Pide escribir una frase de confirmación, hace 1 turno sin herramientas con un tope de 0,05 USD y 120 s, usa un repositorio sintético, solo permite `api.anthropic.com:443` y borra la microVM al terminar o fallar. Además, exige que el usuario haya guardado antes un secreto `anthropic` en `sbx`.

## Credenciales en copias de seguridad

**Ninguna versión publicada guardó tokens de Dokploy o Cloudflare en SQLite:** se revisó todo el historial de Git y las claves solo aparecen en H4. La protección es preventiva.

- **Al arrancar,** la base viva y cada copia `filigranas.db.pre-*.sqlite3` se revisan. Si hay un token, se guarda en el llavero y se comprueba; después se crea una copia limpia, se compara con la original y la sustituye.
- **Si algo falla,** la original queda intacta y se reintenta en el siguiente arranque. Un token distinto del vigente se guarda aparte, como `<nombre>.prev-<huella>`.
- **Base viva:** se compacta una vez y se vacía su WAL, para no dejar restos en páginas libres.
- **Permisos:** solo el usuario en macOS; usuario, SYSTEM y Administradores en Windows, sin herencia.
- **Restaurar:** cierra la app, aparta `filigranas.db` con sus `-wal` y `-shm`, y copia la de seguridad en su lugar. Los datos vuelven completos; el token se toma del llavero o se introduce de nuevo. Probado con el código de `main` v7.
- **Rotar:** consulta `legacyCredentials.status()`, crea un token nuevo en el proveedor, conéctalo, comprueba que funciona, revoca el antiguo y borra su entrada `.prev-*` del llavero.

Límites: no busca tokens que alguien haya pegado en un chat o una nota, y borrar un archivo no garantiza que sus bloques desaparezcan del disco.
