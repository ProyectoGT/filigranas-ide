import { Show } from 'solid-js';
import { WindowControls } from '../ui/WindowChrome';
import { DatosAjustes } from './DatosAjustes';

export function RecuperarPerfil(props: { windows: boolean; error?: string }) {
  return (
    <div class="profile-startup">
      <header class="profile-startup-header">
        <div class="drag-strip" data-tauri-drag-region />
        <Show when={props.windows}><WindowControls /></Show>
      </header>
      <main class="set-body" tabindex="0">
        <Show when={props.error} fallback={<p role="status">Abriendo el perfil de Filigranas…</p>}>
          <h2>Recuperar el perfil</h2>
          <p role="alert">No se pudo abrir la base del perfil. {props.error}</p>
          <p>Elige una copia o importa un archivo. Después, cierra y vuelve a abrir Filigranas para aplicar la restauración.</p>
          <DatosAjustes recuperacion />
        </Show>
      </main>
    </div>
  );
}
