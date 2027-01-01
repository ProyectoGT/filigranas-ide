// Archivos: el árbol del proyecto, unido con líneas, y el editor con cambios, borradores y peticiones al agente.
import { For, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { api as ipcApi, git, type Entry } from '../../ipc';
import * as ed from '../ui/editor';
import { CIcon, Icon } from '../ui/Icon';
import { appActions, appState } from '../../app/store';
import { insertInto, pedir } from '../data/composer';
import { destinoProyecto } from '../data/destino';
import { avisoEdicion, encargo, lineas } from '../data/pedirCodigo';
import { nombreAgente } from '../data/nombreAgente';
import { combo } from '../ui/WindowChrome';
import type { App } from '../store';

export function projectRelativeGitPath(project: string, filePath: string, isWin: boolean): string {
  const win = isWin || /^[a-zA-Z]:[\\/]/.test(project);
  const normalize = (value: string) => (win ? value.replaceAll('\\', '/').replace(/^[A-Z]:/, m => m.toLowerCase()) : value);
  const root = normalize(project).replace(/\/+$/, '') + '/';
  const file = normalize(filePath);
  if (!file.startsWith(root)) throw new Error('El archivo no pertenece al proyecto activo.');
  const rel = file.slice(root.length).replace(/^\/+/, '');
  if (!rel || rel.split('/').some(seg => seg === '' || seg === '.' || seg === '..')) {
    throw new Error('El archivo no pertenece al proyecto activo.');
  }
  return rel;
}

const orden = (l: Entry[]) => [...l].sort((x, y) => (x.dir === y.dir ? x.name.localeCompare(y.name) : x.dir ? -1 : 1));
/** Líneas del árbol: una por nivel. `sigue[k]` dice si a ese nivel aún le quedan hermanos por debajo. */
function Guias(p: { sigue: boolean[] }) {
  return <For each={p.sigue}>{(s, k) => <i class="ht-gu" classList={{ v: s, h: k() === p.sigue.length - 1 }} style={{ left: 15 + k() * 14 + 'px' }} aria-hidden="true" />}</For>;
}
const sangria = (nivel: number) => ({ 'padding-left': 10 + nivel * 14 + 'px' });

export function Archivos(p: { app: App }) {
  const a = p.app;
  const [kids, setKids] = createSignal<Record<string, Entry[]>>({});
  const [open, setOpen] = createSignal<Record<string, boolean>>({});
  const [loading, setLoading] = createSignal<Record<string, boolean>>({});
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  const [rev, setRev] = createSignal(0);
  const [recovered, setRecovered] = createSignal<null | { conflict: boolean }>(null);
  const [mode, setMode] = createSignal<'edit' | 'diff'>('edit');
  const [sencillo, setSencillo] = createSignal(false);
  const [seleccion, setSeleccion] = createSignal<ed.Seleccion | null>(null);
  const [peticion, setPeticion] = createSignal('');
  const [enviando, setEnviando] = createSignal(false);
  let handle: ed.Handle | undefined;
  let generation = 0;
  let disposed = false;
  createEffect(on(() => appState.activeProject, () => {
    generation++;
    setKids({}); setOpen({}); setLoading({}); setErrors({}); setRecovered(null); setMode('edit'); setSeleccion(null); setPeticion(''); setSencillo(false);
  }));
  onCleanup(() => { disposed = true; generation++; handle?.dispose(); });
  const path = () => appState.openFile?.path ?? '';
  const relativa = (f: string) => f.replace(appState.activeProject ?? '', '').replace(/^[\\/]+/, '');
  const partes = () => { const r = relativa(path()), i = Math.max(r.lastIndexOf('/'), r.lastIndexOf('\\')) + 1; return [r.slice(0, i), r.slice(i)]; };
  const isDirty = () => { rev(); return !!path() && ed.dirty(path()); };
  const sucio = (f: string) => { rev(); return ed.dirty(f); };

  const toggle = async (e: Entry) => {
    if (!e.dir) { await appActions.openFileInEditor(e.path); return; }
    const now = !open()[e.path];
    setOpen(o => ({ ...o, [e.path]: now }));
    if (now && !kids()[e.path] && !loading()[e.path]) {
      const token = generation;
      const current = () => !disposed && token === generation;
      setLoading(l => ({ ...l, [e.path]: true })); setErrors(l => ({ ...l, [e.path]: '' }));
      try { const l = await ipcApi.listDir(e.path); if (current()) setKids(k => ({ ...k, [e.path]: l })); }
      catch (error) { if (current()) setErrors(l => ({ ...l, [e.path]: String(error) })); }
      finally { if (current()) setLoading(l => ({ ...l, [e.path]: false })); }
    }
  };
  // Al abrir un archivo: recupera su borrador conservado, si existe.
  createEffect(on(() => appState.openFile?.path, f => {
    if (!f || !appState.openFile) return;
    const o = ed.open(f, appState.openFile.content);
    setRecovered(o.recovered); setMode('edit'); setPeticion(''); handle?.show(f); setRev(r => r + 1);
  }));
  createEffect(on(() => a.theme(), t => ed.setEditorTheme(t)));

  const destino = () => destinoProyecto(a);
  const agente = () => { const d = destino(); return d.ok ? nombreAgente(appState.sessions[d.sessionId]) : null; };
  const aislada = (sid: string) => { const s = appState.sessions[sid]; return !!s?.worktree && String(appState.openFile?.sessionId ?? '') !== sid; };

  const save = async () => {
    const f = path(); if (!f || !ed.dirty(f)) return;
    const text = ed.content(f), antes = ed.baseOf(f);
    const finish = ed.beginSave(f);
    let ok = false;
    try {
      ok = await appActions.saveOpenFile(text, antes);
      if (ok && appState.openFile?.path === f && appState.openFile.content === text && !appState.openFile.dirty) { ed.saved(f, text); setRecovered(null); }
    } finally {
      finish(ok ? text : null);
      setRev(r => r + 1);
    }
    const d = destino(), aviso = ok && !disposed && d.ok ? avisoEdicion(relativa(f), antes, text, aislada(d.sessionId)) : '';
    // Guardar no interrumpe a nadie: avisar al agente es un clic aparte y cae en la escritura, sin enviarse.
    if (aviso && d.ok) a.toast({ tone: 'ok', title: 'Archivo guardado', action: { label: `Decírselo a ${agente()}`, run: () => insertInto(d.sessionId, aviso, '\n') } });
  };
  const discard = () => {
    const f = path(), text = ed.content(f), rec = recovered();
    ed.discard(f); setRecovered(null); setRev(r => r + 1); handle?.show(f);
    a.toast({ tone: 'info', title: 'Cambios descartados', action: { label: 'Deshacer', run: () => {
      ed.edited(f, text); setRev(r => r + 1);
      if (path() === f && !disposed) { setRecovered(rec); setMode('edit'); handle?.show(f); }
    } } }, 10_000);
  };
  const showDiff = async () => {
    const f = path();
    const project = appState.activeProject;
    if (!f || !project) return;
    const token = generation;
    if (mode() === 'diff') { setMode('edit'); handle?.show(f); return; }
    try {
      const current = appState.openFile;
      const d = current?.gitPath
        ? await git.diffRef(project, 'worktree', current.gitPath, { session: current.sessionId ?? null })
        : await git.diffTexts(project, projectRelativeGitPath(project, f, appState.platform === 'win'), null);
      if (!disposed && token === generation && path() === f) { setMode('diff'); handle?.diff(f, d.old); }
    }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudieron ver los cambios', detail: e instanceof Error ? e.message : String(e) }); }
  };
  const pedirSobre = async () => {
    const s = seleccion(), d = destino(), que = peticion().trim();
    if (!s || !d.ok || !que || enviando()) return;
    setEnviando(true);
    try {
      const ok = await pedir(d.sessionId, encargo({ ruta: relativa(s.path), peticion: que, seleccion: s, disco: ed.baseOf(s.path), editor: ed.content(s.path), aislada: aislada(d.sessionId) }));
      if (ok && !disposed) { setPeticion(''); handle?.clearSelection(); }
    } catch (e) { if (!disposed) a.toast({ tone: 'bad', title: 'No se pudo enviar', detail: String(e) }); }
    finally { if (!disposed) setEnviando(false); }
  };

  const Rama = (q: { list: Entry[]; sigue: boolean[] }) => (
    <For each={orden(q.list)}>{(e, i) => {
      const nivel = q.sigue.length;
      const guias = () => (nivel ? [...q.sigue.slice(0, -1), i() < q.list.length - 1] : []);
      const abierta = () => e.dir && !!open()[e.path];
      return <>
        <li><button class="ht-f" classList={{ on: appState.openFile?.path === e.path, dir: e.dir }} data-path={e.path} aria-expanded={e.dir ? abierta() : undefined} aria-current={appState.openFile?.path === e.path ? 'true' : undefined} style={sangria(nivel)} onClick={() => void toggle(e)}>
          <Guias sigue={guias()} />
          <Show when={e.dir} fallback={<span class="ht-hueco" />}><CIcon name="caret" size={11} class={abierta() ? 'gira' : ''} /></Show>
          <span class="n">{e.name}</span>
          <Show when={!e.dir && sucio(e.path)}><i class="ht-pu" role="img" aria-label="sin guardar" /></Show>
        </button></li>
        <Show when={abierta()}>
          <Rama list={kids()[e.path] ?? []} sigue={[...guias(), true]} />
          <Show when={loading()[e.path]}><li class="ht-f quieta" role="status" style={sangria(nivel + 1)}><Guias sigue={[...guias(), false]} /><span class="ht-hueco" /><span class="n">Cargando…</span></li></Show>
          <Show when={errors()[e.path]}><li class="ht-f quieta bad" role="alert" style={sangria(nivel + 1)}><Guias sigue={[...guias(), false]} /><span class="ht-hueco" /><span class="n" data-n={errors()[e.path]}>No se pudo abrir</span>
            <button class="ib" data-n="Reintentar" aria-label="Reintentar" onClick={() => { setOpen(o => ({ ...o, [e.path]: false })); void toggle(e); }}><Icon name="retry" size={14} /></button></li></Show>
        </Show>
      </>;
    }}</For>
  );
  const propio = () => appState.contextLoad.project === appState.activeProject;
  return <div class="tool ht files">
    <ul class="ht-arbol" aria-label="Archivos del proyecto">
      <Show when={propio() && appState.contextLoad.loading}><li class="ht-f quieta" role="status"><span class="n">Cargando…</span></li></Show>
      <Show when={propio() && appState.contextLoad.failed.includes('files')}><li class="ht-f quieta bad" role="alert"><span class="n">No se pudieron cargar los archivos</span></li></Show>
      <Rama list={appState.workspaceFiles} sigue={[]} />
    </ul>
    <div class="code-wrap">
      <Show when={appState.openFile}>
        <header class="ht-ah code-head"><span class="n" data-n={relativa(path())}><span class="t3">{partes()[0]}</span>{partes()[1]}</span><span class="grow" />
          <Show when={isDirty()}>
            <button class="ib" data-n="Descartar cambios" aria-label="Descartar cambios" onClick={discard}><Icon name="undo" size={16} /></button>
            <button class="ib" data-n="Guardar" data-k={combo('S')} aria-label="Guardar" onClick={() => void save()}><Icon name="guardar" size={16} /></button>
          </Show>
          <button class="ib" classList={{ on: mode() === 'diff' }} aria-pressed={mode() === 'diff'} data-n={mode() === 'diff' ? 'Volver a editar' : 'Ver cambios'} aria-label={mode() === 'diff' ? 'Volver a editar' : 'Ver cambios'} onClick={() => void showDiff()}><Icon name="review" size={16} /></button></header>
        <Show when={recovered()}>{r => <div class="ht-av" role="status"><span class="warn"><Icon name="bell" size={14} /></span><span class="n">{r().conflict ? 'El archivo cambió en disco. Este es tu borrador.' : 'Tenías cambios sin guardar. Aquí siguen.'}</span>
          <Show when={mode() === 'edit'}><button class="ib" data-n="Comparar" aria-label="Comparar" onClick={() => void showDiff()}><Icon name="review" size={16} /></button></Show>
          <button class="ib" data-n="Cerrar aviso" aria-label="Cerrar aviso" onClick={() => setRecovered(null)}><Icon name="close" size={14} /></button></div>}</Show>
      </Show>
      {/* El aviso se ve en la línea de abajo; aquí queda para quien no la ve. */}
      <div role="status" class="mv-sr"><Show when={sencillo() && appState.openFile}><span class="editor-callout">El editor completo no se pudo cargar. Puedes seguir escribiendo y guardando.</span></Show></div>
      <div class="editor-slot" classList={{ gone: !appState.openFile }} ref={el => queueMicrotask(() => {
        if (disposed) return;
        handle = ed.mount(el); handle.onChange(() => setRev(r => r + 1)); handle.onSave(() => void save()); handle.onSelect(setSeleccion);
        handle.onFallback(on => { const avisar = on && !!path(); if (avisar && !sencillo()) a.toast({ tone: 'warn', title: 'Editor sencillo', detail: 'El completo no cargó. Puedes editar y guardar; se reintenta al abrir otro archivo.' }, 12_000); setSencillo(avisar); });
        if (path()) handle.show(path());
      })} />
      <Show when={mode() === 'edit' && seleccion()}>{s => (
        <form class="ht-cmd ht-pre" onSubmit={e => { e.preventDefault(); void pedirSobre(); }}>
          <span class="ht-chp mono">{lineas(s().desde, s().hasta)}<button type="button" data-n="Quitar" aria-label="Quitar la selección" onClick={() => handle?.clearSelection()}><Icon name="close" size={12} /></button></span>
          <input value={peticion()} onInput={e => setPeticion(e.currentTarget.value)} disabled={!agente() || enviando()} aria-label="Pedir al agente sobre lo seleccionado" placeholder={agente() ? `Pedir a ${agente()}` : 'Abre una conversación para pedir cambios'} autocomplete="off"
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); handle?.clearSelection(); } }} />
          <button class="ib" type="submit" data-n="Enviar con el código" data-k="↵" aria-label="Enviar con el código" disabled={!agente() || !peticion().trim() || enviando()}><Icon name="send" size={16} /></button>
        </form>
      )}</Show>
    </div>
  </div>;
}
