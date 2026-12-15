// Acciones de proyecto compartidas por el lateral y Inicio. La raíz de proyectos es una
// carpeta cuyos repositorios registra el núcleo; no se inventan proyectos ni rutas.
import { open } from '@tauri-apps/plugin-dialog';
import { api as ipcApi, projectClone } from '../../ipc';
import { appActions, appState } from '../../app/store';

let choosingRoot = false;
let cloning = false;

export async function elegirRaizProyectos(): Promise<boolean> {
  if (choosingRoot) return false;
  choosingRoot = true;
  try {
    const path = await open({ directory: true, title: 'Carpeta que contiene tus proyectos', defaultPath: appState.root ?? undefined });
    if (typeof path !== 'string') return false;
    const workspace = await ipcApi.setRoot(path);
    if (!workspace || !workspace.root || !Array.isArray(workspace.projects)) throw new Error('El núcleo no confirmó la carpeta de proyectos.');
    await appActions.loadWorkspace();
    return true;
  } catch (e) {
    appActions.pushToast(`No se pudo usar la carpeta: ${String(e)}`, 'error');
    return false;
  } finally { choosingRoot = false; }
}

export async function clonarProyecto(address: string): Promise<boolean> {
  const value = address.trim();
  if (!value || cloning) return false;
  cloning = true;
  appActions.pushToast('Clonando el repositorio…', 'info');
  try {
    const workspace = await projectClone(value);
    if (!workspace || !Array.isArray(workspace.projects)) throw new Error('El núcleo no confirmó el repositorio clonado.');
    await appActions.loadWorkspace();
    appActions.pushToast('Repositorio clonado', 'ok');
    return true;
  } catch (e) {
    appActions.pushToast(`No se pudo clonar: ${e}`, 'error');
    return false;
  } finally { cloning = false; }
}
