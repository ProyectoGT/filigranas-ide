import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const entrada = `
import { render } from 'solid-js/web';
import { DatosAjustes } from '/src/next3/views/DatosAjustes';

let estado = { pending: true, schemaVersion: null, error: 'La copia está dañada.' };
let programadas = 0;
window.__TAURI_INTERNALS__ = {
  invoke: async (comando) => {
    if (comando === 'data_backups_list') return [{ file: 'manual.sqlite3', label: 'manual', size: 1024, modified: null }];
    if (comando === 'data_restore_status') return estado;
    if (comando === 'data_restore_cancel') return estado = { pending: false, schemaVersion: null, error: null };
    if (comando === 'data_restore_schedule') {
      programadas++;
      return estado = { pending: true, schemaVersion: 8, error: null };
    }
    throw new Error('Comando inesperado: ' + comando);
  },
};

const raiz = document.getElementById('root');
const montar = () => render(() => <DatosAjustes />, raiz);
const assert = (condicion, mensaje) => { if (!condicion) throw new Error(mensaje); };
const esperar = async (condicion) => {
  for (let i = 0; i < 80; i++) {
    if (condicion()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('El estado de Ajustes › Datos no cambió');
};
const restaurar = () => raiz.querySelector('[data-copia] button:last-child');

const desmontar = montar();
await esperar(() => raiz.querySelector('[data-restore-failed]') && restaurar());
const aviso = raiz.querySelector('[data-restore-failed]');
assert(aviso.textContent.includes('La copia está dañada.'), 'se muestra la causa de la restauración fallida');
assert(!raiz.querySelector('[data-restore-pending]'), 'un fallo no se confunde con un pendiente normal');
aviso.querySelector('button').click();
await esperar(() => !raiz.querySelector('[data-restore-failed]'));

restaurar().click();
assert(restaurar().textContent.includes('confirmar'), 'la primera pulsación pide confirmación');
await esperar(() => restaurar().textContent === 'Restaurar');
assert(programadas === 0, 'la caducidad no programa una restauración');

restaurar().click();
desmontar();
montar();
await esperar(restaurar);
assert(restaurar().textContent === 'Restaurar', 'al volver a la vista se pide confirmación de nuevo');
restaurar().click();
assert(programadas === 0, 'una pulsación tras volver no programa nada');
restaurar().click();
await esperar(() => raiz.querySelector('[data-restore-pending]'));
assert(programadas === 1, 'dos pulsaciones vigentes programan la restauración');
await window.__brainReport('PASS');
`;

test('Ajustes › Datos muestra y cancela el fallo y hace caducar la confirmación', {
  skip: !hasChromium(), timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({ entrySource: entrada, title: 'Ajustes › Datos', reportTimeoutMs: 25_000 });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
