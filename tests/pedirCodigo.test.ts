import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoEdicion, encargo, lineas, tramo } from '../src/next3/data/pedirCodigo.ts';

test('lineas: formatea línea única y rango', () => {
  assert.equal(lineas(4, 4), '4');
  assert.equal(lineas(2, 7), '2-7');
});

test('tramo: detecta cambios exactos excluyendo extremos iguales y normaliza saltos', () => {
  assert.equal(tramo('a\nb\nc', 'a\r\nb\r\nc'), null);
  assert.deepEqual(tramo('a\nb\nc\nd', 'a\nB\nc\nd'), {
    desde: 2,
    hasta: 2,
    antes: ['b'],
    ahora: ['B'],
  });
  assert.deepEqual(tramo('a\nd', 'a\nb\nc\nd'), {
    desde: 2,
    hasta: 3,
    antes: [],
    ahora: ['b', 'c'],
  });
  assert.deepEqual(tramo('a\nb\nc\nd', 'a\nd'), {
    desde: 2,
    hasta: 2,
    antes: ['b', 'c'],
    ahora: [],
  });
});

test('encargo: incluye archivo, líneas, cambios sin guardar, valla segura para Markdown y aviso de worktree', () => {
  const limpio = encargo({
    ruta: 'src/permisos.rs',
    peticion: '  Extrae una función auxiliar  ',
    seleccion: { path: '/repo/src/permisos.rs', desde: 2, hasta: 3, texto: 'let x = 1;\nlet y = 2;' },
    disco: 'fn a() {\nlet x = 1;\nlet y = 2;\n}',
    editor: 'fn a() {\nlet x = 1;\nlet y = 2;\n}',
  });
  assert.ok(limpio.startsWith('En `src/permisos.rs`, líneas 2-3:'));
  assert.ok(limpio.includes('```rs\nlet x = 1;\nlet y = 2;\n```'));
  assert.ok(!limpio.includes('aún no está guardado'));
  assert.ok(!limpio.includes('tu copia puede ser distinta'));
  assert.ok(limpio.endsWith('Extrae una función auxiliar'));

  // Con cambios no guardados y sesión aislada (worktree)
  const sucio = encargo({
    ruta: 'docs/guia.md',
    peticion: 'Revisa el ejemplo',
    seleccion: { path: '/repo/docs/guia.md', desde: 2, hasta: 2, texto: '```ts\nconst a = 1;\n```' },
    disco: '# Guía\n```ts\nconst a = 0;\n```\nFin',
    editor: '# Guía\n```ts\nconst a = 1;\n```\nFin',
    aislada: true,
  });
  assert.ok(sucio.includes('En `docs/guia.md`, línea 2:'));
  assert.ok(sucio.includes('````md\n```ts\nconst a = 1;\n```\n````'), 'usa valla más larga si el código contiene ```');
  assert.ok(sucio.includes('He editado este archivo a mano y aún no está guardado (línea 3). En el disco sigue la versión anterior. Ahora pone:'));
  assert.ok(sucio.includes('const a = 1;'));
  assert.ok(sucio.includes('Este código es el de la carpeta del proyecto; tu copia puede ser distinta.'));

  // Recorte a 200 líneas máximo
  const muchas = Array.from({ length: 205 }, (_, i) => `linea ${i + 1}`).join('\n');
  const largo = encargo({
    ruta: 'big.txt',
    peticion: 'Resume',
    seleccion: { path: '/repo/big.txt', desde: 1, hasta: 205, texto: muchas },
    disco: muchas,
    editor: muchas,
  });
  assert.ok(largo.includes('… (5 líneas más)'));
  assert.ok(!largo.includes('linea 201'));
});

test('avisoEdicion: avisa solo si hay cambios y adjunta el tramo en sesiones aisladas', () => {
  assert.equal(avisoEdicion('src/a.ts', 'x\ny', 'x\ny'), '');
  assert.equal(
    avisoEdicion('src/a.ts', 'x\ny\nz', 'x\nY\nz', false),
    'He editado a mano `src/a.ts` (línea 2). Tenlo en cuenta.',
  );
  const aislada = avisoEdicion('src/a.ts', 'x\ny\nz', 'x\nY1\nY2\nz', true);
  assert.ok(aislada.startsWith('He editado a mano `src/a.ts` (líneas 2-3) en la carpeta del proyecto, que tu copia no ve. Ahora pone:'));
  assert.ok(aislada.includes('Y1\nY2'));
});
