// Editor real de Archivos: Monaco (carga diferida) con un modelo por archivo, diff contra
// HEAD y borradores que sobreviven a cerrar o recargar (src/drafts.ts). Mientras Monaco
// carga, o si no puede cargar, un textarea mantiene la edición sin perder nada.
import { dropDrafts, keepDrafts, localDraftStore, markClean, markDirty, pendingFiles, recovery, storedDraft } from '../../drafts';
import { monacoThemeFor, setMonacoThemeName } from '../../monacoThemeState';

type M = typeof import('../../monaco');
let mod: M | null = null;
const load = () => import('../../monacoLoader').then(l => l.loadMonaco()).then(m => (mod = m));

const store = localDraftStore();
/** Base de edición de cada archivo abierto: el disco sobre el que se editó. Es la precondición al guardar y no cambia mientras haya cambios sin guardar. */
const disk = new Map<string, string>();
/** Último contenido de disco observado al abrir; difiere de la base si el archivo cambió fuera con el buffer sucio. */
const observed = new Map<string, string>();
/** Contenido vivo de cada archivo editado (el modelo de Monaco o el textarea). */
const live = new Map<string, string>();
/** Número de escrituras en vuelo por ruta. Mientras sea > 0, no se da por limpio el buffer contra la base antigua. */
const saving = new Map<string, number>();

let persistTimer: ReturnType<typeof setTimeout> | undefined;
/** Conserva en local los borradores sin guardar (recuperación tras cerrar o recargar). */
export function persistDrafts() { keepDrafts(store, pendingFiles()); }
const schedulePersist = () => { clearTimeout(persistTimer); persistTimer = setTimeout(persistDrafts, 600); };
addEventListener('beforeunload', persistDrafts);
addEventListener('pagehide', persistDrafts);

/** Un tema de Monaco por cada tema real: Claro, Noche y Negro intenso. */
export function setEditorTheme(t: 'claro' | 'noche') {
  setMonacoThemeName(monacoThemeFor(t));
  mod?.applyMonacoTheme();
}

export type Opened = { content: string; recovered: null | { conflict: boolean } };

/** Prepara el contenido a mostrar al abrir: el borrador conservado, si lo hay. */
export function open(path: string, diskNow: string): Opened {
  observed.set(path, diskNow);
  const liveNow = live.get(path);
  if (liveNow !== undefined && (saving.has(path) || liveNow !== disk.get(path))) {
    // Buffer sucio o escritura en vuelo: la base no se mueve. Si el disco cambió fuera, se avisa como conflicto.
    if (!saving.has(path) && liveNow === diskNow) { disk.set(path, diskNow); markModelSaved(path, diskNow); track(path); return { content: liveNow, recovered: null }; }
    return { content: liveNow, recovered: diskNow !== disk.get(path) ? { conflict: true } : null };
  }
  const r = recovery(storedDraft(store, path), diskNow);
  if (!r) { disk.set(path, diskNow); live.set(path, diskNow); markClean(path); return { content: diskNow, recovered: null }; }
  disk.set(path, r.base);
  live.set(path, r.content);
  const entry = models.get(path);
  if (entry) entry.cleanValue = null;
  track(path);
  return { content: r.content, recovered: { conflict: r.conflict } };
}

function track(path: string) {
  if (!saving.has(path) && (live.get(path) ?? '') === (disk.get(path) ?? '')) { markClean(path); dropDrafts(store, [path]); return; }
  markDirty({
    path,
    session: null,
    content: () => live.get(path) ?? '',
    disk: () => disk.get(path) ?? '',
    saved: c => {
      const prev = disk.get(path);
      disk.set(path, c);
      if (observed.get(path) === prev) observed.set(path, c);
      markModelSaved(path, c);
      if (dirty(path)) track(path);
    },
  });
  schedulePersist();
}

export const content = (path: string) => live.get(path) ?? disk.get(path) ?? '';
export const dirty = (path: string) => saving.has(path) || content(path) !== (disk.get(path) ?? '');
export const baseOf = (path: string) => disk.get(path) ?? '';

export function edited(path: string, text: string) { live.set(path, text); track(path); }

const managed = (path: string) => live.has(path) || disk.has(path);

/** Marca una escritura en vuelo para `path`. La función devuelta la cierra pasando el texto
 * escrito si tuvo éxito, o `null` si falló. Si el editor no gestiona `path`, no altera
 * pendientes ni borradores ajenos (decide `saveAll`). */
export function beginSave(path: string): (wrote?: string | null) => void {
  if (!managed(path)) return () => {};
  const base = disk.get(path);
  const obs = observed.get(path);
  saving.set(path, (saving.get(path) ?? 0) + 1);
  let done = false;
  return (wrote = null) => {
    if (done) return;
    done = true;
    const left = (saving.get(path) ?? 1) - 1;
    if (left > 0) saving.set(path, left);
    else saving.delete(path);
    if (!managed(path)) return;
    if (wrote !== null && disk.get(path) === base && wrote !== (live.get(path) ?? '')) {
      // La escritura terminó en disco sin pasar por `saved` (p. ej. tras cambiar de archivo) y nadie
      // movió la base entretanto: actualiza la base si el editor difiere, conservando lo tecleado o deshecho.
      // `observed` solo se mueve si no hubo una lectura posterior del disco (p. ej. cambio externo).
      disk.set(path, wrote);
      if (observed.get(path) === obs) observed.set(path, wrote);
      markModelSaved(path, wrote);
    }
    if (left <= 0) {
      if (wrote !== null || (live.get(path) ?? '') === (disk.get(path) ?? '')) track(path);
      for (const w of [...watchers]) w(path);
    }
  };
}

/** Tras guardar en disco: la base pasa a ser lo guardado. El borrador solo se retira si el
 * buffer no siguió editándose mientras el guardado estaba en vuelo; lo tecleado o deshecho
 * durante la espera queda sucio y pendiente sobre la base nueva, como hace `saveAll` al cerrar. */
export function saved(path: string, text: string) {
  disk.set(path, text); observed.set(path, text);
  markModelSaved(path, text);
  const liveNow = live.get(path);
  if (!saving.has(path) && (liveNow === undefined || liveNow === text)) { markClean(path); dropDrafts(store, [path]); return; }
  track(path);
}

/** Descarta el borrador y vuelve al contenido del disco. */
export function discard(path: string) {
  const d = observed.get(path) ?? disk.get(path) ?? '';
  disk.set(path, d); live.set(path, d); markClean(path); dropDrafts(store, [path]);
  const entry = models.get(path);
  if (entry && !entry.model.isDisposed()) syncModel(entry, d, true);
}

type ModelEntry = {
  model: import('monaco-editor').editor.ITextModel;
  /** Último texto lógico sincronizado con el modelo (el cargado o el resultante de una edición). */
  synced: string;
  /** Valor de Monaco (con BOM) para el estado limpio de disco; `null` si el modelo partió sucio. */
  cleanValue: string | null;
};

const models = new Map<string, ModelEntry>();
let syncing = false;
const modelValue = (x: import('monaco-editor').editor.ITextModel) => x.getValue(undefined, true);

function syncModel(entry: ModelEntry, text: string, clean: boolean) {
  syncing = true;
  try { entry.model.setValue(text); } finally { syncing = false; }
  entry.synced = text;
  entry.cleanValue = clean ? modelValue(entry.model) : null;
}

function markModelSaved(path: string, text: string) {
  const entry = models.get(path);
  if (!entry || entry.model.isDisposed()) return;
  const liveNow = live.get(path);
  const clean = liveNow === undefined || liveNow === text;
  entry.cleanValue = clean ? modelValue(entry.model) : null;
  if (clean) entry.synced = text;
}
/** Avisos de cambio de los montajes vivos. Los modelos sobreviven a los montajes (conservan deshacer),
 * así que su listener no puede quedar atado al `onChange` del montaje que los creó. */
const watchers = new Set<(path: string) => void>();
const font = () => getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'ui-monospace, Menlo, monospace';

/** Líneas elegidas, contando desde 1. */
export type Seleccion = { path: string; desde: number; hasta: number; texto: string };
export type Handle = { onSelect(fn: (s: Seleccion | null) => void): void; clearSelection(): void; dispose(): void; show(path: string): void; diff(path: string, head: string | null): void; onChange(fn: (path: string) => void): void; onSave(fn: () => void): void; /** `true` si Monaco no pudo cargar y sigue el textarea; `false` cuando un reintento lo monta. */ onFallback(fn: (on: boolean) => void): void };

/** Texto del textarea (siempre LF) con los saltos del archivo. Si están mezclados gana el mayoritario, como en Monaco, que cuenta los CR sueltos como CRLF. */
function withFileEol(path: string, text: string) {
  const eols = baseOf(path).match(/\r\n|\r|\n/g) ?? [];
  return eols.filter(x => x !== '\n').length > eols.length / 2 ? text.replace(/\n/g, '\r\n') : text;
}

/** Monta el editor en `el`. Empieza con textarea; Monaco se carga con el primer archivo o diff y lo sustituye. */
export function mount(el: HTMLElement): Handle {
  let cur = '';
  let changeFn: (p: string) => void = () => {};
  let saveFn: () => void = () => {};
  let fallbackFn: (on: boolean) => void = () => {};
  let selectFn: (s: Seleccion | null) => void = () => {};
  let diffHead: string | null = null;
  // Se envían líneas enteras: media línea suelta no se entiende fuera del archivo.
  const elegir = (text: string, desde: number, hasta: number) => selectFn({ path: cur, desde, hasta, texto: text.split(/\r\n|\r|\n/).slice(desde - 1, hasta).join('\n') });
  const ta = document.createElement('textarea');
  ta.className = 'code'; ta.spellcheck = false; ta.setAttribute('aria-label', 'Editor de código');
  ta.addEventListener('input', () => { if (cur) { edited(cur, withFileEol(cur, ta.value)); changeFn(cur); } });
  ta.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveFn(); } });
  const elegirTa = () => {
    const from = ta.selectionStart, to = ta.selectionEnd;
    if (!cur || from === to) { selectFn(null); return; }
    const linea = (at: number) => ta.value.slice(0, at).split('\n').length;
    elegir(ta.value, linea(from), linea(ta.value[to - 1] === '\n' ? to - 1 : to));
  };
  for (const e of ['select', 'keyup', 'mouseup']) ta.addEventListener(e, elegirTa);
  el.appendChild(ta);
  let editor: import('monaco-editor').editor.IStandaloneCodeEditor | null = null;
  let diffEd: import('monaco-editor').editor.IStandaloneDiffEditor | null = null;
  let host: HTMLDivElement | null = null;
  let gone = false;
  const watcher = (p: string) => changeFn(p);
  watchers.add(watcher);

  const model = (m: M, path: string) => {
    const text = content(path);
    let entry = models.get(path);
    if (!entry || entry.model.isDisposed()) {
      const x = m.monaco.editor.createModel(text, m.languageFor(path));
      const current: ModelEntry = { model: x, synced: text, cleanValue: dirty(path) ? null : modelValue(x) };
      x.onDidChangeContent(() => {
        if (syncing) return;
        const value = modelValue(x);
        const next = current.cleanValue !== null && value === current.cleanValue ? baseOf(path) : value;
        current.synced = next;
        edited(path, next);
        for (const w of [...watchers]) w(path);
      });
      models.set(path, current);
      entry = current;
    } else if (entry.synced !== text) {
      syncModel(entry, text, !dirty(path));
    }
    return entry.model;
  };
  const render = () => {
    if (gone || !mod || !host || !cur) return;
    const m = mod;
    if (diffHead !== null) {
      editor?.dispose(); editor = null;
      if (!diffEd) diffEd = m.monaco.editor.createDiffEditor(host, { ...m.baseOptions(), fontFamily: font(), renderSideBySide: host.clientWidth > 760, originalEditable: false });
      const orig = m.monaco.editor.createModel(diffHead, m.languageFor(cur));
      const prev = diffEd.getModel();
      diffEd.setModel({ original: orig, modified: model(m, cur) });
      prev?.original.dispose();
      return;
    }
    if (diffEd) { const prev = diffEd.getModel(); diffEd.dispose(); diffEd = null; prev?.original.dispose(); }
    if (!editor) {
      editor = m.monaco.editor.create(host, { ...m.baseOptions(), fontFamily: font(), model: null });
      editor.addCommand(m.monaco.KeyMod.CtrlCmd | m.monaco.KeyCode.KeyS, () => saveFn());
      editor.onDidChangeCursorSelection(({ selection: s }) => {
        const m2 = editor?.getModel();
        if (!m2 || s.isEmpty()) { selectFn(null); return; }
        elegir(m2.getValue(), s.startLineNumber, s.endColumn === 1 && s.endLineNumber > s.startLineNumber ? s.endLineNumber - 1 : s.endLineNumber);
      });
    }
    editor.setModel(model(m, cur));
  };
  let requested = false;
  const paint = () => {
    if (host) { render(); return; }
    ta.value = content(cur);
    if (requested) return;
    requested = true;
    load().then(() => {
      if (gone) return;
      fallbackFn(false);
      // Quien ya escribía en el textarea sigue escribiendo en Monaco, en el mismo punto.
      const typing = document.activeElement === ta;
      const at = (offset: number) => { const lines = ta.value.slice(0, offset).split('\n'); return { lineNumber: lines.length, column: lines.at(-1)!.length + 1 }; };
      const from = at(ta.selectionStart), to = at(ta.selectionEnd);
      host = document.createElement('div'); host.className = 'monaco-host';
      ta.replaceWith(host);
      render();
      if (!typing) return;
      const target = editor ?? diffEd?.getModifiedEditor();
      target?.setSelection({ startLineNumber: from.lineNumber, startColumn: from.column, endLineNumber: to.lineNumber, endColumn: to.column });
      target?.revealPosition(to);
      target?.focus();
    }, () => {
      // Sin Monaco el textarea sigue editando con borradores; el próximo archivo o diff lo reintenta.
      requested = false;
      if (!gone) fallbackFn(true);
    }).catch(() => { /* Monaco cargó, pero no pudo montarse */ });
  };

  return {
    dispose() {
      if (gone) return;
      gone = true; watchers.delete(watcher);
      editor?.dispose(); editor = null;
      if (diffEd) { const p = diffEd.getModel(); diffEd.dispose(); diffEd = null; p?.original.dispose(); }
      persistDrafts();
    },
    show(path) { if (gone) return; if (path !== cur || diffHead !== null) selectFn(null); cur = path; diffHead = null; paint(); },
    diff(path, head) { if (gone) return; selectFn(null); cur = path; diffHead = head; paint(); },
    onChange(fn) { changeFn = fn; },
    onSave(fn) { saveFn = fn; },
    onSelect(fn) { selectFn = fn; },
    clearSelection() {
      const at = editor?.getPosition();
      if (editor && at) editor.setPosition(at); else ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd);
      selectFn(null);
    },
    onFallback(fn) { fallbackFn = fn; },
  };
}
