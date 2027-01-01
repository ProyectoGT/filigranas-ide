// Acciones de proyecto compartidas por el lateral, la paleta, Inicio y la barra «Proyecto».
// Al crear, clonar o abrir, carga el espacio de trabajo, selecciona el proyecto y avisa «X, listo».
import { createSignal } from 'solid-js';
import { open } from '@tauri-apps/plugin-dialog';
import { api as ipcApi, projectClone, projectOpenFolder, type OpenedProject } from '../../ipc';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';

let choosingRoot = false;
let cloning = false;
let creating = false;
let openingFolder = false;

const [barraProyecto, setBarraProyecto] = createSignal(false);
export { barraProyecto, setBarraProyecto };

/** Abre Inicio con la barra «Proyecto» lista para escribir. */
export function abrirProyecto(app: App): void {
  if (!app.home()) app.goHome();
  setBarraProyecto(true);
}

/** Alterna la barra «Proyecto» (⌘⇧P). Si no hay proyectos, se queda abierta. */
export function alternarProyecto(app: App): void {
  if (app.home() && barraProyecto() && app.w.projects.length > 0) {
    setBarraProyecto(false);
    return;
  }
  abrirProyecto(app);
}

const basenameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

/**
 * Tras crear, clonar o abrir una carpeta: recarga el espacio de trabajo,
 * selecciona el proyecto recién confirmado y avisa «X, listo» con «Volver a Inicio».
 */
export async function activarProyectoAbierto(opened: OpenedProject, app?: App): Promise<boolean> {
  if (!opened || !Array.isArray(opened.projects)) {
    throw new Error('El núcleo no confirmó el proyecto.');
  }
  await appActions.loadWorkspace();
  const path = typeof opened.path === 'string' && opened.path ? opened.path : null;
  if (path) {
    await appActions.selectProject(path);
    const nombre = appState.projects.find((p) => p.path === path)?.name ?? basenameOf(path);
    setBarraProyecto(false);
    if (app) {
      app.setProject(path);
      app.toast({
        tone: 'ok',
        title: `${nombre}, listo`,
        action: { label: 'Volver a Inicio', run: () => app.goHome() },
      });
    } else {
      appActions.pushToast(`${nombre}, listo`, 'ok');
    }
  } else {
    setBarraProyecto(false);
    appActions.pushToast('Repositorio clonado', 'ok');
  }
  return true;
}

export async function elegirRaizProyectos(): Promise<boolean> {
  if (choosingRoot) return false;
  choosingRoot = true;
  try {
    const path = await open({ directory: true, title: 'Carpeta que contiene tus proyectos', defaultPath: appState.root ?? undefined });
    if (typeof path !== 'string') return false;
    const workspace = await ipcApi.setRoot(path);
    if (!workspace || !workspace.root || !Array.isArray(workspace.projects)) {
      throw new Error('El núcleo no confirmó la carpeta de proyectos.');
    }
    await appActions.loadWorkspace();
    return true;
  } catch (e) {
    appActions.pushToast(`No se pudo usar la carpeta: ${String(e)}`, 'error');
    return false;
  } finally { choosingRoot = false; }
}

export async function crearProyecto(name: string, app?: App): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const value = name.trim();
  if (!value || creating) return { ok: false, error: 'Escribe un nombre' };
  creating = true;
  try {
    const opened = await ipcApi.createProject(value);
    if (!opened || !opened.path || !Array.isArray(opened.projects)) {
      throw new Error('El núcleo no confirmó el proyecto creado.');
    }
    await activarProyectoAbierto(opened, app);
    return { ok: true, path: opened.path };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (!app) appActions.pushToast(`No se pudo crear: ${error}`, 'error');
    return { ok: false, error };
  } finally { creating = false; }
}

export async function abrirCarpetaProyecto(path: string, app?: App): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const value = path.trim();
  if (!value || openingFolder) return { ok: false, error: 'Ruta no válida' };
  openingFolder = true;
  try {
    const opened = await projectOpenFolder(value);
    if (!opened || !opened.path || !Array.isArray(opened.projects)) {
      throw new Error('El núcleo no confirmó la carpeta abierta.');
    }
    await activarProyectoAbierto(opened, app);
    return { ok: true, path: opened.path };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (!app) appActions.pushToast(`No se pudo abrir la carpeta: ${error}`, 'error');
    return { ok: false, error };
  } finally { openingFolder = false; }
}

/** Clona un repositorio; con `app`, lo selecciona y avisa «X, listo» con «Volver a Inicio». */
export async function clonarProyecto(
  address: string,
  app?: App,
  opts?: { silencioso?: boolean },
): Promise<boolean> {
  const value = address.trim();
  if (!value || cloning) return false;
  cloning = true;
  if (!opts?.silencioso) appActions.pushToast('Clonando el repositorio…', 'info');
  try {
    const opened = await projectClone(value);
    if (!opened || !Array.isArray(opened.projects)) {
      throw new Error('El núcleo no confirmó el repositorio clonado.');
    }
    await activarProyectoAbierto(opened, app);
    return true;
  } catch (e) {
    if (!opts?.silencioso) appActions.pushToast(`No se pudo clonar: ${e}`, 'error');
    return false;
  } finally { cloning = false; }
}

/** Versión con error explícito para la barra «Proyecto» (distingue «cancelado» de un fallo real). */
export async function clonarProyectoDetallado(
  address: string,
  app?: App,
  requestId?: string,
): Promise<{ ok: true; path: string } | { ok: false; cancelled: boolean; error: string }> {
  const value = address.trim();
  if (!value || cloning) return { ok: false, cancelled: false, error: 'Ya hay un clonado en marcha' };
  cloning = true;
  try {
    const opened = await projectClone(value, requestId);
    if (!opened || !opened.path || !Array.isArray(opened.projects)) {
      throw new Error('El núcleo no confirmó el repositorio clonado.');
    }
    await activarProyectoAbierto(opened, app);
    return { ok: true, path: opened.path };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return { ok: false, cancelled: error.trim() === 'cancelado', error };
  } finally { cloning = false; }
}
