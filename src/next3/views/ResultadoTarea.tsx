// Flow: resultado del último intento y evidencia de la tarea elegida, leídos del núcleo al abrirla.
import { For, Match, Show, Switch, createEffect, createMemo, createSignal, on, onCleanup, type JSX } from 'solid-js';
import type { TaskRun } from '../../ipc';
import type { App } from '../store';
import type { Task } from '../types';
import { evidenciaCoordinacion, evidenciaIntentos, resultadoDe } from '../data/resultadoTarea';

type Lectura = { fase: 'cargando' } | { fase: 'error'; mensaje: string } | { fase: 'listo'; datos: TaskRun[] };

export function crearResultado(a: App, tarea: () => Task | undefined) {
  const [lectura, setLectura] = createSignal<Lectura>({ fase: 'cargando' });
  let seq = 0;
  const leer = async (silencioso = false) => {
    const t = tarea(), mio = ++seq;
    if (!a.api.taskRuns || !t) return;
    if (!silencioso) setLectura({ fase: 'cargando' });
    try {
      const datos = await a.api.taskRuns(t.id);
      if (mio === seq) setLectura({ fase: 'listo', datos });
    } catch (e) { if (mio === seq) setLectura({ fase: 'error', mensaje: e instanceof Error ? e.message : String(e) }); }
  };
  const identidad = createMemo(() => { const t = tarea(); return t ? a.projectId() + '\n' + t.id : ''; });
  createEffect(on(identidad, id => { if (id) void leer(); else seq++; }));
  // La misma tarea avanza: se relee sin vaciar lo que ya se ve.
  createEffect(on(createMemo(() => [identidad(), tarea()?.phase, tarea()?.updated].join('\n')), () => { if (identidad()) void leer(true); }, { defer: true }));
  onCleanup(() => { seq++; });
  return { lectura, leer };
}
export type Resultado = ReturnType<typeof crearResultado>;

const listo = (r: Resultado) => { const l = r.lectura(); return l.fase === 'listo' ? l.datos : null; };

/** Texto del último intento, para el recuadro de estado. */
export function TextoResultado(p: { r: Resultado }): JSX.Element {
  const ultimo = () => { const d = listo(p.r); return d ? resultadoDe(d) : null; };
  return (
    <Switch>
      <Match when={p.r.lectura().fase === 'cargando'}><span>Leyendo el resultado…</span></Match>
      <Match when={p.r.lectura().fase === 'error'}><span role="alert">No se pudo leer el resultado: {(p.r.lectura() as { mensaje: string }).mensaje}</span></Match>
      <Match when={ultimo()}>{u => <span data-task-result style={{ 'white-space': 'pre-wrap', 'max-height': '240px', overflow: 'auto' }}>{u().texto}</span>}</Match>
      <Match when={listo(p.r)}><span>Ningún agente ha ejecutado esta tarea desde Filigranas.</span></Match>
    </Switch>
  );
}

export function EvidenciaTarea(p: { r: Resultado; tarea: Task }): JSX.Element {
  const coordinacion = createMemo(() => evidenciaCoordinacion(listo(p.r) ?? []));
  return (
    <div data-task-evidence>
      <For each={[...p.tarea.evidence, ...evidenciaIntentos(listo(p.r) ?? [])]}>{e => <div class="ev"><b class={e.state}>{e.mark}</b><span>{e.label}</span><Show when={e.detail}><em>{e.detail}</em></Show></div>}</For>
      <Show when={coordinacion().length}>
        <div data-task-coordination>
          <h4>Coordinación</h4>
          <For each={coordinacion()}>{c => (
            <div>
              <div class="ev">
                <b class={c.state}>{c.mark}</b>
                <span>{c.label}</span>
                <Show when={c.detail}><em>{c.detail}</em></Show>
              </div>
              <Show when={c.texto}><p class="quiet">{c.texto}</p></Show>
            </div>
          )}</For>
        </div>
      </Show>
      <Show when={p.r.lectura().fase === 'cargando'}><p class="quiet">Leyendo los intentos…</p></Show>
      <Show when={p.r.lectura().fase === 'error'}><div class="row"><span class="quiet">No se pudieron leer los intentos.</span><button class="btn quiet" onClick={() => void p.r.leer()}>Reintentar</button></div></Show>
    </div>
  );
}
