# Validación v4.1 · TypeSafe como asesor T2 (RF-06)

**Base:** `origin/main @ 8026266` · **Fecha:** 2026-12-12 · **Refs:** #174
**Requisito:** RF-06 (TypeSafe: asesor externo T2, consumo independiente, presupuesto configurable y retorno a T0/T1) y CA-06 (T0/T1/T2 y presupuesto acumulado). CA-04 y CA-08 solo en lo que toca a degradación sin confirmar un efecto que no ocurrió y a revocación.

Esta validación usa asesores falsos y un transporte HTTP local. **No se ha llamado a la API real de TypeSafe**: `jev::real_acceptance::real_typesafe_personal_api` sigue ignorada. No es evidencia de encargos genuinos, no habilita G-OA3 y no cambia el estado de [OA_H3_EVIDENCIAS_G-OA3.md](../transformacion/OA_H3_EVIDENCIAS_G-OA3.md).

## Fallos encontrados y corregidos

| Fallo | Efecto | Corrección |
|---|---|---|
| El peldaño 2 de `orquestacion::turno` pasaba `tokens_t2_encargo: 0` en cada consulta | El tope del 2 % (OA-NF-05) nunca se alcanzaba de un turno a otro: el presupuesto no era acumulado | `asesor::tokens_t2_sesion` suma `cost_tokens` de las decisiones con `evidence.asesor` de todos los turnos de la sesión, aplicadas o no |
| `usadas_hoy` contaba solo `tier='T2'` | Las consultas hechas que volvían a T0 (fallo, confianza baja o respuesta fuera de las opciones) no consumían el límite diario: los intentos fallidos repetidos podían superar las 20 consultas al día | Cuenta también las decisiones con `evidence.asesor`, en total y por asesor |

Además, la interpretación de la respuesta de `/v1/systemone` se ha extraído a `interpretar` (sin cambiar su comportamiento) para probar las respuestas incompletas sin red.

## Recorrido comprobado

| Caso | Resultado | Prueba |
|---|---|---|
| Varios intentos no aplicados agotan el límite diario; el siguiente se rechaza **antes** de consultar | Verde | `asesor::tests::rf06_limite_diario_cuenta_intentos_no_aplicados` |
| Presupuesto acumulado por sesión (aplicadas y no aplicadas, sin mezclar sesiones); al superar el 2 %, T0 sin consulta | Verde | `asesor::tests::rf06_presupuesto_acumulado_por_sesion` |
| Suma acumulada con el esquema real (`db::open`) | Verde | `orquestacion::tests::rf06_presupuesto_t2_acumulado_con_esquema_real` |
| Consentimiento revocado (`jev.routing.v2` en `local` o sin modelo) o `jev.t2` desactivado: no se construye TypeSafe ni se consulta | Verde | `asesor::tests::rf06_consentimiento_revocado_no_consulta` |
| Red caída, plazo agotado, llave bloqueada, 429 o respuesta no válida: T0, 0 tokens, sin un segundo asesor | Verde | `asesor::tests::rf06_red_caida_y_respuesta_incompleta_degradan_a_t0` |
| Respuesta 200 incompleta: sin elección → fallo; sin confianza → 0, no se aplica | Verde | ídem |
| Transporte HTTP local de H1 (cabeceras, cuerpo, sin redirecciones, credencial inválida) | Verde | `typesafe::tests::configures_and_applies_choice_over_the_wire` |

La regresión se ha comprobado devolviendo `usadas_hoy` a `tier='T2'`: `rf06_limite_diario_cuenta_intentos_no_aplicados` falla (`asesor_tests.rs:152`).

## Comandos

```sh
pnpm install --frozen-lockfile   # OK
pnpm build                       # OK
cd src-tauri && cargo test --lib jev::      # 74 passed, 0 failed, 2 ignored (credencial y API reales)
cd src-tauri && cargo clippy --lib --tests  # sin avisos
```

## Límites

- Si TypeSafe responde 200 sin elección, el error descarta los tokens que informe `usage`: esa consulta cuenta para el límite diario, pero suma 0 al presupuesto del encargo. Conservarlos exigiría cambiar el contrato del trait `Asesor`.
- El «encargo» se mide como la sesión (`task_runs.session_id`) porque `jev_decisions.encargo_id` no se rellena todavía. El tope sigue calculándose sobre `plan.estimacion_tokens` del turno.
- El límite de 20 al día es la constante `DIARIAS_MAX`: no se ha añadido un ajuste configurable.
- Solo el peldaño 2 de la supervisión consulta T2. El enrutado de H1 (`jev::decide`) tiene su propio límite y no se ha modificado.
