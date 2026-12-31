// Lista del proyecto: ideas, tareas, bugs y documentación, con su ficha y su issue.
// Vive en la primera pestaña de Flow. Anotar es la misma línea aquí, en Inicio y con ⌘⇧N.
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, type JSX } from 'solid-js';
import { appState } from '../../app/store';
import type { RegistroEntrada, RegistroRevision } from '../../ipc';
import type { App } from '../store';
import { requestSplitSession } from '../data/chatSplits';
import { urlExterna } from '../data/issues';
import { TIPOS, condiciones, nombreTipo, ordenar, registroDe, urgente, type Tipo } from '../data/registro';
import { Estado, nombreEstado } from '../ui/Estado';
import { Glyph } from '../ui/Glyph';
import { Icon, IconoDe } from '../ui/Icon';
import { Mas, menuDe, menuEn, type Accion } from '../ui/Menu';

function Tipos(p: { tipo: string; elegir: (t: Tipo) => void; fijo?: boolean }) {
  return (
    <span class="tps" role="group" aria-label="Tipo">
      <For each={TIPOS}>{([t, n]) => <button type="button" class="ib" classList={{ on: p.tipo === t }} aria-pressed={p.tipo === t} disabled={p.fijo && p.tipo !== t} data-tipo={t} data-n={n} aria-label={n} onClick={() => p.elegir(t)}><Icon name={t} size={15} /></button>}</For>
    </span>
  );
}

/** Una línea: tipo, texto e intro. */
export function Anotar(p: { app: App; tipo?: Tipo; foco?: boolean; hecho?: () => void }) {
  const r = registroDe(p.app);
  const [tipo, setTipo] = createSignal<Tipo>(p.tipo ?? 'tarea');
  const [ocupado, setOcupado] = createSignal(false);
  let campo!: HTMLInputElement;
  onMount(() => { if (p.foco) queueMicrotask(() => campo.focus()); });
  return (
    <form class="anot" onSubmit={async e => {
      e.preventDefault();
      const t = campo.value.trim();
      if (!t || ocupado()) return campo.focus();
      setOcupado(true);
      const id = await r.anotar(tipo(), t);
      setOcupado(false);
      if (!id) return campo.focus();
      campo.value = '';
      p.hecho?.();
      if (campo.isConnected) campo.focus({ preventScroll: true });
    }}>
      <Tipos tipo={tipo()} elegir={t => { setTipo(t); campo.focus({ preventScroll: true }); }} />
      <input ref={campo} aria-label="Anotar" placeholder="Anotar" autocomplete="off" maxLength={240} />
      <button class="ib va" type="submit" disabled={ocupado()} data-n="Guardar" data-k="↵" aria-label="Guardar"><Icon name="send" size={16} /></button>
    </form>
  );
}

/** ⌘⇧N: anota en el proyecto abierto sin moverse de donde estás. */
export function AnotarRapido(p: { app: App }) {
  const r = registroDe(p.app);
  const cerrar = () => r.setAnotando(false);
  const antes = document.activeElement as HTMLElement | null;
  onCleanup(() => { if (antes?.isConnected) antes.focus({ preventScroll: true }); });
  return (
    <div class="anr" onPointerDown={e => { if (e.target === e.currentTarget) cerrar(); }} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } }}>
      <div class="anr-c" role="dialog" aria-modal="true" aria-label="Anotar">
        <DeProyecto app={p.app} />
        <Anotar app={p.app} foco hecho={() => { cerrar(); p.app.toast({ tone: 'ok', title: 'Guardado' }); }} />
      </div>
    </div>
  );
}

function DeProyecto(p: { app: App; elegir?: boolean }) {
  const a = p.app;
  const dentro = () => <><Glyph seed={a.project()?.seed ?? 7} hue={a.project()?.hue ?? 210} class="mini-g" rings={7} /><span>{a.project()?.name}</span></>;
  return (
    <Show when={p.elegir && a.w.projects.length > 1} fallback={<div class="reg-pr">{dentro()}</div>}>
      <button class="reg-pr" data-n="Cambiar de proyecto" aria-haspopup="menu"
        onClick={e => menuDe(e.currentTarget, a.w.projects.map(x => ({ icono: 'folder', nombre: x.name, hacer: () => void a.api.selectProject?.(x.id) })))}>{dentro()}<Icon name="chevron" size={14} /></button>
    </Show>
  );
}

const intro = (x: KeyboardEvent & { currentTarget: HTMLElement }) => { if (x.key === 'Enter' && !x.shiftKey) { x.preventDefault(); x.currentTarget.blur(); } else if (x.key === 'Escape') { x.preventDefault(); x.stopPropagation(); x.currentTarget.blur(); } };

/** Cuándo está hecha. Se edita en su sitio; ya cumplida, solo se lee. */
export function Condiciones(p: { lista: string[]; hecha?: boolean; cambiar?: (l: string[]) => void }) {
  const [nueva, setNueva] = createSignal(false);
  const fijar = (i: number, v: string) => { const l = [...p.lista], x = v.trim().replace(/\n+/g, ' '); if ((l[i] ?? '') === x) return; l[i] = x; p.cambiar?.(l.filter(Boolean)); };
  return (
    <>
      <h3>Cuándo está hecha<Show when={p.cambiar}><button class="ib" data-n="Añadir condición" aria-label="Añadir condición" onClick={() => setNueva(true)}><Icon name="plus" size={15} /></button></Show></h3>
      <For each={p.lista}>{(c, i) => (
        <Show when={p.cambiar && !p.hecha} fallback={<div class="cond lista"><Show when={p.hecha} fallback={<i aria-hidden="true" />}><Estado state="done" /></Show><span>{c}</span></div>}>
          <div class="cond"><i aria-hidden="true" /><textarea rows="1" aria-label={'Condición ' + (i() + 1)} value={c} onKeyDown={intro} onBlur={x => fijar(i(), x.currentTarget.value)} /></div>
        </Show>
      )}</For>
      <Show when={nueva()}><div class="cond nueva"><i aria-hidden="true" /><textarea rows="1" aria-label="Condición nueva" ref={el => setTimeout(() => el.focus())} onKeyDown={intro} onBlur={x => { const v = x.currentTarget.value; setNueva(false); if (v.trim()) fijar(p.lista.length, v); }} /></div></Show>
    </>
  );
}

/** Inicio: la misma línea y lo último anotado. */
export function AnotarInicio(p: { app: App }) {
  const a = p.app, r = registroDe(a);
  const ultimas = createMemo(() => r.entradas().filter(e => e.status === 'open' && !e.taskId).slice(0, 3));
  return (
    <section class="hv-reg" aria-label="Anotar">
      <DeProyecto app={a} elegir />
      <Anotar app={a} tipo="idea" />
      <div class="rl"><For each={ultimas()}>{e => (
        <div class="rf" data-entrada={e.id}>
          <button class="rt" data-n={nombreTipo(e.tipo)} onClick={() => { r.elegir(e.id); a.setModes('flowView', 'lista'); a.openTool('flow'); }}><Icon name={icono(e.tipo)} size={15} /><span class="n">{e.title}</span></button>
          <Show when={e.tipo === 'idea'}><button class="ib" data-n="Convertir en tarea" aria-label={`Convertir «${e.title}» en tarea`} onClick={() => void r.cambiar(e, { tipo: 'tarea' })}><Icon name="tarea" size={15} /></button></Show>
        </div>
      )}</For></div>
    </section>
  );
}

const icono = (tipo: string) => (TIPOS.some(t => t[0] === tipo) ? tipo : 'doc');
const conError = (e: RegistroEntrada) => e.issue?.estado === 'fallida' || e.issue?.estado === 'sin_confirmar' || (e.issue?.estado === 'enlazada' && !!e.issue.error);

export function Registro(p: { app: App; cuerpo: (taskId: string) => JSX.Element }) {
  const a = p.app, r = registroDe(a);
  const [filtro, setFiltro] = createSignal<Tipo | ''>('');
  const [buscar, setBuscar] = createSignal<string | null>(null);
  const [orden, setOrden] = createSignal<'urgente' | 'reciente'>('urgente');
  const [archivadas, setArchivadas] = createSignal(false);
  const [verHecho, setVerHecho] = createSignal(false);
  const [rev, setRev] = createSignal<{ id: string; r: RegistroRevision } | null>(null);
  const [enlace, setEnlace] = createSignal<string | null>(null);
  const [ocupado, setOcupado] = createSignal(false);
  const [callados, setCallados] = createSignal<string[]>([]);
  let cuerpo!: HTMLDivElement;

  const tarea = (e: RegistroEntrada) => a.w.tasks?.find(t => t.id === (a.real ? 'T-' + e.taskId : e.id.replace('tarea:', '')));
  const estado = (e: RegistroEntrada) => { const s = tarea(e)?.state; return s === 'idle' ? undefined : s; };
  const agente = (e: RegistroEntrada) => { const l = tarea(e)?.lane; return a.w.agents?.find(g => g.id === l)?.name ?? ''; };
  const sesiones = (e: RegistroEntrada) => {
    const ids = a.real ? appState.tasks.find(t => t.id === e.taskId)?.sessions.map(s => String(s.id)) ?? [] : [tarea(e)?.sessionId];
    return a.w.sessions.filter(s => ids.includes(s.id));
  };
  const repo = () => !!r.ajustes().repository;
  const abiertas = createMemo(() => r.entradas().filter(e => e.status === 'open'));
  const pasa = (e: RegistroEntrada) => {
    const q = buscar()?.trim().toLowerCase();
    return (!filtro() || e.tipo === filtro()) && (!q || e.title.toLowerCase().includes(q) || e.body.toLowerCase().includes(q) || (q.startsWith('#') && '#' + e.issue?.number === q));
  };
  const visibles = createMemo(() => { const l = abiertas().filter(pasa); return orden() === 'urgente' ? ordenar(l, estado) : l; });
  const hechas = createMemo(() => r.entradas().filter(e => e.status === 'done' && pasa(e)));
  const guardadas = createMemo(() => r.entradas().filter(e => e.status === 'archived' && pasa(e)));
  const elegida = createMemo(() => r.entradas().find(e => e.id === r.elegida()));
  const fallida = createMemo(() => r.entradas().find(e => conError(e) && !callados().includes(e.id + e.issue?.error)));
  const revisada = () => r.entradas().find(e => e.id === rev()?.id);

  onMount(() => { void r.cargar(); void r.cargarAjustes().then(() => r.refrescarIssues()); });
  createEffect(on(a.projectId, () => { setRev(null); setEnlace(null); setFiltro(''); setBuscar(null); }, { defer: true }));

  // Una revisión, un enlace o un fallo a medias se ven aunque la ficha ocupe el panel.
  createEffect(() => r.setDetras(!!rev() || !!enlace() || (!!fallida() && fallida()!.id === r.elegida())));
  onCleanup(() => r.setDetras(false));
  createEffect(() => { const e = r.entradas().find(x => x.id === r.pedida()); if (e) { r.setPedida(null); abrir(e.id); void pedir(e); } });

  const una = async (f: () => Promise<unknown>) => { if (ocupado()) return; setOcupado(true); try { await f(); } finally { setOcupado(false); } };
  const abrir = (id: string) => { r.setVerAjustes(false); r.elegir(id); };
  const pedir = (e: RegistroEntrada) => una(async () => { setEnlace(null); const x = await r.revisar(e.id); if (x) setRev({ id: e.id, r: x }); });
  const publicar = () => una(async () => { const x = rev(); if (!x) return; setCallados([]); await r.publicar(x.id, x.r); setRev(null); });
  const reintentar = (e: RegistroEntrada) => una(async () => {
    if (e.issue?.estado === 'enlazada') { await r.cerrarIssue(e.id); return; }
    const x = await r.revisar(e.id);
    if (x) await r.publicar(e.id, x);
  });
  const dejar = (e: RegistroEntrada) => { if (e.issue?.estado === 'fallida') void r.descartar(e.id); else setCallados(l => [...l, e.id + e.issue?.error]); };
  const enfocar = (que: string) => setTimeout(() => cuerpo.querySelector<HTMLElement>(que)?.focus());
  const editar = (id: string) => { setRev(null); abrir(id); enfocar('.fcx .tf'); };
  const borrar = async (e: RegistroEntrada) => {
    if (r.elegida() === e.id) r.elegir(null);
    await r.borrar(e);
    if (r.entradas().some(x => x.id === e.id)) return;
    a.toast({ tone: 'info', title: 'Borrada', action: { label: 'Deshacer', run: () => void (async () => {
      const id = await r.cambiar({ ...e, id: null as unknown as string }, {});
      if (id && e.issue?.estado === 'enlazada' && e.issue.number) await r.enlazar(id, e.issue.number);
    })() } });
  };

  const acciones = (e: RegistroEntrada): Accion[] => {
    const s = sesiones(e)[0], i = e.issue?.estado, l: Accion[] = [];
    if (s) l.push({ icono: 'chat', nombre: 'Abrir sesión', hacer: () => void a.openSession(s.id) }, { icono: 'split-row', nombre: 'Abrir al lado', datos: { 'open-split': 'task', 'open-split-view': 'lista' }, hacer: () => { requestSplitSession(a.projectId(), s.id); if (a.home()) a.conversation(); } });
    else if (e.status === 'open' && a.real) l.push({ icono: 'play', nombre: 'Empezar sesión', hacer: () => void r.empezar(e) });
    if (repo()) {
      if (i === 'enlazada') l.push({ icono: 'close', nombre: 'Quitar el enlace con la issue', hacer: () => void r.desenlazar(e.id) });
      else if (i !== 'enviando' && i !== 'programada') {
        if (e.tipo !== 'idea') l.push({ icono: 'issue', nombre: 'Crear issue', hacer: () => { abrir(e.id); void pedir(e); } });
        l.push({ icono: 'link', nombre: 'Enlazar con una issue', hacer: () => { setRev(null); setEnlace(e.id); enfocar('.pb-n input'); } });
        if (i === 'sin_confirmar') l.push({ icono: 'close', nombre: 'Olvidar la issue sin confirmar', hacer: () => void r.desenlazar(e.id) });
      }
    }
    l.push({ icono: 'bandera', nombre: urgente(e) ? 'Quitar urgente' : 'Marcar urgente', hacer: () => void r.cambiar(e, { priority: urgente(e) ? 'normal' : 'urgent' }) });
    if (e.id.startsWith('nota:')) {
      l.push({ icono: 'idea', nombre: 'Cambiar tipo', hacer: () => { abrir(e.id); enfocar('.fcx .tps .on'); } });
      if (!e.taskId) l.push(e.status === 'open' ? { icono: 'check', nombre: 'Dar por hecha', hacer: () => void r.cambiar(e, { status: 'done' }) } : { icono: 'undo', nombre: 'Volver a abrir', hacer: () => void r.cambiar(e, { status: 'open' }) });
      if (e.status !== 'archived') l.push({ icono: 'archive', nombre: 'Archivar', hacer: () => void r.cambiar(e, { status: 'archived' }) });
      else if (e.taskId) l.push({ icono: 'undo', nombre: 'Volver a abrir', hacer: () => void r.cambiar(e, { status: 'open' }) });
      if (!e.taskId) l.push({ icono: 'close', nombre: 'Borrar', peligro: true, desactivada: i === 'enviando', hacer: () => void borrar(e) });
    }
    return l;
  };
  const deLista = (): Accion[] => [
    { icono: orden() === 'urgente' ? 'check' : 'bandera', nombre: 'Lo urgente primero', hacer: () => setOrden('urgente') },
    { icono: orden() === 'reciente' ? 'check' : 'down', nombre: 'Lo último primero', hacer: () => setOrden('reciente') },
    { icono: 'archive', nombre: archivadas() ? 'Ocultar archivadas' : 'Ver archivadas', hacer: () => setArchivadas(v => !v) },
    ...(a.real ? [{ icono: 'ajustes', nombre: 'Ajustes del proyecto', hacer: () => r.setVerAjustes(true) }] : []),
  ];

  const Numero = (q: { e: RegistroEntrada }) => {
    const i = () => q.e.issue;
    return (
      <Show when={i()?.estado === 'enlazada'} fallback={
        <Show when={i()?.estado === 'programada' || i()?.estado === 'enviando'} fallback={
          <Show when={i()?.estado === 'fallida' || i()?.estado === 'sin_confirmar'} fallback={
            <Show when={q.e.tipo !== 'idea' && q.e.status === 'open'} fallback={<span class="nu" />}><button class="ib nu2" disabled={ocupado()} data-n="Crear issue" aria-label={'Crear issue de ' + q.e.title} onClick={() => { abrir(q.e.id); void pedir(q.e); }}><Icon name="issue" size={15} /></button></Show>
          }><button class="ib nu2 bad" data-n={i()?.estado === 'fallida' ? 'No se ha creado la issue' : 'Issue sin confirmar'} aria-label={'Ver el fallo de la issue de ' + q.e.title} onClick={() => { setCallados([]); abrir(q.e.id); }}><Icon name="alert" size={15} /></button></Show>
        }><span class="nu"><Icon name="issue" size={14} /></span></Show>
      }>
        <Show when={urlExterna(i()?.url)} fallback={<span class="nu">#{i()?.number}</span>}>{u => <a class="nu" href={u()} target="_blank" rel="noopener noreferrer" data-n={`Abrir la issue ${i()?.number} en GitHub${i()?.issueState === 'CLOSED' ? ', cerrada' : ''}`}>#{i()?.number}</a>}</Show>
      </Show>
    );
  };
  const Fila = (q: { e: RegistroEntrada }) => (
    <div class="rf" classList={{ on: r.elegida() === q.e.id }} data-entrada={q.e.id} data-tipo={q.e.tipo} onContextMenu={x => menuEn(x, acciones(q.e))}>
      <button class="rt" data-n={[nombreTipo(q.e.tipo), estado(q.e) && nombreEstado(estado(q.e)!)].filter(Boolean).join(', ')} aria-pressed={r.elegida() === q.e.id} onClick={() => (r.elegida() === q.e.id && !r.verAjustes() ? r.elegir(null) : abrir(q.e.id))}>
        <Icon name={icono(q.e.tipo)} size={15} /><span class="n">{q.e.title}</span><Show when={urgente(q.e)}><Icon name="bandera" size={13} /><span class="sr-only">Urgente</span></Show>
      </button>
      <Show when={repo()}><Numero e={q.e} /></Show>
      <span class="qa">{agente(q.e)}</span><Estado state={estado(q.e) ?? 'idle'} />
    </div>
  );

  return (
    <div class="reg" classList={{ detras: r.detras() }} data-hilos-view="lista" ref={cuerpo}>
      <div class="reg-p">
        <div class="fr">
          <Show when={buscar() === null} fallback={
            <><input type="search" aria-label="Buscar en la lista" value={buscar()!} onInput={e => setBuscar(e.currentTarget.value)} ref={el => queueMicrotask(() => el.focus())} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setBuscar(null); } }} /><button class="ib" data-n="Cerrar búsqueda" aria-label="Cerrar búsqueda" onClick={() => setBuscar(null)}><Icon name="close" size={15} /></button></>
          }>
            <button class="fr-t" classList={{ on: !filtro() }} aria-pressed={!filtro()} onClick={() => setFiltro('')}>Todo<span class="num2">{abiertas().length}</span></button>
            <For each={TIPOS}>{([t, n]) => <button class="fr-t" classList={{ on: filtro() === t }} aria-pressed={filtro() === t} data-filtro={t} data-n={n} aria-label={n} onClick={() => setFiltro(filtro() === t ? '' : t)}><Icon name={t} size={16} /><span class="num2">{abiertas().filter(e => e.tipo === t).length}</span></button>}</For>
            <span class="esp" />
            <button class="ib" data-n="Buscar en la lista" aria-label="Buscar en la lista" onClick={() => setBuscar('')}><Icon name="search" size={16} /></button>
          </Show>
          <Mas clave="registro" nombre="Ordenar, archivadas y ajustes" acciones={deLista} />
        </div>
        <div class="rl">
          <Show when={r.fallo()}><p class="vacio" role="alert">No se ha podido leer la lista: {r.fallo()} <button class="ghost-txt" onClick={() => void r.cargar()}>Reintentar</button></p></Show>
          <For each={visibles()}>{e => <Fila e={e} />}</For>
          <Show when={!visibles().length && (buscar() || filtro())}><p class="vacio">Nada con ese filtro</p></Show>
          <Show when={hechas().length}>
            <button class="rh" aria-expanded={verHecho()} data-n={verHecho() ? 'Ocultar lo hecho' : 'Ver lo hecho'} onClick={() => setVerHecho(v => !v)}><Icon name="check" size={14} />Hecho<span class="num2">{hechas().length}</span></button>
            <Show when={verHecho()}><For each={hechas()}>{e => <Fila e={e} />}</For></Show>
          </Show>
          <Show when={archivadas()}><p class="rh quieta"><Icon name="archive" size={14} />Archivadas<span class="num2">{guardadas().length}</span></p><For each={guardadas()}>{e => <Fila e={e} />}</For></Show>
        </div>
        <div class="ab3">
          <Show when={!rev() && !enlace() && fallida()}>{e => (
            <div class="pet pb" role="alert">
              <div><strong class="bad">{e().issue?.estado === 'enlazada' ? 'No se ha cerrado la issue' : e().issue?.estado === 'sin_confirmar' ? 'No se sabe si la issue se ha creado' : 'No se ha creado la issue'}</strong><span class="path">{e().title} · {e().issue?.error}</span></div>
              <div class="perm-actions"><button class="ib ya" disabled={ocupado()} data-n="Reintentar" aria-label="Reintentar" onClick={() => void reintentar(e())}><Icon name="retry" size={16} /></button><button class="ib re" data-n="Dejarla para luego" aria-label="Dejarla para luego" onClick={() => dejar(e())}><Icon name="close" size={16} /></button></div>
            </div>
          )}</Show>
          <Show when={rev()}>{x => (
            <div class="pet pb" data-revision={x().id} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRev(null); } }}>
              <div><strong class="t">Crear issue</strong><span class="path">{x().r.repository}{x().r.publico ? ' · repositorio público' : x().r.publico === false ? ' · repositorio privado' : ''}</span></div>
              <div class="perm-actions">
                <button class="ib ya" disabled={ocupado()} data-n="Crear issue" data-k="↵" aria-label="Crear issue" ref={el => queueMicrotask(() => el.focus())} onClick={() => void publicar()}><Icon name="check" size={16} /></button>
                <button class="ib re" disabled={ocupado() || revisada()?.issue?.estado === 'sin_confirmar'} data-n="Editar antes de crearla" aria-label="Editar antes de crearla" onClick={() => editar(x().id)}><Icon name="edit" size={15} /></button>
                <button class="ib re" disabled={ocupado()} data-n="Cancelar" data-k="esc" aria-label="Cancelar" onClick={() => setRev(null)}><Icon name="close" size={16} /></button>
              </div>
              <div class="pb-t"><b>{x().r.contenido.title}</b><Show when={x().r.contenido.body}><p>{x().r.contenido.body}</p></Show><Show when={x().r.contenido.labels?.length}><p class="et">Etiqueta: {x().r.contenido.labels!.join(', ')}</p></Show></div>
            </div>
          )}</Show>
          <Show when={enlace()}>{id => (
            <form class="pet pb" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEnlace(null); } }} onSubmit={e => { e.preventDefault(); const n = Number((e.currentTarget.elements.namedItem('n') as HTMLInputElement).value.replace('#', '')); if (Number.isInteger(n) && n > 0) void una(async () => { await r.enlazar(id(), n); setEnlace(null); }); }}>
              <div><strong class="t">Enlazar con una issue</strong><span class="path">{r.ajustes().repository}</span></div>
              <div class="pb-n"><input name="n" inputmode="numeric" placeholder="Número" aria-label="Número de la issue" /><button class="ib ya" disabled={ocupado()} data-n="Enlazar" aria-label="Enlazar"><Icon name="check" size={16} /></button><button type="button" class="ib re" data-n="Cancelar" aria-label="Cancelar" onClick={() => setEnlace(null)}><Icon name="close" size={16} /></button></div>
            </form>
          )}</Show>
          <Anotar app={a} />
        </div>
      </div>
      <Show when={r.verAjustes()} fallback={
        <Show when={elegida()?.id} keyed>{_ => <Ficha e={elegida()!} />}</Show>
      }><AjustesRegistro app={a} /></Show>
    </div>
  );

  function Ficha(q: { e: RegistroEntrada }) {
    const e = () => elegida() ?? q.e;
    const lista = createMemo(() => condiciones(e().criteria));
    const hilos = createMemo(() => sesiones(e()));
    const t = () => tarea(e());
    return (
      <aside class="fcx" aria-label="Ficha" data-ficha={e().id}>
        <header class="fcx-h">
          <Tipos tipo={e().tipo} fijo={e().id.startsWith('tarea:')} elegir={x => { if (x !== e().tipo) void r.cambiar(e(), { tipo: x }); }} /><span class="esp" />
          <button class="ib" classList={{ on: urgente(e()) }} aria-pressed={urgente(e())} data-n="Urgente" aria-label="Urgente" onClick={() => void r.cambiar(e(), { priority: urgente(e()) ? 'normal' : 'urgent' })}><Icon name="bandera" size={16} /></button>
          <Mas clave="ficha" acciones={() => acciones(e())} />
          <button class="ib" data-n="Cerrar" aria-label="Cerrar ficha" onClick={() => r.elegir(null)}><Icon name="close" size={16} /></button>
        </header>
        <div class="fcx-b">
          <textarea class="tf" rows="1" aria-label="Título" maxLength={240} value={e().title} onKeyDown={intro} onBlur={x => { const v = x.currentTarget.value.trim().replace(/\n+/g, ' '); if (!v) x.currentTarget.value = e().title; else if (v !== e().title) void r.cambiar(e(), { title: v }); }} />
          <textarea rows="1" aria-label="Detalle" placeholder="Detalle" value={e().body === e().title ? '' : e().body} onKeyDown={x => { if (x.key === 'Escape') { x.stopPropagation(); x.currentTarget.blur(); } }} onBlur={x => { const v = x.currentTarget.value.trim(); if (v !== (e().body === e().title ? '' : e().body.trim())) void r.cambiar(e(), { body: v }); }} />
          <Condiciones lista={lista()} cambiar={l => void r.cambiar(e(), { criteria: l.join('\n') })} />
          <Show when={repo() && e().tipo !== 'idea'}>
            <h3>Issue</h3>
            <Show when={e().issue?.estado === 'enlazada'} fallback={<button class="cx-f" disabled={ocupado() || e().issue?.estado === 'programada' || e().issue?.estado === 'enviando'} onClick={() => void pedir(e())}><Icon name="issue" size={15} /><span class="n">{e().issue?.estado === 'programada' || e().issue?.estado === 'enviando' ? 'Creando issue' : 'Crear issue'}</span></button>}>
              <a class="cx-f" href={urlExterna(e().issue?.url) ?? undefined} target="_blank" rel="noopener noreferrer" data-n="Abrir en GitHub"><Icon name="issue" size={15} /><span class="n">#{e().issue?.number}</span><span class="d">{e().issue?.issueState === 'CLOSED' ? 'cerrada' : 'abierta'}</span></a>
            </Show>
          </Show>
          <h3>Hilos</h3>
          <For each={hilos()}>{s => <button class="cx-f" data-open={s.id} data-n={nombreEstado(s.state)} onClick={() => void a.openSession(s.id)}><Estado state={s.state} /><span class="n">{s.title}</span></button>}</For>
          <div class="fa">
            <Show when={a.real && !hilos().length && e().status === 'open'}><button class="ib ya" data-n="Empezar una sesión con esta tarea" aria-label="Empezar una sesión con esta tarea" onClick={() => void r.empezar(e())}><Icon name="play" size={15} /></button></Show>
          </div>
          <Show when={t()?.id}>{id => p.cuerpo(id())}</Show>
        </div>
      </aside>
    );
  }
}

function AjustesRegistro(p: { app: App }) {
  const a = p.app, r = registroDe(a), x = r.ajustes;
  onMount(() => void r.cargarAjustes(true));
  return (
    <aside class="fcx" aria-label="Ajustes del proyecto">
      <header class="fcx-h"><b>{a.project()?.name}</b><span class="esp" /><button class="ib" data-n="Cerrar" aria-label="Cerrar ajustes" onClick={() => r.setVerAjustes(false)}><Icon name="close" size={16} /></button></header>
      <div class="fcx-b"><div class="aj">
        <div class="aj-f"><IconoDe name="branch" size={15} />Repositorio<span class="d">{x().repository ? x().repository + (x().publico ? ' · público' : x().publico === false ? ' · privado' : '') : 'Sin repositorio'}</span></div>
        <Show when={x().repository}>
          <button class="aj-f" role="switch" aria-checked={x().issuesAuto} onClick={() => void r.ajustar({ issuesAuto: !x().issuesAuto })}><Icon name="issue" size={15} />Crear issues solas<i class="sw" /></button>
          <button class="aj-f" role="switch" aria-checked={x().cierreJunto} onClick={() => void r.ajustar({ cierreJunto: !x().cierreJunto })}><Icon name="link" size={15} />Cerrar juntas la tarea y la issue<i class="sw" /></button>
        </Show>
      </div></div>
    </aside>
  );
}
