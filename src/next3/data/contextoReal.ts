// Presentación veraz del panel Context en Workspace (RF-03/26, UX-43, CA-04/12).
// En modo real (y siempre fuera de desarrollo) solo proyecta datos canónicos verificables:
// tareas/criterios vinculados a la sesión activa y w.review como última decisión registrada
// del proyecto. Sin respaldo o con snapshot ajeno/cargando/error muestra estado explícito.
import type { World } from './backend';
import type { Agent, Session, Task } from '../types';
import { faseTarea } from './veracidad.ts';

export type ContextoEstado = 'demo' | 'registrada' | 'atencion' | 'sin_datos' | 'cargando' | 'error' | 'no_verificable';

export interface ContextoTareaItem {
  id: string;
  title: string;
  done: boolean;
  statusLabel: string;
  criteria: string | null;
}

export type ContextoPmVista =
  | { mode: 'tasks'; demo: boolean; items: ContextoTareaItem[] }
  | { mode: 'status'; estado: ContextoEstado; titulo: string; detalle: string };

export interface ContextoJevVista {
  ok: boolean;
  demo: boolean;
  estado: ContextoEstado;
  titulo: string;
  detalle: string;
}

export interface ContextoVista {
  demo: boolean;
  session: Session | undefined;
  pm: ContextoPmVista;
  jev: ContextoJevVista;
  agents: Agent[];
  agentsEmpty: string;
}

export interface ContextoInput {
  real: boolean;
  dev: boolean;
  projectId: string;
  session: Session | undefined;
  tasks: Task[] | undefined;
  review: World['review'];
  sync: World['sync'];
  agents: Agent[] | undefined;
}

const DEMO_CHECKS: ContextoTareaItem[] = [
  { id: 'demo-1', title: 'Definir esquema de permisos', done: true, statusLabel: 'Demo', criteria: null },
  { id: 'demo-2', title: 'Persistir en SQLite', done: true, statusLabel: 'Demo', criteria: null },
  { id: 'demo-3', title: 'Pruebas con dos proyectos', done: true, statusLabel: 'Demo', criteria: null },
  { id: 'demo-4', title: 'Migración en base local', done: false, statusLabel: 'Demo', criteria: null },
];

const ESTADOS_TAREA: Record<Task['state'], string> = {
  done: 'Terminada',
  running: 'En ejecución',
  waiting: 'En espera',
  blocked: 'Bloqueada',
  error: 'Error',
  idle: 'Pendiente',
};

function etiquetaTarea(t: Task): string {
  if (t.phase && t.phase.trim()) return faseTarea(t.phase.trim());
  return ESTADOS_TAREA[t.state] ?? t.state;
}

type SnapshotCheck =
  | { ok: true }
  | { ok: false; estado: ContextoEstado; titulo: string; detalle: string };

function verificarSnapshot(projectId: string, sync: World['sync']): SnapshotCheck {
  if (!projectId) {
    return { ok: false, estado: 'sin_datos', titulo: 'Sin proyecto activo', detalle: 'No hay un proyecto seleccionado para consultar este contexto.' };
  }
  if (!sync || !sync.project) {
    return { ok: false, estado: 'no_verificable', titulo: 'No verificable', detalle: 'Falta el dato de propiedad del snapshot del proyecto.' };
  }
  if (sync.project !== projectId) {
    return { ok: false, estado: 'no_verificable', titulo: 'No verificable', detalle: 'El snapshot cargado pertenece a otro proyecto.' };
  }
  if (sync.core === 'cargando') {
    return { ok: false, estado: 'cargando', titulo: 'Cargando', detalle: 'Cargando datos del proyecto…' };
  }
  if (sync.core === 'error') {
    return { ok: false, estado: 'error', titulo: 'No disponible', detalle: 'Error al cargar el contexto del proyecto.' };
  }
  return { ok: true };
}

export function buildContextoDemoVista(input: Pick<ContextoInput, 'projectId' | 'session' | 'agents'>): ContextoVista {
  const agents = (input.agents ?? []).filter(g => g.projectId === input.projectId || g.id === 'jev' || g.id === 'orquestador');
  return {
    demo: true,
    session: input.session,
    pm: { mode: 'tasks', demo: true, items: DEMO_CHECKS },
    jev: { ok: true, demo: true, estado: 'demo', titulo: 'APTO', detalle: 'Modo demo · 1 nota baja · índice en permission_grants' },
    agents,
    agentsEmpty: 'Sin agentes en modo demo.',
  };
}

export function buildContextoRealVista(input: Omit<ContextoInput, 'real' | 'dev'>): ContextoVista {
  const snap = verificarSnapshot(input.projectId, input.sync);
  const session = input.session && input.session.projectId === input.projectId ? input.session : undefined;

  if (!snap.ok) {
    return {
      demo: false,
      session,
      pm: { mode: 'status', estado: snap.estado, titulo: snap.titulo, detalle: snap.detalle },
      jev: { ok: false, demo: false, estado: snap.estado, titulo: snap.titulo, detalle: snap.detalle },
      agents: [],
      agentsEmpty: snap.detalle,
    };
  }

  let pm: ContextoPmVista;
  if (!input.session) {
    pm = { mode: 'status', estado: 'sin_datos', titulo: 'Sin sesión activa', detalle: 'No hay una sesión abierta para consultar tareas vinculadas.' };
  } else if (input.session.projectId !== input.projectId) {
    pm = { mode: 'status', estado: 'no_verificable', titulo: 'No verificable', detalle: 'La sesión activa no corresponde al proyecto actual.' };
  } else {
    const linked = (input.tasks ?? []).filter(t => t.sessionId === input.session!.id);
    if (!linked.length) {
      pm = { mode: 'status', estado: 'sin_datos', titulo: 'Sin tareas vinculadas', detalle: 'Esta sesión no tiene tareas ni criterios vinculados.' };
    } else {
      pm = {
        mode: 'tasks',
        demo: false,
        items: linked.map(t => ({
          id: t.id,
          title: t.title,
          done: t.state === 'done',
          statusLabel: etiquetaTarea(t),
          criteria: t.criteria?.trim() || null,
        })),
      };
    }
  }

  let jev: ContextoJevVista;
  if (!input.review) {
    jev = {
      ok: false,
      demo: false,
      estado: 'sin_datos',
      titulo: 'Sin decisión registrada',
      detalle: 'No hay decisiones de Jev registradas para este proyecto.',
    };
  } else {
    const verdict = input.review.verdict?.trim() || 'Decisión registrada';
    const rawDetail = input.review.detail?.trim() || '';
    const scope = 'Última decisión registrada del proyecto';
    const detalle = rawDetail ? `${scope} · ${rawDetail}` : scope;
    // real.ts deriva review.ok por regex negativa sobre decisionKind+choiceJson; no es una
    // aprobación formal ni certificación, así que en modo real se presenta con tono neutral.
    jev = input.review.ok
      ? { ok: false, demo: false, estado: 'registrada', titulo: verdict, detalle }
      : { ok: false, demo: false, estado: 'atencion', titulo: `${verdict} · Revisar detalle`, detalle };
  }

  const agents = (input.agents ?? []).filter(g => g.projectId === input.projectId);
  return {
    demo: false,
    session,
    pm,
    jev,
    agents,
    agentsEmpty: 'Sin agentes registrados en este proyecto.',
  };
}

export function buildContextoVista(input: ContextoInput): ContextoVista {
  if (!input.real && input.dev) return buildContextoDemoVista(input);
  return buildContextoRealVista(input);
}
