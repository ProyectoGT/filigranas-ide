/**
 * H2 / WCAG 2.2 AA (`HALL-123`, `HALL-107`): trampa de foco accesible para diálogos,
 * Paleta y Sheets + anunciador `aria-live="polite"`.
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') &&
      !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
      !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
  );
}

const traps: HTMLElement[] = [];

/**
 * Instala una trampa de foco teclado (`Tab` / `Shift+Tab` / `Escape`) sobre un contenedor modal
 * y devuelve una función de limpieza que restaura el foco al elemento previo.
 */
export function installFocusTrap(container: HTMLElement, onEscape?: () => void): () => void {
  const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const previousTabIndex = container.getAttribute('tabindex');
  traps.push(container);
  const focusContainer = () => { if (!container.hasAttribute('tabindex')) container.tabIndex = -1; container.focus(); };
  const focusables = getFocusableElements(container);
  if (focusables.length > 0) {
    focusables[0].focus();
  } else focusContainer();

  const onKeyDown = (e: KeyboardEvent) => {
    if (traps[traps.length - 1] !== container || e.isComposing) return;
    if (e.key === 'Escape') {
      if (onEscape) {
        e.preventDefault();
        e.stopPropagation();
        onEscape();
      }
      return;
    }
    if (e.key !== 'Tab') return;
    const list = getFocusableElements(container);
    if (list.length === 0) { e.preventDefault(); focusContainer(); return; }
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener('keydown', onKeyDown, true);
    const wasTop = traps[traps.length - 1] === container;
    traps.splice(traps.lastIndexOf(container), 1);
    if (previousTabIndex === null) container.removeAttribute('tabindex');
    else container.setAttribute('tabindex', previousTabIndex);
    if (wasTop && previouslyFocused && document.contains(previouslyFocused) &&
      !previouslyFocused.closest('[hidden], [inert], [aria-hidden="true"]')) {
      previouslyFocused.focus();
    }
  };
}
