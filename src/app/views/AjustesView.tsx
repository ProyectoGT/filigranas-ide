// Vista Ajustes · Contraluz VI (3 temas, Calma, Ritmo, Focus, Consola, Proveedores,
// Jev solo lectura y búsqueda por sinónimos).
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import type { ThemeId } from '../../ui/store';
import { SETTINGS_SEARCH_INDEX } from '../domain/formatters';
import { appActions, appState } from '../store';

const THEMES: { id: ThemeId; name: string; desc: string; swatch: string }[] = [
  { id: 'light', name: 'Claro · Papel mineral', desc: 'Luz diurna cálida y lectura nítida', swatch: '#F7F5F1' },
  { id: 'dark', name: 'Oscuro · Grafito', desc: 'Contraste equilibrado para sesiones largas', swatch: '#242528' },
  { id: 'amoled', name: 'Negro profundo', desc: 'Máximo recogimiento sobre superficies OLED', swatch: '#0D0D0F' },
];

export const AjustesView: Component = () => {
  const [search, setSearch] = createSignal('');
  const [newIdea, setNewIdea] = createSignal('');

  const matchingGroups = createMemo(() => {
    const q = search().trim().toLowerCase();
    if (!q) return new Set(SETTINGS_SEARCH_INDEX.map((s) => s.group));
    const hits = SETTINGS_SEARCH_INDEX.filter(
      (entry) =>
        entry.title.toLowerCase().includes(q) ||
        entry.keywords.some((k) => k.includes(q)),
    );
    return new Set(hits.map((h) => h.group));
  });

  return (
    <section class="view ajustes-view" aria-label="Ajustes">
      <header class="view-head">
        <div>
          <h1>Ajustes</h1>
          <p class="muted">Preferencias persistentes (esquema v1), apariencia Contraluz VI y salud del núcleo.</p>
        </div>
        <div>
          <label class="sr" for="settings-search">Buscar ajustes</label>
          <input
            id="settings-search"
            type="search"
            class="field-input"
            placeholder="Buscar ajustes (tema, calma, jev, foco…)"
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
        </div>
      </header>

      <div class="stack-md">
        <Show when={matchingGroups().has('apariencia')}>
          <article class="panel4">
            <div class="p4-lcd">
              <span>CONTRALUZ VI · INSTRUMENTO</span>
              <span>
                TEMA: {appState.theme.toUpperCase()} · RITMO: {appState.tempo.toUpperCase()} · CALMA: {appState.calma ? 'ON' : 'OFF'}
              </span>
            </div>
            <div class="theme-grid">
              <For each={THEMES}>
                {(th) => (
                  <button
                    type="button"
                    class={`theme-card ${appState.theme === th.id ? 'on' : ''}`}
                    aria-pressed={appState.theme === th.id}
                    onClick={() => appActions.setTheme(th.id)}
                  >
                    <span class="theme-swatch" style={{ background: th.swatch }} aria-hidden="true" />
                    <strong>{th.name}</strong>
                    <span class="muted">{th.desc}</span>
                  </button>
                )}
              </For>
            </div>

            <div class="pref-list">
              <div class="pref-row">
                <div>
                  <strong>Modo Calma</strong>
                  <p class="muted">Desactiva grano, textura y movimientos ambientales (`prefers-reduced-motion`).</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={appState.calma}
                  aria-label="Alternar modo Calma"
                  class={`rocker ${appState.calma ? 'on' : ''}`}
                  onClick={() => appActions.setCalma(!appState.calma)}
                >
                  <span class="rk-led" />
                  <span class="rk-paddle" />
                </button>
              </div>

              <div class="pref-row">
                <div>
                  <strong>Ritmo visual</strong>
                  <p class="muted">Orgánico anima las transiciones; Instrumental prioriza respuesta inmediata.</p>
                </div>
                <div class="seg">
                  <button
                    type="button"
                    class={appState.tempo === 'organico' ? 'on' : ''}
                    onClick={() => appActions.setTempo('organico')}
                  >
                    Orgánico
                  </button>
                  <button
                    type="button"
                    class={appState.tempo === 'instrumental' ? 'on' : ''}
                    onClick={() => appActions.setTempo('instrumental')}
                  >
                    Instrumental
                  </button>
                </div>
              </div>
            </div>
          </article>
        </Show>

        <Show when={matchingGroups().has('espacio')}>
          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">ESPACIO DE TRABAJO</span>
            </div>
            <div class="pref-list">
              <label class="pref-row">
                <div>
                  <strong>Modo Focus</strong>
                  <p class="muted">Oculta el explorador lateral para concentrar toda la atención en el diálogo.</p>
                </div>
                <input
                  type="checkbox"
                  checked={appState.focusMode}
                  onChange={(e) => appActions.setFocusMode(e.currentTarget.checked)}
                />
              </label>

              <label class="pref-row">
                <div>
                  <strong>Consola inferior desplegada</strong>
                  <p class="muted">Terminal xterm.js persistente, Servicios, Problemas y EQUIPO (solo lectura).</p>
                </div>
                <input
                  type="checkbox"
                  checked={appState.consoleOpen}
                  onChange={(e) => appActions.setConsole(e.currentTarget.checked)}
                />
              </label>
            </div>
          </article>
        </Show>

        <Show when={matchingGroups().has('motores')}>
          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">MOTORES Y PROVEEDORES ({appState.providersHealth.length})</span>
            </div>
            <Show
              when={appState.providersHealth.length > 0}
              fallback={<p class="muted">Sin datos de proveedores aún.</p>}
            >
              <div class="stack-sm">
                <For each={appState.providersHealth}>
                  {(prov) => (
                    <div class="attn-row">
                      <span class={`led ${prov.connected ? 'ok' : prov.connected === false ? 'bad' : ''}`} />
                      <div class="attn-text">
                        <strong>{prov.id}</strong>
                        <span class="muted">{prov.message || (prov.connected ? 'Conectado' : 'Sin verificar')}</span>
                      </div>
                      <Show when={prov.quotaModel}>
                        <span class="mono muted">{prov.quotaModel}</span>
                      </Show>
                      <button
                        type="button"
                        class="btn"
                        onClick={() => void appActions.probeProvider(prov.id)}
                      >
                        Comprobar
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </article>
        </Show>

        <Show when={matchingGroups().has('seguridad') || matchingGroups().has('diagnostico')}>
          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">ENTORNO, SANDBOXES, REMOTE, CLOUD Y BANDEJA</span>
              <button type="button" class="btn" onClick={() => void appActions.checkUpdates()}>
                Buscar actualizaciones
              </button>
            </div>
            <div class="stack-sm">
              <div class="attn-row">
                <span class={`led ${appState.sandboxDiagnostics?.available ? 'ok' : ''}`} />
                <div class="attn-text">
                  <strong>Docker Sandboxes (sbx)</strong>
                  <span class="muted">
                    {appState.sandboxDiagnostics?.available
                      ? `Disponible (${appState.sandboxDiagnostics.version ?? 'sbx'})`
                      : appState.sandboxDiagnostics?.reason ?? 'No detectado'}
                  </span>
                </div>
              </div>
              <div class="attn-row">
                <span class={`led ${appState.remoteStatus?.running ? 'ok' : ''}`} />
                <div class="attn-text">
                  <strong>Remote Pairing</strong>
                  <span class="muted">
                    {appState.remoteStatus?.running
                      ? `Activo en ${appState.remoteStatus.addr ?? 'local'}`
                      : 'Inactivo'}
                  </span>
                </div>
              </div>
            </div>

            <form
              class="form-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!newIdea().trim()) return;
                void appActions.createInboxIdea(newIdea());
                setNewIdea('');
              }}
            >
              <label class="sr" for="inbox-idea-input">Nueva idea en bandeja</label>
              <input
                id="inbox-idea-input"
                type="text"
                class="field-input grow"
                placeholder="Anotar idea rápida en la bandeja del proyecto…"
                value={newIdea()}
                onInput={(e) => setNewIdea(e.currentTarget.value)}
              />
              <button type="submit" class="btn">Anotar</button>
            </form>
            <Show when={appState.inboxItems.length > 0}>
              <div class="stack-sm">
                <For each={appState.inboxItems.slice(0, 5)}>
                  {(it) => (
                    <div class="attn-row">
                      <span class="attn-text">
                        <strong>{it.title}</strong>
                      </span>
                      <button
                        type="button"
                        class="btn"
                        onClick={() => void appActions.promoteInboxIdea(it.id)}
                      >
                        Promover a Flow
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </article>
        </Show>

        <Show when={matchingGroups().has('orquestacion') || matchingGroups().has('diagnostico')}>
          <article class="card">
            <div class="card-head">
              <span class="card-kicker mono">ORQUESTACIÓN JEV & DIAGNÓSTICO (H2)</span>
              <span class="mono badge">{appState.jevMode}</span>
            </div>
            <p class="muted">
              Superficies de H3 preparadas en modo <strong>solo lectura</strong> (`observe_only`). Decisiones registradas:{' '}
              <strong>{appState.jevDecisions.length}</strong> · Manifiestos de contexto:{' '}
              <strong>{appState.contextManifests.length}</strong>.
            </p>
            <p class="muted mono">
              Motor frontend: SolidJS 1.9 (sin especimen.js ni puente legacy) · Semáforo macOS: 48 pt · Contratos IPC: 359/359.
            </p>
          </article>
        </Show>
      </div>
    </section>
  );
};
