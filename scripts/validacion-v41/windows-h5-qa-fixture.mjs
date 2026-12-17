// Owned loopback endpoints for the native H5 Browser QA run. No external traffic.
import { createServer } from 'node:http';
import { once } from 'node:events';

async function bind(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

export async function makeQaFixture() {
  const observations = { navigation: [], cookieChecks: [], blockedOriginHits: 0 };
  const denied = createServer((_req, res) => {
    observations.blockedOriginHits++;
    res.end('unexpected request');
  });
  const deniedOrigin = await bind(denied);
  const fixture = createServer((req, res) => {
    const { pathname, search } = new URL(req.url, 'http://127.0.0.1');
    observations.navigation.push(pathname + search);
    if (pathname === '/qa/redirect') {
      res.writeHead(302, { Location: deniedOrigin + '/qa-denied' }).end();
      return;
    }
    if (pathname === '/qa/missing') {
      res.writeHead(500).end('synthetic error');
      return;
    }
    if (pathname === '/qa/seed-cookie') res.setHeader('Set-Cookie', 'h5_qa_fixture=1; SameSite=Strict; Path=/');
    if (pathname === '/qa/profile' && !search) {
      observations.cookieChecks.push(Boolean(req.headers.cookie?.includes('h5_qa_fixture=1')));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><meta charset="utf-8"><title>Reserva QA</title>' +
      '<style>body{font:18px system-ui;margin:40px;min-height:1100px}label,button,output{margin:16px;display:block}</style>' +
      '<h1>Reserva de prueba</h1><label>Nombre <input id="qa-name"></label>' +
      '<label>Horario <select id="qa-slot"><option value="am">Mañana</option><option value="pm">Tarde</option></select></label>' +
      '<button id="qa-save" type="button">Reservar</button><output id="qa-result">Pendiente</output>' +
      '<script>document.getElementById("qa-save").onclick = () => {' +
      'document.getElementById("qa-result").textContent = "Reserva confirmada para " + ' +
      'document.getElementById("qa-name").value + " (" + document.getElementById("qa-slot").value + ")";};' +
      'console.error("Diagnóstico sintético de QA"); fetch("/qa/missing").catch(() => {});</script>');
  });
  try {
    const origin = await bind(fixture);
    return {
      origin, observations,
      close() {
        for (const server of [fixture, denied]) {
          server.close();
          server.closeAllConnections();
        }
      },
    };
  } catch (error) {
    denied.close();
    throw error;
  }
}
