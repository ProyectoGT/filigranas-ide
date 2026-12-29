// RF-28: presentación de las copias del perfil. Puro; sin IPC.
import type { DataBackup } from '../../ipc';

export function etiquetaCopia(label: string): string {
  if (label === 'manual') return 'Copia manual';
  if (label === 'raw') return 'Respaldo de una base dañada';
  if (label === 'pre-restore') return 'Base sustituida al restaurar';
  if (label === 'pre-update') return 'Antes de actualizar Filigranas';
  const m = /^pre-v(\d+)$/.exec(label);
  if (m) return `Antes de migrar a la versión ${m[1]}`;
  return label;
}

export function tamano(bytes: number | null): string {
  if (bytes === null) return 'tamaño desconocido';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function fechaCopia(b: DataBackup): string {
  return b.modified == null ? 'fecha desconocida' : new Date(b.modified * 1000).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Nombre propuesto al exportar: legible y sin datos personales. */
export function nombreExportacion(b: DataBackup, ahora = new Date()): string {
  const d = ahora.toISOString().slice(0, 10);
  return `filigranas-${b.label}-${d}.sqlite3`;
}
