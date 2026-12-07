// Filigranas 2.0 · Punto de entrada único SolidJS (Contraluz VI · H2).
// Sin `especimen.js` ni capas `src/puente/*`: un único propietario de estado, montaje y eventos.
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/contraluz-components.css';

import { render } from 'solid-js/web';
import { isTauri } from '@tauri-apps/api/core';
import { api } from './ipc';
import { App } from './app/App';
import { appActions, appState, applyThemeToDocument } from './app/store';
import { iniciarDiarios, startEventHub } from './app/events';

const nativo = isTauri();
appActions.setNativeRuntime(nativo);
applyThemeToDocument();

let disposeApp: (() => void) | null = null;
let disposeEvents: (() => void) | null = null;

export async function arrancar(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  disposeApp?.();
  root.innerHTML = '';
  disposeApp = render(() => App({}), root);

  disposeEvents?.();
  disposeEvents = await startEventHub();

  try {
    await appActions.loadWorkspace();
  } catch (err) {
    console.error('No se pudo cargar el espacio de trabajo', err);
  }
}

export { iniciarDiarios };

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__filigranasDebug = {
    state: appState,
    actions: appActions,
  };
}

if (nativo) {
  void arrancar();
} else {
  // Fuera de Tauri (desarrollo o verificación en navegador): usar el núcleo simulado tipado (`src/mock.ts`).
  void (async () => {
    const { mockWindows } = await import('@tauri-apps/api/mocks');
    await import('./mock');
    mockWindows('main');
    await api.setRoot('/Users/demo/repositorios');
    await arrancar();
  })();
}
