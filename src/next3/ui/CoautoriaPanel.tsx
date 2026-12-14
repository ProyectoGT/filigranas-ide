// Panel editable autónomo de coautoría de modelos (RF-18, LAR-CA-01..10, DEC-05, CA-04).
// Listo para conectarse a Tools.tsx una vez integrado #248 sin tocar vistas existentes.

import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import {
  coauthorship,
  type CoauthorHookOutcome,
  type CoauthorIdentity,
  type CoauthorPreview,
  type CommitPolicyVerification,
} from '../../ipc';
import {
  classifyIdentity,
  countPlaceholderIdentities,
  draftFromIdentity,
  emptyIdentityDraft,
  formatCoauthorTrailerValue,
  formatIpcError,
  identityKey,
  isPlaceholderEmail,
  policyStatusMeta,
  summarizePreview,
  validateIdentityDraft,
  type IdentityDraft,
} from '../data/coautoria';
import './CoautoriaPanel.css';

export type CoautoriaPanelProps = {
  project: string;
  session?: number | null;
  initialSubject?: string;
  initialBody?: string;
  onPreviewChange?: (preview: CoauthorPreview | null, opts: { manualNoAi: boolean }) => void;
};

export function CoautoriaPanel(p: CoautoriaPanelProps) {
  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  // Secuencias monotónicas independientes para descartar respuestas tardías (CA-04).
  let identitiesSeq = 0;
  let previewSeq = 0;
  let verifySeq = 0;
  let hookSeq = 0;

  // ── 1. Tabla editable de identidades (LAR-CA-03, DEC-05) ─────────────────
  const [identities, setIdentities] = createSignal<CoauthorIdentity[]>([]);
  const [identitiesLoading, setIdentitiesLoading] = createSignal(true);
  const [identitiesError, setIdentitiesError] = createSignal<string | null>(null);
  const [identitiesBusy, setIdentitiesBusy] = createSignal(false);
  const [identityFormError, setIdentityFormError] = createSignal<string | null>(null);
  const [identityActionError, setIdentityActionError] = createSignal<string | null>(null);
  const [lastIdentityAction, setLastIdentityAction] = createSignal<
    { kind: 'save'; identity: CoauthorIdentity } | { kind: 'reset' } | null
  >(null);
  const [editingKey, setEditingKey] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal<IdentityDraft>(emptyIdentityDraft());

  const placeholderCount = createMemo(() => countPlaceholderIdentities(identities()));
  const identitiesState = createMemo(() => {
    if (identitiesLoading()) return 'loading';
    if (identitiesError()) return 'error';
    return 'ready';
  });

  async function loadIdentities() {
    const seq = ++identitiesSeq;
    setIdentitiesLoading(true);
    setIdentitiesError(null);
    try {
      const list = await coauthorship.identities();
      if (!alive || seq !== identitiesSeq) return;
      setIdentities(list);
      setIdentitiesLoading(false);
    } catch (err) {
      if (!alive || seq !== identitiesSeq) return;
      setIdentitiesError(formatIpcError(err, 'No se pudieron cargar las identidades de coautoría'));
      setIdentitiesLoading(false);
    }
  }

  function startEditIdentity(id: CoauthorIdentity) {
    setEditingKey(identityKey(id));
    setDraft(draftFromIdentity(id));
    setIdentityFormError(null);
    setIdentityActionError(null);
  }

  function startNewIdentity() {
    setEditingKey(null);
    setDraft(emptyIdentityDraft());
    setIdentityFormError(null);
    setIdentityActionError(null);
  }

  async function saveIdentityNormalized(normalized: CoauthorIdentity) {
    if (identitiesBusy()) return;
    const seq = ++identitiesSeq;
    setIdentitiesBusy(true);
    setIdentityFormError(null);
    setIdentityActionError(null);
    setLastIdentityAction({ kind: 'save', identity: normalized });
    try {
      const list = await coauthorship.saveIdentity(normalized);
      if (!alive || seq !== identitiesSeq) return;
      setIdentities(list);
      setEditingKey(null);
      setDraft(emptyIdentityDraft());
      setLastIdentityAction(null);
    } catch (err) {
      if (!alive || seq !== identitiesSeq) return;
      setIdentityActionError(formatIpcError(err, 'No se pudo guardar la identidad'));
    } finally {
      if (alive && seq === identitiesSeq) setIdentitiesBusy(false);
    }
  }

  async function submitIdentityForm(e: Event) {
    e.preventDefault();
    if (identitiesBusy()) return;
    const check = validateIdentityDraft(draft());
    if (!check.ok) {
      setIdentityFormError(check.error);
      return;
    }
    await saveIdentityNormalized(check.normalized);
  }

  async function toggleIdentity(id: CoauthorIdentity) {
    if (identitiesBusy()) return;
    const next: IdentityDraft = { ...draftFromIdentity(id), enabled: !id.enabled };
    const check = validateIdentityDraft(next);
    if (!check.ok) {
      setIdentityFormError(check.error);
      return;
    }
    await saveIdentityNormalized(check.normalized);
  }

  async function resetIdentities() {
    if (identitiesBusy()) return;
    const seq = ++identitiesSeq;
    setIdentitiesBusy(true);
    setIdentityFormError(null);
    setIdentityActionError(null);
    setLastIdentityAction({ kind: 'reset' });
    try {
      const list = await coauthorship.resetIdentities();
      if (!alive || seq !== identitiesSeq) return;
      setIdentities(list);
      setEditingKey(null);
      setDraft(emptyIdentityDraft());
      setLastIdentityAction(null);
    } catch (err) {
      if (!alive || seq !== identitiesSeq) return;
      setIdentityActionError(formatIpcError(err, 'No se pudieron restablecer las identidades'));
    } finally {
      if (alive && seq === identitiesSeq) setIdentitiesBusy(false);
    }
  }

  async function retryLastIdentityAction() {
    const action = lastIdentityAction();
    if (!action || identitiesBusy()) return;
    if (action.kind === 'save') {
      await saveIdentityNormalized(action.identity);
    } else {
      await resetIdentities();
    }
  }

  // ── 2. Vista previa solo sobre staged (LAR-CA-04, LAR-CA-05, LAR-CA-09) ──
  const [subject, setSubject] = createSignal(p.initialSubject ?? 'feat: cambios preparados');
  const [body, setBody] = createSignal(p.initialBody ?? '');
  const [manualNoAi, setManualNoAi] = createSignal(false);
  const [preview, setPreview] = createSignal<CoauthorPreview | null>(null);
  const [previewLoading, setPreviewLoading] = createSignal(false);
  const [previewError, setPreviewError] = createSignal<string | null>(null);

  const previewSummary = createMemo(() => {
    const current = preview();
    return current ? summarizePreview(current) : null;
  });

  const previewState = createMemo(() => {
    if (previewLoading()) return 'loading';
    if (previewError()) return 'error';
    if (preview()) return 'ready';
    return 'idle';
  });

  async function loadPreview(opts?: { manualNoAi?: boolean }) {
    const targetProject = p.project;
    const targetSession = p.session ?? null;
    const manual = opts?.manualNoAi ?? manualNoAi();
    const seq = ++previewSeq;
    if (!targetProject) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      p.onPreviewChange?.(null, { manualNoAi: manual });
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await coauthorship.preview(
        targetProject,
        targetSession,
        subject(),
        body().trim() ? body() : null,
        manual,
      );
      if (!alive || seq !== previewSeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setPreview(result);
      setPreviewLoading(false);
      p.onPreviewChange?.(result, { manualNoAi: result.manualNoAi });
    } catch (err) {
      if (!alive || seq !== previewSeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setPreview(null);
      setPreviewError(formatIpcError(err, 'No se pudo generar la vista previa sobre staged'));
      setPreviewLoading(false);
      p.onPreviewChange?.(null, { manualNoAi: manual });
    }
  }

  function handleManualNoAiChange(checked: boolean) {
    setManualNoAi(checked);
    void loadPreview({ manualNoAi: checked });
  }

  // ── 3. Verificación post-commit (LAR-CA-08) y hook opcional (LAR-CA-06) ──
  const [verifyRev, setVerifyRev] = createSignal('HEAD');
  const [verification, setVerification] = createSignal<CommitPolicyVerification | null>(null);
  const [verifyLoading, setVerifyLoading] = createSignal(false);
  const [verifyError, setVerifyError] = createSignal<string | null>(null);

  const verifyState = createMemo(() => {
    if (verifyLoading()) return 'loading';
    if (verifyError()) return 'error';
    if (verification()) return 'ready';
    return 'idle';
  });

  async function runVerifyCommit() {
    const targetProject = p.project;
    const targetSession = p.session ?? null;
    if (!targetProject || verifyLoading()) return;
    const seq = ++verifySeq;
    const rev = verifyRev().trim() || 'HEAD';
    setVerifyLoading(true);
    setVerifyError(null);
    try {
      const result = await coauthorship.verifyCommit(targetProject, targetSession, rev);
      if (!alive || seq !== verifySeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setVerification(result);
      setVerifyLoading(false);
    } catch (err) {
      if (!alive || seq !== verifySeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setVerification(null);
      setVerifyError(formatIpcError(err, 'No se pudo verificar el objeto Git'));
      setVerifyLoading(false);
    }
  }

  const [hookConfirmOpen, setHookConfirmOpen] = createSignal(false);
  const [hookBusy, setHookBusy] = createSignal(false);
  const [hookOutcome, setHookOutcome] = createSignal<CoauthorHookOutcome | null>(null);
  const [hookError, setHookError] = createSignal<string | null>(null);

  async function confirmInstallHook() {
    const targetProject = p.project;
    const targetSession = p.session ?? null;
    if (!targetProject || hookBusy()) return;
    const seq = ++hookSeq;
    setHookBusy(true);
    setHookError(null);
    try {
      const result = await coauthorship.installHook(targetProject, targetSession, true);
      if (!alive || seq !== hookSeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setHookOutcome(result);
      setHookConfirmOpen(false);
      setHookBusy(false);
    } catch (err) {
      if (!alive || seq !== hookSeq || p.project !== targetProject || (p.session ?? null) !== targetSession) {
        return;
      }
      setHookOutcome(null);
      setHookError(formatIpcError(err, 'No se pudo instalar el hook commit-msg'));
      setHookBusy(false);
    }
  }

  onMount(() => {
    void loadIdentities();
  });

  // ── 4. Aislamiento de proyecto A → B → A (CA-04) ─────────────────────────
  createEffect(
    on(
      () => [p.project, p.session ?? null] as const,
      ([nextProject]) => {
        // Invalida cualquier petición en vuelo del proyecto anterior.
        previewSeq++;
        verifySeq++;
        hookSeq++;

        setPreview(null);
        setPreviewError(null);
        setPreviewLoading(false);
        setManualNoAi(false);

        setVerifyRev('HEAD');
        setVerification(null);
        setVerifyError(null);
        setVerifyLoading(false);

        setHookConfirmOpen(false);
        setHookOutcome(null);
        setHookError(null);
        setHookBusy(false);

        p.onPreviewChange?.(null, { manualNoAi: false });

        if (nextProject) {
          void loadPreview({ manualNoAi: false });
        }
      },
    ),
  );

  return (
    <section
      class="coautoria-panel"
      data-testid="coautoria-panel"
      data-project={p.project}
      aria-label="Coautoría de modelos y procedencia verificable"
    >
      <header class="coautoria-head">
        <h2>Coautoría verificable</h2>
        <span class="coautoria-project mono" data-testid="coautoria-project">
          {p.project || 'Sin proyecto activo'}
        </span>
      </header>

      {/* ── Sección 1: Identidades ─────────────────────────────────────── */}
      <div
        class="coautoria-section"
        data-testid="coautoria-identities-section"
        data-identities-state={identitiesState()}
      >
        <div class="coautoria-sec-head">
          <h3>Identidades de coautoría</h3>
          <div class="coautoria-actions">
            <button
              type="button"
              class="coautoria-btn"
              data-testid="identities-new-btn"
              disabled={identitiesBusy()}
              onClick={startNewIdentity}
            >
              Nueva identidad
            </button>
            <button
              type="button"
              class="coautoria-btn"
              data-testid="identities-reset-btn"
              disabled={identitiesBusy() || identitiesLoading()}
              onClick={() => void resetIdentities()}
            >
              Restablecer valores por defecto
            </button>
          </div>
        </div>

        <Show when={identitiesLoading()}>
          <p class="coautoria-note" data-testid="identities-loading">
            Cargando identidades de coautoría…
          </p>
        </Show>

        <Show when={identitiesError()}>
          {(err) => (
            <div class="coautoria-note bad" role="alert" data-testid="identities-error">
              <span>Error al cargar identidades: {err()}</span>
              <button
                type="button"
                class="coautoria-btn"
                data-testid="identities-retry-btn"
                onClick={() => void loadIdentities()}
              >
                Reintentar
              </button>
            </div>
          )}
        </Show>

        <Show when={!identitiesLoading() && !identitiesError()}>
          <Show when={placeholderCount() > 0}>
            <div class="coautoria-note warn" data-testid="identities-dec05-banner">
              <span>
                {placeholderCount()}{' '}
                {placeholderCount() === 1 ? 'identidad usa' : 'identidades usan'} correo de marcador{' '}
                <code>.invalid</code> (DEC-05 pendiente). Configura un correo documentado o autorizado antes de
                activarlas; Filigranas nunca inventa direcciones reales.
              </span>
            </div>
          </Show>

          <div class="coautoria-table-wrap">
            <table class="coautoria-table" data-testid="coauthor-identities-table">
              <thead>
                <tr>
                  <th>Proveedor</th>
                  <th>Patrón</th>
                  <th>Nombre visible</th>
                  <th>Correo</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                <For
                  each={identities()}
                  fallback={
                    <tr>
                      <td colspan="6" class="coautoria-muted">
                        No hay identidades registradas.
                      </td>
                    </tr>
                  }
                >
                  {(id) => {
                    const cls = () => classifyIdentity(id);
                    const key = () => identityKey(id);
                    return (
                      <tr data-identity-key={key()} data-identity-status={cls()}>
                        <td class="mono">{id.provider}</td>
                        <td class="mono">{id.modelPattern}</td>
                        <td>{id.displayName}</td>
                        <td class="mono">
                          {id.email}
                          <Show when={isPlaceholderEmail(id.email)}>
                            {' '}
                            <span class="coautoria-badge warn" data-placeholder-email="true">
                              Marcador .invalid (DEC-05)
                            </span>
                          </Show>
                        </td>
                        <td>
                          <Show
                            when={cls() === 'active'}
                            fallback={
                              <Show
                                when={cls() === 'placeholder'}
                                fallback={<span class="coautoria-badge">Desactivada</span>}
                              >
                                <span class="coautoria-badge warn">Pendiente DEC-05</span>
                              </Show>
                            }
                          >
                            <span class="coautoria-badge ok">Activa</span>
                          </Show>
                        </td>
                        <td>
                          <div class="coautoria-actions">
                            <button
                              type="button"
                              class="coautoria-btn"
                              data-testid={`identity-edit-${key()}`}
                              disabled={identitiesBusy()}
                              onClick={() => startEditIdentity(id)}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              class="coautoria-btn"
                              data-testid={`identity-toggle-${key()}`}
                              disabled={identitiesBusy()}
                              onClick={() => void toggleIdentity(id)}
                            >
                              {id.enabled ? 'Desactivar' : 'Activar'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>

          <form
            class="coautoria-form"
            data-testid="identity-form"
            onSubmit={(e) => void submitIdentityForm(e)}
          >
            <div class="coautoria-sec-head">
              <strong>{editingKey() ? `Editar identidad (${editingKey()})` : 'Añadir o actualizar identidad'}</strong>
              <span class="coautoria-muted">Usa <code>{'{model}'}</code> para insertar el modelo efectivo.</span>
            </div>
            <div class="coautoria-form-grid">
              <label class="coautoria-field">
                <span>Proveedor</span>
                <input
                  type="text"
                  data-testid="identity-provider-input"
                  value={draft().provider}
                  placeholder="claude, codex…"
                  onInput={(e) => setDraft(d => ({ ...d, provider: e.currentTarget.value }))}
                />
              </label>
              <label class="coautoria-field">
                <span>Patrón de modelo</span>
                <input
                  type="text"
                  data-testid="identity-pattern-input"
                  value={draft().modelPattern}
                  placeholder="* o claude-*"
                  onInput={(e) => setDraft(d => ({ ...d, modelPattern: e.currentTarget.value }))}
                />
              </label>
              <label class="coautoria-field">
                <span>Nombre visible</span>
                <input
                  type="text"
                  data-testid="identity-name-input"
                  value={draft().displayName}
                  placeholder="{model}"
                  onInput={(e) => setDraft(d => ({ ...d, displayName: e.currentTarget.value }))}
                />
              </label>
              <label class="coautoria-field">
                <span>Correo autorizado</span>
                <input
                  type="email"
                  data-testid="identity-email-input"
                  value={draft().email}
                  placeholder="modelo@ejemplo.org"
                  onInput={(e) => setDraft(d => ({ ...d, email: e.currentTarget.value }))}
                />
              </label>
            </div>
            <div class="coautoria-sec-head">
              <label class="coautoria-check">
                <input
                  type="checkbox"
                  data-testid="identity-enabled-checkbox"
                  checked={draft().enabled}
                  onChange={(e) => setDraft(d => ({ ...d, enabled: e.currentTarget.checked }))}
                />
                <span>Activar esta identidad para coautoría</span>
              </label>
              <div class="coautoria-actions">
                <Show when={editingKey()}>
                  <button
                    type="button"
                    class="coautoria-btn"
                    disabled={identitiesBusy()}
                    onClick={startNewIdentity}
                  >
                    Cancelar edición
                  </button>
                </Show>
                <button
                  type="submit"
                  class="coautoria-btn primary"
                  data-testid="identity-save-btn"
                  disabled={identitiesBusy()}
                >
                  {identitiesBusy() ? 'Guardando…' : 'Guardar identidad'}
                </button>
              </div>
            </div>

            <Show when={identityFormError()}>
              {(err) => (
                <div class="coautoria-note warn" role="alert" data-testid="identity-validation-error">
                  <span>{err()}</span>
                </div>
              )}
            </Show>

            <Show when={identityActionError()}>
              {(err) => (
                <div class="coautoria-note bad" role="alert" data-testid="identity-action-error">
                  <span>Error al guardar cambios: {err()}</span>
                  <button
                    type="button"
                    class="coautoria-btn"
                    data-testid="identity-action-retry-btn"
                    disabled={identitiesBusy()}
                    onClick={() => void retryLastIdentityAction()}
                  >
                    Reintentar
                  </button>
                </div>
              )}
            </Show>
          </form>
        </Show>
      </div>

      {/* ── Sección 2: Vista previa sobre staged ───────────────────────── */}
      <div
        class="coautoria-section"
        data-testid="coautoria-preview-section"
        data-preview-state={previewState()}
      >
        <div class="coautoria-sec-head">
          <h3>Vista previa sobre cambios preparados (staged)</h3>
          <button
            type="button"
            class="coautoria-btn"
            data-testid="preview-refresh-btn"
            disabled={previewLoading() || !p.project}
            onClick={() => void loadPreview()}
          >
            {previewLoading() ? 'Calculando…' : 'Actualizar vista previa'}
          </button>
        </div>

        <div class="coautoria-form-grid">
          <label class="coautoria-field">
            <span>Asunto del commit</span>
            <input
              type="text"
              data-testid="preview-subject-input"
              value={subject()}
              onInput={(e) => setSubject(e.currentTarget.value)}
            />
          </label>
          <label class="coautoria-field">
            <span>Cuerpo opcional</span>
            <textarea
              data-testid="preview-body-input"
              value={body()}
              placeholder="Contexto adicional o trailers previos"
              onInput={(e) => setBody(e.currentTarget.value)}
            />
          </label>
        </div>

        <label class="coautoria-check">
          <input
            type="checkbox"
            data-testid="preview-manual-no-ai-checkbox"
            checked={manualNoAi()}
            disabled={!p.project}
            onChange={(e) => handleManualNoAiChange(e.currentTarget.checked)}
          />
          <span>Commit manual sin IA (LAR-CA-05 / LAR-CA-09)</span>
        </label>

        <Show when={previewLoading()}>
          <p class="coautoria-note" data-testid="preview-loading">
            Calculando vista previa sobre el conjunto staged…
          </p>
        </Show>

        <Show when={previewError()}>
          {(err) => (
            <div class="coautoria-note bad" role="alert" data-testid="preview-error">
              <span>Error al calcular la vista previa: {err()}</span>
              <button
                type="button"
                class="coautoria-btn"
                data-testid="preview-retry-btn"
                onClick={() => void loadPreview()}
              >
                Reintentar
              </button>
            </div>
          )}
        </Show>

        <Show when={!previewLoading() && !previewError() ? preview() : null}>
          {(pv) => {
            const sum = () => previewSummary()!;
            return (
              <div class="coautoria-preview-body" data-testid="preview-ready">
                <Show when={pv().manualNoAi}>
                  <div class="coautoria-note" data-testid="preview-manual-badge">
                    <span class="coautoria-badge info">Modo manual sin IA activo</span>
                    <span>No se añadirá ningún coautor de IA ficticio.</span>
                  </div>
                </Show>

                <Show when={pv().needsHumanConfirmation}>
                  <div
                    class="coautoria-note warn"
                    role="alert"
                    data-testid="preview-human-confirmation"
                  >
                    <div>
                      <strong>Requiere confirmación humana antes de commitear (LAR-CA-04 / LAR-CA-09)</strong>
                      <Show when={pv().reasons.length > 0}>
                        <ul class="coautoria-list" data-testid="preview-reasons">
                          <For each={pv().reasons}>{(reason) => <li>{reason}</li>}</For>
                        </ul>
                      </Show>
                    </div>
                  </div>
                </Show>

                <div data-testid="preview-staged">
                  <strong>Archivos en stage ({sum().stagedCount})</strong>
                  <Show
                    when={pv().staged.length > 0}
                    fallback={
                      <p class="coautoria-muted">
                        No hay archivos preparados en <code>git diff --cached</code>.
                      </p>
                    }
                  >
                    <ul class="coautoria-list">
                      <For each={pv().staged}>{(path) => <li class="mono">{path}</li>}</For>
                    </ul>
                  </Show>
                </div>

                <div data-testid="preview-coauthors">
                  <strong>Coautores atribuidos ({sum().coauthorCount})</strong>
                  <Show
                    when={pv().coauthors.length > 0}
                    fallback={
                      <p class="coautoria-muted">
                        Sin coautores atribuidos para los archivos preparados.
                      </p>
                    }
                  >
                    <ul class="coautoria-coauthor-list">
                      <For each={pv().coauthors}>
                        {(coauthor) => (
                          <li
                            class="coautoria-coauthor-item"
                            data-model-known={coauthor.modelKnown ? 'true' : 'false'}
                          >
                            <div class="coautoria-coauthor-top">
                              <span class="mono">{formatCoauthorTrailerValue(coauthor)}</span>
                              <span class="coautoria-badge">{coauthor.provider}</span>
                              <Show
                                when={coauthor.modelKnown}
                                fallback={
                                  <span class="coautoria-badge warn" data-testid="coauthor-model-unknown">
                                    Modelo desconocido
                                  </span>
                                }
                              >
                                <span class="coautoria-badge ok">{coauthor.model}</span>
                              </Show>
                            </div>
                            <Show when={coauthor.files.length > 0}>
                              <span class="coautoria-muted mono">
                                Archivos: {coauthor.files.join(', ')}
                              </span>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </div>

                <Show when={pv().unattributed.length > 0}>
                  <div class="coautoria-note warn" data-testid="preview-unattributed">
                    <div>
                      <strong>Archivos en stage sin atribución verificable ({pv().unattributed.length})</strong>
                      <ul class="coautoria-list">
                        <For each={pv().unattributed}>{(path) => <li class="mono">{path}</li>}</For>
                      </ul>
                    </div>
                  </div>
                </Show>

                <div>
                  <strong>Mensaje resultante</strong>
                  <pre class="coautoria-message" data-testid="preview-message">
                    {pv().message}
                  </pre>
                </div>
              </div>
            );
          }}
        </Show>
      </div>

      {/* ── Sección 3: Verificación post-commit y hook opcional ────────── */}
      <div class="coautoria-section" data-testid="verify-commit-section" data-verify-state={verifyState()}>
        <div class="coautoria-sec-head">
          <h3>Verificación post-commit y hook gestionado</h3>
        </div>

        <div class="coautoria-inline">
          <input
            type="text"
            aria-label="Revisión Git a verificar"
            data-testid="verify-rev-input"
            value={verifyRev()}
            placeholder="HEAD o SHA"
            onInput={(e) => setVerifyRev(e.currentTarget.value)}
          />
          <button
            type="button"
            class="coautoria-btn primary"
            data-testid="verify-commit-btn"
            disabled={verifyLoading() || !p.project}
            onClick={() => void runVerifyCommit()}
          >
            {verifyLoading() ? 'Verificando…' : 'Verificar commit'}
          </button>
        </div>

        <Show when={verifyError()}>
          {(err) => (
            <div class="coautoria-note bad" role="alert" data-testid="verify-error">
              <span>Error al verificar el commit: {err()}</span>
              <button
                type="button"
                class="coautoria-btn"
                data-testid="verify-retry-btn"
                onClick={() => void runVerifyCommit()}
              >
                Reintentar
              </button>
            </div>
          )}
        </Show>

        <Show when={verification()}>
          {(v) => {
            const meta = () => policyStatusMeta(v().status);
            return (
              <div
                class="coautoria-coauthor-item"
                data-testid="verify-result"
                data-verify-status={v().status}
              >
                <div class="coautoria-coauthor-top">
                  <span class={`coautoria-badge ${meta().tone}`} data-testid="verify-status-badge">
                    {meta().label}
                  </span>
                  <span class="mono" data-testid="verify-oid">
                    {v().oid}
                  </span>
                  <Show when={v().mode}>
                    <span class="coautoria-badge" data-testid="verify-mode">
                      modo: {v().mode}
                    </span>
                  </Show>
                </div>
                <p class="coautoria-muted">{meta().summary}</p>
                <div data-testid="verify-coauthors">
                  <strong>Coautores detectados ({v().coauthors.length})</strong>
                  <Show
                    when={v().coauthors.length > 0}
                    fallback={<p class="coautoria-muted">Ningún trailer Co-authored-by detectado.</p>}
                  >
                    <ul class="coautoria-list">
                      <For each={v().coauthors}>{(c) => <li class="mono">{c}</li>}</For>
                    </ul>
                  </Show>
                </div>
                <Show when={v().issues.length > 0}>
                  <div class="coautoria-note bad" data-testid="verify-issues">
                    <div>
                      <strong>Incidencias ({v().issues.length})</strong>
                      <ul class="coautoria-list">
                        <For each={v().issues}>{(issue) => <li>{issue}</li>}</For>
                      </ul>
                    </div>
                  </div>
                </Show>
              </div>
            );
          }}
        </Show>

        <div data-testid="hook-install-section">
          <div class="coautoria-sec-head">
            <strong>Hook local opcional commit-msg (LAR-CA-06)</strong>
            <Show when={!hookConfirmOpen()}>
              <button
                type="button"
                class="coautoria-btn"
                data-testid="hook-request-btn"
                disabled={hookBusy() || !p.project}
                onClick={() => {
                  setHookError(null);
                  setHookConfirmOpen(true);
                }}
              >
                Instalar hook commit-msg
              </button>
            </Show>
          </div>

          <Show when={hookConfirmOpen()}>
            <div class="coautoria-confirm" data-testid="hook-confirm-box">
              <p>
                <strong>Confirmación explícita requerida:</strong> instalará un hook gestionado{' '}
                <code>commit-msg</code> en el repositorio activo respetando <code>core.hooksPath</code> y sin
                sobrescribir un hook existente. Recuerda que un hook local puede omitirse con{' '}
                <code>--no-verify</code>.
              </p>
              <div class="coautoria-actions">
                <button
                  type="button"
                  class="coautoria-btn warn"
                  data-testid="hook-confirm-btn"
                  disabled={hookBusy()}
                  onClick={() => void confirmInstallHook()}
                >
                  {hookBusy() ? 'Instalando…' : 'Confirmar instalación'}
                </button>
                <button
                  type="button"
                  class="coautoria-btn"
                  data-testid="hook-cancel-btn"
                  disabled={hookBusy()}
                  onClick={() => setHookConfirmOpen(false)}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </Show>

          <Show when={hookError()}>
            {(err) => (
              <div class="coautoria-note bad" role="alert" data-testid="hook-error">
                <span>Error al instalar el hook: {err()}</span>
                <button
                  type="button"
                  class="coautoria-btn"
                  data-testid="hook-retry-btn"
                  disabled={hookBusy()}
                  onClick={() => setHookConfirmOpen(true)}
                >
                  Reintentar
                </button>
              </div>
            )}
          </Show>

          <Show when={hookOutcome()}>
            {(out) => (
              <div
                class={`coautoria-note ${out().installed ? 'ok' : 'warn'}`}
                data-testid="hook-outcome"
                data-hook-installed={out().installed ? 'true' : 'false'}
              >
                <div>
                  <strong>{out().installed ? 'Hook instalado' : 'Hook no instalado'}</strong>
                  <div class="mono" data-testid="hook-outcome-path">
                    {out().path}
                  </div>
                  <div data-testid="hook-outcome-detail">{out().detail}</div>
                </div>
              </div>
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}
