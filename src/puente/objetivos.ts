// Objective selection derives from the selected logical chat: no second active
// checkout, no switch of the repository's main branch, no provider invocation.
import { workSessions, type WorkSession } from '../ipc';
import { M, idSesion, numSesion, recargarCatalogo, rutaDe } from './modelo';
import { pintarPronto, trasPintar } from './ciclo';

const catalogues = new Map<string, { works: WorkSession[]; error: string | null; pending: boolean }>();
const key = (path: string) => `${M.ws?.hostId}\n${path}`;
let selecting = false;
const refreshAgain = new Set<string>();
function syncDisabled() {
  const select = document.getElementById('workspace-objective') as HTMLSelectElement | null;
  const path = S.project && rutaDe(S.project);
  if (select && path) select.disabled = selecting || !!catalogues.get(key(path))?.pending;
}
export function objetivoDe(sid: string | null): number | null {
  const session = sid ? S.sessions[sid] as any : null;
  if (!session) return null;
  if (typeof session.workId === 'number') return session.workId;
  const path = rutaDe(session.project);
  const native = M.catalogo.find(s => s.id === numSesion(sid));
  if (!path || !native?.worktree) return null;
  return catalogues.get(key(path))?.works.find(w => w.checkout === native.worktree)?.id ?? null;
}
async function load(path: string) {
  const identity = key(path);
  const previous = catalogues.get(identity);
  if (previous?.pending) { refreshAgain.add(identity); return; }
  catalogues.set(identity, { works: previous?.works ?? [], error: previous?.error ?? null, pending: true });
  try {
    const rawWorks = await workSessions.listActive(path);
    const works = Array.isArray(rawWorks) ? rawWorks : [];
    catalogues.set(identity, { works, error: null, pending: false });
  } catch (e) {
    catalogues.set(identity, { works: previous?.works ?? [], error: String(e), pending: false });
  }
  if (refreshAgain.delete(identity)) void load(path);
  syncDisabled(); pintarPronto();
}
async function choose(workId: number | null) {
  const pid = S.project, path = pid && rutaDe(pid), host = M.ws?.hostId;
  if (!path || selecting) return;
  selecting = true;
  try {
    if (workId == null) { window.selectSession(`pm-${pid}`); return; }
    const work = catalogues.get(key(path))?.works.find(w => w.id === workId);
    if (!work) throw new Error('El objetivo ya no está disponible. Actualiza el catálogo.');
    const existing = work.agents.find(a => M.catalogo.some(s => s.id === a.sessionId));
    let id = existing?.sessionId;
    if (id == null) {
      const preferred = (S.sessions[S.session] as any)?.provider;
      const engine = preferred === 'codex' ? 'codex' : preferred === 'antigravity' ? 'agy' : 'claude';
      id = (await workSessions.openSession(path, workId, engine)).id;
      await recargarCatalogo();
    }
    // A concurrent catalogue refresh can discard our own response. Wait for
    // the authoritative catalogue event rather than selecting a missing row.
    if (!S.sessions[idSesion(id)]) await new Promise<void>((resolve, reject) => {
      const finish = () => {
        if (S.project !== pid || M.ws?.hostId !== host) { cleanup(); resolve(); }
        else if (S.sessions[idSesion(id!)]) { cleanup(); resolve(); }
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error('El catálogo no confirmó la nueva sesión; actualiza los objetivos.')); }, 5000);
      const cleanup = () => { clearTimeout(timer); window.removeEventListener('filigranas:catalogo', finish); };
      window.addEventListener('filigranas:catalogo', finish); finish();
    });
    // A delayed creation must never steal focus from another host/project.
    if (S.project === pid && M.ws?.hostId === host) window.selectSession(idSesion(id));
  } catch (e) { toast(`No se pudo abrir el objetivo: ${String(e)}`); }
  finally { selecting = false; syncDisabled(); pintarPronto(); }
}
export function montarObjetivos() {
  const originalNew = (window as any).newSession;
  (window as any).newSession = () => {
    const objective = objetivoDe(S.session);
    originalNew();
    if (objective != null && /^n\d+$/.test(S.session)) (S.sessions[S.session] as any).workId = objective;
    render();
  };
  window.addEventListener('filigranas:catalogo', () => {
    for (const project of M.ws?.projects ?? []) void load(project.path);
  });
  trasPintar(() => {
    if (S.dest !== 'workbench') return;
    const path = S.project && rutaDe(S.project);
    // Contraluz VI: el objetivo se elige en su tira, no en la barra de título.
    const anchor = document.querySelector<HTMLElement>('.e3-strip .e3-obj, .e3-strip .e3-noobj');
    if (!path || !anchor || document.getElementById('workspace-objective')) return;
    const catalogue = catalogues.get(key(path));
    if (!catalogue) { void load(path); return; }
    // Sin objetivos aislados no hay nada que elegir.
    if (!catalogue.works.some(w => w.checkout) && !catalogue.error) return;
    const select = document.createElement('select');
    select.id = 'workspace-objective';
    select.setAttribute('aria-label', 'Objetivo de trabajo');
    select.className = 'btn ghost sm';
    select.style.maxWidth = '16rem';
    select.disabled = selecting || catalogue.pending;
    const options = [{ id: null, objective: 'Proyecto general' }, ...catalogue.works.filter(w => w.checkout)];
    const current = objetivoDe(S.session);
    for (const work of options) {
      const option = document.createElement('option');
      option.value = work.id == null ? '' : String(work.id);
      option.textContent = work.objective;
      option.selected = work.id === current;
      select.append(option);
    }
    select.addEventListener('change', () => { void choose(select.value ? Number(select.value) : null); });
    anchor.after(select);
    if (catalogue.error) {
      const retry = document.createElement('button'); retry.className = 'btn ghost sm';
      retry.textContent = 'Actualizar objetivos'; retry.title = catalogue.error;
      retry.onclick = () => { void load(path); }; select.after(retry);
    }
  });
}
