// Studio, Larry, Browser, Contenedores y Ajustes: herramientas de trabajo completas.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { THEMES } from '../types';
import type { App } from '../store';
import { appActions, appState } from '../../app/store';
import { PROVIDERS, quota } from '../data/quota';
import { insertInto } from '../data/composer';
import { paginar, plegar } from '../data/diffVista';
import { controlActions, globallyPaused, pendingAttention } from '../../app/control/controlStore';
import { Icon } from '../ui/Icon';
import { ETIQUETA_PR, estadoPr, type EstadoPublicacion, type Publicacion } from '../data/entrega';
import { construirResumen, describirDivergencia, etiquetaIntegracion, type ConteoCambios, type ResumenLarry as ResumenVM } from '../data/larryResumen';
import { cambiosVisibles, contarFuentes, estadoArchivo, existeEnDisco, ladoInicial, mensajeErrorDiff, resumenLineas, unirCambiosPorRuta, type FiltroCambios, type LadoDiff } from '../data/larryCambios';
import type { LarryStatus } from '../data/backend';
import { seleccionIndice, type AccionIndice } from '../data/larryRevision';
import { unifiedDiff } from '../../unifiedDiff';
import { jevMando, type BranchEntry, type Change, type JevOrchestrationState, type JevPinRecord } from '../../ipc';
import { buildConsoleEquipoZone } from '../../ui/jevContracts';
import { safeText } from '../../ui/sanitize';
import { EXECUTION_PROVIDERS } from '../../providers';
import { Mark } from './Sidebar';
import { LarryCommits } from './LarryCommits';
import { PERMS, engineLabel } from '../data/sessionConfig';
import { GithubCuenta, JevAjustes } from './Cuentas';
import { DatosAjustes } from './DatosAjustes';
import { RealConexiones, RealPreferencias, RealSeguridad } from './Conexiones';
import {
  AGENTES_CONEXION,
  cancelarAgente,
  conectarAgente,
  conexiones,
  esAgenteConectable,
  faseActiva,
  refrescarConexiones,
  textoFaseAgente,
} from '../data/conexiones';
import { ExtensionesPanel } from '../ui/ExtensionesPanel';
import { IssuesPanel } from '../ui/IssuesPanel';
import { registroDe } from '../data/registro';
import { CiStatusPanel } from '../ui/CiStatusPanel';
import StudioComparador from '../ui/StudioComparador';
import { sessionNumber } from '../data/pure';
import { QA_VIEWPORT, QaConsole, QaDom, QaGlove, QaPanel, createQa } from './BrowserQa';
import { previewPendiente, tomarPreview, visita, type PreviewIntent } from '../ui/previewIntent';
import {
  STUDIO_VIEWPORTS,
  clearStudioDraftContent,
  describeStudioVersions,
  formatStudioArtifactMeta,
  formatStudioBrief,
  normalizeScreenUrl,
  readStudioDraft,
  rememberStudioArtifact,
  rememberedStudioArtifact,
  resolveStudioTarget,
  writeStudioDraft,
  type StudioDraft,
} from '../data/studioIdentidad';
import type { JSX } from 'solid-js';
function Segmented<T extends string>(p: { value: T; onChange: (v: T) => void; options: [T, string, string][] }): JSX.Element {
  return <div class="seg-mini">{p.options.map(([v, l]) => <button classList={{ on: p.value === v }} onClick={() => p.onChange(v)}>{l}</button>)}</div>;
}

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 6e4); return m < 0 ? 'en ' + Math.round(-m / 1440) + ' d' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

/* ── Studio ──────────────────────────────────── */
function Mock(p: { v: string }) {
  const v3 = p.v === 'v3';
  return (
    <div class="mock" classList={{ v3 }}>
      <div class="mock-dlg">
        <div class="mock-ico"><Icon name="shield" size={18} /></div>
        <b>{v3 ? 'Ejecutar migración 0042' : '¿Permitir que el Programador ejecute una migración?'}</b>
        <span class="mono">~/.filigranas/permisos.db</span>
        <Show when={!v3}><p>Esta acción modificará tu base de datos local. Puedes revocar el permiso en Ajustes en cualquier momento.</p></Show>
        <div class="mock-row"><Show when={v3}><span class="mock-scope">Sólo filigranas-ide</span></Show><span class="grow" /><i>Denegar</i><em>Permitir</em></div>
      </div>
    </div>
  );
}
/** Modo real: una pantalla registrada sin URL no tiene nada que mostrar; no se sustituye por una demo. */
function ScreenSinUrl(p: { name: string }) {
  return <div class="empty-state center"><p>«{p.name}» no tiene una URL registrada</p><span>No hay vista que mostrar. La pantalla se registró sin dirección o el servicio que la servía ya no está disponible.</span></div>;
}
/** Conversación dueña del proyecto activo: destino de briefs, referencias de issues y feedback de Studio. */
function destinoProyecto(a: App) {
  return resolveStudioTarget({
    real: a.real,
    projectId: a.projectId(),
    projectName: a.project()?.name,
    activeProject: a.real ? appState.activeProject : a.projectId(),
    syncProject: a.w.sync?.project,
    contextLoading: a.real ? (appState.contextLoad.project === a.projectId() && appState.contextLoad.loading) : false,
    activeSessionId: a.api.activeSession?.() || a.sessionId() || null,
    worldSessions: a.w.sessions,
    coreSessions: a.real ? appState.sessions : undefined,
  });
}
type StudioModo = 'canvas' | 'compare' | 'system' | 'versions';
// Modo real: «Versiones» abre el comparador de artifacts H4 (RF-13), haya o no pantallas registradas.
const MODOS_REALES: [StudioModo, string, string][] = [['compare', 'Pantalla', 'expand'], ['versions', 'Versiones', 'studio']];
export function Studio(p: { app: App }) {
  const loading = () => p.app.real && appState.contextLoad.project === p.app.projectId() && appState.contextLoad.loading;
  const failed = () => p.app.real && appState.contextLoad.project === p.app.projectId() && appState.contextLoad.failed.includes('studio');
  const [versiones, setVersiones] = createSignal(false);
  const cambiar = (m: StudioModo) => setVersiones(m === 'versions');
  return (
    <Show when={!(p.app.real && versiones())} fallback={<StudioVersiones app={p.app} onModo={cambiar} />}>
      <Show
        when={p.app.w.artifacts.length}
        fallback={
          <div class="tool studio">
            <Show when={p.app.real}><header class="tool-head"><Segmented value="compare" onChange={cambiar} options={MODOS_REALES} /></header></Show>
            <Show when={!loading()} fallback={<div class="empty-state center"><p>Cargando pantallas de Studio…</p><span>Sincronizando el proyecto activo.</span></div>}>
              <Show when={!failed()} fallback={<div class="empty-state center"><p>No se pudieron cargar las pantallas de Studio</p><span>Reintenta la carga del proyecto para consultar sus pantallas registradas.</span></div>}>
                <div class="empty-state center"><p>Sin pantallas en Studio</p><span>Cuando un agente registre una pantalla del proyecto, aparecerá aquí para revisarla.</span></div>
              </Show>
            </Show>
          </div>
        }
      >
        <StudioView app={p.app} onModo={cambiar} />
      </Show>
    </Show>
  );
}
/** Comparador de versiones de artifacts (RF-13) del proyecto activo; el feedback va a su conversación dueña. */
function StudioVersiones(p: { app: App; onModo: (m: StudioModo) => void }) {
  const a = p.app;
  const sesion = createMemo(() => { const t = destinoProyecto(a); return t.ok ? sessionNumber(t.sessionId) : null; });
  return (
    <div class="tool studio">
      <header class="tool-head">
        <Segmented value="versions" onChange={p.onModo} options={MODOS_REALES} />
        <Show when={!sesion()}><span class="quiet" role="note">Sin conversación activa de este proyecto: el feedback a sesión queda deshabilitado.</span></Show>
      </header>
      <div style={{ flex: '1', 'min-height': '0' }}>
        <StudioComparador project={a.projectId()} projectName={a.project()?.name} activeSessionId={sesion()} onStatusToast={t => a.toast(t)} />
      </div>
    </div>
  );
}
function StudioView(p: { app: App; onModo: (m: StudioModo) => void }) {
  const a = p.app;
  const [split, setSplit] = createSignal(50);
  const [mode, setMode] = createSignal<StudioModo>('compare');
  const [selRev, setSelRev] = createSignal(0);
  const art = createMemo(() => {
    selRev();
    const list = a.w.artifacts;
    const modeId = a.modes.studio;
    const wanted = a.real ? (rememberedStudioArtifact(a.projectId()) ?? modeId) : modeId;
    return list.find(x => x.id === wanted) ?? list[0];
  });
  let box!: HTMLDivElement;
  // Modo real: borrador, región y viewport aislados por dueño (proyecto + artifact).
  const owner = createMemo(() => ({ projectId: a.projectId(), artifactId: art().id }));
  const [draftRev, setDraftRev] = createSignal(0);
  const draft = createMemo(() => { draftRev(); const o = owner(); return readStudioDraft(o.projectId, o.artifactId); });
  const vp = () => draft().vp;
  const region = () => draft().region;
  const brief = () => draft().text;
  const updateDraft = (patch: Partial<StudioDraft>) => {
    const o = owner();
    writeStudioDraft(o.projectId, o.artifactId, patch);
    setDraftRev(n => n + 1);
  };
  const screenUrl = () => normalizeScreenUrl((art() as any).url);
  const screenMeta = createMemo(() => {
    if (!a.real) return undefined;
    const id = art().id;
    return appState.studioScreens.find((d, i) => String(d.id ?? 'scr' + i) === id);
  });
  const versionItems = createMemo(() => describeStudioVersions(art().versions, {
    real: a.real,
    screenApproved: screenMeta()?.approved,
  }));
  const target = createMemo(() => destinoProyecto(a));
  const blockedTarget = createMemo(() => { const t = target(); return t.ok ? null : t; });
  let drag: { projectId: string; artifactId: string; x: number; y: number } | null = null;
  createEffect(on(owner, () => { drag = null; }));
  const at = (e: PointerEvent) => { const r = box.getBoundingClientRect(); return { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) }; };
  const sendBrief = (e: Event) => {
    e.preventDefault();
    const o = owner();
    const cur = art();
    const d = readStudioDraft(o.projectId, o.artifactId);
    const t = d.text.trim(); if (!t) return;
    const res = target();
    if (!res.ok) { a.toast({ tone: 'warn', title: 'Brief no enviado', detail: res.reason }); return; }
    const note = formatStudioBrief({
      projectId: o.projectId,
      projectName: a.project()?.name,
      artifactName: cur.name,
      vp: d.vp,
      region: d.region,
      text: t,
    });
    insertInto(res.sessionId, note, '\n');
    clearStudioDraftContent(o.projectId, o.artifactId);
    setDraftRev(n => n + 1);
    a.toast({ tone: 'ok', title: 'Brief visual en el compositor', detail: cur.name });
  };
  return (
    <div class="tool studio">
      <header class="tool-head">
        <Segmented value={mode()} onChange={m => (m === 'versions' ? p.onModo(m) : setMode(m))} options={a.real ? MODOS_REALES : [['canvas', 'Lienzo', 'canvas'], ['compare', 'Comparar', 'expand'], ['system', 'Sistema', 'studio']]} />
        <span class="flow-name">{art().name} <em>{a.real ? art().kind : `${art().kind} · ${art().by} · hace ${ago(art().updated)}`}</em></span>
        <span class="grow" />
        <Show when={!a.real}><button class="btn quiet" onClick={() => a.toast({ tone: 'info', title: 'El Planificador prepara dos variantes', detail: art().name })}><Icon name="sparkle" size={14} />Variantes</button>
        <button class="btn solid" onClick={() => a.toast({ tone: 'ok', title: 'Artifact publicado', detail: art().name + ' · enlace privado' })}>Publicar</button></Show>
      </header>
      <div class="studio-body">
        <nav class="art-list">
          <For each={a.w.artifacts}>{x => (
            <button classList={{ on: x.id === art().id }} onClick={() => { rememberStudioArtifact(a.projectId(), x.id); a.setModes('studio', x.id); setSelRev(n => n + 1); }}>
              <span class="thumb"><i /><i /><i /></span><b>{x.name}</b><span>{formatStudioArtifactMeta(x.kind, x.versions, a.real)}</span>
            </button>
          )}</For>
        </nav>
        <div class="art-stage">
          <Show when={mode() === 'compare'}>
            <div class="compare" ref={box} classList={{ annotating: a.real && !!screenUrl() }}
              style={a.real ? { 'max-width': vp().split('×')[0] + 'px' } : undefined}
              onPointerDown={e => {
                if (!a.real || !screenUrl()) return;
                const o = owner();
                const pt = at(e);
                drag = { projectId: o.projectId, artifactId: o.artifactId, x: pt.x, y: pt.y };
                updateDraft({ region: { ...pt, w: 0, h: 0 } });
                box.setPointerCapture?.(e.pointerId);
              }}
              onPointerUp={() => {
                if (!drag) return;
                const o = owner();
                const same = drag.projectId === o.projectId && drag.artifactId === o.artifactId;
                drag = null;
                if (!same) return;
                const g = region();
                if (g && g.w < 4 && g.h < 4) updateDraft({ region: null });
              }}
              onPointerMove={e => {
                if (e.buttons !== 1) return;
                if (a.real) {
                  if (!drag) return;
                  const o = owner();
                  if (drag.projectId !== o.projectId || drag.artifactId !== o.artifactId) { drag = null; return; }
                  const pt = at(e);
                  updateDraft({ region: { x: Math.min(drag.x, pt.x), y: Math.min(drag.y, pt.y), w: Math.abs(pt.x - drag.x), h: Math.abs(pt.y - drag.y) } });
                  return;
                }
                const r = box.getBoundingClientRect(); setSplit(Math.min(95, Math.max(5, ((e.clientX - r.left) / r.width) * 100)));
              }}>
              <Show when={a.real && !!screenUrl() ? region() : null}>{g => <div class="studio-region" style={{ left: g().x + 'px', top: g().y + 'px', width: g().w + 'px', height: g().h + 'px' }} />}</Show>
              <Show when={screenUrl()} fallback={a.real ? <ScreenSinUrl name={art().name} /> : <><div class="cmp-layer"><Mock v="v2" /><span class="cmp-tag l">v2</span></div>
              <div class="cmp-layer top" style={{ 'clip-path': `inset(0 0 0 ${split()}%)` }}><Mock v="v3" /><span class="cmp-tag r">v3 · actual</span></div>
              <div class="cmp-handle" style={{ left: split() + '%' }}><span /></div></>}>
                <iframe class="studio-frame" src={screenUrl()} title={art().name} sandbox="allow-scripts allow-same-origin" />
              </Show>
            </div>
            <Show when={!a.real}><p class="cmp-note">v3 quita el párrafo explicativo y muestra el alcance del permiso. Arrastra para comparar.</p></Show>
          </Show>
          <Show when={mode() === 'canvas'}>
            <div class="artboards">
              <For each={['Escritorio', 'Compacto', 'Oscuro']}>{(n, i) => <figure class={'artboard ab' + i()}><figcaption>{n}</figcaption><Mock v="v3" /></figure>}</For>
            </div>
          </Show>
          <Show when={mode() === 'system'}>
            <div class="system">
              <section><h3>Tipografía</h3>
                <p class="ds-serif">Instrument Serif · títulos</p><p class="ds-sans">Geist · texto de 15/1.68</p><p class="ds-mono">Geist Mono · rutas y código</p></section>
              <section><h3>Color</h3><div class="swatches">
                <For each={['--bg', '--raise', '--ink', '--ink2', '--acc', '--warn', '--bad', '--ok']}>{c => <span style={{ background: `var(${c})` }}><em>{c.slice(2)}</em></span>}</For></div></section>
              <section><h3>Movimiento</h3>
                <ul class="rows"><li><span>Rápido · hover, pulsación</span><em>140 ms · ease-out</em></li><li><span>Panel · cajones, hojas</span><em>320 ms · cubic-bezier(.2,.8,.2,1)</em></li><li><span>Vista · cambio de herramienta</span><em>View Transitions · 280 ms</em></li><li><span>Reduced motion</span><em>todo a 0 ms</em></li></ul></section>
              <section><h3>Materiales</h3><div class="materials"><div class="glass mat">Liquid Glass<span>dock, barra, hojas flotantes</span></div><div class="mat paper">Papel<span>lectura y conversación</span></div></div></section>
            </div>
          </Show>
        </div>
        <aside class="insp">
          <Show when={a.real}>
            <h4>Viewport</h4>
            <div class="seg-mini"><For each={STUDIO_VIEWPORTS}>{v => <button classList={{ on: vp() === v }} onClick={() => updateDraft({ vp: v })}>{v}</button>}</For></div>
            <h4>Brief visual</h4>
            <p class="quiet">{region() ? `Región ${region()!.x},${region()!.y} · ${region()!.w}×${region()!.h}` : screenUrl() ? 'Arrastra sobre la pantalla para acotar una región.' : 'Sin vista previa para acotar región.'}</p>
            <Show when={blockedTarget()}>{t => <p class="quiet" role="status" data-studio-target-state={t().state}>{t().reason}</p>}</Show>
            <form class="studio-brief" onSubmit={sendBrief}>
              <textarea aria-label="Brief visual" placeholder="Indica el ajuste visual…" value={brief()} onInput={e => updateDraft({ text: e.currentTarget.value })} />
              <button class="btn solid" type="submit" disabled={!brief().trim()}>Enviar al compositor</button>
            </form>
          </Show>
          <h4>{a.real ? 'Revisión' : 'Versiones'}</h4>
          <ul class="rel"><For each={versionItems()} fallback={<li class="quiet">{a.real ? 'Sin revisión registrada.' : 'Sin versiones registradas.'}</li>}>{item => <li data-version-approval={item.approval}><span class={item.dotClass} />{item.text}</li>}</For></ul>
          <Show when={!a.real}>
          <h4>Usado en</h4>
          <ul class="rel"><li onClick={() => a.openSession('s1')}><Icon name="chat" size={13} />Permisos persistentes</li><li onClick={() => { a.openTool('brain'); }}><Icon name="canvas" size={13} />Canvas de Brain</li></ul>
          <h4>Comentarios</h4>
          <p class="quiet">Bilal: «Sin texto explicativo en las filas.»</p>
          </Show>
        </aside>
      </div>
    </div>
  );
}

/* ── Larry ─────────────────────────────────── */
// Publicar la rama y abrir la PR: revisión → confirmación (se escribe el código de la revisión) → publicación.
function Publicar(p: { app: App }) {
  const a = p.app;
  const [s, setS] = createSignal<EstadoPublicacion>({ fase: 'inactiva', draft: null, review: null, info: null, error: null });
  const pub = createMemo<Publicacion | null>(prev => { prev?.cancelar(); a.w.sync?.project; const next = a.api.publicacion?.(setS) ?? null; if (!next) setS({ fase: 'inactiva', draft: null, review: null, info: null, error: null }); return next; });
  onCleanup(() => { void pub()?.cancelar(); });
  const [title, setTitle] = createSignal(''); const [body, setBody] = createSignal(''); const [asDraft, setAsDraft] = createSignal(true); const [typed, setTyped] = createSignal('');
  const abrir = async () => { await pub()?.cargar(); const d = s().draft; if (d) { setTitle(d.title); setBody(d.body); } };
  const fase = () => s().fase;
  const fijo = () => fase() !== 'edicion';
  return (
    <Show when={pub()}>
      <div class="pr-publish">
        <Show when={fase() === 'inactiva'} fallback={<>
          <Show when={s().draft}>{d => <div class="quiet mono">{d().branch} → {d().base} · {d().head.slice(0, 7)}{d().dirty ? ' · hay cambios sin commit que quedan fuera' : ''}</div>}</Show>
          <Show when={s().info}>{i => <div class="quiet">Ya existe la PR #{i().number} ({ETIQUETA_PR[estadoPr(i())]}); publicar sube los commits nuevos.</div>}</Show>
          <Show when={s().draft?.blocked}><div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se puede publicar</strong><span>{s().draft!.blocked}</span></div></div></Show>
          <Show when={s().error}><div class="callout bad"><Icon name="alert" size={16} /><div><strong>La operación falló</strong><span>{s().error}</span></div></div></Show>
          <Show when={fase() === 'publicada'}><div class="callout"><Icon name="check" size={16} /><div><strong>Publicada</strong><span>PR #{s().info?.number} · {s().info?.url}</span></div></div></Show>
          <Show when={s().draft && fase() !== 'publicada' && !s().info}>
            <input aria-label="Título de la PR" value={title()} disabled={fijo()} onInput={e => setTitle(e.currentTarget.value)} />
            <textarea aria-label="Descripción de la PR" rows={6} value={body()} disabled={fijo()} onInput={e => setBody(e.currentTarget.value)} />
            <label class="quiet"><input type="checkbox" checked={asDraft()} disabled={fijo()} onChange={e => setAsDraft(e.currentTarget.checked)} /> abrir como borrador</label>
          </Show>
          <Show when={fase() === 'confirmando' && s().review}>{r => <div class="callout perm"><Icon name="shield" size={16} /><div><strong>Revisa y confirma</strong><span>{r().message}</span>
            <label class="quiet">Escribe <code>{r().code}</code> para confirmar <input aria-label="Código de confirmación" value={typed()} autocomplete="off" spellcheck={false} onInput={e => setTyped(e.currentTarget.value)} /></label></div>
            <div class="perm-actions"><button class="btn quiet" onClick={() => { setTyped(''); void pub()?.cancelar(); }}>Cancelar</button><button class="btn solid" disabled={typed().trim() !== r().code} onClick={() => { const t = typed(); setTyped(''); void pub()?.confirmar(t); }}>Publicar</button></div></div>}</Show>
          <Show when={fase() === 'edicion' && s().draft && !s().draft!.blocked && (s().info || title().trim())}>
            <div class="row"><button class="btn solid" onClick={() => void pub()?.revisar({ title: title(), body: body(), asDraft: asDraft() })}>{s().info ? 'Revisar publicación de commits' : 'Revisar y publicar'}</button></div>
          </Show>
          <Show when={fase() === 'cargando' || fase() === 'revisando' || fase() === 'publicando'}><p class="quiet">{fase() === 'cargando' ? 'Preparando borrador…' : fase() === 'revisando' ? 'Preparando la revisión…' : 'Publicando…'}</p></Show>
        </>}>
          <div class="row"><button class="btn quiet" onClick={() => void abrir()}>Preparar publicación de la rama…</button></div>
        </Show>
      </div>
    </Show>
  );
}

const plural = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;

function PanelResumen(p: { app: App; resumen: () => ResumenVM }) {
  const a = p.app;
  const [busy, setBusy] = createSignal(false);
  const r = () => p.resumen();
  const inv = () => a.w.branchInventory ?? null;
  const worktreeActual = () => inv()?.branches.find(b => b.active)?.worktreePath ?? null;
  const refrescar = async () => {
    setBusy(true);
    try { await a.api.larryRefresh?.(); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudo actualizar Larry', detail: String(e) }); }
    finally { setBusy(false); }
  };
  const abrir = async (path: string) => {
    try { await a.api.openWorktree?.(path, false); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudo abrir el worktree', detail: String(e) }); }
  };
  const repo = () => {
    const x = r();
    if (x.remoto === 'sin-remoto') return 'Sin remoto configurado';
    if (x.remoto === 'desconocido') return a.w.sync?.branches === 'error' ? 'No se pudo leer el repositorio' : 'Leyendo repositorio…';
    return x.repo ? `GitHub · ${x.repo}` : 'Remoto configurado (no reconocido como GitHub)';
  };
  const github = () => r().github === 'ok' ? 'Conectado' : r().github === 'error' ? 'Sin conexión' : 'Comprobando…';
  const arbol = () => {
    const c = r().cambios;
    switch (r().arbol) {
      case 'limpio': return { tono: 'ok', titulo: 'Árbol limpio', detalle: 'No hay cambios en el índice ni en el árbol de trabajo.' };
      case 'preparado': return { tono: 'ok', titulo: 'Todo preparado', detalle: `${plural(c?.preparados ?? 0, 'archivo', 'archivos')} en el índice; no queda nada fuera.` };
      case 'sin-preparar': return { tono: 'warn', titulo: 'Cambios sin preparar', detalle: `${plural(c?.sinPreparar ?? 0, 'archivo', 'archivos')} fuera del índice.` };
      case 'mixto': return { tono: 'warn', titulo: 'Índice y árbol con cambios', detalle: `${plural(c?.preparados ?? 0, 'archivo', 'archivos')} preparado${c?.preparados === 1 ? '' : 's'} · ${plural(c?.sinPreparar ?? 0, 'archivo', 'archivos')} sin preparar.` };
      case 'conflictos': return { tono: 'bad', titulo: 'Conflictos sin resolver', detalle: `${plural(c?.conflictos ?? 0, 'archivo', 'archivos')}. Git no publicará hasta resolverlos.` };
      default: return { tono: 'idle', titulo: 'Estado de Git sin confirmar', detalle: 'Esperando el estado del repositorio; no se supone que esté limpio.' };
    }
  };
  return (
    <div class="larry-summary">
      <div class="larry-toolbar">
        <span class="quiet">Repositorio activo · datos de Git {r().disponible ? 'y del inventario de ramas' : 'mientras se lee el inventario'}</span>
        <span class="grow" />
        <button class="btn quiet" disabled={busy()} onClick={() => void refrescar()}>{busy() ? 'Actualizando…' : 'Actualizar'}</button>
      </div>
      <Show when={a.w.sync?.branches === 'error'}>
        <div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se pudo leer el repositorio</strong><span>{a.w.sync?.branchesMessage ?? 'El inventario de ramas no está disponible.'} Los datos de Git que ya había se conservan; no se sustituyen por ceros.</span></div></div>
      </Show>
      <div class="summary-cols">
        <section class="summary-card">
          <h4>Repositorio y checkout</h4>
          <dl class="facts">
            <div class="fact"><dt>Repositorio</dt><dd classList={{ bad: r().remoto === 'sin-remoto' }}>{repo()}</dd></div>
            <div class="fact"><dt>GitHub</dt><dd classList={{ bad: r().github === 'error' }}>{github()}</dd></div>
            <div class="fact"><dt>Rama actual</dt><dd><code>{r().ramaActual ?? '—'}</code><Show when={r().head}><span class="quiet"> · {r().head}</span></Show></dd></div>
            <div class="fact"><dt>{r().remoto === 'con-remoto' ? 'Base remota' : 'Base'}</dt><dd><code>{r().base ?? '—'}</code></dd></div>
            <div class="fact"><dt>Divergencia</dt><dd>{r().divergencia}</dd></div>
            <div class="fact"><dt>Checkout</dt><dd><code class="path">{r().checkout ?? '—'}</code><Show when={worktreeActual()}><button class="linkish" onClick={() => void abrir(worktreeActual()!)}>Abrir carpeta</button></Show></dd></div>
          </dl>
        </section>
        <section class="summary-card">
          <h4>Cambios y comprobaciones</h4>
          <div class={'larry-state ' + arbol().tono}>
            <span class="larry-dot" />
            <div><b>{arbol().titulo}</b><span>{arbol().detalle}</span></div>
          </div>
          <Show when={r().cambios}>
            {c => <div class="summary-stats">
              <span><b>{c().preparados}</b> preparados</span>
              <span><b>{c().sinPreparar}</b> sin preparar</span>
              <span classList={{ bad: c().conflictos > 0 }}><b>{c().conflictos}</b> conflictos</span>
            </div>}
          </Show>
          <Show when={r().pr} fallback={<p class="quiet summary-pr-empty">{r().github === 'error' ? 'No se pudieron leer las pull requests; no se puede afirmar que no haya ninguna.' : r().github === 'cargando' ? 'Leyendo pull requests…' : 'Sin pull request para esta rama.'}</p>}>
            {pr => <div class="summary-pr">
              <b>#{pr().n}</b>
              <span class={'prstate ' + pr().estado}>{ETIQUETA_PR[pr().estado as keyof typeof ETIQUETA_PR] ?? pr().estado}</span>
              <span>{pr().ok} correctas · {pr().mal} con fallo · {pr().pendientes} pendientes</span>
            </div>}
          </Show>
          <Show when={r().github === 'error' && r().githubMensaje}><p class="summary-error">{r().githubMensaje}</p></Show>
        </section>
      </div>
      <section class="summary-card task">
        <h4>Rama de la tarea</h4>
        <Show when={r().tarea} fallback={<p class="quiet">La sesión activa no tiene rama propia: los cambios se leen del checkout del proyecto. Las tareas que modifican código reciben rama y worktree al empezar.</p>}>
          {t => <>
            <div class="summary-task-head"><code>{t().rama}</code><Show when={t().base}><span class="quiet">base <code>{t().base}</code></span></Show>
              <Show when={t().publicada === true}><span class="badge ok">Publicada</span></Show>
              <Show when={t().publicada === false}><span class="badge warn">Sin publicar</span></Show>
              <Show when={t().integrada === true}><span class="badge ok">Integrada en la base</span></Show>
              <Show when={t().publicada === null}><span class="badge">No listada en el inventario</span></Show>
            </div>
            <div class="fact"><dt>Worktree</dt><dd><Show when={t().worktree} fallback={<span class="quiet">Sin worktree propio: checkout compartido del proyecto.</span>}><code class="path">{t().worktree}</code><button class="linkish" onClick={() => void abrir(t().worktree!)}>Abrir carpeta</button></Show></dd></div>
            <Show when={r().prTarea}>
              {pr => <div class="summary-pr">
                <b>PR #{pr().n}</b>
                <span class={'prstate ' + pr().estado}>{ETIQUETA_PR[pr().estado as keyof typeof ETIQUETA_PR] ?? pr().estado}</span>
                <span>{pr().ok} correctas · {pr().mal} con fallo · {pr().pendientes} pendientes</span>
              </div>}
            </Show>
          </>}
        </Show>
      </section>
    </div>
  );
}

function PanelRamas(p: { app: App }) {
  const a = p.app;
  const [q, setQ] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const inv = () => a.w.branchInventory;
  // El estado de Git puede conocer el upstream de la rama activa aunque el inventario aún no lo traiga.
  const gitRef = (b: BranchEntry) => b.active && !b.upstream && !b.remote && a.w.git?.upstream && a.w.git.branch === b.name ? a.w.git.upstream : null;
  const divergenciaDe = (b: BranchEntry) => gitRef(b)
    ? describirDivergencia(a.w.git!.ahead, a.w.git!.behind, true)
    : describirDivergencia(b.ahead, b.behind, b.upstream !== null || b.remote);
  const lista = createMemo(() => {
    const t = q().trim().toLowerCase();
    return (inv()?.branches ?? []).filter(b => !t || b.name.toLowerCase().includes(t) || (b.subject ?? '').toLowerCase().includes(t));
  });
  const refrescar = async () => {
    setBusy(true);
    try { await a.api.larryRefresh?.(); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudieron actualizar las ramas', detail: String(e) }); }
    finally { setBusy(false); }
  };
  const abrir = async (path: string) => {
    try { await a.api.openWorktree?.(path, false); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudo abrir el worktree', detail: String(e) }); }
  };
  return (
    <div class="larry-branches">
      <div class="larry-toolbar">
        <input aria-label="Filtrar ramas" placeholder="Filtrar ramas…" value={q()} onInput={e => setQ(e.currentTarget.value)} />
        <span class="quiet">{inv() ? `${lista().length} de ${inv()!.branches.length}` : a.w.sync?.branches === 'error' ? 'sin datos' : 'leyendo…'}</span>
        <span class="grow" />
        <button class="btn quiet" disabled={busy()} onClick={() => void refrescar()}>{busy() ? 'Actualizando…' : 'Actualizar'}</button>
      </div>
      <Show when={a.w.sync?.branches === 'error' && !inv()}>
        <div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se pudo leer el inventario de ramas</strong><span>{a.w.sync?.branchesMessage ?? 'El repositorio no respondió.'} No es lo mismo que un repositorio sin ramas.</span></div></div>
      </Show>
      <Show when={!inv() && a.w.sync?.branches !== 'error'}><p class="quiet">Leyendo ramas, worktrees y agentes…</p></Show>
      <Show when={inv()}>
        {i => <>
          <div class="branch-defaults">
            <span>Base: <code>{i().defaultBranch}</code></span>
            <span><code>{i().defaultRef}</code></span>
            <span>{i().hasRemote ? (i().repository ? `GitHub · ${i().repository}` : 'Remoto configurado') : 'Sin remoto'}</span>
          </div>
          <div class="branch-list">
            <For each={lista()} fallback={<p class="quiet">{q().trim() ? 'Ninguna rama coincide con el filtro.' : 'El repositorio no tiene ramas locales ni remotas.'}</p>}>
              {b => (
                <article class="branch-card" classList={{ active: b.active, integrated: b.mergedIntoDefault }}>
                  <header>
                    <b>{b.name}</b>
                    <Show when={b.active}><span class="badge on">Actual</span></Show>
                    <Show when={b.isDefault}><span class="badge">Base</span></Show>
                    <Show when={!b.local}><span class="badge">Sólo remota</span></Show>
                    <Show when={b.local}><span class={'badge ' + (b.mergedIntoDefault ? 'ok' : !b.published ? 'warn' : '')}>{etiquetaIntegracion(b)}</span></Show>
                    <Show when={b.worktreePath}><span class="badge">Worktree</span></Show>
                  </header>
                  <div class="branch-meta">
                    <code>{b.shortOid}</code>
                    <span class="branch-subject">{b.subject || 'Sin asunto'}</span>
                    <span>{b.author || 'Autor desconocido'}</span>
                    <Show when={b.committedAt}><span>{b.committedAt.slice(0, 10)}</span></Show>
                  </div>
                  <div class="branch-meta">
                    <Show when={b.local}><span>{divergenciaDe(b)}</span></Show>
                    <Show when={b.upstream ?? gitRef(b)}><code>{b.upstream ?? gitRef(b)}</code></Show>
                    <Show when={!b.upstream && !gitRef(b) && b.remoteRef}><code>{b.remoteRef}</code></Show>
                    <span class="grow" />
                    <Show when={b.worktreePath}><button class="btn quiet" onClick={() => void abrir(b.worktreePath!)}>Abrir carpeta</button></Show>
                  </div>
                  <Show when={b.agents.length}>
                    <div class="branch-agents">
                      <For each={b.agents}>{ag => (
                        <button class="branch-agent" title={`Abrir la sesión ${ag.sessionId}`} onClick={() => a.openSession(String(ag.sessionId))}>
                          <span class={'mark mark-' + (ag.active ? 'running' : 'idle')} />
                          <b>{ag.name}</b><span>{engineLabel(ag.engine)}</span>
                        </button>
                      )}</For>
                    </div>
                    <Show when={!b.worktreePath && b.agents.filter(x => x.active).length > 1}>
                      <p class="quiet branch-shared">Varias sesiones activas comparten este checkout. Para escribir en paralelo, usa worktrees separados.</p>
                    </Show>
                  </Show>
                </article>
              )}
            </For>
          </div>
        </>}
      </Show>
    </div>
  );
}

function PanelCambios(p: { app: App }) {
  const a = p.app;
  const [fuente, setFuente] = createSignal<LarryStatus | null>(null);
  const [sync, setSync] = createSignal<'cargando' | 'ok' | 'error'>('cargando');
  const [error, setError] = createSignal<string | null>(null);
  const [filtro, setFiltro] = createSignal<FiltroCambios>('todos');
  const [sel, setSel] = createSignal<{ path: string; orig: string | null } | null>(null);
  const [lado, setLado] = createSignal<LadoDiff>('arbol');
  const [diff, setDiff] = createSignal<{ fase: 'cargando' | 'ok' | 'error'; old: string; new: string; error: string | null } | null>(null);
  // Diffs grandes: pliegues abiertos y páginas visibles; se reinician con cada diff nuevo.
  const [abiertos, setAbiertos] = createSignal<ReadonlySet<number>>(new Set());
  const [paginas, setPaginas] = createSignal(1);
  createEffect(on(diff, () => { setAbiertos(new Set<number>()); setPaginas(1); }));
  const [version, setVersion] = createSignal(0);
  let pedidoStatus = 0;
  let pedidoDiff = 0;
  let pedidoIndice = 0;
  const [seleccion, setSeleccion] = createSignal<string[]>([]);
  const [operacion, setOperacion] = createSignal<AccionIndice | null>(null);
  const [falloIndice, setFalloIndice] = createSignal<string | null>(null);
  const [resultadoIndice, setResultadoIndice] = createSignal<string | null>(null);

  // Demo: los cambios de ejemplo no tienen índice ni worktree reales; se muestran como árbol.
  const demoCambios = (): Change[] => (a.w.changes ?? []).map(c => ({ path: c.path, orig: null, status: c.st, staged: null, unstaged: c.st, adds: c.add, dels: c.del }));
  const cambios = createMemo(() => unirCambiosPorRuta(a.real ? (fuente()?.status.changes ?? []) : demoCambios()));
  const lista = createMemo(() => cambiosVisibles(cambios(), filtro()));
  const conteo = createMemo(() => contarFuentes(cambios()));
  const cambioSel = createMemo(() => cambios().find(c => c.path === sel()?.path) ?? null);

  const planPreparar = createMemo(() => seleccionIndice(cambios(), seleccion(), 'preparar'));
  const planRetirar = createMemo(() => seleccionIndice(cambios(), seleccion(), 'retirar'));

  const cargar = async () => {
    const turno = ++pedidoStatus;
    pedidoIndice++; setOperacion(null); setSeleccion([]); setFalloIndice(null); setResultadoIndice(null);
    const previousPath = sel()?.path;
    if (a.real && !a.api.larryStatus) { setSync('error'); setError('El backend no expone el estado de cambios.'); return; }
    if (!a.real || !a.api.larryStatus) {
      setSync('ok'); setError(null); setFuente(null);
      const first = demoCambios()[0] ?? null;
      setSel(first ? { path: first.path, orig: first.orig } : null);
      if (first) setLado(ladoInicial(first));
      setVersion(v => v + 1);
      return;
    }
    setSync('cargando'); setError(null); setFuente(null); setSel(null); setDiff(null);
    try {
      const r = await a.api.larryStatus();
      if (turno !== pedidoStatus) return;
      setFuente(r);
      const list = cambiosVisibles(unirCambiosPorRuta(r.status.changes ?? []), filtro());
      const actual = list.find(c => c.path === previousPath) ?? list.find(c => c.status !== '!') ?? list[0] ?? null;
      if (actual) seleccionar(actual);
      else setSel(null);
      setSync('ok');
      setVersion(v => v + 1);
    } catch (e) {
      if (turno !== pedidoStatus) return;
      setSync('error');
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const cargarDiff = async () => {
    const actual = ++pedidoDiff;
    const s = sel();
    if (!s) { setDiff(null); return; }
    if (cambioSel()?.status === '!') { setDiff({ fase: 'error', old: '', new: '', error: 'Archivo en conflicto: resuélvelo antes de revisar el diff.' }); return; }
    if (!a.real) { setDiff({ fase: 'ok', old: '', new: '', error: null }); return; }
    if (!a.api.larryDiff) { setDiff({ fase: 'error', old: '', new: '', error: 'El backend no expone los diffs.' }); return; }
    setDiff({ fase: 'cargando', old: '', new: '', error: null });
    try {
      const r = await a.api.larryDiff(s.path, lado() === 'indice' ? 'staged' : 'unstaged', s.orig, fuente()?.sessionId ?? null);
      if (actual !== pedidoDiff) return;
      if (r.ok) setDiff({ fase: 'ok', old: r.old, new: r.new, error: null });
      else setDiff({ fase: 'error', old: '', new: '', error: mensajeErrorDiff(r.error) });
    } catch (e) {
      if (actual !== pedidoDiff) return;
      setDiff({ fase: 'error', old: '', new: '', error: mensajeErrorDiff(e instanceof Error ? e.message : String(e)) });
    }
  };

  const seleccionar = (c: Change) => {
    setSel({ path: c.path, orig: c.orig });
    const f = filtro();
    setLado((f === 'indice' || f === 'arbol') && estadoArchivo(c).lados.includes(f) ? f : ladoInicial(c));
  };

  const cambiarIndice = async (action: AccionIndice) => {
    const source = fuente();
    if (!source || operacion() || sync() !== 'ok' || !a.api.larrySetStaged) return;
    const selected = [...seleccion()];
    const plan = action === 'preparar' ? planPreparar() : planRetirar();
    if (!plan.archivos.length) return;
    const request = ++pedidoIndice;
    setOperacion(action); setFalloIndice(null); setResultadoIndice(null);
    try {
      await a.api.larrySetStaged(source, selected, action);
      if (request !== pedidoIndice) return;
      void cargar();
      setResultadoIndice(`${plan.archivos.length} archivo${plan.archivos.length === 1 ? '' : 's'} ${action === 'preparar' ? 'en el índice' : 'retirado' + (plan.archivos.length === 1 ? '' : 's') + ' del índice'}.`);
    } catch (e) {
      if (request !== pedidoIndice) return;
      setOperacion(null);
      setFalloIndice(e instanceof Error ? e.message : String(e));
    }
  };

  const abrirEditor = async () => {
    const c = cambioSel();
    if (!c) return;
    if (!existeEnDisco(c)) { a.toast({ tone: 'warn', title: 'No hay archivo en disco', detail: `${c.path} está marcado como eliminado.` }); return; }
    if (!a.api.larryOpenFile) { a.toast({ tone: 'warn', title: 'El backend no permite abrir archivos', detail: 'Abre el archivo desde el workspace.' }); return; }
    try { if (await a.api.larryOpenFile(c.path, fuente()?.sessionId ?? null)) a.openTool('archivos'); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudo abrir el archivo', detail: String(e) }); }
  };

  const comparacion = createMemo(() => {
    const d = diff();
    return d?.fase === 'ok' ? unifiedDiff(d.old, d.new) : null;
  });
  const filas = (): { texto: string; tipo: string }[] => {
    if (!a.real) return (a.w.diff || '').split('\n').map(l => ({ texto: l, tipo: l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.startsWith('@@') ? 'hunk' : '' }));
    const d = diff();
    if (!d || d.fase !== 'ok') return [];
    const comparison = comparacion();
    const result = (comparison?.rows ?? []).map(r => ({ texto: r.text, tipo: r.type === 'added' ? 'add' : r.type === 'removed' ? 'del' : '' }));
    if (comparison?.noFinalNewline) result.push({ texto: `Sin salto de línea final en la versión ${comparison.noFinalNewline === 'original' ? 'anterior' : 'nueva'}.`, tipo: 'quiet' });
    return result;
  };

  const cuerpoDiff = () => {
    if (!sel()) return <p class="quiet">Elige un archivo de la lista para ver su diff exacto.</p>;
    const d = diff();
    if (a.real && (!d || d.fase === 'cargando')) return <p class="quiet">Cargando el diff…</p>;
    if (a.real && d?.fase === 'error') return <div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se puede mostrar el diff</strong><span>{d.error}</span></div></div>;
    const f = filas();
    if (!f.length) return <p class="quiet">Sin diferencias de texto en este lado.</p>;
    const { visibles, restantes } = paginar(plegar(f, abiertos()), paginas());
    const abrir = (desde: number) => setAbiertos(s => new Set([...s, desde]));
    return <><Show when={comparacion()?.limited}><p class="quiet">El cálculo alcanzó su límite de tiempo; la comparación puede agrupar cambios sin detalle.</p></Show><div class="diffview-wrap"><pre class="diffview">{visibles.map(l => l.tipo === 'fold' && 'desde' in l
      ? <button type="button" class="fold" data-fold={l.desde} title="Mostrar las líneas sin cambios" onClick={() => abrir(l.desde)}>{l.texto}</button>
      : <span class={l.tipo}>{l.texto + '\n'}</span>)}</pre>
      <Show when={restantes}><button type="button" class="btn quiet diff-more" onClick={() => setPaginas(n => n + 1)}>Mostrar {restantes.toLocaleString('es')} líneas más</button></Show></div></>;
  };

  createEffect(on(filtro, () => {
    const list = lista();
    const c = list.find(x => x.path === sel()?.path) ?? list[0];
    if (c) seleccionar(c);
    else setSel(null);
  }, { defer: true }));
  createEffect(on(() => [a.project()?.id, a.session()?.id, a.session()?.worktree], () => { void cargar(); }, { defer: true }));
  createEffect(on(() => [sel()?.path, sel()?.orig, lado(), fuente()?.sessionId, version()], () => { void cargarDiff(); }, { defer: true }));
  onMount(() => { void cargar(); });
  onCleanup(() => { pedidoStatus++; pedidoDiff++; pedidoIndice++; });

  return (
    <div class="larry-changes">
      <div class="larry-toolbar">
        <div class="seg-mini">
          <button classList={{ on: filtro() === 'todos' }} onClick={() => setFiltro('todos')}>Todos <span class="cnt">{sync() === 'ok' ? conteo().total : '…'}</span></button>
          <button classList={{ on: filtro() === 'indice' }} onClick={() => setFiltro('indice')}>Índice <span class="cnt">{sync() === 'ok' ? conteo().indice : '…'}</span></button>
          <button classList={{ on: filtro() === 'arbol' }} onClick={() => setFiltro('arbol')}>Árbol <span class="cnt">{sync() === 'ok' ? conteo().arbol : '…'}</span></button>
          <button classList={{ on: filtro() === 'conflictos' }} onClick={() => setFiltro('conflictos')}>Conflictos <span class="cnt">{sync() === 'ok' ? conteo().conflictos : '…'}</span></button>
        </div>
        <span class="quiet">
          {fuente()
            ? (fuente()!.source === 'tarea' ? `Worktree de la sesión · ${fuente()!.status.branch ?? 'rama desconocida'}` : `Checkout del proyecto · ${fuente()!.status.branch ?? 'rama desconocida'}`)
            : a.real ? (sync() === 'error' ? 'Sin datos de Git' : 'Leyendo índice y árbol…') : 'Datos de ejemplo'}
        </span>
        <span class="grow" />
        <button class="btn quiet" disabled={sync() === 'cargando' || !!operacion()} onClick={() => void cargar()}>{sync() === 'cargando' ? 'Leyendo…' : 'Actualizar'}</button>
      </div>
      <Show when={a.real}>
        <section class="larry-review" aria-label="Revisión por archivo">
          <div class="review-context"><strong>Revisión por archivo</strong><span>Se prepara el archivo completo con su contenido actual. Procedencia de agentes: sin verificar.</span>
            <Show when={fuente()}>{source => <span class="mono" title={source().checkout}>{source().checkout}{source().sessionId !== null ? ` · Sesión #${source().sessionId}` : ''}{source().tasks.length ? ` · ${source().tasks.map(t => `T-${t.id}: ${t.title}`).join(' · ')}` : ' · Tarea: sin vínculo confirmado'}</span>}</Show>
          </div>
          <div class="review-actions">
            <span class="quiet">{seleccion().length} seleccionado{seleccion().length === 1 ? '' : 's'}</span>
            <button class="btn solid" disabled={!a.api.larrySetStaged || sync() !== 'ok' || !!operacion() || !planPreparar().archivos.length} onClick={() => void cambiarIndice('preparar')}>{operacion() === 'preparar' ? 'Preparando…' : `Preparar (${planPreparar().archivos.length})`}</button>
            <button class="btn quiet" disabled={!a.api.larrySetStaged || sync() !== 'ok' || !!operacion() || !planRetirar().archivos.length} onClick={() => void cambiarIndice('retirar')}>{operacion() === 'retirar' ? 'Retirando…' : `Retirar del índice (${planRetirar().archivos.length})`}</button>
          </div>
        </section>
        <Show when={falloIndice()}><div class="callout bad" role="alert"><Icon name="alert" size={16} /><div><strong>No se pudo cambiar el índice</strong><span>{falloIndice()}</span></div></div></Show>
        <Show when={resultadoIndice()}><p class="quiet" role="status">{resultadoIndice()}</p></Show>
      </Show>
      <Show when={sync() === 'error'}>
        <div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se pudo leer el estado de Git</strong><span>{error()}</span></div><button class="btn quiet" onClick={() => void cargar()}>Reintentar</button></div>
      </Show>
      <Show when={sync() === 'ok' && !cambios().length}>
        <div class="empty-state center"><p>Sin cambios pendientes</p><span>El índice y el árbol de trabajo están limpios en {fuente()?.source === 'tarea' ? 'el worktree de la sesión' : 'el checkout del proyecto'}.</span></div>
      </Show>
      <Show when={cambios().length > 0}>
        <div class="cambios-split">
          <ul class="change-list">
            <For each={lista()} fallback={<li class="quiet">{filtro() === 'todos' ? 'Sin cambios.' : 'Ningún archivo coincide con este filtro.'}</li>}>
              {c => {
                const e = estadoArchivo(c);
                const l = resumenLineas(c);
                return (
                  <li classList={{ on: sel()?.path === c.path, conflict: c.status === '!', reviewable: a.real }} onClick={() => seleccionar(c)}>
                    <Show when={a.real}><input type="checkbox" aria-label={`Seleccionar ${c.path}`} checked={seleccion().includes(c.path)} disabled={sync() !== 'ok' || !!operacion() || c.status === '!'} onClick={e => e.stopPropagation()} onChange={e => setSeleccion(paths => e.currentTarget.checked ? [...paths, c.path] : paths.filter(path => path !== c.path))} /></Show>
                    <span class={'st ' + (c.status || 'M') + ' ' + e.tono}>{c.status || '?'}</span>
                    <div class="change-name">
                      <span class="path" title={c.path}>{c.path}</span>
                      <Show when={c.orig}><span class="change-orig">desde {c.orig}</span></Show>
                      <span class="change-label">{e.etiqueta}</span>
                    </div>
                    <span class="change-sides"><For each={e.cambios}>{x => <span class="badge">{x.lado === 'indice' ? 'I' : 'A'} · {x.letra}</span>}</For></span>
                    <span class={'diff ' + (l.conocido ? '' : 'unknown')}>{l.texto}</span>
                  </li>
                );
              }}
            </For>
          </ul>
          <section class="change-diff">
            <Show when={sel()} fallback={<p class="quiet">Elige un archivo de la lista para ver su diff.</p>}>
              <header class="diff-head">
                <div>
                  <b>{sel()!.path}</b>
                  <Show when={sel()!.orig}><span class="quiet">desde {sel()!.orig}</span></Show>
                </div>
                <Show when={cambioSel()}>
                  {c => <>
                    <span class="badge">{estadoArchivo(c()).etiqueta}</span>
                    <Show when={estadoArchivo(c()).lados.length > 1}>
                      <div class="seg-mini">
                        <button classList={{ on: lado() === 'indice' }} onClick={() => setLado('indice')}>Índice</button>
                        <button classList={{ on: lado() === 'arbol' }} onClick={() => setLado('arbol')}>Árbol</button>
                      </div>
                    </Show>
                    <Show when={estadoArchivo(c()).lados.length === 1}>
                      <span class="badge">{estadoArchivo(c()).lados[0] === 'indice' ? 'Índice' : 'Árbol'}</span>
                    </Show>
                    <button class="btn quiet" onClick={() => void abrirEditor()}>Abrir en editor</button>
                  </>}
                </Show>
              </header>
              {cuerpoDiff()}
            </Show>
          </section>
        </div>
      </Show>
    </div>
  );
}

export function Larry(p: { app: App }) {
  const a = p.app;
  type Dep = { id: number; env: string; app: string; url: string; policy: string; status: string; sha: string; at: number; failure: string | null };
  const deploys = (): Dep[] => ((a.w as any).deploys ?? []) as Dep[];
  const inv = () => a.w.branchInventory ?? null;
  const cambios = (): ConteoCambios | null => {
    const g = a.w.git;
    if (!g || (g.staged === undefined && g.unstaged === undefined)) return null;
    return { total: a.w.changes.length, preparados: g.staged ?? 0, sinPreparar: g.unstaged ?? 0, conflictos: g.conflicts ?? 0 };
  };
  const resumen = createMemo(() => construirResumen({
    inventory: inv(),
    branch: a.w.git?.branch || null,
    upstream: a.w.git?.upstream || null,
    ahead: a.w.git?.ahead ?? 0,
    behind: a.w.git?.behind ?? 0,
    cambios: cambios(),
    sessionBranch: a.session()?.branch ?? null,
    sessionBase: a.session()?.base ?? null,
    sessionWorktree: a.session()?.worktree ?? null,
    checkout: a.project()?.path ?? null,
    prs: a.w.prs,
    github: a.w.sync?.pulls === 'error' ? 'error' : a.w.sync?.pulls === 'ok' ? 'ok' : 'cargando',
    githubMensaje: a.w.sync?.pullsMessage ?? null,
  }));
  // La PR de la rama de tarea manda; si el checkout actual es otro, se usa la suya.
  const prPrincipal = () => resumen().prTarea ?? resumen().pr;
  const stages = (): [string, string, string][] => {
    const r = resumen();
    return [
      ['resumen', 'Resumen', r.arbol === 'conflictos' ? 'bad' : r.arbol === 'limpio' || r.arbol === 'preparado' ? 'ok' : r.arbol === 'desconocido' ? 'idle' : 'warn'],
      ['cambios', 'Cambios', cambios() === null ? 'idle' : a.w.changes.length ? 'warn' : 'ok'],
      ['ramas', 'Ramas', inv()?.branches.some(b => b.agents.some(x => x.active)) ? 'warn' : 'idle'],
      ['commits', 'Commits', a.w.commits.some(c => c.state === 'local') ? 'warn' : 'ok'],
      ...(a.real ? [['issues', 'Issues', 'idle'] as [string, string, string]] : []),
      ['pr', 'Pull requests', prPrincipal()?.estado === 'merged' ? 'ok' : prPrincipal()?.estado === 'open' || prPrincipal()?.estado === 'draft' ? 'warn' : 'idle'],
      // La proyección de World no acredita el SHA actual. El panel consulta su propio detalle.
      ['checks', 'Auditoría y pruebas', a.real ? 'idle' : prPrincipal()?.mal ? 'bad' : prPrincipal() ? 'ok' : 'idle'],
      ['release', a.real ? 'Etiquetas' : 'Release', a.w.releases.some(r => r.state === 'local') ? 'warn' : a.real ? 'idle' : a.w.releases.length ? 'ok' : 'idle'],
      ['deploy', 'Despliegue', deploys().some(d => d.status === 'failed' || d.status === 'uncertain') ? 'bad' : deploys().some(d => d.status === 'running' || d.status === 'planned') ? 'warn' : deploys().some(d => d.status === 'verified') ? 'ok' : 'idle'],
    ];
  };
  const sub = (id: string): string => {
    switch (id) {
      case 'resumen': return resumen().ramaActual ?? 'sin datos';
      case 'ramas': return inv() ? `${inv()!.branches.length} ramas` : a.w.sync?.branches === 'error' ? 'no disponible' : 'leyendo…';
      case 'cambios': return cambios() === null ? 'sin datos' : `${a.w.changes.length} archivos`;
      case 'commits': return `${a.w.commits.filter(c => c.state === 'local').length} locales`;
      case 'issues': return 'GitHub';
      case 'pr': return prPrincipal() ? `#${prPrincipal()!.n} ${ETIQUETA_PR[prPrincipal()!.estado as keyof typeof ETIQUETA_PR]?.toLowerCase() ?? prPrincipal()!.estado}` : resumen().github === 'error' ? 'sin datos' : resumen().github === 'cargando' ? 'leyendo…' : 'ninguna';
      case 'checks': return a.real ? 'CI por PR y SHA' : prPrincipal() ? `${prPrincipal()!.mal} con fallos` : 'sin datos';
      case 'release': return a.w.releases[0]?.v ?? '—';
      case 'deploy': return a.real ? (deploys().length ? `${deploys().length} entorno${deploys().length > 1 ? 's' : ''}` : (a.w.git?.branch ?? '—')) : (a.w.git?.branch ?? '—');
      default: return '';
    }
  };
  const st = () => a.modes.entrega;
  // LAR-07: la referencia de la issue va al borrador de la conversación dueña del proyecto, nunca a otra.
  const adjuntarIssue = (ref: string) => {
    const t = destinoProyecto(a);
    if (!t.ok) {
      a.toast({ tone: 'warn', title: 'Referencia no adjuntada', detail: t.state === 'incoherent' ? 'El proyecto se está actualizando; vuelve a intentarlo.' : `Abre una conversación de «${a.project()?.name ?? a.projectId()}» para adjuntar la issue.` });
      return;
    }
    insertInto(t.sessionId, ref);
    a.toast({ tone: 'ok', title: 'Issue en el compositor', detail: ref });
  };
  return (
    <div class="tool entrega">
      <ol class="pipeline" classList={{ wide: stages().length > 6 }}>
        <For each={stages()}>{([id, l, s]) => (
          <li classList={{ on: st() === id }} class={s} title={l + ' · ' + sub(id)} role="button" tabindex="0" aria-pressed={st() === id}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); a.setModes('entrega', id); } }} onClick={() => a.setModes('entrega', id)}>
            <b>{l}</b><Show when={s === 'warn' || s === 'bad'}><i class="pip-dot" /></Show>
          </li>
        )}</For>
      </ol>
      <div class="entrega-body">
        <Show when={st() === 'resumen'}><PanelResumen app={a} resumen={resumen} /></Show>
        <Show when={st() === 'ramas'}><PanelRamas app={a} /></Show>
        <Show when={st() === 'cambios'}><PanelCambios app={a} /></Show>
        <Show when={a.real && st() === 'issues'}>
          <IssuesPanel project={a.projectId()} onAttachRef={adjuntarIssue} onNueva={() => registroDe(a).setAnotando(true)}
            enLista={n => registroDe(a).entradas().some(e => e.issue?.estado === 'enlazada' && e.issue.number === n)} onTraer={n => registroDe(a).traer(n)} />
        </Show>
        <Show when={st() === 'commits'}>
          <LarryCommits app={a} />
        </Show>
        <Show when={a.real && st() === 'checks'}>
          <CiStatusPanel project={a.projectId()} projectName={a.project()?.name} initialPrNumber={prPrincipal()?.n ?? null} onStatusToast={t => a.toast(t)} />
        </Show>
        <Show when={st() === 'pr' || (!a.real && st() === 'checks')}>
          <div class="prs">
            <Show when={a.real && a.w.sync?.pulls === 'error'}><div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se pudieron leer las pull requests</strong><span>{a.w.sync?.pullsMessage ?? 'Falló la lectura de GitHub'}. No es lo mismo que no tener ninguna; la lista puede estar desactualizada.</span></div></div></Show>
            <Show when={a.real}><Publicar app={a} /></Show>
            <For each={a.w.prs} fallback={<p class="quiet">{a.real && a.w.sync?.pulls !== 'ok' ? (a.w.sync?.pulls === 'cargando' ? 'Leyendo pull requests…' : 'Sin datos de pull requests.') : 'No hay pull requests en este repositorio.'}</p>}>{pr => (
              <article class="pr" classList={{ bad: pr.checks.some(c => c[1] === 'bad') }}>
                <header><span class={'prstate ' + pr.state}>{ETIQUETA_PR[pr.state as keyof typeof ETIQUETA_PR] ?? pr.state}</span><b>#{pr.n} {pr.title}</b><code>{pr.branch}</code></header>
                <div class="checks-row"><For each={pr.checks}>{([n, s]) => <span class={'chk ' + s}><i />{n}</span>}</For></div>
                <Show when={!a.real && pr.checks.some(c => c[1] === 'bad')}>
                  <div class="callout bad"><Icon name="alert" size={16} /><div><strong>audit · cargo deny</strong><span>Licencia no permitida en crate «ring-compat 0.3». Hipótesis en Brain: sustituir por ring 0.17.</span></div>
                    <button class="btn quiet" onClick={() => a.openSession('s3')}>Abrir con el Tester</button></div>
                </Show>
              </article>
            )}</For>
          </div>
        </Show>
        <Show when={a.real && (st() === 'release' || st() === 'deploy')}>
          <div class="releases">
            <Show when={st() === 'release'}>
              <For each={a.w.releases} fallback={<p class="quiet">Sin etiquetas en el historial de {a.w.git?.branch || 'la rama'}. Esta vista no comprueba releases de GitHub.</p>}>{r => <div class="release"><b class="serif">{r.v}</b><span>{r.notes}</span><em>etiqueta {r.state === 'local' ? 'local' : 'en el historial'} · release sin confirmar · {(r as any).sha} · {ago(r.at)}</em></div>}</For>
            </Show>
            <div class="envs">
              <For each={[['Local', 'ok', a.w.git?.head ?? ''], ['Remoto', a.w.git?.ahead ? 'idle' : 'ok', a.w.git?.upstream ?? '']] as [string, string, string][]}>{([n, s2, v]) => <div class={'env ' + s2}><span class={'mark mark-' + (s2 === 'ok' ? 'done' : 'idle')} /><b>{n}</b><code>{v}</code></div>}</For>
              <For each={deploys()}>{d => { const tone = d.status === 'verified' ? 'ok' : d.status === 'failed' || d.status === 'uncertain' ? 'bad' : d.status === 'running' || d.status === 'planned' ? 'warn' : 'idle'; return (
                <div class={'env ' + tone} title={d.url}><span class={'mark mark-' + (tone === 'ok' ? 'done' : tone === 'bad' ? 'error' : tone === 'warn' ? 'running' : 'idle')} /><b>{d.env === 'production' ? 'Producción' : 'Staging'}</b><code>{d.sha || d.status}</code></div>); }}</For>
            </div>
            <Show when={st() === 'deploy'}>
              <For each={deploys()} fallback={<div class="set-row"><div><b>Sin entornos enlazados</b><span>Descubre los servicios de tu Coolify y enlázalos con este proyecto.</span></div><span class="grow" /><button class="btn quiet" onClick={() => { a.setModes('settings', 'integraciones'); a.openTool('ajustes'); }}>Enlazar Coolify</button></div>}>{d => (
                <div class="set-row"><div><b>{d.env === 'production' ? 'Producción' : 'Staging'} · {d.app}</b><span>{d.status}{d.sha ? ' · ' + d.sha : ''}{d.at ? ' · ' + ago(d.at) : ''} · política {d.policy}</span><Show when={d.failure}><span class="bad">{d.failure}</span></Show></div><span class="grow" /><em class="mono">{d.url}</em></div>)}</For>
            </Show>
            <div class="row"><span class="quiet">Desplegar a producción exige la release firmada y tu aprobación.</span><span class="grow" /><button class="btn solid" onClick={() => controlActions.open('aprobaciones', appState.activeProject)}>Desplegar…</button></div>
          </div>
        </Show>
        <Show when={!a.real && (st() === 'release' || st() === 'deploy')}>
          <div class="releases">
            <For each={a.w.releases} fallback={<p class="quiet">Sin releases registradas.</p>}>{r => <div class="release"><b class="serif">{r.v}</b><span>{r.notes}</span><em>{r.state} · {ago(r.at)}</em></div>}</For>
            <div class="envs">
              <For each={a.real ? [['Local', 'ok', a.w.git?.head ?? ''], ['Remoto', a.w.git?.ahead ? 'idle' : 'ok', a.w.git?.upstream ?? '']] : [['Local', 'ok', 'a41c9e2'], ['Staging', 'ok', 'f78e7fc'], ['Producción', 'idle', '0.9.0-beta.3']]}>{([n, s, v]) => <div class={'env ' + s}><span class={'mark mark-' + (s === 'ok' ? 'done' : 'idle')} /><b>{n}</b><code>{v}</code></div>}</For>
            </div>
            <p class="quiet">Desplegar a producción exige la release firmada y tu aprobación.</p>
          </div>
        </Show>
      </div>
    </div>
  );
}

/* ── Browser ─────────────────────────────────── */
export function Browser(p: { app: App }) {
  if (p.app.real) return <RealBrowser app={p.app} />;
  return <DemoBrowser app={p.app} />;
}
/** Navegador real: servicios locales del proyecto en una vista aislada, con URL editable y vista de móvil. */
function RealBrowser(p: { app: App }) {
  const a = p.app;
  const svc = () => (a.w as any).services as { id: string; name: string; state: string; port: number | null }[] ?? [];
  let abierta = { visita: visita(), url: '' };
  // Si el servicio de la página abierta sigue en marcha, otro que arranque no la sustituye.
  const first = () => {
    const urls = svc().filter(x => x.state === 'running' && x.port).map(x => `http://127.0.0.1:${x.port}/`);
    return urls.find(u => abierta.visita === visita() && u === abierta.url) ?? urls[0] ?? '';
  };
  // La URL elegida (a mano o pedida por Quick Run) vale solo en la visita al proyecto en que se eligió.
  const [nav, setNav] = createSignal<{ visita: number; url: string; origen: PreviewIntent | null } | null>(null);
  const vigente = () => { const n = nav(); return n && n.visita === visita() ? n : null; };
  const url = () => vigente()?.url ?? '';
  const origen = () => vigente()?.origen ?? null;
  const setUrl = (u: string) => setNav({ visita: visita(), url: u, origen: null });
  createEffect(() => { if (!previewPendiente()) return; const t = tomarPreview(appState.activeProject); if (t) setNav({ visita: t.visita, url: t.url, origen: t }); });
  const [device, setDevice] = createSignal<'desk' | 'phone'>('desk');
  const cur = () => url() || first();
  // Oculto no carga nada: conserva la página ya abierta en esta visita y lo nuevo espera a que se muestre.
  const visible = () => a.tool() === 'browser' && !a.home() && !a.focus();
  const pagina = createMemo(() => {
    if (visible()) abierta = { visita: visita(), url: cur() };
    return abierta.visita === visita() ? abierta.url : '';
  });
  const [tab, setTab] = createSignal<'svc' | 'qa' | 'console' | 'dom'>('svc');
  let vp: HTMLDivElement | undefined;
  const qa = createQa(a, cur);
  return (
    <div class="tool browser">
      <header class="tool-head">
        <form class="urlbar" onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('u') as HTMLInputElement).value.trim(); setUrl(v && !/^https?:/.test(v) ? 'http://' + v : v); }}>
          <Icon name="browse" size={14} /><input name="u" id="browser-url" value={cur()} placeholder="localhost:1420" spellcheck={false} />
        </form>
        <div class="seg-mini"><button classList={{ on: device() === 'desk' }} onClick={() => setDevice('desk')}><Icon name="side" size={14} /></button><button classList={{ on: device() === 'phone' }} onClick={() => setDevice('phone')}><Icon name="device" size={14} /></button></div>
      </header>
      <div class="browser-body">
        <div class="viewport-wrap"><div class="viewport" classList={{ phone: device() === 'phone' }} ref={vp}>
          <Show when={pagina()} fallback={<div class="empty-state center"><p>Nada que mostrar</p><span>Arranca un servicio local del proyecto o escribe una URL arriba.</span></div>}>
            <Show when={origen()}>{o => <div class="qa-preview-note" role="status" data-preview={o().serviceId}>Preview de {o().serviceName} pedida desde Quick Run · puerto configurado, no comprobado</div>}</Show>
            <Show when={qa.run()}><div class="qa-preview-note" role="status">Vista previa independiente: QA prueba su propio Chromium ({qa.run()!.url}); la evidencia es la del panel QA.</div></Show>
            <iframe class="browser-frame" src={pagina()} title="Vista del navegador" sandbox="allow-scripts allow-same-origin allow-forms" />
          </Show>
          <QaGlove qa={qa} scale={() => (vp?.clientWidth ?? QA_VIEWPORT.w) / QA_VIEWPORT.w} />
        </div></div>
        <aside class="devtools">
          <div class="tabs-mini"><For each={[['svc', 'Servicios'], ['qa', 'QA'], ['console', 'Consola'], ['dom', 'Elementos']] as const}>{([id, l]) => <button classList={{ on: tab() === id }} onClick={() => setTab(id)}>{l}<Show when={id === 'console' && qa.logs().some(x => x.kind === 'exception' || x.level === 'error')}><span class="cnt warn">{qa.logs().filter(x => x.kind === 'exception' || x.level === 'error').length}</span></Show></button>}</For></div>
          <Show when={tab() === 'svc'}>
            <For each={svc()} fallback={<p class="quiet">Sin servicios locales configurados.</p>}>{s => (
              <button class="hrow" onClick={() => s.port && setUrl(`http://127.0.0.1:${s.port}/`)}><span class={'mark mark-' + (s.state === 'running' ? 'running' : s.state === 'failed' ? 'error' : 'idle')} /><b>{s.name}</b><em>{s.port ? ':' + s.port : ''} · {s.state}</em></button>
            )}</For>
          </Show>
          <Show when={tab() === 'qa'}><QaPanel qa={qa} /></Show>
          <Show when={tab() === 'console'}><QaConsole qa={qa} /></Show>
          <Show when={tab() === 'dom'}><QaDom qa={qa} /></Show>
        </aside>
      </div>
    </div>
  );
}
function DemoBrowser(p: { app: App }) {
  const a = p.app;
  const [device, setDevice] = createSignal<'desk' | 'phone'>('desk');
  const [tab, setTab] = createSignal<'qa' | 'console' | 'dom'>('qa');
  const [revoked, setRevoked] = createSignal<string[]>([]);
  const grants = [['Bash · cargo', 'filigranas-ide', 'hoy'], ['Edit · src-tauri/**', 'filigranas-ide', 'ayer'], ['Contenedor · node 24', 'filigranas-ide', '3 dic']];
  return (
    <div class="tool browser">
      <header class="tool-head">
        <div class="urlbar"><Icon name="browse" size={14} /><span>localhost:1420/<b>ajustes/permisos</b></span><span class="grow" /><span class="qa-badge"><span class="mark mark-running" />QA · Tester</span></div>
        <div class="seg-mini"><button classList={{ on: device() === 'desk' }} onClick={() => setDevice('desk')}><Icon name="side" size={14} /></button><button classList={{ on: device() === 'phone' }} onClick={() => setDevice('phone')}><Icon name="device" size={14} /></button></div>
      </header>
      <div class="browser-body">
        <div class="viewport-wrap"><div class="viewport" classList={{ phone: device() === 'phone' }}>
          <div class="site">
            <h2 class="serif">Permisos</h2>
            <For each={grants.filter(g => !revoked().includes(g[0]))}>{g => <div class="grant"><b>{g[0]}</b><span>{g[1]}</span><span>{g[2]}</span><button onClick={() => { setRevoked(r => [...r, g[0]]); a.toast({ tone: 'warn', title: 'Permiso revocado', detail: g[0], action: { label: 'Deshacer', run: () => setRevoked(r => r.filter(x => x !== g[0])) } }, 10000); }}>Revocar</button></div>}</For>
            <Show when={revoked().length === grants.length}><p class="quiet">No hay permisos concedidos en este proyecto.</p></Show>
          </div>
        </div></div>
        <aside class="devtools">
          <div class="tabs-mini"><For each={[['qa', 'QA'], ['console', 'Consola'], ['dom', 'Elementos']] as const}>{([id, l]) => <button classList={{ on: tab() === id }} onClick={() => setTab(id)}>{l}<Show when={id === 'console'}><span class="cnt warn">1</span></Show></button>}</For></div>
          <Show when={tab() === 'qa'}>
            <ol class="qa"><For each={a.w.qa}>{s => <li class={s.state}><span class="qa-dot" /><div><b>{s.label}</b><Show when={(s as any).detail}><span>{(s as any).detail}</span></Show></div></li>}</For></ol>
            <div class="visual-diff"><div class="vd a">referencia</div><div class="vd b">actual<i /></div></div>
          </Show>
          <Show when={tab() === 'console'}><pre class="console"><span class="warn">⚠ [permisos] concesión heredada sin fecha: Bash · cargo</span>{'\n'}<span>ℹ HMR conectado</span></pre></Show>
          <Show when={tab() === 'dom'}><pre class="console">{'<section class="permisos">\n  <h2>Permisos</h2>\n  <div class="grant" role="row">…</div>\n</section>'}</pre></Show>
        </aside>
      </div>
    </div>
  );
}

/* ── Contenedores ────────────────────────────── */
export function Contenedores(p: { app: App }) {
  const a = p.app;
  const list = () => a.w.containers.filter(c => c.projectId === a.projectId());
  const cur = () => a.w.containers.find(c => c.id === a.modes.container && c.projectId === a.projectId()) ?? list()[0];
  const [cmd, setCmd] = createSignal('');
  const [confirm, setConfirm] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let alive = true;
  onCleanup(() => { alive = false; });
  createEffect(on(() => [a.projectId(), cur()?.id], () => setConfirm(false)));
  const spark = (v: number[]) => {
    if (!v.length) return '';
    const m = Math.max(...v, 1);
    if (v.length === 1) {
      const y = 30 - (v[0] / m) * 28;
      return `0,${y} 100,${y}`;
    }
    return v.map((x, i) => `${(i / (v.length - 1)) * 100},${30 - (x / m) * 28}`).join(' ');
  };
  const sync = () => (a.real ? a.w.sync : undefined);
  const listo = () => !sync() || (sync()!.project === a.projectId() && sync()!.docker === 'ok');
  // Acción sobre Docker: sólo se anuncia éxito tras confirmarlo el backend (que además refresca la lista).
  const set = async (state: string, nombre: string, okTitle: string) => {
    if (busy()) return;
    const id = cur()?.id; if (!id) return;
    if (!a.real) { a.setW('containers', c => c.id === id, 'state', state === 'restart' ? 'running' : state); return; }
    setBusy(true);
    try {
      await a.api.containerAction?.(id, state === 'running' ? 'start' : state === 'stopped' ? 'stop' : 'restart');
      if (!alive) return;
      a.toast({ tone: 'ok', title: nombre + okTitle });
    } catch (e) {
      if (!alive) return;
      a.toast({ tone: 'bad', title: 'No se pudo actuar sobre ' + nombre, detail: String(e) });
    } finally {
      if (alive) setBusy(false);
    }
  };
  return (
    <div class="tool cont">
      <Show when={list().length} fallback={<div class="empty-state center"><p class="serif">{sync()?.docker === 'cargando' ? 'Leyendo Docker…' : sync()?.docker === 'error' ? 'No se pudo leer Docker' : sync() && sync()!.dockerStatus && sync()!.dockerStatus !== 'ok' ? 'Docker no disponible' : <>Sin entornos en {a.project()?.name}</>}</p><span>{sync()?.docker === 'error' ? 'Falló la lectura; no es lo mismo que no tener contenedores. Se reintenta en el siguiente refresco.' : sync()?.dockerMessage ? sync()!.dockerMessage : a.real ? 'Aquí aparecen los contenedores de Docker de este proyecto.' : 'Crea un sandbox desde una imagen o desde el devcontainer del repositorio.'}</span><Show when={!a.real}><button class="btn solid" onClick={() => a.toast({ tone: 'info', title: 'Preparando sandbox', detail: 'node:24-bookworm' })}>Crear sandbox</button></Show></div>}>
        <div class="cont-body">
          <nav class="cont-list">
            <For each={list()}>{c => (
              <button classList={{ on: c.id === cur()?.id }} onClick={() => a.setModes('container', c.id)}>
                <span class={'mark mark-' + (c.state === 'running' ? 'running' : c.state === 'error' ? 'error' : 'idle')} />
                <div><b>{c.name}</b><span>{c.image}</span></div>
                <svg viewBox="0 0 100 30" class="spark"><polyline points={spark(c.cpu)} /></svg>
              </button>
            )}</For>
          </nav>
          <Show when={cur()}>{c => (
            <div class="cont-main">
              <header class="cont-head">
                <div><h2 class="serif">{c().name}</h2><span>{c().image} · {c().ports.join(' · ') || 'sin puertos'} · {c().uptime}</span></div>
                <span class="grow" />
                <Show when={c().state === 'running'} fallback={<button class="btn solid" disabled={!listo() || busy()} onClick={() => void set('running', c().name, ' arrancado')}>Arrancar</button>}>
                  <Show when={confirm()} fallback={<><button class="btn quiet" disabled={!listo() || busy()} onClick={() => void set('restart', c().name, ' reiniciado')}>Reiniciar</button><button class="btn quiet" disabled={!listo() || busy()} onClick={() => setConfirm(true)}>Detener</button></>}>
                    <span class="confirm">¿Detener {c().name}? <button class="btn quiet" disabled={busy()} onClick={() => setConfirm(false)}>No</button><button class="btn danger" disabled={!listo() || busy()} onClick={() => { setConfirm(false); void set('stopped', c().name, ' detenido'); }}>Detener</button></span>
                  </Show>
                </Show>
              </header>
              <Show when={!a.real && c().state === 'error'}><div class="callout bad"><Icon name="alert" size={16} /><div><strong>Salió con código 137</strong><span>Memoria agotada (2 048 MB). Sube el límite o revisa la fuga en el watcher de Vite.</span></div></div></Show>
              <Show when={!a.real}>
              <div class="res">
                <div><span>CPU</span><svg viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points={spark(c().cpu)} /></svg><b>{c().cpu.at(-1) ?? 0} %</b></div>
                <div><span>Memoria</span><div class="hair"><i style={{ width: (c().mem / c().memMax) * 100 + '%' }} /></div><b>{c().mem} / {c().memMax} MB</b></div>
              </div>
              <div class="term">
                <pre>{a.w.logs.join('\n')}</pre>
                <form onSubmit={e => { e.preventDefault(); if (!cmd()) return; a.setW('logs', l => [...l, '$ ' + cmd(), 'ejecutado en ' + c().name]); setCmd(''); }}>
                  <span>$</span><input id="term-in" value={cmd()} onInput={e => setCmd(e.currentTarget.value)} placeholder="comando en el contenedor" />
                </form>
              </div>
              </Show>
            </div>
          )}</Show>
        </div>
      </Show>
    </div>
  );
}

/* ── Ajustes ─────────────────────────────────── */
/** Nivel real de una sesión: se lee del núcleo. «Control total» pide un segundo clic. */
function PermRow(p: { id: string; title: string; agent: string }) {
  const [armed, setArmed] = createSignal(false);
  let armTimer: ReturnType<typeof setTimeout> | null = null;
  const clearArm = () => {
    if (armTimer !== null) { clearTimeout(armTimer); armTimer = null; }
  };
  onMount(() => void appActions.loadPermissionMode(p.id));
  onCleanup(clearArm);
  return (
    <div class="set-row"><div><b>{p.title}</b><span>{p.agent}</span></div><span class="grow" />
      <div class="seg-mini"><For each={PERMS}>{([m, l, d]) => (
        <button title={d} classList={{ on: appState.permModeBySession[p.id] === m }} onClick={() => {
          if (m === 'full' && appState.permModeBySession[p.id] !== 'full' && !armed()) {
            clearArm();
            setArmed(true);
            armTimer = setTimeout(() => { armTimer = null; setArmed(false); }, 4000);
            return;
          }
          clearArm();
          setArmed(false);
          void appActions.setSessionPermissionMode(p.id, m);
        }}>{m === 'full' && armed() ? 'Confirmar' : l}</button>)}</For></div></div>
  );
}
const JEV_POLICY: [keyof typeof appState.objectivePolicy, string, string[]][] = [
  ['autonomia', 'Autonomía', ['Pregunta', 'Equilibrada', 'Autónoma']],
  ['rigor', 'Rigor', ['Rápido', 'Normal', 'Estricto']],
  ['capacidad', 'Capacidad', ['1', '2', '3', '4', '5', '6']],
  ['presupuesto', 'Presupuesto', ['Ajustado', 'Normal', 'Amplio']],
];

/** Orquestación Jev, supervisión del equipo y control de sesiones del proyecto (paridad RF-10). */
function JevOrquestacionProyecto(p: { app: App }) {
  const a = p.app;
  const [armed, setArmed] = createSignal(false);
  const [orq, setOrq] = createSignal<JevOrchestrationState | null>(null);
  const [pins, setPins] = createSignal<JevPinRecord[]>([]);

  const running = createMemo(() => Object.values(appState.sessions).filter(s => appState.streamingBySession[String(s.id)]));
  const perms = createMemo(() => Object.entries(appState.permissionsBySession).flatMap(([sid, list]) => (list ?? []).map(perm => ({ sid, perm }))));
  const zone = createMemo(() => buildConsoleEquipoZone(appState.jevDecisions, appState.contextManifests));
  const provider = (id: string) => appState.providersHealth.find(h => h.id === id)?.connected ?? null;

  const refreshJev = async () => {
    const pr = appState.activeProject; if (!pr) return;
    const [st, pn] = await Promise.allSettled([jevMando.estado(pr), jevMando.listarFijaciones(pr)]);
    if (st.status === 'fulfilled') setOrq(st.value);
    if (pn.status === 'fulfilled') setPins(pn.value);
  };
  createEffect(on(() => [a.tool(), a.modes.settings, appState.activeProject], () => {
    if (a.tool() === 'ajustes' && a.modes.settings === 'jev') {
      void refreshJev();
      void appActions.loadProvidersAndJev();
      void controlActions.refresh(appState.activeProject);
    }
  }));
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) a.toast({ tone: 'ok', title: ok }); } catch (e) { a.toast({ tone: 'bad', title: 'No se pudo completar', detail: String(e) }); }
    await refreshJev();
  };
  const name = (s: { title?: string | null; name?: string | null; id: number }) => s.title || s.name || `Sesión #${s.id}`;

  return (
    <div class="jev-orq" data-jev-orquestacion="true">
      <h3 class="hsec">Orquestación de este proyecto</h3>
      <p class="quiet">Desactivada por defecto (off). «sombra» registra decisiones sin alterar turnos; «on» aplica el plan por proyecto bajo las restricciones del runtime.</p>
      <div class="set-rows">
        <div class="set-row"><div><b>Modo</b><span class="mono">{(orq()?.modo ?? appState.h3Supervision?.jevAutonomyMode ?? 'off').toUpperCase()}</span></div><span class="grow" />
          <div class="seg-mini" role="radiogroup" aria-label="Modo de Jev"><For each={['off', 'sombra', 'on'] as const}>{m => <button classList={{ on: (orq()?.modo ?? 'off') === m }} onClick={() => { if (appState.activeProject) void run(() => jevMando.fijarModo(appState.activeProject!, m), `Jev en proyecto: ${m}`); }}>{m}</button>}</For></div></div>
        <div class="set-row"><div><b>Aprendizaje T1</b><span>{orq()?.t1_congelado ? 'Congelado' : 'Activo'}{orq()?.exploracion_autorizada ? ' · exploración autorizada' : ''}</span></div><span class="grow" />
          <button class="btn quiet" onClick={() => { if (appState.activeProject) void run(() => jevMando.congelarAprendizaje(appState.activeProject!, !(orq()?.t1_congelado ?? false)), orq()?.t1_congelado ? 'T1 descongelado' : 'Aprendizaje T1 congelado'); }}>{orq()?.t1_congelado ? 'Descongelar' : 'Congelar'}</button></div>
        <div class="set-row"><div><b>Olvidar aprendizaje del proyecto</b><span>Borra lo aprendido por Jev en este proyecto</span></div><span class="grow" />
          <button class="btn quiet" classList={{ danger: armed() }} onClick={() => {
            if (!armed()) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
            setArmed(false);
            if (!appState.activeProject) return;
            void run(async () => { const n = await jevMando.olvidarAprendizaje({ alcance: 'proyecto', project: appState.activeProject! }); a.toast({ tone: 'info', title: `Olvidados ${n} registros del proyecto` }); });
          }}>{armed() ? 'Confirmar olvido' : 'Olvidar'}</button></div>
        <div class="set-row"><div><b>Detener</b><span>{appState.halt ? 'Sesiones paradas, automatizaciones en pausa y envíos bloqueados' : 'Para las sesiones, pausa las automatizaciones y bloquea envíos hasta que reanudes'}</span></div><span class="grow" />
          <button class={'btn ' + (appState.halt ? 'solid' : 'danger')} disabled={appState.haltBusy} onClick={() => void appActions.toggleHalt()}>{appState.halt ? 'Reanudar' : 'Detener todo'}</button></div>
        <div class="set-row"><div><b>Automatizaciones</b><span>{appState.halt ? 'En pausa porque Detener está activo.' : globallyPaused() ? 'Pausa global activa en todos los proyectos.' : 'Revisiones programadas y sincronización activas.'}</span></div><span class="grow" />
          <button class="btn quiet" disabled={appState.halt} title={appState.halt ? 'Se reanudan al reanudar Detener' : undefined} onClick={() => controlActions.togglePause(appState.activeProject)}>{appState.halt || globallyPaused() ? 'Reanudar' : 'Pausar'}</button></div>
        <div class="set-row"><div><b>Control H4</b><span>Aprobaciones, conexiones y parada de emergencia</span></div><span class="grow" /><button class="btn solid" onClick={() => controlActions.open(undefined, appState.activeProject)}>Abrir</button></div>
      </div>

      <Show when={pendingAttention().length || perms().length}>
        <h3 class="hsec">Atención pendiente · {pendingAttention().length + perms().length}</h3>
        <div class="set-rows">
          <For each={pendingAttention()}>{x => (
            <div class="set-row"><div><b>{x.status === 'uncertain' ? 'Reconcilia' : 'Aprueba'} · {x.effectLabel}</b><span>{x.provider} · {x.targetKey}</span></div><span class="grow" />
              <button class="btn solid" onClick={() => controlActions.open(x.status === 'uncertain' ? 'killswitch' : 'aprobaciones', appState.activeProject)}>Revisar</button></div>)}</For>
          <For each={perms()}>{({ sid, perm }) => (
            <div class="set-row"><div><b>Autoriza · {perm.toolName}</b><span>{name(appState.sessions[sid] ?? { id: Number(sid) })} · {perm.summary}</span></div>
              <button class="btn quiet" onClick={() => void appActions.respondPermission(sid, perm.requestId, false, 'once')}>Rechazar</button>
              <div class="row"><button class="btn quiet" onClick={() => void appActions.respondPermission(sid, perm.requestId, true, 'session')}>Para la sesión</button><button class="btn solid" onClick={() => void appActions.respondPermission(sid, perm.requestId, true, 'once')}>Permitir</button></div></div>)}</For>
        </div>
      </Show>

      <h3 class="hsec">Fijaciones activas · {pins().length}</h3>
      <For each={pins()} fallback={<p class="quiet">Sin fijaciones.</p>}>{pin => (
        <div class="set-row"><div><b class="mono">{pin.target_kind}</b><span>{pin.scope_kind} · {pin.reason || JSON.stringify(pin.value)}</span></div><span class="grow" /><button class="btn quiet" onClick={() => void run(() => jevMando.levantarFijacion(pin.pin_id))}>Quitar</button></div>)}</For>

      <h3 class="hsec">Política del objetivo</h3>
      <div class="set-rows"><For each={JEV_POLICY}>{([k, l, opts]) => (
        <div class="set-row"><div><b>{l}</b></div><span class="grow" /><div class="seg-mini"><For each={opts}>{(o, i) => <button classList={{ on: appState.objectivePolicy[k] === i() }} onClick={() => appActions.setObjectivePolicy(k, i())}>{o}</button>}</For></div></div>)}</For></div>

      <h3 class="hsec">Este ordenador</h3>
      <div class="set-rows">
        <div class="set-row"><div><b>Entorno</b><span>{appState.nativeRuntime ? 'Nativo Tauri' : 'Navegador'} · Git {appState.gitStatus?.branch ? `rama ${appState.gitStatus.branch}` : 'listo'} · {appState.localServices.length} servicios locales</span></div></div>
        <div class="set-row"><div><b>Sandboxes (sbx)</b><span>{appState.h3Supervision?.sandbox.available ? `disponible (${appState.h3Supervision.sandbox.version ?? 'sbx'})` : 'no disponible · capacidades sandbox bloqueadas sin fallback'}</span></div></div>
        <div class="set-row"><div><b>Autonomía Jev</b><span class="mono">{appState.h3Supervision?.jevAutonomyMode ?? 'observe_only'}</span></div></div>
        <For each={EXECUTION_PROVIDERS}>{({ value: k, label }) => (
          <div class="set-row"><div><b>{label}</b><span>Proveedor</span></div><span class="grow" /><span class={'tag ' + (provider(k) === true ? 'ok' : provider(k) === false ? 'bad' : '')}>{provider(k) === true ? 'OK' : provider(k) === false ? 'OFF' : '—'}</span></div>)}</For>
      </div>

      <h3 class="hsec">En marcha en todos los proyectos · {running().length}</h3>
      <For each={running()} fallback={<p class="quiet">Ningún agente ejecutando ahora mismo.</p>}>{s => <button class="hrow" onClick={() => a.openSession(String(s.id))}><Mark state="running" /><b>{name(s)}</b><em>{s.engine}</em></button>}</For>

      <section class="obs-equipo" role="region" aria-label="Zona EQUIPO" data-console-zone="equipo" data-jev-mode={zone().mode}>
        <h3 class="hsec">Pulso de Jev · {zone().mode}<Show when={zone().lastManifestTokens !== null}><span class="quiet"> · último manifiesto {zone().lastManifestTokens} tokens</span></Show></h3>
        <Show when={zone().activeEncargos.length}><ul class="team"><For each={zone().activeEncargos}>{e => <li data-encargo-id={e.encargoId}><b>{safeText(e.title, 120)}</b><span>{safeText(e.roleKey, 32)} · {safeText(e.provider, 32)}</span></li>}</For></ul></Show>
        <For each={zone().recentPulso} fallback={<p class="quiet">Jev en modo observación: sin decisiones registradas todavía.</p>}>{r => (
          <div class="set-row" data-decision-id={r.decisionId}><div><b>{safeText(r.reason, 200)}</b><span class="mono">{safeText(r.kind, 16)} · {safeText(r.tier, 8)} · {safeText(r.mode, 16)}</span></div><em class="mono">{r.costTokens} tok · {r.costMs} ms</em></div>)}</For>
      </section>

      <h3 class="hsec">Decisiones recientes · {appState.jevDecisions.length}</h3>
      <For each={appState.jevDecisions.slice(0, 8)} fallback={<p class="quiet">Sin decisiones registradas todavía en este proyecto.</p>}>{d => <div class="set-row"><div><b>{d.reason || d.decisionKind}</b><span class="mono">{d.decisionKind}</span></div><em>{d.mode || d.tier}</em></div>}</For>

      <h3 class="hsec">Sesiones del proyecto</h3>
      <For each={a.w.sessions.filter(s => s.projectId === a.projectId())} fallback={<p class="quiet">Sin sesiones en este proyecto.</p>}>{s => (
        <div class="set-row"><button class="hrow" onClick={() => a.openSession(s.id)}><Mark state={s.state} /><b>{s.title}</b><em>{s.agent} · {s.model ?? ''}</em></button><span class="grow" />
          <div class="row">
            <button class="btn quiet" title="Pausar la sesión" onClick={() => void appActions.pauseSession(s.id)}>Pausar</button>
            <select class="btn quiet" aria-label="Traspasar a otro motor" onChange={e => { const v = e.currentTarget.value; e.currentTarget.value = ''; if (v) void appActions.handoffSession(s.id, v); }}>
              <option value="">Traspasar…</option><For each={EXECUTION_PROVIDERS.filter(x => x.value !== s.agent)}>{x => <option value={x.value}>{x.label}</option>}</For>
            </select>
          </div></div>)}</For>
    </div>
  );
}

export function Ajustes(p: { app: App }) {
  const a = p.app;
  const secs: [string, string][] = [['modelos', 'Modelos'], ...(a.real ? [['github', 'GitHub'], ['jev', 'Jev'], ['extensiones', 'Extensiones']] : [['agentes', 'Agentes']]) as [string, string][], ['permisos', 'Permisos'], ['integraciones', 'Integraciones'], ...(a.real ? [['seguridad', 'Seguridad'], ['datos', 'Datos']] as [string, string][] : []), ['preferencias', 'Preferencias']];
  const s = () => a.modes.settings;
  createEffect(on(() => [a.real, a.tool(), s()], () => {
    if (a.real && a.tool() === 'ajustes' && s() === 'modelos') void refrescarConexiones();
  }));
  const proveedoresModelos = createMemo(() => {
    const byId = new Map(appState.providersHealth.map((h) => [h.id, h]));
    const ids = [...new Set([...AGENTES_CONEXION.map((ag) => ag.id), ...appState.providersHealth.map((h) => h.id)])];
    return ids.map((id) => ({ id, health: byId.get(id) ?? null }));
  });
  return (
    <div class="tool ajustes">
      <nav class="set-nav"><For each={secs}>{([id, l]) => <button classList={{ on: s() === id }} onClick={() => a.setModes('settings', id)}>{l}</button>}</For></nav>
      <div class="set-body">
        <Show when={s() === 'modelos'}>
          <h2 class="serif">Modelos</h2>
          <Show when={a.real} fallback={          <div class="set-rows">
            <For each={[['claude-opus-5-5', 'Plan, diseño y auditoría', 'Planificador, Auditor, Jev'], ['claude-sonnet-5-5', 'Reparto y construcción', 'Programador, Orquestador'], ['claude-haiku-5-5', 'Verificación, git, exploración', 'Tester, Larry, Documentador'], ['claude-fable-5-2', 'Sin asignar', '—']]}>{([m, d, w]) => (
              <div class="set-row"><div><b class="mono">{m}</b><span>{d}</span></div><em>{w}</em><label class="toggle"><input type="checkbox" checked={w !== '—'} /><i /></label></div>
            )}</For>
          </div>
        }>
            <div class="set-rows quota"><For each={PROVIDERS}>{k => { const q = () => quota(k); return (
              <div class="set-row"><div><b>{engineLabel(k === 'antigravity' ? 'agy' : k)} · cuota</b>
                <span>{q().status === 'disconnected' ? 'Sin conexión' : q().usedPercent === null ? (q().reason || 'Sin datos de cuota todavía') : `${Math.round(q().usedPercent!)} % usado · ${q().period}${q().resetsAt ? ' · se renueva ' + new Date(q().resetsAt! * 1000).toLocaleString('es', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : ''}${q().stale ? ' · dato antiguo' : ''}`}</span>
                <Show when={q().modelExhausted}>{m => <span class="bad">{m().message}</span>}</Show>
                <Show when={q().lastError}><span>{q().lastError}</span></Show>
                <For each={[...new Map([...q().windows, ...q().accountWindows].map(w => [w.label + '|' + (w.modelScope ?? ''), w])).values()]}>{w => <span class="mono">{w.label}{w.modelScope ? ' · ' + w.modelScope : ''}: {Math.round(w.usedPercent)} %</span>}</For></div>
                <span class="grow" /><Show when={q().usedPercent !== null}><div class="hair q-bar"><i style={{ width: Math.min(100, q().usedPercent!) + '%' }} /></div></Show></div>); }}</For></div>
            <div class="set-rows"><For each={proveedoresModelos()}>{({ id, health }) => {
              const agenteId = esAgenteConectable(id) ? id : null;
              const conn = () => (agenteId ? conexiones.agentes[agenteId] : null);
              const activo = () => (conn() && faseActiva(conn()!.phase) ? conn()!.phase : null);
              const conectado = () => health?.connected === true || conn()?.connected === true;
              const desconectado = () => !conectado() && (health?.connected === false || conn()?.connected === false || conn()?.installed === false);
              const detalle = () => activo()
                ? textoFaseAgente(activo())
                : conn()?.error || health?.message || health?.quotaModel || '';
              return (
                <div class="set-row" data-provider-row={id}>
                  <div><b>{engineLabel(id)}</b><span>{detalle()}</span></div>
                  <span class="grow" />
                  <span class={'tag ' + (conectado() ? 'ok' : desconectado() ? 'bad' : '')}>
                    {conectado() ? 'conectado' : desconectado() ? 'sin conexión' : 'sin comprobar'}
                  </span>
                  <div class="prov-actions">
                    <Show when={agenteId && !conectado()}>
                      <Show
                        when={!activo()}
                        fallback={<button class="btn quiet" onClick={() => void cancelarAgente(agenteId!)}>Cancelar</button>}
                      >
                        <button class="btn solid" onClick={() => void conectarAgente(agenteId!)}>
                          {conn()?.installed === false ? 'Instalar' : 'Conectar'}
                        </button>
                      </Show>
                    </Show>
                    <button class="btn quiet" onClick={() => void appActions.probeProvider(id)}>Comprobar</button>
                  </div>
                </div>
              );
            }}</For></div>
          </Show>
        </Show>
        <Show when={a.real && s() === 'github'}><h2 class="serif">GitHub</h2><GithubCuenta /></Show>
        <Show when={a.real && s() === 'jev'}>
          <h2 class="serif">Jev</h2><JevAjustes />
          <JevOrquestacionProyecto app={a} />
        </Show>
        <Show when={a.real && s() === 'extensiones'}>
          <ExtensionesPanel project={() => a.projectId() || null} onToast={t => a.toast(t)} />
        </Show>
        <Show when={s() === 'agentes'}>
          <h2 class="serif">Agentes</h2>
          <div class="set-rows"><For each={a.w.agents}>{g => <div class="set-row"><div><b>{g.name}</b><span>{g.role}</span></div><em class="mono">{g.model}</em><button class="btn quiet" onClick={() => { a.openTool('flow'); }}>Ver en Flow</button></div>}</For></div>
        </Show>
        <Show when={s() === 'permisos'}>
          <h2 class="serif">Permisos</h2>
          <p class="quiet">Cada conversación tiene su nivel. También puedes cambiarlo bajo el cuadro de mensaje.</p>
          <Show when={a.real} fallback={<div class="set-rows">
            <For each={[['Bash · cargo', 'filigranas-ide', 'Programador'], ['Edit · src-tauri/**', 'filigranas-ide', 'Programador'], ['Contenedor · node 24', 'filigranas-ide', 'Tester'], ['Read · **', 'Bitacola', 'Documentador']]}>{([t, pj, by]) => (
              <div class="set-row"><div><b>{t}</b><span>{pj}</span></div><em>{by}</em><button class="btn quiet" onClick={() => a.toast({ tone: 'warn', title: 'Revocado', detail: t, action: { label: 'Deshacer', run: () => {} } }, 10000)}>Revocar</button></div>
            )}</For>
          </div>}>
            <div class="set-rows"><For each={a.w.sessions} fallback={<p class="quiet">Sin sesiones en este proyecto.</p>}>{x => (
              <PermRow id={x.id} title={x.title} agent={engineLabel(x.agent)} />
            )}</For></div>
          </Show>
        </Show>
        <Show when={s() === 'integraciones'}>
          <h2 class="serif">Integraciones</h2>
          <Show when={a.real} fallback={<div class="set-rows">
            <For each={[['GitHub', 'ProyectoGT · conectado', true], ['Docker', 'Desktop 5.2 · conectado', true], ['Brain', 'filigranas-memory · conectado', true], ['Figma', 'Requiere autorizar', false]] as const}>{([n, d, on]) => (
              <div class="set-row"><div><b>{n}</b><span>{d}</span></div><span class="grow" /><Show when={on} fallback={<button class="btn solid">Conectar</button>}><span class="tag ok">activo</span></Show></div>
            )}</For>
          </div>}>
            <div class="set-rows">
              <div class="set-row"><div><b>GitHub</b><span>{a.w.prs.length} pull requests en este repositorio</span></div><span class="grow" /><button class="btn quiet" onClick={() => a.setModes('settings', 'github')}>Cuenta</button></div>
              <div class="set-row"><div><b>Docker</b><span>{a.w.containers.length} contenedores en el proyecto</span></div></div>
              <div class="set-row"><div><b>Brain</b><span>{appState.brainEntries.length} recuerdos del proyecto</span></div></div>
              <div class="set-row"><div><b>Conexiones y despliegues</b><span>Coolify, Cloudflare y aprobaciones H4</span></div><span class="grow" /><button class="btn solid" onClick={() => controlActions.open(undefined, appState.activeProject)}>Abrir</button></div>
            </div>
            <RealConexiones onLinksChange={() => void a.api.larryRefresh?.()} />
          </Show>
        </Show>
        <Show when={a.real && s() === 'datos'}><h2 class="serif">Datos</h2><DatosAjustes /></Show>
        <Show when={a.real && s() === 'seguridad'}>
          <h2 class="serif">Seguridad</h2>
          <RealSeguridad />
        </Show>
        <Show when={s() === 'preferencias'}>
          <h2 class="serif">Preferencias</h2>
          <div class="themes">
            <For each={THEMES}>{([id, l, d]) => (
              <button class={'theme-card t-' + id} classList={{ on: a.theme() === id }} aria-pressed={a.theme() === id} data-theme-id={id} onClick={() => a.setTheme(id)}><span class="tc-prev"><i /><i /><i /></span><b>{l}</b><span>{d}</span></button>
            )}</For>
          </div>
          <div class="set-rows">
            <div class="set-row"><div><b>Movimiento reducido</b><span>Desactiva transiciones</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.reducedMotion} onChange={e => appActions.setReducedMotion(e.currentTarget.checked)} /><i /></label></div>
          </div>
          <Show when={a.real}><RealPreferencias /></Show>
        </Show>
      </div>
    </div>
  );
}
