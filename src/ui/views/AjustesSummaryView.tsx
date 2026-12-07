import { createMemo, createSignal, For, Show } from 'solid-js';
import type { ThemeId } from '../store.ts';
import { safeText } from '../sanitize.ts';

/**
 * H2.2 / ADR-T02 · Componente SolidJS para el Resumen y selector de temas de Ajustes (Contraluz VI).
 * - Preserva los 3 temas aprobados (Claro / Papel mineral, Grafito, Negro profundo) + Sistema.
 * - Búsqueda instantánea con sinónimos, navegación por teclado y 0 `innerHTML`.
 */

export type SettingsThemeOption = 'sistema' | ThemeId;

export interface SettingsSearchItem {
  category: string;
  label: string;
  synonyms: string;
}

export interface AjustesSummaryProps {
  theme: () => SettingsThemeOption;
  calma: () => boolean;
  focusMode: () => boolean;
  barraMode: () => 'consola' | 'cinta';
  searchIndex: readonly SettingsSearchItem[];
  onSelectTheme: (theme: SettingsThemeOption) => void;
  onToggleCalma: () => void;
  onToggleFocus: () => void;
  onToggleBarra: () => void;
  onJumpCategory: (category: string) => void;
}

const THEME_CARDS: ReadonlyArray<{ id: SettingsThemeOption; name: string; swatchClass: string; desc: string }> = [
  { id: 'sistema', name: 'Sistema', swatchClass: 'th-sys', desc: 'Sigue la apariencia de macOS / Windows' },
  { id: 'light', name: 'Claro', swatchClass: 'th-light', desc: 'Papel mineral de alto contraste' },
  { id: 'dark', name: 'Grafito', swatchClass: 'th-dark', desc: 'Contraluz VI grafito equilibrado' },
  { id: 'amoled', name: 'Negro profundo', swatchClass: 'th-amoled', desc: 'Negro puro OLED con vidrio oscuro' },
];

export function filterSettingsIndex(index: readonly SettingsSearchItem[], query: string): SettingsSearchItem[] {
  const q = query.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  return index.filter((item) => {
    const haystack = `${item.label} ${item.synonyms} ${item.category}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return terms.every((t) => haystack.includes(t));
  });
}

export function AjustesSummaryView(props: AjustesSummaryProps) {
  const [query, setQuery] = createSignal('');
  const matches = createMemo(() => filterSettingsIndex(props.searchIndex, query()));

  return (
    <section class="h2-ajustes-summary" aria-label="Resumen de Ajustes Contraluz VI" data-h2-view="ajustes-summary">
      <div class="h2-ajustes-search">
        <label class="sr-only" for="h2-settings-search">Buscar en Ajustes</label>
        <input
          id="h2-settings-search"
          type="search"
          class="h2-input"
          placeholder="Buscar tema, calma, focus, proveedores, Jev…"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <Show when={matches().length > 0}>
          <ul class="h2-search-results" role="listbox" aria-label="Resultados de ajustes">
            <For each={matches().slice(0, 8)}>
              {(item) => (
                <li role="option">
                  <button
                    type="button"
                    class="h2-search-hit"
                    onClick={() => props.onJumpCategory(item.category)}
                  >
                    <span>{safeText(item.label, 80)}</span>
                    <span class="h2-search-cat">{safeText(item.category, 32)}</span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>

      <div class="th-grid" role="radiogroup" aria-label="Tema de Contraluz VI">
        <For each={THEME_CARDS}>
          {(card) => (
            <button
              type="button"
              role="radio"
              aria-checked={props.theme() === card.id}
              class={`th-card ${props.theme() === card.id ? 'on' : ''}`}
              data-theme-opt={card.id}
              onClick={() => props.onSelectTheme(card.id)}
            >
              <span class={`th-prev ${card.swatchClass}`} aria-hidden="true" />
              <span class="th-name">{card.name}</span>
              <span class="th-desc">{card.desc}</span>
            </button>
          )}
        </For>
      </div>

      <div class="h2-quick-toggles" role="group" aria-label="Controles rápidos de ergonomía">
        <button type="button" aria-pressed={props.calma()} onClick={props.onToggleCalma}>
          Calma: {props.calma() ? 'Activa' : 'Normal'}
        </button>
        <button type="button" aria-pressed={props.focusMode()} onClick={props.onToggleFocus}>
          Focus: {props.focusMode() ? 'Activo' : 'Normal'}
        </button>
        <button type="button" aria-pressed={props.barraMode() === 'consola'} onClick={props.onToggleBarra}>
          Barra inferior: {props.barraMode() === 'consola' ? 'Consola' : 'Cinta'}
        </button>
      </div>
    </section>
  );
}
