// Contrato de datos de Filigranas Next. La presentación sólo conoce estos tipos.

export type ThemeId = 'claro' | 'noche';
/** Tarjetas de Ajustes, paleta y ciclo de la barra lateral: un tema claro y uno oscuro. */
export const THEMES: readonly (readonly [ThemeId, string, string])[] = [
  ['claro', 'Claro', 'Papel'],
  ['noche', 'Oscuro', 'Grafito'],
];
export const themeLabel = (t: ThemeId) => THEMES.find(([id]) => id === t)![1];
/** Ciclo de la barra lateral: Claro → Oscuro → Claro. */
export const nextTheme = (t: ThemeId) => THEMES[(THEMES.findIndex(([id]) => id === t) + 1) % THEMES.length][0];
/** Valor guardado (actual o heredado) a tema de Next; lo desconocido cae en `fallback` sin tocar lo guardado. */
export function toThemeId(raw: unknown, fallback: ThemeId = 'claro'): ThemeId {
  switch (raw) {
    case 'claro': case 'light': return 'claro';
    // Negro intenso se retiró: quien lo tenía guardado pasa al único tema oscuro.
    case 'noche': case 'dark': case 'negro': case 'amoled': case 'codex': return 'noche';
    default: return fallback;
  }
}
export type ToolId = 'flow' | 'brain' | 'entrega' | 'studio' | 'browser' | 'contenedores' | 'terminal' | 'archivos' | 'observar' | 'ajustes';
export type Busy = 'idle' | 'running' | 'waiting' | 'error' | 'done';

export interface Project { id: string; name: string; path: string; branch: string; seed: number; hue: number; status: string; next: string; progress: number; }
export interface Session { id: string; projectId: string; title: string; agent: string; state: Busy; updatedAt: number; parentId?: string; unread?: number; model?: string; context?: string[]; group?: 'atencion' | 'trabajando' | 'reposo' | 'archivo'; pending?: string | null; archived?: string | null; paused?: boolean; /** Sólo modo real: rama, base y worktree propios de la sesión. */ branch?: string | null; base?: string | null; worktree?: string | null }

export type Part = { kind: 'text'; text: string } | { kind: 'file'; name: string; type: 'image' | 'doc' | 'code'; size: string; preview?: string; /** Sólo modo real: adjunto leído y validado por el núcleo. */ ready?: import('../composerAttachments').ArchivoAdjunto };

export interface ToolCall { id: string; kind: 'read' | 'edit' | 'run' | 'search' | 'browse'; label: string; detail?: string; status: 'ok' | 'running' | 'failed'; diff?: { add: number; del: number } }
export interface Permission { id: string; action: string; target: string; risk: 'low' | 'medium' | 'high'; status: 'pending' | 'allowed' | 'denied' }

export interface Message {
  id: string; sessionId: string; role: 'user' | 'agent'; author: string; at: number;
  text: string; reasoning?: string; parts?: Part[]; tools?: ToolCall[]; permission?: Permission;
  error?: { title: string; detail: string }; milestone?: string; brainRef?: string;
  thread?: { id: string; title: string; agent: string };
}

export interface Agent { id: string; name: string; role: string; state: Busy; task?: string; projectId?: string; progress?: number; model: string }

export type NoteKind = 'decision' | 'requirement' | 'constraint' | 'learning' | 'doc' | 'idea' | 'reference';
export type NoteStatus = 'verified' | 'approved' | 'hypothesis' | 'proposal';
export interface Note {
  id: string; projectId: string; title: string; kind: NoteKind; status: NoteStatus;
  tags: string[]; at: number; body: string; links: string[];
  source?: { sessionId: string; messageId: string; author: string };
}
export interface CanvasCard { id: string; noteId?: string; x: number; y: number; w: number; text?: string; title?: string; tone?: 'text' | 'image' | 'reference' | 'question'; proposed?: boolean; at?: number; kind?: string }
export interface CanvasEdge { from: string; to: string; label?: string; proposed?: boolean }
export interface CanvasGroup { id: string; label: string; x: number; y: number; w: number; h: number }
export interface Task { id: string; title: string; lane: string; start: number; end?: number; state: 'done' | 'running' | 'waiting' | 'blocked' | 'error' | 'idle'; deps: string[]; sessionId?: string; model: string; evidence: { label: string; state: 'ok' | 'bad' | 'idle'; detail: string; /** Palabra del estado; por defecto, la genérica. */ mark?: string }[]; instructions: string; tools: string[]; result?: string; phase?: string; criteria?: string; acceptBlock?: string; retryBlock?: string; /** Última modificación en el núcleo (ms). */ updated?: number }

export type NodeKind = 'trigger' | 'agent' | 'tool' | 'condition' | 'parallel' | 'human' | 'loop' | 'validate' | 'output';
export interface FlowNode { id: string; kind: NodeKind; label: string; x: number; y: number; agent?: string; model?: string; instructions?: string; tools?: string[]; context?: string[]; criteria?: string[] }
export interface FlowEdge { from: string; to: string; label?: string; kind?: 'yes' | 'no' | 'loop' }
export interface Flow { id: string; projectId: string; name: string; version: string; nodes: FlowNode[]; edges: FlowEdge[] }
export interface RunStep { node: string; state: Busy | 'blocked' | 'skipped'; startedAt?: number; ms?: number; output?: string }
export interface Run { id: string; flowId: string; n: number; state: Busy; startedAt: number; steps: RunStep[] }

export interface Toast { id: string; at: number; tone: 'info' | 'ok' | 'warn' | 'bad'; title: string; detail?: string; action?: { label: string; run: () => void } }
