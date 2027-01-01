// Puente del compositor real: convierte las partes ordenadas del Composer de Next
// (texto y adjuntos intercalados) al pipeline del núcleo (`dispatchComposerSend`):
// comandos de barra, bloques ordenados, validación de visión, antiduplicados,
// restauración del borrador si falla y cola mientras el agente responde.
// Sólo se usa con el backend real; el modo demo no lo importa.
import { sessions as ipcSessions, type ChatAttachment, type MessageBlock } from '../../ipc';
import { leerAdjunto, validarAdjuntos, type ArchivoAdjunto } from '../../composerAttachments';
import { validateBlocksForAdapter } from '../../orderedComposer';
import { dispatchComposerSend, getSlashItems, type SlashCommandItem } from '../../app/domain/slashCommands';
import { appActions, appState } from '../../app/store';
import { localMessageId } from '../../localMessages';
import { partsToDraft, sessionNumber } from './pure';
import { insertIntoComposer } from './inserts';

/** Parte de adjunto ya leída y validada (sólo modo real). */
export type ReadyFile = ArchivoAdjunto;

const pendingSends = new Set<string>();

/** Valida contra los límites del núcleo y lee los archivos. Lanza con el mensaje para el usuario. */
export async function readFiles(current: { bytes?: number; attachment?: unknown }[], files: File[]): Promise<ReadyFile[]> {
  validarAdjuntos(current, files);
  return Promise.all(files.map(leerAdjunto));
}

type InPart = Parameters<typeof partsToDraft>[0][number];
export { partsToDraft };

export type SlashHooks = { openModel: () => void; openPerms: () => void; toggleFocus: () => void; toggleConsole: () => void };

export function slashItems(sid: string, query: string, hooks: SlashHooks): SlashCommandItem[] {
  return getSlashItems(query, {
    sessionId: sid,
    isStreaming: !!appState.streamingBySession[sid],
    onOpenModelMenu: hooks.openModel,
    onOpenPermMenu: hooks.openPerms,
    onStopStream: () => stop(sid),
    onInsertPrompt: (p) => appActions.setDraft(sid, p),
    onToggleFocus: hooks.toggleFocus,
    onToggleConsole: hooks.toggleConsole,
  });
}

/** Detiene la respuesta en curso (interrupción real del núcleo). */
export function stop(sid: string) {
  const num = sessionNumber(sid);
  if (num !== null) void ipcSessions.interrupt(num).catch((e) => appActions.pushToast(String(e), 'error'));
  // La cola queda en espera: detener no debe lanzar el siguiente mensaje.
  appActions.finishStream(sid, false);
}

/**
 * Envía un turno. Mientras la sesión responde, el texto va a la cola editable.
 * Devuelve false si no se envió (el Composer conserva entonces lo escrito).
 */
export async function send(sid: string, parts: readonly InPart[], hooks: SlashHooks): Promise<boolean> {
  const { draft, chips } = partsToDraft(parts);
  // El núcleo también lo rechaza; aquí se evita pintar un turno que no va a salir.
  if (appState.halt && !draft.trimStart().startsWith('/')) {
    appActions.pushToast('Detener está activo: reanuda para enviar. Tu mensaje sigue en el cuadro.', 'warn');
    return false;
  }
  if (appState.streamingBySession[sid]) {
    if (chips.length) { appActions.pushToast('Los adjuntos se envían cuando termine la respuesta en curso.', 'warn'); return false; }
    if (!draft.trim()) return false;
    appActions.enqueueMessage(sid, draft);
    appActions.setDraft(sid, '');
    appActions.pushToast('Mensaje añadido a la cola', 'info');
    return true;
  }
  appActions.setDraft(sid, draft);
  appActions.setChips(sid, chips);
  const ok = await dispatchComposerSend({
    sessionId: sid,
    getDraft: (s) => appState.drafts[s] ?? '',
    setDraft: (s, t) => appActions.setDraft(s, t),
    getChips: (s) => appState.chipsBySession[s] ?? [],
    setChips: (s, c) => appActions.setChips(s, c),
    getSessionMeta: (s) => {
      const engine = appState.sessions[s]?.engine ?? 'claude';
      return { effort: appState.effortBySession[s] ?? (engine === 'opencode' ? undefined : 'Medio'), engine, model: appState.modelBySession[s] };
    },
    setSendError: (s, e) => appActions.setSendError(s, e),
    pendingSends,
    getSlashItems: (q) => slashItems(sid, q, hooks),
    checkVision: async (engine, text, attachments) => {
      const vision = engine !== 'opencode';
      const files = attachments.filter((a): a is Extract<ChatAttachment, { kind: 'file' }> => a.kind === 'file').map((a) => ({ kind: 'file' as const, name: a.name, data: a.data }));
      return validateBlocksForAdapter([{ kind: 'text', text }, ...files], { vision, interleavedImages: vision, steer: false });
    },
    sendToBackend: async (target, text, effort, attachments: ChatAttachment[], blocks: MessageBlock[]) => {
      const local = localMessageId();
      appActions.appendTurn(target, { id: local, role: 'user', author: 'Tú', text: text || `[${attachments.length} adjunto(s)]`, timestamp: Date.now() });
      const num = sessionNumber(target);
      if (num === null) return { ok: true };
      appActions.startStream(target);
      try {
        await ipcSessions.send(num, text, effort, null, attachments, appState.sessions[target]?.engine ?? 'claude', blocks.length ? blocks : null);
        return { ok: true };
      } catch (e) { appActions.finishStream(target, false); appActions.removeTurn(target, local); return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    },
    onToast: (m) => appActions.pushToast(m, 'warn'),
  });
  return ok;
}

/** Envía un mensaje escrito fuera del compositor sin tocar lo que haya a medio escribir en él. */
export async function pedir(sid: string, text: string): Promise<boolean> {
  if (appState.streamingBySession[sid]) { appActions.enqueueMessage(sid, text); appActions.pushToast('Mensaje añadido a la cola', 'info'); return true; }
  const draft = appState.drafts[sid] ?? '', chips = [...(appState.chipsBySession[sid] ?? [])];
  const noop = () => {};
  const ok = await send(sid, [{ kind: 'text', text }], { openModel: noop, openPerms: noop, toggleFocus: noop, toggleConsole: noop });
  const ahora = (appState.drafts[sid] ?? '').trim();
  if (!ahora || ahora === text.trim()) { appActions.setDraft(sid, draft); appActions.setChips(sid, chips); }
  return ok;
}

/** Inserta texto en el compositor de la sesión `sid` (ver `inserts.ts`). */
export const insertInto = (sid: string, text: string, sep = ' ') =>
  insertIntoComposer(sid, text, sep, { get: s => appState.drafts[s] ?? '', set: (s, t) => appActions.setDraft(s, t) });
