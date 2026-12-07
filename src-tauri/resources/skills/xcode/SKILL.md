---
name: xcode
description: Trabaja con proyectos de Apple (Swift, SwiftUI, Xcode, simuladores, Instruments) con las guías oficiales que publica Apple.
version: 2026.12.1
roles: builder, verifier, designer
tipos:
tecnologias: swift, package_swift, xcodeproj, xcworkspace, podfile
politica: automatica
---

Usa esta skill solo si la tarea toca código o herramientas de Apple. Abre únicamente la guía de Apple que corresponda; cada una puede remitir a su propia carpeta `references/`. Si una guía contradice lo que sabes de una API, prevalece la guía. Las reglas del proyecto siguen por encima de ella.

Para compilar, probar y ejecutar usa `xcodebuild` y `xcrun simctl`. Las guías que manejan Xcode, las vistas previas o los dispositivos necesitan el servidor MCP de Xcode (`xcrun mcpbridge`) y Xcode abierto. Si no está disponible, dilo y sigue con la línea de comandos.

- Rendimiento, CPU, memoria, bloqueos o archivos `.trace`: [xctrace](references/apple/xctrace/SKILL.md).
- SwiftUI: [buenas prácticas](references/apple/swiftui-specialist/SKILL.md) y [novedades de 2027](references/apple/swiftui-whats-new-27/SKILL.md).
- Apps de documentos en SwiftUI: [Document y DocumentGroup](references/apple/building-document-based-swiftui-applications/SKILL.md).
- Ventanas redimensionables, multiventana, Stage Manager: [redimensionado](references/apple/app-resizability/SKILL.md).
- Accesibilidad: [VoiceOver](references/apple/accessibility-voiceover-specialist/SKILL.md), [Dynamic Type](references/apple/accessibility-dynamic-type-specialist/SKILL.md) y [contraste](references/apple/accessibility-sufficient-contrast-specialist/SKILL.md).
- Siri, Atajos y Spotlight: [App Intents](references/apple/app-intents-specialist/SKILL.md) y [novedades de App Intents](references/apple/app-intents-whats-new-27/SKILL.md).
- Comprobar la app en un simulador o dispositivo: [interacción con dispositivos](references/apple/device-interaction/SKILL.md).
- Tests: [modernizar a Swift Testing](references/apple/modernize-tests/SKILL.md).
- Seguridad de compilación: [ajustes de seguridad de Xcode](references/apple/audit-xcode-security-settings/SKILL.md) y [`-fbounds-safety` en C](references/apple/adopt-c-bounds-safety/SKILL.md).
- Localización y catálogos `.xcstrings`: [coordinar la traducción](references/apple/translation-coordinator/SKILL.md); para cadenas sueltas, [traducir](references/apple/translation/SKILL.md).

Las guías de `references/apple/` son copia literal de las que exporta Xcode (`xcrun agent plugin path --plugin-format claude`). No las edites a mano: para actualizarlas, vuelve a copiarlas desde esa ruta.
