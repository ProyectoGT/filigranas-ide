import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { THEMES, toThemeId } from '../src/next3/types.ts';

// CA-12 · #172 #175 #170 — capa determinista de la paridad final de retiradas sobre main @ d0badb1.
//
// Laguna acreditada: las suites de montaje de estas retiradas se omiten sin Chromium
// (`skip: !hasChromium()` en observarRetiroFocusArchivarMontaje, temaNegroIntenso y
// splitsWorkspaceMontaje; pulso.test.ts también salta su montaje), así que el contrato de
// reemplazo, de consumidores y de datos preservados necesita una comprobación que se ejecute
// siempre. No se repiten aquí las aserciones de DOM de esas suites ni las de
// tests/ca12Retiradas.test.ts: solo las filas de paridad que ninguna otra suite cubre.
// No compila Rust, no abre perfiles reales y no depende de Chromium.

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const SOURCE_EXT = /\.(?:ts|tsx)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'target', 'coverage']);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.isFile() && SOURCE_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

/** Recorta el cuerpo de un método/módulo entre dos anclas para no mezclar afirmaciones. */
function bodyBetween(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + 1);
  assert.notEqual(start, -1, `no se encuentra la ancla de inicio: ${from}`);
  assert.ok(end > start, `no se encuentra la ancla de fin tras ${from}: ${to}`);
  return source.slice(start, end);
}

// ── Paridad de Observar → Ajustes > Jev: filas que ninguna suite existente acredita ──────────────

test('CA-12 paridad · Sesiones: Ajustes > Jev pausa y traspasa con los contratos reales', () => {
  // Laguna: ninguna prueba afirma el acoplamiento UI → acción → IPC de pausa/traspaso.
  const tools = read('src/next3/views/Tools.tsx');
  assert.match(tools, /appActions\.pauseSession\(s\.id\)/, 'la fila de sesión debe pausar por appActions');
  assert.match(tools, /appActions\.handoffSession\(s\.id, v\)/, 'la sesión se traspasa al motor elegido');
  assert.match(tools, /EXECUTION_PROVIDERS\.filter\(x => x\.value !== s\.agent\)/, 'el traspaso ofrece los motores distintos al actual');
  assert.match(tools, /aria-label="Traspasar a otro motor"/, 'el control de traspaso sigue siendo accesible');

  const store = read('src/app/store.ts');
  assert.match(bodyBetween(store, 'async pauseSession', 'async createSubsession'), /sessions\.pause\(numId\)/,
    'pauseSession debe llegar a sessions.pause');
  assert.match(bodyBetween(store, 'async handoffSession', 'async createProject'), /sessions\.handoff\(numId, targetEngine\)/,
    'handoffSession debe llegar a sessions.handoff');

  const ipc = read('src/ipc.ts');
  assert.match(ipc, /invoke<void>\('session_pause', \{ id \}\)/, 'contrato IPC session_pause');
  assert.match(ipc, /invoke<Session>\('session_handoff', \{ id, engine \}\)/, 'contrato IPC session_handoff');
});

test('CA-12 paridad · Atención: permisos y aprobaciones en Ajustes con deduplicación por requestId', () => {
  // Laguna: la deduplicación por requestId existe en el almacén, pero ninguna prueba la liga
  // a los botones que sustituyeron a Observar.
  const tools = read('src/next3/views/Tools.tsx');
  assert.match(tools, /pendingAttention\(\)\.length \|\| perms\(\)\.length/, 'Ajustes cuenta aprobaciones H4 y permisos pendientes');
  assert.match(tools, /controlActions\.open\(x\.status === 'uncertain' \? 'killswitch' : 'aprobaciones', appState\.activeProject\)/,
    'cada aprobación incierta/vigente abre Control H4 en su estado correspondiente');
  assert.match(tools, /appActions\.respondPermission\(sid, perm\.requestId, false, 'once'\)/, 'rechazo por requestId');
  assert.match(tools, /appActions\.respondPermission\(sid, perm\.requestId, true, 'session'\)/, 'permiso para la sesión por requestId');
  assert.match(tools, /appActions\.respondPermission\(sid, perm\.requestId, true, 'once'\)/, 'permiso único por requestId');

  const store = read('src/app/store.ts');
  assert.match(store, /if \(list\.some\(\(p\) => p\.requestId === perm\.requestId\)\) return list;/,
    'el almacén deduplica por requestId antes de publicar el permiso');
  assert.match(store, /sessions\.respond\(requestId, decision as/, 'la respuesta usa el requestId, no el índice');
  assert.match(store, /setAppState\('permissionsBySession', sid, \(prev\) => \(prev \?\? \[\]\)\.filter\(\(p\) => p\.requestId !== requestId\)\)/,
    'resolver retira el permiso por requestId');

  const next = read('src/next3/store.ts');
  assert.match(next, /requestId: m\.permission\.id/, 'la atención canónica porta el requestId para deduplicar');
});

test('CA-12 paridad · Equipo: Ajustes > Jev lee las mismas fuentes que la retirada', () => {
  // Laguna: ca12Retiradas solo acredita buildConsoleEquipoZone; aquí están el resto de
  // las fuentes de la fila Equipo (entorno, sandboxes, proveedores, en marcha y zona EQUIPO).
  const tools = read('src/next3/views/Tools.tsx');
  assert.match(tools, /appState\.nativeRuntime \? 'Nativo Tauri' : 'Navegador'/, 'entorno nativo o navegador');
  assert.match(tools, /appState\.h3Supervision\?\.sandbox\.available/, 'salud del sandbox sbx');
  assert.match(tools, /appState\.h3Supervision\?\.jevAutonomyMode/, 'autonomía de Jev');
  assert.match(tools, /appState\.localServices\.length/, 'servicios locales');
  assert.match(tools, /buildConsoleEquipoZone\(appState\.jevDecisions, appState\.contextManifests\)/, 'zona EQUIPO con el mismo contrato');
  assert.match(tools, /appState\.providersHealth/, 'salud de proveedores');
  assert.match(tools, /<For each=\{EXECUTION_PROVIDERS\}>/, 'catálogo de proveedores de ejecución');
  assert.match(tools, /data-console-zone="equipo"/, 'la zona EQUIPO sigue montada con su identificador');
  assert.match(tools, /En marcha en todos los proyectos/, 'sesiones en marcha visibles desde Ajustes');
});

// ── Tema Codex → Negro intenso (UX-34): fusionada en PR #222 ─────────────────────────────────────

test('CA-12 · Tema Codex retirado: sin consumidores de la superficie vieja y con los datos conservados', () => {
  const conexiones = read('src/next3/views/Conexiones.tsx');
  assert.doesNotMatch(conexiones, /Tema Codex|amoled|data-theme/i, 'Conexiones ya no alterna amoled/dark ni ofrece el interruptor');

  const palette = read('src/next3/views/Palette.tsx');
  assert.match(palette, /THEMES\.filter\(\(\[id\]\) => id !== a\.theme\(\)\)/, 'los comandos de tema salen del catálogo de tres temas');
  assert.doesNotMatch(palette, /Tema Codex|amoled/, 'sin comando «Tema Codex (AMOLED)»');

  // Comportamiento puro del traductor de valores guardados (aquí siempre; en Chromium solo si lo hay).
  assert.deepEqual(THEMES.map(([id]) => id), ['claro', 'noche', 'negro'], 'catálogo UX-34 de tres temas');
  assert.equal(THEMES[2][1], 'Negro intenso', 'tercera tarjeta');
  assert.equal(toThemeId('codex'), 'negro', 'guardado heredado codex → Negro intenso');
  assert.equal(toThemeId('amoled'), 'negro', 'guardado heredado amoled → Negro intenso');
  assert.equal(toThemeId('negro'), 'negro', 'guardado nuevo');
  assert.equal(toThemeId('light'), 'claro', 'light → Claro');
  assert.equal(toThemeId('dark'), 'noche', 'dark → Noche');
  assert.equal(toThemeId('turquesa'), 'claro', 'valor desconocido cae al fallback sin tocar lo guardado');
  assert.equal(toThemeId(null, 'noche'), 'noche', 'ausente cae al fallback');

  // Datos preservados: el núcleo sigue aceptando amoled y rescata codex/negro antes del esquema v1.
  const ui = read('src/ui/store.ts');
  assert.match(ui, /export type ThemeId = 'light' \| 'dark' \| 'amoled';/, 'el núcleo conserva amoled como tema válido');
  assert.match(ui, /VALID_THEMES = new Set<ThemeId>\(\['light', 'dark', 'amoled'\]\)/, 'VALID_THEMES no descarta el valor guardado');
  const app = read('src/app/store.ts');
  assert.match(app, /theme === 'codex' \|\| theme === 'negro' \? 'amoled' : null/, 'rescate codex/negro → amoled antes de migrar');
  const next = read('src/next3/store.ts');
  assert.match(next, /v === 'negro' \|\| v === 'amoled' \|\| v === 'codex' \? 'negro' : 'claro'/, 'fn3.theme heredado a Negro intenso');
  // Compatibilidad visual declarada en UX-34: la regla [data-fil=codex] no se retira.
  assert.match(read('src/next3/styles.css'), /\[data-fil=negro\], \[data-fil=codex\]/, 'regla de compatibilidad codex conservada');
});

// ── Ampliar → paneles libres (UX-39): fusionada en PR #223 ───────────────────────────────────────

test('CA-12 · Modo Ampliar retirado: sin layout wide persistido, divisor accesible y claves aditivas', () => {
  const desk = read('src/next3/views/Desk.tsx');
  assert.doesNotMatch(desk, /'wide'/, 'Desk no calcula layout wide');
  assert.doesNotMatch(desk, /Ampliar/, 'Desk no ofrece el botón Ampliar');
  assert.match(desk, /class="tool-gutter" role="separator" tabindex="0" aria-orientation="vertical"/, 'divisor accesible');
  assert.match(desk, /if \(a\.expanded\(\)\) a\.setExpanded\(false\);/, 'expanded heredado se normaliza a false');

  // Rutas guardadas: ninguna llamada de persistencia en src/ usa una clave de lo retirado.
  const conClaveRetirada = sourceFiles(join(ROOT, 'src')).filter((file) => {
    const texto = readFileSync(file, 'utf8');
    return /(?:setItem|getItem|removeItem|pref|keep)\([^)]*'(?:[^']*)(?:observar|expanded|wide)(?:[^']*)'/i.test(texto);
  });
  assert.deepEqual(conClaveRetirada.map((f) => f.slice(ROOT.length + 1).replace(/\\/g, '/')), [],
    'no debe existir clave persistida para la ruta retirada, el modo ampliado ni wide');

  // Claves nuevas: solo las dos de splits, aditivas y namespaced.
  const clavesNext3 = sourceFiles(join(ROOT, 'src')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/'(filigranas\.next3\.[^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(clavesNext3)].sort(), ['filigranas.next3.chatSplits.v1', 'filigranas.next3.toolSplit.v1'].sort(),
    'las únicas claves filigranas.next3 en src/ son las dos de splits');

  const splits = read('src/next3/data/chatSplits.ts');
  assert.match(splits, /SPLITS_KEY = 'filigranas\.next3\.chatSplits\.v1'/, 'clave de splits por proyecto');
  assert.match(splits, /TOOL_SPLIT_KEY = 'filigranas\.next3\.toolSplit\.v1'/, 'clave del ancho herramienta/chat');
  assert.match(splits, /setItem\(SPLITS_KEY, writeSplitStore\(raw\(\)\)\)/, 'la distribución se persiste bajo su clave');
  assert.match(desk, /localStorage\.setItem\(TOOL_SPLIT_KEY, String\(w\)\)/, 'el ancho se persiste bajo su clave');
  assert.match(read('src/ui/store.ts'), /'filigranas\.ui\.v1'/, 'la clave de preferencias del núcleo sigue viva');
});

// ── Regresión cubierta (condición CA-12) ─────────────────────────────────────────────────────────

test('CA-12 · regresión cubierta: cada retirada conserva su suite y el runner las incluye', () => {
  const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
  assert.match(pkg.scripts.test, /tests\/\*\.test\.ts/, 'pnpm test sigue recogiendo tests/*.test.ts');

  const suites = [
    'tests/ca12Retiradas.test.ts',
    'tests/observarRetiroFocusArchivarMontaje.test.ts',
    'tests/temaNegroIntenso.test.ts',
    'tests/splitsWorkspaceMontaje.test.ts',
    'tests/chatPanels.test.ts',
    'tests/pulso.test.ts',
  ];
  for (const suite of suites) {
    assert.ok(existsSync(join(ROOT, suite)), `${suite} debe existir`);
    assert.match(read(suite), /\btest\(/, `${suite} debe registrar al menos una prueba`);
  }

  // Las suites de montaje declaran su requisito de Chromium; por eso existe esta capa determinista.
  for (const suite of ['tests/observarRetiroFocusArchivarMontaje.test.ts', 'tests/temaNegroIntenso.test.ts', 'tests/splitsWorkspaceMontaje.test.ts']) {
    assert.match(read(suite), /skip: !hasChromium\(\)/, `${suite} debe omitirse sin Chromium, no fallar en silencio`);
  }
});
