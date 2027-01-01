// Lógica pura y comprobable de la superficie de control H4.9
// (kill-switch global, supervisión de Jev, aprobaciones humanas y grants QA).
// Sin dependencias de DOM ni de Tauri para permitir pruebas directas con `node --test`.

import type {
  AutomationAction,
  AutomationRoot,
  GlobalAutomationStatus,
  IntegrationStep,
  IntegrationView,
  QaRuntimeCommand,
  QaSession,
  RuntimeSupervisionSnapshot,
  SandboxDiagnostics,
} from '../../ipc';

export type ControlTabId = 'killswitch' | 'jev' | 'aprobaciones' | 'qa';

export type EnvironmentKind = 'production' | 'staging' | 'local' | 'unknown';

export interface StopReportPayload {
  stopped: number;
  uncertain: number;
}

export interface StopResultPayload {
  id: string;
  report: StopReportPayload | null;
  error: string | null;
}

export interface KillSwitchItem {
  id: string;
  state: 'stopped' | 'uncertain' | 'failed' | 'unconfirmed';
  stoppedCount: number;
  uncertainCount: number;
  error: string | null;
}

export type KillSwitchBannerTone = 'ok' | 'neutral' | 'warn' | 'error';

export interface KillSwitchReport {
  /** Valor real persistido en el backend (`automation_status.globalPaused`). */
  paused: boolean;
  /** True solo si hay al menos una integración registrada y todas confirmaron parada sin error ni incertidumbre. */
  confirmed: boolean;
  /** Tono semántico del aviso: verde (`ok`) solo con >=1 integración confirmada; neutro si no hay integraciones. */
  tone: KillSwitchBannerTone;
  /** Mensaje resumido y honesto del estado de parada. */
  headline: string;
  /** Error de transporte o de parada no confirmada. Nunca se oculta ni se marca como detenido. */
  error: string | null;
  items: KillSwitchItem[];
  timestampMs: number;
}

export interface DnsPlanDetails {
  zone: string | null;
  record: string | null;
  beforeValue: string | null;
  hasBeforeValue: boolean;
  afterValue: string | null;
}

export interface CoolifyPlanDetails {
  service: string | null;
  environment: EnvironmentKind;
  sha: string | null;
}

export interface ControlActionItem extends AutomationAction {
  encargoId: number | null;
  operation: string | null;
  needsApproval: boolean;
  environment: EnvironmentKind;
  effectLabel: string;
  planSummary: string;
  dnsDetails: DnsPlanDetails | null;
  coolifyDetails: CoolifyPlanDetails | null;
  /** True si faltan destino exacto, entorno o datos obligatorios del plan (bloquea aprobación a ciegas). */
  approvalBlocked: boolean;
  approvalBlockReasons: string[];
}

export interface ControlEncargoItem {
  id: number;
  taskId: number | null;
  role: string;
  recipe: string;
  status: string;
  admissionStatus: string | null;
  riskProfile: string;
  isolationMode: string;
  userInstruction: string;
  baseSha: string;
  blockReason: string | null;
  repairsUsed: number;
  stagingDeploysUsed: number;
  createdAt: number;
}

export interface ApprovalReviewSession {
  actionId: number;
  reviewId: string;
  message: string;
  code: string;
  startedAtMs: number;
  expiresAtMs: number;
  contentFingerprint: string;
}

export interface ApprovalValidity {
  valid: boolean;
  reason: 'ttl' | 'changed' | 'missing' | null;
  remainingMs: number;
}

export const APPROVAL_TTL_MS = 300_000; // 5 min, alineado con `APPROVAL_TTL` en `src-tauri/src/approval.rs`.
export const MAX_REPAIRS_BUDGET = 3;
export const MAX_STAGING_DEPLOYS_BUDGET = 2;

const STOP_UNCONFIRMED_PREFIX = 'automation_stop_unconfirmed:';
const GENERIC_STEP_TARGETS = new Set(['dns', 'staging', 'deploy', 'ci', 'qa', 'sandbox', 'integracion', 'verificar', 'aislar']);

/**
 * Extrae los fallos por integración del error estructurado de `automation_set_global_paused`:
 * `"automation_stop_unconfirmed: la pausa está activa, pero no confirmaron la parada id1: err1; id2: err2"`.
 */
export function parseStopUnconfirmedError(rawError: string): Map<string, string> {
  const failures = new Map<string, string>();
  const trimmed = rawError.trim();
  const marker = 'no confirmaron la parada';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return failures;
  const tail = trimmed.slice(idx + marker.length).trim();
  if (!tail) return failures;
  for (const part of tail.split(';')) {
    const seg = part.trim();
    const sep = seg.indexOf(':');
    if (sep <= 0) continue;
    const id = seg.slice(0, sep).trim();
    const msg = seg.slice(sep + 1).trim();
    if (id) failures.set(id, msg || 'Parada sin confirmación');
  }
  return failures;
}

function finalizeKillSwitchOutcome(
  paused: boolean,
  items: KillSwitchItem[],
  error: string | null,
  timestampMs: number,
): KillSwitchReport {
  const hasFailure = items.some((i) => i.state === 'failed' || i.state === 'unconfirmed') || Boolean(error);
  const hasUncertain = items.some((i) => i.state === 'uncertain');

  if (!paused || hasFailure) {
    return {
      paused,
      confirmed: false,
      tone: 'error',
      headline: paused
        ? 'Pausa global persistida, pero hay integraciones sin confirmar parada'
        : 'Error al aplicar el kill-switch: la pausa no está confirmada',
      error,
      items,
      timestampMs,
    };
  }

  if (items.length === 0) {
    return {
      paused: true,
      confirmed: false,
      tone: 'neutral',
      headline: 'Pausa activa. No hay integraciones que detener.',
      error: null,
      items,
      timestampMs,
    };
  }

  if (hasUncertain) {
    return {
      paused: true,
      confirmed: false,
      tone: 'warn',
      headline: 'Pausa activa. Hay efectos inciertos pendientes de reconciliar.',
      error: null,
      items,
      timestampMs,
    };
  }

  return {
    paused: true,
    confirmed: true,
    tone: 'ok',
    headline: `Parada confirmada en ${items.length === 1 ? '1 integración registrada' : `las ${items.length} integraciones registradas`}`,
    error: null,
    items,
    timestampMs,
  };
}

/**
 * Construye el reporte de parada sin jamás presentar un error como «detenido»
 * y sin mostrar verde cuando hay cero integraciones registradas.
 */
export function buildKillSwitchReport(opts: {
  paused: boolean;
  structuredResults?: StopResultPayload[] | null;
  integrations?: IntegrationView[];
  uncertainActions?: ControlActionItem[];
  error?: string | null;
  timestampMs?: number;
}): KillSwitchReport {
  const timestampMs = opts.timestampMs ?? Date.now();
  const uncertainByProvider = new Map<string, number>();
  for (const act of opts.uncertainActions ?? []) {
    if (act.status === 'uncertain') {
      uncertainByProvider.set(act.provider, (uncertainByProvider.get(act.provider) ?? 0) + 1);
    }
  }

  if (opts.structuredResults && opts.structuredResults.length > 0) {
    const items: KillSwitchItem[] = opts.structuredResults.map((r) => {
      const uncertainFromActions = uncertainByProvider.get(r.id) ?? 0;
      if (r.error) {
        return {
          id: r.id,
          state: 'failed',
          stoppedCount: 0,
          uncertainCount: uncertainFromActions,
          error: r.error,
        };
      }
      const stoppedCount = r.report?.stopped ?? 0;
      const uncertainCount = Math.max(r.report?.uncertain ?? 0, uncertainFromActions);
      return {
        id: r.id,
        state: uncertainCount > 0 ? 'uncertain' : 'stopped',
        stoppedCount,
        uncertainCount,
        error: null,
      };
    });
    return finalizeKillSwitchOutcome(opts.paused, items, opts.error ?? null, timestampMs);
  }

  // Respaldo cuando el backend usa `automation_set_global_paused -> bool` sin `StopResult[]`.
  const rawError = opts.error ?? null;
  const parsedFailures =
    rawError && rawError.includes(STOP_UNCONFIRMED_PREFIX)
      ? parseStopUnconfirmedError(rawError)
      : new Map<string, string>();
  const transportFailed = Boolean(rawError) && !rawError!.includes(STOP_UNCONFIRMED_PREFIX);

  const ids = new Set<string>();
  for (const cap of opts.integrations ?? []) ids.add(cap.id);
  for (const id of parsedFailures.keys()) ids.add(id);
  for (const id of uncertainByProvider.keys()) ids.add(id);

  const items: KillSwitchItem[] = [...ids].map((id) => {
    const errMsg = parsedFailures.get(id) ?? null;
    const uncertainCount = uncertainByProvider.get(id) ?? 0;
    if (errMsg) {
      return { id, state: 'failed', stoppedCount: 0, uncertainCount, error: errMsg };
    }
    if (transportFailed || !opts.paused) {
      return {
        id,
        state: 'unconfirmed',
        stoppedCount: 0,
        uncertainCount,
        error: transportFailed ? rawError : null,
      };
    }
    return {
      id,
      state: uncertainCount > 0 ? 'uncertain' : 'stopped',
      stoppedCount: 0,
      uncertainCount,
      error: null,
    };
  });

  return finalizeKillSwitchOutcome(opts.paused, items, rawError, timestampMs);
}

/**
 * Clasifica el entorno de una operación de forma conservadora:
 * cualquier indicio de producción se marca como `'production'`.
 */
export function classifyEnvironment(
  targetKey: string,
  operation: string | null,
  intentJson: string,
): EnvironmentKind {
  const haystack = `${targetKey} ${operation ?? ''} ${intentJson}`.toLowerCase();
  if (
    /\b(prod|production|produccion|producción|live|main-prod)\b/.test(haystack) ||
    /"environment"\s*:\s*"prod(uction)?"/i.test(intentJson)
  ) {
    return 'production';
  }
  if (
    /\b(staging|stage|preprod|preview|qa)\b/.test(haystack) ||
    /"environment"\s*:\s*"staging"/i.test(intentJson)
  ) {
    return 'staging';
  }
  if (/\b(local|localhost|127\.0\.0\.1|dev|worktree|sandbox)\b/.test(haystack)) {
    return 'local';
  }
  return 'unknown';
}

export function formatEffectLabel(
  kind: string,
  operation: string | null,
  integrations: IntegrationView[],
): string {
  if (operation) {
    for (const cap of integrations) {
      const op = cap.operations.find((o) => o.id === operation);
      if (op) {
        return op.effect === 'read' ? 'Consulta de solo lectura' : 'Mutación externa';
      }
    }
  }
  switch (kind) {
    case 'staging_deploy':
      return 'Despliegue en staging (mutación)';
    case 'repair':
      return 'Reparación automática (mutación)';
    case 'external_mutation':
      return 'Mutación externa';
    default:
      return 'Efecto externo';
  }
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '{}' || trimmed === 'null') return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      return Object.keys(obj).length > 0 ? obj : null;
    }
    return null;
  } catch {
    return null;
  }
}

function pickString(obj: Record<string, unknown> | null, keys: string[]): string | null {
  if (!obj) return null;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return null;
}

export function extractDnsDetails(obj: Record<string, unknown> | null): DnsPlanDetails {
  const zone = pickString(obj, ['zone', 'zoneName', 'zone_name', 'zoneId', 'zone_id']);
  const recordName = pickString(obj, ['recordName', 'record_name', 'record', 'name']);
  const recordType = pickString(obj, ['recordType', 'record_type', 'type']);
  const record = recordName && recordType ? `${recordType} ${recordName}` : recordName;

  const hasBeforeKey =
    obj !== null &&
    ('beforeValue' in obj || 'before_value' in obj || 'before' in obj || 'currentValue' in obj);
  const rawBefore = obj
    ? (obj.beforeValue ?? obj.before_value ?? obj.before ?? obj.currentValue)
    : undefined;
  const beforeValue =
    rawBefore === null
      ? 'Ninguno (alta nueva)'
      : typeof rawBefore === 'string' && rawBefore.trim().length > 0
        ? rawBefore.trim()
        : null;

  const afterValue = pickString(obj, ['afterValue', 'after_value', 'after', 'newValue', 'target']);

  return {
    zone,
    record,
    beforeValue,
    hasBeforeValue: hasBeforeKey && (rawBefore === null || beforeValue !== null),
    afterValue,
  };
}

export function extractCoolifyDetails(
  obj: Record<string, unknown> | null,
  environment: EnvironmentKind,
  headSha: string | null,
): CoolifyPlanDetails {
  const service = pickString(obj, ['service', 'serviceName', 'appName', 'appId', 'app_id']);
  const sha =
    (headSha && headSha.trim().length > 0 ? headSha.trim() : null) ??
    pickString(obj, ['revisionSha', 'revision_sha', 'sha', 'commit']);
  return { service, environment, sha };
}

export function summarizeIntentPlan(intentJson: string): string {
  const obj = parseJsonObject(intentJson);
  if (!obj) return 'Sin parámetros adicionales';
  const entries = Object.entries(obj);
  return entries
    .slice(0, 6)
    .map(([k, v]) => `${k}: ${v === null ? 'ninguno' : typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' · ');
}

/**
 * Resume en texto legible el campo `observed` de un paso (evitando llaves JSON crudas).
 */
export function formatStepObserved(observed: string | null | undefined): string {
  if (!observed) return '';
  const trimmed = observed.trim();
  if (!trimmed) return '';
  const obj = parseJsonObject(trimmed);
  if (obj) {
    return Object.entries(obj)
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${v === null ? 'ninguno' : typeof v === 'string' ? v : String(v)}`)
      .join(' · ');
  }
  return trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
}

/**
 * Muestra el estado de `sbx` de forma concisa: «Disponible · 0.55.0» o «No disponible (fail-closed)».
 */
export function formatSandboxSummary(sandbox: SandboxDiagnostics | null | undefined): string {
  if (!sandbox) return 'Sin datos';
  if (!sandbox.available) return 'No disponible (fail-closed)';
  const raw = sandbox.version ?? '';
  const semver = /\bv?(\d+\.\d+\.\d+)\b/.exec(raw);
  if (semver) return `Disponible · ${semver[1]}`;
  return 'Disponible';
}

/**
 * Evalúa si una aprobación contiene todos los datos obligatorios para decidir sin aprobar a ciegas.
 */
export function evaluateApprovalCompleteness(params: {
  provider: string;
  operation: string | null;
  targetKey: string;
  environment: EnvironmentKind;
  headSha: string | null;
  intentJson: string;
}): {
  blocked: boolean;
  reasons: string[];
  dnsDetails: DnsPlanDetails | null;
  coolifyDetails: CoolifyPlanDetails | null;
} {
  const reasons: string[] = [];
  const obj = parseJsonObject(params.intentJson);
  const target = params.targetKey.trim();
  const targetLower = target.toLowerCase();

  if (!target || GENERIC_STEP_TARGETS.has(targetLower)) {
    reasons.push('Falta el destino exacto de la operación.');
  }
  if (params.environment === 'unknown') {
    reasons.push('Falta el entorno (sin clasificar).');
  }

  const op = (params.operation ?? '').toLowerCase();
  const isDns = params.provider === 'cloudflare' || op.includes('dns');
  const isCoolify = params.provider === 'coolify' || op.startsWith('coolify.');

  let dnsDetails: DnsPlanDetails | null = null;
  let coolifyDetails: CoolifyPlanDetails | null = null;

  if (isDns) {
    dnsDetails = extractDnsDetails(obj);
    if (!dnsDetails.zone) reasons.push('Falta la zona DNS en el plan.');
    if (!dnsDetails.record) reasons.push('Falta el registro DNS (tipo y nombre).');
    if (!dnsDetails.hasBeforeValue) reasons.push('Falta el valor actual del registro DNS.');
    if (!dnsDetails.afterValue) reasons.push('Falta el valor nuevo del registro DNS.');
  } else if (isCoolify) {
    coolifyDetails = extractCoolifyDetails(obj, params.environment, params.headSha);
    if (!coolifyDetails.service) reasons.push('Falta el servicio o appId de Coolify.');
    if (!coolifyDetails.sha || !/^[0-9a-f]{7,40}$/i.test(coolifyDetails.sha)) {
      reasons.push('Falta el SHA exacto del commit a desplegar.');
    }
  } else if (!obj) {
    reasons.push('Falta el plan exacto de parámetros de la operación.');
  }

  return {
    blocked: reasons.length > 0,
    reasons,
    dnsDetails,
    coolifyDetails,
  };
}

export function enrichActionItem(
  raw: AutomationAction & { encargoId?: number | null; operation?: string | null; needsApproval?: boolean },
  integrations: IntegrationView[],
): ControlActionItem {
  const operation = raw.operation ?? null;
  const environment = classifyEnvironment(raw.targetKey, operation, raw.intentJson);
  const effectLabel = formatEffectLabel(raw.kind, operation, integrations);
  const planSummary = summarizeIntentPlan(raw.intentJson);
  let needsApproval = Boolean(raw.needsApproval);
  if (!raw.needsApproval && operation) {
    for (const cap of integrations) {
      const op = cap.operations.find((o) => o.id === operation);
      if (op?.needsApproval) {
        needsApproval = true;
        break;
      }
    }
  }

  const completeness = evaluateApprovalCompleteness({
    provider: raw.provider,
    operation,
    targetKey: raw.targetKey,
    environment,
    headSha: raw.headSha,
    intentJson: raw.intentJson,
  });

  return {
    ...raw,
    encargoId: raw.encargoId ?? null,
    operation,
    needsApproval,
    environment,
    effectLabel,
    planSummary,
    dnsDetails: completeness.dnsDetails,
    coolifyDetails: completeness.coolifyDetails,
    approvalBlocked: completeness.blocked,
    approvalBlockReasons: completeness.reasons,
  };
}

/**
 * Huella determinista del contenido exacto de una aprobación.
 * Si cualquier campo cambia mientras el diálogo está abierto, la revisión queda invalidada.
 */
export function computeApprovalFingerprint(action: ControlActionItem): string {
  return JSON.stringify([
    action.id,
    action.provider,
    action.operation ?? '',
    action.targetKey,
    action.headSha ?? '',
    action.intentJson,
    action.status,
  ]);
}

export function evaluateApprovalValidity(
  session: ApprovalReviewSession | null,
  currentAction: ControlActionItem | null,
  nowMs: number,
): ApprovalValidity {
  if (!session) return { valid: false, reason: 'missing', remainingMs: 0 };
  if (!currentAction || currentAction.status !== 'reserved') {
    return { valid: false, reason: 'changed', remainingMs: 0 };
  }
  if (computeApprovalFingerprint(currentAction) !== session.contentFingerprint) {
    return { valid: false, reason: 'changed', remainingMs: 0 };
  }
  const remainingMs = Math.max(0, session.expiresAtMs - nowMs);
  if (remainingMs <= 0) {
    return { valid: false, reason: 'ttl', remainingMs: 0 };
  }
  return { valid: true, reason: null, remainingMs };
}

/**
 * Extrae encargos observables a partir de `recentEvents` y `automation_roots`
 * cuando el backend aún no expone `h3_encargos_list`.
 */
export function deriveEncargosFallback(
  snapshot: RuntimeSupervisionSnapshot | null,
  automationStatus: GlobalAutomationStatus | null,
): ControlEncargoItem[] {
  const byId = new Map<number, ControlEncargoItem>();
  const rootsByEncargo = new Map<number, AutomationRoot>();

  for (const root of automationStatus?.roots ?? []) {
    const m = /^encargo:(\d+)$/.exec(root.incidentKey);
    if (!m) continue;
    const id = Number(m[1]);
    rootsByEncargo.set(id, root);
    byId.set(id, {
      id,
      taskId: null,
      role: 'implementer',
      recipe: 'entrega_integrada',
      status: root.status === 'cancelled' ? 'cancelled' : 'dispatched',
      admissionStatus: null,
      riskProfile: 'standard',
      isolationMode: 'worktree',
      userInstruction: root.objective || `Encargo #${id}`,
      baseSha: '',
      blockReason: null,
      repairsUsed: root.repairsUsed,
      stagingDeploysUsed: root.stagingDeploysUsed,
      createdAt: root.createdAt,
    });
  }

  for (const ev of snapshot?.recentEvents ?? []) {
    const existing = byId.get(ev.encargoId);
    const root = rootsByEncargo.get(ev.encargoId);
    const isBlocked = ev.status.startsWith('blocked_') || ev.status === 'failed';
    if (!existing) {
      byId.set(ev.encargoId, {
        id: ev.encargoId,
        taskId: null,
        role: ev.actor || 'jev',
        recipe: 'entrega_integrada',
        status: isBlocked ? 'blocked' : ev.status,
        admissionStatus: ev.status.startsWith('blocked_') ? ev.status : null,
        riskProfile: 'standard',
        isolationMode: 'worktree',
        userInstruction: root?.objective || ev.detail || `Encargo #${ev.encargoId}`,
        baseSha: '',
        blockReason: isBlocked ? ev.detail : null,
        repairsUsed: root?.repairsUsed ?? 0,
        stagingDeploysUsed: root?.stagingDeploysUsed ?? 0,
        createdAt: ev.createdAt,
      });
    } else if (isBlocked && !existing.blockReason) {
      existing.blockReason = ev.detail;
      if (ev.status.startsWith('blocked_')) existing.admissionStatus = ev.status;
    }
  }

  return [...byId.values()].sort((a, b) => b.id - a.id);
}

/**
 * Determina el motivo real de bloqueo a partir del estado del runtime (sin inventar causas).
 */
export function resolveBlockReason(
  encargo: ControlEncargoItem | null,
  snapshot: RuntimeSupervisionSnapshot | null,
  automationStatus: GlobalAutomationStatus | null,
): string | null {
  if (automationStatus?.globalPaused) {
    return 'Kill-switch global activo: las automatizaciones están pausadas.';
  }
  if (encargo?.blockReason) {
    return encargo.blockReason;
  }
  if (encargo?.admissionStatus && encargo.admissionStatus.startsWith('blocked_')) {
    return `Admisión bloqueada (${encargo.admissionStatus}).`;
  }
  if (snapshot?.budget.budgetExceeded) {
    return 'Presupuesto máximo excedido: nuevas ejecuciones bloqueadas.';
  }
  if (encargo?.isolationMode === 'sandbox' && snapshot && !snapshot.sandbox.available) {
    return `Sandbox no disponible (${snapshot.sandbox.reason}).`;
  }
  if ((automationStatus?.revocations.length ?? 0) > 0) {
    const first = automationStatus!.revocations[0];
    return `Ámbito revocado: ${first.scopeKind}:${first.scopeValue}${first.reason ? ` (${first.reason})` : ''}.`;
  }
  return null;
}

export function currentJourneyStep(steps: IntegrationStep[]): IntegrationStep | null {
  if (steps.length === 0) return null;
  const active = steps.find(
    (s) =>
      s.status === 'running' ||
      s.status === 'uncertain' ||
      s.status === 'reserved' ||
      s.status === 'failed',
  );
  if (active) return active;
  const pending = steps.find((s) => s.status === 'pending');
  return pending ?? steps[steps.length - 1];
}

export function formatCents(cents: number): string {
  const euros = cents / 100;
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(euros);
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, '0')}`;
}

export function shortSha(sha: string | null | undefined): string {
  if (!sha) return 'sin commit';
  return sha.length > 12 ? sha.slice(0, 12) : sha;
}

/** Lo que espera a una persona: aprobaciones reservadas y efectos inciertos por reconciliar. */
export function attentionActions<T extends Pick<ControlActionItem, 'status' | 'needsApproval'>>(actions: readonly T[]): T[] {
  return actions.filter((a) => a.status === 'uncertain' || (a.status === 'reserved' && a.needsApproval));
}

export const QA_ACTOR = 'user:filigranas';

export function qaMutationCommand(
  kind: 'click' | 'fill' | 'select' | 'drag',
  rawSelector: string,
  value: string,
): QaRuntimeCommand | null {
  const selector = rawSelector.trim();
  if (!selector) return null;
  switch (kind) {
    case 'click': return { kind, selector };
    case 'fill':
    case 'select': return { kind, selector, value };
    case 'drag': return value.trim() ? { kind, selector, to: value.trim() } : null;
  }
}

export function qaMutationBinding(command: QaRuntimeCommand, url: string) {
  return {
    actorId: QA_ACTOR,
    actionKind: command.kind,
    targetSelector: 'selector' in command ? command.selector : 'document',
    targetUrl: new URL(url).origin,
    paramsJson: JSON.stringify(command),
  };
}

export function canGrantPublicQa(session: QaSession | null | undefined): boolean {
  if (session?.status !== 'running' || session.leaseHolder !== 'agent' || session.allowlist.length !== 1) return false;
  try {
    const origin = new URL(session.allowlist[0]);
    return origin.protocol === 'https:' && (!origin.port || origin.port === '443');
  } catch {
    return false;
  }
}

export const INTEGRATION_NAMES: Record<string, string> = {
  github: 'GitHub',
  coolify: 'Coolify',
  cloudflare: 'Cloudflare',
  browser_qa: 'QA',
  sandbox: 'Contenedores aislados',
  sbx: 'Contenedores aislados',
};
