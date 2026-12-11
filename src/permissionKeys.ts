// Atajos de las tarjetas de permiso (F34): una sola definición para el
// manejador del chat, las tarjetas y la ayuda de Ajustes.
export const PERMISSION_KEYS = {
  allow: { code: 'KeyY', label: '⌘Y' },
  decline: { code: 'KeyN', label: '⌘N' },
} as const;

/** Texto de ayuda con los atajos vigentes. */
export const permissionKeysHelp = (show: (keys: string) => string = (k) => k) =>
  `Permitir ${show(PERMISSION_KEYS.allow.label)} · Ahora no ${show(PERMISSION_KEYS.decline.label)}`;

/** Dónde se recupera la rama de una sesión aislada cerrada (destino existente). */
export const closedBranchNotice = (branch: string | null, name: string) =>
  `La rama ${branch ?? "de trabajo"} de ${name} se conserva: está en Larry, en la columna Ramas, y en ⌘K › «Ramas sin integrar».`;
