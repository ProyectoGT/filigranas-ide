// Contenedores: la lista arriba y, debajo, el elegido con su memoria, sus registros y una línea para darle órdenes.
import { For, Show, createComputed, createMemo, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import type { App } from '../store';
import { hora, mezclar, registro, type FilaContenedor, type LecturaContenedores, type LineaRegistro } from '../data/contenedores';
import { Icon } from '../ui/Icon';
import { Mas, menuAbiertoPor, menuDe, type Accion } from '../ui/Menu';
import { Estado } from '../ui/Estado';

const CADA_MS = 5_000;
const ESTADO: Record<string, string> = { running: 'running', error: 'error' };
/** Uno en marcha que no responde a su comprobación también está vivo: se puede parar y mirar por dentro. */
const enMarcha = (c: FilaContenedor) => c.state === 'running' || /^en marcha/.test(c.uptime);
const texto = (e: unknown) => (e instanceof Error ? e.message : String(e));

function chispa(v: number[]): string {
  const max = Math.max(...v, 1);
  const y = (x: number) => 22 - (x / max) * 20;
  if (v.length === 1) return `0,${y(v[0])} 100,${y(v[0])}`;
  return v.map((x, i) => `${(i / (v.length - 1)) * 100},${y(x)}`).join(' ');
}

export function Contenedores(p: { app: App }) {
  const a = p.app;
  const sync = () => (a.real ? a.w.sync : undefined);
  const visible = () => a.tool() === 'contenedores' && !a.home() && !a.focus();
  let viva = true;
  onCleanup(() => { viva = false; });

  // ── Lectura: la del mundo y, mientras se mira, una ligera cada pocos segundos ──
  const [lectura, setLectura] = createSignal<LecturaContenedores | null>(null);
  const vigente = () => (lectura()?.project === a.projectId() ? lectura() : null);
  let turno = 0;
  const leer = async () => {
    if (!a.real || !a.api.containersLive) return;
    const mio = ++turno;
    try {
      const l = await a.api.containersLive();
      if (viva && mio === turno && l) setLectura(l);
    } catch (e) {
      if (viva && mio === turno) setLectura({ project: a.projectId(), error: { status: 'error', message: texto(e) }, filas: [], sueltos: [] });
    }
  };
  createEffect(on(() => [visible(), a.projectId()] as const, ([v]) => {
    if (!v) return;
    let parado = false, t: ReturnType<typeof setTimeout> | undefined;
    // Encadenado, no con intervalo: `docker stats` tarda y no debe solaparse.
    const vuelta = async () => { await leer(); await leerRegistros(); if (!parado && viva) t = setTimeout(vuelta, CADA_MS); };
    void vuelta();
    onCleanup(() => { parado = true; clearTimeout(t); });
  }));

  // Se reconcilia por id: al refrescar no se pierden ni el foco ni la fila señalada.
  const [vista, setVista] = createStore<{ filas: FilaContenedor[]; lineas: LineaRegistro[] }>({ filas: [], lineas: [] });
  createComputed(() => {
    const v = vigente();
    const l = v && !v.error ? v.filas : a.w.containers.filter(c => c.projectId === a.projectId());
    setVista('filas', reconcile(l.map(c => ({ ...c, cpu: [...c.cpu], ports: [...c.ports] })), { key: 'id' }));
  });
  const lista = () => vista.filas;
  const cur = () => lista().find(c => c.id === a.modes.container) ?? lista()[0];
  const listo = () => { const s = sync(); const v = vigente(); return !s || (v ? !v.error : s.project === a.projectId() && s.docker === 'ok'); };
  const cuantos = (e: string) => lista().filter(c => c.state === e).length;
  /** `null` si se puede leer Docker. */
  const caido = () => {
    const v = vigente();
    if (v) return v.error;
    const s = sync();
    if (!s || s.project !== a.projectId()) return null;
    if (s.docker === 'error') return { status: 'error', message: '' };
    return s.dockerStatus && s.dockerStatus !== 'ok' ? { status: s.dockerStatus, message: s.dockerMessage ?? '' } : null;
  };
  const cargando = () => !vigente() && sync()?.docker === 'cargando';

  // ── Acciones ──
  const [ocupado, setOcupado] = createSignal(false);
  const [confirma, setConfirma] = createSignal(false);
  createEffect(on(() => [a.projectId(), cur()?.id], () => setConfirma(false)));
  const hacer = async (que: () => Promise<unknown> | undefined, fallo: string, hecho?: Parameters<App['toast']>[0]) => {
    if (ocupado()) return;
    setOcupado(true);
    try {
      await que();
      await leer();
      if (viva && hecho) a.toast(hecho);
    } catch (e) {
      if (viva) a.toast({ tone: 'bad', title: fallo, detail: texto(e) });
    } finally { if (viva) setOcupado(false); }
  };
  const orden = (accion: 'start' | 'stop' | 'restart', hecho: string) => {
    const c = cur(); if (!c || !listo()) return;
    void hacer(() => a.api.containerAction?.(c.id, accion), 'No se pudo actuar sobre ' + c.name, { tone: 'ok', title: `${c.name} ${hecho}` });
  };
  const detener = () => { if (!confirma()) return setConfirma(true); setConfirma(false); orden('stop', 'detenido'); };
  const enlazar = (id: string, name: string, si: boolean): void => {
    void hacer(() => a.api.containerLink?.(id, name, si), si ? 'No se pudo asociar' : 'No se pudo quitar',
      si ? { tone: 'ok', title: `${name} asociado` } : { tone: 'info', title: `${name} ya no está en el proyecto`, action: { label: 'Deshacer', run: () => enlazar(id, name, true) } });
  };
  const anadir = (): Accion[] => [
    ...(vigente()?.sueltos ?? []).slice(0, 12).map(s => ({ icono: 'enlaza', nombre: 'Asociar ' + s.name, datos: { asociar: s.id }, hacer: () => enlazar(s.id, s.name, true) })),
    { icono: 'caja', nombre: 'Crear sandbox', datos: { sandbox: 'crear' }, hacer: () => {
      a.toast({ tone: 'info', title: 'Preparando el sandbox' });
      void hacer(() => a.api.createSandbox?.(), 'No se pudo crear el sandbox', { tone: 'ok', title: 'Sandbox creado' });
    } },
  ];
  const mas = (c: FilaContenedor): Accion[] => [
    { icono: 'copy', nombre: 'Copiar nombre', hacer: () => void navigator.clipboard?.writeText(c.name).then(() => a.toast({ tone: 'ok', title: 'Nombre copiado' }), () => a.toast({ tone: 'bad', title: 'No se pudo copiar' })) },
    ...(c.linked ? [{ icono: 'close', nombre: 'Quitar del proyecto', datos: { quitar: c.id }, hacer: () => enlazar(c.id, c.name, false) }] : []),
    ...(c.sandbox && c.state !== 'running' ? [{ icono: 'close', nombre: 'Borrar sandbox', hacer: () => void hacer(() => a.api.containerAction?.(c.id, 'remove'), 'No se pudo borrar ' + c.name, { tone: 'ok', title: c.name + ' borrado' }) }] : []),
  ];

  // ── Registros y comandos, en un solo hilo por contenedor ──
  const [registros, setRegistros] = createSignal<{ id: string; lineas: LineaRegistro[] } | null>(null);
  const [comandos, setComandos] = createSignal<Record<string, LineaRegistro[]>>({});
  const [cmd, setCmd] = createSignal('');
  const [ejecutando, setEjecutando] = createSignal<string | null>(null);
  const leerRegistros = async () => {
    const c = cur();
    if (!a.real || !a.api.containerLogs || !c || c.sandbox || !listo() || !visible()) return;
    try { const t = await a.api.containerLogs(c.id); if (viva && cur()?.id === c.id) setRegistros({ id: c.id, lineas: registro(t) }); }
    catch (e) { if (viva && cur()?.id === c.id) setRegistros({ id: c.id, lineas: [{ at: 0, texto: 'No se pudieron leer los registros. ' + texto(e), tono: 'bad' }] }); }
  };
  createEffect(on(() => cur()?.id, () => { setCmd(''); void leerRegistros(); }, { defer: true }));
  const hilo = createMemo(() => { const c = cur(); return c ? mezclar(registros()?.id === c.id ? registros()!.lineas : [], comandos()[c.id] ?? []) : []; });
  createComputed(() => setVista('lineas', reconcile(hilo().map(l => ({ ...l })), { key: null })));
  const lineas = () => vista.lineas;
  const apuntar = (id: string, l: LineaRegistro) => setComandos(m => ({ ...m, [id]: [...(m[id] ?? []), l].slice(-200) }));
  const ejecutar = async () => {
    const c = cur(), orden = cmd().trim();
    if (!c || !orden || ejecutando() || !a.api.containerExec) return;
    setCmd(''); setEjecutando(c.id);
    apuntar(c.id, { at: Date.now(), texto: '$ ' + orden, tono: 'cmd' });
    try {
      const r = await a.api.containerExec(c.id, orden);
      if (!viva) return;
      const at = Date.now();
      if (r.output.trim()) apuntar(c.id, { at, texto: r.output.replace(/\n$/, '') });
      apuntar(c.id, { at, texto: r.code === null ? 'Se interrumpió' : `Terminó con el código ${r.code}`, ...(r.code === 0 ? {} : { tono: 'bad' }) });
    } catch (e) { if (viva) apuntar(c.id, { at: Date.now(), texto: texto(e), tono: 'bad' }); }
    finally { if (viva) setEjecutando(null); }
  };
  // Se queda abajo salvo que se haya subido a leer.
  let caja: HTMLPreElement | undefined;
  let abajo = true;
  createEffect(on(() => cur()?.id, () => { abajo = true; }));
  createEffect(on(hilo, () => queueMicrotask(() => { if (caja && abajo) caja.scrollTop = caja.scrollHeight; })));

  let mb!: HTMLButtonElement;
  return (
    <div class="tool ht conts">
      <Show when={!caido()} fallback={
        <div class="ht-vacio" role="alert"><p class="bad">{caido()!.status === 'stopped' ? 'Docker no está en marcha' : caido()!.status === 'absent' ? 'Docker no está instalado' : caido()!.status === 'denied' ? 'Sin permiso para usar Docker' : 'No se pudo leer Docker'}</p>
          <button class="ht-bt" data-n={caido()!.message || 'Volver a leer Docker'} onClick={() => void leer()}><Icon name="retry" size={15} />Reintentar</button></div>}>
        <header class="ht-fr">
          <span class="ht-su" data-n="En marcha"><Estado state="running" />{cuantos('running')}</span>
          <Show when={cuantos('error')}><span class="ht-su" data-n="Con error"><Estado state="error" />{cuantos('error')}</span></Show>
          <span class="grow" />
          <button ref={mb} type="button" class="ib" classList={{ on: menuAbiertoPor(mb) }} data-anadir data-n="Añadir contenedor" aria-label="Añadir contenedor" aria-haspopup="menu" aria-expanded={menuAbiertoPor(mb)} disabled={ocupado() || !listo()} onClick={() => menuDe(mb, anadir())}><Icon name="plus" size={16} /></button>
        </header>
        <Show when={cur()} fallback={<div class="ht-vacio"><p>{cargando() ? 'Leyendo Docker…' : 'Sin contenedores'}</p></div>}>{c => <>
          <nav class="ht-lista" aria-label="Contenedores del proyecto">
            <For each={lista()}>{x => (
              <button class="ht-f" classList={{ on: x.id === cur()?.id }} aria-current={x.id === cur()?.id} data-cont={x.id} data-n={`${x.image} · ${x.uptime}`} onClick={() => a.setModes('container', x.id)}>
                <Estado state={ESTADO[x.state] ?? ''} /><span class="n">{x.name}</span>
                <Show when={x.cpu.length} fallback={<span class="spark" />}><svg viewBox="0 0 100 24" preserveAspectRatio="none" class="spark" aria-hidden="true"><polyline points={chispa(x.cpu)} /></svg></Show>
                <span class="d cpu">{x.state !== 'stopped' && x.cpu.length ? Math.round(x.cpu.at(-1)!) + ' %' : ''}</span>
              </button>
            )}</For>
          </nav>
          <section class="ht-det" aria-label={c().name}>
            <header class="ht-ah cont-head"><span class="n">{c().name}</span><span class="grow" />
              <Show when={enMarcha(c())} fallback={<Show when={!c().sandbox}><button class="ib" data-n="Arrancar" aria-label="Arrancar" disabled={!listo() || ocupado()} onClick={() => orden('start', 'arrancado')}><Icon name="play" size={15} /></button></Show>}>
                <Show when={!c().sandbox}><button class="ib" data-n="Reiniciar" aria-label="Reiniciar" disabled={!listo() || ocupado()} onClick={() => orden('restart', 'reiniciado')}><Icon name="retry" size={15} /></button></Show>
                <button class="ib" classList={{ pel: confirma() }} data-n={confirma() ? 'Pulsa otra vez para detener' : 'Detener'} aria-label={confirma() ? 'Confirmar: detener' : 'Detener'} disabled={!listo() || ocupado()}
                  onBlur={() => setConfirma(false)} onKeyDown={e => { if (e.key === 'Escape' && confirma()) { e.stopPropagation(); setConfirma(false); } }} onClick={detener}><Icon name="stop" size={15} /></button>
              </Show>
              <Mas clave="contenedor" acciones={() => mas(c())} />
            </header>
            <div class="ht-med"><span class="mono">{c().image}</span><For each={c().ports}>{x => <span class="mono">{x.replace('→', ' → ').replace('/tcp', '')}</span>}</For>
              <Show when={c().mem}><span class="ht-mm" data-n="Memoria">{c().mem} de {c().memMax} MB<span class="ht-bar"><i classList={{ bad: c().mem / (c().memMax || 1) > .92 }} style={{ width: Math.min(100, (c().mem / (c().memMax || 1)) * 100) + '%' }} /></span></span></Show></div>
            <Show when={c().fault}><p class="ht-er">{c().fault}</p></Show>
            <pre class="ht-lo" ref={caja} tabindex="0" aria-label="Registros" onScroll={e => { const x = e.currentTarget; abajo = x.scrollHeight - x.scrollTop - x.clientHeight < 24; }}>
              <For each={lineas()} fallback={<span class="t3">{c().sandbox ? '' : 'Sin registros'}</span>}>{l => <span class={'l ' + (l.tono ?? '')}><Show when={l.at && !l.tono}><i>{hora(l.at)}</i></Show>{l.texto}{'\n'}</span>}</For>
              <Show when={ejecutando() === c().id}><span class="l t3">…</span></Show>
            </pre>
            <Show when={a.api.containerExec && enMarcha(c())}>
              <form class="ht-cmd" onSubmit={e => { e.preventDefault(); void ejecutar(); }}>
                <span class="mono t3">$</span><input class="mono" value={cmd()} onInput={e => setCmd(e.currentTarget.value)} aria-label="Comando en el contenedor" placeholder="Comando" autocomplete="off" autocapitalize="off" spellcheck={false} />
                <button class="ib" type="submit" data-n="Ejecutar" data-k="↵" aria-label="Ejecutar" disabled={!cmd().trim() || !!ejecutando()}><Icon name="send" size={16} /></button>
              </form>
            </Show>
          </section>
        </>}</Show>
      </Show>
    </div>
  );
}
