# H4.0 · Base común y Jev

## Implementado

- `integrations/`: contrato `ExternalCapability`, cliente HTTP, secretos en el llavero y pasos del esquema v8. Firmas en [COORDINACION_H4](../COORDINACION_H4.md).
- `integrations/operations.rs` ejecuta las operaciones externas de un Encargo. La receta fija el orden, `admission::admit_operation` decide y `automation_actions` guarda la reserva. No hay otro planificador, cola, runtime ni base de datos.
- Receta `entrega_integrada`: aislar → implementar → qa → ci → staging → dns → verificar. No contiene producción.
- Jev propone cada operación con una decisión `D-OPS`. Las fases con operación las ejecuta el runtime, sin agente.
- El PM usa `flow_integration` (`status`, `prepare`, `run`, `resume`, `cancel`). No puede aprobar, admitir encargos ni habilitar capacidades.
- El kill-switch global persiste la pausa y llama a `revoke_and_stop` en todas las integraciones, en paralelo y con 10 s de plazo. Si alguna no confirma, devuelve `automation_stop_unconfirmed` con la pausa ya activa. Revocar un proveedor detiene solo esa integración.
- Una tarea cuyo último Encargo exige sandbox no inicia ningún proveedor en el host (`sandbox_requerido`).

## Garantías

| Garantía | Cómo se aplica |
|---|---|
| Deshabilitada por defecto | Dos llaves: `jev_gate()` en código revisado y permiso del usuario por proyecto |
| Permisos | Jev en `on`, política activa, Encargo admitido, sin pausa ni revocación. Se comprueba al reservar y antes del efecto |
| Presupuesto | Un Encargo con el tope aprobado agotado no ejecuta operaciones |
| Reintentos | 4 intentos por operación y Encargo; 2 despliegues en staging |
| Idempotencia | Hash de encargo, operación, destino, commit y datos. Repetir la intención devuelve la misma acción |
| Aprobación | Un solo uso, 5 minutos, ligada a ese hash. Obligatoria para DNS |
| Resultado incierto | Una acción iniciada nunca se ejecuta otra vez; solo se consulta el destino |
| Commit | QA, CI, staging, DNS y verificación deben corresponder al mismo SHA completo |

## Probado automáticamente

Con SQLite real y destinos simulados: recorrido completo, aprobación DNS, CI en curso, resultado incierto, reanudación tras cierre, reanudación simultánea, cancelación con un efecto en vuelo, límites, cada autoridad que bloquea y kill-switch con integraciones que fallan o se cuelgan. El cliente HTTP se prueba contra sockets locales. La migración v7 → v8 se prueba con copia, restauración, idempotencia y fallo atómico.

## Comprobado en infraestructura real

Llavero de Windows: guardar, sustituir y borrar un elemento desechable de 1280 caracteres. Ningún recorrido se ha ejecutado contra destinos reales.

## Pendiente

- Las seis integraciones: el registro está vacío hasta incorporar sus PR y ninguna ha superado su puerta.
- Los encargos `sandbox` siguen cerrados: falta conectar `sandbox::verified_runtime` y un transporte de proveedor dentro de `sbx`.
- Interfaz: no hay pantalla para el kill-switch, el recorrido ni la aprobación mientras Contraluz VI conserve `src/app/**`. Los comandos IPC ya existen.
- Studio (`HALL-143`, `HALL-158`) y `G-H4`.
