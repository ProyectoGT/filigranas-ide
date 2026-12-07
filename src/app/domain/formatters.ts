// Utilidades puras de formato e índice de búsqueda de Ajustes (Contraluz VI).

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const DIAS = [
  'domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado',
];

export function fechaLarga(d = new Date()): string {
  return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
}

export function diaDelAno(d = new Date()): number {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d.getTime() - start.getTime()) / 86_400_000);
}

export function hhmm(d = new Date()): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function hace(isoOrTs: string | number | null | undefined): string {
  if (!isoOrTs) return 'ahora';
  const ts = typeof isoOrTs === 'number' ? isoOrTs : Date.parse(isoOrTs);
  if (!Number.isFinite(ts)) return String(isoOrTs);
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'hace un momento';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.floor(h / 24);
  return `hace ${days} d`;
}

export function fmtTokens(n: number | undefined | null): string {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export type SettingsGroupId =
  | 'apariencia'
  | 'espacio'
  | 'motores'
  | 'seguridad'
  | 'orquestacion'
  | 'diagnostico';

export interface SettingsSearchEntry {
  group: SettingsGroupId;
  title: string;
  keywords: string[];
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  { group: 'apariencia', title: 'Tema y material Contraluz VI', keywords: ['tema', 'claro', 'oscuro', 'grafito', 'negro', 'amoled', 'papel', 'mineral', 'glass', 'cristal'] },
  { group: 'apariencia', title: 'Modo Calma y ritmo visual', keywords: ['calma', 'animaciones', 'movimiento', 'reduced', 'instrumental', 'organico', 'tempo', 'grano'] },
  { group: 'espacio', title: 'Focus, consola inferior y corredera', keywords: ['focus', 'consola', 'terminal', 'corredera', 'panel', 'layout', 'workspace'] },
  { group: 'motores', title: 'Motores, proveedores y cuotas', keywords: ['claude', 'codex', 'gemini', 'opencode', 'ollama', 'proveedor', 'modelo', 'cuota', 'api'] },
  { group: 'seguridad', title: 'Permisos, sandboxes y aprobaciones', keywords: ['permiso', 'sandbox', 'docker', 'sbx', 'seguridad', 'ssrf', 'remote', 'aprobacion'] },
  { group: 'orquestacion', title: 'Jev, Brain y ContextManifest (solo lectura)', keywords: ['jev', 'equipo', 'pulso', 'brain', 'memoria', 'manifiesto', 'contexto', 'observe_only'] },
  { group: 'diagnostico', title: 'Diagnóstico, IPC y estado del núcleo', keywords: ['diagnostico', 'ipc', 'sqlite', 'wal', 'salud', 'version', 'logs'] },
];
