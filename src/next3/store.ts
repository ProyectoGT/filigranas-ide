// Estado global. Única puerta al backend. Conserva por proyecto la sesión y la herramienta abiertas.
import { batch, createEffect, createMemo, createRoot, createSignal } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import type { FiligranasBackend, World } from './data/backend';
import { crearLienzo } from './data/lienzo.ts';
import { sinMovimiento } from './data/movimiento.ts';
import { conAceptada, conOmitted, parDeLienzo, parseOmitted, recolocarNota, sinNota } from './data/pure.ts';
import { toThemeId, type Message, type Note, type Part, type Session, type ThemeId, type Toast, type ToolId } from './types.ts';

const pref = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem('fn3.' + k); return v ? JSON.parse(v) : d; } catch { return d; } };
/** Tema guardado (actual o heredado) a Next; lo desconocido cae en Claro sin reescribirse. */
const storedTheme = (): ThemeId => toThemeId(pref<unknown>('theme', 'claro'));
const keep = (k: string, v: unknown) => { try { localStorage.setItem('fn3.' + k, JSON.stringify(v)); } catch {} };

/** Transición de vista nativa cuando existe (WebKit 18+, Chromium); si no, cambio directo. */
export function vt(fn: () => void) {
  const d = typeof document !== 'undefined' ? (document as any) : null;
  if (d?.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches && !sinMovimiento(d.documentElement)) {
    // Cambiar de tamaño o de tema durante la transición la cancela: no es un error.
    const t = d.startViewTransition(fn);
    for (const k of ['ready', 'finished', 'updateCallbackDone']) t[k]?.catch?.(() => {});
  }
  else fn();
}

type ProjectUI = { tool: ToolId | null; session: string };

export function createApp(api: FiligranasBackend) {
  return createRoot(() => {
    const [w, setW] = createStore<World>({} as World);
    const [ready, setReady] = createSignal(false);
    const [msgs, setMsgs] = createStore<Record<string, Message[]>>({});
    const [streams, setStreams] = createStore<Record<string, Message | undefined>>({});
    const [drafts, setDrafts] = createStore<Record<string, string>>({});
    const setDraft = (sid: string, text: string) => { if (sid) setDrafts(sid, text); };
    const [ui, setUi] = createStore<Record<string, ProjectUI>>({
      fil: { tool: null, session: 's1' }, bit: { tool: null, session: 's6' }, cal: { tool: null, session: 's7' },
    });
    const real = !!api.activeProject;
    const [projectId, setProjectIdRaw] = createSignal(real ? api.activeProject!() : 'fil');
    // Generación por visita al proyecto: invalida lecturas tardías incluso en retornos A -> B -> A.
    const [projectVisit, setProjectVisit] = createSignal(0);
    const ensureUi = (pid: string) => { if (!ui[pid]) setUi(pid, { tool: null, session: w.sessions?.find(s => s.projectId === pid && !s.parentId)?.id ?? '' }); };
    const setProjectId = (pid: string) => { ensureUi(pid); if (pid !== projectId()) setProjectVisit(v => v + 1); setProjectIdRaw(pid); };
    const [home, setHome] = createSignal(true);
    const [expanded, setExpanded] = createSignal(false);
    const [focus, setFocusRaw] = createSignal(false);
    const setFocus = (on: boolean) => { setFocusRaw(on); api.setFocus?.(on); };
    const [theme, setThemeRaw] = createSignal<ThemeId>(api.theme?.() ?? storedTheme());
    // En modo real el tema lo manda el núcleo: si cambia por otra vía (Codex, paleta), Next lo sigue.
    if (api.theme) createEffect(() => { const t = api.theme!(); if (t !== theme()) setThemeRaw(t); });
    const [sideW, setSideWRaw] = createSignal<number>(pref('sideW', 264));
    const [sideOpen, setSideOpenRaw] = createSignal<boolean>(pref('sideOpen', true));
    const [palette, setPalette] = createSignal(false);
    const [toasts, setToasts] = createStore<Toast[]>([]);
    const [now, setNow] = createSignal(0);
    const [modes, setModes] = createStore({ task: 'T-15', flowView: 'lista' as 'flujo' | 'lista' | 'arbol' | 'mapa' | 'spec', settings: 'modelos', observar: 'pulso', studio: 'a1', entrega: 'resumen', container: 'k1', card: '' });

    const project = createMemo(() => w.projects?.find(p => p.id === projectId()));
    const tool = () => ui[projectId()]?.tool ?? null;
    const sessionId = () => ui[projectId()]?.session;
    const session = createMemo(() => w.sessions?.find(s => s.id === sessionId()));
    const parent = createMemo(() => w.sessions?.find(s => s.id === session()?.parentId));
    const messages = () => msgs[sessionId()!] ?? [];
    const children = (id: string) => (w.sessions ?? []).filter(s => s.parentId === id);

    const attention = createMemo(() => {
      const out: { id: string; sessionId: string; projectId: string; kind: 'permission' | 'error' | 'decision' | 'proposal'; title: string; detail: string; requestId?: string }[] = [];
      for (const [sid, list] of Object.entries(msgs)) for (const m of list) if (m.permission?.status === 'pending') {
        const s = w.sessions.find(x => x.id === sid); if (!s) continue;
        out.push({ id: m.id, sessionId: sid, projectId: s.projectId, kind: 'permission', title: m.permission.action, detail: `${m.author} · ${s.title}`, requestId: m.permission.id });
      }
      for (const s of w.sessions ?? []) {
        if (s.state === 'error') out.push({ id: s.id, sessionId: s.id, projectId: s.projectId, kind: 'error', title: s.title, detail: real ? 'El último envío falló' : `${s.agent} · CI fallido` });
        if (s.state === 'waiting' && s.parentId) out.push({ id: s.id, sessionId: s.id, projectId: s.projectId, kind: 'decision', title: s.title, detail: `${s.agent} espera una decisión` });
      }
      for (const x of api.externalAttention?.() ?? []) out.push({ id: x.id, sessionId: x.sessionId ?? '', projectId: x.projectId ?? projectId(), kind: x.sessionId ? 'permission' : 'decision', title: x.title, detail: x.detail, open: x.open } as any);
      for (const n of w.notes ?? []) if (n.status === 'proposal') out.push({ id: n.id, sessionId: n.source?.sessionId ?? '', projectId: n.projectId, kind: 'proposal', title: n.title, detail: `Propuesta a Brain · ${n.source?.author ?? ''}` });
      return out;
    });

    // Lienzo de Brain (modo real): la disposición se guarda en el núcleo (brain_canvas) y las
    // relaciones entre notas en brain_links. Guardado diferido para no escribir en cada arrastre.
    const [lienzoPendiente, setLienzoPendiente] = createSignal(false);
    const lienzo = crearLienzo(async (pid, cv, rel) => api.saveCanvas!(pid, cv, rel), () => setLienzoPendiente(lienzo.pendiente()));
    let lienzoPid = '';
    // Proyecto cuyo lienzo procede de una disposición leída. Antes de eso, lo que se edite no se podría guardar.
    const [lienzoLeido, setLienzoLeido] = createSignal('');
    const lienzoListo = () => !real || lienzoLeido() === projectId();
    // Notas que ya no existen en esta sesión: proyecto → propuesta aceptada → su recuerdo, o recuerdo archivado → null.
    // Un mundo con datos anteriores no repone su tarjeta. El núcleo no reutiliza esos ID.
    const resueltas = new Map<string, Map<string, number | null>>();
    if (real) createRoot(() => createEffect(() => {
      const pid = projectId(), cv = w.canvas?.[pid];
      // Al cambiar de proyecto se escribe ya lo pendiente del que se deja y se reintenta lo del que se abre.
      if (pid !== lienzoPid) { if (lienzoPid) void lienzo.guardar(lienzoPid); lienzoPid = pid; void lienzo.guardar(pid); }
      if (cv) lienzo.observar(pid, cv);
    }));
    /**
     * Lienzo que se muestra al llegar un mundo nuevo. Es de quien lo ordena: se conservan posiciones, grupos y
     * tarjetas propias, y se añaden las notas nuevas. Lo que esté sin guardar manda sobre lo leído del disco.
     */
    function recibirLienzo(world: World, aplicar: () => void) {
      const cargas: (() => void)[] = [];
      for (const pid of Object.keys(world.canvas ?? {})) {
        const actual = w.canvas?.[pid], fresco = (world as any).canvasFresh === pid;
        const enPantalla = actual && lienzo.leido(pid);
        const pendiente = enPantalla ? undefined : lienzo.sinGuardar(pid);
        const prev = enPantalla ? actual : pendiente ?? (fresco ? undefined : actual);
        const have = new Set(prev?.cards.map(c => c.noteId ?? c.id));
        const omitted = parseOmitted(prev?.omitted);
        const omittedSet = new Set(omitted);
        const liveNotes = new Set((world.notes ?? []).filter(n => n.projectId === pid).map(n => n.id));
        const nuevas = prev
          ? world.canvas[pid].cards.filter(c => !!c.noteId && liveNotes.has(c.noteId) && !have.has(c.noteId) && !omittedSet.has(c.noteId) && !resueltas.get(pid)?.has(c.noteId))
          : [];
        if (prev) world.canvas[pid] = conOmitted({ ...prev, cards: [...prev.cards, ...nuevas] }, omitted);
        const leidas = prev ? undefined : api.canvasLeido?.(pid);
        if (!enPantalla || nuevas.length) cargas.push(() => lienzo.cargado(pid, w.canvas[pid], !!(enPantalla || pendiente || leidas), leidas));
      }
      batch(() => {
        aplicar();
        if (!real) return;
        cargas.forEach(f => f());
        setLienzoLeido(Object.keys(world.canvas ?? {}).find(lienzo.leido) ?? '');
      });
    }
    function toast(t: Omit<Toast, 'id' | 'at'>, ms = 5200) {
      const id = crypto.randomUUID();
      setToasts(toasts.length, { ...t, id, at: performance.now() });
      setTimeout(() => setToasts(l => l.filter(x => x.id !== id)), ms);
    }
    async function load(sid: string) { if (sid && !msgs[sid]) setMsgs(sid, await api.messages(sid)); }

    async function boot() {
      const inicial = await api.world();
      recibirLienzo(inicial, () => setW(inicial));
      ensureUi(projectId());
      // En modo real cada conversación se carga al abrirla: no se arranca un proceso por sesión.
      if (!real) await Promise.all(w.sessions.map(s => load(s.id)));
      setReady(true);
      api.subscribe(e => {
        if (e.type === 'stream') {
          const sid = e.message.sessionId;
          if (e.done) batch(() => {
            setMsgs(sid, l => [...l, e.message]); setStreams(sid, undefined);
            setW('sessions', s => s.id === sid, produce(s => { s.state = 'idle'; if (sid !== sessionId()) s.unread = (s.unread ?? 0) + 1; }));
            if (sid !== sessionId() || home()) toast({ tone: 'ok', title: `${e.message.author} respondió`, detail: w.sessions.find(s => s.id === sid)?.title, action: { label: 'Ver', run: () => openSession(sid) } });
          });
          else setStreams(sid, e.message);
        } else if (e.type === 'agent') setW('agents', a => a.id === e.id, 'progress', e.progress);
        else if (e.type === 'log') setW('logs', l => [...l.slice(-60), e.line]);
        else if (e.type === 'tick') setNow(n => n + 1);
        else if (e.type === 'world') batch(() => {
          recibirLienzo(e.world, () => setW(reconcile(e.world, { key: 'id', merge: true })));
          if (e.active && e.active !== projectId()) setProjectId(e.active);
          ensureUi(projectId());
          const cur = ui[projectId()]?.session;
          const act = api.activeSession?.();
          if (act && w.sessions.some(s => s.id === act)) setUi(projectId(), 'session', act);
          else if (!cur || !w.sessions.some(s => s.id === cur)) setUi(projectId(), 'session', w.sessions.find(s => !s.parentId)?.id ?? '');
        });
        else if (e.type === 'messages') batch(() => {
          const list = e.messages, last = list[list.length - 1];
          if (e.streaming && last?.role === 'agent' && !last.permission) { setMsgs(e.sessionId, list.slice(0, -1)); setStreams(e.sessionId, last); }
          else { setMsgs(e.sessionId, list); setStreams(e.sessionId, undefined); }
        });
        else if (e.type === 'desenlace') {
          const visible = !!w.canvas?.[e.projectId];
          // Con el proyecto a la vista, Brain aplica el rechazo y descarta el de una visita anterior.
          if (visible && e.desenlace === 'rechazada') return;
          if (e.desenlace !== 'rechazada') resueltas.set(e.projectId, (resueltas.get(e.projectId) ?? new Map()).set(e.noteId, e.desenlace === 'aceptada' ? e.entrada : null));
          const cambio = (cv: World['canvas'][string]) => (e.desenlace === 'aceptada' ? conAceptada(cv, e.noteId, e.entrada) : sinNota(cv, e.noteId, par => lienzo.enBrain(e.projectId, par)));
          const aplicarCambio = (cv: World['canvas'][string]) => {
            const next = cambio(cv);
            return next.omitted?.length ? next : { ...next, omitted: undefined };
          };
          batch(() => {
            lienzo.corregir(e.projectId, cambio);
            if (!visible) return;
            // Al volver y aún sin leer el disco, lo corregido manda: se muestra ya, como cualquier cambio pendiente.
            const pendiente = e.desenlace === 'aceptada' && !lienzo.leido(e.projectId) ? lienzo.sinGuardar(e.projectId) : undefined;
            if (!pendiente) { setW('canvas', e.projectId, aplicarCambio); return; }
            setW('canvas', e.projectId, pendiente.omitted?.length ? pendiente : { ...pendiente, omitted: undefined });
            lienzo.cargado(e.projectId, pendiente, true);
            setLienzoLeido(e.projectId);
          });
        }
        else if (e.type === 'aristasHuerfanas') {
          const drop = new Set(e.pares);
          const limpiar = (cv: World['canvas'][string]) => {
            const byId = new Map(cv.cards.map(c => [c.id, c]));
            return { ...cv, edges: cv.edges.filter(ed => { const par = parDeLienzo(ed, byId); return par === null || !drop.has(par); }) };
          };
          batch(() => {
            lienzo.limpiar(e.projectId, limpiar);
            if (w.canvas?.[e.projectId]) setW('canvas', e.projectId, 'edges', limpiar(w.canvas[e.projectId]).edges);
          });
        }
        else if (e.type === 'thread') {
          const s = w.sessions.find(x => x.id === e.id)!;
          setMsgs(e.id, l => [...(l ?? []), { id: crypto.randomUUID(), sessionId: e.id, role: 'agent', author: s.agent, at: Date.now(), text: e.text }]);
          if (e.id !== sessionId()) setW('sessions', x => x.id === e.id, 'unread', u => (u ?? 0) + 1);
        } else toast(e);
      });
    }

    function goHome() { vt(() => { setHome(true); setFocus(false); }); }
    function setProject(id: string) {
      if (id === projectId()) abrirActiva();
      else if (real) void api.selectProject!(id);
      vt(() => batch(() => { setProjectId(id); setHome(false); }));
    }
    // `owner`: proyecto propietario cuando la sesión no está en el mundo local (aviso global de otro proyecto).
    async function openSession(sid: string, owner?: string) {
      const s = w.sessions.find(x => x.id === sid);
      const pid = s?.projectId ?? owner; if (!pid) return;
      if (real) {
        try { if (pid !== projectId()) await api.selectProject!(pid); await api.openSession!(sid); }
        catch (e) { toast({ tone: 'bad', title: 'No se pudo abrir la sesión', detail: String(e instanceof Error ? e.message : e) } as any); return; }
      }
      if (!real) load(sid);
      vt(() => batch(() => {
        setProjectId(pid);
        setUi(pid, 'session', sid);
        setW('sessions', x => x.id === sid, 'unread', 0);
        setHome(false);
      }));
    }
    /** Abre una sesión al instante, sin pedir nombre. Si ya hay una sin estrenar en el proyecto, vuelve a ella. */
    let creando = false;
    async function newSession(pid = projectId()) {
      if (creando) return;
      if (!pid) { toast({ tone: 'warn', title: 'Elige un proyecto', detail: 'Una sesión siempre pertenece a un proyecto.' }); return; }
      const enfocar = () => setTimeout(() => (globalThis.document?.querySelector('section.ws .dock .ce, section.ws .dock textarea') as HTMLElement | null)?.focus(), 260);
      const libre = w.sessions.find(s => s.projectId === pid && s.title === 'Sesión nueva' && s.state === 'idle' && !s.archived && msgs[s.id]?.length === 0);
      creando = true;
      try {
        if (libre) await openSession(libre.id);
        else if (real) {
          const sid = await api.createSession!(pid, '');
          if (!sid) return;
          setMsgs(sid, actual => actual ?? []);
          // La lista llega con el siguiente mundo: se espera a que exista para abrirla de una vez.
          for (let i = 0; i < 40 && !w.sessions.some(s => s.id === sid); i++) await new Promise(r => setTimeout(r, 25));
          await openSession(sid, pid);
        }
        else {
          const id = 's' + Date.now().toString(36);
          setW('sessions', l => [...l, { id, projectId: pid, title: 'Sesión nueva', agent: 'Orquestador', model: 'claude-sonnet-5-5', state: 'idle' as const, updatedAt: Date.now() }]);
          setMsgs(id, []);
          await openSession(id);
        }
        enfocar();
      } finally { creando = false; }
    }
    async function renameSession(sid: string, title: string) {
      const t = title.trim();
      if (!t) return;
      if (api.renameSession) await api.renameSession(sid, t);
      else setW('sessions', s => s.id === sid, 'title', t);
    }
    /** Al volver de Inicio al proyecto activo, abre su conversación con el historial. */
    const abrirActiva = () => {
      const s = w.sessions.find(x => x.id === sessionId());
      if (real && home() && s) void Promise.resolve(api.openSession?.(s.id)).catch(() => {});
    };
    function openTool(t: ToolId | null) {
      if (t) abrirActiva();
      vt(() => batch(() => {
        if (t && tool() === t && !home()) t = null;
        setUi(projectId(), 'tool', t);
        if (t) setHome(false);
        if (!t) setExpanded(false);
        setFocus(false);
      }));
    }
    const conversation = () => { abrirActiva(); vt(() => batch(() => { setExpanded(false); setHome(false); })); };

    /**
     * Delega en un hilo nuevo (modo real). Captura padre, agente y contenido al empezar y envía solo al id
     * que devuelve la creación: si falla no se envía nada. Devuelve true si el hilo existe (el contenido ya es suyo).
     */
    async function delegateThread(title: string, agent: string, parts?: Part[], targetSessionId?: string): Promise<boolean> {
      const target = targetSessionId ? w.sessions.find(s => s.id === targetSessionId) : session();
      const root = target?.parentId ?? targetSessionId ?? sessionId()!;
      const engine = w.agents.find(a => a.name === agent)?.id ?? target?.agent ?? 'claude';
      const content = parts?.length ? parts : [{ kind: 'text' as const, text: title }];
      const made = await api.createThread!(root, engine, title);
      if (!made.ok) return false;
      await api.send(made.id, content, agent);
      return true;
    }

    /** Crea un hilo (subsesión) bajo la sesión actual o destino y le pasa la instrucción a su agente. */
    function createThread(title: string, agent: string, parts?: Part[], targetSessionId?: string) {
      if (real) {
        void delegateThread(title, agent, parts, targetSessionId);
        return '';
      }
      const target = targetSessionId ? w.sessions.find(s => s.id === targetSessionId) : session();
      const root = target?.parentId ?? targetSessionId ?? sessionId()!;
      const rs = w.sessions.find(s => s.id === root)!;
      const id = 't' + Date.now().toString(36);
      const ag = w.agents.find(a => a.name === agent);
      const th: Session = { id, projectId: rs.projectId, parentId: root, title, agent, model: ag?.model, state: 'running', updatedAt: Date.now(), context: [rs.title] };
      batch(() => {
        setW('sessions', l => { const i = l.findIndex(s => s.id === root); const after = i + 1 + l.slice(i + 1).filter(s => s.parentId === root).length; return [...l.slice(0, after), th, ...l.slice(after)]; });
        setMsgs(id, parts ? [{ id: crypto.randomUUID(), sessionId: id, role: 'user', author: 'Bilal', at: Date.now(), text: parts.map(p => p.kind === 'text' ? p.text : '').join(' '), parts: parts.some(p => p.kind === 'file') ? parts : undefined }] : []);
        setMsgs(root, l => [...(l ?? []), { id: crypto.randomUUID(), sessionId: root, role: 'agent', author: 'Orquestador', at: Date.now(), text: `Delego «${title}» en un hilo.`, thread: { id, title, agent } }]);
      });
      api.send(id, parts ?? [{ kind: 'text', text: title }], agent);
      toast({ tone: 'info', title: 'Hilo creado', detail: `${title} · ${agent}`, action: { label: 'Abrir', run: () => openSession(id) } });
      return id;
    }

    async function send(parts: Part[], agent?: string, targetSessionId?: string) {
      const sid = targetSessionId ?? sessionId()!;
      if (!sid) return;
      const target = w.sessions.find(s => s.id === sid);
      const text = parts.filter(p => p.kind === 'text').map(p => (p as any).text).join(' ');
      setMsgs(sid, l => [...(l ?? []), { id: crypto.randomUUID(), sessionId: sid, role: 'user', author: 'Bilal', at: Date.now(), text, parts: parts.some(p => p.kind === 'file') ? parts : undefined }]);
      setW('sessions', s => s.id === sid, 'state', 'running');
      await api.send(sid, parts, agent ?? target?.agent);
    }
    async function respond(messageId: string, allow: boolean, scope: 'once' | 'session' = 'once') {
      await api.respondPermission(messageId, allow, scope);
      if (real) return; // El núcleo retira la tarjeta y avisa del resultado.
      for (const sid of Object.keys(msgs)) setMsgs(sid, m => m.id === messageId, 'permission', 'status', allow ? 'allowed' : 'denied');
      if (allow) batch(() => {
        setW('sessions', s => s.id === 's1', 'state', 'running');
        setW('agents', a => a.id === 'programador', produce(a => { a.state = 'running'; a.task = 'Ejecuta migración 0042'; }));
        setW('tasks', t => t.id === 'T-15', 'state', 'running');
      });
      toast({ tone: allow ? 'ok' : 'warn', title: allow ? 'Permiso concedido' : 'Permiso denegado', detail: 'Ejecutar migración 0042 · sólo filigranas-ide',
        action: { label: 'Deshacer', run: () => { for (const sid of Object.keys(msgs)) setMsgs(sid, m => m.id === messageId, 'permission', 'status', 'pending'); setW('tasks', t => t.id === 'T-15', 'state', 'blocked'); } } });
    }
    function setNote(id: string, patch: Partial<Note>) { setW('notes', n => n.id === id, patch); }
    function addNote(n: Note) { if (real) { void api.saveNote?.(n.title, n.body, n.kind); return; } setW('notes', l => [n, ...l]); }
    const cargandoNota = new Map<string, Promise<void>>();
    /** Abre un recuerdo en Brain: si su tarjeta se quitó del lienzo, la vuelve a colocar y la saca de `omitted`. */
    function abrirNotaEnBrain(noteId: string): Promise<void> {
      const pid = projectId();
      const visita = projectVisit();
      const cv = w.canvas?.[pid];
      const existing = cv?.cards.find(x => x.noteId === noteId);
      if (existing) {
        setModes('card', existing.id);
        if (tool() !== 'brain' || home()) openTool('brain');
        return Promise.resolve();
      }
      if (!cv || !lienzoListo()) {
        setModes('card', '');
        toast({ tone: 'warn', title: 'No se pudo colocar el recuerdo', detail: 'El lienzo de Brain todavía no está listo.' });
        if (tool() !== 'brain' || home()) openTool('brain');
        return Promise.resolve();
      }
      const note = w.notes?.find(n => n.id === noteId && n.projectId === pid);
      const confiableEnMemoria = !api.loadNote || !api.estaEnBusqueda || api.estaEnBusqueda(pid, noteId);
      if (note && confiableEnMemoria) {
        const next = recolocarNota(cv, note);
        batch(() => {
          setW('canvas', pid, 'cards', next.cards);
          setW('canvas', pid, 'omitted', next.omitted?.length ? next.omitted : undefined);
          setModes('card', 'c' + noteId);
        });
        if (tool() !== 'brain' || home()) openTool('brain');
        return Promise.resolve();
      }
      if (!api.loadNote) {
        setModes('card', '');
        toast({ tone: 'bad', title: 'No se pudo cargar el recuerdo', detail: 'El recuerdo ya no está disponible en este proyecto.' });
        return Promise.resolve();
      }
      const clave = `${visita}\0${pid}\0${noteId}`;
      const activa = cargandoNota.get(clave);
      if (activa) return activa;
      const tarea = (async () => {
        try {
          const loaded = await api.loadNote!(pid, noteId);
          // Si cambió de proyecto durante la carga (incluido A -> B -> A), no tocar ningún lienzo.
          if (projectVisit() !== visita || projectId() !== pid) return;
          const cvNow = w.canvas?.[pid];
          if (!cvNow || !lienzoListo()) {
            setModes('card', '');
            toast({ tone: 'warn', title: 'No se pudo colocar el recuerdo', detail: 'El lienzo de Brain todavía no está listo.' });
            if (tool() !== 'brain' || home()) openTool('brain');
            return;
          }
          const existingNow = cvNow.cards.find(x => x.noteId === noteId);
          const next = existingNow ? cvNow : recolocarNota(cvNow, loaded);
          batch(() => {
            const idx = (w.notes ?? []).findIndex(n => n.id === loaded.id && n.projectId === pid);
            if (idx >= 0) setW('notes', idx, loaded);
            else setW('notes', l => [...(l ?? []), loaded]);
            if (!existingNow) {
              setW('canvas', pid, 'cards', next.cards);
              setW('canvas', pid, 'omitted', next.omitted?.length ? next.omitted : undefined);
            }
            setModes('card', existingNow ? existingNow.id : 'c' + loaded.id);
          });
          if (tool() !== 'brain' || home()) openTool('brain');
        } catch (err) {
          if (projectVisit() !== visita || projectId() !== pid) return;
          setModes('card', '');
          toast({ tone: 'bad', title: 'No se pudo cargar el recuerdo', detail: String(err instanceof Error ? err.message : err) });
        }
      })();
      const tracked = tarea.finally(() => {
        if (cargandoNota.get(clave) === tracked) cargandoNota.delete(clave);
      });
      cargandoNota.set(clave, tracked);
      return tracked;
    }

    const setTheme = (t: ThemeId) => { vt(() => setThemeRaw(t)); keep('theme', t); api.setTheme?.(t); };
    const setSideW = (v: number) => { setSideWRaw(v); keep('sideW', v); };
    const setSideOpen = (v: boolean) => { vt(() => setSideOpenRaw(v)); keep('sideOpen', v); };

    return { w, setW, ready, msgs, streams, drafts, setDraft, ui, projectId, projectVisit, project, tool, sessionId, session, parent, children, messages, attention, now,
      home, goHome, expanded, setExpanded, focus, setFocus, theme, setTheme, sideW, setSideW, sideOpen, setSideOpen, palette, setPalette,
      toasts, setToasts, toast, api, real, modes, setModes, boot, setProject, openSession, newSession, renameSession, openTool, conversation, createThread, delegateThread, send, respond, setNote, addNote, abrirNotaEnBrain, lienzoListo, recuerdoDe: (pid: string, noteId: string) => resueltas.get(pid)?.get(noteId) ?? undefined, lienzoGuardia: { pendiente: lienzoPendiente, guardar: lienzo.guardarTodo, revision: lienzo.revision } };
  });
}
export type App = ReturnType<typeof createApp>;
