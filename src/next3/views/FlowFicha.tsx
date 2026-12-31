// Fichas de Flow: una tarea, un hilo o un artifact. La de la tarea comparte sus piezas con la ficha de la Lista.
import { For, Show, createMemo, type JSX } from 'solid-js';
import type { App } from '../store';
import type { Task } from '../types';
import type { HilosFlowDomain, HiloArtifactNode } from '../data/hilosFlow';
import { registroDe, condiciones, urgente } from '../data/registro';
import { faseTarea } from '../data/veracidad';
import { Estado, nombreEstado } from '../ui/Estado';
import { CIcon, Icon } from '../ui/Icon';
import { Mas, type Accion } from '../ui/Menu';
import { Condiciones } from './Registro';
import { EvidenciaTarea, TextoResultado, crearResultado, type Resultado } from './ResultadoTarea';

export type Foco = { kind: 'task' | 'session' | 'artifact'; id: string };
export interface Ir {
  dominio: () => HilosFlowDomain;
  papel: (lane: string) => string;
  enfocar: (f: Foco | null) => void;
  abrir: (sid: string) => void;
  alLado: (f: Foco) => void;
  acciones: (f: Foco) => Accion[];
}

/** Entrada del registro que corresponde a una tarea de Flow. */
export const entradaDe = (a: App, id: string) => registroDe(a).entradas().find(e => e.id === 'tarea:' + id || e.id === 'tarea:' + id.replace('T-', '') || (e.taskId != null && 'T-' + e.taskId === id));
export function reintentar(a: App, t: Task) {
  if (a.real) void a.api.retryTask?.(t.id); else a.toast({ tone: 'info', title: 'Reintentando ' + t.id });
}
function aceptar(a: App, t: Task) {
  if (a.real) void a.api.acceptTask?.(t.id); else a.toast({ tone: 'ok', title: 'Revisión aceptada', detail: t.id });
}

const Boton = (p: { icono: string; nombre: string; ya?: boolean; no?: string; datos?: Record<string, string>; hacer: () => void }) => (
  <button type="button" class={'ib ' + (p.ya ? 'ya' : 're')} disabled={!!p.no} data-n={p.no || p.nombre} aria-label={p.nombre} {...p.datos} onClick={() => p.hacer()}>{p.icono === 'studio' ? <CIcon name="studio" size={16} /> : <Icon name={p.icono} size={16} />}</button>
);

const FilaHilo = (p: { ir: Ir; sid: string }) => (
  <Show when={p.ir.dominio().sessionById.get(p.sid)}>{s => <button class="cx-f" data-n="Ver hilo" data-hilo={s().id} onClick={() => p.ir.enfocar({ kind: 'session', id: s().id })}><Estado state={s().state} /><span class="n">{s().title}</span><span class="d">{s().agent}</span></button>}</Show>
);
const FilaTarea = (p: { ir: Ir; id: string }) => (
  <Show when={p.ir.dominio().taskById.get(p.id)}>{t => <button class="cx-f" data-n="Ver tarea" data-tarea={t().id} onClick={() => p.ir.enfocar({ kind: 'task', id: t().id })}><Estado state={t().state} /><span class="n">{t().title}</span></button>}</Show>
);

/** Lo que la tarea pide ahora mismo: un permiso, una respuesta, reintentar o revisar. */
function AvisoTarea(p: { app: App; t: Task; ir: Ir; r: Resultado }) {
  const a = p.app, t = () => p.t;
  const sid = () => (t().sessionId && p.ir.dominio().sessionById.has(t().sessionId!) ? t().sessionId! : null);
  const permiso = createMemo(() => (t().state !== 'blocked' ? undefined : (a.msgs[sid() ?? ''] ?? []).filter(m => m.permission?.status === 'pending').at(-1)));
  const revisable = () => (a.real ? t().phase === 'verifying' : t().id === 'T-12');
  const hilo = (nombre: string, icono: string, ya = false) => <Show when={sid()}>{s => <Boton icono={icono} nombre={nombre} ya={ya} hacer={() => p.ir.abrir(s())} />}</Show>;
  const texto = () => <Show when={a.real}><p class="pf-t"><TextoResultado r={p.r} /></p></Show>;
  return (
    <>
      <Show when={t().state === 'blocked'}><div class="pf aviso-t">
        <Show when={permiso()} fallback={<><strong>Necesita tu permiso</strong><div class="pf-b">{hilo('Abrir conversación', 'chat', true)}</div></>}>{m => <>
          <strong>{m().permission!.action}</strong><span class="path">{m().permission!.target}</span>
          <div class="pf-b" data-permiso={m().permission!.id}>
            <Boton icono="check" nombre="Permitir" ya hacer={() => void a.respond(m().id, true, 'once')} />
            <Boton icono="check-all" nombre="Permitir en esta sesión" hacer={() => void a.respond(m().id, true, 'session')} />
            <Boton icono="close" nombre="Denegar" hacer={() => void a.respond(m().id, false)} />
          </div>
        </>}</Show>
      </div></Show>
      <Show when={t().state === 'waiting'}><div class="pf aviso-t">
        <strong>{a.real ? faseTarea(t().phase ?? 'blocked') : t().evidence[0]?.detail ?? 'Espera una decisión tuya'}</strong>
        <div class="pf-b"><Show when={a.real && t().phase === 'paused_quota'}><Boton icono="retry" nombre="Reintentar" ya no={t().retryBlock} hacer={() => reintentar(a, t())} /></Show>{hilo('Responder en el hilo', 'chat', t().phase !== 'paused_quota')}</div>
      </div></Show>
      <Show when={t().state === 'error'}><div class="pf malo">
        <strong>{a.real ? 'La ejecución terminó con error' : [t().evidence[0]?.label, t().evidence[0]?.detail].filter(Boolean).join(' · ')}</strong>{texto()}
        <Show when={a.real && t().retryBlock}><p class="pf-t">{t().retryBlock}</p></Show>
        <div class="pf-b"><Boton icono="retry" nombre="Reintentar" ya no={a.real ? t().retryBlock : undefined} hacer={() => reintentar(a, t())} />{hilo('Abrir conversación', 'chat')}</div>
      </div></Show>
      <Show when={t().state === 'running' && !revisable()}><Show when={sid()}><div class="pf"><div class="pf-b">{hilo('Seguir en directo', 'chat')}</div></div></Show></Show>
      <Show when={revisable() || t().state === 'done'}><div class="pf">
        <Show when={revisable()}><strong>Lista para revisar</strong></Show>{texto()}
        <Show when={a.real && revisable() && t().acceptBlock}><p class="pf-t">{t().acceptBlock}</p></Show>
        <div class="pf-b">
          <Show when={revisable()}><Boton icono="check" nombre="Aceptar" ya no={a.real ? t().acceptBlock : undefined} hacer={() => aceptar(a, t())} /></Show>
          {hilo('Pedir corrección en el hilo', 'edit')}
          <Boton icono="review" nombre="Ver los cambios en Larry" hacer={() => a.openTool('entrega')} />
        </div>
      </div></Show>
    </>
  );
}

function Pruebas(p: { app: App; t: Task; ir: Ir; r: Resultado }) {
  return (
    <>
      <Show when={p.app.real || p.t.evidence.length}><h3>Evidencia</h3>
        <Show when={p.app.real} fallback={<For each={p.t.evidence}>{e => <FilaEvidencia e={{ ...e, mark: '' }} />}</For>}><EvidenciaTarea r={p.r} tarea={p.t} /></Show>
      </Show>
      <Show when={p.t.deps.some(d => p.ir.dominio().taskById.has(d))}><h3>Después de</h3><For each={p.t.deps}>{d => <FilaTarea ir={p.ir} id={d} />}</For></Show>
    </>
  );
}
export function FilaEvidencia(p: { e: { label: string; state: string; detail: string; mark?: string } }) {
  return <div class="ev2"><Show when={p.e.state !== 'idle'} fallback={<span class="est"><Icon name="carga" size={14} /></span>}><Estado state={p.e.state === 'ok' ? 'done' : 'error'} /></Show><span>{[p.e.label, p.e.mark, p.e.detail].filter(Boolean).join(' · ')}</span></div>;
}

/** Debajo de la ficha de la Lista: lo que la tarea pide y lo que la demuestra. */
export function CuerpoTarea(p: { app: App; t: Task; ir: Ir }) {
  const r = crearResultado(p.app, () => p.t);
  return <><AvisoTarea app={p.app} t={p.t} ir={p.ir} r={r} /><Pruebas app={p.app} t={p.t} ir={p.ir} r={r} /></>;
}

function Marco(p: { tipo: Foco['kind']; id: string; icono: JSX.Element; de: string; senal?: string; ir: Ir; extra?: JSX.Element; children: JSX.Element }) {
  return (
    <aside class="fcx" aria-label="Ficha" data-detail-kind={p.tipo} data-detail-id={p.id} onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); p.ir.enfocar(null); } }}>
      <header class="fcx-h fcx-de">{p.icono}<span class="de" data-n={p.senal} tabindex={p.senal ? 0 : undefined}>{p.de}</span><span class="esp" />{p.extra}
        <button class="ib" data-n="Cerrar" aria-label="Cerrar ficha" onClick={() => p.ir.enfocar(null)}><Icon name="close" size={16} /></button></header>
      <div class="fcx-b">{p.children}</div>
    </aside>
  );
}

export function FichaTarea(p: { app: App; t: Task; ir: Ir }) {
  const a = p.app, t = () => p.t, reg = registroDe(a);
  const r = crearResultado(a, t);
  const e = () => entradaDe(a, t().id);
  const lista = createMemo(() => condiciones(e()?.criteria || t().criteria || ''));
  return (
    <Marco tipo="task" id={t().id} ir={p.ir} icono={<Icon name="tarea" size={16} />} de={p.ir.papel(t().lane)} senal={[t().id, t().model, t().tools.join(', ')].filter(Boolean).join(' · ')}
      extra={<><Show when={e()}>{x => <button class="ib" classList={{ on: urgente(x()) }} aria-pressed={urgente(x())} data-n="Urgente" aria-label="Urgente" onClick={() => void reg.cambiar(x(), { priority: urgente(x()) ? 'normal' : 'urgent' })}><Icon name="bandera" size={16} /></button>}</Show><Mas clave="tarea" acciones={() => p.ir.acciones({ kind: 'task', id: t().id })} /></>}>
      <p class="tf">{t().title}</p>
      <Show when={t().instructions && t().instructions !== t().title}><p class="tx">{t().instructions}</p></Show>
      <AvisoTarea app={a} t={t()} ir={p.ir} r={r} />
      <Show when={e() || lista().length}><Condiciones lista={lista()} hecha={t().state === 'done'} cambiar={e() ? l => void reg.cambiar(e()!, { criteria: l.join('\n') }) : undefined} /></Show>
      <Pruebas app={a} t={t()} ir={p.ir} r={r} />
      <Show when={t().sessionId && p.ir.dominio().sessionById.has(t().sessionId!)}><h3>Hilo</h3><FilaHilo ir={p.ir} sid={t().sessionId!} /></Show>
    </Marco>
  );
}

export function FichaHilo(p: { sid: string; ir: Ir }) {
  const s = () => p.ir.dominio().sessionById.get(p.sid);
  const tareas = () => p.ir.dominio().tasks.filter(t => t.sessionId === p.sid);
  return (
    <Show when={s()}>{x => (
      <Marco tipo="session" id={x().id} ir={p.ir} icono={<Estado state={x().state} size={16} />} de={x().agent} senal={[nombreEstado(x().state), x().model].filter(Boolean).join(' · ')} extra={<Mas clave="hilo-flow" acciones={() => p.ir.acciones({ kind: 'session', id: x().id })} />}>
        <p class="tf">{x().title}</p>
        <div class="pf-b">
          <Boton icono="chat" nombre="Abrir conversación" ya hacer={() => p.ir.abrir(x().id)} />
          <Boton icono="split-row" nombre="Abrir al lado" datos={{ 'data-open-split': 'session', 'data-open-split-view': 'inspector', 'data-session-id': x().id }} hacer={() => p.ir.alLado({ kind: 'session', id: x().id })} />
        </div>
        <Show when={tareas().length}><h3>Tareas</h3><For each={tareas()}>{t => <FilaTarea ir={p.ir} id={t.id} />}</For></Show>
      </Marco>
    )}</Show>
  );
}

export function FichaArtifact(p: { app: App; art: HiloArtifactNode; ir: Ir; studio: (id: string) => void }) {
  const v = () => [...p.art.versions].reverse();
  return (
    <Marco tipo="artifact" id={p.art.id} ir={p.ir} icono={<CIcon name="studio" size={16} />} de={p.art.kind} senal={p.art.url || p.art.id}>
      <p class="tf">{p.art.name}</p>
      <div class="pf-b"><Boton icono="studio" nombre="Abrir en Studio" ya hacer={() => p.studio(p.art.id)} /></div>
      {/* En real solo consta la revisión actual: no se inventan las anteriores. */}
      <Show when={v().length}><h3>{p.app.real ? 'Revisión' : 'Versiones'}</h3><For each={v()}>{(x, i) => <div class="ver"><code>{x}</code><Show when={!i() && !p.app.real}><span class="d">última</span></Show></div>}</For></Show>
      <Show when={p.art.ownerSessionId}>{sid => <><h3>Hilo</h3><FilaHilo ir={p.ir} sid={sid()} /></>}</Show>
    </Marco>
  );
}
