// Navegador vertical de mensajes Filigranas Next (.thread · 44px):
// Banda de viewport (.thread-band), muescas por turno (.notch), tarjeta .peek al pasar el ratón y salto suave.
import { For, Show, createSignal, type Component } from 'solid-js';
import type { StreamTurnItem } from '../../ui/components/StreamTurnList';

export interface NextThreadNavProps {
  turns: StreamTurnItem[];
  visibleRange: [number, number];
  onJump: (turnId: string) => void;
}

export const NextThreadNav: Component<NextThreadNavProps> = (props) => {
  const [hovered, setHovered] = createSignal<{ turn: StreamTurnItem; topPct: number } | null>(null);

  const count = () => Math.max(1, props.turns.length);
  const topFor = (idx: number) => (props.turns.length <= 1 ? 50 : (idx / (props.turns.length - 1)) * 100);

  const bandTop = () => (props.visibleRange[0] / count()) * 100;
  const bandHeight = () => {
    const span = Math.max(1, props.visibleRange[1] - props.visibleRange[0] + 1);
    return Math.min(100, Math.max(8, (span / count()) * 100));
  };

  return (
    <Show when={props.turns.length > 0}>
      <nav class="thread" aria-label="Navegador de mensajes">
        <div class="thread-line" aria-hidden="true" />
        <div
          class="thread-band"
          aria-hidden="true"
          style={{ top: `${bandTop()}%`, height: `${bandHeight()}%` }}
        />

        <For each={props.turns}>
          {(turn, idx) => {
            const pct = () => topFor(idx());
            const kindClass = () => {
              if (turn.role === 'user') return 'user';
              if (turn.role === 'system') return 'warn';
              if (turn.code) return 'mile';
              return '';
            };
            return (
              <button
                type="button"
                class={`notch ${kindClass()}`}
                style={{ top: `${pct()}%` }}
                aria-label={`Ir a mensaje de ${turn.author}`}
                onMouseEnter={() => setHovered({ turn, topPct: pct() })}
                onMouseLeave={() => setHovered(null)}
                onClick={() => props.onJump(turn.id)}
              />
            );
          }}
        </For>

        <Show when={hovered()}>
          {(h) => (
            <div class="peek" style={{ top: `${Math.min(88, Math.max(12, h().topPct))}%` }}>
              <div class="peek-head">
                <span class="peek-who">{h().turn.author}</span>
                <span class="peek-at">
                  {h().turn.timestamp
                    ? new Date(h().turn.timestamp!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : ''}
                </span>
              </div>
              <p>
                {h().turn.text.length > 140 ? `${h().turn.text.slice(0, 139)}…` : h().turn.text}
              </p>
              <Show when={h().turn.code}>
                <div class="peek-tools">Acción registrada</div>
              </Show>
            </div>
          )}
        </Show>
      </nav>
    </Show>
  );
};
