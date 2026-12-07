---
name: debug
description: Diagnostica una incidencia con pasos para reproducirla, un error observado o una prueba que falla.
version: 2026.12.1
roles: builder, verifier
tipos: correccion, verificacion
tecnologias:
politica: automatica
---

Reproduce el síntoma con un caso mínimo. Localiza el primer punto que diverge de lo esperado. Si hay proveedor, prueba también la respuesta fallida o tardía. Captura el fallo con una regresión y repite el recorrido original tras corregirlo.
