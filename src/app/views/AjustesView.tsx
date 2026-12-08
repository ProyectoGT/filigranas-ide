// Vista Ajustes · Contraluz VI §21 (Ajustes Reorganizados):
// Ordenados por alcance (Tú · Agentes · Proyecto · Conexiones · Sistema),
// búsqueda con sinónimos, tablero Resumen con LCDs y accesos rápidos,
// Calma en Movimiento y sonido, Ritmo + atajo de Focus reasignable en Workspace y teclado.
import { For, Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup, type Component } from 'solid-js';
import { jevMando, type JevOrchestrationState, type JevPinRecord } from '../../ipc';
import type { ThemeId } from '../../ui/store';
import { safeIpc } from '../ipcTyped';
import { appActions, appState, type FocusShortcut, type SettingsCatId, type TempoPref } from '../store';
import { controlActions, globallyPaused } from '../control/controlStore';
import { Icon, ProviderLogo, type IconName } from '../components/Icons';

type ScopeId = 'tu' | 'agentes' | 'proyecto' | 'conexiones' | 'sistema';

interface SettingsCatDef {
  id: SettingsCatId;
  label: string;
  icon: IconName;
  scope: ScopeId | null;
  status: () => { text: string; led: 'off' | 'ok' | 'dec' | 'bad' | 'tool' };
}

const SCOPE_LABELS: Record<ScopeId, string> = {
  tu: 'Tú · en este equipo',
  agentes: 'Agentes',
  proyecto: 'Proyecto',
  conexiones: 'Conexiones',
  sistema: 'Sistema',
};

const THEME_LABELS: Record<ThemeId, string> = {
  light: 'Claro',
  dark: 'Grafito',
  amoled: 'Negro profundo',
};

const SYNONYM_INDEX: { cat: SettingsCatId; label: string; syn: string }[] = [
  { cat: 'apariencia', label: 'Tema', syn: 'oscuro claro grafito negro modo apariencia color fondo' },
  { cat: 'movimiento', label: 'Calma', syn: 'reducir movimiento animaciones accesibilidad quieto distracciones' },
  { cat: 'movimiento', label: 'Sonido', syn: 'audio volumen silencio ruido' },
  { cat: 'atajos', label: 'Focus', syn: 'concentracion pantalla completa zen sesion larga' },
  { cat: 'atajos', label: 'Ritmo', syn: 'transiciones animaciones ceremonial instrumental velocidad' },
  { cat: 'atajos', label: 'Consola inferior', syn: 'barra estado cinta abajo' },
  { cat: 'atajos', label: 'Atajos de teclado', syn: 'teclas shortcuts combinaciones' },
  { cat: 'proveedores', label: 'Proveedores', syn: 'claude codex antigravity credenciales llave token api key cuota' },
  { cat: 'proveedores', label: 'Jev', syn: 'enrutamiento origen decision reglas' },
  { cat: 'roles', label: 'Roles y permisos', syn: 'project manager implementador auditor larry pm reglas automatizaciones' },
  { cat: 'integraciones', label: 'Conexiones', syn: 'remote movil github docker sandboxes dokploy cloudflare inbox' },
  { cat: 'extensiones', label: 'Extensiones', syn: 'skills plugins mcp capacidades' },
  { cat: 'datos', label: 'Privacidad y diagnóstico', syn: 'local diagnostico logs soporte' },
  { cat: 'acerca', label: 'Acerca de Filigranas', syn: 'version actualizaciones' },
];

function formatShortcut(k: FocusShortcut): string {
  return `${k.meta ? '⌘' : ''}${k.ctrl ? '⌃' : ''}${k.alt ? '⌥' : ''}${k.shift ? '⇧' : ''}${k.key === 'enter' ? '↩' : k.key.toUpperCase()}`;
}

export const AjustesView: Component = () => {
  const [capturingFocusKey, setCapturingFocusKey] = createSignal(false);
  const [newIdea, setNewIdea] = createSignal('');
  const [jevOrq, setJevOrq] = createSignal<JevOrchestrationState | null>(null);
  const [jevPins, setJevPins] = createSignal<JevPinRecord[]>([]);

  const refreshJevOrq = async () => {
    const project = appState.activeProject;
    if (!project) return;
    const [stRes, pinsRes] = await Promise.all([
      safeIpc(() => jevMando.estado(project)),
      safeIpc(() => jevMando.listarFijaciones(project)),
    ]);
    if (stRes.ok) setJevOrq(stRes.data);
    if (pinsRes.ok) setJevPins(pinsRes.data);
  };

  createEffect(() => {
    if (appState.settingsCat === 'proveedores' && appState.activeProject) {
      void refreshJevOrq();
    }
  });

  const activeProjectName = createMemo(
    () => appState.projects.find((p) => p.path === appState.activeProject)?.name ?? 'este proyecto',
  );

  // Captura interactiva del atajo de Focus (evolucion3.js §19)
  const onKeyCapture = (e: KeyboardEvent) => {
    if (!capturingFocusKey()) return;
    if (['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      setCapturingFocusKey(false);
      return;
    }
    if (!(e.metaKey || e.ctrlKey || e.altKey)) {
      appActions.pushToast('Usa al menos ⌘, ⌃ o ⌥ para no chocar con la escritura', 'warn');
      return;
    }
    const next: FocusShortcut = {
      meta: e.metaKey,
      ctrl: e.ctrlKey,
      alt: e.altKey,
      shift: e.shiftKey,
      key: e.key.toLowerCase(),
    };
    appActions.setFocusKey(next);
    setCapturingFocusKey(false);
    appActions.pushToast(`Atajo de Focus · ${formatShortcut(next)}`, 'ok');
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyCapture, true);
    onCleanup(() => window.removeEventListener('keydown', onKeyCapture, true));
  }

  const cats: SettingsCatDef[] = [
    { id: 'resumen', label: 'Resumen', icon: 'home', scope: null, status: () => ({ text: '', led: 'off' }) },
    {
      id: 'apariencia',
      label: 'Aspecto',
      icon: 'sun',
      scope: 'tu',
      status: () => ({ text: `${THEME_LABELS[appState.theme]} · Contraluz VI`, led: 'off' }),
    },
    {
      id: 'movimiento',
      label: 'Movimiento y sonido',
      icon: 'wave',
      scope: 'tu',
      status: () => ({
        text: appState.calma
          ? 'Calma activa'
          : `${appState.tempoPref} · ${appState.soundEnabled ? 'sonido activo' : 'sin sonido'}`,
        led: appState.calma ? 'tool' : 'off',
      }),
    },
    {
      id: 'atajos',
      label: 'Workspace y teclado',
      icon: 'keyboard',
      scope: 'tu',
      status: () => ({
        text: `Focus ${formatShortcut(appState.focusKey)} · ${appState.consoleMode === 'cinta' ? 'Cinta' : 'Consola'}`,
        led: 'off',
      }),
    },
    {
      id: 'proveedores',
      label: 'Proveedores y Jev',
      icon: 'key',
      scope: 'agentes',
      status: () => {
        const ok = appState.providersHealth.filter((p) => p.connected).length;
        const total = appState.providersHealth.length;
        const jevMode = jevOrq()?.modo ?? appState.h3Supervision?.jevAutonomyMode ?? 'off';
        return {
          text: total > 0 ? `${ok}/${total} conectados · Jev ${jevMode}` : `Sin comprobar · Jev ${jevMode}`,
          led: total === 0 ? 'off' : ok > 0 ? 'ok' : 'bad',
        };
      },
    },
    {
      id: 'roles',
      label: 'Equipo y permisos',
      icon: 'shield',
      scope: 'proyecto',
      status: () => ({
        text: `Automatizaciones ${globallyPaused() ? 'en pausa' : 'activas'}`,
        led: globallyPaused() ? 'dec' : 'ok',
      }),
    },
    {
      id: 'integraciones',
      label: 'Conexiones',
      icon: 'globe',
      scope: 'conexiones',
      status: () => ({
        text: `Remote ${appState.remoteStatus?.running ? 'on' : 'off'} · sbx ${appState.sandboxDiagnostics?.available ? 'ok' : '—'}`,
        led: appState.sandboxDiagnostics?.available ? 'ok' : 'off',
      }),
    },
    {
      id: 'extensiones',
      label: 'Extensiones',
      icon: 'puzzle',
      scope: 'conexiones',
      status: () => ({ text: 'Skills y MCP locales', led: 'off' }),
    },
    {
      id: 'datos',
      label: 'Privacidad y diagnóstico',
      icon: 'lock',
      scope: 'sistema',
      status: () => ({ text: 'Nada sale de este equipo', led: 'ok' }),
    },
    {
      id: 'acerca',
      label: 'Acerca de Filigranas',
      icon: 'info',
      scope: 'sistema',
      status: () => ({ text: 'Filigranas 2.0 · Contraluz VI', led: 'off' }),
    },
  ];

  const searchHits = createMemo(() => {
    const q = appState.settingsQuery.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/).filter((w) => w.length > 1);
    return SYNONYM_INDEX.filter((item) => {
      const hay = `${item.label} ${item.syn}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  });

  const scopeText = (scope: ScopeId) =>
    scope === 'proyecto' ? `Proyecto · ${activeProjectName()}` : SCOPE_LABELS[scope];

  const activeCat = createMemo(() => cats.find((c) => c.id === appState.settingsCat) ?? cats[0]);

  const topChips: { cat: SettingsCatId; label: string }[] = [
    { cat: 'apariencia', label: 'Tema' },
    { cat: 'movimiento', label: 'Calma' },
    { cat: 'atajos', label: 'Focus' },
    { cat: 'movimiento', label: 'Sonido' },
    { cat: 'roles', label: 'Roles' },
    { cat: 'integraciones', label: 'Remote' },
    { cat: 'proveedores', label: 'Proveedores' },
  ];

  const renderHeader = (subtitle: string) => (
    <header class="e3s-head">
      <div>
        <h1>{activeCat().label}</h1>
        <Show when={subtitle}>
          <p>{subtitle}</p>
        </Show>
      </div>
      <Show when={activeCat().scope}>
        {(sc) => <span class="e3s-scope">{scopeText(sc())}</span>}
      </Show>
    </header>
  );

  return (
    <section class="e3s-layout" aria-label="Ajustes">
      {/* Explorador lateral agrupado por alcance + búsqueda con sinónimos */}
      <aside class="e3s-nav" aria-label="Categorías de ajustes">
        <div class="e3s-q">
          <Icon name="search" size={13} />
          <input
            type="search"
            value={appState.settingsQuery}
            placeholder="Buscar: oscuro, sonido, permisos…"
            aria-label="Buscar ajustes"
            onInput={(e) => appActions.setSettingsQuery(e.currentTarget.value)}
          />
        </div>

        <Show
          when={appState.settingsQuery.trim().length > 0}
          fallback={
            <>
              <button
                type="button"
                class={`e3s-row ${appState.settingsCat === 'resumen' ? 'sel' : ''}`}
                onClick={() => appActions.setSettingsCat('resumen')}
              >
                <Icon name="home" size={14} />
                <span class="lbl">Resumen</span>
              </button>
              <For each={(['tu', 'agentes', 'proyecto', 'conexiones', 'sistema'] as ScopeId[])}>
                {(sc) => (
                  <>
                    <div class="e3s-g">{scopeText(sc)}</div>
                    <For each={cats.filter((c) => c.scope === sc)}>
                      {(c) => {
                        const st = () => c.status();
                        return (
                          <button
                            type="button"
                            class={`e3s-row ${appState.settingsCat === c.id ? 'sel' : ''}`}
                            onClick={() => appActions.setSettingsCat(c.id)}
                          >
                            <Icon name={c.icon} size={14} />
                            <span class="lbl">{c.label}</span>
                            <span class={`e3s-led ${st().led}`} aria-hidden="true" />
                          </button>
                        );
                      }}
                    </For>
                  </>
                )}
              </For>
            </>
          }
        >
          <Show
            when={searchHits().length > 0}
            fallback={
              <p class="muted" style={{ padding: '8px', 'font-size': '12px' }}>
                Nada coincide con «{appState.settingsQuery}». Prueba «calma», «focus», «tema» o «remote».
              </p>
            }
          >
            <For each={searchHits()}>
              {(hit) => (
                <button
                  type="button"
                  class="e3s-row"
                  onClick={() => {
                    appActions.setSettingsCat(hit.cat, hit.label);
                    appActions.setSettingsQuery('');
                  }}
                >
                  <span class="lbl">{hit.label}</span>
                </button>
              )}
            </For>
          </Show>
        </Show>
      </aside>

      {/* Contenido de la sección activa */}
      <div class="e3s-main">
        <div class={`e3s-in ${appState.settingsCat === 'resumen' ? 'e3s-wide' : ''}`}>
          <Switch>
            {/* ═══ RESUMEN ═══ */}
            <Match when={appState.settingsCat === 'resumen'}>
              <header class="e3s-hero">
                <h1>Ajustes</h1>
                <p>
                  Ordenados por lo que quieres cambiar. Los de <strong>Tú</strong> viajan contigo; los de{' '}
                  <strong>Proyecto</strong> solo afectan a {activeProjectName()}.
                </p>
                <div class="e3s-chips">
                  <span>Lo más buscado</span>
                  <For each={topChips}>
                    {(ch) => (
                      <button
                        type="button"
                        class="chip"
                        onClick={() => appActions.setSettingsCat(ch.cat, ch.label)}
                      >
                        {ch.label}
                      </button>
                    )}
                  </For>
                </div>
              </header>

              <div class="e3s-board">
                <For each={cats.filter((c) => c.id !== 'resumen')}>
                  {(c) => {
                    const st = () => c.status();
                    return (
                      <article class="e3s-card">
                        <button
                          type="button"
                          class="e3s-open"
                          onClick={() => appActions.setSettingsCat(c.id)}
                        >
                          <Icon name={c.icon} size={15} />
                          <b>{c.label}</b>
                          <Icon name="chev" size={12} />
                        </button>
                        <div class="e3s-lcd mono">
                          <span class={`e3s-led ${st().led}`} aria-hidden="true" />
                          <span>{st().text}</span>
                        </div>

                        <Show when={c.id === 'apariencia'}>
                          <div class="e3s-quick">
                            <div class="seg">
                              {(['light', 'dark', 'amoled'] as ThemeId[]).map((th) => (
                                <button
                                  type="button"
                                  class={appState.theme === th ? 'on' : ''}
                                  onClick={() => appActions.setTheme(th)}
                                >
                                  {th === 'light' ? 'Claro' : th === 'dark' ? 'Grafito' : 'Negro'}
                                </button>
                              ))}
                            </div>
                          </div>
                        </Show>

                        <Show when={c.id === 'movimiento'}>
                          <div class="e3s-quick">
                            <button
                              type="button"
                              class={`btn sm ${appState.calma ? 'primary' : ''}`}
                              onClick={() => appActions.setCalma(!appState.calma)}
                            >
                              Calma: {appState.calma ? 'ON' : 'OFF'}
                            </button>
                            <button
                              type="button"
                              class={`btn sm ${appState.soundEnabled ? 'primary' : ''}`}
                              onClick={() => appActions.setSoundEnabled(!appState.soundEnabled)}
                            >
                              Sonido: {appState.soundEnabled ? 'ON' : 'OFF'}
                            </button>
                          </div>
                        </Show>

                        <Show when={c.id === 'atajos'}>
                          <div class="e3s-quick">
                            <button
                              type="button"
                              class="btn sm"
                              onClick={() => appActions.setSettingsCat('atajos', 'Focus')}
                            >
                              Focus {formatShortcut(appState.focusKey)}
                            </button>
                            <button
                              type="button"
                              class={`btn sm ${appState.autoComp ? 'primary' : ''}`}
                              onClick={() => appActions.toggleAutoComp()}
                            >
                              Adaptativa: {appState.autoComp ? 'ON' : 'OFF'}
                            </button>
                          </div>
                        </Show>

                        <Show when={c.id === 'roles'}>
                          <div class="e3s-quick">
                            <button
                              type="button"
                              class="btn sm"
                              onClick={() => controlActions.togglePause(appState.activeProject)}
                            >
                              {globallyPaused() ? 'Reanudar automatizaciones' : 'Pausar automatizaciones'}
                            </button>
                          </div>
                        </Show>
                      </article>
                    );
                  }}
                </For>
              </div>
            </Match>

            {/* ═══ ASPECTO ═══ */}
            <Match when={appState.settingsCat === 'apariencia'}>
              {renderHeader('Cómo se ve Filigranas. Se aplica al instante.')}
              <div class={`panel4 amp ${appState.settingsHighlight === 'Tema' ? 'e3s-hl' : ''}`}>
                <span class="p4-screw a" aria-hidden="true" />
                <span class="p4-screw b" aria-hidden="true" />
                <span class="p4-screw c" aria-hidden="true" />
                <span class="p4-screw d" aria-hidden="true" />
                <div class="amp-plate">
                  <span>Tema · Contraluz VI</span>
                  <span class="mono">{THEME_LABELS[appState.theme].toUpperCase()}</span>
                </div>
                <div class="theme-cards" style={{ 'margin-top': '12px' }}>
                  {(['light', 'dark', 'amoled'] as ThemeId[]).map((th) => (
                    <button
                      type="button"
                      class={`theme-card ${appState.theme === th ? 'on' : ''}`}
                      onClick={() => appActions.setTheme(th)}
                    >
                      <strong>{THEME_LABELS[th]}</strong>
                      <span class="muted">
                        {th === 'light'
                          ? 'Papel mineral #F3F2EE'
                          : th === 'dark'
                            ? 'Grafito #18181A'
                            : 'Negro profundo OLED #0A0A0B'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <p class="muted" style={{ 'margin-top': '14px', 'font-size': '12px' }}>
                ¿Buscas <strong>Calma</strong>? Está en{' '}
                <button
                  type="button"
                  class="btn-link"
                  onClick={() => appActions.setSettingsCat('movimiento', 'Calma')}
                >
                  Movimiento y sonido
                </button>
                , porque reduce movimiento, no color.
              </p>
            </Match>

            {/* ═══ MOVIMIENTO Y SONIDO ═══ */}
            <Match when={appState.settingsCat === 'movimiento'}>
              {renderHeader('Cuánto se mueve y suena. El sonido nunca empieza solo.')}
              <div class="panel4 amp">
                <span class="p4-screw a" aria-hidden="true" />
                <span class="p4-screw b" aria-hidden="true" />
                <span class="p4-screw c" aria-hidden="true" />
                <span class="p4-screw d" aria-hidden="true" />
                <div class="amp-plate">
                  <span>Calma y sonido</span>
                  <span class="mono">{appState.calma ? 'CALMA' : 'ACTIVO'}</span>
                </div>
                <div class="rocker-grid">
                  <div class="rocker-item">
                    <button
                      type="button"
                      class={`rocker ${appState.calma ? 'on' : ''}`}
                      role="switch"
                      aria-checked={appState.calma}
                      aria-label="Activar o desactivar modo Calma"
                      onClick={() => appActions.setCalma(!appState.calma)}
                    >
                      <span class="rk-led" aria-hidden="true" />
                      <span class="rk-paddle" aria-hidden="true" />
                    </button>
                    <div>
                      <strong>Calma</strong>
                      <p class="muted" style={{ margin: '2px 0 0', 'font-size': '12px' }}>
                        Reduce movimiento, transiciones y respiración del telar.
                      </p>
                    </div>
                  </div>
                  <div class="rocker-item">
                    <button
                      type="button"
                      class={`rocker ${appState.soundEnabled ? 'on' : ''}`}
                      role="switch"
                      aria-checked={appState.soundEnabled}
                      aria-label="Activar o desactivar sonido táctil"
                      onClick={() => appActions.setSoundEnabled(!appState.soundEnabled)}
                    >
                      <span class="rk-led" aria-hidden="true" />
                      <span class="rk-paddle" aria-hidden="true" />
                    </button>
                    <div>
                      <strong>Sonido táctil</strong>
                      <p class="muted" style={{ margin: '2px 0 0', 'font-size': '12px' }}>
                        Clicks mecánicos suaves al accionar mandos e interruptores.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </Match>

            {/* ═══ WORKSPACE Y TECLADO (Ritmo + Focus + Consola/Cinta + Atajos) ═══ */}
            <Match when={appState.settingsCat === 'atajos'}>
              {renderHeader('Cómo se organiza el Workspace y cómo llegas a cada cosa con el teclado.')}
              <div class={`panel4 amp ${appState.settingsHighlight === 'Focus' ? 'e3s-hl' : ''}`}>
                <span class="p4-screw a" aria-hidden="true" />
                <span class="p4-screw b" aria-hidden="true" />
                <span class="p4-screw c" aria-hidden="true" />
                <span class="p4-screw d" aria-hidden="true" />
                <div class="amp-plate">
                  <span>Ritmo</span>
                  <span class="mono">{(appState.calma ? 'instrumental' : appState.tempoPref).toUpperCase()}</span>
                </div>
                <div class="e3-rsel" role="radiogroup" aria-label="Ritmo de la interfaz">
                  {(
                    [
                      ['auto', 'Según cómo trabajes'],
                      ['ceremonial', 'Ceremonial'],
                      ['instrumental', 'Instrumental'],
                    ] as [TempoPref, string][]
                  ).map(([k, lbl]) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={appState.tempoPref === k}
                      class={appState.tempoPref === k ? 'on' : ''}
                      onClick={() => appActions.setTempoPref(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div class="amp-plate" style={{ 'margin-top': '14px' }}>
                  <span>Focus</span>
                  <span class="mono">{formatShortcut(appState.focusKey)}</span>
                </div>
                <p class="muted" style={{ margin: '8px 0 10px', 'font-size': '12px' }}>
                  Reorganiza el Workspace para una sesión larga: repliega la navegación, reduce la consola a Cinta y
                  retiene avisos no esenciales hasta que salgas.
                </p>
                <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
                  <button
                    type="button"
                    class={`btn ${capturingFocusKey() ? 'primary' : ''}`}
                    onClick={() => setCapturingFocusKey(!capturingFocusKey())}
                  >
                    {capturingFocusKey() ? 'Pulsa la combinación… (Esc cancela)' : 'Cambiar atajo de Focus'}
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => appActions.toggleAutoComp()}
                  >
                    Composición adaptativa: {appState.autoComp ? 'ON' : 'OFF'}
                  </button>
                  <div class="seg" role="radiogroup" aria-label="Consola inferior">
                    <button
                      type="button"
                      class={appState.consoleMode === 'consola' ? 'on' : ''}
                      onClick={() => appActions.setConsoleMode('consola')}
                    >
                      Consola
                    </button>
                    <button
                      type="button"
                      class={appState.consoleMode === 'cinta' ? 'on' : ''}
                      onClick={() => appActions.setConsoleMode('cinta')}
                    >
                      Cinta
                    </button>
                  </div>
                </div>
              </div>

              <div class="card" style={{ 'margin-top': '16px' }}>
                <div class="card-kicker mono" style={{ 'margin-bottom': '10px' }}>ATAJOS DE TECLADO</div>
                <div class="e3s-keys">
                  <section>
                    <h4>Moverte</h4>
                    <div class="e3s-k"><span>Paleta de comandos</span><kbd class="kbd">⌘K</kbd></div>
                    <div class="e3s-k"><span>Inicio · Workbench · Flow · Brain</span><kbd class="kbd">⌘1 – ⌘4</kbd></div>
                    <div class="e3s-k"><span>Ajustes</span><kbd class="kbd">⌘,</kbd></div>
                  </section>
                  <section>
                    <h4>Workspace</h4>
                    <div class="e3s-k"><span>Focus</span><kbd class="kbd">{formatShortcut(appState.focusKey)}</kbd></div>
                    <div class="e3s-k"><span>Consola / Terminal</span><kbd class="kbd">⌘J</kbd></div>
                    <div class="e3s-k"><span>Pulso · intervención</span><kbd class="kbd">⌘.</kbd></div>
                    <div class="e3s-k"><span>Composiciones</span><kbd class="kbd">⌥1 – ⌥5</kbd></div>
                    <div class="e3s-k"><span>Último cajón de consola</span><kbd class="kbd">⌃`</kbd></div>
                  </section>
                </div>
                <p class="muted" style={{ 'margin-top': '10px', 'font-size': '11.5px' }}>
                  Aprobar un permiso no tiene atajo global. Monaco, el terminal y el IME tienen prioridad dentro de su área.
                </p>
              </div>
            </Match>

            {/* ═══ PROVEEDORES Y JEV ═══ */}
            <Match when={appState.settingsCat === 'proveedores'}>
              {renderHeader('Con quién trabajan tus agentes. Las credenciales nunca entran en prompts ni Brain.')}
              <div class="stack-sm">
                <div class="row-actions">
                  <button type="button" class="btn primary" onClick={() => void appActions.loadProvidersAndJev()}>
                    Comprobar proveedores
                  </button>
                </div>
                <For each={appState.providersHealth}>
                  {(p) => (
                    <div class="card" style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
                      <ProviderLogo provider={p.id} size={18} />
                      <div style={{ flex: 1 }}>
                        <strong style={{ 'text-transform': 'capitalize' }}>{p.id}</strong>
                        <p class="muted" style={{ margin: 0, 'font-size': '12px' }}>{p.message || 'Disponible'}</p>
                      </div>
                      <button type="button" class="btn sm" onClick={() => void appActions.probeProvider(p.id)}>
                        Probar
                      </button>
                      <span class={`led ${p.connected ? 'ok' : 'bad'}`} />
                    </div>
                  )}
                </For>
                <div class="panel4 amp" style={{ 'margin-top': '6px' }}>
                  <span class="p4-screw a" aria-hidden="true" />
                  <span class="p4-screw b" aria-hidden="true" />
                  <span class="p4-screw c" aria-hidden="true" />
                  <span class="p4-screw d" aria-hidden="true" />
                  <div class="amp-plate">
                    <span>Jev · Orquestación por proyecto</span>
                    <span class="mono">{(jevOrq()?.modo ?? appState.h3Supervision?.jevAutonomyMode ?? 'off').toUpperCase()}</span>
                  </div>
                  <p class="muted" style={{ margin: '6px 0 10px', 'font-size': '12px' }}>
                    Por defecto desactivada (`off`). `sombra` registra decisiones sin alterar el turno; `on` aplica el plan por proyecto, siempre subordinado al runtime.
                  </p>
                  <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap', 'align-items': 'center' }}>
                    <div class="seg" role="radiogroup" aria-label="Modo de orquestación Jev">
                      {(['off', 'sombra', 'on'] as const).map((m) => (
                        <button
                          type="button"
                          class={(jevOrq()?.modo ?? 'off') === m ? 'on' : ''}
                          onClick={async () => {
                            const proj = appState.activeProject;
                            if (!proj) return;
                            const res = await safeIpc(() => jevMando.fijarModo(proj, m));
                            if (res.ok) {
                              await refreshJevOrq();
                              appActions.pushToast(`Orquestación Jev (${activeProjectName()}): ${m}`, 'ok');
                            } else {
                              appActions.pushToast(res.error.message, 'error');
                            }
                          }}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={async () => {
                        const proj = appState.activeProject;
                        if (!proj) return;
                        const next = !(jevOrq()?.t1_congelado ?? false);
                        const res = await safeIpc(() => jevMando.congelarAprendizaje(proj, next));
                        if (res.ok) {
                          await refreshJevOrq();
                          appActions.pushToast(next ? 'Aprendizaje T1 congelado' : 'Aprendizaje T1 descongelado', 'info');
                        }
                      }}
                    >
                      {jevOrq()?.t1_congelado ? 'Descongelar T1' : 'Congelar T1'}
                    </button>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={async () => {
                        const proj = appState.activeProject;
                        if (!proj) return;
                        const res = await safeIpc(() => jevMando.olvidarAprendizaje({ alcance: 'proyecto', project: proj }));
                        if (res.ok) appActions.pushToast(`Olvidados ${res.data} registros del proyecto`, 'info');
                      }}
                    >
                      Olvidar proyecto
                    </button>
                  </div>
                  <Show when={jevPins().length > 0}>
                    <div style={{ 'margin-top': '10px', display: 'grid', gap: '4px' }}>
                      <span class="mono muted" style={{ 'font-size': '10px' }}>FIJACIONES ACTIVAS ({jevPins().length})</span>
                      <For each={jevPins()}>
                        {(pin) => (
                          <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'font-size': '11.5px' }}>
                            <span class="mono">{pin.target_kind}</span>
                            <span class="muted" style={{ flex: 1 }}>{JSON.stringify(pin.value)}</span>
                            <button
                              type="button"
                              class="btn sm"
                              onClick={async () => {
                                await safeIpc(() => jevMando.levantarFijacion(pin.pin_id));
                                await refreshJevOrq();
                              }}
                            >
                              Quitar
                            </button>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </div>
            </Match>

            {/* ═══ EQUIPO Y PERMISOS ═══ */}
            <Match when={appState.settingsCat === 'roles'}>
              {renderHeader(`Quién puede hacer qué en ${activeProjectName()}. Subir un permiso pide confirmación.`)}
              <div class="card">
                <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                  <div>
                    <strong>Automatizaciones</strong>
                    <p class="muted" style={{ margin: '2px 0 0', 'font-size': '12px' }}>
                      La pausa es global: detiene las integraciones de todos los proyectos.
                    </p>
                  </div>
                  <button type="button" class="btn" onClick={() => controlActions.togglePause(appState.activeProject)}>
                    {globallyPaused() ? 'Reanudar' : 'Pausar'}
                  </button>
                </div>
              </div>
            </Match>

            {/* ═══ CONEXIONES (Remote, Sandboxes, Inbox) ═══ */}
            <Match when={appState.settingsCat === 'integraciones'}>
              {renderHeader('Todo lo que actúa fuera de esta ventana.')}
              <div class="two-col">
                <article class="card">
                  <div class="card-kicker mono">DOCKER SANDBOXES</div>
                  <p class="muted" style={{ 'font-size': '12px' }}>
                    Estado: {appState.sandboxDiagnostics?.available ? 'Disponible' : 'Sin comprobar'}
                  </p>
                  <button type="button" class="btn" onClick={() => void appActions.loadProvidersAndJev()}>
                    Comprobar entorno
                  </button>
                </article>
                <article class="card">
                  <div class="card-kicker mono">REMOTE PAIRING</div>
                  <p class="muted" style={{ 'font-size': '12px' }}>
                    Servidor remoto: {appState.remoteStatus?.running ? 'Activo' : 'Detenido'}
                  </p>
                  <button type="button" class="btn" onClick={() => void appActions.loadProvidersAndJev()}>
                    Actualizar estado
                  </button>
                </article>
              </div>
              <article class="card" style={{ 'margin-top': '14px' }}>
                <div class="card-kicker mono">INBOX DE IDEAS ({appState.inboxItems.length})</div>
                <form
                  style={{ display: 'flex', gap: '8px', 'margin-top': '8px' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newIdea().trim()) return;
                    void appActions.createInboxIdea(newIdea().trim());
                    setNewIdea('');
                  }}
                >
                  <input
                    class="field-input"
                    style={{ flex: 1 }}
                    value={newIdea()}
                    placeholder="Anotar idea rápida para el proyecto…"
                    onInput={(e) => setNewIdea(e.currentTarget.value)}
                  />
                  <button type="submit" class="btn primary">Guardar</button>
                </form>
              </article>
            </Match>

            {/* ═══ EXTENSIONES ═══ */}
            <Match when={appState.settingsCat === 'extensiones'}>
              {renderHeader('Capacidades que los agentes cargan solo cuando la tarea las necesita.')}
              <div class="card">
                <p class="muted" style={{ margin: 0, 'font-size': '12.5px' }}>
                  Skills y servidores MCP locales configurados en tu espacio de trabajo.
                </p>
              </div>
            </Match>

            {/* ═══ PRIVACIDAD Y DIAGNÓSTICO ═══ */}
            <Match when={appState.settingsCat === 'datos'}>
              {renderHeader('Local. Nada sale de este equipo sin que lo exportes tú.')}
              <div class="card">
                <p class="muted" style={{ margin: 0, 'font-size': '12.5px' }}>
                  Toda la persistencia (sesiones, Brain, preferencias y reglas) se almacena localmente en SQLite y
                  localStorage de este equipo.
                </p>
              </div>
            </Match>

            {/* ═══ ACERCA DE FILIGRANAS ═══ */}
            <Match when={appState.settingsCat === 'acerca'}>
              {renderHeader('Filigranas 2.0 · Contraluz VI sobre SolidJS.')}
              <div class="card">
                <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                  <div>
                    <strong>Filigranas IDE</strong>
                    <p class="muted" style={{ margin: '2px 0 0', 'font-size': '12px' }}>
                      Arquitectura SolidJS + Tauri IPC tipado · Identidad oficial Contraluz VI.
                    </p>
                  </div>
                  <button type="button" class="btn" onClick={() => void appActions.checkUpdates()}>
                    Comprobar actualizaciones
                  </button>
                </div>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </section>
  );
};
