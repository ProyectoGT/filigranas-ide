// Lógica pura del panel de Extensiones (RF-11, CA-04, CA-07, CA-08).
import type {
  CapabilityPolicy,
  Extension,
  ExtensionPolicyCell,
  SkillAssignment,
  SkillInfo,
} from '../../ipc';

export type ProviderCompat = 'direct' | 'adapted' | 'partial' | 'none';
export type CompatTone = 'ok' | 'warn' | 'bad' | 'idle';

export type ProviderCompatEntry = {
  key: string;
  label: string;
  level: ProviderCompat;
  levelLabel: string;
  tone: CompatTone;
};

export type ProjectPolicyOption = 'inherit' | CapabilityPolicy;
export type ExtensionFilter = 'all' | 'installed' | 'pending' | 'available';

const PROVIDER_ORDER = ['claude', 'codex', 'agy'] as const;

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'ACP / AGY',
  opencode: 'OpenCode',
  devin: 'Devin',
};

const COMPAT_META: Record<ProviderCompat, { label: string; tone: CompatTone }> = {
  direct: { label: 'Directa', tone: 'ok' },
  adapted: { label: 'Adaptada', tone: 'ok' },
  partial: { label: 'Parcial', tone: 'warn' },
  none: { label: 'No compatible', tone: 'bad' },
};

export const POLICY_OPTIONS: [ProjectPolicyOption, string][] = [
  ['inherit', 'Heredar'],
  ['mandatory', 'Obligatoria'],
  ['automatic', 'Automática'],
  ['manual', 'Manual'],
  ['disabled', 'Desactivada'],
];

export const POLICY_LABELS: Record<CapabilityPolicy, string> = {
  mandatory: 'Obligatoria',
  automatic: 'Automática',
  manual: 'Manual',
  disabled: 'Desactivada',
};

export const BUDGET_MIN = 200;
export const BUDGET_MAX = 50_000;

/** Clasifica la compatibilidad real por proveedor sin inventar niveles ni ocultar incompatibilidades. */
export function classifyProviderCompatibility(
  providers: Record<string, ProviderCompat> | null | undefined,
): ProviderCompatEntry[] {
  const map = providers ?? {};
  const keys = new Set<string>([...PROVIDER_ORDER, ...Object.keys(map)]);
  const ordered = [
    ...PROVIDER_ORDER.filter(k => k in map),
    ...Object.keys(map).filter(k => !(PROVIDER_ORDER as readonly string[]).includes(k)).sort(),
  ];
  const list = ordered.length ? ordered : [...keys];
  return list
    .filter(k => k in map)
    .map(key => {
      const raw = map[key];
      const level: ProviderCompat =
        raw === 'direct' || raw === 'adapted' || raw === 'partial' || raw === 'none' ? raw : 'none';
      const meta = COMPAT_META[level];
      return {
        key,
        label: PROVIDER_LABELS[key] ?? key,
        level,
        levelLabel: meta.label,
        tone: meta.tone,
      };
    });
}

/** Construye la carga útil de aprobación de permisos estrictamente ligada al digest actual. */
export function buildApprovalPayload(
  ext: Pick<Extension, 'id' | 'pendingApproval' | 'digest'>,
): { ok: true; id: string; permissions: string[]; digest: string } | { ok: false; reason: string } {
  const digest = (ext.digest ?? '').trim();
  if (!digest) {
    return { ok: false, reason: 'La extensión no tiene una huella (digest) verificable para aprobar permisos.' };
  }
  const permissions = [...new Set((ext.pendingApproval ?? []).map(p => p.trim()).filter(Boolean))];
  if (!permissions.length) {
    return { ok: false, reason: 'No hay permisos pendientes de aprobación.' };
  }
  return { ok: true, id: ext.id, permissions, digest };
}

/** Formato legible y acotado para mostrar la huella de contenido. */
export function shortDigest(digest: string | null | undefined): string {
  const d = (digest ?? '').trim();
  if (!d) return 'sin huella';
  return d.length > 16 ? d.slice(0, 16) : d;
}

/** Validación básica previa antes de invocar `extensions.import(source, reference, subpath)`. */
export function validateImportInput(input: {
  source: string;
  reference?: string | null;
  subpath?: string | null;
}):
  | { ok: true; source: string; reference: string | null; subpath: string | null }
  | { ok: false; error: string } {
  const source = (input.source ?? '').trim();
  const reference = (input.reference ?? '').trim();
  const subpath = (input.subpath ?? '').trim();

  if (!source) {
    return { ok: false, error: 'Indica una ruta local o un repositorio (owner/repo).' };
  }
  if (/[\r\n\0]/.test(source) || /[\r\n\0]/.test(reference) || /[\r\n\0]/.test(subpath)) {
    return { ok: false, error: 'Los campos de importación no pueden contener saltos de línea ni caracteres de control.' };
  }
  if (reference && /\s/.test(reference)) {
    return { ok: false, error: 'La referencia (rama, etiqueta o SHA) no puede contener espacios.' };
  }
  if (subpath) {
    if (subpath.startsWith('/') || subpath.startsWith('\\')) {
      return { ok: false, error: 'La subruta debe ser relativa al origen, sin barra inicial.' };
    }
    const segments = subpath.split(/[\\/]+/);
    if (segments.some(seg => seg === '..')) {
      return { ok: false, error: 'La subruta no puede contener segmentos «..».' };
    }
  }

  return {
    ok: true,
    source,
    reference: reference || null,
    subpath: subpath || null,
  };
}

/** Resuelve la política efectiva y el override de proyecto de una extensión a partir de las celdas del backend. */
export function resolveProjectPolicy(
  ext: Pick<Extension, 'id' | 'defaultPolicy'>,
  cells: ExtensionPolicyCell[],
): {
  effective: CapabilityPolicy;
  source: string;
  sourceLabel: string;
  projectOverride: ProjectPolicyOption;
} {
  const mine = cells.filter(c => c.ext === ext.id);
  const projectCells = mine.filter(c => c.source === 'project' || c.source.startsWith('project'));
  const sample = projectCells[0] ?? mine[0];

  if (!sample) {
    return {
      effective: ext.defaultPolicy,
      source: 'manifest',
      sourceLabel: 'Manifiesto',
      projectOverride: 'inherit',
    };
  }

  const projectPolicy = projectCells.length > 0 ? projectCells[0].policy : null;
  return {
    effective: sample.policy,
    source: sample.source,
    sourceLabel: describePolicySource(sample.source),
    projectOverride: projectPolicy ?? 'inherit',
  };
}

export function describePolicySource(source: string): string {
  if (!source || source === 'manifest' || source === 'default') return 'Manifiesto';
  if (source === 'global') return 'Global';
  if (source.startsWith('global:')) return 'Global (rol)';
  if (source === 'project') return 'Proyecto';
  if (source.startsWith('project:')) return 'Proyecto (rol)';
  if (source.startsWith('session')) return 'Sesión';
  return source;
}

export function extensionStatusBadge(
  ext: Pick<Extension, 'installed' | 'enabled' | 'pendingApproval' | 'error'>,
): { label: string; tone: CompatTone } {
  if (ext.error) return { label: 'Error', tone: 'bad' };
  if (!ext.installed) return { label: 'Disponible', tone: 'idle' };
  if (ext.pendingApproval.length > 0) return { label: 'Pendiente de aprobar', tone: 'warn' };
  if (!ext.enabled) return { label: 'Desactivada', tone: 'idle' };
  return { label: 'Activa', tone: 'ok' };
}

export function validateSettingsBudget(
  raw: string | number,
): { ok: true; budget: number } | { ok: false; error: string } {
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, error: 'El presupuesto debe ser un número entero de tokens.' };
  }
  if (n < BUDGET_MIN || n > BUDGET_MAX) {
    return {
      ok: false,
      error: `El presupuesto debe estar entre ${BUDGET_MIN} y ${BUDGET_MAX} tokens.`,
    };
  }
  return { ok: true, budget: n };
}

export function filterExtensions(
  list: Extension[],
  query: string,
  filter: ExtensionFilter,
): Extension[] {
  const q = query.trim().toLowerCase();
  return list.filter(ext => {
    if (filter === 'installed' && !ext.installed) return false;
    if (filter === 'pending' && ext.pendingApproval.length === 0) return false;
    if (filter === 'available' && ext.installed) return false;
    if (!q) return true;
    return (
      ext.name.toLowerCase().includes(q) ||
      ext.id.toLowerCase().includes(q) ||
      ext.description.toLowerCase().includes(q) ||
      ext.kind.toLowerCase().includes(q)
    );
  });
}

export type SkillSummary = {
  name: string;
  description: string;
  activeRoles: number;
  projectOverrides: number;
};

export function summarizeSkills(
  skillsList: SkillInfo[],
  assignments: SkillAssignment[],
): SkillSummary[] {
  return skillsList.map(sk => {
    const mine = assignments.filter(a => a.skill === sk.name);
    return {
      name: sk.name,
      description: sk.description,
      activeRoles: mine.filter(a => a.enabled).length,
      projectOverrides: mine.filter(a => !a.inherited).length,
    };
  });
}
