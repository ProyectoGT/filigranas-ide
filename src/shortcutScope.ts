/**
 * Ámbito de los atajos de una conversación (F42).
 *
 * Los atajos de la conversación escuchan en window. Si el teclado está en un
 * diálogo de otra herramienta (por ejemplo, el formulario de Nueva tarea) o hay
 * un diálogo modal abierto, la tecla pertenece a ese diálogo: la conversación
 * de fondo no decide permisos ni cambia su modelo, esfuerzo o turno.
 */

type ElementLike = {
  closest(selector: string): ElementLike | null;
  contains(other: ElementLike | null): boolean;
};
type RootLike = { querySelectorAll(selector: string): ArrayLike<ElementLike> };

const DIALOG = '[role="dialog"], [aria-modal="true"]';
const MODAL = '[aria-modal="true"]';
const CELL = '.ws-cell';
const EDITABLE = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]';
const EDITOR = '.monaco-editor, .xterm';

const isElement = (value: unknown): value is ElementLike =>
  !!value && typeof (value as ElementLike).closest === 'function' && typeof (value as ElementLike).contains === 'function';

/** Un diálogo pertenece a la conversación si la contiene o comparte su celda del workspace. */
function ownsDialog(dialog: ElementLike, owner: ElementLike) {
  if (dialog.contains(owner)) return true;
  const cell = owner.closest(CELL);
  return !!cell && cell.contains(dialog);
}

/** true si el atajo debe ignorarse porque el contexto de teclado es un diálogo ajeno. */
export function foreignDialogOwnsKeys(target: unknown, owner: unknown, root: RootLike | null = typeof document === 'undefined' ? null : document): boolean {
  if (!isElement(owner)) return true;
  const dialog = isElement(target) ? target.closest(DIALOG) : null;
  if (dialog && !ownsDialog(dialog, owner)) return true;
  // Un campo editable de otra celda del workspace (p. ej. un comentario de PR en la
  // herramienta) también es dueño de sus teclas.
  const cell = owner.closest(CELL);
  const editable = isElement(target) ? target.closest(EDITOR) ?? target.closest(EDITABLE) : null;
  if (editable && !owner.contains(editable) && !cell?.contains(editable)) return true;
  const modals = root ? Array.from(root.querySelectorAll(MODAL)) : [];
  return modals.some((modal) => {
    // Los dobles de DOM de las pruebas no implementan geometría; en navegador un
    // modal oculto/inert no puede apropiarse del teclado del escritorio.
    if (typeof HTMLElement !== 'undefined' && modal instanceof HTMLElement &&
      (modal.closest('[hidden], [inert], [aria-hidden="true"]') || !modal.getClientRects().length || getComputedStyle(modal).visibility === 'hidden')) return false;
    return !modal.contains(owner);
  });
}
