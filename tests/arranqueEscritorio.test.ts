import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';

// #302 · RF-30: el escritorio se pinta en cuanto se conocen los proyectos y el
// activo (`get_workspace`, ~5 ms). La segunda fase (inicio, proveedores y estado
// del proyecto activo) tarda cientos de ms en Windows y no debe retrasarlo.
// Como `mockProduccion.test.ts`, compila y ejecuta la función real `arrancar()`
// de `src/main.ts` con sus dependencias inyectadas; no compara texto fuente.

const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const inicio = source.indexOf('let disposeApp');
const fin = source.indexOf('export { iniciarDiarios }');
assert.ok(inicio > 0 && fin > inicio, 'main.ts conserva el bloque de arranque');
const bloque = source.slice(inicio, fin).replace('export async function arrancar', 'async function arrancar') + '\nreturn arrancar;';
const { code } = await transformWithOxc(bloque, 'main.ts', { target: 'esnext' });

interface Control { soltar: () => void; rechazar: (e: unknown) => void }

function host(opciones: { base?: { paths: string[]; active: string | null } | null; baseFalla?: boolean } = {}) {
  const orden: string[] = [];
  const errores: unknown[][] = [];
  const control = {} as Control;
  const appActions = {
    loadWorkspaceBase: async () => {
      orden.push('base');
      if (opciones.baseFalla) throw new Error('sin núcleo');
      return opciones.base === undefined ? { paths: ['/p/a'], active: '/p/a' } : opciones.base;
    },
    loadWorkspaceDetails: (base: unknown) => {
      orden.push('detalles:' + JSON.stringify(base));
      return new Promise<void>((ok, ko) => { control.soltar = () => { orden.push('detalles:fin'); ok(); }; control.rechazar = ko; });
    },
  };
  const next = { ready: () => true, boot: async () => { orden.push('boot'); } };
  const deps = {
    document: { getElementById: () => ({ innerHTML: '' }) },
    createApp: () => next,
    RealBackend: class {},
    render: () => () => {},
    Show: () => null,
    Desk: () => null,
    ControlSurface: () => null,
    startEventHub: async () => { orden.push('eventos'); return () => {}; },
    appActions,
    installTerminals: () => { orden.push('terminales'); },
    runPatches: () => { orden.push('parches'); return () => {}; },
    instalarSonido: () => () => {},
    console: { error: (...a: unknown[]) => { errores.push(a); } },
  };
  const arrancar = new Function(...Object.keys(deps), code)(...Object.values(deps)) as () => Promise<void>;
  return { arrancar, orden, errores, control };
}

const drenar = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test('#302: el escritorio arranca (boot) sin esperar a la segunda fase', async () => {
  const h = host();
  const fin = h.arrancar();
  await drenar();
  assert.deepEqual(h.orden, ['eventos', 'base', 'detalles:{"paths":["/p/a"],"active":"/p/a"}', 'boot', 'terminales', 'parches'],
    'boot, terminal y parches llegan con la segunda fase aún en curso');
  // Terminal y parches no esperan a la segunda fase (si se colgara, faltarían).
  assert.deepEqual(h.orden.slice(4), ['terminales', 'parches']);
  h.control.soltar();
  await fin;
  assert.deepEqual(h.orden.slice(6), ['detalles:fin']);
  assert.deepEqual(h.errores, []);
});

test('#302: si la segunda fase falla, se registra y el arranque termina', async () => {
  const h = host();
  const fin = h.arrancar();
  await drenar();
  h.control.rechazar(new Error('git no responde'));
  await fin;
  assert.deepEqual(h.orden, ['eventos', 'base', 'detalles:{"paths":["/p/a"],"active":"/p/a"}', 'boot', 'terminales', 'parches']);
  assert.equal(h.errores.length, 1, 'el fallo se registra');
  assert.match(String(h.errores[0][1]), /git no responde/);
});

test('#302: sin espacio de trabajo (o con error) se pinta igual y no hay segunda fase', async () => {
  for (const opciones of [{ base: null }, { baseFalla: true }]) {
    const h = host(opciones);
    await h.arrancar();
    assert.deepEqual(h.orden, ['eventos', 'base', 'boot', 'terminales', 'parches'], JSON.stringify(opciones));
    assert.equal(h.errores.length, opciones.baseFalla ? 1 : 0);
  }
});
