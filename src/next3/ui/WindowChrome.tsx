// Ventana sin marco en Windows: botones propios. En macOS los pone el sistema (semáforo nativo).
// Incluye el aviso de cierre con archivos sin guardar que el núcleo pide con `close-guard`.
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { api, closeConfirmed, editorUnsaved } from '../../ipc';
import { dropDrafts, keepDrafts, localDraftStore, markClean, onPendingChange, pendingFiles, saveAll, type Pending } from '../../drafts';
import { beginSave } from './editor';
import { appActions, appState } from '../../app/store';

const mac = () => appState.platform === 'mac';
/** Atajo con el modificador de la plataforma: ⌘K en macOS, Ctrl+K en el resto. */
export const combo = (key: string) => (mac() ? '⌘' + key : 'Ctrl+' + key);

export function WindowControls() {
  const [max, setMax] = createSignal(false);
  const win = getCurrentWindow();
  let alive = true;
  const run = (fn: () => Promise<unknown>) => {
    try {
      void Promise.resolve(fn()).catch(e => appActions.pushToast(`La ventana no respondió: ${e}`, 'error'));
    } catch (e) {
      appActions.pushToast(`La ventana no respondió: ${e}`, 'error');
    }
  };
  const sync = () => {
    try {
      void Promise.resolve(win.isMaximized()).then(v => { if (alive) setMax(!!v); }, () => {});
    } catch {}
  };
  onMount(() => {
    sync();
    addEventListener('resize', sync);
    onCleanup(() => {
      alive = false;
      removeEventListener('resize', sync);
    });
  });
  return (
    <div class="wctl" role="group" aria-label="Ventana">
      <button title="Minimizar" aria-label="Minimizar" onClick={() => run(() => win.minimize())}><svg viewBox="0 0 10 10"><path d="M0 5h10" /></svg></button>
      <button title={max() ? 'Restaurar' : 'Maximizar'} aria-label={max() ? 'Restaurar' : 'Maximizar'} onClick={() => run(() => win.toggleMaximize())}>
        <svg viewBox="0 0 10 10"><path d={max() ? 'M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2' : 'M.5.5h9v9h-9z'} /></svg></button>
      <button class="x" title="Cerrar" aria-label="Cerrar" onClick={() => run(() => win.close())}><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" /></svg></button>
    </div>
  );
}

/** Espera máxima al lienzo de Brain antes de devolver el control a quien cierra. */
const ESPERA_LIENZO_MS = 3000;
const AVISO_LIENZO = 'El último cambio del lienzo de Brain no se guardó. Vuelve a cerrar para salir sin él.';

/** Descarta ratón y teclado, también un arrastre en curso. Devuelve cómo deshacerlo. */
function bloquearEdicion() {
  const parar = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const tipos = ['pointerdown', 'pointermove', 'click', 'dblclick', 'keydown', 'beforeinput', 'paste', 'drop'];
  tipos.forEach(t => addEventListener(t, parar, true));
  return () => tipos.forEach(t => removeEventListener(t, parar, true));
}

export function CloseGuard(props: { lienzo?: { pendiente: () => boolean; guardar: () => Promise<boolean>; revision: () => number } }) {
  const [open, setOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [files, setFiles] = createSignal<Pending[]>(pendingFiles());
  const refresh = () => {
    const list = pendingFiles();
    setFiles(list);
    return list;
  };
  onMount(() => {
    let alive = true;
    // El lienzo pendiente cuenta para que el núcleo detenga el cierre, pero no pide decisión: se guarda solo.
    const report = () => {
      if (!alive) return;
      const n = refresh().length + (props.lienzo?.pendiente() ? 1 : 0);
      void editorUnsaved(n).catch(() => {});
    };
    report();
    createEffect(on(() => props.lienzo?.pendiente(), report, { defer: true }));
    const off = onPendingChange(report);
    const un = listen('close-guard', () => {
      if (!alive || busy()) return;
      const list = refresh();
      if (!list.length) { if (props.lienzo) void cerrarConLienzo(); return; }
      if (!open()) setError('');
      setOpen(true);
    });
    onCleanup(() => { alive = false; off(); void un.then(f => f()).catch(() => {}); });
  });
  /** Edición del lienzo de la que ya se avisó: solo esa se puede dejar sin guardar al volver a cerrar. */
  let avisada = -1;
  /** Vacía el lienzo antes de salir, incluido lo que se edite mientras tanto. Si falla o no responde, avisa. */
  const lienzoListo = async () => {
    const l = props.lienzo, fin = Date.now() + ESPERA_LIENZO_MS;
    while (l?.pendiente() && avisada !== l.revision()) {
      let limite: ReturnType<typeof setTimeout> | undefined;
      const ok = await Promise.race([l.guardar(), new Promise<boolean>(r => { limite = setTimeout(() => r(false), Math.max(0, fin - Date.now())); })]);
      clearTimeout(limite);
      if (!ok || (l.pendiente() && Date.now() > fin)) { avisada = l.revision(); return false; }
    }
    return true;
  };
  /** Sale sin admitir ediciones mientras el núcleo confirma: ya no daría tiempo a guardarlas. */
  const salir = async () => {
    const soltar = props.lienzo ? bloquearEdicion() : () => {};
    // Si el núcleo detiene la salida o no responde, la app sigue en uso y se puede volver a cerrar.
    let plazo: ReturnType<typeof setTimeout> | undefined;
    const sinRespuesta = new Promise<never>((_, no) => { plazo = setTimeout(() => { soltar(); no(new Error('la aplicación no respondió al cierre')); }, ESPERA_LIENZO_MS); });
    // Si se acepta, el plazo sigue: la salida aún puede detenerse y habría que liberar la edición.
    try { await Promise.race([closeConfirmed(), sinRespuesta]); } catch (e) { clearTimeout(plazo); soltar(); throw e; }
  };
  const cerrarConLienzo = async () => {
    setBusy(true);
    try { if (await lienzoListo()) await salir(); else appActions.pushToast(AVISO_LIENZO, 'error'); }
    catch (e) { appActions.pushToast(`No se pudo cerrar: ${e}`, 'error'); }
    finally { setBusy(false); }
  };
  const run = async (fn: () => Promise<boolean>) => {
    if (busy()) return;
    setBusy(true);
    setError('');
    try { if (await fn()) { if (await lienzoListo()) await salir(); else setError(AVISO_LIENZO); } } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    const snapshot = pendingFiles();
    const failed = await saveAll(snapshot, async (p, c, s, d) => {
      const finish = beginSave(p);
      let ok = false;
      try { await api.writeText(p, c, s, d); ok = true; } finally { finish(ok ? c : null); }
    });
    const remaining = refresh();
    const stillPending = new Set(remaining.map(f => f.path));
    const savedClean = snapshot
      .map(f => f.path)
      .filter(p => !failed.some(x => x.path === p) && !stillPending.has(p));
    if (savedClean.length) dropDrafts(localDraftStore(), savedClean);
    if (failed.length) {
      setError(`No se pudo guardar ${failed.map(f => f.path).join(', ')}: ${failed[0].error}`);
      return false;
    }
    if (remaining.length) {
      setError(`Hay cambios nuevos sin guardar en ${remaining.map(f => f.path).join(', ')}.`);
      return false;
    }
    return true;
  };
  const discard = async () => {
    const paths = pendingFiles().map(f => f.path);
    // Eliminar borradores antes de marcar limpio evita perder el rastro si falla el almacenamiento.
    dropDrafts(localDraftStore(), paths);
    // Marcar limpio evita que el guardado automático de borradores los recupere al cerrar.
    paths.forEach(markClean);
    refresh();
    return true;
  };
  return (
    <Show when={open()}>
      <div class="scrim guard" role="alertdialog" aria-modal="true" aria-label="Archivos sin guardar" onKeyDown={e => { if (e.key === 'Escape' && !busy()) { e.stopPropagation(); setOpen(false); } }}>
        <div class="guard-box">
          <h2 class="serif">Hay archivos sin guardar</h2>
          <ul><For each={files()}>{f => <li class="mono">{f.path}</li>}</For></ul>
          <p class="quiet">Conservar el borrador no modifica los archivos: recuperas los cambios al volver a abrirlos.</p>
          <Show when={error()}><p class="card-err" role="alert">{error()}</p></Show>
          <div class="row">
            <button class="btn quiet" disabled={busy()} onClick={() => setOpen(false)}>Cancelar</button><span class="grow" />
            <button class="btn quiet" disabled={busy()} onClick={() => void run(discard)}>Descartar</button>
            <button class="btn quiet" disabled={busy()} onClick={() => void run(async () => { keepDrafts(localDraftStore(), pendingFiles()); return true; })}>Conservar borrador</button>
            <button class="btn solid" disabled={busy()} ref={el => queueMicrotask(() => el.focus())} onClick={() => void run(save)}>Guardar y cerrar</button>
          </div>
        </div>
      </div>
    </Show>
  );
}
