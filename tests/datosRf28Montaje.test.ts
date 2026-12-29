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
const restaurar = () => raiz.querySelector('[data-copia] .backup-actions button:nth-child(2)');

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

test('Datos confirma una copia concreta y permite cancelar con Escape antes de borrar', {
  skip: !hasChromium(), timeout: 90_000,
}, async () => {
  const result = await runBrainMountHarness({
    title: 'Filigranas · Borrar una copia',
    rootHtml: '<style>#test-result {display:none}</style><main class="set-body" id="app"></main>',
    evidenceDir: process.env.FILIGRANAS_RF28_DELETE_CAPTURE,
    escapeWhen: { selector: 'dialog[open] h2', expected: '¿Borrar la copia?' },
    reportTimeoutMs: 25_000,
    entrySource: `
import '/src/styles/fonts.css';
import '/src/next3/styles.css';
import '/src/next3/patches/after.css';
import { render } from 'solid-js/web';
import { DatosAjustes } from '/src/next3/views/DatosAjustes';

const manual = { file: 'filigranas.db.manual-4a05f534-c25b-458e-be7d-73cccaf1777a.sqlite3', label: 'manual', size: 1024, modified: 1798452000 };
const antigua = { file: 'filigranas.db.pre-restore-e117cac6-4bdb-40e9-83c6-961cd706935d.sqlite3', label: 'pre-restore', size: 3072, modified: 1798452000 };
const corrupta = { file: 'pre-restore-danada-c27817e2-459b-4b14-a6eb-9265e57ebad4', label: 'raw', size: 2048, modified: null };
let copias = [manual, antigua];
let rawBackups = [corrupta];
const llamadas = [];
window.__TAURI_INTERNALS__ = { invoke: async (cmd, p) => {
  if (cmd === 'data_backups_list') return copias;
  if (cmd === 'data_restore_status') return { pending: false, schemaVersion: null, error: null, rawBackups };
  if (cmd === 'data_backup_delete') {
    llamadas.push(p.file);
    if (p.file === antigua.file) throw new Error('El archivo está ocupado.');
    copias = copias.filter(b => b.file !== p.file);
    rawBackups = rawBackups.filter(b => b.file !== p.file);
    return;
  }
  throw new Error('Comando inesperado: ' + cmd);
} };
const root = document.getElementById('app');
const montar = () => render(() => <DatosAjustes />, root);
const assert = (condicion, mensaje) => { if (!condicion) throw new Error(mensaje); };
const esperar = async (condicion) => {
  for (let i = 0; i < 80; i++) {
    if (condicion()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('El estado de Ajustes › Datos no cambió');
};
const abrir = (copia) => {
  const origen = root.querySelector('[data-copia="' + copia.file + '"] button:last-child, [data-copia-bruta="' + copia.file + '"] button');
  origen.focus();
  origen.click();
  return origen;
};
const dialogo = () => root.querySelector('dialog[open]');
const confirmar = () => dialogo().querySelector('button:last-child').click();

const desmontar = montar();
await esperar(() => root.querySelector('[data-copia]') && root.querySelector('[data-copia-bruta]'));
assert(root.querySelectorAll('[data-datos] > .set-row').length === 1, 'solo la cabecera es hija directa .set-row de data-datos');
assert(root.textContent.includes('6 KB en copias'), 'el total usa los tamaños de las tres copias');
const origen = abrir(manual);
assert(document.activeElement.textContent === 'Cancelar', 'el foco inicial es la acción segura');
assert(dialogo().textContent.includes(manual.file) && dialogo().textContent.includes('1 KB') &&
  dialogo().textContent.includes('2026') && dialogo().textContent.includes('no se puede deshacer'), 'la confirmación identifica la copia');
await esperar(() => !dialogo());
assert(document.activeElement === origen && llamadas.length === 0, 'Escape cancela y devuelve el foco');

abrir(antigua);
assert(dialogo().textContent.includes(antigua.file) && !dialogo().textContent.includes(manual.file), 'cambiar de copia reinicia la confirmación');
dialogo().querySelector('button').click();
assert(!dialogo() && llamadas.length === 0, 'Cancelar no llama al núcleo');
abrir(antigua);
confirmar();
await esperar(() => root.querySelector('.card-err')?.textContent.includes('ocupado'));
const avisoErr = root.querySelector('.card-err');
const lista = root.querySelector('[data-copia]')?.closest('.set-rows');
assert(avisoErr && lista && (avisoErr.compareDocumentPosition(lista) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, 'el aviso aparece encima de la lista de copias');
assert(root.querySelector('[data-copia="' + antigua.file + '"]') && !root.querySelector('.card-ok'), 'el error mantiene la fila y muestra su causa');

abrir(manual);
confirmar();
await esperar(() => !root.querySelector('[data-copia="' + manual.file + '"]') && root.querySelector('.card-ok'));
assert(llamadas.length === 2 && llamadas[1] === manual.file, 'solo se borra la copia confirmada');
abrir(corrupta);
desmontar();
montar();
await esperar(() => root.querySelector('[data-copia-bruta]'));
assert(!dialogo(), 'al salir se descarta la confirmación');
abrir(corrupta);
assert(dialogo().textContent.includes(corrupta.file) && dialogo().textContent.includes('2 KB'), 'la carpeta en bruto muestra tipo y tamaño');
confirmar();
await esperar(() => !root.querySelector('[data-copia-bruta]') && root.querySelector('.card-ok'));
assert(llamadas.length === 3 && llamadas[2] === corrupta.file, 'se puede borrar una carpeta en bruto');
abrir(antigua);
await document.fonts.ready;
await window.__brainReport('PASS');
`,
  });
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
