import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// CA-12 / #175 / #170: comprobaciones deterministas de las retiradas auditadas.
// No compila Rust, no abre perfiles reales y no depende de Chromium.

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const rel = (p: string) => relative(ROOT, p).split(sep).join('/');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const SOURCE_EXT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'target', 'coverage']);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && SOURCE_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

/** Archivos con código que pueden importar. Se excluye este test para no inventariarse a sí mismo. */
const CODE_FILES = [
  ...walk(join(ROOT, 'src')),
  ...walk(join(ROOT, 'tests')),
  ...walk(join(ROOT, 'scripts')),
].filter((file) => rel(file) !== 'tests/ca12Retiradas.test.ts');

const SPECIFIER_RE = /\b(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;

/** Resuelve solo especificadores relativos y devuelve la ruta relativa al repositorio. */
function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    `${base}.cts`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return rel(candidate);
    } catch {
      // Siguiente candidato.
    }
  }
  return null;
}

test('README: Coolify y Cloudflare vigentes; Dokploy solo como legado', () => {
  const readme = read('README.md');
  assert.match(readme, /Coolify/, 'el README debe citar Coolify');
  assert.match(readme, /Cloudflare/, 'el README debe citar Cloudflare');
  assert.doesNotMatch(readme, /conexiones con Dokploy/i, 'Dokploy no puede presentarse como conexión vigente');

  const lineas = readme.split(/\r?\n/);
  const dokploy = lineas
    .map((line, index) => ({ line, numero: index + 1 }))
    .filter(({ line }) => /dokploy/i.test(line));

  assert.ok(
    dokploy.some(({ line }) => /(histór|legad|migrac|anterior|conserv)/i.test(line)),
    'el README debe mencionar Dokploy solo como historia/migración',
  );
  for (const { line, numero } of dokploy) {
    assert.match(
      line,
      /(histór|legad|migrac|anterior|conserv)/i,
      `README.md:${numero} presenta Dokploy sin contexto histórico: ${line}`,
    );
  }
});

test('src/main.ts no importa mock ni demo de forma estática', () => {
  const main = read('src/main.ts');
  // Import estático con o sin binding, incluido `import type`; no casa con `await import(...)`.
  const importEstatico = /^\s*import\s+(?:type\s+)?(?:[^;]*?\sfrom\s+)?['"][^'"]*(?:\/)?(?:mock|demo)(?:\.ts)?['"]/m;
  assert.doesNotMatch(main, importEstatico, 'src/main.ts no debe tener imports estáticos de mock/demo');
  assert.match(main, /import\.meta\.env\.DEV/, 'la barrera DEV debe seguir presente');
  assert.match(main, /await import\('\.\/mock'\)/, 'el mock solo debe entrar por el import dinámico de desarrollo');
});

test('inventario real de importadores de src/mock.ts y src/next3/data/demo.ts', () => {
  const objetivos = new Set(['src/mock.ts', 'src/next3/data/demo.ts']);
  const encontrados = new Map<string, Set<string>>([...objetivos].map((t) => [t, new Set<string>()]));

  for (const archivo of CODE_FILES) {
    const texto = readFileSync(archivo, 'utf8');
    for (const match of texto.matchAll(SPECIFIER_RE)) {
      const destino = resolveSpecifier(archivo, match[1]);
      if (destino && objetivos.has(destino)) encontrados.get(destino)!.add(rel(archivo));
    }
  }

  const actual = Object.fromEntries(
    [...encontrados.entries()].map(([destino, importadores]) => [destino, [...importadores].sort()]),
  );

  assert.deepEqual(actual, {
    'src/mock.ts': ['src/main.ts'],
    'src/next3/data/demo.ts': ['src/next3/data/backend.ts'],
  });
});

test('demo.ts queda aislado: backend.ts solo se importa como tipo y DemoBackend no se instancia', () => {
  const backend = 'src/next3/data/backend.ts';
  const importadores: { archivo: string; soloTipo: boolean }[] = [];
  const importRe = /import\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g;

  for (const archivo of CODE_FILES) {
    const texto = readFileSync(archivo, 'utf8');
    for (const match of texto.matchAll(importRe)) {
      if (resolveSpecifier(archivo, match[2]) === backend) {
        importadores.push({ archivo: rel(archivo), soloTipo: Boolean(match[1]) });
      }
    }
  }

  assert.deepEqual(importadores.filter((x) => !x.soloTipo), [], 'backend.ts no puede tener importadores de runtime');
  const fuenteBackend = read(backend);
  assert.equal((fuenteBackend.match(/\bnew\s+DemoBackend\b/g) ?? []).length, 0, 'DemoBackend no debe instanciarse');
});

test('dist/ no contiene chunks mock después del build', {
  skip: !existsSync(join(ROOT, 'dist')) ? 'dist/ no existe; ejecuta pnpm build' : false,
}, () => {
  assert.ok(existsSync(join(ROOT, 'dist', 'index.html')), 'dist/index.html debe existir para que la comprobación no sea vacía');
  const archivos = readdirSync(join(ROOT, 'dist'), { recursive: true, encoding: 'utf8' });
  // Normaliza separadores: en Windows `readdirSync` devuelve `assets\mock-*.js`.
  const chunks = archivos
    .map((archivo) => archivo.replace(/\\/g, '/'))
    .filter((archivo) => /(^|\/)(?:mock|mocks)-[^/]*\.js$/.test(archivo));
  assert.deepEqual(chunks, [], `dist/ no debe emitir chunks mock: ${chunks.join(', ')}`);
});

test('la auditoría CA-12 documenta paridad, claves y DEC-01..DEC-10', () => {
  const doc = read('docs/validacion-v41/auditoria-retiradas-ca12.md');
  for (const ancla of [
    'Equipo',
    'Jev',
    'Sesiones',
    'Detener todo',
    'Pausa global',
    'filigranas.ui.v1',
    'filigranas.next3.toolSplit.v1',
    'filigranas.next3.chatSplits.v1',
    'dokploy_links',
    'dokploy_deployments',
    'dokploy_approvals',
    'coolify_links',
    'cloudflare_zones',
  ]) {
    assert.ok(doc.includes(ancla), `la auditoría debe mencionar ${ancla}`);
  }
  for (let i = 1; i <= 10; i++) {
    const id = `DEC-${String(i).padStart(2, '0')}`;
    assert.ok(doc.includes(id), `la auditoría debe incluir ${id}`);
  }
});

test('RF-10 / CA-12: pantalla Observar retirada sin consumidores y paridad real en Pulso y Ajustes', () => {
  assert.equal(existsSync(join(ROOT, 'src/next3/views/Observar.tsx')), false, 'Observar.tsx debe haberse eliminado');

  const desk = read('src/next3/views/Desk.tsx');
  assert.doesNotMatch(desk, /ObservarReal|from '\.\/Observar'/, 'Desk.tsx no debe importar Observar');
  assert.doesNotMatch(desk, /\{\s*id:\s*'observar'/, 'Desk.tsx no debe registrar observar en TOOLS');
  assert.match(desk, /raw === 'observar' \? 'ajustes' : raw/, 'Desk.tsx debe resolver estado heredado observar hacia ajustes');

  const palette = read('src/next3/views/Palette.tsx');
  assert.doesNotMatch(palette, /\['observar'/, 'Palette.tsx no debe listar observar en TOOLS');

  const simple = read('src/next3/views/Simple.tsx');
  assert.doesNotMatch(simple, /export function Observar\b/, 'Simple.tsx no debe exportar Observar demo');

  const tools = read('src/next3/views/Tools.tsx');
  assert.doesNotMatch(tools, /Abrir en Observar/, 'Tools.tsx no debe conservar el botón Abrir en Observar');
  assert.match(tools, /jevMando\.fijarModo/, 'Ajustes > Jev debe exponer modo de orquestación inline');
  assert.match(tools, /buildConsoleEquipoZone/, 'Ajustes > Jev debe conservar la zona EQUIPO');
  assert.match(tools, /appActions\.toggleHalt/, 'Ajustes > Jev debe conservar Detener todo');
  assert.match(tools, /controlActions\.togglePause/, 'Ajustes > Jev debe conservar pausa global de automatizaciones');

  const pulso = read('src/next3/views/Pulso.tsx');
  assert.match(pulso, /controlActions\.toggle\(appState\.activeProject\)/, 'Pulso abre Control');
  assert.doesNotMatch(pulso, /appActions\.toggleHalt|controlActions\.togglePause/, 'la columna ofrece una sola entrada');
  const control = read('src/app/control/ControlSurface.tsx');
  assert.match(control, /controlActions\.stopEverything/, 'Control ofrece Detener todo');
  assert.match(control, /controlActions\.setAutomationsEnabled/, 'Control ofrece pausa global de automatizaciones');

  const srcFiles = walk(join(ROOT, 'src'));
  const consumidores = srcFiles
    .filter((f) => /ObservarReal|views\/Observar/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(consumidores, [], `no deben quedar importadores de ObservarReal en src/: ${consumidores.join(', ')}`);
});
