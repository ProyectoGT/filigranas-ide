// Private JSON-lines broker. Chromium is controlled over inherited pipes, never TCP.
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';

export function localTarget(raw, origins) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port ||
      u.username || u.password || !origins.includes(u.origin)) throw Error('qa_network_denied');
  return u;
}

export async function networkGate(origins) {
  for (const origin of origins) localTarget(origin, origins);
  const sockets = new Set();
  const proxy = createServer((req, res) => {
    req.on('error', () => res.destroy()); res.on('error', () => {});
    let u;
    try { u = localTarget(req.url, origins); } catch { res.writeHead(403).end(); return; }
    const headers = { ...req.headers, host: u.host };
    delete headers['proxy-authorization']; delete headers['proxy-connection'];
    const upstream = request({ hostname: '127.0.0.1', port: u.port, path: u.pathname + u.search,
      method: req.method, headers, timeout: 10000 }, reply => {
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('socket', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  proxy.on('clientError', (_,socket)=>socket.destroy());
  proxy.on('connect', (_, socket) => { socket.on('error',()=>{});socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  proxy.on('upgrade', (_, socket) => { socket.on('error',()=>{});socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  return { port: proxy.address().port, close() { for (const s of sockets) s.destroy(); proxy.closeAllConnections(); proxy.close(); } };
}

class Pipe {
  id = 0; pending = new Map(); listeners = []; buffer = Buffer.alloc(0);
  constructor(child) {
    this.child = child;
    const disconnected=()=> { for (const p of this.pending.values()) {clearTimeout(p.timer);p.reject(Error('qa_pipe_disconnected'));}this.pending.clear(); };
    child.stdio[3].on('error',disconnected); child.stdio[4].on('error',disconnected);
    child.stdio[4].on('data', chunk => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      if (this.buffer.length > 16 * 1024 * 1024) { child.kill(); return; }
      let end;
      while ((end = this.buffer.indexOf(0)) >= 0) {
        const msg = JSON.parse(this.buffer.subarray(0, end).toString());
        this.buffer = this.buffer.subarray(end + 1);
        if (msg.id) {
          const p = this.pending.get(msg.id); this.pending.delete(msg.id);
          if (p) { clearTimeout(p.timer); msg.error ? p.reject(Error(msg.error.message)) : p.resolve(msg.result); }
        } else for (const fn of this.listeners) fn(msg);
      }
    });
    child.on('exit', () => { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(Error('qa_browser_exited')); } this.pending.clear(); });
  }
  call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('qa_timeout_uncertain')); }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
}

function executable() {
  const candidates = process.platform === 'win32' ? [
    join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  ] : process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ] : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
  const found = candidates.find(existsSync);
  if (!found) throw Error('qa_browser_unavailable: install requires user authorization');
  return found;
}

export async function launch(config) {
  const gate = await networkGate(config.origins);
  const profile = config.profileDir || await mkdtemp(join(tmpdir(), 'filigranas-qa-'));
  if (config.profileDir) await mkdir(profile, { recursive: false });
  let child;
  try {
    child = spawn(executable(), ['--remote-debugging-pipe', `--user-data-dir=${profile}`,
      `--proxy-server=http://127.0.0.1:${gate.port}`, '--proxy-bypass-list=<-loopback>',
      '--disable-quic', '--disable-background-networking', '--disable-extensions', '--no-first-run',
      '--no-default-browser-check', '--disable-sync', '--disable-component-update',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-features=DnsOverHttps,UseDnsHttpsSvcbAlpn',
      ...(config.headless ? ['--headless=new'] : []), 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    const cdp = new Pipe(child);
    let session;
    const logs = [];
    const log = entry => { logs.push(entry); if (logs.length > 200) logs.shift(); };
    cdp.listeners.push(msg => {
      // Do not retain console arguments, request bodies, headers, query strings or exception text.
      if (msg.method === 'Runtime.consoleAPICalled') log({ kind: 'console', level: msg.params.type });
      if (msg.method === 'Runtime.exceptionThrown') log({ kind: 'exception' });
      if (msg.method === 'Network.loadingFailed') log({ kind: 'network-failed', cancelled: !!msg.params.canceled });
      if (msg.method === 'Network.responseReceived') {
        const u = new URL(msg.params.response.url);
        log({ kind: 'response', origin: u.origin, status: msg.params.response.status, type: msg.params.type });
      }
      // Popups are closed; they cannot escape the proxy even before this event.
      if (msg.method === 'Target.targetCreated' && msg.params.targetInfo.type === 'page' &&
          msg.params.targetInfo.targetId !== target) cdp.call('Target.closeTarget', { targetId: msg.params.targetInfo.targetId }).catch(() => {});
    });
    const { targetId: target } = await cdp.call('Target.createTarget', { url: 'about:blank' });
    ({ sessionId: session } = await cdp.call('Target.attachToTarget', { targetId: target, flatten: true }));
    const call = (method, params) => cdp.call(method, params, session);
    const evaluate = async expression => {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw Error('qa_page_evaluation_failed');
      return result.result.value;
    };
    await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
    await cdp.call('Browser.setDownloadBehavior', { behavior: 'deny' });
    await call('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false });
    await cdp.call('Target.setDiscoverTargets', { discover: true });
    let sequence = 0;
    let evidenceBytes = 0;
    let closed = false;
    const close = async () => {
      if (closed) return; closed = true; gate.close();
      try { await cdp.call('Browser.close'); } catch { child.kill(); }
      await new Promise(resolve => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); setTimeout(() => { child.kill(); resolve(); }, 1500).unref(); } });
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    };
    return { close, async command(cmd) {
      if (closed || cmd.sequence !== sequence + 1) throw Error('qa_sequence_denied');
      sequence++;
      if (sequence > 200) throw Error('qa_budget_exhausted');
      const a = cmd.action;
      let observation = {};
      if (a.kind === 'back' || a.kind === 'forward') {
        const history = await call('Page.getNavigationHistory');
        const entry = history.entries[history.currentIndex + (a.kind === 'back' ? -1 : 1)];
        if (!entry) throw Error('qa_history_boundary');
        localTarget(entry.url, config.origins);
        await call('Page.navigateToHistoryEntry', { entryId: entry.id });
      } else if (a.kind === 'key') {
        if (!['Tab','Enter','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace'].includes(a.key)) throw Error('qa_key_unsupported');
        await call('Input.dispatchKeyEvent', { type:'keyDown', key:a.key });
        await call('Input.dispatchKeyEvent', { type:'keyUp', key:a.key });
      } else if (a.kind === 'waitText') {
        for (let i=0;i<80;i++) {
          if (await evaluate(`document.querySelector(${JSON.stringify(a.selector)})?.innerText === ${JSON.stringify(a.expected)}`)) break;
          if (i===79) throw Error('qa_assertion_timeout');
          await new Promise(resolve=>setTimeout(resolve,50));
        }
        observation={matched:true};
      } else if (a.kind === 'drag') {
        const points=[];
        for (const selector of [a.selector,a.to]) {
          const point=await evaluate(`(() => {const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('qa_target_missing'); const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
          if (point.x<0||point.x>1100||point.y<0||point.y>760) throw Error('qa_target_outside_viewport');
          points.push(point);
        }
        await call('Input.dispatchMouseEvent',{type:'mouseMoved',...points[0]});
        await call('Input.dispatchMouseEvent',{type:'mousePressed',...points[0],button:'left',clickCount:1});
        await call('Input.dispatchMouseEvent',{type:'mouseMoved',...points[1],button:'left',buttons:1});
        await call('Input.dispatchMouseEvent',{type:'mouseReleased',...points[1],button:'left',clickCount:1});
        observation={...points[1]};
      } else if (a.kind === 'navigate') {
        localTarget(a.url, config.origins);
        const result = await call('Page.navigate', { url: a.url });
        if (result.errorText) throw Error('qa_navigation_failed: ' + result.errorText);
        // Wait for the real document, bounded. No automatic replay on timeout.
        for (let i = 0; i < 80; i++) {
          if (await evaluate(`location.href !== 'about:blank' && document.readyState === 'complete'`)) break;
          if (i === 79) throw Error('qa_navigation_timeout');
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        localTarget(await evaluate('location.href'), config.origins);
      } else if (['click', 'fill', 'select', 'inspect', 'assertText'].includes(a.kind)) {
        const sel = JSON.stringify(a.selector);
        observation = await evaluate(`(() => {
          const elements = document.querySelectorAll(${sel});
          if (elements.length !== 1) throw Error('qa_locator_not_unique');
          const el = elements[0];
          if (el.matches('input[type=password],input[autocomplete=one-time-code]') || el.closest('[data-qa-auth], [class*=captcha], [id*=captcha]')) throw Error('qa_auth_gate');
          el.scrollIntoView({block:'center', inline:'center'});
          const r = el.getBoundingClientRect(); const x = r.x+r.width/2, y = r.y+r.height/2;
          if (!r.width || !r.height || el.disabled || getComputedStyle(el).visibility !== 'visible' || !el.contains(document.elementFromPoint(x,y))) throw Error('qa_not_actionable');
          return {x,y,tag:el.tagName, text:el.matches('input,textarea') ? '' : el.innerText.slice(0,2048)};
        })()`);
        if (a.kind === 'assertText' && observation.text !== a.expected) throw Error('qa_assertion_failed');
        if (['click', 'fill', 'select'].includes(a.kind)) {
          // Overlay is page data, carries no privileged bridge and never intercepts input.
          await evaluate(`(() => {
            let c = document.getElementById('__filigranas_qa_cursor');
            if (!c) { c = document.createElement('div'); c.id='__filigranas_qa_cursor'; document.documentElement.append(c); }
            c.innerHTML=${JSON.stringify(config.glove || '')};
            c.style.cssText='pointer-events:none;position:fixed;z-index:2147483647;width:28px;height:28px;left:${observation.x - 6}px;top:${observation.y - 2}px';
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !${!!config.calm}) c.animate([{transform:'scale(1)'},{transform:'scale(.88)'},{transform:'scale(1)'}],{duration:160});
          })()`);
          await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: observation.x, y: observation.y });
          await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: observation.x, y: observation.y, button: 'left', clickCount: 1 });
          await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: observation.x, y: observation.y, button: 'left', clickCount: 1 });
          if (a.kind === 'fill') {
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: process.platform === 'darwin' ? 4 : 2 });
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA' });
            await call('Input.insertText', { text: a.value });
            if (!await evaluate(`document.querySelector(${sel}).value === ${JSON.stringify(a.value)}`)) throw Error('qa_fill_not_confirmed');
          }
          if (a.kind === 'select') await evaluate(`(() => { const e=document.querySelector(${sel}); if(e.tagName!=='SELECT') throw Error('qa_not_select'); e.value=${JSON.stringify(a.value)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
        }
      } else if (a.kind === 'scroll') {
        await evaluate(`scrollTo(${Number(a.x)},${Number(a.y)})`);
      } else if (a.kind === 'capture' || a.kind === 'assertVisual') {
        // Clean acceptance captures exclude cursor; activity photos explicitly include it.
        if (!a.includeCursor || a.kind === 'assertVisual') await evaluate(`document.getElementById('__filigranas_qa_cursor')?.remove()`);
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length > 8 * 1024 * 1024) throw Error('qa_evidence_too_large');
        evidenceBytes+=bytes.length;
        if (evidenceBytes>32*1024*1024) throw Error('qa_evidence_budget_exhausted');
        const hash = createHash('sha256').update(bytes).digest('hex');
        await mkdir(config.evidenceDir, { recursive: true });
        await writeFile(join(config.evidenceDir, hash + '.png'), bytes, { flag: 'wx' }).catch(e => { if (e.code !== 'EEXIST') throw e; });
        observation = { artifact: hash + '.png', sha256: hash, bytes: bytes.length };
        if (a.kind === 'assertVisual' && hash !== a.expectedSha256) {
          const error=Error('qa_visual_assertion_failed'); error.observation=observation; throw error;
        }
      } else if (a.kind === 'logs') observation = { logs: logs.splice(0) };
      else if (a.kind === 'dom') observation = await call('Accessibility.getFullAXTree').then(r => ({ nodes: r.nodes.slice(0, 300).map(n => ({ role: n.role?.value, name: n.name?.value?.slice(0, 200) })) }));
      else throw Error('qa_action_unsupported');
      // Text is used for assertions in memory; do not retain arbitrary page text by default.
      delete observation.text;
      return { sequence, status: 'observed', observation };
    } };
  } catch (e) { child?.kill(); gate.close(); await rm(profile, { recursive: true, force: true }).catch(() => {}); throw e; }
}

if (process.argv[2] === '--broker') {
  let runtime;
  let chain = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on('line', line => {
    chain = chain.then(async () => {
      let msg;
      try {
        if (line.length > 65536) throw Error('qa_message_too_large');
        msg = JSON.parse(line);
        if (msg.kind === 'open' && !runtime) { runtime = await launch(msg.config); return { status: 'ready' }; }
        if (msg.kind === 'stop') { await runtime?.close(); process.exitCode = 0; lines.close(); return { status: 'stopped' }; }
        if (!runtime) throw Error('qa_not_open');
        return await runtime.command(msg);
      } catch (e) { return { status: 'failed', error: String(e.message).slice(0, 300), observation:e.observation }; }
    }).then(result => process.stdout.write(JSON.stringify(result) + '\n'));
  });
  lines.on('close', () => { chain.then(() => runtime?.close()).finally(() => process.exit()); });
  process.on('SIGTERM', () => runtime?.close().finally(() => process.exit()));
}
