import { For, Index, Show, createMemo, createSignal, createUniqueId, onCleanup } from 'solid-js';
import { htmlDePartes, partesDeMarkdown, type Parte } from '../../nucleo/markdown';
import { appActions, appState } from '../../app/store';
import { openExternal } from '../../ipc';
import { PERMISSION_KEYS } from '../../permissionKeys';
import type { Message, Part, Permission, Session, ToolCall } from '../types';
import { Estado, nombreEstado } from './Estado';
import { Glyph } from './Glyph';
import { Icon } from './Icon';
import { letraALetra } from './letras';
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

const CopyGlyph = () => <Icon name="copy" size={14} />;
const RetryGlyph = () => <Icon name="retry" size={14} />;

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
          data-n={copy.state() === 'copied' ? 'Código copiado' : copy.state() === 'error' ? 'No se pudo copiar el código' : 'Copiar código'}
          aria-label={copy.state() === 'copied' ? 'Código copiado' : copy.state() === 'error' ? 'No se pudo copiar el código' : 'Copiar bloque de código'}
          onClick={() => void copy.trigger(raw())}
        >
          <Show
            when={copy.state() === 'copied'}
            fallback={<Show when={copy.state() === 'error'} fallback={<CopyGlyph />}><Icon name="alert" size={13} /></Show>}
          >
            <Icon name="check" size={13} />
          </Show>
        </button>
        <span class="mv-sr" role="status" aria-live="polite">{statusText()}</span>
      </div>
      <pre class="mv-code-pre"><code>{raw()}</code></pre>
    </div>
  );
}

/** Respuesta del agente en Markdown. `partesDeMarkdown` escapa el HTML del mensaje; aquí sólo se pinta su salida. */
function Markdown(p: { text: string; vivo?: boolean }) {
  let caja!: HTMLDivElement;
  const texto = p.vivo ? letraALetra(() => p.text, () => caja) : () => p.text;
  const partes = createMemo(() => partesDeMarkdown(texto()));
  return (
    <div
      ref={caja}
      class="md"
      onClick={e => {
        const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-externo]');
        if (!link) return;
        e.preventDefault();
        void openExternal(link.href).catch(err => appActions.pushToast(String(err), 'error'));
      }}
    >
      <Index each={partes()}>
        {part => {
          // Un fragmento que no ha cambiado no se vuelve a pintar mientras llega el resto.
          const html = createMemo(() => ('code' in part() ? '' : htmlDePartes([part()])));
          return (
            <Show when={'code' in part()} fallback={<div class="mv-md-chunk" innerHTML={html()} />}>
              <CodeBlock code={() => (part() as Extract<Parte, { code: unknown }>).code} />
            </Show>
          );
        }}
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
        <Icon name="chevron" size={12} class={'fold' + (open() ? ' open' : '')} />
        <Icon name="brain" size={14} /><span>Razonamiento</span>
      </button>
      <div id={panelId} class="collapse" classList={{ open: open() }} aria-hidden={!open()}>
        <div class="mv-reasoning-body">{p.text}</div>
      </div>
    </div>
  );
}

const ICONO_HERRAMIENTA: Record<string, string> = { search: 'search', read: 'read', edit: 'edit', run: 'terminal', browse: 'browse' };
const cuenta = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Qué cambió, no cuántas herramientas usó: primero los archivos cambiados, después lo demás. */
export function resumenHerramientas(tools: readonly ToolCall[]): { cambios: string; resto: string } {
  const de = (k: ToolCall['kind']) => tools.filter(t => t.kind === k && t.status !== 'failed');
  const distintos = (l: readonly ToolCall[]) => new Set(l.map(t => t.label)).size;
  const edit = de('edit'), run = de('run'), read = de('read'), search = de('search'), browse = de('browse');
  const solo = !edit.length && !run.length && !search.length && !browse.length;
  const resto: string[] = [];
  if (run.length) resto.push(run.length === 1 && run[0].detail && run[0].detail.length <= 24 ? run[0].detail : cuenta(run.length, 'orden', 'órdenes'));
  if (read.length) resto.push(solo ? 'Leyó ' + cuenta(distintos(read), 'archivo', 'archivos') : cuenta(distintos(read), 'leído', 'leídos'));
  if (search.length) resto.push(cuenta(search.length, 'búsqueda', 'búsquedas'));
  if (browse.length) resto.push(cuenta(distintos(browse), 'página', 'páginas'));
  return { cambios: edit.length ? cuenta(distintos(edit), 'archivo', 'archivos') : '', resto: resto.join(', ') };
}

function Tools(p: { tools: readonly ToolCall[] }) {
  const [open, setOpen] = createSignal(false);
  const panelId = createUniqueId();
  const tools = () => p.tools;
  const sum = () => tools().reduce((a, t) => ({ add: a.add + (t.diff?.add ?? 0), del: a.del + (t.diff?.del ?? 0) }), { add: 0, del: 0 });
  const icon = (k: string) => ICONO_HERRAMIENTA[k] ?? k;
  const kinds = () => [...new Set(tools().map(t => icon(t.kind)))].slice(0, 4);
  const resumen = createMemo(() => resumenHerramientas(tools()));
  const failed = () => tools().filter(t => t.status === 'failed').length;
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
        data-n={open() ? 'Ocultar el detalle' : 'Ver el detalle'}
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
        aria-controls={panelId}
      >
        <For each={kinds()}>{k => <Icon name={k} size={15} />}</For>
        <span class="tools-sum-label">
          {resumen().cambios}
          <Show when={sum().add + sum().del}><span class="diff"> <b>+{sum().add}</b> <i>−{sum().del}</i></span></Show>
          <Show when={resumen().resto}>{resumen().cambios ? ', ' : ''}{resumen().resto}</Show>
        </span>
        <Show when={failed()}><span class="tag bad">{failed() === 1 ? 'Falló 1' : `Fallaron ${failed()}`}</span></Show>
      </button>
      <div id={panelId} class="collapse" classList={{ open: open() }} aria-hidden={!open()} inert={!open()}>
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

const tecla = (k: keyof typeof PERMISSION_KEYS) => { const l = PERMISSION_KEYS[k].label; return appState.platform === 'mac' ? l : l.replace('⌘', 'Ctrl+'); };

/** Petición de permiso: qué quiere hacer, sobre qué, y tres respuestas. */
export function PeticionPermiso(p: { permiso: Permission; quedan?: number; sesion?: boolean; responder: (allow: boolean, scope?: 'once' | 'session') => void }) {
  return (
    <div class="pet" role="group" aria-label="Petición de permiso" data-permiso={p.permiso.id}>
      <div class="pet-q"><strong>{p.permiso.action}<Show when={(p.quedan ?? 1) > 1}><em>{p.quedan}</em></Show></strong><span class="path">{p.permiso.target}</span></div>
      <div class="perm-actions">
        <button type="button" class="ib ya" data-perm-act="once" data-n="Permitir" data-k={tecla('allow')} aria-label="Permitir" onClick={() => p.responder(true)}><Icon name="check" size={16} /></button>
        <Show when={p.sesion}><button type="button" class="ib re" data-perm-act="session" data-n="Permitir en esta sesión" aria-label="Permitir en esta sesión" onClick={() => p.responder(true, 'session')}><Icon name="check-all" size={16} /></button></Show>
        <button type="button" class="ib re" data-perm-act="deny" data-n="Denegar" data-k={tecla('decline')} aria-label="Denegar" onClick={() => p.responder(false)}><Icon name="close" size={16} /></button>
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
  /** La petición pendiente se responde junto a la escritura: aquí no se repite. */
  permisoFuera?: boolean;
  /** Filigrana del proyecto: se teje mientras el agente trabaja. */
  filigrana?: { seed: number; hue: number };
  thread?: Session;
  onThread?: (id: string) => void;
  reasoning?: string;
  onRetry?: (m: Message) => void;
}

export function MessageView(p: MessageViewProps) {
  const m = () => p.m;
  const copy = useCopyState();
  const reasoningText = createMemo(() => (p.reasoning ?? m().reasoning)?.trim() ?? '');
  const copyableText = createMemo(() => {
    const msg = m();
    if (msg.text) return msg.text;
    if (msg.parts?.length) return msg.parts.map(pt => pt.kind === 'text' ? pt.text : pt.name).join(' ').trim();
    return '';
  });
  const showActions = createMemo(() => m().role !== 'user' && !p.streaming && (copyableText().length > 0 || Boolean(p.onRetry)));
  const copyStatusText = () =>
    copy.state() === 'copied' ? 'Mensaje copiado' : copy.state() === 'error' ? 'No se pudo copiar el mensaje' : '';

  const agente = () => m().role !== 'user';
  const listo = () => !p.streaming;
  return (
    <article class="msg" classList={{ me: !agente(), streaming: p.streaming }} id={'msg-' + m().id} data-id={m().id}>
      <Show when={agente()}>
        <span class="avt" data-n={m().author} aria-label={m().author} role="img">
          <Show when={p.streaming} fallback={<Icon name="sparkle" size={14} />}><Glyph seed={p.filigrana?.seed ?? 7} hue={p.filigrana?.hue ?? 255} rings={6} class="mini-g" teje /></Show>
        </span>
      </Show>
      <Show when={m().milestone}><p class="hito mile-tag">{m().milestone}</p></Show>
      <Show when={agente() && reasoningText().length > 0}>
        <Reasoning text={reasoningText()} />
      </Show>
      <Show when={m().tools?.length}><Tools tools={m().tools!} /></Show>
      <Show when={m().parts} fallback={<Show when={m().text || p.streaming}><div class="msg-body"><Show when={agente()} fallback={<Rich text={m().text} />}><Markdown text={m().text} vivo={p.streaming} /></Show><Show when={p.streaming}><span class="caret" /></Show></div></Show>}>
        <div class="msg-body parts">
          <For each={m().parts}>{part => part.kind === 'text' ? <span>{part.text} </span> : <FileTile part={part} />}</For>
        </div>
      </Show>
      <Show when={m().thread}>{t => {
        const estado = () => p.thread?.state ?? 'idle';
        return (
          <button type="button" class="thread-link" data-n={'Abrir ' + t().title} onClick={() => p.onThread?.(t().id)}>
            <Estado state={estado()} /><b>{t().title}</b><span>{t().agent}</span>
            <em>{nombreEstado(estado())}<Show when={p.thread?.unread}> · {p.thread!.unread}</Show></em>
          </button>
        );
      }}</Show>
      <Show when={m().error}>{e => (
        <div class="msg-error" role="alert"><strong>{e().title}</strong><span>{e().detail}</span></div>
      )}</Show>
      <Show when={m().permission}>{perm => (
        <Show when={perm().status === 'pending'} fallback={
          <p class="pet-hecho" data-permiso-estado={perm().status}><Icon name={perm().status === 'allowed' ? 'check' : 'close'} size={14} /><span>{perm().status === 'allowed' ? 'Permitido' : 'Denegado'}</span><span class="path">{perm().action} · {perm().target}</span></p>}>
          <Show when={!p.permisoFuera}><PeticionPermiso permiso={perm()} sesion={p.sessionScope} responder={p.onPermission} /></Show>
        </Show>
      )}</Show>
      <Show when={listo() && (showActions() || (agente() && m().brainRef))}>
        <div class="mv-actions" data-active={copy.state() !== 'idle' ? 'true' : undefined}>
          <Show when={copyableText().length > 0}>
            <button
              type="button"
              class="ib"
              data-action="copy-message"
              data-copy-state={copy.state()}
              data-n={copy.state() === 'copied' ? 'Mensaje copiado' : copy.state() === 'error' ? 'No se pudo copiar el mensaje' : 'Copiar mensaje'}
              aria-label={copy.state() === 'copied' ? 'Mensaje copiado' : copy.state() === 'error' ? 'No se pudo copiar el mensaje' : 'Copiar mensaje'}
              onClick={() => void copy.trigger(copyableText())}
            >
              <Show
                when={copy.state() === 'copied'}
                fallback={<Show when={copy.state() === 'error'} fallback={<CopyGlyph />}><Icon name="alert" size={14} /></Show>}
              >
                <Icon name="check" size={14} />
              </Show>
            </button>
          </Show>
          <Show when={p.onRetry}>
            <button type="button" class="ib" data-action="retry" data-n="Reintentar" aria-label="Reintentar respuesta" onClick={() => p.onRetry?.(m())}><RetryGlyph /></button>
          </Show>
          <Show when={m().brainRef}><button type="button" class="ib brain-ref" data-n="Ver en Brain" aria-label="Ver en Brain" onClick={() => p.onBrain?.(m().brainRef!)}><Icon name="brain" size={14} /></button></Show>
          <span class="mv-sr" role="status" aria-live="polite">{copyStatusText()}</span>
        </div>
      </Show>
    </article>
  );
}
