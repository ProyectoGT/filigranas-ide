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
import { Icon, IconoDe } from './Icon';
import { callar, decir } from './nombres';
import { FileTile } from './MessageView';
import { SessionBar } from './SessionBar';
import { createConfigured } from '../data/sessionConfig';

const TOOLS: [ToolId, string, string][] = [
  ['flow', 'Flow', 'Plan y ejecución'], ['brain', 'Brain', 'Lienzo de conocimiento'], ['entrega', 'Larry', 'Git, PR, releases'], ['studio', 'Studio', 'Diseño y artifacts'],
  ['browser', 'Browser', 'Navegador y QA'], ['contenedores', 'Contenedores', 'Entornos'], ['terminal', 'Terminal', 'PTY del worktree'], ['archivos', 'Archivos', 'Árbol y editor'],
];
/** Cada orden de «/» con su icono; las que no estén aquí llevan el del terminal. */
const ICONO_ORDEN: Record<string, string> = {
  modelo: 'sparkle', permisos: 'perm-ask', detener: 'stop', revisar: 'review', resumir: 'summary', focus: 'focus', consola: 'terminal',
};
const kb = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

/** `bar={false}`: la barra de modelo/esfuerzo/permisos vive en la cabecera del split (UX-35). */
export function Composer(p: { app: App; compact?: boolean; sessionId?: string | null; bar?: boolean }) {
  const a = p.app;
  const targetSid = () => (p.sessionId !== undefined ? p.sessionId : a.sessionId());
  const targetSession = () => (p.sessionId === undefined ? a.session() : p.sessionId ? a.w.sessions?.find(s => s.id === p.sessionId) : undefined);
  const [parts, setParts] = createSignal<Part[]>([{ kind: 'text', text: '' }]);
  const [active, setActive] = createSignal(0);
  const [agent, setAgent] = createSignal<string>();
  const [sel, setSel] = createSignal(0);
  const [drag, setDrag] = createSignal(false);
  const areas: HTMLTextAreaElement[] = [];
  let root!: HTMLDivElement;
  let fileInput!: HTMLInputElement;
  let mounted = true;
  const blobUrls = new Set<string>();
  const revokeBlob = (url?: string) => {
    if (!url || !url.startsWith('blob:')) return;
    URL.revokeObjectURL(url);
    blobUrls.delete(url);
  };
  onCleanup(() => {
    mounted = false;
    if (a.real) {
      const sid = targetSid();
      if (sid && (p.sessionId === undefined || parts().some(x => x.kind === 'file'))) swapKeptParts(kept, sid, '', parts());
    }
    const retained = new Set<string>();
    for (const ps of kept.values()) {
      for (const x of ps) if (x.kind === 'file' && x.preview?.startsWith('blob:')) retained.add(x.preview);
    }
    for (const url of [...blobUrls]) {
      if (!retained.has(url)) revokeBlob(url);
    }
  });

  const cur = () => { const x = parts()[active()]; return x?.kind === 'text' ? x.text : ''; };
  const setText = (i: number, text: string) => setParts(ps => ps.map((x, j) => (j === i ? { kind: 'text', text } : x)));
  // El editor visible (patches) copia el texto cuando cambia desde fuera.
  createEffect(() => { parts().forEach(x => x.kind === 'text' && x.text); queueMicrotask(() => root?.querySelector('.flowtext')?.dispatchEvent(new Event('ce-sync'))); });
  const canonicalDraft = () => {
    const sid = targetSid();
    if (!sid) return '';
    return a.real ? (appState.drafts[sid] ?? '') : (a.drafts?.[sid] ?? '');
  };
  const syncDraft = () => {
    const sid = targetSid();
    if (!sid || parts().some(x => x.kind === 'file')) return;
    const text = parts().map(x => (x.kind === 'text' ? x.text : '')).join(' ');
    if (a.real) appActions.setDraft(sid, text);
    else a.setDraft?.(sid, text);
  };
  const trigger = createMemo(() => { const m = /(^|\s)([@/])([^\s@/]{0,32})$/.exec(cur()); return m ? { ch: m[2], q: m[3].toLowerCase() } : null; });
  const strip = () => { setText(active(), cur().replace(/([@/])[^\s@/]{0,32}$/, '')); syncDraft(); };
  const insertRef = (v: string) => { setText(active(), cur().replace(/@[^\s@/]{0,32}$/, v + ' ')); syncDraft(); };
  // La barra puede estar en el composer o en la cabecera de su split: se busca en el ancestro más cercano que la contenga.
  const barButton = (sel: string): HTMLElement | null => {
    for (let n: HTMLElement | null | undefined = root; n; n = n.parentElement) {
      const hit = n.querySelector(sel) as HTMLElement | null;
      if (hit) return hit;
    }
    return null;
  };
  const hooks: real.SlashHooks = {
    openModel: () => barButton('.sb-model')?.click(),
    openPerms: () => barButton('.sb-perm')?.click(),
    toggleFocus: () => a.setFocus(!a.focus()),
    toggleConsole: () => a.openTool('terminal'),
  };
  // Escape cierra las sugerencias hasta que cambie lo escrito.
  const [dismissed, setDismissed] = createSignal<string | null>(null);
  const items = createMemo(() => {
    const t = trigger(); if (!t || dismissed() === cur()) return [];
    if (a.real) {
      const sid = targetSid() ?? '';
      const q = t.q;
      const refs = t.ch === '@' ? [
        ...appState.workspaceFiles.slice(0, 24).map(f => ({ label: f.name, hint: f.dir ? 'carpeta' : 'archivo', icon: 'archivos', run: () => insertRef('@' + f.name) })),
        ...appState.brainEntries.slice(0, 12).map(b => ({ label: b.title, hint: 'Brain', icon: 'brain', run: () => insertRef('@BRAIN-' + b.id) })),
        ...(appState.engineeringSnapshot?.requirements ?? []).map(r => ({ label: r.title, hint: 'Spec', icon: 'flow', run: () => insertRef('@REQ-' + r.id) })),
      ].filter(i => !q || i.label.toLowerCase().includes(q)) : [
        ...real.slashItems(sid, q, hooks).filter(c => c.ok).map(c => ({ label: c.l.slice(1), hint: c.desc, icon: ICONO_ORDEN[c.l.slice(1)] ?? 'terminal', run: () => { strip(); const before = appState.drafts[sid]; c.fn(); if (appState.drafts[sid] !== before) queueMicrotask(() => adoptDraft()); } })),
        { label: 'hilo', hint: 'Delegar lo escrito en una subsesión', icon: 'thread', run: () => { strip(); delegate(); } },
        ...TOOLS.map(([id, label, hint]) => ({ label: label.toLowerCase(), hint, icon: id, run: () => { strip(); a.openTool(id); } })),
      ].filter(i => i.label.startsWith(q));
      return refs.slice(0, 8);
    }
    const l = t.ch === '@'
      ? a.w.agents.map(g => ({ label: g.name, hint: g.role, icon: 'equipo', run: () => { setAgent(g.name); strip(); } }))
      : [{ label: 'Hilo', hint: 'Delegar lo escrito en una subsesión', icon: 'thread', run: () => { strip(); const sid = targetSid() ?? undefined; const text = parts().map(x => x.kind === 'text' ? x.text : '').join(' ').trim() || 'Nuevo hilo'; a.createThread(text.slice(0, 48), agent() ?? 'Programador', parts().filter(x => x.kind === 'file' || x.text.trim()), sid); if (sid) a.setDraft?.(sid, ''); setParts([{ kind: 'text', text: '' }]); } },
         ...TOOLS.map(([id, label, hint]) => ({ label, hint, icon: id, run: () => { strip(); a.openTool(id); } }))];
    return l.filter(i => i.label.toLowerCase().startsWith(t.q)).slice(0, 7);
  });
  const selIdx = () => { const n = items().length; return n ? Math.max(0, Math.min(sel(), n - 1)) : 0; };
  // Lo que hace la opción señalada se dice en la línea de abajo.
  createEffect(() => { const it = items()[selIdx()]; if (!it) return; decir(it.hint || it.label); onCleanup(callar); });
  const empty = () => parts().every(x => x.kind === 'text' && !x.text.trim());
  const running = () => {
    const sid = targetSid();
    return (sid ? (!!a.streams[sid] || (a.real && !!appState.streamingBySession[sid])) : false) || targetSession()?.state === 'running';
  };
  const session = () => targetSession();
  const rama = () => session()?.branch || a.project()?.branch;
  // El borrador se retira solo cuando el hilo existe: si la creación falla, texto y adjuntos siguen aquí.
  async function delegate() {
    const sid = targetSid(), snap = parts();
    const title = snap.map(x => x.kind === 'text' ? x.text : '').join(' ').trim() || 'Nuevo hilo';
    if (!sid || !(await a.delegateThread(title.slice(0, 48), session()?.agent ?? 'claude', snap.filter(x => x.kind === 'file' || x.text.trim()), sid))) return;
    kept.delete(sid); appActions.setDraft(sid, '');
    if (mounted && targetSid() === sid && parts() === snap) reset();
  }
  const reset = () => { setParts([{ kind: 'text', text: '' }]); setActive(0); setAgent(undefined); };
  // Borrador por sesión: se guarda en el núcleo (o estado de sesión) y se recupera al volver o compartir panel.
  const adoptDraft = (shouldFocus = p.sessionId === undefined) => {
    const sid = targetSid();
    if (!sid) return;
    const d = canonicalDraft();
    setParts([{ kind: 'text', text: d }]);
    setActive(0);
    // La capa editable (patches) se redibuja al enfocar el textarea nativo.
    queueMicrotask(() => {
      if (!mounted || targetSid() !== sid) return;
      const t = areas[0];
      if (t && t.value !== d) t.value = d;
      const allowFocus = shouldFocus || (!!root && root.contains(document.activeElement));
      if (allowFocus && t && (d || document.activeElement?.closest('.flowtext'))) t.focus();
    });
  };
  if (a.real) {
    createEffect(on(targetSid, (sid, from) => {
      const back = sid ? swapKeptParts(kept, from ?? undefined, sid, parts()) : null;
      if (!back) return adoptDraft(p.sessionId === undefined);
      setParts(back); setActive(0);
      if (!back.some(x => x.kind === 'file')) kept.delete(sid!);
    }));
    // Studio y Brain insertan aquí, en el cursor, sin reemplazar el texto ni los adjuntos.
    createEffect(on(targetSid, sid => {
      if (!sid) return;
      onCleanup(registerComposer(sid, (text, sep) => {
        const ta = areas[active()], focused = !!ta && document.activeElement === ta;
        const r = insertText(parts(), active(), focused ? ta.selectionStart : null, text, sep);
        setParts(r.parts); setActive(r.index); syncDraft();
        queueMicrotask(() => { if (!mounted || targetSid() !== sid) return; const t = areas[r.index]; if (!t) return; fit(t); if (focused) t.setSelectionRange(r.caret, r.caret); });
      }));
    }));
  } else {
    createEffect(on(targetSid, sid => {
      if (!sid) return;
      adoptDraft(false);
    }));
  }
  // Si dos paneles apuntan a la misma sesión canónica, comparten el mismo borrador sin robar el foco.
  let syncedSid = targetSid();
  createEffect(on(
    () => [targetSid(), canonicalDraft()] as const,
    ([sid, d]) => {
      if (sid !== syncedSid) { syncedSid = sid; return; }
      if (!sid || parts().some(x => x.kind === 'file')) return;
      const curText = parts().map(x => (x.kind === 'text' ? x.text : '')).join(' ');
      if (curText === d) return;
      setParts([{ kind: 'text', text: d }]);
      setActive(0);
      queueMicrotask(() => {
        if (!mounted || targetSid() !== sid || parts().some(x => x.kind === 'file')) return;
        const t = areas[0];
        if (t && t.value !== d) t.value = d;
      });
    },
    { defer: true },
  ));
  const queue = () => { const sid = targetSid(); return a.real && sid ? appState.queuedBySession[sid] ?? [] : []; };
  const [editing, setEditing] = createSignal<string | null>(null);

  function spliceFiles(ps: readonly Part[], at: number, pos: number | null, tiles: readonly Part[]): { parts: Part[]; nextActive: number } {
    const idx = Math.max(0, Math.min(at, ps.length - 1));
    const c = ps[idx];
    if (c && c.kind === 'text' && pos != null && pos < c.text.length) {
      return {
        parts: [...ps.slice(0, idx), { kind: 'text', text: c.text.slice(0, pos) }, ...tiles, { kind: 'text', text: c.text.slice(pos) }, ...ps.slice(idx + 1)],
        nextActive: idx + tiles.length + 1,
      };
    }
    return {
      parts: [...ps.slice(0, idx + 1), ...tiles, { kind: 'text', text: '' }, ...ps.slice(idx + 1)],
      nextActive: idx + tiles.length + 1,
    };
  }

  async function insertFiles(files: File[]) {
    if (!files.length) return;
    const sid = targetSid();
    const at = active();
    const ta0 = areas[at];
    const pos0 = ta0 && ta0.selectionStart != null ? ta0.selectionStart : null;
    const baseParts = parts();
    let ready: real.ReadyFile[] | null = null;
    if (a.real) {
      const curFiles = baseParts.flatMap(x => (x.kind === 'file' && x.ready ? [x.ready] : []));
      try { ready = await real.readFiles(curFiles, files); } catch (e) { if (mounted) a.toast({ tone: 'bad', title: 'Adjunto rechazado', detail: e instanceof Error ? e.message : String(e) }); return; }
    }
    const createdBlobs: string[] = [];
    const tiles: Part[] = files.map((f, i) => {
      let preview = ready?.[i]?.preview;
      if (!preview && f.type.startsWith('image/')) {
        preview = URL.createObjectURL(f);
        blobUrls.add(preview);
        createdBlobs.push(preview);
      }
      return {
        kind: 'file', name: f.name, size: kb(f.size),
        type: f.type.startsWith('image/') ? 'image' : /\.(ts|tsx|js|rs|json|log|sh|css|md)$/.test(f.name) ? 'code' : 'doc',
        preview, ready: ready?.[i],
      };
    });
    if (!mounted || (a.real && targetSid() !== sid)) {
      if (a.real && sid) {
        const existing = kept.get(sid) ?? baseParts;
        kept.set(sid, spliceFiles(existing, at, pos0, tiles).parts);
      } else {
        for (const url of createdBlobs) revokeBlob(url);
      }
      return;
    }
    const ta = areas[at], pos = ta && ta.selectionStart != null ? ta.selectionStart : pos0;
    let nextActive = at + tiles.length + 1;
    setParts(ps => {
      // parte el texto en la posición del cursor: el adjunto queda justo donde se puso
      const res = spliceFiles(ps, at, pos, tiles);
      nextActive = res.nextActive;
      return res.parts;
    });
    setActive(nextActive);
    queueMicrotask(() => { if (!mounted || (a.real && targetSid() !== sid)) return; const q = areas[nextActive]; if (q) { q.focus(); q.setSelectionRange(0, 0); } });
  }
  function remove(i: number) {
    const target = parts()[i];
    if (target?.kind === 'file') revokeBlob(target.preview);
    setParts(ps => {
      const n = ps.filter((_, j) => j !== i);
      // une los dos textos que quedan contiguos
      const out: Part[] = [];
      for (const x of n) { const last = out[out.length - 1]; if (x.kind === 'text' && last?.kind === 'text') out[out.length - 1] = { kind: 'text', text: [last.text, x.text].filter(Boolean).join(' ') }; else out.push(x); }
      return out.length ? out : [{ kind: 'text', text: '' }];
    });
    setActive(0);
    if (a.real && !parts().some(x => x.kind === 'file')) {
      const sid = targetSid();
      if (sid) kept.delete(sid);
    }
    syncDraft();
  }
  const [busy, setBusy] = createSignal(false);
  async function submit() {
    if (empty()) return;
    if (a.real) {
      if (busy()) return;
      const saved = parts();
      let sid = targetSession() ? targetSid()! : (p.sessionId ? p.sessionId : '');
      const titular = !sid || (targetSession()?.title === 'Sesión nueva'
        && a.msgs?.[sid]?.length === 0 && !appState.turnsBySession[sid]?.length);
      let ok = true;
      if (!sid) {
        // Primer mensaje sin conversación abierta: se crea con lo elegido en la barra.
        setBusy(true);
        const made = await createConfigured().finally(() => setBusy(false));
        if (!made) return;
        sid = made.sid; ok = made.ready;
      }
      ok = ok && await real.send(sid, saved.map(x => (x.kind === 'text' ? x : { kind: 'file' as const, name: x.name, ready: x.ready })), hooks);
      if (!ok) {
        if (mounted && targetSid() === sid) {
          setParts(saved);
        } else if (sid) {
          kept.set(sid, saved);
          if (!saved.some(x => x.kind === 'file')) {
            appActions.setDraft(sid, saved.map(x => (x.kind === 'text' ? x.text : '')).join(' '));
          }
        }
        return;
      }
      kept.delete(sid);
      // El título sale del primer mensaje: nadie tiene que inventarlo antes de empezar.
      if (titular && !appState.sessions[sid]?.title) {
        const frase = saved.map(x => (x.kind === 'text' ? x.text : '')).join(' ').replace(/\s+/g, ' ').trim().split(/[.?!\n]/)[0];
        const titulo = frase.length > 48 ? frase.slice(0, 48).replace(/\s+\S*$/, '') + '…' : frase;
        if (titulo && !titulo.startsWith('/')) void appActions.renameSession(sid, titulo[0].toUpperCase() + titulo.slice(1), true);
      }
      if (mounted && targetSid() === sid) {
        adoptDraft(true);
        queueMicrotask(() => {
          if (!mounted || targetSid() !== sid) return;
          const t = areas[0];
          if (t) { t.style.height = 'auto'; t.focus(); }
        });
      }
      return;
    }
    const sid = targetSid() ?? undefined;
    const clean = parts().filter(x => x.kind === 'file' || x.text.trim());
    for (const x of clean) if (x.kind === 'file' && x.preview) blobUrls.delete(x.preview);
    a.send(clean, agent(), sid);
    if (sid) a.setDraft?.(sid, '');
    setParts([{ kind: 'text', text: '' }]); setActive(0); setAgent(undefined);
    queueMicrotask(() => { if (!mounted) return; const t = areas[0]; if (t) { t.style.height = 'auto'; t.focus(); } });
  }
  const fit = (el: HTMLTextAreaElement) => { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 200) + 'px'; };
  function key(e: KeyboardEvent, i: number) {
    const l = items();
    if (l.length) {
      const idx = Math.max(0, Math.min(sel(), l.length - 1));
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(cur()); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((idx + 1) % l.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((idx - 1 + l.length) % l.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); l[idx]?.run(); setSel(0); return; }
    }
    const ta = e.currentTarget as HTMLTextAreaElement;
    if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
      if (i > 0 && parts()[i - 1].kind === 'file') { e.preventDefault(); remove(i - 1); return; }
      if (i === 0 && agent()) setAgent(undefined);
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  }

  return (
    <div class="composer" ref={root} data-session={targetSid() ?? ''} classList={{ typing: !empty() || !!agent(), drag: drag(), compact: p.compact }}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); insertFiles([...(e.dataTransfer?.files ?? [])]); }}>
      <Show when={items().length}>
        <ul class="suggest" role="listbox">
          <For each={items()}>{(it, i) => (
            <li role="option" aria-selected={i() === selIdx()} classList={{ on: i() === selIdx() }} onMouseEnter={() => setSel(i())} onMouseDown={e => { e.preventDefault(); it.run(); setSel(0); }}>
              <IconoDe name={it.icon} size={15} /><span>{it.label}</span><em class="mv-sr">{it.hint}</em>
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
                  onKeyDown={e => { if (e.key === 'Enter') { appActions.editQueuedMessage(targetSid()!, q.id, e.currentTarget.value); setEditing(null); } else if (e.key === 'Escape') setEditing(null); }}
                  onBlur={e => { appActions.editQueuedMessage(targetSid()!, q.id, e.currentTarget.value); setEditing(null); }} />
              </Show>
              <button class="ib" title="Subir" data-n="Subir" aria-label="Subir" disabled={i() === 0} onClick={() => appActions.reorderQueuedMessage(targetSid()!, q.id, -1)}><Icon name="up" size={14} /></button>
              <button class="ib" title="Bajar" data-n="Bajar" aria-label="Bajar" disabled={i() === queue().length - 1} onClick={() => appActions.reorderQueuedMessage(targetSid()!, q.id, 1)}><Icon name="down" size={14} /></button>
              <button class="ib" title="Editar" data-n="Editar" aria-label="Editar" onClick={() => setEditing(editing() === q.id ? null : q.id)}><Icon name="edit" size={14} /></button>
              <button class="ib" title="Quitar de la cola" data-n="Quitar de la cola" aria-label="Quitar de la cola" onClick={() => appActions.cancelQueuedMessage(targetSid()!, q.id)}><Icon name="close" size={14} /></button>
            </li>)}</For>
        </ol>
      </Show>
      <div class="composer-box">
        <button class="ib clip" data-n="Adjuntar" onClick={() => fileInput.click()} aria-label="Adjuntar imágenes, documentos o archivos"><Icon name="clip" size={16} /></button>
        <input ref={fileInput} id={p.sessionId === undefined ? 'composer-files' : undefined} type="file" multiple hidden onChange={e => { insertFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
        <div class="flowtext">
          <Show when={agent()}><button class="chip" onClick={() => setAgent(undefined)}>@{agent()}</button></Show>
          <Index each={parts()}>{(part, i) => part().kind === 'file'
            ? <FileTile part={part() as any} onRemove={() => remove(i)} />
            : <textarea ref={el => (areas[i] = el)} rows={1} id={p.sessionId === undefined ? 'composer-' + i : undefined}
                placeholder={i === 0 && parts().length === 1 ? 'Escribe o suelta archivos' : ''}
                value={(part() as any).text}
                onFocus={() => setActive(i)}
                onInput={e => { setText(i, e.currentTarget.value); setSel(0); fit(e.currentTarget); syncDraft(); }}
                onPaste={e => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); insertFiles(f); } }}
                onKeyDown={e => key(e, i)} />}</Index>
        </div>
        <Show when={running() && empty()} fallback={<button class="ib send" disabled={empty() || busy()} onClick={submit} data-n="Enviar · salto de línea con ⇧↵" data-k="↵" aria-label="Enviar"><Icon name="send" size={16} /></button>}>
          <button class="ib send stop" data-n="Detener" aria-label="Detener" onClick={() => { const sid = targetSid(); if (a.real) { if (sid) real.stop(sid); return; } a.toast({ tone: 'info', title: 'Detención solicitada', detail: (targetSession()?.agent ?? a.session()?.agent) + ' terminará el paso actual' }); }}><Icon name="stop" size={16} /></button>
        </Show>
      </div>
      <div class="composer-meta">
        <Show when={rama()}><span class="cm-rama" data-n={'Rama · ' + a.project()!.path}><Icon name="branch" size={14} /><i>{rama()}</i></span></Show>
        <span class="grow" />
        <button type="button" class="ib" classList={{ on: a.tool() === 'terminal' }} data-n="Terminal" data-k="⌃`" aria-label="Terminal" onClick={() => a.openTool('terminal')}><Icon name="terminal" size={15} /></button>
      </div>
      <Show when={a.real && p.bar !== false}><SessionBar app={a} compact={p.compact} sessionId={p.sessionId} /></Show>
    </div>
  );
}
