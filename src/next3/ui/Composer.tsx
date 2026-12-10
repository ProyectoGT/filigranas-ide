// Compositor por bloques: texto y adjuntos intercalados conservando su orden.
// `@` llama a un agente, `/` abre herramientas. Pegar, soltar o el clip insertan
// el adjunto justo donde está el cursor.
import { For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { appActions, appState } from '../../app/store';
import * as real from '../data/composer';
import { swapKeptParts } from '../data/pure';
import { insertText, kept, registerComposer } from '../data/inserts';
import type { App } from '../store';
import type { Part, ToolId } from '../types';
import { CIcon, Icon } from './Icon';
import { FileTile } from './MessageView';
import { SessionBar } from './SessionBar';
import { combo } from './WindowChrome';
import { createConfigured } from '../data/sessionConfig';

const TOOLS: [ToolId, string, string][] = [
  ['flow', 'Flow', 'Plan y ejecución'], ['brain', 'Brain', 'Lienzo de conocimiento'], ['entrega', 'Entrega', 'Git, PR, releases'], ['studio', 'Studio', 'Diseño y artifacts'],
  ['browser', 'Browser', 'Navegador y QA'], ['contenedores', 'Contenedores', 'Entornos'], ['terminal', 'Terminal', 'PTY del worktree'], ['archivos', 'Archivos', 'Árbol y editor'],
];
const kb = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

export function Composer(p: { app: App; compact?: boolean }) {
  const a = p.app;
  const [parts, setParts] = createSignal<Part[]>([{ kind: 'text', text: '' }]);
  const [active, setActive] = createSignal(0);
  const [agent, setAgent] = createSignal<string>();
  const [sel, setSel] = createSignal(0);
  const [drag, setDrag] = createSignal(false);
  const areas: HTMLTextAreaElement[] = [];
  let fileInput!: HTMLInputElement;

  const cur = () => { const x = parts()[active()]; return x?.kind === 'text' ? x.text : ''; };
  const setText = (i: number, text: string) => setParts(ps => ps.map((x, j) => (j === i ? { kind: 'text', text } : x)));
  const trigger = createMemo(() => { const m = /(^|\s)([@/])([^\s@/]{0,32})$/.exec(cur()); return m ? { ch: m[2], q: m[3].toLowerCase() } : null; });
  const strip = () => setText(active(), cur().replace(/([@/])[^\s@/]{0,32}$/, ''));
  const insertRef = (v: string) => setText(active(), cur().replace(/@[^\s@/]{0,32}$/, v + ' '));
  const hooks: real.SlashHooks = {
    openModel: () => (document.querySelector('section.ws .sb-model') as HTMLElement | null)?.click(),
    openPerms: () => (document.querySelector('section.ws .sb-perm') as HTMLElement | null)?.click(),
    toggleFocus: () => a.setFocus(!a.focus()),
    toggleConsole: () => a.openTool('terminal'),
  };
  // Escape cierra las sugerencias hasta que cambie lo escrito.
  const [dismissed, setDismissed] = createSignal<string | null>(null);
  const items = createMemo(() => {
    const t = trigger(); if (!t || dismissed() === cur()) return [];
    if (a.real) {
      const sid = a.sessionId() ?? '';
      const q = t.q;
      const refs = t.ch === '@' ? [
        ...appState.workspaceFiles.slice(0, 24).map(f => ({ label: f.name, hint: f.dir ? 'carpeta' : 'archivo', icon: 'archivos', run: () => insertRef('@' + f.name) })),
        ...appState.brainEntries.slice(0, 12).map(b => ({ label: b.title, hint: 'Brain', icon: 'brain', run: () => insertRef('@BRAIN-' + b.id) })),
        ...(appState.engineeringSnapshot?.requirements ?? []).map(r => ({ label: r.title, hint: 'Spec', icon: 'flow', run: () => insertRef('@REQ-' + r.id) })),
      ].filter(i => !q || i.label.toLowerCase().includes(q)) : [
        ...real.slashItems(sid, q, hooks).filter(c => c.ok).map(c => ({ label: c.l.slice(1), hint: c.desc, icon: 'terminal', run: () => { strip(); c.fn(); queueMicrotask(adoptDraft); } })),
        { label: 'hilo', hint: 'Delegar lo escrito en una subsesión', icon: 'thread', run: () => { strip(); delegate(); } },
        ...TOOLS.map(([id, label, hint]) => ({ label: label.toLowerCase(), hint, icon: id, run: () => { strip(); a.openTool(id); } })),
      ].filter(i => i.label.startsWith(q));
      return refs.slice(0, 8);
    }
    const l = t.ch === '@'
      ? a.w.agents.map(g => ({ label: g.name, hint: g.role, icon: 'equipo', run: () => { setAgent(g.name); strip(); } }))
      : [{ label: 'Hilo', hint: 'Delegar lo escrito en una subsesión', icon: 'thread', run: () => { strip(); const t = parts().map(x => x.kind === 'text' ? x.text : '').join(' ').trim() || 'Nuevo hilo'; a.createThread(t.slice(0, 48), agent() ?? 'Rahul', parts().filter(x => x.kind === 'file' || x.text.trim())); setParts([{ kind: 'text', text: '' }]); } },
         ...TOOLS.map(([id, label, hint]) => ({ label, hint, icon: id, run: () => { strip(); a.openTool(id); } }))];
    return l.filter(i => i.label.toLowerCase().startsWith(t.q)).slice(0, 7);
  });
  const empty = () => parts().every(x => x.kind === 'text' && !x.text.trim());
  const running = () => !!a.streams[a.sessionId()!] || a.session()?.state === 'running';
  const session = () => a.session();
  // El borrador se retira solo cuando el hilo existe: si la creación falla, texto y adjuntos siguen aquí.
  async function delegate() {
    const sid = a.sessionId(), snap = parts();
    const title = snap.map(x => x.kind === 'text' ? x.text : '').join(' ').trim() || 'Nuevo hilo';
    if (!sid || !(await a.delegateThread(title.slice(0, 48), session()?.agent ?? 'claude', snap.filter(x => x.kind === 'file' || x.text.trim())))) return;
    kept.delete(sid); appActions.setDraft(sid, '');
    if (a.sessionId() === sid && parts() === snap) reset();
  }
  const reset = () => { setParts([{ kind: 'text', text: '' }]); setActive(0); setAgent(undefined); };
  // Borrador por sesión (modo real): se guarda en el núcleo y se recupera al volver o al reiniciar.
  const adoptDraft = () => { const sid = a.sessionId(); if (!sid) return; const d = appState.drafts[sid] ?? ''; setParts([{ kind: 'text', text: d }]); setActive(0);
    // La capa editable (patches) se redibuja al enfocar el textarea nativo.
    queueMicrotask(() => { const t = areas[0]; if (t && t.value !== d) t.value = d; if (t && (d || document.activeElement?.closest('.flowtext'))) t.focus(); }); };
  if (a.real) {
    createEffect(on(() => a.sessionId(), (sid, from) => {
      const back = sid ? swapKeptParts(kept, from, sid, parts()) : null;
      if (!back) return adoptDraft();
      setParts(back); setActive(0);
    }));
    onCleanup(() => { const sid = a.sessionId(); if (sid) swapKeptParts(kept, sid, '', parts()); });
    // Studio y Brain insertan aquí, en el cursor, sin reemplazar el texto ni los adjuntos.
    createEffect(on(() => a.sessionId(), sid => {
      if (!sid) return;
      onCleanup(registerComposer(sid, (text, sep) => {
        const ta = areas[active()], focused = !!ta && document.activeElement === ta;
        const r = insertText(parts(), active(), focused ? ta.selectionStart : null, text, sep);
        setParts(r.parts); setActive(r.index); syncDraft();
        queueMicrotask(() => { const t = areas[r.index]; if (!t) return; fit(t); if (focused) t.setSelectionRange(r.caret, r.caret); });
      }));
    }));
  }
  const syncDraft = () => { if (!a.real) return; const sid = a.sessionId(); if (!sid || parts().some(x => x.kind === 'file')) return; appActions.setDraft(sid, parts().map(x => (x as any).text ?? '').join(' ')); };
  const queue = () => (a.real ? appState.queuedBySession[a.sessionId()!] ?? [] : []);
  const [editing, setEditing] = createSignal<string | null>(null);

  async function insertFiles(files: File[]) {
    if (!files.length) return;
    const at = active();
    let ready: real.ReadyFile[] | null = null;
    if (a.real) {
      const cur = parts().flatMap(x => (x.kind === 'file' && x.ready ? [x.ready] : []));
      try { ready = await real.readFiles(cur, files); } catch (e) { a.toast({ tone: 'bad', title: 'Adjunto rechazado', detail: e instanceof Error ? e.message : String(e) }); return; }
    }
    const tiles: Part[] = files.map((f, i) => ({ kind: 'file', name: f.name, size: kb(f.size), type: f.type.startsWith('image/') ? 'image' : /\.(ts|tsx|js|rs|json|log|sh|css|md)$/.test(f.name) ? 'code' : 'doc',
      preview: ready?.[i]?.preview ?? (f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined), ready: ready?.[i] }));
    setParts(ps => {
      // parte el texto en la posición del cursor: el adjunto queda justo donde se puso
      const ta = areas[at], pos = ta && ta.selectionStart != null ? ta.selectionStart : null, cur = ps[at];
      if (cur && cur.kind === 'text' && pos != null && pos < cur.text.length)
        return [...ps.slice(0, at), { kind: 'text', text: cur.text.slice(0, pos) }, ...tiles, { kind: 'text', text: cur.text.slice(pos) }, ...ps.slice(at + 1)];
      return [...ps.slice(0, at + 1), ...tiles, { kind: 'text', text: '' }, ...ps.slice(at + 1)];
    });
    setActive(at + tiles.length + 1);
    queueMicrotask(() => { const q = areas[at + tiles.length + 1]; if (q) { q.focus(); q.setSelectionRange(0, 0); } });
  }
  function remove(i: number) {
    setParts(ps => {
      const n = ps.filter((_, j) => j !== i);
      // une los dos textos que quedan contiguos
      const out: Part[] = [];
      for (const x of n) { const last = out[out.length - 1]; if (x.kind === 'text' && last?.kind === 'text') out[out.length - 1] = { kind: 'text', text: [last.text, x.text].filter(Boolean).join(' ') }; else out.push(x); }
      return out;
    });
    setActive(0);
  }
  const [busy, setBusy] = createSignal(false);
  async function submit() {
    if (empty()) return;
    if (a.real) {
      if (busy()) return;
      const saved = parts();
      let sid = a.session() ? a.sessionId()! : '';
      let ok = true;
      if (!sid) {
        // Primer mensaje sin conversación abierta: se crea con lo elegido en la barra.
        setBusy(true);
        const made = await createConfigured().finally(() => setBusy(false));
        if (!made) return;
        sid = made.sid; ok = made.ready;
      }
      ok = ok && await real.send(sid, saved.map(x => (x.kind === 'text' ? x : { kind: 'file' as const, name: x.name, ready: x.ready })), hooks);
      if (!ok && a.sessionId() === sid) setParts(saved);
      if (ok) { kept.delete(sid); adoptDraft(); queueMicrotask(() => { areas[0].style.height = 'auto'; areas[0].focus(); }); }
      return;
    }
    const clean = parts().filter(x => x.kind === 'file' || x.text.trim());
    a.send(clean, agent());
    setParts([{ kind: 'text', text: '' }]); setActive(0); setAgent(undefined);
    queueMicrotask(() => { areas[0].style.height = 'auto'; areas[0].focus(); });
  }
  const fit = (el: HTMLTextAreaElement) => { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 200) + 'px'; };
  function key(e: KeyboardEvent, i: number) {
    const l = items();
    if (l.length) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(cur()); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((sel() + 1) % l.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((sel() - 1 + l.length) % l.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); l[sel()].run(); setSel(0); return; }
    }
    const ta = e.currentTarget as HTMLTextAreaElement;
    if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
      if (i > 0 && parts()[i - 1].kind === 'file') { e.preventDefault(); remove(i - 1); return; }
      if (i === 0 && agent()) setAgent(undefined);
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  }

  return (
    <div class="composer" classList={{ typing: !empty() || !!agent(), drag: drag(), compact: p.compact }}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); insertFiles([...(e.dataTransfer?.files ?? [])]); }}>
      <Show when={items().length}>
        <ul class="suggest" role="listbox">
          <For each={items()}>{(it, i) => (
            <li role="option" aria-selected={i() === sel()} classList={{ on: i() === sel() }} onMouseEnter={() => setSel(i())} onMouseDown={e => { e.preventDefault(); it.run(); }}>
              <CIcon name={it.icon === 'equipo' ? 'observar' : it.icon} size={15} /><span>{it.label}</span><em>{it.hint}</em>
            </li>)}</For>
        </ul>
      </Show>
      <Show when={queue().length}>
        <ol class="queue" aria-label="Cola de mensajes">
          <For each={queue()}>{(q, i) => (
            <li>
              <span class="q-n">{i() + 1}</span>
              <Show when={editing() === q.id} fallback={<span class="q-t" onDblClick={() => setEditing(q.id)}>{q.text}</span>}>
                <input class="q-t" value={q.text} autofocus aria-label="Editar mensaje en cola"
                  onKeyDown={e => { if (e.key === 'Enter') { appActions.editQueuedMessage(a.sessionId()!, q.id, e.currentTarget.value); setEditing(null); } else if (e.key === 'Escape') setEditing(null); }}
                  onBlur={e => { appActions.editQueuedMessage(a.sessionId()!, q.id, e.currentTarget.value); setEditing(null); }} />
              </Show>
              <button class="ghost sm" title="Subir" disabled={i() === 0} onClick={() => appActions.reorderQueuedMessage(a.sessionId()!, q.id, -1)}>↑</button>
              <button class="ghost sm" title="Bajar" disabled={i() === queue().length - 1} onClick={() => appActions.reorderQueuedMessage(a.sessionId()!, q.id, 1)}>↓</button>
              <button class="ghost sm" title="Editar" onClick={() => setEditing(editing() === q.id ? null : q.id)}>✎</button>
              <button class="ghost sm" title="Quitar de la cola" onClick={() => appActions.cancelQueuedMessage(a.sessionId()!, q.id)}><Icon name="close" size={12} /></button>
            </li>)}</For>
        </ol>
      </Show>
      <div class="composer-box">
        <button class="clip" classList={{ on: a.tool() === 'terminal' }} title={'Terminal  ' + combo('7')} aria-label="Terminal" onClick={() => a.openTool('terminal')}><CIcon name="terminal" size={15} /></button>
        <button class="clip" title="Adjuntar" onClick={() => fileInput.click()} aria-label="Adjuntar imágenes, documentos o archivos"><Icon name="clip" size={16} /></button>
        <input ref={fileInput} id="composer-files" type="file" multiple hidden onChange={e => { insertFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
        <div class="flowtext">
          <Show when={agent()}><button class="chip" onClick={() => setAgent(undefined)}>@{agent()}</button></Show>
          <Index each={parts()}>{(part, i) => part().kind === 'file'
            ? <FileTile part={part() as any} onRemove={() => remove(i)} />
            : <textarea ref={el => (areas[i] = el)} rows={1} id={'composer-' + i}
                placeholder={i === 0 && parts().length === 1 ? (running() ? 'Añade algo mientras trabaja…' : 'Escribe, adjunta, @ agente, / herramienta') : ''}
                value={(part() as any).text}
                onFocus={() => setActive(i)}
                onInput={e => { setText(i, e.currentTarget.value); setSel(0); fit(e.currentTarget); syncDraft(); }}
                onPaste={e => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); insertFiles(f); } }}
                onKeyDown={e => key(e, i)} />}</Index>
        </div>
        <Show when={running() && empty()} fallback={<button class="send" disabled={empty() || busy()} onClick={submit} aria-label="Enviar"><Icon name="send" size={16} /></button>}>
          <button class="send stop" aria-label="Detener" onClick={() => { if (a.real) { real.stop(a.sessionId()!); return; } a.toast({ tone: 'info', title: 'Detención solicitada', detail: a.session()?.agent + ' terminará el paso actual' }); }}><Icon name="stop" size={14} /></button>
        </Show>
      </div>
      <Show when={a.real}><SessionBar app={a} compact={p.compact} /></Show>
    </div>
  );
}
