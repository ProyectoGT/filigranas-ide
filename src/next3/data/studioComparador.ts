import type { StudioArtifact, StudioArtifactPreview } from '../../ipc';

export function groupVersions(items: StudioArtifact[], project: string) {
  const groups = new Map<string, StudioArtifact[]>();
  for (const artifact of items) {
    if (artifact.project && artifact.project !== project) continue;
    const versions = groups.get(artifact.logicalKey) ?? [];
    versions.push(artifact);
    groups.set(artifact.logicalKey, versions);
  }
  return [...groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([logicalKey, versions]) => {
    versions.sort((a, b) => a.version - b.version || a.createdAt - b.createdAt || a.id - b.id);
    return { logicalKey, versions, base: versions.at(-2) ?? versions[0], objetivo: versions.at(-1)! };
  });
}

export function reviewLabel(state: string) {
  const labels: Record<string, string> = { draft: 'Borrador', approved: 'Aprobada', changes_requested: 'Cambios solicitados', discarded: 'Descartada' };
  return Object.hasOwn(labels, state) ? labels[state] : `Estado desconocido: ${state}`;
}

export function projectEvidence(value: StudioArtifactPreview) {
  const { artifact: a, preview: p } = value;
  return { sha256: /^[a-f0-9]{64}$/i.test(a.sha256) ? a.sha256.slice(0, 12) : 'Huella inválida',
    workId: a.workId, sessionId: a.sessionId, runId: a.runId, originKind: a.originKind, originRef: a.originRef,
    verifiedSha256: value.verifiedSha256, implicitExecutionBlocked: p.implicitExecutionBlocked, blockedThreats: [...p.blockedThreats] };
}

export function canApprove(value: StudioArtifactPreview | undefined) {
  return value?.verifiedSha256 === true;
}

export function validateRegion(input: string): { value: string | null; error?: string } {
  if (!input.trim()) return { value: null };
  if (new TextEncoder().encode(input).length > 4096) return { value: null, error: 'La región supera 4096 bytes UTF-8.' };
  try {
    const value: unknown = JSON.parse(input);
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
      return { value: null, error: 'La región debe ser un objeto JSON plano.' };
    }
    return { value: input };
  } catch { return { value: null, error: 'La región contiene JSON inválido.' }; }
}

/** Pares por posición: coste lineal y memoria acotada al contenido, sin interpretar marcado. */
export function compareText(a: string, b: string) {
  const before = a.split(/\r\n|\n|\r/), after = b.split(/\r\n|\n|\r/);
  const rows: { base: string | null; objetivo: string | null; kind: '=' | '+' | '-' }[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    if (before[i] === after[i]) rows.push({ base: before[i], objetivo: after[i], kind: '=' });
    else {
      if (i < before.length) rows.push({ base: before[i], objetivo: null, kind: '-' });
      if (i < after.length) rows.push({ base: null, objetivo: after[i], kind: '+' });
    }
  }
  return { rows, unified: rows.map(r => `${r.kind}${r.base ?? r.objetivo ?? ''}`).join('\n'),
    added: rows.filter(r => r.kind === '+').length, removed: rows.filter(r => r.kind === '-').length };
}

export function imageDataUrl(mime: string, base64: string | null, bytes: number): string | null {
  const signatures: Record<string, string> = { 'image/png': 'iVBORw0KGgo', 'image/jpeg': '/9j/', 'image/webp': 'UklGR', 'image/gif': 'R0lGOD' };
  if (!Object.hasOwn(signatures, mime) || !base64 || !Number.isInteger(bytes) || bytes <= 0 || bytes > 10 * 1024 * 1024 || base64.length > Math.ceil(10 * 1024 * 1024 / 3) * 4) return null;
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || !base64.startsWith(signatures[mime])) return null;
  const decodedSize = base64.length / 4 * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
  if (decodedSize !== bytes) return null;
  const header = atob(base64.slice(0, 24));
  if (mime === 'image/png' && !header.startsWith('\x89PNG\r\n\x1a\n')) return null;
  if (mime === 'image/gif' && !/^GIF8[79]a/.test(header)) return null;
  // RIFF alone is not sufficient: WEBP must follow its four-byte size field.
  if (mime === 'image/webp' && (header.slice(0, 4) !== 'RIFF' || header.slice(8, 12) !== 'WEBP')) return null;
  return `data:${mime};base64,${base64}`;
}
