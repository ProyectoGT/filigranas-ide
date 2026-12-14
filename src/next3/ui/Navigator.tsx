import { For, Show, createSignal } from 'solid-js';
import type { Message } from '../types';

/**
 * El hilo: navegador vertical de la conversación.
 * Una muesca por mensaje (las tuyas más largas), hitos con nombre,
 * franja de lo que está a la vista y previsualización al pasar el cursor.
 */
export function Navigator(p: {
  messages: Message[];
  visible: [number, number];
  onJump: (id: string) => void;
}) {
  const [hover, setHover] = createSignal<{ m: Message; y: number } | null>(null);
  const n = () => Math.max(p.messages.length - 1, 1);
  const pos = (i: number) => (i / n()) * 100;

  const clampIdx = (i: number) => {
    const last = p.messages.length - 1;
    if (last <= 0 || !Number.isFinite(i)) return 0;
    return Math.min(Math.max(i, 0), last);
  };

  const band = () => {
    if (p.messages.length === 0) return null;
    const a = clampIdx(p.visible[0]);
    const b = clampIdx(p.visible[1]);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return {
      top: pos(lo) + '%',
      height: Math.max(pos(hi) - pos(lo), 1.5) + '%',
    };
  };

  const previewText = (m: Message) =>
    m.text.trim() || m.permission?.action?.trim() || m.error?.title?.trim() || '';

  const formatTime = (at: number) =>
    Number.isFinite(at) && at > 0
      ? new Date(at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
      : '—';

  return (
    <nav
      class="thread"
      aria-label="Navegador de la conversación"
      onMouseLeave={() => setHover(null)}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) setHover(null);
      }}
      onKeyDown={(e) => { if (e.key === 'Escape') setHover(null); }}
    >
      <div class="thread-line" />
      <Show when={band()}>{b => (
        <div class="thread-band" style={{ top: b().top, height: b().height }} />
      )}</Show>
      <For each={p.messages}>{(m, i) => {
        const summary = () => previewText(m);
        return (
          <button
            class="notch"
            classList={{
              user: m.role === 'user', mile: !!m.milestone,
              warn: m.permission?.status === 'pending', bad: !!m.error,
            }}
            style={{ top: pos(i()) + '%' }}
            aria-label={summary() ? `${m.author}: ${summary().slice(0, 60)}` : m.author}
            onMouseEnter={e => setHover({ m, y: (e.currentTarget as HTMLElement).offsetTop })}
            onFocus={e => setHover({ m, y: (e.currentTarget as HTMLElement).offsetTop })}
            onBlur={() => setHover(null)}
            onClick={() => p.onJump(m.id)}
          >
            <Show when={m.milestone}><span class="notch-label">{m.milestone}</span></Show>
          </button>
        );
      }}</For>
      <Show when={hover()}>{h => {
        const text = () => previewText(h().m);
        return (
          <div class="peek" style={{ top: h().y + 'px' }} role="tooltip">
            <div class="peek-head">
              <span class="peek-who">{h().m.author}</span>
              <span class="peek-at">{formatTime(h().m.at)}</span>
            </div>
            <p>{text().length > 180 ? text().slice(0, 180) + '…' : text()}</p>
            <Show when={h().m.tools?.length}>
              <div class="peek-tools">{h().m.tools!.map(t => t.label.split('/').pop()).join(' · ')}</div>
            </Show>
          </div>
        );
      }}</Show>
    </nav>
  );
}
