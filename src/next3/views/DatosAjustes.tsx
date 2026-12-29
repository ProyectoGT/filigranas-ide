// RF-28: Ajustes › Datos. Copias del perfil, exportar, importar y restaurar en el próximo arranque.
// Nada sustituye la base abierta: restaurar o importar deja un pendiente que el núcleo aplica al
// abrir Filigranas, tras guardar la base vigente como copia «pre-restore».
import { For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { open, save } from '@tauri-apps/plugin-dialog';
import { dataBackups, type DataBackup, type RestoreStatus } from '../../ipc';
import { etiquetaCopia, fechaCopia, nombreExportacion, tamano } from '../data/datos';
import { Icon } from '../ui/Icon';

const msg = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : 'Error desconocido');

export function DatosAjustes(props: { recuperacion?: boolean }) {
  const [copias, setCopias] = createSignal<DataBackup[] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [pendiente, setPendiente] = createSignal<RestoreStatus | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [nota, setNota] = createSignal<{ ok: boolean; text: string } | null>(null);
  const [confirmar, setConfirmar] = createSignal<string | null>(null);
  const [borrado, setBorrado] = createSignal<DataBackup | null>(null);
  // Qué queda si se borra la copia elegida; se pregunta al núcleo cada vez que se abre el diálogo.
  const [alternativa, setAlternativa] = createSignal<'comprobando' | 'queda' | 'ninguna' | 'desconocida'>('comprobando');
  let consulta = 0;
  let dialogo!: HTMLDialogElement;
  let cancelarBorrado!: HTMLButtonElement;
  let cabeceraCopias!: HTMLDivElement;
  let origenBorrado: HTMLButtonElement | undefined;
  let avisoConfirmacion: ReturnType<typeof setTimeout> | undefined;
  const limpiarConfirmacion = () => {
    clearTimeout(avisoConfirmacion);
    setConfirmar(null);
  };
  onCleanup(() => clearTimeout(avisoConfirmacion));

  const cargar = async () => {
    const [l, s] = await Promise.allSettled([dataBackups.list(), dataBackups.status()]);
    if (l.status === 'fulfilled') setCopias(l.value);
    if (s.status === 'fulfilled') setPendiente(s.value);
    setError(l.status === 'rejected' ? msg(l.reason) : s.status === 'rejected' ? msg(s.reason) : null);
  };
  onMount(() => void cargar());

  const hacer = async (f: () => Promise<string | null>) => {
    if (busy()) return;
    limpiarConfirmacion();
    setBusy(true); setNota(null);
    try { const t = await f(); if (t) setNota({ ok: true, text: t }); }
    catch (e) { setNota({ ok: false, text: msg(e) }); }
    finally { setBusy(false); }
  };

  const crear = () => hacer(async () => { setCopias(await dataBackups.create()); return 'Copia creada y comprobada.'; });
  const exportar = (b: DataBackup) => hacer(async () => {
    const dest = await save({ defaultPath: nombreExportacion(b), filters: [{ name: 'Copia de Filigranas', extensions: ['sqlite3'] }] });
    if (!dest) return null;
    await dataBackups.exportTo(b.file, dest);
    return `Exportada a ${dest}. Contiene datos privados del perfil: guárdala en un lugar seguro.`;
  });
  const restaurar = (b: DataBackup) => {
    if (busy()) return;
    if (confirmar() !== b.file) {
      limpiarConfirmacion();
      setConfirmar(b.file);
      avisoConfirmacion = setTimeout(limpiarConfirmacion, 5000);
      return;
    }
    void hacer(async () => { setPendiente(await dataBackups.schedule({ file: b.file })); return 'Restauración programada. Se aplicará la próxima vez que abras Filigranas.'; });
  };
  const importar = () => hacer(async () => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'Copia de Filigranas', extensions: ['sqlite3', 'db'] }] });
    if (!path || Array.isArray(path)) return null;
    setPendiente(await dataBackups.schedule({ path }));
    return 'Archivo validado. Se importará la próxima vez que abras Filigranas.';
  });
  const cancelar = () => hacer(async () => { setPendiente(await dataBackups.cancel()); return 'Restauración cancelada; no se cambiará nada.'; });

  const pedirBorrado = (copia: DataBackup, origen: HTMLButtonElement) => {
    if (busy() || dialogo.open) return;
    limpiarConfirmacion();
    setNota(null);
    origenBorrado = origen;
    setBorrado(copia);
    dialogo.showModal();
    cancelarBorrado.focus();
    void comprobarAlternativa(copia.file);
  };
  const comprobarAlternativa = async (file: string) => {
    const actual = ++consulta;
    setAlternativa('comprobando');
    const resultado = await dataBackups.isLastRecoverable(file).then(ultima => ultima ? 'ninguna' as const : 'queda' as const, () => 'desconocida' as const);
    // Una respuesta tardía no puede decidir el aviso de otra copia.
    if (actual === consulta) setAlternativa(resultado);
  };
  const cerrarBorrado = () => {
    consulta++;
    dialogo.close();
    setBorrado(null);
    origenBorrado?.focus();
    origenBorrado = undefined;
  };
  const borrar = () => {
    const copia = borrado();
    if (!copia || alternativa() === 'comprobando') return;
    cerrarBorrado();
    cabeceraCopias.focus();
    void hacer(async () => {
      try { await dataBackups.delete(copia.file); }
      finally { await cargar(); }
      return 'Copia borrada.';
    });
  };
  const total = () => {
    const l = copias();
    const estado = pendiente();
    if (!l || !estado) return null;
    const todas = [...l, ...(estado.rawBackups ?? [])];
    if (!todas.length || todas.some(b => b.size === null)) return null;
    return todas.reduce((bytes, b) => bytes + (b.size ?? 0), 0);
  };

  return (
    <div class="datos" data-datos>
      <p class="quiet">Copias de la base de datos del perfil: proyectos, sesiones, borradores, Brain, ajustes y registros. No incluyen las claves del almacén seguro del sistema ni los archivos de Studio guardados en disco.</p>
      <Show when={pendiente()?.error}>{causa => (
        <div class="callout bad" role="alert" data-restore-failed>
          <Icon name="alert" size={16} />
          <div><strong>No se pudo restaurar la copia</strong><span>{causa()} Elige otra copia o cancela esta restauración.</span></div>
          <button class="btn quiet" disabled={busy()} onClick={() => void cancelar()}>Cancelar</button>
        </div>
      )}</Show>
      <Show when={(pendiente()?.rawBackups?.length ?? 0) > 0}>
        <div class="set-rows">
          <For each={pendiente()?.rawBackups}>{copia => (
            <div class="set-row" data-copia-bruta={copia.file}>
              <div><b>{etiquetaCopia(copia.label)}</b><span>{fechaCopia(copia)} · {tamano(copia.size)}</span><code>{copia.file}</code></div>
              <button class="btn quiet" disabled={busy()} onClick={e => pedirBorrado(copia, e.currentTarget)}>Borrar</button>
            </div>
          )}</For>
        </div>
      </Show>
      <Show when={pendiente()?.pending && !pendiente()?.error}>
        <div class="callout warn" role="status" data-restore-pending>
          <Icon name="alert" size={16} />
          <div><strong>Restauración pendiente</strong><span>Se aplicará al abrir Filigranas de nuevo. La base actual se guardará antes como copia.</span></div>
          <button class="btn quiet" disabled={busy()} onClick={() => void cancelar()}>Cancelar</button>
        </div>
      </Show>
      <div class="set-row">
        <div ref={cabeceraCopias} tabindex="-1"><b>Copias de seguridad</b><span>Se comprueba la integridad de cada copia al crearla</span>
          <Show when={total() !== null}><span>{tamano(total())} en copias</span></Show>
        </div>
        <span class="grow" />
        <div class="row">
          <button class="btn quiet" disabled={busy()} onClick={() => void importar()}>Importar…</button>
          <Show when={!props.recuperacion}>
            <button class="btn solid" disabled={busy()} onClick={() => void crear()}>Crear copia</button>
          </Show>
        </div>
      </div>
      <Show when={nota()}>{n => <p class={n().ok ? 'card-ok' : 'card-err'} role={n().ok ? 'status' : 'alert'}>{n().text}</p>}</Show>
      <Show when={error()}><p class="card-err" role="alert">No se pudieron leer los datos de recuperación: {error()} <button class="btn quiet" onClick={() => void cargar()}>Reintentar</button></p></Show>
      <Show when={copias()} fallback={<Show when={!error()}><p class="quiet" role="status">Leyendo copias…</p></Show>}>
        <div class="set-rows">
          <For each={copias()!} fallback={<p class="quiet">Todavía no hay copias. Crea una antes de cambios importantes.</p>}>{b => (
            <div class="set-row" data-copia={b.file}>
              <div><b>{etiquetaCopia(b.label)}</b><span>{fechaCopia(b)} · {tamano(b.size)}</span></div>
              <span class="grow" />
              <div class="backup-actions">
                <button class="btn quiet" disabled={busy()} onClick={() => void exportar(b)}>Exportar…</button>
                <button class="btn quiet" disabled={busy()} classList={{ warn: confirmar() === b.file }} onClick={() => restaurar(b)}>{confirmar() === b.file ? 'Pulsa otra vez para confirmar' : 'Restaurar'}</button>
                <button class="btn quiet" disabled={busy()} onClick={e => pedirBorrado(b, e.currentTarget)}>Borrar</button>
              </div>
            </div>
          )}</For>
        </div>
      </Show>
      <dialog ref={dialogo} class="guard-box backup-delete" role="alertdialog" aria-modal="true"
        aria-labelledby="backup-delete-title" aria-describedby="backup-delete-details"
        onCancel={e => { e.preventDefault(); cerrarBorrado(); }}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); cerrarBorrado(); }
        }}>
        <h2 class="serif" id="backup-delete-title">¿Borrar la copia?</h2>
        <div id="backup-delete-details">
          <Show when={borrado()} keyed>{copia => (
            <p><strong>{etiquetaCopia(copia.label)}</strong> · {fechaCopia(copia)} · {tamano(copia.size)}<br /><code>{copia.file}</code></p>
          )}</Show>
          <p>Esta acción no se puede deshacer.</p>
          <Show when={alternativa() === 'comprobando'}><p class="quiet" role="status">Comprobando si queda otra copia…</p></Show>
          <Show when={alternativa() === 'ninguna' || alternativa() === 'desconocida'}>
            <div class="callout warn" role="alert" data-ultima-copia>
              <Icon name="alert" size={16} />
              <Show when={alternativa() === 'ninguna'} fallback={
                <div><strong>Puede que sea tu última copia</strong><span>No se ha podido comprobar si queda otra que sirva para recuperar tus datos si la base se daña.</span></div>
              }>
                <div><strong>Te quedarás sin copias para recuperar tus datos</strong><span>No hay ninguna otra que sirva si la base se daña.</span></div>
              </Show>
            </div>
          </Show>
        </div>
        <div class="row">
          <button ref={cancelarBorrado} class="btn quiet" onClick={cerrarBorrado}>Cancelar</button>
          <span class="grow" />
          <button class="btn danger" disabled={alternativa() === 'comprobando'} onClick={borrar}>Borrar copia</button>
        </div>
      </dialog>
    </div>
  );
}
