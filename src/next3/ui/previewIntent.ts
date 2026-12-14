// Intención de navegación de UI: Quick Run pide al Browser real abrir una URL concreta.
// La intención pertenece a un proyecto y a una visita. El Browser solo la aplica en esa misma visita,
// y un cambio de proyecto (incluido A→B→A) la descarta sin abrir nada en otro contexto.
import { createRoot, createSignal, on, createEffect } from 'solid-js';
import { appState } from '../../app/store';

export type PreviewIntent = {
  project: string;
  visita: number;
  /** Sesión activa al pedirla, si existe; no se crea ninguna. Solo traza el origen. */
  session: string | null;
  serviceId: string;
  serviceName: string;
  url: string;
  seq: number;
};

const [visitaActual, setVisita] = createSignal(0);
const [pendiente, setPendiente] = createSignal<PreviewIntent | null>(null);
let seq = 0;

// Una visita por cada valor de proyecto activo; la intención de otra visita deja de valer.
createRoot(() => createEffect(on(() => appState.activeProject, () => { setVisita(v => v + 1); setPendiente(null); }, { defer: true })));

export const visita = visitaActual;
export const previewPendiente = pendiente;

/** URL http(s) local completa (con path y query si los hay) o null si no es válida. */
export function urlPreview(texto: string): string | null {
  try {
    const u = new URL(texto);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** Registra la intención si el proyecto sigue activo; devuelve el motivo si no se puede. */
export function pedirPreview(i: Omit<PreviewIntent, 'seq' | 'visita' | 'url'> & { url: string }): PreviewIntent | string {
  if (!i.project || appState.activeProject !== i.project) return 'El proyecto activo cambió; no se abre la preview.';
  const url = urlPreview(i.url);
  if (!url) return 'La URL no es válida.';
  const intent = { ...i, url, visita: visitaActual(), seq: ++seq };
  setPendiente(intent);
  return intent;
}

/** El Browser la consume solo si es del proyecto y la visita actuales. */
export function tomarPreview(project: string | null): PreviewIntent | null {
  const p = pendiente();
  if (!p) return null;
  if (!project || p.project !== project || p.project !== appState.activeProject || p.visita !== visitaActual()) { setPendiente(null); return null; }
  setPendiente(null);
  return p;
}
