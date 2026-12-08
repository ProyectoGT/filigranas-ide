// Backend real: proyecta el estado del núcleo (store de src/app sobre IPC Tauri) al contrato
// del Artifact definitivo. La presentación del Artifact no cambia; sólo cambia la fuente de datos.
import { createEffect, createRoot, on } from 'solid-js';
import { brain as ipcBrain, dockerContainers as ipcDocker, git as ipcGit, githubPr, type LogRow, type PullSummary, type DockerView, sessions as ipcSessions, type BrainEntry, type Task as CoreTask, type Session as CoreSession } from '../../ipc';
import { appActions, appState } from '../../app/store';
import { chatPanes } from '../../chatPanels';
import { unifiedDiff } from '../../unifiedDiff';
import type { World, LiveEvent, FiligranasBackend } from './backend';
import type { Agent, Busy, Message, Note, NoteKind, Part, Project, Session, Task } from '../types';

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
const ext: { log: LogRow[]; pulls: PullSummary[]; docker: DockerView | null; project: string } = { log: [], pulls: [], docker: null, project: '' };

function buildWorld(): World {
  const ap = appState.activeProject ?? '';
  const now = Date.now();
  const projects: Project[] = appState.projects.filter(p => !p.archived).map(p => ({
    id: p.path, name: p.name, path: p.path.replace(/^\/Users\/[^/]+/, '~'),
    branch: p.path === appState.activeProject ? appState.gitStatus?.branch ?? '' : '',
    seed: hash(p.path) % 997, hue: hash(p.name) % 360, status: '', next: '', progress: 0,
  }));
  const core = Object.values(appState.sessions);
  const ids = new Set(core.map(s => String(s.id)));
  const sessions: Session[] = core.map(s => {
    const sid = String(s.id);
    return {
      id: sid, projectId: ap, title: s.title || s.name || `Sesión #${s.id}`,
      agent: s.engine, model: appState.modelBySession?.[sid] ?? s.engine, state: state(sid, s),
      updatedAt: now, parentId: s.parentSession && ids.has(String(s.parentSession)) ? String(s.parentSession) : undefined,
      context: [s.branch, s.task].filter(Boolean) as string[],
    };
  });
  const engines = [...new Set(core.map(s => s.engine))];
  const agents: Agent[] = engines.map(e => {
    const mine = sessions.filter(s => s.agent === e);
    const run = mine.find(s => s.state === 'running');
    return { id: e, name: e, role: 'Proveedor de ejecución', model: e, state: run ? 'running' : mine.some(s => s.state === 'waiting') ? 'waiting' : 'idle', task: run?.title, projectId: ap };
  });
  const notes: Note[] = appState.brainEntries.map((b: BrainEntry) => ({
    id: String(b.id), projectId: ap, title: b.title, kind: NOTE_KIND[b.kind] ?? 'doc',
    status: 'approved', tags: [], at: b.updated * (b.updated < 1e12 ? 1000 : 1), body: b.body, links: [],
  }));
  for (const inf of appState.brainInferences) notes.push({ id: 'inf-' + inf.id, projectId: ap, title: inf.draft.title, kind: NOTE_KIND[inf.draft.kind] ?? 'idea', status: 'proposal', tags: [], at: now, body: inf.draft.body, links: [] });
  const cols = 3;
  const canvas: World['canvas'] = { [ap]: { groups: [], edges: [], cards: notes.map((n, i) => ({ id: 'c' + n.id, noteId: n.id, x: 40 + (i % cols) * 300, y: 40 + Math.floor(i / cols) * 200, w: 260, proposed: n.status === 'proposal' })) } } as any;
  const t0 = Math.min(...appState.tasks.map(t => t.createdAt), now);
  const toMin = (ms: number) => Math.round((ms - now) / 6e4);
  const tasks: Task[] = appState.tasks.map(t => ({
    id: 'T-' + t.id, title: t.title, lane: t.sessions[0]?.engine ?? 'tú', start: Math.max(-160, toMin(t.createdAt || t0)),
    end: phase(t.phase) === 'done' ? Math.min(0, toMin(t.updatedAt)) : undefined, state: phase(t.phase),
    deps: (t.waitingFor ?? []).map(d => 'T-' + d), sessionId: t.sessions[0] ? String(t.sessions[0].id) : undefined,
    model: t.sessions[0]?.engine ?? '', evidence: [], instructions: t.goal || '', tools: [], result: t.criteria || undefined,
  }));
  const jd = [...(appState.jevDecisions ?? [])].sort((x, y) => y.createdAt - x.createdAt)[0];
  const review = jd ? { verdict: jd.decisionKind.toUpperCase(), detail: `Jev · ${jd.reason}`, ok: !/rechaz|no_apto|deny|block/i.test(jd.decisionKind + jd.choiceJson) } : undefined;
  const ahead = appState.gitStatus?.ahead ?? 0;
  const commits = ext.log.slice(0, 30).map((l, i) => ({ sha: l.hash.slice(0, 7), msg: l.subject, files: 0, add: 0, del: 0, state: i < ahead ? 'local' : 'pushed', author: l.author, date: l.date, refs: l.refs }));
  const changes = (appState.gitStatus?.changes ?? []).map(c => ({ path: c.path, add: c.adds ?? 0, del: c.dels ?? 0, st: (c.status || 'M').trim().slice(0, 1) || 'M' }));
  const checkState = (p: PullSummary) => (p.checksFailed ? 'bad' : p.checksPending ? 'idle' : p.checksPassed ? 'ok' : 'idle');
  const prs = ext.pulls.map(p => ({ n: p.number, title: p.title, branch: p.branch, url: p.url,
    state: p.state === 'MERGED' ? 'merged' : p.state === 'CLOSED' ? 'closed' : p.isDraft ? 'draft' : 'open',
    checks: [[`${p.checksPassed} ok`, p.checksPassed ? 'ok' : 'idle'], [`${p.checksFailed} fallos`, p.checksFailed ? 'bad' : 'idle'], [`${p.checksPending} pendientes`, 'idle'], ['CI', checkState(p)]] }));
  const containers = (ext.docker as any)?.containers?.map((c: any) => ({ id: c.id, projectId: ap, name: c.name, image: c.image, state: /running|up/i.test(c.state) ? 'running' : 'stopped',
    cpu: [], mem: 0, memMax: 0, ports: c.ports ?? [], uptime: c.health ?? c.state })) ?? appState.dockerContainers.map(c => ({ id: c.id, projectId: ap, name: c.name, image: c.image, state: /running|up/i.test(c.state) ? 'running' : 'stopped', cpu: [], mem: 0, memMax: 0, ports: c.ports, uptime: c.health ?? c.state }));
  const artifacts = appState.studioScreens.map((d, i) => ({ id: String(d.id ?? 'scr' + i), name: d.name, kind: d.approved ? 'Pantalla aprobada' : 'Pantalla', versions: d.revision ? Array.from({ length: d.revision }, (_, k) => 'r' + (k + 1)) : ['r1'], updated: now, by: '', url: d.url }));
  const git = { branch: appState.gitStatus?.branch ?? '', head: (appState.gitStatus?.headSha ?? appState.gitStatus?.head ?? '').slice(0, 7), upstream: appState.gitStatus?.upstream ?? '', ahead, behind: appState.gitStatus?.behind ?? 0 };
  return {
    git, review, projects, sessions, agents, notes, canvas, tasks, flows: [], runs: [],
    commits, changes, prs, releases: [], artifacts, containers, logs: [], qa: [], diff: appState.activeDiffTexts ? unifiedDiff(appState.activeDiffTexts.old, appState.activeDiffTexts.new).rows.map(r => (r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' ') + r.text).join('\n') : '', away: [],
    files: appState.workspaceFiles, openFile: appState.openFile,
    services: appState.localServices.map(x => ({ id: x.id, name: x.name, state: x.state, port: x.port })),
  } as unknown as World;
}

function buildMessages(sid: string): Message[] {
  const out: Message[] = (appState.turnsBySession[sid] ?? []).map((t, i) => ({
    id: t.id || `${sid}-${i}`, sessionId: sid, role: t.role === 'user' ? 'user' : 'agent',
    author: t.role === 'user' ? 'Tú' : t.author || appState.sessions[sid]?.engine || 'Agente', at: t.timestamp ?? 0,
    text: t.code ? `${t.text}\n\`${t.code}\`` : t.text,
  }));
  for (const p of appState.permissionsBySession[sid] ?? []) out.push({
    id: `perm:${sid}:${p.requestId}`, sessionId: sid, role: 'agent', author: appState.sessions[sid]?.engine ?? 'Agente', at: Date.now(),
    text: p.summary, permission: { id: p.requestId, action: `Autorizar ${p.toolName}`, target: p.summary, risk: 'medium', status: 'pending' },
  });
  return out;
}

export class RealBackend implements FiligranasBackend {
  private subs = new Set<(e: LiveEvent) => void>();
  private emit = (e: LiveEvent) => this.subs.forEach(f => f(e));
  constructor() {
    createRoot(() => {
      createEffect(on(() => [appState.projects, appState.activeProject, appState.sessions, appState.permissionsBySession, appState.sendErrBySession,
        appState.streamingBySession, appState.brainEntries, appState.brainInferences, appState.tasks, appState.jevDecisions, appState.studioScreens, appState.dockerContainers, appState.workspaceFiles, appState.openFile, appState.localServices, appState.activeDiffTexts, appState.activeDiffFile, appState.larryPlan, JSON.stringify(appState.gitStatus), appState.gitStatus?.branch,
        JSON.stringify(Object.values(appState.sessions).map(s => [s.id, s.status, s.title]))], () => this.emit({ type: 'world', world: buildWorld(), active: appState.activeProject ?? '' }), { defer: true }));
      createEffect(() => {
        for (const sid of Object.keys(appState.turnsBySession)) {
          const list = appState.turnsBySession[sid];
          void list?.length; void list?.[list.length - 1]?.text; void appState.permissionsBySession[sid]?.length;
          this.emit({ type: 'messages', sessionId: sid, messages: buildMessages(sid), streaming: !!appState.streamingBySession[sid] });
        }
      });
      setInterval(() => this.emit({ type: 'tick' }), 2500);
      createEffect(on(() => appState.activeProject, (p) => { if (p) void this.refreshExternal(p); }));
      setInterval(() => { if (appState.activeProject) void this.refreshExternal(appState.activeProject); }, 60_000);
    });
  }
  private async refreshExternal(project: string) {
    const [log, pulls, docker] = await Promise.allSettled([ipcGit.log(project), githubPr.listRepo(project), ipcDocker.list(project)]);
    if (project !== appState.activeProject) return;
    ext.project = project;
    ext.log = log.status === 'fulfilled' ? log.value : [];
    ext.pulls = pulls.status === 'fulfilled' ? pulls.value.pulls : [];
    ext.docker = docker.status === 'fulfilled' ? docker.value : null;
    this.emit({ type: 'world', world: buildWorld(), active: project });
  }
  async saveNote(title: string, body: string, kind = 'decision') {
    if (!appState.activeProject || !title.trim()) return;
    const k = (({ decision: 'decision', requirement: 'preference', constraint: 'constraint', learning: 'fact', reference: 'evidence' } as Record<string, string>)[kind] ?? 'fact') as any;
    try {
      await ipcBrain.save(appState.activeProject, { id: null, version: null, global: false, task: null, kind: k, title: title.trim(), body: body.trim(), source: 'lienzo', sourceTask: null, sourceRun: null, share: false, validUntil: null }, true);
      await appActions.searchBrain(appState.brainQuery ?? '');
    } catch (e) { appActions.pushToast(String(e), 'error'); }
  }
  async decideProposal(noteId: string, approve: boolean) { if (noteId.startsWith('inf-')) await appActions.decideBrainInference(Number(noteId.slice(4)), approve, false); }
  async openDiff(path: string) { await appActions.openFileDiff(path); }
  async openFile(path: string) { await appActions.openFileInEditor(path); }
  async larryPropose() { await appActions.proposeLarryCommits(); }
  async larryApply() { await appActions.applyLarryCommits(); }
  async containerAction(id: string, action: string) { if (appState.activeProject) await ipcDocker.action(appState.activeProject, id, action as any); await this.refreshExternal(appState.activeProject!); }
  activeProject() { return appState.activeProject ?? ''; }
  activeSession() { const p = chatPanes(appState.chatLayout.root); return (p.find(x => x.key === appState.chatLayout.active) ?? p[0])?.session ?? null; }
  theme(): 'claro' | 'noche' { return appState.theme === 'light' ? 'claro' : 'noche'; }
  async world() { return buildWorld(); }
  async messages(sid: string) { await appActions.loadSessionHistory(sid); return buildMessages(sid); }
  async send(sid: string, parts: Part[]) {
    const text = parts.map(p => (p.kind === 'text' ? p.text : `[${p.name}]`)).join(' ').trim();
    appActions.appendTurn(sid, { id: `u-${Date.now()}`, role: 'user', author: 'Tú', text, timestamp: Date.now() });
    const num = Number(sid), s = appState.sessions[sid];
    if (!Number.isFinite(num) || !s) return;
    try { await ipcSessions.send(num, text, appState.effortBySession?.[sid] ?? 'Medio', null, [], s.engine, null); }
    catch (err) { appActions.setSendError(sid, true); appActions.pushToast(String(err), 'error'); }
  }
  async respondPermission(messageId: string, allow: boolean) {
    const [, sid, req] = messageId.split(':');
    if (sid && req) await appActions.respondPermission(sid, req, allow, 'once');
  }
  async selectProject(id: string) { await appActions.selectProject(id); }
  async openSession(sid: string) { appActions.openSessionInWorkbench(sid); }
  async createSession(_project: string, title: string) { await appActions.createSession('claude'); const sid = this.activeSession(); if (sid && title) await appActions.renameSession(sid, title); }
  async createThread(parentId: string, engine: string) { await appActions.createSubsession(parentId, engine); }
  async createProject(name: string) { await appActions.createProject(name); }
  setTheme(t: 'claro' | 'noche') { appActions.setTheme(t === 'claro' ? 'light' : 'dark'); }
  subscribe(fn: (e: LiveEvent) => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
}
