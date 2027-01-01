// Registro del proyecto: ideas, tareas, bugs y documentación en una lista, con su issue.
// Un único estado por aplicación: lo comparten la Lista de Flow, Inicio, Larry y ⌘⇧N.
import { batch, createEffect, createRoot, createSignal, on, onCleanup } from 'solid-js';
import { listen } from '@tauri-apps/api/event';
import { registro as nucleo, type RegistroAjustes, type RegistroEntrada, type RegistroInput, type RegistroRevision } from '../../ipc';
import type { App } from '../store';
import { insertInto } from './composer';
import type { Task } from '../types';

export type Tipo = 'idea' | 'tarea' | 'bug' | 'doc';
export const TIPOS: readonly (readonly [Tipo, string])[] = [['idea', 'Idea'], ['tarea', 'Tarea'], ['bug', 'Bug'], ['doc', 'Documentación']];
export const nombreTipo = (t: string) => TIPOS.find(x => x[0] === t)?.[1] ?? 'Nota';
/** Segundos para deshacer antes de que una issue automática salga (`ESPERA` en el núcleo). */
export const ESPERA_ISSUE = 10;

const SIN_AJUSTES: RegistroAjustes = { issuesAuto: false, cierreJunto: true, publico: null, repository: null };
export const condiciones = (criteria: string) => criteria.split('\n').map(x => x.trim()).filter(Boolean);
export const urgente = (e: Pick<RegistroEntrada, 'priority'>) => e.priority === 'urgent';

/** Lo que te espera y lo que falla, arriba; después lo que está en marcha, lo urgente y, al final, las ideas. */
export function ordenar(lista: readonly RegistroEntrada[], estado: (e: RegistroEntrada) => string | undefined): RegistroEntrada[] {
  const peso = (e: RegistroEntrada) => ({ waiting: 0, blocked: 0, error: 1, running: 2 } as Record<string, number>)[estado(e) ?? ''] ?? (urgente(e) ? 3 : e.tipo === 'idea' ? 5 : 4);
  return [...lista].sort((x, y) => peso(x) - peso(y) || y.updatedAt - x.updatedAt);
}

/** Sin núcleo (demostración) la lista vive en memoria y parte de las tareas del plan. */
const deDemo = (tasks: readonly Task[]): RegistroEntrada[] => tasks.map((t, i) => ({
  id: 'tarea:' + t.id, itemId: null, taskId: null, tipo: 'tarea', title: t.title, body: t.instructions, criteria: '', priority: 'normal',
  status: t.state === 'done' ? 'done' : 'open', phase: null, issue: null, updatedAt: i,
}));

const texto = (e: unknown) => String(e instanceof Error ? e.message : e);

function crear(a: App) {
  const [entradas, setEntradas] = createSignal<RegistroEntrada[]>([]);
  const [ajustes, setAjustes] = createSignal<RegistroAjustes>(SIN_AJUSTES);
  const [fallo, setFallo] = createSignal<string | null>(null);
  const [cuenta, setCuenta] = createSignal<{ id: string; quedan: number } | null>(null);
  const [elegida, elegir] = createSignal<string | null>(null);
  const [anotando, setAnotando] = createSignal(false);
  const [ajustesDe, setAjustesDe] = createSignal<string | null>(null);
  /** Entrada cuya issue se ha pedido desde otra vista: la Lista enseña su texto. */
  const [pedida, setPedida] = createSignal<string | null>(null);
  /** Con una revisión a la vista, en un panel estrecho la ficha no la tapa. */
  const [detras, setDetras] = createSignal(false);
  const verAjustes = () => ajustesDe() === a.projectId();
  const setVerAjustes = (v: boolean) => setAjustesDe(v ? a.projectId() : null);
  let vez = 0, reloj: ReturnType<typeof setInterval> | undefined;
  const vigente = (project: string) => a.projectId() === project;

  const parar = () => { clearInterval(reloj); setCuenta(null); };
  function contar(id: string) {
    parar();
    setCuenta({ id, quedan: ESPERA_ISSUE });
    reloj = setInterval(() => setCuenta(c => (c ? { ...c, quedan: Math.max(0, c.quedan - 1) } : c)), 1000);
  }

  /** Relee la lista. Si otra lectura empieza entretanto, espera a esa: quien llama siempre ve lo último. */
  let enCurso: Promise<void> = Promise.resolve();
  const cargar = (): Promise<void> => (enCurso = leer());
  async function leer(): Promise<void> {
    const project = a.projectId(), n = ++vez;
    if (!a.real || !project) return;
    try {
      const l = (await nucleo.list(project)) ?? [];
      if (n !== vez) return enCurso;
      if (!vigente(project)) return;
      const antes = cuenta() && l.find(e => e.id === cuenta()!.id);
      batch(() => {
        setEntradas(l); setFallo(null);
        if (cuenta() && antes?.issue?.estado !== 'programada' && antes?.issue?.estado !== 'enviando') {
          parar();
          if (antes?.issue?.estado === 'enlazada') a.toast({ tone: 'ok', title: `Issue #${antes.issue.number} creada` });
        }
      });
    } catch (e) { if (n !== vez) return enCurso; setFallo(texto(e)); }
  }
  async function cargarAjustes(visibilidad = false) {
    const project = a.projectId();
    if (!a.real || !project) return;
    try { const x = await nucleo.settings(project, visibilidad); if (vigente(project)) setAjustes(p => ({ ...SIN_AJUSTES, ...x, publico: x?.publico ?? p.publico })); }
    catch { if (vigente(project)) setAjustes(SIN_AJUSTES); }
  }

  /** Ejecuta sobre el proyecto indicado y relee su lista si sigue a la vista. */
  async function hacer<T>(que: string, f: (project: string) => Promise<T>, project = a.projectId()): Promise<T | null> {
    try { const r = await f(project); if (vigente(project)) await cargar(); return r; }
    catch (e) { if (vigente(project)) await cargar(); a.toast({ tone: 'bad', title: que, detail: texto(e) }); return null; }
  }

  async function guardar(input: RegistroInput, project = a.projectId()): Promise<string | null> {
    if (!a.real) {
      if (!vigente(project)) return null;
      const id = input.id ?? 'nota:' + Date.now();
      const nueva: RegistroEntrada = { itemId: null, taskId: null, phase: null, issue: null, ...entradas().find(e => e.id === id), ...input, id, updatedAt: Date.now() };
      setEntradas(l => [nueva, ...l.filter(e => e.id !== id)]);
      return id;
    }
    const id = await hacer('No se ha guardado', project => nucleo.save(project, input), project);
    if (id && vigente(project) && entradas().find(e => e.id === id)?.issue?.estado === 'programada' && cuenta()?.id !== id) contar(id);
    return id;
  }
  const anotar = (tipo: Tipo, title: string) => guardar({ id: null, tipo, title, body: '', criteria: '', priority: 'normal', status: 'open' });
  const cambiar = (e: RegistroEntrada, x: Partial<RegistroInput>, project = a.projectId()) =>
    guardar({ id: e.id, tipo: e.tipo, title: e.title, body: e.body, criteria: e.criteria, priority: e.priority, status: e.status, ...x }, project);
  const borrar = async (e: RegistroEntrada) => {
    if (!a.real) { setEntradas(l => l.filter(x => x.id !== e.id)); return true; }
    return hacer('No se ha borrado', async () => { await nucleo.remove(e.itemId!); return true; });
  };

  const revisar = (id: string): Promise<RegistroRevision | null> => hacer('No se puede preparar la issue', project => nucleo.reviewIssue(project, id));
  /** Publica exactamente lo revisado. El resultado, también el fallo, queda en la entrada. */
  async function publicar(id: string, r: RegistroRevision) {
    const project = a.projectId();
    let fallo: unknown = null;
    try { await nucleo.createIssue(project, id, r.contenido, { id: r.review.id, typed: r.review.code }); } catch (e) { fallo = e ?? 'error'; }
    if (!vigente(project)) return;
    await cargar();
    const issue = entradas().find(e => e.id === id)?.issue;
    // Si el fallo quedó en la entrada, la propia lista lo enseña con su Reintentar.
    if (fallo && issue?.estado !== 'fallida' && issue?.estado !== 'sin_confirmar') a.toast({ tone: 'bad', title: 'No se ha creado la issue', detail: texto(fallo) });
    if (issue?.estado === 'enlazada') a.toast({ tone: 'ok', title: `Issue #${issue.number} creada` });
  }
  async function deshacer(id: string) {
    parar();
    const ok = await hacer('Ya no se puede deshacer', async project => { await nucleo.cancelIssue(project, id); return true; });
    if (ok) a.toast({ tone: 'info', title: 'No se ha creado la issue' });
  }
  const descartar = (id: string) => hacer('No se ha podido descartar', project => nucleo.cancelIssue(project, id));
  const enlazar = async (id: string, number: number, project = a.projectId()) => { if (await hacer('No se ha enlazado', async project => { await nucleo.linkIssue(project, id, number); return true; }, project)) a.toast({ tone: 'ok', title: `Enlazada con #${number}` }); };
  async function restaurar(e: RegistroEntrada, project: string) {
    const id = await cambiar(e, { id: null }, project);
    if (id && e.issue?.estado === 'enlazada' && e.issue.number) await enlazar(id, e.issue.number, project);
  }
  const desenlazar = (id: string) => hacer('No se ha quitado el enlace', project => nucleo.unlinkIssue(project, id));
  const cerrarIssue = (id: string) => hacer('No se ha cerrado la issue', project => nucleo.closeIssue(project, id));
  const traer = async (number: number) => { if (await hacer('No se ha traído la issue', project => nucleo.importIssue(project, number))) a.toast({ tone: 'ok', title: `#${number} está en tu lista` }); };
  const refrescarIssues = async () => { const project = a.projectId(); if (a.real && project && ajustes().repository) { try { if (await nucleo.refreshIssues(project)) await cargar(); } catch { /* sin red se ve el último estado leído */ } } };
  async function ajustar(x: Partial<RegistroAjustes>) {
    const y = { ...ajustes(), ...x };
    await hacer('No se ha guardado el ajuste', project => nucleo.saveSettings(project, y.issuesAuto, y.cierreJunto));
    await cargarAjustes();
  }

  /** Abre una sesión para la entrada con su texto en el borrador; no envía nada. */
  let empezando = false;
  async function empezar(e: RegistroEntrada) {
    if (empezando || !a.real) return;
    empezando = true;
    try {
      const task = await hacer('No se ha podido empezar', project => nucleo.start(project, e.id));
      if (task == null) return;
      const sid = await a.api.createSession!(a.projectId(), e.title, task);
      if (!sid) return;
      const lista = condiciones(e.criteria).map(c => '- ' + c).join('\n');
      insertInto(sid, [e.title, e.body === e.title ? '' : e.body, lista && 'Está hecha cuando:\n' + lista].filter(Boolean).join('\n\n'));
      for (let i = 0; i < 40 && !a.w.sessions.some(s => s.id === sid); i++) await new Promise(r => setTimeout(r, 25));
      await a.openSession(sid, a.projectId());
    } finally { empezando = false; }
  }

  /** Abre los ajustes de un proyecto, aunque no sea el que está a la vista. */
  async function abrirAjustes(project: string) {
    if (a.projectId() !== project) { a.setProject(project); for (let i = 0; i < 40 && a.projectId() !== project; i++) await new Promise(r => setTimeout(r, 25)); }
    if (a.projectId() !== project) return;
    setVerAjustes(true);
    a.setModes('flowView', 'lista');
    if (a.tool() !== 'flow' || a.home()) a.openTool('flow');
  }

  createEffect(on(a.projectId, () => {
    parar();
    batch(() => { elegir(null); setFallo(null); setAjustes(SIN_AJUSTES); setEntradas(a.real ? [] : deDemo(a.w.tasks ?? [])); });
    void cargar(); void cargarAjustes();
  }));
  if (!a.real) createEffect(on(a.ready, () => { if (!entradas().length) setEntradas(deDemo(a.w.tasks ?? [])); }));
  if (a.real) {
    let quitar: (() => void) | undefined, fuera = false;
    void Promise.resolve(listen('tasks-changed', () => void cargar())).then(f => { if (fuera) f?.(); else quitar = f; }).catch(() => {});
    onCleanup(() => { fuera = true; quitar?.(); });
  }
  onCleanup(parar);

  const abierta = () => !detras() && (verAjustes() || entradas().some(e => e.id === elegida()));

  return { pedida, setPedida, detras, setDetras, abierta, entradas, ajustes, fallo, cuenta, elegida, elegir, anotando, setAnotando, verAjustes, setVerAjustes, cargar, cargarAjustes, anotar, cambiar, borrar, restaurar, revisar, publicar, deshacer, descartar, enlazar, desenlazar, cerrarIssue, traer, refrescarIssues, ajustar, abrirAjustes, empezar };
}
export type Registro = ReturnType<typeof crear>;

const deApp = new WeakMap<App, Registro>();
export function registroDe(a: App): Registro {
  let r = deApp.get(a);
  if (!r) deApp.set(a, r = createRoot(() => crear(a)));
  return r;
}
