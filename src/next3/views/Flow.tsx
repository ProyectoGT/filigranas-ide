// Flow: Lista (registro), Flujo (una fila por papel sobre las horas), Árbol (o mapa) y Especificación.
// Todo sale del mismo dominio del proyecto activo. En modo real no inventa decisiones, ramas ni identificadores.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import type { Task } from '../types';
import { requestSplitSession } from '../data/chatSplits';
import { insertInto } from '../data/composer';
import { buildHilosFlowDomain, resolveNodeNavigation, resolveSplitNavigation, type HiloArtifactNode, type HiloTreeNode } from '../data/hilosFlow';
import { registroDe, urgente } from '../data/registro';
import { Estado, nombreEstado } from '../ui/Estado';
import { CIcon, Icon } from '../ui/Icon';
import { menuEn, type Accion } from '../ui/Menu';
import { CuerpoTarea, FichaArtifact, FichaHilo, FichaTarea, entradaDe, reintentar, type Foco, type Ir } from './FlowFicha';
import { Registro } from './Registro';
import { SpecView } from './Spec';

const PAPELES: [string, string][] = [['orquestador', 'Orquestador'], ['planificador', 'Planificador'], ['programador', 'Programador'], ['tester', 'Tester'], ['documentador', 'Documentador'], ['auditor', 'Auditor'], ['jev', 'Jev'], ['larry', 'Larry']];
const T_MIN = -160, T_MAX = 40, HORAS = 28, TU = 30, FILA = 30, BARRA_MIN = 26;
const VISTAS = [['lista', 'Lista'], ['flujo', 'Flujo'], ['arbol', 'Árbol'], ['spec', 'Especificación']] as const;
const hhmm = (min: number) => new Date(Date.now() + min * 6e4).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const pct = (min: number) => (Math.max(T_MIN, Math.min(T_MAX, min)) - T_MIN) / (T_MAX - T_MIN) * 100;
const tono = (s: Task['state']) => ({ done: 'hecha', running: 'marcha', waiting: 'espera', blocked: 'espera', error: 'error', idle: 'no' })[s];

/** El título que no cabe se desplaza mientras se señala, sin salir de su recuadro. */
function rodar(e: { currentTarget: HTMLElement }) {
  const b = e.currentTarget, t = b.querySelector<HTMLElement>('.ct');
  if (!t || b.classList.contains('corre') || t.scrollWidth <= t.parentElement!.clientWidth + 1) return;
  b.classList.add('corre');
  const d = t.offsetWidth + 28;
  t.style.setProperty('--d', -d + 'px'); t.style.setProperty('--t', d / 45 + 's');
}
const parar = (e: { currentTarget: HTMLElement }) => { if (!e.currentTarget.matches(':hover, :focus-visible')) e.currentTarget.classList.remove('corre'); };

export function Flow(p: { app: App }) {
  const a = p.app, reg = registroDe(a);
  const [foco, setFoco] = createSignal<Foco | null>(null);
  const [zoom, setZoom] = createSignal(1);
  const [ancho, setAncho] = createSignal(900);
  const [git, setGit] = createSignal(false);
  let raiz!: HTMLDivElement, linea: HTMLDivElement | undefined;

  const domain = createMemo(() => buildHilosFlowDomain({
    projectId: a.projectId(), activeSessionId: a.sessionId(), sessions: a.w.sessions ?? [], tasks: a.w.tasks ?? [], artifacts: a.w.artifacts ?? [], agents: a.w.agents ?? [],
    real: a.real, dev: import.meta.env.DEV, sync: a.w.sync,
  }));
  const tasks = createMemo(() => domain().tasks);
  const vista = () => a.modes.flowView;
  const ver = (v: typeof a.modes.flowView) => { setFoco(null); a.setModes('flowView', v); };
  const agente = (lane: string) => a.w.agents?.find(g => g.id === lane);
  const papel = (lane: string) => (a.real ? agente(lane)?.name : PAPELES.find(x => x[0] === lane)?.[1] ?? agente(lane)?.name) ?? 'Sin asignar';
  const nowMin = () => a.now() * (2.5 / 60);
  // Lo pendiente aún no ha empezado: va siempre después de «ahora», aunque se anotara antes.
  const ini = (t: Task) => (t.state === 'idle' ? Math.max(t.start, nowMin() + 4) : t.start);
  const fin = (t: Task) => Math.max(ini(t), t.end ?? (t.state === 'running' || t.state === 'blocked' || t.state === 'waiting' ? nowMin() : t.state === 'idle' ? T_MAX - 2 : t.start + 12));

  const enfocar = (f: Foco | null) => {
    if (!f) { setFoco(null); return; }
    const nav = resolveNodeNavigation(f, domain());
    if (!nav) return;
    if (nav.kind === 'task') a.setModes('task', nav.taskId);
    setFoco(f);
  };
  // Otra pantalla puede pedir una tarea concreta.
  createEffect(on(() => a.modes.task, id => { if (domain().taskById.has(id)) setFoco({ kind: 'task', id }); }, { defer: true }));
  createEffect(on(a.projectId, () => setFoco(null), { defer: true }));

  const abrir = (sid: string) => { const n = resolveNodeNavigation({ kind: 'session', id: sid }, domain()); if (n?.kind === 'session') void a.openSession(n.sessionId, n.projectId); };
  const alLado = (f: Foco) => { const n = resolveSplitNavigation(f, domain()); if (!n) return; requestSplitSession(n.projectId, n.sessionId); if (a.home()) a.conversation(); };
  const studio = (id: string) => { const n = resolveNodeNavigation({ kind: 'artifact', id }, domain()); if (n?.kind !== 'artifact') return; a.setModes('studio', n.artifactId); a.openTool(n.tool); };
  const copiar = (id: string) => void navigator.clipboard.writeText(id).then(() => a.toast({ tone: 'ok', title: id + ' copiado' }), () => a.toast({ tone: 'bad', title: 'No se ha podido copiar' }));

  const acciones = (f: Foco): Accion[] => {
    if (f.kind === 'artifact') return [{ icono: 'studio', nombre: 'Abrir en Studio', hacer: () => studio(f.id) }];
    const l: Accion[] = [], n = resolveSplitNavigation(f, domain());
    if (n) l.push({ icono: 'chat', nombre: 'Abrir conversación', hacer: () => abrir(n.sessionId) },
      { icono: 'split-row', nombre: 'Abrir al lado', datos: { 'open-split': f.kind, 'open-split-view': vista(), 'session-id': n.sessionId, ...(f.kind === 'task' ? { 'task-id': f.id } : {}) }, hacer: () => alLado(f) });
    if (f.kind === 'session') return l;
    const t = domain().taskById.get(f.id)!, e = entradaDe(a, f.id);
    if (t.state === 'error' || t.phase === 'paused_quota') l.push({ icono: 'retry', nombre: 'Reintentar', desactivada: a.real && !!t.retryBlock, hacer: () => reintentar(a, t) });
    if (e && reg.ajustes().repository && (!e.issue || e.issue.estado === 'descartada')) l.push({ icono: 'issue', nombre: 'Crear issue', hacer: () => { ver('lista'); reg.setPedida(e.id); } });
    if (e) l.push({ icono: 'bandera', nombre: urgente(e) ? 'Quitar urgente' : 'Marcar urgente', hacer: () => void reg.cambiar(e, { priority: urgente(e) ? 'normal' : 'urgent' }) });
    l.push({ icono: 'copy', nombre: 'Copiar número', hacer: () => copiar(f.id) });
    return l;
  };
  const menu = (e: MouseEvent, f: Foco) => { enfocarSinTapar(f); menuEn(e, acciones(f)); };
  // En un panel estrecho la ficha lo ocupa entero: el clic derecho solo señala.
  const enfocarSinTapar = (f: Foco) => { if (!estrecho()) enfocar(f); };
  const ir: Ir = { dominio: domain, papel, enfocar, abrir, alLado, acciones };

  onMount(() => { const ro = new ResizeObserver(() => { if (raiz.clientWidth) setAncho(raiz.clientWidth); }); ro.observe(raiz); onCleanup(() => ro.disconnect()); });
  const estrecho = () => ancho() <= 640;
  const tapada = () => estrecho() && (vista() === 'lista' ? reg.abierta() : vista() !== 'spec' && !!foco());

  // Filas: las tareas de un papel que coinciden en el tiempo se reparten para no pisarse.
  const filas = createMemo(() => {
    const ids = a.real ? [...new Set(tasks().map(t => t.lane))].map(l => [l, papel(l)] as [string, string]) : PAPELES.filter(([id]) => tasks().some(t => t.lane === id));
    const minimo = BARRA_MIN / Math.max(1, (ancho() - 112) * zoom()) * (T_MAX - T_MIN), tareas = new Map<string, number>();
    let y = HORAS + TU;
    const carriles = ids.map(([id, nombre]) => {
      const hasta: number[] = [], top = y;
      for (const t of tasks().filter(z => z.lane === id).sort((m, n) => ini(m) - ini(n))) {
        let r = hasta.findIndex(u => u <= ini(t)); if (r < 0) r = hasta.length;
        hasta[r] = Math.max(fin(t), ini(t) + minimo) + .5;
        tareas.set(t.id, top + r * FILA + 7);
      }
      const alto = Math.max(1, hasta.length) * FILA + 8;
      y += alto;
      return { id, nombre, top, alto };
    });
    return { carriles, tareas, alto: y };
  });
  const cadena = createMemo(() => {
    const f = foco(), l: { de: Task; a: Task }[] = [];
    if (f?.kind !== 'task') return l;
    for (const t of tasks()) for (const d of t.deps) { const x = domain().taskById.get(d); if (x && (t.id === f.id || d === f.id)) l.push({ de: x, a: t }); }
    return l;
  });
  const trazo = (c: { de: Task; a: Task }) => {
    const x1 = pct(fin(c.de)), x2 = pct(ini(c.a)), m = x2 > x1 + 1 ? x2 - .8 : Math.min(x1, x2) - .8, y = (t: Task) => (filas().tareas.get(t.id) ?? 0) + 12;
    return `M${x1} ${y(c.de)}H${Math.max(m, x1)}V${y(c.a)}H${x2}`;
  };
  const elegida = (kind: Foco['kind'], id: string) => foco()?.kind === kind && foco()?.id === id;
  const irAhora = () => linea?.scrollTo({ left: linea.scrollWidth * pct(nowMin()) / 100 - linea.clientWidth / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  const Cuenta = () => <For each={[['waiting', 'Te esperan'], ['error', 'Con error'], ['running', 'En marcha'], ['done', 'Hechas']] as const}>{([s, n]) => (
    <span class="su" data-n={n} data-cuenta={s}><Estado state={s} /><span class="num2">{tasks().filter(t => t.state === s || (s === 'waiting' && t.state === 'blocked')).length}</span></span>
  )}</For>;
  const Ib = (q: { icono: string; nombre: string; on?: boolean; hacer: () => void }) => <button class="ib" classList={{ on: q.on }} aria-pressed={q.on} data-n={q.nombre} aria-label={q.nombre} onClick={() => q.hacer()}><Icon name={q.icono} size={16} /></button>;

  const Linea = () => (
    <div class="ti" data-hilos-view="flujo">
      <div class="ti-n" style={{ height: filas().alto + 'px' }}>
        <div style={{ top: HORAS + 'px', height: TU + 'px' }}>Tú</div>
        <For each={filas().carriles}>{c => <div style={{ top: c.top + 'px', height: c.alto + 'px' }} data-n={[c.nombre, agente(c.id)?.model].filter(Boolean).join(' · ')}><span>{c.nombre}</span></div>}</For>
      </div>
      <div class="tv" ref={el => { linea = el; }} tabindex="0" role="group" aria-label="Línea de tiempo">
        <div class="tw" style={{ width: zoom() * 100 + '%', height: filas().alto + 'px' }}>
          <For each={[-150, -120, -90, -60, -30, 30]}>{m => <i class="ho" style={{ left: pct(m) + '%' }}><span>{hhmm(m)}</span></i>}</For>
          <For each={filas().carriles}>{c => <i class="se2" style={{ top: c.top + 'px' }} />}</For>
          <svg viewBox={`0 0 100 ${filas().alto}`} preserveAspectRatio="none" style={{ height: filas().alto + 'px' }} aria-hidden="true"><For each={cadena()}>{c => <path data-dep={c.de.id + '>' + c.a.id} d={trazo(c)} />}</For></svg>
          <For each={domain().decisions}>{t => {
            const falta = () => t.state === 'blocked' || t.state === 'waiting';
            const nombre = () => (falta() ? (t.state === 'blocked' ? 'Un permiso' : 'Una decisión') : 'Aceptaste ' + t.title);
            return <button class="de2" style={{ left: pct(fin(t)) + '%', top: HORAS + 4 + 'px' }} data-decision-id={t.id} data-n={`${nombre()} · ${hhmm(fin(t))}`} aria-label={`${nombre()}: ${t.title}`} onClick={() => enfocar({ kind: 'task', id: t.id })}><Estado state={falta() ? 'waiting' : 'done'} /></button>;
          }}</For>
          <For each={tasks()}>{t => (
            <button class={'ba e-' + tono(t.state)} classList={{ on: elegida('task', t.id) }} data-hilo-graph-node="task" data-task-id={t.id} data-session-id={t.sessionId ?? ''}
              style={{ left: pct(ini(t)) + '%', width: pct(fin(t)) - pct(ini(t)) + '%', top: filas().tareas.get(t.id) + 'px' }} data-n={`${t.title} · ${t.state === 'idle' ? 'pendiente' : nombreEstado(t.state)}`}
              onMouseEnter={rodar} onFocus={rodar} onMouseLeave={parar} onBlur={e => e.currentTarget.classList.remove('corre')}
              onClick={() => enfocar({ kind: 'task', id: t.id })} onContextMenu={e => menu(e, { kind: 'task', id: t.id })}>
              <span class="ba-c"><Show when={t.state !== 'idle'}><Estado state={t.state} size={13} /></Show><span class="cw"><b class="ct" data-t={t.title}>{t.title}</b></span></span>
            </button>
          )}</For>
          <i class="ahora" style={{ left: pct(nowMin()) + '%' }}><span>{hhmm(nowMin())}</span></i>
        </div>
      </div>
    </div>
  );

  // Git con las mismas horas. En real sale del repositorio; sin él no se enseña.
  type Rama = { nombre: string; de?: string; commits: { m: number; de: string }[]; pr?: { n: number | string; m: number; de: string } };
  const ramas = createMemo((): { ramas: Rama[]; ci: [string, string][] } => {
    if (!a.real) return {
      ramas: [{ nombre: 'main', commits: [-150, -60, -40].map(m => ({ m, de: 'Commit' })) }, { nombre: 'sesion/permisos', commits: [-80, -52, -41].map(m => ({ m, de: 'Commit' })), pr: { n: 147, m: -34, de: 'PR 147, borrador' } }],
      ci: [['linux', 'ok'], ['macos', 'ok'], ['lint', 'ok'], ['audit', 'bad']],
    };
    const g = a.w.git;
    if (!g) return { ramas: [], ci: [] };
    const cs = (a.w.commits ?? []).map(c => ({ m: Math.round((Date.parse((c as { date?: string }).date ?? '') - Date.now()) / 6e4), de: `${c.sha} ${c.msg}`, local: c.state === 'local' })).filter(c => c.m >= T_MIN && c.m <= T_MAX);
    const pr = (a.w.prs ?? []).find(x => x.branch === g.branch && x.state !== 'merged' && x.state !== 'closed');
    return {
      ramas: [{ nombre: g.upstream || 'remoto', de: g.behind ? `${g.behind} por detrás` : 'al día', commits: cs.filter(c => !c.local) },
        { nombre: g.branch || 'rama', de: `${g.ahead ?? 0} por delante`, commits: cs.filter(c => c.local), pr: pr && { n: pr.n, m: -20, de: 'PR ' + pr.n } }],
      ci: (pr?.checks ?? []) as [string, string][],
    };
  });
  const Git = () => (
    <Show when={ramas().ramas.length}>
      <button class="hg2" aria-expanded={git()} onClick={() => setGit(v => !v)}><Icon name="branch" size={14} />Git<Icon name="chevron" size={12} /></button>
      <Show when={git()}><div class="gt">
        <For each={ramas().ramas}>{r => <div class="gl"><span class="mono" data-n={[r.nombre, r.de].filter(Boolean).join(' · ')}>{r.nombre}</span><div class="gw">
          <For each={r.commits}>{c => <i style={{ left: pct(c.m) + '%' }} data-n={`${c.de} · ${hhmm(c.m)}`} />}</For>
          <Show when={r.pr}>{x => <button class="pr2" style={{ left: pct(x().m) + '%' }} data-n={x().de} onClick={() => a.openTool('entrega')}>#{x().n}</button>}</Show>
        </div></div>}</For>
        <Show when={ramas().ci.length}><div class="gl"><span class="mono">CI</span><div class="cis"><For each={ramas().ci}>{([n, s]) => <span><Estado state={s === 'ok' ? 'done' : s === 'bad' ? 'error' : 'running'} size={13} />{n}</span>}</For></div></div></Show>
      </div></Show>
    </Show>
  );

  const FilaTarea = (q: { t: Task; suelta?: boolean }) => (
    <button class="ar" classList={{ on: elegida('task', q.t.id), suelta: q.suelta }} data-hilo-tree-node="task" data-task-id={q.t.id} data-session-id={q.t.sessionId ?? ''} data-n={`${q.suelta ? 'Tarea sin sesión' : 'Tarea'} · ${q.t.state === 'idle' ? 'pendiente' : nombreEstado(q.t.state)}`}
      onClick={() => enfocar({ kind: 'task', id: q.t.id })} onContextMenu={e => menu(e, { kind: 'task', id: q.t.id })}><Icon name="tarea" size={14} /><span class="n">{q.t.title}</span><Show when={q.suelta}><span class="qa2">{papel(q.t.lane)}</span></Show><Estado state={q.t.state} size={13} /></button>
  );
  const FilaArtifact = (q: { x: HiloArtifactNode }) => (
    <button class="ar" classList={{ on: elegida('artifact', q.x.id) }} data-hilo-tree-node="artifact" data-artifact-id={q.x.id} data-n={q.x.kind} onClick={() => enfocar({ kind: 'artifact', id: q.x.id })}><CIcon name="studio" size={14} /><span class="n">{q.x.name}</span><span class="qa2 mono">{q.x.versions.at(-1)}</span></button>
  );
  const Rama = (q: { n: HiloTreeNode }) => {
    const suyos = () => domain().artifacts.filter(x => x.ownerSessionId === q.n.id);
    return <>
      <button class="ar h" classList={{ on: elegida('session', q.n.id) }} data-hilo-tree-node="session" data-session-id={q.n.id} data-depth={q.n.depth} data-root-id={q.n.rootId} data-n={`${q.n.session.agent} · ${nombreEstado(q.n.session.state)}`}
        onClick={() => enfocar({ kind: 'session', id: q.n.id })} onContextMenu={e => menu(e, { kind: 'session', id: q.n.id })}><Estado state={q.n.session.state} /><span class="n">{q.n.session.title}</span><span class="qa2">{q.n.session.agent}</span></button>
      <Show when={q.n.delegations.length || suyos().length || q.n.children.length}><div class="ram">
        <For each={q.n.delegations}>{t => <FilaTarea t={t} />}</For><For each={suyos()}>{x => <FilaArtifact x={x} />}</For><For each={q.n.children}>{x => <Rama n={x} />}</For>
      </div></Show>
    </>;
  };
  const Arbol = () => (
    <div class="arb" data-hilos-view="arbol">
      <For each={domain().roots}>{n => <Rama n={n} />}</For>
      <For each={domain().artifacts.filter(x => !x.ownerSessionId)}>{x => <FilaArtifact x={x} />}</For>
      <For each={domain().unlinkedTasks}>{t => <FilaTarea t={t} suelta />}</For>
    </div>
  );

  const Mapa = () => {
    const W = 190, H = 34, X = 226, Y = 46;
    const m = createMemo(() => {
      const d = domain(), pos = new Map(d.flatTree.map((n, i) => [n.id, { x: n.depth * X, y: i * Y }])), hondo = Math.max(-1, ...d.flatTree.map(n => n.depth));
      const arts = d.artifacts.map((x, i) => ({ x, px: (hondo + 1) * X, py: i * Y }));
      const une = (o: { x: number; y: number } | undefined, x: number, y: number) => (o ? `M${o.x + W} ${o.y + H / 2}H${x - 18}V${y + H / 2}H${x}` : '');
      return { d, pos, arts, une, w: (hondo + (arts.length ? 1 : 0)) * X + W, h: Math.max(d.flatTree.length, arts.length) * Y };
    });
    return (
      <div class="mp" data-hilos-view="mapa" tabindex="0" role="group" aria-label="Mapa de hilos"><div style={{ width: m().w + 'px', height: m().h + 'px' }}>
        <svg width={m().w} height={m().h} aria-hidden="true">
          <For each={m().d.flatTree.filter(n => n.parentId)}>{n => <path data-hilo-edge="hierarchy" data-from={n.parentId!} data-to={n.id} d={m().une(m().pos.get(n.parentId!), m().pos.get(n.id)!.x, m().pos.get(n.id)!.y)} />}</For>
          <For each={m().arts.filter(x => x.x.ownerSessionId)}>{x => <path data-hilo-edge="artifact" data-from={x.x.ownerSessionId!} data-to={x.x.id} d={m().une(m().pos.get(x.x.ownerSessionId!), x.px, x.py)} />}</For>
        </svg>
        <For each={m().d.flatTree}>{n => <button class="nodo" classList={{ on: elegida('session', n.id) }} style={{ left: m().pos.get(n.id)!.x + 'px', top: m().pos.get(n.id)!.y + 'px' }} data-hilo-graph-node="session" data-session-id={n.id} data-depth={n.depth} data-n={`${n.session.agent} · ${nombreEstado(n.session.state)}`}
          onClick={() => enfocar({ kind: 'session', id: n.id })} onContextMenu={e => menu(e, { kind: 'session', id: n.id })}><Estado state={n.session.state} /><span class="n">{n.session.title}</span></button>}</For>
        <For each={m().arts}>{x => <button class="nodo" classList={{ on: elegida('artifact', x.x.id) }} style={{ left: x.px + 'px', top: x.py + 'px' }} data-hilo-graph-node="artifact" data-artifact-id={x.x.id} data-n={[x.x.kind, x.x.versions.at(-1)].filter(Boolean).join(' · ')} onClick={() => enfocar({ kind: 'artifact', id: x.x.id })}><CIcon name="studio" size={14} /><span class="n">{x.x.name}</span></button>}</For>
      </div></div>
    );
  };

  // La conversación donde se prepara el plan todavía no es un plan: sin tareas, Flujo sigue ofreciendo «Planificar».
  const hay = () => tasks().length > 0 || (vista() !== 'flujo' && (domain().flatTree.length > 0 || domain().artifacts.length > 0));
  /** Abre una conversación con el encargo escrito; no envía nada. */
  let preparando = false;
  const preparar = async (titulo: string, texto: string) => {
    if (preparando || !a.api.createSession) return;
    preparando = true;
    try {
      const pid = a.projectId(), sid = await a.api.createSession(pid, titulo);
      if (!sid) return;
      insertInto(sid, texto);
      for (let i = 0; i < 40 && !a.w.sessions.some(s => s.id === sid); i++) await new Promise(r => setTimeout(r, 25));
      if (a.projectId() === pid) await a.openSession(sid, pid);
    } finally { preparando = false; }
  };
  const senal = (v: string) => { const d = domain(); return v === 'flujo' ? `${tasks().length} tareas · ${filas().carriles.length} papeles` : v === 'arbol' ? `${d.flatTree.length} hilos · ${d.artifacts.length} artifacts` : undefined; };

  return (
    <div class="tool flow" data-project-id={domain().projectId} data-tapa={tapada() ? '' : undefined} ref={raiz}>
      <nav class="fl-pes" aria-label="Vistas de Flow">
        <For each={VISTAS}>{([v, n]) => { const on = () => vista() === v || (v === 'arbol' && vista() === 'mapa'); return <button classList={{ on: on() }} aria-pressed={on()} data-n={senal(v)} onClick={() => ver(v)}>{n}</button>; }}</For>
      </nav>
      <Show when={vista() === 'lista'}><Registro app={a} cuerpo={id => <Show when={tasks().find(t => t.id === id)}>{t => <CuerpoTarea app={a} t={t()} ir={{ ...ir, enfocar: f => { a.setModes('flowView', f?.kind === 'session' ? 'arbol' : 'flujo'); enfocar(f); } }} />}</Show>} /></Show>
      <Show when={vista() === 'spec'}><SpecView empezar={() => void preparar('Especificación', 'Quiero escribir la especificación de este proyecto. Antes de escribir nada, pregúntame lo que necesites saber. Después propón los requisitos con sus criterios y espera mi visto bueno.')} /></Show>
      <Show when={vista() !== 'lista' && vista() !== 'spec'}>
        <Show when={!domain().stale} fallback={<div class="vacia" data-flow-stale="true"><span>Sincronizando {a.project()?.name ?? 'proyecto'}…</span></div>}>
          <Show when={hay()} fallback={<div class="vacia"><button class="bt-l ya" data-n="Te pregunta antes de repartir nada" onClick={() => void preparar('Plan', 'Quiero planificar este proyecto. Antes de repartir nada, pregúntame lo que necesites saber y dame opciones. Después propón un plan con sus tareas y espera mi visto bueno.')}><CIcon name="flow" size={15} />Planificar</button></div>}>
            <div class="reg">
              <div class="reg-p">
                <div class="fr"><Cuenta /><span class="esp" />
                  <Show when={vista() === 'flujo'} fallback={<><Ib icono="lista2" nombre="Ver como lista" on={vista() === 'arbol'} hacer={() => ver('arbol')} /><Ib icono="mapa" nombre="Ver como mapa" on={vista() === 'mapa'} hacer={() => ver('mapa')} /></>}>
                    <Ib icono="menos" nombre="Alejar" hacer={() => setZoom(z => Math.max(1, z - .5))} /><Ib icono="mas2" nombre="Acercar" hacer={() => setZoom(z => Math.min(3, z + .5))} /><Ib icono="ajusta" nombre="Ajustar al ancho" on={zoom() === 1} hacer={() => setZoom(1)} /><Ib icono="ahora" nombre="Ir a ahora" hacer={irAhora} />
                  </Show>
                </div>
                <div class="fl-c"><Show when={vista() === 'flujo'} fallback={<Show when={vista() === 'mapa'} fallback={<Arbol />}><Mapa /></Show>}><Linea /><Git /></Show></div>
              </div>
              <Show when={foco()?.kind === 'task' && tasks().find(t => t.id === foco()!.id)}>{t => <FichaTarea app={a} t={t() as Task} ir={ir} />}</Show>
              <Show when={foco()?.kind === 'session' && foco()!.id}>{id => <FichaHilo sid={id() as string} ir={ir} />}</Show>
              <Show when={foco()?.kind === 'artifact' && domain().artifactById.get(foco()!.id)}>{x => <FichaArtifact app={a} art={x() as HiloArtifactNode} ir={ir} studio={studio} />}</Show>
            </div>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
