// CA-01: cuando Page.navigate expira, el error dice hasta dónde llegó el documento
// (pausado en Fetch, recibido por el proxy, con respuesta) y si el bucle de Node se retrasó.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';

const { networkGate, launch, probe, navigationDiagnosis } = await import('../src-tauri/src/browser/runtime.mjs');
const mount = await import('./mountChromium.ts');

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

test('#298: el diagnóstico distingue navegador, página y red, con límite corto y sin exponer datos', async () => {
  const at = Date.now();
  const seen = {
    any: { method: 'Target.targetInfoChanged', source: 'browser', at },
    page: { method: 'Page.frameStartedNavigating', source: 'page', at: at - 9000 },
  };
  const calls: unknown[][] = [];
  const responde = (sinRespuesta: string[]) => (...args: [string, object, string?]) => {
    calls.push([args[0], args[2]]);
    return sinRespuesta.includes(args[0]) ? new Promise(() => {}) : Promise.resolve({ secreto: 'http://privado/' });
  };
  // Al menos los 9000 ms de antigüedad, sin máximo: un equipo lento solo puede sumar.
  const eventos = String.raw`lastEvent=Target\.targetInfoChanged/browser/\d+ms lastPageEvent=Page\.frameStartedNavigating/page/(?:9\d{3}|\d{5,})ms$`;

  assert.match(await navigationDiagnosis(responde([]), 'S', seen, 50),
    new RegExp(String.raw`^browser=ok/\d+ms page=ok/\d+ms network=ok/\d+ms ` + eventos));
  assert.deepEqual(calls, [['Browser.getVersion', undefined], ['Runtime.evaluate', 'S'], ['Storage.getCookies', undefined]]);
  assert.match(await navigationDiagnosis(responde(['Runtime.evaluate', 'Storage.getCookies']), 'S', seen, 50),
    new RegExp(String.raw`^browser=ok/\d+ms page=no/\d+ms network=no/\d+ms ` + eventos));
  assert.match(await navigationDiagnosis(responde(['Browser.getVersion', 'Runtime.evaluate', 'Storage.getCookies']), 'S', seen, 50),
    new RegExp(String.raw`^browser=no/\d+ms page=no/\d+ms network=no/\d+ms ` + eventos));

  // Un error de CDP cuenta como respuesta y su texto no se copia.
  const falla = () => Promise.reject(Error('http://privado/'));
  assert.match(await navigationDiagnosis(falla, 'S', { any: undefined, page: undefined }, 50),
    /^browser=error\/\d+ms page=error\/\d+ms network=error\/\d+ms lastEvent=none lastPageEvent=none$/);
});

/** Navega a un servidor que acepta la petición y nunca responde: el commit no llega. */
async function navegacionExpirada(abrir: typeof mount.launch, esperado: RegExp) {
  const held = new Set<import('node:http').ServerResponse>();
  const server = createServer((_req, res) => { held.add(res); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // Si el navegador no arranca, el servidor también se cierra: si no, el archivo no termina.
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await abrir({ origins: [origin], headless: true });
    await assert.rejects(
      browser.command({ sequence: 1, action: { kind: 'navigate', url: origin + '/' } }),
      (e: Error) => {
        assert.match(e.message, esperado);
        return true;
      },
    );
  } finally {
    await browser?.close();
    for (const res of held) res.destroy();
    server.closeAllConnections();
    server.close();
  }
}

// Sin diagnoseNavigation, como lo abre la aplicación: el texto termina en documentResponses.
// Espera el almacén de cookies para evitar el bloqueo de perfil nuevo en Windows (#298);
// 45 s: hasta 25 s de espera de cookies + 10 s de Page.navigate expirado + arranque y cierre.
test('Page.navigate expirado nombra la etapa del documento y el retraso del bucle', { skip: !hasChromium, timeout: 45_000 }, () =>
  navegacionExpirada(config => launch(config, { waitForCookieStore: true, ...mount.mountProfileOptions }),
    /^qa_timeout_uncertain: Page\.navigate late=-?\d+ms documentPaused=1 gateReceived=1 documentResponses=0$/));

// El estado de page no se fija: con la navegación pendiente, no respondió en Windows y sí en macOS.
// 45 s, como otros montajes: mount.launch puede gastar 10 s más en su reintento de arranque.
test('#298: en los montajes, Page.navigate expirado añade si responden el navegador, la página y la red', { skip: !hasChromium, timeout: 45_000 }, () =>
  navegacionExpirada(mount.launch,
    /^qa_timeout_uncertain: Page\.navigate late=-?\d+ms documentPaused=1 gateReceived=1 documentResponses=0 browser=ok\/\d+ms page=(ok|no|error)\/\d+ms network=ok\/\d+ms lastEvent=[A-Za-z.]+\/(browser|page|other)\/\d+ms lastPageEvent=[A-Za-z.]+\/page\/\d+ms$/));

// 45 s: hasta 25 s de espera de cookies en perfil nuevo (#298) + arranque, navegación y cierre.
test('un script bloqueado se atribuye a la página navegada con su origen y sin ruta', { skip: !hasChromium, timeout: 45_000 }, async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><script src="http://127.0.0.1:1/privado/x.js?q=1"></script>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    browser = await launch({ origins: [origin], headless: true }, { waitForCookieStore: true, ...mount.mountProfileOptions });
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
