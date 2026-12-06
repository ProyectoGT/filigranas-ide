---
name: code-review
description: Revisa un diff, PR o cambio de seguridad y señala defectos reproducibles con evidencia y severidad.
version: 2026.12.1
roles: reviewer
tipos: revision, revision_independiente, threat_model
tecnologias:
politica: automatica
---

Revisa el diff y los llamadores afectados. Ordena los hallazgos por impacto y cita archivo, línea, condición y consecuencia. Distingue un fallo observado de una hipótesis. En permisos, concurrencia, datos o migraciones, verifica además los casos de rechazo, interrupción y recuperación.
