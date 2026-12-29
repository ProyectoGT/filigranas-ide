import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  calcularVentana,
  filtrarEventosLog,
  PREDICADO_LOG,
  recolectarInformes,
  resumirInformeCrashTexto,
  resumirInformeIps,
} from '../scripts/ci/diagnostico-sigkill-macos.mjs';

test('filtrarEventosLog nunca filtra credenciales, cookies, rutas ni URLs de la review', () => {
  const salida = [
    '2026-12-29 20:32:37.100 Df launchd[1:10] Chrome[4123] exited due to SIGKILL Authorization: Bearer MARCADOR_SINTETICO',
    '2026-12-29 20:32:37.110 Df kernel[0:20] Chrome[4123] killed Cookie: a=uno; b=dos /tmp/perfil-prueba/archivo',
    '2026-12-29 20:32:37.120 Df amfid[99:30] "/Users/ana perez/Library/Chrome" code sign https://ejemplo.test/a,b?token=xyz',
    'linea suelta no estructurada con secreto=VALOR_PROHIBIDO',
  ].join('\n');

  const { lineas, omitidas } = filtrarEventosLog(salida, ['4123']);
  assert.equal(lineas.length, 3);
  assert.equal(omitidas, 1);
  const texto = lineas.join('\n');
  for (const prohibido of ['MARCADOR_SINTETICO', 'b=dos', '/tmp/', 'ana perez', 'ejemplo.test', 'VALOR_PROHIBIDO']) {
    assert.equal(texto.includes(prohibido), false, `no debe aparecer ${prohibido}`);
  }
  assert.match(texto, /emisor=launchd\[1\]/);
  assert.match(texto, /objetivoPid=4123/);
  assert.match(texto, /SIGKILL/);
});

test('filtrarEventosLog captura launchd por PID, runningboardd, amfid y <private> sin nombrar Chrome', () => {
  const salida = [
    '2026-12-29 20:32:37.100 I  launchd[1:10] [pid 4123] exited due to SIGKILL | sent by kernel_task[0]',
    '2026-12-29 20:32:37.110 I  runningboardd[120:20] [app<application.com.google.Chrome>(4123)] termination reported by launchd (2, 9, 9)',
    '2026-12-29 20:32:37.120 E  amfid[99:30] proc 4123 <private> code sign invalid',
    '2026-12-29 20:32:37.130 I  taskgated[88:40] pid=4123 killed',
    '2026-12-29 20:32:37.140 I  OtroProceso[555:50] mensaje inocuo sin relevancia',
  ].join('\n');

  const { lineas, omitidas } = filtrarEventosLog(salida, ['4123']);
  assert.equal(lineas.length, 4);
  assert.equal(omitidas, 1);
  assert.match(lineas[0], /emisor=launchd\[1\].*objetivoPid=4123.*por=kernel_task\[0\].*SIGKILL/);
  assert.match(lineas[1], /emisor=runningboardd\[120\].*objetivoPid=4123.*por=launchd.*TERMINATION/);
  assert.match(lineas[2], /emisor=amfid\[99\].*objetivoPid=4123.*CODESIGNING.*PRIVATE/);
  assert.match(lineas[3], /emisor=taskgated\[88\].*objetivoPid=4123.*KILLED/);
  assert.match(PREDICADO_LOG, /runningboardd/);
  assert.match(PREDICADO_LOG, /taskgated/);
  assert.match(PREDICADO_LOG, /termination/);
});

test('calcularVentana cubre suites largas de más de 8 minutos con SIGKILL temprano', () => {
  const inicio = '2026-12-29T20:20:00Z';
  const fin = Date.parse('2026-12-29T20:28:37Z'); // 8m37s después
  const { desdeMs, minutosLog } = calcularVentana(inicio, fin);
  assert.ok(desdeMs <= Date.parse(inicio));
  assert.ok(minutosLog >= 10, `debe cubrir 8m37s + margen, obtuvo ${minutosLog}m`);

  const defecto = calcularVentana(undefined, fin);
  assert.ok(defecto.minutosLog >= 15);
});

test('resumirInformeIps conserva hora, pid, byPid y motivos permitidos sin texto libre ni truncar hora', () => {
  const cabecera = JSON.stringify({ app_name: 'Google Chrome', timestamp: '2026-12-29 20:32:37.00 +0000' });
  const cuerpo = JSON.stringify({
    procName: 'Google Chrome',
    pid: 4123,
    captureTime: '2026-12-29 20:32:37.1234 +0000',
    exception: { type: 'EXC_BAD_ACCESS (SIGKILL)', signal: 'SIGKILL' },
    termination: {
      namespace: 'CODESIGNING',
      code: 2,
      indicator: 'Invalid Page',
      byProc: 'kernel_task',
      byPid: 0,
      reasons: ['x'.repeat(400) + ' /Users/runner/secreto Bearer TOKEN_SECRETO'],
    },
  });
  const res = resumirInformeIps(`${cabecera}\n${cuerpo}`);
  assert.ok(res);
  assert.deepEqual(res.pids, ['4123', '0']);
  assert.match(res.linea, /^hora=2026-12-29 20:32:37\.1234 \+0000 \| proceso=Google Chrome \| pid=4123 \| senal=SIGKILL \| namespace=CODESIGNING \| code=2 \| byProc=kernel_task \| byPid=0/);
  assert.equal(res.linea.includes('TOKEN_SECRETO'), false);
  assert.equal(res.linea.includes('runner'), false);
});

test('recolectarInformes incluye JetsamEvent sin Chrome en el nombre y extrae sus PIDs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-ips-test-'));
  try {
    const ahora = Date.now();
    const jetsam = `${JSON.stringify({ timestamp: '2026-12-29 20:32:37 +0000' })}\n${JSON.stringify({
      date: '2026-12-29 20:32:37 +0000',
      largestProcess: 'Google Chrome Helper',
      processes: [{ name: 'Google Chrome', pid: 4123 }, { name: 'Safari', pid: 999 }],
    })}`;
    const crash = [
      'Process:               Google Chrome [4124]',
      'Path:                  /Users/runner/Applications/Google Chrome.app',
      'Date/Time:             2026-12-29 20:32:38 +0000',
      'Exception Type:        EXC_CRASH (SIGKILL)',
      'Termination Reason:    Namespace JETSAM, Code 1',
    ].join('\n');

    writeFileSync(join(dir, 'JetsamEvent-2026-12-29-203237.ips'), jetsam);
    writeFileSync(join(dir, 'Google Chrome-2026-12-29-203238.crash'), crash);
    const antiguo = join(dir, 'Google Chrome-antiguo.crash');
    writeFileSync(antiguo, crash);
    const haceUnaHora = new Date(ahora - 60 * 60 * 1000);
    utimesSync(antiguo, haceUnaHora, haceUnaHora);

    const res = recolectarInformes([dir], { desdeMs: ahora - 10 * 60 * 1000 });
    assert.equal(res.lineas.length, 2);
    assert.ok(res.pids.includes('4123'));
    assert.ok(res.pids.includes('4124'));
    assert.equal(res.lineas.join('\n').includes('runner'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resumirInformeCrashTexto extrae solo campos permitidos', () => {
  const res = resumirInformeCrashTexto([
    'Process: Google Chrome [4125]',
    'Date/Time: 2026-12-29 20:32:39 +0000',
    'Exception Type: EXC_CRASH (SIGKILL)',
    'Termination Reason: Namespace SIGNAL, Code 9 Bearer SECRETO',
  ].join('\n'));
  assert.ok(res);
  assert.match(res.linea, /pid=4125 \| senal=SIGKILL \| namespace=SIGNAL \| code=9/);
  assert.equal(res.linea.includes('SECRETO'), false);
});

test('el script sale con código 0 fuera de macOS sin ejecutar comandos de Darwin', () => {
  if (process.platform === 'darwin') return;
  const salida = execFileSync(process.execPath, ['scripts/ci/diagnostico-sigkill-macos.mjs'], { encoding: 'utf8' });
  assert.match(salida, /solo aplica a macOS/);
});
