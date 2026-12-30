import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  calcularVentana,
  filtrarEventosLog,
  formatearRegistro,
  predicadoLog,
  recolectarInformes,
  resumirInformeCrashTexto,
  resumirInformeIps,
  verificarBundlesChrome,
} from '../scripts/ci/diagnostico-sigkill-macos.mjs';

test('formatearRegistro rechaza texto hostil en CADA campo y lo sustituye por otro', () => {
  const hostil = 'ghp_SECRETO_1234567890 MARCADOR_SINTETICO /Users/ana/x';
  const salida = formatearRegistro({
    hora: '2026-12-29 20:32:37\n+0000',
    tipo: hostil,
    proceso: hostil,
    emisor: hostil,
    emisorPid: hostil,
    pid: hostil,
    pids: [hostil, '4123'],
    objetivoPids: [hostil, '4124'],
    senal: hostil,
    namespace: 'MARCADOR_SINTETICO',
    code: hostil,
    byProc: 'ghp_SECRETO_1234567890',
    byPid: hostil,
    por: 'MARCADOR_SINTETICO/suffix',
    porPid: hostil,
    motivos: [hostil, 'SIGKILL'],
    extraDesconocido: hostil,
  });

  for (const prohibido of ['ghp_', 'SECRETO', 'MARCADOR', '/Users', 'ana', '\n', 'suffix']) {
    assert.equal(salida.includes(prohibido), false, `no debe aparecer ${prohibido}`);
  }
  assert.match(salida, /hora=otro/);
  assert.match(salida, /proceso=otro/);
  assert.match(salida, /namespace=otro/);
  assert.match(salida, /byProc=otro/);
  assert.match(salida, /por=otro/);
  assert.match(salida, /motivos=SIGKILL/);
});

test('resumirInformeIps y .crash convierten valores fuera de lista cerrada a otro', () => {
  const ips = JSON.stringify({
    procName: 'ghp_1234567890abcdef',
    pid: 4123,
    captureTime: '2026-12-29 20:32:37\n+0000',
    exception: { signal: 'SIGKILL' },
    termination: { namespace: 'MARCADOR_SINTETICO', byProc: 'ghp_1234567890abcdef', byPid: 0 },
  });
  const resIps = resumirInformeIps(ips);
  assert.ok(resIps);
  assert.equal(resIps.linea.includes('ghp_'), false);
  assert.equal(resIps.linea.includes('MARCADOR_SINTETICO'), false);
  assert.equal(resIps.linea.includes('\n'), false);
  assert.match(resIps.linea, /hora=otro \| proceso=otro \| pid=4123 \| senal=SIGKILL \| namespace=otro \| byProc=otro \| byPid=0/);
  assert.deepEqual(resIps.pids, ['4123']);

  const resCrash = resumirInformeCrashTexto([
    'Process: ghp_1234567890abcdef [4125]',
    'Date/Time: 2026-12-29 20:32:39 +0000',
    'Exception Type: EXC_CRASH (SIGKILL)',
    'Termination Reason: Namespace MARCADOR_SINTETICO, Code 9',
  ].join('\n'));
  assert.ok(resCrash);
  assert.equal(resCrash.linea.includes('ghp_'), false);
  assert.equal(resCrash.linea.includes('MARCADOR_SINTETICO'), false);
  assert.match(resCrash.linea, /proceso=otro \| pid=4125 \| senal=SIGKILL \| namespace=otro \| code=9/);
});

test('filtrarEventosLog prioriza SIGKILL y correlacionados frente a 40 salidas ordinarias posteriores', () => {
  const sigkill = '2026-12-29 20:32:37.100 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by kernel_task[0]';
  const ruido = Array.from({ length: 40 }, (_, i) =>
    `2026-12-29 20:33:${String(i).padStart(2, '0')}.000 I  launchd[1:10] [pid ${5000 + i}] exited normally`,
  );

  const conPid = filtrarEventosLog([sigkill, ...ruido].join('\n'), ['4123'], 40);
  assert.equal(conPid.lineas.length, 40);
  assert.equal(conPid.omitidas, 1);
  assert.match(conPid.lineas[0], /objetivoPid=4123.*por=kernel_task\[0\].*SIGKILL/);

  const sinPid = filtrarEventosLog([sigkill, ...ruido].join('\n'), [], 40);
  assert.equal(sinPid.lineas.length, 40);
  assert.match(sinPid.lineas[0], /objetivoPid=4123.*por=kernel_task\[0\].*SIGKILL/);
});

test('filtrarEventosLog mantiene SIGKILL sin PID frente a 60 jetsam y aprende PID de Google Chrome Helper (Renderer)', () => {
  const sigkill = '2026-12-29 20:32:37.100 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by kernel_task[0]';
  const jetsam60 = Array.from({ length: 60 }, (_, i) =>
    `2026-12-29 20:33:${String(i % 60).padStart(2, '0')}.000 I  kernel[0:1] memorystatus jetsam pid ${6000 + i}`,
  );
  const sinPid = filtrarEventosLog([sigkill, ...jetsam60].join('\n'), [], 40);
  assert.equal(sinPid.lineas.length, 40);
  assert.match(sinPid.lineas[0], /emisor=launchd\[1\].*objetivoPid=4123.*SIGKILL/);

  const helper = '2026-12-29 20:32:36.900 I  Google Chrome Helper (Renderer)[4123:10] exited';
  const otrosSigkill = Array.from({ length: 40 }, (_, i) =>
    `2026-12-29 20:33:${String(i).padStart(2, '0')}.000 I  launchd[1:10] [pid ${7000 + i}] exited due to SIGKILL | sent by kernel_task[0]`,
  );
  const conHelper = filtrarEventosLog([helper, sigkill, ...otrosSigkill].join('\n'), [], 40);
  assert.equal(conHelper.lineas.length, 40);
  assert.equal(conHelper.lineas.some((l) => l.includes('objetivoPid=4123') && l.includes('SIGKILL')), true);
  assert.equal(filtrarEventosLog([helper, sigkill].join('\n'), [], 40).lineas[0].includes('emisor=Google Chrome Helper (Renderer)[4123]'), true);
});

test('el ruido de launchd del job 163140203633 no desplaza la salida de Chromium ni su validación de firma', () => {
  const chrome = '2026-12-29 20:32:37.100 I  launchd[1:10] Chromium[4123] exited';
  const firma = '2026-12-29 20:32:37.110 E  amfid[99:30] proc 4123 code signature invalid /Users/fixture/PRIVATE_FIXTURE';
  // El job llenó las 40 plazas con SIGKILL de launchd. Los mensajes aquí son sintéticos.
  const ruido = Array.from({ length: 40 + 12_672 }, (_, i) =>
    `2026-12-29 20:33:00.000 I  launchd[1:10] [pid ${5000 + i}] exited due to SIGKILL | sent by Indexer[54]`,
  );
  const { lineas, omitidas } = filtrarEventosLog([chrome, firma, ...ruido].join('\n'));

  assert.equal(lineas.length, 40);
  assert.equal(omitidas, ruido.length + 2 - lineas.length);
  assert.match(lineas[0], /objetivoPid=4123.*EXITED,CHROME/);
  assert.match(lineas[1], /emisor=amfid\[99\].*objetivoPid=4123.*CODESIGNING/);
  assert.doesNotMatch(lineas.join('\n'), /\/Users|PRIVATE_FIXTURE|Indexer/);
});

test('el predicado de macOS conserva señales y rechazos sin capturar ruido rutinario', { skip: process.platform !== 'darwin' }, () => {
  const evaluar = `
    ObjC.import('Foundation');
    function run(argv) {
      const eventos = JSON.parse(argv[0]);
      return JSON.stringify(argv.slice(1).map(formato => {
        const predicado = $.NSPredicate.predicateWithFormatArgumentArray(formato, $([]));
        return eventos.map(evento => predicado.evaluateWithObject($(evento)));
      }));
    }
  `;
  const casos = [
    { process: 'launchd', eventMessage: '[gui/501/com.apple.mdworker.shared.ABC [5010]:] exited due to SIGKILL | sent by mds[54], ran for 3ms', esperado: [false, false] },
    { process: 'launchd', eventMessage: 'exited due to SIGKILL | sent by mds[54], ran for 3ms', esperado: [false, false] },
    { process: 'launchd', eventMessage: 'exited due to SIGKILL | sent by launchd[1], ran for 3ms', esperado: [true, true] },
    { process: 'launchd', eventMessage: '[pid/4123/private.fixture [99]:] exited due to SIGKILL | sent by launchd[1]', esperado: [true, true] },
    { process: 'launchd', eventMessage: '[pid/4123/private.fixture [99]:] exited due to SIGKILL | sent by mds[54], ran for 3ms', esperado: [true, true] },
    { process: 'launchd', eventMessage: '[pid 4123] exited due to SIGKILL', esperado: [true, true] },
    { process: 'launchd', eventMessage: '[pid/41230/private.fixture [99]:] exited normally', esperado: [false, false] },
    { process: 'launchd', eventMessage: '[pid/4123/private.fixture [99]:] exited normally', esperado: [false, true] },
    { process: 'runningboardd', eventMessage: '[app<private.fixture(501)>:4123] termination reported by launchd', esperado: [false, true] },
    { process: 'runningboardd', eventMessage: '[app<private.fixture(4123)>:501] termination reported by launchd', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: '[anon<private.fixture>(501):51718] termination reported by launchd', esperado: [false, true] },
    { process: 'runningboardd', eventMessage: '[anon<private.fixture>(51718):501] termination reported by launchd', esperado: [false, false] },
    { process: 'launchd', eventMessage: '[gui/501/com.google.Chrome [99]:] spawned with pid 4123', esperado: [true, true] },
    { process: 'launchd', eventMessage: 'internal event: spawned with pid 4123', esperado: [true, true] },
    { process: 'launchd', eventMessage: 'Chromium[7750] exited', esperado: [true, true] },
    { process: 'amfid', eventMessage: '<private> code signature invalid', esperado: [true, true] },
    { process: 'amfid', eventMessage: 'validation error Error Domain=AppleMobileFileIntegrityError Code=-413 <private>', esperado: [true, true] },
    { process: 'syspolicyd', eventMessage: 'GK process assessment failed: <private>', esperado: [true, true] },
    { process: 'kernel', eventMessage: 'memorystatus: killing pid 4123 due to jetsam', esperado: [true, true] },
    { process: 'Google Chrome for Testing', eventMessage: 'exited', esperado: [true, true] },
    { process: 'runningboardd', eventMessage: 'acquired assertion for Google Chrome', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: 'Acquiring assertion AutomaticTermination for Google Chrome', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: 'AutomaticTermination: Google Chrome termination reported by launchd', esperado: [true, true] },
    { process: 'runningboardd', eventMessage: 'Google Chrome CodeSigningHelper cached signing identity', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: 'Google Chrome CodeSigningHelper code signature invalid', esperado: [true, true] },
    { process: 'runningboardd', eventMessage: '[app<application.com.google.Chrome(501)>:4123] Ignoring jetsam update', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: '[anon<Google Chrome>(501):51718] is not RunningBoard jetsam managed', esperado: [false, false] },
    { process: 'runningboardd', type: 'stateEvent', eventMessage: 'RBSStateCaptureSet: Google Chrome SIGKILL', esperado: [false, false] },
    { process: 'runningboardd', type: 'stateEvent', eventMessage: 'Google Chrome exited due to SIGKILL', esperado: [false, false] },
    { process: 'runningboardd', eventMessage: 'RBSStateCaptureSet: Google Chrome SIGKILL', esperado: [false, false] },
  ];
  const eventos = casos.map(({ process, type, eventMessage }) => ({ process, type: type ?? 'logEvent', eventMessage }));
  const salida = execFileSync('/usr/bin/osascript', [
    '-l', 'JavaScript', '-e', evaluar, JSON.stringify(eventos), predicadoLog(), predicadoLog(['4123', '51718']),
  ], { encoding: 'utf8', timeout: 5000 });
  const [sinInformes, conInformes] = JSON.parse(salida);
  assert.deepEqual(
    casos.map(({ eventMessage }, i) => [eventMessage, sinInformes[i], conInformes[i]]),
    casos.map(({ eventMessage, esperado }) => [eventMessage, ...esperado]),
  );
});

test('correlaciona un SIGKILL sin nombre ni informe con el PID anunciado al arrancar Chrome', () => {
  const arranque = '2026-12-29 20:32:37.100 I  launchd[1:10] [gui/501/com.google.Chrome [99]:] spawned with pid 4123';
  const senal = '2026-12-29 20:32:37.110 I  launchd[1:10] [pid/4123/private.fixture [99]:] exited due to SIGKILL | sent by launchd[1]';
  const otraSenal = '2026-12-29 20:32:37.120 I  launchd[1:10] [pid/41230/private.fixture [99]:] exited due to SIGKILL | sent by launchd[1]';
  const { lineas } = filtrarEventosLog([arranque, senal, otraSenal].join('\n'), [], 1);
  assert.equal(lineas.length, 1);
  assert.match(lineas[0], /objetivoPid=4123 \| por=launchd\[1\].*SIGKILL/);
  assert.doesNotMatch(lineas[0], /private\.fixture|objetivoPid=99/);
});

test('conserva los rechazos de AMFI y Gatekeeper y redacta el texto del rechazo', () => {
  const { lineas } = filtrarEventosLog([
    '2026-12-29 20:32:37.100 E  amfid[99:30] validation error Error Domain=AppleMobileFileIntegrityError Code=-413 <private> /Users/fixture',
    '2026-12-29 20:32:37.110 E  syspolicyd[100:30] GK process assessment failed: <private> /Users/fixture',
  ].join('\n'));
  assert.equal(lineas.length, 2);
  assert.match(lineas[0], /emisor=amfid\[99\].*motivos=CODESIGNING,AMFI,PRIVATE/);
  assert.match(lineas[1], /emisor=syspolicyd\[100\].*motivos=CODESIGNING,PRIVATE/);
  assert.doesNotMatch(lineas.join('\n'), /-413|\/Users|fixture|AppleMobileFileIntegrityError/);
});

test('el estado rutinario no consume plazas del resumen ni desplaza los fallos reales', () => {
  const fallo = [
    '2026-12-29 20:32:37.100 E  amfid[99:30] code signature invalid for Google Chrome pid 4123',
    '2026-12-29 20:32:37.110 E  runningboardd[120:20] Google Chrome CodeSigningHelper code signature invalid',
    '2026-12-29 20:32:37.120 I  runningboardd[120:20] [app<application.com.google.Chrome(501)>:4123] termination reported by launchd',
  ];
  const ruido = [
    'launchd[1:10] [gui/501/com.apple.mdworker.shared.ABC [5010]:] exited due to SIGKILL | sent by mds[54], ran for 3ms',
    'runningboardd[120:20] Ignoring jetsam update for [app<application.com.google.Chrome(501)>:4123]',
    'runningboardd[120:20] Acquiring assertion AutomaticTermination for Google Chrome',
    'runningboardd[120:20] Google Chrome CodeSigningHelper cached signing identity',
    'runningboardd[120:20] RBSStateCaptureSet Google Chrome SIGKILL',
    'runningboardd[120:20] [anon<Google Chrome>(501):51718] is not RunningBoard jetsam managed',
  ];
  const lineasRutinarias = Array.from({ length: 60 }, () => ruido.map((msg) => `2026-12-29 20:33:00.000 I  ${msg}`)).flat();
  const { lineas, omitidas } = filtrarEventosLog([...fallo, ...lineasRutinarias].join('\n'));
  assert.equal(lineas.length, 3);
  assert.equal(omitidas, lineasRutinarias.length);
  assert.match(lineas[0], /emisor=amfid\[99\].*CODESIGNING/);
  assert.match(lineas[1], /emisor=runningboardd\[120\].*CODESIGNING/);
  assert.match(lineas[2], /emisor=runningboardd\[120\].*TERMINATION/);
});

test('runningboardd separa el PID final del UID y no correlaciona señales del UID', () => {
  const terminacion = '2026-12-29 20:32:37.100 I  runningboardd[120:20] [app<application.com.google.Chrome(501)>:4123] termination reported by launchd (2, 9, 9)';
  const senalUid = '2026-12-29 20:32:37.110 I  launchd[1:10] [pid 501] exited due to SIGKILL';
  const senalPid = '2026-12-29 20:32:37.120 I  launchd[1:10] [pid 4123] exited due to SIGKILL';
  const { lineas } = filtrarEventosLog([terminacion, senalPid, senalUid].join('\n'), [], 2);
  assert.equal(lineas.length, 2);
  assert.match(lineas[0], /emisor=runningboardd\[120\] \| objetivoPid=4123 \| por=launchd/);
  assert.match(lineas[1], /emisor=launchd\[1\] \| objetivoPid=4123.*SIGKILL/);
});

test('el descriptor anon con UID exterior vincula el SIGKILL de launchd sin informe', () => {
  const terminacion = '2026-12-29 20:32:37.100 I  runningboardd[120:20] [anon<Google Chrome>(501):51718] termination reported by launchd (2, 9, 9)';
  const senalPid = '2026-12-29 20:32:37.110 I  launchd[1:10] [pid/51718/private.fixture [99]:] exited due to SIGKILL';
  const senalUid = '2026-12-29 20:32:37.120 I  launchd[1:10] [pid/501/other.fixture [98]:] exited due to SIGKILL';
  const { lineas } = filtrarEventosLog([terminacion, senalPid, senalUid].join('\n'), [], 2);
  assert.equal(lineas.length, 2);
  assert.match(lineas[0], /objetivoPid=51718 \| por=launchd \| motivos=TERMINATION,CHROME/);
  assert.match(lineas[1], /objetivoPid=51718 \| motivos=SIGKILL,EXITED/);
  assert.doesNotMatch(lineas.join('\n'), /objetivoPid=501|\.fixture/);
});

test('filtrarEventosLog separa PID de víctima y causante y oculta nombres no permitidos', () => {
  const salida = [
    '2026-12-29 20:32:37.100 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by Other Process[54]',
    '2026-12-29 20:32:37.110 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by killall[54]',
    '2026-12-29 20:32:37.120 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by MARCADOR_SINTETICO/suffix[0]',
    '2026-12-29 20:32:37.130 I  runningboardd[120:20] [app<application.com.google.Chrome>(4123)] termination reported by launchd (2, 9, 9)',
    '2026-12-29 20:32:37.140 E  amfid[99:30] proc 4123 <private> code sign invalid',
  ].join('\n');

  const { lineas } = filtrarEventosLog(salida, ['4123']);
  assert.equal(lineas.length, 5);
  assert.match(lineas[0], /objetivoPid=4123 \| por=otro\[54\]/);
  assert.match(lineas[1], /objetivoPid=4123 \| por=killall\[54\]/);
  assert.match(lineas[2], /objetivoPid=4123 \| por=otro\[0\]/);
  assert.equal(lineas.join('\n').includes('MARCADOR_SINTETICO'), false);
  assert.equal(lineas.join('\n').includes('Other'), false);
  assert.match(lineas[3], /emisor=runningboardd\[120\].*objetivoPid=4123.*por=launchd.*TERMINATION/);
  assert.match(lineas[4], /emisor=amfid\[99\].*objetivoPid=4123.*CODESIGNING.*PRIVATE/);
});

test('el log conserva el nombre cerrado de Chrome for Testing y sus helpers', () => {
  const salida = [
    '2026-12-29 20:32:37.100 I  Google Chrome for Testing[4123:10] exited',
    '2026-12-29 20:32:37.110 I  Google Chrome for Testing Helper (Renderer)[4124:10] exited',
  ].join('\n');
  const { lineas } = filtrarEventosLog(salida);
  assert.match(lineas[0], /emisor=Google Chrome for Testing\[4123\]/);
  assert.match(lineas[1], /emisor=Google Chrome for Testing Helper \(Renderer\)\[4124\]/);
});

test('verifica los bundles instalados dentro del mismo presupuesto y solo publica sus nombres', () => {
  const llamadas: Array<{ args: string[]; timeout: number; deadline: number }> = [];
  const comando = (binario: string, args: string[], timeout: number, deadline: number) => {
    llamadas.push({ args, timeout, deadline });
    const esTesting = args.at(-1)?.includes('for Testing.app');
    if (binario.endsWith('PlistBuddy')) return { ok: true, estado: 'exit=0', salida: esTesting ? '123.0.0' : '122.0.0' };
    if (binario.endsWith('codesign') && esTesting) return { ok: false, estado: 'exit=1', salida: 'PRIVATE_FIXTURE' };
    return { ok: true, estado: 'exit=0', salida: 'PRIVATE_FIXTURE' };
  };
  const deadline = 123_000;
  assert.deepEqual(verificarBundlesChrome(deadline, () => true, comando), [
    'bundle=Google Chrome | version=122.0.0 | codesign=valido (solo-bundle-principal) | quarantine=presente',
    'bundle=Google Chrome for Testing | version=123.0.0 | codesign=exit=1 (solo-bundle-principal) | quarantine=presente',
  ]);
  assert.deepEqual(llamadas.map(({ timeout }) => timeout), [2000, 4000, 2000, 2000, 4000, 2000]);
  assert.equal(llamadas.every((llamada) => llamada.deadline === deadline), true);

  llamadas.length = 0;
  const soloTesting = verificarBundlesChrome(deadline, (ruta: string) => ruta.endsWith('for Testing.app'), comando);
  assert.equal(soloTesting[0], 'bundle=Google Chrome | app=ausente');
  assert.deepEqual(llamadas.map(({ timeout }) => timeout), [4000, 8000, 4000]);
  assert.equal(llamadas.every(({ args }) => args.at(-1)?.includes('for Testing.app')), true);
});

test('calcularVentana usa la misma ventana exacta para informes y log y rechaza valores corruptos', () => {
  const fin = Date.parse('2026-12-29T20:28:37Z');
  const v = calcularVentana('2026-12-29T20:20:00Z', fin);
  assert.equal(v.minutosLog, 10);
  assert.equal(fin - v.desdeMs, v.minutosLog * 60_000);

  // Valor corrupto "1" no debe llevar al tope de 30m sino al defecto de 15m.
  const corrupto = calcularVentana('1', fin);
  assert.equal(corrupto.minutosLog, 15);
  assert.equal(fin - corrupto.desdeMs, 15 * 60_000);
});

test('recolectarInformes respeta deadlineMs e incluye JetsamEvent sin Chrome en el nombre', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-ips-test-'));
  try {
    const ahora = Date.now();
    const jetsam = `${JSON.stringify({ timestamp: '2026-12-29 20:32:37 +0000' })}\n${JSON.stringify({
      date: '2026-12-29 20:32:37 +0000',
      largestProcess: 'Google Chrome Helper',
      processes: [{ name: 'Google Chrome', pid: 4123 }],
    })}`;
    writeFileSync(join(dir, 'JetsamEvent-2026-12-29-203237.ips'), jetsam);

    const ok = recolectarInformes([dir], { desdeMs: ahora - 10 * 60_000, deadlineMs: ahora + 10_000 });
    assert.equal(ok.lineas.length, 1);
    assert.deepEqual(ok.pids, ['4123']);

    const vencido = recolectarInformes([dir], { desdeMs: ahora - 10 * 60_000, deadlineMs: ahora - 1 });
    assert.equal(vencido.lineas.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('el script sale con código 0 fuera de macOS sin ejecutar comandos de Darwin', () => {
  if (process.platform === 'darwin') return;
  const salida = execFileSync(process.execPath, ['scripts/ci/diagnostico-sigkill-macos.mjs'], { encoding: 'utf8' });
  assert.match(salida, /solo aplica a macOS/);
});
