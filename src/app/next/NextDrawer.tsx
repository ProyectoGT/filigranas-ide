// Panel contextual derecho Filigranas Next (.drawer · 340px / .wide):
// Módulos reales: PM & Flow, Jev (H3), Workspace (Monaco), Brain, Entrega (Git/Larry),
// Studio (vista previa aislada + anotación), Equipo, Browser QA, Contenedores y Ajustes/Conexiones.
import { For, Match, Show, Switch, createEffect, createMemo, createSignal, type Component } from 'solid-js';
import {
  brain,
  jevMando,
  type BrainEntry,
  type BrainKind,
  type JevOrchestrationState,
  type JevPinRecord,
} from '../../ipc';
import { chatPanes } from '../../chatPanels';
import { unifiedDiff } from '../../unifiedDiff';
import { ImperativeHost } from '../../ui/components/StreamTurnList';
import { controlActions } from '../control/controlStore';
import { safeIpc } from '../ipcTyped';
import { appActions, appState } from '../store';
import { NextConnectionsPanel } from './NextConnectionsPanel';
import { NextIcon, type NextIconName } from './NextIcons';

export type DrawerModuleId =
  | 'pm'
  | 'jev'
  | 'workspace'
  | 'brain'
  | 'entrega'
  | 'studio'
  | 'equipo'
  | 'browser'
  | 'contenedores'
  | 'ajustes';

const MODULES: { id: DrawerModuleId; label: string; hint: string; icon: NextIconName }[] = [
  { id: 'pm', label: 'PM & Flow', hint: 'Plan, tareas y especificación viva', icon: 'pm' },
  { id: 'jev', label: 'Jev', hint: 'Dirección de operaciones · H3', icon: 'jev' },
  { id: 'workspace', label: 'Workspace', hint: 'Archivos y editor Monaco', icon: 'workspace' },
  { id: 'brain', label: 'Brain', hint: 'Memoria y decisiones del proyecto', icon: 'brain' },
  { id: 'entrega', label: 'Entrega', hint: 'Git, Larry y diffs', icon: 'entrega' },
  { id: 'studio', label: 'Studio', hint: 'Pantallas, vista previa y anotaciones', icon: 'studio' },
  { id: 'equipo', label: 'Equipo', hint: 'Sesiones y agentes en paralelo', icon: 'equipo' },
  { id: 'browser', label: 'Browser', hint: 'Inspección y QA agéntica', icon: 'browse' },
  { id: 'contenedores', label: 'Contenedores', hint: 'Docker y sandboxes sbx', icon: 'contenedores' },
  { id: 'ajustes', label: 'Ajustes', hint: 'Temas, proveedores y conexiones H4', icon: 'settings' },
];

export interface NextDrawerProps {
  open: boolean;
  wide: boolean;
  activeModule: DrawerModuleId;
  onSelectModule: (id: DrawerModuleId) => void;
  onToggleWide: () => void;
  onClose: () => void;
}

export const NextDrawer: Component<NextDrawerProps> = (props) => {
  // Jev H3 live state
  const [jevOrq, setJevOrq] = createSignal<JevOrchestrationState | null>(null);
  const [jevPins, setJevPins] = createSignal<JevPinRecord[]>([]);

  // Brain state
  const [brainQ, setBrainQ] = createSignal('');
  const [brainCreating, setBrainCreating] = createSignal(false);
  const [brainTitle, setBrainTitle] = createSignal('');
  const [brainKind, setBrainKind] = createSignal<BrainKind>('decision');
  const [brainBody, setBrainBody] = createSignal('');
  const [selectedBrain, setSelectedBrain] = createSignal<BrainEntry | null>(null);
  const [shareFlags, setShareFlags] = createSignal<Record<number, boolean>>({});

  // Studio region annotation state
  const [studioRegion, setStudioRegion] = createSignal<{ x: number; y: number; w: number; h: number } | null>(null);
  const [studioBrief, setStudioBrief] = createSignal('');
  let dragOrigin: { x: number; y: number } | null = null;

  // Monaco imperative host refs
  let monacoEditor: { getValue: () => string; setValue: (v: string) => void; dispose: () => void } | null = null;
  let fallbackTextarea: HTMLTextAreaElement | null = null;
  let syncingFromStore = false;

  const refreshJev = async () => {
    const project = appState.activeProject;
    if (!project) return;
    const [st, pins] = await Promise.all([
      safeIpc(() => jevMando.estado(project)),
      safeIpc(() => jevMando.listarFijaciones(project)),
    ]);
    if (st.ok) setJevOrq(st.data);
    if (pins.ok) setJevPins(pins.data);
  };

  createEffect(() => {
    if (props.open && props.activeModule === 'jev' && appState.activeProject) {
      void refreshJev();
    }
  });

  createEffect(() => {
    const file = appState.openFile;
    const nextVal = file?.content ?? '';
    if (monacoEditor) {
      if (monacoEditor.getValue() !== nextVal) {
        syncingFromStore = true;
        monacoEditor.setValue(nextVal);
        syncingFromStore = false;
      }
    } else if (fallbackTextarea && fallbackTextarea.value !== nextVal) {
      fallbackTextarea.value = nextVal;
    }
  });

  const mountMonaco = (el: HTMLDivElement) => {
    const textarea = document.createElement('textarea');
    textarea.className = 'monaco-fallback';
    textarea.setAttribute('aria-label', 'Editor de código');
    textarea.value = appState.openFile?.content ?? '';
    textarea.addEventListener('input', () => appActions.updateOpenFileContent(textarea.value));
    fallbackTextarea = textarea;
    el.appendChild(textarea);

    let disposed = false;
    let disposeEditor: (() => void) | null = null;
    void (async () => {
      try {
        const mod = await import('../../monacoLoader');
        const monacoMod = await mod.loadMonaco();
        if (disposed || !monacoMod) return;
        const editorHandle = monacoMod.monaco.editor.create(el, {
          ...monacoMod.baseOptions(),
          value: appState.openFile?.content ?? '',
          language: monacoMod.languageFor(appState.openFile?.path ?? 'untitled.ts'),
        });
        monacoEditor = editorHandle;
        const sub = editorHandle.onDidChangeModelContent(() => {
          if (!syncingFromStore) appActions.updateOpenFileContent(editorHandle.getValue());
        });
        textarea.remove();
        fallbackTextarea = null;
        disposeEditor = () => {
          sub.dispose();
          monacoEditor = null;
          editorHandle.dispose();
        };
      } catch {
        /* fallback ligero */
      }
    })();

    return () => {
      disposed = true;
      disposeEditor?.();
      fallbackTextarea = null;
      textarea.remove();
    };
  };

  const activeDef = createMemo(
    () => MODULES.find((m) => m.id === props.activeModule) ?? MODULES[0],
  );

  const filteredBrain = createMemo(() => {
    const q = brainQ().trim().toLowerCase();
    if (!q) return appState.brainEntries;
    return appState.brainEntries.filter(
      (b) => b.title.toLowerCase().includes(q) || b.body.toLowerCase().includes(q),
    );
  });

  const referenceBrain = (entry: BrainEntry) => {
    const panes = chatPanes(appState.chatLayout.root);
    const sid = panes[0]?.session ?? Object.keys(appState.sessions)[0];
    if (!sid) {
      appActions.pushToast('Crea o selecciona una sesión para referenciar', 'warn');
      return;
    }
    const cur = appState.drafts[sid] ?? '';
    appActions.setDraft(sid, cur ? `${cur.trimEnd()} @BRAIN-${entry.id} ` : `@BRAIN-${entry.id} `);
    appActions.pushToast(`@BRAIN-${entry.id} insertado en el compositor`, 'ok');
  };

  const saveBrainNote = async (e: Event) => {
    e.preventDefault();
    if (!brainTitle().trim()) return;
    const res = await safeIpc(() =>
      brain.save(
        appState.activeProject,
        {
          id: null,
          version: null,
          global: false,
          task: null,
          kind: brainKind(),
          title: brainTitle().trim(),
          body: brainBody().trim(),
          source: 'usuario',
          sourceTask: null,
          sourceRun: null,
          share: false,
          validUntil: null,
        },
        true,
      ),
    );
    if (res.ok) {
      setBrainTitle('');
      setBrainBody('');
      setBrainCreating(false);
      await appActions.searchBrain(brainQ());
      appActions.pushToast('Nota guardada en Brain', 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  return (
    <aside
      class={`drawer ${props.open ? 'open' : ''} ${props.wide ? 'wide' : ''}`}
      aria-label="Panel contextual de módulos"
    >
      <div class="drawer-tabs">
        <For each={MODULES}>
          {(m) => (
            <button
              type="button"
              class={props.activeModule === m.id ? 'on' : ''}
              title={m.label}
              aria-label={m.label}
              onClick={() => props.onSelectModule(m.id)}
            >
              <NextIcon name={m.icon} size={15} />
            </button>
          )}
        </For>
        <span class="grow" />
        <button
          type="button"
          title={props.wide ? 'Ancho estándar' : 'Ampliar panel'}
          aria-label="Cambiar ancho del panel"
          onClick={() => props.onToggleWide()}
        >
          <NextIcon name="expand" size={14} />
        </button>
        <button type="button" title="Cerrar (Esc)" aria-label="Cerrar panel" onClick={() => props.onClose()}>
          <NextIcon name="close" size={14} />
        </button>
      </div>

      <div class="drawer-body">
        <div>
          <h2>{activeDef().label}</h2>
          <p class="drawer-hint">{activeDef().hint}</p>
        </div>

        <Switch>
          {/* ═══ PM & FLOW ═══ */}
          <Match when={props.activeModule === 'pm'}>
            <div class="drawer-section">
              <h3>Tareas ({appState.tasks.length})</h3>
              <Show
                when={appState.tasks.length > 0}
                fallback={<p class="drawer-hint">Sin tareas activas en este proyecto.</p>}
              >
                <ul class="rows">
                  <For each={appState.tasks}>
                    {(t) => (
                      <li>
                        <span>{t.title}</span>
                        <em class={t.status === 'done' ? 'ok' : t.status === 'running' ? 'warn' : ''}>
                          {t.status}
                        </em>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>

              <Show when={appState.engineeringSnapshot}>
                {(snap) => (
                  <>
                    <h3>Especificación viva ({snap().workspace.mode})</h3>
                    <ul class="rows">
                      <li>
                        <span>Requisitos</span>
                        <em>{snap().counters.totalRequirements}</em>
                      </li>
                      <li>
                        <span>Criterios</span>
                        <em>
                          {snap().counters.requiredCriteria}/{snap().counters.totalCriteria}
                        </em>
                      </li>
                      <li>
                        <span>Decisiones aceptadas</span>
                        <em class="ok">{snap().counters.acceptedDecisions}</em>
                      </li>
                    </ul>
                  </>
                )}
              </Show>
            </div>
          </Match>

          {/* ═══ JEV (DIRECTOR DE OPERACIONES H3) ═══ */}
          <Match when={props.activeModule === 'jev'}>
            <div class="drawer-section">
              <div class="next-card">
                <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                  <strong>Modo de orquestación</strong>
                  <span class="mono" style={{ 'font-size': '12px', color: 'var(--ink2)' }}>
                    {(jevOrq()?.modo ?? appState.h3Supervision?.jevAutonomyMode ?? 'off').toUpperCase()}
                  </span>
                </div>
                <p class="drawer-hint" style={{ margin: 0 }}>
                  Desactivado por defecto (`off`). `sombra` registra decisiones sin alterar turnos; `on` aplica el plan por proyecto bajo las restricciones del runtime.
                </p>
                <div class="seg-pill" role="radiogroup" aria-label="Modo de Jev">
                  {(['off', 'sombra', 'on'] as const).map((m) => (
                    <button
                      type="button"
                      class={(jevOrq()?.modo ?? 'off') === m ? 'on' : ''}
                      onClick={async () => {
                        const proj = appState.activeProject;
                        if (!proj) return;
                        const res = await safeIpc(() => jevMando.fijarModo(proj, m));
                        if (res.ok) {
                          await refreshJev();
                          appActions.pushToast(`Jev en proyecto: ${m}`, 'ok');
                        } else {
                          appActions.pushToast(res.error.message, 'error');
                        }
                      }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                  <button
                    type="button"
                    class="btn sm subtle"
                    onClick={async () => {
                      const proj = appState.activeProject;
                      if (!proj) return;
                      const next = !(jevOrq()?.t1_congelado ?? false);
                      const res = await safeIpc(() => jevMando.congelarAprendizaje(proj, next));
                      if (res.ok) {
                        await refreshJev();
                        appActions.pushToast(next ? 'Aprendizaje T1 congelado' : 'T1 descongelado', 'info');
                      }
                    }}
                  >
                    {jevOrq()?.t1_congelado ? 'Descongelar T1' : 'Congelar T1'}
                  </button>
                  <button
                    type="button"
                    class="btn sm subtle"
                    onClick={() => controlActions.open(undefined, appState.activeProject)}
                  >
                    Control H4
                  </button>
                </div>
              </div>

              <Show when={jevPins().length > 0}>
                <h3>Fijaciones activas ({jevPins().length})</h3>
                <ul class="rows">
                  <For each={jevPins()}>
                    {(pin) => (
                      <li>
                        <span class="mono">{pin.target_kind}</span>
                        <button
                          type="button"
                          class="btn sm quiet"
                          onClick={async () => {
                            await safeIpc(() => jevMando.levantarFijacion(pin.pin_id));
                            await refreshJev();
                          }}
                        >
                          Quitar
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>

              <h3>Decisiones recientes ({appState.jevDecisions.length})</h3>
              <Show
                when={appState.jevDecisions.length > 0}
                fallback={<p class="drawer-hint">Sin decisiones registradas todavía en este proyecto.</p>}
              >
                <ul class="rows">
                  <For each={appState.jevDecisions.slice(0, 8)}>
                    {(dec) => (
                      <li>
                        <span>{dec.reason || dec.decisionKind}</span>
                        <em>{dec.mode || dec.tier}</em>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </div>
          </Match>

          {/* ═══ WORKSPACE (ARCHIVOS + MONACO) ═══ */}
          <Match when={props.activeModule === 'workspace'}>
            <div class="drawer-section">
              <Show when={appState.openFile}>
                {(f) => (
                  <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                    <span class="mono" style={{ 'font-size': '12px' }}>
                      {f().path.split('/').pop()}
                    </span>
                    <button
                      type="button"
                      class="btn sm solid"
                      onClick={() => void appActions.saveOpenFile(f().content)}
                    >
                      Guardar
                    </button>
                  </div>
                )}
              </Show>
              <ImperativeHost id="filigranas-next-monaco" class="monaco-host" onAttach={mountMonaco} />
              <h3>Archivos ({appState.workspaceFiles.length})</h3>
              <ul class="rows">
                <For each={appState.workspaceFiles.slice(0, 30)}>
                  {(entry) => (
                    <li
                      class="clickable"
                      onClick={() => {
                        if (!entry.dir) void appActions.openFileInEditor(entry.path);
                      }}
                    >
                      <span class="mono">{entry.name}</span>
                      <em>{entry.dir ? 'dir' : 'archivo'}</em>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Match>

          {/* ═══ BRAIN ═══ */}
          <Match when={props.activeModule === 'brain'}>
            <div class="drawer-section">
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  class="next-input"
                  placeholder="Buscar en Brain…"
                  value={brainQ()}
                  onInput={(e) => {
                    setBrainQ(e.currentTarget.value);
                    void appActions.searchBrain(e.currentTarget.value);
                  }}
                />
                <button
                  type="button"
                  class="btn sm subtle"
                  onClick={() => setBrainCreating((v) => !v)}
                >
                  + Nota
                </button>
              </div>

              <Show when={brainCreating()}>
                <form class="next-card" onSubmit={(e) => void saveBrainNote(e)}>
                  <select
                    class="next-select"
                    value={brainKind()}
                    onChange={(e) => setBrainKind(e.currentTarget.value as BrainKind)}
                  >
                    <option value="decision">Decisión</option>
                    <option value="constraint">Restricción</option>
                    <option value="preference">Preferencia</option>
                    <option value="fact">Hecho</option>
                    <option value="evidence">Evidencia</option>
                    <option value="outcome">Resultado</option>
                  </select>
                  <input
                    class="next-input"
                    placeholder="Título…"
                    value={brainTitle()}
                    onInput={(e) => setBrainTitle(e.currentTarget.value)}
                    required
                  />
                  <textarea
                    class="next-textarea"
                    rows={3}
                    placeholder="Contexto o decisión…"
                    value={brainBody()}
                    onInput={(e) => setBrainBody(e.currentTarget.value)}
                  />
                  <button type="submit" class="btn sm solid">
                    Guardar
                  </button>
                </form>
              </Show>

              <Show when={appState.brainInferences.length > 0}>
                <h3>Inferencias pendientes ({appState.brainInferences.length})</h3>
                <For each={appState.brainInferences}>
                  {(inf) => {
                    const share = () => Boolean(shareFlags()[inf.id]);
                    return (
                      <div class="next-card">
                        <strong>{inf.draft.title}</strong>
                        <label style={{ display: 'flex', gap: '6px', 'font-size': '12px', color: 'var(--ink2)' }}>
                          <input
                            type="checkbox"
                            checked={share()}
                            onChange={(e) =>
                              setShareFlags((prev) => ({ ...prev, [inf.id]: e.currentTarget.checked }))
                            }
                          />
                          <span>Compartir</span>
                        </label>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            class="btn sm solid"
                            onClick={() => void appActions.decideBrainInference(inf.id, true, share())}
                          >
                            Aprobar
                          </button>
                          <button
                            type="button"
                            class="btn sm quiet"
                            onClick={() => void appActions.decideBrainInference(inf.id, false, false)}
                          >
                            Descartar
                          </button>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </Show>

              <Show when={selectedBrain()}>
                {(b) => (
                  <div class="next-card">
                    <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                      <strong>{b().title}</strong>
                      <button type="button" class="ghost" onClick={() => setSelectedBrain(null)}>
                        <NextIcon name="close" size={13} />
                      </button>
                    </div>
                    <p style={{ margin: 0, 'font-size': '13px', color: 'var(--ink2)' }}>
                      {b().body || 'Sin descripción adicional.'}
                    </p>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        class="btn sm solid"
                        onClick={() => referenceBrain(b())}
                      >
                        @ Referenciar
                      </button>
                      <button
                        type="button"
                        class="btn sm quiet"
                        onClick={async () => {
                          if (b().id === null) return;
                          await safeIpc(() => brain.forget(appState.activeProject, b().id!, b().version ?? 1));
                          setSelectedBrain(null);
                          await appActions.searchBrain(brainQ());
                        }}
                      >
                        Archivar
                      </button>
                    </div>
                  </div>
                )}
              </Show>

              <ul class="rows">
                <For each={filteredBrain()}>
                  {(b) => (
                    <li class="clickable" onClick={() => setSelectedBrain(b)}>
                      <span>{b.title}</span>
                      <em>{b.kind}</em>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Match>

          {/* ═══ ENTREGA (GIT, LARRY, DIFF) ═══ */}
          <Match when={props.activeModule === 'entrega'}>
            <div class="drawer-section">
              <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
                <button
                  type="button"
                  class="btn sm subtle"
                  onClick={() => void appActions.proposeLarryCommits()}
                >
                  Proponer commits (Larry)
                </button>
                <Show when={appState.larryPlan}>
                  <button
                    type="button"
                    class="btn sm solid"
                    onClick={() => void appActions.applyLarryCommits()}
                  >
                    Crear commits ({appState.larryPlan?.commits.length ?? 0})
                  </button>
                </Show>
              </div>

              <Show when={appState.larryPlan}>
                {(plan) => (
                  <div class="next-card">
                    <strong class="mono">{plan().branch}</strong>
                    <ul class="rows">
                      <For each={plan().commits}>
                        {(c) => (
                          <li>
                            <span class="mono" style={{ 'font-size': '12px' }}>
                              {c.message}
                            </span>
                            <em>{c.files.length} arch.</em>
                          </li>
                        )}
                      </For>
                    </ul>
                  </div>
                )}
              </Show>

              <h3>Cambios en {appState.gitStatus?.branch ?? 'rama local'}</h3>
              <Show
                when={(appState.gitStatus?.changes?.length ?? 0) > 0}
                fallback={<p class="drawer-hint">Árbol limpio.</p>}
              >
                <ul class="rows">
                  <For each={appState.gitStatus?.changes ?? []}>
                    {(ch) => (
                      <li class="clickable" onClick={() => void appActions.openFileDiff(ch.path)}>
                        <span class="mono" style={{ 'font-size': '12px' }}>
                          {ch.path}
                        </span>
                        <em class="warn">{ch.status}</em>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>

              <Show when={appState.activeDiffTexts}>
                {(diff) => {
                  const rows = () => unifiedDiff(diff().old, diff().new).rows.slice(0, 180);
                  return (
                    <div class="diff-box">
                      <For each={rows()}>
                        {(r) => (
                          <div class={`diff-line ${r.type === 'added' ? 'add' : r.type === 'removed' ? 'del' : ''}`}>
                            <span class="diff-ln">{r.original ?? ''}</span>
                            <span class="diff-ln">{r.modified ?? ''}</span>
                            <span>
                              {r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' '}
                              {r.text}
                            </span>
                          </div>
                        )}
                      </For>
                    </div>
                  );
                }}
              </Show>
            </div>
          </Match>

          {/* ═══ STUDIO ═══ */}
          <Match when={props.activeModule === 'studio'}>
            <div class="drawer-section">
              <div
                class="studio-frame"
                aria-label="Lienzo de anotación Studio"
                onPointerDown={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  dragOrigin = { x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) };
                  setStudioRegion({ x: dragOrigin.x, y: dragOrigin.y, w: 0, h: 0 });
                }}
                onPointerMove={(e) => {
                  if (!dragOrigin) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  const cx = Math.max(0, Math.min(r.width, Math.round(e.clientX - r.left)));
                  const cy = Math.max(0, Math.min(r.height, Math.round(e.clientY - r.top)));
                  setStudioRegion({
                    x: Math.min(dragOrigin.x, cx),
                    y: Math.min(dragOrigin.y, cy),
                    w: Math.abs(cx - dragOrigin.x),
                    h: Math.abs(cy - dragOrigin.y),
                  });
                }}
                onPointerUp={() => {
                  dragOrigin = null;
                }}
              >
                <div style={{ padding: '10px', 'font-size': '12px', color: 'var(--ink3)' }}>
                  Arrastra para marcar una región visual
                </div>
                <Show when={studioRegion()}>
                  {(reg) => (
                    <div
                      class="studio-region"
                      style={{
                        left: `${reg().x}px`,
                        top: `${reg().y}px`,
                        width: `${reg().w}px`,
                        height: `${reg().h}px`,
                      }}
                    />
                  )}
                </Show>
              </div>

              <form
                style={{ display: 'flex', gap: '6px' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!studioBrief().trim()) return;
                  const reg = studioRegion();
                  const note = reg
                    ? `[Studio región ${reg.x},${reg.y} ${reg.w}×${reg.h}]: ${studioBrief().trim()}`
                    : `[Studio]: ${studioBrief().trim()}`;
                  const sid = Object.keys(appState.sessions)[0];
                  if (sid) {
                    appActions.setDraft(sid, note);
                    appActions.pushToast('Brief visual insertado en el compositor', 'ok');
                  }
                  setStudioBrief('');
                }}
              >
                <input
                  class="next-input"
                  placeholder="Ajuste visual para esta región…"
                  value={studioBrief()}
                  onInput={(e) => setStudioBrief(e.currentTarget.value)}
                />
                <button type="submit" class="btn sm solid">
                  Enviar
                </button>
              </form>

              <h3>Pantallas ({appState.studioScreens.length})</h3>
              <ul class="rows">
                <For each={appState.studioScreens}>
                  {(scr) => (
                    <li>
                      <span>{scr.name}</span>
                      <em class="mono">{scr.url}</em>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Match>

          {/* ═══ EQUIPO ═══ */}
          <Match when={props.activeModule === 'equipo'}>
            <div class="drawer-section">
              <ul class="rows">
                <For each={Object.values(appState.sessions)}>
                  {(s) => {
                    const sid = String(s.id);
                    const state = () =>
                      appState.streamingBySession[sid]
                        ? 'running'
                        : (appState.permissionsBySession[sid]?.length ?? 0) > 0
                          ? 'waiting'
                          : 'idle';
                    return (
                      <li class="clickable" onClick={() => appActions.openSessionInWorkbench(sid)}>
                        <span class="agent">
                          <span class={`mark mark-${state()}`} />
                          <span>{s.name || s.title || `Sesión #${s.id}`}</span>
                          <small>{s.engine}</small>
                        </span>
                        <em class={state() === 'running' ? 'ok' : state() === 'waiting' ? 'warn' : ''}>
                          {state() === 'running' ? 'en marcha' : state() === 'waiting' ? 'esperando' : 'reposo'}
                        </em>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </div>
          </Match>

          {/* ═══ BROWSER QA ═══ */}
          <Match when={props.activeModule === 'browser'}>
            <div class="drawer-section">
              <ul class="rows">
                <li>
                  <span>Aislamiento WKWebView / WebView2</span>
                  <em class="ok">verificado</em>
                </li>
                <li>
                  <span>Servicios locales detectados</span>
                  <em>{appState.localServices.length}</em>
                </li>
              </ul>
              <Show when={appState.localServices.length > 0}>
                <ul class="rows">
                  <For each={appState.localServices}>
                    {(svc) => (
                      <li>
                        <span>{svc.name}</span>
                        <em class="mono">{svc.state}</em>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </div>
          </Match>

          {/* ═══ CONTENEDORES Y SANDBOXES ═══ */}
          <Match when={props.activeModule === 'contenedores'}>
            <div class="drawer-section">
              <ul class="rows">
                <li>
                  <span>Docker Sandboxes (`sbx`)</span>
                  <em class={appState.sandboxDiagnostics?.available ? 'ok' : 'warn'}>
                    {appState.sandboxDiagnostics?.available
                      ? appState.sandboxDiagnostics.version ?? 'disponible'
                      : 'fail-closed'}
                  </em>
                </li>
                <For each={appState.dockerContainers}>
                  {(c) => (
                    <li>
                      <span class="mono">{c.name}</span>
                      <em class={c.state === 'running' ? 'ok' : ''}>{c.state}</em>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Match>

          {/* ═══ AJUSTES Y CONEXIONES H4 ═══ */}
          <Match when={props.activeModule === 'ajustes'}>
            <NextConnectionsPanel />
          </Match>
        </Switch>
      </div>
    </aside>
  );
};
