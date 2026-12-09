import { For, Show, createMemo, createSignal } from 'solid-js';
import { htmlDePartes, partesDeMarkdown } from '../../nucleo/markdown';
import { appActions } from '../../app/store';
import { openExternal } from '../../ipc';
import type { Message, Part, Session } from '../types';
import { Icon } from './Icon';

export function Rich(p: { text: string }) {
  return <>{p.text.split(/(`[^`]+`)/).map(s => s.startsWith('`') ? <code>{s.slice(1, -1)}</code> : s)}</>;
}

/** Respuesta del agente en Markdown. `partesDeMarkdown` escapa el HTML del mensaje; aquí sólo se pinta su salida. */
function Markdown(p: { text: string }) {
  const html = createMemo(() => htmlDePartes(partesDeMarkdown(p.text)));
  return <div class="md" innerHTML={html()} onClick={e => {
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-externo]'); if (!link) return;
    e.preventDefault(); void openExternal(link.href).catch(err => appActions.pushToast(String(err), 'error'));
  }} />;
}

export function FileTile(p: { part: Extract<Part, { kind: 'file' }>; onRemove?: () => void }) {
  return (
    <span class="file" classList={{ img: p.part.type === 'image' }}>
      <span class="file-ico"><Show when={p.part.preview} fallback={<Icon name={p.part.type} size={16} />}><img src={p.part.preview} alt="" /></Show></span>
      <span class="file-name">{p.part.name}</span>
      <span class="file-size">{p.part.size}</span>
      <Show when={p.onRemove}><button class="file-x" onClick={p.onRemove} aria-label="Quitar adjunto"><Icon name="close" size={12} /></button></Show>
    </span>
  );
}

function Tools(p: { m: Message }) {
  const [open, setOpen] = createSignal(false);
  const tools = () => p.m.tools ?? [];
  const sum = () => tools().reduce((a, t) => ({ add: a.add + (t.diff?.add ?? 0), del: a.del + (t.diff?.del ?? 0) }), { add: 0, del: 0 });
  const icon = (k: string) => (k === 'search' ? 'search' : k);
  return (
    <div class="tools">
      <button class="tools-sum" onClick={() => setOpen(!open())} aria-expanded={open()}>
        <span class="tools-glyphs"><For each={tools()}>{t => <Icon name={icon(t.kind)} size={14} class={t.status} />}</For></span>
        <span>{tools().length === 1 ? tools()[0].label.split('/').pop() : tools().length + ' acciones'}</span>
        <Show when={sum().add + sum().del}><span class="diff"><b>+{sum().add}</b> <i>−{sum().del}</i></span></Show>
        <Show when={tools().some(t => t.status === 'failed')}><span class="tag bad">falló</span></Show>
        <Icon name="chevron" size={13} class={'chev' + (open() ? ' up' : '')} />
      </button>
      <div class="collapse" classList={{ open: open() }}>
        <ul class="tools-list">
          <For each={tools()}>{t => (
            <li class={t.status}><Icon name={icon(t.kind)} size={14} /><span class="path">{t.label}</span>
              <span class="tdetail">{t.detail ?? (t.diff ? `+${t.diff.add} −${t.diff.del}` : '')}</span></li>
          )}</For>
        </ul>
      </div>
    </div>
  );
}

export function MessageView(p: { m: Message; onPermission: (allow: boolean, scope?: 'once' | 'session') => void; sessionScope?: boolean; onBrain?: (id: string) => void; streaming?: boolean; thread?: Session; onThread?: (id: string) => void }) {
  const m = () => p.m;
  return (
    <article class="msg" classList={{ me: m().role === 'user', streaming: p.streaming }} id={'msg-' + m().id} data-id={m().id}>
      <Show when={m().role !== 'user'}>
        <header class="msg-who">
          <span class="who">{m().author}</span>
          <Show when={m().milestone}><span class="mile-tag">{m().milestone}</span></Show>
          <Show when={m().brainRef}><button class="brain-ref" onClick={() => p.onBrain?.(m().brainRef!)} title="Guardado en Brain"><Icon name="graph" size={13} />Brain</button></Show>
        </header>
      </Show>
      <Show when={m().parts} fallback={<Show when={m().text || p.streaming}><div class="msg-body"><Show when={m().role !== 'user'} fallback={<Rich text={m().text} />}><Markdown text={m().text} /></Show><Show when={p.streaming}><span class="caret" /></Show></div></Show>}>
        <div class="msg-body parts">
          <For each={m().parts}>{part => part.kind === 'text' ? <span>{part.text} </span> : <FileTile part={part} />}</For>
        </div>
      </Show>
      <Show when={m().tools?.length}><Tools m={m()} /></Show>
      <Show when={m().thread}>{t => (
        <button class="thread-link" onClick={() => p.onThread?.(t().id)}>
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
              <button class="btn quiet" onClick={() => p.onPermission(false)}>Denegar</button>
              <Show when={p.sessionScope}><button class="btn quiet" onClick={() => p.onPermission(true, 'session')}>Para la sesión</button></Show>
              <button class="btn solid" onClick={() => p.onPermission(true)}>Permitir</button>
            </div>
          </Show>
        </div>
      )}</Show>
    </article>
  );
}
