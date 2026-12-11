// Terminal, Archivos y Observar: vistas compactas de las herramientas de Contraluz.
import { For, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { api as ipcApi, git, type Entry } from '../../ipc';
import * as ed from '../ui/editor';
import { Icon } from '../ui/Icon';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';

export function Terminal(p: { app: App }) {
  const [lines, setLines] = createSignal(['$ pnpm test --filter permisos', '✓ 42 pruebas · 3.1 s', '$ git status -sb', '## sesion/permisos...origin/sesion/permisos [ahead 3]']);
  let inp!: HTMLInputElement;
  return <div class="tool term"><pre>{lines().join('\n')}</pre>
    <form onSubmit={e => { e.preventDefault(); if (inp.value) setLines(l => [...l, '$ ' + inp.value, '(demo) sin backend']); inp.value = ''; }}><span>{p.app.project()?.path} $</span><input ref={inp} id="term-in" autocomplete="off" /></form></div>;
}
const TREE = ['src/', '  permisos/', '    store.rs', '    migrate_0042.sql', '  ui/', '    Workspace.tsx', 'docs/aceptacion-v1.md', 'package.json'];
export function Archivos(p: { app: App }) {
  if (!p.app.real) return <DemoArchivos app={p.app} />;
  return <RealArchivos app={p.app} />;
}
/** Árbol real del proyecto (carpetas bajo demanda) y editor Monaco con diff y borradores recuperables. */
function RealArchivos(p: { app: App }) {
  const a = p.app;
  const [kids, setKids] = createSignal<Record<string, Entry[]>>({});
  const [open, setOpen] = createSignal<Record<string, boolean>>({});
  const [rev, setRev] = createSignal(0);
  const [recovered, setRecovered] = createSignal<null | { conflict: boolean }>(null);
  const [mode, setMode] = createSignal<'edit' | 'diff'>('edit');
  const path = () => appState.openFile?.path ?? '';
  const isDirty = () => { rev(); return !!path() && ed.dirty(path()); };
  let handle: ed.Handle | undefined;
  const toggle = async (e: Entry) => {
    if (!e.dir) { await appActions.openFileInEditor(e.path); return; }
    const now = !open()[e.path];
    setOpen(o => ({ ...o, [e.path]: now }));
    if (now && !kids()[e.path]) { try { const l = await ipcApi.listDir(e.path); setKids(k => ({ ...k, [e.path]: l })); } catch { setKids(k => ({ ...k, [e.path]: [] })); } }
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
    await appActions.saveOpenFile(text, ed.baseOf(f));
    if (appState.openFile?.path === f && appState.openFile.content === text && !appState.openFile.dirty) { ed.saved(f, text); setRecovered(null); }
    setRev(r => r + 1);
  };
  const showDiff = async () => {
    const f = path(); if (!f || !appState.activeProject) return;
    if (mode() === 'diff') { setMode('edit'); handle?.show(f); return; }
    try {
      const current = appState.openFile;
      const d = current?.gitPath
        ? await git.diffRef(appState.activeProject, 'worktree', current.gitPath, { session: current.sessionId ?? null })
        : await git.diffTexts(appState.activeProject, f, null);
      setMode('diff'); handle?.diff(f, d.old);
    }
    catch (e) { a.toast({ tone: 'bad', title: 'Sin diff', detail: String(e) }); }
  };
  const sorted = (l: Entry[]) => [...l].sort((x, y) => (x.dir === y.dir ? x.name.localeCompare(y.name) : x.dir ? -1 : 1));
  const Tree = (q: { list: Entry[]; depth: number }) => (
    <For each={sorted(q.list)}>{e => <>
      <li classList={{ on: appState.openFile?.path === e.path, dir: e.dir }} style={{ 'padding-left': 10 + q.depth * 12 + 'px' }} onClick={() => void toggle(e)}>{e.name}{e.dir ? '/' : ''}</li>
      <Show when={e.dir && open()[e.path]}><Tree list={kids()[e.path] ?? []} depth={q.depth + 1} /></Show>
    </>}</For>
  );
  return <div class="tool files"><ul><Tree list={appState.workspaceFiles} depth={0} /></ul>
    <div class="code-wrap">
      <Show when={appState.openFile} fallback={<pre class="code quiet">Elige un archivo del árbol.</pre>}>
        <header class="code-head"><span class="mono">{path().replace(appState.activeProject ?? '', '').replace(/^[\\/]+/, '')}</span><Show when={isDirty()}><span class="tag">sin guardar</span></Show><span class="grow" />
          <button class="btn quiet sm" classList={{ on: mode() === 'diff' }} onClick={() => void showDiff()}>{mode() === 'diff' ? 'Editar' : 'Cambios'}</button>
          <Show when={isDirty()}><button class="btn quiet sm" onClick={() => { ed.discard(path()); setRecovered(null); setRev(r => r + 1); handle?.show(path()); }}>Descartar</button><button class="btn solid sm" onClick={() => void save()}>Guardar</button></Show></header>
        <Show when={recovered()}>{r => <div class="callout settled editor-callout" classList={{ bad: r().conflict }}><Icon name="alert" size={16} /><div><strong>Borrador recuperado</strong><span>{r().conflict ? 'El archivo cambió en disco desde que guardaste el borrador. Revisa antes de guardar.' : 'Tenías cambios sin guardar en este archivo.'}</span></div></div>}</Show>
      </Show>
      <div class="editor-slot" classList={{ gone: !appState.openFile }} ref={el => queueMicrotask(() => {
        handle = ed.mount(el); handle.onChange(() => setRev(r => r + 1)); handle.onSave(() => void save());
        if (path()) handle.show(path());
        onCleanup(() => handle?.dispose());
      })} />
    </div>
  </div>;
}
function DemoArchivos(p: { app: App }) {
  const [sel, setSel] = createSignal('    store.rs');
  return <div class="tool files"><ul><For each={TREE}>{f => <li classList={{ on: sel() === f, dir: f.trim().endsWith('/') }} onClick={() => setSel(f)} style={{ 'padding-left': 10 + (f.length - f.trimStart().length) * 5 + 'px' }}>{f.trim()}</li>}</For></ul>
    <pre class="code">{`// ${sel().trim()} · ${p.app.project()?.name}\npub fn grant(scope: Scope, action: &str) -> Result<()> {\n    db.insert(scope, action)?;\n    Ok(())\n}`}</pre></div>;
}
export function Observar(p: { app: App }) {
  const a = p.app;
  return <div class="tool obs"><For each={a.w.sessions.filter(s => s.projectId === a.projectId())}>{s => <button class="hrow" onClick={() => a.openSession(s.id)}><span class={'mark mark-' + s.state} /><b>{s.title}</b><em>{s.agent} · {s.model ?? ''}</em></button>}</For></div>;
}
