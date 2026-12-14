// Lógica pura del panel editable de coautoría (RF-18, LAR-CA-01..10, DEC-05, CA-04).
// No accede al DOM ni realiza llamadas IPC: valida entradas, clasifica marcadores
// `.invalid` y resume vistas previas y verificaciones post-commit sin fabricar datos.

import type {
  Coauthor,
  CoauthorHookOutcome,
  CoauthorIdentity,
  CoauthorPreview,
  CommitPolicyVerification,
} from '../../ipc';

export type {
  Coauthor,
  CoauthorHookOutcome,
  CoauthorIdentity,
  CoauthorPreview,
  CommitPolicyVerification,
};

export type IdentityDraft = {
  provider: string;
  modelPattern: string;
  displayName: string;
  email: string;
  enabled: boolean;
};

export type IdentityValidationResult =
  | { ok: true; normalized: CoauthorIdentity }
  | { ok: false; error: string };

export type IdentityClassification = 'placeholder' | 'active' | 'disabled';

export type PolicyStatusTone = 'ok' | 'info' | 'warn' | 'bad';

export type PolicyStatusMeta = {
  status: CommitPolicyVerification['status'];
  label: string;
  tone: PolicyStatusTone;
  summary: string;
};

export type PreviewSummary = {
  stagedCount: number;
  coauthorCount: number;
  unattributedCount: number;
  hasUnknownModel: boolean;
  needsHumanConfirmation: boolean;
  manualNoAi: boolean;
  emptyStaged: boolean;
};

/** Selectores o enrutadores de modelos: nunca son coautores (LAR-CA-02). */
export const FORBIDDEN_SELECTORS = new Set(['jev', 'typesafe', 'type-safe']);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/** RFC 2606: el dominio `.invalid` indica un marcador pendiente de DEC-05. */
export function isPlaceholderEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith('.invalid');
}

/** Validación sintáctica alineada con `coauthor.rs::valid_email`. */
export function isValidEmail(email: string): boolean {
  const e = email.trim();
  const at = e.indexOf('@');
  if (at <= 0 || at !== e.lastIndexOf('@')) return false;
  const user = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (!user || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return false;
  }
  if (/[\s<>,;"']/.test(e) || CONTROL_CHAR_RE.test(e)) {
    return false;
  }
  return true;
}

/** Exacto, prefijo acabado en `*` o `*` para cualquier modelo. */
export function isValidModelPattern(pattern: string): boolean {
  const p = pattern.trim();
  if (!p || p.length > 120 || /\s/.test(p) || CONTROL_CHAR_RE.test(p)) {
    return false;
  }
  const withoutTrailingStar = p.endsWith('*') ? p.slice(0, -1) : p;
  return !withoutTrailingStar.includes('*');
}

export function validateIdentityDraft(draft: IdentityDraft): IdentityValidationResult {
  const provider = draft.provider.trim().toLowerCase();
  if (!provider || provider.length > 60 || /\s/.test(provider) || CONTROL_CHAR_RE.test(provider)) {
    return { ok: false, error: 'El proveedor es obligatorio y no puede contener espacios.' };
  }
  if (FORBIDDEN_SELECTORS.has(provider)) {
    return {
      ok: false,
      error: `${provider} solo selecciona o enruta el modelo: registra el proveedor y modelo efectivos (LAR-CA-02).`,
    };
  }

  const modelPattern = draft.modelPattern.trim();
  if (!isValidModelPattern(modelPattern)) {
    return {
      ok: false,
      error: 'El patrón de modelo admite un nombre exacto, un prefijo terminado en * o *.',
    };
  }

  const displayName = draft.displayName.trim();
  if (
    !displayName ||
    displayName.length > 120 ||
    displayName.includes('<') ||
    displayName.includes('>') ||
    CONTROL_CHAR_RE.test(displayName)
  ) {
    return {
      ok: false,
      error: 'El nombre visible es obligatorio y no puede incluir «<» ni «>».',
    };
  }

  const email = draft.email.trim();
  if (!email || email.length > 200 || !isValidEmail(email)) {
    return { ok: false, error: `«${email || '(vacío)'}» no es un correo válido.` };
  }

  if (draft.enabled && isPlaceholderEmail(email)) {
    return {
      ok: false,
      error: 'Configura un correo documentado o autorizado antes de activar la identidad (DEC-05).',
    };
  }

  return {
    ok: true,
    normalized: {
      provider,
      modelPattern,
      displayName,
      email,
      enabled: Boolean(draft.enabled),
    },
  };
}

export function classifyIdentity(id: Pick<CoauthorIdentity, 'email' | 'enabled'>): IdentityClassification {
  if (isPlaceholderEmail(id.email)) return 'placeholder';
  return id.enabled ? 'active' : 'disabled';
}

export function countPlaceholderIdentities(identities: readonly CoauthorIdentity[]): number {
  let count = 0;
  for (const id of identities) {
    if (isPlaceholderEmail(id.email)) count++;
  }
  return count;
}

export function identityKey(id: Pick<CoauthorIdentity, 'provider' | 'modelPattern'>): string {
  return `${id.provider.trim().toLowerCase()}::${id.modelPattern.trim()}`;
}

export function emptyIdentityDraft(): IdentityDraft {
  return {
    provider: '',
    modelPattern: '*',
    displayName: '{model}',
    email: '',
    enabled: false,
  };
}

export function draftFromIdentity(id: CoauthorIdentity): IdentityDraft {
  return {
    provider: id.provider,
    modelPattern: id.modelPattern,
    displayName: id.displayName,
    email: id.email,
    enabled: id.enabled,
  };
}

export function formatCoauthorTrailerValue(coauthor: Pick<Coauthor, 'name' | 'email'>): string {
  return `${coauthor.name} <${coauthor.email}>`;
}

export function summarizePreview(preview: CoauthorPreview): PreviewSummary {
  return {
    stagedCount: preview.staged.length,
    coauthorCount: preview.coauthors.length,
    unattributedCount: preview.unattributed.length,
    hasUnknownModel: preview.coauthors.some(c => !c.modelKnown),
    needsHumanConfirmation: preview.needsHumanConfirmation,
    manualNoAi: preview.manualNoAi,
    emptyStaged: preview.staged.length === 0,
  };
}

export function policyStatusMeta(status: CommitPolicyVerification['status']): PolicyStatusMeta {
  switch (status) {
    case 'conforme':
      return {
        status,
        label: 'Conforme',
        tone: 'ok',
        summary: 'El objeto Git cumple la política de coautoría verificable.',
      };
    case 'manual':
      return {
        status,
        label: 'Manual (sin IA)',
        tone: 'info',
        summary: 'Commit registrado como manual sin intervención de modelos.',
      };
    case 'pendiente':
      return {
        status,
        label: 'Pendiente',
        tone: 'warn',
        summary: 'La verificación requiere revisión o confirmación humana.',
      };
    case 'incumple':
      return {
        status,
        label: 'Incumple',
        tone: 'bad',
        summary: 'El objeto Git no tiene atribución verificable o presenta incidencias.',
      };
  }
}

export function formatIpcError(err: unknown, fallback = 'Error al comunicarse con el núcleo'): string {
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}
