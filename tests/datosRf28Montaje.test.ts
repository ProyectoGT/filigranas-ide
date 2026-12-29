import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const entrada = `
import '/src/next3/styles.css';
import '/src/next3/patches/after.css';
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
raiz.className = 'set-body';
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
const filaCabecera = raiz.querySelector('[data-datos] > .set-row');
const botonesCabecera = [...filaCabecera.querySelectorAll('button')];
const btnImportar = botonesCabecera.find(b => b.textContent.includes('Importar'));
const btnCrear = botonesCabecera.find(b => b.textContent.includes('Crear copia'));
assert(btnImportar && btnCrear, 'existen los botones Importar y Crear copia');
const rFila = filaCabecera.getBoundingClientRect();
const rImp = btnImportar.getBoundingClientRect();
const rCrear = btnCrear.getBoundingClientRect();
assert(Math.abs(rCrear.top - rImp.top) <= 2, 'Crear copia queda en la misma línea que Importar');
assert(rCrear.left >= rImp.right, 'Crear copia queda a la derecha de Importar');
assert(rCrear.width < rFila.width * 0.35, 'Crear copia mantiene su ancho natural (' + Math.round(rCrear.width) + 'px en ' + Math.round(rFila.width) + 'px)');
assert(Math.abs(rCrear.right - rFila.right) <= 2, 'Crear copia queda alineado al borde derecho de la fila');
await window.__brainReport('PASS');
`;

test('Ajustes › Datos muestra y cancela el fallo y hace caducar la confirmación', {
  skip: !hasChromium(), timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({ entrySource: entrada, title: 'Ajustes › Datos', reportTimeoutMs: 25_000 });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});

test('Recuperación llega a la última copia y conserva los controles de ventana', {
  skip: !hasChromium(), timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({
    title: 'Filigranas · Recuperar el perfil',
    rootHtml: '<style>#test-result {display:none}</style><div id="app"></div>',
    evidenceDir: process.env.FILIGRANAS_RF28_CAPTURE,
    reportTimeoutMs: 25_000,
    entrySource: `
import '/src/styles/fonts.css';
import '/src/next3/styles.css';
import '/src/next3/patches/after.css';
import { render } from 'solid-js/web';
import { RecuperarPerfil } from '/src/next3/views/RecuperarPerfil';
const copias = Array.from({length: 40}, (_, i) => ({
  file: 'manual-' + (i + 1), label: 'manual', size: 1024, modified: null,
}));
let cierres = 0;
window.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' } },
  invoke: async (cmd) => {
    if (cmd === 'data_backups_list') return copias;
    if (cmd === 'data_restore_status') return { pending: false, schemaVersion: null, error: null, rawBackups: [] };
    if (cmd === 'plugin:window|is_maximized') return false;
    if (cmd === 'plugin:window|close') { cierres++; return; }
    throw new Error('Comando inesperado: ' + cmd);
  },
};
const root = document.getElementById('app');
const comprobarCabecera = () => {
  const cerrar = root.querySelector('[aria-label="Cerrar"]');
  if (!cerrar || !root.querySelector('.drag-strip[data-tauri-drag-region]')) throw new Error('Falta la cabecera');
  cerrar.click();
};
const desmontar = render(() => <RecuperarPerfil windows />, root);
if (!root.querySelector('[role=status]')) throw new Error('Falta el estado de apertura');
comprobarCabecera();
desmontar();
render(() => <RecuperarPerfil windows error="La base está dañada." />, root);
comprobarCabecera();
if (cierres !== 2) throw new Error('Los controles no enviaron las dos peticiones de cierre');
let ultima;
for (let i = 0; i < 80 && !ultima; i++) {
  ultima = root.querySelector('[data-copia="manual-40"]');
  if (!ultima) await new Promise(resolve => setTimeout(resolve, 100));
}
const panel = root.querySelector('main');
panel.scrollTop = panel.scrollHeight;
if (!ultima || panel.scrollTop === 0 || ultima.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) {
  throw new Error('La última copia queda fuera del área desplazable');
}
if (root.querySelector('[aria-label="Cerrar"]').getBoundingClientRect().top < 0) throw new Error('El cierre se desplazó');
await document.fonts.ready;
await window.__brainReport('PASS');
`,
  });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
