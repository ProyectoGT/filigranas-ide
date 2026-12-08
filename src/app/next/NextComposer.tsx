// Compositor Filigranas Next (.dock > .composer > .composer-box):
// Multimodal (adjuntos/imágenes + validación de visión), cola editable/reordenable/cancelable,
// sugerencias @ (archivos, Brain, Spec) y / (comandos), selector de modelo/esfuerzo/permisos y terminal.
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { sessions, type ChatAttachment, type MessageBlock } from '../../ipc';
import { validarAdjuntos, leerAdjunto } from '../../composerAttachments';
import { validateBlocksForAdapter } from '../../orderedComposer';
import { dispatchComposerSend, getSlashItems, type ComposerChip } from '../domain/slashCommands';
import { safeIpc } from '../ipcTyped';
import { appActions, appState } from '../store';
import { NextIcon } from './NextIcons';

const pendingSends = new Set<string>();

export interface NextComposerProps {
  sessionId: string | null;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onOpenModule: (mod: string) => void;
  inputRef?: (el: HTMLTextAreaElement) => void;
}

const MODELS = ['default', 'claude-sonnet-4-5', 'claude-opus-4-1', 'gpt-5-codex', 'gemini-2.5-pro'];
const EFFORTS = ['Bajo', 'Medio', 'Alto', 'Máximo'];
const PERMS = ['readonly', 'ask', 'auto', 'full'] as const;

export const NextComposer: Component<NextComposerProps> = (props) => {
  const [composing, setComposing] = createSignal(false);
  const [editingQueueId, setEditingQueueId] = createSignal<string | null>(null);
  const [editingQueueText, setEditingQueueText] = createSignal('');
  const [picker, setPicker] = createSignal<'model' | 'effort' | 'perm' | null>(null);

  const sid = () => props.sessionId;
  const draft = () => (sid() ? appState.drafts[sid()!] ?? '' : '');
  const chips = () => (sid() ? appState.chipsBySession[sid()!] ?? [] : []);
  const queue = () => (sid() ? appState.queuedBySession[sid()!] ?? [] : []);
  const isStreaming = () => (sid() ? Boolean(appState.streamingBySession[sid()!]) : false);
  const session = () => (sid() ? appState.sessions[sid()!] ?? null : null);

  const slashSuggestions = createMemo(() => {
    const id = sid();
    const text = draft().trim();
    if (!id || !text.startsWith('/')) return [];
    return getSlashItems(text, {
      sessionId: id,
      isStreaming: isStreaming(),
      onOpenModelMenu: () => setPicker('model'),
      onOpenPermMenu: () => setPicker('perm'),
      onStopStream: () => {
        const num = Number(id);
        if (Number.isFinite(num)) void sessions.interrupt(num);
        appActions.finishStream(id);
      },
      onInsertPrompt: (p) => appActions.setDraft(id, p),
      onToggleFocus: () => appActions.toggleFocusMode(),
      onToggleConsole: () => props.onToggleTerminal(),
    });
  });

  const atMatch = createMemo(() => {
    const m = draft().match(/(?:^|\s)@([^\s@]{0,32})$/);
    return m ? m[1].toLowerCase() : null;
  });

  const atItems = createMemo(() => {
    const q = atMatch();
    if (q === null) return [];
    const list: { kind: string; label: string; value: string }[] = [];
    for (const f of appState.workspaceFiles.slice(0, 24)) {
      list.push({ kind: f.dir ? 'dir' : 'archivo', label: f.name, value: `@${f.name}` });
    }
    for (const b of appState.brainEntries.slice(0, 12)) {
      list.push({ kind: 'Brain', label: b.title, value: `@BRAIN-${b.id}` });
    }
    for (const req of appState.engineeringSnapshot?.requirements ?? []) {
      list.push({ kind: 'Spec', label: req.title, value: `@REQ-${req.id}` });
    }
    return list
      .filter((it) => !q || it.label.toLowerCase().includes(q) || it.value.toLowerCase().includes(q))
      .slice(0, 8);
  });

  const handleAttachFiles = async (files: File[]) => {
    const id = sid();
    if (!id || !files.length) return;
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
      appActions.setChips(id, nextChips);
    } catch (err) {
      appActions.pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleSend = async () => {
    let id = sid();
    if (!id) {
      const created = await appActions.createSession('claude');
      if (!created) return;
      id = created;
    }

    if (isStreaming()) {
      const text = draft().trim();
      if (text) {
        appActions.enqueueMessage(id, text);
        appActions.setDraft(id, '');
        appActions.pushToast('Mensaje añadido a la cola', 'info');
      }
      return;
    }

    await dispatchComposerSend({
      sessionId: id,
      getDraft: (s) => appState.drafts[s] ?? '',
      setDraft: (s, text) => appActions.setDraft(s, text),
      getChips: (s) => appState.chipsBySession[s] ?? [],
      setChips: (s, next) => appActions.setChips(s, next),
      getSessionMeta: (s) => ({
        effort: appState.effortBySession[s] ?? 'Medio',
        engine: appState.sessions[s]?.engine ?? 'claude',
        model: appState.modelBySession[s],
      }),
      setSendError: (s, err) => appActions.setSendError(s, err),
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

  return (
    <div class="dock">
      <div class={`composer ${draft().trim() ? 'typing' : ''}`}>
        {/* Sugerencias @ */}
        <Show when={atItems().length > 0 && sid()}>
          <ul class="suggest" role="listbox" aria-label="Referencias">
            <For each={atItems()}>
              {(it) => (
                <li
                  onClick={() => {
                    const id = sid()!;
                    appActions.setDraft(id, draft().replace(/@[^\s@]{0,32}$/, `${it.value} `));
                  }}
                >
                  <NextIcon name={it.kind === 'Brain' ? 'brain' : 'read'} size={14} />
                  <span>{it.label}</span>
                  <em>{it.kind}</em>
                </li>
              )}
            </For>
          </ul>
        </Show>

        {/* Sugerencias / */}
        <Show when={slashSuggestions().length > 0 && sid()}>
          <ul class="suggest" role="listbox" aria-label="Comandos">
            <For each={slashSuggestions()}>
              {(cmd) => (
                <li
                  onClick={() => {
                    if (!cmd.ok) return;
                    appActions.setDraft(sid()!, '');
                    cmd.fn();
                  }}
                >
                  <NextIcon name="run" size={14} />
                  <span class="mono">{cmd.l}</span>
                  <em>{cmd.desc}</em>
                </li>
              )}
            </For>
          </ul>
        </Show>

        {/* Pickers ligeros (modelo / esfuerzo / permisos) */}
        <Show when={picker() && sid()}>
          <ul class="suggest" role="listbox" aria-label="Configuración de sesión">
            <Show when={picker() === 'model'}>
              <For each={MODELS}>
                {(m) => (
                  <li
                    class={(appState.modelBySession[sid()!] ?? 'default') === m ? 'on' : ''}
                    onClick={() => {
                      appActions.setSessionModel(sid()!, m);
                      setPicker(null);
                    }}
                  >
                    <NextIcon name="check" size={13} />
                    <span class="mono">{m}</span>
                    <em>modelo</em>
                  </li>
                )}
              </For>
            </Show>
            <Show when={picker() === 'effort'}>
              <For each={EFFORTS}>
                {(ef) => (
                  <li
                    class={(appState.effortBySession[sid()!] ?? 'Medio') === ef ? 'on' : ''}
                    onClick={() => {
                      appActions.setSessionEffort(sid()!, ef);
                      setPicker(null);
                    }}
                  >
                    <NextIcon name="check" size={13} />
                    <span>{ef}</span>
                    <em>esfuerzo</em>
                  </li>
                )}
              </For>
            </Show>
            <Show when={picker() === 'perm'}>
              <For each={PERMS}>
                {(pm) => (
                  <li
                    class={(appState.permModeBySession[sid()!] ?? 'ask') === pm ? 'on' : ''}
                    onClick={() => {
                      void appActions.setSessionPermissionMode(sid()!, pm);
                      setPicker(null);
                    }}
                  >
                    <NextIcon name="shield" size={13} />
                    <span class="mono">{pm}</span>
                    <em>permiso</em>
                  </li>
                )}
              </For>
            </Show>
          </ul>
        </Show>

        {/* Cola de mensajes pendientes */}
        <Show when={queue().length > 0 && sid()}>
          <div class="queue-strip" aria-label="Cola de mensajes">
            <For each={queue()}>
              {(item, idx) => (
                <div class="queue-item">
                  <Show
                    when={editingQueueId() === item.id}
                    fallback={<span class="grow">{item.text}</span>}
                  >
                    <input
                      class="next-input grow"
                      value={editingQueueText()}
                      onInput={(e) => setEditingQueueText(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          appActions.editQueuedMessage(sid()!, item.id, editingQueueText());
                          setEditingQueueId(null);
                        } else if (e.key === 'Escape') {
                          setEditingQueueId(null);
                        }
                      }}
                    />
                  </Show>
                  <button
                    type="button"
                    class="ghost"
                    disabled={idx() === 0}
                    title="Subir"
                    onClick={() => appActions.reorderQueuedMessage(sid()!, item.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    class="ghost"
                    disabled={idx() === queue().length - 1}
                    title="Bajar"
                    onClick={() => appActions.reorderQueuedMessage(sid()!, item.id, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    class="ghost"
                    title="Editar"
                    onClick={() => {
                      if (editingQueueId() === item.id) {
                        appActions.editQueuedMessage(sid()!, item.id, editingQueueText());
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
                    class="ghost"
                    title="Cancelar"
                    onClick={() => appActions.cancelQueuedMessage(sid()!, item.id)}
                  >
                    ×
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>

        {/* Adjuntos */}
        <Show when={chips().length > 0 && sid()}>
          <div class="chips-strip">
            <For each={chips()}>
              {(chip, idx) => (
                <span class="chip">
                  <Show when={chip.preview}>
                    <img class="chip-thumb" src={chip.preview} alt={chip.label} />
                  </Show>
                  <span>{chip.label}</span>
                  <button
                    type="button"
                    aria-label={`Quitar ${chip.label}`}
                    onClick={() => appActions.setChips(sid()!, chips().filter((_, i) => i !== idx()))}
                  >
                    ×
                  </button>
                </span>
              )}
            </For>
          </div>
        </Show>

        {/* Caja principal del compositor (.composer-box) */}
        <div class="composer-box">
          <textarea
            ref={props.inputRef}
            id="composer"
            rows={1}
            placeholder={
              isStreaming()
                ? 'Escribe para encolar el siguiente mensaje…'
                : 'Escribe, @ para referenciar, / para herramientas'
            }
            aria-label="Compositor de mensajes"
            value={draft()}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onInput={(e) => {
              const id = sid();
              if (id) appActions.setDraft(id, e.currentTarget.value);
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
                setPicker(null);
                void handleSend();
              } else if (e.key === 'Escape' && picker()) {
                e.preventDefault();
                setPicker(null);
              }
            }}
          />

          <Show
            when={isStreaming()}
            fallback={
              <button
                type="button"
                class="send"
                aria-label="Enviar"
                disabled={!draft().trim() && chips().length === 0}
                onClick={() => void handleSend()}
              >
                <NextIcon name="send" size={16} />
              </button>
            }
          >
            <button
              type="button"
              class="send stop"
              aria-label="Detener"
              title="Detener ejecución"
              onClick={() => {
                const id = sid();
                if (!id) return;
                const num = Number(id);
                if (Number.isFinite(num)) void sessions.interrupt(num);
                appActions.finishStream(id);
              }}
            >
              <NextIcon name="stop" size={15} />
            </button>
          </Show>
        </div>

        {/* Franja contextual silenciosa (.composer-ctx) */}
        <div class="composer-ctx">
          <label title="Adjuntar archivos o imágenes">
            <NextIcon name="paperclip" size={13} />
            <span>Adjuntar</span>
            <input
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? []);
                e.currentTarget.value = '';
                void handleAttachFiles(files);
              }}
            />
          </label>

          <Show when={sid()}>
            {(id) => (
              <>
                <button
                  type="button"
                  onClick={() => setPicker(picker() === 'model' ? null : 'model')}
                >
                  <span>{session()?.engine ?? 'claude'}</span>
                  <span>·</span>
                  <span class="mono">{appState.modelBySession[id()] ?? 'default'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPicker(picker() === 'effort' ? null : 'effort')}
                >
                  <span>{appState.effortBySession[id()] ?? 'Medio'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPicker(picker() === 'perm' ? null : 'perm')}
                >
                  <NextIcon name="shield" size={12} />
                  <span class="mono">{appState.permModeBySession[id()] ?? 'ask'}</span>
                </button>
              </>
            )}
          </Show>

          <button
            type="button"
            onClick={() => props.onToggleTerminal()}
            title="Terminal integrado (⌃`)"
          >
            <NextIcon name="terminal" size={13} />
            <span>{props.terminalOpen ? 'Ocultar terminal' : 'Terminal'}</span>
          </button>

          <span class="grow" />
          <span>
            <kbd>⇧⏎</kbd> salto
          </span>
        </div>
      </div>
    </div>
  );
};
