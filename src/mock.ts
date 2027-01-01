// Núcleo simulado para trabajar la interfaz en el navegador (`pnpm dev`)
// cuando no se puede compilar Rust. Solo se carga en desarrollo y fuera de
// Tauri; los datos viven en memoria y se pierden al recargar.
import { mockIPC } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';
import type { AgentConnectStep, BrainGraphData, BrainGraphFilter, BrainEntry, BrainInference, BrowseFolder, Entry, GithubLoginStatus, GithubRepo, Group, HealthRun, InboxItem, LocalService, OpenedProject, Project, ProjectCandidate, ProjectRemote, RegistroEntrada, RegistroInput, RegistroIssue, TaskPlan, WorkSession, Workspace } from './ipc';

const mockPlans: TaskPlan[] = [];

import extensionCatalog from '../src-tauri/resources/extensions/catalog.json';

// The browser preview exposes only bundled public instructions, never pretends
// to have read the personal configuration or files of the desktop user.
const instructionFiles = import.meta.glob<string>('../src-tauri/resources/**/*.md', { query: '?raw', import: 'default', eager: true });

const ROOT = '/Users/demo/repositorios';

const files: Record<string, string> = {
  'bitacola/package.json': '{\n  "name": "bitacola",\n  "version": "0.4.0",\n  "type": "module"\n}\n',
  'bitacola/README.md': '# Bitàcola\n\nCola de acciones autónomas por cliente.\n',
  'bitacola/src/lib/autonomy.ts': `import { Policy, Client } from './types'
import { enqueue } from './queue'

export function validate(client: Client, action: string) {
  const policy = policies.get(client.id)
  if (!policy) return { ok: false, reason: 'sin política' }

  if (policy.blocked.includes(action)) {
    return { ok: false, reason: 'acción bloqueada' }
  }

  return { ok: true }
}

// valida antes de encolar
export async function run(client: Client, action: string) {
  const check = validate(client, action)
  if (!check.ok) throw new Error(check.reason)
  await enqueue(client.id, action)
}
`,
  'bitacola/src/lib/queue.ts': `const pending: Array<{ client: string; action: string }> = []

export async function enqueue(client: string, action: string) {
  pending.push({ client, action })
}
`,
  'bitacola/src/lib/types.ts': 'export type Client = { id: string }\nexport type Policy = { blocked: string[] }\n',
  'bitacola/tests/queue.test.ts': "import { enqueue } from '../src/lib/queue'\n",
  'vantia/README.md': '# Vantia\n',
  'inventario-it/README.md': '# Inventario IT\n',
  'marbi-bcn/index.html': '<!doctype html>\n<title>Marbi BCN</title>\n',
  'album-boda/README.md': '# Álbum de boda\n',
  'kaza/README.md': '# Kaza\n',
  'calaix/README.md': '# Calaix\n',
  'filigranas/README.md': '# Filigranas\n',
};

let root: string | null = null;
let nextGroup = 5;
let nextPty = 1;
let nextSession = 1;
const mockServices = new Map<string, LocalService[]>();
const mockBranches = new Map<string, string>();
const mockSessions: any[] = [
  { id: 900, project: '/Users/demo/repositorios/calaix', engine: 'claude', name: 'diseño', providerSession: 'm', effort: null, worktree: '/tmp/wt/diseno', branch: 'ide/diseno', base: 'main', baseCommit: '84ab176', integrated: null, task: null, handoffFrom: null, paused: null },
];
// `?escenario=sesiones`: muchas sesiones en calaix para ver la lista por necesidad,
// con una PR abierta, una fusionada, una rama fusionada en main y una integrada.
const escenarioSesiones = typeof location !== 'undefined' && new URLSearchParams(location.search).get('escenario') === 'sesiones';
if (escenarioSesiones) {
  const calaix = `${ROOT}/calaix`;
  const s = (id: number, name: string, engine: string, branch: string, status: string | null, extra: Record<string, unknown> = {}) => ({
    id, project: calaix, engine, name, title: name, providerSession: `m${id}`, effort: null, worktree: `/tmp/wt/${id}`, branch, base: 'main',
    baseCommit: '84ab176', integrated: null, task: null, handoffFrom: null, paused: null, status, ...extra,
  });
  mockSessions.push(
    s(901, 'Permisos del compositor', 'claude', 'ide/permisos', 'esperando'),
    s(902, 'Cuotas de Codex en la barra', 'codex', 'ide/cuotas', 'terminada'),
    s(903, 'Indexar el grafo de Brain', 'claude', 'ide/brain', 'trabajando'),
    s(904, 'Virtualizar el diff por hunk', 'codex', 'ide/diff', 'trabajando'),
    s(905, 'Atajos de la terminal', 'agy', 'ide/atajos', 'trabajando'),
    s(906, 'Pruebas del índice', 'claude', 'ide/brain-tests', 'trabajando', { parentSession: 903 }),
    s(907, 'Migrar ajustes', 'claude', 'ide/ajustes', null),
    s(908, 'Notificaciones del sistema', 'codex', 'ide/avisos', null, { paused: 'Pausada por ti' }),
    s(909, 'Cola de reintentos', 'claude', 'ide/reintentos', 'terminada'),
    s(910, 'Icono de la app', 'codex', 'ide/icono', 'terminada'),
    s(911, 'Fuentes Geist', 'claude', 'ide/fuentes', 'terminada'),
    s(912, 'Limpieza técnica', 'claude', 'ide/limpieza', 'terminada', { integrated: 'f1e2d3' }),
  );
}
const mockChatKinds: Record<string, 'pm' | 'direct'> = {};
const mockManagers = new Map<string, any>();
let mockGithub: GithubLoginStatus | null = null;
const sessionAnswers = new Map<string, (decision: string) => void>();
const pendingApprovals = new Map<string, (decision: string) => void>();
const ptys = new Map<number, (data: string) => void>();
const groups: Group[] = [
  { id: 1, name: 'asserta' },
  { id: 2, name: 'webs' },
  { id: 3, name: 'aplicaciones' },
  { id: 4, name: 'herramientas' },
];
const meta: Record<string, { groupId: number | null; archived: boolean }> = {
  vantia: { groupId: 1, archived: false },
  'inventario-it': { groupId: 1, archived: false },
  'marbi-bcn': { groupId: 2, archived: false },
  'album-boda': { groupId: 2, archived: true },
  bitacola: { groupId: 3, archived: false },
  kaza: { groupId: 3, archived: false },
  calaix: { groupId: 4, archived: false },
  filigranas: { groupId: null, archived: false },
};

// Datos sintéticos de Brain, solo para la vista de desarrollo en navegador.
const mockBrainEntries: Array<BrainEntry & { project: string | null }> = [];
const mockBrainInferences: Array<BrainInference & { project: string }> = [];
let mockInferenceId = 1;
const mockCanvas = new Map<string, string>();
const mockLinks: any[] = [];
const mockSeeded = new Set<number>();
function mockBrainGraph(filter: BrainGraphFilter): BrainGraphData {
  const nodes: BrainGraphData['nodes'] = [];
  const edges: BrainGraphData['edges'] = [];
  const now = Math.floor(Date.now() / 1000);
  const themes = ['Arquitectura y decisiones', 'Contexto compartido', 'Validación de cambios', 'Continuidad entre sesiones'];
  projectNames().forEach((name, i) => {
    const project = `${ROOT}/${name}`;
    if (filter.project && filter.project !== project) return;
    const hub = `project:${project}`;
    nodes.push({ key: hub, id: 0, kind: 'project', title: name, project, date: now, url: null, body: null, source: null, matched: true });
    if (name === 'bitacola') {
      const task = 'task:bitacola:1', pull = 'pull:bitacola:7';
      nodes.push(
        { key: task, id: 1, kind: 'task', title: 'Revisar la cola', date: now, project, url: null, body: null, source: null, matched: true },
        { key: pull, id: 7, kind: 'pr', title: 'Integrar mejoras de la cola', date: now, project, url: 'https://github.com/demo/bitacola/pull/7', body: null, source: null, matched: true },
      );
      edges.push({ from: task, to: hub, kind: 'project_member' }, { from: task, to: pull, kind: 'pull' });
    }
    themes.forEach((title, j) => {
      const id = i * 10 + j + 1;
      const entry: BrainEntry & { project: string } = { id, version: 1, global: false, task: null, kind: j === 0 ? 'decision' : j === 3 ? 'outcome' : 'fact',
        title: `${title} · ${name}`, body: `Memoria de ejemplo de ${name}. Conserva las decisiones y sus fuentes para continuar el trabajo.`, source: `Nota de diseño · ${name}`,
        sourceTask: null, sourceRun: null, share: false, validUntil: null, created: now, updated: now - j * 86400, project };
      if (!mockSeeded.has(id)) { mockSeeded.add(id); mockBrainEntries.push(entry); }
    });
    for (const cur of mockBrainEntries.filter((e) => e.project === project)) {
      const key = `m:${cur.id}`;
      nodes.push({ key, id: cur.id!, kind: cur.kind, title: cur.title, date: cur.updated, project, url: null, body: cur.body, source: cur.source,
        validUntil: cur.validUntil, sourceTask: cur.sourceTask, sourceRun: cur.sourceRun,
        validity: cur.validUntil != null && cur.validUntil <= now ? 'caducado' : 'vigente', matched: true });
      edges.push({ from: key, to: hub, kind: 'project_member' });
    }
  });
  const global: BrainEntry & { project: null } = { id: 999, version: 1, task: null,
    kind: 'preference', title: 'Priorizar la continuidad', body: 'Conservar el contexto entre proyectos y sesiones.',
    source: 'Preferencia de ejemplo', project: null, global: true, share: false, sourceTask: null,
    sourceRun: null, validUntil: null, created: now, updated: now };
  if (!mockSeeded.has(global.id!)) {
    mockSeeded.add(global.id!);
    mockBrainEntries.push(global);
  }
  if (!filter.project) {
    for (const entry of mockBrainEntries.filter((entry) => entry.global)) {
      nodes.push({ ...entry, key: `m:${entry.id}`, id: entry.id!, date: entry.updated, url: null, matched: true,
        validity: entry.validUntil != null && entry.validUntil <= now ? 'caducado' : 'vigente' });
    }
  }
  const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
  const terms = fold(filter.query ?? '').split(/\s+/).filter(Boolean);
  const matches = new Set(nodes.filter(n => n.key === `m:${filter.focusId}` ||
    ((!filter.memoryOnly || n.key.startsWith('m:')) && (!filter.validity || filter.validity === n.validity)
    && (!filter.kind || n.kind === filter.kind) && (!filter.from || n.date >= filter.from) && (!filter.until || n.date < filter.until)
    && terms.every((term) => fold(`${n.title} ${n.body ?? ''} ${n.source ?? ''}`).includes(term)))).map(n => n.key));
  const visible = new Set(matches);
  for (const edge of edges) { if (matches.has(edge.from)) visible.add(edge.to); if (matches.has(edge.to)) visible.add(edge.from); }
  return { nodes: nodes.filter(n => visible.has(n.key)).map(n => ({ ...n, matched: matches.has(n.key) })), edges: edges.filter(e => visible.has(e.from) && visible.has(e.to)), limited: false };
}

const rel = (p: string) => p.slice(ROOT.length + 1);
const projectNames = () => [...new Set(Object.keys(files).map((f) => f.split('/')[0]))].sort();

const mockOutsideProjects: string[] = [];
const mockRemotes: ProjectRemote[] = [
  { path: `${ROOT}/calaix`, owner: 'ProyectoGT', name: 'calaix' },
  { path: `${ROOT}/filigranas`, owner: 'ProyectoGT', name: 'filigranas-ide' },
  { path: `${ROOT}/bitacola`, owner: 'BilalGates', name: 'bitacola' },
];
const mockGithubRepos: GithubRepo[] = [
  { owner: 'ProyectoGT', name: 'calaix', private: false, pushedAt: new Date(Date.now() - 24 * 3600_000).toISOString() },
  { owner: 'ProyectoGT', name: 'filigranas-ide', private: true, pushedAt: new Date(Date.now() - 2 * 3600_000).toISOString() },
  { owner: 'ProyectoGT', name: 'marbi-bcn', private: false, pushedAt: new Date(Date.now() - 3 * 24 * 3600_000).toISOString() },
  { owner: 'BilalGates', name: 'bitacola', private: false, pushedAt: new Date(Date.now() - 5 * 24 * 3600_000).toISOString() },
  { owner: 'BilalGates', name: 'kaza', private: false, pushedAt: new Date(Date.now() - 7 * 24 * 3600_000).toISOString() },
  { owner: 'BilalGates', name: 'notas', private: false, pushedAt: new Date(Date.now() - 14 * 24 * 3600_000).toISOString() },
  { owner: 'ProyectoGT', name: 'tienda-demo', private: false, pushedAt: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() },
];
const mockFsFolders: Record<string, BrowseFolder[]> = {
  '/Users/demo': [
    { name: 'Desktop', path: '/Users/demo/Desktop', repo: false },
    { name: 'Documents', path: '/Users/demo/Documents', repo: false },
    { name: 'dev', path: '/Users/demo/dev', repo: false },
    { name: 'repositorios', path: ROOT, repo: false },
  ],
  '/Users/demo/dev': [
    { name: 'blog', path: '/Users/demo/dev/blog', repo: true },
    { name: 'tienda-api', path: '/Users/demo/dev/tienda-api', repo: true },
    { name: 'pruebas', path: '/Users/demo/dev/pruebas', repo: false },
  ],
  '/Users/demo/Desktop': [
    { name: 'maqueta', path: '/Users/demo/Desktop/maqueta', repo: true },
    { name: 'capturas', path: '/Users/demo/Desktop/capturas', repo: false },
  ],
  '/Users/demo/Documents': [
    { name: 'cursos', path: '/Users/demo/Documents/cursos', repo: false },
  ],
  [ROOT]: [
    { name: 'bitacola', path: `${ROOT}/bitacola`, repo: true },
    { name: 'calaix', path: `${ROOT}/calaix`, repo: true },
    { name: 'filigranas', path: `${ROOT}/filigranas`, repo: true },
    { name: 'marbi-bcn', path: `${ROOT}/marbi-bcn`, repo: true },
  ],
};
let mockCloneCancelled = false;
let mockCloneActive = false;
const mockAgentJobs = new Map<string, AgentConnectStep>();
const escenarioBienvenida = typeof location !== 'undefined' && new URLSearchParams(location.search).has('bienvenida');
const mockAgentState: Record<string, { installed: boolean; loggedIn: boolean }> = {
  claude: { installed: true, loggedIn: !escenarioBienvenida },
  codex: { installed: true, loggedIn: !escenarioBienvenida },
  opencode: { installed: !escenarioBienvenida, loggedIn: false },
  agy: { installed: !escenarioBienvenida, loggedIn: false },
  gh: { installed: true, loggedIn: false },
};
function expandMockHome(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '~') return '/Users/demo';
  if (trimmed.startsWith('~/')) return '/Users/demo/' + trimmed.slice(2);
  return trimmed;
}

function workspace(): Workspace {
  const base: Project[] = root
    ? projectNames().map((name, index) => ({ projectId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, name, path: `${ROOT}/${name}`, groupId: meta[name]?.groupId ?? null, archived: meta[name]?.archived ?? false }))
    : [];
  const known = new Set(base.map((p) => p.path));
  const outside: Project[] = mockOutsideProjects
    .filter((p) => !known.has(p))
    .map((p, i) => {
      const name = p.split('/').filter(Boolean).pop() ?? p;
      return { projectId: `00000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`, name, path: p, groupId: null, archived: meta[p]?.archived ?? false };
    });
  return { hostId: '00000000-0000-4000-8000-000000000001', root, groups: [...groups], projects: [...base, ...outside] };
}

function listDir(path: string): Entry[] {
  const prefix = rel(path) + '/';
  const seen = new Map<string, boolean>();
  for (const f of Object.keys(files)) {
    if (!f.startsWith(prefix)) continue;
    const rest = f.slice(prefix.length).split('/');
    seen.set(rest[0], (seen.get(rest[0]) ?? false) || rest.length > 1);
  }
  return [...seen]
    .map(([name, dir]) => ({ name, dir, path: `${path}/${name}` }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

const fail = (msg: string) => {
  throw msg;
};

const mockWorks = new Map<string, WorkSession>();
let nextWork = 1;

let mockJevSettings = { mode: 'local', policy: 'balanced', timeoutSecs: 3, model: null, lightModel: null };
let mockBackups: { file: string; label: string; size: number; modified: number | null }[] = [];
let mockRestorePending = false;
let mockJevAdvisor = { enabled: false, daily: 20, usedToday: 0 };
const mockJevStatus = () => ({ settings: mockJevSettings, supported: false, service: 'Filigranas IDE TypeSafe', account: 'jev', codexModels: [], advisor: mockJevAdvisor });
let mockCliAuto = true;
let mockCodexVersion = 'codex-cli 0.169.0';
/** Simula el aviso del bucle automático: `__mockCliUpdates()` en la consola. */
(window as any).__mockCliUpdates = (failed = false) => emit('cli-updates', failed
  ? [{ id: 'codex', name: 'Codex', outcome: 'failed', from: 'codex-cli 0.169.0', to: 'codex-cli 0.169.0', detail: 'EBUSY: resource busy or locked' }]
  : [{ id: 'claude', name: 'Claude Code', outcome: 'updated', from: '2.1.325 (Claude Code)', to: '2.1.328 (Claude Code)', detail: '2.1.325 (Claude Code) → 2.1.328 (Claude Code)' },
     { id: 'agy', name: 'Antigravity', outcome: 'updated', from: '1.5.9', to: '1.6.0', detail: '1.5.9 → 1.6.0' }]);

mockIPC(
  (cmd, args) => {
    const a = (args ?? {}) as Record<string, any>;
    switch (cmd) {
      case 'provider_health':
        return [];
      case 'provider_probe':
        return { id: a.provider, connected: null, observedAt: Math.floor(Date.now() / 1000), message: 'Núcleo simulado: sin CLI que comprobar', config: null, capabilities: null, quotaModel: null, quotaObservedAt: null };
      case 'work_current':
        return mockWorks.get(a.project) ?? null;
      case 'work_start': {
        if (mockWorks.get(a.project)?.state && mockWorks.get(a.project)?.state !== 'finished') return fail('ya hay una sesión de trabajo abierta');
        const slug = String(a.description).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0,72).replace(/-$/, '');
        const work: WorkSession = { id: nextWork++, objective: a.objective, branch: `${a.kind}/${slug}`, baseCommit: '84ab176', state: 'active', tests: null, evidence: null, reviewedHead: null, prUrl: null,
          agents: mockSessions.filter(s => s.project === a.project && !s.worktree).map(s => ({sessionId:s.id,name:s.name,paths:['.'],running:false,closed:false,isolated:false})) };
        mockWorks.set(a.project, work);
        mockBranches.set(a.project, work.branch);
        void emit('project-changed');
        void emit('tasks-changed');
        return work;
      }
      case 'work_assign': {
        const agent = mockWorks.get(a.project)?.agents.find(s => s.sessionId === a.session);
        if (agent) agent.paths = a.paths;
        void emit('tasks-changed');
        return null;
      }
      case 'work_prepare': {
        const work = mockWorks.get(a.project);
        if (work) { work.state = 'review'; work.tests = a.tests; work.evidence = a.evidence; work.reviewedHead = '9af2c5a462f7618732f102a1f12442411c737cb3'; }
        void emit('tasks-changed');
        return null;
      }
      case 'work_resume': {
        const work = mockWorks.get(a.project);
        if (work) { work.state = 'active'; work.tests = null; work.evidence = null; }
        void emit('tasks-changed');
        return null;
      }
      case 'workspace_context_identity': return { status: 'unavailable', reason: 'identity_not_persisted_in_simulation' };
      case 'scoped_read_text':
      case 'scoped_write_text':
        throw new Error('identity_not_persisted_in_simulation');
      case 'pty_scopes':
        return [];
      case 'adapter_capabilities': {
        const engine = String((args as Record<string, unknown> | undefined)?.engine ?? '');
        const vision = engine === 'claude' || engine === 'codex';
        return { vision, interleavedImages: vision, steer: engine === 'codex' };
      }
      case 'flow_queue_list': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        return mockFlowQueue.filter((q) => !project || q.project === project);
      }
      case 'flow_queue_edit': {
        const run = Number((args as Record<string, unknown> | undefined)?.run);
        const prompt = String((args as Record<string, unknown> | undefined)?.prompt ?? '');
        const found = mockFlowQueue.find((q) => q.id === run);
        if (found) found.prompt = prompt;
        return null;
      }
      case 'flow_queue_reorder':
        return undefined;
      case 'flow_queue_pause': {
        const run = Number((args as Record<string, unknown> | undefined)?.run);
        const paused = Boolean((args as Record<string, unknown> | undefined)?.paused);
        const found = mockFlowQueue.find((q) => q.id === run);
        if (found) found.outcome = paused ? 'paused' : 'queued';
        return null;
      }
      case 'flow_cancel_run': {
        const run = Number((args as Record<string, unknown> | undefined)?.run);
        const idx = mockFlowQueue.findIndex((q) => q.id === run);
        if (idx >= 0) mockFlowQueue.splice(idx, 1);
        return null;
      }
      case 'get_workspace':
        return workspace();
      case 'inbox_list': {
        const project = (args as Record<string, unknown> | undefined)?.project as string | null | undefined;
        const includeTransversal = Boolean((args as Record<string, unknown> | undefined)?.includeTransversal ?? true);
        return mockInbox.filter((it) => {
          if (project == null) return true;
          if (it.project === project) return true;
          return includeTransversal && it.project == null;
        });
      }
      case 'inbox_save': {
        const input = ((args as Record<string, unknown> | undefined)?.input ?? {}) as Record<string, unknown>;
        const now = Math.floor(Date.now() / 1000);
        const title = String(input.title ?? '').trim();
        if (!title) throw new Error('inbox_title_empty');
        const id = typeof input.id === 'number' ? input.id : null;
        if (id != null) {
          const idx = mockInbox.findIndex((x) => x.id === id);
          if (idx >= 0) {
            mockInbox[idx] = {
              ...mockInbox[idx],
              title,
              body: typeof input.body === 'string' ? input.body : mockInbox[idx].body,
              kind: (input.kind as InboxItem['kind'] | undefined) ?? mockInbox[idx].kind,
              status: (input.status as 'open' | 'done' | 'archived' | undefined) ?? mockInbox[idx].status,
              project: input.project === undefined ? mockInbox[idx].project : (input.project as string | null),
              updatedAt: now,
            };
            return mockInbox[idx];
          }
        }
        const created = {
          id: mockInboxNextId++,
          project: (input.project as string | null | undefined) ?? null,
          title,
          body: typeof input.body === 'string' ? input.body : '',
          kind: (input.kind as InboxItem['kind'] | undefined) ?? 'idea',
          status: (input.status as 'open' | 'done' | 'archived' | undefined) ?? 'open',
          taskId: null as number | null,
          taskStatus: null as string | null,
          createdAt: now,
          updatedAt: now,
        };
        mockInbox.unshift(created);
        return created;
      }
      case 'registro_listar':
        return mockRegistro(a.project);
      case 'registro_ajustes':
        return { issuesAuto: mockRegistroAuto.has(a.project), cierreJunto: !mockRegistroSuelto.has(a.project), publico: a.visibilidad ? true : null, repository: rel(a.project) === 'kaza' ? null : 'demo/bitacola' };
      case 'registro_ajustes_guardar':
        if (a.issuesAuto) mockRegistroAuto.add(a.project);
        else mockRegistroAuto.delete(a.project);
        if (a.cierreJunto) mockRegistroSuelto.delete(a.project);
        else mockRegistroSuelto.add(a.project);
        return null;
      case 'registro_guardar': {
        const i = a.input as RegistroInput, now = Math.floor(Date.now() / 1000);
        const n = Number(String(i.id ?? '').replace('nota:', ''));
        if (i.id?.startsWith('tarea:')) { mockRegistroEdit.set(i.id, { title: i.title, body: i.body, criteria: i.criteria, priority: i.priority }); void emit('tasks-changed'); return i.id; }
        const kind = i.tipo === 'tarea' ? 'todo' as const : i.tipo === 'nota' ? 'note' as const : i.tipo;
        const fila = mockInbox.find((x) => x.id === n);
        const id = fila?.id ?? mockInboxNextId++;
        if (fila) Object.assign(fila, { title: i.title, body: i.body, kind, status: i.status, updatedAt: now });
        else mockInbox.unshift({ id, project: a.project, title: i.title, body: i.body, kind, status: i.status, taskId: null, taskStatus: null, createdAt: now, updatedAt: now });
        const ref = `nota:${id}`;
        mockRegistroEdit.set(ref, { criteria: i.criteria, priority: i.priority });
        if (!fila && mockRegistroAuto.has(a.project) && ['todo', 'bug', 'doc'].includes(kind)) {
          mockRegistroIssues.set(ref, { estado: 'programada', repository: null, number: null, url: null, issueState: null, error: null });
          setTimeout(() => {
            if (mockRegistroIssues.get(ref)?.estado !== 'programada') return;
            mockRegistroIssues.set(ref, { estado: 'enlazada', repository: 'demo/bitacola', number: 40 + id, url: `https://github.com/demo/bitacola/issues/${40 + id}`, issueState: 'OPEN', error: null });
            void emit('tasks-changed');
          }, 10_000);
        }
        void emit('tasks-changed');
        return ref;
      }
      case 'registro_empezar':
        return Number(String(a.id).split(':')[1]);
      case 'registro_issue_cerrar': {
        const issue = mockRegistroIssues.get(a.id);
        if (issue) mockRegistroIssues.set(a.id, { ...issue, issueState: 'CLOSED', error: null });
        return null;
      }
      case 'registro_issue_revisar': {
        const e = mockRegistro(a.project).find((x) => x.id === a.id) ?? fail('la entrada no pertenece a este proyecto');
        const labels = e.tipo === 'bug' ? ['bug'] : e.tipo === 'doc' ? ['documentation'] : [];
        return {
          review: { id: 'mock-registro-review', message: 'Revisión simulada de issue', code: '0123456789ab' },
          repository: 'demo/bitacola', publico: true, contenido: { title: e.title, body: e.body, labels },
        };
      }
      case 'registro_issue_crear':
      case 'registro_issue_enlazar': {
        if (mockRegistroIssues.get(a.id)?.estado === 'enlazada') fail('esta entrada ya tiene una issue');
        const number = Number(a.number ?? 9 + mockRegistroIssues.size);
        mockRegistroIssues.set(a.id, {
          estado: 'enlazada', repository: 'demo/bitacola', number, url: `https://github.com/demo/bitacola/issues/${number}`, issueState: 'OPEN', error: null,
        });
        return cmd === 'registro_issue_crear' ? mockRegistro(a.project) : null;
      }
      case 'registro_issue_cancelar':
      case 'registro_issue_desenlazar':
        mockRegistroIssues.set(a.id, { estado: 'descartada', repository: null, number: null, url: null, issueState: null, error: null });
        return null;
      case 'registro_issue_traer': {
        const url = `https://github.com/demo/bitacola/issues/${a.number}`;
        const ya = [...mockRegistroIssues].find(([, issue]) => issue.number === a.number);
        if (ya) return ya[0];
        const now = Math.floor(Date.now() / 1000);
        const id = mockInboxNextId++;
        mockInbox.unshift({ id, project: a.project, title: 'Cola de reintentos', body: '', kind: 'todo', status: 'open', taskId: null, taskStatus: null, createdAt: now, updatedAt: now });
        mockRegistroIssues.set(`nota:${id}`, { estado: 'enlazada', repository: 'demo/bitacola', number: a.number, url, issueState: 'OPEN', error: null });
        return `nota:${id}`;
      }
      case 'registro_issues_refrescar':
        return 0;
      case 'inbox_promote_to_task': {
        const id = Number((args as Record<string, unknown> | undefined)?.id);
        const target = mockInbox.find((x) => x.id === id);
        if (!target) throw new Error('inbox_item_not_found');
        if (target.taskId != null) {
          return { item: target, taskId: target.taskId, created: false };
        }
        const project = (args as Record<string, unknown> | undefined)?.project as string | null | undefined;
        if (!target.project && !project) throw new Error('inbox_promote_requires_project');
        if (!target.project && project) target.project = project;
        target.taskId = mockInboxTaskId++;
        target.taskStatus = 'backlog';
        target.updatedAt = Math.floor(Date.now() / 1000);
        return { item: target, taskId: target.taskId, created: true };
      }
      case 'inbox_delete': {
        const id = Number((args as Record<string, unknown> | undefined)?.id);
        const idx = mockInbox.findIndex((x) => x.id === id);
        if (idx >= 0) mockInbox.splice(idx, 1);
        return null;
      }
      case 'automation_status':
        return { globalPaused: mockGlobalPaused, halted: mockHalted, revocations: [], roots: [] };
      case 'automation_set_global_paused': {
        const paused = Boolean((args as Record<string, unknown> | undefined)?.paused);
        if (!paused && mockHalted) throw new Error('work_halted: Detener está activo; reanuda desde Detener');
        mockGlobalPaused = paused;
        return mockGlobalPaused;
      }
      case 'work_halt': {
        const halted = Boolean((args as Record<string, unknown> | undefined)?.halted);
        if (halted && !mockHalted) mockPausedBeforeHalt = mockGlobalPaused;
        if (halted) mockGlobalPaused = true;
        else if (mockHalted) mockGlobalPaused = mockPausedBeforeHalt;
        mockHalted = halted;
        return { halted, automationsPaused: mockGlobalPaused, runs: [], results: [] };
      }
      case 'automation_revoke':
        return null;
      case 'automation_cancel_incident':
        return false;
      case 'automation_reserve':
      case 'automation_reconcile':
        throw new Error('automation_not_persisted_in_simulation');
      case 'integrations_status':
      case 'integrations_actions':
      case 'integrations_journey':
      case 'h3_encargos_list':
        return [];
      case 'automation_kill_switch':
        mockGlobalPaused = Boolean((args as Record<string, unknown> | undefined)?.paused);
        return { paused: mockGlobalPaused, results: [] };
      case 'integrations_set_jev':
      case 'integrations_review':
      case 'integrations_approve':
      case 'integrations_resume':
      case 'integrations_cancel':
        throw new Error('integrations_not_available_in_simulation');
      case 'studio_artifact_list':
      case 'studio_artifact_comment_list':
        return [];
      case 'studio_artifact_publish':
      case 'studio_artifact_preview':
      case 'studio_artifact_review':
      case 'studio_artifact_comment_add':
      case 'studio_artifact_send_feedback':
        throw new Error('studio_artifacts_not_persisted_in_simulation');
      case 'quota_classify_error':
        return 'protocol_error';
      case 'quota_policy_get': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        return mockQuotaPolicies.get(project) ?? 'manual';
      }
      case 'quota_policy_set': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        const policy = String((args as Record<string, unknown> | undefined)?.policy ?? 'manual');
        mockQuotaPolicies.set(project, policy);
        return policy;
      }
      case 'quota_waits_list':
      case 'quota_waits_due':
        return [];
      case 'quota_wait_schedule':
      case 'quota_wait_pause':
        throw new Error('quota_waits_not_persisted_in_simulation');
      case 'sandbox_diagnostics':
        return {
          available: false,
          backend: null,
          version: null,
          dockerEngineDetected: false,
          fallbackForbidden: true,
          reason: 'sbx_not_checked_in_simulation',
        };
      case 'sandbox_list':
        return [];
      case 'sandbox_create':
        throw new Error('sandbox_backend_unavailable: simulation');
      case 'qa_session_open':
      case 'qa_session_control':
      case 'qa_grant_revoke':
      case 'qa_mutation_grant':
      case 'qa_public_origin_grant':
      case 'qa_authorize_action':
        throw new Error('qa_policy_not_persisted_in_simulation');
      case 'context_compactions_list': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        return mockCompactions.filter((c) => !project || c.project === project);
      }
      case 'context_compact': {
        const a0 = (args as Record<string, unknown> | undefined) ?? {};
        const project = String(a0.project ?? '');
        const scope = String(a0.scope ?? 'general');
        const criteria = String(a0.criteria ?? '');
        const turns = Array.isArray(a0.turns) ? a0.turns : [];
        const orig = turns.reduce((n: number, t: any) => n + String(t?.text ?? '').length, 0);
        const comp = Math.max(40, Math.floor(orig * 0.45));
        const item = {
          id: mockCompactions.length + 1,
          project,
          scope,
          version: mockCompactions.filter((c) => c.project === project && c.scope === scope).length + 1,
          sourceSha256: 'sim-sha256-0001',
          originalChars: orig,
          compactedChars: comp,
          reductionPercent: orig > 0 ? ((orig - comp) / orig) * 100 : 0,
          criteriaPreserved: criteria,
          summaryText: `Compactado (${turns.length} turnos)`,
          createdAt: Math.floor(Date.now() / 1000),
        };
        mockCompactions.unshift(item);
        return item;
      }
      case 'handoff_tx_request': {
        const input = ((args as Record<string, unknown> | undefined)?.input ?? {}) as Record<string, unknown>;
        const now = Math.floor(Date.now() / 1000);
        return {
          id: ++mockHandoffNextId,
          project: String(input.project ?? ''),
          logicalThread: String(input.logicalThread ?? 'main'),
          fromProvider: String(input.fromProvider ?? 'codex'),
          toProvider: String(input.toProvider ?? 'claude'),
          checkout: String(input.checkout ?? ''),
          permissionCeiling: 'ask',
          checkpointJson: null,
          originStopped: false,
          state: 'requested',
          createdAt: now,
          updatedAt: now,
        };
      }
      case 'handoff_tx_advance':
        throw new Error('e2_state_not_persisted_in_simulation');
      case 'cross_review_list': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        return mockCrossReviews.filter((r) => !project || r.project === project);
      }
      case 'cross_review_create': {
        const input = ((args as Record<string, unknown> | undefined)?.input ?? {}) as Record<string, unknown>;
        const created = {
          id: mockCrossReviews.length + 1,
          project: String(input.project ?? ''),
          headSha: String(input.headSha ?? ''),
          reviewerEngine: String(input.reviewerEngine ?? 'claude'),
          reviewerModel: (input.reviewerModel as string | null | undefined) ?? null,
          status: (input.status as 'open' | 'approved' | 'changes_requested' | undefined) ?? 'open',
          summary: String(input.summary ?? ''),
          createdAt: Math.floor(Date.now() / 1000),
        };
        mockCrossReviews.unshift(created);
        return created;
      }
      case 'cross_review_invalidate_head': {
        const project = String((args as Record<string, unknown> | undefined)?.project ?? '');
        const sha = String((args as Record<string, unknown> | undefined)?.currentHeadSha ?? '');
        let count = 0;
        for (const r of mockCrossReviews) {
          if (r.project === project && r.headSha !== sha && r.status !== 'stale') {
            r.status = 'stale';
            count++;
          }
        }
        return count;
      }
      case 'cross_review_comment_add':
        throw new Error('e2_state_not_persisted_in_simulation');
      case 'remote_devices_list':
      case 'remote_hosts_list':
        return [];
      case 'remote_terminal_policy':
        return false;
      case 'runtime_status':
        return { background: false, windowVisible: true, pid: 0, active: [] };
      case 'remote_invite_create':
        return {
          id: 1,
          code: 'PAIR-DEMO-1234',
          link: 'filigranas-remote:demo',
          hostId: 'sim-host',
          hostFingerprint: 'fp-sim-abcdef0123456789',
          expiresAt: Math.floor(Date.now() / 1000) + 300,
        };
      case 'coolify_link_save': {
        const input = ((args as Record<string, unknown> | undefined)?.input ?? {}) as Record<string, unknown>;
        return {
          id: 1,
          project: String(input.project ?? ''),
          environment: String(input.environment ?? 'staging'),
          appId: String(input.appId ?? ''),
          endpointUrl: String(input.endpointUrl ?? ''),
          autoDeployDetected: false,
          createdAt: Math.floor(Date.now() / 1000),
        };
      }
      case 'cloudflare_zone_save': {
        const input = ((args as Record<string, unknown> | undefined)?.input ?? {}) as Record<string, unknown>;
        return {
          zoneId: String(input.zoneId ?? 'zone-demo'),
          project: String(input.project ?? ''),
          zoneName: String(input.zoneName ?? ''),
          dnsWriter: String(input.dnsWriter ?? 'cloudflare_direct'),
          tlsMode: 'full_strict',
          verifiedTlsMode: 'unknown',
          createdAt: Math.floor(Date.now() / 1000),
        };
      }
      case 'remote_server_start':
        mockRemoteAddr = '192.168.1.20:47821';
        return { running: true, addr: mockRemoteAddr, connected: [] };
      case 'remote_server_stop':
        mockRemoteAddr = null;
        return { running: false, addr: null, connected: [] };
      case 'remote_server_status':
        return { running: !!mockRemoteAddr, addr: mockRemoteAddr, connected: [] };
      case 'legacy_credentials_status':
        return { affected: [], pending: [] };
      case 'coolify_instances_list':
      case 'coolify_links_list':
      case 'coolify_env_list':
      case 'coolify_deployments_list':
      case 'coolify_rollbacks_list':
        return [];
      case 'coolify_health_status':
        return {
          provider: 'coolify',
          status: 'unconfigured',
          instancesConfigured: 0,
          instancesConnected: 0,
          globalPaused: false,
          providerRevoked: false,
          capabilities: {
            version: null,
            supportsApplications: true,
            supportsCompose: true,
            supportsRollbackEndpoint: true,
            supportsCancelDeployment: true,
            supportsSaveEnvironment: true,
            supportsDeploymentLogs: true,
            supportsImmutableSha: true,
            granularPermissionsKnown: false,
          },
        };
      case 'remote_project_grant':
      case 'remote_project_revoke':
      case 'remote_device_revoke':
      case 'remote_host_pair':
      case 'remote_host_connect':
      case 'remote_host_disconnect':
      case 'remote_host_forget':
      case 'remote_host_call':
      case 'remote_file_download':
      case 'remote_file_upload':
      case 'runtime_background':
      case 'runtime_stop':
      case 'coolify_instance_save':
      case 'coolify_instance_remove':
      case 'coolify_instance_test':
      case 'coolify_services_discover':
      case 'coolify_link_remove':
      case 'coolify_env_upsert':
      case 'coolify_env_delete':
      case 'coolify_env_sync':
      case 'coolify_approval_grant':
      case 'coolify_deploy_plan':
      case 'coolify_deploy_plan_coordinated':
      case 'coolify_rollback_plan':
      case 'coolify_deploy_execute':
      case 'coolify_deploy_verify':
      case 'coolify_deploy_reconcile':
      case 'coolify_deploy_cancel':
      case 'coolify_logs_fetch':
      case 'coolify_failure_diagnose':
      case 'coolify_revoke_all':
      case 'cloudflare_connection_import':
      case 'cloudflare_zone_records':
      case 'cloudflare_domain_link':
      case 'cloudflare_domain_verify':
      case 'cloudflare_dns_plan_rollback':
      case 'cloudflare_zones_discover':
      case 'cloudflare_zone_verify_tls':
      case 'cloudflare_dns_plan_create':
      case 'cloudflare_dns_plan_transition':
      case 'cloudflare_dns_plan_apply':
      case 'cloudflare_dns_plan_reconcile':
      case 'qa_mutation_grant':
      case 'browser_qa_execute':
      case 'browser_qa_start':
      case 'qa_public_origin_grant':
      case 'browser_qa_command':
      case 'browser_qa_finish':
      case 'browser_qa_stop':
      case 'browser_qa_capabilities':
      case 'qa_reference_compare':
      case 'qa_reference_set':
      case 'sandbox_exec':
      case 'sandbox_bind':
      case 'sandbox_reconcile':
      case 'sandbox_export_diff':
      case 'sandbox_stop':
      case 'sandbox_remove':
      case 'quota_wait_complete':
        throw new Error('e3_e4_state_not_persisted_in_simulation');
      case 'system_metrics':
        return { cpuPercent: 18.4, ramUsedBytes: 11.4 * 1024 ** 3, ramTotalBytes: 16 * 1024 ** 3, ramPercent: 71.2 };
      case 'home_summary':
        return (a.paths as string[]).map((path) => ({
          path,
          tasks: rel(path) === 'kaza' ? [] : mockTasks().filter((task) => task.status !== 'done' && task.status !== 'cancelled'),
          sessions: path === a.focus ? mockSessions.filter((session) => session.project === path) : [],
          work: mockWorks.get(path) ?? null,
          branch: mockBranches.get(path) ?? 'main',
          dates: ['2026-11-19T22:14:00+01:00', '2026-11-19T21:45:00+01:00', '2026-11-18T17:40:00+01:00'],
        }));
      case 'recent_sessions':
        return mockSessions.map((s, i) => ({
          project: s.project,
          sessionId: s.id,
          isPm: false,
          name: s.name,
          engine: s.engine,
          branch: s.branch,
          task: s.task,
          closed: false,
          paused: !!s.paused,
          running: false,
          lastOutcome: 'completed',
          lastActiveMs: Date.now() - (i + 1) * 15 * 60_000,
        }));
      case 'home_activity':
        return mockSessions.map((s, i) => ({
          id: `run:${s.id}`,
          kind: 'run_completed',
          phase: 'history',
          project: s.project,
          title: `${s.name} terminó su turno`,
          detail: s.task ?? s.engine,
          timestampMs: Date.now() - (i + 1) * 15 * 60_000,
          sessionId: s.id,
          taskId: null,
        }));
      case 'default_root':
        return ROOT;
      case 'set_root':
        root = String(a.path || ROOT);
        return workspace();
      case 'workspace_adopt': {
        root = String(a.root || ROOT);
        const selected = new Set<string>(Array.isArray(a.selected) ? a.selected.map(String) : []);
        for (const name of projectNames()) {
          const p = `${ROOT}/${name}`;
          meta[name] ??= { groupId: null, archived: false };
          meta[name].archived = !selected.has(p);
        }
        return workspace();
      }
      case 'create_project': {
        const name = String(a.name).trim();
        if (!name || name.startsWith('.') || name.includes('/')) fail(`«${name}» no vale como nombre de carpeta`);
        if (!root) root = ROOT;
        if (projectNames().includes(name)) fail(`ya existe ${ROOT}/${name}`);
        files[`${name}/README.md`] = `# ${name}\n`;
        return { ...workspace(), path: `${ROOT}/${name}` } satisfies OpenedProject;
      }
      case 'github_repos':
        if (mockGithub?.state !== 'complete') fail('GitHub no ha respondido. Comprueba la conexión y vuelve a intentarlo');
        return [...mockGithubRepos];
      case 'project_remotes':
        return [...mockRemotes];
      case 'browse_folders': {
        const dir = expandMockHome(String(a.path ?? '~'));
        if (!dir.startsWith('/')) fail('la ruta tiene que empezar por ~/ o por /');
        const list = mockFsFolders[dir];
        if (!list) fail('esa carpeta no existe');
        return [...list].sort((x, y) => Number(y.repo) - Number(x.repo) || x.name.localeCompare(y.name));
      }
      case 'projects_in': {
        const dir = expandMockHome(String(a.path ?? ROOT));
        if (dir !== ROOT && !mockFsFolders[dir]) return [] as ProjectCandidate[];
        const now = Math.floor(Date.now() / 1000);
        if (dir === ROOT) {
          return [
            { name: 'calaix', path: `${ROOT}/calaix`, branch: 'main', usedAt: now - 3600 },
            { name: 'bitacola', path: `${ROOT}/bitacola`, branch: 'main', usedAt: now - 7200 },
            { name: 'filigranas', path: `${ROOT}/filigranas`, branch: 'feat/inicio', usedAt: now - 1200 },
            { name: 'marbi-bcn', path: `${ROOT}/marbi-bcn`, branch: 'main', usedAt: now - 86400 },
          ] satisfies ProjectCandidate[];
        }
        return (mockFsFolders[dir] ?? [])
          .filter((f) => f.repo)
          .map((f, idx) => ({ name: f.name, path: f.path, branch: 'main', usedAt: now - (idx + 1) * 3600 }));
      }
      case 'project_open_folder': {
        const full = expandMockHome(String(a.path ?? ''));
        const allFolders = Object.values(mockFsFolders).flat();
        const found = allFolders.find((f) => f.path === full);
        if (found && !found.repo) fail('esa carpeta no es un repositorio de Git');
        if (!full.startsWith('/')) fail('esa carpeta ya no existe');
        const underRoot = full.startsWith(`${ROOT}/`);
        if (underRoot) {
          if (!root) root = ROOT;
          const name = full.slice(ROOT.length + 1).split('/')[0];
          if (name && !projectNames().includes(name)) files[`${name}/README.md`] = `# ${name}\n`;
        } else if (!mockOutsideProjects.includes(full)) {
          mockOutsideProjects.push(full);
        }
        return { ...workspace(), path: full } satisfies OpenedProject;
      }
      case 'agent_connect': {
        const id = String(a.id ?? '');
        if (!(id in mockAgentState)) fail(`agente desconocido: ${id}`);
        const cur = mockAgentState[id];
        const step: AgentConnectStep = { id, phase: cur.installed ? 'checking' : 'installing', message: null };
        mockAgentJobs.set(id, step);
        const startPhase = cur.installed ? (id === 'gh' ? 'done' : id === 'opencode' ? 'terminal' : 'browser') : 'installing';
        setTimeout(() => {
          const j = mockAgentJobs.get(id);
          if (!j || j.phase === 'cancelled') return;
          if (startPhase === 'installing') {
            mockAgentJobs.set(id, { id, phase: 'installing', message: null });
            setTimeout(() => {
              const j2 = mockAgentJobs.get(id);
              if (!j2 || j2.phase === 'cancelled') return;
              cur.installed = true;
              if (id === 'gh') {
                mockAgentJobs.set(id, { id, phase: 'done', message: null });
                return;
              }
              mockAgentJobs.set(id, { id, phase: id === 'opencode' ? 'terminal' : 'browser', message: null });
              setTimeout(() => {
                const j3 = mockAgentJobs.get(id);
                if (!j3 || j3.phase === 'cancelled') return;
                cur.loggedIn = true;
                mockAgentJobs.set(id, { id, phase: 'done', message: null });
              }, 1200);
            }, 1200);
          } else if (startPhase === 'done') {
            mockAgentJobs.set(id, { id, phase: 'done', message: null });
          } else {
            mockAgentJobs.set(id, { id, phase: startPhase, message: null });
            setTimeout(() => {
              const j2 = mockAgentJobs.get(id);
              if (!j2 || j2.phase === 'cancelled') return;
              cur.loggedIn = true;
              mockAgentJobs.set(id, { id, phase: 'done', message: null });
            }, 1200);
          }
        }, 120);
        return step;
      }
      case 'agent_connect_status':
        return [...mockAgentJobs.values()];
      case 'agent_connect_cancel': {
        const id = String(a.id ?? '');
        if (!(id in mockAgentState)) fail(`agente desconocido: ${id}`);
        if (mockAgentJobs.has(id)) mockAgentJobs.set(id, { id, phase: 'cancelled', message: null });
        return null;
      }
      case 'create_group':
        if (groups.some((g) => g.name === a.name.trim())) fail(`ya existe el grupo «${a.name}»`);
        groups.push({ id: nextGroup++, name: a.name.trim() });
        return workspace();
      case 'rename_group':
        groups.find((g) => g.id === a.id)!.name = a.name.trim();
        return workspace();
      case 'delete_group':
        groups.splice(groups.findIndex((g) => g.id === a.id), 1);
        for (const m of Object.values(meta)) if (m.groupId === a.id) m.groupId = null;
        return workspace();
      case 'move_project':
      case 'set_archived': {
        const name = rel(a.path);
        meta[name] ??= { groupId: null, archived: false };
        if (cmd === 'move_project') meta[name].groupId = a.groupId;
        else meta[name].archived = a.archived;
        return workspace();
      }
      case 'open_worktree':
      case 'reveal_project':
        return null;
      case 'github_login_start':
        // Como GitHub CLI: el código llega un poco después de arrancar.
        mockGithub = { state: 'waiting', code: null };
        setTimeout(() => { if (mockGithub?.state === 'waiting') mockGithub = { state: 'waiting', code: 'DEMO-1234' }; }, 1500);
        return mockGithub;
      case 'github_login_status':
        return mockGithub;
      case 'github_login_cancel':
        mockGithub = { state: 'cancelled' };
        return null;
      case 'github_login_open':
        mockGithub = { state: 'complete' };
        return null;
      case 'github_account':
        return mockGithub?.state === 'complete'
          ? { login: 'demo', name: 'Demo', avatarUrl: 'https://avatars.githubusercontent.com/u/9919?s=64', profileUrl: 'https://github.com/demo' }
          : null;
      case 'github_profile_open':
        return null;
      case 'github_logout':
        mockGithub = null;
        return null;
      case 'list_dir':
        return listDir(a.path);
      case 'read_text':
        return files[rel(a.path)] ?? fail('archivo no encontrado');
      case 'write_text':
        if (!(rel(a.path) in files)) fail('solo se pueden guardar archivos existentes');
        if (a.previous != null && files[rel(a.path)] !== a.previous) return fail('El archivo cambió en disco.');
        files[rel(a.path)] = a.content;
        return null;
      case 'git_head':
        return mockBranches.get(a.project) ?? 'main';
      case 'git_status':
        return {
          branch: mockBranches.get(a.project) ?? 'main',
          head: '84ab176',
          upstream: 'origin/main',
          ahead: 1,
          behind: 0,
          changes: rel(a.project) === 'bitacola' ? [{ path: 'src/lib/autonomy.ts', orig: null, status: 'M', adds: 3, dels: 1 }] : [],
        };
      case 'git_log':
        return [
          { hash: '9af2c5a', parents: ['6c4e902', '3b96e51'], refs: 'HEAD -> main, origin/main', subject: 'integra las pruebas de la cola', author: 'Bilal', date: '2026-11-19T22:14:00+01:00' },
          { hash: '3b96e51', parents: ['6c4e902'], refs: 'ide/tests-e27', subject: 'prueba los reintentos', author: 'Bilal', date: '2026-11-19T21:45:00+01:00' },
          { hash: '6c4e902', parents: [], refs: '', subject: 'valida antes de encolar', author: 'Bilal', date: '2026-11-18T17:40:00+01:00' },
        ];
      case 'git_diff_ref':
        if (a.path.endsWith('.png')) fail('archivo binario');
        return { old: 'fn encolar() {\n  enviar();\n}\n', new: 'fn encolar() {\n  validar()?;\n  enviar();\n}\n' };
      case 'pr_list_repo':
        if (escenarioSesiones && rel(a.project) === 'calaix') {
          const pr = (number: number, branch: string, state: string) => ({ number, title: branch, url: `https://github.com/demo/calaix/pull/${number}`, state, isDraft: false, branch, base: 'main', headOid: 'abcdef1', author: 'demo', updatedAt: new Date().toISOString(), mergedAt: null, mergeCommitOid: null, reviewDecision: null, mergeState: 'CLEAN', checksPassed: 1, checksFailed: 0, checksPending: 0, checksState: 'success' });
          return { repository: 'demo/calaix', authenticated: true, error: null, fetchedAt: Date.now() / 1000, pulls: [pr(12, 'ide/reintentos', 'OPEN'), pr(11, 'ide/icono', 'MERGED'), pr(10, 'ide/ajustes', 'CLOSED')] };
        }
        return { repository: 'demo/bitacola', authenticated: true, error: null, fetchedAt: Date.now() / 1000,
          pulls: rel(a.project) === 'bitacola' ? [{ number: 7, title: 'Cola de reintentos', url: 'https://github.com/demo/bitacola/pull/7', state: 'OPEN', isDraft: false, branch: mockBranches.get(a.project) ?? 'main', base: 'main', headOid: '9af2c5a462f7', author: 'Bilal', updatedAt: new Date().toISOString() }] : [] };
      case 'pr_detail':
        return { repository: 'demo/bitacola', number: a.number, title: 'Cola de reintentos', body: '', url: 'https://github.com/demo/bitacola/pull/7', state: 'OPEN', isDraft: false,
          branch: 'main', base: 'main', headOid: '9af2c5a462f7', author: 'Bilal', createdAt: '', updatedAt: '', mergedAt: null, mergeCommitOid: null, mergeable: 'MERGEABLE', mergeState: 'BLOCKED',
          reviewDecision: 'REVIEW_REQUIRED', requestedReviewers: [], checksPassed: 2, checksFailed: 0, checksPending: 1, checksState: 'pending',
          checks: [{ name: 'build (macos)', status: 'completed', conclusion: 'success', workflow: 'ci', url: null, jobId: 1, runId: 1 }, { name: 'lint', status: 'completed', conclusion: 'success', workflow: 'ci', url: null, jobId: 2, runId: 1 }, { name: 'build (windows)', status: 'in_progress', conclusion: null, workflow: 'ci', url: null, jobId: 3, runId: 1 }],
          files: [], commits: [], comments: [], reviewThreads: [], mergeSettings: { allowMerge: true, allowSquash: true, allowRebase: true, deleteBranchOnMerge: true, defaultBranch: 'main', canPush: true }, triggersRelease: false, localAhead: 0, localBehind: 0, localExists: true };
      case 'issues_list_repo': {
        // Paridad con el DTO corregido: `id` textual de GraphQL, repositorio
        // canónico observado y errores distinguibles sin falso vacío.
        const state = typeof a.state === 'string' ? a.state : 'open';
        const limit = typeof a.limit === 'number' && a.limit > 0 ? a.limit : 40;
        const issue = (id: string, number: number, title: string, st: 'OPEN' | 'CLOSED') => ({
          id, number, title, state: st, stateReason: st === 'CLOSED' ? 'completed' : null,
          url: `https://github.com/demo/bitacola/issues/${number}`, author: 'Bilal', labels: ['delivery'],
          createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z',
          closedAt: st === 'CLOSED' ? '2026-12-03T10:00:00Z' : null, commentsCount: 2,
        });
        const all = [
          issue('I_kwDOmockBitacolaAissue08', 8, 'Cola de reintentos', 'OPEN'),
          issue('I_kwDOmockBitacolaAissue05', 5, 'Ajustes de cuota', 'CLOSED'),
        ];
        const filtered = state === 'all' ? all : all.filter((i) => i.state === (state === 'closed' ? 'CLOSED' : 'OPEN'));
        const issues = filtered.slice(0, limit);
        return {
          project: a.project, repository: 'demo/bitacola', owner: 'demo', repo: 'bitacola',
          canonical: 'demo/bitacola', authenticated: true, stateFilter: state, limit,
          limitReached: issues.length === limit, error: null, errorKind: null,
          fetchedAt: Date.now() / 1000, issues,
        };
      }
      case 'issues_review_create':
      case 'issues_review_update':
        return { id: 'mock-issue-review', message: 'Revisión simulada de issue', code: '0123456789ab' };
      case 'issues_create':
      case 'issues_update': {
        // Paridad con `IssueMutationResult`: resultado confirmado por lectura posterior.
        const input = (a.input ?? {}) as { number?: number; title?: string; body?: string; state?: string; stateReason?: string; labels?: string[]; addLabels?: string[] };
        const create = cmd === 'issues_create';
        const number = create ? 9 : input.number ?? 8;
        const closed = !create && input.state === 'closed';
        const issue = {
          id: `I_kwDOmockBitacolaAissue0${number}`, number, title: input.title ?? 'Cola de reintentos',
          state: closed ? 'CLOSED' : 'OPEN', stateReason: closed ? (input.stateReason ?? 'completed').toUpperCase() : null,
          url: `https://github.com/demo/bitacola/issues/${number}`, author: 'Bilal', body: input.body ?? null,
          labels: input.labels ?? input.addLabels ?? [], milestone: null, commentsCount: 0,
          createdAt: '2026-12-01T10:00:00Z', updatedAt: new Date().toISOString(), closedAt: closed ? new Date().toISOString() : null,
        };
        return {
          project: a.project, repository: 'demo/bitacola', action: create ? 'create' : 'update',
          outcome: create ? 'created' : 'updated', confirmed: true, number, url: issue.url, issue,
          error: null, errorKind: null, observedAt: Date.now() / 1000,
        };
      }
      case 'issues_detail':
        return {
          project: a.project, repository: 'demo/bitacola', owner: 'demo', repo: 'bitacola', canonical: 'demo/bitacola',
          issue: {
            id: 'I_kwDOmockBitacolaAissue08', number: a.number, title: 'Cola de reintentos', state: 'OPEN', stateReason: null,
            url: `https://github.com/demo/bitacola/issues/${a.number}`, author: 'Bilal', body: 'Descripción simulada de la issue.',
            labels: ['delivery'], milestone: 'v4.1', commentsCount: 2,
            createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z', closedAt: null,
          },
          fetchedAt: Date.now() / 1000,
        };
      case 'git_diff_texts': {
        const now = files[`${rel(a.project)}/${a.path}`] ?? '';
        return { old: now.replace('// valida antes de encolar\n', ''), new: now };
      }
      case 'git_branch_inventory':
        if (escenarioSesiones && rel(a.project) === 'calaix') {
          const b = (name: string, headOid: string, mergedIntoDefault: boolean) => ({ name, refName: `refs/heads/${name}`, localRef: `refs/heads/${name}`, local: true, remote: false, remoteName: null, remoteRef: null, upstream: null, published: false, active: name === 'main', isDefault: name === 'main', ahead: 0, behind: 0, diverged: false, headOid, shortOid: headOid.slice(0, 7), subject: '', author: 'demo', committedAt: '', mergedIntoDefault, worktreePath: null, agents: [] });
          return { activeBranch: 'main', headSha: '84ab176', defaultBranch: 'main', defaultRef: 'refs/heads/main', hasRemote: true, repository: 'demo/calaix', branches: [b('main', '84ab176', true), b('ide/fuentes', 'f00dbeef12', true), b('ide/permisos', '84ab176', true), b('ide/cuotas', 'c0ffee1234', false)] };
        }
        return { activeBranch: mockBranches.get(a.project) ?? 'main', headSha: '84ab176', defaultBranch: 'main', defaultRef: 'refs/heads/main', hasRemote: false, repository: null, branches: [] };
      case 'git_branches':
        return ['ide/tests-e27', 'main'];
      case 'git_switch':
        if (rel(a.project) === 'bitacola' && a.branch !== 'main') fail('tus cambios locales se sobrescribirían al cambiar de rama');
        mockBranches.set(a.project, a.branch);
        void emit('project-changed');
        return null;
      case 'watch_project':
        return null;
      case 'git_fetch':
        return 'From github.com:demo/bitacola\n   84ab176..9af2c5a  main -> origin/main';
      case 'git_pull':
        return 'Already up to date.';
      case 'git_push':
        return 'To github.com:demo/bitacola.git\n   84ab176..9af2c5a  main -> main';
      case 'git_review_push':
      case 'pr_review_publish':
      case 'pr_review_merge':
        return { id: 'revision-demo', message: 'Revisión de la operación de ejemplo', code: '9af2c5a462f7' };
      case 'cancel_review':
        return null;
      case 'git_stash':
        mockStashes.unshift({ name: `stash@{${mockStashes.length}}`, subject: `On main: ${a.message ?? 'cambios guardados'}` });
        return 'Saved working directory and index state WIP on main';
      case 'git_stash_pop':
        return mockStashes.shift() ? 'Dropped refs/stash@{0}' : fail('No stash entries found.');
      case 'git_stash_list':
        return mockStashes;
      case 'git_commit_detail':
        return {
          hash: a.hash,
          author: 'Bilal',
          date: 'hace 2 horas',
          body: 'Valida la política de autonomía antes de encolar la tarea.\n\nSin política, la cola rechazaba en silencio.',
          files: [
            { status: 'M', path: 'src/lib/autonomy.ts', adds: 14, dels: 3 },
            { status: 'A', path: 'tests/autonomy.test.ts', adds: 42, dels: 0 },
          ],
        };
      case 'git_undo_commit':
        return 'HEAD is now at 6c4e902';
      // Terminal de eco: sin shell real, repite lo que se escribe.
      case 'pty_open': {
        const id = nextPty++;
        const send = (data: string) => a.onEvent.onmessage({ kind: 'data', data });
        ptys.set(id, send);
        setTimeout(() => send(`\x1b[2m[núcleo simulado · ${rel(a.project)}]\x1b[0m\r\n$ `));
        return id;
      }
      case 'pty_write':
        ptys.get(a.id)?.(a.data === '\r' ? '\r\n$ ' : a.data === '\x7f' ? '\b \b' : a.data);
        return null;
      case 'pty_resize':
        return null;
      case 'pty_pid':
        return 52000 + a.id;
      case 'pty_close':
        ptys.delete(a.id);
        return null;
      case 'chat_set_kind': {
        if (!['pm', 'direct'].includes(a.kind)) return fail('Tipo de sesión desconocido');
        mockChatKinds[a.session == null ? `pm:${a.project}` : `session:${a.session}`] = a.kind;
        const session = mockSessions.find((s) => s.id === a.session);
        if (session && a.kind === 'pm' && !['claude', 'codex'].includes(session.engine)) session.engine = 'claude';
        void emit('sessions-changed', { project: a.project });
        return null;
      }
      case 'chat_pm':
        return mockManagers.get(a.project) ?? null;
      case 'chat_history':
        return a.session == null && rel(a.project) === 'bitacola'
          ? [{ id: 'plan-fixture', type: 'plan', text: 'Revisar la cola y verificar el flujo antes de entregar.' }]
          : [];
      case 'chat_switch': {
        if (a.session != null) {
          const at = mockSessions.findIndex((session) => session.id === a.session);
          const next = { ...mockSessions[at], engine: a.engine, providerSession: '' };
          mockSessions[at] = next;
          return next;
        }
        if (a.engine === 'codex') {
          mockManagers.delete(a.project);
          return null;
        }
        const manager = { id: nextSession++, project: a.project, engine: 'claude', name: 'Orquestador',
          providerSession: crypto.randomUUID(), worktree: null, effort: null };
        mockManagers.set(a.project, manager);
        return manager;
      }
      case 'session_catalog': {
        const set = new Set<string>(Array.isArray(a.paths) ? a.paths : []);
        const pmClaude: Record<string, any> = {};
        for (const [project, manager] of mockManagers.entries()) {
          if (!set.size || set.has(project)) pmClaude[project] = manager;
        }
        const pmCodexProjects = [...set].filter((p) => !mockManagers.has(p) && rel(p) === 'bitacola');
        return {
          sessions: mockSessions.filter((x) => !set.size || set.has(x.project)),
          pmClaude,
          pmCodexProjects,
          chatKinds: { ...mockChatKinds },
        };
      }
      case 'session_list':
        return mockSessions.filter((x) => x.project === a.project).map((x) => ({ ...x }));
      case 'session_create': {
        const used = mockSessions.filter((x) => x.project === a.project).map((x) => x.name);
        const name = Array.from({ length: 99 }, (_, i) => `sesión ${i + 1}`).find((n) => !used.includes(n))!;
        const id = nextSession++;
        const created = {
          id,
          project: a.project,
          engine: a.engine,
          name,
          providerSession: crypto.randomUUID(),
          effort: null,
          worktree: a.task == null ? null : `${ROOT}/worktrees/fixture-${id}`,
          branch: a.task == null ? mockWorks.get(a.project)?.branch ?? null : `ide/${a.engine}-${id}`,
          base: 'main',
          baseCommit: '84ab176',
          integrated: null,
          task: null,
          handoffFrom: null,
          paused: null,
          skillRole: a.skillRole ?? 'senior',
        };
        mockSessions.push(created);
        mockWorks.get(a.project)?.agents.push({ sessionId: id, name, paths: ['.'], running: false, closed: false, isolated: !!created.worktree });
        void emit('sessions-changed', { project: a.project });
        void emit('tasks-changed');
        return { ...created, notice: created.worktree ? null : 'Comparte la rama y el checkout de la sesión de trabajo.' };
      }
      case 'session_history':
        return [];
      case 'claude_chat_options':
        return { models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }], pinnedModel: null };
      case 'session_send':
        if (mockHalted) throw new Error('work_halted: Detener está activo; reanuda para volver a enviar');
        if (mockSessions.find((x) => x.id === a.id)?.engine === 'codex') void demoTurn(a.text, a.id);
        else void demoSession(a.id);
        return null;
      case 'session_respond':
        sessionAnswers.get(a.requestId)?.(a.decision);
        return null;
      case 'session_interrupt':
        return null;
      case 'session_get_permission_mode':
        return 'ask';
      case 'session_permission_mode':
      case 'session_restore_permission_mode':
        return a.mode;
      case 'session_changes':
        return { branch: 'ide/demo', head: '84ab176', upstream: null, ahead: 0, behind: 0, changes: [{ path: 'src/lib/autonomy.ts', orig: null, status: 'M', adds: 4, dels: 1 }] };
      case 'session_git_status':
        return { branch: 'ide/demo', head: '84ab176', upstream: null, ahead: 0, behind: 0, changes: [
          { path: 'src/lib/autonomy.ts', orig: null, status: 'M', staged: 'M', unstaged: 'M', adds: 4, dels: 1 },
          { path: 'src/lib/renombrado.ts', orig: 'src/lib/viejo.ts', status: 'R', staged: 'R', unstaged: null, adds: 1, dels: 0 },
          { path: 'src/lib/sin-seguimiento.ts', orig: null, status: 'U', staged: null, unstaged: 'U', adds: 5, dels: 0 },
          { path: 'assets/logo.png', orig: null, status: 'M', staged: null, unstaged: 'M', adds: null, dels: null },
        ] };
      case 'session_diff_texts': {
        const now = files['bitacola/src/lib/autonomy.ts'] ?? '';
        return { old: now, new: now.replace('// valida antes de encolar\n', '// valida antes de encolar (política obligatoria)\n') };
      }
      case 'session_integrate':
        return ['src/lib/autonomy.ts'];
      case 'session_integrate_merging':
        return { files: ['src/lib/autonomy.ts'], conflicts: [] };
      case 'session_cleanup':
        mockSessions.splice(mockSessions.findIndex((x) => x.id === a.id), 1);
        void emit('sessions-changed', { project: mockSessions[0]?.project ?? `${ROOT}/bitacola` });
        return null;
      case 'session_pause': {
        // Como el núcleo: la pausa queda en el catálogo hasta retomarla.
        const paused = mockSessions.find((x) => x.id === a.id);
        if (paused) paused.paused = a.reason ?? 'Pausado por ti';
        void emit('session', { id: a.id, msg: { type: 'paused', reason: 'pausa manual' } });
        return null;
      }
      case 'session_resume': {
        const resumed = mockSessions.find((x) => x.id === a.id);
        if (resumed) resumed.paused = null;
        void demoSession(a.id);
        return null;
      }
      case 'session_handoff': {
        const from = mockSessions.find((x) => x.id === a.id);
        const used = mockSessions.filter((x) => x.project === from.project).map((x) => x.name);
        const name = ['laudrup', 'romario', 'koeman', 'rivaldo', 'migueli'].find((n) => !used.includes(n)) ?? 'samitier';
        const to = { ...from, id: nextSession++, engine: a.engine, name, providerSession: '', handoffFrom: from.id, paused: null };
        mockSessions.splice(mockSessions.indexOf(from), 1, to);
        void emit('sessions-changed', { project: from.project, focus: to.id });
        return to;
      }
      case 'session_orphans':
        return rel(a.project) === 'bitacola'
          ? [
              {
                id: 90,
                project: a.project,
                engine: 'opencode',
                name: 'zubizarreta',
                providerSession: 'ses_demo',
                effort: null,
                worktree: '/Users/demo/Library/Application Support/filigranas/worktrees/bitacola/zubizarreta-90',
                branch: 'ide/zubizarreta-90',
                base: 'main',
                baseCommit: '84ab176',
                integrated: null,
                task: 'Encargo del coordinador del proyecto:\n\nAñade reintentos con espera exponencial a la cola.',
                handoffFrom: null,
                paused: null,
              },
            ]
          : [];
      case 'session_reopen':
        return null;
      case 'session_set_option':
        return [{ id: 'model', name: 'Model', category: 'model', currentValue: a.value, options: [{ value: 'opencode/big-pickle', name: 'Big Pickle (gratis)' }, { value: 'openai/gpt-5', name: 'GPT-5' }] }];
      case 'session_rename': {
        const target = mockSessions.find((x) => x.id === a.id);
        if (target) { target.title = a.title || null; void emit('sessions-changed', { project: target.project }); }
        return null;
      }
      case 'session_close': {
        const idx = mockSessions.findIndex((x) => x.id === a.id);
        const closed = idx >= 0 ? mockSessions.splice(idx, 1)[0] : null;
        if (closed) void emit('sessions-changed', { project: closed.project });
        return null;
      }
      case 'coordinator_open':
        return {
          threadId: a.session == null ? 'hilo-demo' : `hilo-demo-${a.session}`,
          model: 'gpt-6-sol',
          models: [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', efforts: ['low', 'medium', 'high'] }],
          effort: 'medium',
          efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          turns: [],
          rateLimits: { primary: { usedPercent: 22, windowDurationMins: 300, resetsAt: Date.now() / 1000 + 9000 }, secondary: { usedPercent: 47, windowDurationMins: 10080, resetsAt: null }, rateLimitReachedType: null },
          activeTurn: null,
        };
      case 'coordinator_send':
        void demoTurn(a.text, a.session);
        return null;
      case 'coordinator_respond':
        pendingApprovals.get(String(a.requestId))?.(a.decision);
        return null;
      case 'codex_pin_model':
        return { model: typeof a.model === 'string' ? a.model : null, applied: 'immediate' };
      case 'coordinator_steer':
        throw new Error('no hay ningún turno en marcha para dirigir');
      case 'coordinator_interrupt':
        return null;
      case 'codex_rate_limits':
        return { primary: { usedPercent: 22, windowDurationMins: 300, resetsAt: Date.now() / 1000 + 9000 }, secondary: { usedPercent: 47, windowDurationMins: 10080, resetsAt: null }, rateLimitReachedType: null };
      case 'larry_propose':
        return {
          checkout: String(a.project ?? '/mock'),
          branch: 'main',
          head: '9af2c5b000000000000000000000000000000000',
          commits: [{ message: 'fix(lib): valida la política antes de encolar', files: ['src/lib/autonomy.ts'] }],
          notes: null,
          fallback: false,
        };
      case 'larry_groups':
        return { checkout: String(a.project ?? '/mock'), branch: 'main', head: '9af2c5b000000000000000000000000000000000', commits: [{ message: 'fix(lib): describe el cambio', files: ['src/lib/autonomy.ts'] }], notes: 'Grupos del script de Filigranas: completa los mensajes.', fallback: true };
      case 'larry_commit':
        return { created: ['9af2c5b fix(lib): valida la política antes de encolar'], stopped: null };
      case 'delivery_record_provenance':
        return Array.isArray(a.input?.files) ? a.input.files.length : 0;
      case 'delivery_coauthor_identities':
      case 'delivery_reset_coauthor_identities':
      case 'delivery_save_coauthor_identity':
        return [
          { provider: 'claude', modelPattern: '*', displayName: '{model}', email: 'configura-claude@coautoria.invalid', enabled: false, isDefault: true },
          { provider: 'codex', modelPattern: '*', displayName: '{model}', email: 'configura-codex@coautoria.invalid', enabled: false, isDefault: true },
        ];
      case 'delivery_preview_coauthors':
        return {
          subject: String(a.subject ?? ''),
          body: String(a.body ?? ''),
          coauthors: [],
          manualNoAi: Boolean(a.manualNoAi),
          needsHumanConfirmation: true,
          reasons: ['Modo navegador: sin procedencia verificable; requiere confirmación humana.'],
          staged: [],
          unattributed: [],
          message: `${String(a.subject ?? '')}\n`,
        };
      case 'delivery_verify_commit_policy':
        return { oid: '9af2c5b', status: 'incumple', mode: null, coauthors: [], issues: ['commit externo sin atribución verificable: resuélvelo (no se inventa un modelo)'] };
      case 'delivery_reconcile_trailers':
        return String(a.base ?? '');
      case 'delivery_coauthor_hook_install':
        return { installed: false, path: '.git/hooks/commit-msg', detail: 'Instalar hooks necesita la app de escritorio de Filigranas' };
      case 'pty_busy':
        return null;
      case 'session_history_delete':
        return null;
      case 'project_clone': {
        const address = String(a.address ?? '').trim();
        if (!address || address.startsWith('-') || /\s/.test(address)) fail(`«${address}» no es una dirección de repositorio`);
        if (mockCloneActive) fail('ya se está clonando otro repositorio');
        const last = address.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
        const name = last.replace(/\.git$/, '');
        if (!name) fail(`«${address}» no es una dirección de repositorio`);
        mockCloneActive = true;
        mockCloneCancelled = false;
        return (async () => {
          try {
            const steps: Array<{ phase: 'connecting' | 'receiving' | 'preparing'; percent: number }> = [
              { phase: 'connecting', percent: 4 },
              { phase: 'receiving', percent: 28 },
              { phase: 'receiving', percent: 62 },
              { phase: 'receiving', percent: 86 },
              { phase: 'preparing', percent: 96 },
            ];
            for (const step of steps) {
              if (mockCloneCancelled) throw 'cancelado';
              void emit('project-clone', step);
              await new Promise((r) => setTimeout(r, 120));
            }
            if (mockCloneCancelled) throw 'cancelado';
            if (/calaxi$/i.test(name)) throw 'No existe, o esta cuenta no tiene acceso';
            if (!root) root = ROOT;
            if (!projectNames().includes(name)) files[`${name}/README.md`] = `# ${name}\n`;
            const path = `${ROOT}/${name}`;
            const parts = address.replace(/^https?:\/\/github\.com\/|^git@github\.com:|\.git$/g, '').split('/');
            if (parts.length === 2 && !mockRemotes.some((r) => r.path === path)) {
              mockRemotes.push({ path, owner: parts[0], name: parts[1] });
            }
            return { ...workspace(), path } satisfies OpenedProject;
          } finally {
            mockCloneActive = false;
            mockCloneCancelled = false;
          }
        })();
      }
      case 'project_clone_cancel':
        mockCloneCancelled = true;
        return null;
      case 'editor_unsaved':
      case 'close_confirmed':
        return null;
      case 'h3_admit_encargo':
        if (a.retry) throw new Error('readmisión requiere un encargo persistido en la app de escritorio');
        return {
          admitted: a.req?.isolationMode !== 'sandbox',
          status: a.req?.isolationMode === 'sandbox' ? 'blocked_sbx' : 'admitted',
          reason: a.req?.isolationMode === 'sandbox' ? 'sbx_missing_docker_engine_fallback_forbidden' : 'Encargo admitido.',
          interventionRequired: false,
          sandboxBlocked: a.req?.isolationMode === 'sandbox',
          budget: {
            project: a.req?.project ?? `${ROOT}/bitacola`,
            encargoId: a.req?.encargoId ?? null,
            spentCents: 0,
            estimatedCents: a.req?.estimatedCents ?? 0,
            maxBudgetCents: a.req?.maxBudgetCents ?? null,
            tokensIn: 0,
            tokensCached: 0,
            tokensOut: 0,
            interventionThresholdPct: 25,
            interventionRequired: false,
            budgetExceeded: false,
          },
        };
      case 'h3_encargo_events':
        return [];
      case 'h3_budget_status':
        return {
          project: a.project ?? `${ROOT}/bitacola`,
          encargoId: a.encargoId ?? null,
          spentCents: 0,
          estimatedCents: 0,
          maxBudgetCents: null,
          tokensIn: 0,
          tokensCached: 0,
          tokensOut: 0,
          interventionThresholdPct: 25,
          interventionRequired: false,
          budgetExceeded: false,
        };
      case 'h3_plan_quota_relay': {
        const toProvider = a.hasUncertainExternalEffects
          ? null
          : (a.candidateProviders?.find((p: string) => p !== a.fromProvider) ?? null);
        const canAutoRelay = !a.hasUncertainExternalEffects && !!a.verifiedCheckpointSha && !!toProvider;
        return {
          canAutoRelay,
          action: a.hasUncertainExternalEffects
            ? 'escalate_pulso'
            : canAutoRelay
              ? 'relay_verified_checkpoint'
              : 'wait_quota',
          fromProvider: a.fromProvider ?? 'claude',
          toProvider,
          reason: a.hasUncertainExternalEffects ? 'Efectos externos inciertos' : 'Relevo planificado',
          preservesPermissionCeiling: true,
        };
      }
      case 'h3_runtime_supervision_snapshot':
        return {
          project: a.project ?? `${ROOT}/bitacola`,
          jevAutonomyMode: 'off',
          sandbox: { available: false, backend: null, version: null, dockerEngineDetected: true, fallbackForbidden: true, reason: 'sbx_missing_docker_engine_fallback_forbidden' },
          budget: {
            project: a.project ?? `${ROOT}/bitacola`,
            encargoId: null,
            spentCents: 0,
            estimatedCents: 0,
            maxBudgetCents: null,
            tokensIn: 0,
            tokensCached: 0,
            tokensOut: 0,
            interventionThresholdPct: 25,
            interventionRequired: false,
            budgetExceeded: false,
          },
          recentEvents: [],
          activeEnvelopes: 0,
          blockedEnvelopes: 0,
        };
      case 'jev_orquestacion_estado':
        return { modo: 'off', t1: false, t1_congelado: false, exploracion_autorizada: false };
      case 'jev_orquestacion_fijar':
      case 'jev_aprendizaje_congelar':
        return null;
      case 'jev_fijaciones_listar':
        return [];
      case 'jev_fijacion_crear':
        return 'pin-mock-1';
      case 'jev_fijacion_levantar':
        return true;
      case 'jev_aprendizaje_exportar':
        return { schema: 'jev.ledger.v1', outcomes: [] };
      case 'jev_aprendizaje_olvidar':
        return 0;
      case 'jev_plan_previsualizar':
        return { receta: 'directa', riesgo: 'low', decisiones: [] };
      case 'pr_draft':
        return {
          branch: mockWorks.get(a.path)?.branch ?? 'feat/autonomia',
          head: '9af2c5a462f7618732f102a1f12442411c737cb3',
          repository: 'demo/bitacola',
          bases: ['main', 'develop'],
          base: a.base ?? 'main',
          title: mockWorks.get(a.path)?.objective ?? 'fix(lib): valida la política antes de encolar',
          body: '## Cambios\n\n- fix(lib): valida la política antes de encolar\n\n## Pruebas\n\n- [ ] (describe cómo se ha comprobado)\n',
          commits: ['fix(lib): valida la política antes de encolar'],
          dirty: false,
          existing: null,
          previous: null,
          blocked: null,
          remoteError: null,
          taskId: null,
          larryChecked: true,
          workSession: mockWorks.get(a.path)?.state !== 'finished' ? mockWorks.get(a.path)?.id ?? null : null,
        };
      case 'pr_publish': {
        const work = mockWorks.get(a.path);
        if (work?.state === 'review') { work.state = 'finished'; work.prUrl = 'https://github.com/demo/bitacola/pull/7'; void emit('tasks-changed'); }
        return { number: 7, url: 'https://github.com/demo/bitacola/pull/7', state: 'OPEN', isDraft: a.edit?.draftPr ?? true,
          branch: a.edit?.expectedBranch, base: a.edit?.base ?? 'main', head: a.edit?.expectedHead,
          checks: [2, 0, 1], checksState: 'pending', checksKnown: true, review: null, mergeState: 'BLOCKED', observedAt: Date.now() / 1000 };
      }
      case 'pr_status':
        return { number: 7, url: 'https://github.com/demo/bitacola/pull/7', state: 'OPEN', isDraft: a.edit?.draftPr ?? true,
          branch: 'feat/autonomia', base: a.edit?.base ?? 'main', head: '9af2c5a462f7618732f102a1f12442411c737cb3',
          checks: [2, 0, 1], checksState: 'pending', checksKnown: true, review: null, mergeState: 'BLOCKED', observedAt: Date.now() / 1000 };
      case 'provider_usage_open':
        {
          const urls: Record<string, string> = { codex: 'https://chatgpt.com/codex/settings/usage', claude: 'https://claude.ai/settings/usage', agy: 'https://antigravity.google/docs/plans/' };
          const url = urls[a.provider];
          if (!url) return fail('Proveedor desconocido');
          window.open(url, '_blank', 'noopener,noreferrer');
          return null;
        }
      case 'open_pr_url':
      case 'open_external':
        return null;
      case 'brain_graph':
        return mockBrainGraph(a.filter);
      case 'brain_entry':
        return mockBrainEntries.find(e => e.id === a.id && (e.project === a.project || e.global)) ?? fail('Recuerdo no disponible');
      case 'brain_entries_by_ids': {
        if (!Array.isArray(a.ids)) fail('lista de recuerdos no válida');
        const wanted = new Set<number>();
        for (const raw of a.ids) {
          if (typeof raw !== 'number' || !Number.isInteger(raw) || !Number.isSafeInteger(raw)) fail('identificador de recuerdo no válido');
          if (raw >= 0) {
            wanted.add(raw);
            if (wanted.size > 500) fail('la consulta admite hasta 500 recuerdos');
          }
        }
        return mockBrainEntries.filter(e => e.id !== null && wanted.has(e.id) && (e.project === a.project || e.global));
      }
      case 'brain_search':
        return mockBrainEntries.filter(e => (e.project === a.project || e.global) && (!a.kind || e.kind === a.kind) && e.title.toLocaleLowerCase().includes(a.query.toLocaleLowerCase()));
      case 'task_parallel_limit':
        return a.limit ?? 2;
      case 'design_save': {
        const scr = a.screen;
        if (scr.id == null) { const id = mockDesign.next++; mockDesign.screens.push({ ...scr, id, project: a.project, revision: 1, approved: null }); return id; }
        const at = mockDesign.screens.findIndex((x) => x.id === scr.id);
        mockDesign.screens[at] = { ...mockDesign.screens[at], name: scr.name, url: scr.url, constraints: scr.constraints, revision: (mockDesign.screens[at].revision ?? 0) + 1 };
        return scr.id;
      }
      case 'tasks_list':
        // kaza queda sin tareas para revisar los estados vacíos
        return rel(a.project) === 'kaza' ? [] : mockTasks();
      case 'task_plan_create': {
        const { title, goal, criteria } = a.input;
        if (!title.trim() || [...title.trim()].length > 110 || !goal.trim() || !criteria.trim()) return fail('Plan no válido');
        const id = mockPlans.length + 1;
        const now = Math.floor(Date.now() / 1000);
        mockPlans.push({ progress: { total: 0, done: 0 }, id, project: a.project, title: title.trim(), goal: goal.trim(), criteria: criteria.trim(), createdAt: now, updatedAt: now });
        void emit('tasks-changed');
        return id;
      }
      case 'task_plans_list':
        return mockPlans.filter(p => p.project === a.project);
      case 'task_plan_detail':
        return mockPlans.find(p => p.project === a.project && p.id === a.plan) ?? fail('El plan no pertenece al proyecto');
      case 'task_flow':
        return { plans: mockPlans.filter(p => p.project === a.project), tasks: rel(a.project) === 'kaza' ? [] : mockTasks(), runs: rel(a.project) === 'kaza' ? {} : { 2: mockRuns(2) } };
      case 'task_runs':
        return mockRuns(Number(a.task));
      case 'health_list':
        return rel(a.project) === 'bitacola' && a.session == null ? mockHealth() : [];
      case 'brain_preview':
      case 'health_ci':
        return [];
      case 'design_list':
        return mockDesign.screens.filter((x) => x.project === a.project).map(({ project: _p, ...x }) => x);
      case 'design_shots':
        return mockDesign.shots.filter((x) => x.screen === a.screen).map(({ screen: _s, ...x }) => x).reverse();
      case 'design_components':
        return mockDesign.shots.find((x) => x.id === a.shot && x.screen === a.screen)?.source === 'captura' ? [
          { selector: 'header', name: 'Cabecera', kind: 'header', radius: '0px', x: 0, y: 0, width: 1280, height: 96 },
          { selector: '#acceder', name: 'Acceder', kind: 'button', radius: '8px', x: 480, y: 440, width: 320, height: 52 },
        ] : [];
      case 'design_references':
        return mockDesign.references.filter((x) => x.screen === a.screen);
      case 'design_reference_add': {
        const id = mockDesign.next++;
        mockDesign.references.push({ id, screen: a.screen, name: a.name, mime: 'image/png', data: a.data });
        return id;
      }
      case 'design_reference_remove':
        mockDesign.references = mockDesign.references.filter((x) => x.screen !== a.screen || x.id !== a.reference);
        return null;
      case 'design_image':
        return mockPng(Number(a.shot));
      case 'design_review': {
        const scr = mockDesign.screens.find((x) => x.id === a.screen)!;
        if (scr.revision !== a.review.revision || scr.approved !== a.review.baseline) fail('la referencia o las restricciones cambiaron. Compara de nuevo');
        const shot = mockDesign.shots.find((x) => x.id === a.review.shot)!;
        if (a.review.approve) { if (!a.review.confirmed) fail('confirma la revisión'); shot.status = 'approved'; scr.approved = shot.id; } else shot.status = 'discarded';
        return null;
      }
      case 'design_capture':
      case 'design_import': {
        const id = mockDesign.next++;
        mockDesign.shots.push({ id, screen: a.screen, width: 1280, height: 800, source: cmd === 'design_capture' ? 'captura' : 'importada', url: null, note: a.note ?? '', status: 'candidate', observed: Date.now() });
        return id;
      }
      case 'design_send':
        if (!a.brief.confirmed) fail('confirma el envío');
        return null;
      case 'design_preview':
        return null;
      case 'brain_inferences':
        return mockBrainInferences.filter((entry) => entry.project === a.project);
      case 'brain_propose': {
        const draft = { ...a.draft, share: false };
        // El backend busca por el enunciado sin espacios extremos.
        const existing = mockBrainInferences.find((entry) => entry.project === a.project && entry.draft.title.trim() === draft.title.trim());
        if (existing) {
          // Igual que el backend (F40): mismo enunciado con otro contenido no se da por guardado.
          if (JSON.stringify(existing.draft) !== JSON.stringify(draft)) {
            fail('Ya hay una inferencia pendiente con ese enunciado y otro contenido. No se ha guardado: cambia el enunciado o edita la existente.');
          }
          return existing.id;
        }
        const id = mockInferenceId++;
        mockBrainInferences.push({ id, draft, project: a.project, created: Math.floor(Date.now() / 1000) });
        return id;
      }
      case 'brain_correct_inference':
      case 'brain_decide_inference': {
        const index = mockBrainInferences.findIndex((entry) => entry.project === a.project && entry.id === a.id);
        if (index < 0) return fail('La inferencia ya no está disponible');
        const { draft } = mockBrainInferences[index];
        if (cmd === 'brain_correct_inference') {
          if (draft.body === draft.title) draft.body = a.title;
          draft.title = a.title;
          return null;
        }
        mockBrainInferences.splice(index, 1);
        if (!a.approve) return null;
        const id = 6000 + a.id;
        const now = Math.floor(Date.now() / 1000);
        const share = typeof a.share === 'boolean' ? a.share : Boolean(draft.share);
        mockBrainEntries.push({ ...draft, share, id, version: 1, project: a.project, created: now, updated: now });
        return id;
      }
      case 'brain_save': {
        if (!a.confirmed) fail('confirma el contenido y la procedencia del recuerdo');
        const d = a.draft;
        if (d.id != null) {
          const at = mockBrainEntries.findIndex((e) => e.id === d.id);
          if (at < 0 || mockBrainEntries[at].version !== d.version) fail('el recuerdo cambió');
          mockBrainEntries[at] = { ...mockBrainEntries[at], ...d, version: d.version + 1, updated: Math.floor(Date.now() / 1000) };
          return d.id;
        }
        const id = 5000 + mockBrainEntries.length;
        mockBrainEntries.push({ ...d, id, version: 1, project: d.global ? null : a.project, created: Math.floor(Date.now() / 1000), updated: Math.floor(Date.now() / 1000) });
        return id;
      }
      case 'brain_forget': {
        const at = mockBrainEntries.findIndex((e) => e.id === a.id && e.version === a.version);
        if (at < 0) fail('el recuerdo cambió o está fuera de este ámbito');
        mockBrainEntries.splice(at, 1);
        mockLinks.splice(0, mockLinks.length, ...mockLinks.filter((l) => l.from !== a.id && l.to !== a.id));
        return null;
      }
      case 'brain_memory_links':
        return mockLinks.filter((l) => a.project == null || l.project === a.project).map((l) => ({ ...l, id: a.project == null ? -l.id : l.id }));
      case 'brain_links':
        return mockLinks.filter((l) => l.project === a.project);
      case 'brain_link_save': {
        if (!a.confirmed) fail('confirma la relación');
        if (a.link.from === a.link.to) fail('un recuerdo no puede relacionarse consigo mismo');
        const id = mockLinks.length + 1;
        mockLinks.push({ ...a.link, id, project: a.project, created: Math.floor(Date.now() / 1000) });
        return id;
      }
      case 'brain_canvas_get':
        return mockCanvas.get(a.project) ?? null;
      case 'brain_canvas_save': {
        if (!a.project) fail('elige un proyecto para guardar el lienzo');
        let v: any; try { v = JSON.parse(a.layout); } catch { fail('el lienzo no es un JSON válido'); }
        if (!v || typeof v !== 'object' || !Array.isArray(v.cards)) fail('el lienzo debe tener una lista de tarjetas');
        mockCanvas.set(a.project, a.layout);
        return null;
      }
      case 'brain_link_remove':
        mockLinks.splice(mockLinks.findIndex((l) => l.id === a.id), 1);
        return null;
      case 'instructions_list':
        return Object.keys(instructionFiles).sort().map((path) => ({
          id: path, title: path.replace('../src-tauri/resources/', ''), category: path.includes('/roles/') || path.includes('/coordinadores/') ? 'Roles' : path.includes('/skills/') ? 'Skills internas y referencias' : 'Políticas',
          scope: 'Filigranas', source: path.replace('../src-tauri/', ''), detail: 'Vista de navegador: solo fuentes incluidas. Abre la aplicación de escritorio para consultar tus instrucciones personales, del proyecto y extensiones instaladas.',
        }));
      case 'instructions_read':
        return instructionFiles[a.id as string] ?? fail('fuente desconocida');
      case 'skills_rule_status':
        return { agentsFile: true, copiedTrafficRule: false, linksTrafficReference: true };
      case 'skills_list':
        return mockSkillCatalog.map(({ name, description }) => ({ name, description }));
      case 'skills_assignments':
        return mockSkillCatalog.flatMap(({ name: skill, roles }) => mockSkillRoles.map((role) => {
          const global = mockSkillAssignments.get(JSON.stringify([null, skill, role])) ?? roles.includes(role);
          const local = mockSkillAssignments.get(JSON.stringify([a.project, skill, role]));
          return { skill, role, enabled: local ?? global, inherited: !!a.project && local == null };
        }));
      case 'skills_set_assignment': {
        const key = JSON.stringify([a.project, a.skill, a.role]);
        if (a.enabled == null) mockSkillAssignments.delete(key); else mockSkillAssignments.set(key, a.enabled);
        return null;
      }
      case 'extensions_list':
        return extensionCatalog.extensions.map(mockExtension);
      case 'extensions_install': case 'extensions_update':
        mockExtState.set(a.id, mockExtState.get(a.id) ?? { enabled: true, approved: [] });
        mockExtLog.unshift({ at: Math.floor(Date.now() / 1000), ext: a.id, action: 'install', detail: 'simulada en el navegador' });
        return null;
      case 'extensions_approve': { const st = mockExtState.get(a.id); if (!st) return fail('extensión no instalada'); st.approved = a.permissions; return null; }
      case 'extensions_enable': { const st = mockExtState.get(a.id); if (!st) return fail('extensión no instalada'); st.enabled = a.enabled; return null; }
      case 'extensions_uninstall': mockExtState.delete(a.id); return null;
      case 'extensions_rollback': return fail('no hay versión anterior');
      case 'extensions_import': return fail('Importar necesita la app de escritorio de Filigranas');
      case 'extensions_log': return mockExtLog;
      case 'extensions_policies':
        return extensionCatalog.extensions.flatMap((x) => mockSkillRoles.map((role) => { const [policy, source] = mockPolicy(x, role, a.project); return { ext: x.id, role, policy, source }; }));
      case 'extensions_set_policy': {
        const key = JSON.stringify([a.project ?? '', a.role ?? '', a.ext]);
        if (a.policy == null) mockExtPolicies.delete(key); else mockExtPolicies.set(key, a.policy);
        return null;
      }
      case 'capabilities_settings': return { budget: a.budget ?? 12000, personal: a.personal ?? 'direct' };
      case 'capabilities_session': {
        const session = mockSessions.find((item) => item.id === a.session);
        const role = session?.skillRole ?? 'senior';
        const requested = [...(mockRequests.get(a.session) ?? new Map()).entries()];
        const choices = extensionCatalog.extensions.flatMap((x) => {
          const [policy] = mockPolicy(x, role, session?.project ?? null);
          const origin = requested.find(([id]) => id === x.id)?.[1];
          if (!origin && policy !== 'mandatory' && policy !== 'automatic') return [];
          if (!origin && !(role === 'senior' && x.taskKinds.includes('implementacion'))) return [];
          const st = mockExtState.get(x.id);
          return [{ id: x.id, name: x.name, version: x.version, commit: x.source.commit, policy, origin: origin ?? (policy === 'mandatory' ? 'politica' : 'automatica'), state: st ? 'selected' : 'blocked', reason: st ? `política ${policy}` : 'no instalada', tokens: x.entryTokens }];
        });
        return { kind: null, kindOrigin: null, requested, preview: { role, kind: role === 'senior' ? 'implementacion' : null, kindOrigin: `rol ${role}`, choices, warnings: [] } };
      }
      case 'capabilities_request': {
        const map = mockRequests.get(a.session) ?? new Map<string, string>();
        if (a.on) map.set(a.ext, 'usuario'); else map.delete(a.ext);
        mockRequests.set(a.session, map);
        return null;
      }
      case 'capabilities_set_kind': return null;
      case 'capabilities_runs': return [];
      case 'capabilities_verify': return null;
      case 'skills_set_session_role': {
        const session = mockSessions.find((item) => item.id === a.session && item.project === a.project);
        if (!session) fail('Sesión desconocida');
        session.skillRole = a.role;
        void emit('sessions-changed', { project: a.project });
        return null;
      }
      case 'health_run':
      case 'health_import':
        return fail('Este flujo necesita la app de escritorio de Filigranas');
      case 'update_status':
      case 'update_check':
        return { current: '0.9.3', channel: a?.selected ?? 'stable', version: null, notes: null, downloaded: false };
      case 'update_download':
      case 'update_install':
        return fail('Las actualizaciones necesitan la app de escritorio de Filigranas');
      case 'jev_usage':
        return { tokens: 0, costUsd: 0 };
      case 'jev_statusbar':
        return { mode: mockJevSettings.mode, used: 0, limit: 100 };
      case 'jev_status':
        return mockJevStatus();
      case 'jev_configure':
        if (a.change.mode !== 'local') fail('Jev requiere un almacén de credenciales del sistema');
        if (a.change.advisorDaily != null && !(Number.isInteger(a.change.advisorDaily) && a.change.advisorDaily >= 1 && a.change.advisorDaily <= 100)) fail('El límite diario de consultas T2 debe estar entre 1 y 100');
        mockJevSettings = { mode: 'local', policy: a.change.policy, timeoutSecs: a.change.timeoutSecs, model: null, lightModel: null };
        mockJevAdvisor = { ...mockJevAdvisor, enabled: false, daily: a.change.advisorDaily ?? mockJevAdvisor.daily };
        return mockJevStatus();
      case 'tools_status':
        return [
          { id: 'codex', name: 'Codex', role: 'coordinador y Larry', installed: mockAgentState.codex.installed, loggedIn: mockAgentState.codex.loggedIn, detail: mockCodexVersion, login: 'codex login' },
          { id: 'claude', name: 'Claude Code', role: 'agente ejecutor', installed: mockAgentState.claude.installed, loggedIn: mockAgentState.claude.loggedIn, detail: '2.1.325 (Claude Code)', login: 'claude auth login' },
          { id: 'opencode', name: 'OpenCode', role: 'agente ejecutor', installed: mockAgentState.opencode.installed, loggedIn: mockAgentState.opencode.loggedIn, detail: mockAgentState.opencode.loggedIn ? 'OpenCode listo' : '0 credentials', login: 'opencode auth login' },
          { id: 'agy', name: 'Antigravity', role: 'agente ejecutor', installed: mockAgentState.agy.installed, loggedIn: mockAgentState.agy.loggedIn ? true : null, detail: '1.5.9', login: 'agy' },
          { id: 'devin', name: 'Devin', role: 'agente ejecutor', installed: false, loggedIn: null, detail: 'no está instalada o no está en el PATH', login: 'devin auth login' },
          { id: 'gh', name: 'GitHub', role: 'publicar ramas y PR', installed: mockAgentState.gh.installed, loggedIn: mockGithub?.state === 'complete', account: mockGithub?.state === 'complete' ? 'demo' : null, detail: 'gh version 2.101.0', login: null },
        ];
      case 'tools_update': {
        const from = mockCodexVersion;
        mockCodexVersion = 'codex-cli 0.170.0';
        return new Promise((done) => setTimeout(done, 900)).then(() => [
          { id: 'codex', name: 'Codex', outcome: from === mockCodexVersion ? 'current' : 'updated', from, to: mockCodexVersion, detail: from === mockCodexVersion ? from : `${from} → ${mockCodexVersion}` },
          { id: 'claude', name: 'Claude Code', outcome: 'busy', from: '', to: null, detail: 'se actualizará cuando quede libre' },
          { id: 'agy', name: 'Antigravity', outcome: 'current', from: '1.5.9', to: '1.5.9', detail: '1.5.9' },
          { id: 'opencode', name: 'OpenCode', outcome: 'failed', from: '0.9.2', to: '0.9.2', detail: 'EBUSY: resource busy or locked' },
        ]);
      }
      case 'tools_auto_update':
        if (typeof a.enabled === 'boolean') mockCliAuto = a.enabled;
        return mockCliAuto;
      case 'data_backups_list':
        return mockBackups;
      case 'data_backup_create':
        mockBackups = [{ file: `filigranas.db.manual-${crypto.randomUUID()}.sqlite3`, label: 'manual', size: 524288, modified: Math.floor(Date.now() / 1000) }, ...mockBackups];
        return mockBackups;
      case 'data_backup_export':
        return null;
      case 'data_backup_is_last_recoverable':
        return !mockBackups.some((b) => b.file !== a.file);
      case 'data_backup_delete':
        if (!mockBackups.some((b) => b.file === a.file)) return fail('Copia de seguridad desconocida');
        mockBackups = mockBackups.filter((b) => b.file !== a.file);
        return null;
      case 'data_restore_schedule':
        if (a.file && !mockBackups.some((b) => b.file === a.file)) return fail('Copia de seguridad desconocida');
        mockRestorePending = true;
        return { pending: true, schemaVersion: 8, error: null, rawBackups: [] };
      case 'data_restore_cancel':
        mockRestorePending = false;
        return { pending: false, schemaVersion: null, error: null, rawBackups: [] };
      case 'data_restore_status':
        return { pending: mockRestorePending, schemaVersion: mockRestorePending ? 8 : null, error: null, rawBackups: [] };
      case 'services_list':
        return (mockServices.get(a.project) ?? []).map((service) =>
          ({ ...service, logs: service.id === a.logsFor ? service.logs : null }));
      case 'services_detect':
        return [{ name: 'dev', command: 'pnpm dev', port: 5173, source: 'package.json' }];
      case 'service_save': {
        const services = mockServices.get(a.project) ?? [];
        const id = a.form.id ?? crypto.randomUUID();
        const existing = services.find((s) => s.id === id);
        if (existing) Object.assign(existing, a.form);
        else services.push({ ...a.form, id, state: 'stopped', pid: null, exitCode: null, logs: null, run: null });
        mockServices.set(a.project, services);
        return id;
      }
      case 'service_action': {
        const services = mockServices.get(a.project) ?? [];
        const service = services.find((s) => s.id === a.id);
        if (!service) return fail('Servicio desconocido');
        const alive = service.state === 'running';
        if (a.action === 'remove') {
          if (alive) return fail('Detén el servicio primero.');
          mockServices.set(a.project, services.filter((s) => s.id !== a.id));
          return { outcome: 'removed', run: null, pid: null };
        }
        if (a.expectedRun && (a.action === 'stop' || a.action === 'restart') && (!alive || service.run !== a.expectedRun)) return fail('La ejecución cambió.');
        if (a.action === 'start' && alive) return { outcome: 'already_running', run: service.run, pid: service.pid };
        if (a.action === 'stop') {
          const run = alive ? service.run : null;
          if (alive) { service.state = 'stopped'; service.pid = null; }
          return { outcome: alive ? 'stopped' : 'not_running', run, pid: null };
        }
        service.state = 'running';
        service.pid = Math.floor(Math.random() * 5000) + 100;
        service.run = crypto.randomUUID();
        service.logs = 'Servicio de demostración en marcha.';
        return { outcome: alive ? 'restarted' : 'started', run: service.run, pid: service.pid };
      }
      case 'containers_list':
        return {
          status: 'ok',
          message: null,
          engine: 'Docker 27.3.1 · Compose 2.29.7',
          composeFiles: ['compose.yaml'],
          compose: [
            { id: 'aaaaaaaaaaaa', name: 'filigranas-db-1', image: 'pgvector/pgvector:pg16', state: 'running', health: 'healthy', ports: ['127.0.0.1:5433→5432/tcp'], service: 'db' },
            { id: 'bbbbbbbbbbbb', name: 'filigranas-redis-1', image: 'redis:7-alpine', state: 'exited', health: null, ports: ['6379→6379/tcp'], service: 'redis' },
          ],
          linked: [],
          unlinked: [
            { id: 'cccccccccccc', name: 'mailpit-local', image: 'axllent/mailpit:latest', state: 'running', health: null, ports: ['8025→8025/tcp'], service: null },
          ],
          images: [
            { id: '111122223333', repository: 'pgvector/pgvector', tag: 'pg16', size: '418MB', createdSince: '3 weeks ago' },
            { id: '444455556666', repository: 'redis', tag: '7-alpine', size: '41.2MB', createdSince: '1 month ago' },
          ],
          stats: {
            aaaaaaaaaaaa: { cpuPercent: '0.84%', memUsage: '62.4MiB / 7.65GiB', memPercent: '0.80%' },
          },
        };
      case 'container_link':
      case 'container_unlink':
      case 'container_action':
        return null;
      case 'container_logs':
        return '2026-11-27T07:45:01.000Z database system is ready to accept connections\n2026-11-27T07:48:12.140Z checkpoint complete: wrote 12 buffers';
      case 'container_exec':
        return { code: 0, output: 'simulación: ' + String(a.command) };
      case 'plugin:dialog|open':
        return ROOT;
      // Compositor inteligente: respuestas deterministas para trabajar la interfaz.
      case 'composer_settings':
        return mockComposer;
      case 'composer_configure':
        mockComposer = a.settings;
        return mockComposer;
      case 'composer_usage':
        return { calls: 0, limit: mockComposer.dailyLimit, local: 0, inputTokens: 0, outputTokens: 0, costUsd: null, providers: [] };
      case 'composer_suggest':
        return a.request.event === 'resume'
          ? { text: 'Recupera el estado del último encargo, revisa las tareas pendientes y continúa desde donde dejamos el trabajo.', source: 'local', action: 'resume_work' }
          : { text: 'Solicita a Larry que prepare el commit y comprueba que no se incluyen cambios ajenos al encargo.', source: 'local', action: 'prepare_commit' };
      case 'composer_improve':
        return { text: 'Delega la corrección de los hallazgos pendientes de la auditoría, ejecuta las pruebas afectadas y solicita una revisión independiente antes de preparar el commit.', provider: 'claude', model: 'claude-haiku-5-5' };
      case 'composer_cancel':
        return null;
      case 'engineering_snapshot': {
        const proj = String(a.project ?? ROOT);
        const wsKey = String(a.workspaceKey ?? 'default');
        const st = getMockEngineering(proj, wsKey);
        return buildMockEngineeringSnapshot(st);
      }
      case 'engineering_set_mode': {
        const proj = String(a.project ?? ROOT);
        const wsKey = String(a.workspaceKey ?? 'default');
        const st = getMockEngineering(proj, wsKey);
        st.workspace.mode = String(a.mode ?? 'direct');
        st.workspace.persisted = true;
        st.workspace.updatedAt = Math.floor(Date.now() / 1000);
        return { ...st.workspace };
      }
      case 'engineering_classify_risk': {
        const paths = Array.isArray(a.changedPaths) ? (a.changedPaths as string[]) : [];
        const critical = paths.some((p) => /auth|security|secret|db\.rs|approval|deploy|sandbox/i.test(p));
        return {
          profile: critical ? 'critical' : paths.length === 0 ? 'standard' : 'light',
          deterministic: true,
          uncertain: paths.length === 0,
          reasons: [critical ? 'ruta crítica detectada (simulado)' : 'clasificación simulada'],
        };
      }
      case 'engineering_set_risk_profile': {
        const proj = String(a.project ?? ROOT);
        const wsKey = String(a.workspaceKey ?? 'default');
        const st = getMockEngineering(proj, wsKey);
        st.workspace.riskProfile = String(a.profile ?? 'standard');
        st.workspace.riskReason = String(a.reason ?? '');
        st.workspace.persisted = true;
        return { ...st.workspace };
      }
      case 'engineering_import_markdown': {
        const proj = String(a.project ?? ROOT);
        const md = String(a.markdown ?? '');
        const st = getMockEngineering(proj, 'default');
        const revNo = st.revisions.length + 1;
        const revId = 100 + revNo;
        const firstHeading = md.split('\n').find((l) => l.trim().startsWith('# '))?.replace(/^#\s+/, '').trim() || 'Propuesta importada';
        const rev = {
          id: revId,
          contractId: 1,
          parentRevisionId: st.activeRevisionId,
          revisionNo: revNo,
          status: 'proposed',
          intent: firstHeading,
          scopeIncluded: '',
          scopeExcluded: '',
          constraintsText: '',
          riskProfile: 'standard',
          sourceRef: String(a.sourceRef ?? 'workspace-input.md'),
          sourceHash: 'mock-sha256',
          createdBy: String(a.actorId ?? 'user'),
          approvedBy: null,
          approvedAt: null,
          approvalReason: null,
          createdAt: Math.floor(Date.now() / 1000),
        };
        st.revisions.unshift(rev);
        for (const line of md.split('\n')) {
          const t = line.trim();
          if (t.startsWith('### REQ-')) {
            const [key, ...rest] = t.slice(4).split(':');
            st.requirements.push({
              id: 200 + st.requirements.length + 1,
              contractId: 1,
              revisionId: revId,
              reqKey: key.trim(),
              title: rest.join(':').trim() || key.trim(),
              description: '',
              reqType: 'functional',
              priority: 'P1',
              definitionStatus: 'draft',
              sourceAnchor: null,
              criteria: [],
              createdAt: Math.floor(Date.now() / 1000),
            });
          } else if (t.startsWith('- CRIT-') && st.requirements.length > 0) {
            const [key, ...rest] = t.slice(2).split(':');
            const last = st.requirements[st.requirements.length - 1];
            last.criteria.push({
              id: 300 + last.criteria.length + 1,
              requirementId: last.id,
              critKey: key.trim(),
              description: rest.join(':').trim() || key.trim(),
              kind: 'positive',
              required: true,
              verificationMethod: 'automated',
            });
          } else if (t.startsWith('### ADR-')) {
            const [key, ...rest] = t.slice(4).split(':');
            st.decisions.push({
              id: 400 + st.decisions.length + 1,
              contractId: 1,
              revisionId: revId,
              decisionKey: key.trim(),
              title: rest.join(':').trim() || key.trim(),
              context: '',
              alternatives: '',
              decision: '',
              consequences: '',
              status: 'proposed',
              supersededBy: null,
              decidedBy: null,
              decidedAt: null,
              createdAt: Math.floor(Date.now() / 1000),
            });
          }
        }
        return { revision: rev, importedRequirements: st.requirements.length, importedCriteria: 0, importedDecisions: st.decisions.length, duplicateKeys: [], untrustedWarnings: [], unparsedLines: 0 };
      }
      case 'engineering_approve_revision': {
        const proj = String(a.project ?? ROOT);
        const st = getMockEngineering(proj, 'default');
        const rev = st.revisions.find((r) => r.id === Number(a.revisionId));
        if (rev) {
          for (const prev of st.revisions) if (prev.status === 'approved') prev.status = 'superseded';
          rev.status = 'approved';
          rev.approvedBy = String(a.actorId ?? 'user');
          rev.approvedAt = Math.floor(Date.now() / 1000);
          st.activeRevisionId = rev.id;
          for (const req of st.requirements) if (req.revisionId === rev.id) req.definitionStatus = 'approved';
        }
        return rev ?? null;
      }
      case 'engineering_export_markdown': {
        const proj = String(a.project ?? ROOT);
        const st = getMockEngineering(proj, 'default');
        const rev = st.revisions.find((r) => r.id === Number(a.revisionId)) ?? st.revisions[0];
        return rev ? `# ${rev.intent}\n\n- Revisión: R${rev.revisionNo} (estado: \`${rev.status}\`)\n` : '# Sin contrato\n';
      }
      case 'engineering_detect_drift':
        return { revisionId: Number(a.revisionId ?? 0), orphanTaskIds: [], unassignedRequirementKeys: [], uncoveredCriterionKeys: [] };
      case 'engineering_evaluate_gate': {
        const wt = String(a.worktreeState ?? 'clean');
        const sha = String(a.candidateSha ?? '84ab176');
        return {
          project: String(a.project ?? ROOT),
          revisionId: Number(a.revisionId ?? 0),
          candidateSha: sha,
          worktreeState: wt,
          gateStatus: wt === 'dirty' ? 'preliminary_dirty' : 'blocked',
          deliverable: false,
          counters: { totalCriteria: 0, requiredCriteria: 0, passed: 0, failed: 0, partial: 0, blocked: 0, stale: 0, notRun: 0, notApplicableJustified: 0 },
          criteria: [],
          blockingReasons: [wt === 'dirty' ? 'árbol de trabajo sucio: gate preliminar' : 'sin evidencias ejecutadas en modo simulado'],
        };
      }
      case 'engineering_scan_brownfield':
        return {
          project: String(a.project ?? ROOT),
          observedFacts: ['manifiesto detectado: package.json', 'repositorio Git presente'],
          detectedDocs: ['README.md'],
          detectedTestDirs: ['tests'],
          detectedCiFiles: [],
          unknownHistoricalDecisions: ['la documentación existente puede divergir del código real; requiere reconciliación manual'],
        };
      case 'engineering_delivery_readiness': {
        const wt = String(a.worktreeState ?? 'clean');
        const sha = String(a.candidateSha ?? '84ab176');
        return {
          project: String(a.project ?? ROOT),
          candidateSha: sha,
          worktreeState: wt,
          engineeringActive: true,
          gate: null,
          crossReviewStatus: 'approved',
          readyForTechnicalAcceptance: wt === 'clean',
          mergeAuthorized: false,
          publishAuthorized: false,
          deployAuthorized: false,
          blockingReasons: wt === 'dirty' ? ['árbol de trabajo sucio'] : [],
        };
      }
      case 'engineering_create_revision': {
        const inp = (a.input ?? {}) as Record<string, any>;
        const st = getMockEngineering(String(inp.project ?? ROOT), 'default');
        const revNo = st.revisions.length + 1;
        const rev = {
          id: 100 + revNo,
          contractId: 1,
          parentRevisionId: st.activeRevisionId,
          revisionNo: revNo,
          status: String(inp.status ?? 'draft'),
          intent: String(inp.intent ?? 'Nueva revisión'),
          scopeIncluded: String(inp.scopeIncluded ?? ''),
          scopeExcluded: String(inp.scopeExcluded ?? ''),
          constraintsText: String(inp.constraintsText ?? ''),
          riskProfile: String(inp.riskProfile ?? 'standard'),
          sourceRef: null,
          sourceHash: null,
          createdBy: 'user',
          approvedBy: null,
          approvedAt: null,
          approvalReason: null,
          createdAt: Math.floor(Date.now() / 1000),
        };
        st.revisions.unshift(rev);
        return rev;
      }
      case 'engineering_upsert_requirement': {
        const inp = (a.input ?? {}) as Record<string, any>;
        const st = getMockEngineering(String(inp.project ?? ROOT), 'default');
        const req = {
          id: 200 + st.requirements.length + 1,
          contractId: 1,
          revisionId: Number(inp.revisionId),
          reqKey: String(inp.reqKey ?? 'REQ-1'),
          title: String(inp.title ?? 'Requisito'),
          description: String(inp.description ?? ''),
          reqType: String(inp.reqType ?? 'functional'),
          priority: String(inp.priority ?? 'P1'),
          definitionStatus: 'draft',
          sourceAnchor: null,
          criteria: [],
          createdAt: Math.floor(Date.now() / 1000),
        };
        st.requirements.push(req);
        return req;
      }
      case 'engineering_upsert_criterion': {
        const inp = (a.input ?? {}) as Record<string, any>;
        const st = getMockEngineering(String(inp.project ?? ROOT), 'default');
        const req = st.requirements.find((r) => r.id === Number(inp.requirementId));
        const crit = {
          id: 300 + (req ? req.criteria.length : 0) + 1,
          requirementId: Number(inp.requirementId),
          critKey: String(inp.critKey ?? 'CRIT-1'),
          description: String(inp.description ?? ''),
          kind: String(inp.kind ?? 'positive'),
          required: inp.required ?? true,
          verificationMethod: 'automated',
        };
        if (req) req.criteria.push(crit);
        return crit;
      }
      case 'engineering_save_decision': {
        const inp = (a.input ?? {}) as Record<string, any>;
        const st = getMockEngineering(String(inp.project ?? ROOT), 'default');
        const dec = {
          id: 400 + st.decisions.length + 1,
          contractId: 1,
          revisionId: inp.revisionId ?? null,
          decisionKey: String(inp.decisionKey ?? 'ADR-1'),
          title: String(inp.title ?? 'Decisión'),
          context: String(inp.context ?? ''),
          alternatives: String(inp.alternatives ?? ''),
          decision: String(inp.decision ?? ''),
          consequences: String(inp.consequences ?? ''),
          status: 'proposed',
          supersededBy: null,
          decidedBy: null,
          decidedAt: null,
          createdAt: Math.floor(Date.now() / 1000),
        };
        st.decisions.push(dec);
        return dec;
      }
      case 'engineering_resolve_decision': {
        const st = getMockEngineering(String(a.project ?? ROOT), 'default');
        const dec = st.decisions.find((d) => d.id === Number(a.decisionId));
        if (dec) dec.status = String(a.status ?? 'accepted');
        return dec ?? null;
      }
      case 'engineering_get_autonomy_policy': {
        const st = getMockEngineering(String(a.project ?? ROOT), String(a.workspaceKey ?? 'default'));
        return st.policy;
      }
      case 'engineering_save_autonomy_policy': {
        const inp = (a.input ?? {}) as Record<string, any>;
        const st = getMockEngineering(String(inp.project ?? ROOT), String(inp.workspaceKey ?? 'default'));
        st.policy = {
          ...st.policy,
          allowOrdinaryChanges: Boolean(inp.allowOrdinaryChanges),
          allowTests: Boolean(inp.allowTests),
          requireApprovalForCritical: Boolean(inp.requireApprovalForCritical),
          requireApprovalForScope: Boolean(inp.requireApprovalForScope),
          requireApprovalForDelivery: Boolean(inp.requireApprovalForDelivery),
          maxBudgetCents: inp.maxBudgetCents ?? null,
          paused: Boolean(inp.paused || inp.revoke),
          revokedAt: inp.revoke ? Math.floor(Date.now() / 1000) : st.policy.revokedAt,
        };
        return st.policy;
      }
      case 'engineering_record_evidence':
        return { id: 501, ...(a.input as Record<string, unknown>), createdAt: Math.floor(Date.now() / 1000) };
      case 'engineering_accept_candidate':
        return {
          id: 601,
          project: String(a.project ?? ROOT),
          revisionId: Number(a.revisionId ?? 0),
          candidateSha: String(a.candidateSha ?? '84ab176'),
          gateStatus: 'ready',
          partialScope: Boolean(a.partialScope),
          scopeNote: String(a.scopeNote ?? ''),
          residualRisks: String(a.residualRisks ?? ''),
          acceptedBy: 'user',
          mergeAuthorized: false,
          publishAuthorized: false,
          deployAuthorized: false,
          createdAt: Math.floor(Date.now() / 1000),
        };
      // ── H2 / ADR-T03 · Paridad 100 % de comandos IPC en modo navegador/pruebas ──
      case 'jev_decisions_list':
        return [];
      case 'context_manifests_list':
        return [];
      case 'set_app_icon':
      case 'editor_unsaved':
      case 'close_confirmed':
      case 'update_install':
      case 'browser_open':
      case 'browser_place':
      case 'browser_action':
      case 'browser_external':
      case 'browser_bookmark_remove':
      case 'browser_history_clear':
      case 'git_stage':
      case 'git_unstage':
      case 'git_commit_staged':
      case 'git_push_branch':
      case 'jev_credential_set':
      case 'jev_credential_delete':
      case 'task_link':
      case 'pr_update':
      case 'pr_set_draft':
      case 'pr_comment':
      case 'pr_reply_thread':
      case 'pr_request_reviewers':
      case 'pr_set_state':
      case 'pr_rerun_checks':
      case 'pr_merge':
      case 'pr_merge_number':
      case 'delivery_policy_save':
      case 'delivery_cancel_autofix':
      case 'health_resolve':
      case 'engineering_link_task':
        return null;
      case 'update_status':
      case 'update_check':
      case 'update_download':
        return { channel: 'stable', current: '0.1.0', available: null, downloaded: false, blockers: [] };
      case 'update_blockers':
      case 'browser_history':
      case 'browser_bookmarks':
      case 'git_branch_log':
      case 'coordinator_pending_approvals':
      case 'session_pending_permissions':
      case 'work_list_active':
      case 'writer_lease_list':
      case 'health_file':
        return [];
      case 'browser_status':
        return { url: '', title: '', loading: false, canBack: false, canForward: false, width: 0, height: 0, error: null };
      case 'browser_bookmark':
        return 1;
      case 'git_compare_branch':
        return { base: 'main', branch: 'main', ahead: 0, behind: 0, files: [] };
      case 'git_review_push_branch':
      case 'pr_review_create_for_branch':
      case 'pr_review_merge_number':
        return { token: 'mock-review-token', expiresAt: Math.floor(Date.now() / 1000) + 300, summary: 'Revisión simulada' };
      case 'session_create_subsession': {
        const parent = mockSessions.find((x) => x.id === a.parentId);
        const id = nextSession++;
        const sub = { ...(parent ?? {}), id, project: parent?.project ?? a.project ?? '/Users/demo/repositorios/calaix', engine: a.engine ?? 'claude', name: a.title ?? `hilo ${id}`, title: a.title ?? null, providerSession: `mock-sub-${id}`, parentSession: a.parentId, status: 'trabajando' };
        mockSessions.push(sub as (typeof mockSessions)[number]);
        return sub;
      }
      case 'session_acp_partial_projection':
        return { status: 'unavailable', scope: a.scope ?? { hostId: 'mock', project: '', sessionId: '' }, reason: 'mock' };
      case 'session_result':
        return null;
      case 'jev_test_connection':
        return { authenticated: false, model: null, durationMs: 12, error: 'Núcleo simulado: sin credencial de TypeSafe' };
      case 'jev_euro_rate':
        return 1.08;
      case 'flow_enqueue':
      case 'task_save':
        return 1;
      case 'larry_propose_selected':
        return { groups: [], message: 'Sin cambios pendientes' };
      case 'pr_create_for_branch':
        return { number: 999, url: 'https://github.com/ProyectoGT/filigranas-ide/pull/999', draft: false };
      case 'pr_check_log':
        return '';
      case 'delivery_auto_status':
        return { enabled: false, mode: 'manual', activeFixes: [] };
      case 'delivery_request_autofix':
      case 'delivery_cleanup_preview':
      case 'delivery_cleanup_execute':
      case 'quota_wait_schedule':
      case 'quota_wait_complete':
      case 'automation_reserve':
      case 'design_generate':
      case 'work_open_session':
      case 'work_create_isolated':
      case 'writer_lease_reconcile':
      case 'engineering_promote_inbox':
      case 'engineering_create_envelope':
      case 'engineering_update_envelope_status':
      case 'engineering_evaluate_autonomy':
      case 'engineering_analyze_impact':
      case 'engineering_context_pack':
      case 'engineering_upsert_test_case':
      case 'engineering_approve_evidence_equivalence':
        return { ok: true };
      default:
        console.warn('[mock] comando sin simular:', cmd, args);
        return null;
    }
  },
  { shouldMockEvents: true },
);

// Turno de ejemplo del coordinador: razonamiento, respuesta en streaming,
// un comando que pide permiso y un cambio de archivo.
async function demoTurn(text: string, session: number | null) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const ev = (method: string, params: object, requestId: unknown = null) =>
    emit('coordinator', { method, params: { threadId: session == null ? 'hilo-demo' : `hilo-demo-${session}`, turnId: 't1', ...params }, requestId });
  const n = Date.now();
  await ev('turn/started', { turn: { id: 't1' } });
  await ev('item/completed', { item: { id: `u${n}`, type: 'userMessage', content: [{ type: 'text', text }] } });
  await ev('item/started', { item: { id: `r${n}`, type: 'reasoning', summary: [], content: [] } });
  await ev('item/reasoning/summaryTextDelta', { itemId: `r${n}`, summaryIndex: 0, delta: 'Reviso la cola y la validación antes de tocar nada.' });
  await ev('item/started', { item: { id: `a${n}`, type: 'agentMessage', text: '' } });
  for (const word of 'Miro primero los tests de la cola para saber de dónde partimos.'.split(' ')) {
    await wait(40);
    await ev('item/agentMessage/delta', { itemId: `a${n}`, delta: word + ' ' });
  }
  const cmd = { id: `c${n}`, type: 'commandExecution', command: 'pnpm test -- queue', status: 'inProgress', aggregatedOutput: null, exitCode: null };
  await ev('item/started', { item: cmd });
  const decision = await new Promise<string>((resolve) => {
    pendingApprovals.set(`approval-${session}-${n}`, resolve);
    void ev('item/commandExecution/requestApproval', { itemId: cmd.id, command: cmd.command, reason: 'ejecutar los tests necesita red para instalar dependencias' }, `approval-${session}-${n}`);
  });
  pendingApprovals.delete(`approval-${session}-${n}`);
  if (decision === 'decline') {
    await ev('item/completed', { item: { ...cmd, status: 'declined' } });
  } else {
    await ev('item/commandExecution/outputDelta', { itemId: cmd.id, delta: '✓ queue.test.ts (3 tests)\n' });
    await ev('item/completed', { item: { ...cmd, status: 'completed', exitCode: 0, aggregatedOutput: '✓ queue.test.ts (3 tests)\n' } });
    await ev('item/completed', { item: { id: `f${n}`, type: 'fileChange', status: 'completed', changes: [{ path: `${ROOT}/bitacola/src/lib/autonomy.ts`, kind: { type: 'update', move_path: null }, diff: '' }] } });
  }
  await ev('item/completed', { item: { id: `z${n}`, type: 'agentMessage', text: decision === 'decline' ? 'Sin los tests no sigo. Dime si prefieres otra forma.' : 'Hecho. Los tests pasan:\n```\n✓ queue.test.ts (3 tests)\n```' } });
  await ev('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 48200, cachedInputTokens: 31000, outputTokens: 2400 } } });
  await ev('turn/completed', { turn: { id: 't1', error: null } });
}

let mockComposer = { enabled: true, suggestions: true, ai: true, jev: false, resume: true, provider: 'auto', model: null, dailyLimit: 30 };
let mockGlobalPaused = false;
let mockRemoteAddr: string | null = null;
let mockHalted = false;
let mockPausedBeforeHalt = false;
const mockQuotaPolicies = new Map<string, string>();
let mockInboxNextId = 1;
let mockInboxTaskId = 500;
let mockHandoffNextId = 10;
const mockCompactions: {
  id: number;
  project: string;
  scope: string;
  version: number;
  sourceSha256: string;
  originalChars: number;
  compactedChars: number;
  reductionPercent: number;
  criteriaPreserved: string;
  summaryText: string;
  createdAt: number;
}[] = [];
const mockCrossReviews: {
  id: number;
  project: string;
  headSha: string;
  reviewerEngine: string;
  reviewerModel: string | null;
  status: 'open' | 'approved' | 'changes_requested' | 'stale';
  summary: string;
  createdAt: number;
}[] = [];
const mockFlowQueue: {
  id: number;
  sessionId: number | null;
  taskId: number | null;
  project: string;
  provider: string;
  prompt: string;
  effort: string | null;
  outcome: 'queued' | 'paused';
  startedMs: number;
}[] = [
  {
    id: 701,
    sessionId: null,
    taskId: null,
    project: `${ROOT}/bitacola`,
    provider: 'codex',
    prompt: 'Revisar cobertura de la cola antes de abrir PR',
    effort: 'medium',
    outcome: 'queued',
    startedMs: Date.now() - 60_000,
  },
];
const mockInbox: {
  id: number;
  project: string | null;
  title: string;
  body: string;
  kind: InboxItem['kind'];
  status: 'open' | 'done' | 'archived';
  taskId: number | null;
  taskStatus: string | null;
  createdAt: number;
  updatedAt: number;
}[] = [];

const mockRegistroAuto = new Set<string>();
const mockRegistroSuelto = new Set<string>();
const mockRegistroEdit = new Map<string, Partial<RegistroEntrada>>();
const mockRegistroIssues = new Map<string, RegistroIssue>();
function mockRegistro(project: string): RegistroEntrada[] {
  const notas = mockInbox.filter((it) => it.project === project).map((it): RegistroEntrada => ({
    id: `nota:${it.id}`, itemId: it.id, taskId: it.taskId, title: it.title, body: it.body, criteria: '', priority: 'normal',
    tipo: it.kind === 'todo' || (it.kind === 'idea' && it.taskId != null) ? 'tarea' : it.kind === 'note' ? 'nota' : it.kind,
    status: it.status, phase: it.taskStatus, issue: mockRegistroIssues.get(`nota:${it.id}`) ?? null, updatedAt: it.updatedAt,
  }));
  const tareas = rel(project) === 'kaza' ? [] : mockTasks().map((t): RegistroEntrada => ({
    id: `tarea:${t.id}`, itemId: null, taskId: t.id, tipo: 'tarea', title: t.title, body: t.goal, criteria: t.criteria, priority: t.priority,
    status: t.phase === 'done' ? 'done' : t.phase === 'cancelled' ? 'archived' : 'open', phase: t.phase,
    issue: mockRegistroIssues.get(`tarea:${t.id}`) ?? null, updatedAt: Math.floor(t.updatedAt / 1000),
  }));
  return [...notas, ...tareas].map((e) => ({ ...e, ...mockRegistroEdit.get(e.id) })).sort((x, y) => y.updatedAt - x.updatedAt);
}

const mockStashes: { name: string; subject: string }[] = [{ name: 'stash@{0}', subject: 'On main: prueba de la cola' }];

// Respuesta de ejemplo de una sesión de Claude Code, con los mensajes que
// emite `claude -p --output-format stream-json`.
async function demoSession(id: number) {
  const session = mockSessions.find((s) => s.id === id);
  if (session) session.status = 'trabajando';
  const ev = (msg: object) => emit('session', { id, msg });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await ev({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' });
  for (const word of 'Voy a añadir el caso de política deshabilitada.'.split(' ')) {
    await wait(40);
    await ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: word + ' ' } } });
  }
  const n = `${id}-${Date.now()}`;
  const path = `${ROOT}/bitacola/src/lib/autonomy.ts`;
  await ev({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'text', text: 'Voy a añadir el caso de política deshabilitada.' }, { type: 'tool_use', id: `t${n}`, name: 'Edit', input: { file_path: path } }] } });
  const decision = await new Promise<string>((resolve) => {
    if (session) session.status = 'esperando';
    sessionAnswers.set(`r${n}`, resolve);
    void ev({ type: 'control_request', request_id: `r${n}`, request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: path }, tool_use_id: `t${n}` } });
  });
  sessionAnswers.delete(`r${n}`);
  const ok = decision !== 'decline';
  if (session) session.status = 'trabajando';
  await ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${n}`, is_error: !ok, content: ok ? 'ok' : 'rechazado' }] } });
  await ev({ type: 'assistant', message: { id: `m${n}b`, content: [{ type: 'text', text: ok ? 'Hecho: la validación rechaza clientes sin política.' : 'Entendido, no toco el archivo.' }] } });
  await ev({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: {
    five_hour: { utilization: 0.31, resetsAt: Date.now() / 1000 + 9000 },
    seven_day: { utilization: 0.58, resetsAt: Date.now() / 1000 + 450000 },
  } } });
  if (session) session.status = 'terminada';
  await ev({ type: 'result', subtype: 'success', is_error: false, result: '', modelUsage: { 'claude-opus-5-5': { inputTokens: 1200, cacheCreationInputTokens: 9000, cacheReadInputTokens: 64000, outputTokens: 3100 } } });
}

// Atajo de depuración: simular que aparece un repositorio nuevo.
(window as any).__filigranasNuevoRepo = (name: string) => {
  files[`${name}/README.md`] = `# ${name}\n`;
  void emit('workspace-changed');
};

console.info('[filigranas] núcleo simulado activo');

// Tareas de ejemplo solo para el modo navegador (desarrollo y pruebas visuales).
function mockTasks() {
  const now = Date.now();
  const base = { planId: null, prompt: null, agent: null, role: null, parentId: null, goal: '', criteria: '', risk: 'medio', verification: 'pruebas', tests: null, waitingFor: [] as number[], sessions: [] as unknown[] };
  const t = (id: number, title: string, status: string, priority: string, dependencies: number[], extra: Record<string, unknown> = {}) =>
    ({ ...base, phase: status === 'waiting_approval' ? 'pending' : status === 'backlog' || status === 'ready' ? 'pending' : status === 'review' ? 'verifying' : status, id, title, status, priority, dependencies, createdAt: now - id * 3600e3, updatedAt: now - id * 600e3, ...extra });
  return [
    t(1, 'Esquema de la cola de reintentos', 'done', 'high', [], { goal: 'Tabla y migración de la cola.' }),
    t(2, 'Worker de reintentos con backoff', 'running', 'high', [1], { goal: 'Reintentar envíos con espera exponencial.', criteria: 'Reintenta 5 veces y registra el fallo.', sessions: [{ id: 1, name: 'sesión 1', engine: 'codex', branch: 'ide/reintentos', worktree: null, baseCommit: null, closed: false, github: null }] }),
    t(3, 'Pruebas de la cola', 'waiting_approval', 'normal', [2], { waitingFor: [2] }),
    t(4, 'Panel de estado de envíos', 'ready', 'normal', [1]),
    t(5, 'Migrar alertas al nuevo canal', 'blocked', 'low', [2, 4], { waitingFor: [2, 4] }),
    t(6, 'Documentar la API de reintentos', 'backlog', 'low', [2]),
    t(7, 'Revisión de seguridad del worker', 'review', 'high', [2]),
  ];
}
function mockHealth(): HealthRun[] {
  const observed = Math.floor(Date.now() / 1000);
  return [
    {
      id: 101, task: null, tool: 'git', version: '2.50', source: 'diff --check · árbol de trabajo',
      revision: '84ab176', digest: null, outcome: 'findings', observed,
      findings: [
        { fingerprint: 'example-whitespace', path: 'src/lib/autonomy.ts', line: 11, rule: 'Espacios al final de línea', title: null, severity: 'error', previous: false, status: 'open', resolution: '' },
        { fingerprint: 'example-queue', path: 'src/lib/queue.ts', line: 3, rule: 'Cobertura de la cola', title: null, severity: 'warning', previous: false, status: 'open', resolution: '' },
      ],
    },
    {
      id: 100, task: null, tool: 'pnpm', version: '11.13.1', source: 'pnpm run test',
      revision: '84ab176', digest: null, outcome: 'passed', observed: observed - 120, findings: [],
    },
  ];
}

function mockRuns(task: number): Record<string, unknown>[] {
  if (task === 1 || task === 7) return [{ ...mockRuns(2)[0]!, id: task * 10, outcome: 'completed', attempt: 1, durationMs: 412e3, startedMs: Date.now() - 4e6, result: task === 1 ? 'Tabla cola_reintentos creada con su migración reversible y sus índices.' : 'Sin hallazgos altos. Una nota: limitar el número de reintentos por cliente.' }];
  if (task !== 2) return [];
  return [{ error: null, waitingPermissions: 0, attempt: null, prompt: null, result: null, dispatchedMs: null, id: 11, sessionId: 1, provider: 'codex', model: 'gpt-6-sol', startedMs: Date.now() - 900e3, durationMs: null, outcome: 'running', retry: false, inputTokens: 18200, cachedInputTokens: 9000, outputTokens: 2100, costEstimateUsd: null, quotaShort: null, quotaLong: null, contextTokens: 41000, memory: [],
    routing: { source: 'jev', reason: 'Cambio acotado con pruebas existentes', effort: 'medio', recommendedEffort: 'medio', confidence: 0.82, model: 'gpt-6-sol', inputTokens: null, outputTokens: null, costEstimateUsd: null, durationMs: null, complexity: 'media', review: null, context: null } }];
}

const mockSkillCatalog = [
  { name: 'implement', description: 'Implementa un encargo con pruebas.', roles: ['senior', 'junior'] },
  { name: 'design-loop', description: 'Bucle de diseño con capturas.', roles: ['designer', 'graphic'] },
  { name: 'debug', description: 'Diagnóstico de problemas.', roles: ['senior', 'junior', 'verifier'] },
  { name: 'research', description: 'Investigación y fuentes.', roles: ['researcher'] },
  { name: 'code-review', description: 'Revisión de código.', roles: ['auditor', 'auditor2', 'security'] },
  { name: 'github-flow', description: 'Flujo de trabajo en GitHub.', roles: [] as string[] },
  { name: 'xcode', description: 'Guías de Apple para Swift, SwiftUI y Xcode.', roles: ['senior', 'junior', 'verifier', 'designer'] },
];
const mockSkillRoles = ['pm', 'researcher', 'architect', 'designer', 'graphic', 'senior', 'junior', 'security', 'auditor', 'auditor2', 'verifier', 'data', 'documenter'];
// Extensiones del catálogo real en memoria: en el navegador no se descarga nada.
type MockExt = (typeof extensionCatalog.extensions)[number];
const mockExtState = new Map<string, { enabled: boolean; approved: string[] }>();
const mockExtPolicies = new Map<string, string>();
const mockExtLog: { at: number; ext: string; action: string; detail: string | null }[] = [];
const mockRequests = new Map<number, Map<string, string>>();
const sensitive = (x: MockExt) => x.permissions.filter((p) => p !== 'context');
function mockExtension(x: MockExt) {
  const st = mockExtState.get(x.id);
  return { ...x, installed: !!st, enabled: st?.enabled ?? false, approved: st?.approved ?? [], pendingApproval: st ? sensitive(x).filter((p) => !st.approved.includes(p)) : [], updateAvailable: null, canRollback: false, error: null, inCatalog: true };
}
function mockPolicy(x: MockExt, role: string, project: string | null): [string, string] {
  for (const [scope, label] of [[project, 'proyecto'], ['', 'global']] as const) {
    if (scope == null) continue;
    const own = mockExtPolicies.get(JSON.stringify([scope, role, x.id]));
    if (own) return [own, label];
  }
  return [x.roles.includes(role) ? x.defaultPolicy : 'manual', 'manifiesto'];
}
const mockSkillAssignments = new Map<string, boolean>();

const mockDesign = {
  references: [] as { id: number; screen: number; name: string; mime: string; data: string }[],
  next: 10,
  screens: [{ id: 1, project: '/Users/demo/repositorios/calaix', name: 'Inicio de sesión', url: 'http://localhost:5173/login', constraints: '[bloqueo 0,0,100,12] Cabecera y logotipo\nTipografía SF Pro en toda la pantalla', revision: 3, approved: 2 as number | null }] as any[],
  shots: [
    { id: 2, screen: 1, width: 1280, height: 800, source: 'captura', url: 'http://localhost:5173/login', note: 'referencia', status: 'approved', observed: Date.now() - 86400e3 },
    { id: 3, screen: 1, width: 1280, height: 800, source: 'captura', url: 'http://localhost:5173/login', note: 'botón principal más grande', status: 'candidate', observed: Date.now() - 3600e3 },
  ] as any[],
};
function mockPng(seed: number) {
  const c = document.createElement('canvas');
  c.width = 1280; c.height = 800;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f5f7'; g.fillRect(0, 0, 1280, 800);
  g.fillStyle = '#1d2330'; g.fillRect(0, 0, 1280, 96);
  g.fillStyle = '#fff'; g.font = '600 30px sans-serif'; g.fillText('calaix', 48, 60);
  g.fillStyle = '#fff'; g.fillRect(440, 200, 400, 380);
  g.strokeStyle = '#d6d9df'; g.strokeRect(440, 200, 400, 380);
  g.fillStyle = '#222'; g.font = '600 26px sans-serif'; g.fillText('Inicia sesión', 480, 260);
  g.fillStyle = '#eceef2'; g.fillRect(480, 300, 320, 44); g.fillRect(480, 360, 320, 44);
  g.fillStyle = seed % 2 ? '#2b5fd9' : '#3a3f4b';
  const h = seed % 2 ? 60 : 44; g.fillRect(480, 440, 320, h);
  return c.toDataURL('image/png').split(',')[1];
}

type MockEngState = {
  workspace: {
    project: string;
    workspaceKey: string;
    mode: string;
    riskProfile: string;
    riskReason: string;
    updatedBy: string;
    updatedAt: number;
    persisted: boolean;
  };
  activeRevisionId: number | null;
  revisions: any[];
  requirements: any[];
  decisions: any[];
  policy: {
    project: string;
    workspaceKey: string;
    allowOrdinaryChanges: boolean;
    allowTests: boolean;
    requireApprovalForCritical: boolean;
    requireApprovalForScope: boolean;
    requireApprovalForDelivery: boolean;
    maxBudgetCents: number | null;
    paused: boolean;
    revokedAt: number | null;
  };
};

const mockEngineeringStore = new Map<string, MockEngState>();

function getMockEngineering(project: string, workspaceKey: string): MockEngState {
  const k = `${project}::${workspaceKey}`;
  let st = mockEngineeringStore.get(k);
  if (!st) {
    st = {
      workspace: {
        project,
        workspaceKey,
        mode: 'direct',
        riskProfile: 'light',
        riskReason: '',
        updatedBy: 'system',
        updatedAt: 0,
        persisted: false,
      },
      activeRevisionId: null,
      revisions: [],
      requirements: [],
      decisions: [],
      policy: {
        project,
        workspaceKey,
        allowOrdinaryChanges: true,
        allowTests: true,
        requireApprovalForCritical: true,
        requireApprovalForScope: true,
        requireApprovalForDelivery: true,
        maxBudgetCents: null,
        paused: false,
        revokedAt: null,
      },
    };
    mockEngineeringStore.set(k, st);
  }
  return st;
}

function buildMockEngineeringSnapshot(st: MockEngState) {
  const activeRevision = st.revisions.find((r) => r.id === st.activeRevisionId) ?? null;
  const targetRevId = activeRevision?.id ?? st.revisions[0]?.id ?? null;
  const reqs = targetRevId ? st.requirements.filter((r) => r.revisionId === targetRevId) : [];
  const totalCriteria = reqs.reduce((acc, r) => acc + r.criteria.length, 0);
  const requiredCriteria = reqs.reduce((acc, r) => acc + r.criteria.filter((c: any) => c.required).length, 0);
  return {
    workspace: { ...st.workspace },
    contract: st.revisions.length ? { id: 1, project: st.workspace.project, title: 'Contrato simulado', activeRevisionId: st.activeRevisionId, createdAt: 0, updatedAt: 0 } : null,
    activeRevision,
    revisions: [...st.revisions],
    requirements: reqs,
    decisions: [...st.decisions],
    counters: {
      totalRevisions: st.revisions.length,
      hasApprovedBaseline: activeRevision !== null,
      totalRequirements: reqs.length,
      approvedRequirements: reqs.filter((r) => r.definitionStatus === 'approved').length,
      totalCriteria,
      requiredCriteria,
      acceptedDecisions: st.decisions.filter((d) => d.status === 'accepted').length,
      proposedDecisions: st.decisions.filter((d) => d.status === 'proposed').length,
    },
  };
}
