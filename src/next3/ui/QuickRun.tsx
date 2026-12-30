// Quick Run en la cabecera: arranca los servicios locales configurados del proyecto activo
// sobre el runtime existente (localServices) y controla en lote solo los que inició él mismo.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, untrack } from 'solid-js';
import { createStore } from 'solid-js/store';
import { localServices, type LocalService, type ServiceAction, type ServiceSuggestion } from '../../ipc';
import { appActions, appState } from '../../app/store';
import { foreignDialogOwnsKeys } from '../../shortcutScope';
import { Icon } from './Icon';
import { ETIQUETA, RUN_CAMBIADO, confirmar, esPropio, estadoServicio, nombreProyecto, paraIniciar, propiedad, propiosEnMarcha, puerto, puertoEfectivo, resumen, soltar, textoPuerto, errorParaChat, sesionDestino, type QrCarga, type QrFallo } from './quickRunCiclo';
import { pedirPreview } from './previewIntent';
import type { App } from '../store';
import './QuickRun.css';

const VERBO: Record<ServiceAction, string> = { start: 'iniciar', stop: 'detener', restart: 'reiniciar', remove: 'eliminar' };
const mensaje = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : 'Error desconocido');

// Propiedad (serviceId → run confirmado) y operaciones en vuelo por proyecto: sobreviven a cambiar
// de proyecto y volver, porque describen ejecuciones reales, no la visita.
const [propios, setPropios] = createStore<Record<string, Record<string, string>>>({});
const [enVuelo, setEnVuelo] = createStore<Record<string, string | null>>({});

/** Sin `app` no hay a qué Browser enviar la preview: solo se ofrece copiar la URL. */
export function QuickRun(p: { app?: Pick<App, 'openTool' | 'session' | 'tool' | 'home'> & Partial<Pick<App, 'toast'>> } = {}) {
  const proyecto = () => appState.activeProject;
  const [abierto, setAbierto] = createSignal(false);
  const [carga, setCarga] = createSignal<QrCarga>('cargando');
  const [servicios, setServicios] = createSignal<LocalService[]>([]);
  const [fallos, setFallos] = createSignal<QrFallo[]>([]);
  const [registro, setRegistro] = createSignal<{ id: string; texto: string | null } | null>(null);
  const [aviso, setAviso] = createSignal('');
  const [form, setForm] = createStore({ nombre: '', comando: '', puerto: '', error: '' });
  const [sugerencias, setSugerencias] = createSignal<ServiceSuggestion[]>([]);

  // Cada visita a un proyecto tiene su generación; una respuesta de otra visita o tras desmontar no toca estos controles.
  let vivo = true;
  let generacion = 0;
  let lectura = 0;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  let abriendoBrowser = false;
  let browserTimer: ReturnType<typeof setTimeout> | undefined;
  let runBtn: HTMLButtonElement | undefined;
  let popEl: HTMLElement | undefined;
  const visita = () => ({ project: proyecto(), gen: generacion });
  const vigente = (v: { project: string | null; gen: number }) => vivo && v.gen === generacion && v.project === proyecto();
  onCleanup(() => { vivo = false; abriendoBrowser = false; generacion++; clearTimeout(recheck); clearTimeout(browserTimer); });

  async function cargar(logsFor: string | null = registro()?.id ?? null) {
    const v = visita();
    if (!vivo || !v.project) return;
    const n = ++lectura;
    if (!servicios().length) setCarga('cargando');
    try {
      const lista = await localServices.list(v.project, logsFor);
      if (!vigente(v) || n !== lectura) return;
      setServicios(lista);
      setCarga('ok');
      if (!lista.length) void detectar(v);
      const r = registro();
      if (r && logsFor === r.id) setRegistro({ id: r.id, texto: lista.find(s => s.id === r.id)?.logs ?? null });
    } catch {
      if (vigente(v) && n === lectura) setCarga('error');
    }
  }

  // RF-15: propuestas deterministas leídas de los archivos del proyecto; no guardan ni ejecutan nada.
  async function detectar(v: { project: string | null; gen: number }) {
    if (!v.project) return;
    try {
      const lista = await localServices.detect(v.project);
      if (vigente(v)) setSugerencias(Array.isArray(lista) ? lista : []);
    } catch { if (vigente(v)) setSugerencias([]); }
  }
  const usarSugerencia = (x: ServiceSuggestion) => setForm({ nombre: x.name, comando: x.command, puerto: x.port ? String(x.port) : '', error: '' });

  // RF-15: lleva el final del registro al borrador de la sesión activa del mismo proyecto. El usuario decide enviarlo.
  async function enviarAlChat(s: LocalService) {
    const v = visita();
    if (!v.project || !p.app) return;
    const sid = p.app.session()?.id ?? null;
    const destino = sesionDestino(sid, sid ? appState.sessions[sid]?.project : undefined, v.project);
    if (!destino) { setAviso('Abre una conversación de este proyecto para enviarle el error.'); setAbierto(true); return; }
    let logs: string | null = null;
    try { logs = (await localServices.list(v.project, s.id)).find(x => x.id === s.id)?.logs ?? null; } catch { /* se envía sin registro */ }
    if (!vigente(v)) return;
    const previo = appState.drafts[destino] ?? '';
    appActions.setDraft(destino, (previo.trim() ? previo.trimEnd() + '\n\n' : '') + errorParaChat(s, logs));
    setAviso(`Error de ${s.name} añadido al borrador de la conversación. Revísalo y envíalo cuando quieras.`);
  }

  createEffect(on(proyecto, () => {
    generacion++;
    abriendoBrowser = false;
    clearTimeout(recheck);
    clearTimeout(browserTimer);
    reiniciarVisita();
    void cargar(null);
  }));
  createEffect(() => {
    if (p.app && p.app.tool() === 'browser' && !p.app.home()) {
      abriendoBrowser = false;
      clearTimeout(browserTimer);
    }
  });
  createEffect(() => {
    if (!abierto()) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (!popEl?.isConnected) return;
      const target = e.target as Element | null;
      if (target?.closest?.('.monaco-editor, .xterm')) return;
      // El compositor del chat vive fuera de Quick Run, pero Escape sin sugerencias ni edición de cola
      // debe cerrar este detalle antes que la herramienta abierta detrás.
      const composer = target?.closest?.('.composer .flowtext')?.closest?.('.composer') ?? null;
      if (composer?.querySelector?.('.suggest')) return;
      if (foreignDialogOwnsKeys(composer ?? target, popEl)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setAbierto(false);
      if (runBtn?.isConnected) runBtn.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    onCleanup(() => document.removeEventListener('keydown', onKeyDown));
  });
  function reiniciarVisita() {
    setAbierto(false); setServicios([]); setSugerencias([]); setFallos([]); setRegistro(null); setAviso(''); setCarga('cargando');
    setForm({ nombre: '', comando: '', puerto: '', error: '' });
  }

  const ocupado = () => { const p = proyecto(); return !!p && !!enVuelo[p]; };
  const mios = () => propios[proyecto() ?? ''] ?? {};
  const r = createMemo(() => resumen({ carga: carga(), servicios: servicios(), propios: mios(), fallos: fallos().length, ocupado: ocupado() }));

  async function ejecutar(ids: string[], action: ServiceAction) {
    const v = visita();
    const project = v.project;
    if (!project || enVuelo[project] || !ids.length) return;
    const nombres = new Map(servicios().map(s => [s.id, s.name]));
    const nombre = (id: string) => nombres.get(id) ?? id;
    // Parar y reiniciar (también desde Reintentar) exigen la ejecución propia leída y la envían
    // como expectedRun: el runtime la comprueba bajo bloqueo y rechaza si ya es otra.
    const controla = action === 'stop' || action === 'restart';
    const ajenas: string[] = [];
    const objetivos = ids.flatMap(id => {
      if (!controla) return [{ id, run: null as string | null }];
      const s = servicios().find(x => x.id === id);
      if (s && s.state === 'running' && esPropio(s, mios())) return [{ id, run: s.run }];
      ajenas.push(id);
      return [];
    });
    if (ajenas.length) {
      setPropios(project, l => ajenas.reduce(soltar, l ?? {}));
      setFallos(l => l.filter(f => !ajenas.includes(f.id)));
    }
    const avisos = ajenas.map(id => `${nombre(id)} ya no es una ejecución iniciada por Quick Run; no se toca.`);
    setAviso(avisos.join(' '));
    if (!objetivos.length) { setAbierto(true); return; }
    setEnVuelo(project, action);
    let res: PromiseSettledResult<Awaited<ReturnType<typeof localServices.action>>>[];
    let lista: LocalService[] | null = null;
    try {
      res = await Promise.allSettled(objetivos.map(o => localServices.action(project, o.id, action, o.run)));
      // La propiedad es de la ejecución real: se registra aunque el usuario ya esté en otra visita.
      res.forEach((x, i) => {
        const id = objetivos[i].id;
        if (x.status === 'fulfilled') setPropios(project, l => propiedad(l ?? {}, id, x.value));
        else if (mensaje(x.reason) === RUN_CAMBIADO) setPropios(project, l => soltar(l ?? {}, id));
      });
      [lista] = await Promise.all([
        localServices.list(project, null).catch(() => null),
        appActions.refreshLocalServices(project).catch(() => false),
      ]);
    } finally {
      setEnVuelo(project, null);
    }
    if (!vigente(v)) { if (vivo && project === proyecto()) void cargar(); return; }
    lectura++;
    const nuevos: QrFallo[] = [];
    res.forEach((x, i) => {
      const id = objetivos[i].id;
      const base = { id, nombre: nombre(id), action };
      if (x.status === 'rejected') {
        if (mensaje(x.reason) === RUN_CAMBIADO) avisos.push(`Otra vista cambió la ejecución de ${nombre(id)}; Quick Run ya no la controla.`);
        else nuevos.push({ ...base, mensaje: mensaje(x.reason) });
        return;
      }
      if (x.value.outcome === 'already_running') { avisos.push(`${nombre(id)} ya estaba en marcha por otra vía; no se toma como propio.`); return; }
      if (!lista) return;
      const s = lista.find(y => y.id === id);
      const c = confirmar(action, s);
      if (c === 'fallo') nuevos.push({ ...base, mensaje: s ? estadoServicio(s) : 'Sin estado' });
      else if (c === 'desconocido') nuevos.push({ ...base, mensaje: 'El estado leído no confirma el efecto' });
    });
    setFallos(l => [...l.filter(f => !ids.includes(f.id)), ...nuevos]);
    setAviso(avisos.join(' '));
    if (lista) { setServicios(lista); setCarga('ok'); } else setCarga('error');
    if (nuevos.length || avisos.length) setAbierto(true);
    else if (action === 'start' && lista) {
      const s = lista.find(x => ids.includes(x.id) && puertoEfectivo(x)) ?? lista.find(x => ids.includes(x.id));
      if (s) p.app?.toast?.({ tone: 'ok', title: `${s.name} en marcha`, detail: url(s).replace(/^http:\/\/|\/$/g, '') || undefined, action: url(s) ? { label: 'Abrir', run: () => abrirPreview(s) } : undefined });
    } else if (action === 'stop') p.app?.toast?.({ tone: 'info', title: 'Proyecto detenido' });
    // Una sola relectura para ver un arranque que muere al instante; sin sondeo continuo.
    if (action !== 'stop' && action !== 'remove') { clearTimeout(recheck); recheck = setTimeout(() => { if (vigente(v)) void cargar(); }, 900); }
  }

  const iniciar = () => {
    const ids = paraIniciar(servicios());
    if (!ids.length) { setAviso('Todo lo configurado ya estaba en marcha fuera de Quick Run; no se toca.'); setAbierto(true); return; }
    void ejecutar(ids, 'start');
  };
  const detener = () => void ejecutar(propiosEnMarcha(servicios(), mios()), 'stop');
  const reiniciar = () => void ejecutar(propiosEnMarcha(servicios(), mios()), 'restart');

  function principal() {
    const e = r().estado;
    if (e === 'parado') iniciar();
    else if (e === 'enMarcha') detener();
    else if (e !== 'ocupado') setAbierto(!abierto());
  }

  async function verRegistro(id: string) {
    if (registro()?.id === id) { setRegistro(null); return; }
    setRegistro({ id, texto: null });
    await cargar(id);
  }

  async function guardar(e: Event) {
    e.preventDefault();
    const v = visita();
    const project = v.project;
    if (!project || enVuelo[project]) return;
    const port = puerto(form.puerto);
    if (!form.nombre.trim() || !form.comando.trim()) { setForm('error', 'Escribe el nombre y el comando que ya usas para arrancarlo.'); return; }
    if (port === undefined) { setForm('error', 'El puerto debe ser un número entre 1 y 65535, o quedar vacío.'); return; }
    setEnVuelo(project, 'save');
    let guardado = false;
    const nombre = form.nombre.trim();
    try {
      // Guardar solo configura: no arranca nada.
      await localServices.save(project, { id: null, name: form.nombre.trim(), command: form.comando.trim(), port });
      guardado = true;
      await appActions.refreshLocalServices(project).catch(() => false);
    } catch (err) {
      if (vigente(v)) setForm('error', mensaje(err));
    } finally {
      setEnVuelo(project, null);
    }
    if (!guardado) return;
    if (!vigente(v)) { if (vivo && project === proyecto()) void cargar(); return; }
    setForm({ nombre: '', comando: '', puerto: '', error: '' });
    await cargar();
    // El botón dice «Guardar y arrancar», con el comando a la vista: desde aquí ya basta un clic.
    const nuevo = servicios().find(s => s.name === nombre && s.state !== 'running');
    if (vigente(v) && nuevo) { setAbierto(false); void ejecutar([nuevo.id], 'start'); }
  }

  // Un solo botón: arranca o detiene. El detalle aparece solo si falta configurar o algo falla,
  // y también con clic derecho o desde la paleta («Servicios del proyecto»).
  const detalle = () => { const x = !abierto(); setAbierto(x); if (x) void cargar(); };
  document.addEventListener('filigranas:servicios', detalle);
  onCleanup(() => document.removeEventListener('filigranas:servicios', detalle));
  // Primera vez: el comando detectado llega escrito, a falta de confirmarlo.
  // Solo una vez por visita, para que vaciar el campo no lo vuelva a rellenar.
  let propuesto = -1;
  createEffect(() => {
    const x = sugerencias()[0];
    if (!abierto() || !x || propuesto === generacion) return;
    propuesto = generacion;
    if (!untrack(() => form.nombre || form.comando || form.puerto)) usarSugerencia(x);
  });

  const titulo = () => {
    const x = r();
    if (x.estado === 'parado') return 'Arrancar el proyecto';
    if (x.estado === 'enMarcha') return x.enMarcha === 1 ? 'Detener el proyecto' : `Detener los ${x.enMarcha} servicios del proyecto`;
    if (x.estado === 'vacio') return 'Arrancar el proyecto: falta indicar el comando';
    return 'Arrancar el proyecto · ' + ETIQUETA[x.estado];
  };
  const marca = () => ({ ocupado: '…', cargando: '…', desconocido: '?', parcial: '!', fallo: '!', enMarcha: '', vacio: '', parado: '' }[r().estado]);
  const url = (s: LocalService) => { const port = puertoEfectivo(s); return port ? `http://127.0.0.1:${port}/` : ''; };
  const copiar = (t: string) => { void navigator.clipboard?.writeText(t).catch(() => {}); };
  // Abre la URL elegida en el Browser del mismo proyecto y visita. No comprueba el puerto ni lo da por listo.
  function abrirPreview(s: LocalService) {
    const project = proyecto();
    if (!project || !p.app) return;
    const r = pedirPreview({ project, session: p.app.session()?.id ?? null, serviceId: s.id, serviceName: s.name, url: url(s) });
    if (typeof r === 'string') { setAviso(r); return; }
    setAviso('');
    // openTool alterna; si el Browser ya está abierto o se está abriendo (transición de vista asíncrona), no se alterna.
    if (p.app.tool() !== 'browser' || p.app.home()) {
      if (!abriendoBrowser) {
        abriendoBrowser = true;
        clearTimeout(browserTimer);
        browserTimer = setTimeout(() => { abriendoBrowser = false; }, 500);
        p.app.openTool('browser');
      }
    }
  }

  return (
    <Show when={proyecto()}>
      <div class="qr" data-estado={r().estado}>
        <button ref={runBtn} class="ghost sm qr-run" aria-expanded={abierto()} onContextMenu={e => { e.preventDefault(); detalle(); }} classList={{ live: r().estado === 'enMarcha' }} disabled={ocupado()} title={titulo()} aria-label={titulo()} onClick={principal}>
          <svg class="ico" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={r().estado === 'enMarcha' ? 'M4.5 4.5h7v7h-7z' : 'M5 3.2v9.6l7.6-4.8z'} /></svg>
          <Show when={marca()}><b class="qr-badge" aria-hidden="true">{marca()}</b></Show>
        </button>
        <Show when={abierto()}>
          <section ref={popEl} class="qr-pop glass" role="dialog" aria-label="Quick Run">
            <header class="qr-head">
              <div><b>Arrancar proyecto</b><span>{nombreProyecto(proyecto()!)} · <em class="qr-state">{ETIQUETA[r().estado]}</em>{r().ajenos ? ` · ${r().ajenos} ya activo${r().ajenos === 1 ? '' : 's'} fuera de Quick Run` : ''}</span></div>
              <button class="ghost sm" title="Actualizar estado" aria-label="Actualizar estado" disabled={ocupado()} onClick={() => void cargar()}><Icon name="undo" size={13} /></button>
              <button class="ghost sm" title="Cerrar detalle (no detiene servicios)" aria-label="Cerrar detalle" onClick={() => setAbierto(false)}><Icon name="close" size={13} /></button>
            </header>
            <Show when={aviso()}><p class="qr-note" role="status">{aviso()}</p></Show>
            <Show when={carga() === 'error'}><p class="qr-note bad" role="alert">No se pudo leer el estado de los servicios. <button class="btn quiet" onClick={() => void cargar()}>Reintentar</button></p></Show>
            <Show when={carga() === 'ok' && servicios().length}>
              <div class="qr-batch">
                <button class="btn quiet" disabled={ocupado() || !paraIniciar(servicios()).length} onClick={iniciar}><Icon name="run" size={13} />Iniciar</button>
                <button class="btn quiet" disabled={ocupado() || !propiosEnMarcha(servicios(), mios()).length} onClick={detener}><Icon name="stop" size={13} />Detener iniciados</button>
                <button class="btn quiet" disabled={ocupado() || !propiosEnMarcha(servicios(), mios()).length} onClick={reiniciar}><Icon name="undo" size={13} />Reiniciar iniciados</button>
              </div>
            </Show>
            <For each={fallos()}>{f => (
              <p class="qr-note bad" role="alert" data-fallo={f.id}>No se pudo {VERBO[f.action]} <b>{f.nombre}</b>: {f.mensaje}
                <button class="btn quiet" disabled={ocupado()} onClick={() => void ejecutar([f.id], f.action)}>Reintentar</button></p>
            )}</For>
            <ul class="qr-list">
              <For each={servicios()}>{s => {
                const mio = () => esPropio(s, mios());
                return (
                  <li data-servicio={s.id} data-estado={s.state}>
                    <div class="qr-row">
                      <span class={'qr-dot ' + s.state} aria-hidden="true" />
                      <b>{s.name}</b>
                      <span class="qr-sstate">{estadoServicio(s)}{s.state === 'running' ? (mio() ? ' · iniciado aquí' : ' · ya activo') : ''}</span>
                      <span class="grow" />
                      <Show when={s.state !== 'running'}><button class="btn quiet" disabled={ocupado()} onClick={() => void ejecutar([s.id], 'start')}>Iniciar</button></Show>
                      <Show when={s.state === 'running' && mio()}>
                        <button class="btn quiet" disabled={ocupado()} onClick={() => void ejecutar([s.id], 'restart')}>Reiniciar</button>
                        <button class="btn quiet" disabled={ocupado()} onClick={() => void ejecutar([s.id], 'stop')}>Detener</button>
                      </Show>
                      <button class="btn quiet" aria-expanded={registro()?.id === s.id} onClick={() => void verRegistro(s.id)}>Registro</button>
                    </div>
                    <code class="qr-cmd">{s.command}</code>
                    <Show when={(s.state === 'failed' || s.state === 'exited' && s.exitCode !== 0) && p.app}>
                      <div class="qr-port"><button class="btn quiet" data-chat-error={s.id} onClick={() => void enviarAlChat(s)}>Enviar error al chat</button></div>
                    </Show>
                    <Show when={puertoEfectivo(s)}>
                      <div class="qr-port" data-puerto-abierto={s.portOpen == null ? '' : String(s.portOpen)}><span>{textoPuerto(s)}</span><code>{url(s)}</code><button class="btn quiet" onClick={() => copiar(url(s))}>Copiar URL</button><Show when={p.app}><button class="btn quiet" data-preview={s.id} onClick={() => abrirPreview(s)}>Abrir preview</button></Show></div>
                    </Show>
                    <Show when={registro()?.id === s.id}>
                      <pre class="qr-log">{registro()!.texto ?? (carga() === 'error' ? 'Registro no disponible.' : 'Sin salida registrada.')}</pre>
                    </Show>
                  </li>
                );
              }}</For>
            </ul>
            <Show when={carga() === 'ok' && !servicios().length}>
              <form class="qr-form" onSubmit={guardar}>
                <p>¿Con qué comando se arranca este proyecto? Solo se pregunta una vez.</p>
                <Show when={sugerencias().length}>
                  <div class="qr-batch" data-sugerencias>
                    <For each={sugerencias()}>{x => <button type="button" class="btn quiet" title={`Detectado en ${x.source}`} onClick={() => usarSugerencia(x)}><code>{x.command}</code></button>}</For>
                  </div>
                </Show>
                <input placeholder="Nombre (p. ej. web)" aria-label="Nombre del servicio" value={form.nombre} onInput={e => setForm('nombre', e.currentTarget.value)} />
                <input class="mono" placeholder="Comando" aria-label="Comando de arranque" value={form.comando} onInput={e => setForm('comando', e.currentTarget.value)} spellcheck={false} />
                <input placeholder="Puerto (opcional)" aria-label="Puerto" inputmode="numeric" value={form.puerto} onInput={e => setForm('puerto', e.currentTarget.value)} />
                <Show when={form.error}><p class="qr-note bad" role="alert">{form.error}</p></Show>
                <button class="btn solid" type="submit" disabled={ocupado()}>Guardar y arrancar</button>
              </form>
            </Show>
          </section>
        </Show>
      </div>
    </Show>
  );
}
