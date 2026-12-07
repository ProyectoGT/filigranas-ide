// Vista Workbench · Multi-panel (chatPanels.ts), streaming O(1) (StreamTurnList),
// permisos por sesión, compositor multimodal con cola editable/reordenable y Corredera (Monaco/Diff/Studio/Spec).
import { For, Show, createEffect, createMemo, createSignal, type Component } from 'solid-js';
import { sessions, type ChatAttachment, type MessageBlock } from '../../ipc';
import type { ChatNode } from '../../chatPanels';
import { panelElementId } from '../../chatPanels';
import { validarAdjuntos, leerAdjunto } from '../../composerAttachments';
import { validateBlocksForAdapter } from '../../orderedComposer';
import { unifiedDiff } from '../../unifiedDiff';
import { StreamTurnList, ImperativeHost } from '../../ui/components/StreamTurnList';
import { dispatchComposerSend, getSlashItems, type ComposerChip } from '../domain/slashCommands';
import { safeIpc } from '../ipcTyped';
import { appActions, appState, type CompositionId, type CorrederaTab } from '../store';
import { Icon, ProviderLogo, type IconName } from '../components/Icons';

const pendingSends = new Set<string>();

const ChatPaneView: Component<{ paneKey: string; sessionId: string | null }> = (props) => {
  const isActive = () => appState.chatLayout.active === props.paneKey;
  const session = createMemo(() => (props.sessionId ? appState.sessions[props.sessionId] : undefined));
  const turns = createMemo(() => (props.sessionId ? appState.turnsBySession[props.sessionId] ?? [] : []));
  const perms = createMemo(() => (props.sessionId ? appState.permissionsBySession[props.sessionId] ?? [] : []));
  const draft = () => (props.sessionId ? appState.drafts[props.sessionId] ?? '' : '');
  const chips = () => (props.sessionId ? appState.chipsBySession[props.sessionId] ?? [] : []);
  const queue = () => (props.sessionId ? appState.queuedBySession[props.sessionId] ?? [] : []);
  const isStreaming = () => (props.sessionId ? Boolean(appState.streamingBySession[props.sessionId]) : false);

  const [composing, setComposing] = createSignal(false);
  const [editingQueueId, setEditingQueueId] = createSignal<string | null>(null);
  const [editingQueueText, setEditingQueueText] = createSignal('');
  const [permScopes, setPermScopes] = createSignal<Record<string, 'once' | 'session'>>({});
  const [slashOpen, setSlashOpen] = createSignal(false);
  const [modelPickerOpen, setModelPickerOpen] = createSignal(false);
  const [permPickerOpen, setPermPickerOpen] = createSignal(false);

  const slashSuggestions = createMemo(() => {
    const sid = props.sessionId;
    const text = draft().trim();
    if (!sid || !text.startsWith('/')) return [];
    return getSlashItems(text, {
      sessionId: sid,
      isStreaming: isStreaming(),
      onOpenModelMenu: () => {
        setPermPickerOpen(false);
        setModelPickerOpen(true);
      },
      onOpenPermMenu: () => {
        setModelPickerOpen(false);
        setPermPickerOpen(true);
      },
      onStopStream: () => {
        const num = Number(sid);
        if (Number.isFinite(num)) void sessions.interrupt(num);
        appActions.finishStream(sid);
      },
      onInsertPrompt: (p) => appActions.setDraft(sid, p),
      onToggleFocus: () => appActions.toggleFocusMode(),
      onToggleConsole: () => appActions.toggleConsole(),
    });
  });

  const handleAttachFiles = async (files: File[]) => {
    const sid = props.sessionId;
    if (!sid || !files.length) return;
    try {
      const current = chips();
      validarAdjuntos(current, files);
      const read = await Promise.all(files.map(leerAdjunto));
      const nextChips: ComposerChip[] = [
        ...current,
        ...read.map((r, i) => ({
          label: r.label,
          bytes: r.bytes,
          kind: r.kind,
          attachment: r.attachment,
          preview: r.preview,
          ref: current.length + i + 1,
        })),
      ];
      appActions.setChips(sid, nextChips);
    } catch (err) {
      appActions.pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleSend = async () => {
    const sid = props.sessionId;
    if (!sid) return;
    if (isStreaming()) {
      const text = draft().trim();
      if (text) {
        appActions.enqueueMessage(sid, text);
        appActions.setDraft(sid, '');
        appActions.pushToast('Mensaje añadido a la cola', 'info');
      }
      return;
    }

    await dispatchComposerSend({
      sessionId: sid,
      getDraft: (id) => appState.drafts[id] ?? '',
      setDraft: (id, text) => appActions.setDraft(id, text),
      getChips: (id) => appState.chipsBySession[id] ?? [],
      setChips: (id, next) => appActions.setChips(id, next),
      getSessionMeta: (id) => ({
        effort: appState.effortBySession[id] ?? 'Medio',
        engine: appState.sessions[id]?.engine ?? 'claude',
        model: appState.modelBySession[id],
      }),
      setSendError: (id, err) => appActions.setSendError(id, err),
      pendingSends,
      getSlashItems: (q) => slashSuggestions().filter((s) => s.id.includes(q.toLowerCase())),
      checkVision: async (engine, text, attachments) => {
        const hasVision = engine !== 'opencode';
        const fileBlocks = attachments
          .filter((a): a is Extract<ChatAttachment, { kind: 'file' }> => a.kind === 'file')
          .map((a) => ({ kind: 'file' as const, name: a.name, data: a.data }));
        return validateBlocksForAdapter(
          [{ kind: 'text', text }, ...fileBlocks],
          { vision: hasVision, interleavedImages: hasVision, steer: false },
        );
      },
      sendToBackend: async (targetSid, text, effort, attachments: ChatAttachment[], blocks: MessageBlock[]) => {
        appActions.appendTurn(targetSid, {
          id: `u-${Date.now()}`,
          role: 'user',
          author: 'Tú',
          text: text || `[${attachments.length} adjunto(s)]`,
          timestamp: Date.now(),
        });
        const num = Number(targetSid);
        if (!Number.isFinite(num)) return { ok: true };
        const engine = appState.sessions[targetSid]?.engine ?? 'claude';
        const res = await safeIpc(() =>
          sessions.send(num, text, effort, null, attachments, engine, blocks.length ? blocks : null),
        );
        return res.ok ? { ok: true } : { ok: false, error: res.error.message };
      },
      onToast: (msg) => appActions.pushToast(msg, 'warn'),
    });
  };

  const atMatch = createMemo(() => {
    const m = draft().match(/(?:^|\s)@([^\s@]{0,32})$/);
    return m ? m[1].toLowerCase() : null;
  });

  const atItems = createMemo(() => {
    const q = atMatch();
    if (q === null) return [];
    const list: { kind: string; label: string; value: string }[] = [];
    for (const f of appState.workspaceFiles.slice(0, 24)) {
      list.push({ kind: f.dir ? 'DIR' : 'FILE', label: f.name, value: `@${f.name}` });
    }
    for (const req of appState.engineeringSnapshot?.requirements ?? []) {
      list.push({ kind: 'SPEC', label: req.title, value: `@REQ-${req.id}` });
    }
    for (const b of appState.brainEntries.slice(0, 12)) {
      list.push({ kind: 'BRAIN', label: b.title, value: `@BRAIN-${b.id}` });
    }
    return list
      .filter((it) => !q || it.label.toLowerCase().includes(q) || it.value.toLowerCase().includes(q))
      .slice(0, 8);
  });

  const pickAtItem = (sid: string, value: string) => {
    const cur = draft();
    const next = cur.replace(/@[^\s@]{0,32}$/, `${value} `);
    appActions.setDraft(sid, next);
  };

  const contextRatio = createMemo<number | null>(() => {
    const sup = appState.h3Supervision;
    if (!sup) return null;
    if (sup.budget.maxBudgetCents && sup.budget.maxBudgetCents > 0) {
      return Math.max(0, Math.min(1, sup.budget.spentCents / sup.budget.maxBudgetCents));
    }
    return null;
  });

  const renderBobina = () => {
    const ratio = contextRatio();
    const unknown = ratio === null;
    const f = unknown ? 0 : ratio;
    const n = 7;
    const on = Math.round(f * n);
    const pctLabel = unknown ? '—' : `${Math.round(f * 100)} %`;
    return (
      <span
        class="bobina"
        title={unknown ? 'Contexto · No disponible' : `Contexto · ${pctLabel}`}
        aria-label={unknown ? 'Contexto: no disponible' : `Contexto: ${pctLabel}`}
      >
        <svg viewBox="0 0 20 16" aria-hidden="true">
          <path d="M2 2.2v11.6M18 2.2v11.6" class="flange" />
          <For each={[0, 1, 2, 3, 4, 5, 6]}>
            {(i) => (
              <path
                d={`M${(4.2 + i * 1.9).toFixed(1)} 3.4l-1.3 9.2`}
                class={unknown ? 't-unk' : i < on ? 't-on' : 't-off'}
              />
            )}
          </For>
        </svg>
        <span class="pct mono">{pctLabel}</span>
      </span>
    );
  };

  const isMultiPane = () => appState.chatLayout.root.kind === 'split';
  const activeProjectName = () =>
    appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'proyecto';

  return (
    <div
      class={`chat-pane ${isActive() ? 'active' : ''}`}
      data-chat-panel={props.paneKey}
      onMouseDown={() => appActions.setActivePane(props.paneKey)}
    >
      <Show
        when={isMultiPane()}
        fallback={
          <div class="pane-corner" aria-label="Acciones del panel">
            <Show when={props.sessionId}>
              {(sid) => (
                <>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Crear subsesión"
                    aria-label="Crear subsesión"
                    onClick={() => void appActions.createSubsession(sid(), session()?.engine ?? 'claude')}
                  >
                    <Icon name="plus" size={13} />
                  </button>
                  <button
                    type="button"
                    class="icon-btn"
                    title="Pausar sesión"
                    aria-label="Pausar sesión"
                    onClick={() => void appActions.pauseSession(sid())}
                  >
                    <Icon name="stop" size={13} />
                  </button>
                </>
              )}
            </Show>
            <button
              type="button"
              class="icon-btn"
              title="Dividir horizontalmente"
              aria-label="Dividir panel horizontalmente"
              onClick={() => appActions.splitActivePane('row', null)}
            >
              <Icon name="splitRow" size={13} />
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Dividir verticalmente"
              aria-label="Dividir panel verticalmente"
              onClick={() => appActions.splitActivePane('column', null)}
            >
              <Icon name="splitCol" size={13} />
            </button>
          </div>
        }
      >
        <div class="pane-head">
          <div class="pane-title">
            <span class={`led ${isStreaming() ? 'run' : perms().length > 0 ? 'dec' : 'ok'}`} />
            <Show when={session()?.engine}>
              {(eng) => <ProviderLogo provider={eng()} size={13} />}
            </Show>
            <strong>{session()?.name ?? (props.sessionId ? `Sesión #${props.sessionId}` : 'Panel vacío')}</strong>
          </div>
          <div class="pane-actions">
            <button
              type="button"
              class="icon-btn"
              title="Dividir horizontalmente"
              aria-label="Dividir panel horizontalmente"
              onClick={() => appActions.splitActivePane('row', null)}
            >
              <Icon name="splitRow" size={14} />
            </button>
            <button
              type="button"
              class="icon-btn"
              title="Dividir verticalmente"
              aria-label="Dividir panel verticalmente"
              onClick={() => appActions.splitActivePane('column', null)}
            >
              <Icon name="splitCol" size={14} />
            </button>
            <Show when={props.paneKey !== 'main'}>
              <button
                type="button"
                class="icon-btn"
                title="Cerrar panel"
                aria-label="Cerrar panel"
                onClick={() => appActions.closePane(props.paneKey)}
              >
                <Icon name="close" size={14} />
              </button>
            </Show>
          </div>
        </div>
      </Show>

      <Show
        when={props.sessionId}
        fallback={
          <div class="pane-empty">
            <p class="muted">Selecciona una sesión en el explorador o inicia una nueva conversación.</p>
            <button
              type="button"
              class="btn primary"
              onClick={() => void appActions.createSession('claude')}
            >
              <Icon name="plus" size={14} />
              <span>Nueva conversación</span>
            </button>
          </div>
        }
      >
        {(sid) => (
          <>
            <div
              class="pane-scroll"
              onScroll={(e) => appActions.setScrollPosition(sid(), e.currentTarget.scrollTop)}
            >
              <div class="doc">
                <header class="sess-head">
                  <div class="sess-head-main">
                    <h1>
                      {session()?.name ?? `Sesión #${sid()}`}
                      <span class="sess-num mono"> #{sid()}</span>
                    </h1>
                    <div class="sub">
                      <ProviderLogo provider={session()?.engine ?? 'claude'} size={13} />
                      <span class="mono">{session()?.engine ?? 'claude'}</span>
                      <span>·</span>
                      <span class="mono">{appState.modelBySession[sid()] ?? 'default'}</span>
                      <span>·</span>
                      <span class="mono">{appState.permModeBySession[sid()] ?? 'ask'}</span>
                      <Show when={appState.gitStatus?.branch}>
                        <span>·</span>
                        <span class="mono">{appState.gitStatus?.branch}</span>
                      </Show>
                    </div>
                  </div>
                </header>

                <Show
                  when={turns().length > 0}
                  fallback={
                    <div class="pane-welcome">
                      <h2>¿En qué trabajamos hoy?</h2>
                      <p class="muted">
                        Escribe una instrucción, usa <kbd class="kbd">/</kbd> para comandos, <kbd class="kbd">@</kbd> para referenciar archivos o Brain, o arrastra imágenes al compositor.
                      </p>
                    </div>
                  }
                >
                  <StreamTurnList turns={turns()} />
                </Show>

              {/* Tarjetas de permisos por sesión */}
              <Show when={perms().length > 0}>
                <div class="perm-stack">
                  <For each={perms()}>
                    {(perm) => {
                      const scope = () => permScopes()[perm.requestId] ?? perm.scope;
                      return (
                        <div class="perm-card" data-perm={sid()}>
                          <div class="perm-head">
                            <Icon name="shield" size={15} />
                            <strong>Autorización solicitada: {perm.toolName}</strong>
                            <span class="mono muted">{perm.receivedAt}</span>
                          </div>
                          <pre class="perm-summary mono">{perm.summary}</pre>
                          <div class="perm-controls">
                            <select
                              id={panelElementId(props.paneKey, `permscope-${perm.requestId}`, isActive())}
                              class="field-input"
                              value={scope()}
                              onChange={(e) =>
                                setPermScopes((prev) => ({
                                  ...prev,
                                  [perm.requestId]: e.currentTarget.value as 'once' | 'session',
                                }))
                              }
                            >
                              <option value="once">Solo esta vez</option>
                              <option value="session">Toda la sesión</option>
                            </select>
                            <button
                              type="button"
                              class="btn primary"
                              onClick={() =>
                                void appActions.respondPermission(sid(), perm.requestId, true, scope())
                              }
                            >
                              Permitir
                            </button>
                            <button
                              type="button"
                              class="btn"
                              onClick={() =>
                                void appActions.respondPermission(sid(), perm.requestId, false, scope())
                              }
                            >
                              Denegar
                            </button>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
              </div>
            </div>

            {/* Cola de mensajes pendientes (editar, reordenar, cancelar) */}
            <Show when={queue().length > 0}>
              <div class="queue-tray" aria-label="Cola de mensajes pendientes">
                <div class="queue-head mono">EN COLA ({queue().length})</div>
                <For each={queue()}>
                  {(item, idx) => (
                    <div class="queue-item">
                      <Show
                        when={editingQueueId() === item.id}
                        fallback={<span class="queue-text">{item.text}</span>}
                      >
                        <input
                          type="text"
                          class="field-input grow"
                          value={editingQueueText()}
                          onInput={(e) => setEditingQueueText(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              appActions.editQueuedMessage(sid(), item.id, editingQueueText());
                              setEditingQueueId(null);
                            } else if (e.key === 'Escape') {
                              setEditingQueueId(null);
                            }
                          }}
                        />
                      </Show>
                      <div class="queue-actions">
                        <button
                          type="button"
                          class="icon-btn"
                          title="Subir en cola"
                          disabled={idx() === 0}
                          onClick={() => appActions.reorderQueuedMessage(sid(), item.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          title="Bajar en cola"
                          disabled={idx() === queue().length - 1}
                          onClick={() => appActions.reorderQueuedMessage(sid(), item.id, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          title="Editar mensaje en cola"
                          onClick={() => {
                            if (editingQueueId() === item.id) {
                              appActions.editQueuedMessage(sid(), item.id, editingQueueText());
                              setEditingQueueId(null);
                            } else {
                              setEditingQueueId(item.id);
                              setEditingQueueText(item.text);
                            }
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          class="icon-btn"
                          title="Cancelar mensaje"
                          onClick={() => appActions.cancelQueuedMessage(sid(), item.id)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            {/* Compositor multimodal */}
            <div class="composer-wrap" id={isActive() ? 'composer-box' : undefined}>
              <div class="ctx-line mono">
                {activeProjectName()}
                {appState.gitStatus?.branch ? ` / ${appState.gitStatus.branch}` : ''}
              </div>
              <Show when={modelPickerOpen()}>
                <div class="slash-menu" role="dialog" aria-label="Selector de modelo de sesión">
                  <div class="card-head">
                    <span class="card-kicker mono">MODELO DE SESIÓN</span>
                    <button type="button" class="icon-btn" onClick={() => setModelPickerOpen(false)}>×</button>
                  </div>
                  <For each={['default', 'claude-sonnet-4-5', 'claude-opus-4-1', 'gpt-5-codex', 'gemini-2.5-pro']}>
                    {(m) => (
                      <button
                        type="button"
                        class="slash-item"
                        onClick={() => {
                          appActions.setSessionModel(sid(), m);
                          setModelPickerOpen(false);
                        }}
                      >
                        <span class="mono">{m}</span>
                        <Show when={(appState.modelBySession[sid()] ?? 'default') === m}>
                          <span class="mono">activo</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={permPickerOpen()}>
                <div class="slash-menu" role="dialog" aria-label="Política de permisos de sesión">
                  <div class="card-head">
                    <span class="card-kicker mono">PERMISOS DE SESIÓN</span>
                    <button type="button" class="icon-btn" onClick={() => setPermPickerOpen(false)}>×</button>
                  </div>
                  <For each={(['readonly', 'ask', 'auto', 'full'] as const)}>
                    {(mode) => (
                      <button
                        type="button"
                        class="slash-item"
                        onClick={() => {
                          void appActions.setSessionPermissionMode(sid(), mode);
                          setPermPickerOpen(false);
                        }}
                      >
                        <span class="mono">{mode}</span>
                        <Show when={(appState.permModeBySession[sid()] ?? 'ask') === mode}>
                          <span class="mono">activo</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={slashOpen() && slashSuggestions().length > 0}>
                <div class="slash-menu" role="listbox" aria-label="Comandos de barra">
                  <For each={slashSuggestions()}>
                    {(cmd) => (
                      <button
                        type="button"
                        role="option"
                        class="slash-item"
                        disabled={!cmd.ok}
                        onClick={() => {
                          setSlashOpen(false);
                          appActions.setDraft(sid(), '');
                          cmd.fn();
                        }}
                      >
                        <strong class="mono">{cmd.l}</strong>
                        <span class="muted">{cmd.desc}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={chips().length > 0}>
                <div class="chip-bar">
                  <For each={chips()}>
                    {(chip, idx) => (
                      <span class="chip mono">
                        <Show when={chip.preview}>
                          <img class="chip-thumb" src={chip.preview} alt={chip.label} />
                        </Show>
                        <span>{chip.label}</span>
                        <button
                          type="button"
                          class="chip-rm"
                          aria-label={`Quitar ${chip.label}`}
                          onClick={() => {
                            const next = chips().filter((_, i) => i !== idx());
                            appActions.setChips(sid(), next);
                          }}
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={atItems().length > 0}>
                <div class="e3-at" role="listbox" aria-label="Referencias del proyecto">
                  <For each={atItems()}>
                    {(item) => (
                      <button
                        type="button"
                        role="option"
                        onClick={() => pickAtItem(sid(), item.value)}
                      >
                        <span class="k">{item.kind}</span>
                        <span>{item.label}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <div class={`composer inst ${appState.sendErrBySession[sid()] ? 'has-err' : ''}`}>
                <span class="c-screw tl" aria-hidden="true" />
                <span class="c-screw tr" aria-hidden="true" />
                <div class="ta-wrap">
                  <textarea
                    id={panelElementId(props.paneKey, 'composer', isActive())}
                    class="composer-input"
                    rows={2}
                    placeholder={isStreaming() ? 'Escribe para encolar el siguiente mensaje…' : 'Escribe a tu agente… (/ para comandos)'}
                    aria-label="Compositor de mensajes"
                    value={draft()}
                    onCompositionStart={() => setComposing(true)}
                    onCompositionEnd={() => setComposing(false)}
                    onInput={(e) => {
                      const val = e.currentTarget.value;
                      appActions.setDraft(sid(), val);
                      setSlashOpen(val.trimStart().startsWith('/'));
                    }}
                    onPaste={(e) => {
                      const files = Array.from(e.clipboardData?.files ?? []);
                      if (files.length) {
                        e.preventDefault();
                        void handleAttachFiles(files);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !composing()) {
                        e.preventDefault();
                        setSlashOpen(false);
                        void handleSend();
                      }
                    }}
                  />
                </div>
                <div class="cdeck">
                  <label class="key" title="Adjuntar archivos o imágenes">
                    <Icon name="paperclip" size={14} />
                    <input
                      type="file"
                      multiple
                      hidden
                      aria-label="Adjuntar archivos"
                      onChange={(e) => {
                        const files = Array.from(e.currentTarget.files ?? []);
                        e.currentTarget.value = '';
                        void handleAttachFiles(files);
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    class="key"
                    title="Modelo de sesión (/modelo)"
                    onClick={() => {
                      setPermPickerOpen(false);
                      setModelPickerOpen((v) => !v);
                    }}
                  >
                    <span class="mono">{appState.modelBySession[sid()] ?? 'default'}</span>
                  </button>

                  <button
                    type="button"
                    class="key"
                    title="Permisos de sesión (/permisos)"
                    onClick={() => {
                      setModelPickerOpen(false);
                      setPermPickerOpen((v) => !v);
                    }}
                  >
                    <span class="mono">{appState.permModeBySession[sid()] ?? 'ask'}</span>
                  </button>

                  {/* Retén de esfuerzo con muescas Contraluz VI */}
                  <div class="detent" role="radiogroup" aria-label="Nivel de esfuerzo">
                    <div class="d-track" aria-hidden="true" />
                    <For each={['Bajo', 'Medio', 'Alto', 'Máximo']}>
                      {(lvl) => (
                        <button
                          type="button"
                          role="radio"
                          aria-checked={(appState.effortBySession[sid()] ?? 'Medio') === lvl}
                          class={`d-stop ${(appState.effortBySession[sid()] ?? 'Medio') === lvl ? 'on' : ''}`}
                          onClick={() => appActions.setSessionEffort(sid(), lvl)}
                        >
                          <span>{lvl.slice(0, 3)}</span>
                        </button>
                      )}
                    </For>
                  </div>

                  <div class="grow" />

                  {renderBobina()}

                  <div class={`grille ${isStreaming() ? 'live' : ''}`} aria-hidden="true">
                    <i /><i /><i /><i /><i />
                    <i /><i /><i /><i /><i />
                  </div>

                  <Show when={isStreaming()}>
                    <button
                      type="button"
                      class="key"
                      onClick={() => {
                        const num = Number(sid());
                        if (Number.isFinite(num)) void sessions.interrupt(num);
                        appActions.finishStream(sid());
                      }}
                    >
                      <Icon name="stop" size={13} />
                      <span>Detener</span>
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="send-orb"
                    aria-label={isStreaming() ? 'Encolar mensaje' : 'Enviar mensaje'}
                    disabled={!draft().trim() && chips().length === 0}
                    onClick={() => void handleSend()}
                  >
                    <Icon name="send" size={15} />
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </Show>
    </div>
  );
};

const ChatSplitTree: Component<{ node: ChatNode }> = (props) => {
  const splitNode = createMemo(() => (props.node.kind === 'split' ? props.node : null));
  return (
    <Show
      when={splitNode()}
      fallback={
        <ChatPaneView
          paneKey={props.node.key}
          sessionId={props.node.kind === 'chat' ? props.node.session : null}
        />
      }
    >
      {(split) => (
        <div
          class={`chat-split chat-split-${split().direction}`}
          style={{ '--split-ratio': `${split().ratio}%` }}
        >
          <div class="chat-split-slot first">
            <ChatSplitTree node={split().first} />
          </div>
          <div class="chat-split-slot second">
            <ChatSplitTree node={split().second} />
          </div>
        </div>
      )}
    </Show>
  );
};

const CorrederaDrawer: Component = () => {
  let monacoInitCount = 0;
  let fallbackTextarea: HTMLTextAreaElement | null = null;
  let monacoEditor: { getValue: () => string; setValue: (v: string) => void; dispose: () => void } | null = null;
  let setEditorLanguage: ((lang: string) => void) | null = null;
  let syncingFromStore = false;

  // Sincronizar reactivamente el contenido y lenguaje cuando cambia `appState.openFile`
  createEffect(() => {
    const file = appState.openFile;
    const nextVal = file?.content ?? '';
    const nextLang = file?.language ?? 'plaintext';
    if (monacoEditor) {
      if (monacoEditor.getValue() !== nextVal) {
        syncingFromStore = true;
        monacoEditor.setValue(nextVal);
        syncingFromStore = false;
      }
      setEditorLanguage?.(nextLang);
    } else if (fallbackTextarea && fallbackTextarea.value !== nextVal) {
      fallbackTextarea.value = nextVal;
    }
  });

  const mountMonaco = (el: HTMLDivElement) => {
    monacoInitCount += 1;
    el.dataset.monacoInitCount = String(monacoInitCount);
    const textarea = document.createElement('textarea');
    textarea.className = 'monaco-fallback mono';
    textarea.setAttribute('aria-label', 'Editor de código');
    textarea.value = appState.openFile?.content ?? '';
    textarea.addEventListener('input', () => {
      appActions.updateOpenFileContent(textarea.value);
    });
    fallbackTextarea = textarea;
    el.appendChild(textarea);

    // Intento lazy de Monaco real; si no está disponible en entorno headless mínimo, conserva el editor ligero.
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
        setEditorLanguage = (lang: string) => {
          const m = editorHandle.getModel();
          if (m) monacoMod.monaco.editor.setModelLanguage(m, lang);
        };
        const changeSub = editorHandle.onDidChangeModelContent(() => {
          if (!syncingFromStore) {
            appActions.updateOpenFileContent(editorHandle.getValue());
          }
        });
        textarea.remove();
        fallbackTextarea = null;
        disposeEditor = () => {
          changeSub.dispose();
          monacoEditor = null;
          setEditorLanguage = null;
          editorHandle.dispose();
        };
      } catch {
        // Mantener editor ligero accesible
      }
    })();

    return () => {
      disposed = true;
      disposeEditor?.();
      fallbackTextarea = null;
      textarea.remove();
    };
  };

  const [studioViewport, setStudioViewport] = createSignal<'1440×900' | '960×700' | '390×844'>('1440×900');
  const [studioRegion, setStudioRegion] = createSignal<{ x: number; y: number; w: number; h: number } | null>(null);
  const [studioBrief, setStudioBrief] = createSignal('');
  const [selectedScreenId, setSelectedScreenId] = createSignal<number | null>(null);
  let dragOrigin: { x: number; y: number } | null = null;

  const tabs: { id: Exclude<CorrederaTab, 'closed'>; label: string; icon: IconName }[] = [
    { id: 'files', label: 'Archivos', icon: 'folder' },
    { id: 'diff', label: 'Entrega', icon: 'diff' },
    { id: 'studio', label: 'Studio', icon: 'studio' },
    { id: 'spec', label: 'Spec', icon: 'spec' },
    { id: 'team', label: 'Telar', icon: 'team' },
  ];

  const projectSessions = createMemo(() => Object.values(appState.sessions));

  return (
    <aside class="corredera" id="lens" aria-label="Banco de herramientas" hidden={appState.corredera === 'closed'}>
      <div class="lens-bar">
        <For each={tabs}>
          {(t) => {
            const active = () => appState.corredera === t.id;
            return (
              <button
                type="button"
                class={`bk ${active() ? 'on' : ''}`}
                title={t.label}
                aria-pressed={active()}
                onClick={() => appActions.setCorredera(t.id)}
              >
                <span class="bk-led" aria-hidden="true" />
                <Icon name={t.icon} size={15} />
                <span class="bk-l">{t.label}</span>
              </button>
            );
          }}
        </For>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          class="icon-btn"
          aria-label="Cerrar banco"
          onClick={() => appActions.setCorredera('closed')}
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      <div class="corredera-body">
        <div class="corredera-pane" hidden={appState.corredera !== 'files'}>
          <div class="file-list">
            <For each={appState.workspaceFiles}>
              {(entry) => (
                <button
                  type="button"
                  class="file-row"
                  onClick={() => {
                    if (!entry.dir) void appActions.openFileInEditor(entry.path);
                  }}
                >
                  <Icon name={entry.dir ? 'folder' : 'file'} size={13} />
                  <span class="mono">{entry.name}</span>
                </button>
              )}
            </For>
          </div>
          <div class="monaco-wrap">
            <Show when={appState.openFile}>
              {(f) => (
                <div class="monaco-bar mono">
                  <span>{f().path.split('/').pop()}</span>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => void appActions.saveOpenFile(f().content)}
                  >
                    Guardar
                  </button>
                </div>
              )}
            </Show>
            <ImperativeHost id="filigranas-monaco-host" class="monaco-host" onAttach={mountMonaco} />
          </div>
        </div>

        <div class="corredera-pane" hidden={appState.corredera !== 'diff'}>
          {/* Banner de estado del Gate (evolucion3.js §15) */}
          <div class={`e3-dlv ${(appState.gitStatus?.changes?.length ?? 0) === 0 ? 'ok' : ''}`} role="status">
            <Icon name={(appState.gitStatus?.changes?.length ?? 0) === 0 ? 'check' : 'shield'} size={15} />
            <div style={{ flex: 1 }}>
              <strong>
                {(appState.gitStatus?.changes?.length ?? 0) === 0
                  ? 'Árbol limpio · listo para integrar'
                  : `${appState.gitStatus?.changes.length} archivo(s) con cambios en ${appState.gitStatus?.branch ?? 'rama actual'}`}
              </strong>
              <p class="muted" style={{ margin: '2px 0 0', 'font-size': '11.5px' }}>
                Publicar o fusionar sigue siendo siempre tu decisión explícita.
              </p>
            </div>
          </div>

          {/* Cadena visual de Entrega: Cambios → Tests → Commits → PR → CI → Integración */}
          <div class="delivery-chain" aria-label="Cadena de entrega">
            <div class={`delivery-step ${(appState.gitStatus?.changes?.length ?? 0) > 0 ? 'active' : 'done'}`}>
              <span class={`led ${(appState.gitStatus?.changes?.length ?? 0) > 0 ? 'dec' : 'ok'}`} />
              <span>Cambios</span>
            </div>
            <div class="delivery-step done">
              <span class="led ok" />
              <span>Tests</span>
            </div>
            <div class={`delivery-step ${appState.larryPlan ? 'active' : ''}`}>
              <span class={`led ${appState.larryPlan ? 'run' : ''}`} />
              <span>Commits</span>
            </div>
            <div class="delivery-step">
              <span class="led" />
              <span>PR</span>
            </div>
            <div class="delivery-step">
              <span class="led" />
              <span>CI</span>
            </div>
            <div class="delivery-step">
              <span class="led" />
              <span>Integrar</span>
            </div>
          </div>

          <div class="row-actions">
            <button
              type="button"
              class="btn"
              onClick={() => void appActions.proposeLarryCommits()}
            >
              Proponer commits (Larry)
            </button>
            <Show when={appState.larryPlan}>
              <button
                type="button"
                class="btn primary"
                onClick={() => void appActions.applyLarryCommits()}
              >
                Crear commits ({appState.larryPlan?.commits.length ?? 0})
              </button>
            </Show>
          </div>
          <Show when={appState.larryPlan}>
            {(plan) => (
              <div class="card">
                <div class="card-kicker mono">PLAN LARRY · {plan().branch}</div>
                <For each={plan().commits}>
                  {(c) => (
                    <div class="mono">
                      <strong>{c.message}</strong> ({c.files.length} archivos)
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>
          <Show
            when={(appState.gitStatus?.changes?.length ?? 0) > 0}
            fallback={<p class="muted">Árbol de trabajo limpio.</p>}
          >
            <div class="stack-sm">
              <For each={appState.gitStatus?.changes ?? []}>
                {(ch) => (
                  <button
                    type="button"
                    class="file-row"
                    onClick={() => void appActions.openFileDiff(ch.path)}
                  >
                    <span class="mono badge">{ch.status}</span>
                    <span class="mono">{ch.path}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
          <Show when={appState.activeDiffTexts}>
            {(diff) => {
              const rows = () => unifiedDiff(diff().old, diff().new).rows.slice(0, 200);
              return (
                <div class="diff-table mono" aria-label={`Diff de ${appState.activeDiffFile}`}>
                  <For each={rows()}>
                    {(r) => (
                      <div class={`diff-line ${r.type === 'added' ? 'add' : r.type === 'removed' ? 'del' : ''}`}>
                        <span class="diff-ln">{r.original ?? ''}</span>
                        <span class="diff-ln">{r.modified ?? ''}</span>
                        <span>{r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' '}{r.text}</span>
                      </div>
                    )}
                  </For>
                </div>
              );
            }}
          </Show>
        </div>

        <div class="corredera-pane" hidden={appState.corredera !== 'studio'}>
          <div class="card-head">
            <span class="card-kicker mono">LIENZO STUDIO</span>
            <div class="seg">
              {(['1440×900', '960×700', '390×844'] as const).map((vp) => (
                <button
                  type="button"
                  class={studioViewport() === vp ? 'on' : ''}
                  onClick={() => setStudioViewport(vp)}
                >
                  {vp}
                </button>
              ))}
            </div>
          </div>

          <div
            class="studio-stage"
            role="application"
            aria-label="Lienzo interactivo de anotación Studio (arrastra para marcar región)"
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
            onPointerUp={() => { dragOrigin = null; }}
          >
            <div class="mono muted" style={{ padding: '8px 10px' }}>
              Viewport {studioViewport()} · Arrastra sobre el lienzo para acotar una región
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

          <Show when={studioRegion()}>
            {(reg) => (
              <div class="row-actions" style={{ 'justify-content': 'space-between', 'align-items': 'center' }}>
                <span class="mono muted" style={{ 'font-size': '11px' }}>
                  Región: x={reg().x}, y={reg().y} · {reg().w}×{reg().h}px
                </span>
                <button
                  type="button"
                  class="btn-link"
                  onClick={() => setStudioRegion(null)}
                >
                  Limpiar región
                </button>
              </div>
            )}
          </Show>

          <form
            class="stack-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!studioBrief().trim()) return;
              const reg = studioRegion();
              const note = reg
                ? `[Studio ${studioViewport()} · región ${reg.x},${reg.y} ${reg.w}×${reg.h}]: ${studioBrief().trim()}`
                : `[Studio ${studioViewport()}]: ${studioBrief().trim()}`;
              const activeSid = Object.keys(appState.sessions)[0];
              if (activeSid) {
                appActions.setDraft(activeSid, note);
                appActions.pushToast('Brief visual insertado en el compositor', 'ok');
              } else {
                appActions.pushToast('Abre una sesión en Workbench para enviar el brief', 'warn');
              }
              setStudioBrief('');
            }}
          >
            <input
              type="text"
              class="field-input"
              placeholder="Indica el ajuste visual para esta región…"
              value={studioBrief()}
              onInput={(e) => setStudioBrief(e.currentTarget.value)}
            />
            <button type="submit" class="btn primary">Enviar brief al agente</button>
          </form>

          <Show when={appState.studioScreens.length > 0}>
            <div class="stack-sm">
              <div class="card-kicker mono">PANTALLAS REGISTRADAS ({appState.studioScreens.length})</div>
              <For each={appState.studioScreens}>
                {(scr) => (
                  <button
                    type="button"
                    class={`krow ${selectedScreenId() === scr.id ? 'sel' : ''}`}
                    onClick={() => setSelectedScreenId(scr.id)}
                  >
                    <Icon name="studio" size={14} />
                    <span class="krow-main">
                      <span class="tt">{scr.name}</span>
                      <span class="sb mono">{scr.url}</span>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        <div class="corredera-pane" hidden={appState.corredera !== 'spec'}>
          <Show
            when={appState.engineeringSnapshot}
            fallback={<p class="muted">Sin especificación viva en este proyecto.</p>}
          >
            {(snap) => (
              <div class="stack-sm">
                <div class="mono muted">Modo: {snap().workspace.mode}</div>
                <For each={snap().requirements}>
                  {(req) => (
                    <div class="card">
                      <strong>{req.title}</strong>
                      <p class="muted">{req.definitionStatus}</p>
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>
        </div>
        <div class="corredera-pane" hidden={appState.corredera !== 'team'}>
          <div class="stack-sm">
            <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
              <span class="mono muted" style={{ 'font-size': '10.5px', 'letter-spacing': '0.12em' }}>
                TELAR · {appState.gitStatus?.branch ?? 'LOCAL'}
              </span>
              <button
                type="button"
                class="btn-link"
                onClick={() => appActions.toggleConsoleDrawer('objetivo')}
              >
                Ajustar política en consola
              </button>
            </div>

            <svg class="tm-svg" viewBox="0 0 560 220" role="img" aria-label="Telar de agentes del proyecto">
              <For
                each={
                  projectSessions().length > 0
                    ? projectSessions().slice(0, 4).map((s) => ({
                        id: String(s.id),
                        who: s.title || `Sesión #${s.id}`,
                        role: s.engine,
                        state: appState.streamingBySession[String(s.id)]
                          ? 'run'
                          : (appState.permissionsBySession[String(s.id)]?.length ?? 0) > 0
                            ? 'perm'
                            : 'idle',
                      }))
                    : [
                        { id: 'pm', who: 'Project Manager', role: 'Coordina', state: 'idle' },
                        { id: 'impl', who: 'Agente local', role: 'Listo para encargo', state: 'idle' },
                      ]
                }
              >
                {(lane, idx) => {
                  const y = () => 34 + idx() * 46;
                  const pathD = () => {
                    const pts: string[] = [`M 135 ${y()}`];
                    for (let k = 1; k <= 18; k += 1) {
                      const x = 135 + (k * 395) / 18;
                      const dy = lane.state === 'run' ? Math.sin(k * 1.25) * 2.5 : 0;
                      pts.push(`L ${x.toFixed(1)} ${(y() + dy).toFixed(1)}`);
                    }
                    return pts.join(' ');
                  };
                  return (
                    <g
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        if (lane.id !== 'pm' && lane.id !== 'impl') {
                          appActions.openSessionInWorkbench(lane.id);
                        }
                      }}
                    >
                      <text class="tm-who" x="10" y={y() - 3}>
                        {lane.who.slice(0, 18)}
                      </text>
                      <text class="tm-role" x="10" y={y() + 10}>
                        {lane.role} · {lane.state}
                      </text>
                      <path class={`tm-th st-${lane.state}`} d={pathD()} />
                      <g class={`tm-k ${lane.state === 'perm' ? 'k-decide' : 'k-ok'}`} transform={`translate(340,${y()})`}>
                        <Show when={lane.state === 'perm'} fallback={<circle r="4" />}>
                          <path d="M0 -6 6 0 0 6 -6 0z" />
                        </Show>
                        <text y="-10">{lane.state === 'run' ? 'en curso' : lane.state === 'perm' ? 'permiso' : 'listo'}</text>
                      </g>
                    </g>
                  );
                }}
              </For>
              <line class="tm-now" x1="485" y1="12" x2="485" y2="200" />
              <text class="tm-nowl" x="480" y="212">ahora</text>
            </svg>
          </div>
        </div>
      </div>
    </aside>
  );
};

const COMPOSITIONS: { id: CompositionId; label: string; key: string }[] = [
  { id: 'conversacion', label: 'Conversación', key: '⌥1' },
  { id: 'revision', label: 'Revisión', key: '⌥2' },
  { id: 'supervision', label: 'Supervisión', key: '⌥3' },
  { id: 'codigo', label: 'Código', key: '⌥4' },
  { id: 'studio', label: 'Studio', key: '⌥5' },
];

export const WorkbenchView: Component = () => {
  const projectSessions = createMemo(() => Object.values(appState.sessions));

  return (
    <section class="view workbench-view" aria-label="Workbench">
      {/* Franja del objetivo Contraluz VI (composiciones ⌥1–⌥5, AUTO, Focus, carrete de agentes) */}
      <div class="e3-strip">
        <div class="e3-comp" role="group" aria-label="Composición del Workspace">
          <For each={COMPOSITIONS}>
            {(c) => (
              <button
                type="button"
                class={appState.composition === c.id ? 'on' : ''}
                title={`${c.label} (${c.key})`}
                onClick={() => appActions.setComposition(c.id)}
              >
                <span class="ec-led" aria-hidden="true" />
                <span>{c.label}</span>
              </button>
            )}
          </For>
        </div>

        <button
          type="button"
          class={`e3-auto ${appState.autoComp ? 'on' : ''}`}
          aria-pressed={appState.autoComp}
          title="Composición adaptativa"
          onClick={() => appActions.toggleAutoComp()}
        >
          <i aria-hidden="true" />
          <span>AUTO</span>
        </button>

        <Show when={projectSessions().length > 0}>
          <div class="e3-reel" aria-label="Agentes del proyecto">
            <For each={projectSessions().slice(0, 5)}>
              {(s) => {
                const st = () =>
                  appState.streamingBySession[String(s.id)]
                    ? 'st-run'
                    : (appState.permissionsBySession[String(s.id)]?.length ?? 0) > 0
                      ? 'st-perm'
                      : 'st-idle';
                return (
                  <button
                    type="button"
                    class={`rl ${st()}`}
                    title={`${s.title || `Sesión #${s.id}`} · ${s.engine}`}
                    onClick={() => appActions.openSessionInWorkbench(String(s.id))}
                  >
                    <ProviderLogo provider={s.engine} size={13} />
                    <i aria-hidden="true" />
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <span style={{ flex: 1 }} />

        <button
          type="button"
          class={`e3-focusb ${appState.focusMode ? 'on' : ''}`}
          aria-pressed={appState.focusMode}
          title="Modo Focus (reorganiza el Workspace para una sesión larga)"
          onClick={() => appActions.toggleFocusMode()}
        >
          <Icon name="focus" size={13} />
          <span>Focus</span>
        </button>
      </div>

      <div class="wb-grid">
        <div class="wb-panes">
          <ChatSplitTree node={appState.chatLayout.root} />
        </div>
        <CorrederaDrawer />
      </div>
    </section>
  );
};
