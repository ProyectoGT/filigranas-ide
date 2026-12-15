// Panel real de Extensiones y Skills en Ajustes (RF-11, CA-04, CA-07, CA-08).
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import {
  extensions,
  skills,
  type CapabilityPolicy,
  type Extension,
  type ExtensionLogEntry,
  type ExtensionPolicyCell,
  type SkillAssignment,
  type SkillInfo,
} from '../../ipc';
import { Icon } from './Icon';
import {
  POLICY_LABELS,
  POLICY_OPTIONS,
  buildApprovalPayload,
  classifyProviderCompatibility,
  extensionStatusBadge,
  filterExtensions,
  resolveProjectPolicy,
  shortDigest,
  summarizeSkills,
  validateImportInput,
  validateSettingsBudget,
  type ExtensionFilter,
  type ProjectPolicyOption,
} from '../data/extensiones';
import './ExtensionesPanel.css';

export type ExtensionesToast = {
  tone: 'ok' | 'warn' | 'bad' | 'info';
  title: string;
  detail?: string;
};

type ConfirmState =
  | { kind: 'approve'; extId: string; digest: string; permissions: string[] }
  | { kind: 'rollback'; extId: string }
  | { kind: 'uninstall'; extId: string };

export function ExtensionesPanel(p: {
  project: () => string | null;
  onToast?: (t: ExtensionesToast) => void;
}) {
  const [phase, setPhase] = createSignal<'loading' | 'error' | 'ready'>('loading');
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [items, setItems] = createSignal<Extension[]>([]);
  const [policies, setPolicies] = createSignal<ExtensionPolicyCell[]>([]);
  const [logs, setLogs] = createSignal<ExtensionLogEntry[]>([]);
  const [skillsList, setSkillsList] = createSignal<SkillInfo[]>([]);
  const [skillAssignments, setSkillAssignments] = createSignal<SkillAssignment[]>([]);
  const [settings, setSettings] = createSignal<{ budget: number; personal: 'direct' | 'all' } | null>(null);

  const [query, setQuery] = createSignal('');
  const [filter, setFilter] = createSignal<ExtensionFilter>('all');
  const [busy, setBusy] = createSignal<string | null>(null);
  const [confirm, setConfirm] = createSignal<ConfirmState | null>(null);
  const [actionError, setActionError] = createSignal<string | null>(null);

  const [importSource, setImportSource] = createSignal('');
  const [importRef, setImportRef] = createSignal('');
  const [importSubpath, setImportSubpath] = createSignal('');
  const [importError, setImportError] = createSignal<string | null>(null);

  const [budgetDraft, setBudgetDraft] = createSignal('');
  const [budgetError, setBudgetError] = createSignal<string | null>(null);
  const [showLog, setShowLog] = createSignal(false);
  const [showSkills, setShowSkills] = createSignal(false);

  let loadSeq = 0;
  let alive = true;
  onCleanup(() => {
    alive = false;
    loadSeq++;
  });

  const loadAll = async () => {
    const seq = ++loadSeq;
    const targetProject = p.project();
    setPhase('loading');
    setLoadError(null);
    setActionError(null);
    try {
      const [extRes, polRes, setRes, logRes, skRes, skAssignRes] = await Promise.all([
        extensions.list(),
        extensions.policies(targetProject),
        extensions.settings(null, null),
        extensions.log(),
        skills.list().catch(() => [] as SkillInfo[]),
        skills.assignments(targetProject).catch(() => [] as SkillAssignment[]),
      ]);
      if (!alive || seq !== loadSeq || p.project() !== targetProject) return;
      setItems(extRes ?? []);
      setPolicies(polRes ?? []);
      setSettings(setRes ?? null);
      if (setRes) setBudgetDraft(String(setRes.budget));
      setLogs(logRes ?? []);
      setSkillsList(skRes ?? []);
      setSkillAssignments(skAssignRes ?? []);
      setPhase('ready');
    } catch (e) {
      if (!alive || seq !== loadSeq || p.project() !== targetProject) return;
      setLoadError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  };

  createEffect(on(p.project, () => {
    setConfirm(null);
    setActionError(null);
    void loadAll();
  }));

  const visible = createMemo(() => filterExtensions(items(), query(), filter()));
  const skillsSummary = createMemo(() => summarizeSkills(skillsList(), skillAssignments()));
  const pendingCount = createMemo(() => items().filter(x => x.pendingApproval.length > 0).length);

  const runAction = async (
    key: string,
    fn: () => Promise<unknown>,
    okTitle: string,
    okDetail?: string,
  ) => {
    if (busy()) return;
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      if (!alive) return;
      setConfirm(null);
      p.onToast?.({ tone: 'ok', title: okTitle, detail: okDetail });
      await loadAll();
    } catch (e) {
      if (!alive) return;
      const detail = e instanceof Error ? e.message : String(e);
      setActionError(detail);
      p.onToast?.({ tone: 'bad', title: 'Operación fallida', detail });
    } finally {
      if (alive) setBusy(null);
    }
  };

  const requestApprove = (ext: Extension) => {
    const payload = buildApprovalPayload(ext);
    if (!payload.ok) {
      setActionError(payload.reason);
      return;
    }
    setActionError(null);
    setConfirm({
      kind: 'approve',
      extId: payload.id,
      digest: payload.digest,
      permissions: payload.permissions,
    });
  };

  const submitImport = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    const valid = validateImportInput({
      source: importSource(),
      reference: importRef(),
      subpath: importSubpath(),
    });
    if (!valid.ok) {
      setImportError(valid.error);
      return;
    }
    setImportError(null);
    await runAction(
      'import',
      async () => {
        const importedId = await extensions.import(valid.source, valid.reference, valid.subpath);
        if (alive) {
          setImportSource('');
          setImportRef('');
          setImportSubpath('');
        }
        return importedId;
      },
      'Extensión importada',
      valid.source,
    );
  };

  const saveBudget = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    const valid = validateSettingsBudget(budgetDraft());
    if (!valid.ok) {
      setBudgetError(valid.error);
      return;
    }
    setBudgetError(null);
    await runAction(
      'settings:budget',
      () => extensions.settings(valid.budget, null),
      'Presupuesto actualizado',
      `${valid.budget} tokens`,
    );
  };

  const setPersonalScope = (scope: 'direct' | 'all') => {
    if (busy() || settings()?.personal === scope) return;
    void runAction(
      'settings:personal',
      () => extensions.settings(null, scope),
      'Alcance actualizado',
      scope === 'direct' ? 'Solo compatibles directas' : 'Todas las permitidas',
    );
  };

  const changeProjectPolicy = (ext: Extension, value: ProjectPolicyOption) => {
    if (busy()) return;
    const targetProject = p.project();
    const policy: CapabilityPolicy | null = value === 'inherit' ? null : value;
    void runAction(
      `policy:${ext.id}`,
      () => extensions.setPolicy(targetProject, null, ext.id, policy),
      'Política actualizada',
      `${ext.name} · ${policy ? POLICY_LABELS[policy] : 'Heredada'}`,
    );
  };

  return (
    <div class="ext-panel" data-extensiones-panel="true" data-project={p.project() ?? ''}>
      <header class="ext-head">
        <div>
          <h2 class="serif">Extensiones</h2>
          <p class="quiet">
            Catálogo real, compatibilidad por proveedor, permisos ligados a huella y políticas
            {p.project() ? <> para <code>{p.project()}</code></> : ' globales'}.
          </p>
        </div>
        <button
          class="btn quiet"
          disabled={phase() === 'loading' || !!busy()}
          onClick={() => void loadAll()}
        >
          {phase() === 'loading' ? 'Cargando…' : 'Actualizar'}
        </button>
      </header>

      <Show when={actionError()}>
        <div class="callout bad" role="alert">
          <Icon name="alert" size={16} />
          <div>
            <strong>No se pudo completar la acción</strong>
            <span>{actionError()}</span>
          </div>
        </div>
      </Show>

      <Show when={phase() === 'loading'}>
        <div class="ext-empty" role="status" data-ext-state="loading">
          Cargando catálogo de extensiones, políticas y ajustes…
        </div>
      </Show>

      <Show when={phase() === 'error'}>
        <div class="callout bad" role="alert" data-ext-state="error">
          <Icon name="alert" size={16} />
          <div>
            <strong>No se pudieron cargar las extensiones</strong>
            <span>{loadError() || 'Error al consultar el backend.'} No se asume catálogo vacío.</span>
          </div>
          <button class="btn quiet" onClick={() => void loadAll()}>Reintentar</button>
        </div>
      </Show>

      <Show when={phase() === 'ready'}>
        <div class="ext-toolbar" data-ext-state={items().length ? 'ready' : 'empty'}>
          <input
            class="ext-search"
            aria-label="Filtrar extensiones"
            placeholder="Buscar extensión por nombre, id o tipo…"
            value={query()}
            onInput={e => setQuery(e.currentTarget.value)}
          />
          <div class="seg-mini" role="tablist" aria-label="Filtro de extensiones">
            <button classList={{ on: filter() === 'all' }} onClick={() => setFilter('all')}>
              Todas ({items().length})
            </button>
            <button classList={{ on: filter() === 'installed' }} onClick={() => setFilter('installed')}>
              Instaladas
            </button>
            <button classList={{ on: filter() === 'pending' }} onClick={() => setFilter('pending')}>
              Pendientes ({pendingCount()})
            </button>
            <button classList={{ on: filter() === 'available' }} onClick={() => setFilter('available')}>
              Disponibles
            </button>
          </div>
        </div>

        <Show
          when={items().length > 0}
          fallback={
            <div class="ext-empty" data-ext-empty="true">
              <p>Sin extensiones registradas.</p>
              <span class="quiet">Puedes importar una extensión local o de repositorio en el formulario inferior.</span>
            </div>
          }
        >
          <For
            each={visible()}
            fallback={<div class="ext-empty">Ninguna extensión coincide con el filtro actual.</div>}
          >
            {ext => {
              const status = () => extensionStatusBadge(ext);
              const compat = () => classifyProviderCompatibility(ext.providers);
              const pol = () => resolveProjectPolicy(ext, policies());
              const isConfirming = () => confirm()?.extId === ext.id ? confirm() : null;

              return (
                <article
                  class="ext-card"
                  classList={{ 'has-error': !!ext.error, 'has-pending': ext.pendingApproval.length > 0 }}
                  data-ext-id={ext.id}
                >
                  <div class="ext-card-head">
                    <div class="ext-title">
                      <b>{ext.name}</b>
                      <code class="mono">v{ext.version}</code>
                      <span class={'ext-chip ' + status().tone}>{status().label}</span>
                      <Show when={ext.updateAvailable}>
                        <span class="ext-chip warn" data-ext-update={ext.updateAvailable!}>
                          Actualización {ext.updateAvailable}
                        </span>
                      </Show>
                      <Show when={ext.canRollback}>
                        <span class="ext-chip">Rollback disponible</span>
                      </Show>
                    </div>
                    <span class="quiet mono" title={ext.digest || 'Sin huella'}>
                      digest: {shortDigest(ext.digest)}
                    </span>
                  </div>

                  <Show when={ext.description}>
                    <p class="ext-desc">{ext.description}</p>
                  </Show>

                  <div class="ext-meta">
                    <span>Tipo: <code>{ext.kind}</code></span>
                    <span>Política efectiva: <b>{POLICY_LABELS[pol().effective]}</b> ({pol().sourceLabel})</span>
                    <span>Presupuesto: <code class="mono">{ext.entryTokens}/{ext.budgetTokens} tok</code></span>
                  </div>

                  <div class="ext-chips" aria-label="Compatibilidad por proveedor">
                    <For each={compat()}>
                      {c => (
                        <span
                          class={'ext-chip ' + c.tone}
                          data-provider-compat={`${c.key}:${c.level}`}
                        >
                          {c.label}: {c.levelLabel}
                        </span>
                      )}
                    </For>
                  </div>

                  <div class="ext-chips" aria-label="Permisos">
                    <Show
                      when={ext.permissions.length > 0}
                      fallback={<span class="quiet">Sin permisos declarados</span>}
                    >
                      <For each={ext.permissions}>
                        {perm => {
                          const isPending = ext.pendingApproval.includes(perm);
                          return (
                            <span
                              class={'ext-chip ' + (isPending ? 'warn' : 'ok')}
                              data-ext-perm={perm}
                              data-ext-perm-state={isPending ? 'pending' : 'approved'}
                            >
                              {perm}{isPending ? ' · pendiente' : ''}
                            </span>
                          );
                        }}
                      </For>
                    </Show>
                  </div>

                  <Show when={ext.error}>
                    <div class="callout bad" role="alert">
                      <Icon name="alert" size={15} />
                      <div>
                        <strong>Error de extensión</strong>
                        <span>{ext.error}</span>
                      </div>
                    </div>
                  </Show>

                  <Show when={isConfirming()}>
                    {cf => (
                      <div class="ext-confirm" data-ext-confirm={cf().kind}>
                        <div>
                          <Show when={cf().kind === 'approve'}>
                            <strong>Confirmar permisos para {ext.name}</strong>
                            {' · '}
                            <code>{(cf() as Extract<ConfirmState, { kind: 'approve' }>).permissions.join(', ')}</code>
                            {' · huella '}
                            <code>{shortDigest((cf() as Extract<ConfirmState, { kind: 'approve' }>).digest)}</code>
                          </Show>
                          <Show when={cf().kind === 'rollback'}>
                            <strong>¿Revertir {ext.name} a la versión anterior?</strong>
                            {' Las aprobaciones se recalcularán según la huella restaurada.'}
                          </Show>
                          <Show when={cf().kind === 'uninstall'}>
                            <strong>¿Desinstalar {ext.name}?</strong>
                            {' Se retirará la copia local de esta extensión.'}
                          </Show>
                        </div>
                        <div class="row">
                          <button class="btn quiet" disabled={!!busy()} onClick={() => setConfirm(null)}>
                            Cancelar
                          </button>
                          <button
                            class={'btn ' + (cf().kind === 'uninstall' ? 'danger' : 'solid')}
                            disabled={!!busy()}
                            data-ext-confirm-submit={cf().kind}
                            onClick={() => {
                              const current = cf();
                              if (current.kind === 'approve') {
                                void runAction(
                                  `approve:${ext.id}`,
                                  () => extensions.approve(ext.id, current.permissions, current.digest),
                                  'Permisos aprobados',
                                  `${ext.name} · ${shortDigest(current.digest)}`,
                                );
                              } else if (current.kind === 'rollback') {
                                void runAction(
                                  `rollback:${ext.id}`,
                                  () => extensions.rollback(ext.id),
                                  'Extensión revertida',
                                  ext.name,
                                );
                              } else {
                                void runAction(
                                  `uninstall:${ext.id}`,
                                  () => extensions.uninstall(ext.id),
                                  'Extensión desinstalada',
                                  ext.name,
                                );
                              }
                            }}
                          >
                            {cf().kind === 'approve'
                              ? 'Confirmar aprobación'
                              : cf().kind === 'rollback'
                                ? 'Confirmar reversión'
                                : 'Confirmar desinstalación'}
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>

                  <div class="ext-actions">
                    <Show
                      when={ext.installed}
                      fallback={
                        <button
                          class="btn solid"
                          disabled={!!busy()}
                          onClick={() => void runAction(`install:${ext.id}`, () => extensions.install(ext.id), 'Extensión instalada', ext.name)}
                        >
                          Instalar
                        </button>
                      }
                    >
                      <button
                        class="btn quiet"
                        disabled={!!busy()}
                        onClick={() =>
                          void runAction(
                            `enable:${ext.id}`,
                            () => extensions.enable(ext.id, !ext.enabled),
                            ext.enabled ? 'Extensión desactivada' : 'Extensión activada',
                            ext.name,
                          )
                        }
                      >
                        {ext.enabled ? 'Desactivar' : 'Activar'}
                      </button>

                      <Show when={ext.pendingApproval.length > 0}>
                        <button
                          class="btn solid"
                          disabled={!!busy()}
                          data-ext-approve={ext.id}
                          onClick={() => requestApprove(ext)}
                        >
                          Aprobar permisos
                        </button>
                      </Show>

                      <Show when={ext.updateAvailable}>
                        <button
                          class="btn quiet"
                          disabled={!!busy()}
                          onClick={() => void runAction(`update:${ext.id}`, () => extensions.update(ext.id), 'Extensión actualizada', `${ext.name} → ${ext.updateAvailable}`)}
                        >
                          Actualizar ({ext.updateAvailable})
                        </button>
                      </Show>

                      <Show when={ext.canRollback}>
                        <button
                          class="btn quiet"
                          disabled={!!busy()}
                          onClick={() => setConfirm({ kind: 'rollback', extId: ext.id })}
                        >
                          Revertir
                        </button>
                      </Show>

                      <button
                        class="btn quiet"
                        disabled={!!busy()}
                        onClick={() => setConfirm({ kind: 'uninstall', extId: ext.id })}
                      >
                        Desinstalar
                      </button>
                    </Show>

                    <span class="grow" />

                    <label class="ext-policy-label">
                      Política en proyecto
                      <select
                        class="ext-policy-select"
                        aria-label={`Política de ${ext.name}`}
                        value={pol().projectOverride}
                        disabled={!!busy()}
                        onChange={e => changeProjectPolicy(ext, e.currentTarget.value as ProjectPolicyOption)}
                      >
                        <For each={POLICY_OPTIONS}>
                          {([val, label]) => <option value={val}>{label}</option>}
                        </For>
                      </select>
                    </label>
                  </div>
                </article>
              );
            }}
          </For>
        </Show>

        <section class="ext-section" aria-label="Presupuesto y alcance">
          <h3>Presupuesto y alcance de capacidades</h3>
          <div class="ext-settings-row">
            <form class="row" onSubmit={e => void saveBudget(e)}>
              <label class="ext-policy-label">
                Presupuesto (tokens)
                <input
                  class="ext-budget-input"
                  aria-label="Presupuesto de capacidades"
                  type="number"
                  value={budgetDraft()}
                  disabled={!!busy()}
                  onInput={e => setBudgetDraft(e.currentTarget.value)}
                />
              </label>
              <button class="btn quiet" type="submit" disabled={!!busy()}>Guardar presupuesto</button>
            </form>
            <div class="ext-policy-label">
              Alcance personal
              <div class="seg-mini" role="radiogroup" aria-label="Alcance personal de capacidades">
                <button
                  classList={{ on: settings()?.personal === 'direct' }}
                  disabled={!!busy()}
                  onClick={() => setPersonalScope('direct')}
                >
                  Directas
                </button>
                <button
                  classList={{ on: settings()?.personal === 'all' }}
                  disabled={!!busy()}
                  onClick={() => setPersonalScope('all')}
                >
                  Todas
                </button>
              </div>
            </div>
          </div>
          <Show when={budgetError()}>
            <p class="quiet" role="alert">{budgetError()}</p>
          </Show>
        </section>

        <section class="ext-section" aria-label="Importar extensión">
          <h3>Importar extensión</h3>
          <form onSubmit={e => void submitImport(e)} class="ext-panel">
            <div class="ext-form-grid">
              <label class="ext-field">
                Origen (ruta local o owner/repo)
                <input
                  aria-label="Origen de extensión"
                  placeholder="/ruta/local o owner/repo"
                  value={importSource()}
                  disabled={!!busy()}
                  onInput={e => setImportSource(e.currentTarget.value)}
                />
              </label>
              <label class="ext-field">
                Referencia (opcional)
                <input
                  aria-label="Referencia de extensión"
                  placeholder="main, v1.0.0 o SHA"
                  value={importRef()}
                  disabled={!!busy()}
                  onInput={e => setImportRef(e.currentTarget.value)}
                />
              </label>
              <label class="ext-field">
                Subruta (opcional)
                <input
                  aria-label="Subruta de extensión"
                  placeholder="skills/mi-skill"
                  value={importSubpath()}
                  disabled={!!busy()}
                  onInput={e => setImportSubpath(e.currentTarget.value)}
                />
              </label>
            </div>
            <Show when={importError()}>
              <p class="quiet" role="alert" data-ext-import-error="true">{importError()}</p>
            </Show>
            <div class="row">
              <button class="btn solid" type="submit" disabled={!!busy()}>
                {busy() === 'import' ? 'Importando…' : 'Importar extensión'}
              </button>
            </div>
          </form>
        </section>

        <Show when={skillsSummary().length > 0}>
          <section class="ext-section" aria-label="Skills integradas">
            <div class="ext-settings-row">
              <h3>Skills del registro ({skillsSummary().length})</h3>
              <button class="btn quiet" onClick={() => setShowSkills(v => !v)}>
                {showSkills() ? 'Ocultar' : 'Ver resumen'}
              </button>
            </div>
            <Show when={showSkills()}>
              <ul class="ext-log-list">
                <For each={skillsSummary()}>
                  {sk => (
                    <li>
                      <span><b>{sk.name}</b> · {sk.description}</span>
                      <span class="quiet mono">{sk.activeRoles} roles · {sk.projectOverrides} overrides</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </Show>

        <section class="ext-section" aria-label="Registro de extensiones">
          <div class="ext-settings-row">
            <h3>Registro reciente ({logs().length})</h3>
            <button class="btn quiet" onClick={() => setShowLog(v => !v)}>
              {showLog() ? 'Ocultar' : 'Ver registro'}
            </button>
          </div>
          <Show when={showLog()}>
            <ul class="ext-log-list">
              <For each={logs().slice(0, 12)} fallback={<li class="quiet">Sin eventos registrados.</li>}>
                {entry => (
                  <li>
                    <span><code>{entry.ext}</code> · <b>{entry.action}</b>{entry.detail ? ` — ${entry.detail}` : ''}</span>
                    <span class="quiet mono">{entry.at ? new Date(entry.at * (entry.at < 1e12 ? 1000 : 1)).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : ''}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </Show>
    </div>
  );
}
