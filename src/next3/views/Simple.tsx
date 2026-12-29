// Terminal y Archivos: vistas compactas de las herramientas de Contraluz.
import { For, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { api as ipcApi, git, type Entry } from '../../ipc';
import * as ed from '../ui/editor';
import { Icon } from '../ui/Icon';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';

export function Terminal(p: { app: App }) {
  // Los parches montan aquí el xterm/PTY real. Hasta entonces no se simulan comandos.
  if (p.app.real) return <div class="tool term"><p role="status">Esperando conexión del terminal de {p.app.project()?.name ?? 'este proyecto'}…</p></div>;
  const [lines, setLines] = createSignal(['$ pnpm test --filter permisos', '✓ 42 pruebas · 3.1 s', '$ git status -sb', '## sesion/permisos...origin/sesion/permisos [ahead 3]']);
  let inp!: HTMLInputElement;
  return <div class="tool term"><pre>{lines().join('\n')}</pre>
    <form onSubmit={e => { e.preventDefault(); if (inp.value) setLines(l => [...l, '$ ' + inp.value, '(demo) sin backend']); inp.value = ''; }}><span>{p.app.project()?.path} $</span><input ref={inp} id="term-in" autocomplete="off" /></form></div>;
}
const TREE = ['src/', '  permisos/', '    store.rs', '    migrate_0042.sql', '  ui/', '    Workspace.tsx', 'docs/aceptacion-v1.md', 'package.json'];
/** Convierte la ruta de un archivo del proyecto en ruta Git relativa con `/`. */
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

export function Archivos(p: { app: App }) {
  if (!p.app.real) return <DemoArchivos app={p.app} />;
  return <RealArchivos app={p.app} />;
}
/** Árbol real del proyecto (carpetas bajo demanda) y editor Monaco con diff y borradores recuperables. */
function RealArchivos(p: { app: App }) {
  const a = p.app;
  const [kids, setKids] = createSignal<Record<string, Entry[]>>({});
  const [open, setOpen] = createSignal<Record<string, boolean>>({});
  const [loading, setLoading] = createSignal<Record<string, boolean>>({});
  const [errors, setErrors] = createSignal<Record<string, string>>({});
  let generation = 0;
  let disposed = false;
  createEffect(on(() => appState.activeProject, () => {
    generation++;
    setKids({}); setOpen({}); setLoading({}); setErrors({}); setRecovered(null); setMode('edit'); setFallback(false);
  }));
  onCleanup(() => { disposed = true; generation++; handle?.dispose(); });
  const [rev, setRev] = createSignal(0);
  const [recovered, setRecovered] = createSignal<null | { conflict: boolean }>(null);
  const [mode, setMode] = createSignal<'edit' | 'diff'>('edit');
  const [fallback, setFallback] = createSignal(false);
  const path = () => appState.openFile?.path ?? '';
  const isDirty = () => { rev(); return !!path() && ed.dirty(path()); };
  let handle: ed.Handle | undefined;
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
    setRecovered(o.recovered); setMode('edit'); handle?.show(f); setRev(r => r + 1);
  }));
  createEffect(on(() => a.theme(), t => ed.setEditorTheme(t)));
  const save = async () => {
    const f = path(); if (!f || !ed.dirty(f)) return;
    const text = ed.content(f);
    const finish = ed.beginSave(f);
    let ok = false;
    try {
      ok = await appActions.saveOpenFile(text, ed.baseOf(f));
      if (ok && appState.openFile?.path === f && appState.openFile.content === text && !appState.openFile.dirty) { ed.saved(f, text); setRecovered(null); }
    } finally {
      finish(ok ? text : null);
      setRev(r => r + 1);
    }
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
    catch (e) { a.toast({ tone: 'bad', title: 'Sin diff', detail: e instanceof Error ? e.message : String(e) }); }
  };
  const sorted = (l: Entry[]) => [...l].sort((x, y) => (x.dir === y.dir ? x.name.localeCompare(y.name) : x.dir ? -1 : 1));
  const Tree = (q: { list: Entry[]; depth: number }) => (
    <For each={sorted(q.list)}>{e => <>
      <li classList={{ on: appState.openFile?.path === e.path, dir: e.dir }} style={{ 'padding-left': 10 + q.depth * 12 + 'px' }} onClick={() => void toggle(e)}>{e.name}{e.dir ? '/' : ''}</li>
      <Show when={e.dir && open()[e.path]}><Tree list={kids()[e.path] ?? []} depth={q.depth + 1} /></Show>
      <Show when={e.dir && open()[e.path] && loading()[e.path]}><li role="status">Cargando carpeta…</li></Show>
      <Show when={e.dir && open()[e.path] && errors()[e.path]}><li role="alert">{errors()[e.path]} <button onClick={() => { setOpen(o => ({ ...o, [e.path]: false })); void toggle(e); }}>Reintentar</button></li></Show>
    </>}</For>
  );
  return <div class="tool files"><ul>
    <Show when={appState.contextLoad.project === appState.activeProject && appState.contextLoad.loading}><li role="status">Cargando archivos…</li></Show>
    <Show when={appState.contextLoad.project === appState.activeProject && appState.contextLoad.failed.includes('files')}><li role="alert">No se pudieron cargar los archivos.</li></Show>
    <Tree list={appState.workspaceFiles} depth={0} /></ul>
    <div class="code-wrap">
      <Show when={appState.openFile} fallback={<pre class="code quiet">Elige un archivo del árbol.</pre>}>
        <header class="code-head"><span class="mono">{path().replace(appState.activeProject ?? '', '').replace(/^[\\/]+/, '')}</span><Show when={isDirty()}><span class="tag">sin guardar</span></Show><span class="grow" />
          <button class="btn quiet sm" classList={{ on: mode() === 'diff' }} onClick={() => void showDiff()}>{mode() === 'diff' ? 'Editar' : 'Cambios'}</button>
          <Show when={isDirty()}><button class="btn quiet sm" onClick={() => { ed.discard(path()); setRecovered(null); setRev(r => r + 1); handle?.show(path()); }}>Descartar</button><button class="btn solid sm" onClick={() => void save()}>Guardar</button></Show></header>
        <Show when={recovered()}>{r => <div class="callout settled editor-callout" classList={{ bad: r().conflict }}><Icon name="alert" size={16} /><div><strong>Borrador recuperado</strong><span>{r().conflict ? 'El archivo cambió en disco desde que guardaste el borrador. Revisa antes de guardar.' : 'Tenías cambios sin guardar en este archivo.'}</span></div></div>}</Show>
      </Show>
      <div role="status"><Show when={fallback() && appState.openFile}><div class="callout settled editor-callout"><Icon name="alert" size={16} /><div><strong>El editor completo no se pudo cargar</strong><span>Puedes seguir escribiendo y guardando aquí. Se reintentará al abrir un archivo; si sigue fallando, reinicia Filigranas.</span></div></div></Show></div>
      <div class="editor-slot" classList={{ gone: !appState.openFile }} ref={el => queueMicrotask(() => {
        if (disposed) return;
        handle = ed.mount(el); handle.onChange(() => setRev(r => r + 1)); handle.onSave(() => void save()); handle.onFallback(on => setFallback(on && !!path()));
        if (path()) handle.show(path());
      })} />
    </div>
  </div>;
}
function DemoArchivos(p: { app: App }) {
  const [sel, setSel] = createSignal('    store.rs');
  return <div class="tool files"><ul><For each={TREE}>{f => <li classList={{ on: sel() === f, dir: f.trim().endsWith('/') }} onClick={() => setSel(f)} style={{ 'padding-left': 10 + (f.length - f.trimStart().length) * 5 + 'px' }}>{f.trim()}</li>}</For></ul>
    <pre class="code">{`// ${sel().trim()} · ${p.app.project()?.name}\npub fn grant(scope: Scope, action: &str) -> Result<()> {\n    db.insert(scope, action)?;\n    Ok(())\n}`}</pre></div>;
}
