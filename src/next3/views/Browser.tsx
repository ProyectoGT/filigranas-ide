// Browser: la página de un servicio del proyecto y, al lado o debajo, sus servicios, las pruebas, la consola y los elementos.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { appState } from '../../app/store';
import type { App } from '../store';
import { Icon } from '../ui/Icon';
import { Estado } from '../ui/Estado';
import { QA_VIEWPORT, QaConsole, QaDom, QaGlove, QaPanel, createQa, grave } from './BrowserQa';
import { previewPendiente, tomarPreview, visita, type PreviewIntent } from '../ui/previewIntent';

/** Medida real de la página en móvil: se dibuja a ese tamaño y se reduce hasta caber. */
const MOVIL = { w: 390, h: 780 };
type Servicio = { id: string; name: string; state: string; port: number | null };
const ESTADO: Record<string, readonly [estado: string, nombre: string]> = { running: ['running', 'En marcha'], failed: ['error', 'Falló'], exited: ['', 'Terminó'] };

export function Browser(p: { app: App }) {
  const a = p.app;
  const svc = () => ((a.w as any).services as Servicio[]) ?? [];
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
  const deQuickRun = (o: PreviewIntent) => `${o.serviceName}, abierto desde Quick Run. Puerto configurado, no comprobado`;
  createEffect(() => { if (!previewPendiente()) return; const t = tomarPreview(appState.activeProject); if (t) { setNav({ visita: t.visita, url: t.url, origen: t }); a.toast({ tone: 'info', title: t.serviceName, detail: 'Abierto desde Quick Run. Puerto configurado, no comprobado' }); } });
  const [movil, setMovil] = createSignal(false);
  const cur = () => url() || first();
  // Oculto no carga nada: conserva la página ya abierta en esta visita y lo nuevo espera a que se muestre.
  const visible = () => a.tool() === 'browser' && !a.home() && !a.focus();
  const pagina = createMemo(() => {
    if (visible()) abierta = { visita: visita(), url: cur() };
    return abierta.visita === visita() ? abierta.url : '';
  });
  const [tab, setTab] = createSignal<'svc' | 'qa' | 'console' | 'dom'>('svc');
  const [ancho, setAncho] = createSignal(0);
  let vista!: HTMLDivElement;
  const medir = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => setAncho(vista.clientWidth));
  onCleanup(() => medir?.disconnect());
  const qa = createQa(a, cur);
  // Empezar una prueba lleva a sus pasos aunque se hubiera pasado a otra pestaña, pero leer consola o elementos no saca de ellas.
  const runId = createMemo(() => qa.run()?.runId);
  createEffect(on(runId, id => { if (id) setTab('qa'); }, { defer: true }));
  const PES = [['svc', 'Servicios'], ['qa', 'QA'], ['console', 'Consola'], ['dom', 'Elementos']] as const;
  const mover = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (PES.findIndex(x => x[0] === tab()) + d + PES.length) % PES.length;
    setTab(PES[i][0]);
    ((e.currentTarget as HTMLElement).children[i] as HTMLElement).focus();
  };
  return (
    <div class="tool ht browser">
      <header class="ht-fr">
        <form class="ht-url urlbar" onSubmit={e => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('u') as HTMLInputElement).value.trim(); setUrl(v && !/^https?:/.test(v) ? 'http://' + v : v); }}>
          <Show when={origen()} fallback={<Icon name="browse" size={14} />}>{o => <span class="acc" data-preview={o().serviceId} role="img" aria-label={deQuickRun(o())} data-n={deQuickRun(o())}><Icon name="play" size={14} /></span>}</Show>
          <input name="u" id="browser-url" value={cur()} placeholder="Dirección" aria-label="Dirección" spellcheck={false} autocomplete="off" autocapitalize="off" />
        </form>
        <button class="ib" classList={{ on: !movil() }} aria-pressed={!movil()} data-n="Escritorio" aria-label="Escritorio" onClick={() => setMovil(false)}><Icon name="monitor" size={16} /></button>
        <button class="ib" classList={{ on: movil() }} aria-pressed={movil()} data-n="Móvil" aria-label="Móvil" onClick={() => setMovil(true)}><Icon name="movil" size={16} /></button>
      </header>
      <div class="ht-bx"><div class="ht-by" classList={{ enmov: movil() }}>
        <div class="ht-vw" ref={el => { vista = el; medir?.observe(el); }}>
          <Show when={pagina()} fallback={<div class="ht-vacio"><p>Arranca un servicio o escribe una dirección</p></div>}>
            <iframe class="browser-frame" src={pagina()} title="Vista del navegador" sandbox="allow-scripts allow-same-origin allow-forms"
              style={movil() ? { width: MOVIL.w + 'px', height: MOVIL.h + 'px', transform: `scale(${(ancho() || MOVIL.w) / MOVIL.w})` } : undefined} />
          </Show>
          <Show when={!movil()}><QaGlove qa={qa} scale={() => (ancho() || QA_VIEWPORT.w) / QA_VIEWPORT.w} /></Show>
        </div>
        <section class="ht-dv">
          <div class="ht-pes" role="tablist" aria-label="Herramientas de la página" onKeyDown={mover}><For each={PES}>{([id, l]) => <button role="tab" aria-selected={tab() === id} tabindex={tab() === id ? 0 : -1} classList={{ on: tab() === id }} onClick={() => setTab(id)}>{l}<Show when={id === 'console' && qa.logs().some(grave)}><i class="ht-pu w" role="img" aria-label="con errores" /></Show></button>}</For></div>
          <div class="ht-hoja" role="tabpanel">
            <Show when={tab() === 'svc'}>
              <div class="ht-lista"><For each={svc()} fallback={<p class="ht-nada">Sin servicios</p>}>{s => (
                <button class="ht-f" classList={{ on: !!s.port && pagina() === `http://127.0.0.1:${s.port}/` }} disabled={!s.port} data-n={`${ESTADO[s.state]?.[1] ?? 'Parado'}${s.port ? ' · puerto ' + s.port : ' · sin puerto'}`} onClick={() => setUrl(`http://127.0.0.1:${s.port}/`)}><Estado state={ESTADO[s.state]?.[0] ?? ''} /><span class="n">{s.name}</span><span class="d mono">{s.port ?? ''}</span></button>
              )}</For></div>
            </Show>
            <Show when={tab() === 'qa'}><QaPanel qa={qa} /></Show>
            <Show when={tab() === 'console'}><QaConsole qa={qa} /></Show>
            <Show when={tab() === 'dom'}><QaDom qa={qa} /></Show>
          </div>
        </section>
      </div></div>
    </div>
  );
}
