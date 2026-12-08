// Hilo de conversación Filigranas Next (.reading > .scroll > .column · 680px):
// Cabecera Instrument Serif, mensajes limpios con código/Markdown, herramientas desplegables,
// permisos en línea (.callout.perm), streaming (.caret) y navegador vertical (.thread).
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, type Component } from 'solid-js';
import type { StreamTurnItem } from '../../ui/components/StreamTurnList';
import { appActions, appState } from '../store';
import { NextIcon } from './NextIcons';
import { NextThreadNav } from './NextThreadNav';

export interface NextConversationProps {
  sessionId: string | null;
  onOpenModule: (mod: string) => void;
}

/** Renderiza texto con bloques ```código``` e `inline code` de forma segura y declarativa. */
const MessageBody: Component<{ text: string; streaming?: boolean }> = (props) => {
  const segments = createMemo(() => {
    const out: { kind: 'text' | 'code'; content: string; lang?: string }[] = [];
    const src = props.text ?? '';
    const re = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) out.push({ kind: 'text', content: src.slice(last, m.index) });
      out.push({ kind: 'code', lang: m[1] || undefined, content: m[2] });
      last = m.index + m[0].length;
    }
    if (last < src.length) out.push({ kind: 'text', content: src.slice(last) });
    return out;
  });

  const renderInline = (text: string) => {
    const parts = text.split(/(`[^`\n]+`)/g);
    return (
      <For each={parts}>
        {(part) =>
          part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
            <code>{part.slice(1, -1)}</code>
          ) : (
            part
          )
        }
      </For>
    );
  };

  return (
    <div class="msg-body">
      <For each={segments()}>
        {(seg) =>
          seg.kind === 'code' ? (
            <pre>
              <code>{seg.content}</code>
            </pre>
          ) : (
            renderInline(seg.content)
          )
        }
      </For>
      <Show when={props.streaming}>
        <span class="caret" aria-hidden="true" />
      </Show>
    </div>
  );
};

const ToolActionsBlock: Component<{ logs: string[] }> = (props) => {
  const [open, setOpen] = createSignal(false);
  return (
    <div class="tools">
      <button
        type="button"
        class="tools-sum"
        aria-expanded={open()}
        onClick={() => setOpen((v) => !v)}
      >
        <span class="tools-glyphs">
          <NextIcon name="read" size={13} />
          <NextIcon name="edit" size={13} />
          <NextIcon name="run" size={13} />
        </span>
        <span>
          {props.logs.length} {props.logs.length === 1 ? 'acción' : 'acciones'}
        </span>
      </button>

      <Show when={open()}>
        <ul class="tools-list">
          <For each={props.logs}>
            {(line) => (
              <li>
                <NextIcon name="run" size={13} />
                <span class="path">{line}</span>
                <span class="tdetail" />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
};

export const NextConversation: Component<NextConversationProps> = (props) => {
  let scrollEl: HTMLDivElement | undefined;
  const [visibleRange, setVisibleRange] = createSignal<[number, number]>([0, 0]);
  const [permScopes, setPermScopes] = createSignal<Record<string, 'once' | 'session'>>({});

  const session = createMemo(() => (props.sessionId ? appState.sessions[props.sessionId] ?? null : null));
  const turns = createMemo<StreamTurnItem[]>(() =>
    props.sessionId ? appState.turnsBySession[props.sessionId] ?? [] : [],
  );
  const perms = createMemo(() =>
    props.sessionId ? appState.permissionsBySession[props.sessionId] ?? [] : [],
  );
  const isStreaming = () => (props.sessionId ? Boolean(appState.streamingBySession[props.sessionId]) : false);

  const updateVisibleRange = () => {
    if (!scrollEl) return;
    const nodes = Array.from(scrollEl.querySelectorAll<HTMLElement>('.msg[data-id]'));
    const top = scrollEl.scrollTop;
    const bot = top + scrollEl.clientHeight;
    let first = -1;
    let last = 0;
    nodes.forEach((el, idx) => {
      const y = el.offsetTop;
      if (y + el.offsetHeight > top && y < bot) {
        if (first < 0) first = idx;
        last = idx;
      }
    });
    setVisibleRange([Math.max(first, 0), last]);
  };

  const jumpToTurn = (turnId: string) => {
    if (!scrollEl) return;
    const el = scrollEl.querySelector<HTMLElement>(`[data-id="${CSS.escape(turnId)}"]`);
    if (!el) return;
    scrollEl.scrollTo({ top: Math.max(0, el.offsetTop - 72), behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  };

  let prevSessionKey = '';
  createEffect(() => {
    const sid = props.sessionId ?? '';
    const count = turns().length;
    const lastText = turns()[count - 1]?.text ?? '';
    void lastText;
    queueMicrotask(() => {
      if (!scrollEl) return;
      const nearBottom = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 260;
      if (sid !== prevSessionKey || nearBottom) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
      prevSessionKey = sid;
      updateVisibleRange();
    });
  });

  onMount(() => {
    if (!scrollEl) return;
    const ro = new ResizeObserver(updateVisibleRange);
    ro.observe(scrollEl);
    const onAltNav = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const list = turns();
      if (!list.length) return;
      e.preventDefault();
      const cur = visibleRange()[0];
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const next = Math.max(0, Math.min(list.length - 1, cur + delta));
      jumpToTurn(list[next].id);
    };
    window.addEventListener('keydown', onAltNav);
    onCleanup(() => {
      ro.disconnect();
      window.removeEventListener('keydown', onAltNav);
    });
  });

  const activeProject = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject) ?? null,
  );

  return (
    <div class="reading">
      <div
        ref={scrollEl}
        class="scroll"
        onScroll={(e) => {
          updateVisibleRange();
          if (props.sessionId) appActions.setScrollPosition(props.sessionId, e.currentTarget.scrollTop);
        }}
      >
        <div class="column">
          <Show
            when={session()}
            fallback={
              <div class="session-head" style={{ 'padding-top': '10vh' }}>
                <h1>{activeProject()?.name ?? 'Filigranas'}</h1>
                <p>
                  {appState.gitStatus?.branch ? `rama ${appState.gitStatus.branch} · ` : ''}
                  Selecciona una sesión o empieza una nueva conversación.
                </p>
                <div style={{ display: 'flex', gap: '8px', 'margin-top': '22px', 'flex-wrap': 'wrap' }}>
                  <button
                    type="button"
                    class="btn solid"
                    onClick={() => void appActions.createSession('claude')}
                  >
                    <NextIcon name="plus" size={14} />
                    <span>Nueva conversación</span>
                  </button>
                  <button
                    type="button"
                    class="btn subtle"
                    onClick={() => props.onOpenModule('pm')}
                  >
                    <span>Ver plan y tareas</span>
                  </button>
                  <button
                    type="button"
                    class="btn quiet"
                    onClick={() => props.onOpenModule('brain')}
                  >
                    <span>Abrir Brain</span>
                  </button>
                </div>
              </div>
            }
          >
            {(sess) => (
              <>
                <header class="session-head">
                  <h1>{sess().name || sess().title || `Sesión #${sess().id}`}</h1>
                  <p>
                    {sess().engine}
                    {' · '}
                    {appState.modelBySession[String(sess().id)] ?? 'default'}
                    {' · '}
                    {turns().length} {turns().length === 1 ? 'mensaje' : 'mensajes'}
                  </p>
                </header>

                <Show
                  when={turns().length > 0}
                  fallback={
                    <p style={{ color: 'var(--ink3)', 'font-size': '14px' }}>
                      Escribe abajo para empezar. Usa <code>@</code> para referenciar archivos o Brain y <code>/</code> para comandos.
                    </p>
                  }
                >
                  <For each={turns()}>
                    {(turn, idx) => {
                      const isLast = () => idx() === turns().length - 1;
                      const isMe = () => turn.role === 'user';
                      return (
                        <article
                          class={`msg ${isMe() ? 'me' : ''}`}
                          data-id={turn.id}
                        >
                          <Show when={!isMe()}>
                            <div class="msg-who">
                              <span class="who">{turn.author}</span>
                              <Show when={Boolean(turn.code) && !(isLast() && isStreaming())}>
                                <span class="mile-tag">Verificado</span>
                              </Show>
                            </div>
                          </Show>

                          <MessageBody text={turn.text} streaming={Boolean(isLast() && isStreaming() && !isMe())} />

                          <Show when={turn.code}>
                            {(code) => <ToolActionsBlock logs={code().split('\n').filter(Boolean)} />}
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </Show>

                {/* Permisos pendientes en línea (.callout.perm) */}
                <For each={perms()}>
                  {(perm) => {
                    const scope = () => permScopes()[perm.requestId] ?? perm.scope;
                    return (
                      <div class="callout perm" role="region" aria-label={`Autorizar ${perm.toolName}`}>
                        <NextIcon name="shield" size={17} />
                        <div>
                          <strong>{perm.toolName}</strong>
                          <span class="mono">{perm.summary}</span>
                        </div>
                        <div class="perm-actions">
                          <select
                            class="next-select"
                            style={{ width: 'auto', height: '28px', padding: '0 8px', 'font-size': '12px' }}
                            value={scope()}
                            onChange={(e) =>
                              setPermScopes((prev) => ({
                                ...prev,
                                [perm.requestId]: e.currentTarget.value as 'once' | 'session',
                              }))
                            }
                          >
                            <option value="once">Una vez</option>
                            <option value="session">Esta sesión</option>
                          </select>
                          <button
                            type="button"
                            class="btn quiet"
                            onClick={() =>
                              void appActions.respondPermission(String(sess().id), perm.requestId, false, scope())
                            }
                          >
                            Denegar
                          </button>
                          <button
                            type="button"
                            class="btn solid"
                            onClick={() =>
                              void appActions.respondPermission(String(sess().id), perm.requestId, true, scope())
                            }
                          >
                            <span>Permitir</span>
                            <kbd>↩</kbd>
                          </button>
                        </div>
                      </div>
                    );
                  }}
                </For>

                {/* Error de envío si existe */}
                <Show when={appState.sendErrBySession[String(sess().id)]}>
                  {(err) => (
                    <div class="callout bad" role="alert">
                      <NextIcon name="alert" size={17} />
                      <div>
                        <strong>No se pudo enviar el mensaje</strong>
                        <span>{err()}</span>
                      </div>
                    </div>
                  )}
                </Show>
              </>
            )}
          </Show>
        </div>
      </div>

      <NextThreadNav
        turns={turns()}
        visibleRange={visibleRange()}
        onJump={jumpToTurn}
      />
    </div>
  );
};
