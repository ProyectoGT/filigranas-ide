// UX-35: la barra de sesión arriba del split no puede reutilizar clases de la cabecera de la ventana.
// Con la clase `top`, `.desk.pair .top { padding-right: calc(50vw + 10px) }` dejaba la barra sin
// sitio al abrir una herramienta y el nombre del agente se pintaba encima del esfuerzo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('SessionBar marca su variante superior con una clase propia y no con `top`', () => {
  const src = read('src/next3/ui/SessionBar.tsx');
  assert.match(src, /classList=\{\{ 'sb-top': !!p\.top \}\}/);
  assert.doesNotMatch(src, /classList=\{\{ top:/);
  assert.match(read('src/next3/ui/SplitWorkspace.css'), /\.sbar\.sb-top \.sb-menu/);
});

test('ninguna regla global de `.top` alcanza a la barra de sesión', () => {
  const css = ['src/next3/styles.css', 'src/next3/patches/before.css', 'src/next3/patches/after.css', 'src/next3/ui/SplitWorkspace.css'].map(read).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const clases = new Set(['sbar', 'sb-top', 'sb', 'sb-model', 'sb-effort', 'sb-perm']);
  // Selectores con `.top` como clase suelta: deben ser de la cabecera, nunca de la barra.
  for (const m of css.matchAll(/([^{}]*\.top(?![\w-])[^{}]*)\{/g)) {
    for (const sel of m[1].split(',')) {
      const nombres = [...sel.matchAll(/\.([\w-]+)/g)].map(x => x[1]);
      assert.ok(!nombres.some(n => clases.has(n)), 'la regla «' + sel.trim() + '» mezcla `.top` con la barra de sesión');
    }
  }
});

test('la cabecera estrecha recorta con elipsis en vez de desbordar', () => {
  const css = read('src/next3/ui/SplitWorkspace.css');
  assert.match(css, /\.cs-head \.sb-model, \.cs-head \.sb-perm \{ overflow: hidden; flex: 0 1 auto; min-width: 0; \}/);
  assert.match(css, /\.ws\.compact \.cs-head \.sb-model b \{ display: none; \}/);
});
