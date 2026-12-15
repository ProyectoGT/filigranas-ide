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
  const browser = await launch({ origins: [origin], headless: true });
  try {
    await assert.rejects(
      browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/' } }),
      (e: Error) => {
        assert.match(e.message, /^qa_timeout_uncertain: Page\.navigate late=-?\d+ms documentPaused=1 gateReceived=1 documentResponses=0$/);
        return true;
      },
    );
  } finally {
    await browser.close();
    for (const res of held) res.destroy();
    server.closeAllConnections();
    server.close();
  }
});
