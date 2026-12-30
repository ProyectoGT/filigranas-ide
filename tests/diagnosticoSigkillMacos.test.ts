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
  PREDICADO_LOG,
  recolectarInformes,
  resumirInformeCrashTexto,
  resumirInformeIps,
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
  assert.match(PREDICADO_LOG, /runningboardd/);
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
