import { invoke, isTauri } from '@tauri-apps/api/core';
// Marco nativo: la ventana del Artifact pasa a ser la ventana real.
//
// En el Artifact la ventana flota sobre un escritorio de papel y tiene un
// semáforo dibujado. En la app la ventana ocupa toda la vista (el estado
// «ampliada» del propio Artifact), el semáforo es el de macOS y los botones
// de ventana actúan sobre la ventana real.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { alPintar } from './ciclo';

export function montarMarco(plataforma: string) {
  const win = getCurrentWindow();
  const html = document.documentElement;
  html.dataset.native = 'true';
  S.zoomed = true;
  if (S.mx) S.mx.frame = false;

  ACT.wmin = () => void win.minimize();
  ACT.wzoom = () => void win.toggleMaximize();
  // Cerrar pasa por el flujo del Artifact (cambios sin guardar); cuando el
  // Artifact da la ventana por cerrada, se cierra la real. El núcleo decide
  // después si hay trabajo en curso que proteger.
  alPintar(() => {
    if (S.closed) { S.closed = false; void win.close(); }
    S.zoomed = true;
  });

  // Arrastrar la ventana desde la barra de título y ampliarla con doble clic,
  // salvo sobre controles.
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    const t = e.target as Element | null;
    if (!t?.closest('.titlebar') || t.closest('button, input, a, select, textarea, [data-act]:not(.titlebar)')) return;
    void win.startDragging();
  });

  // El tema de la ventana nativa sigue al de la interfaz (sistema, claro u oscuro).
  const aplicar = window.applyTheme;
  window.applyTheme = function applyTheme() {
    aplicar();
    if (plataforma === 'mac' && isTauri()) void invoke('set_app_icon', { dark: html.dataset.theme === 'dark' }).catch(error => console.warn('No se pudo actualizar el icono', error));
    const pref = S.themePref;
    void win.setTheme(pref === 'claro' ? 'light' : (pref === 'oscuro' || pref === 'grafito' || pref === 'negro') ? 'dark' : null).catch(() => {});
  };
  window.applyTheme();

  if (plataforma === 'mac') {
    // Mientras la ventana no tiene el foco, el Artifact atenúa la barra (.blurred).
    void win.onFocusChanged(() => window.render());
  }
}
