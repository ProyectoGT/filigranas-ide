import { createStore } from 'solid-js/store';

/**
 * H2 · Store reactivo versionado (SolidJS) con migración automática de `localStorage` v0 -> v1.
 * Sustituye progresivamente el estado global no tipado (`S: any`) preservando Contraluz VI:
 * - 3 temas (`light` Papel mineral, `dark` Grafito, `amoled` Negro profundo)
 * - AmbientField + modo Calma (`prefers-reduced-motion`)
 * - Modo Focus + consola inferior (con zona reservada `equipo` para H3)
 * - Norma obligatoria del semáforo macOS (48 pt cabecera lateral, x:16, y:16, 23 pt entre centros)
 */

export const UI_STORE_VERSION = 1 as const;
export const UI_STORAGE_KEY = 'filigranas.ui.v1';

export type ThemeId = 'light' | 'dark' | 'amoled';
export type DestinationId = 'inicio' | 'workbench' | 'actividad' | 'brain' | 'ajustes';
export type ConsoleTabId = 'terminal' | 'servicios' | 'problemas' | 'equipo';

export const MACOS_TRAFFIC_LIGHT = Object.freeze({
  headerHeightPt: 48,
  originXPt: 16,
  originYPt: 16,
  spacingPt: 23,
} as const);

export interface UiPersistedState {
  version: typeof UI_STORE_VERSION;
  theme: ThemeId;
  calma: boolean;
  focusMode: boolean;
  destination: DestinationId;
  activeProject: string | null;
  consoleOpen: boolean;
  consoleTab: ConsoleTabId;
  consoleHeightPx: number;
  drafts: Record<string, string>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const VALID_THEMES = new Set<ThemeId>(['light', 'dark', 'amoled']);
const VALID_DESTINATIONS = new Set<DestinationId>(['inicio', 'workbench', 'actividad', 'brain', 'ajustes']);
const VALID_CONSOLE_TABS = new Set<ConsoleTabId>(['terminal', 'servicios', 'problemas', 'equipo']);

export function defaultUiState(): UiPersistedState {
  return {
    version: UI_STORE_VERSION,
    theme: 'dark',
    calma: false,
    focusMode: false,
    destination: 'inicio',
    activeProject: null,
    consoleOpen: false,
    consoleTab: 'terminal',
    consoleHeightPx: 240,
    drafts: {},
  };
}

function normalizeTheme(raw: unknown): ThemeId {
  if (raw === 'light' || raw === 'papel' || raw === 'papel-mineral') return 'light';
  if (raw === 'amoled' || raw === 'negro' || raw === 'negro-profundo') return 'amoled';
  if (raw === 'dark' || raw === 'grafito') return 'dark';
  return 'dark';
}

/**
 * Migra de forma idempotente claves legadas de `localStorage` v0 (`contraluz.theme`,
 * `filigranas.theme`, `filigranas.calma`, `filigranas.drafts`, etc.) al esquema versionado v1
 * sin perder preferencias del usuario.
 */
export function migrateUiStorageV0ToV1(storage: StorageLike): UiPersistedState {
  const existingRaw = storage.getItem(UI_STORAGE_KEY);
  if (existingRaw) {
    try {
      const parsed = JSON.parse(existingRaw) as Partial<UiPersistedState>;
      if (parsed && parsed.version === UI_STORE_VERSION) {
        const base = defaultUiState();
        return {
          version: UI_STORE_VERSION,
          theme: VALID_THEMES.has(parsed.theme as ThemeId) ? (parsed.theme as ThemeId) : base.theme,
          calma: Boolean(parsed.calma),
          focusMode: Boolean(parsed.focusMode),
          destination: VALID_DESTINATIONS.has(parsed.destination as DestinationId)
            ? (parsed.destination as DestinationId)
            : base.destination,
          activeProject: typeof parsed.activeProject === 'string' ? parsed.activeProject : null,
          consoleOpen: Boolean(parsed.consoleOpen),
          consoleTab: VALID_CONSOLE_TABS.has(parsed.consoleTab as ConsoleTabId)
            ? (parsed.consoleTab as ConsoleTabId)
            : base.consoleTab,
          consoleHeightPx:
            typeof parsed.consoleHeightPx === 'number' && Number.isFinite(parsed.consoleHeightPx)
              ? Math.max(120, Math.min(640, Math.round(parsed.consoleHeightPx)))
              : base.consoleHeightPx,
          drafts: parsed.drafts && typeof parsed.drafts === 'object' ? { ...parsed.drafts } : {},
        };
      }
    } catch {
      // Si el JSON v1 está corrupto, reconstruir desde v0/defaults de forma segura.
    }
  }

  const migrated = defaultUiState();
  const legacyTheme = storage.getItem('contraluz.theme') ?? storage.getItem('filigranas.theme') ?? storage.getItem('theme');
  if (legacyTheme) migrated.theme = normalizeTheme(legacyTheme);

  const legacyCalma = storage.getItem('contraluz.calma') ?? storage.getItem('filigranas.calma');
  if (legacyCalma === '1' || legacyCalma === 'true') migrated.calma = true;

  const legacyDrafts = storage.getItem('filigranas.drafts') ?? storage.getItem('contraluz.drafts');
  if (legacyDrafts) {
    try {
      const parsed = JSON.parse(legacyDrafts) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') migrated.drafts[k] = v;
        }
      }
    } catch {
      // Ignorar borradores legados malformados sin bloquear el arranque.
    }
  }

  storage.setItem(UI_STORAGE_KEY, JSON.stringify(migrated));
  return migrated;
}

export function createUiStore(storage?: StorageLike) {
  const initial = storage ? migrateUiStorageV0ToV1(storage) : defaultUiState();
  const [state, setState] = createStore<UiPersistedState>(initial);

  const persist = () => {
    if (!storage) return;
    try {
      storage.setItem(UI_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Cuota llena o modo privado: mantener estado en memoria sin romper la UI.
    }
  };

  return {
    state,
    setTheme(theme: ThemeId) {
      if (!VALID_THEMES.has(theme)) return;
      setState('theme', theme);
      persist();
    },
    setCalma(calma: boolean) {
      setState('calma', calma);
      persist();
    },
    setFocusMode(focus: boolean) {
      setState('focusMode', focus);
      persist();
    },
    setDestination(dest: DestinationId) {
      if (!VALID_DESTINATIONS.has(dest)) return;
      setState('destination', dest);
      persist();
    },
    setActiveProject(project: string | null) {
      setState('activeProject', project);
      persist();
    },
    setConsole(open: boolean, tab?: ConsoleTabId) {
      setState('consoleOpen', open);
      if (tab && VALID_CONSOLE_TABS.has(tab)) setState('consoleTab', tab);
      persist();
    },
    setDraft(key: string, value: string) {
      setState('drafts', key, value);
      persist();
    },
  };
}
