// Arnés de RF-17: monta los handlers REALES del guardado del editor y ejecuta su flujo.
//
// No hay réplicas: se montan los componentes reales (Simple.tsx `Archivos`/RealArchivos y
// WindowChrome.tsx `CloseGuard`) compilados con el mismo babel-preset-solid que usa la app
// (el .tsx se compila al vuelo; node borra los tipos restantes). El store (`appActions`),
// el contrato IPC (`api.readText`/`api.writeText` con sus nombres de comando y argumentos
// reales), el editor (`src/next3/ui/editor.ts`) y los borradores (`src/drafts.ts`) son los
// módulos reales. Lo único controlado es el `invoke` de Tauri, que implementa la semántica de
// `write_text` de src-tauri/src/files.rs (rechaza si el disco no es la base ni lo que se
// guarda) y permite sostener el roundtrip en vuelo para el guardado asíncrono. Monaco no
// carga: el editor real usa su propio reemplazo de textarea, que edita con los mismos
// borradores. Corre aparte con --conditions=browser.
import { registerHooks } from 'node:module';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');

// —— DOM mínimo: lo que el render cliente de Solid y los componentes usan de verdad. ——
const VACIOS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'track', 'wbr']);
const ENTIDADES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" };

class Nodo {
  constructor(nodeType, name = '') {
    this.nodeType = nodeType; this.nodeName = name; this.childNodes = []; this.parentNode = null;
    this._attrs = {}; this._listeners = {}; this.dataset = {};
    this.style = { setProperty: (k, v) => { (this._style ||= {})[k] = String(v); }, getPropertyValue: (k) => (this._style || {})[k] ?? '' };
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() { const h = this.parentNode?.childNodes ?? []; return h[h.indexOf(this) + 1] ?? null; }
  get previousSibling() { const h = this.parentNode?.childNodes ?? []; return h[h.indexOf(this) - 1] ?? null; }
  appendChild(n) { return this.insertBefore(n, null); }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const h = this.childNodes; const i = ref ? h.indexOf(ref) : h.length;
    h.splice(i < 0 ? h.length : i, 0, n); n.parentNode = this; return n;
  }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) { this.childNodes.splice(i, 1); n.parentNode = null; } return n; }
  remove() { this.parentNode?.removeChild(this); }
  replaceChild(nuevo, viejo) {
    const i = this.childNodes.indexOf(viejo);
    if (i < 0) { this.appendChild(nuevo); return nuevo; }
    if (nuevo.parentNode) nuevo.parentNode.removeChild(nuevo);
    this.childNodes.splice(i, 1, nuevo); nuevo.parentNode = this; viejo.parentNode = null;
    return viejo;
  }
  replaceWith(...nuevos) {
    const padre = this.parentNode; if (!padre) return;
    const h = padre.childNodes; const i = h.indexOf(this);
    h.splice(i, 1, ...nuevos);
    for (const n of nuevos) { n.parentNode?.removeChild(n); n.parentNode = padre; }
  }
  contains(n) { for (let c = n; c; c = c.parentNode) if (c === this) return true; return false; }
  addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); }
  removeEventListener(t, fn) { this._listeners[t] = (this._listeners[t] || []).filter(f => f !== fn); }
  /** Dispara un evento DOM contra este nodo (los manejadores de Solid se guardan en `$$<evento>`). */
  fire(t, ev) {
    const e = { type: t, target: this, currentTarget: this, cancelBubble: false, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...ev };
    for (const fn of [...(this._listeners[t] || [])]) fn.call(this, e);
    const delegado = this[`$$${t}`];
    if (typeof delegado === 'function' && !this.disabled) delegado.call(this, e);
    return e;
  }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  removeAttribute(k) { delete this._attrs[k]; }
  get textContent() { return this.childNodes.map(n => (n.nodeType === 3 ? n.data : n.textContent)).join(''); }
  set textContent(t) {
    this.childNodes = [];
    if (t != null && t !== '') { const n = new Nodo(3); n.data = String(t); n.parentNode = this; this.childNodes.push(n); }
  }
}

const claseDe = (el) => {
  const lista = () => (el._attrs['class'] || '').split(/\s+/).filter(Boolean);
  return {
    add: (...ks) => { const s = new Set(lista()); ks.forEach(k => s.add(k)); el._attrs['class'] = [...s].join(' '); },
    remove: (...ks) => { const s = new Set(lista()); ks.forEach(k => s.delete(k)); el._attrs['class'] = [...s].join(' '); },
    contains: (k) => lista().includes(k),
    toggle: (k, f) => { const s = new Set(lista()); const add = f === undefined ? !s.has(k) : !!f; add ? s.add(k) : s.delete(k); el._attrs['class'] = [...s].join(' '); return add; },
  };
};

class Elemento extends Nodo {
  constructor(name) {
    super(1, name.toUpperCase());
    this.tagName = this.nodeName; this.value = ''; this.disabled = false;
    Object.defineProperty(this, 'className', { get: () => this._attrs['class'] || '', set: (v) => { this._attrs['class'] = String(v); } });
    this.classList = claseDe(this);
    if (name.toLowerCase() === 'template') {
      this._content = { childNodes: [], get firstChild() { return this.childNodes[0] ?? null; } };
      Object.defineProperty(this, 'innerHTML', {
        set(html) { this._content = parsearHTML(String(html)); },
        get() { return this._attrs['crudo'] || ''; },
      });
      Object.defineProperty(this, 'content', { get() { return this._content; } });
    }
  }
  focus() {}
}

const clonar = (n) => {
  const c = n.nodeType === 1 ? new Elemento(n.nodeName.toLowerCase()) : Object.assign(new Nodo(n.nodeType, n.nodeName), { data: n.data });
  c._attrs = { ...n._attrs }; c.value = n.value; c.disabled = n.disabled;
  for (const h of n.childNodes) { const cc = clonar(h); c.childNodes.push(cc); cc.parentNode = c; }
  return c;
};
Nodo.prototype.cloneNode = function cloneNode() { return clonar(this); };

/** Analiza el HTML que Solid mete en `<template>`: etiquetas, atributos con o sin comillas, texto y vacíos. */
function parsearHTML(html) {
  const raiz = { childNodes: [], get firstChild() { return this.childNodes[0] ?? null; } };
  const pila = [raiz];
  const texto = (t) => { if (!t) return; const n = new Nodo(3); n.data = t.replace(/&lt;|&gt;|&amp;|&quot;|&#39;/g, (m) => ENTIDADES[m]); pila[pila.length - 1].childNodes.push(n); if (pila[pila.length - 1] instanceof Nodo) n.parentNode = pila[pila.length - 1]; };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { texto(html.slice(i)); break; }
    if (lt > i) texto(html.slice(i, lt));
    if (html.startsWith('<!--', lt)) { const fin = html.indexOf('-->', lt); const n = new Nodo(8); n.data = html.slice(lt + 4, fin < 0 ? html.length : fin); pila[pila.length - 1].childNodes.push(n); i = fin < 0 ? html.length : fin + 3; continue; }
    const fin = html.indexOf('>', lt);
    if (fin < 0) throw new Error('etiqueta sin cerrar en el fragmento');
    const m = /^<(\/?)([a-zA-Z][^\s/>]*)((?:\s[^<>]*?)?)(\/?)>$/.exec(html.slice(lt, fin + 1));
    if (!m) throw new Error('etiqueta no reconocida: ' + html.slice(lt, fin + 1));
    const [, cierre, nombre, resto, auto] = m;
    const bajo = nombre.toLowerCase();
    if (cierre) {
      let j = pila.length - 1;
      while (j > 0 && pila[j].tagName !== bajo && pila[j].tagName !== bajo.toUpperCase()) j--;
      if (j > 0) pila.length = j;
    } else {
      const el = new Elemento(bajo);
      const re = /([:a-zA-Z_][-.:a-zA-Z0-9_]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let a; while ((a = re.exec(resto))) el.setAttribute(a[1], a[2] ?? a[3] ?? a[4] ?? '');
      const padre = pila[pila.length - 1];
      padre.childNodes.push(el);
      if (padre instanceof Nodo) el.parentNode = padre;
      if (!(auto || VACIOS.has(bajo))) pila.push(el);
    }
    i = fin + 1;
  }
  return raiz;
}

const docListeners = {};
const documento = {
  nodeType: 9, nodeName: '#document',
  createElement: (t) => new Elemento(t.toLowerCase()),
  createTextNode: (t) => { const n = new Nodo(3); n.data = String(t); return n; },
  createComment: (d) => { const n = new Nodo(8); n.data = String(d); return n; },
  documentElement: new Elemento('html'),
  body: new Elemento('body'),
  addEventListener: (t, fn) => { (docListeners[t] ||= []).push(fn); },
  removeEventListener: () => {},
};

const mem = new Map();
Object.assign(globalThis, {
  localStorage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) },
  window: globalThis,
  document: documento,
  dispatchEvent: () => true,
});
globalThis.addEventListener = () => {};
globalThis.setInterval = () => 0;

// —— invoke de Tauri controlado: semántica de files.rs `write_text`, con puerta para el vuelo. ——
const disk = new Map();
let gatePromise = null; let gateRelease = null;
const ipc = { closed: 0, unsaved: [], llamadas: [] };
globalThis.__filigranasInvoke = async (cmd, args = {}) => {
  ipc.llamadas.push(cmd);
  if (cmd === 'read_text') {
    if (!disk.has(args.path)) throw new Error(`archivo inexistente: ${args.path}`);
    return disk.get(args.path);
  }
  if (cmd === 'write_text') {
    const gate = gatePromise; // solo sostiene el guardado en vuelo, no el resto del IPC
    if (gate) await gate;
    if (args.previous != null) {
      const current = disk.get(args.path);
      if (current !== args.previous && current !== args.content) throw new Error('El archivo cambió en disco. Conserva tu borrador antes de abrir la versión actual.');
    }
    disk.set(args.path, args.content);
    return null;
  }
  if (cmd === 'editor_unsaved') { ipc.unsaved.push(args.count); return null; }
  if (cmd === 'close_confirmed') { ipc.closed++; return null; }
  if (cmd === 'list_dir') return [];
  throw new Error(`comando IPC inesperado en el arnés: ${cmd}`);
};
const sostener = () => { gatePromise = new Promise(r => { gateRelease = () => { gatePromise = null; gateRelease = null; r(); }; }); };
const soltar = () => gateRelease?.();
const tick = () => new Promise(r => setTimeout(r, 0));

const stubs = new Map([
  ['@tauri-apps/api/core', 'export const invoke = (cmd, args) => globalThis.__filigranasInvoke(cmd, args ?? {});'],
  ['@tauri-apps/api/event', `export const listen = async (ev, fn) => { const l = globalThis.__listen ||= {}; (l[ev] ||= []).push(fn); return () => {}; };`],
  ['@tauri-apps/api/window', 'export const getCurrentWindow = () => ({ close: async () => {}, minimize: async () => {}, toggleMaximize: async () => {}, isMaximized: async () => false });'],
  // Monaco no carga en el arnés: el editor real mantiene su reemplazo de textarea con borradores.
  ['src/monacoLoader', 'export const loadMonaco = () => Promise.reject(new Error("sin Monaco en el arnés"));'],
  ['src/monacoLoader.ts', 'export const loadMonaco = () => Promise.reject(new Error("sin Monaco en el arnés"));'],
]);

// —— Compilación del .tsx real con el mismo babel-preset-solid de la app. ——
const req = createRequire(import.meta.url);
const reqPlugin = createRequire(req.resolve('vite-plugin-solid'));
const babel = reqPlugin('@babel/core');
const presetSolid = reqPlugin('babel-preset-solid');
const tmpRoot = mkdtempSync(join(tmpdir(), 'filigranas-editor-arnes-'));
symlinkSync(join(repo, 'node_modules'), join(tmpRoot, 'node_modules'), 'dir');
const compilados = new Map();
function compilarTsx(abs) {
  if (!compilados.has(abs)) {
    const out = babel.transformSync(readFileSync(abs, 'utf8'), {
      filename: abs,
      presets: [[presetSolid, { generate: 'dom' }]],
      parserOpts: { sourceType: 'module', plugins: ['typescript', 'jsx'] },
      configFile: false, babelrc: false,
    }).code;
    const destino = join(tmpRoot, relative(repo, abs).replace(/\.tsx$/, '.ts'));
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, out);
    compilados.set(abs, destino);
  }
  return compilados.get(abs);
}
process.on('exit', () => { try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {} });

registerHooks({
  resolve(spec, ctx, next) {
    let base = null;
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) base = new URL(spec, ctx.parentURL);
    else if (spec.startsWith('file:')) base = new URL(spec);
    else {
      const s = stubs.get(spec);
      return s ? { url: 'data:text/javascript,' + encodeURIComponent(s), shortCircuit: true } : next(spec, ctx);
    }
    let p = fileURLToPath(base);
    const enTmp = p.startsWith(tmpRoot + sep);
    if (enTmp) p = join(repo, relative(tmpRoot, p)); // espejo temporal → repositorio
    const rel = relative(repo, p);
    const key = rel.startsWith('..') ? null : rel.split(sep).join('/');
    if (key && stubs.has(key)) return { url: 'data:text/javascript,' + encodeURIComponent(stubs.get(key)), shortCircuit: true };
    if (p.endsWith('.tsx') && existsSync(p)) return { url: pathToFileURL(compilarTsx(p)).href, shortCircuit: true };
    if (existsSync(p) && !enTmp) return next(spec, ctx); // módulo real con extensión: node lo carga
    if (existsSync(p + '.ts')) return { url: pathToFileURL(p + '.ts').href, shortCircuit: true };
    if (existsSync(p + '.tsx')) return { url: pathToFileURL(compilarTsx(p + '.tsx')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});

// —— Módulos reales y montaje de los componentes reales. ——
const ed = await import(pathToFileURL(repo + '/src/next3/ui/editor.ts'));
const drafts = await import(pathToFileURL(repo + '/src/drafts.ts'));
const store = await import(pathToFileURL(repo + '/src/app/store.ts'));
const { Archivos } = await import(pathToFileURL(repo + '/src/next3/views/Simple.tsx'));
const { CloseGuard } = await import(pathToFileURL(repo + '/src/next3/ui/WindowChrome.tsx'));
const { createRoot } = await import('solid-js');
const { appState, appActions } = store;

appState.activeProject = '/p';
appState.workspaceFiles = [];

const fakeApp = { real: true, theme: () => 'noche', toast: () => {}, project: () => ({ path: '/p', name: 'p' }) };
const web = await import('solid-js/web');
// Montaje como el render real de Solid: insert devuelve a insertar componentes que
// empiezan sin nada (CloseGuard es un Show cerrado) y que crecen al cambiar la señal.
const montar = (Comp, props) => {
  const cont = documento.createElement('div');
  createRoot(() => { web.insert(cont, Comp(props)); });
  return cont;
};
const vista = montar(Archivos, { app: fakeApp });
const guarda = montar(CloseGuard, {});
await tick();

const nodos = (n) => { const out = n instanceof Nodo ? [n] : []; for (const h of (n.childNodes || [])) out.push(...nodos(h)); return out; };
const elementos = (n) => nodos(n).filter(x => x.nodeType === 1);
const botonEn = (raiz, txt) => elementos(raiz).find(b => b.tagName === 'BUTTON' && b.textContent === txt);
const requiere = (raiz, txt) => { const b = botonEn(raiz, txt); if (!b) throw new Error('botón no encontrado: ' + txt); return b; };
const textarea = () => elementos(vista).find(b => b.tagName === 'TEXTAREA');
const escribir = (t) => { const ta = textarea(); ta.value = t; ta.fire('input'); };
const guardarCmdS = () => { const ta = textarea(); ta.fire('keydown', { metaKey: true, ctrlKey: false, key: 's' }); };
const clicEnVista = (txt) => requiere(vista, txt).fire('click');
const clicEnGuarda = (txt) => requiere(guarda, txt).fire('click');
const aviso = () => elementos(vista).find(b => (b.getAttribute('class') || '').split(/\s+/).includes('editor-callout')) ?? null;
const ultimoToast = () => appState.toasts.at(-1)?.message ?? null;
const abrir = (p) => appActions.openFileInEditor(p);

const limpiar = () => { drafts.resetPending(); mem.clear(); ipc.llamadas.length = 0; ipc.closed = 0; ipc.unsaved.length = 0; appState.toasts = []; };

// 1. Buffer sucio + cambio externo: «Guardar» (⌘S real) no sobrescribe y conserva el estado.
{
  limpiar();
  disk.set('/p/a.txt', 'original');
  await abrir('/p/a.txt'); await tick();
  escribir('mi cambio');
  disk.set('/p/a.txt', 'externo');
  guardarCmdS(); await tick();
  assert.equal(disk.get('/p/a.txt'), 'externo', 'el disco conserva el cambio externo');
  assert.match(ultimoToast(), /El archivo cambió en disco/);
  assert.equal(ed.content('/p/a.txt'), 'mi cambio', 'el buffer no se toca');
  assert.equal(ed.baseOf('/p/a.txt'), 'original', 'la base de edición sigue siendo la original');
  assert.equal(ed.dirty('/p/a.txt'), true);
  assert.ok(drafts.pendingFiles().some(f => f.path === '/p/a.txt'), 'el borrador sigue pendiente');
}

// 2. Lo mismo con «Guardar y cerrar» del cierre real: falla, no cierra y conserva el borrador.
{
  limpiar();
  disk.set('/p/b.txt', 'original');
  await abrir('/p/b.txt'); await tick();
  escribir('mi cambio');
  disk.set('/p/b.txt', 'externo');
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Guardar y cerrar'); await tick();
  assert.equal(ipc.closed, 0, 'la ventana no se cierra con un guardado fallido');
  assert.equal(disk.get('/p/b.txt'), 'externo', 'nada se sobrescribe sin decisión');
  const error = elementos(guarda).find(b => (b.getAttribute('class') || '').split(/\s+/).includes('card-err'));
  assert.ok(error, 'el diálogo muestra el fallo');
  assert.match(error.textContent, /No se pudo guardar .*b\.txt/);
  assert.ok(drafts.pendingFiles().some(f => f.path === '/p/b.txt'), 'el fallido queda pendiente');
  // «Conservar borrador» (botón real) persiste el borrador antes de reabrir en otro arranque.
  clicEnGuarda('Conservar borrador'); await tick();
  assert.equal(ipc.closed, 1, 'conservar sí cierra la ventana');
  assert.ok(drafts.storedDraft(localStorage, '/p/b.txt'), 'el borrador queda conservado');
}

// 3. «Guardar y cerrar» con lote mixto: el sano se guarda; el conflictivo se conserva.
{
  limpiar();
  disk.set('/p/sano.txt', 's0'); disk.set('/p/conflictivo.txt', 'c0');
  await abrir('/p/sano.txt'); await tick(); escribir('s1');
  await abrir('/p/conflictivo.txt'); await tick(); escribir('c1');
  disk.set('/p/conflictivo.txt', 'externo');
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Guardar y cerrar'); await tick();
  assert.equal(ipc.closed, 0);
  assert.equal(disk.get('/p/sano.txt'), 's1', 'el sano se guardó con su base');
  assert.equal(disk.get('/p/conflictivo.txt'), 'externo');
  assert.equal(drafts.storedDraft(localStorage, '/p/sano.txt'), null, 'el guardado retira su borrador');
  assert.deepEqual(drafts.pendingFiles().map(f => f.path), ['/p/conflictivo.txt']);
  clicEnGuarda('Cancelar'); await tick();
}

// 4. «Guardar» sin conflicto: limpia, retira el borrador y reaparece sin aviso.
{
  limpiar();
  disk.set('/p/ok.txt', 'original');
  await abrir('/p/ok.txt'); await tick();
  escribir('mi cambio');
  guardarCmdS(); await tick();
  assert.equal(disk.get('/p/ok.txt'), 'mi cambio');
  assert.equal(ed.dirty('/p/ok.txt'), false);
  assert.equal(drafts.pendingFiles().length, 0);
  assert.match(ultimoToast(), /Archivo guardado/);
  await abrir('/p/ok.txt'); await tick();
  assert.equal(textarea().value, 'mi cambio');
  assert.equal(aviso(), null, 'sin aviso de borrador');
}

// 5. Reapertura de borrador tras «reiniciar» (path nuevo, borrador conservado): conflicto avisado.
{
  limpiar();
  disk.set('/p/reini.txt', 'externo');
  drafts.keepDrafts(localStorage, [{ path: '/p/reini.txt', session: null, content: () => 'borrador', disk: () => 'original' }]);
  await abrir('/p/reini.txt'); await tick();
  const av = aviso();
  assert.ok(av, 'aparece el aviso de borrador recuperado');
  assert.match(av.textContent, /El archivo cambió en disco desde que guardaste el borrador/);
  assert.ok((av.getAttribute('class') || '').split(/\s+/).includes('bad'), 'avisado como conflicto');
  assert.equal(textarea().value, 'borrador', 'se recupera el contenido del borrador');
  assert.equal(ed.baseOf('/p/reini.txt'), 'original', 'la base es la del borrador, no el disco nuevo');
  guardarCmdS(); await tick(); // Guardar con el disco cambiado: rechazado, sin pisar.
  assert.equal(disk.get('/p/reini.txt'), 'externo');
  assert.equal(ed.dirty('/p/reini.txt'), true);
  clicEnVista('Descartar'); await tick(); // botón Descartar de la vista del editor
  assert.equal(textarea().value, 'externo');
  assert.equal(ed.dirty('/p/reini.txt'), false);
  assert.equal(drafts.storedDraft(localStorage, '/p/reini.txt'), null);
  assert.equal(aviso(), null, 'el aviso desaparece al descartar');
}

// 6. A/B/A con cambio externo: avisa el conflicto, no mezcla bases ni buffers.
{
  limpiar();
  disk.set('/p/a1.txt', 'a0'); disk.set('/p/b1.txt', 'b0');
  await abrir('/p/a1.txt'); await tick(); escribir('a1');
  await abrir('/p/b1.txt'); await tick();
  disk.set('/p/a1.txt', 'a-externo');
  await abrir('/p/a1.txt'); await tick();
  const av = aviso();
  assert.ok(av, 'vuelve a A con aviso de conflicto');
  assert.match(av.textContent, /El archivo cambió en disco desde que guardaste el borrador/);
  assert.equal(textarea().value, 'a1', 'el buffer sucio de A se conserva');
  assert.equal(ed.baseOf('/p/a1.txt'), 'a0');
  assert.equal(ed.content('/p/b1.txt'), 'b0', 'el buffer de B no se toca');
  guardarCmdS(); await tick();
  assert.equal(disk.get('/p/a1.txt'), 'a-externo', 'sin decisión no se sobrescribe');
  assert.equal(ed.dirty('/p/a1.txt'), true);
}

// 7. A/B/A sin cambio externo: recupera el buffer sucio sin conflicto falso y cierra guardando ambos.
{
  limpiar();
  disk.set('/p/a2.txt', 'a0'); disk.set('/p/b2.txt', 'b0');
  await abrir('/p/a2.txt'); await tick(); escribir('a1');
  await abrir('/p/b2.txt'); await tick(); escribir('b1');
  await abrir('/p/a2.txt'); await tick();
  assert.equal(aviso(), null, 'sin cambio externo no hay aviso');
  assert.equal(textarea().value, 'a1');
  assert.equal(ed.baseOf('/p/a2.txt'), 'a0', 'la base no se movió al reabrir');
  assert.deepEqual(drafts.pendingFiles().map(f => f.path).sort(), ['/p/a2.txt', '/p/b2.txt']);
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Guardar y cerrar'); await tick();
  assert.equal(ipc.closed, 1, 'ambos con su base correcta: se guardan y cierra');
  assert.equal(disk.get('/p/a2.txt'), 'a1');
  assert.equal(disk.get('/p/b2.txt'), 'b1');
  assert.equal(drafts.pendingFiles().length, 0);
}

// 8. Escribir durante el guardado asíncrono no pierde lo tecleado.
{
  limpiar();
  disk.set('/p/async.txt', 'original');
  await abrir('/p/async.txt'); await tick();
  escribir('editado');
  sostener();
  guardarCmdS();               // el roundtrip IPC queda en vuelo
  escribir('editado y más');   // el usuario sigue escribiendo durante la espera
  soltar(); await tick();
  assert.equal(disk.get('/p/async.txt'), 'editado', 'se guardó lo que se envió');
  assert.equal(textarea().value, 'editado y más', 'lo tecleado durante la espera sigue en el editor');
  assert.equal(ed.content('/p/async.txt'), 'editado y más');
  assert.equal(ed.dirty('/p/async.txt'), true, 'el archivo sigue sucio: queda pendiente lo nuevo');
  assert.equal(ed.baseOf('/p/async.txt'), 'editado', 'la base pasa a lo guardado');
  assert.ok(drafts.pendingFiles().some(f => f.path === '/p/async.txt'), 'el borrador de lo nuevo se conserva');
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Guardar y cerrar'); await tick(); // y ahora sí puede completarse al cerrar
  assert.equal(ipc.closed, 1);
  assert.equal(disk.get('/p/async.txt'), 'editado y más');
}

// 9. Respuesta tardía tras cambiar de archivo: sin pérdida ni duplicación.
{
  limpiar();
  disk.set('/p/late-a.txt', 'a0'); disk.set('/p/late-b.txt', 'b0');
  await abrir('/p/late-a.txt'); await tick(); escribir('a1');
  sostener();
  guardarCmdS();
  await abrir('/p/late-b.txt'); await tick(); // cambia de archivo durante la espera
  soltar(); await tick();
  assert.equal(disk.get('/p/late-a.txt'), 'a1', 'el guardado de A llegó a buen término');
  assert.equal(ed.content('/p/late-b.txt'), 'b0', 'el buffer del archivo nuevo no hereda nada de A');
  // El guard de Simple rechaza la respuesta tardía (la ruta ya es B): A queda sucia sobre su
  // base original y el editor no pierde nada. Defecto real, documentado y fuera de reserva
  // (store compartido): saveOpenFile reescribe la entrada abierta con `...current`, que ya es
  // la de B, y deja la ruta de B con el contenido guardado de A. Sin pérdida de datos.
  assert.equal(ed.dirty('/p/late-a.txt'), true, 'la respuesta tardía no toca el estado del editor');
  assert.equal(ed.baseOf('/p/late-a.txt'), 'a0');
  assert.deepEqual(drafts.pendingFiles().map(f => f.path), ['/p/late-a.txt']);
  assert.equal(appState.openFile?.path, '/p/late-b.txt');
  assert.equal(appState.openFile?.content, 'a1', 'defecto documentado: el contenido guardado de A queda en la entrada de B');
  // Cerrar ahora completa A de forma idempotente (el backend acepta reescribir lo mismo) y sin pérdida.
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Guardar y cerrar'); await tick();
  assert.equal(ipc.closed, 1);
  assert.equal(disk.get('/p/late-a.txt'), 'a1');
  assert.equal(drafts.pendingFiles().length, 0);
}

// 10. Doble guardado asíncrono: el segundo rechaza con la base antigua y no se pierde nada.
{
  limpiar();
  disk.set('/p/doble.txt', 'original');
  await abrir('/p/doble.txt'); await tick();
  escribir('v1');
  sostener();
  guardarCmdS();
  escribir('v2');             // se escribe durante el primer guardado
  guardarCmdS();               // segundo guardado con la base antigua
  soltar(); await tick();
  assert.equal(disk.get('/p/doble.txt'), 'v1');
  assert.match(ultimoToast(), /cambi\u00f3 en disco/, 'el segundo se rechaza con la precondición');
  assert.equal(ed.content('/p/doble.txt'), 'v2', 'el buffer no se pierde');
  assert.equal(ed.dirty('/p/doble.txt'), true);
  guardarCmdS(); await tick(); // el reintento, ya con la base v1, completa el guardado
  assert.equal(disk.get('/p/doble.txt'), 'v2');
  assert.equal(ed.dirty('/p/doble.txt'), false);
  assert.equal(drafts.pendingFiles().length, 0);
}

// 11. «Descartar» del cierre real no deja borradores que reaparezcan.
{
  limpiar();
  disk.set('/p/desc.txt', 'original');
  await abrir('/p/desc.txt'); await tick();
  escribir('mi cambio');
  assert.ok(ipc.unsaved.at(-1) === 1, 'el cierre conoce el archivo sin guardar');
  globalThis.__listen['close-guard'][0](); await tick();
  clicEnGuarda('Descartar'); await tick();
  assert.equal(ipc.closed, 1);
  assert.equal(drafts.pendingFiles().length, 0);
  assert.equal(drafts.storedDraft(localStorage, '/p/desc.txt'), null);
  assert.equal(drafts.recovery(drafts.storedDraft(localStorage, '/p/desc.txt'), 'original'), null, 'tras reiniciar nada reaparece');
}

console.log('RF-17: guardado seguro del editor verificado con los handlers reales (11 escenarios)');
