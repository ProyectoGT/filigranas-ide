// #289: `.callout` es una rejilla de tres columnas (icono de 18 px · texto · acciones).
// Sin el icono, el texto cae en la columna de 18 px y se parte sílaba a sílaba, como
// le pasaba al aviso «Restauración pendiente» de Ajustes › Datos en la ventana nativa.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const raiz = join(import.meta.dirname, '..', 'src', 'next3');
const tsx = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? tsx(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []);

test('cada .callout empieza por su icono (columna de 18 px)', () => {
  const avisos: string[] = [];
  for (const archivo of tsx(raiz)) {
    const fuente = readFileSync(archivo, 'utf8');
    for (const m of fuente.matchAll(/<div class="callout[^"]*"[^>]*>\s*<(\w+)/g)) {
      avisos.push(archivo);
      assert.ok(m[1] === 'Icon' || m[1] === 'span', `${archivo}: el primer hijo de .callout es <${m[1]}>, no el icono`);
    }
  }
  assert.ok(avisos.some(a => a.endsWith('DatosAjustes.tsx')), 'el aviso de restauración pendiente está cubierto');
});

test('el aviso de restauración pendiente tiene estilo de advertencia', () => {
  const css = readFileSync(join(raiz, 'styles.css'), 'utf8');
  assert.match(css, /\.callout\.warn\s*[,{]/, '.callout.warn no tiene estilo');
});
