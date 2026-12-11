// Studio, Larry, Browser, Contenedores y Ajustes: herramientas de trabajo completas.
import { For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import type { App } from '../store';
import { appActions, appState } from '../../app/store';
import { PROVIDERS, quota } from '../data/quota';
import { insertInto } from '../data/composer';
import { controlActions } from '../../app/control/controlStore';
import { Icon } from '../ui/Icon';
import { ETIQUETA_PR, estadoPr, type EstadoPublicacion, type Publicacion } from '../data/entrega';
import { construirResumen, describirDivergencia, etiquetaIntegracion, type ConteoCambios, type ResumenLarry as ResumenVM } from '../data/larryResumen';
import type { BranchEntry } from '../../ipc';
import { PERMS, engineLabel } from '../data/sessionConfig';
import { GithubCuenta, JevAjustes } from './Cuentas';
import { RealConexiones, RealPreferencias, RealSeguridad } from './Conexiones';
import { QA_VIEWPORT, QaConsole, QaDom, QaGlove, QaPanel, createQa } from './BrowserQa';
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
        <b>{v3 ? 'Ejecutar migración 0042' : '¿Permitir que Rahul ejecute una migración?'}</b>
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
export function Studio(p: { app: App }) {
  return <Show when={p.app.w.artifacts.length} fallback={<div class="empty-state center"><p>Sin pantallas en Studio</p><span>Cuando un agente registre una pantalla del proyecto, aparecerá aquí para revisarla.</span></div>}><StudioView app={p.app} /></Show>;
}
function StudioView(p: { app: App }) {
  const a = p.app;
  const [split, setSplit] = createSignal(50);
  const [mode, setMode] = createSignal<'canvas' | 'compare' | 'system'>('compare');
  const art = () => a.w.artifacts.find(x => x.id === a.modes.studio) ?? a.w.artifacts[0];
  let box!: HTMLDivElement;
  // Modo real: anotar una región de la pantalla y mandar el brief al borrador de la conversación activa.
  const VPS = ['1440×900', '960×700', '390×844'] as const;
  const [vp, setVp] = createSignal<(typeof VPS)[number]>('1440×900');
  const [region, setRegion] = createSignal<{ x: number; y: number; w: number; h: number } | null>(null);
  const [brief, setBrief] = createSignal('');
  let origin: { x: number; y: number } | null = null;
  const at = (e: PointerEvent) => { const r = box.getBoundingClientRect(); return { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) }; };
  const sendBrief = (e: Event) => {
    e.preventDefault();
    const t = brief().trim(); if (!t) return;
    const g = region();
    const note = g ? `[Studio ${vp()} · ${art().name} · región ${g.x},${g.y} ${g.w}×${g.h}]: ${t}` : `[Studio ${vp()} · ${art().name}]: ${t}`;
    const sid = a.api.activeSession?.();
    if (!sid) { a.toast({ tone: 'warn', title: 'Abre una conversación para enviar el brief' }); return; }
    insertInto(sid, note, '\n');
    setBrief(''); setRegion(null);
    a.toast({ tone: 'ok', title: 'Brief visual en el compositor', detail: art().name });
  };
  return (
    <div class="tool studio">
      <header class="tool-head">
        <Segmented value={mode()} onChange={setMode} options={a.real ? [['compare', 'Pantalla', 'expand']] : [['canvas', 'Lienzo', 'canvas'], ['compare', 'Comparar', 'expand'], ['system', 'Sistema', 'studio']]} />
        <span class="flow-name">{art().name} <em>{a.real ? art().kind : `${art().kind} · ${art().by} · hace ${ago(art().updated)}`}</em></span>
        <span class="grow" />
        <Show when={!a.real}><button class="btn quiet" onClick={() => a.toast({ tone: 'info', title: 'Steve prepara dos variantes', detail: art().name })}><Icon name="sparkle" size={14} />Variantes</button>
        <button class="btn solid" onClick={() => a.toast({ tone: 'ok', title: 'Artifact publicado', detail: art().name + ' · enlace privado' })}>Publicar</button></Show>
      </header>
      <div class="studio-body">
        <nav class="art-list">
          <For each={a.w.artifacts}>{x => (
            <button classList={{ on: x.id === art().id }} onClick={() => a.setModes('studio', x.id)}>
              <span class="thumb"><i /><i /><i /></span><b>{x.name}</b><span>{x.kind} · {x.versions.length} versiones</span>
            </button>
          )}</For>
        </nav>
        <div class="art-stage">
          <Show when={mode() === 'compare'}>
            <div class="compare" ref={box} classList={{ annotating: a.real }}
              style={a.real ? { 'max-width': vp().split('×')[0] + 'px' } : undefined}
              onPointerDown={e => { if (!a.real) return; origin = at(e); setRegion({ ...origin, w: 0, h: 0 }); box.setPointerCapture(e.pointerId); }}
              onPointerUp={() => { origin = null; const g = region(); if (g && g.w < 4 && g.h < 4) setRegion(null); }}
              onPointerMove={e => {
                if (e.buttons !== 1) return;
                if (a.real) { if (!origin) return; const p = at(e); setRegion({ x: Math.min(origin.x, p.x), y: Math.min(origin.y, p.y), w: Math.abs(p.x - origin.x), h: Math.abs(p.y - origin.y) }); return; }
                const r = box.getBoundingClientRect(); setSplit(Math.min(95, Math.max(5, ((e.clientX - r.left) / r.width) * 100)));
              }}>
              <Show when={a.real && region()}>{g => <div class="studio-region" style={{ left: g().x + 'px', top: g().y + 'px', width: g().w + 'px', height: g().h + 'px' }} />}</Show>
              <Show when={(art() as any).url} fallback={a.real ? <ScreenSinUrl name={art().name} /> : <><div class="cmp-layer"><Mock v="v2" /><span class="cmp-tag l">v2</span></div>
              <div class="cmp-layer top" style={{ 'clip-path': `inset(0 0 0 ${split()}%)` }}><Mock v="v3" /><span class="cmp-tag r">v3 · actual</span></div>
              <div class="cmp-handle" style={{ left: split() + '%' }}><span /></div></>}>
                <iframe class="studio-frame" src={(art() as any).url} title={art().name} sandbox="allow-scripts allow-same-origin" />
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
            <div class="seg-mini"><For each={VPS}>{v => <button classList={{ on: vp() === v }} onClick={() => setVp(v)}>{v}</button>}</For></div>
            <h4>Brief visual</h4>
            <p class="quiet">{region() ? `Región ${region()!.x},${region()!.y} · ${region()!.w}×${region()!.h}` : 'Arrastra sobre la pantalla para acotar una región.'}</p>
            <form class="studio-brief" onSubmit={sendBrief}>
              <textarea aria-label="Brief visual" placeholder="Indica el ajuste visual…" value={brief()} onInput={e => setBrief(e.currentTarget.value)} />
              <button class="btn solid" type="submit" disabled={!brief().trim()}>Enviar al compositor</button>
            </form>
          </Show>
          <h4>Versiones</h4>
          <ul class="rel"><For each={[...art().versions].reverse()} fallback={<li class="quiet">Sin versiones registradas.</li>}>{(v, i) => <li><span class={'dot ' + (i() === 0 ? 'approved' : 'verified')} />{v}{i() === 0 ? ' · actual' : ''}</li>}</For></ul>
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
      ['pr', 'Pull requests', prPrincipal() ? (prPrincipal()!.estado === 'draft' || prPrincipal()!.estado === 'open' ? 'warn' : 'ok') : 'idle'],
      ['checks', 'Auditoría y pruebas', prPrincipal()?.mal ? 'bad' : prPrincipal() ? 'ok' : 'idle'],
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
      case 'pr': return prPrincipal() ? `#${prPrincipal()!.n} ${ETIQUETA_PR[prPrincipal()!.estado as keyof typeof ETIQUETA_PR]?.toLowerCase() ?? prPrincipal()!.estado}` : resumen().github === 'error' ? 'sin datos' : resumen().github === 'cargando' ? 'leyendo…' : 'ninguna';
      case 'checks': return prPrincipal() ? `${prPrincipal()!.mal} con fallos` : 'sin datos';
      case 'release': return a.w.releases[0]?.v ?? '—';
      case 'deploy': return a.real ? (deploys().length ? `${deploys().length} entorno${deploys().length > 1 ? 's' : ''}` : (a.w.git?.branch ?? '—')) : (a.w.git?.branch ?? '—');
      default: return '';
    }
  };
  const st = () => a.modes.entrega;
  const [pushAsk, setPushAsk] = createSignal(false);
  return (
    <div class="tool entrega">
      <ol class="pipeline" classList={{ wide: stages().length > 6 }}>
        <For each={stages()}>{([id, l, s], i) => (
          <li classList={{ on: st() === id }} class={s} onClick={() => a.setModes('entrega', id)}>
            <span class="pip">{i() + 1}</span><b title={l}>{l}</b>
            <span>{sub(id)}</span>
          </li>
        )}</For>
      </ol>
      <div class="entrega-body">
        <Show when={st() === 'resumen'}><PanelResumen app={a} resumen={resumen} /></Show>
        <Show when={st() === 'ramas'}><PanelRamas app={a} /></Show>
        <Show when={st() === 'cambios'}>
          <div class="split">
            <ul class="files"><For each={a.w.changes} fallback={<li class="quiet">Sin cambios en el árbol de trabajo.</li>}>{c => <li classList={{ on: c.path === (a.w as any).diffPath }} onClick={() => { (a.w as any).diffPath = c.path; void a.api.openDiff?.(c.path); }}><span class={'st ' + c.st}>{c.st}</span><span class="path">{c.path}</span><span class="diff"><b>+{c.add}</b> <i>−{c.del}</i></span></li>}</For></ul>
            <pre class="diffview">{(a.w.diff || 'Elige un archivo para ver su diff.').split('\n').map(l => <span class={l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.startsWith('@@') ? 'hunk' : ''}>{l + '\n'}</span>)}</pre>
          </div>
        </Show>
        <Show when={st() === 'commits'}>
          <div class="commits">
            <For each={a.w.commits} fallback={<p class="quiet">Sin commits.</p>}>{c => <div class="commit" classList={{ local: c.state === 'local' }}><code>{c.sha}</code><b>{c.msg}</b><Show when={a.real} fallback={<><span>{c.files} archivos</span><span class="diff"><b>+{c.add}</b> <i>−{c.del}</i></span></>}><span>{(c as any).author}</span></Show><em>{c.state === 'local' ? 'local' : 'publicado'}</em></div>}</For>
            <Show when={!pushAsk()} fallback={
              <div class="callout perm"><Icon name="shield" size={16} /><div><strong>Publicar {a.w.commits.filter(c => c.state === 'local').length} commits en {a.w.git?.branch}</strong><span>Publicar requiere tu autorización expresa.</span></div>
                <div class="perm-actions"><button class="btn quiet" onClick={() => setPushAsk(false)}>Cancelar</button><button class="btn solid" onClick={() => { setPushAsk(false); a.toast({ tone: 'warn', title: 'Publica desde la terminal', detail: `git push · ${a.w.git?.branch}` }); }}>Entendido</button></div></div>}>
              <div class="row"><button class="btn quiet" onClick={() => void a.api.larryPropose?.()}>Pedir a Larry que agrupe</button><Show when={a.real}><button class="btn quiet" onClick={() => void a.api.larryApply?.()}>Aplicar propuesta de Larry</button></Show><button class="btn solid" onClick={() => setPushAsk(true)}>Publicar…</button></div>
            </Show>
          </div>
        </Show>
        <Show when={st() === 'pr' || st() === 'checks'}>
          <div class="prs">
            <Show when={a.real && a.w.sync?.pulls === 'error'}><div class="callout bad"><Icon name="alert" size={16} /><div><strong>No se pudieron leer las pull requests</strong><span>{a.w.sync?.pullsMessage ?? 'Falló la lectura de GitHub'}. No es lo mismo que no tener ninguna; la lista puede estar desactualizada.</span></div></div></Show>
            <Show when={a.real}><Publicar app={a} /></Show>
            <For each={a.w.prs} fallback={<p class="quiet">{a.real && a.w.sync?.pulls !== 'ok' ? (a.w.sync?.pulls === 'cargando' ? 'Leyendo pull requests…' : 'Sin datos de pull requests.') : 'No hay pull requests en este repositorio.'}</p>}>{pr => (
              <article class="pr" classList={{ bad: pr.checks.some(c => c[1] === 'bad') }}>
                <header><span class={'prstate ' + pr.state}>{ETIQUETA_PR[pr.state as keyof typeof ETIQUETA_PR] ?? pr.state}</span><b>#{pr.n} {pr.title}</b><code>{pr.branch}</code></header>
                <div class="checks-row"><For each={pr.checks}>{([n, s]) => <span class={'chk ' + s}><i />{n}</span>}</For></div>
                <Show when={!a.real && pr.checks.some(c => c[1] === 'bad')}>
                  <div class="callout bad"><Icon name="alert" size={16} /><div><strong>audit · cargo deny</strong><span>Licencia no permitida en crate «ring-compat 0.3». Hipótesis en Brain: sustituir por ring 0.17.</span></div>
                    <button class="btn quiet" onClick={() => a.openSession('s3')}>Abrir con Dani</button></div>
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
              <For each={deploys()} fallback={<p class="quiet">Sin entornos de despliegue enlazados. Enlaza Coolify en Control H4.</p>}>{d => (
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
  const first = () => { const s = svc().find(x => x.state === 'running' && x.port); return s ? `http://127.0.0.1:${s.port}/` : ''; };
  const [url, setUrl] = createSignal('');
  const [device, setDevice] = createSignal<'desk' | 'phone'>('desk');
  const cur = () => url() || first();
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
          <Show when={cur()} fallback={<div class="empty-state center"><p>Nada que mostrar</p><span>Arranca un servicio local del proyecto o escribe una URL arriba.</span></div>}>
            <Show when={qa.run()}><div class="qa-preview-note" role="status">Vista previa independiente: QA prueba su propio Chromium ({qa.run()!.url}); la evidencia es la del panel QA.</div></Show>
            <iframe class="browser-frame" src={cur()} title="Vista del navegador" sandbox="allow-scripts allow-same-origin allow-forms" />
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
        <div class="urlbar"><Icon name="browse" size={14} /><span>localhost:1420/<b>ajustes/permisos</b></span><span class="grow" /><span class="qa-badge"><span class="mark mark-running" />QA · Steve</span></div>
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
  const spark = (v: number[]) => { if (!v.length) return ''; const m = Math.max(...v, 1); return v.map((x, i) => `${(i / (v.length - 1)) * 100},${30 - (x / m) * 28}`).join(' '); };
  const sync = () => (a.real ? a.w.sync : undefined);
  const listo = () => !sync() || (sync()!.project === a.projectId() && sync()!.docker === 'ok');
  // Acción sobre Docker: sólo se anuncia éxito tras confirmarlo el backend (que además refresca la lista).
  const set = async (state: string, nombre: string, okTitle: string) => {
    const id = cur()?.id; if (!id) return;
    if (!a.real) { a.setW('containers', c => c.id === id, 'state', state); return; }
    try { await a.api.containerAction?.(id, state === 'running' ? 'start' : state === 'stopped' ? 'stop' : 'restart'); a.toast({ tone: 'ok', title: nombre + okTitle }); }
    catch (e) { a.toast({ tone: 'bad', title: 'No se pudo actuar sobre ' + nombre, detail: String(e) }); }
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
                <Show when={c().state === 'running'} fallback={<button class="btn solid" disabled={!listo()} onClick={() => void set('running', c().name, ' arrancado')}>Arrancar</button>}>
                  <Show when={confirm()} fallback={<button class="btn quiet" onClick={() => setConfirm(true)}>Detener</button>}>
                    <span class="confirm">¿Detener {c().name}? <button class="btn quiet" onClick={() => setConfirm(false)}>No</button><button class="btn danger" disabled={!listo()} onClick={() => { void set('stopped', c().name, ' detenido'); setConfirm(false); }}>Detener</button></span>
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
  onMount(() => void appActions.loadPermissionMode(p.id));
  return (
    <div class="set-row"><div><b>{p.title}</b><span>{p.agent}</span></div><span class="grow" />
      <div class="seg-mini"><For each={PERMS}>{([m, l, d]) => (
        <button title={d} classList={{ on: appState.permModeBySession[p.id] === m }} onClick={() => {
          if (m === 'full' && appState.permModeBySession[p.id] !== 'full' && !armed()) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
          setArmed(false); void appActions.setSessionPermissionMode(p.id, m);
        }}>{m === 'full' && armed() ? 'Confirmar' : l}</button>)}</For></div></div>
  );
}
export function Ajustes(p: { app: App }) {
  const a = p.app;
  const secs: [string, string][] = [['modelos', 'Modelos'], ...(a.real ? [['github', 'GitHub'], ['jev', 'Jev']] : [['agentes', 'Agentes']]) as [string, string][], ['permisos', 'Permisos'], ['integraciones', 'Integraciones'], ...(a.real ? [['seguridad', 'Seguridad']] as [string, string][] : []), ['preferencias', 'Preferencias']];
  const s = () => a.modes.settings;
  return (
    <div class="tool ajustes">
      <nav class="set-nav"><For each={secs}>{([id, l]) => <button classList={{ on: s() === id }} onClick={() => a.setModes('settings', id)}>{l}</button>}</For></nav>
      <div class="set-body">
        <Show when={s() === 'modelos'}>
          <h2 class="serif">Modelos</h2>
          <Show when={a.real} fallback={          <div class="set-rows">
            <For each={[['claude-opus-5-5', 'Diseño, revisión adversarial', 'Steve, Jev'], ['claude-sonnet-5-5', 'Construcción y planificación', 'Rahul, Pep'], ['claude-haiku-5-5', 'Verificación, git, exploración', 'Dani, Larry, Luisito'], ['claude-fable-5-2', 'Sin asignar', '—']]}>{([m, d, w]) => (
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
            <div class="set-rows"><For each={appState.providersHealth} fallback={<p class="quiet">Sin proveedores detectados.</p>}>{h => (
              <div class="set-row"><div><b>{engineLabel(h.id)}</b><span>{h.message || (h.quotaModel ?? '')}</span></div><span class="grow" />
                <span class={'tag ' + (h.connected ? 'ok' : h.connected === false ? 'bad' : '')}>{h.connected ? 'conectado' : h.connected === false ? 'sin conexión' : 'sin comprobar'}</span>
                <button class="btn quiet" onClick={() => void appActions.probeProvider(h.id)}>Comprobar</button></div>
            )}</For></div>
          </Show>
        </Show>
        <Show when={a.real && s() === 'github'}><h2 class="serif">GitHub</h2><GithubCuenta /></Show>
        <Show when={a.real && s() === 'jev'}>
          <h2 class="serif">Jev</h2><JevAjustes />
          <div class="set-rows"><div class="set-row"><div><b>Orquestación de este proyecto</b><span>Modo, aprendizaje, fijaciones y decisiones</span></div><span class="grow" /><button class="btn quiet" onClick={() => { a.setModes('observar', 'jev'); a.openTool('observar'); }}>Abrir en Observar</button></div></div>
        </Show>
        <Show when={s() === 'agentes'}>
          <h2 class="serif">Agentes</h2>
          <div class="set-rows"><For each={a.w.agents}>{g => <div class="set-row"><div><b>{g.name}</b><span>{g.role}</span></div><em class="mono">{g.model}</em><button class="btn quiet" onClick={() => { a.openTool('flow'); }}>Ver en Flow</button></div>}</For></div>
        </Show>
        <Show when={s() === 'permisos'}>
          <h2 class="serif">Permisos</h2>
          <p class="quiet">Cada conversación tiene su nivel. También puedes cambiarlo bajo el cuadro de mensaje.</p>
          <Show when={a.real} fallback={<div class="set-rows">
            <For each={[['Bash · cargo', 'filigranas-ide', 'Rahul'], ['Edit · src-tauri/**', 'filigranas-ide', 'Rahul'], ['Contenedor · node 24', 'filigranas-ide', 'Dani'], ['Read · **', 'Bitacola', 'Luisito']]}>{([t, pj, by]) => (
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
            <RealConexiones />
          </Show>
        </Show>
        <Show when={a.real && s() === 'seguridad'}>
          <h2 class="serif">Seguridad</h2>
          <RealSeguridad />
        </Show>
        <Show when={s() === 'preferencias'}>
          <h2 class="serif">Preferencias</h2>
          <div class="themes">
            <For each={[['claro', 'Claro', 'Papel a la luz de la ventana'], ['noche', 'Noche', 'Grafito con lámpara cálida']] as const}>{([id, l, d]) => (
              <button class={'theme-card t-' + id} classList={{ on: a.theme() === id }} onClick={() => a.setTheme(id)}><span class="tc-prev"><i /><i /><i /></span><b>{l}</b><span>{d}</span></button>
            )}</For>
          </div>
          <div class="set-rows">
            <div class="set-row"><div><b>AmbientField</b><span>Luz ambiental tras el escritorio</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked onChange={e => document.documentElement.classList.toggle('no-ambient', !e.currentTarget.checked)} /><i /></label></div>
            <div class="set-row"><div><b>Movimiento reducido</b><span>Desactiva transiciones</span></div><span class="grow" /><label class="toggle"><input type="checkbox" onChange={e => document.documentElement.classList.toggle('calm', e.currentTarget.checked)} /><i /></label></div>
          </div>
          <Show when={a.real}><RealPreferencias /></Show>
        </Show>
      </div>
    </div>
  );
}
