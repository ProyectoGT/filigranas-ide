// Identidad y veracidad de Studio: borradores por dueño (proyecto + artifact),
// validación de sesión destino y proyección veraz del estado de aprobación de versiones.

export const STUDIO_VIEWPORTS = ['1440×900', '960×700', '390×844'] as const;
export type StudioViewport = (typeof STUDIO_VIEWPORTS)[number];
export const DEFAULT_STUDIO_VIEWPORT: StudioViewport = '1440×900';

export interface StudioRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StudioDraft {
  text: string;
  region: StudioRegion | null;
  vp: StudioViewport;
}

export interface StudioTargetInput {
  real: boolean;
  projectId: string;
  projectName?: string;
  activeProject?: string | null;
  syncProject?: string;
  contextLoading?: boolean;
  activeSessionId: string | null | undefined;
  worldSessions: readonly { id: string; projectId: string }[];
  coreSessions?: Readonly<Record<string, { project?: string } | undefined>>;
}

export type StudioTargetResolution =
  | { ok: true; state: 'ok'; sessionId: string }
  | { ok: false; state: 'incoherent' | 'missing' | 'foreign'; reason: string };

export type StudioVersionEntry = string | { label: string; approved?: boolean | null };

export interface StudioVersionItem {
  label: string;
  current: boolean;
  approval: 'approved' | 'unapproved' | 'unknown';
  dotClass: string;
  text: string;
}

const drafts = new Map<string, StudioDraft>();
const selectedArtifactByProject = new Map<string, string>();

/** Clave compuesta inmutable por dueño (proyecto + artifact) para evitar colisiones entre proyectos. */
export function studioOwnerKey(projectId: string, artifactId: string): string {
  return `${projectId}\0${artifactId}`;
}

export function readStudioDraft(projectId: string, artifactId: string): StudioDraft {
  const saved = drafts.get(studioOwnerKey(projectId, artifactId));
  if (!saved) return { text: '', region: null, vp: DEFAULT_STUDIO_VIEWPORT };
  return {
    text: saved.text,
    region: saved.region ? { ...saved.region } : null,
    vp: saved.vp,
  };
}

export function writeStudioDraft(projectId: string, artifactId: string, patch: Partial<StudioDraft>): StudioDraft {
  const key = studioOwnerKey(projectId, artifactId);
  const cur = readStudioDraft(projectId, artifactId);
  const next: StudioDraft = {
    text: patch.text !== undefined ? patch.text : cur.text,
    region: patch.region !== undefined ? (patch.region ? { ...patch.region } : null) : cur.region,
    vp: patch.vp !== undefined ? patch.vp : cur.vp,
  };
  if (!next.text && !next.region && next.vp === DEFAULT_STUDIO_VIEWPORT) {
    drafts.delete(key);
  } else {
    drafts.set(key, next);
  }
  return readStudioDraft(projectId, artifactId);
}

/** Limpia texto y región tras un envío confirmado, conservando el viewport elegido por ese artifact. */
export function clearStudioDraftContent(projectId: string, artifactId: string): StudioDraft {
  return writeStudioDraft(projectId, artifactId, { text: '', region: null });
}

export function rememberStudioArtifact(projectId: string, artifactId: string): void {
  if (projectId && artifactId) selectedArtifactByProject.set(projectId, artifactId);
}

export function rememberedStudioArtifact(projectId: string): string | undefined {
  return projectId ? selectedArtifactByProject.get(projectId) : undefined;
}

export function resetStudioDrafts(): void {
  drafts.clear();
  selectedArtifactByProject.clear();
}

/** Normaliza la URL de pantalla: cadenas vacías o de espacios no son una URL válida en modo real. */
export function normalizeScreenUrl(url: unknown): string {
  return typeof url === 'string' ? url.trim() : '';
}

/**
 * Valida que la sesión destino exista, pertenezca al mismo proyecto del artifact y que el contexto
 * sea coherente. Si no, impide la inserción sin destruir el borrador.
 */
export function resolveStudioTarget(input: StudioTargetInput): StudioTargetResolution {
  const projectLabel = input.projectName?.trim() || input.projectId || 'este proyecto';
  if (input.real) {
    const projectMismatch =
      !input.projectId ||
      (input.activeProject != null && input.activeProject !== input.projectId) ||
      (input.syncProject != null && input.syncProject !== input.projectId);
    if (projectMismatch || input.contextLoading) {
      return {
        ok: false,
        state: 'incoherent',
        reason: `El contexto de «${projectLabel}» se está actualizando; el borrador se conserva hasta que sea coherente.`,
      };
    }
  }

  const sid = input.activeSessionId?.trim() ?? '';
  if (!sid) {
    return {
      ok: false,
      state: 'missing',
      reason: `Abre una conversación de «${projectLabel}» para enviar el brief; el borrador se conserva.`,
    };
  }

  if (input.coreSessions) {
    const core = input.coreSessions[sid];
    if (core && core.project && core.project !== input.projectId) {
      return {
        ok: false,
        state: 'foreign',
        reason: `La conversación activa pertenece a otro proyecto; selecciona una conversación de «${projectLabel}» antes de enviar el brief.`,
      };
    }
  }

  const inWorld = input.worldSessions.find((s) => s.id === sid);
  if (!inWorld) {
    return {
      ok: false,
      state: 'foreign',
      reason: `La conversación activa no pertenece a «${projectLabel}» o no está disponible; el borrador se conserva.`,
    };
  }
  if (inWorld.projectId !== input.projectId) {
    return {
      ok: false,
      state: 'foreign',
      reason: `La conversación activa pertenece a otro proyecto; selecciona una conversación de «${projectLabel}» antes de enviar el brief.`,
    };
  }

  return { ok: true, state: 'ok', sessionId: sid };
}

/** Construye la referencia del brief visual conservando proyecto, viewport, artifact y región. */
export function formatStudioBrief(input: {
  projectId: string;
  projectName?: string;
  artifactName: string;
  vp: StudioViewport;
  region: StudioRegion | null;
  text: string;
}): string {
  const proj = (input.projectName?.trim() || input.projectId).trim();
  const head = proj ? `Studio ${proj} · ${input.vp} · ${input.artifactName}` : `Studio ${input.vp} · ${input.artifactName}`;
  return input.region
    ? `[${head} · región ${input.region.x},${input.region.y} ${input.region.w}×${input.region.h}]: ${input.text}`
    : `[${head}]: ${input.text}`;
}

/** Resumen de cada pantalla en la lista de Studio: en modo real nunca cuenta «versiones» inexistentes. */
export function formatStudioArtifactMeta(
  kind: string,
  versions: readonly StudioVersionEntry[],
  real: boolean,
): string {
  if (!real) return `${kind} · ${versions.length} versiones`;
  const last = versions[versions.length - 1];
  const label = typeof last === 'string' ? last : last?.label;
  return label ? `${kind} · ${label}` : `${kind} · sin revisión`;
}

/**
 * Proyecta la lista de versiones de Studio (más reciente primero) sin inferir aprobación por posición.
 * En modo real sólo marca `approved` cuando existe respaldo explícito por revisión; en caso contrario
 * muestra texto semántico independiente del color (`sin aprobación`, `hay una captura aprobada; no consta su revisión`
 * sólo si consta un ID de captura aprobada, o `aprobación desconocida` cuando falta el metadato).
 */
export function describeStudioVersions(
  versions: readonly StudioVersionEntry[],
  opts: { real: boolean; screenApproved?: number | null },
): StudioVersionItem[] {
  const reversed = [...versions].reverse();
  return reversed.map((entry, idx) => {
    const current = idx === 0;
    const label = typeof entry === 'string' ? entry : entry.label;
    const explicit = typeof entry === 'string' ? undefined : entry.approved;

    if (!opts.real) {
      return {
        label,
        current,
        approval: current ? 'approved' : 'unknown',
        dotClass: current ? 'dot approved' : 'dot verified',
        text: current ? `${label} · actual` : label,
      };
    }

    if (explicit === true) {
      return {
        label,
        current,
        approval: 'approved',
        dotClass: 'dot approved',
        text: current ? `${label} · actual · aprobada` : `${label} · aprobada`,
      };
    }

    if (explicit === false || opts.screenApproved === null) {
      return {
        label,
        current,
        approval: 'unapproved',
        dotClass: 'dot',
        text: current ? `${label} · actual · sin aprobación` : `${label} · sin aprobación`,
      };
    }

    if (typeof opts.screenApproved === 'number') {
      return {
        label,
        current,
        approval: 'unknown',
        dotClass: 'dot',
        text: current
          ? `${label} · actual · hay una captura aprobada; no consta su revisión`
          : `${label} · hay una captura aprobada; no consta su revisión`,
      };
    }

    return {
      label,
      current,
      approval: 'unknown',
      dotClass: 'dot',
      text: current ? `${label} · actual · aprobación desconocida` : `${label} · aprobación desconocida`,
    };
  });
}
