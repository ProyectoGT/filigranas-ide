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

/** Primer hijo tras la etiqueta de apertura que empieza en `i` (respeta las llaves de JSX). */
function primerHijo(fuente: string, i: number): string {
  let llaves = 0;
  for (; i < fuente.length; i++) {
    const c = fuente[i];
    if (c === '{') llaves++;
    else if (c === '}') llaves--;
    else if (c === '>' && llaves === 0) break;
  }
  return fuente.slice(i + 1).trimStart();
}

test('cada .callout empieza por su icono (columna de 18 px)', () => {
  const avisos: string[] = [];
  for (const archivo of tsx(raiz)) {
    const fuente = readFileSync(archivo, 'utf8');
    // Cualquier etiqueta cuya clase empiece por `callout`: ninguna se queda sin comprobar.
    const etiquetas = [...fuente.matchAll(/<\w+ class="callout[ "]/g)];
    assert.equal(etiquetas.length, fuente.match(/class="callout[ "]/g)?.length ?? 0, `${archivo}: hay un .callout que el test no reconoce`);
    for (const m of etiquetas) {
      avisos.push(archivo);
      const hijo = primerHijo(fuente, m.index! + m[0].length);
      // El icono, o el hueco vacío que usa Browser QA; un <span> con texto reproduciría el fallo.
      const ok = /^<Icon\b/.test(hijo) || /^<span\s*\/>/.test(hijo) || /^<span><\/span>/.test(hijo);
      assert.ok(ok, `${archivo}: el primer hijo de .callout no es el icono: ${hijo.slice(0, 40)}`);
    }
  }
  assert.ok(avisos.some(a => a.endsWith('DatosAjustes.tsx')), 'el aviso de restauración pendiente está cubierto');
});

test('el aviso de restauración pendiente tiene estilo de advertencia', () => {
  const css = readFileSync(join(raiz, 'styles.css'), 'utf8');
  assert.match(css, /\.callout\.warn\s*[,{]/, '.callout.warn no tiene estilo');
});
