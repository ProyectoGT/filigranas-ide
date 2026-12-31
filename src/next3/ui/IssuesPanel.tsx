// IssuesPanel (LAR-07 / RF-18): lectura veraz, filtros sin carreras y detalle seguro de las issues
// del repositorio GitHub del proyecto. Autónomo: sólo pide `project`; los contratos IPC se pueden
// inyectar y los callbacks llegan como props, para que Tools.tsx lo conecte cuando se integre #248
// sin acoplarlo a su App. El cuerpo se pinta como texto (sin innerHTML) y el enlace externo sólo
// existe si pasa la validación estricta http(s) de data/issues.ts (CA-08).
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, type JSX } from 'solid-js';
import { githubIssues, type IssueSummary } from '../../ipc';
import {
  ETIQUETA_FILTRO, ETIQUETA_ISSUE, FILTROS, buscarIssues, crearLectorIssues, estadoInicialIssues,
  estadoIssue, etiquetaErrorKind, haceIso, limiteIssues, referenciaIssue, resumenDesdeDetalle,
  textoSeguro, urlExterna, type DepsIssues, type EstadoIssues, type IssueFiltrable,
} from '../data/issues';
import { Icon } from './Icon';
import './IssuesPanel.css';

export interface PropsIssuesPanel {
  /** Ruta del proyecto activo (la que aceptan `githubIssues.listRepo/detail`). */
  project: string | null;
  /** Inyección opcional de contratos (pruebas); por defecto, los reales de `src/ipc.ts` (#211). */
  deps?: DepsIssues;
  /** Límite 1..=100 del contrato; 40 por defecto. */
  limit?: number;
  /** Referencia para el compositor, p. ej. `#123 · Título`. */
  onAttachRef?: (ref: string) => void;
  /** Si la issue ya está en el registro del proyecto, y cómo traerla. */
  enLista?: (number: number) => boolean;
  onTraer?: (number: number) => Promise<unknown> | void;
  /** Anotar algo nuevo, que luego puede salir como issue. */
  onNueva?: () => void;
  /** Vincular la issue a la tarea/sesión actual. */
  onLinkTask?: (issue: IssueSummary) => void;
}

const depsReales: DepsIssues = { listar: githubIssues.listRepo, detalle: githubIssues.detail };

export function IssuesPanel(p: PropsIssuesPanel): JSX.Element {
  const limite = limiteIssues(p.limit);
  const [s, setS] = createSignal<EstadoIssues>(estadoInicialIssues());
  const lector = crearLectorIssues(p.deps ?? depsReales, setS);
  onCleanup(() => lector.dispose());
  const [busca, setBusca] = createSignal('');
  const [trayendo, setTrayendo] = createSignal<number | null>(null);
  const traer = async (n: number) => { if (trayendo() !== null) return; setTrayendo(n); try { await p.onTraer!(n); } finally { setTrayendo(null); } };
  const l = () => s().lectura;
  const d = () => s().detalle;
  const visibles = createMemo(() => buscarIssues(l().issues, busca()));

  // CA-04: cambiar de proyecto limpia en el acto detalle/selección y descarta todo lo en vuelo
  // (secuencias monotónicas en el lector); luego lee el nuevo proyecto desde el filtro inicial.
  createEffect(on(() => p.project, project => {
    lector.cambiarProyecto(project);
    setBusca('');
    if (project) void lector.cargar('open', limite);
  }));

  const det = () => d().issue ?? null;
  const detFuente = () => d().issue ?? d().resumen ?? null;
  const detTitulo = () => textoSeguro(detFuente()?.title ?? '', 300).trim() || `Issue #${d().number ?? ''}`;
  const detEstado = () => (detFuente() ? estadoIssue(detFuente()!) : 'desconocida');
  const detResumen = () => d().resumen ?? (d().issue ? resumenDesdeDetalle(d().issue!) : null);
  const asignadas = (i: IssueFiltrable | null) => (i && Array.isArray(i.assignees) && i.assignees.length ? i.assignees.join(', ') : null);
  const sinProyecto = (
    <div class="iss-sin-proyecto">
      <p>No hay proyecto activo.</p>
      <span>Elige un proyecto para consultar las issues de su repositorio de GitHub.</span>
    </div>
  );

  return (
    <div class="iss" data-carga={l().estado} data-fase={d().fase}>
      <Show when={p.project} fallback={sinProyecto}>
        <header class="iss-head">
          <b>Issues</b>
          <span class="iss-repo quiet mono">
            {l().repository && l().canonical && l().canonical !== l().repository
              ? `${l().repository} → ${l().canonical}`
              : l().repository ?? 'Leyendo repositorio…'}
          </span>
        </header>
        <div class="iss-filtros">
          <div class="iss-seg" role="group" aria-label="Filtro de estado">
            <For each={FILTROS}>
              {f => (
                <button type="button" classList={{ on: l().filtro === f }} onClick={() => void lector.cargar(f, limite)}>
                  {ETIQUETA_FILTRO[f]}
                </button>
              )}
            </For>
          </div>
          <input
            class="iss-busca" type="search" aria-label="Buscar issues"
            placeholder="Buscar #n, título, etiqueta o asignado"
            value={busca()} onInput={e => setBusca(e.currentTarget.value)}
          />
          <Show when={p.onNueva}><button type="button" class="ib" data-n="Nueva issue" aria-label="Nueva issue" onClick={() => p.onNueva!()}><Icon name="issue" size={15} /></button></Show>
        </div>
        <div class="iss-cuerpo">
          <div class="iss-lista-col">
            <Show when={l().estado === 'cargando'}>
              <p class="iss-cargando" role="status">
                <span class="iss-spin" aria-hidden="true" />
                {l().issues.length ? 'Actualizando el listado…' : 'Leyendo issues…'}
              </p>
            </Show>
            <Show when={l().estado === 'error'}>
              <div class="iss-error" role="alert">
                <Icon name="alert" size={16} />
                <div>
                  <strong>No se pudieron leer las issues</strong>
                  <span class="mono">{l().error}</span>
                  <span class="quiet">{etiquetaErrorKind(l().errorKind)}{l().errorKind ? ` (${l().errorKind})` : ''}</span>
                </div>
                <button type="button" class="iss-reintentar" onClick={() => void lector.reintentar(limite)}>Reintentar</button>
              </div>
            </Show>
            <Show when={l().estado === 'vacio'}>
              <p class="iss-vacio">
                Sin issues {l().filtro === 'all' ? 'en el repositorio' : ETIQUETA_FILTRO[l().filtro].toLowerCase()}.
                <span class="quiet">GitHub sí respondió: no es un fallo de lectura.</span>
              </p>
            </Show>
            <Show when={l().issues.length > 0}>
              <ul class="iss-lista">
                <For each={visibles()} fallback={<li class="iss-vacio-busca">Ninguna issue coincide con «{busca()}».</li>}>
                  {i => (
                    <li>
                      <button
                        type="button" class="iss-row"
                        classList={{ sel: d().fase !== 'inactiva' && d().number === i.number }}
                        onClick={() => void lector.verDetalle(i)}
                      >
                        <span class="iss-l1">
                          <span class="iss-dot" data-estado={estadoIssue(i)} aria-hidden="true" />
                          <span class="iss-num mono">#{i.number}</span>
                          <span class="iss-titulo">{textoSeguro(i.title, 300)}</span>
                          <span class="iss-meta">
                            {[i.author ? '@' + i.author : null, haceIso(i.updatedAt), i.commentsCount > 0 ? `${i.commentsCount} coment.` : null]
                              .filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <For each={i.labels.slice(0, 5)}>
                          {et => <span class="iss-l2"><span class="iss-chip">{et}</span></span>}
                        </For>
                      </button>
                      <Show when={p.onTraer}>
                        <Show when={p.enLista?.(i.number)} fallback={<button type="button" class="ib" disabled={trayendo() !== null} data-n="Traer a la lista" aria-label={`Traer la #${i.number} a la lista`} onClick={() => void traer(i.number)}><Icon name="plus" size={15} /></button>}>
                          <span class="ib esta" role="img" data-n="Está en tu lista" aria-label="Está en tu lista"><Icon name="link" size={15} /></span>
                        </Show>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={l().estado === 'listo' && l().limitReached}>
              <p class="iss-limites quiet">Se alcanzó el límite de {l().issues.length} issues; puede haber más sin listar.</p>
            </Show>
          </div>
          <Show when={d().fase !== 'inactiva'}>
            <aside class="iss-detalle" data-fase={d().fase} aria-label="Detalle de la issue">
              <header class="iss-det-head">
                <span class="iss-det-num mono">#{d().number}</span>
                <span class="iss-det-titulo">{detTitulo()}</span>
                <span class="iss-state" data-estado={detEstado()}>{ETIQUETA_ISSUE[detEstado()]}</span>
                <button type="button" class="ghost sm iss-det-close" aria-label="Cerrar detalle" onClick={() => lector.cerrarDetalle()}>
                  <Icon name="close" size={13} />
                </button>
              </header>
              <Show when={d().fase === 'cargando'}>
                <p class="iss-cargando" role="status"><span class="iss-spin" aria-hidden="true" />Leyendo la issue…</p>
              </Show>
              <Show when={d().fase === 'error'}>
                <div class="iss-error" role="alert">
                  <Icon name="alert" size={16} />
                  <div>
                    <strong>No se pudo leer la issue</strong>
                    <span class="mono">{d().error}</span>
                  </div>
                </div>
              </Show>
              <Show when={d().fase === 'listo' && det()}>
                <dl class="iss-meta-grid">
                  <dt>Autor</dt><dd>{det()?.author ?? 'desconocido'}</dd>
                  <dt>Etiquetas</dt>
                  <dd class="iss-chips">
                    <Show when={det()?.labels.length} fallback="—">
                      <For each={det()?.labels}>{et => <span class="iss-chip">{et}</span>}</For>
                    </Show>
                  </dd>
                  <dt>Asignadas</dt><dd class="quiet">{asignadas(det() as IssueFiltrable | null) ?? 'sin dato (contrato #211)'}</dd>
                  <dt>Hito</dt><dd>{det()?.milestone ?? '—'}</dd>
                  <dt>Comentarios</dt><dd>{det()?.commentsCount ?? 0}</dd>
                  <dt>Actualizada</dt><dd title={det()?.updatedAt ?? ''}>{haceIso(det()?.updatedAt)}</dd>
                </dl>
                <pre class="iss-texto">{textoSeguro(det()?.body) || 'Sin descripción.'}</pre>
                <div class="iss-acciones">
                  <Show when={det()?.url} fallback={null}>
                    <Show when={urlExterna(det()?.url)} fallback={<span class="iss-bloqueada" role="note">Enlace externo no válido; no se abre.</span>}>
                      {u => (
                        <a class="iss-link" href={u()} target="_blank" rel="noopener noreferrer">
                          Abrir en GitHub <Icon name="link" size={12} />
                        </a>
                      )}
                    </Show>
                  </Show>
                  <Show when={p.onAttachRef}>
                    <button
                      type="button" class="btn quiet iss-accion-ref"
                      onClick={() => { const r = detResumen(); if (r && p.onAttachRef) p.onAttachRef(referenciaIssue(r)); }}
                    >Adjuntar referencia</button>
                  </Show>
                  <Show when={p.onLinkTask}>
                    <button
                      type="button" class="btn quiet iss-accion-tarea"
                      onClick={() => { const r = detResumen(); if (r && p.onLinkTask) p.onLinkTask(r); }}
                    >Vincular a tarea</button>
                  </Show>
                </div>
              </Show>
            </aside>
          </Show>
        </div>
      </Show>
    </div>
  );
}
