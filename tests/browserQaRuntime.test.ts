import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The broker has no third-party JS dependencies.
const { localTarget, networkGate, launch } = await import('../src-tauri/src/browser/runtime.mjs');

test('QA proxy rejects metadata, DNS aliases, private addresses and unapproved ports', async () => {
  const allowed = ['http://127.0.0.1:19873'];
  for (const url of ['http://169.254.169.254/latest', 'http://metadata.google.internal/',
    'http://localhost:19873/', 'http://[::1]:19873/', 'http://127.0.0.1:19874/',
    'https://127.0.0.1:19873/', 'file:///secret', 'http://user:pass@127.0.0.1:19873/']) {
    assert.throws(() => localTarget(url, allowed), undefined, url);
  }
  assert.equal(localTarget(allowed[0] + '/path', allowed).port, '19873');
  const gate = await networkGate(allowed);
  try {
    const status = await new Promise(resolve => {
      request({host:'127.0.0.1', port:gate.port, path:'http://169.254.169.254/latest'}, r => {
        r.resume(); resolve(r.statusCode);
      }).end();
    });
    assert.equal(status, 403);
  } finally { gate.close(); }
});

// Explicit opt-in: CI without an installed browser must not pretend real QA ran.
test('real Chromium: detect, correct and reverify a local application; capture glove and network errors',
  { skip: process.env.FILIGRANAS_REAL_BROWSER_QA !== '1' }, async () => {
    let broken = true;
    let forbiddenHits = 0;
    const forbidden = createServer((_, r) => { forbiddenHits++; r.end('must never be reached'); });
    await new Promise<void>(resolve => forbidden.listen(0, '127.0.0.1', resolve));
    const deniedPort = (forbidden.address() as {port:number}).port;
    const server = createServer((req, res) => {
      if (req.url === '/redirect') { res.writeHead(302,{location:`http://127.0.0.1:${deniedPort}/`}).end(); return; }
      if (req.url === '/missing') { res.writeHead(500).end('fixture error'); return; }
      res.setHeader('content-type','text/html');
      res.end(`<!doctype html><meta charset="utf-8"><title>Filigranas · QA local</title>
        <style>body{background:#f8f6f1;color:#262827;font:18px system-ui;margin:64px;max-width:800px}h1{font-size:40px}section{border:1px solid #d5d0c6;padding:32px;border-radius:12px}input,button,select{font:inherit;padding:12px;margin:12px 8px 12px 0}button{background:#303734;color:white;border:0;border-radius:8px}small{color:#626860}output{display:block;margin:20px 0;font-weight:600}</style>
        <small>FILIGRANAS / BROWSER QA · Aplicación local de prueba</small><h1>Reserva de una sesión</h1>
        <section><label>Nombre de prueba <input id="name" placeholder="Nombre"></label><select id="slot"><option value="am">Mañana</option><option value="pm">Tarde</option></select>
        <button id="save">Reservar</button><output id="result">Pendiente</output></section>
        <p>Datos sintéticos · navegador real · perfil aislado</p><p id="cycle">Detección → corrección → nueva verificación</p>
        <script>document.querySelector('#save').onclick=()=>{document.querySelector('#result').textContent=${broken ? "'Error: reserva no guardada'" : "'Reserva confirmada'"}};
        fetch('/missing'); console.error('fixture diagnostic');</script>`);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as {port:number}).port}`;
    const evidenceDir = process.env.FILIGRANAS_QA_EVIDENCE_DIR || await mkdtemp(join(tmpdir(), 'filigranas-qa-evidence-'));
    const cursor = await readFile(new URL('../src/qaCursor.ts',import.meta.url),'utf8');
    const glove = cursor.split('export const QA_GLOVE_SVG = `')[1].split('`')[0].replaceAll('${QA_CURSOR_SIZE_PX}','28');
    let rt;
    try {
      rt = await launch({origins:[origin],evidenceDir,glove,headless:true});
      let sequence=0;
      const command = action => rt.command({sequence:++sequence,action});
      await command({kind:'navigate',url:origin});
      await command({kind:'fill',selector:'#name',value:'Usuario QA'});
      await command({kind:'click',selector:'#save'});
      await assert.rejects(command({kind:'assertText',selector:'#result',expected:'Reserva confirmada'}),/qa_assertion_failed/);
      const before = await command({kind:'capture',includeCursor:true});
      // Real change in the running fixture application, followed by a fresh navigation.
      broken=false;
      await command({kind:'navigate',url:origin});
      await command({kind:'fill',selector:'#name',value:'Usuario QA'});
      await command({kind:'select',selector:'#slot',value:'pm'});
      await command({kind:'click',selector:'#save'});
      await command({kind:'assertText',selector:'#result',expected:'Reserva confirmada'});
      const after = await command({kind:'capture',includeCursor:true});
      assert.equal((await readFile(join(evidenceDir,after.observation.artifact))).subarray(1,4).toString(),'PNG');
      const logs = await command({kind:'logs'});
      assert.ok(logs.observation.logs.some(l => l.kind==='console' && l.level==='error'));
      assert.ok(logs.observation.logs.some(l => l.kind==='response' && l.status===500));
      await assert.rejects(rt.command({sequence,action:{kind:'logs'}}),/qa_sequence_denied/);
      await assert.rejects(command({kind:'navigate',url:origin+'/redirect'}));
      assert.equal(forbiddenHits,0,'redirect must not reach an unapproved loopback port');
      console.log(JSON.stringify({evidenceDir,before:before.observation,after:after.observation,forbiddenHits}));
    } finally { await rt?.close(); server.closeAllConnections();server.close();forbidden.closeAllConnections();forbidden.close(); }
  });
