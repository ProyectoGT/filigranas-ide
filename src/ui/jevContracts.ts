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

export function projectDecisionsToPulso(decisions: readonly JevDecisionRecord[], limit = 12): PulsoRowContract[] {
  return decisions.slice(0, Math.max(0, limit)).map((d) => ({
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
  const recentPulso = projectDecisionsToPulso(decisions, 8);
  const latestManifest = manifests[0] ?? null;
  return {
    zoneId: 'equipo',
    visible: true,
    mode: 'observe_only',
    activeEncargos: [],
    recentPulso,
    lastManifestTokens: latestManifest ? latestManifest.tokensTotal : null,
  };
}
