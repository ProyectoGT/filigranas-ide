// Panel de Ajustes y Conexiones H4 en lenguaje Filigranas Next:
// Temas (Claro / Noche / Codex), Calma, Proveedores, Dokploy, Cloudflare, Remote, Sandboxes y Seguridad.
import { For, Show, createSignal, onMount, type Component } from 'solid-js';
import {
  cloudflare,
  dokploy,
  legacyCredentials,
  remotePairing,
  sandboxes,
  type DiscoveredDokployService,
  type DokployInstance,
  type LegacyCredentialsStatus,
  type RemoteDevice,
} from '../../ipc';
import type { ThemeId } from '../../ui/store';
import { controlActions } from '../control/controlStore';
import { safeIpc } from '../ipcTyped';
import { appActions, appState } from '../store';

type SettingsTab = 'general' | 'proveedores' | 'dokploy' | 'cloudflare' | 'remote' | 'seguridad';

export const NextConnectionsPanel: Component = () => {
  const [tab, setTab] = createSignal<SettingsTab>('general');

  // Dokploy state (token nunca se persiste en estado global ni localStorage)
  const [dkInstances, setDkInstances] = createSignal<DokployInstance[]>([]);
  const [dkName, setDkName] = createSignal('staging');
  const [dkUrl, setDkUrl] = createSignal('');
  const [dkToken, setDkToken] = createSignal('');
  const [dkServices, setDkServices] = createSignal<DiscoveredDokployService[]>([]);

  // Cloudflare state
  const [cfConnId, setCfConnId] = createSignal('cloudflare-staging');
  const [cfToken, setCfToken] = createSignal('');

  // Remote state
  const [remoteDevices, setRemoteDevices] = createSignal<RemoteDevice[]>([]);
  const [inviteLink, setInviteLink] = createSignal<string | null>(null);

  // Legacy credentials status
  const [legacyStatus, setLegacyStatus] = createSignal<LegacyCredentialsStatus | null>(null);

  const refreshH4 = async () => {
    const [dkRes, devRes, legRes] = await Promise.all([
      safeIpc(() => dokploy.listInstances()),
      safeIpc(() => remotePairing.listDevices()),
      safeIpc(() => legacyCredentials.status()),
    ]);
    if (dkRes.ok) setDkInstances(dkRes.data);
    if (devRes.ok) setRemoteDevices(devRes.data);
    if (legRes.ok) setLegacyStatus(legRes.data);
  };

  onMount(() => {
    void refreshH4();
  });

  const saveDokployInstance = async (e: Event) => {
    e.preventDefault();
    const url = dkUrl().trim();
    const token = dkToken().trim();
    if (!url || !token) return;
    const res = await safeIpc(() =>
      dokploy.saveInstance({ name: dkName().trim() || 'dokploy', endpointUrl: url, apiToken: token }),
    );
    setDkToken('');
    if (res.ok) {
      setDkUrl('');
      await refreshH4();
      appActions.pushToast(`Instancia ${res.data.name} guardada en el llavero`, 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  const importCloudflare = async (e: Event) => {
    e.preventDefault();
    const cid = cfConnId().trim();
    const tok = cfToken().trim();
    if (!cid || !tok) return;
    const res = await safeIpc(() => cloudflare.importConnection(cid, tok));
    setCfToken('');
    if (res.ok) {
      appActions.pushToast(`Conexión Cloudflare ${cid} guardada en el llavero`, 'ok');
    } else {
      appActions.pushToast(res.error.message, 'error');
    }
  };

  return (
    <div class="drawer-section">
      <div class="seg-pill" role="tablist" aria-label="Secciones de ajustes" style={{ 'flex-wrap': 'wrap' }}>
        {(
          [
            ['general', 'Apariencia'],
            ['proveedores', 'Proveedores'],
            ['dokploy', 'Dokploy'],
            ['cloudflare', 'Cloudflare'],
            ['remote', 'Remote'],
            ['seguridad', 'Seguridad'],
          ] as [SettingsTab, string][]
        ).map(([k, lbl]) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab() === k}
            class={tab() === k ? 'on' : ''}
            onClick={() => setTab(k)}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* ═══ APARIENCIA ═══ */}
      <Show when={tab() === 'general'}>
        <div class="next-card">
          <h3>Tema</h3>
          <div class="seg-pill" role="radiogroup" aria-label="Tema de Filigranas">
            {(
              [
                ['light', 'Claro'],
                ['dark', 'Noche'],
                ['amoled', 'Codex'],
              ] as [ThemeId, string][]
            ).map(([th, label]) => (
              <button
                type="button"
                role="radio"
                aria-checked={appState.theme === th}
                class={appState.theme === th ? 'on' : ''}
                onClick={() => appActions.setTheme(th)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <ul class="rows">
          <li>
            <span>Modo Calma (reduce movimiento)</span>
            <button
              type="button"
              class={`btn sm ${appState.calma ? 'solid' : 'subtle'}`}
              onClick={() => appActions.setCalma(!appState.calma)}
            >
              {appState.calma ? 'Activo' : 'Inactivo'}
            </button>
          </li>
          <li>
            <span>Sonido táctil</span>
            <button
              type="button"
              class={`btn sm ${appState.soundEnabled ? 'solid' : 'subtle'}`}
              onClick={() => appActions.setSoundEnabled(!appState.soundEnabled)}
            >
              {appState.soundEnabled ? 'Activo' : 'Silencio'}
            </button>
          </li>
          <li>
            <span>Actualizaciones</span>
            <button
              type="button"
              class="btn sm subtle"
              onClick={() => void appActions.checkUpdates()}
            >
              Comprobar
            </button>
          </li>
        </ul>
      </Show>

      {/* ═══ PROVEEDORES ═══ */}
      <Show when={tab() === 'proveedores'}>
        <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
          <span class="drawer-hint" style={{ margin: 0 }}>
            Credenciales locales fuera de prompts y Brain.
          </span>
          <button
            type="button"
            class="btn sm subtle"
            onClick={() => void appActions.loadProvidersAndJev()}
          >
            Comprobar
          </button>
        </div>
        <ul class="rows">
          <For each={appState.providersHealth}>
            {(p) => (
              <li>
                <div>
                  <div style={{ 'font-weight': 500, 'text-transform': 'capitalize' }}>{p.id}</div>
                  <div style={{ 'font-size': '12px', color: 'var(--ink3)' }}>{p.message || 'Sin comprobar'}</div>
                </div>
                <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
                  <em class={p.connected ? 'ok' : 'bad'}>{p.connected ? 'conectado' : 'inactivo'}</em>
                  <button
                    type="button"
                    class="btn sm subtle"
                    onClick={() => void appActions.probeProvider(p.id)}
                  >
                    Probar
                  </button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>

      {/* ═══ DOKPLOY (H4.5) ═══ */}
      <Show when={tab() === 'dokploy'}>
        <form class="next-card" onSubmit={(e) => void saveDokployInstance(e)}>
          <h3>Conectar instancia Dokploy</h3>
          <input
            class="next-input"
            placeholder="Nombre (ej. cert-staging)"
            value={dkName()}
            onInput={(e) => setDkName(e.currentTarget.value)}
            required
          />
          <input
            class="next-input mono"
            placeholder="https://panel.ejemplo.test"
            value={dkUrl()}
            onInput={(e) => setDkUrl(e.currentTarget.value)}
            required
          />
          <input
            type="password"
            class="next-input mono"
            placeholder="API Key (se guarda solo en el llavero OS)"
            value={dkToken()}
            onInput={(e) => setDkToken(e.currentTarget.value)}
            autocomplete="off"
            required
          />
          <button type="submit" class="btn sm solid">
            Guardar en llavero
          </button>
        </form>

        <ul class="rows">
          <For each={dkInstances()}>
            {(inst) => (
              <li>
                <div>
                  <div style={{ 'font-weight': 500 }}>{inst.name}</div>
                  <div class="mono" style={{ 'font-size': '11.5px', color: 'var(--ink3)' }}>
                    {inst.endpointUrl}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    class="btn sm subtle"
                    onClick={async () => {
                      const res = await safeIpc(() => dokploy.testInstance(inst.instanceId));
                      if (res.ok) {
                        await refreshH4();
                        appActions.pushToast(`Dokploy ${inst.name}: ${res.data.status}`, 'ok');
                      } else {
                        appActions.pushToast(res.error.message, 'error');
                      }
                    }}
                  >
                    Probar
                  </button>
                  <button
                    type="button"
                    class="btn sm subtle"
                    onClick={async () => {
                      const res = await safeIpc(() => dokploy.discoverServices(inst.instanceId));
                      if (res.ok) setDkServices(res.data);
                      else appActions.pushToast(res.error.message, 'error');
                    }}
                  >
                    Descubrir
                  </button>
                </div>
              </li>
            )}
          </For>
        </ul>

        <Show when={dkServices().length > 0}>
          <h3>Servicios descubiertos ({dkServices().length})</h3>
          <ul class="rows">
            <For each={dkServices()}>
              {(svc) => (
                <li>
                  <span>{svc.serviceName}</span>
                  <em>{svc.serviceKind}</em>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>

      {/* ═══ CLOUDFLARE (H4.6) ═══ */}
      <Show when={tab() === 'cloudflare'}>
        <form class="next-card" onSubmit={(e) => void importCloudflare(e)}>
          <h3>Importar token Cloudflare</h3>
          <input
            class="next-input mono"
            placeholder="connectionId (ej. cert-zona)"
            value={cfConnId()}
            onInput={(e) => setCfConnId(e.currentTarget.value)}
            required
          />
          <input
            type="password"
            class="next-input mono"
            placeholder="API Token scoped (solo llavero OS)"
            value={cfToken()}
            onInput={(e) => setCfToken(e.currentTarget.value)}
            autocomplete="off"
            required
          />
          <button type="submit" class="btn sm solid">
            Importar al llavero
          </button>
        </form>
      </Show>

      {/* ═══ REMOTE (H4.2) ═══ */}
      <Show when={tab() === 'remote'}>
        <div class="next-card">
          <h3>Emparejamiento Remote</h3>
          <p class="drawer-hint" style={{ margin: 0 }}>
            Servidor: {appState.remoteStatus?.running ? 'Activo' : 'Detenido'}
          </p>
          <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
            <button
              type="button"
              class="btn sm solid"
              onClick={async () => {
                const res = await safeIpc(() => remotePairing.createInvite());
                if (res.ok) {
                  setInviteLink(res.data.link);
                  appActions.pushToast('Invitación de un uso creada (5 min)', 'ok');
                } else {
                  appActions.pushToast(res.error.message, 'error');
                }
              }}
            >
              Crear invitación (5 min)
            </button>
            <button
              type="button"
              class="btn sm subtle"
              onClick={() => void refreshH4()}
            >
              Actualizar equipos
            </button>
          </div>
          <Show when={inviteLink()}>
            {(lnk) => (
              <div style={{ 'font-size': '11.5px', color: 'var(--ink2)' }}>
                <div class="mono" style={{ 'word-break': 'break-all', margin: '6px 0' }}>
                  {lnk()}
                </div>
                <button
                  type="button"
                  class="btn sm subtle"
                  onClick={() => {
                    void navigator.clipboard?.writeText(lnk());
                    setInviteLink(null);
                    appActions.pushToast('Invitación copiada y ocultada', 'ok');
                  }}
                >
                  Copiar y ocultar
                </button>
              </div>
            )}
          </Show>
        </div>

        <ul class="rows">
          <For each={remoteDevices()}>
            {(dev) => (
              <li>
                <span>{dev.deviceName}</span>
                <button
                  type="button"
                  class="btn sm subtle"
                  onClick={async () => {
                    await safeIpc(() => remotePairing.revokeDevice(dev.id));
                    await refreshH4();
                  }}
                >
                  Revocar
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      {/* ═══ SEGURIDAD Y CONTROL H4 ═══ */}
      <Show when={tab() === 'seguridad'}>
        <div class="next-card">
          <h3>Centro de control H4 y parada global</h3>
          <p class="drawer-hint" style={{ margin: 0 }}>
            Aprobaciones pendientes, acciones inciertas y parada inmediata de integraciones.
          </p>
          <button
            type="button"
            class="btn sm solid"
            onClick={() => controlActions.open(undefined, appState.activeProject)}
          >
            Abrir panel de control (⌘⇧X)
          </button>
        </div>

        <ul class="rows">
          <li>
            <span>Sandboxes (`sbx`)</span>
            <em class={appState.sandboxDiagnostics?.available ? 'ok' : 'warn'}>
              {appState.sandboxDiagnostics?.available ? 'disponible' : 'no disponible (fail-closed)'}
            </em>
          </li>
          <li>
            <span>Credenciales heredadas en copias</span>
            <em class={(legacyStatus()?.pending?.length ?? 0) === 0 ? 'ok' : 'warn'}>
              {(legacyStatus()?.pending?.length ?? 0) === 0
                ? 'limpio'
                : `${legacyStatus()!.pending.length} pendientes`}
            </em>
          </li>
          <li>
            <span>Diagnóstico `sbx`</span>
            <button
              type="button"
              class="btn sm subtle"
              onClick={async () => {
                const res = await safeIpc(() => sandboxes.diagnostics());
                if (res.ok) {
                  appActions.pushToast(
                    res.data.available ? `sbx ${res.data.version ?? 'disponible'}` : 'sbx no disponible',
                    res.data.available ? 'ok' : 'warn',
                  );
                }
              }}
            >
              Verificar
            </button>
          </li>
        </ul>
      </Show>
    </div>
  );
};
