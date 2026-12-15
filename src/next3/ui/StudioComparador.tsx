import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from 'solid-js';
import { studioArtifacts } from '../../ipc';
import type { StudioArtifact, StudioArtifactComment, StudioArtifactPreview, StudioReviewDispatch } from '../../ipc';
import { canApprove, compareText, groupVersions, imageDataUrl, projectEvidence, reviewLabel, validateRegion } from '../data/studioComparador';
import './StudioComparador.css';

export type StudioComparadorApi = Pick<typeof studioArtifacts, 'list' | 'preview' | 'review' | 'listComments' | 'addComment' | 'sendFeedback'>;
export interface StudioComparadorProps {
  project: string;
  projectName?: string;
  activeSessionId?: number | null;
  api?: StudioComparadorApi;
  onFeedbackDispatched?: (dispatch: StudioReviewDispatch) => void;
  onStatusToast?: (toast: { tone: 'ok' | 'warn' | 'bad'; title: string; detail?: string }) => void;
}
type Draft = { note: string; comment: string; region: string; feedback: string };
const emptyDraft = (): Draft => ({ note: '', comment: '', region: '', feedback: '' });
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function Preview(props: { value: StudioArtifactPreview }) {
  const p = () => props.value.preview;
  const evidence = () => projectEvidence(props.value);
  const image = () => imageDataUrl(props.value.artifact.mime, p().contentBase64, props.value.artifact.bytes);
  const framed = () => ['html_interactive', 'html_static', 'svg'].includes(p().renderMode) && p().htmlDocument !== null;
  return <article class="sc-preview">
    <p>v{props.value.artifact.version} · {reviewLabel(props.value.artifact.reviewState)} · SHA {evidence().sha256}</p>
    <p class="sc-trace">Trabajo: {evidence().workId ?? '—'} · Sesión: {evidence().sessionId ?? '—'} · Run: {evidence().runId ?? '—'} · Origen: {evidence().originKind ?? '—'} {evidence().originRef ?? ''} · SHA verificado: {String(evidence().verifiedSha256)}</p>
    <Show when={!props.value.verifiedSha256}><p role="alert" class="sc-bad">Integridad comprometida: SHA-256 no verificado. Aprobación e incorporación bloqueadas.</p></Show>
    <Show when={p().implicitExecutionBlocked || p().blockedThreats.length > 0}>
      <div class="sc-warn" role="status">Ejecución implícita bloqueada. <For each={p().blockedThreats}>{threat => <span>{threat} </span>}</For></div>
    </Show>
    <Show when={framed()} fallback={
      <Show when={p().renderMode === 'image'} fallback={
        <Show when={p().renderMode !== 'unsupported' && p().renderMode !== 'pdf'} fallback={<p>Vista no soportada: {p().contentUtf8 ?? props.value.artifact.mime}</p>}>
          <pre>{p().contentUtf8 ?? 'Sin contenido textual'}</pre>
        </Show>
      }><Show when={image()} fallback={<p role="alert" class="sc-bad">Imagen rechazada: MIME, formato o tamaño inválido.</p>}>
        <img src={image()!} alt={props.value.artifact.title} />
      </Show></Show>
    }>
      {/* El atributo siempre existe: sandbox vacío significa aislamiento máximo. */}
      <iframe title={`Vista aislada v${props.value.artifact.version}`} sandbox={p().iframeSandbox ?? ''} srcdoc={p().htmlDocument!} />
    </Show>
  </article>;
}

/** Panel independiente: no registra estado global ni se acopla a Tools. */
export default function StudioComparador(props: StudioComparadorProps) {
  const api = () => props.api ?? studioArtifacts;
  const [items, setItems] = createSignal<StudioArtifact[]>([]);
  const [loading, setLoading] = createSignal(true), [listError, setListError] = createSignal('');
  const [key, setKey] = createSignal(''), [baseId, setBaseId] = createSignal(0), [targetId, setTargetId] = createSignal(0);
  const groups = createMemo(() => groupVersions(items(), props.project));
  const group = createMemo(() => groups().find(g => g.logicalKey === key()));
  const [mode, setMode] = createSignal('Lado a lado');
  const [previews, setPreviews] = createSignal<StudioArtifactPreview[]>([]);
  const target = createMemo(() => previews().find(p => p.artifact.id === targetId()));
  const base = createMemo(() => previews().find(p => p.artifact.id === baseId()));
  const [previewLoading, setPreviewLoading] = createSignal(false), [previewError, setPreviewError] = createSignal('');
  const [comments, setComments] = createSignal<StudioArtifactComment[]>([]);
  const [commentsLoading, setCommentsLoading] = createSignal(false), [commentsError, setCommentsError] = createSignal('');
  const [actionError, setActionError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [draft, setDraft] = createSignal<Draft>(emptyDraft());
  const drafts = new Map<string, Draft>();
  let alive = true, cycle = 0, listSeq = 0, previewSeq = 0, commentsSeq = 0, actionSeq = 0;
  const valid = (project: string, generation: number) => alive && props.project === project && generation === cycle;
  const draftKey = () => JSON.stringify([props.project, targetId()]);
  const edit = (field: keyof Draft, value: string) => {
    const updated = { ...draft(), [field]: value };
    drafts.set(draftKey(), updated); setDraft(updated);
  };
  const choose = (logicalKey: string) => {
    const selected = groups().find(g => g.logicalKey === logicalKey);
    setKey(logicalKey); setBaseId(selected?.base.id ?? 0); setTargetId(selected?.objetivo.id ?? 0);
  };

  async function load(project = props.project, generation = cycle) {
    const seq = ++listSeq;
    setLoading(true); setListError(''); setItems([]); setPreviews([]); setBaseId(0); setTargetId(0);
    try {
      const result = await api().list(project);
      if (!valid(project, generation) || seq !== listSeq) return;
      setItems(result.filter(a => !a.project || a.project === project));
      choose(groups()[0]?.logicalKey ?? '');
    } catch (error) {
      if (valid(project, generation) && seq === listSeq) setListError(message(error));
    } finally { if (valid(project, generation) && seq === listSeq) setLoading(false); }
  }

  createEffect(() => {
    const project = props.project;
    untrack(() => {
      cycle++; previewSeq++; commentsSeq++; actionSeq++;
      setComments([]); setCommentsError(''); setPreviewError(''); setActionError(''); setBusy(false); setDraft(emptyDraft());
      void load(project, cycle);
    });
  });
  createEffect(() => {
    const project = props.project, a = baseId(), b = targetId();
    const generation = cycle, seq = ++previewSeq;
    setPreviews([]); setPreviewError(''); setPreviewLoading(Boolean(b));
    if (!b) return;
    void Promise.all([...new Set([a, b].filter(Boolean))].map(id => api().preview(project, id, true))).then(result => {
      if (!valid(project, generation) || seq !== previewSeq) return;
      if (result.some(p => p.artifact.project !== project) || result.some(p => ![a, b].includes(p.artifact.id))) throw new Error('Vista previa de otro proyecto o versión.');
      setPreviews(result);
    }).catch(error => { if (valid(project, generation) && seq === previewSeq) setPreviewError(message(error)); })
      .finally(() => { if (valid(project, generation) && seq === previewSeq) setPreviewLoading(false); });
  });
  async function loadComments(project: string, id: number, generation: number) {
    const seq = ++commentsSeq;
    setCommentsLoading(true); setCommentsError(''); setComments([]);
    try {
      const result = await api().listComments(id, project);
      if (valid(project, generation) && seq === commentsSeq && id === targetId()) setComments(result.filter(c => c.artifactId === id));
    } catch (error) { if (valid(project, generation) && seq === commentsSeq) setCommentsError(message(error)); }
    finally { if (valid(project, generation) && seq === commentsSeq) setCommentsLoading(false); }
  }
  createEffect(() => {
    const project = props.project, id = targetId();
    untrack(() => {
      actionSeq++; setBusy(false); setActionError(''); setComments([]); setCommentsError(''); commentsSeq++;
      setDraft(drafts.get(JSON.stringify([project, id])) ?? emptyDraft());
      if (id) void loadComments(project, id, cycle); else setCommentsLoading(false);
    });
  });
  onCleanup(() => { alive = false; cycle++; listSeq++; previewSeq++; commentsSeq++; actionSeq++; });

  async function act(kind: 'approved' | 'changes_requested' | 'discarded' | 'comment' | 'feedback') {
    if (busy() || !targetId()) return;
    if (kind === 'approved' && !canApprove(target())) { setActionError('Integridad no verificada: aprobación bloqueada.'); return; }
    const project = props.project, generation = cycle, id = targetId(), snapshot = { ...draft() }, seq = ++actionSeq;
    const region = validateRegion(snapshot.region);
    const isComment = kind === 'comment' || kind === 'feedback';
    if (isComment && region.error) { setActionError(region.error); return; }
    const body = kind === 'feedback' ? snapshot.feedback : snapshot.comment;
    if (isComment && !body.trim()) { setActionError('Escribe un comentario antes de enviarlo.'); return; }
    if (isComment && new TextEncoder().encode(body).length > 4000) { setActionError('El comentario supera 4000 bytes UTF-8.'); return; }
    if (kind === 'feedback' && !props.activeSessionId) { setActionError('Selecciona una sesión para enviar feedback.'); return; }
    const current = () => valid(project, generation) && seq === actionSeq && targetId() === id;
    setBusy(true); setActionError('');
    try {
      if (kind === 'comment') {
        const result = await api().addComment(id, body, region.value, project);
        if (!current()) return;
        setComments(previous => [...previous, result]);
        if (draft().comment === snapshot.comment) edit('comment', '');
      } else if (kind === 'feedback') {
        const result = await api().sendFeedback({ project, artifactId: id, regionJson: region.value, comment: body, originSessionId: props.activeSessionId ?? null });
        if (!current()) return;
        setComments(previous => [...previous, result.comment]);
        if (draft().feedback === snapshot.feedback) edit('feedback', '');
        props.onFeedbackDispatched?.(result);
      } else {
        const result = await api().review(project, id, kind, snapshot.note || null);
        if (!current()) return;
        if (result.project !== project || result.id !== id) throw new Error('La revisión recibida no corresponde a esta versión.');
        setItems(previous => previous.map(a => a.id === id ? result : a));
        setPreviews(previous => previous.map(p => p.artifact.id === id ? { ...p, artifact: result } : p));
        if (draft().note === snapshot.note) edit('note', '');
      }
      if (current()) props.onStatusToast?.({ tone: 'ok', title: 'Operación confirmada' });
    } catch (error) {
      if (current()) { setActionError(message(error)); props.onStatusToast?.({ tone: 'bad', title: 'No se pudo completar', detail: message(error) }); }
    } finally { if (current()) setBusy(false); }
  }
  const comparison = createMemo(() => compareText(base()?.preview.contentUtf8 ?? '', target()?.preview.contentUtf8 ?? ''));
  return <section class="studio-comparador" aria-label="Comparador de Studio">
    <header><h2>Versiones · {props.projectName ?? props.project}</h2><button onClick={() => void load()}>Actualizar</button></header>
    <Show when={loading()}><p role="status">Cargando artefactos…</p></Show>
    <Show when={listError()}><div role="alert" class="sc-bad">Error al cargar artefactos: {listError()} <button onClick={() => void load()}>Reintentar</button></div></Show>
    <Show when={!loading() && !listError() && groups().length === 0}><p>Sin artefactos publicados en este proyecto.</p></Show>
    <Show when={!loading() && !listError() && group()}>
      <div class="sc-controls">
        <label>Artefacto<select aria-label="Artefacto" value={key()} onChange={e => choose(e.currentTarget.value)}><For each={groups()}>{g => <option value={g.logicalKey}>{g.logicalKey}</option>}</For></select></label>
        <For each={['A', 'B']}>{side => <label>Versión {side}<select aria-label={`Versión ${side}`} value={side === 'A' ? baseId() : targetId()} onChange={e => side === 'A' ? setBaseId(Number(e.currentTarget.value)) : setTargetId(Number(e.currentTarget.value))}>
          <For each={group()?.versions}>{a => <option value={a.id}>v{a.version} · {reviewLabel(a.reviewState)}</option>}</For>
        </select></label>}</For>
        <label>Modo<select aria-label="Modo" value={mode()} onChange={e => setMode(e.currentTarget.value)}><For each={['Lado a lado', 'Diff unificado', 'Vista previa']}>{m => <option>{m}</option>}</For></select></label>
      </div>
      <Show when={group()!.versions.length === 1}><p>Aún no hay segunda versión para comparar. Vista previa individual.</p></Show>
      <Show when={previewLoading()}><p role="status">Cargando vista previa…</p></Show>
      <Show when={previewError()}><div role="alert" class="sc-bad">Error de vista previa: {previewError()} <button onClick={() => void load()}>Reintentar</button></div></Show>
      <Show when={target()}>{t => <>
        <Show when={mode() === 'Diff unificado' && group()!.versions.length > 1} fallback={
          <div class="sc-pair"><Show when={mode() === 'Lado a lado' && baseId() !== targetId() && base()}>{a => <Preview value={a()} />}</Show><Preview value={t()} /></div>
        }><Preview value={t()} /><p>+{comparison().added} / -{comparison().removed}</p><pre aria-label="Diff unificado">{comparison().unified}</pre></Show>
        <p aria-label="Estado de revisión">Objetivo v{t().artifact.version}: {reviewLabel(t().artifact.reviewState)}</p>
        <label>Nota de revisión<textarea aria-label="Nota de revisión" value={draft().note} onInput={e => edit('note', e.currentTarget.value)} /></label>
        <div class="sc-controls"><button disabled={busy() || !canApprove(t())} onClick={() => void act('approved')}>Aprobar versión</button><button disabled={busy()} onClick={() => void act('changes_requested')}>Pedir cambios</button><button disabled={busy()} onClick={() => void act('discarded')}>Descartar</button></div>
      </>}</Show>
      <h3>Comentarios de la versión objetivo</h3>
      <Show when={commentsLoading()}><p role="status">Cargando comentarios…</p></Show>
      <Show when={commentsError()}><p role="alert" class="sc-bad">Error de comentarios: {commentsError()} <button onClick={() => void loadComments(props.project, targetId(), cycle)}>Reintentar comentarios</button></p></Show>
      <For each={comments()}>{c => <blockquote>{c.body}<Show when={c.regionJson}><pre>{c.regionJson}</pre></Show><small>{c.author}</small></blockquote>}</For>
      <label>Región JSON opcional<textarea aria-label="Región JSON" value={draft().region} onInput={e => edit('region', e.currentTarget.value)} /></label>
      <label>Comentario<textarea aria-label="Comentario" value={draft().comment} onInput={e => edit('comment', e.currentTarget.value)} /></label>
      <button disabled={busy()} onClick={() => void act('comment')}>Añadir comentario</button>
      <label>Feedback a sesión<textarea aria-label="Feedback" value={draft().feedback} onInput={e => edit('feedback', e.currentTarget.value)} /></label>
      <button disabled={busy() || !props.activeSessionId} onClick={() => void act('feedback')}>Enviar feedback</button>
      <Show when={actionError()}><p role="alert" class="sc-bad">{actionError()}</p></Show>
    </Show>
  </section>;
}
