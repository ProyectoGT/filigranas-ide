// Filigranas 2.0 · Punto de entrada único SolidJS (Contraluz VI · H2).
// Sin `especimen.js` ni capas `src/puente/*`: un único propietario de estado, montaje y eventos.
import './styles/fonts.css';
import './next3/patches/before.css';
import './next3/styles.css';
import './next3/patches/after.css';
import { runPatches } from './next3/patches/patches';
import { installTerminals } from './next3/ui/terminals';

import { render } from 'solid-js/web';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { api } from './ipc';
import { Show } from 'solid-js';
import { createApp } from './next3/store';
import { Desk } from './next3/views/Desk';
import { forzarBienvenidaDev } from './next3/views/Bienvenida';
import { RecuperarPerfil } from './next3/views/RecuperarPerfil';
import { RealBackend } from './next3/data/real';
import { ControlSurface } from './app/control/ControlSurface';
import { appActions, appState, applyMotionToDocument, applyThemeToDocument } from './app/store';
import { instalarSonido } from './next3/data/sonido';
import { iniciarDiarios, startEventHub } from './app/events';
// Las últimas: también por detrás de los estilos que importa cada componente.
import './next3/pulido.css';
import './next3/hilos.css';
import './next3/herramientas.css';
import './next3/registro.css';
import './next3/flow.css';
import './next3/inicio.css';

const nativo = isTauri();
appActions.setNativeRuntime(nativo);
applyThemeToDocument();
applyMotionToDocument();

let disposeApp: (() => void) | null = null;
let disposeEvents: (() => void) | null = null;
let disposePatches: (() => void) | null = null;
let disposeSonido: (() => void) | null = null;

export async function arrancar(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  disposeApp?.();
  root.innerHTML = '';
  const next = createApp(new RealBackend());
  disposeApp = render(() => [
    Show({ get when() { return next.ready(); }, fallback: null, get children() { return Desk({ app: next }); } }),
    ControlSurface({}),
  ], root);

  disposeEvents?.();
  disposeEvents = await startEventHub();

  // El escritorio se pinta en cuanto se conocen los proyectos y el activo; el inicio,
  // los proveedores y el estado git llegan después y lo actualizan (#302).
  const fallo = (err: unknown) => { console.error('No se pudo cargar el espacio de trabajo', err); };
  let detalles: Promise<void> = Promise.resolve();
  try {
    const base = await appActions.loadWorkspaceBase();
    if (base) detalles = appActions.loadWorkspaceDetails(base).catch(fallo);
  } catch (err) {
    fallo(err);
  }
  await next.boot();
  // Terminal y parches no dependen de la segunda fase: si una llamada lenta se
  // colgara, el escritorio no debe quedarse sin ellos.
  installTerminals();
  disposePatches?.();
  disposePatches = runPatches(next);
  disposeSonido?.();
  // El aviso más reciente de los dos orígenes que pinta Desk.
  disposeSonido = instalarSonido(() => appState.soundEnabled, () => {
    const nucleo = appState.toasts.at(-1), vista = next.toasts.at(-1);
    if (vista && (!nucleo || vista.at >= nucleo.at)) return { id: 'v' + vista.id, error: vista.tone === 'bad' };
    return nucleo ? { id: 'n' + nucleo.id, error: nucleo.kind === 'error' } : null;
  });
  await detalles;
}

export { iniciarDiarios };

async function abrirPerfilNativo(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  const windows = appState.platform === 'win';
  let disposeStartup: (() => void) | undefined;
  const timer = setTimeout(() => {
    disposeStartup = render(() => RecuperarPerfil({ windows }), root);
  }, 250);
  let failure: string | undefined;
  try {
    await invoke('profile_ready');
  } catch (error) {
    failure = String(error);
  } finally {
    clearTimeout(timer);
    disposeStartup?.();
  }
  if (failure !== undefined) {
    render(() => RecuperarPerfil({ windows, error: failure || 'Error desconocido.' }), root);
    return;
  }
  await arrancar();
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__filigranasDebug = {
    state: appState,
    actions: appActions,
  };
}

if (nativo) {
  void abrirPerfilNativo();
} else if (import.meta.env.DEV) {
  // Fuera de Tauri en desarrollo o verificación en navegador: usar el núcleo
  // simulado tipado (`src/mock.ts`). La barrera `import.meta.env.DEV` se
  // sustituye en compilación: el build de producción no empaqueta el mock.
  void (async () => {
    const { mockWindows } = await import('@tauri-apps/api/mocks');
    await import('./mock');
    mockWindows('main');
    const bienvenida = typeof location !== 'undefined' && new URLSearchParams(location.search).has('bienvenida');
    if (bienvenida) {
      forzarBienvenidaDev();
    } else {
      await api.setRoot('/Users/demo/repositorios');
    }
    await arrancar();
  })();
} else {
  // Producción fuera de Tauri: sin núcleo real no se simula nada ni se crea
  // estado ficticio (CA-12, #171). Mensaje mínimo, sin pantallas ni diseño.
  const mensaje = 'Esta compilación de Filigranas necesita la aplicación nativa; el navegador solo se usa en desarrollo.';
  console.error(`[Filigranas] ${mensaje}`);
  const root = document.getElementById('app');
  if (root) root.textContent = mensaje;
}
