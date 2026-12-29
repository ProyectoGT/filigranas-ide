// RF-28: presentación de copias del perfil. Sin Chromium.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { etiquetaCopia, fechaCopia, nombreExportacion, tamano } from '../src/next3/data/datos.ts';

test('etiquetas legibles para cada origen de copia', () => {
  assert.equal(etiquetaCopia('manual'), 'Copia manual');
  assert.equal(etiquetaCopia('raw'), 'Respaldo de una base dañada');
  assert.equal(etiquetaCopia('pre-restore'), 'Base sustituida al restaurar');
  assert.equal(etiquetaCopia('pre-v8'), 'Antes de migrar a la versión 8');
  assert.equal(etiquetaCopia('pre-update'), 'Antes de actualizar Filigranas');
  assert.equal(etiquetaCopia('otra'), 'otra');
});

test('tamaño y fecha no inventan datos', () => {
  assert.equal(tamano(null), 'tamaño desconocido');
  assert.equal(tamano(512), '512 B');
  assert.equal(tamano(2048), '2 KB');
  assert.equal(tamano(3 * 1024 * 1024 + 300_000), '3,3 MB');
  assert.equal(fechaCopia({ file: 'f', label: 'manual', size: 1, modified: null }), 'fecha desconocida');
});

test('el nombre de exportación no expone rutas ni identificadores internos', () => {
  const n = nombreExportacion({ file: 'filigranas.db.manual-0f8a.sqlite3', label: 'manual', size: 1, modified: 0 }, new Date('2026-12-16T10:00:00Z'));
  assert.equal(n, 'filigranas-manual-2026-12-16.sqlite3');
});
