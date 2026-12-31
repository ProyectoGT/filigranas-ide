import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { qaTarget } from '../src/next3/data/pure.ts';
// The broker has no third-party JS dependencies.
const { localTarget, networkGate, launch, probe } = await import('../src-tauri/src/browser/runtime.mjs');

test('a missing Chromium dependency fails explicitly; Safari is not a fallback',()=>{
  assert.throws(()=>probe([join(tmpdir(),'filigranas-no-browser-installed')]),/qa_browser_unavailable:.*Safari\/WKWebView/);
});

test('en Windows prefiere Chrome y usa Edge como respaldo', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'filigranas-qa-win-'));
  const prevPf = process.env.PROGRAMFILES;
  const prevPfx = process.env['PROGRAMFILES(X86)'];
  const pf = join(root, 'pf');
  const pfx = join(root, 'pfx');
  const chrome = join(pf, 'Google/Chrome/Application/chrome.exe');
  const edge = join(pfx, 'Microsoft/Edge/Application/msedge.exe');
  try {
    await mkdir(join(pf, 'Google/Chrome/Application'), { recursive: true });
    await mkdir(join(pfx, 'Microsoft/Edge/Application'), { recursive: true });
    await writeFile(chrome, '');
    await writeFile(edge, '');
    process.env.PROGRAMFILES = pf;
    process.env['PROGRAMFILES(X86)'] = pfx;

    assert.equal(probe().browser, chrome);

    await rm(chrome, { force: true });
    assert.equal(probe().browser, edge);

    await rm(edge, { force: true });
    assert.throws(() => probe(), /qa_browser_unavailable/);
  } finally {
    if (prevPf === undefined) delete process.env.PROGRAMFILES; else process.env.PROGRAMFILES = prevPf;
    if (prevPfx === undefined) delete process.env['PROGRAMFILES(X86)']; else process.env['PROGRAMFILES(X86)'] = prevPfx;
    await rm(root, { recursive: true, force: true });
  }
});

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
    const requestedTargets: string[] = [];
    const cookies: Array<string | undefined> = [];
    let forbiddenHits = 0;
    const forbidden = createServer((_, r) => { forbiddenHits++; r.end('must never be reached'); });
    await new Promise<void>(resolve => forbidden.listen(0, '127.0.0.1', resolve));
    const deniedPort = (forbidden.address() as {port:number}).port;
    const server = createServer((req, res) => {
      requestedTargets.push(req.url ?? '');
      if (req.url === '/profile') {cookies.push(req.headers.cookie);res.setHeader('set-cookie','qa_profile=1; SameSite=Strict');}
      if (req.url === '/redirect') { res.writeHead(302,{location:`http://127.0.0.1:${deniedPort}/`}).end(); return; }
      if (req.url === '/missing') { res.writeHead(500).end('fixture error'); return; }
      const dark = req.url === '/dark';
      res.setHeader('content-type','text/html');
      res.end(`<!doctype html><meta charset="utf-8"><title>Filigranas · QA local</title>
        <style>body{background:${dark ? '#171A19' : '#f8f6f1'};color:${dark ? '#ECEAE2' : '#262827'};font:18px system-ui;margin:64px;max-width:800px}h1{font-size:40px}section{background:${dark ? '#1F2422' : 'transparent'};border:1px solid ${dark ? '#343B38' : '#d5d0c6'};padding:32px;border-radius:12px}input,button,select{font:inherit;padding:12px;margin:12px 8px 12px 0}input,select{background:${dark ? '#131615' : '#ffffff'};color:${dark ? '#ECEAE2' : '#262827'};border:1px solid ${dark ? '#3E4643' : '#b8b2a6'};border-radius:6px}button{background:${dark ? '#D4AF6A' : '#303734'};color:${dark ? '#171A19' : 'white'};font-weight:600;border:0;border-radius:8px;padding:12px 20px}small{color:${dark ? '#9CA59F' : '#626860'}}output{display:block;margin:20px 0;font-weight:600}</style>
        <small>FILIGRANAS / BROWSER QA · Aplicación local de prueba${dark ? ' (fondo oscuro)' : ' (fondo claro)'}</small><h1>Reserva de una sesión</h1>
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
    const glove = cursor.split('export const QA_GLOVE_SVG = `')[1].split('`')[0].replaceAll('${QA_CURSOR_SIZE_PX}','56');
    let rt;
    try {
      rt = await launch({origins:[origin],evidenceDir,glove,gloveSize:56,gloveHotspot:{x:12,y:4},headless:true});
      let sequence=0;
      const trace: Array<Record<string, unknown>> = [];
      const command = async action => {
        const seq=++sequence;
        try { const r=await rt.command({sequence:seq,action});trace.push({sequence:seq,kind:action.kind,status:r.status});return r; }
        catch(e) {trace.push({sequence:seq,kind:action.kind,status:'failed',error:e.message});throw e;}
      };
      const fullTarget = qaTarget(origin + '/reserva/detalle?slot=pm&source=qa');
      await command({kind:'navigate',url:fullTarget.url});
      assert.ok(requestedTargets.includes('/reserva/detalle?slot=pm&source=qa'), 'FE-14: Chromium recibe ruta y query completas');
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
      const clean=await command({kind:'capture'});
      await command({kind:'assertVisual',expectedSha256:clean.observation.sha256});
      await assert.rejects(command({kind:'assertVisual',expectedSha256:'0'.repeat(64)}),/qa_visual_assertion_failed/);
      // Dark background verification with glove cursor in action.
      await command({kind:'navigate',url:origin+'/dark'});
      await command({kind:'fill',selector:'#name',value:'Usuario QA'});
      await command({kind:'select',selector:'#slot',value:'pm'});
      await command({kind:'click',selector:'#save'});
      await command({kind:'assertText',selector:'#result',expected:'Reserva confirmada'});
      const afterDark = await command({kind:'capture',includeCursor:true});
      assert.equal((await readFile(join(evidenceDir,afterDark.observation.artifact))).subarray(1,4).toString(),'PNG');
      const cleanDark = await command({kind:'capture'});
      await command({kind:'assertVisual',expectedSha256:cleanDark.observation.sha256});
      await command({kind:'navigate',url:origin+'/profile'});
      await command({kind:'navigate',url:origin+'/profile'});
      const second=await launch({origins:[origin],evidenceDir,glove,gloveSize:56,gloveHotspot:{x:12,y:4},headless:true});
      try {await second.command({sequence:1,action:{kind:'navigate',url:origin+'/profile'}});} finally {await second.close();}
      assert.equal(cookies[0],undefined);assert.equal(cookies[1],'qa_profile=1');assert.equal(cookies[2],undefined);
      await assert.rejects(rt.command({sequence,action:{kind:'logs'}}),/qa_sequence_denied/);
      await assert.rejects(command({kind:'navigate',url:origin+'/redirect'}));
      assert.equal(forbiddenHits,0,'redirect must not reach an unapproved loopback port');
      const headSha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
      const workingTreeDirty=execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim().length>0;
      const runtimeSha256=createHash('sha256').update(await readFile(new URL('../src-tauri/src/browser/runtime.mjs',import.meta.url))).digest('hex');
      await writeFile(join(evidenceDir,'activity.png'),await readFile(join(evidenceDir,after.observation.artifact)));
      await writeFile(join(evidenceDir,'activity-light.png'),await readFile(join(evidenceDir,after.observation.artifact)));
      await writeFile(join(evidenceDir,'activity-dark.png'),await readFile(join(evidenceDir,afterDark.observation.artifact)));
      await writeFile(join(evidenceDir,'local-cycle.json'),JSON.stringify({headSha,workingTreeDirty,runtimeSha256,fixture:'local synthetic booking application; real HTTP/CDP/PNG',
        fullTargetVerified:fullTarget.url,
        before:before.observation,after:after.observation,afterDark:afterDark.observation,forbiddenHits,cookieIsolationVerified:true,photo:'activity-light.png',photoDark:'activity-dark.png',trace},null,2));
      console.log(JSON.stringify({evidenceDir,before:before.observation,after:after.observation,afterDark:afterDark.observation,forbiddenHits}));
    } finally { await rt?.close(); server.closeAllConnections();server.close();forbidden.closeAllConnections();forbidden.close(); }
  });
