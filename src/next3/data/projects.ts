// Acciones de proyecto compartidas por el lateral y Inicio. La raíz de proyectos es una
// carpeta cuyos repositorios registra el núcleo; no se inventan proyectos ni rutas.
import { open } from '@tauri-apps/plugin-dialog';
import { api as ipcApi, projectClone } from '../../ipc';
import { appActions, appState } from '../../app/store';

export async function elegirRaizProyectos(): Promise<boolean> {
  try {
    const path = await open({ directory: true, title: 'Carpeta que contiene tus proyectos', defaultPath: appState.root ?? undefined });
    if (typeof path !== 'string') return false;
    await ipcApi.setRoot(path);
    await appActions.loadWorkspace();
    return true;
  } catch (e) {
    appActions.pushToast(`No se pudo usar la carpeta: ${String(e)}`, 'error');
    return false;
  }
}

export async function clonarProyecto(address: string): Promise<boolean> {
  const value = address.trim();
  if (!value) return false;
  appActions.pushToast('Clonando el repositorio…', 'info');
  try {
    await projectClone(value);
    await appActions.loadWorkspace();
    appActions.pushToast('Repositorio clonado', 'ok');
    return true;
  } catch (e) {
    appActions.pushToast(`No se pudo clonar: ${e}`, 'error');
    return false;
  }
}
