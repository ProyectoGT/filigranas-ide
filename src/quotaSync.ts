import type { ProviderHealth, RateLimits } from './ipc.ts';

export type ProviderKey = 'claude' | 'codex' | 'antigravity';

export type QuotaWindow = {
  key: string;
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  modelScope: string | null;
  observedAt: number;
};

export type QuotaHealth = Pick<ProviderHealth, 'id' | 'connected' | 'observedAt' | 'message' | 'quotaModel' | 'quotaObservedAt' | 'accountId'>;

export type ClaudeRateWindow = { utilization?: number; resetsAt?: number };
export type ClaudeRateLimitInfo = ClaudeRateWindow & {
  rateLimitType?: string;
  status?: string;
  unifiedWindows?: Record<string, ClaudeRateWindow>;
};

export type ModelExhaustion = {
  model: string;
  observedAt: number;
  message: string;
};

export type QuotaSummary = {
  provider: ProviderKey;
  status: 'known' | 'exhausted' | 'unknown' | 'disconnected';
  connected: boolean | null;
  usedPercent: number | null;
  remainingPercent: number | null;
  period: string;
  resetsAt: number | null;
  stale: boolean;
  observedAt: number | null;
  source: string | null;
  reason: string;
  windows: QuotaWindow[];
  accountWindows: QuotaWindow[];
  modelExhausted: ModelExhaustion | null;
  lastError: string | null;
};

export const STALE_AFTER_SEC = 300;
export const HEALTH_TTL_SEC = 1800;
export const CLAUDE_QUOTA_STORAGE_KEY = 'filigranas.claude-quota';

type ProviderState = {
  windows: QuotaWindow[];
  observedAt: number | null;
  attemptedAt: number | null;
  source: string | null;
  accountKey: string | null;
  blockedUntil: number | null;
  blockedReason: string | null;
  warningUntil: number | null;
  hadExpired: boolean;
  lastError: string | null;
};

const PROVIDERS_LIST: ProviderKey[] = ['claude', 'codex', 'antigravity'];

function emptyProviderState(): ProviderState {
  return {
    windows: [],
    observedAt: null,
    attemptedAt: null,
    source: null,
    accountKey: null,
    blockedUntil: null,
    blockedReason: null,
    warningUntil: null,
    hadExpired: false,
    lastError: null,
  };
}

export function normalizeProviderKey(id: string): ProviderKey | null {
  if (id === 'claude') return 'claude';
  if (id === 'codex') return 'codex';
  if (id === 'agy' || id === 'antigravity') return 'antigravity';
  return null;
}

export function normalizeEpochSec(t: unknown): number | null {
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return null;
  return t > 1e12 ? t / 1000 : t;
}

export function clampPercent(pct: number): number {
  return Math.max(0, Math.min(100, pct));
}

function sanitizeQuotaText(text: string): string {
  return text
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]{6,}/gi, '[REDACTED]')
    .replace(/\bsk-(?:ant-[A-Za-z0-9_-]+|[A-Za-z0-9_-]{12,})\b/g, '[REDACTED]')
    .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b/g, '[REDACTED]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z\-_]{12,}\b/g, '[REDACTED]')
    .replace(/\b(api[_-]?key|token|secret|password|authorization)\s*([:=])\s*[^\s,;'"`]{4,}/gi, '$1$2[REDACTED]');
}

export function formatPeriodMins(min: number | null | undefined): string {
  if (min === 10080) return 'Semana';
  if (typeof min === 'number' && Number.isFinite(min) && min >= 1440) {
    const days = min / 1440;
    return Number.isInteger(days) ? `${days} d` : `${days.toFixed(1)} d`;
  }
  if (min === 300) return 'Ventana de 5 h';
  if (typeof min === 'number' && Number.isFinite(min) && min > 0) {
    const hrs = min / 60;
    return Number.isInteger(hrs) ? `${hrs} h` : `${hrs.toFixed(1)} h`;
  }
  return 'Cuota';
}

function claudeWindowMeta(key: string): { label: string; modelScope: string | null } {
  switch (key) {
    case 'five_hour': return { label: 'Ventana de 5 h', modelScope: null };
    case 'seven_day': return { label: 'Semana', modelScope: null };
    case 'seven_day_opus': return { label: 'Opus · semanal', modelScope: 'opus' };
    case 'seven_day_sonnet': return { label: 'Sonnet · semanal', modelScope: 'sonnet' };
    case 'seven_day_haiku': return { label: 'Haiku · semanal', modelScope: 'haiku' };
    default: {
      const lower = key.toLowerCase();
      const modelScope = lower.includes('opus') ? 'opus' : lower.includes('sonnet') ? 'sonnet' : lower.includes('haiku') ? 'haiku' : null;
      return { label: modelScope ? `${modelScope[0].toUpperCase()}${modelScope.slice(1)}` : key, modelScope };
    }
  }
}

export function modelMatchesScope(modelId: string | null | undefined, scope: string | null): boolean {
  if (scope == null) return true;
  if (!modelId) return false;
  return modelId.toLowerCase().includes(scope.toLowerCase());
}

function pruneExpired(windows: QuotaWindow[], nowSec: number): { active: QuotaWindow[]; expiredAny: boolean } {
  const active: QuotaWindow[] = [];
  let expiredAny = false;
  for (const w of windows) {
    if (w.resetsAt != null && w.resetsAt <= nowSec) {
      expiredAny = true;
    } else {
      active.push(w);
    }
  }
  return { active, expiredAny };
}

export function parseClaudeCache(raw: string | null | undefined, nowSec = Date.now() / 1000): ProviderState {
  const base = emptyProviderState();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw);
    const list: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.windows) ? parsed.windows : [];
    const obsTop = !Array.isArray(parsed) ? normalizeEpochSec(parsed?.observedAt) : null;
    const windows: QuotaWindow[] = [];
    let expiredAny = false;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const w = item as Record<string, unknown>;
      const rawPct = typeof w.usedPercent === 'number' ? w.usedPercent : typeof w.percent === 'number' ? w.percent : typeof w.pct === 'number' ? w.pct : NaN;
      if (!Number.isFinite(rawPct) || rawPct < 0 || rawPct > 100) continue;
      const resetsAt = normalizeEpochSec(w.resetsAt ?? w.fin);
      if (resetsAt != null && resetsAt <= nowSec) {
        expiredAny = true;
        continue;
      }
      const rawLabel = typeof w.label === 'string' ? w.label : typeof w.periodo === 'string' ? w.periodo : 'Cuota';
      const key = typeof w.key === 'string' ? w.key : rawLabel.toLowerCase();
      const lower = rawLabel.toLowerCase();
      const modelScope = typeof w.modelScope === 'string'
        ? w.modelScope
        : lower === 'opus' || lower.includes('opus')
          ? 'opus'
          : lower === 'sonnet' || lower.includes('sonnet')
            ? 'sonnet'
            : lower === 'haiku' || lower.includes('haiku')
              ? 'haiku'
              : null;
      const label = rawLabel === '5 h' || rawLabel === 'ventana de 5 h' ? 'Ventana de 5 h'
        : rawLabel === 'semana' ? 'Semana'
          : rawLabel === 'Opus' ? 'Opus · semanal'
            : rawLabel === 'Sonnet' ? 'Sonnet · semanal'
              : rawLabel;
      const observedAt = normalizeEpochSec(w.observedAt) ?? obsTop ?? 0;
      windows.push({ key, label, usedPercent: clampPercent(rawPct), resetsAt, modelScope, observedAt });
    }
    const blockedUntil = !Array.isArray(parsed) ? normalizeEpochSec(parsed?.blockedUntil) : null;
    const warningUntil = !Array.isArray(parsed) ? normalizeEpochSec(parsed?.warningUntil) : null;
    const maxWindowObs = windows.reduce((max, w) => (w.observedAt > max ? w.observedAt : max), 0);
    return {
      ...base,
      windows,
      observedAt: obsTop ?? (maxWindowObs > 0 ? maxWindowObs : null),
      source: windows.length ? 'Claude Code · caché local' : null,
      accountKey: !Array.isArray(parsed) && typeof parsed?.accountKey === 'string' ? parsed.accountKey : null,
      blockedUntil: blockedUntil != null && blockedUntil > nowSec ? blockedUntil : null,
      blockedReason: !Array.isArray(parsed) && typeof parsed?.blockedReason === 'string' ? sanitizeQuotaText(parsed.blockedReason) : null,
      warningUntil: warningUntil != null && warningUntil > nowSec ? warningUntil : null,
      hadExpired: expiredAny,
    };
  } catch {
    return base;
  }
}

export function serializeClaudeCache(state: ProviderState): string {
  return JSON.stringify({
    version: 2,
    observedAt: state.observedAt,
    accountKey: state.accountKey,
    blockedUntil: state.blockedUntil,
    blockedReason: state.blockedReason,
    warningUntil: state.warningUntil,
    windows: state.windows,
  });
}

export class QuotaSyncStore {
  private states: Record<ProviderKey, ProviderState>;
  private healthMap: Partial<Record<ProviderKey, QuotaHealth>> = {};
  private codexReqSeq = 0;
  private codexAppliedSeq = 0;

  constructor(initialClaudeRaw?: string | null, nowSec = Date.now() / 1000) {
    this.states = {
      claude: parseClaudeCache(initialClaudeRaw, nowSec),
      codex: emptyProviderState(),
      antigravity: emptyProviderState(),
    };
  }

  getHealth(provider: ProviderKey): QuotaHealth | null {
    const key = normalizeProviderKey(provider);
    return key ? (this.healthMap[key] ?? null) : null;
  }

  exportClaudeCache(): string {
    return serializeClaudeCache(this.states.claude);
  }

  clearProvider(provider: ProviderKey): void {
    const key = normalizeProviderKey(provider);
    if (!key) return;
    this.states[key] = emptyProviderState();
  }

  applyHealth(incoming: QuotaHealth): boolean {
    if (!incoming || typeof incoming !== 'object') return false;
    const key = normalizeProviderKey(incoming.id);
    if (!key) return false;
    const existing = this.healthMap[key];
    const existingObs = existing ? normalizeEpochSec(existing.observedAt) : null;
    const incomingObs = normalizeEpochSec(incoming.observedAt);
    if (existingObs != null && incomingObs != null && incomingObs < existingObs) {
      return false;
    }
    this.healthMap[key] = incoming;
    const st = this.states[key];
    const accountId = incoming.accountId?.trim() || null;
    if (incoming.connected === false) {
      this.states[key] = emptyProviderState();
    } else if (accountId) {
      if (st.accountKey && st.accountKey !== accountId) {
        this.states[key] = { ...emptyProviderState(), accountKey: accountId };
      } else {
        st.accountKey = accountId;
      }
    }
    return true;
  }

  beginCodexFetch(): number {
    return ++this.codexReqSeq;
  }

  applyCodexRateLimits(
    r: RateLimits,
    opts: { seq?: number; source: string; nowSec?: number },
  ): boolean {
    if (!r || typeof r !== 'object') return false;
    const nowSec = opts.nowSec ?? Date.now() / 1000;
    const seq = opts.seq ?? ++this.codexReqSeq;
    if (seq < this.codexAppliedSeq) {
      return false;
    }
    this.codexAppliedSeq = seq;

    let st = this.states.codex;
    if (r.accountHash) {
      if (st.accountKey && st.accountKey !== r.accountHash) {
        st = { ...emptyProviderState(), accountKey: r.accountHash };
        this.states.codex = st;
      } else {
        st.accountKey = r.accountHash;
      }
    }

    const { active } = pruneExpired(st.windows, nowSec);
    const byKey = new Map(active.map((w) => [w.key, w]));

    const ingestBucket = (bucket: RateLimits, bucketId: string, clearGlobal: boolean) => {
      const isGlobal = bucketId === 'codex' || (!bucket.limitName && !bucket.normalModelSlug && (!bucket.limitId || bucket.limitId === 'codex'));
      const modelScope = isGlobal ? null : (bucket.limitName || bucket.normalModelSlug || bucket.limitId || bucketId);
      const prefix = isGlobal ? 'codex' : `codex:${bucketId}`;
      if (clearGlobal) {
        for (const k of [...byKey.keys()]) {
          if (k === `${prefix}:primary` || k === `${prefix}:secondary`) byKey.delete(k);
        }
      }
      for (const [slot, w] of [['primary', bucket.primary], ['secondary', bucket.secondary]] as const) {
        if (!w || typeof w.usedPercent !== 'number' || !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100) continue;
        const resetsAt = normalizeEpochSec(w.resetsAt);
        if (resetsAt != null && resetsAt <= nowSec) {
          st.hadExpired = true;
          byKey.delete(`${prefix}:${slot}`);
          continue;
        }
        const baseLabel = formatPeriodMins(w.windowDurationMins);
        const label = modelScope ? `${modelScope} · ${baseLabel}` : baseLabel;
        byKey.set(`${prefix}:${slot}`, {
          key: `${prefix}:${slot}`,
          label,
          usedPercent: clampPercent(w.usedPercent),
          resetsAt,
          modelScope,
          observedAt: nowSec,
        });
      }
    };

    const incomingLimitId = r.limitId ?? 'codex';
    ingestBucket(r, incomingLimitId, true);
    if (r.rateLimitsByLimitId && typeof r.rateLimitsByLimitId === 'object') {
      for (const [id, bucket] of Object.entries(r.rateLimitsByLimitId)) {
        if (bucket && typeof bucket === 'object') {
          ingestBucket(bucket, id, true);
        }
      }
    }

    st.windows = [...byKey.values()];
    st.observedAt = nowSec;
    st.attemptedAt = nowSec;
    st.source = opts.source;
    st.lastError = null;

    const blocked = r.ordinaryUsageAllowed === false || r.spendControlReached === true || !!r.rateLimitReachedType;
    if (blocked) {
      const soonestReset = st.windows.map((w) => w.resetsAt).filter((x): x is number => x != null && x > nowSec).sort((a, b) => a - b)[0];
      st.blockedUntil = soonestReset ?? nowSec + 300;
      st.blockedReason = r.rateLimitReachedType ? `Límite alcanzado (${r.rateLimitReachedType})`
        : r.spendControlReached ? 'Límite de gasto alcanzado' : 'Uso ordinario bloqueado por cuota';
    } else {
      st.blockedUntil = null;
      st.blockedReason = null;
    }
    return true;
  }

  failCodexFetch(error: string, seq?: number, nowSec = Date.now() / 1000): boolean {
    if (seq != null && seq < this.codexAppliedSeq) {
      return false;
    }
    const st = this.states.codex;
    st.attemptedAt = nowSec;
    st.lastError = sanitizeQuotaText(String(error));
    return true;
  }

  applyClaudeRateLimit(info: ClaudeRateLimitInfo, nowSec = Date.now() / 1000): void {
    if (!info || typeof info !== 'object') return;
    const st = this.states.claude;
    const pruned = pruneExpired(st.windows, nowSec);
    if (pruned.expiredAny) st.hadExpired = true;
    const byKey = new Map(pruned.active.map((w) => [w.key, w]));

    const keys = new Set<string>(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']);
    if (info.unifiedWindows) for (const k of Object.keys(info.unifiedWindows)) keys.add(k);
    if (info.rateLimitType) keys.add(info.rateLimitType);

    for (const key of keys) {
      const unified = info.unifiedWindows?.[key];
      const own = info.rateLimitType === key ? info : undefined;
      if (!unified && !own) continue;

      const { label, modelScope } = claudeWindowMeta(key);
      const resetsAt = normalizeEpochSec(unified?.resetsAt ?? own?.resetsAt);
      const rawUtil = unified?.utilization ?? own?.utilization;
      const rejected = own?.status === 'rejected' || (!info.rateLimitType && info.status === 'rejected');

      if (resetsAt != null && resetsAt <= nowSec) {
        st.hadExpired = true;
        byKey.delete(key);
        continue;
      }

      if (typeof rawUtil === 'number' && Number.isFinite(rawUtil) && rawUtil >= 0 && rawUtil <= 100) {
        const pct = rawUtil <= 1 ? rawUtil * 100 : rawUtil;
        byKey.set(key, {
          key,
          label,
          usedPercent: clampPercent(pct),
          resetsAt,
          modelScope,
          observedAt: nowSec,
        });
      } else if (rejected) {
        byKey.set(key, {
          key,
          label,
          usedPercent: 100,
          resetsAt,
          modelScope,
          observedAt: nowSec,
        });
      } else if (resetsAt != null && byKey.get(key)?.resetsAt !== resetsAt) {
        byKey.delete(key);
      }
    }

    st.windows = [...byKey.values()];
    st.observedAt = nowSec;
    st.attemptedAt = nowSec;
    st.source = 'Claude Code · rate_limit_event';
    st.lastError = null;

    const infoReset = normalizeEpochSec(info.resetsAt);
    const until = infoReset && infoReset > nowSec ? infoReset : nowSec + 120;
    if (info.status === 'rejected') {
      st.blockedUntil = until;
      st.blockedReason = info.rateLimitType ? `Límite ${claudeWindowMeta(info.rateLimitType).label.toLowerCase()} alcanzado` : 'Límite de cuota de Claude alcanzado';
      st.warningUntil = null;
    } else {
      st.blockedUntil = null;
      st.blockedReason = null;
      st.warningUntil = info.status === 'allowed_warning' ? until : null;
    }
  }

  expireWindows(nowSec = Date.now() / 1000): boolean {
    let changed = false;
    for (const k of PROVIDERS_LIST) {
      const st = this.states[k];
      const { active, expiredAny } = pruneExpired(st.windows, nowSec);
      if (expiredAny) {
        st.windows = active;
        st.hadExpired = true;
        changed = true;
      }
      if (st.blockedUntil != null && st.blockedUntil <= nowSec) {
        st.blockedUntil = null;
        st.blockedReason = null;
        changed = true;
      }
      if (st.warningUntil != null && st.warningUntil <= nowSec) {
        st.warningUntil = null;
        changed = true;
      }
    }
    return changed;
  }

  summarize(
    provider: ProviderKey,
    opts?: { modelId?: string | null; nowSec?: number },
  ): QuotaSummary {
    const key = normalizeProviderKey(provider);
    if (!key) {
      return {
        provider,
        status: 'unknown',
        connected: null,
        usedPercent: null,
        remainingPercent: null,
        period: '—',
        resetsAt: null,
        stale: false,
        observedAt: null,
        source: null,
        reason: 'Proveedor sin seguimiento de cuota.',
        windows: [],
        accountWindows: [],
        modelExhausted: null,
        lastError: null,
      };
    }

    const nowSec = opts?.nowSec ?? Date.now() / 1000;
    const st = this.states[key];
    const h = this.healthMap[key] ?? null;
    const connected = h?.connected ?? null;
    const safeHealthMsg = h?.message ? sanitizeQuotaText(h.message) : '';

    const { active, expiredAny } = pruneExpired(st.windows, nowSec);
    if (expiredAny) {
      st.windows = active;
      st.hadExpired = true;
    }

    const quotaObs = normalizeEpochSec(h?.quotaObservedAt);
    const modelExhausted: ModelExhaustion | null =
      key === 'antigravity' && h?.quotaModel && quotaObs != null && nowSec - quotaObs <= HEALTH_TTL_SEC
        ? { model: h.quotaModel, observedAt: quotaObs, message: safeHealthMsg || `Cuota agotada en ${h.quotaModel}` }
        : null;

    if (connected === false) {
      return {
        provider: key,
        status: 'disconnected',
        connected: false,
        usedPercent: null,
        remainingPercent: null,
        period: '—',
        resetsAt: null,
        stale: false,
        observedAt: normalizeEpochSec(h?.observedAt),
        source: null,
        reason: safeHealthMsg || 'Proveedor no conectado.',
        windows: [],
        accountWindows: [],
        modelExhausted: null,
        lastError: st.lastError,
      };
    }

    const accountWindows = active.filter((w) => w.modelScope == null);
    const matchingModelWindows = opts?.modelId
      ? active.filter((w) => w.modelScope != null && modelMatchesScope(opts.modelId, w.modelScope))
      : [];
    const effective = [...accountWindows, ...matchingModelWindows];

    const blockedActive = st.blockedUntil != null && st.blockedUntil > nowSec;
    const modelMatchedExhaustion = !!(modelExhausted && opts?.modelId && modelMatchesScope(opts.modelId, modelExhausted.model));
    const observedAt = st.observedAt ?? (modelExhausted?.observedAt || null);
    const stale = observedAt == null || observedAt <= 0 || nowSec - observedAt > STALE_AFTER_SEC;

    if (effective.length > 0) {
      const worst = effective.reduce<QuotaWindow>((best, w) => (w.usedPercent > best.usedPercent ? w : best), effective[0]);
      const usedPercent = Math.round(worst.usedPercent);
      const remainingPercent = Math.max(0, 100 - usedPercent);
      const exhausted = blockedActive || modelMatchedExhaustion || usedPercent >= 100;
      return {
        provider: key,
        status: exhausted ? 'exhausted' : 'known',
        connected,
        usedPercent,
        remainingPercent,
        period: worst.label,
        resetsAt: worst.resetsAt,
        stale,
        observedAt,
        source: st.source,
        reason: exhausted ? (st.blockedReason || 'Cuota agotada en la ventana activa.') : '',
        windows: active,
        accountWindows,
        modelExhausted,
        lastError: st.lastError,
      };
    }

    if (blockedActive || modelMatchedExhaustion) {
      return {
        provider: key,
        status: 'exhausted',
        connected,
        usedPercent: null,
        remainingPercent: 0,
        period: modelMatchedExhaustion && modelExhausted ? modelExhausted.model : 'Límite',
        resetsAt: st.blockedUntil,
        stale,
        observedAt,
        source: st.source ?? (modelMatchedExhaustion ? 'Antigravity · ACP' : null),
        reason: modelMatchedExhaustion && modelExhausted
          ? `Cuota agotada para ${modelExhausted.model}; cuota agregada desconocida.`
          : (st.blockedReason || 'Cuota agotada; porcentaje numérico no informado.'),
        windows: active,
        accountWindows,
        modelExhausted,
        lastError: st.lastError,
      };
    }

    let reason: string;
    if (key === 'antigravity') {
      reason = modelExhausted
        ? `Cuota agotada en ${modelExhausted.model}; Antigravity no expone la cuota agregada mediante ACP.`
        : 'Antigravity no expone la cuota de cuenta mediante ACP.';
    } else if (key === 'claude') {
      reason = st.hadExpired
        ? 'La ventana observada ya venció; se actualizará en la próxima respuesta de Claude Code.'
        : 'Sin lecturas todavía; Claude Code informa la cuota durante las sesiones activas.';
    } else {
      reason = st.lastError
        ? `No se pudo consultar Codex: ${st.lastError}`
        : st.hadExpired
          ? 'La ventana anterior ya venció; pendiente de nueva lectura de Codex.'
          : 'Codex no devolvió ventanas de cuota vigentes.';
    }

    return {
      provider: key,
      status: 'unknown',
      connected,
      usedPercent: null,
      remainingPercent: null,
      period: '—',
      resetsAt: null,
      stale: false,
      observedAt,
      source: st.source,
      reason,
      windows: active,
      accountWindows,
      modelExhausted,
      lastError: st.lastError,
    };
  }
}
