// Ajustes reales de conexiones y seguridad (porta NextConnectionsPanel al vocabulario
// `set-row` de Next): Coolify, Cloudflare, Remote, Seguridad y preferencias del núcleo.
// Los tokens sólo viajan al llavero y se borran del formulario en cuanto se envían.
import { For, Show, createSignal, onMount } from 'solid-js';
import {
  cloudflare, coolify, legacyCredentials, remotePairing, sandboxes,
  type DiscoveredCoolifyService, type CoolifyInstance,
  type RemoteDevice, type RemoteServerStatus, type SandboxDiagnostics,
} from '../../ipc';
import { safeIpc } from '../../app/ipcTyped';
import { appActions, appState, type TempoPref } from '../../app/store';
import { controlActions } from '../../app/control/controlStore';
import { credencialesVista, type EstadoCredenciales } from '../data/veracidad';

const toast = (ok: boolean, m: string) => appActions.pushToast(m, ok ? 'ok' : 'error');

export function RealConexiones() {
  const [inst, setInst] = createSignal<CoolifyInstance[]>([]);
  const [svc, setSvc] = createSignal<Record<string, DiscoveredCoolifyService[]>>({});
  const [dkName, setDkName] = createSignal('staging');
  const [dkUrl, setDkUrl] = createSignal('');
  const [dkToken, setDkToken] = createSignal('');
  const [cfId, setCfId] = createSignal('cloudflare-staging');
  const [cfToken, setCfToken] = createSignal('');
  const [devices, setDevices] = createSignal<RemoteDevice[]>([]);
  const [server, setServer] = createSignal<RemoteServerStatus | null>(null);
  const [invite, setInvite] = createSignal<string | null>(null);

  const refresh = async () => {
    const [d, r, s] = await Promise.all([safeIpc(() => coolify.listInstances()), safeIpc(() => remotePairing.listDevices()), safeIpc(() => remotePairing.serverStatus())]);
    if (d.ok) setInst(d.data);
    if (r.ok) setDevices(r.data);
    if (s.ok) setServer(s.data);
  };
  onMount(() => void refresh());

  const saveDk = async (e: Event) => {
    e.preventDefault();
    const url = dkUrl().trim(), token = dkToken().trim();
    if (!url || !token) return;
    const res = await safeIpc(() => coolify.saveInstance({ name: dkName().trim() || 'coolify', endpointUrl: url, apiToken: token }));
    setDkToken('');
    if (res.ok) { setDkUrl(''); await refresh(); toast(true, `Instancia ${res.data.name} guardada en el llavero`); } else toast(false, res.error.message);
  };
  const importCf = async (e: Event) => {
    e.preventDefault();
    const id = cfId().trim(), tok = cfToken().trim();
    if (!id || !tok) return;
    const res = await safeIpc(() => cloudflare.importConnection(id, tok));
    setCfToken('');
    toast(res.ok, res.ok ? `Conexión Cloudflare ${id} guardada en el llavero` : res.error.message);
  };

  return (
    <>
      <h3 class="set-sub">Coolify</h3>
      <div class="set-rows">
        <For each={inst()} fallback={<p class="quiet">Sin instancias de Coolify.</p>}>{i => (
          <>
            <div class="set-row"><div><b>{i.name}</b><span class="mono">{i.endpointUrl}</span><Show when={i.lastError}><span class="bad">{i.lastError}</span></Show></div><span class="grow" />
              <em>{i.status}{i.coolifyVersion ? ' · ' + i.coolifyVersion : ''}</em>
              <button class="btn quiet" onClick={async () => { const r = await safeIpc(() => coolify.testInstance(i.instanceId)); toast(r.ok, r.ok ? `${i.name}: ${r.data.status}` : r.error.message); void refresh(); }}>Probar</button>
              <button class="btn quiet" onClick={async () => { const r = await safeIpc(() => coolify.discoverServices(i.instanceId)); if (r.ok) setSvc(m => ({ ...m, [i.instanceId]: r.data })); else toast(false, r.error.message); }}>Descubrir</button>
            </div>
            <For each={svc()[i.instanceId] ?? []}>{x => (
              <div class="set-row sub"><div><b>{x.projectName} · {x.serviceName}</b><span>{x.environmentName} · {x.serviceKind}{x.branch ? ' · ' + x.branch : ''}{x.domains.length ? ' · ' + x.domains.join(', ') : ''}</span></div><span class="grow" /><em>{x.status}{x.autoDeploy ? ' · auto' : ''}</em></div>
            )}</For>
          </>
        )}</For>
        <form class="set-row form" onSubmit={saveDk}>
          <input aria-label="Nombre de la instancia" value={dkName()} onInput={e => setDkName(e.currentTarget.value)} />
          <input aria-label="URL de Coolify" placeholder="https://coolify…" value={dkUrl()} onInput={e => setDkUrl(e.currentTarget.value)} />
          <input aria-label="Token de API" type="password" autocomplete="off" placeholder="Token (sólo al llavero)" value={dkToken()} onInput={e => setDkToken(e.currentTarget.value)} />
          <button class="btn solid" type="submit">Guardar</button>
        </form>
      </div>

      <h3 class="set-sub">Cloudflare</h3>
      <form class="set-rows" onSubmit={importCf}>
        <div class="set-row form">
          <input aria-label="Identificador de la conexión" value={cfId()} onInput={e => setCfId(e.currentTarget.value)} />
          <input aria-label="Token de Cloudflare" type="password" autocomplete="off" placeholder="Token (sólo al llavero)" value={cfToken()} onInput={e => setCfToken(e.currentTarget.value)} />
          <button class="btn solid" type="submit">Importar</button>
        </div>
      </form>

      <h3 class="set-sub">Remote</h3>
      <div class="set-rows">
        <div class="set-row"><div><b>Servidor</b><span>{server()?.running ? `Escuchando en ${server()!.addr ?? '—'} · ${server()!.connected.length} conectados` : 'Detenido'}</span></div><span class="grow" />
          <button class="btn quiet" onClick={() => void refresh()}>Actualizar</button>
          <button class="btn solid" onClick={async () => { const r = await safeIpc(() => remotePairing.createInvite()); if (r.ok) setInvite(r.data.link); else toast(false, r.error.message); }}>Invitar equipo</button>
        </div>
        <Show when={invite()}>{link => (
          <div class="set-row"><div><b>Enlace de invitación</b><span>Caduca en 5 minutos y sirve una vez.</span><span class="mono">{link()}</span></div><span class="grow" />
            <button class="btn quiet" onClick={() => void navigator.clipboard?.writeText(link()).then(() => toast(true, 'Enlace copiado'))}>Copiar</button>
            <button class="btn quiet" onClick={() => setInvite(null)}>Ocultar</button>
          </div>
        )}</Show>
        <For each={devices().filter(d => !d.revoked)} fallback={<p class="quiet">Sin equipos emparejados.</p>}>{d => (
          <div class="set-row"><div><b>{d.deviceName}</b><span class="mono">{d.hostId}</span></div><span class="grow" />
            <button class="btn quiet" onClick={async () => { await safeIpc(() => remotePairing.revokeDevice(d.id)); void refresh(); }}>Revocar</button></div>
        )}</For>
      </div>
    </>
  );
}

export function RealSeguridad() {
  const [legacy, setLegacy] = createSignal<EstadoCredenciales>({ fase: 'cargando' });
  const [diag, setDiag] = createSignal<SandboxDiagnostics | null>(null);
  const comprobar = async () => {
    setLegacy({ fase: 'cargando' });
    const r = await safeIpc(() => legacyCredentials.status());
    setLegacy(r.ok ? { fase: 'listo', pending: r.data.pending.length } : { fase: 'error', mensaje: r.error.message });
  };
  onMount(comprobar);
  const cred = () => credencialesVista(legacy());
  return (
    <div class="set-rows">
      <div class="set-row"><div><b>Control H4</b><span>Aprobaciones, conexiones y políticas de despliegue</span></div><span class="grow" /><button class="btn solid" onClick={() => controlActions.open(undefined, appState.activeProject)}>Abrir</button></div>
      <div class="set-row"><div><b>Credenciales heredadas</b><span>{cred().detalle}</span></div><span class="grow" /><Show when={legacy().fase === 'error'}><button class="btn quiet" onClick={comprobar}>Reintentar</button></Show><em class={cred().clase}>{cred().etiqueta}</em></div>
      <div class="set-row"><div><b>Sandboxes (sbx)</b><span>{diag() ? `${diag()!.available ? 'Disponible' : 'No disponible'}${diag()!.version ? ' · ' + diag()!.version : ''} · ${diag()!.reason}` : 'Sin diagnosticar'}</span></div><span class="grow" />
        <button class="btn quiet" onClick={async () => { const r = await safeIpc(() => sandboxes.diagnostics()); if (r.ok) setDiag(r.data); else toast(false, r.error.message); }}>Diagnosticar</button></div>
    </div>
  );
}

/** Preferencias del núcleo que Next no tenía: tempo, sonido, Focus, composición, Codex y actualizaciones. */
export function RealPreferencias() {
  const tempos: [TempoPref, string][] = [['auto', 'Auto'], ['ceremonial', 'Ceremonial'], ['instrumental', 'Instrumental']];
  return (
    <div class="set-rows">
      <div class="set-row"><div><b>Tema Codex</b><span>Negro AMOLED para pantallas OLED</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.theme === 'amoled'} onChange={e => appActions.setTheme(e.currentTarget.checked ? 'amoled' : 'dark')} /><i /></label></div>
      <div class="set-row"><div><b>Calma</b><span>Reduce movimiento en todo el núcleo</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.calma} onChange={e => appActions.setCalma(e.currentTarget.checked)} /><i /></label></div>
      <div class="set-row"><div><b>Sonido táctil</b><span>Clics y avisos sonoros</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.soundEnabled} onChange={e => appActions.setSoundEnabled(e.currentTarget.checked)} /><i /></label></div>
      <div class="set-row"><div><b>Tempo</b><span>Ritmo de las animaciones</span></div><span class="grow" />
        <div class="seg-mini"><For each={tempos}>{([k, l]) => <button classList={{ on: appState.tempoPref === k }} onClick={() => appActions.setTempoPref(k)}>{l}</button>}</For></div></div>
      <div class="set-row"><div><b>Composición adaptativa</b><span>Reparte el espacio según la tarea</span></div><span class="grow" /><label class="toggle"><input type="checkbox" checked={appState.autoComp} onChange={() => appActions.toggleAutoComp()} /><i /></label></div>
      <div class="set-row"><div><b>Actualizaciones</b><span>Busca una versión nueva de Filigranas</span></div><span class="grow" /><button class="btn quiet" onClick={() => void appActions.checkUpdates()}>Comprobar</button></div>
    </div>
  );
}
