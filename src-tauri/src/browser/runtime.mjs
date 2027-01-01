// Private JSON-lines broker. Chromium is controlled over inherited pipes, never TCP.
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { connect, isIP } from 'node:net';
import { stripVTControlCharacters } from 'node:util';

export function localTarget(raw, origins) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port ||
      u.username || u.password || !origins.includes(u.origin)) throw Error('qa_network_denied');
  return u;
}

export async function networkGate(origins, httpsTarget, localTimeoutMs = 10000) {
  for (const origin of origins) {
    if (origin === httpsTarget?.origin && new URL(origin).protocol === 'https:') continue;
    localTarget(origin, origins);
  }
  const sockets = new Set();
  let transferred=0;
  const account=chunk=>{transferred+=chunk.length;if(transferred>32*1024*1024){for(const s of sockets)s.destroy();}};
  let received=0;
  const proxy = createServer((req, res) => {
    req.on('error', () => res.destroy()); res.on('error', () => {});
    let u;
    try { u = localTarget(req.url, origins); } catch { res.writeHead(403).end(); return; }
    received++;
    const headers = { ...req.headers, host: u.host };
    delete headers['proxy-authorization']; delete headers['proxy-connection'];
    const upstream = request({ hostname: '127.0.0.1', port: u.port, path: u.pathname + u.search,
      method: req.method, headers, timeout: localTimeoutMs }, reply => {
      reply.on('data',account);
      res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
    });
    upstream.on('socket', socket => { if(!sockets.has(socket)){sockets.add(socket);socket.once('close', () => sockets.delete(socket));} });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  proxy.on('clientError', (_,socket)=>socket.destroy());
  proxy.on('connect', (req, socket, head) => {
    socket.on('error',()=>{});
    const target=httpsTarget && new URL(httpsTarget.origin);
    if (!target || target.port || req.url !== target.hostname + ':443' || !isIP(httpsTarget.ip)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;
    }
    // Rust validated every DNS answer. Connect to exactly the selected address;
    // Chromium still verifies the original hostname's TLS certificate end to end.
    const upstream=connect({host:httpsTarget.ip,port:443});
    upstream.on('data',account);
    sockets.add(upstream);sockets.add(socket);
    upstream.setTimeout(15000,()=>upstream.destroy());
    upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());
    upstream.on('close',()=>{sockets.delete(upstream);socket.destroy();});
    socket.on('close',()=>{sockets.delete(socket);upstream.destroy();});
    upstream.on('connect',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream);upstream.pipe(socket);});
  });
  proxy.on('upgrade', (_, socket) => { socket.on('error',()=>{});socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  return { port: proxy.address().port, get received() { return received; }, close() { for (const s of sockets) s.destroy(); proxy.closeAllConnections(); proxy.close(); } };
}

const STDERR_TAIL_BYTES = 4096;
const PIPE_EXIT_GRACE_MS = 200;
const BROKER_ERROR_LIMIT = 300;
const OMITTED = '[omitido]';

function sanitizeStderrLine(raw) {
  const clean = stripVTControlCharacters(raw).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  const header = /^\[(?:\d+:\d+:)?\d+\/\d+\.\d+:[A-Z]+:([^\s\]]+?)(?::(\d+)|\((\d+)\))\] /.exec(clean);
  const text = clean.slice(header?.[0].length ?? 0)
    .replace(/\S*\bhttps?:\/\/\S+/gi, OMITTED)
    // A path may contain spaces. Its end cannot be inferred reliably.
    .replace(/(?:(?<!\w)"[^"]*|(?<!\w)'[^']*|\S*)(?:[\\/]|%[\da-f]{2}).*$/i, OMITTED)
    .replace(/(=\s*)(?!\s|(?:-\d{1,10}|[+]?\d{1,8}|[+-]?0x[\da-f]{1,8})(?=$|[\s),;\]]|\.(?:$|\s))).*$/i, '$1' + OMITTED)
    .replace(/\b(token\s*:\s*).+$/i, '$1' + OMITTED)
    .replace(/\S*@\S*/g, OMITTED)
    .replace(/\b(?:[a-z][a-z0-9-]*\.)+[a-z]{2,}\b(?![\w.-])/gi, OMITTED)
    .trim();
  if (!text || text === OMITTED) return text;
  const filename = header?.[1].split(/[\\/]/).at(-1);
  return filename && /^[\w.-]+$/.test(filename) ? `${filename}(${header[2] ?? header[3]}): ${text}` : text;
}

export class Pipe {
  id = 0; pending = new Map(); listeners = []; buffer = Buffer.alloc(0);
  #disconnection;

  constructor(child) {
    this.child = child;
    let stderrTail = Buffer.alloc(0);
    let stderrTruncated = false;
    let stderrNewlines = 0;
    child.stderr.on('error', () => {}); // A diagnostic stream must not take down CDP.
    child.stderr.on('data', chunk => {
      for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, at + 1)) stderrNewlines++;
      stderrTruncated ||= stderrTail.length + chunk.length > STDERR_TAIL_BYTES;
      stderrTail = Buffer.concat([stderrTail, chunk.subarray(-STDERR_TAIL_BYTES)]).subarray(-STDERR_TAIL_BYTES);
    });
    const failPending = reason => {
      // Shutdown only needs the outcome of Browser.close, never its diagnostics.
      for (const [id, p] of this.pending) {
        if (p.method !== 'Browser.close') continue;
        this.pending.delete(id);
        clearTimeout(p.timer);
        p.reject(Error(reason));
      }
      if (!this.pending.size) return;
      this.#disconnection = new Promise(resolve => {
        const finish = () => {
          clearTimeout(timer);
          child.off('close', finish);
          const exit = child.exitCode ?? child.signalCode ?? 'unknown';
          // A truncated first line may start in the middle of a private path.
          const firstLineEnd = stderrTruncated ? stderrTail.indexOf(10) : -1;
          const start = stderrTruncated ? (firstLineEnd < 0 ? stderrTail.length : firstLineEnd + 1) : 0;
          const prefix = `${reason} exit=${exit} stderr=`;
          const budget = BROKER_ERROR_LIMIT - prefix.length;
          let stderr = '';
          let hasDiagnostic = false;
          const rawLines = stderrTail.subarray(start).toString().split(/\r?\n|[\u2028\u2029]/);
          for (const rawLine of rawLines.reverse()) {
            let line = sanitizeStderrLine(rawLine);
            if (!line) continue;
            if (!stderr) {
              line = line.slice(-(budget - 2));
              while (JSON.stringify(line).length > budget) line = line.slice(1);
            }
            const candidate = stderr ? line + '\n' + stderr : line;
            if (JSON.stringify(candidate).length > budget) break;
            stderr = candidate;
            hasDiagnostic ||= line !== OMITTED;
          }
          if (!hasDiagnostic && stderrTail.length) {
            const lines = Math.max(stderrNewlines + Number(stderrTail.at(-1) !== 10), rawLines.filter(Boolean).length);
            stderr = lines === 1 ? '[1 línea omitida]' : `[${lines} líneas omitidas]`;
          }
          resolve(Error(prefix + JSON.stringify(stderr)));
        };
        // 'close' follows process exit and drains stderr. A live child or a lingering
        // inherited stderr descriptor must not keep the failed calls waiting.
        const timer = setTimeout(finish, PIPE_EXIT_GRACE_MS);
        child.once('close', finish);
        if ((child.exitCode !== null || child.signalCode) && child.stderr.readableEnded) finish();
      });
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        this.#disconnection.then(p.reject);
      }
      this.pending.clear();
    };
    const disconnected = () => failPending('qa_pipe_disconnected');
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
    child.on('exit', () => failPending('qa_browser_exited'));
  }
  call(method, params = {}, sessionId) {
    if (this.#disconnection) {
      if (method === 'Browser.close') return Promise.reject(Error('qa_browser_exited'));
      return this.#disconnection.then(error => { throw error; });
    }
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const started = Date.now();
      // late>0 means this Node event loop, not the browser, held the reply back.
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error(`qa_timeout_uncertain: ${method} late=${Date.now() - started - 10000}ms`)); }, 10000);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer, method });
      this.child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }

  async close(graceMs) {
    const child = this.child;
    const exited = () => child.exitCode !== null || child.signalCode !== null;
    if (exited()) return;
    // A seed must exit on its own even if the CDP pipe closes before its reply.
    try { await this.call('Browser.close'); } catch { if (graceMs === undefined && !exited()) child.kill(); }
    if (exited()) return;
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        child.off('exit', finish);
        resolve();
      };
      const timer = setTimeout(() => { child.kill(); finish(); }, graceMs ?? 1500);
      child.once('exit', finish);
    });
  }
}

function executable(explicitCandidates) {
  const candidates = explicitCandidates || (process.platform === 'win32' ? [
    join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  ] : process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ] : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']);
  const found = candidates.find(existsSync);
  if (!found) throw Error('qa_browser_unavailable: no supported Chromium/Edge executable; Safari/WKWebView cannot run this adapter');
  return found;
}

/**
 * Entorno del navegador QA. Con `__COMPAT_LAYER` (p. ej. `DetectorsAppHealth`, que Windows
 * hereda a procesos lanzados desde algunos editores) Edge se relanza sin la capa y el proceso
 * lanzado sale con 0: la tubería CDP muere y el navegador real queda huérfano.
 */
export function browserEnv(env = process.env) {
  const out = { ...env };
  for (const key of Object.keys(out)) if (key.toUpperCase() === '__COMPAT_LAYER') delete out[key];
  return out;
}

export function probe(candidates) { return {status:'available',node:process.version,browser:executable(candidates),platform:process.platform}; }

/**
 * Test mounts only (#298): after Page.navigate has already timed out, asks once whether the browser,
 * the page and the network service still answer. With a navigation pending, Runtime.evaluate went
 * unanswered on Windows but was answered on macOS: page=no does not prove a hung page, nor page=ok
 * that no navigation is pending. Reports method names and times, never URLs, params or replies.
 */
export async function navigationDiagnosis(call, session, seen, limitMs = 1000) {
  const now = Date.now();
  // Read before probing: the probes must not count as activity.
  const last = e => e ? `${e.method}/${e.source}/${now - e.at}ms` : 'none';
  const events = `lastEvent=${last(seen.any)} lastPageEvent=${last(seen.page)}`;
  const answers = async (method, params, sid) => {
    let timer;
    const state = await Promise.race([
      call(method, params, sid).then(() => 'ok', () => 'error'),
      new Promise(resolve => { timer = setTimeout(() => resolve('no'), limitMs); }),
    ]);
    clearTimeout(timer);
    return `${state}/${Date.now() - now}ms`;
  };
  const [browser, page, network] = await Promise.all([
    answers('Browser.getVersion', {}),
    answers('Runtime.evaluate', { expression: '1', returnByValue: true }, session),
    // Cookies live in the network service; the reply is discarded.
    answers('Storage.getCookies', {}),
  ]);
  return `browser=${browser} page=${page} network=${network} ${events}`;
}

export const COOKIE_STORE_TIMEOUT_MS = 25_000;
export const COOKIE_STORE_SLOW_MS = 2_000;

export function callWithDeadline(pipe, timeoutMs, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++pipe.id;
    const timer = setTimeout(() => {
      pipe.pending.delete(id);
      const error = Error(`qa_deadline_exceeded: ${method} timeoutMs=${timeoutMs}`);
      error.code = 'QA_DEADLINE_EXCEEDED';
      reject(error);
    }, timeoutMs);
    timer.unref?.();
    pipe.pending.set(id, { resolve, reject, timer });
    try {
      pipe.child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    } catch (error) {
      clearTimeout(timer);
      pipe.pending.delete(id);
      reject(error);
    }
  });
}

export async function ensureCookieStore(call, { enabled = true, timeoutMs = COOKIE_STORE_TIMEOUT_MS } = {}) {
  if (!enabled) return null;
  const started = Date.now();
  const timeout = (ms = Date.now() - started) => {
    const error = Error(`qa_cookie_store_timeout: ${ms}ms`);
    error.code = 'QA_COOKIE_STORE_TIMEOUT';
    error.cookieStoreMs = ms;
    return error;
  };
  try {
    if (timeoutMs <= 0) throw timeout(0);
    await call('Storage.getCookies', {}, undefined, timeoutMs);
    return Date.now() - started;
  } catch (error) {
    if (error?.code === 'QA_COOKIE_STORE_TIMEOUT') throw error;
    if (error?.code === 'QA_DEADLINE_EXCEEDED') throw timeout();
    const ms = Date.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    const wrapped = Error(`qa_cookie_store_failed: ${ms}ms (${message})`);
    wrapped.code = 'QA_COOKIE_STORE_FAILED';
    wrapped.cookieStoreMs = ms;
    throw wrapped;
  }
}

export async function launch(config, { candidates, localTimeoutMs, diagnoseNavigation = false, waitForCookieStore = false, cookieStoreTimeoutMs = COOKIE_STORE_TIMEOUT_MS, testProfile, motionPref } = {}) {
  let gate;
  let profile;
  let child;
  try {
    gate = await networkGate(config.origins, config.httpsTarget, localTimeoutMs);
    if (config.profileDir) {
      await mkdir(config.profileDir, { recursive: false });
      profile = config.profileDir;
    } else {
      profile = await testProfile?.create() || await mkdtemp(join(tmpdir(), 'filigranas-qa-'));
    }
    child = spawn(executable(candidates), ['--remote-debugging-pipe', `--user-data-dir=${profile}`,
      `--proxy-server=http://127.0.0.1:${gate.port}`, '--proxy-bypass-list=<-loopback>',
      '--disable-quic', '--disable-background-networking', '--disable-extensions', '--no-first-run',
      '--no-default-browser-check', '--disable-sync', '--disable-component-update',
      '--disk-cache-size=10485760', '--media-cache-size=1048576',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--disable-features=DnsOverHttps,UseDnsHttpsSvcbAlpn',
      ...(config.headless ? ['--headless=new'] : []), 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], windowsHide: true, env: browserEnv() });
    const cdp = new Pipe(child);
    let session;
    let target;
    const attached=new Map();
    const ready=new Map();
    const logs = [];
    const loaded=new Set();
    const blocked=new Map();
    const documents={paused:0,responses:0};
    const permitted=(url,method)=>{
      try {
        const u=new URL(url);
        if (config.httpsTarget) return u.origin===config.httpsTarget.origin && ['GET','HEAD'].includes(method);
        localTarget(url,config.origins); return true;
      } catch { return false; }
    };
    const log = entry => { logs.push(entry); if (logs.length > 200) logs.shift(); };
    cdp.listeners.push(msg => {
      if (msg.method==='Page.lifecycleEvent' && msg.params.name==='load') {
        loaded.add(msg.params.loaderId);if(loaded.size>200)loaded.delete(loaded.values().next().value);
      }
      if (msg.method==='Target.attachedToTarget') {
        const sid=msg.params.sessionId;
        const setup=(async()=>{
          try {
            await cdp.call('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sid);
            await cdp.call('Network.enable',{},sid);
            await cdp.call('Network.setBlockedURLs',{urls:['ws://*','wss://*']},sid);
            await cdp.call('Runtime.enable',{},sid);
            if (['page','iframe'].includes(msg.params.targetInfo.type)) {
              await cdp.call('Page.enable',{},sid);
              await cdp.call('Page.setLifecycleEventsEnabled',{enabled:true},sid);
              await cdp.call('Page.addScriptToEvaluateOnNewDocument',{source:`for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport']) {Object.defineProperty(globalThis,name,{value:undefined,writable:false,configurable:false});}`},sid);
            }
            await cdp.call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true},sid);
            await cdp.call('Runtime.runIfWaitingForDebugger',{},sid);
            return sid;
          } catch(e) { await cdp.call('Target.closeTarget',{targetId:msg.params.targetInfo.targetId});throw e; }
        })();
        attached.set(msg.params.targetInfo.targetId,setup);
        ready.get(msg.params.targetInfo.targetId)?.(setup);
        setup.catch(()=>{});
      }
      if (msg.method==='Fetch.requestPaused') {
        const r=msg.params.request;
        const allowed=permitted(r.url,r.method);
        // Only the navigated page's own document: other browser targets (Edge internals) are not this navigation.
        if (msg.params.resourceType==='Document' && msg.sessionId===session && allowed) documents.paused++;
        if (!allowed && msg.params.networkId) {
          // Origin only: enough to name the blocked service without paths, queries or bodies.
          // Opaque origins ("null") keep just the scheme, e.g. edge: or chrome-extension:.
          let origin='invalid', scheme; try { const u=new URL(r.url); origin=u.origin; if(origin==='null')scheme=u.protocol; } catch {}
          blocked.set(msg.params.networkId,{origin,scheme}); if(blocked.size>200)blocked.delete(blocked.keys().next().value);
        }
        cdp.call(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:msg.params.requestId}:{requestId:msg.params.requestId,errorReason:'BlockedByClient'},msg.sessionId).catch(()=>{});
      }
      if (msg.method==='Page.javascriptDialogOpening') {
        log({kind:'dialog',type:msg.params.type});
        cdp.call('Page.handleJavaScriptDialog',{accept:false},msg.sessionId).catch(()=>{});
      }
      // Do not retain console arguments, request bodies, headers, query strings or exception text.
      if (msg.method === 'Runtime.consoleAPICalled') log({ kind: 'console', level: msg.params.type });
      if (msg.method === 'Runtime.exceptionThrown') log({ kind: 'exception' });
      if (msg.method === 'Network.loadingFailed') {
        const b=blocked.get(msg.params.requestId); blocked.delete(msg.params.requestId);
        log({ kind: 'network-failed', cancelled: !!msg.params.canceled, error: msg.params.errorText, resource: msg.params.type,
          target: msg.sessionId===session ? 'page' : 'other',
          ...(msg.params.blockedReason ? { blockedReason: msg.params.blockedReason } : {}), ...(b ? { blockedOrigin: b.origin } : {}),
          ...(b?.scheme ? { blockedScheme: b.scheme } : {}) });
      }
      if (msg.method === 'Network.responseReceived') {
        if (msg.params.type==='Document' && msg.sessionId===session && permitted(msg.params.response.url,'GET')) documents.responses++;
        const u = new URL(msg.params.response.url);
        log({ kind: 'response', origin: u.origin, status: msg.params.response.status, type: msg.params.type,
          securityState:msg.params.response.securityState,tlsProtocol:msg.params.response.securityDetails?.protocol });
      }
      // Popups are closed; they cannot escape the proxy even before this event.
      if (msg.method === 'Target.targetCreated' && msg.params.targetInfo.type === 'page' &&
          target && msg.params.targetInfo.targetId !== target) cdp.call('Target.closeTarget', { targetId: msg.params.targetInfo.targetId }).catch(() => {});
    });
    const seen={any:undefined,page:undefined};
    if (diagnoseNavigation) cdp.listeners.push(msg => {
      const source=!msg.sessionId ? 'browser' : msg.sessionId===session ? 'page' : 'other';
      seen.any={method:msg.method,source,at:Date.now()};
      if (source==='page') seen.page=seen.any;
    });
    await cdp.call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
    ({targetId:target}=await cdp.call('Target.createTarget', { url: 'about:blank' }));
    session=await (attached.get(target)||new Promise(resolve=>ready.set(target,resolve)));
    const call = (method, params) => cdp.call(method, params, session);
    const evaluate = async expression => {
      const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw Error('qa_page_evaluation_failed');
      return result.result.value;
    };
    await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
    await cdp.call('Browser.setDownloadBehavior', { behavior: 'deny' });
    await call('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false });
    // Los mounts fijan una línea base de movimiento salvo que una prueba pida otra.
    const reducedMotion = config.reducedMotion ?? motionPref;
    if (reducedMotion === 'no-preference' || reducedMotion === 'reduce') {
      await call('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: reducedMotion }],
      });
    }
    await cdp.call('Target.setDiscoverTargets', { discover: true });
    const cookieStoreMs = await ensureCookieStore(
      (method, params, sessionId, timeoutMs) => callWithDeadline(cdp, timeoutMs, method, params, sessionId),
      { enabled: waitForCookieStore, timeoutMs: cookieStoreTimeoutMs },
    );
    if (cookieStoreMs !== null && cookieStoreMs > COOKIE_STORE_SLOW_MS) {
      console.warn(`[chromium] cookie_store_ready ${cookieStoreMs}ms`);
    }
    let sequence = 0;
    let evidenceBytes = 0;
    let closed = false;
    const close = async () => {
      if (closed) return; closed = true; gate.close();
      try {
        await cdp.close(testProfile?.capture ? 8_000 : undefined);
        if (testProfile?.capture) {
          if (child.exitCode !== 0) {
            throw Object.assign(Error('qa_test_profile_close_failed'), {
              exitCode: child.exitCode, signalCode: child.signalCode, timedOut: child.killed,
            });
          }
          await testProfile.capture(profile);
        }
      } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      }
    };
    return { close, cookieStoreMs, async health() { return await cdp.call('Browser.getVersion'); }, async command(cmd) {
      if (closed || cmd.sequence !== sequence + 1) throw Error('qa_sequence_denied');
      sequence++;
      if (sequence > 200) throw Error('qa_budget_exhausted');
      const a = cmd.action;
      if (config.httpsTarget && ['click','fill','select','key','drag'].includes(a.kind)) throw Error('qa_public_https_read_only');
      let observation = {};
      if (a.kind === 'back' || a.kind === 'forward') {
        const history = await call('Page.getNavigationHistory');
        const entry = history.entries[history.currentIndex + (a.kind === 'back' ? -1 : 1)];
        if (!entry) throw Error('qa_history_boundary');
        if (config.httpsTarget) {if(new URL(entry.url).origin!==config.httpsTarget.origin)throw Error('qa_network_denied');}
        else localTarget(entry.url, config.origins);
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
        if (config.httpsTarget) {if(new URL(a.url).origin!==config.httpsTarget.origin)throw Error('qa_network_denied');}
        else localTarget(a.url, config.origins);
        // Stage reached when the commit never came: browser never asked, the gate never got it, or no response.
        const result = await call('Page.navigate', { url: a.url }).catch(async e => {
          if (!String(e.message).startsWith('qa_timeout_uncertain')) throw e;
          const stage = `${e.message} documentPaused=${documents.paused} gateReceived=${gate.received} documentResponses=${documents.responses}`;
          if (!diagnoseNavigation) throw Error(stage);
          throw Error(`${stage} ${await navigationDiagnosis((...args) => cdp.call(...args), session, seen)}`);
        });
        if (result.errorText) throw Error('qa_navigation_failed: ' + result.errorText);
        // Wait for the real document, bounded. No automatic replay on timeout.
        for (let i = 0; i < 80; i++) {
          if (result.loaderId ? loaded.has(result.loaderId) : await evaluate(`location.href !== 'about:blank' && document.readyState === 'complete'`)) break;
          if (i === 79) throw Error('qa_navigation_timeout');
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        const current=await evaluate('location.href');
        if(config.httpsTarget){if(new URL(current).origin!==config.httpsTarget.origin)throw Error('qa_network_denied');}
        else localTarget(current,config.origins);
      } else if (['click', 'fill', 'select', 'inspect', 'assertText'].includes(a.kind)) {
        const sel = JSON.stringify(a.selector);
        observation = await evaluate(`(() => {
          const elements = document.querySelectorAll(${sel});
          if (elements.length !== 1) throw Error('qa_locator_not_unique');
          const el = elements[0];
          if (el.matches('input[type=password],input[autocomplete=one-time-code]') || el.closest('[data-qa-auth], [class*=captcha], [id*=captcha]')) throw Error('qa_auth_gate');
          el.scrollIntoView({block:'center', inline:'center'});
          const r = el.getBoundingClientRect();
          const cx = r.x + r.width/2, cy = r.y + r.height/2;
          const lowerY = r.height >= 24 ? r.y + Math.min(r.height * 0.78, r.height - 4) : cy;
          const useLower = r.width > 0 && r.height > 0 && el.contains(document.elementFromPoint(cx, lowerY));
          const x = cx, y = useLower ? lowerY : cy;
          if (!r.width || !r.height || el.disabled || getComputedStyle(el).visibility !== 'visible' || !el.contains(document.elementFromPoint(x,y))) throw Error('qa_not_actionable');
          return {x,y,tag:el.tagName, text:el.matches('input,textarea') ? '' : el.innerText.slice(0,2048)};
        })()`);
        if (a.kind === 'assertText' && observation.text !== a.expected) throw Error('qa_assertion_failed');
        if (['click', 'fill', 'select'].includes(a.kind)) {
          // Overlay is page data, carries no privileged bridge and never intercepts input.
          const size = Number(config.gloveSize) || 56;
          const hx = Number(config.gloveHotspot?.x ?? 12);
          const hy = Number(config.gloveHotspot?.y ?? 4);
          const moved = await evaluate(`(() => {
            const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || ${!!config.calm};
            let c = document.getElementById('__filigranas_qa_cursor');
            const prevLeft = c ? parseFloat(c.dataset.left || '') : NaN;
            const prevTop = c ? parseFloat(c.dataset.top || '') : NaN;
            if (!c) { c = document.createElement('div'); c.id='__filigranas_qa_cursor'; document.documentElement.append(c); }
            const left = ${observation.x} - ${hx};
            const top = ${observation.y} - ${hy};
            c.dataset.left = String(left);
            c.dataset.top = String(top);
            c.innerHTML = ${JSON.stringify(config.glove || '')};
            c.style.cssText = 'pointer-events:none;position:fixed;z-index:2147483647;width:${size}px;height:${size}px;left:' + left + 'px;top:' + top + 'px;transform-origin:${hx}px ${hy}px;filter:drop-shadow(0 3px 6px rgba(15,18,17,0.34))';
            if (reduced) return false;
            const dx = Number.isFinite(prevLeft) ? prevLeft - left : 0;
            const dy = Number.isFinite(prevTop) ? prevTop - top : 0;
            if (Math.hypot(dx, dy) > 1) {
              c.animate(
                [{transform:'translate(' + dx + 'px,' + dy + 'px) scale(1)'},{transform:'translate(0px,0px) scale(1)'}],
                {duration:140,easing:'cubic-bezier(0.22,1,0.36,1)'}
              );
              return true;
            }
            return false;
          })()`);
          if (moved) await new Promise(resolve => setTimeout(resolve, 150));
          await evaluate(`(() => {
            if (matchMedia('(prefers-reduced-motion: reduce)').matches || ${!!config.calm}) return;
            const c = document.getElementById('__filigranas_qa_cursor');
            if (!c) return;
            c.animate(
              [{transform:'translate(0,0) scale(1) rotate(0deg)'},{transform:'translate(0,2px) scale(0.9) rotate(-4deg)'},{transform:'translate(0,0) scale(1) rotate(0deg)'}],
              {duration:180,easing:'ease-out'}
            );
            const ring = document.createElement('span');
            ring.style.cssText = 'pointer-events:none;position:absolute;left:${hx - 9}px;top:${hy - 9}px;width:18px;height:18px;border-radius:999px;border:2px solid #D4AF6A;box-shadow:0 0 0 1.5px rgba(31,35,40,0.65);opacity:0';
            c.append(ring);
            ring.animate(
              [{transform:'scale(0.45)',opacity:0.95},{transform:'scale(1.6)',opacity:0}],
              {duration:300,easing:'ease-out'}
            ).onfinish = () => ring.remove();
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
        const before = (await call('Page.getFrameTree')).frameTree.frame;
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        const after = (await call('Page.getFrameTree')).frameTree.frame;
        let path;
        if (before.loaderId === after.loaderId && before.url === after.url) {
          const url = new URL(after.url);
          if (url.protocol === 'https:' || url.protocol === 'http:') path = url.pathname + url.search + url.hash;
        }
        const bytes = Buffer.from(data, 'base64');
        if (bytes.length > 8 * 1024 * 1024) throw Error('qa_evidence_too_large');
        evidenceBytes+=bytes.length;
        if (evidenceBytes>32*1024*1024) throw Error('qa_evidence_budget_exhausted');
        const hash = createHash('sha256').update(bytes).digest('hex');
        await mkdir(config.evidenceDir, { recursive: true });
        await writeFile(join(config.evidenceDir, hash + '.png'), bytes, { flag: 'wx' }).catch(e => { if (e.code !== 'EEXIST') throw e; });
        observation = { artifact: hash + '.png', sha256: hash, bytes: bytes.length, ...(path ? { path } : {}) };
        if (a.kind === 'assertVisual' && hash !== a.expectedSha256) {
          const error=Error('qa_visual_assertion_failed'); error.observation=observation; throw error;
        }
      } else if (a.kind === 'logs') observation = { logs: logs.splice(0) };
      else if (a.kind === 'dom') observation = await call('Accessibility.getFullAXTree').then(r => ({ nodes: r.nodes.slice(0, 100).map(n => ({ role: n.role?.value, name: n.name?.value?.slice(0, 120) })) }));
      else throw Error('qa_action_unsupported');
      // Text is used for assertions in memory; do not retain arbitrary page text by default.
      delete observation.text;
      return { sequence, status: 'observed', observation };
    } };
  } catch (e) {
    gate?.close();
    if (child) {
      const exited = child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : new Promise(resolve => {
            child.once('exit', resolve);
            setTimeout(() => { child.kill(); resolve(); }, 1500).unref();
          });
      child.kill();
      await exited;
    }
    for (let i = 0; profile && i < 5; i++) {
      try { await rm(profile, { recursive: true, force: true }); break; }
      catch { if (i < 4) await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    throw e;
  }
}

if (process.argv[2] === '--probe') {
  try {process.stdout.write(JSON.stringify(probe())+'\n');}catch(e){process.stdout.write(JSON.stringify({status:'unavailable',error:e.message})+'\n');process.exitCode=1;}
} else if (process.argv[2] === '--broker') {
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
        if (msg.kind === 'health') { const h=await runtime.health();return {status:'ready',engine:h.product}; }
        return await runtime.command(msg);
      } catch (e) { return { status: 'failed', error: String(e.message).slice(0, BROKER_ERROR_LIMIT), observation:e.observation }; }
    }).then(result => process.stdout.write(JSON.stringify(result) + '\n'));
  });
  lines.on('close', () => { chain.then(() => runtime?.close()).finally(() => process.exit()); });
  process.on('SIGTERM', () => runtime?.close().finally(() => process.exit()));
}
