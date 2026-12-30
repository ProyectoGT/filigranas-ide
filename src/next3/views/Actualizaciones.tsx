// Actualizaciones: dice qué versión hay, la descarga y la instala con confirmación porque reinicia la app.
import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import { updateBlockers, updateDownload, updateInstall, updateStatus } from '../../ipc';
import { safeIpc } from '../../app/ipcTyped';
import { appActions, appState } from '../../app/store';

export function Actualizaciones() {
  const [busy, setBusy] = createSignal<'comprobar' | 'descargar' | 'instalar' | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [comprobada, setComprobada] = createSignal(false);
  const [confirmar, setConfirmar] = createSignal(false);
  const [bloqueos, setBloqueos] = createSignal<string[]>([]);
  let vivo = true;
  onCleanup(() => { vivo = false; });
  const info = () => appState.updateInfo;

  onMount(() => void safeIpc(() => updateStatus()).then(r => { if (vivo && r.ok && r.data && !busy() && !comprobada()) appActions.noteUpdate(r.data); }));

  const hacer = async (que: 'comprobar' | 'descargar' | 'instalar', fn: () => Promise<string | null>) => {
    if (busy()) return;
    setBusy(que); setError(null); setConfirmar(false);
    const fallo = await fn();
    if (vivo) { setError(fallo); setBusy(null); }
  };
  const comprobar = () => hacer('comprobar', async () => {
    const e = await appActions.checkUpdates();
    setComprobada(!e);
    return e;
  });
  const descargar = () => hacer('descargar', async () => {
    const r = await safeIpc(() => updateDownload());
    if (r.ok) { appActions.noteUpdate(r.data); return null; }
    return r.error.message;
  });
  const pedirInstalar = () => hacer('instalar', async () => {
    const r = await safeIpc(() => updateBlockers());
    if (!r.ok) return r.error.message;
    setBloqueos(r.data ?? []);
    if (vivo) setConfirmar(true);
    return null;
  });
  const instalar = () => hacer('instalar', async () => {
    const r = await safeIpc(() => updateInstall(true));
    return r.ok ? null : r.error.message;
  });

  const texto = () => {
    const i = info();
    if (busy() === 'comprobar') return 'Buscando una versión nueva…';
    if (busy() === 'descargar') return `Descargando la versión ${i?.version ?? ''}…`;
    if (i?.version) return `Versión ${i.version} ${i.downloaded ? 'descargada, lista para instalar' : 'disponible'} · tienes la ${i.current}`;
    if (i && comprobada()) return `Tienes la última versión, ${i.current}`;
    return i ? `Tienes la versión ${i.current}` : 'Busca una versión nueva de Filigranas';
  };

  return (
    <>
      <div class="set-row" data-update-row>
        <div><b>Actualizaciones</b><span role="status">{texto()}</span>
          <Show when={info()?.version && info()?.notes}><span>{info()!.notes}</span></Show>
          <Show when={error()}><span class="bad" role="alert">{error()}</span></Show></div>
        <span class="grow" />
        <span class="row"><button class="btn quiet" disabled={!!busy()} onClick={() => void comprobar()}>Comprobar</button>
        <Show when={info()?.version}>
          <Show when={info()!.downloaded} fallback={<button class="btn solid" disabled={!!busy()} onClick={() => void descargar()}>Descargar</button>}>
            <button class="btn solid" disabled={!!busy() || confirmar()} onClick={() => void pedirInstalar()}>Instalar…</button>
          </Show>
        </Show></span>
      </div>
      <Show when={confirmar()}>
        <div class="set-row sub" data-update-confirm>
          <div><b>{bloqueos().length ? 'Ahora no se puede instalar' : 'Filigranas se cerrará y volverá a abrirse'}</b><span>{bloqueos().length ? bloqueos().join(' · ') : `Se instalará la versión ${info()?.version}.`}</span></div>
          <span class="grow" />
          <span class="row"><button class="btn quiet" onClick={() => setConfirmar(false)}>Cancelar</button>
          <Show when={!bloqueos().length} fallback={<button class="btn quiet" onClick={() => void pedirInstalar()}>Volver a mirar</button>}>
            <button class="btn solid" onClick={() => void instalar()}>Instalar y reiniciar</button>
          </Show></span>
        </div>
      </Show>
    </>
  );
}
