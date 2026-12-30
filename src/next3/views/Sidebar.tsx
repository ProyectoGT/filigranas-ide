// Columna izquierda: Inicio, proyectos, sesiones e hilos, buscador y Ajustes.
// Redimensionable (arrastrando el borde) y plegable (⌘\).
import { For, Show, createMemo, createSignal } from 'solid-js';
import { api as ipcApi } from '../../ipc';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { nextTheme, themeLabel, type Session } from '../types';
import { Glyph } from '../ui/Glyph';
import { CIcon } from '../ui/Icon';
import { restaurarSesion } from '../data/triage';
import { engineLabel } from '../data/sessionConfig';
import { clonarProyecto, elegirRaizProyectos } from '../data/projects';
import { Pulso } from './Pulso';
import { combo } from '../ui/WindowChrome';

/** `autofocus` no actúa en nodos insertados después de cargar la página. */
const focusIn = (el: HTMLInputElement) => queueMicrotask(() => el.focus());

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'ahora' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

/** Marca de estado: punto que respira (activo), anillo ámbar (espera), rojo (error), check fino (hecho). */
export function Mark(p: { state: string }) { return <span class={'mark mark-' + p.state} aria-label={p.state} />; }

export function Sidebar(p: { app: App }) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [openP, setOpenP] = createSignal<Record<string, boolean>>({ fil: true });
  const [openS, setOpenS] = createSignal<Record<string, boolean>>({ h4: true, s1: false, s6: true });
  const [menu, setMenu] = createSignal(false);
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
  const live = (pid: string) => a.w.sessions.filter(s => s.projectId === pid && (s.state === 'running')).length;
  const alert = (pid: string) => a.w.sessions.some(s => s.projectId === pid && (s.state === 'error' || s.state === 'waiting'));
  const treeState = (s: Session) => { const kids = a.children(s.id); return kids.some(k => k.state === 'error') ? 'error' : kids.some(k => k.state === 'waiting') ? 'waiting' : s.state; };

  function addProject(name: string) {
    if (a.real) { void a.api.createProject!(name); return; }
    const id = 'p' + Date.now();
    a.setW('projects', l => [...l, { id, name, path: '~/repositorios/' + name.toLowerCase().replace(/\W+/g, '-'), branch: 'main', seed: Math.floor(Math.random() * 999), hue: Math.floor(Math.random() * 360), status: 'Recién creado', next: '', progress: 0 }]);
    a.setW('canvas', id, { cards: [], edges: [], groups: [] });
    a.toast({ tone: 'ok', title: 'Proyecto registrado', detail: name });
    setOpenP(o => ({ ...o, [id]: true }));
  }
  const [renaming, setRenaming] = createSignal<string | null>(null);

  const Row = (r: { s: Session; depth: number; last?: boolean }) => {
    const kids = () => a.children(r.s.id);
    const open = () => openS()[r.s.id] ?? false;
    return (
      <>
        <div class="srow" classList={{ on: a.sessionId() === r.s.id && !a.home() && a.projectId() === r.s.projectId, child: r.depth > 0, last: r.last }} style={{ '--d': r.depth } as any}>
          <Show when={kids().length} fallback={<span class="twisty" />}>
            <button class="twisty" aria-label={open() ? 'Plegar hilos' : 'Desplegar hilos'} aria-expanded={open()} onClick={() => setOpenS(o => ({ ...o, [r.s.id]: !open() }))}><CIcon name="caret" size={12} class={open() ? 'rot' : ''} /></button>
          </Show>
          <Show when={renaming() !== r.s.id} fallback={
            <form class="inline-new srow-edit" onSubmit={e => { e.preventDefault(); void a.renameSession(r.s.id, (e.currentTarget.elements.namedItem('rn') as HTMLInputElement).value); setRenaming(null); }}>
              <input name="rn" id={'side-rn-' + r.s.id} aria-label="Nombre de la sesión" value={r.s.title} ref={el => queueMicrotask(() => { el.focus(); el.select(); })} onBlur={() => setRenaming(null)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} />
            </form>}>
          <button class="srow-main" title={r.s.title + ' · doble clic para renombrar'} onClick={() => a.openSession(r.s.id)} onDblClick={() => setRenaming(r.s.id)}>
            <Mark state={open() || !kids().length ? r.s.state : treeState(r.s)} />
            <span class="stitle" title={r.s.pending ?? undefined}>{r.s.title}</span>
            <Show when={r.s.unread} fallback={<span class="smeta">{r.depth ? engineLabel(r.s.agent) : r.s.state === 'idle' ? ago(r.s.updatedAt) : ''}</span>}>
              <span class="unread">{r.s.unread}</span>
            </Show>
          </button>
          </Show>
        </div>
        <Show when={open()}>
          <For each={kids()}>{(k, i) => <Row s={k} depth={r.depth + 1} last={i() === kids().length - 1} />}</For>
        </Show>
      </>
    );
  };

  return (
    <aside class="side" style={{ width: a.sideW() + 'px' }} aria-label="Proyectos y sesiones">
      <div class="side-top" data-tauri-drag-region />
      <label class="side-search"><CIcon name="search" size={14} /><input id="side-q" placeholder="Buscar" value={q()} onInput={e => setQ(e.currentTarget.value)} /><kbd>⌘K</kbd></label>
      <button class="nav-item nav-new" disabled={!a.projectId()} title={a.project() ? 'Nueva sesión en ' + a.project()!.name : 'Elige un proyecto'} onClick={() => void a.newSession()}><CIcon name="plus" size={15} /><span>Nueva sesión</span><kbd>{combo('T')}</kbd></button>
      <button class="nav-item" classList={{ on: a.home() }} onClick={() => a.goHome()}><CIcon name="home" size={15} /><span>Inicio</span></button>

      <div class="side-scroll">
        <Show when={matches()} fallback={<>
          <div class="side-h"><span>Proyectos</span>
            <div class="h-actions">
              <button class="mini" aria-label="Nuevo o importar proyecto" onClick={() => setMenu(!menu())}><CIcon name="plus" size={13} /></button>
              <Show when={menu()}>
                <div class="dropdown" onMouseLeave={() => setMenu(false)}>
                  <button onClick={() => { setMenu(false); setNewIn('__project'); }}>Nuevo proyecto</button>
                  <Show when={a.real} fallback={<button onClick={() => { setMenu(false); dir.click(); }}>Importar carpeta…</button>}>
                    <button onClick={() => { setMenu(false); setNewIn('__clone'); }}>Clonar repositorio</button>
                    <button onClick={() => { setMenu(false); void pickRoot(); }}>Elegir carpeta de proyectos…</button>
                  </Show>
                </div>
              </Show>
              <input ref={dir} id="side-import" type="file" hidden {...{ webkitdirectory: true } as any} onChange={e => { const f = e.currentTarget.files?.[0]; if (f) addProject((f as any).webkitRelativePath.split('/')[0] || f.name); }} />
            </div>
          </div>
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
          <Show when={a.real && !visibleProjects().length}><p class="side-empty">Sin proyectos. Usa + para elegir tu carpeta de proyectos.</p></Show>
          <For each={visibleProjects()}>{pr => {
            const open = () => openP()[pr.id] ?? (a.real && pr.id === a.projectId());
            return (
              <section class="proj" data-project-id={pr.id}>
                <div class="prow" classList={{ cur: a.projectId() === pr.id && !a.home() }}>
                  <button class="twisty" aria-expanded={open()} onClick={() => setOpenP(o => ({ ...o, [pr.id]: !open() }))}><CIcon name="caret" size={12} class={open() ? 'rot' : ''} /></button>
                  <button class="prow-main" onClick={() => { setOpenP(o => ({ ...o, [pr.id]: true })); a.setProject(pr.id); }}>
                    <Glyph seed={pr.seed} hue={pr.hue} rings={6} class="pglyph" />
                    <span class="pname">{pr.name}</span>
                    <Show when={!open() && live(pr.id)}><span class="smeta">{live(pr.id)} en marcha</span></Show>
                    <Show when={!open() && alert(pr.id)}><span class="mark mark-waiting" /></Show>
                  </button>
                  <button class="mini hover-only" aria-label={'Nueva sesión en ' + pr.name} title={'Nueva sesión en ' + pr.name} onClick={() => { setOpenP(o => ({ ...o, [pr.id]: true })); void a.newSession(pr.id); }}><CIcon name="plus" size={13} /></button>
                  <button
                    type="button"
                    class="mini hover-only"
                    title="Archivar proyecto (no borra archivos del disco)"
                    aria-label={'Archivar proyecto ' + pr.name}
                    data-archive-project={pr.id}
                    disabled={busyProj() === pr.id}
                    onClick={() => void setProjectArchived(pr.id, pr.name, true)}
                  >
                    <svg class="ico" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <rect x="2" y="3" width="12" height="3" rx="1" />
                      <path d="M3.5 6v6.5A1.5 1.5 0 0 0 5 14h6a1.5 1.5 0 0 0 1.5-1.5V6" />
                      <path d="M6.5 9.5h3" />
                    </svg>
                  </button>
                </div>
                <Show when={open()}>
                  <For each={roots(pr.id)} fallback={<p class="side-empty">{a.real && pr.id !== a.projectId() ? 'Abre el proyecto para ver sus sesiones' : 'Sin sesiones'}</p>}>{s => <Row s={s} depth={0} />}</For>
                  <Show when={archived(pr.id).length}>
                    <div class="srow"><span class="twisty" /><button class="srow-main" aria-expanded={!!showArch()[pr.id]} onClick={() => setShowArch(o => ({ ...o, [pr.id]: !o[pr.id] }))}>
                      <span class="stitle side-empty">Archivadas · {archived(pr.id).length}</span></button></div>
                    <Show when={showArch()[pr.id]}>
                      <For each={archived(pr.id)}>{s => (
                        <div class="srow child" title={s.archived ?? ''}><span class="twisty" />
                          <button class="srow-main" onClick={() => a.openSession(s.id)}><Mark state={s.state} /><span class="stitle">{s.title}</span><span class="smeta">{s.archived}</span></button>
                          <button class="mini" title="Devolver a la lista" aria-label="Restaurar sesión" onClick={() => restaurarSesion(s.id)}><CIcon name="caret" size={12} /></button>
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
                  class="twisty"
                  aria-expanded={showArchProj()}
                  aria-label={showArchProj() ? 'Plegar proyectos archivados' : 'Desplegar proyectos archivados'}
                  onClick={() => setShowArchProj(v => !v)}
                >
                  <CIcon name="caret" size={12} class={showArchProj() ? 'rot' : ''} />
                </button>
                <button
                  type="button"
                  class="srow-main"
                  aria-expanded={showArchProj()}
                  data-archived-projects-toggle="true"
                  onClick={() => setShowArchProj(v => !v)}
                >
                  <span class="stitle side-empty">Proyectos archivados · {archivedProjects().length}</span>
                </button>
              </div>
              <Show when={showArchProj()}>
                <For each={archivedProjects()}>{pr => (
                  <div class="srow child" data-archived-project={pr.id}>
                    <span class="twisty" />
                    <span class="srow-main"><span class="stitle">{pr.name}</span></span>
                    <button
                      type="button"
                      class="mini"
                      title="Restaurar proyecto a la lista activa"
                      aria-label={'Restaurar proyecto ' + pr.name}
                      data-restore-project={pr.id}
                      disabled={busyProj() === pr.id}
                      onClick={() => void setProjectArchived(pr.id, pr.name, false)}
                    >
                      <svg class="ico" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M4.5 6.5L8 3l3.5 3.5" />
                        <path d="M8 3v7.5" />
                        <path d="M3 13h10" />
                      </svg>
                    </button>
                  </div>
                )}</For>
              </Show>
            </div>
          </Show>
        </>}>
          <div class="side-h"><span>Resultados</span></div>
          <For each={matches()} fallback={<p class="side-empty">Nada coincide</p>}>{s => (
            <div class="srow"><span class="twisty" /><button class="srow-main" onClick={() => { a.openSession(s.id); setQ(''); }}>
              <Mark state={s.state} /><span class="stitle">{s.title}</span><span class="smeta">{a.w.projects.find(x => x.id === s.projectId)?.name}</span></button></div>
          )}</For>
        </Show>
      </div>

      <Pulso app={a} />

      <div class="side-foot">
        <button class="nav-item" classList={{ on: a.tool() === 'ajustes' && !a.home() }} onClick={() => a.openTool('ajustes')}><CIcon name="ajustes" size={15} /><span>Ajustes</span></button>
        <button class="mini" title={'Cambiar a tema ' + themeLabel(nextTheme(a.theme())).toLowerCase()} aria-label={'Cambiar a tema ' + themeLabel(nextTheme(a.theme())).toLowerCase()} onClick={() => a.setTheme(nextTheme(a.theme()))}><span class="theme-dot" /></button>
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
