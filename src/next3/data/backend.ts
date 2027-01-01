// Adaptador de backend. DemoBackend fuera de Tauri; TauriBackend dentro.
// Los nombres de comando de TauriBackend son provisionales: se alinearán con src/ipc.ts.
import * as demo from './demo';
import type { BranchInventory, GitStatus } from '../../ipc';
import type { Message, Part, ThemeId } from '../types';

/** Estado que Larry debe revisar: el worktree de la sesión si existe, si no el checkout del proyecto. */
export type LarryStatus = { project: string; checkout: string; source: 'tarea' | 'proyecto'; sessionId: number | null; tasks: { id: number; title: string }[]; status: GitStatus };
export type LarryDiff = { ok: true; old: string; new: string } | { ok: false; error: string };

/** Resultado de crear un hilo: el id nuevo o el motivo del fallo. */
export type ThreadResult = { ok: true; id: string } | { ok: false; error: string };

export type World = {
  projects: typeof demo.projects; sessions: typeof demo.sessions; agents: typeof demo.agents;
  notes: typeof demo.notes; canvas: Record<string, { groups: import('../types').CanvasGroup[]; edges: import('../types').CanvasEdge[]; cards: import('../types').CanvasCard[]; omitted?: string[] }>; tasks: typeof demo.tasks; flows: typeof demo.flows; runs: typeof demo.runs;
  commits: typeof demo.commits; changes: typeof demo.changes; prs: typeof demo.prs; releases: typeof demo.releases;
  artifacts: typeof demo.artifacts; containers: import('./contenedores').FilaContenedor[]; logs: string[]; qa: typeof demo.qaSteps;
  diff: string; away: typeof demo.away;
  /** Sólo con el backend real. */
  git?: { branch: string; head: string; upstream: string; ahead: number; behind: number; staged?: number; unstaged?: number; conflicts?: number };
  /** Inventario de ramas, worktrees y agentes del proyecto activo. */
  branchInventory?: BranchInventory | null;
  review?: { verdict: string; detail: string; ok: boolean };
  files?: { name: string; path: string; dir: boolean }[];
  openFile?: { path: string; content: string } | null;
  /** Sólo con el backend real: propietario y estado de las lecturas del proyecto (FE-04/FE-13). */
  sync?: { project: string; core: 'cargando' | 'ok' | 'error'; docker: 'cargando' | 'ok' | 'error'; pulls: 'cargando' | 'ok' | 'error'; dockerStatus: string | null; dockerMessage: string | null; pullsMessage?: string | null; branches?: 'cargando' | 'ok' | 'error'; branchesMessage?: string | null;
    /** Lectura de la disposición guardada del lienzo de Brain, con el motivo si falló. */
    lienzo?: 'cargando' | 'ok' | 'error'; lienzoMessage?: string | null;
    /** Lectura de inferencias pendientes de Brain para el proyecto activo (`parcial` si alcanzó `LIMIT 61`). */
    inferences?: 'cargando' | 'ok' | 'parcial' | 'error' };
};

export type LiveEvent =
  | { type: 'stream'; message: Message; done: boolean }
  | { type: 'agent'; id: string; progress: number }
  | { type: 'log'; line: string }
  | { type: 'tick' }
  | { type: 'world'; world: World; active: string }
  | { type: 'messages'; sessionId: string; messages: Message[]; streaming: boolean }
  | { type: 'thread'; id: string; text: string }
  /** Un recuerdo se archivó o una propuesta se decidió, quizá con otro proyecto ya abierto. */
  | { type: 'desenlace'; projectId: string; noteId: string; desenlace: 'rechazada' | 'archivada' }
  /** `entrada`: ID del recuerdo que creó el núcleo al aceptar esa propuesta. */
  | { type: 'desenlace'; projectId: string; noteId: string; desenlace: 'aceptada'; entrada: number }
  /** Aristas huérfanas invisibles rechazadas por el núcleo y ya retiradas del documento guardado. */
  | { type: 'aristasHuerfanas'; projectId: string; pares: string[] }
  | { type: 'notice'; tone: 'info' | 'ok' | 'warn' | 'bad'; title: string; detail?: string; action?: { label: string; run: () => void } };

/** Publicación de una rama ya revisada: exige el código que muestra `message`. */
export type RevisionPush = { message: string; code: string; confirmar(typed: string): Promise<string>; cancelar(): Promise<void> };

export interface FiligranasBackend {
  world(): Promise<World>;
  messages(sessionId: string): Promise<Message[]>;
  send(sessionId: string, parts: Part[], agent?: string): Promise<void>;
  respondPermission(messageId: string, allow: boolean, scope?: 'once' | 'session'): Promise<void>;
  subscribe(fn: (e: LiveEvent) => void): () => void;
  /** Sólo el backend real: el núcleo es la fuente de verdad de proyecto, sesión e hilos. */
  activeProject?(): string;
  activeSession?(): string | null;
  /** Focus de Next: el núcleo retiene los avisos no urgentes y los resume al salir. */
  setFocus?(on: boolean): void;
  theme?(): ThemeId;
  selectProject?(id: string): Promise<void>;
  openSession?(id: string): Promise<void>;
  renameSession?(id: string, title: string): Promise<void>;
  createSession?(projectId: string, title: string, task?: number): Promise<string | null>;
  createThread?(parentId: string, agent: string, title: string): Promise<ThreadResult>;
  createProject?(name: string): Promise<void>;
  setTheme?(t: ThemeId): void;
  openDiff?(path: string): Promise<void>;
  saveNote?(title: string, body: string, kind?: string): Promise<boolean>;
  /** Comprueba si el recuerdo figura en los resultados actuales de búsqueda del proyecto. */
  estaEnBusqueda?(projectId: string, noteId: string): boolean;
  /** Carga un recuerdo concreto del proyecto por su id numérico (p. ej. si quedó fuera del límite de búsqueda). */
  loadNote?(projectId: string, noteId: string): Promise<import('../types').Note>;
  /** Carga por lote los recuerdos omitidos que faltan en memoria; propaga errores reales. */
  loadOmittedNotes?(projectId: string, noteIds: readonly string[]): Promise<import('../types').Note[]>;
  decideProposal?(noteId: string, approve: boolean, share?: boolean): Promise<boolean>;
  archiveNote?(noteId: string): Promise<void>;
  referenceNote?(noteId: string): void;
  openFile?(path: string): Promise<void>;
  /** Acepta (task_save → done) o reintenta (flow_enqueue) una tarea; informa del resultado real. */
  acceptTask?(id: string): Promise<void>;
  retryTask?(id: string): Promise<void>;
  /** Intentos de una tarea con su desenlace, texto final y error. */
  taskRuns?(id: string): Promise<import('../../ipc').TaskRun[]>;
  larryPropose?(): Promise<void>;
  larryApply?(): Promise<void>;
  /** Revisión previa a publicar los commits de la rama; `confirmar` publica justo lo revisado. */
  larryPublicar?(): Promise<RevisionPush>;
  /** Vuelve a leer el estado de Git/GitHub del proyecto activo (ramas, PR, checks). */
  larryRefresh?(): Promise<void>;
  /** Cambios pendientes del checkout que Larry debe revisar, con índice y árbol separados. */
  larryStatus?(): Promise<LarryStatus>;
  /** Sólo archivos seleccionados del checkout que se revisó. */
  larrySetStaged?(source: LarryStatus, selected: string[], action: import('./larryRevision').AccionIndice): Promise<void>;
  larryOpenFile?(path: string, sessionId: number | null): Promise<boolean>;
  /** Diff exacto del índice o del árbol de trabajo; `sessionId` lo lee del worktree de esa sesión. */
  larryDiff?(path: string, mode: 'staged' | 'unstaged', orig: string | null, sessionId: number | null): Promise<LarryDiff>;
  /** Abre un worktree registrado; `editor` decide editor o gestor de archivos. */
  openWorktree?(path: string, editor: boolean): Promise<void>;
  /** Recorrido de publicación de PR (revisión → confirmación → publicación) con los contratos `pr` de ipc.ts. */
  publicacion?(onChange: (s: import('./entrega').EstadoPublicacion) => void): import('./entrega').Publicacion;
  containerAction?(id: string, action: string): Promise<void>;
  /** Lectura ligera de estados y consumo, para refrescar mientras la pantalla está a la vista. */
  containersLive?(): Promise<import('./contenedores').LecturaContenedores | null>;
  containerLogs?(id: string): Promise<string>;
  /** `code` es el código de salida del comando dentro del contenedor. */
  containerExec?(id: string, command: string): Promise<{ code: number | null; output: string }>;
  containerLink?(id: string, name: string, link: boolean): Promise<void>;
  createSandbox?(): Promise<void>;
  /** Relaciones leídas junto a la disposición guardada; undefined si aún no se ha leído y no se puede escribir. */
  canvasLeido?(projectId: string): import('./pure').Relaciones | undefined;
  /** Vuelve a leer la disposición guardada si no se pudo leer. */
  releerLienzo?(): Promise<void>;
  /** Guarda la disposición del lienzo y sincroniza las relaciones entre notas con Brain. False si algo quedó sin aplicar. */
  saveCanvas?(projectId: string, canvas: World['canvas'][string], relaciones: import('./pure').Relaciones): Promise<boolean>;
  /** Avisos que esperan a una persona fuera de las conversaciones (aprobaciones H4). */
  externalAttention?(): { id: string; title: string; detail: string; projectId?: string; sessionId?: string; open?: () => void }[];
}

export class DemoBackend implements FiligranasBackend {
  private subs = new Set<(e: LiveEvent) => void>();
  private emit = (e: LiveEvent) => this.subs.forEach(f => f(e));
  constructor() {
    // Actividad simultánea simulada: agentes que avanzan, registros y avisos.
    let k = 0;
    setInterval(() => {
      k++;
      this.emit({ type: 'agent', id: 'planificador', progress: (0.55 + k * 0.012) % 1 });
      this.emit({ type: 'tick' });
      this.emit({ type: 'agent', id: 'documentador', progress: Math.min(0.34 + k * 0.01, 0.99) });
      if (k % 3 === 0) this.emit({ type: 'log', line: `[${new Date().toLocaleTimeString('es')}] hmr  src/ui/ajustes/Permisos.tsx actualizado` });
      if (k === 6) this.emit({ type: 'notice', tone: 'ok', title: 'El Documentador terminó un lote', detail: 'Bitacola · 120 notas inventariadas' });
      if (k === 14) this.emit({ type: 'notice', tone: 'info', title: 'El Planificador propone una relación en Brain', detail: 'Worktree por sesión → cargo deny' });
      if (k === 9) this.emit({ type: 'thread', id: 'h4a', text: 'Imagen construida. Desplegando en Coolify…' });
    }, 2500);
  }
  async world(): Promise<World> {
    return structuredClone({ projects: demo.projects, sessions: demo.sessions, agents: demo.agents, notes: demo.notes, canvas: demo.canvas, tasks: demo.tasks,
      flows: demo.flows, runs: demo.runs, commits: demo.commits, changes: demo.changes, prs: demo.prs, releases: demo.releases,
      artifacts: demo.artifacts, containers: demo.containers, logs: demo.logs, qa: demo.qaSteps, diff: demo.diff, away: demo.away });
  }
  async messages(id: string) { return demo.messagesFor(id); }
  async send(sessionId: string, parts: Part[], agent = 'Orquestador') {
    const files = parts.filter(p => p.kind === 'file').length;
    const words = (files
      ? `Recibido, con ${files} adjunto${files > 1 ? 's' : ''} en el orden en que los pusiste. Los reviso junto al contexto de Brain y te propongo un plan antes de tocar nada.`
      : 'Entendido. Lo reviso con el contexto de la sesión y vuelvo con una propuesta concreta antes de tocar nada.').split(' ');
    const m: Message = { id: crypto.randomUUID(), sessionId, role: 'agent', author: agent, at: Date.now(), text: '' };
    let i = 0;
    const tick = () => {
      m.text = words.slice(0, ++i).join(' ');
      this.emit({ type: 'stream', message: { ...m }, done: i >= words.length });
      if (i < words.length) setTimeout(tick, 40);
    };
    setTimeout(tick, 420);
  }
  async respondPermission() {}
  subscribe(fn: (e: LiveEvent) => void) { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
}

