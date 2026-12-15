/**
 * Cursor vectorial propio de Filigranas para Browser QA (QA-03):
 * guante ilustrado con puño marcado, halo dual para contraste en fondos claros
 * y oscuros, hotspot exacto en la punta del índice (12, 4) sobre 56x56 px,
 * overlay no intrusivo que respeta Calma y reduced-motion.
 */

export type QaCursorState = 'hidden' | 'idle' | 'moving' | 'clicking' | 'user_control';

export type QaCursorSpec = {
  sizePx: number;
  hotspotX: number;
  hotspotY: number;
  pointerEvents: 'none';
  animated: boolean;
  visible: boolean;
  svg: string;
};

export const QA_CURSOR_SIZE_PX = 56;
export const QA_CURSOR_HOTSPOT = { x: 12, y: 4 } as const;

export const QA_GLOVE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${QA_CURSOR_SIZE_PX}" height="${QA_CURSOR_SIZE_PX}" viewBox="0 0 56 56" fill="none" aria-hidden="true">
  <g stroke="#FCFBF7" stroke-width="6.5" stroke-linejoin="round" stroke-linecap="round" opacity="0.92">
    <path d="M12 4C14.1 4 15.8 5.7 15.8 7.8V19.2C17.1 17.5 19.3 16.9 21.3 17.6C22.7 18.1 23.7 19.3 24 20.7C25.3 19.4 27.4 19 29.2 19.7C30.6 20.2 31.6 21.4 31.9 22.8C33.3 21.9 35.1 21.8 36.6 22.6C38.4 23.5 39.4 25.4 39.4 27.4V32.4C39.4 35.4 37.8 37.9 35.4 39.2H14.4C11.3 37.6 8.5 34.8 6.4 31.4L4.2 27.8C3.1 26 3.7 23.6 5.5 22.6C7 21.7 8.9 22.1 10 23.4L8.2 20.2V7.8C8.2 5.7 9.9 4 12 4Z"/>
    <path d="M12.6 39.2H37.2L39.6 49.4C39.8 50.3 39.2 51.2 38.3 51.4C29.4 53.2 20.4 53.2 11.5 51.4C10.6 51.2 10 50.3 10.2 49.4L12.6 39.2Z"/>
  </g>
  <path d="M12 4C14.1 4 15.8 5.7 15.8 7.8V19.2C17.1 17.5 19.3 16.9 21.3 17.6C22.7 18.1 23.7 19.3 24 20.7C25.3 19.4 27.4 19 29.2 19.7C30.6 20.2 31.6 21.4 31.9 22.8C33.3 21.9 35.1 21.8 36.6 22.6C38.4 23.5 39.4 25.4 39.4 27.4V32.4C39.4 35.4 37.8 37.9 35.4 39.2H14.4C11.3 37.6 8.5 34.8 6.4 31.4L4.2 27.8C3.1 26 3.7 23.6 5.5 22.6C7 21.7 8.9 22.1 10 23.4L8.2 20.2V7.8C8.2 5.7 9.9 4 12 4Z" fill="#FCFBF7" stroke="#1F2328" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="M15.8 19.2V24M24 20.7V25M31.9 22.8V26.4" stroke="#1F2328" stroke-width="1.8" stroke-linecap="round"/>
  <path d="M16.8 27.5L18 35M23 27.2L23.5 35.2M29.2 28L28.8 35" stroke="#1F2328" stroke-width="1.7" stroke-linecap="round"/>
  <path d="M12.6 39.2H37.2L39.6 49.4C39.8 50.3 39.2 51.2 38.3 51.4C29.4 53.2 20.4 53.2 11.5 51.4C10.6 51.2 10 50.3 10.2 49.4L12.6 39.2Z" fill="#303734" stroke="#1F2328" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M14.2 42.6H35.6" stroke="#FCFBF7" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
  <circle cx="32.2" cy="46.4" r="2.3" fill="#D4AF6A" stroke="#1F2328" stroke-width="1.3"/>
</svg>`;

export function resolveQaCursorSpec(
  state: QaCursorState,
  opts: { calmMode?: boolean; reducedMotion?: boolean } = {},
): QaCursorSpec {
  const visible = state === 'idle' || state === 'moving' || state === 'clicking';
  const animated = visible && !opts.calmMode && !opts.reducedMotion && state !== 'idle';
  return {
    sizePx: QA_CURSOR_SIZE_PX,
    hotspotX: QA_CURSOR_HOTSPOT.x,
    hotspotY: QA_CURSOR_HOTSPOT.y,
    pointerEvents: 'none',
    animated,
    visible,
    svg: QA_GLOVE_SVG,
  };
}

/** Calcula la posición CSS (left, top) alineando el hotspot exactamente con (targetX, targetY). */
export function cursorPositionForTarget(targetX: number, targetY: number): { left: number; top: number } {
  // Una coordenada no finita (escala aún sin medir, división por cero) no debe llegar al CSS como NaN.
  const finite = (n: number) => (Number.isFinite(n) ? n : 0);
  return {
    left: finite(targetX) - QA_CURSOR_HOTSPOT.x,
    top: finite(targetY) - QA_CURSOR_HOTSPOT.y,
  };
}
