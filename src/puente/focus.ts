// Fase 3 · Focus (§19): transformación espacial del Workspace para sesiones largas.
// Conserva borrador, caret, scroll, composición, bandeja y cajones al entrar y salir.
// Retiene avisos no esenciales y los resume al salir; errores, bloqueos y permisos siempre interrumpen.
import {
  C6,
  formatKeySpec,
  isFastMotion,
  matchKeySpec,
  persistFocusKey,
} from './estado6';
import { saveWorkspaceLayout } from './tira';
import { pintarPronto } from './ciclo';

const URGENT_TOAST_RE = /no se|falla|falló|error|agotad|detenid|permiso|bloquead|escribe|usa al menos|atajo|rechaz|inválid/i;

/** Decide si un aviso debe retenerse durante Focus o interrumpir inmediatamente. */
export function shouldHoldToastInFocus(
  inFocus: boolean,
  dest: string,
  text: string,
  opts?: Record<string, unknown> | (() => void),
): boolean {
  if (!inFocus || dest !== 'workbench') return false;
  if (typeof opts === 'function') return false;
  if (opts && (opts.undo || opts.urgent)) return false;
  return !URGENT_TOAST_RE.test(text);
}

function findComposerInput(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>('.composer textarea, #draft');
}

function findThreadScroll(): HTMLElement | null {
  return document.querySelector<HTMLElement>('#thread, .thread');
}

function captureEditorSnapshot() {
  const input = findComposerInput();
  const thread = findThreadScroll();
  const active = document.activeElement === input;
  return {
    scrollTop: thread?.scrollTop ?? 0,
    draftFocus: active,
    selStart: input ? input.selectionStart : null,
    selEnd: input ? input.selectionEnd : null,
  };
}

function restoreEditorSnapshot(snap: {
  scrollTop: number;
  draftFocus: boolean;
  selStart: number | null;
  selEnd: number | null;
}) {
  requestAnimationFrame(() => {
    const thread = findThreadScroll();
    if (thread && snap.scrollTop > 0) thread.scrollTop = snap.scrollTop;
    const input = findComposerInput();
    if (input && snap.draftFocus && !S.sheet && !S.menu && !S.palette) {
      input.focus({ preventScroll: true });
      if (snap.selStart != null && snap.selEnd != null) {
        try {
          input.setSelectionRange(snap.selStart, snap.selEnd);
        } catch {
          // ignore range errors
        }
      }
    }
  });
}

function focusViewTransition(fn: () => void, dir: 'in' | 'out'): void {
  const startVT = (document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;
  if (isFastMotion() || !startVT) {
    fn();
    return;
  }
  const r = document.documentElement;
  r.classList.add('e3-fvt', `e3-f${dir}`);
  const t = startVT.call(document, fn);
  t.finished.catch(() => {}).finally(() => r.classList.remove('e3-fvt', 'e3-fin', 'e3-fout'));
}

let rawToast: typeof window.toast | null = null;

export function focusOn(): void {
  if (C6.focus) return;
  if (S.dest !== 'workbench') window.go('workbench');
  saveWorkspaceLayout();
  const ed = captureEditorSnapshot();
  const tr = typeof window.trayOf === 'function' ? window.trayOf(S.project) : null;
  C6.focusSnap = {
    explorerOpenNarrow: !!S.explorerOpenNarrow,
    tray: tr ? !tr.hidden : false,
    drawer: C6.drawer,
    attnOpen: !!S.attnOpen,
    ...ed,
  };

  const run = () => {
    C6.focus = true;
    C6.drawer = null;
    S.attnOpen = false;
    S.explorerOpenNarrow = false;
    if (tr?.tabs?.length) tr.hidden = true;
    render();
    restoreEditorSnapshot(ed);
  };

  try { cue('herramienta'); } catch { /* ignore */ }
  focusViewTransition(run, 'in');
}

export function focusOff(): void {
  if (!C6.focus) return;
  const snap = C6.focusSnap;
  const ed = captureEditorSnapshot();
  const tr = typeof window.trayOf === 'function' ? window.trayOf(S.project) : null;

  const run = () => {
    C6.focus = false;
    S.explorerOpenNarrow = !!snap?.explorerOpenNarrow;
    if (tr?.tabs?.length && snap) tr.hidden = !snap.tray;
    if (snap?.drawer) C6.drawer = snap.drawer;
    C6.focusSnap = null;
    render();
    restoreEditorSnapshot({
      scrollTop: ed.scrollTop || snap?.scrollTop || 0,
      draftFocus: ed.draftFocus || !!snap?.draftFocus,
      selStart: ed.selStart ?? snap?.selStart ?? null,
      selEnd: ed.selEnd ?? snap?.selEnd ?? null,
    });
  };

  focusViewTransition(run, 'out');
  const n = C6.held.length;
  if (n > 0) {
    const last = C6.held[n - 1];
    C6.held = [];
    const emit = rawToast ?? window.toast;
    setTimeout(() => {
      emit(`Mientras estabas en Focus · ${n} ${n === 1 ? 'aviso' : 'avisos'} · el último: ${last}`);
    }, 360);
  }
}

export function toggleFocus(): void {
  if (C6.focus) focusOff();
  else focusOn();
}

function isEditableFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.tagName === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return !!el.closest('.monaco-editor, .xterm');
}

export function montarFocus(): void {
  window.toggleFocus = toggleFocus;
  ACT.e3focus = () => toggleFocus();
  ACT.evofocus = () => toggleFocus();
  ACT.e3capkey = () => {
    C6.capKey = true;
    render();
  };

  // Retener avisos no urgentes durante Focus y resumirlos al salir.
  rawToast = window.toast;
  window.toast = function toast6(text: string, opts?: Record<string, unknown>) {
    if (shouldHoldToastInFocus(C6.focus, S.dest, text, opts)) {
      C6.held.push(text);
      const badge = document.querySelector<HTMLElement>('#e3-console .ct-held');
      if (badge) {
        badge.textContent = `${C6.held.length} AVISO${C6.held.length > 1 ? 'S' : ''} EN ESPERA`;
      } else {
        pintarPronto();
      }
      return;
    }
    return rawToast!(text, opts);
  };

  // Layout: en Focus, el explorador se pliega automáticamente.
  const prevLayout = window.layout;
  window.layout = function layoutFocus6() {
    const L = prevLayout();
    if (C6.focus && S.dest === 'workbench' && L.hasExp && !S.explorerOpenNarrow) {
      L.expVisible = false;
      L.folded = true;
      L.overlay = false;
    }
    return L;
  };

  // Atajo configurable (⌘⇧J por defecto) + captura de nuevo atajo + Esc sale de Focus salvo si estás escribiendo.
  addEventListener('keydown', (e) => {
    if (C6.capKey) {
      if (['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        C6.capKey = false;
        render();
        return;
      }
      if (!(e.metaKey || e.ctrlKey || e.altKey)) {
        (rawToast ?? window.toast)('Usa al menos ⌘, ⌃ o ⌥ para no chocar con la escritura');
        return;
      }
      persistFocusKey({
        meta: e.metaKey,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
        key: e.key.toLowerCase(),
      });
      C6.capKey = false;
      (rawToast ?? window.toast)(`Atajo de Focus · ${formatKeySpec(C6.focusKey)}`);
      render();
      return;
    }

    // H1 / HALL-117: respetar IME, Monaco y terminales xterm/PTY.
    const tgt = e.target as HTMLElement | null;
    if (e.isComposing || tgt?.closest?.('.monaco-editor, .xterm')) {
      return;
    }

    if (matchKeySpec(e, C6.focusKey)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleFocus();
      return;
    }

    if (
      e.key === 'Escape'
      && C6.focus
      && S.dest === 'workbench'
      && !S.sheet
      && !S.menu
      && !S.palette
      && !S.attnOpen
      && !C6.drawer
      && !C6.zoom
      && !S.explorerOpenNarrow
      && !isEditableFocused()
    ) {
      e.preventDefault();
      focusOff();
    }
  }, true);
}
