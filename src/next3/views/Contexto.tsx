// Columna de contexto: qué usa la sesión, sus hilos, el plan, la revisión y el equipo.
// Solo proyecta datos del núcleo (ver data/contextoReal.ts); lo que no hay no se rellena.
import { For, Show, createMemo, createSignal } from 'solid-js';
import type { App } from '../store';
import type { Session } from '../types';
import * as cfg from '../data/sessionConfig';
import { buildContextoDemoVista, buildContextoRealVista, type ContextoPmVista } from '../data/contextoReal';
import { submitSubthreadSafe } from '../data/hilosFlow';
import { Estado, nombreEstado, urgencia } from '../ui/Estado';
import { Icon } from '../ui/Icon';

const hace = (t: number) => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'ahora' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };

export function Contexto(p: { app: App; formulario: boolean; setFormulario: (v: boolean) => void; cerrar: () => void }) {
  const a = p.app;
  const vista = createMemo(() => {
    const base = { projectId: a.projectId(), session: a.session(), tasks: a.w.tasks, review: a.w.review, sync: a.w.sync, agents: a.w.agents };
    return import.meta.env.DEV && !a.real ? buildContextoDemoVista(base) : buildContextoRealVista(base);
  });
  const raiz = () => a.parent() ?? a.session();
  const hijos = (id: string) => [...a.children(id)].sort((x, y) => urgencia(x.state) - urgencia(y.state) || y.updatedAt - x.updatedAt);
  const [hecho, setHecho] = createSignal(false);

  // Plan: las tareas de esta sesión; si no tiene, las del proyecto.
  const tareas = createMemo(() => {
    const pm = vista().pm as ContextoPmVista;
    if (pm.mode === 'tasks' && !vista().demo) return { de: 'Plan', items: pm.items };
    if (pm.mode === 'status' && pm.estado !== 'sin_datos') return { de: 'Plan', items: [], aviso: pm.detalle };
    return { de: vista().demo ? 'Plan' : 'Plan del proyecto', items: (a.w.tasks ?? []).map(t => ({ id: t.id, title: t.title, done: t.state === 'done', statusLabel: '', criteria: t.criteria?.trim() || null, state: t.state })) };
  });
  const hechas = () => tareas().items.filter(t => t.done);
  const faltan = () => tareas().items.filter(t => !t.done);

  const detalle = (t: { statusLabel: string; criteria: string | null }) => [t.statusLabel, t.criteria && 'Criterios: ' + t.criteria].filter(Boolean).join(' · ') || undefined;

  const Hilo = (q: { s: Session; hondo: number }) => (
    <>
      <button class="cx-f" classList={{ on: q.s.id === a.sessionId(), hijo: q.hondo > 0 }} style={{ '--d': q.hondo }} data-open={q.s.id}
        data-n={`${cfg.engineLabel(q.s.agent)}, ${nombreEstado(q.s.state)}`} aria-current={q.s.id === a.sessionId() ? 'true' : undefined} onClick={() => void a.openSession(q.s.id)}>
        <Estado state={q.s.state} /><span class="n">{q.s.title}</span><span class="d">{hace(q.s.updatedAt)}</span>
      </button>
      <For each={hijos(q.s.id)}>{h => <Hilo s={h} hondo={q.hondo + 1} />}</For>
    </>
  );

  return (
    <aside class="cx" aria-label="Contexto e hilos">
      <header class="cx-h"><b>Contexto</b><button class="ib" data-h="close" data-n="Cerrar" aria-label="Cerrar contexto" onClick={p.cerrar}><Icon name="close" size={16} /></button></header>
      <div class="cx-b">
        <Show when={a.session()}>{s => (
          <p class="cx-k"><Icon name="sparkle" size={14} />{cfg.engineLabel(s().agent)} · {a.real ? cfg.modelLabel(s().id, s().agent) : s().model ?? 'Modelo predeterminado'} · {cfg.effortOf(a.real ? s().id : null)}
            <Show when={s().context?.length}><span class="mono">{s().context!.join(', ')}</span></Show></p>
        )}</Show>
        <h3>Hilos<button class="ib" data-h="new" data-n="Nuevo hilo" aria-label="Nuevo hilo" aria-expanded={p.formulario} onClick={() => p.setFormulario(!p.formulario)}><Icon name="plus" size={15} /></button></h3>
        <Show when={p.formulario}><HiloNuevo app={a} cerrar={() => p.setFormulario(false)} /></Show>
        <Show when={raiz()}>{r => <Hilo s={r()} hondo={0} />}</Show>
        <Show when={tareas().items.length || tareas().aviso}>
          <h3>{tareas().de}</h3>
          <Show when={tareas().aviso}><p class="cx-k">{tareas().aviso}</p></Show>
          <Show when={tareas().items.length}>
            <button class="cx-f" aria-expanded={hecho()} disabled={!hechas().length} data-n={hecho() ? 'Ocultar lo hecho' : 'Ver lo hecho'} onClick={() => setHecho(v => !v)}>
              <Estado state={faltan().length ? 'idle' : 'done'} /><span>{hechas().length} de {tareas().items.length}</span>
              <span class="cx-barra" aria-hidden="true"><i style={{ width: (hechas().length / tareas().items.length) * 100 + '%' }} /></span></button>
            <Show when={hecho()}><For each={hechas()}>{t => <p class="cx-f quieta" data-tarea={t.id} data-n={detalle(t)}><Estado state="done" /><span class="n">{t.title}</span></p>}</For></Show>
            <For each={faltan()}>{t => <p class="cx-f quieta" data-tarea={t.id} data-n={detalle(t)}><Estado state={(t as { state?: string }).state ?? 'idle'} /><span class="n">{t.title}</span></p>}</For>
          </Show>
        </Show>
        <Show when={a.w.review || vista().agents.length}>
          <h3>Revisión y equipo</h3>
          <Show when={a.w.review}><p class="cx-f quieta" data-jev={vista().jev.estado} data-n={vista().jev.detalle}><Estado state={vista().jev.ok ? 'done' : vista().jev.estado === 'atencion' ? 'waiting' : 'idle'} /><span class="n">{vista().jev.titulo}</span></p></Show>
          <For each={vista().agents}>{g => <p class="cx-f quieta" data-n={g.task ?? g.role}><Estado state={g.state} /><span>{g.name}</span><span class="d n">{g.task ?? g.role}</span></p>}</For>
        </Show>
      </div>
    </aside>
  );
}

function HiloNuevo(p: { app: App; cerrar: () => void }) {
  const a = p.app;
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal(false);
  const propio = () => a.w.agents.find(g => g.id === a.session()?.agent || g.name === a.session()?.agent)?.name ?? a.w.agents[0]?.name;
  return (
    <form class="thread-form" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.cerrar(); } }} onSubmit={async e => {
      e.preventDefault();
      if (busy()) return;
      const f = e.currentTarget.elements as unknown as { tt: HTMLInputElement; ta: HTMLSelectElement; go: HTMLInputElement };
      const t = f.tt.value.trim();
      if (!t) return f.tt.focus();
      setBusy(true); setErr(false);
      try {
        const res = await submitSubthreadSafe({
          real: a.real, title: t, agent: f.ta.value, openAfter: f.go.checked,
          existingSessionIds: new Set((a.w.sessions ?? []).map(s => s.id)),
          delegateThread: (title, agent) => a.delegateThread(title, agent),
          createThread: (title, agent) => a.createThread(title, agent),
          openSession: sid => a.openSession(sid, a.projectId()),
          getSessions: () => a.w.sessions ?? [],
          projectId: a.projectId(),
        });
        if (res.ok) p.cerrar(); else setErr(true);
      } finally { setBusy(false); }
    }}>
      <input name="tt" id="thread-title" placeholder="Qué debe hacer" aria-label="Qué debe hacer el hilo" autocomplete="off" ref={el => queueMicrotask(() => el.focus())} />
      <div>
        <label class="hn-ag" data-n="Elegir agente"><Icon name="sparkle" size={14} /><select name="ta" id="thread-agent" aria-label="Agente"><For each={a.w.agents}>{g => <option selected={g.name === propio()}>{g.name}</option>}</For></select></label>
        <label class="hn-go" data-n="Entrar en el hilo al crearlo"><input type="checkbox" name="go" id="thread-go" /><i />Entrar</label>
        <span class="grow" />
        <button class="ib" type="button" data-n="Cancelar" data-k="Esc" aria-label="Cancelar" onClick={p.cerrar}><Icon name="close" size={15} /></button>
        <button class="ib ya" type="submit" data-n="Delegar" data-k="↵" aria-label="Delegar" disabled={busy()}><Icon name="send" size={15} /></button>
      </div>
      <Show when={err()}><span class="bad" data-thread-error="true" role="alert">No se pudo crear el hilo. No se ha enviado nada.</span></Show>
    </form>
  );
}
