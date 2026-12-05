// Durable, device-local composer drafts. Scoped by authoritative host/project
// identity; never reuse presentation project IDs across catalogue reorderings.
import { M, idPm, rutaDe } from './modelo';
import { trasPintar } from './ciclo';

type Draft = { projectId: string; thread: string; text: string; chips: unknown[]; session?: Record<string, unknown> };
const DATABASE = 'filigranas-composer-drafts-v1';
let database: IDBDatabase | null = null;
let scope = '';
let failed = false;
let signature = '';
let unavailable: Draft[] = [];
let mounted = false;
let generation = 0;
let writing = Promise.resolve();
const notify = () => {
  if (!failed) toast('No se pudo guardar el borrador. Conserva esta ventana abierta y copia el contenido antes de salir.');
  failed = true;
};
function transaction(mode: IDBTransactionMode, action: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!database) { reject(new Error('draft_store_unavailable')); return; }
    const tx = database.transaction('profiles', mode);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    action(tx.objectStore('profiles'));
  });
}
function snapshot(): Draft[] {
  return Object.entries(S.sessions).flatMap(([sid, session]: [string, any]) => {
    const project = M.ws?.projects.find(p => p.path === rutaDe(session.project));
    if (!project) return [];
    const text = String(S.drafts[sid] ?? '');
    const chips = S.chipsBy[sid] ?? [];
    if (!text && !chips.length) return [];
    const local = /^n\d+$/.test(sid);
    if (!local && !/^c\d+$/.test(sid) && sid !== idPm(session.project)) return [];
    return [{ projectId: project.projectId, thread: local ? sid : sid.startsWith('pm-') ? 'pm' : sid, text, chips,
      ...(local ? { session: { title: session.title, kind: session.kind, provider: session.provider, engine: session.engine,
        model: session.model, effort: session.effort, mode: session.mode, workId: session.workId, num: session.num, ctx: session.ctx } } : {}) }];
  });
}
function persist() {
  if (!database || !scope || `${M.ws?.hostId}\n${M.ws?.root}` !== scope) return;
  const drafts = [...unavailable, ...snapshot()];
  const encoded = JSON.stringify(drafts);
  if (encoded === signature) return;
  signature = encoded;
  const targetScope = scope;
  writing = writing.then(() => transaction('readwrite', store => { store.put(drafts, targetScope); }))
    .then(() => { if (failed) toast('Guardado de borradores recuperado'); failed = false; })
    .catch(() => { signature = ''; notify(); });
}
export async function montarBorradores(): Promise<void> {
  if (!M.ws?.hostId || !M.ws.root) return;
  const nextScope = `${M.ws.hostId}\n${M.ws.root}`;
  const revision = ++generation;
  await writing;
  if (revision !== generation) return;
  scope = nextScope; unavailable = []; signature = '';
  try {
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('profiles');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('draft_store_blocked'));
    });
    const drafts = await new Promise<Draft[]>((resolve, reject) => {
      const tx = database!.transaction('profiles', 'readonly');
      const request = tx.objectStore('profiles').get(scope);
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
    if (revision !== generation || `${M.ws?.hostId}\n${M.ws?.root}` !== nextScope) return;
    if (!Array.isArray(drafts)) throw new Error('draft_store_corrupt');
    for (const draft of drafts) {
      if (!draft || typeof draft.text !== 'string' || !Array.isArray(draft.chips)) throw new Error('draft_store_corrupt');
      const project = M.ws.projects.find(p => p.projectId === draft.projectId);
      if (!project) { unavailable.push(draft); continue; }
      const pid = M.pid.get(project.path); if (!pid) continue;
      let sid = draft.thread === 'pm' ? idPm(pid) : draft.thread;
      if (/^n\d+$/.test(sid) && draft.session) {
        let n = 1; while (S.sessions[`n${n}`]) n++;
        sid = `n${n}`;
        S.sessions[sid] = { ...draft.session, id: sid, project: pid, state: 'idle' } as any;
      }
      if (!S.sessions[sid] || S.sessions[sid].project !== pid) { unavailable.push(draft); continue; }
      // Startup restoration cannot overwrite newer in-memory edits.
      if (S.drafts[sid] || S.chipsBy[sid]?.length) continue;
      S.drafts[sid] = draft.text;
      S.chipsBy[sid] = draft.chips as any[];
    }
    signature = JSON.stringify(drafts);
  } catch { notify(); return; }
  persist();
  if (mounted) return;
  mounted = true;
  window.addEventListener('filigranas:catalogo', () => {
    if (M.ws?.root && `${M.ws.hostId}\n${M.ws.root}` !== scope) void montarBorradores();
  });
  document.addEventListener('input', event => {
    if ((event.target as Element)?.matches?.('#composer, [data-panel-id="composer"]')) queueMicrotask(persist);
  });
  trasPintar(persist); // Attach/remove/reorder/clear and local-to-native thread conversion.
  window.addEventListener('pagehide', persist);
  window.addEventListener('blur', persist);
}
