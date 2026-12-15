import type { ContextManifestRecord, JevDecisionRecord } from '../ipc.ts';

/**
 * H2 -> H3 · Contratos de superficies reservadas para Jev (OA §17.3).
 *
 * En H2 el modo es estrictamente `'observe_only'`: estas superficies y DTOs
 * preparan los huecos de Equipo, Pulso y la zona EQUIPO de la consola inferior
 * sin activar ningún comportamiento operativo nuevo de Jev hasta H3 (`G-OA3`).
 */

export type JevSurfaceMode = 'observe_only';

export type EncargoCardContract = {
  encargoId: string;
  title: string;
  roleKey: string;
  provider: string;
  model: string | null;
  tokensTurn1: number;
  manifestHash: string | null;
  mode: JevSurfaceMode;
};

export type PulsoRowContract = {
  decisionId: string;
  kind: string;
  tier: string;
  mode: string;
  reason: string;
  costTokens: number;
  costMs: number;
  createdAt: number;
};

export type ConsoleEquipoZoneContract = {
  zoneId: 'equipo';
  visible: boolean;
  mode: JevSurfaceMode;
  activeEncargos: EncargoCardContract[];
  recentPulso: PulsoRowContract[];
  lastManifestTokens: number | null;
};

function hasOneOwner(records: readonly { project: string }[]): boolean {
  return records.every((r) => r && typeof r.project === 'string' && r.project.trim().length > 0)
    && new Set(records.map((r) => r.project)).size <= 1;
}

export function projectDecisionsToPulso(decisions: readonly JevDecisionRecord[], limit = 12): PulsoRowContract[] {
  if (!hasOneOwner(decisions)) return [];
  const seen = new Set<string>();
  return decisions.filter((d) => d && typeof d.decisionId === 'string' && d.decisionId.trim()
    && ['decisionKind', 'tier', 'mode', 'reason', 'project'].every((k) => typeof d[k as keyof JevDecisionRecord] === 'string')
    && [d.costTokens, d.costMs, d.createdAt].every((n) => Number.isSafeInteger(n) && n >= 0))
    .slice().sort((a, b) => b.createdAt - a.createdAt || (a.decisionId < b.decisionId ? -1 : a.decisionId > b.decisionId ? 1 : 0))
    .filter((d) => !seen.has(d.decisionId) && !!seen.add(d.decisionId))
    .slice(0, Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0).map((d) => ({
    decisionId: d.decisionId,
    kind: d.decisionKind,
    tier: d.tier,
    mode: d.mode,
    reason: d.reason,
    costTokens: d.costTokens,
    costMs: d.costMs,
    createdAt: d.createdAt,
  }));
}

export function buildConsoleEquipoZone(
  decisions: readonly JevDecisionRecord[],
  manifests: readonly ContextManifestRecord[],
): ConsoleEquipoZoneContract {
  // Sin un propietario único no hay evidencia suficiente para mezclar DTOs.
  const scoped = hasOneOwner([...decisions, ...manifests]);
  const recentPulso = scoped ? projectDecisionsToPulso(decisions, 8) : [];
  const latestManifest = scoped ? manifests.filter((m) => m && typeof m.manifestId === 'string' && m.manifestId.trim()
    && Number.isSafeInteger(m.tokensTotal) && m.tokensTotal >= 0 && Number.isSafeInteger(m.createdAt) && m.createdAt >= 0)
    .slice().sort((a, b) => b.createdAt - a.createdAt || (a.manifestId < b.manifestId ? -1 : a.manifestId > b.manifestId ? 1 : 0))[0] : null;
  return {
    zoneId: 'equipo',
    visible: true,
    mode: 'observe_only',
    activeEncargos: [],
    recentPulso,
    lastManifestTokens: latestManifest ? latestManifest.tokensTotal : null,
  };
}
