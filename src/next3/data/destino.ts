// A qué conversación van los encargos que nacen en una herramienta.
import { appState } from '../../app/store';
import type { App } from '../store';
import { resolveStudioTarget } from './studioIdentidad';

/** Conversación dueña del proyecto activo: destino de briefs, referencias de issues y feedback de Studio. */
export function destinoProyecto(a: App) {
  return resolveStudioTarget({
    real: a.real,
    projectId: a.projectId(),
    projectName: a.project()?.name,
    activeProject: a.real ? appState.activeProject : a.projectId(),
    syncProject: a.w.sync?.project,
    contextLoading: a.real ? (appState.contextLoad.project === a.projectId() && appState.contextLoad.loading) : false,
    activeSessionId: a.api.activeSession?.() || a.sessionId() || null,
    worldSessions: a.w.sessions,
    coreSessions: a.real ? appState.sessions : undefined,
  });
}
