---
name: implement
description: Implementa una función o un cambio de comportamiento con un punto de entrada y criterios comprobables. Usa debug si el encargo parte de un fallo reproducible.
version: 2026.12.1
roles: builder
tipos: implementacion, correccion, refactorizacion
tecnologias:
politica: automatica
---

Identifica el flujo real y la representación persistida que usa. Conserva los datos anteriores y prueba la llamada normal con los casos afectados. Si toca SQLite, reutiliza la migración del proyecto y comprueba apertura de una base previa y de una nueva.
