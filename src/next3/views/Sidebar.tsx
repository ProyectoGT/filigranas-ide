// Columna izquierda: Inicio, proyectos, sesiones e hilos, buscador y Ajustes.
// Redimensionable (arrastrando el borde) y plegable (⌘\).
import { For, Show, createMemo, createSignal } from 'solid-js';
import { api as ipcApi } from '../../ipc';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { nextTheme, themeLabel, type Session } from '../types';
import { Glyph } from '../ui/Glyph';
import { CIcon, Icon } from '../ui/Icon';
import { Estado, nombreEstado, urgencia } from '../ui/Estado';
import { Mas, menuEn, menuDe, type Accion } from '../ui/Menu';
import { registroDe } from '../data/registro';
import { accionesSesion, renombrando, setRenombrando } from '../data/accionesSesion';
import { engineLabel } from '../data/sessionConfig';
import { restaurarSesion } from '../data/triage';
import { clonarProyecto, elegirRaizProyectos } from '../data/projects';
import { Pulso } from './Pulso';
import { combo } from '../ui/WindowChrome';

/** `autofocus` no actúa en nodos insertados después de cargar la página. */
const focusIn = (el: HTMLInputElement) => queueMicrotask(() => el.focus());

/** Marca de estado: punto que respira (activo), anillo ámbar (espera), rojo (error), check fino (hecho). */
export function Mark(p: { state: string }) { return <span class={'mark mark-' + p.state} aria-label={p.state} />; }

export function Sidebar(p: { app: App }) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [openP, setOpenP] = createSignal<Record<string, boolean>>({ fil: true });
  const [openS, setOpenS] = createSignal<Record<string, boolean>>({});
  const [newIn, setNewIn] = createSignal<string | null>(null);
  let dir!: HTMLInputElement;
  // Los proyectos son las carpetas de una raíz: se elige la raíz, se clona dentro o se crea uno nuevo.
  const pickRoot = () => { void elegirRaizProyectos(); };
  const clone = (address: string) => { void clonarProyecto(address); };

  // Modo real: triaje de sesiones. Lo que te espera primero; lo ya entregado, plegado en «Archivadas».
  const ORDER = { atencion: 0, trabajando: 1, reposo: 2, archivo: 3 } as const;
  const roots = (pid: string) => {
    const l = a.w.sessions.filter(s => s.projectId === pid && !s.parentId && !(a.real && s.group === 'archivo'));
    return a.real ? [...l].sort((x, y) => ORDER[x.group ?? 'reposo'] - ORDER[y.group ?? 'reposo']) : l;
  };
  const archived = (pid: string) => a.real ? a.w.sessions.filter(s => s.projectId === pid && !s.parentId && s.group === 'archivo') : [];
  const [showArch, setShowArch] = createSignal<Record<string, boolean>>({});
  const [showArchProj, setShowArchProj] = createSignal(false);
  const [demoArchProj, setDemoArchProj] = createSignal<Record<string, boolean>>({});
  const [busyProj, setBusyProj] = createSignal<string | null>(null);
  const visibleProjects = createMemo(() => a.real ? a.w.projects : a.w.projects.filter(pr => !demoArchProj()[pr.id]));
  const archivedProjects = createMemo(() =>
    a.real
      ? appState.projects.filter(p => p.archived).map(p => ({ id: p.path, name: p.name }))
      : a.w.projects.filter(pr => demoArchProj()[pr.id]).map(pr => ({ id: pr.id, name: pr.name })),
  );
  async function setProjectArchived(id: string, name: string, flag: boolean) {
    if (busyProj() === id) return;
    if (!a.real) {
      const wasActive = flag && a.projectId() === id;
      setDemoArchProj(o => ({ ...o, [id]: flag }));
      if (wasActive) {
        const next = a.w.projects.find(pr => pr.id !== id && !demoArchProj()[pr.id]);
        if (next) a.setProject(next.id);
      }
      a.toast({ tone: 'ok', title: flag ? 'Proyecto archivado' : 'Proyecto restaurado', detail: name });
      return;
    }
    setBusyProj(id);
    try {
      const wasActive = flag && a.projectId() === id;
      const ws = await ipcApi.setArchived(id, flag);
      await appActions.loadWorkspace();
      if (wasActive) {
        const next = ws.projects.find(p => !p.archived && p.path !== id);
        if (next) a.setProject(next.path);
      }
      a.toast({ tone: 'ok', title: flag ? 'Proyecto archivado' : 'Proyecto restaurado', detail: name });
    } catch (e) {
      a.toast({ tone: 'bad', title: flag ? 'No se pudo archivar el proyecto' : 'No se pudo restaurar el proyecto', detail: String(e) });
    } finally {
      setBusyProj(null);
    }
  }
  const matches = createMemo(() => { const s = q().trim().toLowerCase(); return s ? a.w.sessions.filter(x => x.title.toLowerCase().includes(s) || x.agent.toLowerCase().includes(s)) : null; });
  // En modo real solo hay sesiones del proyecto abierto: de los demás cuenta la lista de recientes del núcleo.
  const live = (pid: string) => a.real && pid !== a.projectId()
    ? appState.recentSessions.filter(r => r.project === pid && r.running).length
    : a.w.sessions.filter(s => s.projectId === pid && s.state === 'running').length;
  const alert = (pid: string) => a.w.sessions.some(s => s.projectId === pid && (s.state === 'error' || s.state === 'waiting'))
    || (a.real && pid !== a.projectId() && a.attention().some(x => x.projectId === pid));
  /** Plegada, la sesión enseña lo más urgente de sus hilos. */
  const treeState = (s: Session): string => [s.state as string, ...a.children(s.id).map(treeState)].sort((x, y) => urgencia(x) - urgencia(y))[0];
  const hasOpen = (s: Session): boolean => a.children(s.id).some(k => k.id === a.sessionId() || hasOpen(k));

  function addProject(name: string) {
    if (a.real) { void a.api.createProject!(name); return; }
    const id = 'p' + Date.now();
    a.setW('projects', l => [...l, { id, name, path: '~/repositorios/' + name.toLowerCase().replace(/\W+/g, '-'), branch: 'main', seed: Math.floor(Math.random() * 999), hue: Math.floor(Math.random() * 360), status: 'Recién creado', next: '', progress: 0 }]);
    a.setW('canvas', id, { cards: [], edges: [], groups: [] });
    a.toast({ tone: 'ok', title: 'Proyecto registrado', detail: name });
    setOpenP(o => ({ ...o, [id]: true }));
  }
  const renombra = (sid: string) => renombrando()?.en === 'lado' && renombrando()?.sid === sid;

  const accionesProyecto = (pr: { id: string; name: string }): Accion[] => [
    { icono: 'plus', nombre: 'Nueva sesión', datos: { 'new-session': pr.id }, hacer: () => { setOpenP(o => ({ ...o, [pr.id]: true })); void a.newSession(pr.id); } },
    { icono: 'ajustes', nombre: 'Ajustes del proyecto', desactivada: !a.real, hacer: () => void registroDe(a).abrirAjustes(pr.id) },
    // Archivar no borra archivos del disco: el proyecto queda plegado al final de la lista.
    { icono: 'archive', nombre: 'Archivar proyecto', datos: { 'archive-project': pr.id }, desactivada: busyProj() === pr.id, hacer: () => void setProjectArchived(pr.id, pr.name, true) },
  ];
  const accionesAnadir = (): Accion[] => [
    { icono: 'plus', nombre: 'Nuevo proyecto', hacer: () => setNewIn('__project') },
    ...(a.real
      ? [{ icono: 'branch', nombre: 'Clonar repositorio', hacer: () => setNewIn('__clone') }, { icono: 'folder', nombre: 'Elegir carpeta de proyectos…', hacer: pickRoot }]
      : [{ icono: 'folder', nombre: 'Importar carpeta…', hacer: () => dir.click() }]),
  ];

  const Row = (r: { s: Session; depth: number }) => {
    const kids = () => a.children(r.s.id);
    const current = () => a.sessionId() === r.s.id && !a.home() && a.projectId() === r.s.projectId;
    const open = () => openS()[r.s.id] ?? (current() || hasOpen(r.s) || kids().some(k => urgencia(k.state) < 3));
    const acciones = () => accionesSesion(a, r.s, 'lado');
    return (
      <div class="rama" classList={{ hija: r.depth > 0 }}>
        <div class="srow" classList={{ on: current(), child: r.depth > 0 }} style={{ '--d': r.depth } as any} onContextMenu={e => menuEn(e, acciones())}>
          <Show when={!renombra(r.s.id)} fallback={
            <form class="inline-new srow-edit" onSubmit={e => { e.preventDefault(); void a.renameSession(r.s.id, (e.currentTarget.elements.namedItem('rn') as HTMLInputElement).value); setRenombrando(null); }}>
              <input name="rn" id={'side-rn-' + r.s.id} aria-label="Nombre de la sesión" value={r.s.title} ref={el => queueMicrotask(() => { el.focus(); el.select(); })} onBlur={() => setRenombrando(null)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setRenombrando(null); } }} />
            </form>}>
          <button class="srow-main" data-n={[engineLabel(r.s.agent), r.s.pending || nombreEstado(r.s.state)].join(' · ')} aria-expanded={kids().length ? open() : undefined}
            onClick={() => { if (current() && kids().length) setOpenS(o => ({ ...o, [r.s.id]: !open() })); else void a.openSession(r.s.id); }} onDblClick={() => setRenombrando({ sid: r.s.id, en: 'lado' })}>
            <Estado state={open() || !kids().length ? r.s.state : treeState(r.s)} />
            <span class="stitle">{r.s.title}</span>
            <Show when={r.s.unread}><span class="unread" aria-label={r.s.unread + ' sin leer'}>{r.s.unread}</span></Show>
          </button>
          <Mas clave={'sesion-' + r.s.id} class="solo" nombre={'Acciones de ' + r.s.title} acciones={acciones} />
          </Show>
        </div>
        <Show when={open()}><For each={kids()}>{k => <Row s={k} depth={r.depth + 1} />}</For></Show>
      </div>
    );
  };

  return (
    <aside class="side" style={{ width: a.sideW() + 'px' }} aria-label="Proyectos y sesiones">
      <div class="side-top" data-tauri-drag-region />
      <label class="side-search"><CIcon name="search" size={14} /><input id="side-q" placeholder="Buscar" value={q()} onInput={e => setQ(e.currentTarget.value)} /></label>
      <button class="nav-item nav-new" disabled={!a.projectId()} data-n={a.project() ? 'Nueva sesión en ' + a.project()!.name : 'Elige un proyecto'} data-k={combo('T')} onClick={() => void a.newSession()}><CIcon name="plus" size={15} /><span>Nueva sesión</span></button>
      <button class="nav-item" classList={{ on: a.home() }} onClick={() => a.goHome()}><CIcon name="home" size={15} /><span>Inicio</span></button>

      <div class="side-scroll">
        <Show when={matches()} fallback={<>
          <Show when={newIn() === '__project'}>
            <form class="inline-new" onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('np') as HTMLInputElement).value.trim(); if (v) addProject(v); setNewIn(null); }}>
              <input name="np" id="side-np" placeholder="Nombre del proyecto" ref={focusIn} onBlur={() => setNewIn(null)} />
            </form>
          </Show>
          <Show when={newIn() === '__clone'}>
            <form class="inline-new" onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('nc') as HTMLInputElement).value.trim(); if (v) void clone(v); setNewIn(null); }}>
              <input name="nc" placeholder="dueño/repo o URL" ref={focusIn} onBlur={() => setNewIn(null)} />
            </form>
          </Show>
          <Show when={a.real && !visibleProjects().length}><p class="side-empty">Añade un proyecto con el + de abajo.</p></Show>
          <For each={visibleProjects()}>{pr => {
            const open = () => openP()[pr.id] ?? (a.real && pr.id === a.projectId());
            return (
              <section class="proj" data-project-id={pr.id}>
                <div class="prow" classList={{ cur: a.projectId() === pr.id && !a.home() }} onContextMenu={e => menuEn(e, accionesProyecto(pr))}>
                  <button class="prow-main" aria-expanded={open()} data-n={pr.name + (live(pr.id) ? ` · ${live(pr.id)} en marcha` : '')}
                    onClick={() => { const actual = a.projectId() === pr.id && !a.home(); setOpenP(o => ({ ...o, [pr.id]: actual ? !open() : true })); if (!actual) a.setProject(pr.id); }}>
                    <Glyph seed={pr.seed} hue={pr.hue} rings={6} class="pglyph" teje={live(pr.id) > 0} />
                    <span class="pname">{pr.name}</span>
                    <Show when={!open() && alert(pr.id)}><Estado state="waiting" /></Show>
                    <Show when={!open() && live(pr.id)}><Estado state="running" /><span class="smeta">{live(pr.id)}</span></Show>
                  </button>
                  <Mas clave={'proyecto-' + pr.id} class="solo" nombre={'Acciones de ' + pr.name} acciones={() => accionesProyecto(pr)} />
                </div>
                <Show when={open()}>
                  <For each={roots(pr.id)} >{s => <Row s={s} depth={0} />}</For>
                  <Show when={archived(pr.id).length}>
                    <div class="srow"><button class="srow-main" aria-expanded={!!showArch()[pr.id]} onClick={() => setShowArch(o => ({ ...o, [pr.id]: !o[pr.id] }))}>
                      <span class="est"><Icon name="archive" size={14} /></span><span class="stitle side-empty">Archivadas · {archived(pr.id).length}</span></button></div>
                    <Show when={showArch()[pr.id]}>
                      <For each={archived(pr.id)}>{s => (
                        <div class="srow child archivada">
                          <button class="srow-main" data-n={s.archived ?? undefined} onClick={() => a.openSession(s.id)}><Estado state="idle" /><span class="stitle">{s.title}</span></button>
                          <button class="ib solo" data-n="Devolver a la lista" aria-label="Restaurar sesión" onClick={() => restaurarSesion(s.id)}><Icon name="undo" size={14} /></button>
                        </div>
                      )}</For>
                    </Show>
                  </Show>
                </Show>
              </section>
            );
          }}</For>
          <Show when={archivedProjects().length}>
            <div class="side-arch-proj" data-archived-projects="true">
              <div class="srow">
                <button
                  type="button"
                  class="srow-main"
                  aria-expanded={showArchProj()}
                  data-archived-projects-toggle="true"
                  onClick={() => setShowArchProj(v => !v)}
                >
                  <span class="est"><Icon name="archive" size={14} /></span><span class="stitle side-empty">Proyectos archivados · {archivedProjects().length}</span>
                </button>
              </div>
              <Show when={showArchProj()}>
                <For each={archivedProjects()}>{pr => (
                  <div class="srow child" data-archived-project={pr.id}>
                    <span class="srow-main"><Estado state="idle" /><span class="stitle">{pr.name}</span></span>
                    <button
                      type="button"
                      class="ib solo"
                      data-n="Restaurar proyecto"
                      aria-label={'Restaurar proyecto ' + pr.name}
                      data-restore-project={pr.id}
                      disabled={busyProj() === pr.id}
                      onClick={() => void setProjectArchived(pr.id, pr.name, false)}
                    >
                      <Icon name="undo" size={14} />
                    </button>
                  </div>
                )}</For>
              </Show>
            </div>
          </Show>
        </>}>
          <div class="side-h"><span>Resultados</span></div>
          <For each={matches()} fallback={<p class="side-empty">Nada coincide</p>}>{s => (
            <div class="srow"><button class="srow-main" onClick={() => { a.openSession(s.id); setQ(''); }}>
              <Estado state={s.state} /><span class="stitle">{s.title}</span><span class="smeta">{a.w.projects.find(x => x.id === s.projectId)?.name}</span></button></div>
          )}</For>
        </Show>
      </div>

      <div class="side-abajo">
        <Pulso app={a} />
        <div class="side-foot">
          <button class="ib nav-item" classList={{ on: a.tool() === 'ajustes' && !a.home() }} data-n="Ajustes" data-k={combo(',')} onClick={() => a.openTool('ajustes')}><CIcon name="ajustes" size={16} /><span class="mv-sr">Ajustes</span></button>
          <button class="ib sf-mas" data-n="Añadir proyecto" aria-label="Nuevo o importar proyecto" aria-haspopup="menu" onClick={e => menuDe(e.currentTarget, accionesAnadir())}><CIcon name="plus" size={16} /></button>
          <button class="ib sf-tema" data-n={'Tema ' + themeLabel(nextTheme(a.theme())).toLowerCase()} aria-label={'Cambiar a tema ' + themeLabel(nextTheme(a.theme())).toLowerCase()} onClick={() => a.setTheme(nextTheme(a.theme()))}><Icon name="theme" size={16} /></button>
          <input ref={dir} id="side-import" type="file" hidden {...{ webkitdirectory: true } as any} onChange={e => { const f = e.currentTarget.files?.[0]; if (f) addProject((f as any).webkitRelativePath.split('/')[0] || f.name); }} />
        </div>
      </div>
      <div class="side-grip" onPointerDown={e => {
        const x0 = e.clientX, w0 = a.sideW(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => a.setSideW(Math.min(420, Math.max(200, w0 + ev.clientX - x0)));
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
        addEventListener('pointermove', move); addEventListener('pointerup', up);
      }} onDblClick={() => a.setSideW(264)} />
    </aside>
  );
}
