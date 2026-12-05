import { objetivoDe } from './objetivos';
import { userMessageParts } from '../chatAttachments';
// Workbench con el núcleo: la conversación de la sesión elegida, sus
// permisos y el envío de mensajes. El documento de trabajo, el compositor y
// las tarjetas de permiso son los del Artifact; aquí solo se les dan datos
// reales (S.threads, S.streams, S.perms) y se sustituyen las acciones
// simuladas (send, stopStream, permallow…) por órdenes al núcleo.
import type { ChatAttachment, CItem, Decision, MessageBlock } from '../ipc';
import { adapterCapabilities, chats, sessions as sesionesApi, workSessions } from '../ipc';
import { hasImageBlocks, validateBlocksForAdapter } from '../orderedComposer';
import { Conversacion, type Pendiente } from '../nucleo/conversacion';
import { Coordinador } from '../nucleo/coordinador';
import { partesDeMarkdown } from '../nucleo/markdown';
import { aplicarOpcionesIniciales, ganchos } from './proveedores';
import { fijarTocados } from './herramientas';
import { alPintar, pintarPronto, trasPintar } from './ciclo';
import { M, esPm, hhmm, idSesion, numSesion, pmDe, recargarCatalogo, rutaDe, sesionCore } from './modelo';
import { montarAdjuntos } from './adjuntos';
import { agruparPintado } from '../streamPaint';
import { montarCompositor } from './compositor';
import { composeOrderedOutgoing } from '../composerRefs';

type Charla = Conversacion | Coordinador;
const convs = new Map<string, Charla>();
/** Permisos ya contestados, para que sigan en el documento donde llegaron. */
const resueltos = new Map<string, { sid: string; llegada: number; p: any }>();

// ── CItem → bloques del documento ──────────────────────────────────────

type Fila = [string, string, string, string];
const VERBO_N: Record<string, [string, string]> = {
  Leyó: ['archivo', 'archivos'], Buscó: ['patrón', 'patrones'], Ejecutó: ['comando', 'comandos'],
  Modificó: ['archivo', 'archivos'], Eliminó: ['archivo', 'archivos'], Consultó: ['página', 'páginas'], Usó: ['herramienta', 'herramientas'],
};

function filaHerramienta(it: CItem): Fila[] {
  if (it.type === 'commandExecution') return [['term', 'Ejecutó', it.command ?? '', '']];
  if (it.type === 'fileChange') return (it.changes ?? []).map((c) => [c.kind?.type === 'delete' ? 'edit' : 'edit', c.kind?.type === 'delete' ? 'Eliminó' : 'Modificó', c.path, '']);
  if (it.type === 'reasoning') return [['file', 'Pensó', (it.summary?.[0] ?? '').replace(/\s+/g, ' ').slice(0, 140), '']];
  const server = it.server ?? '';
  const tool = it.tool ?? '';
  const objeto = tool.startsWith(server + ' ') ? tool.slice(server.length + 1) : tool;
  if (['Read', 'NotebookRead', 'LS'].includes(server)) return [['file', 'Leyó', objeto, '']];
  if (['Grep', 'Glob', 'ToolSearch'].includes(server)) return [['search', 'Buscó', objeto, '']];
  if (['WebFetch', 'WebSearch'].includes(server)) return [['search', 'Consultó', objeto, '']];
  return [['file', 'Usó', tool, '']];
}

function resumen(filas: Fila[]): string {
  const orden: string[] = []; const n: Record<string, number> = {};
  for (const [, v] of filas) { if (!(v in n)) { orden.push(v); n[v] = 0; } n[v]++; }
  const s = orden.map((v, i) => {
    const pal = VERBO_N[v]; const verbo = i ? v.toLowerCase() : v;
    return pal ? `${verbo} ${n[v]} ${n[v] === 1 ? pal[0] : pal[1]}` : verbo;
  }).join(' · ');
  return s;
}

function bloques(sid: string, c: Charla): any[] {
  const s = S.sessions[sid]; const e = c.e;
  const cwd = s?.wt ?? (PROJECTS.find((p) => p.id === s?.project)?.name ?? '');
  const out: { t: number; b: any }[] = [];
  let turno: any = null; let herramientas: any = null; let tTurno = 0;
  const cerrar = () => { turno = null; herramientas = null; };
  e.items.forEach((it, idx) => {
    const t = e.horas[it.id] ?? 0;
    if (it.type === 'userMessage') {
      cerrar();
      const { text: texto, attachments } = userMessageParts(it.content);
      const envio = e.envios[it.id];
      out.push({ t, b: { t: 'user', time: t ? hhmm(t) : '', text: texto, att: attachments.map((a) => a.name), status: envio, received: !envio && !it.id.startsWith('h'), localId: it.id } });
      return;
    }
    if (!turno) {
      tTurno = t || tTurno;
      turno = { t: 'agent', time: tTurno ? hhmm(tTurno) : '', who: sid, parts: [] };
      out.push({ t: tTurno, b: turno });
    }
    if (it.type === 'agentMessage') { herramientas = null; turno.parts.push(...partesDeMarkdown(it.text ?? '')); return; }
    if (it.type === 'plan') {
      herramientas = null;
      const lineas = (it.text ?? '').split('\n').filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join('');
      turno.parts.push({ p: `<ul>${lineas}</ul>` });
      return;
    }
    if (!herramientas) { herramientas = { tools: { sum: '', items: [], blocks: [], running: false } }; turno.parts.push(herramientas); }
    const tl = herramientas.tools;
    tl.items.push(...filaHerramienta(it));
    if (it.status === 'inProgress') tl.running = true;
    if (it.type === 'commandExecution') tl.blocks.push({ cmd: it.command ?? '', cwd, exit: it.exitCode ?? null, dur: '', out: it.aggregatedOutput ?? '' });
    tl.sum = resumen(tl.items);
    void idx;
  });
  // Permisos: pendientes al final; contestados en su sitio por hora de llegada.
  for (const [pid, r] of resueltos) if (r.sid === sid) out.push({ t: r.llegada, b: { t: 'perm', id: pid } });
  out.sort((a, b) => (a.t && b.t ? a.t - b.t : 0));
  for (const p of e.pendientes) out.push({ t: p.llegada, b: { t: 'perm', id: permId(p) } });
  const lista = out.map((x) => x.b);
  const ultimo = [...lista].reverse().find((b) => b.t === 'agent');
  if (ultimo && e.enMarcha) ultimo.streaming = true;
  if (e.error) lista.push({ t: 'event', time: '', text: e.error });
  if (e.pausa) lista.push({ t: 'event', time: '', text: `En pausa: ${e.pausa}` });
  return lista;
}

const permId = (p: Pendiente) => `q${p.requestId.replace(/[^\w-]/g, '')}`;

function permisoDelArtifact(sid: string, c: Charla, p: Pendiente) {
  const s = S.sessions[sid]; const pr = PROJECTS.find((x) => x.id === s.project);
  const proveedor = PROVIDERS[s.provider]?.name ?? s.provider;
  const modelo = (PROVIDERS[s.provider]?.models ?? []).find((m: any) => m.id === s.model)?.n;
  const previo = S.perms[permId(p)];
  return {
    ...(previo ?? {}), id: permId(p), session: sid, requestId: p.requestId, conv: c.id,
    verb: p.titulo, agent: modelo ? `${proveedor} · ${modelo}` : proveedor, proveedor, titulo: s.title, project: pr?.name ?? '',
    branch: s.branch ?? pr?.branch ?? '—', wt: s.wt ?? 'carpeta del proyecto',
    files: p.archivos?.length ? p.archivos : p.comando ? [p.comando] : p.detalle ? [p.detalle] : [], esComando: !!p.comando,
    scope: 'Solo esta ejecución', consequence: p.motivo ?? (p.comando ? 'Ejecuta el comando en la carpeta de la sesión.' : p.archivos?.length ? `Escribe en ${s.wt ?? 'la carpeta del proyecto'}. No hace commit ni push.` : 'Usa la herramienta con el permiso de la sesión.'),
    diff: [], modo: s.mode, state: p.estado, scopeSel: previo?.scopeSel ?? 'once', llegada: p.llegada,
  };
}

/** Sesiones cuyo documento (S.threads) quedó atrasado por no estar a la vista. */
const atrasadas = new Set<string>();
const visibles = (): string[] => (S.dest === 'workbench' ? window.visibleChatSessions?.() ?? [S.session] : []).filter(Boolean);

/** Vuelca la conversación en el Artifact. Reconstruir el documento (markdown
 *  incluido) es lo caro: sin `documento` solo se actualiza lo que se ve fuera
 *  de la conversación (estado, permisos, hora) y el documento queda atrasado. */
function volcar(sid: string, c: Charla, documento = true) {
  const s = S.sessions[sid]; if (!s) return;
  for (const p of c.e.pendientes) S.perms[permId(p)] = permisoDelArtifact(sid, c, p);
  if (documento) {
    atrasadas.delete(sid);
    S.threads[sid] = bloques(sid, c);
    if (c.e.enMarcha) S.streams[sid] = { turn: [...S.threads[sid]].reverse().find((b: any) => b.t === 'agent') ?? {} };
    else delete S.streams[sid];
  } else {
    atrasadas.add(sid);
    if (c.e.enMarcha) S.streams[sid] ??= { turn: {} };
    else delete S.streams[sid];
  }
  const ultimaHora = Math.max(0, ...Object.values(c.e.horas));
  if (ultimaHora) s.last = hhmm(ultimaHora);
  s.ctx = c.e.tokens ? { used: c.e.tokens.usados, total: c.e.tokens.total, parts: [['Conversación e instrucciones', c.e.tokens.usados]], at: hhmm(c.e.tokensAt ?? Date.now()) } : null;
  if (c.e.modelo && s.provider !== 'codex' && !PROVIDERS[s.provider]?.models.some((m: any) => m.id === s.model)) s.model = c.e.modelo;
  if (c.e.pendientes.length) s.state = 'perm';
  else if (c.e.enMarcha) s.state = 'run';
  else if (s.state === 'perm' || s.state === 'run') s.state = 'idle';
  if (S.session !== sid && S.dest === 'workbench') S.unread[sid] = true;
}

// ── Montaje de la conversación de la sesión visible ─────────────────────

/** Modelos del hilo de Codex en el menú de modelo del Artifact. */
function modeloCodex(sid: string, c: Coordinador) {
  const info = c.info; const s = S.sessions[sid]; if (!s) return;
  if (info?.models?.length) PROVIDERS.codex.models = info.models.map((m) => ({ id: m.id, n: m.label }));
  else if (info?.model && !PROVIDERS.codex.models.some((m: any) => m.id === info.model)) PROVIDERS.codex.models = [{ id: info.model, n: info.model }];
  const actual = info?.pinnedModel ?? info?.model ?? null;
  if (actual) s.model = actual;
}

/** Lo que se ve de una sesión fuera de su conversación (lista, avisos, inicio). */
const firma = (sid: string) => {
  const s = S.sessions[sid];
  return s ? `${s.state}|${!!S.streams[sid]}|${s.last}|${S.unread[sid]}|${s.model}|${(convs.get(sid)?.e.pendientes ?? []).map(permId).join(',')}` : '';
};

/** Los eventos de las conversaciones se vuelcan agrupados (ver streamPaint). */
const agrupador = agruparPintado(120, (ids) => {
  const vista = visibles();
  let repintar = false;
  for (const sid of ids) {
    const c = convs.get(sid); if (!c) continue;
    if (vista.includes(sid)) { volcar(sid, c); repintar = true; continue; }
    const antes = firma(sid);
    volcar(sid, c, false);
    repintar ||= firma(sid) !== antes;
  }
  return repintar;
}, pintarPronto);

const montando = new Set<string>();
async function asegurar(sid: string | null) {
  if (!sid || convs.has(sid) || montando.has(sid) || sid.startsWith('n')) return;
  montando.add(sid);
  try {
    const s = S.sessions[sid]; if (!s) return;
    let c: Charla;
    const alCambio = (x: Charla) => { if (convs.get(sid) === x) agrupador.marcar(sid); };
    const alFin = () => void recargarCatalogo().catch(() => {});
    if (s.provider === 'codex') {
      // Codex (PM y sesiones directas) conversa por el coordinador del núcleo.
      const ruta = rutaDe(s.project); if (!ruta) return;
      const co = new Coordinador(ruta, esPm(sid) ? null : numSesion(sid), (x) => { modeloCodex(sid, x); alCambio(x); }, alFin);
      c = co;
    } else {
      let core = sesionCore(sid);
      if (!core && esPm(sid)) core = await pmDe(sid.slice(3));
      if (!core) return;
      c = new Conversacion(core, alCambio, alFin);
    }
    convs.set(sid, c);
    S.sessions[sid].historyError = 'loading';
    pintarPronto();
    await c.montar();
    if (convs.get(sid) !== c) return;
    if (c instanceof Conversacion) {
      const ruta = rutaDe(s.project);
      if (ruta) {
        const history = await chats.history(ruta, esPm(sid) ? null : numSesion(sid));
        c.e.items = [...history, ...c.e.items];
      }
    }
    S.sessions[sid].historyError = c.e.error && !c.e.items.length ? true : undefined;
    volcar(sid, c);
    pintarPronto();
  } finally { montando.delete(sid); pintarPronto(); }
}

const conv = (sid: string | null | undefined) => (sid ? convs.get(sid) ?? null : null);

// ── Acciones del Artifact sustituidas ──────────────────────────────────

/** Una sesión nueva del Artifact ('n…') se crea en el núcleo al enviar. */
async function crearReal(sid: string): Promise<string | null> {
  const s = S.sessions[sid]; const ruta = M.ruta.get(s.project); if (!ruta) return null;
  const engine = s.provider === 'antigravity' ? 'agy' : s.provider;
  const workId = (s as any).workId;
  const creada = typeof workId === 'number' ? await workSessions.openSession(ruta, workId, engine) : await sesionesApi.create(ruta, engine);
  if (creada.notice) toast(creada.notice);
  if (s.kind === 'pm') await chats.setKind(ruta, creada.id, 'pm');
  await recargarCatalogo();
  const nuevo = idSesion(creada.id);
  S.drafts[nuevo] = S.drafts[sid];
  await aplicarOpcionesIniciales(s, nuevo);
  await asegurar(nuevo);
  window.replacePanelSession?.(sid, nuevo);
  delete S.sessions[sid];
  if (S.session === sid) S.session = nuevo;
  if (S.lastSession[s.project] === sid) S.lastSession[s.project] = nuevo;
  return nuevo;
}

const ESFUERZO: Record<string, string> = { Bajo: 'low', Medio: 'medium', Alto: 'high', Máximo: 'max' };

/** Las referencias del compositor (adjuntos, archivos, selecciones, citas) viajan en el mensaje, cada una en su sitio. */
function conReferencias(escrito: string, chips: any[]) {
  return composeOrderedOutgoing(escrito, chips);
}

/** Sesiones con un envío en curso hasta entregarlo a la conversación: Intro repetido no duplica. */
const enviando = new Set<string>();

/** Archivos que ha leído o modificado una sesión, según su conversación. */
function archivosTocados(sid: string) {
  const c = conv(sid); const editados: string[] = []; const leidos: string[] = [];
  for (const it of c?.e.items ?? []) {
    if (it.type === 'fileChange') for (const ch of it.changes ?? []) if (ch.path) editados.push(ch.path);
    if (it.type === 'mcpToolCall' && ['Read', 'NotebookRead'].includes(it.server ?? '')) {
      const p = it.arguments?.file_path ?? it.arguments?.notebook_path; if (p) leidos.push(String(p));
    }
  }
  return { editados, leidos };
}

// ── Hilos ─────────────────────────────────────────────────────────────

const CLAVE_RETIRADOS = 'filigranas.hilos-retirados';
function leerRetirados(): Record<string, true> {
  try { return JSON.parse(localStorage.getItem(CLAVE_RETIRADOS) ?? '{}') ?? {}; } catch { return {}; }
}
function guardarRetirados() {
  try { localStorage.setItem(CLAVE_RETIRADOS, JSON.stringify(S.hilos.archived)); } catch { /* solo esta ventana */ }
}

/** Un hilo nuevo: sesión real con el encargo como primer mensaje, sin salir de la conversación actual. */
async function empezarHilo() {
  const H = S.hilos; const texto = String(H.draft ?? '').trim(); if (!texto) return;
  const p = PROJECTS.find((x) => x.id === S.project); const ruta = p ? M.ruta.get(p.id) : null; if (!p || !ruta) return;
  const k = H.agent as string; const engine = k === 'antigravity' ? 'agy' : k;
  const titulo = texto.split(/\s+/).slice(0, 6).join(' ').replace(/[.,:;]$/, '');
  H.draft = ''; H.compose = false; render();
  try {
    const workId = objetivoDe(S.session);
  const creada = typeof workId === 'number' ? await workSessions.openSession(ruta, workId, engine) : await sesionesApi.create(ruta, engine);
    if (creada.notice) toast(creada.notice);
    await sesionesApi.rename(creada.id, titulo).catch(() => {});
    await recargarCatalogo();
    const id = idSesion(creada.id);
    await asegurar(id);
    const c = conv(id); if (!c) throw new Error('la conversación no se pudo abrir');
    S._flashRow = id; H.exp[id] = true;
    toast(`Hilo iniciado en ${p.name} · sigues en «${S.sessions[S.session]?.title ?? ''}»`);
    await c.enviar(texto, ESFUERZO[S.sessions[id]?.effort] ?? null, null);
  } catch (err) {
    H.draft = texto; H.compose = true; toast(`No se pudo empezar el hilo: ${err}`); render();
  }
}

async function pausarHilo(id: string) {
  const s = S.sessions[id]; const n = numSesion(id); if (!s || n == null) return;
  const retomar = window.sessState(s) === 'pause';
  S.hilos.pending[id] = retomar ? 'resuming' : 'pausing'; render();
  try {
    if (retomar) await sesionesApi.resume(n); else await sesionesApi.pause(n);
    await recargarCatalogo();
    toast(retomar ? `«${s.title}» retomado` : `«${s.title}» en pausa · acuse recibido`);
  } catch (err) { toast(`No se pudo ${retomar ? 'retomar' : 'pausar'}: ${err}`); }
  delete S.hilos.pending[id]; render();
}

const cambiandoTipo = new Set<string>();
async function cambiarTipo(id: string, kind: 'pm' | 'direct') {
  const s = S.sessions[id]; if (!s || s.kind === kind || cambiandoTipo.has(id)) return;
  if (id.startsWith('n')) { s.kind = kind; render(); return; }
  const ruta = rutaDe(s.project); if (!ruta) return;
  cambiandoTipo.add(id);
  try {
    await chats.setKind(ruta, numSesion(id), kind);
    convs.get(id)?.desmontar(); convs.delete(id); delete S.streams[id];
    await recargarCatalogo();
    await asegurar(id);
    toast(kind === 'pm' ? 'Esta sesión ahora es Project Manager' : 'Esta sesión ahora es directa');
  } catch (error) { toast(`No se pudo cambiar el tipo: ${error}`); }
  finally { cambiandoTipo.delete(id); render(); }
}

export function montarWorkbench() {
  montarCompositor();
  montarAdjuntos();
  window.sessionKindMenu = (id: string, el: HTMLElement | null) => {
    const s = S.sessions[id]; if (!s) return;
    window.openMenu(el, [
      { l: 'Sesión directa', d: 'Trabaja con un agente técnico en este chat', check: s.kind !== 'pm', fn: () => void cambiarTipo(id, 'direct') },
      { l: 'Project Manager', d: s.provider === 'antigravity' ? 'Continúa este chat con Claude para coordinar y delegar' : 'Coordina y delega desde este chat', check: s.kind === 'pm', fn: () => void cambiarTipo(id, 'pm') },
    ], { label: 'Tipo de sesión', w: 300 });
  };
  ACT.agentmenu = (el) => window.sessionKindMenu(S.session, el);
  fijarTocados(archivosTocados);
  ACT.seltochat = () => {
    const sel = String(getSelection() || '').trim(); const f = FILES[S.lens.active.archivos]; if (!f) return;
    const nombre = f.path.split('/').pop();
    window.addChip({ label: sel ? `${nombre} · selección` : nombre, full: f.path, icon: 'file', sel: sel || undefined });
  };
  ganchos.modeloCodex = async (sid, m) => { const c = conv(sid); if (c instanceof Coordinador) await c.fijarModelo(m || null); };
  Object.assign(S.hilos.archived, leerRetirados());
  window.startHilo = () => { void empezarHilo(); };
  ACT.hpause = (el) => { void pausarHilo(el.dataset.id!); };
  ACT.harchive = (el) => {
    const id = el.dataset.id!; const s = S.sessions[id]; S.hilos.archived[id] = true; guardarRetirados();
    toast(`«${s.title}» retirado de recientes · el historial se conserva`, (() => { delete S.hilos.archived[id]; guardarRetirados(); render(); }) as any);
    render();
  };
  alPintar(() => {
    if (S.dest !== 'workbench') return;
    for (const sid of window.visibleChatSessions?.() ?? [S.session]) {
      // Una sesión que pasa a verse recupera su documento antes de pintarse.
      const c = sid ? convs.get(sid) : null;
      if (c && atrasadas.has(sid)) volcar(sid, c);
      void asegurar(sid);
    }
  });

  // Esfuerzo compacto: el botón «Esf.» abre un selector con todos los niveles;
  // las flechas del teclado siguen girándolo de uno en uno.
  const girar = ACT.effortcycle as (el: HTMLElement, e?: Event, dir?: number) => void;
  (ACT as Record<string, (el: HTMLElement, e?: Event, dir?: number) => void>).effortcycle = (el, e, dir) => {
    if (dir) { girar(el, e, dir); return; }
    const s = S.sessions[S.session]; const niveles: string[] | null = s ? PROVIDERS[s.provider]?.efforts : null; if (!niveles) return;
    const actual = s.effort || 'Medio';
    window.openMenu(el, [{ hd: 'Esfuerzo de razonamiento' }, ...niveles.map((n) => ({
      l: n, check: actual === n, fn: () => { s.effort = n; S._focus = '[data-act="effortcycle"]'; render(); },
    }))], { label: 'Esfuerzo', w: 220 });
  };
  trasPintar(() => { document.querySelectorAll('.eff-c').forEach((b) => b.setAttribute('aria-haspopup', 'menu')); });

  if (typeof window !== 'undefined') {
    (window as any).__v13CheckVision = async (engine: string, texto: string, adjuntos: ChatAttachment[]) => {
      const blocks: MessageBlock[] = [];
      if (texto.length > 0) blocks.push({ kind: 'text', text: texto });
      for (const a of adjuntos) {
        if (a.kind === 'file') blocks.push({ kind: 'file', name: a.name, data: a.data });
        else if (a.kind === 'link') blocks.push({ kind: 'link', url: a.url });
      }
      if (!hasImageBlocks(blocks)) return { ok: true as const };
      const caps = await adapterCapabilities(engine);
      return validateBlocksForAdapter(blocks, caps);
    };
  }

  window.send = async function send() {
    let sid: string = S.session; const s = sid ? S.sessions[sid] : null; if (!s || !sid) return;
    const escrito = String(S.drafts[sid] ?? '').trim();
    // Los comandos de configuración se resuelven localmente, nunca como mensajes al agente.
    if (/^\/[a-z]+$/.test(escrito) && typeof window !== 'undefined' && window.slashItems) {
      const command = window.slashItems(escrito.slice(1)).find((item: any) => item.l === escrito && item.fn);
      if (command) {
        if (!command.ok) { toast(command.d); return; }
        S.drafts[sid] = ''; S._focus = '#composer'; render();
        const anchor = document.querySelector<HTMLElement>('#composer');
        if (anchor) command.fn(anchor);
        return;
      }
    }
    if (enviando.has(sid)) return;
    const chips = [...(S.chipsBy[sid] ?? [])];
    const { text: texto, attachments: adjuntos, blocks } = conReferencias(escrito, chips);
    if (!texto && !adjuntos.length) return;
    // Reserva antes del primer await: Intro/clic no pueden validar y enviar
    // dos veces el mismo borrador mientras se consultan las capacidades.
    enviando.add(sid);
    const original = sid;
    let retirado = false;
    try {
      if (typeof window !== 'undefined' && typeof (window as any).__v13CheckVision === 'function' && adjuntos.length > 0) {
        const engine = String(s.engine ?? s.provider ?? 'codex');
        const model = s.model;
        const check = await (window as any).__v13CheckVision(engine, texto, adjuntos);
        // Durante la consulta se puede editar el borrador o cambiar de modelo.
        // Ese contenido nuevo requiere su propia validación y no debe borrarse.
        const actuales = S.chipsBy[sid] ?? [];
        if (S.sessions[sid] !== s || String(S.drafts[sid] ?? '').trim() !== escrito
          || actuales.length !== chips.length || actuales.some((c: any, i: number) => c !== chips[i])
          || String(s.engine ?? s.provider ?? 'codex') !== engine || s.model !== model) return;
        if (check && !check.ok) {
          S.sendErr[sid] = true;
          toast(check.message || 'El adaptador actual no admite imágenes.');
          render();
          return;
        }
      }
      S.drafts[sid] = ''; S.chipsBy[sid] = []; S.sugg[sid] = null; S.improve[sid] = null; S.sendErr[sid] = false;
      retirado = true;
      S.scroll['thread-' + sid] = 1e9; (S.tail = S.tail || {})[sid] = true;
      EGG.sends[sid] = (EGG.sends[sid] || 0) + 1;
      if (EGG.sends[sid] === 10) setTimeout(() => toast('Décima pasada en esta sesión · el tejido ya se sostiene solo'), 700);
      // El compositor se vacía ya: el texto enviado no puede volver a enviarse.
      render();
      if (sid.startsWith('n')) {
        const borrador = sid;
        const nueva = await crearReal(borrador);
        if (!nueva) throw new Error('No se pudo crear la sesión.');
        sid = nueva;
      }
      let c = conv(sid);
      if (!c) { await asegurar(sid); c = conv(sid); }
      if (!c) throw new Error('No se pudo abrir la conversación.');
      const esfuerzo = ESFUERZO[S.sessions[sid].effort] ?? null;
      const envio = blocks ? c.enviar(texto, esfuerzo, null, adjuntos, blocks) : c.enviar(texto, esfuerzo, null, adjuntos);
      enviando.delete(original);
      await envio;
      if (c.e.error) throw new Error(c.e.error);
    } catch (err) {
      if (retirado) {
        S.drafts[sid] = [escrito, S.drafts[sid]].filter(Boolean).join('\n\n');
        S.chipsBy[sid] = [...chips, ...(S.chipsBy[sid] ?? [])];
      }
      S.sendErr[sid] = true; toast(`No se pudo enviar: ${err}`); render();
    } finally {
      enviando.delete(original);
    }
  };

  window.stopStream = function stopStream(sid: string) { void conv(sid)?.interrumpir(); };

  window.sessState = function sessState(s: any) {
    const c = conv(s.id);
    if (c?.e.pendientes.length) return 'perm';
    if (S.streams[s.id]) return 'run';
    return s.state;
  };

  const responder = (el: HTMLElement, decision: (sel: string) => Decision) => {
    const sec = el.closest('section.perm') as HTMLElement | null;
    const id = sec?.dataset.perm ?? Object.keys(S.perms).find((k) => S.perms[k].state === 'pending');
    const p = id ? S.perms[id] : null; if (!p?.requestId) return;
    const sel = (sec?.querySelector('#permscope') as HTMLSelectElement | null)?.value ?? p.scopeSel ?? 'once';
    p.scopeSel = sel;
    const c = [...convs.values()].find((x) => x.id === p.conv);
    const d = decision(sel);
    void c?.responder(p.requestId, d).then(() => {
      if (c.e.pendientes.some((x) => x.requestId === p.requestId)) return;
      const actual = S.perms[id!] ?? p;
      actual.state = d === 'decline' ? 'denied' : 'allowed'; actual.at = hhmm(Date.now());
      resueltos.set(id!, { sid: actual.session, llegada: actual.llegada ?? Date.now(), p: actual });
      volcar(actual.session, c); pintarPronto();
    });
  };
  ACT.permallow = (el) => responder(el, (sel) => (sel === 'session' ? 'acceptForSession' : 'accept'));
  ACT.permdeny = (el) => responder(el, () => 'decline');
  ACT.permrefresh = () => { void recargarCatalogo(); };

  // Tarjeta de permiso: mismo marcado que el Artifact, con los datos de la petición.
  window.renderPerm = function renderPerm(p: any) {
    if (!p) return '';
    const stale = p.state === 'stale';
    const head = `<div class="perm-h">${icon('lock')}<div style="flex:1"><div class="t">${esc(p.proveedor)} solicita ${esc(p.verb)} en ${esc(p.project)}</div><div class="s">${esc(p.agent)} · ${esc(p.titulo)}</div></div></div>`;
    const grid = `<dl class="perm-grid"><dt>Proyecto</dt><dd>${esc(p.project)} · <span class="mono">${esc(p.branch)}</span> · ${esc(p.wt)}</dd><dt>${p.esComando ? 'Comando' : 'Archivos'}</dt><dd>${p.files.map((f: string) => `<span class="mono">${esc(f)}</span>`).join('<br>')}</dd><dt>Alcance</dt><dd>${esc(p.scope)}</dd><dt>Consecuencia</dt><dd>${esc(p.consequence)}</dd><dt>Permiso efectivo</dt><dd>${esc(p.modo)}</dd></dl>`;
    const diff = p.diff.length ? `<div class="perm-diff">${p.diff.map((l: string) => `<div style="${l[0] === '+' ? 'background:var(--add-bg)' : ''}">${esc(l)}</div>`).join('')}</div>` : '';
    let acts;
    if (p.state === 'pending' || p.state === 'requesting' || stale) {
      const pend = p.state === 'requesting';
      acts = `<div class="perm-acts" role="group" aria-label="Decisión de permiso">
      <label class="perm-scope"><select id="permscope" data-fid="permscope" style="height:26px;border:1px solid var(--ctrl);border-radius:6px;background:var(--raised);font-size:12px;padding:0 6px">
        <option value="once" ${p.scopeSel !== 'session' ? 'selected' : ''}>Solo esta ejecución</option><option value="session" ${p.scopeSel === 'session' ? 'selected' : ''}>Esta sesión · regla revocable</option></select></label>
      <span class="grow"></span>
      <button class="btn sm" data-act="permdeny" ${pend ? 'disabled' : ''}>Rechazar</button>
      <button class="btn sm primary ${pend ? 'pending' : ''}" data-act="permallow" ${pend ? 'disabled' : ''}>${pend ? '<span class="spin"></span> Solicitando…' : p.scopeSel === 'session' ? 'Permitir en esta sesión' : 'Permitir una vez'}</button>
    </div>`;
    } else if (p.state === 'allowed') acts = `<div class="perm-acts">${icon('check')}<span>Permitido ${p.scopeSel === 'session' ? 'en esta sesión · regla revocable en Ajustes' : 'una vez'} · <span class="num">${esc(p.at)}</span></span></div>`;
    else acts = `<div class="perm-acts">${icon('x')}<span>Rechazado por ti · <span class="num">${esc(p.at)}</span> · la ejecución se detuvo en este paso</span></div>`;
    const hecho = ['allowed', 'denied'].includes(p.state);
    return `<section class="perm ${hecho ? 'done' : ''}" data-perm="${esc(p.id)}" aria-label="Solicitud de permiso">${head}${hecho ? '' : grid + diff}${acts}</section>`;
  };

  // Renombrar y archivar van al núcleo.
  const renombrar = window.commitRename;
  window.commitRename = function commitRename(v: string) {
    const id = S.renaming; const n = numSesion(id);
    renombrar(v);
    if (n != null && v.trim()) void sesionesApi.rename(n, v.trim()).catch((err) => toast(`No se pudo renombrar: ${err}`));
  };
  window.archiveSession = function archiveSession(id: string) {
    const s = S.sessions[id]; const n = numSesion(id);
    if (n == null) { delete S.sessions[id]; if (S.session === id) S.session = null; render(); return; }
    void sesionesApi.close(n).then(() => {
      convs.get(id)?.desmontar(); convs.delete(id);
      if (S.session === id) { const next = Object.values(S.sessions).find((x: any) => x.project === s.project && x.kind !== 'pm' && x.id !== id) as any; S.session = next?.id ?? null; }
      toast(`«${s.title}» cerrada · el historial se conserva en el proveedor`);
      return recargarCatalogo();
    }, (err) => toast(`No se pudo cerrar: ${err}`));
  };

  // Una sesión que desaparece del catálogo deja de escucharse.
  window.addEventListener('filigranas:catalogo', () => {
    for (const [sid, c] of convs) {
      const vivo = S.sessions[sid];
      if (!vivo) { c.desmontar(); convs.delete(sid); continue; }
      if ((vivo.provider === 'codex') !== (c instanceof Coordinador)) { c.desmontar(); convs.delete(sid); delete S.streams[sid]; continue; }
      const core = sesionCore(sid); if (core && c instanceof Conversacion) c.actualizarSesion(core);
      volcar(sid, c, visibles().includes(sid));
    }
  });
  void M;
}
