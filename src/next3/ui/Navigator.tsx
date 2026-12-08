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

  return (
    <nav class="thread" aria-label="Navegador de la conversación" onMouseLeave={() => setHover(null)}>
      <div class="thread-line" />
      <div class="thread-band" style={{ top: pos(p.visible[0]) + '%', height: Math.max(pos(p.visible[1]) - pos(p.visible[0]), 1.5) + '%' }} />
      <For each={p.messages}>{(m, i) => (
        <button
          class="notch"
          classList={{
            user: m.role === 'user', mile: !!m.milestone,
            warn: m.permission?.status === 'pending', bad: !!m.error,
          }}
          style={{ top: pos(i()) + '%' }}
          aria-label={`${m.author}: ${m.text.slice(0, 60)}`}
          onMouseEnter={e => setHover({ m, y: (e.currentTarget as HTMLElement).offsetTop })}
          onFocus={e => setHover({ m, y: (e.currentTarget as HTMLElement).offsetTop })}
          onClick={() => p.onJump(m.id)}
        >
          <Show when={m.milestone}><span class="notch-label">{m.milestone}</span></Show>
        </button>
      )}</For>
      <Show when={hover()}>{h => (
        <div class="peek" style={{ top: h().y + 'px' }} role="tooltip">
          <div class="peek-head">
            <span class="peek-who">{h().m.author}</span>
            <span class="peek-at">{new Date(h().m.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <p>{h().m.text.length > 180 ? h().m.text.slice(0, 180) + '…' : h().m.text}</p>
          <Show when={h().m.tools?.length}>
            <div class="peek-tools">{h().m.tools!.map(t => t.label.split('/').pop()).join(' · ')}</div>
          </Show>
        </div>
      )}</Show>
    </nav>
  );
}
