import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, transformWithOxc } from 'vite';

// CA-12 / #171: el núcleo simulado (`src/mock.ts` + `@tauri-apps/api/mocks`)
// solo puede entrar por el bloque de arranque de `src/main.ts`. Este test
// compila y ejecuta ese bloque real (no compara texto fuente) y comprueba el
// artefacto de un build de producción de verdad.

const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const apertura = source.slice(source.indexOf('async function abrirPerfilNativo'), source.indexOf('if (import.meta.env.DEV && typeof window'));
const bloque = apertura + source.slice(source.indexOf('if (nativo) {'))
  // Costura de prueba: la constante de compilación y los imports dinámicos se
  // inyectan igual que `journalStartup.test.ts` inyecta `loadEvents`.
  .replaceAll('import.meta.env.DEV', 'dev')
  .replaceAll("await import('@tauri-apps/api/mocks')", 'await loadTauriMocks()')
  .replaceAll("await import('./mock')", 'await loadMock()');
const { code } = await transformWithOxc(bloque, 'main.ts', { target: 'esnext' });

function arranqueHost(nativo: boolean, dev: boolean, perfil = Promise.resolve()) {
  const llamadas: string[] = [];
  const errores: unknown[][] = [];
  const crearElemento = () => ({ textContent: '', append() {}, remove() {}, setAttribute() {} });
  const raiz = { ...crearElemento(), replaceChildren() {} };
  const args = {
    nativo,
    dev,
    loadTauriMocks: async () => {
      llamadas.push('tauri-mocks');
      return { mockWindows: (ventana: string) => { llamadas.push(`mockWindows:${ventana}`); } };
    },
    loadMock: async () => { llamadas.push('mock'); },
    api: { setRoot: async (ruta: string) => { llamadas.push(`setRoot:${ruta}`); } },
    invoke: async (cmd: string) => { llamadas.push(cmd); await perfil; },
    arrancar: async () => { llamadas.push('arrancar'); },
    appState: { platform: 'win' },
    RecuperarPerfil: ({ error }: { error?: string }) => { llamadas.push(`recuperacion:${error}`); },
    render: (componente: () => void) => componente(),
    document: { getElementById: () => raiz, createElement: crearElemento },
    console: { error: (...a: unknown[]) => { errores.push(a); } },
  };
  new Function(...Object.keys(args), code)(...Object.values(args));
  return { llamadas, errores, raiz };
}

async function drenar() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

test('nativo: espera el perfil y arranca sin cargar el núcleo simulado', async () => {
  let listo!: () => void;
  const h = arranqueHost(true, true, new Promise<void>(resolve => { listo = resolve; }));
  await drenar();
  assert.deepEqual(h.llamadas, ['profile_ready'], 'no monta el escritorio mientras se restaura');
  listo();
  await drenar();
  assert.deepEqual(h.llamadas, ['profile_ready', 'arrancar']);
  assert.deepEqual(h.errores, []);
  assert.equal(h.raiz.textContent, '');
});

test('nativo: si el perfil no abre, ofrece recuperación sin montar el escritorio', async () => {
  const h = arranqueHost(true, false, Promise.reject('base dañada'));
  await drenar();
  assert.deepEqual(h.llamadas, ['profile_ready', 'recuperacion:base dañada']);
});

test('desarrollo en navegador: mantiene el núcleo simulado y su flujo', async () => {
  const h = arranqueHost(false, true);
  await drenar();
  assert.deepEqual(h.llamadas, ['tauri-mocks', 'mock', 'mockWindows:main', 'setRoot:/Users/demo/repositorios', 'arrancar']);
  assert.deepEqual(h.errores, []);
  assert.equal(h.raiz.textContent, '', 'el modo desarrollo no muestra el mensaje de producción');
});

test('producción en navegador: no simula, no arranca y muestra un mensaje mínimo', async () => {
  const h = arranqueHost(false, false);
  await drenar();
  assert.deepEqual(h.llamadas, [], 'ninguna carga del mock, ningún setRoot ni arranque');
  assert.equal(h.errores.length, 1);
  assert.match(String(h.errores[0][0]), /^\[Filigranas\] .+aplicación nativa/);
  assert.match(h.raiz.textContent, /aplicación nativa/);
});

// Marcadores que el build anterior a la barrera (base b3be122) sí empaquetaba:
// la raíz ficticia, las entradas de `@tauri-apps/api/mocks` y un fixture de
// `src/mock.ts`.
const MARCADORES = ['Users/demo/repositorios', 'mockWindows', 'mockIPC', 'bitacola/src/lib/queue.ts'];

test('el build de producción no empaqueta el núcleo simulado ni sus fixtures', async () => {
  const salida = await mkdtemp(join(tmpdir(), 'filigranas-mock-produccion-'));
  await build({ root: '.', logLevel: 'warn', build: { outDir: salida, emptyOutDir: true } });

  // Control positivo: el artefacto existe y es la aplicación real, no un build vacío.
  const html = readFileSync(join(salida, 'index.html'), 'utf8');
  assert.match(html, /Filigranas/);
  const emitidos = readdirSync(salida, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(js|css|html|svg|json|txt)$/.test(f));
  assert.ok(emitidos.some((f) => f.endsWith('.js') && readFileSync(join(salida, f), 'utf8').length > 100_000), 'el bundle de la aplicación está presente');

  for (const rel of emitidos) {
    const contenido = readFileSync(join(salida, rel), 'utf8');
    for (const marcador of MARCADORES) {
      assert.ok(!contenido.includes(marcador), `${rel} no debe contener "${marcador}"`);
    }
  }
});
