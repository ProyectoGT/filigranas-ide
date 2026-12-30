import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  MAC_CHROME_FOR_TESTING,
  buildMountRuntimeOptions,
  probe,
  resolveMountCandidates,
  shouldRetryStartup,
} from './mountChromium.ts';

test('#362: en macOS sin binario configurado prioriza Google Chrome for Testing con respaldo a Chrome y Edge', () => {
  const candidates = resolveMountCandidates(undefined, 'darwin');
  assert.deepEqual(candidates, [
    MAC_CHROME_FOR_TESTING,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ]);
  assert.equal(
    MAC_CHROME_FOR_TESTING,
    '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  );
});

test('#362: respeta FILIGRANAS_MOUNT_CHROMIUM explícito y conserva el comportamiento fuera de macOS', () => {
  assert.deepEqual(resolveMountCandidates('/custom/chromium', 'darwin'), ['/custom/chromium']);
  assert.deepEqual(resolveMountCandidates('C:/Chrome/chrome.exe', 'win32'), ['C:/Chrome/chrome.exe']);
  assert.equal(resolveMountCandidates(undefined, 'win32'), undefined);
  assert.equal(resolveMountCandidates(undefined, 'linux'), undefined);
});

test('#362: la selección por defecto en macOS no amplía plazos ni activa reintentos de arranque', () => {
  const macOptions = buildMountRuntimeOptions(undefined, 'darwin', {});
  assert.equal(macOptions.diagnoseNavigation, true);
  assert.equal(macOptions.waitForCookieStore, true);
  assert.equal(macOptions.candidates?.[0], MAC_CHROME_FOR_TESTING);
  assert.equal('localTimeoutMs' in macOptions, false);

  const startupTimeout = new Error('qa_timeout_uncertain: Target.setAutoAttach late=5ms');
  assert.equal(shouldRetryStartup(startupTimeout, undefined), false);
  assert.equal(shouldRetryStartup(startupTimeout, 'C:/Chrome/chrome.exe'), true);
  assert.equal(shouldRetryStartup(new Error('qa_pipe_disconnected exit=SIGKILL stderr=""'), 'C:/Chrome/chrome.exe'), false);

  const configuredOptions = buildMountRuntimeOptions('C:/Chrome/chrome.exe', 'win32', {});
  assert.deepEqual(configuredOptions.candidates, ['C:/Chrome/chrome.exe']);
  assert.equal(configuredOptions.localTimeoutMs, 30_000);
});

test('#362: probe() en macOS resuelve Chrome for Testing si existe o recurre al navegador instalado', {
  skip: process.platform !== 'darwin',
}, () => {
  const result = probe();
  assert.equal(result.status, 'available');
  assert.equal(result.platform, 'darwin');
  if (existsSync(MAC_CHROME_FOR_TESTING)) {
    assert.equal(result.browser, MAC_CHROME_FOR_TESTING);
  } else {
    assert.ok(
      result.browser === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ||
      result.browser === '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      `navegador inesperado: ${result.browser}`,
    );
  }
});
