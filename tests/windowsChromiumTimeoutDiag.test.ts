// CA-01: cuando Page.navigate expira, el error dice hasta dónde llegó el documento
// (pausado en Fetch, recibido por el proxy, con respuesta) y si el bucle de Node se retrasó.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';

const { networkGate, launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

const hasChromium = (() => { try { probe(); return true; } catch { return false; } })();

test('el proxy QA cuenta solo las peticiones permitidas que recibe', async () => {
  const gate = await networkGate(['http://127.0.0.1:19873']);
  try {
    assert.equal(gate.received, 0);
    const status = await new Promise(resolve => {
      request({ host: '127.0.0.1', port: gate.port, path: 'http://169.254.169.254/latest' }, r => {
        r.resume(); resolve(r.statusCode);
      }).end();
    });
    assert.equal(status, 403);
    assert.equal(gate.received, 0);
  } finally { gate.close(); }
});

test('Page.navigate expirado nombra la etapa del documento y el retraso del bucle', { skip: !hasChromium, timeout: 30_000 }, async () => {
  // Servidor que acepta la petición y nunca responde: el commit no llega.
  const held = new Set<import('node:http').ServerResponse>();
  const server = createServer((_req, res) => { held.add(res); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // Si el navegador no arranca, el servidor también se cierra: si no, el archivo no termina.
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await launch({ origins: [origin], headless: true });
    await assert.rejects(
      browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/' } }),
      (e: Error) => {
        assert.match(e.message, /^qa_timeout_uncertain: Page\.navigate late=-?\d+ms documentPaused=1 gateReceived=1 documentResponses=0$/);
        return true;
      },
    );
  } finally {
    await browser?.close();
    for (const res of held) res.destroy();
    server.closeAllConnections();
    server.close();
  }
});

test('un script bloqueado se atribuye a la página navegada con su origen y sin ruta', { skip: !hasChromium, timeout: 30_000 }, async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><script src="http://127.0.0.1:1/privado/x.js?q=1"></script>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await launch({ origins: [origin], headless: true });
    await browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/' } });
    const { observation } = await browser.command({ sequence: 2, action: { kind: 'logs' } });
    // Edge can report failures from its own targets in the same log.
    const failed = observation.logs.filter((e: { kind: string; target?: string }) =>
      e.kind === 'network-failed' && e.target === 'page');
    assert.deepEqual(failed.map((e: Record<string, unknown>) => [e.target, e.resource, e.blockedOrigin, e.blockedScheme]),
      [['page', 'Script', 'http://127.0.0.1:1', undefined]]);
    assert.doesNotMatch(JSON.stringify(observation.logs), /privado|q=1/);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
