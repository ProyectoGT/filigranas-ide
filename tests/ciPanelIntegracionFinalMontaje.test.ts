import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CheckRunItem, RepoPulls } from '../src/ipc.ts';
import {
  ETIQUETA_FILTRO,
  causaNoConfigurado,
  clasificarCheck,
  contarChecks,
  desfaseChecks,
  elegirPr,
  estadoCi,
  ejecucionesParaReejecutar,
  etiquetaCheck,
  etiquetaEstadoChecks,
  filtrarChecks,
  formatoErrorCi,
  guardarReejecucion,
  horaConsulta,
  idsCheck,
  proyectarResumenPull,
  redactarLog,
  shaCorto,
  urlSegura,
} from '../src/next3/data/ciEstado.ts';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';
// Los casos autónomos siguientes se conservan de PR267 (5c203bd), con su contenido original.

const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4';
const SHA_B = 'b1b2c3d4e5f60718293a4b5c6d7e8f90b1b2c3d4';

const check = (patch: Partial<CheckRunItem> = {}): CheckRunItem => ({
  name: 'check',
  status: 'COMPLETED',
  conclusion: null,
  workflow: null,
  url: null,
  jobId: null,
  runId: null,
  ...patch,
});

const pull = (patch: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: 7,
  title: 'PR de prueba',
  url: 'https://github.com/org/repo/pull/7',
  state: 'OPEN',
  isDraft: false,
  branch: 'ide/prueba',
  base: 'main',
  headOid: SHA_A,
  author: 'octocat',
  updatedAt: '2026-12-14T10:00:00Z',
  mergedAt: null,
  mergeCommitOid: null,
  reviewDecision: null,
  mergeState: 'BLOCKED',
  checksPassed: 0,
  checksFailed: 0,
  checksPending: 0,
  checksState: 'unknown',
  ...patch,
});

const vacio = (patch: Partial<RepoPulls> = {}): RepoPulls => ({
  repository: 'org/repo',
  authenticated: true,
  error: null,
  fetchedAt: 0,
  pulls: [],
  ...patch,
});

test('ciEstado: la máquina de estados separa error, no conectado, vacío y listo', () => {
  assert.equal(estadoCi({ project: '/p', cargando: true, error: null, repo: null }), 'loading');
  assert.equal(estadoCi({ project: '/p', cargando: false, error: 'gh: timeout', repo: null }), 'error');
  // Un error del backend con sesión activa es un error, no un repositorio sin PR.
  assert.equal(
    estadoCi({ project: '/p', cargando: false, error: null, repo: vacio({ error: 'github_network_uncertain: fallo de red' }) }),
    'error',
  );
  assert.equal(
    estadoCi({ project: '/p', cargando: false, error: null, repo: vacio({ authenticated: false, error: 'github_auth_required: …' }) }),
    'unconfigured',
  );
  assert.equal(
    estadoCi({ project: '/p', cargando: false, error: null, repo: vacio({ repository: null, error: 'sin remoto' }) }),
    'unconfigured',
  );
  assert.equal(estadoCi({ project: '/p', cargando: false, error: null, repo: vacio() }), 'empty');
  assert.equal(estadoCi({ project: '/p', cargando: false, error: null, repo: vacio({ pulls: [pull() as never] }) }), 'ready');
  assert.equal(estadoCi({ project: '', cargando: false, error: null, repo: null }), 'unconfigured');
  // Un fallo de lectura manda sobre los datos anteriores: no se muestran como si estuvieran al día.
  assert.equal(estadoCi({ project: '/p', cargando: false, error: 'fallo', repo: vacio({ pulls: [pull() as never] }) }), 'error');

  assert.deepEqual(causaNoConfigurado('', null), {
    titulo: 'Sin proyecto activo',
    detalle: 'Selecciona un proyecto para consultar el estado de su CI.',
  });
  assert.deepEqual(causaNoConfigurado('/p', vacio({ repository: null, error: 'Sin remoto de GitHub.' })), {
    titulo: 'Sin repositorio de GitHub',
    detalle: 'Sin remoto de GitHub.',
  });
  assert.deepEqual(causaNoConfigurado('/p', vacio({ repository: 'org/repo', authenticated: false })), {
    titulo: 'GitHub no está conectado',
    detalle: 'Inicia sesión con GitHub para consultar las pull requests y sus checks.',
  });
});

test('ciEstado: conteo real de checks por veredicto, filtros y resumen saneado del listado', () => {
  const checks = [
    check({ name: 'build', conclusion: 'SUCCESS' }),
    check({ name: 'skip', conclusion: 'SKIPPED' }),
    check({ name: 'test', conclusion: 'FAILURE' }),
    check({ name: 'e2e', status: 'IN_PROGRESS' }),
    check({ name: 'old', status: 'FAILURE' }),
    check({ name: 'weird', status: 'QUEUED' }),
  ];
  assert.deepEqual(clasificarCheck(check({ conclusion: 'success' })), 'passed');
  assert.deepEqual(clasificarCheck(check({ status: 'TIMED_OUT', conclusion: '' })), 'failed');
  assert.deepEqual(clasificarCheck(check({ status: '', conclusion: null })), 'pending');
  assert.deepEqual(contarChecks(checks), { passed: 2, failed: 2, pending: 2, state: 'failure' });
  assert.deepEqual(contarChecks(undefined), { passed: 0, failed: 0, pending: 0, state: 'unknown' });
  assert.equal(contarChecks([check({ conclusion: 'SUCCESS' }), check()]).state, 'pending');
  assert.equal(contarChecks([check({ conclusion: 'SUCCESS' })]).state, 'success');
  assert.deepEqual(filtrarChecks(checks, 'failed').map(c => c.name), ['test', 'old']);
  assert.deepEqual(filtrarChecks(checks, 'pending').map(c => c.name), ['e2e', 'weird']);
  assert.equal(filtrarChecks(checks, 'all').length, 6);

  // El listado sólo trae totales: se sanean y el estado nunca oculta un fallo declarado.
  assert.deepEqual(proyectarResumenPull({ checksPassed: 3, checksFailed: 2, checksPending: 1, checksState: 'failure' }), {
    passed: 3,
    failed: 2,
    pending: 1,
    state: 'failure',
  });
  assert.deepEqual(
    proyectarResumenPull({ checksPassed: 3, checksFailed: Number.NaN, checksPending: -1, checksState: 'FAILURE' }),
    { passed: 3, failed: 0, pending: 0, state: 'failure' },
  );
  assert.deepEqual(proyectarResumenPull({ checksPassed: 0, checksFailed: 2, checksPending: 0, checksState: 'success' }), {
    passed: 0,
    failed: 2,
    pending: 0,
    state: 'failure',
  });
  assert.deepEqual(proyectarResumenPull({ checksPassed: 1, checksFailed: 0, checksPending: 0, checksState: 'pending' }), {
    passed: 1,
    failed: 0,
    pending: 0,
    state: 'pending',
  });
  assert.deepEqual(proyectarResumenPull({ checksPassed: 0, checksFailed: 0, checksPending: 0, checksState: 'raro' }), {
    passed: 0,
    failed: 0,
    pending: 0,
    state: 'unknown',
  });
});

test('ciEstado: PR que se consulta por defecto y posible desfase con el checkout local', () => {
  const lista = [
    pull({ number: 4, state: 'MERGED' }) as never,
    pull({ number: 7 }) as never,
    pull({ number: 9, isDraft: true }) as never,
  ];
  assert.equal(elegirPr(lista, { actual: null, inicial: null }), 7, 'prefiere la primera PR abierta que no es borrador');
  assert.equal(elegirPr(lista, { actual: 4, inicial: null }), 4, 'conserva la que ya se miraba');
  assert.equal(elegirPr(lista, { actual: 7, inicial: 9 }), 7, 'la selección actual manda sobre la inicial');
  assert.equal(elegirPr(lista, { actual: null, inicial: 31 }), 31, 'la PR pedida se consulta aunque no esté en el listado');
  assert.equal(elegirPr([], { actual: 7, inicial: 7 }), 7);
  assert.equal(elegirPr([], { actual: 7, inicial: null }), null);
  assert.equal(elegirPr([pull({ number: 4, state: 'MERGED' })], { actual: null, inicial: null }), 4, 'sin abiertas, la primera');
  assert.equal(elegirPr(null, { actual: null, inicial: null }), null);

  const base = { localAhead: 0, localBehind: 0, localExists: true, headOid: SHA_A };
  assert.deepEqual(desfaseChecks(base), { desfasado: false, conocido: true, motivos: [] });
  assert.equal(desfaseChecks(base, SHA_A).desfasado, false, 'mismo SHA en listado y detalle');
  assert.deepEqual(desfaseChecks({ ...base, localAhead: 2 }).motivos, [
    'La rama local tiene 2 commits sin publicar que no están en el SHA de la PR.',
  ]);
  assert.deepEqual(desfaseChecks({ ...base, localBehind: 1 }).motivos, [
    'La rama local está 1 commit por detrás del SHA de la PR.',
  ]);
  assert.equal(desfaseChecks({ ...base, localAhead: 1, localBehind: 2 }).motivos.length, 2);
  assert.deepEqual(desfaseChecks(base, SHA_B).motivos, ['El SHA de la PR cambió desde el listado (b1b2c3d → a1b2c3d).']);
  // Divergencia que el backend no pudo calcular: se dice, no se supone cero.
  const desconocida = desfaseChecks({ ...base, localDivergenceKnown: false });
  assert.equal(desconocida.conocido, false);
  assert.equal(desconocida.desfasado, true);
  assert.match(desconocida.motivos[0], /no está en el clon local/);
  // Sin rama local homónima no hay nada que comparar: no se avisa de un desfase inexistente.
  assert.deepEqual(desfaseChecks({ ...base, localExists: false, localDivergenceKnown: false }), {
    desfasado: false,
    conocido: false,
    motivos: [],
  });
  assert.equal(desfaseChecks({ ...base, localAhead: Number.NaN }).desfasado, false);
});

test('ciEstado: runId y jobId reales por check y URLs externas saneadas', () => {
  assert.deepEqual(idsCheck(check({ jobId: 45, runId: 12 })), { runId: 12, jobId: 45 });
  assert.deepEqual(
    idsCheck(check({ jobId: 45, runId: 12, url: 'https://github.com/o/r/actions/runs/99/job/98' })),
    { runId: 12, jobId: 45 },
    'los campos numéricos mandan sobre la URL',
  );
  assert.deepEqual(idsCheck(check({ url: 'https://github.com/o/r/actions/runs/5001/job/70012?check_suite_focus=true' })), {
    runId: 5001,
    jobId: 70012,
  });
  assert.deepEqual(idsCheck(check({ url: 'https://github.com/o/r/actions/runs/5004/job/70041', jobId: 0, runId: -3 })), {
    runId: 5004,
    jobId: 70041,
  }, 'los ids inválidos se completan desde la URL');
  assert.deepEqual(idsCheck(check({ url: 'https://github.com/o/r/actions/runs/5001' })), { runId: 5001, jobId: null });
  assert.deepEqual(idsCheck(check({ url: 'javascript:alert(1)//actions/runs/5/job/6' })), { runId: null, jobId: null });
  assert.deepEqual(idsCheck(check({ url: 'https://example.com/status/abc' })), { runId: null, jobId: null });

  assert.equal(urlSegura('https://github.com/o/r/actions/runs/1'), 'https://github.com/o/r/actions/runs/1');
  assert.equal(urlSegura('  HTTP://example.com/a  '), 'http://example.com/a');
  for (const mala of [
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'java\tscript:alert(1)',
    '//evil.example/x',
    '/relativa',
    '#ancla',
    'https://a b/',
    'https://example.com/"onmouseover="x',
    '',
    '   ',
    null,
    undefined,
    42,
  ]) {
    assert.equal(urlSegura(mala), null, `debe rechazar: ${String(mala)}`);
  }
});

test('ciEstado: redacción de posibles secretos en logs remotos conservando untrusted y truncated', () => {
  const r = redactarLog({
    content: [
      'ok line',
      'TOKEN=ghp_secret123456',
      'gho_abcdefghijklmnopqrstuvwxyz0123456789 github_pat_ABCDEFGHIJabcdefghij_0123456789',
      'Authorization: Bearer abc.def.ghi',
      'OPENAI=sk-abcdefghijklmnopqrstuvwxyz0123456789',
      'AWS=AKIAIOSFODNN7EXAMPLE',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----',
      'task-12345678 desk-abcdefgh risk-assessment-report',
    ].join('\n'),
    truncated: false,
    untrusted: true,
  });
  assert.equal(r.untrusted, true);
  assert.equal(r.truncated, false);
  assert.equal(r.inicioOmitido, false);
  assert.ok(r.content.includes('ok line'), 'conserva las líneas sin secretos');
  assert.ok(r.content.includes('TOKEN=[token redactado]'));
  assert.ok(r.content.includes('Authorization: Bearer [redactado]'), 'conserva el esquema y oculta el secreto');
  assert.ok(r.content.includes('[clave privada redactada]'));
  assert.ok(r.content.includes('task-12345678 desk-abcdefgh risk-assessment-report'), 'no redacta palabras que sólo se parecen');
  for (const secreto of ['secret123456', 'abcdefghijklmnopqrstuvwxyz0123456789', 'abcdefghij_0123456789', 'abc.def.ghi', 'IOSFODNN7EXAMPLE', 'MIIabc']) {
    assert.ok(!r.content.includes(secreto), `no debe conservar ${secreto}`);
  }
  assert.equal(r.redacciones, 7);

  // Un bloque de clave cortado por el final del log también se oculta entero.
  const pem = redactarLog({ content: 'inicio\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3Blbmdzc2g', truncated: true, untrusted: false });
  assert.ok(pem.content.endsWith('\n[clave privada redactada]'));
  assert.ok(!pem.content.includes('inicio'), 'la primera línea truncada también se omite en un PEM');
  assert.equal(pem.untrusted, false, 'untrusted se conserva tal cual llega');

  // Caracteres de control, secuencias ANSI y marcas bidi no llegan a la vista.
  const limpio = redactarLog({ content: '\u001b[31mred\u001b[0m\r\nnext\u0000\u202Espoof', truncated: false, untrusted: true });
  assert.equal(limpio.content, 'red\nnextspoof');

  assert.deepEqual(redactarLog(null), { content: '', untrusted: false, truncated: false, redacciones: 0, inicioOmitido: false });
  assert.deepEqual(redactarLog({ content: 42 as unknown as string, truncated: 'sí' as unknown as boolean, untrusted: 1 as unknown as boolean }), {
    content: '',
    untrusted: false,
    truncated: false,
    redacciones: 0,
    inicioOmitido: false,
  });
});

test('ciEstado: oculta credenciales por asignación y todos los prefijos exigidos, incluso cortos', () => {
  for (const secreto of ['ghp_a', 'gho_a', 'ghu_a', 'ghr_a', 'ghs_a', 'sk-a']) {
    assert.ok(!redactarLog({ content: secreto, truncated: false, untrusted: true }).content.includes(secreto));
  }
  const r = redactarLog({
    content: 'token=opaco123&password="dos palabras"\nPASSWORD=otra-clave token=abc Bearer xy',
    truncated: false, untrusted: true,
  });
  for (const secreto of ['opaco123', 'dos palabras', 'otra-clave', 'abc', 'xy']) assert.ok(!r.content.includes(secreto));
  assert.equal(r.redacciones, 5);
  for (const content of ['password="valor cortado', "token='valor cortado", 'password=[opaco]']) {
    assert.ok(!redactarLog({ content, truncated: false, untrusted: true }).content.includes(content.split('=')[1]));
  }
});

test('ciEstado: un log truncado no muestra su primera línea, que es un fragmento', () => {
  // El backend conserva el final del log: la primera línea empieza a mitad de una línea real
  // y puede ser el resto de un token cuyo prefijo (y por tanto su detección) se quedó fuera.
  const t = redactarLog({ content: `cret123456\nTOKEN=ghp_secret123456\nerror: test failed\n`, truncated: true, untrusted: true });
  assert.equal(t.truncated, true);
  assert.equal(t.inicioOmitido, true);
  assert.ok(!t.content.includes('cret123456'), 'el fragmento sin prefijo no puede llegar a la vista');
  assert.ok(!t.content.includes('ghp_secret123456'), 'el token completo se redacta igual');
  assert.ok(t.content.includes('error: test failed'), 'el resto del log se conserva');

  const unica = redactarLog({ content: 'cret123456', truncated: true, untrusted: true });
  assert.equal(unica.inicioOmitido, true);
  assert.equal(unica.content.includes('cret123456'), false);

  const entero = redactarLog({ content: 'primera línea completa\nsegunda', truncated: false, untrusted: true });
  assert.equal(entero.inicioOmitido, false);
  assert.ok(entero.content.startsWith('primera línea completa\nsegunda'), 'sin truncamiento no se quita nada');
});

test('ciEstado: guardia de reejecución sin doble disparo ni runId inválido', () => {
  const checks = [
    check({ name: 'a', conclusion: 'FAILURE', runId: 5001, jobId: 1 }),
    check({ name: 'b', conclusion: 'FAILURE', runId: 5001, jobId: 2 }),
    check({ name: 'c', conclusion: 'FAILURE', url: 'https://github.com/o/r/actions/runs/5004/job/3' }),
    check({ name: 'd', conclusion: 'SUCCESS', runId: 5002, jobId: 4 }),
    check({ name: 'e', conclusion: 'FAILURE', jobId: 9 }),
  ];
  assert.deepEqual(ejecucionesParaReejecutar(checks, true), { runIds: [5001, 5004], sinRunId: 1 });
  assert.deepEqual(guardarReejecucion({ busy: false, checks, failedOnly: true }), { ok: true, runIds: [5001, 5004], sinRunId: 1 });
  assert.deepEqual(guardarReejecucion({ busy: false, checks, failedOnly: false }), {
    ok: true,
    runIds: [5001, 5004, 5002],
    sinRunId: 1,
  });
  assert.match(
    (() => {
      const g = guardarReejecucion({ busy: true, checks, failedOnly: true });
      return g.ok ? '' : g.motivo;
    })(),
    /en curso/,
    'con una reejecución en vuelo no se lanza otra',
  );
  const sinFallidos = guardarReejecucion({ busy: false, checks: [check({ conclusion: 'SUCCESS', runId: 1 })], failedOnly: true });
  assert.equal(sinFallidos.ok, false);
  if (!sinFallidos.ok) assert.match(sinFallidos.motivo, /No hay checks fallidos/);
  const sinRun = guardarReejecucion({ busy: false, checks: [check({ conclusion: 'FAILURE', jobId: 9 })], failedOnly: true });
  assert.equal(sinRun.ok, false);
  if (!sinRun.ok) assert.match(sinRun.motivo, /runId/);
  const vacioChecks = guardarReejecucion({ busy: false, checks: [], failedOnly: false });
  assert.equal(vacioChecks.ok, false);
  if (!vacioChecks.ok) assert.match(vacioChecks.motivo, /aún no tiene checks/);
  assert.equal(guardarReejecucion({ busy: false, checks: undefined, failedOnly: false }).ok, false);
});

test('ciEstado: etiquetas con glifo y texto, SHA corto, errores y hora', () => {
  assert.deepEqual(ETIQUETA_FILTRO, { all: 'Todos', failed: 'Fallidos', pending: 'Pendientes', passed: 'Correctos' });
  assert.deepEqual(etiquetaCheck('failed'), { etiqueta: 'Fallido', glifo: '✕', tono: 'bad' });
  assert.deepEqual(etiquetaCheck('pending'), { etiqueta: 'Pendiente', glifo: '○', tono: 'warn' });
  assert.deepEqual(etiquetaCheck('passed'), { etiqueta: 'Correcto', glifo: '✓', tono: 'ok' });
  assert.equal(etiquetaEstadoChecks('failure').tono, 'bad');
  assert.equal(etiquetaEstadoChecks('unknown').glifo, '?');

  assert.equal(shaCorto(SHA_A), 'a1b2c3d');
  assert.equal(shaCorto('abc'), 'abc');
  assert.equal(shaCorto(''), '');
  assert.equal(shaCorto(null), '');

  assert.equal(formatoErrorCi(new Error('  fallo real  '), 'respaldo'), 'fallo real');
  assert.equal(formatoErrorCi('error plano', 'respaldo'), 'error plano');
  assert.equal(formatoErrorCi({ message: 'desde objeto' }, 'respaldo'), 'desde objeto');
  assert.equal(formatoErrorCi({ message: '   ' }, 'respaldo'), 'respaldo');
  assert.equal(formatoErrorCi(null, 'respaldo'), 'respaldo');
  assert.equal(formatoErrorCi(undefined, 'respaldo'), 'respaldo');

  assert.equal(horaConsulta(0), null);
  assert.equal(horaConsulta(-1), null);
  assert.equal(horaConsulta('ahora'), null);
  assert.match(horaConsulta(1_700_000_000) ?? '', /\d{2}:\d{2}/);
  assert.match(horaConsulta(1_700_000_000_000) ?? '', /\d{2}:\d{2}/);
});

const HARNESS_TSX = `
// Instala window.__TAURI_INTERNALS__ ANTES de los import() dinámicos (patrón seguro en Windows CI).
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const PROJECT_A = '/tmp/proyecto-ci-a';
const PROJECT_B = '/tmp/proyecto-ci-b';
const PROJECT_SIN_AUTH = '/tmp/proyecto-ci-sin-auth';
const PROJECT_SIN_REMOTO = '/tmp/proyecto-ci-sin-remoto';
const PROJECT_VACIO = '/tmp/proyecto-ci-vacio';
const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4';
const SHA_B = 'b1b2c3d4e5f60718293a4b5c6d7e8f90b1b2c3d4';
const SECRET = 'ghp_' + 'secret123456';
// Primera línea = resto de un token cortado por el truncamiento (sin prefijo, indetectable por patrón).
const LOG_XSS = [
  'cret123456',
  '<script>window.__xss=1</script>',
  'RUN https://github.com/org/repo-a/actions/runs/5001/job/70012',
  'TOKEN=' + SECRET,
  'Authorization: Bearer abc.def.ghi',
  'token=opaco-seguro password="dos palabras" ghu_corto ghr_corto ghs_corto sk-corta',
  '<img src=x onerror="window.__xss=2">',
  'error: test failed',
].join('\\n');

const ACCIONES = 'https://github.com/org/repo-a/actions/runs/';
function check(patch: Record<string, unknown>): any {
  return { name: 'check', status: 'COMPLETED', conclusion: null, workflow: null, url: null, jobId: null, runId: null, ...patch };
}
const CHECKS_A = [
  check({ name: 'build', workflow: 'CI', conclusion: 'SUCCESS', jobId: 70011, runId: 5001, url: ACCIONES + '5001/job/70011' }),
  check({ name: 'test (unit)', workflow: 'CI', conclusion: 'FAILURE', jobId: 70012, runId: 5001, url: ACCIONES + '5001/job/70012' }),
  check({ name: 'lint', workflow: 'CI', conclusion: 'FAILURE', jobId: 70013, runId: 5001, url: ACCIONES + '5001/job/70013' }),
  check({ name: 'e2e', workflow: 'CI', status: 'IN_PROGRESS', jobId: 70021, runId: 5002, url: ACCIONES + '5002/job/70021' }),
  check({ name: 'coverage / upload', workflow: 'Coverage', conclusion: 'SUCCESS', jobId: 70031, runId: 5003, url: ACCIONES + '5003/job/70031' }),
  check({ name: 'deploy-preview', workflow: 'Deploy', conclusion: 'FAILURE', url: ACCIONES + '5004/job/70041' }),
  check({ name: 'externo-status', status: 'PENDING', url: 'javascript:alert(1)' }),
  check({ name: 'typecheck', workflow: 'CI', conclusion: 'NEUTRAL', jobId: 70014, runId: 5001, url: ACCIONES + '5001/job/70014' }),
];
const CHECKS_B = [
  check({ name: 'b-check', workflow: 'B', conclusion: 'FAILURE', jobId: 80001, runId: 6001, url: 'https://github.com/org/repo-b/actions/runs/6001/job/80001' }),
  check({ name: 'b-sin-run', workflow: 'B', conclusion: 'FAILURE', jobId: 80002, url: 'https://ci.example.com/job/80002' }),
];

function pull(patch: Record<string, unknown>): any {
  return {
    number: 7, title: '', url: 'https://github.com/org/repo-a/pull/7', state: 'OPEN', isDraft: false, branch: 'ide/x', base: 'main',
    headOid: SHA_A, author: 'octocat', updatedAt: '2026-12-14T10:00:00Z', mergedAt: null, mergeCommitOid: null, reviewDecision: null,
    mergeState: 'BLOCKED', checksPassed: 0, checksFailed: 0, checksPending: 0, checksState: 'unknown', ...patch,
  };
}
function detalle(patch: Record<string, unknown>): any {
  return {
    repository: 'org/repo-a', number: 7, title: '', body: '', url: 'https://github.com/org/repo-a/pull/7', state: 'OPEN', isDraft: false,
    branch: 'ide/x', base: 'main', headOid: SHA_A, author: 'octocat', createdAt: '2026-12-14T09:00:00Z', updatedAt: '2026-12-14T10:00:00Z',
    mergedAt: null, mergeCommitOid: null, mergeable: 'MERGEABLE', mergeState: 'BLOCKED', reviewDecision: null, requestedReviewers: [],
    checks: [], checksPassed: 0, checksFailed: 0, checksPending: 0, checksState: 'unknown', files: [], commits: [], comments: [],
    reviewThreads: [], mergeSettings: { allowMerge: true, allowSquash: true, allowRebase: false, deleteBranchOnMerge: false, defaultBranch: 'main', canPush: true },
    triggersRelease: false, localAhead: 0, localBehind: 0, localExists: true, localDivergenceKnown: true, ...patch,
  };
}
function detalleDe(project: string, number: number) {
  const k = project + ':' + number;
  if (ipc.detailFailOnce.has(k)) {
    ipc.detailFailOnce.delete(k);
    throw new Error('github_not_found: recurso o repositorio no encontrado (gh: no se pudo leer la PR)');
  }
  if (k === PROJECT_A + ':7') {
    return detalle({ number, title: 'Panel de CI por SHA', checks: CHECKS_A, checksPending: 9, localAhead: 2 });
  }
  if (k === PROJECT_A + ':4') {
    return detalle({
      number, title: 'MERGED-A-PR4 · Retirada de pantalla', state: 'MERGED', headOid: 'c0ffee1111111111', localExists: false,
      localDivergenceKnown: false, checks: [check({ name: 'legacy-status', conclusion: 'SUCCESS', url: 'https://example.com/status/abc' }), check({ name: 'legacy-check', conclusion: 'SUCCESS' })],
    });
  }
  if (k === PROJECT_A + ':31') {
    return detalle({ number, title: 'PR-31-FUERA-DEL-LISTADO', headOid: 'e5e5e5e5e5e5e5e5', checks: [check({ name: 'build', conclusion: 'SUCCESS', jobId: 1, runId: 31 })] });
  }
  if (k === PROJECT_B + ':7') {
    return detalle({ repository: 'org/repo-b', number, title: 'B-DETALLE · Otro repositorio', url: 'https://github.com/org/repo-b/pull/7', headOid: SHA_B, localBehind: 3, checks: CHECKS_B });
  }
  if (k === PROJECT_SIN_AUTH + ':3') {
    return detalle({ repository: 'org/repo-sin-auth', number, title: 'PR tras iniciar sesión', headOid: 'd4d4d4d4d4d4d4d4', checks: [check({ name: 'ok', conclusion: 'SUCCESS', jobId: 1, runId: 1 })] });
  }
  throw new Error('Detalle no simulado: ' + k);
}
function listar(project: string) {
  if (ipc.listFailOnce.has(project)) {
    ipc.listFailOnce.delete(project);
    throw new Error('github_network_uncertain: fallo de red o tiempo de espera (dial tcp api.github.com:443: i/o timeout). Consulta el estado antes de reintentar.');
  }
  if (project === PROJECT_A) {
    return {
      repository: 'org/repo-a', authenticated: true, error: null, fetchedAt: 1700000000,
      pulls: [
        pull({ number: 4, title: 'MERGED-A-PR4 · Retirada de pantalla', state: 'MERGED', headOid: 'c0ffee1111111111', checksPassed: 2, checksState: 'success' }),
        pull({ number: 7, title: 'Panel de CI por SHA', checksPassed: 3, checksFailed: 3, checksPending: 2, checksState: 'failure' }),
        pull({ number: 9, title: 'Borrador abierto', isDraft: true, checksPending: 2, checksState: 'pending' }),
      ],
    };
  }
  if (project === PROJECT_B) {
    return {
      repository: 'org/repo-b', authenticated: true, error: null, fetchedAt: 1700000000,
      pulls: [pull({ number: 7, title: 'B-PR7 · Otro repositorio con la misma numeración', url: 'https://github.com/org/repo-b/pull/7', headOid: SHA_B, checksFailed: 2, checksState: 'failure' })],
    };
  }
  if (project === PROJECT_SIN_AUTH) {
    return ipc.sesionActiva
      ? { repository: 'org/repo-sin-auth', authenticated: true, error: null, fetchedAt: 1700000000, pulls: [pull({ number: 3, title: 'PR tras iniciar sesión', headOid: 'd4d4d4d4d4d4d4d4' })] }
      : { repository: 'org/repo-sin-auth', authenticated: false, error: 'github_auth_required: la sesión de GitHub no está activa o ha caducado. Inicia sesión de nuevo.', fetchedAt: 1700000000, pulls: [] };
  }
  if (project === PROJECT_SIN_REMOTO) {
    return { repository: null, authenticated: true, error: 'Este repositorio no tiene un remoto de GitHub.', fetchedAt: 1700000000, pulls: [] };
  }
  if (project === PROJECT_VACIO) {
    return { repository: 'org/repo-vacio', authenticated: true, error: null, fetchedAt: 1700000000, pulls: [] };
  }
  throw new Error('Listado no simulado: ' + project);
}
function logDe(project: string, jobId: number | null, runId: number | null) {
  if (ipc.logFailNext) {
    ipc.logFailNext = false;
    throw new Error('github_server_error: error temporal de GitHub (HTTP 503). Consulta el estado antes de reintentar.');
  }
  if (project === PROJECT_A && jobId === 70012) return { content: LOG_XSS, truncated: true, untrusted: true };
  if (project === PROJECT_A && (jobId === 70011 || jobId === 70013)) return { content: 'Compilando…\\nbuild ok (12,3 s)\\n', truncated: false, untrusted: true };
  if (jobId === null && runId === null) throw new Error('se necesita jobId o runId para consultar el log de CI');
  throw new Error('Log no simulado: ' + project + ' job ' + jobId + ' run ' + runId);
}

const ipc = {
  calls: [] as { cmd: string; args: any }[],
  opened: [] as string[],
  holds: new Map<string, Deferred<any>>(),
  held: new Map<string, Deferred<any>>(),
  listFailOnce: new Set<string>(),
  detailFailOnce: new Set<string>(),
  logFailNext: false,
  sesionActiva: false,
};
function clave(cmd: string, args: any): string {
  if (cmd === 'pr_list_repo') return cmd + ':' + args.project;
  if (cmd === 'pr_detail') return cmd + ':' + args.project + ':' + args.number;
  if (cmd === 'pr_check_log') return cmd + ':' + args.project + ':' + (args.jobId ?? 'r' + args.runId);
  if (cmd === 'pr_rerun_checks') return cmd + ':' + args.project + ':' + args.runId;
  return cmd;
}
function armHold(key: string) {
  ipc.holds.set(key, defer<any>());
}
const K = {
  list: (p: string) => 'pr_list_repo:' + p,
  detail: (p: string, n: number) => 'pr_detail:' + p + ':' + n,
  log: (p: string, jobId: number) => 'pr_check_log:' + p + ':' + jobId,
  rerun: (p: string, runId: number) => 'pr_rerun_checks:' + p + ':' + runId,
};
const reruns = () => ipc.calls.filter(c => c.cmd === 'pr_rerun_checks');

let cbId = 0;
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
  transformCallback: () => ++cbId,
  invoke: async (cmd: string, args: any = {}) => {
    ipc.calls.push({ cmd, args });
    const key = clave(cmd, args);
    const hold = ipc.holds.get(key);
    if (hold) {
      ipc.holds.delete(key);
      ipc.held.set(key, hold);
      return await hold.promise;
    }
    switch (cmd) {
      case 'pr_list_repo':
        return listar(args.project);
      case 'pr_detail':
        return detalleDe(args.project, args.number);
      case 'pr_check_log':
        return logDe(args.project, args.jobId, args.runId);
      case 'pr_rerun_checks':
        return args.failedOnly ? '✓ Requested rerun of failed jobs from run ' + args.runId : '✓ Requested rerun of run ' + args.runId;
      case 'open_external':
        ipc.opened.push(String(args.url));
        return null;
      default:
        throw new Error('comando IPC no simulado: ' + cmd);
    }
  },
};

const reportPhase = (phase: string, detail?: string) => (window as any).__brainPhase?.(phase, detail);
const sendReport = (outcome: string) => (window as any).__brainReport?.(outcome) ?? Promise.resolve();
// Los errores de consola se registran para que un fallo diga de dónde vienen.
const erroresConsola: string[] = [];
const consolaError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  erroresConsola.push(args.map(a => (a instanceof Error ? a.stack || a.message : String(a))).join(' ').slice(0, 400));
  consolaError(...args);
};
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(pred: () => boolean, label: string, timeoutMs = 6000, diag?: () => string) {
  const t0 = Date.now();
  let polls = 0;
  let maxTickMs = 0;
  while (Date.now() - t0 < timeoutMs) {
    polls++;
    if (pred()) return;
    const tickStart = Date.now();
    await wait(20);
    const tickMs = Date.now() - tickStart;
    if (tickMs > maxTickMs) maxTickMs = tickMs;
  }
  if (pred()) return;
  const extra = diag ? ' ' + diag() : '';
  throw new Error('Timeout esperando: ' + label + ' (elapsed=' + (Date.now() - t0) + 'ms polls=' + polls + ' maxTick=' + maxTickMs + 'ms' + extra + ')');
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error('ASSERT: ' + msg);
}
const testid = (id: string) => document.querySelector('[data-testid="' + id + '"]') as HTMLElement | null;
const panel = () => testid('ci-status-panel')!;
const rootEl = () => document.getElementById('root')!;
const texto = () => rootEl().textContent ?? '';
const filas = () => [...document.querySelectorAll('[data-testid="ci-check-row"]')] as HTMLElement[];
const botonDe = (id: string, name: string) =>
  document.querySelector('[data-testid="' + id + '"][data-check-name="' + name + '"]') as HTMLButtonElement | null;
const select = () => testid('ci-pr-select') as HTMLSelectElement | null;
function selectPr(n: string) {
  select()!.value = n;
  select()!.dispatchEvent(new Event('change', { bubbles: true }));
}
function channel(v: number) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance(rgb: string) {
  // Canvas convierte también color(srgb …), que Chromium devuelve para color-mix().
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = rgb;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a: string, b: string) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}
// Compone los fondos desde el ancestro hasta el elemento, incluidos los translúcidos.
function fondoEfectivo(el: HTMLElement): string {
  const fondos: string[] = [];
  let nodo: HTMLElement | null = el;
  while (nodo) {
    fondos.unshift(getComputedStyle(nodo).backgroundColor);
    nodo = nodo.parentElement;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  for (const fondo of ['white', ...fondos]) {
    ctx.fillStyle = fondo;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}

(async () => {
  try {
    reportPhase('imports_start');
    const [{ createSignal }, { render }, { CiStatusPanel }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/next3/ui/CiStatusPanel.tsx'),
      import('/src/next3/styles.css'),
    ]);
    reportPhase('imports_done');

    const [project, setProject] = createSignal(PROJECT_A);
    const toasts: any[] = [];
    const renderPanel = (extra: Record<string, unknown> = {}) =>
      render(() => <CiStatusPanel project={project()} onStatusToast={(t: any) => toasts.push(t)} {...extra} />, rootEl());
    // La primera lectura de A falla: debe verse como error, nunca como lista vacía.
    ipc.listFailOnce.add(PROJECT_A);
    let dispose = renderPanel();

    // === (a) Error de lectura ≠ lista vacía; Reintentar recupera ===
    await waitUntil(() => panel()?.getAttribute('data-ci-state') === 'error', 'estado error tras el fallo de listado');
    assert(!!testid('ci-error')!.closest('[role="alert"]'), 'el error de lectura es una alerta');
    assert(testid('ci-error')!.textContent!.includes('github_network_uncertain'), 'muestra el mensaje real del error');
    assert(!select(), 'en error no hay selector de PR');
    assert(!texto().includes('Sin pull requests'), 'un error nunca se disfraza de lista vacía');
    assert(toasts.some(t => t.tone === 'bad' && t.title === 'No se pudo leer el estado de CI'), 'toast de error');
    assert(!(testid('ci-retry-btn') as HTMLButtonElement).disabled, 'Reintentar disponible');
    reportPhase('a_error_ok');
    testid('ci-retry-btn')!.click();
    await waitUntil(() => panel().getAttribute('data-ci-state') === 'ready' && !!testid('ci-sha'), 'listado y detalle tras Reintentar', 6000, () => {
      const ciState = panel().getAttribute('data-ci-state');
      return 'data-ci-state=' + ciState + ' ci-sha=' + !!testid('ci-sha') + ' ci-error=' + !!testid('ci-error');
    });
    assert(!testid('ci-error'), 'el error desaparece tras recuperar');

    // === (b) Detalle por SHA, aviso de desfase local y filtros de checks ===
    assert(select()!.value === '7', 'selecciona la PR abierta #7, no la fusionada #4');
    assert(select()!.querySelectorAll('option').length === 3, 'el selector lista las PR del listado');
    assert(testid('ci-pr-title')!.textContent === 'Panel de CI por SHA', 'título real de la PR');
    const sha = testid('ci-sha')!;
    assert(sha.textContent!.trim() === 'a1b2c3d', 'SHA corto en 7 caracteres: ' + sha.textContent);
    assert(sha.getAttribute('title') === SHA_A, 'el SHA completo queda accesible');
    assert(!!testid('ci-desfase') && testid('ci-desfase')!.textContent!.includes('2 commits sin publicar'), 'aviso de desfase local');
    const conteo = testid('ci-counts')!.textContent ?? '';
    assert(conteo.includes('3 correctos') && conteo.includes('3 fallidos') && conteo.includes('2 pendientes'), 'conteo real de la lista: ' + conteo);
    assert(!conteo.includes('9'), 'no usa el total declarado por el detalle');
    assert(filas().length === 8, 'todas las checks con el filtro Todos');
    assert(filas().every(f => /[✓✕○]/.test(f.querySelector('.ci-glyph')!.textContent ?? '')), 'cada fila lleva glifo y texto, no sólo color');
    const filtrar = async (f: string, n: number, estado: string | null) => {
      testid('ci-filter-' + f)!.click();
      await waitUntil(() => filas().length === n && testid('ci-filter-' + f)!.getAttribute('aria-pressed') === 'true', 'filtro ' + f);
      if (estado) assert(filas().every(x => x.getAttribute('data-check-state') === estado), 'el filtro ' + f + ' sólo muestra ' + estado);
    };
    await filtrar('failed', 3, 'failed');
    await filtrar('pending', 2, 'pending');
    await filtrar('passed', 3, 'passed');
    await filtrar('all', 8, null);
    assert(!botonDe('ci-check-open-btn', 'externo-status'), 'una URL javascript: no genera enlace');
    assert(!!botonDe('ci-check-open-btn', 'build'), 'una URL https genera enlace');
    assert(botonDe('ci-check-log-btn', 'externo-status')!.disabled, 'un check sin jobId ni runId no ofrece log');
    assert(!botonDe('ci-check-log-btn', 'deploy-preview')!.disabled, 'un check con ids sólo en la URL ofrece log');
    botonDe('ci-check-open-btn', 'build')!.click();
    await waitUntil(() => ipc.opened.length === 1, 'open_external');
    assert(ipc.opened[0] === ACCIONES + '5001/job/70011', 'abre la URL saneada');
    reportPhase('b_detalle_sha_ok');

    // === (c) Log remoto: payload XSS, secreto y avisos untrusted/truncated ===
    botonDe('ci-check-log-btn', 'test (unit)')!.click();
    await waitUntil(() => !!testid('ci-log-content'), 'log de test (unit) cargado');
    const llamada = ipc.calls.filter(c => c.cmd === 'pr_check_log').at(-1)!.args;
    assert(llamada.project === PROJECT_A && llamada.jobId === 70012 && llamada.runId === 5001, 'checkLog recibe jobId y runId reales');
    const logEl = testid('ci-log-content')!;
    assert(logEl.tagName === 'PRE', 'el log se muestra en un bloque de texto');
    assert((window as any).__xss === undefined, 'el payload <script> nunca se ejecuta');
    assert(!rootEl().querySelector('script') && !rootEl().querySelector('img'), 'el payload no crea elementos');
    assert(logEl.textContent!.includes('<script>window.__xss=1</script>'), 'el payload se ve como texto literal');
    assert(logEl.textContent!.includes('<img src=x onerror="window.__xss=2">'), 'el onerror se ve como texto literal');
    assert(logEl.textContent!.includes('error: test failed'), 'conserva el contexto útil del log');
    assert(!texto().includes(SECRET), 'el token de GitHub queda redactado');
    assert(!texto().includes('abc.def.ghi'), 'el secreto tras Bearer queda redactado');
    for (const secreto of ['opaco-seguro', 'dos palabras', 'ghu_corto', 'ghr_corto', 'ghs_corto', 'sk-corta']) {
      assert(!texto().includes(secreto), 'secreto por asignación o prefijo redactado en el DOM: ' + secreto);
    }
    assert(!texto().includes('cret123456'), 'el fragmento cortado del inicio truncado no llega a la vista');
    assert(!!testid('ci-log-untrusted') && !!testid('ci-log-truncated'), 'avisos visibles de untrusted y truncated');
    assert(!!testid('ci-log-redacted') && !!testid('ci-log-start-omitted'), 'avisos de secretos redactados y de inicio omitido');
    assert(testid('ci-log-untrusted')!.getClientRects().length > 0 && testid('ci-log-truncated')!.getClientRects().length > 0, 'los avisos están pintados');
    assert(testid('ci-log')!.getAttribute('data-log-untrusted') === 'true' && testid('ci-log')!.getAttribute('data-log-truncated') === 'true', 'el visor conserva los avisos del contrato');
    assert(toasts.some(t => t.tone === 'warn' && /truncad/i.test(t.title + ' ' + t.detail)), 'toast de log truncado');
    // Un log sin truncar sólo anuncia lo que corresponde.
    botonDe('ci-check-log-btn', 'build')!.click();
    await waitUntil(() => !!testid('ci-log-content') && testid('ci-log-content')!.textContent!.includes('build ok'), 'log de build cargado');
    assert(!!testid('ci-log-untrusted') && !testid('ci-log-truncated') && !testid('ci-log-start-omitted'), 'sin truncamiento no hay aviso de truncado');
    // Error del log con Reintentar.
    ipc.logFailNext = true;
    botonDe('ci-check-log-btn', 'lint')!.click();
    await waitUntil(() => !!testid('ci-log-error'), 'error al cargar el log');
    assert(testid('ci-log-error')!.textContent!.includes('HTTP 503') && !testid('ci-log-content'), 'muestra el error y no un log inventado');
    testid('ci-log-retry-btn')!.click();
    await waitUntil(() => !!testid('ci-log-content') && !testid('ci-log-error'), 'log tras Reintentar');
    reportPhase('c_log_seguro_ok');

    // === (d) Reejecución: guardias sin IPC, confirmación, bloqueo busy, fallo que conserva y éxito confirmado ===
    ipc.detailFailOnce.add(PROJECT_A + ':4');
    selectPr('4');
    await waitUntil(() => !!testid('ci-detail-error'), 'error al cargar el detalle de #4');
    assert(!testid('ci-sha') && !testid('ci-check-list'), 'sin detalle no se muestran checks de otra PR');
    testid('ci-detail-retry-btn')!.click();
    await waitUntil(() => testid('ci-sha')?.textContent?.trim() === 'c0ffee1', 'detalle de #4 tras Reintentar');
    assert(!!testid('ci-pr-closed-note') && !testid('ci-desfase'), 'PR fusionada: nota de SHA histórico y sin aviso de desfase');
    testid('ci-rerun-failed-btn')!.click();
    await waitUntil(() => testid('ci-rerun-error')?.textContent?.includes('No hay checks fallidos'), 'guardia: sin checks fallidos');
    testid('ci-rerun-all-btn')!.click();
    await waitUntil(() => testid('ci-rerun-error')?.textContent?.includes('runId'), 'guardia: sin runId válido');
    assert(reruns().length === 0 && !testid('ci-rerun-confirm'), 'las guardias no llaman a rerunChecks ni abren confirmación');
    reportPhase('d_guardias_ok');

    selectPr('7');
    await waitUntil(() => filas().length === 8 && testid('ci-sha')?.textContent?.trim() === 'a1b2c3d', 'vuelta a #7');
    botonDe('ci-check-log-btn', 'build')!.click();
    await waitUntil(() => !!testid('ci-log-content'), 'log anterior a reejecución');
    // El primer clic sólo abre la confirmación: aún no se ha llamado a rerunChecks.
    testid('ci-rerun-failed-btn')!.click();
    await waitUntil(() => !!testid('ci-rerun-confirm'), 'confirmación de reejecución');
    assert(reruns().length === 0, 'abrir la confirmación no llama a rerunChecks');
    assert(testid('ci-rerun-confirm')!.textContent!.includes('2 ejecuciones'), 'describe cuántas ejecuciones relanzará');
    // Confirmar con la primera ejecución retenida: bloqueo busy y ningún éxito supuesto.
    armHold(K.rerun(PROJECT_A, 5001));
    testid('ci-rerun-confirm-btn')!.click();
    await waitUntil(() => ipc.held.has(K.rerun(PROJECT_A, 5001)), 'rerunChecks de 5001 retenido');
    assert((testid('ci-rerun-failed-btn') as HTMLButtonElement).disabled, 'Reejecutar fallidos bloqueado mientras busy');
    assert((testid('ci-rerun-all-btn') as HTMLButtonElement).disabled, 'Reejecutar todos bloqueado mientras busy');
    testid('ci-rerun-failed-btn')!.click();
    testid('ci-rerun-all-btn')!.click();
    testid('ci-rerun-confirm-btn')!.click();
    await wait(80);
    assert(reruns().length === 1, 'doble disparo ignorado: una sola llamada en vuelo');
    assert(!testid('ci-rerun-message'), 'ningún mensaje de éxito antes de que rerunChecks resuelva');
    // Fallo: conserva checks y log anteriores y muestra el error.
    ipc.held.get(K.rerun(PROJECT_A, 5001))!.reject(new Error('github_server_error: error temporal de GitHub (HTTP 502). Consulta el estado antes de reintentar.'));
    await waitUntil(() => !!testid('ci-rerun-error'), 'error de reejecución');
    assert(testid('ci-rerun-error')!.textContent!.includes('HTTP 502'), 'muestra el error real de GitHub');
    assert(!testid('ci-rerun-message'), 'un fallo no deja mensaje de éxito');
    assert(filas().length === 8 && !!testid('ci-log-content'), 'conserva los checks y el log que ya se veían');
    assert(!(testid('ci-rerun-confirm-btn') as HTMLButtonElement).disabled, 'se puede volver a intentar');
    // Éxito: sólo cuando GitHub confirma cada ejecución.
    ipc.held.clear();
    armHold(K.rerun(PROJECT_A, 5001));
    testid('ci-rerun-confirm-btn')!.click();
    await waitUntil(() => ipc.held.has(K.rerun(PROJECT_A, 5001)), 'segundo intento retenido');
    assert(!testid('ci-rerun-message'), 'sigue sin mensaje de éxito mientras está en vuelo');
    ipc.held.get(K.rerun(PROJECT_A, 5001))!.resolve('✓ Requested rerun of failed jobs from run 5001');
    await waitUntil(() => !!testid('ci-rerun-message') && !testid('ci-rerun-confirm'), 'mensaje confirmado tras resolver');
    assert(testid('ci-rerun-message')!.textContent!.includes('✓ Requested rerun of failed jobs from run 5001'), 'refleja la confirmación del backend');
    assert(JSON.stringify(reruns().map(c => [c.args.project, c.args.runId, c.args.failedOnly])) === JSON.stringify([
      [PROJECT_A, 5001, true], [PROJECT_A, 5001, true], [PROJECT_A, 5004, true],
    ]), 'fallidos: ejecuciones 5001 y 5004 con failedOnly=true');
    assert(!(testid('ci-rerun-failed-btn') as HTMLButtonElement).disabled && !testid('ci-rerun-error'), 'vuelve al estado normal sin error');
    const detallesAntes = ipc.calls.filter(c => c.cmd === 'pr_detail').length;
    // Reejecutar todos: todas las ejecuciones con failedOnly=false y aviso del check sin runId.
    testid('ci-rerun-all-btn')!.click();
    await waitUntil(() => !!testid('ci-rerun-confirm'), 'confirmación de reejecutar todos');
    assert(testid('ci-rerun-confirm')!.textContent!.includes('1 check no tiene runId'), 'avisa del check que no se podrá reejecutar');
    testid('ci-rerun-confirm-btn')!.click();
    await waitUntil(() => !testid('ci-rerun-confirm') && !!testid('ci-rerun-message') && reruns().length === 7, 'reejecutar todos completado');
    assert(JSON.stringify(reruns().slice(3).map(c => [c.args.runId, c.args.failedOnly])) === '[[5001,false],[5002,false],[5003,false],[5004,false]]', 'todos: 4 ejecuciones con failedOnly=false');
    assert(testid('ci-rerun-message')!.textContent!.includes('1 check sin runId no se pudo reejecutar'), 'el mensaje final es exacto');
    assert(testid('ci-rerun-message')!.textContent!.includes('✓ Requested rerun of run 5004'), 'el mensaje recoge la confirmación de cada ejecución');
    await waitUntil(() => ipc.calls.filter(c => c.cmd === 'pr_detail').length > detallesAntes, 'actualización automática confirmada del detalle');
    reportPhase('d_reejecucion_ok');

    // Un fallo parcial no se presenta como fallo total ni mantiene busy bloqueado.
    ipc.held.clear();
    armHold(K.rerun(PROJECT_A, 5004));
    testid('ci-rerun-failed-btn')!.click();
    testid('ci-rerun-confirm-btn')!.click();
    await waitUntil(() => ipc.held.has(K.rerun(PROJECT_A, 5004)), 'segunda ejecución retenida para fallo parcial');
    ipc.held.get(K.rerun(PROJECT_A, 5004))!.reject(new Error('HTTP 503 parcial'));
    await waitUntil(() => !!testid('ci-rerun-error'), 'error de reejecución parcial');
    assert(testid('ci-rerun-error')!.textContent!.includes('1 de 2 ejecuciones'), 'informa de la ejecución ya confirmada');
    assert(!(testid('ci-rerun-failed-btn') as HTMLButtonElement).disabled && filas().length === 8 && !!testid('ci-log-content'), 'el fallo parcial libera busy y conserva los datos');
    testid('ci-rerun-cancel-btn')!.click();

    // La respuesta real tras reejecutar actualiza checks; un fallo al refrescar conserva lo anterior.
    ipc.detailFailOnce.add(PROJECT_A + ':7');
    testid('ci-rerun-failed-btn')!.click();
    testid('ci-rerun-confirm-btn')!.click();
    await waitUntil(() => !!testid('ci-detail-error') && !!testid('ci-rerun-message'), 'reejecución confirmada pero refresco fallido');
    assert(filas().length === 8 && !!testid('ci-log-content'), 'el refresco fallido conserva checks y log');
    armHold(K.detail(PROJECT_A, 7));
    testid('ci-detail-retry-btn')!.click();
    await waitUntil(() => ipc.held.has(K.detail(PROJECT_A, 7)), 'reintento de detalle retenido');
    testid('ci-rerun-all-btn')!.click();
    assert(!testid('ci-rerun-confirm') && !!testid('ci-previous-reading'), 'refresco pendiente: no se aprueba un SHA sin confirmar');
    ipc.held.get(K.detail(PROJECT_A, 7))!.resolve(detalle({ title: 'Checks del SHA nuevo', headOid: SHA_B, checks: [check({ name: 'nuevo-check', conclusion: 'SUCCESS', runId: 99 })] }));
    await waitUntil(() => filas().length === 1 && testid('ci-sha')?.textContent?.trim() === 'b1b2c3d', 'detalle real del SHA nuevo');
    assert(texto().includes('nuevo-check') && !testid('ci-log') && !testid('ci-rerun-confirm'), 'el SHA nuevo invalida log y confirmación anteriores');
    assert(testid('ci-desfase')!.textContent!.includes('El SHA de la PR cambió'), 'desfase de SHA visible');
    reportPhase('d_actualizacion_parcial_sha_ok');

    // === (a2) No conectado, sin remoto GitHub y repositorio vacío ===
    setProject(PROJECT_SIN_AUTH);
    await waitUntil(() => panel().getAttribute('data-ci-project') === PROJECT_SIN_AUTH && panel().getAttribute('data-ci-state') === 'unconfigured', 'GitHub no conectado');
    assert(texto().includes('GitHub no está conectado') && texto().includes('Inicia sesión'), 'explica que falta la sesión');
    assert(!texto().includes('Sin pull requests') && !select(), 'no conectado no es un repositorio vacío');
    assert(!testid('ci-error'), 'no conectado no es un error de lectura');
    ipc.sesionActiva = true;
    testid('ci-retry-btn')!.click();
    await waitUntil(() => panel().getAttribute('data-ci-state') === 'ready' && testid('ci-sha')?.textContent?.trim() === 'd4d4d4d', 'reintento tras iniciar sesión');
    setProject(PROJECT_SIN_REMOTO);
    await waitUntil(() => panel().getAttribute('data-ci-project') === PROJECT_SIN_REMOTO && panel().getAttribute('data-ci-state') === 'unconfigured', 'sin remoto GitHub');
    assert(texto().includes('Sin repositorio de GitHub') && texto().includes('Este repositorio no tiene un remoto'), 'explica que falta el remoto');
    setProject(PROJECT_VACIO);
    await waitUntil(() => panel().getAttribute('data-ci-project') === PROJECT_VACIO && panel().getAttribute('data-ci-state') === 'empty', 'repositorio vacío');
    assert(!!testid('ci-empty') && texto().includes('Sin pull requests'), 'vacío real: hay sesión, remoto y cero PR');
    assert(!rootEl().querySelector('[role="alert"]') && !testid('ci-retry-btn'), 'vacío no se muestra como error');
    reportPhase('a2_estados_ok');

    // === (e) Carrera A -> B -> A: respuestas lentas de A nunca contaminan B ===
    setProject(PROJECT_A);
    await waitUntil(() => panel().getAttribute('data-ci-state') === 'ready' && filas().length === 8 && testid('ci-sha')?.textContent?.trim() === 'a1b2c3d', 'A cargado de nuevo');
    assert(!testid('ci-rerun-message') && !testid('ci-log-content'), 'al volver a A no quedan restos de otros proyectos');
    armHold(K.detail(PROJECT_A, 7));
    armHold(K.log(PROJECT_A, 70012));
    armHold(K.list(PROJECT_A));
    armHold(K.rerun(PROJECT_A, 5001));
    testid('ci-rerun-failed-btn')!.click();
    assert(!!testid('ci-rerun-confirm'), 'plan de carrera: ' + texto());
    testid('ci-rerun-confirm-btn')!.click();
    botonDe('ci-check-log-btn', 'test (unit)')!.click();
    // Reseleccionar invalida el rerun y lanza detalle sin saltarse el botón de refresco bloqueado.
    selectPr('7');
    testid('ci-refresh-btn')!.click();
    await waitUntil(
      () => ipc.held.has(K.detail(PROJECT_A, 7)) && ipc.held.has(K.log(PROJECT_A, 70012)) && ipc.held.has(K.list(PROJECT_A)) && ipc.held.has(K.rerun(PROJECT_A, 5001)),
      'las cuatro peticiones de A retenidas en vuelo',
    );
    // B usa el mismo número de PR: cambia el proyecto, no sólo la selección.
    setProject(PROJECT_B);
    await waitUntil(() => panel().getAttribute('data-ci-project') === PROJECT_B && panel().getAttribute('data-ci-state') === 'ready' && testid('ci-sha')?.textContent?.trim() === 'b1b2c3d', 'proyecto B con sus propios datos');
    assert(select()!.value === '7' && select()!.options.length === 1, 'B muestra su propio listado');
    assert(filas().length === 2 && texto().includes('b-check') && texto().includes('B-DETALLE'), 'B muestra sus checks y su título');
    assert(testid('ci-desfase')!.textContent!.includes('3 commits por detrás'), 'B muestra su propio desfase');
    // Vuelve a A antes de resolver: comparar sólo el nombre del proyecto no basta.
    setProject(PROJECT_A);
    await waitUntil(() => filas().length === 8 && testid('ci-sha')?.textContent?.trim() === 'a1b2c3d', 'A fresco antes de las respuestas antiguas');
    const rerunsAntesDeResolver = reruns().length;
    ipc.held.get(K.rerun(PROJECT_A, 5001))!.resolve('STALE-A-RERUN');
    ipc.held.get(K.detail(PROJECT_A, 7))!.resolve(detalle({ title: 'STALE-A-DETAIL', headOid: 'deadbeefdeadbeef', checks: [check({ name: 'STALE_A_CHECK', conclusion: 'SUCCESS' })] }));
    ipc.held.get(K.log(PROJECT_A, 70012))!.resolve({ content: 'STALE-A-LOG', truncated: false, untrusted: true });
    ipc.held.get(K.list(PROJECT_A))!.resolve({ repository: 'org/STALE-A-LIST', authenticated: true, error: null, fetchedAt: 1, pulls: [pull({ number: 4242, title: 'STALE-A-LIST' })] });
    await wait(150);
    for (const marca of ['STALE-A-DETAIL', 'STALE_A_CHECK', 'STALE-A-LOG', 'STALE-A-LIST', 'STALE-A-RERUN', 'deadbeef']) {
      assert(!texto().includes(marca), marca + ' (respuesta tardía de A) descartada al volver a A');
    }
    assert(reruns().length === rerunsAntesDeResolver, 'una reejecución invalidada no lanza el siguiente runId');
    assert(!testid('ci-log') && !testid('ci-rerun-message'), 'selección de log y reejecución limpias');
    setProject(PROJECT_B);
    await waitUntil(() => filas().length === 2 && testid('ci-sha')?.textContent?.trim() === 'b1b2c3d', 'B de nuevo');
    assert(filas().length === 2 && select()!.options.length === 1 && testid('ci-sha')?.textContent?.trim() === 'b1b2c3d', 'B conserva su propia información');
    // Guardia en B: un check fallido sin runId se anuncia antes de confirmar.
    testid('ci-rerun-failed-btn')!.click();
    await waitUntil(() => !!testid('ci-rerun-confirm'), 'confirmación en B');
    assert(testid('ci-rerun-confirm')!.textContent!.includes('1 check no tiene runId'), 'B: aviso del check sin runId');
    testid('ci-rerun-cancel-btn')!.click();
    await waitUntil(() => !testid('ci-rerun-confirm'), 'confirmación cancelada en B');
    assert(reruns().length === rerunsAntesDeResolver, 'cancelar no llama a rerunChecks');
    // Vuelta a A: datos frescos de A y ningún resto de B.
    setProject(PROJECT_A);
    await waitUntil(() => panel().getAttribute('data-ci-project') === PROJECT_A && panel().getAttribute('data-ci-state') === 'ready' && filas().length === 8 && testid('ci-sha')?.textContent?.trim() === 'a1b2c3d', 'vuelta limpia a A');
    assert(!texto().includes('b-check') && !texto().includes('B-DETALLE') && select()!.options.length === 3, 'sin residuos de B al volver a A');
    assert(!testid('ci-log-content'), 'sin log residual');
    reportPhase('e_carrera_aba_ok');

    // === Contraste de texto en Claro / Noche / Negro intenso ===
    botonDe('ci-check-log-btn', 'build')!.click();
    await waitUntil(() => !!testid('ci-log-content'), 'log para el contraste');
    for (const theme of ['claro', 'noche', 'negro']) {
      document.documentElement.setAttribute('data-fil', theme);
      await wait(180);
      const objetivos: [string, string][] = [
        ['.ci-panel', 'panel'],
        ['.ci-note.warn > div', 'aviso de desfase'],
        ['.ci-badge.bad', 'insignia de fallo'],
        ['.ci-badge.warn', 'insignia de aviso'],
        ['.ci-badge.ok', 'insignia de correcto'],
        ['.ci-log-content', 'log'],
        ['.ci-filter.on', 'filtro activo'],
        ['.ci-check-meta', 'metadatos de check'],
      ];
      for (const [selector, nombre] of objetivos) {
        const el = rootEl().querySelector(selector) as HTMLElement | null;
        assert(!!el, 'falta ' + selector + ' para medir el contraste');
        const cs = getComputedStyle(el);
        const ratio = contrast(cs.color, fondoEfectivo(el));
        assert(ratio >= 4.5, 'contraste insuficiente (' + nombre + ') en ' + theme + ': ' + ratio.toFixed(2));
      }
      const glifo = getComputedStyle(rootEl().querySelector('.ci-glyph.bad') as HTMLElement);
      const ratioGlifo = contrast(glifo.color, fondoEfectivo(rootEl().querySelector('.ci-glyph.bad') as HTMLElement));
      assert(ratioGlifo >= 3, 'glifo de fallo legible en ' + theme + ': ' + ratioGlifo.toFixed(2));
    }
    document.documentElement.setAttribute('data-fil', 'claro');
    reportPhase('temas_contraste_ok');

    // === Desmontaje con una petición en vuelo ===
    armHold(K.log(PROJECT_A, 70011));
    botonDe('ci-check-log-btn', 'build')!.click();
    await waitUntil(() => ipc.held.has(K.log(PROJECT_A, 70011)), 'log retenido antes de desmontar');
    dispose();
    ipc.held.get(K.log(PROJECT_A, 70011))!.resolve({ content: 'AFTER-UNMOUNT', truncated: false, untrusted: true });
    await wait(80);
    assert(!texto().includes('AFTER-UNMOUNT') && texto() === '', 'tras desmontar no se escribe nada');
    reportPhase('unmount_ok');

    // === initialPrNumber fuera del listado reciente: se consulta igual ===
    dispose = renderPanel({ initialPrNumber: 31 });
    await waitUntil(() => panel().getAttribute('data-ci-state') === 'ready' && testid('ci-sha')?.textContent?.trim() === 'e5e5e5e', 'PR inicial fuera del listado');
    assert(select()!.value === '31' && select()!.options.length === 4, 'el selector incluye la PR pedida');
    assert(!!testid('ci-pr-unlisted') && texto().includes('PR-31-FUERA-DEL-LISTADO'), 'avisa de que no está en el listado');
    reportPhase('initial_pr_ok');

    dispose();
    await sendReport('PASS');
  } catch (err: any) {
    reportPhase('failed', err?.message || String(err));
    await sendReport('FAIL: ' + (err?.stack || err?.message || String(err)) + (erroresConsola.length ? ' | consola: ' + erroresConsola.join(' || ') : ''));
  }
})();
`;

test(
  'CiStatusPanel montado en Chromium real: estados veraces, CI por SHA, log remoto seguro, reejecución confirmada y carrera A→B→A',
  { skip: !hasChromium(), timeout: 90_000 },
  async () => {
    const result = await runBrainMountHarness({
      title: 'CI Status Panel Mount Harness',
      entrySource: HARNESS_TSX,
      reportTimeoutMs: 60_000,
      rootHtml: '<div id="root"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  },
);

const LARRY_ENTRY = `
const calls: { cmd: string; args: any }[] = [];
let failDetail = false, holdDetail = false, resolveDetail: ((v: any) => void) | null = null;
const sha = 'a'.repeat(40), nextSha = 'b'.repeat(40);
let currentSha = sha;
const pr = () => ({ number: 7, title: 'PR actual', url: 'https://github.com/demo/x/pull/7', state: 'CLOSED', isDraft: false,
  branch: 'tarea', base: 'main', headOid: currentSha, mergedAt: null, mergeCommitOid: null,
  checksPassed: 1, checksFailed: 0, checksPending: 0, checksState: 'success' });
const detail = () => ({ ...pr(), repository: 'demo/x', localAhead: 2, localBehind: 0, localExists: true,
  checks: [{ name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS', workflow: 'CI', runId: 55, jobId: 66, url: 'https://github.com/demo/x/actions/runs/55/job/66' }] });
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => 1,
  invoke: async (cmd: string, args: any = {}) => {
    calls.push({ cmd, args });
    switch (cmd) {
      case 'pr_list_repo': return { repository: 'demo/x', authenticated: true, error: null, fetchedAt: 1, pulls: [pr()] };
      case 'pr_detail':
        if (failDetail) throw new Error('red desconectada');
        if (holdDetail) return new Promise(r => resolveDetail = r);
        return detail();
      case 'pr_rerun_checks': return 'requested';
      case 'pr_check_log': return { content: '<script>evil()</script> token=secreto', truncated: false, untrusted: true };
      case 'task_flow': return { tasks: [], plans: [] };
      case 'containers_list': return { status: 'ok', message: null, compose: [], linked: [], unlinked: [], images: [], stats: {} };
      case 'git_status': return { branch: 'tarea', head: nextSha, staged: 0, unstaged: 0, ahead: 2, behind: 0 };
      case 'session_list': case 'git_log': case 'list_dir': case 'jev_decisions_list': case 'context_manifests_list': case 'design_list': case 'services_list':
      case 'inbox_list': case 'coolify_links_list': case 'brain_search': case 'brain_inferences': case 'brain_memory_links': case 'brain_links':
      case 'session_history': case 'recent_sessions': case 'home_summary': case 'home_activity': case 'provider_health': return [];
      default: return null;
    }
  },
};
const ok = (v: unknown, m: string) => { if (!v) throw new Error(m); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (fn: () => boolean, msg: string) => { for (let i=0; i<400; i++) { if (fn()) return; await wait(20); } throw new Error('Timeout ' + msg); };
const id = (v: string) => document.querySelector('[data-testid="' + v + '"]') as HTMLElement;
(async () => {
  try {
    const [{ render }, { appActions }, { RealBackend }, { createApp }, { Larry }] = await Promise.all([
      import('solid-js/web'), import('/src/app/store.ts'), import('/src/next3/data/real.ts'), import('/src/next3/store.ts'), import('/src/next3/views/Tools.tsx'),
    ]);
    document.documentElement.classList.add('calm');
    const app = createApp(new RealBackend());
    await app.boot(); await appActions.selectProject('A');
    const root = document.getElementById('root')!;
    const dispose = render(() => <Larry app={app} />, root);
    const stage = () => [...root.querySelectorAll('.pipeline li')].find(x => x.querySelector('b')?.textContent === 'Auditoría y pruebas') as HTMLElement;
    ok(stage() && !stage().classList.contains('ok'), 'la proyección anterior no da verde a la etapa real');
    stage().click();
    await until(() => !!id('ci-checks-state')?.classList.contains('ok'), 'detalle inicial');
    ok(calls.some(c => c.cmd === 'pr_detail' && c.args.project === 'A' && c.args.number === 7), 'Tools consulta PR y proyecto actuales');
    ok(id('ci-sha').title === sha && id('ci-desfase').textContent!.includes('2 commits sin publicar'), 'verde sólo del SHA remoto, con desfase local');
    ok(id('ci-pr-state').textContent === 'Cerrada sin merge' && !id('ci-pr-state').textContent!.includes('Fusionada'), 'cerrada no significa fusionada');
    ok(!root.querySelector('.prs'), 'checks sustituye la proyección resumida');
    id('ci-rerun-all-btn').click();
    ok(!calls.some(c => c.cmd === 'pr_rerun_checks'), 'pedir no ejecuta rerun');
    id('ci-rerun-cancel-btn').click();
    ok(!calls.some(c => c.cmd === 'pr_rerun_checks'), 'cancelar no ejecuta rerun');
    id('ci-rerun-all-btn').click(); id('ci-rerun-confirm-btn').click();
    await until(() => !!id('ci-rerun-message'), 'rerun confirmado');
    ok(calls.filter(c => c.cmd === 'pr_rerun_checks').length === 1 && calls.find(c => c.cmd === 'pr_rerun_checks')!.args.runId === 55, 'único rerun por ID');
    failDetail = true; id('ci-detail-refresh-btn').click();
    await until(() => !!id('ci-detail-error'), 'fallo de refresco');
    ok(!id('ci-checks-state').classList.contains('ok') && !!id('ci-previous-reading'), 'no verde anterior como actual tras error');
    ok(id('ci-sha').title === sha, 'conserva evidencia del SHA anterior');
    id('ci-rerun-all-btn').click();
    ok(!id('ci-rerun-confirm'), 'sin aprobar rerun de una lectura obsoleta');
    failDetail = false; currentSha = nextSha;
    id('ci-detail-retry-btn').click();
    await until(() => id('ci-sha')?.title === nextSha, 'nuevo SHA');
    ok(!id('ci-checks-state').classList.contains('ok'), 'listado y detalle discordantes no acreditan el SHA actual');
    id('ci-refresh-btn').click();
    await until(() => !!id('ci-checks-state')?.classList.contains('ok'), 'listado reconciliado');
    holdDetail = true; id('ci-detail-refresh-btn').click();
    await until(() => !!resolveDetail, 'lectura en vuelo');
    app.setModes('entrega', 'pr');
    await until(() => !id('ci-status-panel'), 'salir de checks desmonta el panel');
    ok(!!root.querySelector('.pr-publish'), 'se conserva el flujo local de preparación/publicación');
    resolveDetail!(detail()); await wait(50);
    ok(!id('ci-status-panel'), 'respuesta tardía no remonta');
    dispose(); await (window as any).__brainReport('PASS');
  } catch (e: any) { await (window as any).__brainReport('FAIL: ' + (e?.stack ?? String(e))); }
})();
`;

test('Larry real → checks: PR/SHA actuales, cerrada, refresco fallido, aprobación rerun y desmontaje',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({ title: 'Larry CI integration', entrySource: LARRY_ENTRY, reportTimeoutMs: 60_000, rootHtml: '<div id="root"></div>' });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
