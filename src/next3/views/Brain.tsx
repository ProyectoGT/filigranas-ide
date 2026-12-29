// Brain: un único lienzo infinito. Tarjetas, grupos y conexiones; los agentes proponen,
// el usuario acepta. Cada tarjeta conserva su procedencia.
import { For, Show, batch, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import type { CanvasCard, CanvasEdge, NoteKind, NoteStatus } from '../types';
import { CIcon, Icon } from '../ui/Icon';
import './Brain.css';
import { aplicarDecisionArista, createBrainContextTracker, decidirPropuestaCanvas, isProposalCard, persistirNotaProvisional, provisionalesObsoletas } from '../../brainCanvasModel';
import { quitarTarjeta } from '../data/pure';

export const KIND: Record<NoteKind, string> = { decision: 'Decisión', requirement: 'Requisito', constraint: 'Restricción', learning: 'Aprendizaje', doc: 'Documento', idea: 'Idea', reference: 'Referencia' };
export const STATUS: Record<NoteStatus, string> = { verified: 'Verificado', approved: 'Aprobado', hypothesis: 'Hipótesis', proposal: 'Propuesta' };
const TONE: Record<string, string> = { text: 'Nota', image: 'Imagen', reference: 'Referencia', question: 'Pregunta' };
const fmt = (t?: number) => (t ? new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '');

export function Brain(p: { app: App }) {
  const a = p.app;
  const pid = () => a.projectId();
  const c = () => a.w.canvas[pid()] ?? { cards: [], edges: [], groups: [] };
  const [view, setView] = createSignal({ x: 40, y: 30, k: 0.9 });
  const [q, setQ] = createSignal('');
  const [link, setLink] = createSignal<string>();
  const [editing, setEditing] = createSignal<string>();
  const [thinking, setThinking] = createSignal(false);
  const sel = () => a.modes.card;
  const setSel = (id: string) => a.setModes('card', id);
  let stage!: HTMLDivElement;

  const note = (id?: string) => a.w.notes.find(n => n.id === id);
  const card = (id: string) => c().cards.find(x => x.id === id);
  const label = (cd: CanvasCard) => note(cd.noteId)?.title ?? (cd.title || cd.text || '');
  const hits = createMemo(() => { const s = q().trim().toLowerCase(); return s ? c().cards.filter(cd => (label(cd) + ' ' + (note(cd.noteId)?.body ?? cd.text ?? '') + ' ' + (note(cd.noteId)?.tags.join(' ') ?? '')).toLowerCase().includes(s)) : []; });
  const setCards = (...args: any[]) => (a.setW as any)('canvas', pid(), 'cards', ...args);

  const center = (cd: CanvasCard) => { const r = stage.getBoundingClientRect(), k = view().k; setView({ k, x: r.width / 2 - (cd.x + cd.w / 2) * k, y: r.height / 2 - (cd.y + 60) * k }); };
  const toWorld = (cx: number, cy: number) => { const r = stage.getBoundingClientRect(), v = view(); return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k }; };
  const edgePath = (f: string, t: string) => {
    const A = card(f), B = card(t); if (!A || !B) return '';
    const ax = A.x + A.w / 2, bx = B.x + B.w / 2, ay = A.y + 50, by = B.y + 50;
    if (Math.abs(bx - ax) > Math.abs(by - ay)) { const x1 = ax < bx ? A.x + A.w : A.x, x2 = ax < bx ? B.x : B.x + B.w, m = (x1 + x2) / 2; return `M${x1} ${ay} C${m} ${ay} ${m} ${by} ${x2} ${by}`; }
    const y1 = ay < by ? A.y + 110 : A.y, y2 = ay < by ? B.y : B.y + 110, m = (y1 + y2) / 2; return `M${ax} ${y1} C${ax} ${m} ${bx} ${m} ${bx} ${y2}`;
  };

  // Mientras no se haya leído la disposición guardada no se edita: el cambio no se podría guardar y la carga lo
  // sustituiría. Moverse y hacer zoom sí. El aviso sale al intentarlo o si tarda, para que una lectura rápida no parpadee.
  const [aviso, setAviso] = createSignal(false);
  const reintentar = () => { setAviso(true); void a.api.releerLienzo?.(); };
  const fallida = () => a.w.sync?.lienzo === 'error';
  const bloqueado = () => !a.lienzoListo() && (aviso() || fallida());
  const editable = () => a.lienzoListo() || (setAviso(true), false);
  createEffect(on([pid, a.lienzoListo], ([, listo]) => {
    setAviso(false);
    if (listo) return;
    const t = setTimeout(() => setAviso(true), 400);
    onCleanup(() => clearTimeout(t));
  }));

  function addCard(x: number, y: number, tone: CanvasCard['tone'] = 'text') {
    if (!editable()) return;
    const id = 'c' + Date.now();
    setCards((l: CanvasCard[]) => [...l, { id, x: x - 110, y: y - 30, w: 220, tone, title: '', text: '', at: Date.now() }]);
    setSel(id); setEditing(id);
  }
  // La tarjeta provisional sólo se retira de su proyecto de origen cuando el núcleo confirma la nota.
  const brainCtx = createBrainContextTracker(pid());
  const saving = new Set<string>();
  const confirmedProvisionals = new Map<string, Set<string>>();
  const deciding = new Set<string>();
  const archiving = new Set<string>();
  let askTimer: ReturnType<typeof setTimeout> | undefined;

  createEffect(on(pid, (nextPid) => {
    brainCtx.sync(nextPid);
    setLink(undefined);
    setEditing(undefined);
    drag = null;
  }));

  createEffect(() => {
    const curPid = pid();
    const stale = provisionalesObsoletas(curPid, c().cards, confirmedProvisionals);
    if (stale.length && a.w.canvas[curPid]) {
      const drop = new Set(stale);
      (a.setW as any)('canvas', curPid, 'cards', (l: CanvasCard[]) => l.filter(x => !drop.has(x.id)));
    }
  });

  const persist = (ed: CanvasCard) => {
    const originPid = pid();
    return persistirNotaProvisional(
      ed.id,
      originPid,
      saving,
      async () => (await a.api.saveNote?.(ed.title || (ed.text ?? '').split('\n')[0].slice(0, 120), ed.title ? ed.text ?? '' : '', ed.kind ?? (ed.tone === 'question' ? 'learning' : 'decision'))) ?? false,
      (targetPid, id) => { if (a.w.canvas[targetPid]) (a.setW as any)('canvas', targetPid, 'cards', (l: CanvasCard[]) => l.filter(x => x.id !== id)); },
      confirmedProvisionals,
    );
  };
  function ask() {
    const snap = brainCtx.snapshot();
    setThinking(true);
    clearTimeout(askTimer);
    askTimer = setTimeout(() => {
      askTimer = undefined;
      setThinking(false);
      if (!brainCtx.isCurrent(snap)) return;
      const id = 'n' + Date.now(), cid = 'c' + Date.now();
      a.addNote({ id, projectId: snap.projectId, title: 'Mostrar el origen de cada permiso en Ajustes', kind: 'idea', status: 'proposal', tags: ['permisos', 'ui'], at: Date.now(), links: ['n1'],
        body: 'Enlazar cada concesión con la conversación donde se concedió, usando la procedencia que ya guarda Brain.', source: { sessionId: 's1', messageId: 'm14', author: 'Steve' } });
      const anchor = card('c3') ?? c().cards[0];
      (a.setW as any)('canvas', snap.projectId, 'cards', (l: CanvasCard[]) => [...l, { id: cid, noteId: id, x: (anchor?.x ?? 200) + 300, y: (anchor?.y ?? 200) + 20, w: 240, proposed: true }]);
      if (anchor) a.setW('canvas', snap.projectId, 'edges', l => [...l, { from: anchor.id, to: cid, label: 'responde', proposed: true }]);
      setSel(cid);
      a.toast({ tone: 'info', title: 'Steve propone una tarjeta', detail: 'Acéptala o descártala en el lienzo' });
    }, 1400);
  }
  const inferencesLoaded = () => a.real && a.w.sync?.project === pid() && a.w.sync?.inferences === 'ok';
  async function accept(cd: CanvasCard, share = false) {
    if (!editable()) return;
    const noteStatus = note(cd.noteId)?.status;
    const title = label(cd), antes = cd.id;
    // Aceptar siempre exige confirmación del núcleo: nunca puede dar como aceptado lo que el núcleo no confirmó.
    const needsConfirm = a.real && isProposalCard(cd, noteStatus);
    await decidirPropuestaCanvas({
      card: cd,
      approve: true,
      share,
      real: needsConfirm,
      inFlight: deciding,
      context: brainCtx,
      decideApi: a.api.decideProposal ? (id, ok, sh) => a.api.decideProposal!(id, ok, sh) : undefined,
      onConfirmed: (snap) => {
        if (a.w.canvas[snap.projectId]) {
          (a.setW as any)('canvas', snap.projectId, 'cards', (x: CanvasCard) => x.id === cd.id, 'proposed', false);
          a.setW('canvas', snap.projectId, 'edges', e => e.to === cd.id || e.from === cd.id, 'proposed', false);
        }
        // La tarjeta ya es la del recuerdo (otro ID): la selección, el arrastre y la conexión a medias la siguen.
        const entrada = cd.noteId ? a.recuerdoDe(snap.projectId, cd.noteId) : undefined;
        if (entrada !== undefined) {
          const nueva = 'c' + entrada;
          if (sel() === antes) setSel(nueva);
          if (link() === antes) setLink(nueva);
          if (drag?.id === antes) drag.id = nueva;
          drag?.kids?.forEach(k => { if (k.id === antes) k.id = nueva; });
        }
        if (cd.noteId) a.setNote(cd.noteId, { status: 'approved' });
        if (!a.real) a.toast({ tone: 'ok', title: 'Incorporado a Brain', detail: title });
      },
    });
  }
  function acceptEdge(edge: CanvasEdge, ok: boolean) {
    const originPid = pid();
    if (!a.w.canvas[originPid]) return;
    a.setW('canvas', originPid, 'edges', l => aplicarDecisionArista(l, edge, ok));
  }
  async function remove(cd: CanvasCard) {
    if (!editable()) return;
    const noteStatus = note(cd.noteId)?.status;
    const proposal = isProposalCard(cd, noteStatus, inferencesLoaded());
    if (proposal) {
      await decidirPropuestaCanvas({
        card: cd,
        approve: false,
        share: false,
        real: a.real,
        inFlight: deciding,
        context: brainCtx,
        decideApi: a.api.decideProposal ? (id, ok, sh) => a.api.decideProposal!(id, ok, sh) : undefined,
        onConfirmed: (snap) => {
          if (a.w.canvas[snap.projectId]) {
            (a.setW as any)('canvas', snap.projectId, 'cards', (l: CanvasCard[]) => l.filter(x => x.id !== cd.id));
            a.setW('canvas', snap.projectId, 'edges', l => l.filter(e => e.from !== cd.id && e.to !== cd.id));
          }
          if (cd.noteId) a.setW('notes', l => l.filter(n => n.id !== cd.noteId));
          if (sel() === cd.id) setSel('');
        },
      });
      return;
    }
    const originPid = pid();
    const cv = a.w.canvas[originPid];
    if (cv) {
      const next = quitarTarjeta(cv, cd.id, par => a.enBrain(originPid, par));
      batch(() => {
        (a.setW as any)('canvas', originPid, 'cards', next.cards);
        a.setW('canvas', originPid, 'edges', next.edges);
        (a.setW as any)('canvas', originPid, 'omitted', next.omitted?.length ? next.omitted : undefined);
      });
    }
    if (sel() === cd.id) setSel('');
  }
  async function archive(noteId: string) {
    if (!editable() || !a.api.archiveNote || archiving.has(noteId)) return;
    archiving.add(noteId);
    try { await a.api.archiveNote(noteId); } finally { archiving.delete(noteId); }
  }

  let drag: { kind: 'pan' | 'card' | 'group'; id?: string; sx: number; sy: number; ox: number; oy: number; kids?: { id: string; x: number; y: number }[] } | null = null;
  const onDown = (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('.cv-ui,[contenteditable=true],input,button')) return;
    const cardEl = t.closest('.cv-card') as HTMLElement | null;
    const groupEl = t.closest('.cv-group-label') as HTMLElement | null;
    if (cardEl && a.lienzoListo()) { const cd = card(cardEl.dataset.id!)!; drag = { kind: 'card', id: cd.id, sx: e.clientX, sy: e.clientY, ox: cd.x, oy: cd.y }; stage.setPointerCapture(e.pointerId); return; }
    if (groupEl) {
      const g = c().groups.find(x => x.id === groupEl.dataset.id)!;
      const kids = c().cards.filter(cd => cd.x >= g.x && cd.y >= g.y && cd.x < g.x + g.w && cd.y < g.y + g.h).map(cd => ({ id: cd.id, x: cd.x, y: cd.y }));
      drag = { kind: 'group', id: g.id, sx: e.clientX, sy: e.clientY, ox: g.x, oy: g.y, kids }; stage.setPointerCapture(e.pointerId); return;
    }
    const ed = editing() && card(editing()!);
    if (a.real && ed && !ed.noteId && (ed.title || ed.text)) {
      void persist(ed);
    }
    setSel(''); setEditing(undefined);
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view().x, oy: view().y }; stage.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return; const k = view().k, dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (drag.kind === 'pan') setView(v => ({ ...v, x: drag!.ox + dx, y: drag!.oy + dy }));
    else if (drag.kind === 'card') setCards((x: CanvasCard) => x.id === drag!.id, { x: drag.ox + dx / k, y: drag.oy + dy / k });
    else {
      a.setW('canvas', pid(), 'groups', g => g.id === drag!.id, { x: drag.ox + dx / k, y: drag.oy + dy / k });
      for (const kd of drag.kids!) setCards((x: CanvasCard) => x.id === kd.id, { x: kd.x + dx / k, y: kd.y + dy / k });
    }
  };
  const zoomAt = (f: number, mx: number, my: number) => { const v = view(), k = Math.min(2.2, Math.max(0.25, v.k * f)); setView({ k, x: mx - (mx - v.x) * (k / v.k), y: my - (my - v.y) * (k / v.k) }); };
  const zoom = (f: number) => { const r = stage.getBoundingClientRect(); zoomAt(f, r.width / 2, r.height / 2); };
  const fit = () => {
    const cs = c().cards; if (!cs.length || !stage) return; const r = stage.getBoundingClientRect(); if (!r.width) return;
    const x0 = Math.min(...cs.map(x => x.x)), y0 = Math.min(...cs.map(x => x.y)), x1 = Math.max(...cs.map(x => x.x + x.w)), y1 = Math.max(...cs.map(x => x.y + 170));
    const k = Math.min(1.1, (r.width - 80) / (x1 - x0), (r.height - 140) / (y1 - y0)); setView({ k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - 40 - (y1 - y0) * k) / 2 - y0 * k + 20 });
  };
  onMount(() => {
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setView(v => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(() => { if (!fitted && stage.clientWidth) { fitted = true; const s = card(sel()); s ? center(s) : fit(); } });
    let fitted = false; ro.observe(stage);
    onCleanup(() => { clearTimeout(askTimer); stage.removeEventListener('wheel', wheel); ro.disconnect(); });
  });
  const selCard = () => card(sel());

  return (
    <div class="tool brain">
      <div class="cv" ref={stage} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag = null)}
        onDblClick={e => { if ((e.target as HTMLElement).closest('.cv-card,.cv-ui')) return; const w = toWorld(e.clientX, e.clientY); addCard(w.x, w.y); }}
        style={{ '--gx': view().x + 'px', '--gy': view().y + 'px', '--gs': 22 * view().k + 'px' } as any}>
        <div class="cv-world" style={{ transform: `translate(${view().x}px, ${view().y}px) scale(${view().k})` }}>
          <For each={c().groups}>{g => (
            <div class="cv-group" style={{ left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' }}>
              <span class="cv-group-label" data-id={g.id} onDblClick={e => { e.stopPropagation(); const v = prompt; void v; (e.currentTarget as HTMLElement).contentEditable = 'true'; (e.currentTarget as HTMLElement).focus(); }}
                onBlur={e => { (e.currentTarget as HTMLElement).contentEditable = 'false'; a.setW('canvas', pid(), 'groups', x => x.id === g.id, 'label', e.currentTarget.textContent ?? ''); }}>{g.label}</span>
            </div>
          )}</For>
          <svg class="cv-edges">
            <For each={c().edges.filter(e => card(e.from) && card(e.to))}>{e => <path classList={{ proposed: e.proposed, hot: sel() === e.from || sel() === e.to }} d={edgePath(e.from, e.to)} />}</For>
          </svg>
          <For each={c().edges}>{e => (
            <Show when={e.proposed && card(e.from) && card(e.to) && !card(e.to)?.proposed}>
              <div class="cv-edge-prop" style={{ left: ((card(e.from)!.x + card(e.from)!.w / 2 + card(e.to)!.x + card(e.to)!.w / 2) / 2) + 'px', top: ((card(e.from)!.y + card(e.to)!.y) / 2 + 120) + 'px' }}>
                <span>{e.label ?? 'Relación propuesta'}</span><button onClick={() => acceptEdge(e, true)}>Aceptar</button><button onClick={() => acceptEdge(e, false)}>No</button>
              </div>
            </Show>
          )}</For>
          <For each={c().cards}>{cd => {
            const n = () => note(cd.noteId);
            const hit = () => !!q() && hits().some(h => h.id === cd.id);
            return (
              <article class="cv-card" data-id={cd.id}
                classList={{ [n()?.status ?? cd.tone ?? 'text']: true, sel: sel() === cd.id, proposed: cd.proposed, linking: link() === cd.id, dim: !!q() && !hit(), hit: hit() }}
                style={{ left: cd.x + 'px', top: cd.y + 'px', width: cd.w + 'px' }}
                onClick={e => {
                  e.stopPropagation();
                  const l = link();
                  if (e.shiftKey || l) { if (!editable()) return; if (l && l !== cd.id) { a.setW('canvas', pid(), 'edges', x => [...x, { from: l, to: cd.id }]); setLink(); } else setLink(cd.id); return; }
                  setSel(cd.id);
                }}
                onDblClick={e => { e.stopPropagation(); if (!cd.noteId) setEditing(cd.id); }}>
                <header class="cv-meta">
                  <Show when={n()} fallback={<span>{TONE[cd.tone ?? 'text']}</span>}><span class={'dot ' + n()!.status} />{KIND[n()!.kind]}</Show>
                  <time>{fmt(n()?.at ?? cd.at)}</time>
                </header>
                <Show when={cd.tone === 'image'}><div class="cv-img"><Icon name="image" size={20} /></div></Show>
                <Show when={editing() === cd.id} fallback={<>
                  <h4>{label(cd) || (cd.noteId ? 'Recuerdo no disponible en esta consulta' : 'Sin título')}</h4>
                  <Show when={n()?.body ?? (cd.title ? cd.text : '')}><p>{n()?.body ?? cd.text}</p></Show>
                </>}>
                  <h4 contentEditable ref={el => queueMicrotask(() => el.focus())} data-ph="Título" onBlur={e => setCards((x: CanvasCard) => x.id === cd.id, 'title', e.currentTarget.textContent ?? '')}>{cd.title}</h4>
                  <p contentEditable data-ph="Escribe…" onBlur={e => setCards((x: CanvasCard) => x.id === cd.id, 'text', e.currentTarget.textContent ?? '')}>{cd.text}</p>
                </Show>
                <Show when={n()?.tags.length}><footer class="cv-tags"><For each={n()!.tags}>{t => <span>#{t}</span>}</For></footer></Show>
                <Show when={cd.proposed}>
                  <div class="cv-propose"><span>{n()?.source?.author ?? 'Agente'} propone</span>
                    <button aria-disabled={bloqueado() || undefined} onClick={e => { e.stopPropagation(); void accept(cd); }}>Aceptar</button><button aria-disabled={bloqueado() || undefined} onClick={e => { e.stopPropagation(); void remove(cd); }}>Descartar</button></div>
                </Show>
              </article>
            );
          }}</For>
        </div>

        <Show when={!c().cards.length && a.lienzoListo()}>
          <div class="empty-state center cv-empty"><p>Un lienzo vacío</p><span>Doble clic para escribir. Los agentes también pueden proponer aquí.</span></div>
        </Show>

        <div class="cv-ui cv-search glass">
          <CIcon name="search" size={14} />
          <input id="brain-q" placeholder="Buscar en Brain" value={q()} onInput={e => setQ(e.currentTarget.value)}
            onKeyDown={e => { if (e.key === 'Enter' && hits()[0]) { setSel(hits()[0].id); center(hits()[0]); } if (e.key === 'Escape') setQ(''); }} />
          <Show when={q()}><span class="cv-hits">{hits().length}</span></Show>
        </div>
        <Show when={q() && hits().length}>
          <ul class="cv-ui cv-results glass">
            <For each={hits().slice(0, 6)}>{h => <li onClick={() => { setSel(h.id); center(h); }}><span class={'dot ' + (note(h.noteId)?.status ?? 'none')} />{label(h)}</li>}</For>
          </ul>
        </Show>

        <Show when={selCard()}>{cd => {
          const n = () => note(cd().noteId);
          return (
            <div class="cv-ui cv-inspect glass">
              <Show when={n()} fallback={<span class="quiet">{TONE[cd().tone ?? 'text']} · tuya</span>}>
                <span class={'status ' + n()!.status}>{STATUS[n()!.status]}</span>
                <Show when={n()!.source} fallback={<span class="quiet">Sin conversación de origen</span>}>
                  <button class="prov" onClick={() => a.openSession(n()!.source!.sessionId)}><CIcon name="thread" size={12} />{a.w.sessions.find(s => s.id === n()!.source!.sessionId)?.title} · {n()!.source!.author}</button>
                </Show>
                <Show when={n()!.status === 'hypothesis'}><button onClick={() => a.setNote(n()!.id, { status: 'verified' })}>Verificar</button></Show>
                <Show when={a.real && n()!.status === 'proposal'}><button aria-disabled={bloqueado() || undefined} onClick={() => void accept(cd(), true)}>Aprobar y compartir</button></Show>
                <Show when={a.real && n()!.status !== 'proposal'}>
                  <button onClick={() => a.api.referenceNote?.(n()!.id)}>@Referenciar</button>
                  <button aria-disabled={bloqueado() || undefined} onClick={() => void archive(n()!.id)}>Archivar</button>
                </Show>
              </Show>
              <Show when={a.real && !cd().noteId}>
                <select aria-label="Tipo de recuerdo" value={cd().kind ?? (cd().tone === 'question' ? 'learning' : 'decision')} onChange={e => setCards((x: CanvasCard) => x.id === cd().id, 'kind', e.currentTarget.value)}>
                  <option value="decision">Decisión</option><option value="requirement">Preferencia</option><option value="constraint">Restricción</option><option value="learning">Hecho</option><option value="reference">Evidencia</option>
                </select>
              </Show>
              <span class="sep" />
              <button aria-disabled={bloqueado() || undefined} onClick={() => editable() && setLink(cd().id)}>Conectar</button>
              <Show when={!cd().noteId}><button onClick={() => setEditing(cd().id)}>Editar</button></Show>
              <Show when={a.real && !cd().noteId && (cd().title || cd().text)}><button onClick={() => void persist(cd())}>Guardar</button></Show>
              <button class="danger" aria-disabled={bloqueado() || undefined} onClick={() => void remove(cd())}>Quitar</button>
            </div>
          );
        }}</Show>
        <Show when={link()}><div class="cv-ui cv-hint glass">Elige la tarjeta de destino · <button onClick={() => setLink()}>Cancelar</button></div></Show>

        <div role="status">
          <Show when={bloqueado()}>
            <div class="cv-ui cv-lectura callout glass">
              <Icon name={fallida() ? 'alert' : 'read'} size={16} />
              <Show when={fallida()} fallback={<div><strong>Leyendo el lienzo guardado…</strong><span>Puedes moverte y hacer zoom. Podrás editar cuando termine.</span></div>}>
                <div><strong>No se pudo leer el lienzo guardado</strong><span>No se puede editar para no pisar lo que ya había. Motivo: {a.w.sync?.lienzoMessage}</span></div>
                <button class="btn solid" onClick={reintentar}>Reintentar</button>
              </Show>
            </div>
          </Show>
        </div>

        <div class="cv-ui cv-tools glass">
          <button aria-disabled={bloqueado() || undefined} onClick={() => { const r = stage.getBoundingClientRect(); const w = toWorld(r.left + r.width / 2, r.top + r.height / 2); addCard(w.x, w.y, 'text'); }}><CIcon name="plus" size={13} />Nota</button>
          <button aria-disabled={bloqueado() || undefined} onClick={() => { const r = stage.getBoundingClientRect(); const w = toWorld(r.left + r.width / 2 + 40, r.top + r.height / 2 + 40); addCard(w.x, w.y, 'question'); }}>Pregunta</button>
          <button aria-disabled={bloqueado() || undefined} onClick={() => { if (!editable()) return; const r = stage.getBoundingClientRect(); const w = toWorld(r.left + 80, r.top + 80); a.setW('canvas', pid(), 'groups', l => [...l, { id: 'g' + Date.now(), label: 'Grupo', x: w.x, y: w.y, w: 420, h: 300 }]); }}>Grupo</button>
          <span class="sep" />
          <Show when={!a.real}>
            <button onClick={ask} disabled={thinking()}><Icon name="sparkle" size={13} />{thinking() ? 'Steve piensa…' : 'Pedir a un agente'}</button>
            <span class="sep" />
          </Show>
          <button onClick={() => zoom(1 / 1.2)} aria-label="Alejar">−</button>
          <span class="zoomv">{Math.round(view().k * 100)} %</span>
          <button onClick={() => zoom(1.2)} aria-label="Acercar">+</button>
          <button onClick={fit}>Encajar</button>
        </div>
      </div>
    </div>
  );
}
