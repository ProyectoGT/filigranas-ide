// Lógica pura del panel de notificaciones (Atención): posicionamiento anclado,
// agrupación, firma estable para evitar repintados destructivos y navegación.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PosicionPanel {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  anchorX: number;
  placement: 'below' | 'above';
  bottomAnchor: number;
}

export interface OpcionesPosicion {
  preferredWidth?: number;
  margin?: number;
  gap?: number;
  minHeight?: number;
  maxPreferredHeight?: number;
}

export interface AvisoAtencion {
  proj?: string;
  project?: string;
  icon?: string;
  t?: string;
  s?: string;
  act?: string;
  id?: string;
  at?: number | null;
  perm?: unknown;
  reanudable?: boolean;
}

export type DestinoNavegacion =
  | { kind: 'session'; sessionId: string }
  | { kind: 'task'; taskId: string; projectId: string | null }
  | { kind: 'project'; projectId: string }
  | { kind: 'stage'; stageId: string; projectId: string | null }
  | { kind: 'none' };

/**
 * Calcula las coordenadas del panel anclado a la campana, acotado al contenedor
 * visible (`bounds`) para que nunca quede descolgado ni provoque scroll horizontal.
 */
function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

export function calcularPosicionPanel(
  bell: Rect,
  bounds: Bounds,
  opts: OpcionesPosicion = {},
): PosicionPanel {
  const preferredWidth = opts.preferredWidth ?? 388;
  const margin = opts.margin ?? 8;
  const gap = opts.gap ?? 7;
  const minHeight = opts.minHeight ?? 140;
  const maxPreferredHeight = opts.maxPreferredHeight ?? 460;

  const bLeft = finiteOr(bounds.left, 0);
  const bTop = finiteOr(bounds.top, 0);
  const bRight = finiteOr(bounds.right, bLeft + 200);
  const bBottom = finiteOr(bounds.bottom, bTop + 200);

  const innerLeft = bLeft + margin;
  const innerRight = Math.max(innerLeft + 160, bRight - margin);
  const innerTop = bTop + margin;
  const innerBottom = Math.max(innerTop + 96, bBottom - margin);

  const bellLeft = finiteOr(bell.left, innerLeft);
  const bellWidth = Math.max(0, finiteOr(bell.width, 0));
  const bellRight = finiteOr(bell.right, bellLeft + bellWidth);
  const bellTop = finiteOr(bell.top, innerTop);
  const bellHeight = Math.max(0, finiteOr(bell.height, 0));
  const bellBottom = finiteOr(bell.bottom, bellTop + bellHeight);

  const availWidth = Math.max(160, innerRight - innerLeft);
  const width = Math.round(Math.min(preferredWidth, availWidth));
  const maxLeft = Math.max(innerLeft, innerRight - width);
  const left = Math.round(Math.max(innerLeft, Math.min(bellRight - width, maxLeft)));

  const bellCenterX = bellLeft + bellWidth / 2;
  const anchorPad = Math.min(14, Math.floor(width / 6));
  const anchorX = Math.round(Math.max(anchorPad, Math.min(width - anchorPad, bellCenterX - left)));

  const belowTop = bellBottom + gap;
  const availBelow = Math.floor(innerBottom - belowTop);
  const bottomAnchor = Math.round(bellTop - gap);
  const availAbove = Math.floor(bottomAnchor - innerTop);

  if (availBelow >= minHeight || availBelow >= availAbove) {
    const top = Math.round(Math.max(innerTop, belowTop));
    const maxHeight = Math.max(96, Math.min(maxPreferredHeight, Math.floor(innerBottom - top)));
    return { left, top, width, maxHeight, anchorX, placement: 'below', bottomAnchor };
  }

  const maxHeight = Math.max(96, Math.min(maxPreferredHeight, availAbove));
  const top = Math.round(Math.max(innerTop, bottomAnchor - maxHeight));
  return { left, top, width, maxHeight, anchorX, placement: 'above', bottomAnchor };
}

/** Intersección del contenedor de ventana con el viewport real. */
export function acotarVentana(
  winRect: Bounds | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
): Bounds {
  const vw = Math.max(200, finiteOr(viewportWidth, 200));
  const vh = Math.max(200, finiteOr(viewportHeight, 200));
  if (
    !winRect ||
    !Number.isFinite(winRect.left) ||
    !Number.isFinite(winRect.top) ||
    !Number.isFinite(winRect.right) ||
    !Number.isFinite(winRect.bottom) ||
    winRect.right <= winRect.left ||
    winRect.bottom <= winRect.top
  ) {
    return { left: 0, top: 0, right: vw, bottom: vh };
  }
  const left = Math.max(0, winRect.left);
  const top = Math.max(0, winRect.top);
  const right = Math.min(vw, winRect.right);
  const bottom = Math.min(vh, winRect.bottom);
  if (right <= left || bottom <= top) {
    return { left: 0, top: 0, right: vw, bottom: vh };
  }
  return { left, top, right, bottom };
}

export function claveAviso(x: AvisoAtencion): string {
  return JSON.stringify([x.project ?? '', x.proj ?? '', x.act ?? '', x.id ?? '', x.icon ?? '', x.t ?? '', x.s ?? '']);
}

export function agruparAvisos(items: AvisoAtencion[]): Array<{ proyecto: string; items: AvisoAtencion[] }> {
  const grupos: Array<{ projectId: string | null; proyecto: string; items: AvisoAtencion[] }> = [];
  const byProjectId = new Map<string, { projectId: string | null; proyecto: string; items: AvisoAtencion[] }>();
  const byName = new Map<string, { projectId: string | null; proyecto: string; items: AvisoAtencion[] }>();

  for (const item of items) {
    const projectId = item.project?.trim() || null;
    const rawName = item.proj?.trim() || '';
    const proyecto = rawName || projectId || 'General';

    let grupo = projectId ? byProjectId.get(projectId) : undefined;
    if (!grupo && projectId && rawName) {
      const unnamed = byName.get(rawName);
      if (unnamed && unnamed.projectId === null) {
        unnamed.projectId = projectId;
        byProjectId.set(projectId, unnamed);
        grupo = unnamed;
      }
    }
    if (!grupo && !projectId) {
      grupo = byName.get(proyecto);
    }
    if (!grupo) {
      grupo = { projectId, proyecto, items: [] };
      grupos.push(grupo);
      if (projectId) byProjectId.set(projectId, grupo);
      if (!byName.has(proyecto)) byName.set(proyecto, grupo);
    }
    grupo.items.push(item);
  }
  return grupos.map(({ proyecto, items: list }) => ({ proyecto, items: list }));
}

export function firmaAvisos(
  items: AvisoAtencion[],
  unread: Record<string, boolean> | undefined,
  leidos: ReadonlySet<string>,
): string {
  return items
    .map((x) => {
      const k = claveAviso(x);
      const u = x.act === 'session' && x.id && unread?.[x.id] ? '1' : '0';
      const l = leidos.has(k) ? '1' : '0';
      const at = typeof x.at === 'number' && Number.isFinite(x.at) ? x.at : '';
      return `${k}#${u}${l}#${at}`;
    })
    .join('\n');
}

export function destinoNavegacion(item: { act?: string; id?: string; project?: string }): DestinoNavegacion {
  const act = item.act ?? '';
  const id = item.id?.trim() ?? '';
  const projectId = item.project?.trim() || null;
  if (act === 'session' && id) return { kind: 'session', sessionId: id };
  if ((act === 'iniciotask' || act === 'task') && id) return { kind: 'task', taskId: id, projectId };
  if (act === 'openproj' && id) return { kind: 'project', projectId: id };
  if (act === 'stage' && id) return { kind: 'stage', stageId: id, projectId };
  return { kind: 'none' };
}

export function etiquetaContador(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return 'en calma';
  const count = Math.floor(n);
  return count === 1 ? '1 pendiente' : `${count} pendientes`;
}

export function etiquetaTipo(icon?: string): string {
  switch (icon) {
    case 'lock':
      return 'Permiso';
    case 'pause':
      return 'En pausa';
    case 'review':
      return 'Revisión';
    case 'warn':
      return 'CI';
    case 'pr':
      return 'PR';
    default:
      return 'Aviso';
  }
}
