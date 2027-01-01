# Relevo: pantalla Flow

Rama `feat/flow`. Sin PR y sin fusionar.

## De dónde sale

`feat/registro-pantalla` (lista del proyecto e issues) más `test/400-401-402-registro-conjunta`, que reúne los diez fallos (#400), hilos y chat (#401) y los papeles (#402). El diseño está aprobado por el usuario: https://claude.ai/artifact/UmsHvL2hhQQ4WEQc2m7cPD. La app tiene que quedar igual que ese dibujo.

## Hecho

- Lista: tareas, ideas, bugs y documentación, con su ficha, sus issues y anotar rápido (`views/Registro.tsx`, `data/registro.ts`).
- Flujo: una fila por papel, las decisiones del usuario arriba, dependencias al pulsar una tarea, zoom y Git plegable. El texto nunca sale de su recuadro y, si no cabe, se desplaza al señalarlo.
- Lo pendiente se dibuja siempre después de «ahora».
- Árbol de hilos y su mapa.
- Ficha de tarea, hilo y artifact, con permiso, reintentar y aceptar (`views/FlowFicha.tsx`). En un panel estrecho ocupa el panel entero.
- Clic derecho en tareas, hilos y artifacts.
- Especificación (`views/Spec.tsx`).
- Proyecto sin plan: «Planificar» abre una conversación con el texto preparado y no envía nada.
- Editor del chat: el texto insertado desde fuera ya se ve. Antes quedaba guardado, pero invisible (`ui/Composer.tsx`, `patches/patches.ts`).

## Falta

- Probar la app nativa en macOS y una issue real. El repositorio es público: no crear issues de prueba en él.
- Las filas muestran el agente (Claude Code, Codex…) porque las sesiones aún no tienen papel. Llega con el orquestador, etapa 2.
- El planificador completo, etapa 4: hoy «Planificar» solo prepara el primer mensaje.
- La issue de seguimiento que pide `AGENTS.md`, que necesita el sí del usuario.

## Cómo probarlo

```
pnpm install
pnpm dev              # en el navegador, con un núcleo simulado; no toca GitHub
npx tsc --noEmit
node scripts/run-ts-tests.mjs "tests/flowPantallaMontaje.test.ts"
pnpm test             # en Linux sin pantalla: xvfb-run -a pnpm test
pnpm app              # app nativa, con el perfil com.filigranas.ide.dev
```

Pruebas propias de esta pantalla: `flowPantallaMontaje`, `hilosFlow`, `flowResultadoMontaje`, `registroMontaje`, `next3Veracidad` y `conexionesSeguridadSpecNavigatorMontaje`.

En Linux ya fallaban en `main` la de Monaco (`cargasDiferidasMontaje`) y las de `cookieStoreReadiness`.

## Resultado de las pruebas (2026-12-31, Linux)

- `tsc`, `pnpm build` y `cargo check --tests` pasan. Las pruebas de Rust no se han pasado sobre esta junta.
- `pnpm test`: 713 pruebas, 698 pasan, 9 se saltan y 6 de `cookieStoreReadiness` se cancelan, igual que en `main`.
- Comparada con el dibujo en claro. En oscuro se han visto Lista, Flujo, la ficha, «Crear issue» y «Planificar».
- Sin ver en pantalla: una especificación con contenido; solo la cubre su prueba.

## Reglas al seguir

- Cada decisión de diseño pasa por el usuario antes de programarla.
- Sin nombres de persona. Coolify, no Dokploy. «Orquestador», no «Project Manager».
- Sin fusionar y sin subir a `main` sin su permiso. Commits sin `Co-Authored-By`.
