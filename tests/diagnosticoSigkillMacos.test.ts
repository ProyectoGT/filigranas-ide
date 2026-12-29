import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  limitarLineas,
  recolectarInformes,
  resumirInformeCrashTexto,
  resumirInformeIps,
  sanitizarLinea,
} from '../scripts/ci/diagnostico-sigkill-macos.mjs';

test('sanitizarLinea redacta rutas de usuario, temporales, URLs, correos y secretos', () => {
  const entrada =
    'amfid killed /Users/ana/Library/Chrome --dir=/private/var/folders/ab/cd/T/tmp1 https://example.test/?a=1 ana@example.test token=secreto123 Bearer abcdef123456';
  const salida = sanitizarLinea(entrada, { home: '/Users/ana' });
  assert.doesNotMatch(salida, /ana/);
  assert.doesNotMatch(salida, /\/var\/folders/);
  assert.doesNotMatch(salida, /example\.test/);
  assert.doesNotMatch(salida, /secreto123/);
  assert.doesNotMatch(salida, /abcdef123456/);
  assert.match(salida, /\[ruta-usuario\]/);
  assert.match(salida, /\[ruta-temp\]/);
  assert.match(salida, /\[url\]/);
  assert.match(salida, /token=\[omitido\]/);
});

test('resumirInformeIps extrae namespace, motivo y señal sin volcar el informe completo', () => {
  const cabecera = JSON.stringify({ app_name: 'Google Chrome', timestamp: '2026-12-29 20:32:37.00 +0000', bug_type: '309' });
  const cuerpo = JSON.stringify({
    procName: 'Google Chrome',
    captureTime: '2026-12-29 20:32:37.1234 +0000',
    exception: { type: 'EXC_BAD_ACCESS (SIGKILL (Code Signature Invalid))', signal: 'SIGKILL', subtype: 'UNKNOWN_0x32' },
    termination: {
      namespace: 'CODESIGNING',
      code: 2,
      indicator: 'Invalid Page',
      byProc: 'kernel_task',
      reasons: ['Namespace CODESIGNING, Code 2 Invalid Page'],
    },
    threads: [{ frames: [{ imageName: '/Users/runner/secret/path' }] }],
  });
  const resumen = resumirInformeIps(`${cabecera}\n${cuerpo}`, { home: '/Users/runner' });
  assert.ok(resumen);
  assert.match(resumen, /proceso=Google Chrome/);
  assert.match(resumen, /SIGKILL/);
  assert.match(resumen, /namespace=CODESIGNING/);
  assert.match(resumen, /code=2/);
  assert.match(resumen, /indicator=Invalid Page/);
  assert.match(resumen, /byProc=kernel_task/);
  assert.doesNotMatch(resumen, /runner/);
  assert.doesNotMatch(resumen, /frames/);
});

test('resumirInformeCrashTexto extrae solo las cabeceras de terminación', () => {
  const crash = [
    'Process:               Google Chrome [4123]',
    'Path:                  /Users/runner/Applications/Google Chrome.app',
    'Date/Time:             2026-12-29 20:32:37 +0000',
    'Exception Type:        EXC_CRASH (SIGKILL)',
    'Termination Reason:    Namespace JETSAM, Code 1',
    'Thread 0 Crashed:',
    '0   libsystem_kernel.dylib 0x00000001',
  ].join('\n');
  const resumen = resumirInformeCrashTexto(crash, { home: '/Users/runner' });
  assert.ok(resumen);
  assert.match(resumen, /Exception Type: EXC_CRASH \(SIGKILL\)/);
  assert.match(resumen, /Termination Reason: Namespace JETSAM, Code 1/);
  assert.doesNotMatch(resumen, /Thread 0/);
  assert.doesNotMatch(resumen, /runner/);
});

test('recolectarInformes filtra por nombre, ventana temporal y límite de cantidad', () => {
  const dir = mkdtempSync(join(tmpdir(), 'filigranas-ips-test-'));
  try {
    const ahora = Date.now();
    const ips = `${JSON.stringify({ app_name: 'Google Chrome' })}\n${JSON.stringify({
      procName: 'Google Chrome',
      captureTime: '2026-12-29 20:32:37 +0000',
      exception: { signal: 'SIGKILL' },
      termination: { namespace: 'SIGNAL', code: 9 },
    })}`;

    const reciente = join(dir, 'Google Chrome-2026-12-29-203237.ips');
    const antiguo = join(dir, 'Google Chrome-2026-12-29-190000.ips');
    const ajeno = join(dir, 'Safari-2026-12-29-203237.ips');

    writeFileSync(reciente, ips);
    writeFileSync(antiguo, ips);
    writeFileSync(ajeno, ips);

    const haceUnaHora = new Date(ahora - 60 * 60 * 1000);
    utimesSync(antiguo, haceUnaHora, haceUnaHora);

    const informes = recolectarInformes([dir], { ahoraMs: ahora, ventanaMs: 10 * 60 * 1000, maxInformes: 5 });
    assert.equal(informes.length, 1);
    assert.match(informes[0], /Google Chrome-2026-12-29-203237\.ips/);
    assert.match(informes[0], /namespace=SIGNAL/);
    assert.doesNotMatch(informes[0], /filigranas-ips-test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('limitarLineas respeta el máximo desde el principio o desde el final', () => {
  const texto = Array.from({ length: 10 }, (_, i) => `linea-${i + 1}`).join('\n');
  assert.deepEqual(limitarLineas(texto, 3), ['linea-1', 'linea-2', 'linea-3']);
  assert.deepEqual(limitarLineas(texto, 3, { desdeFinal: true }), ['linea-8', 'linea-9', 'linea-10']);
});

test('el script sale con código 0 fuera de macOS sin ejecutar comandos de Darwin', () => {
  if (process.platform === 'darwin') return;
  const salida = execFileSync(process.execPath, ['scripts/ci/diagnostico-sigkill-macos.mjs'], {
    encoding: 'utf8',
  });
  assert.match(salida, /solo aplica a macOS/);
});
