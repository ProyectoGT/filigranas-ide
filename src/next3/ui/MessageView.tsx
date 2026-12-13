import { For, Index, Show, createMemo, createSignal, createUniqueId, onCleanup } from 'solid-js';
import { htmlDePartes, partesDeMarkdown, type Parte } from '../../nucleo/markdown';
import { appActions } from '../../app/store';
import { openExternal } from '../../ipc';
import type { Message, Part, Session } from '../types';
import { Icon } from './Icon';
import './MessageView.css';

type CopyState = 'idle' | 'copied' | 'error';

/** Inverso exacto del escapado en `src/nucleo/markdown.ts` para copiar y pintar código como texto inerte. */
const unescapeCode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

/** Copia al portapapeles con fallback seguro a `execCommand` si falla `navigator.clipboard`. */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback seguro cuando el permiso o el contexto de portapapeles rechaza.
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-9999px';
  ta.style.left = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  try {
    ta.select();
    ta.setSelectionRange(0, text.length);
    return typeof document.execCommand === 'function' ? Boolean(document.execCommand('copy')) : false;
  } catch {
    return false;
  } finally {
    ta.remove();
    if (prevFocus && prevFocus.isConnected) prevFocus.focus({ preventScroll: true });
  }
}

function useCopyState() {
  const [state, setState] = createSignal<CopyState>('idle');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  onCleanup(clear);
  const trigger = async (text: string) => {
    clear();
    const ok = await copyToClipboard(text);
    setState(ok ? 'copied' : 'error');
    timer = setTimeout(() => {
      setState('idle');
      timer = undefined;
    }, 2200);
  };
  return { state, trigger };
}

function CopyGlyph() {
  return (
    <svg class="ico" width={13} height={13} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="7" y="7" width="9" height="9" rx="2" />
      <path d="M5 13H4.5A1.5 1.5 0 0 1 3 11.5v-7A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5V5" />
    </svg>
  );
}

function RetryGlyph() {
  return (
    <svg class="ico" width={13} height={13} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M16 10a6 6 0 1 1-1.76-4.24L16 7.5" />
      <path d="M16 3.5v4h-4" />
    </svg>
  );
}

export function Rich(p: { text: string }) {
  return <>{p.text.split(/(`[^`]+`)/).map(s => s.startsWith('`') ? <code>{s.slice(1, -1)}</code> : s)}</>;
}

function CodeBlock(p: { code: () => Extract<Parte, { code: unknown }>['code'] }) {
  const copy = useCopyState();
  const raw = createMemo(() => unescapeCode(p.code().src));
  const label = createMemo(() => p.code().lang || p.code().name || 'código');
  const statusText = () =>
    copy.state() === 'copied' ? 'Código copiado' : copy.state() === 'error' ? 'No se pudo copiar el código' : '';
  return (
    <div class="mv-code" data-lang={p.code().lang || undefined}>
      <div class="mv-code-head">
        <span class="mv-code-lang">{label()}</span>
        <button
          type="button"
          class="mv-act mv-code-copy"
          data-action="copy-code"
          data-copy-state={copy.state()}
          aria-label={copy.state() === 'copied' ? 'Código copiado' : copy.state() === 'error' ? 'No se pudo copiar el código' : 'Copiar bloque de código'}
          onClick={() => void copy.trigger(raw())}
        >
          <Show
            when={copy.state() === 'copied'}
            fallback={<Show when={copy.state() === 'error'} fallback={<CopyGlyph />}><Icon name="alert" size={13} /></Show>}
          >
            <Icon name="check" size={13} />
          </Show>
          <span>{copy.state() === 'copied' ? 'Copiado' : copy.state() === 'error' ? 'No se pudo copiar' : 'Copiar'}</span>
        </button>
        <span class="mv-sr" role="status" aria-live="polite">{statusText()}</span>
      </div>
      <pre class="mv-code-pre"><code>{raw()}</code></pre>
    </div>
  );
}

/** Respuesta del agente en Markdown. `partesDeMarkdown` escapa el HTML del mensaje; aquí sólo se pinta su salida. */
function Markdown(p: { text: string }) {
  const partes = createMemo(() => partesDeMarkdown(p.text));
  return (
    <div
      class="md"
      onClick={e => {
        const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-externo]');
        if (!link) return;
        e.preventDefault();
        void openExternal(link.href).catch(err => appActions.pushToast(String(err), 'error'));
      }}
    >
      <Index each={partes()}>
        {part => (
          <Show
            when={'code' in part()}
            fallback={<div class="mv-md-chunk" innerHTML={htmlDePartes([part()])} />}
          >
            <CodeBlock code={() => (part() as Extract<Parte, { code: unknown }>).code} />
          </Show>
        )}
      </Index>
    </div>
  );
}

export function FileTile(p: { part: Extract<Part, { kind: 'file' }>; onRemove?: () => void }) {
  return (
    <span class="file" classList={{ img: p.part.type === 'image' }}>
      <span class="file-ico"><Show when={p.part.preview} fallback={<Icon name={p.part.type} size={16} />}><img src={p.part.preview} alt="" /></Show></span>
      <span class="file-name">{p.part.name}</span>
      <span class="file-size">{p.part.size}</span>
      <Show when={p.onRemove}><button type="button" class="file-x" onClick={p.onRemove} aria-label="Quitar adjunto"><Icon name="close" size={12} /></button></Show>
    </span>
  );
}

function Reasoning(p: { text: string }) {
  const [open, setOpen] = createSignal(false);
  const panelId = createUniqueId();
  return (
    <div
      class="mv-reasoning"
      data-reasoning="true"
      onKeyDown={e => {
        if (e.key === 'Escape' && open()) setOpen(false);
      }}
    >
      <button
        type="button"
        class="mv-reasoning-toggle"
        aria-expanded={open()}
        aria-controls={panelId}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="sparkle" size={13} />
        <span>Razonamiento</span>
        <Icon name="chevron" size={13} class={'chev' + (open() ? ' up' : '')} />
      </button>
      <div id={panelId} class="collapse" classList={{ open: open() }} aria-hidden={!open()}>
        <div class="mv-reasoning-body">{p.text}</div>
      </div>
    </div>
  );
}

function Tools(p: { m: Message }) {
  const [open, setOpen] = createSignal(false);
  const panelId = createUniqueId();
  const tools = () => p.m.tools ?? [];
  const sum = () => tools().reduce((a, t) => ({ add: a.add + (t.diff?.add ?? 0), del: a.del + (t.diff?.del ?? 0) }), { add: 0, del: 0 });
  const icon = (k: string) => (k === 'search' ? 'search' : k);
  return (
    <div
      class="tools"
      onKeyDown={e => {
        if (e.key === 'Escape' && open()) setOpen(false);
      }}
    >
      <button
        type="button"
        class="tools-sum"
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
        aria-controls={panelId}
      >
        <span class="tools-glyphs"><For each={tools()}>{t => <Icon name={icon(t.kind)} size={14} class={t.status} />}</For></span>
        <span class="tools-sum-label">{tools().length === 1 ? tools()[0].label.split('/').pop() : tools().length + ' acciones'}</span>
        <Show when={sum().add + sum().del}><span class="diff"><b>+{sum().add}</b> <i>−{sum().del}</i></span></Show>
        <Show when={tools().some(t => t.status === 'failed')}><span class="tag bad">falló</span></Show>
        <Icon name="chevron" size={13} class={'chev' + (open() ? ' up' : '')} />
      </button>
      <div id={panelId} class="collapse" classList={{ open: open() }} aria-hidden={!open()}>
        <ul class="tools-list">
          <For each={tools()}>{t => (
            <li class={t.status} data-status={t.status}>
              <Icon name={icon(t.kind)} size={14} />
              <span class="path">{t.label}</span>
              <span class="tdetail">
                {t.detail ?? (t.diff ? `+${t.diff.add} −${t.diff.del}` : t.status === 'failed' ? 'falló' : t.status === 'running' ? 'en curso' : '')}
              </span>
            </li>
          )}</For>
        </ul>
      </div>
    </div>
  );
}

export interface MessageViewProps {
  m: Message;
  onPermission: (allow: boolean, scope?: 'once' | 'session') => void;
  sessionScope?: boolean;
  onBrain?: (id: string) => void;
  streaming?: boolean;
  thread?: Session;
  onThread?: (id: string) => void;
  reasoning?: string;
  onRetry?: (m: Message) => void;
}

export function MessageView(p: MessageViewProps) {
  const m = () => p.m;
  const copy = useCopyState();
  const reasoningText = createMemo(() => p.reasoning?.trim() ?? '');
  const copyableText = createMemo(() => {
    const msg = m();
    if (msg.text) return msg.text;
    if (msg.parts?.length) return msg.parts.map(pt => pt.kind === 'text' ? pt.text : pt.name).join(' ').trim();
    return '';
  });
  const showActions = createMemo(() => m().role !== 'user' && !p.streaming && (copyableText().length > 0 || Boolean(p.onRetry)));
  const copyStatusText = () =>
    copy.state() === 'copied' ? 'Mensaje copiado' : copy.state() === 'error' ? 'No se pudo copiar el mensaje' : '';

  return (
    <article class="msg" classList={{ me: m().role === 'user', streaming: p.streaming }} id={'msg-' + m().id} data-id={m().id}>
      <Show when={m().role !== 'user'}>
        <header class="msg-who">
          <span class="who">{m().author}</span>
          <Show when={m().milestone}><span class="mile-tag">{m().milestone}</span></Show>
          <Show when={m().brainRef}><button type="button" class="brain-ref" onClick={() => p.onBrain?.(m().brainRef!)} title="Guardado en Brain"><Icon name="graph" size={13} />Brain</button></Show>
        </header>
      </Show>
      <Show when={m().role !== 'user' && reasoningText().length > 0}>
        <Reasoning text={reasoningText()} />
      </Show>
      <Show when={m().parts} fallback={<Show when={m().text || p.streaming}><div class="msg-body"><Show when={m().role !== 'user'} fallback={<Rich text={m().text} />}><Markdown text={m().text} /></Show><Show when={p.streaming}><span class="caret" /></Show></div></Show>}>
        <div class="msg-body parts">
          <For each={m().parts}>{part => part.kind === 'text' ? <span>{part.text} </span> : <FileTile part={part} />}</For>
        </div>
      </Show>
      <Show when={m().tools?.length}><Tools m={m()} /></Show>
      <Show when={m().thread}>{t => (
        <button type="button" class="thread-link" onClick={() => p.onThread?.(t().id)}>
          <span class="tl-branch" /><span class={'mark mark-' + (p.thread?.state ?? 'idle')} />
          <b>{t().title}</b><span>{t().agent}</span>
          <em>{({ running: 'trabajando', waiting: 'espera tu decisión', error: 'error', done: 'terminado', idle: 'en reposo' } as any)[p.thread?.state ?? 'idle']}</em>
          <Show when={p.thread?.unread}><span class="unread">{p.thread!.unread}</span></Show>
        </button>
      )}</Show>
      <Show when={m().error}>{e => (
        <div class="callout bad" role="alert"><Icon name="alert" size={16} /><div><strong>{e().title}</strong><span>{e().detail}</span></div></div>
      )}</Show>
      <Show when={m().permission}>{perm => (
        <div class="callout perm" classList={{ settled: perm().status !== 'pending' }}>
          <Icon name="shield" size={16} />
          <div><strong>{perm().action}</strong><span class="path">{perm().target}</span></div>
          <Show when={perm().status === 'pending'} fallback={<span class={'tag ' + (perm().status === 'allowed' ? 'ok' : 'bad')}>{perm().status === 'allowed' ? 'Permitido' : 'Denegado'}</span>}>
            <div class="perm-actions">
              <button type="button" class="btn quiet" onClick={() => p.onPermission(false)}>Denegar</button>
              <Show when={p.sessionScope}><button type="button" class="btn quiet" onClick={() => p.onPermission(true, 'session')}>Para la sesión</button></Show>
              <button type="button" class="btn solid" onClick={() => p.onPermission(true)}>Permitir</button>
            </div>
          </Show>
        </div>
      )}</Show>
      <Show when={showActions()}>
        <div class="mv-actions" data-active={copy.state() !== 'idle' ? 'true' : undefined}>
          <Show when={copyableText().length > 0}>
            <button
              type="button"
              class="mv-act"
              data-action="copy-message"
              data-copy-state={copy.state()}
              aria-label={copy.state() === 'copied' ? 'Mensaje copiado' : copy.state() === 'error' ? 'No se pudo copiar el mensaje' : 'Copiar mensaje'}
              onClick={() => void copy.trigger(copyableText())}
            >
              <Show
                when={copy.state() === 'copied'}
                fallback={<Show when={copy.state() === 'error'} fallback={<CopyGlyph />}><Icon name="alert" size={13} /></Show>}
              >
                <Icon name="check" size={13} />
              </Show>
              <span>{copy.state() === 'copied' ? 'Copiado' : copy.state() === 'error' ? 'No se pudo copiar' : 'Copiar'}</span>
            </button>
          </Show>
          <Show when={p.onRetry}>
            <button
              type="button"
              class="mv-act"
              data-action="retry"
              aria-label="Reintentar respuesta"
              onClick={() => p.onRetry?.(m())}
            >
              <RetryGlyph />
              <span>Reintentar</span>
            </button>
          </Show>
          <span class="mv-sr" role="status" aria-live="polite">{copyStatusText()}</span>
        </div>
      </Show>
    </article>
  );
}
