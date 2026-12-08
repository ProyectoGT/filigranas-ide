// Terminal, Archivos y Observar: vistas compactas de las herramientas de Contraluz.
import { For, Show, createSignal } from 'solid-js';
import { api as ipcApi, type Entry } from '../../ipc';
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
  // Árbol real del proyecto: las carpetas se despliegan bajo demanda; el archivo se abre y edita en el sitio.
  const [kids, setKids] = createSignal<Record<string, Entry[]>>({});
  const [open, setOpen] = createSignal<Record<string, boolean>>({});
  const [draft, setDraft] = createSignal<string | null>(null);
  const toggle = async (e: Entry) => {
    if (!e.dir) { setDraft(null); await appActions.openFileInEditor(e.path); return; }
    const now = !open()[e.path];
    setOpen(o => ({ ...o, [e.path]: now }));
    if (now && !kids()[e.path]) { try { const l = await ipcApi.listDir(e.path); setKids(k => ({ ...k, [e.path]: l })); } catch { setKids(k => ({ ...k, [e.path]: [] })); } }
  };
  const sorted = (l: Entry[]) => [...l].sort((x, y) => (x.dir === y.dir ? x.name.localeCompare(y.name) : x.dir ? -1 : 1));
  const Tree = (q: { list: Entry[]; depth: number }) => (
    <For each={sorted(q.list)}>{e => <>
      <li classList={{ on: appState.openFile?.path === e.path, dir: e.dir }} style={{ 'padding-left': 10 + q.depth * 12 + 'px' }} onClick={() => void toggle(e)}>{e.name}{e.dir ? '/' : ''}</li>
      <Show when={e.dir && open()[e.path]}><Tree list={kids()[e.path] ?? []} depth={q.depth + 1} /></Show>
    </>}</For>
  );
  const content = () => draft() ?? appState.openFile?.content ?? '';
  return <div class="tool files"><ul><Tree list={appState.workspaceFiles} depth={0} /></ul>
    <Show when={appState.openFile} fallback={<pre class="code quiet">Elige un archivo del árbol.</pre>}>
      <div class="code-wrap">
        <header class="code-head"><span class="mono">{appState.openFile!.path.replace(appState.activeProject ?? '', '').replace(/^\//, '')}</span><span class="grow" />
          <Show when={draft() !== null && draft() !== appState.openFile!.content}><button class="btn solid sm" onClick={async () => { await appActions.saveOpenFile(draft()!); setDraft(null); }}>Guardar</button></Show></header>
        <textarea class="code" spellcheck={false} value={content()} onInput={e => setDraft(e.currentTarget.value)}
          onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); if (draft() !== null) void appActions.saveOpenFile(draft()!).then(() => setDraft(null)); } }} />
      </div>
    </Show>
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
