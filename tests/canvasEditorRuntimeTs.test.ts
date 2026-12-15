// RF-12 / RF-13 / RF-17 / CA-04: auditoría de canvas, preview de Studio, editor/tema de Monaco,
// ciclo de vida de terminal/QA/visibilidad y utilidades puras del compositor.
// Cada bloque cubre un defecto demostrado en rojo antes de su corrección
// (ver docs/validacion-v41/canvas-editor-runtime-ts.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---- Entorno mínimo para editor.ts (sin DOM real ni Monaco) ----
const mem = new Map<string, string>();
type FakeEl = { className: string; spellcheck: boolean; value: string; clientWidth: number; setAttribute(): void; addEventListener(): void; replaceWith(): void; appendChild(): void };
const fakeEl = (): FakeEl => ({ className: '', spellcheck: true, value: '', clientWidth: 0, setAttribute() {}, addEventListener() {}, replaceWith() {}, appendChild() {} });
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
  addEventListener: () => {},
  document: { createElement: fakeEl, documentElement: {} },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
});

type Listener = () => void;
class FakeModel {
  listeners: Listener[] = [];
  disposed = false;
  value: string;
  constructor(value: string) { this.value = value; }
  getValue() { return this.value; }
  setValue(v: string) { this.value = v; for (const l of [...this.listeners]) l(); }
  onDidChangeContent(fn: Listener) { this.listeners.push(fn); return { dispose: () => { this.listeners = this.listeners.filter((x) => x !== fn); } }; }
  isDisposed() { return this.disposed; }
  dispose() { this.disposed = true; this.listeners = []; }
}
const createdModels: FakeModel[] = [];
class FakeEditor {
  disposed = false;
  model: FakeModel | null = null;
  setModel(m: FakeModel) { if (this.disposed) throw new Error('editor desechado'); this.model = m; }
  addCommand() {}
  dispose() { this.disposed = true; }
}
(globalThis as Record<string, unknown>).__fakeMonaco = {
  monaco: {
    editor: {
      createModel: (v: string) => { const m = new FakeModel(v); createdModels.push(m); return m; },
      create: () => new FakeEditor(),
      createDiffEditor: () => { throw new Error('diff no usado en estas pruebas'); },
    },
    KeyMod: { CtrlCmd: 0 },
    KeyCode: { KeyS: 0 },
  },
  languageFor: () => 'plaintext',
  baseOptions: () => ({}),
  applyMonacoTheme: () => {},
};

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.endsWith('/monacoLoader')) {
      return { url: 'data:text/javascript,export const loadMonaco = async () => globalThis.__fakeMonaco;', shortCircuit: true };
    }
    if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:')) {
      const p = fileURLToPath(new URL(spec, ctx.parentURL));
      if (!existsSync(p) && existsSync(p + '.ts')) return { url: pathToFileURL(p + '.ts').href, shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

const ed = await import('../src/next3/ui/editor.ts');
const themeState = await import('../src/monacoThemeState.ts');
const { buildIsolatedIframeProps } = await import('../src/studio/preview.ts');
const pure = await import('../src/next3/data/pure.ts');
const { insertText } = await import('../src/next3/data/inserts.ts');
const { cursorPositionForTarget } = await import('../src/qaCursor.ts');
const { createVisibilityPoller } = await import('../src/ui/visibility.ts');
const { terminalHost } = await import('../src/terminalHost.ts');
const { starterFrames, sidebarReference } = await import('../src/studio/canvasModel.ts');
const { aplicarDecisionArista } = await import('../src/brainCanvasModel.ts');

const flush = () => new Promise((r) => setTimeout(r, 0));

// ---- D1 · Studio preview: la CSP se validaba por subcadena ----
function preview(overrides: Record<string, unknown> = {}) {
  return {
    artifact: {} as never,
    verifiedSha256: true,
    preview: {
      renderMode: 'html_interactive' as const,
      csp: "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none';",
      iframeSandbox: 'allow-scripts',
      htmlDocument: '<!doctype html><p>ok</p>',
      contentUtf8: null,
      contentBase64: null,
      blockedThreats: [],
      implicitExecutionBlocked: true,
      ...overrides,
    },
  };
}

test("D1 CA-08: una CSP con fuentes junto a 'none' o directivas duplicadas no se acepta", () => {
  // 'none' con más fuentes se ignora en el navegador: default-src quedaría abierto a *.
  assert.throws(() => buildIsolatedIframeProps(preview({ csp: "default-src 'none' *; connect-src 'none'" })), /CSP/);
  // La primera directiva repetida es la que aplica el navegador.
  assert.throws(() => buildIsolatedIframeProps(preview({ csp: "default-src *; connect-src *; default-src 'none'; connect-src 'none'" })), /CSP/);
  // El texto dentro del valor de otra directiva no es la directiva.
  assert.throws(() => buildIsolatedIframeProps(preview({ csp: "img-src default-src 'none' connect-src 'none'" })), /CSP/);
  assert.throws(() => buildIsolatedIframeProps(preview({ csp: "default-src 'none'; connect-src 'none' https://evil.example" })), /CSP/);
  // La política correcta sigue aceptándose, también con mayúsculas y espacios.
  assert.equal(buildIsolatedIframeProps(preview({ csp: "  DEFAULT-SRC 'none' ;connect-src  'NONE'" })).sandbox, 'allow-scripts');
});

test('D1b CA-08: sólo el modo html_interactive puede pedir allow-scripts', () => {
  assert.throws(() => buildIsolatedIframeProps(preview({ renderMode: 'html_static' })), /allow-scripts/);
  assert.throws(() => buildIsolatedIframeProps(preview({ renderMode: 'svg' })), /allow-scripts/);
  assert.equal(buildIsolatedIframeProps(preview({ renderMode: 'html_static', iframeSandbox: '' })).sandbox, '');
});

// ---- D2 · QA: el destino aceptaba esquemas que no son una página web ----
test('D2 QA: qaTarget sólo acepta http(s) con origen real', () => {
  for (const raw of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,<script>1</script>', 'about:blank', 'blob:http://localhost/x', 'ftp://localhost/']) {
    assert.equal(pure.qaTarget(raw), null, raw);
  }
  assert.deepEqual(pure.qaTarget('http://localhost:5173/app?x=1#h'), { url: 'http://localhost:5173/app?x=1#h', origin: 'http://localhost:5173', pageKey: '/app?x=1' });
  assert.equal(pure.qaTarget(' https://127.0.0.1/ ')?.origin, 'https://127.0.0.1');
});

// ---- D3 · Brain: noteOf colisionaba ids distintos ----
test('D3 Brain: noteOf no confunde ids fuera de rango seguro ni con ceros a la izquierda', () => {
  assert.equal(pure.noteOf('c42'), 42);
  assert.equal(pure.noteOf('c0'), 0);
  assert.equal(pure.noteOf('c01'), null);
  assert.equal(pure.noteOf('c9007199254740993'), null);
  assert.equal(pure.noteOf('c9007199254740991'), Number.MAX_SAFE_INTEGER);
});

// ---- D4 · Brain: relaciones duplicadas nunca se limpiaban del todo ----
test('D4 Brain: linkPlan retira todas las relaciones duplicadas y es determinista', () => {
  const edges = [{ from: 'c1', to: 'c2' }];
  const links = [{ id: 5, from: 1, to: 2 }, { id: 6, from: 1, to: 2 }, { id: 7, from: 3, to: 4 }, { id: 8, from: 3, to: 4 }];
  const plan = pure.linkPlan(edges, links);
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.remove, [6, 7, 8]);
  // Una relación sin id (aún no persistida) no tapa a otra persistida del mismo par.
  assert.deepEqual(pure.linkPlan([], [{ id: 9, from: 1, to: 2 }, { id: null, from: 1, to: 2 }]).remove, [9]);
  // Inmutabilidad de las entradas.
  assert.equal(links.length, 4);
});

// ---- D5 · Compositor: inserción con cursor fuera de rango ----
test('D5 compositor: insertText con cursor negativo, NaN o infinito no recoloca el texto', () => {
  const parts = [{ kind: 'text' as const, text: 'hola mundo' }];
  assert.equal((insertText(parts, 0, -3, 'X', ' ').parts[0] as { text: string }).text, 'X hola mundo');
  assert.equal((insertText(parts, 0, Number.NaN, 'X', ' ').parts[0] as { text: string }).text, 'hola mundo X');
  assert.equal((insertText(parts, 0, Infinity, 'X', ' ').parts[0] as { text: string }).text, 'hola mundo X');
  assert.equal((insertText(parts, 0, 2.6, 'X', ' ').parts[0] as { text: string }).text, 'ho X la mundo');
  assert.equal(parts[0].text, 'hola mundo');
});

// ---- D6 · Compositor: los ids de sesión no numéricos se trataban como la sesión 0 ----
test('D6 compositor: sessionNumber sólo acepta enteros decimales seguros', () => {
  assert.equal(pure.sessionNumber('12'), 12);
  for (const sid of ['', ' ', '0x10', '1e3', '-1', '1.5', 'local-1', '9007199254740993']) assert.equal(pure.sessionNumber(sid), null, JSON.stringify(sid));
});

// ---- D8 · QA cursor: coordenadas no finitas producían CSS NaN ----
test('D8 QA cursor: coordenadas no finitas no producen posiciones NaN', () => {
  assert.deepEqual(cursorPositionForTarget(100, 50), { left: 88, top: 46 });
  for (const [x, y] of [[Number.NaN, 10], [10, Infinity], [-Infinity, Number.NaN]]) {
    const p = cursorPositionForTarget(x, y);
    assert.ok(Number.isFinite(p.left) && Number.isFinite(p.top), JSON.stringify(p));
  }
});

// ---- D9 · Visibilidad: intervalo inválido y tarea que lanza al volver visible ----
class FakeDoc {
  hidden = false;
  listeners = new Set<() => void>();
  addEventListener(_t: 'visibilitychange', l: () => void) { this.listeners.add(l); }
  removeEventListener(_t: 'visibilitychange', l: () => void) { this.listeners.delete(l); }
  set(hidden: boolean) { this.hidden = hidden; for (const l of [...this.listeners]) l(); }
}

test('D9 visibilidad: un intervalo no positivo o no finito se rechaza en vez de girar sin pausa', () => {
  for (const ms of [0, -1, Number.NaN, Infinity]) assert.throws(() => createVisibilityPoller(() => {}, ms, new FakeDoc()), RangeError, String(ms));
});

test('D9b visibilidad: si la tarea lanza al volver visible el sondeo sigue armado y stop limpia el listener', () => {
  const doc = new FakeDoc();
  const poller = createVisibilityPoller(() => { throw new Error('fallo de red'); }, 1_000, doc);
  poller.start();
  doc.set(true);
  assert.equal(poller.isRunning(), false);
  assert.doesNotThrow(() => doc.set(false));
  assert.equal(poller.isRunning(), true);
  poller.stop();
  assert.equal(poller.isRunning(), false);
  assert.equal(doc.listeners.size, 0);
});

// ---- D10 · terminalHost: un dispose que lanza dejaba terminales colgados ----
const liveTerm = (name: string, log: string[], fail = false) => ({
  el: { remove() {} },
  dispose() { log.push(name); if (fail) throw new Error(`dispose ${name}`); },
}) as never;

test('D10 terminalHost: closeParked cierra todos aunque uno falle y no lo deja aparcado', () => {
  terminalHost.closeParked();
  const log: string[] = [];
  terminalHost.park('t1', liveTerm('t1', log, true));
  terminalHost.park('t2', liveTerm('t2', log));
  assert.doesNotThrow(() => terminalHost.closeParked());
  assert.deepEqual(log, ['t1', 't2']);
  assert.equal(terminalHost.parkedCount, 0);
});

test('D10b terminalHost: aparcar sobre una clave cuyo terminal previo falla al cerrar conserva el nuevo', () => {
  terminalHost.closeParked();
  const log: string[] = [];
  const nuevo = liveTerm('nuevo', log);
  terminalHost.park('t1', liveTerm('viejo', log, true));
  assert.doesNotThrow(() => terminalHost.park('t1', nuevo));
  assert.equal(terminalHost.take('t1'), nuevo);
  assert.equal(terminalHost.parkedCount, 0);
});

// ---- D11 · Tema de Monaco: Negro intenso compartía tema con Noche ----
test('D11 tema: los tres temas reales (Claro, Noche, Negro intenso) tienen tema de Monaco propio', () => {
  assert.equal(themeState.monacoThemeFor('claro'), 'contraluz-light');
  assert.equal(themeState.monacoThemeFor('noche'), 'contraluz-dark');
  assert.equal(themeState.monacoThemeFor('negro'), 'contraluz-negro');
  ed.setEditorTheme('negro');
  assert.equal(themeState.monacoThemeName(), 'contraluz-negro');
  ed.setEditorTheme('claro');
  assert.equal(themeState.monacoThemeName(), 'contraluz-light');
});

// ---- D12 · Editor: el listener del modelo quedaba atado al primer montaje ----
test('D12 editor: tras desmontar y volver a montar, los cambios del modelo avisan al montaje vivo y no al desechado', async () => {
  ed.open('/p/x.ts', 'base');
  const el = fakeEl() as unknown as HTMLElement;
  const a = ed.mount(el);
  const avisosA: string[] = [];
  a.onChange((p) => avisosA.push(p));
  a.show('/p/x.ts');
  await flush();
  a.dispose();

  const b = ed.mount(el);
  const avisosB: string[] = [];
  b.onChange((p) => avisosB.push(p));
  b.show('/p/x.ts');
  await flush();
  const model = createdModels.find((m) => !m.disposed && m.getValue() === 'base');
  assert.ok(model, 'modelo compartido de /p/x.ts');
  model.setValue('tecleado en B');
  assert.deepEqual(avisosA, [], 'el montaje desechado no recibe avisos');
  assert.deepEqual(avisosB, ['/p/x.ts']);
  assert.equal(ed.content('/p/x.ts'), 'tecleado en B');
  b.dispose();
});

test('D12b editor: show/diff tras dispose no tocan el editor desechado', async () => {
  ed.open('/p/y.ts', 'y');
  const h = ed.mount(fakeEl() as unknown as HTMLElement);
  h.show('/p/y.ts');
  await flush();
  h.dispose();
  assert.doesNotThrow(() => h.show('/p/y.ts'));
  assert.doesNotThrow(() => h.diff('/p/y.ts', 'head'));
});

// ---- D13 · Canvas de Studio: las variantes compartían filas con la referencia ----
test('D13 canvas: starterFrames no comparte filas mutables con la referencia', () => {
  const ref = sidebarReference(
    { hostId: 'h', root: null, groups: [], projects: [{ name: 'A', path: '/a', groupId: null, archived: false }, { name: 'B', path: '/b', groupId: null, archived: false }] } as never,
    '/a', [{ id: 1, name: 'S1' }] as never, false, 1,
  );
  const [a, b] = starterFrames(ref);
  for (const frame of [a, b]) for (const g of frame.groups) for (const row of g.rows) (row as { label: string }).label = 'mutado';
  assert.deepEqual(ref.groups.flatMap((g) => g.rows.map((r) => r.label)), ['A', 'S1', 'Nueva sesión', 'B']);
});

// ---- No regresión (sin defecto) ----
test('brain: aplicarDecisionArista no muta la lista recibida', () => {
  const edges = Object.freeze([Object.freeze({ from: 'c1', to: 'c2', proposed: true })]);
  assert.deepEqual(aplicarDecisionArista(edges, edges[0], true), [{ from: 'c1', to: 'c2', proposed: false }]);
  assert.equal(edges[0].proposed, true);
});
