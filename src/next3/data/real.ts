// Backend real: proyecta el estado del núcleo (store de src/app sobre IPC Tauri) al contrato
// del Artifact definitivo. La presentación del Artifact no cambia; sólo cambia la fuente de datos.
import { createEffect, createRoot, createSignal, on } from 'solid-js';
import { flowRuntime, tasks as ipcTasks, sessions as ipcSessions, gitOps as ipcGitOps } from '../../ipc';
import { safeIpc } from '../../app/ipcTyped';
import { brain as ipcBrain, dockerContainers as ipcDocker, sandboxes as ipcSandboxes, workSessions as ipcWork, git as ipcGit, githubPr, pr as ipcPr, cancelReview, api as ipcApi, type BranchInventory, type LogRow, type PullSummary, type DockerView, type ContainerAction, type SandboxEnvironment, type BrainEntry, type BrainLink, coolify as ipcCoolify, type CoolifyLink, type CoolifyDeployment, type Task as CoreTask, type Session as CoreSession } from '../../ipc';
import { appActions, appState } from '../../app/store';
import { attentionProject, controlActions, pendingAttention } from '../../app/control/controlStore';
import { startQuota } from './quota';
import { createConfigured, engineLabel } from './sessionConfig';
import { EXECUTION_PROVIDERS } from '../../providers';
import { queuedRefresh } from '../../queuedRefresh';
import { registerSwitchGuard, switchBlockers } from '../../continuity';
import { pendingFiles } from '../../drafts';
import { persistDrafts } from '../ui/editor';

registerSwitchGuard(() => { const n = pendingFiles().length; return n ? `${n} archivo${n > 1 ? 's' : ''} sin guardar` : null; });
import { chatPanes } from '../../chatPanels';
import { unifiedDiff } from '../../unifiedDiff';
import { insertInto, send as sendParts } from './composer';
import { anotarCpu, filas as filasContenedores, type Historial, type LecturaContenedores } from './contenedores';
import { evidenciaRegistrada } from './resultadoTarea';
import type { World, LiveEvent, FiligranasBackend, LarryStatus, LarryDiff, RevisionPush } from './backend';
import { toThemeId, type Agent, type Busy, type Message, type Note, type NoteKind, type Part, type Project, type Session, type Task, type ThemeId } from '../types';

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function state(sid: string, s: CoreSession): Busy {
  if ((appState.permissionsBySession[sid]?.length ?? 0) > 0) return 'waiting';
  if (appState.sendErrBySession[sid]) return 'error';
  if (appState.streamingBySession[sid]) return 'running';
  if (s.status === 'trabajando') return 'running';
  if (s.status === 'esperando' || s.status === 'en_espera') return 'waiting';
  if (s.status === 'terminada') return 'done';
  return 'idle';
}

const NOTE_KIND: Record<string, NoteKind> = { decision: 'decision', fact: 'learning', preference: 'requirement', constraint: 'constraint', evidence: 'reference', outcome: 'learning' };

function phase(p: CoreTask['phase']): Task['state'] {
  if (p === 'done') return 'done';
  if (p === 'running' || p === 'verifying' || p === 'queued') return 'running';
  if (p === 'waiting_permission') return 'blocked';
  if (p === 'blocked' || p === 'waiting_dependencies' || p === 'paused_quota') return 'waiting';
  if (p === 'failed' || p === 'interrupted') return 'error';
  return 'idle';
}

// Datos de Git, GitHub y Docker que el núcleo no guarda en su store: se consultan aquí.
type Lectura = 'cargando' | 'ok' | 'error';
type Externo = 'log' | 'pulls' | 'branches' | 'docker' | 'deploys';
/** Una lectura del lienzo que no responde en este plazo cuenta como fallida: así siempre se puede reintentar. */
const ESPERA_LECTURA_MS = 10_000;
// Cada lectura pertenece a `project` y a la visita `extVisita`: al cambiar de proyecto (incluido A -> B -> A)
// se descarta todo y ninguna respuesta anterior puede modificar el nuevo contexto.
let extVisita = 0;
const ext: { log: LogRow[]; pulls: PullSummary[]; inventory: BranchInventory | null; docker: DockerView | null; sandboxes: SandboxEnvironment[]; cpu: Historial; project: string; links: BrainLink[]; canvasEntries: Map<number, BrainEntry>; pendingPlaced: Set<number>; placedWarned: boolean; layout: any | null; layoutOk: boolean; layoutError: string | null; pullsMsg: string | null; branchesMsg: string | null; deploys: { link: CoolifyLink; last: CoolifyDeployment | null }[]; estado: Record<Externo, Lectura> } = { log: [], pulls: [], inventory: null, docker: null, sandboxes: [], cpu: new Map(), project: '', links: [], canvasEntries: new Map(), pendingPlaced: new Set(), placedWarned: false, layout: null, layoutOk: false, layoutError: null, pullsMsg: null, branchesMsg: null, deploys: [], estado: { log: 'cargando', pulls: 'cargando', branches: 'cargando', docker: 'cargando', deploys: 'cargando' } };
function resetExt(project: string) {
  extVisita++;
  ext.project = project; ext.log = []; ext.pulls = []; ext.inventory = null; ext.docker = null; ext.sandboxes = []; ext.cpu = new Map(); ext.links = []; ext.canvasEntries = new Map(); ext.pendingPlaced = new Set(); ext.placedWarned = false; ext.layout = null; ext.layoutOk = false; ext.layoutError = null; ext.pullsMsg = null; ext.branchesMsg = null; ext.deploys = [];
  ext.estado = { log: 'cargando', pulls: 'cargando', branches: 'cargando', docker: 'cargando', deploys: 'cargando' };
  layoutFailed.delete(project);
}
/** Límite por consulta de `brain_entries_by_ids` en `src-tauri/src/brain.rs`. */
const ENTRIES_BY_IDS_LIMIT = 500;
const brainEntryToNote = (b: BrainEntry, projectId: string): Note => ({
  id: String(b.id), projectId, title: b.title, kind: NOTE_KIND[b.kind] ?? 'doc',
  status: 'approved', tags: [], at: b.updated * (b.updated < 1e12 ? 1000 : 1), body: b.body, links: [],
});
let freshCanvas = "";
import { aceptarTarea, reintentarTarea, motivoAceptar, motivoReintentar, type AccionesDeps } from './taskActions';
const layoutFailed = new Set<string>();
import { conOmitted, parDeLienzo, paresConfirmadosDe, parseLayout, parseOmitted, recuerdoId, tarjetasFaltantes, type Relaciones } from './pure';
import { BRAIN_INFERENCES_LIMIT } from '../../brainCanvasModel';
/** Error inequívoco de `src-tauri/src/brain_links.rs` (`save`) cuando uno de los recuerdos no existe en el proyecto. */
const RECUERDOS_NO_DISPONIBLES = 'los dos recuerdos deben estar disponibles en este proyecto';
import { estadoDe, triageVersion, triar } from './triage';
import { crearPublicacion, estadoPr, lecturaPulls, type EstadoPublicacion } from './entrega';
import { contarCambios } from './larryResumen';
import { unirCambiosPorRuta } from './larryCambios';
import { seleccionIndice, type AccionIndice } from './larryRevision';

/** Nombre automático del núcleo («sesión 3»): no lo eligió nadie, así que no se enseña como título. */
export const SIN_TITULO = 'Sesión nueva';
const tituloSesion = (s: CoreSession) => s.title || (/^sesi[oó]n \d+$/i.test(s.name ?? '') ? SIN_TITULO : s.name) || SIN_TITULO;

function buildWorld(): World {
  const ap = appState.activeProject ?? '';
  const now = Date.now();
  const projects: Project[] = appState.projects.filter(p => !p.archived).map(p => ({
    id: p.path, name: p.name, path: p.path.replace(/^(\/(Users|home)\/[^/]+|[A-Za-z]:[\\/]Users[\\/][^\\/]+)/, '~'),
    branch: p.path === appState.activeProject ? appState.gitStatus?.branch ?? '' : '',
    seed: hash(p.path) % 997, hue: hash(p.name) % 360, status: '', next: '', progress: 0,
  }));
  triageVersion();
  const active = (() => { const p = chatPanes(appState.chatLayout.root); return (p.find(x => x.key === appState.chatLayout.active) ?? p[0])?.session ?? null; })();
  const core = Object.values(appState.sessions).filter(s => s.project === ap);
  const ids = new Set(core.map(s => String(s.id)));
  const lastActive = new Map(appState.recentSessions.filter(r => r.sessionId !== null && r.lastActiveMs).map(r => [String(r.sessionId), r.lastActiveMs]));
  const sessions: Session[] = core.map(s => {
    const sid = String(s.id);
    const busy = state(sid, s);
    const tri = triar(sid, estadoDe(busy, (appState.permissionsBySession[sid]?.length ?? 0) > 0), { branch: s.branch ?? null, baseCommit: s.baseCommit ?? null, integrated: s.integrated ?? null, error: !!appState.sendErrBySession[sid], visible: sid === active, pulls: ext.project === ap ? ext.pulls : [], principal: null });
    return {
      group: tri.grupo, pending: tri.pendiente, archived: tri.archivada,
      paused: Boolean(s.paused),
      id: sid, projectId: ap, title: tituloSesion(s),
      agent: s.engine, model: appState.modelBySession?.[sid] ?? s.engine, state: state(sid, s),
      updatedAt: lastActive.get(sid) ?? now, parentId: s.parentSession && ids.has(String(s.parentSession)) ? String(s.parentSession) : undefined,
      context: [s.branch, s.task].filter(Boolean) as string[],
      branch: s.branch ?? null, base: s.base ?? null, worktree: s.worktree ?? null,
    };
  });
  const engines = [...new Set([...EXECUTION_PROVIDERS.map(p => p.value as string), ...core.map(s => s.engine)])];
  const agents: Agent[] = engines.map(e => {
    const mine = sessions.filter(s => s.agent === e);
    const run = mine.find(s => s.state === 'running');
    return { id: e, name: engineLabel(e), role: 'Disponible', model: e, state: run ? 'running' : mine.some(s => s.state === 'waiting') ? 'waiting' : 'idle', task: run?.title, projectId: ap };
  });
  // Disposición guardada en el núcleo + tarjetas de notas nuevas en rejilla + relaciones reales.
  const lay = ext.project === ap ? ext.layout : null;
  const omitted = parseOmitted(lay?.omitted);
  const omittedSet = new Set(omitted);
  const placedOnCanvas = new Set(((lay?.cards ?? []) as any[]).map(c => c?.noteId).filter((id): id is string => typeof id === 'string'));
  const seenNoteIds = new Set<string>();
  const notes: Note[] = appState.brainEntries.map((b: BrainEntry) => {
    seenNoteIds.add(String(b.id));
    return brainEntryToNote(b, ap);
  });
  if (ext.project === ap) {
    for (const b of ext.canvasEntries.values()) {
      const id = String(b.id);
      if (!seenNoteIds.has(id) && ((placedOnCanvas.has(id) && !omittedSet.has(id)) || (b.id !== null && ext.pendingPlaced.has(b.id)))) {
        seenNoteIds.add(id);
        notes.push(brainEntryToNote(b, ap));
      }
    }
  }
  for (const inf of appState.brainInferences) notes.push({ id: 'inf-' + inf.id, projectId: ap, title: inf.draft.title, kind: NOTE_KIND[inf.draft.kind] ?? 'idea', status: 'proposal', tags: [], at: now, body: inf.draft.body, links: [] });
  const cols = 3;
  // La búsqueda de notas puede estar pendiente, fallar o estar filtrada: su ausencia no borra el lienzo ni limpia `omitted`.
  const kept = ((lay?.cards ?? []) as any[]).map(c => { const n = notes.find(n => n.id === c.noteId); return { ...c, proposed: n ? n.status === 'proposal' : c.proposed }; });
  const placed = new Set(kept.map(c => c.noteId).filter(Boolean));
  const fresh = notes.filter(n => !placed.has(n.id) && !omittedSet.has(n.id)).map((n, i) => { const k = kept.length + i; return { id: 'c' + n.id, noteId: n.id, x: 40 + (k % cols) * 300, y: 40 + Math.floor(k / cols) * 200, w: 260, proposed: n.status === 'proposal' }; });
  const linkEdges = (ext.project === ap ? ext.links : []).map(l => ({ from: 'c' + l.from, to: 'c' + l.to, label: l.kind }));
  const keptById = new Map(kept.map(c => [c.id, c]));
  const ownEdges = ((lay?.edges ?? []) as any[]).filter(e => parDeLienzo(e, keptById) === null);
  const canvas: World['canvas'] = { [ap]: conOmitted({ groups: lay?.groups ?? [], edges: [...ownEdges, ...linkEdges], cards: [...kept, ...fresh] }, omitted) } as any;
  const t0 = Math.min(...appState.tasks.map(t => t.createdAt), now);
  const toMin = (ms: number) => Math.round((ms - now) / 6e4);
  const tasks: Task[] = appState.tasks.map(t => ({
    id: 'T-' + t.id, title: t.title, lane: t.sessions[0]?.engine ?? 'tú', start: Math.max(-160, toMin(t.createdAt || t0)),
    end: phase(t.phase) === 'done' ? Math.min(0, toMin(t.updatedAt)) : undefined, state: phase(t.phase),
    deps: (t.waitingFor ?? []).map(d => 'T-' + d), sessionId: t.sessions[0] ? String(t.sessions[0].id) : undefined,
    model: t.sessions[0]?.engine ?? '', evidence: evidenciaRegistrada(t), instructions: t.goal || '', tools: [], criteria: t.criteria || undefined, phase: t.phase, acceptBlock: motivoAceptar(t) ?? undefined, retryBlock: motivoReintentar(t) ?? undefined, updated: t.updatedAt,
  }));
  const jd = [...(appState.jevDecisions ?? [])].sort((x, y) => y.createdAt - x.createdAt)[0];
  const review = jd ? { verdict: jd.decisionKind.toUpperCase(), detail: `Jev · ${jd.reason}`, ok: !/rechaz|no_apto|deny|block/i.test(jd.decisionKind + jd.choiceJson) } : undefined;
  const gs = appState.gitStatus;
  const ahead = gs?.ahead ?? 0;
  // Sin estado de Git no hay recuento: null significa «desconocido», no «limpio».
  const cambios = gs ? contarCambios(gs.changes) : null;
  const extLog = ext.project === ap ? ext.log : [];
  const commits = extLog.slice(0, 30).map((l, i) => ({ sha: l.hash.slice(0, 7), msg: l.subject, files: 0, add: 0, del: 0, state: i < ahead ? 'local' : 'pushed', author: l.author, date: l.date, refs: l.refs }));
  const changes = (gs?.changes ?? []).map(c => ({ path: c.path, add: c.adds ?? 0, del: c.dels ?? 0, st: (c.status || 'M').trim().slice(0, 1) || 'M' }));
  const prs = (ext.project === ap ? ext.pulls : []).map(p => ({ n: p.number, title: p.title, branch: p.branch, url: p.url,
    state: estadoPr(p),
    checks: [[p.checksPassed, 'correctas', 'ok'], [p.checksFailed, 'con fallo', 'bad'], [p.checksPending, 'pendientes', 'idle']].filter(([n]) => n).map(([n, l, st]) => [`${n} ${l}`, st]) }));
  // Lista de Docker del contrato real (DockerView): compose + vinculados, sólo si el snapshot es de este proyecto.
  const dv = ext.project === ap ? ext.docker : null;
  const containers = dv ? filasContenedores(ap, dv, ext.sandboxes, ext.cpu) : [];
  const own = ext.project === ap;
  const coreOwn = appState.contextLoad.project === ap;
  const inferencesTruncated = Boolean(appState.contextLoad.inferencesTruncated) || appState.brainInferences.length >= BRAIN_INFERENCES_LIMIT;
  const sync = { project: ap, core: coreOwn ? (appState.contextLoad.loading ? 'cargando' : appState.contextLoad.failed.length ? 'error' : 'ok') : 'cargando',
    inferences: !coreOwn || appState.contextLoad.loading ? 'cargando' : appState.contextLoad.failed.includes('inferences') ? 'error' : inferencesTruncated ? 'parcial' : 'ok',
    docker: own ? ext.estado.docker : 'cargando', pulls: own ? ext.estado.pulls : 'cargando', branches: own ? ext.estado.branches : 'cargando', dockerStatus: own && dv ? dv.status : null, dockerMessage: own && dv ? dv.message : null, pullsMessage: own ? ext.pullsMsg : null, branchesMessage: own ? ext.branchesMsg : null,
    lienzo: !own ? 'cargando' : ext.layoutOk ? 'ok' : ext.layoutError ? 'error' : 'cargando', lienzoMessage: own ? ext.layoutError : null } as NonNullable<World['sync']>;
  const artifacts = appState.studioScreens.map((d, i) => ({ id: String(d.id ?? 'scr' + i), name: d.name, kind: d.approved ? 'Pantalla aprobada' : 'Pantalla', versions: d.revision != null && d.revision > 0 ? ['r' + d.revision] : [], updated: now, by: '', url: d.url }));
  // Releases: etiquetas del historial (git log). Despliegues: enlaces Coolify del proyecto y su último despliegue.
  const releases = extLog.flatMap(l => (l.refs.match(/tag: ([^,)]+)/g) ?? []).map(t => ({ v: t.slice(5).trim(), notes: l.subject, state: extLog.indexOf(l) < ahead ? 'local' : 'etiqueta', at: Date.parse(l.date) || now, sha: l.hash.slice(0, 7) })));
  const deploys = (ext.project === ap ? ext.deploys : []).map(d => ({ id: d.link.id, env: d.link.environment, app: d.link.appId, url: d.link.ingressHost || d.link.endpointUrl, policy: d.link.deployPolicy ?? 'manual',
    status: d.last?.status ?? 'sin despliegues', sha: d.last?.revisionSha?.slice(0, 7) ?? '', at: d.last ? d.last.createdAt * (d.last.createdAt < 1e12 ? 1000 : 1) : 0, failure: d.last?.failureSummary ?? null }));
  const git = { branch: gs?.branch ?? '', head: (gs?.headSha ?? gs?.head ?? '').slice(0, 7), upstream: gs?.upstream ?? '', ahead, behind: gs?.behind ?? 0, ...(gs ? { staged: cambios!.preparados, unstaged: cambios!.sinPreparar, conflicts: cambios!.conflictos } : {}) };
  const canvasFresh = freshCanvas === ap ? ap : undefined; if (canvasFresh) freshCanvas = "";
  return {
    sync, canvasFresh, git, review, projects, sessions, agents, notes, canvas, tasks, flows: [], runs: [],
    commits, changes, prs, releases, deploys, artifacts, containers, logs: [], qa: [], diff: appState.activeDiffTexts ? unifiedDiff(appState.activeDiffTexts.old, appState.activeDiffTexts.new).rows.map(r => (r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' ') + r.text).join('\n') : '', away: [],
    branchInventory: own ? ext.inventory : null,
    files: appState.workspaceFiles, openFile: appState.openFile,
    services: appState.localServices.map(x => ({ id: x.id, name: x.name, state: x.state, port: x.port })),
  } as unknown as World;
}

const taskDeps = (): AccionesDeps => ({
  save: (p, i) => safeIpc(() => ipcTasks.save(p, i)),
  enqueue: (p, s, prompt) => safeIpc(() => flowRuntime.enqueue(p, s, prompt)),
  runs: (p, t) => safeIpc(() => ipcTasks.runs(p, t)),
  refresh: () => appActions.refreshTasks(),
  notify: (m, k) => appActions.pushToast(m, k),
});

function buildMessages(sid: string): Message[] {
  const out: Message[] = (appState.turnsBySession[sid] ?? []).map((t, i) => ({
    id: t.id || `${sid}-${i}`, sessionId: sid, role: t.role === 'user' ? 'user' : 'agent',
    author: t.role === 'user' ? 'Tú' : engineLabel(appState.sessions[sid]?.engine ?? t.author), at: t.timestamp ?? 0,
    text: t.code ? `${t.text}\n\`${t.code}\`` : t.text, tools: t.tools,
    ...(t.reasoning?.trim() ? { reasoning: t.reasoning } : {}),
  }));
  const liveReasoning = appState.reasoningBySession?.[sid];
  if (appState.streamingBySession[sid] && liveReasoning?.trim()) {
    const liveId = appActions.liveTurnId?.(sid);
    const last = out[out.length - 1];
    if (last && last.role === 'agent' && liveId && last.id === liveId) {
      out[out.length - 1] = {
        ...last,
        reasoning: last.reasoning ? `${last.reasoning}\n\n${liveReasoning}` : liveReasoning,
      };
    } else {
      out.push({
        id: `stream-reasoning-${sid}`, sessionId: sid, role: 'agent',
        author: engineLabel(appState.sessions[sid]?.engine ?? 'Agente'), at: Date.now(),
        text: '', reasoning: liveReasoning,
      });
    }
  }
  for (const p of appState.permissionsBySession[sid] ?? []) out.push({
    id: `perm:${sid}:${p.requestId}`, sessionId: sid, role: 'agent', author: engineLabel(appState.sessions[sid]?.engine ?? 'Agente'), at: Date.now(),
    text: '', permission: { id: p.requestId, action: `Autorizar ${p.toolName}`, target: p.summary, risk: 'medium', status: 'pending' },
  });
  return out;
}

export class RealBackend implements FiligranasBackend {
  private subs = new Set<(e: LiveEvent) => void>();
  private emit = (e: LiveEvent) => this.subs.forEach(f => f(e));
  private bumpLayoutVer: () => void;
  private placedSyncSeq = 0;
  private omittedInFlight = new Map<string, Promise<Note[]>>();
  constructor() {
    startQuota();
    let bump!: () => void;
    createRoot(() => {
      const [lv, setLv] = createSignal(0);
      bump = () => setLv(n => n + 1);
      createEffect(on(() => [appState.projects, appState.activeProject, appState.sessions, appState.permissionsBySession, appState.sendErrBySession,
        appState.streamingBySession, appState.modelBySession, appState.recentSessions, appState.queuedBySession, appState.brainEntries, appState.brainInferences, appState.contextLoad.project, appState.contextLoad.loading, appState.contextLoad.inferencesTruncated, appState.contextLoad.failed.includes('inferences'), appState.tasks, appState.jevDecisions, appState.studioScreens, appState.dockerContainers, appState.workspaceFiles, appState.openFile, appState.localServices, appState.activeDiffTexts, appState.activeDiffFile, appState.larryPlan, JSON.stringify(appState.gitStatus), appState.gitStatus?.branch,
        JSON.stringify(Object.values(appState.sessions).map(s => [s.id, s.status, s.paused, s.title, s.branch, s.integrated,
          // Leer cada clave: el objeto del store no cambia de referencia cuando cambia una sesión.
          appState.permissionsBySession[s.id]?.length, !!appState.streamingBySession[s.id], appState.sendErrBySession[s.id], appState.modelBySession[s.id], appState.queuedBySession[s.id]?.length])), triageVersion(), appState.chatLayout.active], () => this.emit({ type: 'world', world: buildWorld(), active: appState.activeProject ?? '' }), { defer: true }));
      createEffect(on(
        () => [appState.activeProject, appState.contextLoad.project, appState.contextLoad.loading, appState.brainEntries, lv()] as const,
        ([ap, coreProject, loading]) => {
          if (!ap || coreProject !== ap || loading) return;
          void this.syncPlacedEntries(ap);
        },
      ));
      createEffect(() => {
        for (const sid of new Set([...Object.keys(appState.turnsBySession), ...Object.keys(appState.permissionsBySession), ...Object.keys(appState.reasoningBySession ?? {})])) {
          const list = appState.turnsBySession[sid];
          void list?.length; void list?.[list.length - 1]?.text; void list?.[list.length - 1]?.reasoning; void list?.map(t => t.tools);
          void appState.reasoningBySession?.[sid]; void appState.streamingBySession[sid]; void appState.permissionsBySession[sid]?.length;
          this.emit({ type: 'messages', sessionId: sid, messages: buildMessages(sid), streaming: !!appState.streamingBySession[sid] });
        }
      });
      setInterval(() => this.emit({ type: 'tick' }), 2500);
      createEffect(on(() => appState.activeProject, (p) => { if (p) void this.refreshExternal(p); }));
      setInterval(() => { if (appState.activeProject) void this.refreshExternal(appState.activeProject); }, 60_000);
    });
    this.bumpLayoutVer = bump;
  }
  // Una consulta a la vez; los avisos que llegan durante ella se agrupan en una repetición.
  private ext = queuedRefresh(() => this.loadExternal(appState.activeProject ?? ''), () => {}, () => {});
  private refreshExternal(project: string) {
    // El lienzo no espera a la cola: una consulta lenta de Git o GitHub, quizá de otro proyecto, no impide editarlo.
    this.abrirExterno(project); void this.leerLienzo(project);
    return this.ext.refresh();
  }
  /** Cambio de proyecto: se descartan los snapshots del anterior antes de esperar nada. */
  private abrirExterno(project: string) {
    if (ext.project === project) return;
    resetExt(project); this.emit({ type: 'world', world: buildWorld(), active: project });
  }
  private turno = 0;
  private lectura: { project: string; fin: Promise<void> } | null = null;
  /**
   * Lee la disposición guardada y sus relaciones. Solo hidrata una lectura válida (ausente = vacío válido); si falla,
   * el JSON no es un documento o no hay respuesta, se conserva lo que haya, no se escribe nada y se puede reintentar.
   */
  private leerLienzo(project: string): Promise<void> {
    if (ext.project !== project || ext.layoutOk) return Promise.resolve();
    if (this.lectura?.project === project) return this.lectura.fin;
    const esta = { project, fin: Promise.resolve() };
    const turno = ++this.turno;
    let plazo: ReturnType<typeof setTimeout> | undefined;
    // Otra lectura posterior o un guardado propio ya mandan sobre esta.
    const vigente = () => turno === this.turno && project === appState.activeProject && ext.project === project && !ext.layoutOk;
    const fallo = (motivo: string) => {
      ext.layoutError = motivo;
      if (!layoutFailed.has(project)) { layoutFailed.add(project); appActions.pushToast('No se pudo leer el lienzo de Brain; no se guardará hasta poder leerlo.', 'error'); }
    };
    const avisar = () => this.emit({ type: 'world', world: buildWorld(), active: project });
    const leer = Promise.allSettled([ipcBrain.links(project), ipcBrain.canvas(project)]).then(([links, layout]) => {
      if (!vigente()) return;
      if (links.status === 'fulfilled') ext.links = links.value;
      const doc = parseLayout(layout);
      if (doc !== undefined) { ext.layout = doc; ext.layoutOk = true; ext.layoutError = null; freshCanvas = project; this.bumpLayoutVer(); }
      else fallo(layout.status === 'rejected' ? String(layout.reason) : 'El documento guardado no es válido.');
      avisar();
    });
    const limite = new Promise<void>(fin => { plazo = setTimeout(() => { if (vigente()) { fallo('No hubo respuesta en 10 s.'); avisar(); } fin(); }, ESPERA_LECTURA_MS); });
    esta.fin = Promise.race([leer, limite]).finally(() => { clearTimeout(plazo); if (this.lectura === esta) this.lectura = null; });
    this.lectura = esta;
    return esta.fin;
  }
  releerLienzo(): Promise<void> {
    const project = ext.project;
    if (!project || ext.layoutOk || this.lectura) return this.lectura?.fin ?? Promise.resolve();
    ext.layoutError = null;
    this.emit({ type: 'world', world: buildWorld(), active: project });
    return this.leerLienzo(project);
  }
  private async loadExternal(project: string) {
    if (!project) return;
    this.abrirExterno(project);
    const deploys = ipcCoolify.listLinks(project).then(ls => Promise.all(ls.map(async link => ({ link, last: (await ipcCoolify.listDeployments(link.id, 1).catch(() => []))[0] ?? null }))));
    const [log, pulls, branches, docker, dep] = await Promise.allSettled([ipcGit.log(project), githubPr.listRepo(project), ipcGit.branchInventory(project), ipcDocker.list(project), deploys, this.leerLienzo(project)]);
    const cajas = await ipcSandboxes.list(project).catch(() => null);
    // Respuesta tardía: el proyecto activo cambió o el contexto ya es de otro dueño.
    if (project !== appState.activeProject || ext.project !== project) return;
    // Una lectura fallida marca «error»; los datos previos del mismo proyecto se conservan, nunca los de otro.
    const tomar = <T,>(k: Externo, r: PromiseSettledResult<T>, ok: (v: T) => void) => { if (r.status === 'fulfilled') { ok(r.value); ext.estado[k] = 'ok'; } else ext.estado[k] = 'error'; };
    tomar('deploys', dep, v => { ext.deploys = v; });
    tomar('log', log, v => { ext.log = v; });
    // Una respuesta con error o sin sesión de GitHub no demuestra que no haya PR: cuenta como lectura fallida.
    tomar('pulls', pulls, v => { const l = lecturaPulls(v); ext.pullsMsg = l.mensaje; if (l.ok) ext.pulls = v.pulls; });
    if (pulls.status === 'fulfilled' && !lecturaPulls(pulls.value).ok) ext.estado.pulls = 'error';
    if (pulls.status === 'rejected') ext.pullsMsg = String(pulls.reason);
    // El inventario es la fuente de ramas, worktrees y agentes; un fallo no borra el del mismo proyecto.
    tomar('branches', branches, v => { ext.inventory = v; ext.branchesMsg = null; });
    if (branches.status === 'rejected') ext.branchesMsg = String(branches.reason);
    tomar('docker', docker, v => { ext.docker = v; anotarCpu(ext.cpu, v); });
    if (cajas) ext.sandboxes = cajas;
    this.emit({ type: 'world', world: buildWorld(), active: project });
  }
  async saveNote(title: string, body: string, kind = 'decision'): Promise<boolean> {
    if (!appState.activeProject || !title.trim()) return false;
    const k = (({ decision: 'decision', requirement: 'preference', constraint: 'constraint', learning: 'fact', reference: 'evidence' } as Record<string, string>)[kind] ?? 'fact') as any;
    try {
      await ipcBrain.save(appState.activeProject, { id: null, version: null, global: false, task: null, kind: k, title: title.trim(), body: body.trim(), source: 'lienzo', sourceTask: null, sourceRun: null, share: false, validUntil: null }, true);
    } catch (e) { appActions.pushToast(String(e), 'error'); return false; }
    try { await appActions.searchBrain(appState.brainQuery ?? ''); } catch (e) { appActions.pushToast(String(e), 'error'); }
    return true;
  }
  /**
   * Resuelve en serie por lotes (`brain_entries_by_ids`) las tarjetas colocadas en el lienzo que quedaron
   * fuera de los 60 resultados de `brain_search`, y limpia entradas ya cubiertas por la búsqueda o retiradas del lienzo.
   */
  private async syncPlacedEntries(project: string, manualRetry = false): Promise<void> {
    if (ext.project !== project || !ext.layoutOk || appState.activeProject !== project) return;
    const visita = extVisita;
    const seq = ++this.placedSyncSeq;
    const searchIds = new Set(appState.brainEntries.map(b => String(b.id)));
    const placedIds = new Set(tarjetasFaltantes(ext.layout?.cards, new Set()));
    let pruned = false;
    for (const id of [...ext.canvasEntries.keys()]) {
      const sid = String(id);
      if (searchIds.has(sid) || (!placedIds.has(sid) && !ext.pendingPlaced.has(id))) {
        ext.canvasEntries.delete(id);
        ext.pendingPlaced.delete(id);
        pruned = true;
      }
    }
    const missing = [...placedIds].filter(id => !searchIds.has(id)).map(recuerdoId).filter((id): id is number => id !== null);
    if (!missing.length) {
      ext.placedWarned = false;
      if (pruned) this.emit({ type: 'world', world: buildWorld(), active: project });
      return;
    }
    if (typeof ipcBrain.entriesByIds !== 'function') return;
    try {
      const loaded = await this.fetchEntriesByIds(project, visita, missing);
      if (visita !== extVisita || seq !== this.placedSyncSeq || ext.project !== project || appState.activeProject !== project) return;
      const nowSearch = new Set(appState.brainEntries.map(b => String(b.id)));
      const nowPlaced = new Set(tarjetasFaltantes(ext.layout?.cards, new Set()));
      const nextMap = new Map<number, BrainEntry>();
      for (const b of loaded) {
        if (b.id !== null && !nowSearch.has(String(b.id)) && (nowPlaced.has(String(b.id)) || ext.pendingPlaced.has(b.id))) {
          nextMap.set(b.id, b);
        }
      }
      for (const id of ext.pendingPlaced) {
        const cur = ext.canvasEntries.get(id);
        if (cur && !nowSearch.has(String(id)) && !nextMap.has(id)) nextMap.set(id, cur);
      }
      ext.canvasEntries = nextMap;
      ext.placedWarned = false;
      this.emit({ type: 'world', world: buildWorld(), active: project });
    } catch (err) {
      if (visita !== extVisita || seq !== this.placedSyncSeq || ext.project !== project || appState.activeProject !== project) return;
      if (!ext.placedWarned || manualRetry) {
        ext.placedWarned = true;
        this.emit({
          type: 'notice',
          tone: 'bad',
          title: 'No se pudieron cargar recuerdos del lienzo',
          detail: String(err instanceof Error ? err.message : err),
          action: { label: 'Reintentar', run: () => { void this.syncPlacedEntries(project, true); } },
        });
      }
    }
  }
  private async fetchEntriesByIds(project: string, visita: number, ids: readonly number[]): Promise<BrainEntry[]> {
    const unique = [...new Set(ids)].filter(id => Number.isSafeInteger(id) && id >= 0);
    if (!unique.length) return [];
    const out: BrainEntry[] = [];
    for (let i = 0; i < unique.length; i += ENTRIES_BY_IDS_LIMIT) {
      if (visita !== extVisita || appState.activeProject !== project) return [];
      const rows = await ipcBrain.entriesByIds(project, unique.slice(i, i + ENTRIES_BY_IDS_LIMIT));
      if (visita !== extVisita || appState.activeProject !== project) return [];
      if (Array.isArray(rows)) out.push(...rows);
    }
    return out;
  }
  estaEnBusqueda(projectId: string, noteId: string): boolean {
    return appState.activeProject === projectId && appState.brainEntries.some(b => String(b.id) === noteId);
  }
  async loadNote(projectId: string, noteId: string): Promise<Note> {
    const id = recuerdoId(noteId);
    if (id === null) throw new Error('Identificador de recuerdo no válido.');
    const visita = extVisita;
    const b = await ipcBrain.entry(projectId, id);
    if (!b || typeof b !== 'object') throw new Error('el recuerdo ya no está disponible en este proyecto');
    if (b.id !== null && visita === extVisita && ext.project === projectId && appState.activeProject === projectId) {
      ext.canvasEntries.set(b.id, b);
      ext.pendingPlaced.add(b.id);
    }
    return brainEntryToNote(b, projectId);
  }
  async loadOmittedNotes(projectId: string, noteIds: readonly string[]): Promise<Note[]> {
    const ids = [...new Set(noteIds)].map(recuerdoId).filter((id): id is number => id !== null);
    if (!ids.length) return [];
    const visita = extVisita;
    const dedupKey = `${visita}\0${projectId}\0${ids.join(',')}`;
    const existing = this.omittedInFlight.get(dedupKey);
    if (existing) {
      const notes = await existing;
      return visita !== extVisita || appState.activeProject !== projectId ? [] : notes;
    }
    const task = (async () => {
      const rows = await this.fetchEntriesByIds(projectId, visita, ids);
      return visita !== extVisita || appState.activeProject !== projectId ? [] : rows.map(b => brainEntryToNote(b, projectId));
    })();
    const tracked = task.finally(() => {
      if (this.omittedInFlight.get(dedupKey) === tracked) this.omittedInFlight.delete(dedupKey);
    });
    this.omittedInFlight.set(dedupKey, tracked);
    return tracked;
  }
  /** Relaciones de la disposición ya leída. Antes de leerla no se escribe nada: no se pisa lo que ya había. */
  canvasLeido(pid: string): Relaciones | undefined {
    if (!pid || ext.project !== pid || !ext.layoutOk) return undefined;
    const r: Relaciones = new Map();
    for (const l of ext.links) if (l.id !== null) r.set(`${l.from}>${l.to}`, [...(r.get(`${l.from}>${l.to}`) ?? []), l.id]);
    return r;
  }
  async saveCanvas(pid: string, cv: World['canvas'][string], relaciones: Relaciones): Promise<boolean> {
    let ok = true;
    const fallo = (m: string) => { ok = false; appActions.pushToast(m, 'error'); };
    try { await ipcBrain.saveCanvas(pid, JSON.stringify(cv)); } catch (e) { fallo(`No se pudo guardar el lienzo: ${e}`); return false; }
    // Una lectura iniciada antes de esta escritura ya no puede sustituirla.
    if (ext.project === pid) {
      ext.layout = cv;
      ext.layoutOk = true;
      ext.pendingPlaced.clear();
      const placedIds = new Set(tarjetasFaltantes(cv.cards, new Set()));
      for (const id of [...ext.canvasEntries.keys()]) {
        if (!placedIds.has(String(id))) ext.canvasEntries.delete(id);
      }
    }
    // Relaciones entre notas confirmadas: las que el usuario dibuja se crean en Brain; las que quita, se borran.
    // Solo se tocan esas, y siempre contra lo que hay ahora en Brain: las que no se llegaron a mostrar no se borran.
    const cardsById = new Map(cv.cards.map(c => [c.id, c]));
    const quiere = paresConfirmadosDe(cv);
    const crear = [...quiere].filter(k => !relaciones.get(k)), quitar = [...relaciones.keys()].filter(k => !quiere.has(k));
    if (!crear.length && !quitar.length) return ok;
    let links: BrainLink[];
    try { links = await ipcBrain.links(pid); } catch (e) { fallo(`No se pudieron leer las relaciones de Brain: ${e}`); return false; }
    const de = (k: string) => links.filter(l => `${l.from}>${l.to}` === k);
    // Las del lienzo son siempre «relacionado»; otra relación del mismo par no es suya.
    const propias = (k: string) => de(k).flatMap(l => (l.kind === 'relacionado' && l.id !== null ? [l.id] : []));
    const huerfanas = new Set<string>();
    const esRecuerdo = (id: number) => !!cv.omitted?.includes(String(id)) || cv.cards.some(c => c.noteId === String(id));
    for (const k of crear) {
      if (de(k).length) { relaciones.set(k, propias(k)); continue; }
      const [from, to] = k.split('>').map(Number), l: BrainLink = { id: null, from, to, kind: 'relacionado', note: '' };
      relaciones.set(k, null); // Un fallo no demuestra que no se creara: si luego se quita, hay que comprobarlo.
      try { const id = await ipcBrain.link(pid, l, true); relaciones.set(k, [id]); links = [...links, { ...l, id }]; }
      catch (e) {
        const msg = String(e);
        // Arista huérfana invisible (p. ej. nota propia `c<timestamp>` quitada en un lienzo previo):
        // al menos un extremo no existe en `cv.cards` y el núcleo confirma que los recuerdos no existen.
        if ((!cardsById.has('c' + from) || !cardsById.has('c' + to)) && msg.includes(RECUERDOS_NO_DISPONIBLES)) {
          relaciones.delete(k);
          huerfanas.add(k);
          // Entre dos recuerdos la dibujó el usuario: se avisa, sin dejarla pendiente porque reintentar no serviría.
          if (esRecuerdo(from) && esRecuerdo(to)) appActions.pushToast('No se pudo guardar la relación: uno de los dos recuerdos ya no está disponible en este proyecto.', 'error');
        } else {
          fallo(`No se pudo guardar la relación entre dos recuerdos. Se reintentará con el próximo cambio del lienzo. Motivo: ${msg}`);
        }
      }
    }
    for (const k of quitar) {
      // Solo las que el lienzo mostraba: una relación nueva del mismo par se conserva.
      const vistas = relaciones.get(k) ?? propias(k);
      let hecho = true;
      for (const id of vistas.filter(id => links.some(l => l.id === id))) {
        try { await ipcBrain.unlink(pid, id); links = links.filter(l => l.id !== id); } catch (e) { hecho = false; fallo(String(e)); }
      }
      if (hecho) relaciones.delete(k);
    }
    if (huerfanas.size) {
      const limpio = { ...cv, edges: cv.edges.filter(e => { const par = parDeLienzo(e, cardsById); return par === null || !huerfanas.has(par); }) };
      try {
        await ipcBrain.saveCanvas(pid, JSON.stringify(limpio));
        if (ext.project === pid) ext.layout = limpio;
        this.emit({ type: 'aristasHuerfanas', projectId: pid, pares: [...huerfanas] });
      } catch (e) {
        fallo(`No se pudo guardar el lienzo: ${e}`);
      }
    }
    if (ext.project === pid) ext.links = links;
    return ok;
  }
  async decideProposal(noteId: string, approve: boolean, share = false): Promise<boolean> {
    if (!noteId.startsWith('inf-')) return false;
    const id = Number(noteId.slice(4));
    if (!Number.isFinite(id)) return false;
    const projectId = appState.activeProject ?? '';
    // Aceptada en cuanto lo confirma el núcleo: el lienzo cambia ya y cuenta como pendiente al cerrar. El refresco sigue aparte.
    if (approve) return new Promise((resolver, fallar) => {
      appActions.decideBrainInference(id, true, share, entrada => {
        this.emit({ type: 'desenlace', projectId, noteId, desenlace: 'aceptada', entrada });
        resolver(true);
      }).then(resolver, fallar);
    });
    const ok = await appActions.decideBrainInference(id, false, share);
    if (ok) this.emit({ type: 'desenlace', projectId, noteId, desenlace: 'rechazada' });
    return ok;
  }
  /** Archiva (olvida) un recuerdo con control de versión: si otro lo cambió, el núcleo lo rechaza. */
  async archiveNote(noteId: string) {
    const projectId = appState.activeProject;
    const numId = recuerdoId(noteId);
    const e = appState.brainEntries.find(b => String(b.id) === noteId)
      ?? (numId !== null && projectId && ext.project === projectId ? ext.canvasEntries.get(numId) : undefined);
    if (!e || e.id === null || !projectId) return;
    try { await ipcBrain.forget(projectId, e.id, e.version ?? 0); } catch (err) { appActions.pushToast(String(err), 'error'); return; }
    if (ext.project === projectId) { ext.canvasEntries.delete(e.id); ext.pendingPlaced.delete(e.id); }
    // Como al aceptar: el lienzo cambia al confirmar el núcleo, antes de que el autoguardado cree una relación ya imposible.
    appActions.dropBrainEntry(e.id);
    this.emit({ type: 'desenlace', projectId, noteId, desenlace: 'archivada' });
    try { await appActions.searchBrain(appState.brainQuery ?? ''); appActions.pushToast('Recuerdo archivado', 'ok'); }
    catch (err) { appActions.pushToast(String(err), 'error'); }
  }
  /** Inserta `@BRAIN-id` en el borrador de la sesión activa. */
  referenceNote(noteId: string) {
    const sid = this.activeSession();
    if (!sid) { appActions.pushToast('Abre una conversación para referenciar el recuerdo', 'warn'); return; }
    insertInto(sid, `@BRAIN-${noteId} `);
    appActions.pushToast(`@BRAIN-${noteId} añadido al borrador`, 'info');
  }
  async openDiff(path: string) { await appActions.openFileDiff(path); }
  async openFile(path: string) { await appActions.openFileInEditor(path); }
  async acceptTask(id: string) { const t = appState.tasks.find(x => 'T-' + x.id === id); if (t && appState.activeProject) await aceptarTarea(taskDeps(), appState.activeProject, t); }
  async retryTask(id: string) { const t = appState.tasks.find(x => 'T-' + x.id === id); if (t && appState.activeProject) await reintentarTarea(taskDeps(), appState.activeProject, t); }
  async taskRuns(id: string) {
    const project = appState.activeProject, t = appState.tasks.find(x => 'T-' + x.id === id);
    return project && t ? ipcTasks.runs(project, t.id) : [];
  }
  async larryPropose() { await appActions.proposeLarryCommits(); }
  async larryRefresh() { await this.refreshExternal(appState.activeProject ?? ''); }
  /** Si la sesión activa tiene worktree propio, Larry revisa ese árbol; si no, el checkout del proyecto. */
  async larryStatus(): Promise<LarryStatus> {
    const project = appState.activeProject ?? '';
    const sid = this.activeSession();
    const id = sid === null ? NaN : Number(sid);
    const session = sid === null ? null : appState.sessions[sid];
    if (Number.isFinite(id) && session?.worktree) {
      return { project, checkout: session.worktree, source: 'tarea', sessionId: id, tasks: appState.tasks.filter(t => t.sessions.some(s => s.id === id)).map(t => ({ id: t.id, title: t.title })), status: await ipcSessions.gitStatus(id) };
    }
    return { project, checkout: project, source: 'proyecto', sessionId: null, tasks: [], status: await ipcGit.status(project) };
  }
  async larrySetStaged(source: LarryStatus, selected: string[], action: AccionIndice): Promise<void> {
    const sid = this.activeSession();
    const session = sid === null ? null : appState.sessions[sid];
    const currentSession = session?.worktree ? Number(sid) : null;
    const checkout = session?.worktree ?? appState.activeProject;
    if (source.project !== appState.activeProject || source.sessionId !== currentSession || source.checkout !== checkout) {
      throw new Error('El checkout activo cambió. Actualiza la selección antes de continuar.');
    }
    const plan = seleccionIndice(unirCambiosPorRuta(source.status.changes), selected, action);
    if (!plan.rutas.length) throw new Error('No hay archivos seleccionados para esta acción.');
    if (action === 'preparar') await ipcGitOps.stage(source.project, plan.rutas, source.sessionId);
    else await ipcGitOps.unstage(source.project, plan.rutas, source.sessionId);
  }
  async larryOpenFile(path: string, sessionId: number | null): Promise<boolean> {
    const root = sessionId === null ? appState.activeProject : appState.sessions[String(sessionId)]?.worktree;
    if (!root) throw new Error('El checkout ya no está disponible. Actualiza los cambios.');
    return appActions.openFileInEditor(`${root.replace(/[\\/]+$/, '')}/${path}`, sessionId, path);
  }
  async larryDiff(path: string, mode: 'staged' | 'unstaged', orig: string | null, sessionId: number | null): Promise<LarryDiff> {
    try {
      const t = await ipcGit.diffRef(appState.activeProject ?? '', mode, path, { orig, session: sessionId });
      return { ok: true, old: t.old, new: t.new };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  async openWorktree(path: string, editor: boolean) { await ipcApi.openWorktree(path, editor); }
  /** Publicación de la rama del proyecto y la sesión activos al crearla; la UI la descarta al cambiar de proyecto. */
  publicacion(onChange: (s: EstadoPublicacion) => void) {
    const project = appState.activeProject ?? '';
    const n = Number(this.activeSession());
    const session = Number.isFinite(n) && this.activeSession() !== null ? n : null;
    return crearPublicacion({
      draft: base => ipcPr.draft(project, session, base),
      review: (d, e) => ipcPr.reviewPublish(project, session, d, e.title, e.body, e.asDraft),
      publish: (d, e, proof) => ipcPr.publish(project, session, d, e.title, e.body, e.asDraft, proof),
      cancel: cancelReview,
    }, onChange);
  }
  async larryApply() { await appActions.applyLarryCommits(); await this.larryRefresh(); }
  async larryPublicar(): Promise<RevisionPush> {
    const project = appState.activeProject;
    if (!project) throw new Error('No hay un proyecto activo.');
    // El proyecto y el destino quedan fijados al revisar: el código no autoriza otra publicación.
    const upstream = !appState.gitStatus?.upstream;
    const review = await ipcGitOps.reviewPush(project, upstream);
    return {
      message: review.message,
      code: review.code,
      confirmar: async typed => {
        const done = await ipcGitOps.push(project, upstream, { id: review.id, typed });
        if (project === appState.activeProject) { await appActions.selectProject(project); await this.refreshExternal(project); }
        return done;
      },
      cancelar: async () => { await cancelReview(review.id).catch(() => {}); },
    };
  }
  async containerAction(id: string, action: string) {
    const project = appState.activeProject;
    if (project && ext.project === project && ext.sandboxes.some(s => s.runtimeId === id)) {
      if (action === 'stop') await ipcSandboxes.stop(id);
      else if (action === 'remove') await ipcSandboxes.remove(id);
      else throw new Error('Un sandbox parado no se vuelve a arrancar: crea otro.');
      return this.refreshExternal(project);
    }
    // Sólo se actúa sobre un contenedor del contexto coherente: snapshot de este proyecto y leído sin error.
    if (!project || ext.project !== project || ext.estado.docker !== 'ok' || ![...(ext.docker?.compose ?? []), ...(ext.docker?.linked ?? [])].some(c => c.id === id)) throw new Error('El estado de Docker de este proyecto no está confirmado; vuelve a intentarlo cuando cargue.');
    await ipcDocker.action(project, id, action as ContainerAction);
    await this.refreshExternal(project);
  }
  /** Lectura ligera: no toca el resto del mundo ni borra lo que ya se sabía del motor y las imágenes. */
  async containersLive(): Promise<LecturaContenedores | null> {
    const project = appState.activeProject;
    if (!project) return null;
    const [v, cajas] = await Promise.all([ipcDocker.list(project, true), ipcSandboxes.list(project).catch(() => null)]);
    if (project !== appState.activeProject || ext.project !== project) return null;
    if (v.status !== 'ok') return { project, error: { status: v.status, message: v.message ?? '' }, filas: [], sueltos: [] };
    ext.docker = { ...v, engine: ext.docker?.engine ?? null, images: ext.docker?.images ?? [] };
    ext.estado.docker = 'ok';
    if (cajas) ext.sandboxes = cajas;
    anotarCpu(ext.cpu, v);
    return { project, error: null, filas: filasContenedores(project, v, ext.sandboxes, ext.cpu), sueltos: (v.unlinked ?? []).map(c => ({ id: c.id, name: c.name })) };
  }
  async containerLogs(id: string) { return ipcDocker.logs(this.proyectoActivo(), id); }
  async containerExec(id: string, command: string) {
    if (!ext.sandboxes.some(s => s.runtimeId === id)) return ipcDocker.exec(this.proyectoActivo(), id, command);
    const r = await ipcSandboxes.exec(id, ['sh', '-c', command]);
    return { code: r.exitCode, output: [r.stdout, r.stderr].filter(Boolean).join('\n') };
  }
  async containerLink(id: string, name: string, link: boolean) {
    const project = this.proyectoActivo();
    await (link ? ipcDocker.link(project, id, name) : ipcDocker.unlink(id));
    await this.refreshExternal(project);
  }
  /** Un sandbox trabaja sobre una tarea abierta: sin ella no hay copia del código que darle. */
  async createSandbox() {
    const project = this.proyectoActivo();
    const d = await ipcSandboxes.diagnostics();
    if (!d.available) throw new Error('Falta Docker Sandboxes (sbx) en este equipo.');
    const tarea = await ipcWork.current(project);
    if (!tarea) throw new Error('Empieza antes una tarea: el sandbox trabaja sobre su copia del código.');
    await ipcSandboxes.create({ project, workspaceId: 'ws:' + tarea.id });
    await this.refreshExternal(project);
  }
  private proyectoActivo() {
    if (!appState.activeProject) throw new Error('Abre un proyecto.');
    return appState.activeProject;
  }
  activeProject() { return appState.activeProject ?? ''; }
  setFocus(on: boolean) { appActions.holdNotices(on); }
  activeSession() { const p = chatPanes(appState.chatLayout.root); return (p.find(x => x.key === appState.chatLayout.active) ?? p[0])?.session ?? null; }
  theme(): ThemeId { return toThemeId(appState.theme, 'noche'); }
  async world() { return buildWorld(); }
  async messages(sid: string) { await appActions.loadSessionHistory(sid); return buildMessages(sid); }
  /** Mismo pipeline de bloques que el compositor (texto, imágenes y archivos en orden); los hilos no usan comandos de barra. */
  async send(sid: string, parts: Part[]) {
    const noop = () => {};
    await sendParts(sid, parts.map(p => (p.kind === 'text' ? p : { kind: 'file' as const, name: p.name, ready: p.ready })), { openModel: noop, openPerms: noop, toggleFocus: noop, toggleConsole: noop });
  }
  async respondPermission(messageId: string, allow: boolean, scope: 'once' | 'session' = 'once') {
    const [, sid, ...rest] = messageId.split(':');
    const req = rest.join(':');
    if (sid && req) await appActions.respondPermission(sid, req, allow, scope);
  }
  async selectProject(id: string) {
    // Lo que no se ha guardado no se pierde al cambiar de proyecto: se conserva como borrador y se avisa.
    const blockers = switchBlockers();
    if (blockers.length) { persistDrafts(); appActions.pushToast(`Borradores conservados: ${blockers.join(' · ')}`, 'info'); }
    await appActions.selectProject(id);
  }
  async openSession(sid: string) {
    const s = appState.sessions[sid];
    if (!s) throw new Error(`La sesión ${sid} ya no existe.`);
    appActions.openSessionInWorkbench(sid);
    // El historial ACP puede haber llegado antes de que Next se suscribiera.
    if (appState.turnsBySession[sid]) {
      this.emit({ type: 'messages', sessionId: sid, messages: buildMessages(sid), streaming: !!appState.streamingBySession[sid] });
    }
  }
  async createSession(project: string, title: string, task?: number) {
    if (project !== appState.activeProject) await this.selectProject(project);
    const made = await createConfigured(task ?? null);
    if (made && title) await appActions.renameSession(made.sid, title);
    return made?.sid ?? null;
  }
  async renameSession(sid: string, title: string) { await appActions.renameSession(sid, title, true); }
  async createThread(parentId: string, engine: string) {
    if (appState.halt) {
      const error = 'Detener está activo: reanuda para delegar.';
      appActions.pushToast(error, 'warn');
      return { ok: false as const, error };
    }
    return appActions.createSubsession(parentId, engine);
  }
  async createProject(name: string) { await appActions.createProject(name); }
  externalAttention() {
    const owner = attentionProject() ?? appState.activeProject ?? '';
    const h4 = pendingAttention().map(x => ({ id: 'h4-' + x.id, projectId: owner, title: (x.status === 'uncertain' ? 'Reconcilia · ' : 'Aprueba · ') + x.effectLabel, detail: `${x.provider} · ${x.targetKey}`,
      open: () => controlActions.open(x.status === 'uncertain' ? 'killswitch' : 'aprobaciones', owner) }));
    // Índice global mínimo: permisos pendientes de sesiones de proyectos inactivos (los del activo ya salen de sus mensajes).
    const perms = Object.entries(appState.permissionsBySession).flatMap(([sid, list]) => {
      const s = appState.sessions[sid];
      if (!s || s.project === appState.activeProject) return [];
      return (list ?? []).map(p => ({ id: `perm:${sid}:${p.requestId}`, projectId: s.project, sessionId: sid, title: `Autorizar ${p.toolName}`, detail: `${engineLabel(s.engine)} · ${s.title || s.name || `Sesión #${s.id}`}` }));
    });
    return [...h4, ...perms];
  }
  setTheme(t: ThemeId) { appActions.setTheme(t === 'claro' ? 'light' : 'dark'); }
  subscribe(fn: (e: LiveEvent) => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
}
