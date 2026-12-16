import { getIdentifier, getVersion } from '/node_modules/@tauri-apps/api/app.js';
import { invoke } from '/node_modules/@tauri-apps/api/core.js';
import { appDataDir, normalize } from '/node_modules/@tauri-apps/api/path.js';
import { getCurrentWindow } from '/node_modules/@tauri-apps/api/window.js';

const config = await fetch('/__h5_updater_config').then(response => response.json());
const version = await getVersion();
const report = (name, detail) => fetch('/__h5_updater_report', {
  method: 'POST', body: JSON.stringify({ version, name, detail }),
});
function check(ok, label) { if (!ok) throw Error(label); }
async function rejects(callback, expected) {
  try {
    await callback();
  } catch (error) {
    check(expected.test(String(error)), 'Rechazo inesperado: ' + error);
    return;
  }
  throw Error('Se esperaba rechazo: ' + expected);
}
async function install(target) {
  const downloaded = await invoke('update_download');
  check(downloaded.version === target && downloaded.downloaded, 'Carga firmada disponible');
  check((await invoke('update_blockers')).length === 0, 'Sin trabajo pendiente');
  await rejects(() => invoke('update_install', { confirmed: false }), /confirma/);
  await report('instala', target);
  await invoke('update_install', { confirmed: true });
}

try {
  check(await getIdentifier() === config.identifier, 'Identidad aislada');
  check((await normalize(await appDataDir())).toLowerCase() === (await normalize(config.appData)).toLowerCase(), 'Perfil aislado');
  check((await invoke('update_status')).current === version, 'Versión nativa en IPC');

  if (version === config.initial) {
    await invoke('set_root', { path: config.projects });
    await rejects(() => invoke('update_check', { selected: 'stable' }), /clave de firma desconocida/);
    await report('rechaza-clave-desconocida');
    const offer = await invoke('update_check', { selected: 'stable' });
    check(offer.version === config.bridge, 'Canal original ofrece el puente');
    await install(config.bridge);
  } else {
    const workspace = await invoke('get_workspace');
    check((await normalize(workspace.root)).toLowerCase() === (await normalize(config.projects)).toLowerCase(), 'Raíz del perfil conservada');
    check(workspace.projects.some(project => project.name === 'persistente'), 'Proyecto del perfil conservado');
    if (version === config.bridge) {
      const offer = await invoke('update_check', { selected: 'stable' });
      check(offer.version === config.rotated, 'Canal nuevo ofrece el destino');
      await rejects(() => invoke('update_download'), /signature|verification|invalid/i);
      check(!(await invoke('update_status')).downloaded, 'Bytes alterados no almacenados');
      await report('rechaza-paquete-alterado');
      await install(config.rotated);
    } else {
      check(version === config.rotated, 'Instalador arrancó la versión B');
      check(!(await invoke('update_check', { selected: 'stable' })).version, 'Versión instalada no se vuelve a ofrecer');
      await report('completo');
      await getCurrentWindow().close();
    }
  }
} catch (error) {
  await report('error', String(error));
  await getCurrentWindow().close();
}
