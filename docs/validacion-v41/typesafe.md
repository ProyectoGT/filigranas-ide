# Validación v4.1 · TypeSafe como asesor T2 (RF-06)

**Base:** `origin/main @ 8026266` · **Fecha:** 2026-12-12 · **Refs:** #174
**Requisito:** RF-06 (TypeSafe: asesor externo T2, consumo independiente, presupuesto configurable y retorno a T0/T1) y CA-06 (T0/T1/T2 y presupuesto acumulado). CA-04 y CA-08 solo en lo que toca a degradación sin confirmar un efecto que no ocurrió y a revocación.

Esta validación usa asesores falsos y un transporte HTTP local. **No se ha llamado a la API real de TypeSafe**: `jev::real_acceptance::real_typesafe_personal_api` sigue ignorada. No es certificación con el proveedor real ni evidencia de encargos genuinos, no habilita G-OA3 y no cambia el estado de [OA_H3_EVIDENCIAS_G-OA3.md](../transformacion/OA_H3_EVIDENCIAS_G-OA3.md).

## Fallos reproducidos y corregidos

Cada fallo se reprodujo en el código anterior antes de corregirlo.

| Fallo | Reproducción | Corrección |
|---|---|---|
| El peldaño 2 de `orquestacion::turno` pasaba `tokens_t2_encargo: 0` en cada consulta | El tope del 2 % (OA-NF-05) nunca se alcanzaba de un turno a otro | `Necesidad.sesion`: `consultar` suma `cost_tokens` de las decisiones con `evidence.asesor` de todos los turnos de la sesión, aplicadas o no (`tokens_t2_sesion`) |
| `usadas_hoy` contaba solo `tier='T2'` | Con `tier='T2'`, `rf06_limite_diario_cuenta_intentos_no_aplicados` falla: los intentos no aplicados no consumían el límite diario | Cuenta también las decisiones con `evidence.asesor`, en total y por asesor |
| Contabilidad ilegible convertida en 0 | Con dos sumandos `i64::MAX`, `tokens_t2_sesion` devolvía 0 y se consultaba T2 (`tier=T2`, 1 llamada) | `tokens_t2_sesion` y `usadas_hoy` devuelven error ante fallo SQL, desbordamiento, suma no entera o negativa; `consultar` vuelve a T0 con motivo `contabilidad T2 ilegible (…): se aplica T0/T1 sin consulta externa` y cero llamadas. El peldaño 2 registra ese rechazo sin `asesor` |
| Respuesta 200 sin elección perdía su `usage` | `interpretar` con `usage` de 125 tokens devolvía `Err("sin elección")` y la consulta sumaba 0 | El error del trait pasa a `Fallo { motivo, tokens }`: el consumo observado se conserva en el resultado T0 y en el presupuesto. Sin `usage`, 0: no se inventa consumo |
| Confianza fuera de [0,1] aceptada | `confidence: 7.0` se aplicaba como T2 | `interpretar` y `Estructurado` la tratan como respuesta inválida (conservando `usage`); `consultar` no aplica una confianza fuera de [0,1] o no finita |

## Recorrido comprobado

| Caso | Resultado | Prueba |
|---|---|---|
| Varios intentos no aplicados agotan el límite diario; el siguiente se rechaza **antes** de consultar | Verde | `asesor::tests::rf06_limite_diario_cuenta_intentos_no_aplicados` |
| Presupuesto acumulado por sesión (aplicadas y no aplicadas, sin mezclar sesiones); al superar el 2 %, T0 sin consulta | Verde | `asesor::tests::rf06_presupuesto_acumulado_por_sesion` |
| Suma acumulada con el esquema real (`db::open`) | Verde | `orquestacion::tests::rf06_presupuesto_t2_acumulado_con_esquema_real` |
| Contabilidad ilegible (sin tabla, desbordamiento, suma no entera, negativa, límite diario ilegible): T0 explícito y 0 llamadas | Verde | `asesor::tests::rf06_contabilidad_ilegible_no_consulta` |
| Consentimiento revocado (`jev.routing.v2` en `local` o sin modelo) o `jev.t2` desactivado: no se construye TypeSafe ni se consulta | Verde | `asesor::tests::rf06_consentimiento_revocado_no_consulta` |
| Red caída, plazo agotado, llave bloqueada, 429 o respuesta no válida: T0, 0 tokens, sin un segundo asesor | Verde | `asesor::tests::rf06_red_caida_y_respuesta_incompleta_degradan_a_t0` |
| Respuesta 200 inválida con `usage`: T0 conservando los tokens, que cuentan en la sesión | Verde | `asesor::tests::rf06_respuesta_invalida_conserva_consumo` |
| Confianza 7.0, > 1, negativa, NaN o infinita: nunca T2 | Verde | `asesor::tests::rf06_confianza_fuera_de_rango_no_se_aplica` |
| Transporte HTTP local de H1 (cabeceras, cuerpo, sin redirecciones, credencial inválida) | Verde | `typesafe::tests::configures_and_applies_choice_over_the_wire` |

## Comandos

```sh
pnpm install --frozen-lockfile   # OK
pnpm build                       # OK
cd src-tauri && cargo test --lib jev::      # 77 passed, 0 failed, 2 ignored (credencial y API reales)
cd src-tauri && cargo clippy --lib --tests  # sin avisos
```

## Límites

- **No hay techo estricto de gasto.** El presupuesto se comprueba antes de cada consulta con el consumo ya registrado; no se reserva por adelantado. Una consulta que empieza por debajo del tope puede rebasarlo con sus propios tokens, y dos turnos simultáneos de la misma sesión podrían leer el mismo saldo.
- El «encargo» se mide como la sesión (`task_runs.session_id`) porque `jev_decisions.encargo_id` no se rellena todavía. El tope sigue calculándose sobre `plan.estimacion_tokens` del turno.
- El límite de 20 consultas al día es la constante `DIARIAS_MAX`: no es configurable.
- El consumo cuenta cuando la decisión queda registrada en `jev_decisions`; solo el peldaño 2 de la supervisión consulta T2. El enrutado de H1 (`jev::decide`) tiene su propio límite (`DAILY_ATTEMPTS`) y no se ha modificado.
- Si TypeSafe falla sin respuesta (red, plazo, 429, HTTP de error), no hay `usage` y se registran 0 tokens.
