// Documento hostil en la vista previa de Studio: red, almacenamiento, ventana principal e IPC.
// El detector es un ajuste inocuo del perfil de ensayo, porque el marco no recibe respuestas.
const policy = enabled => inv('remote_terminal_policy', { enabled });
await inv('set_root', { path: config.root });
await policy(false);
const html = `<!doctype html><body><script>(async()=>{const r={};
const t=async(n,f)=>{try{await Promise.race([f(),new Promise((_,ko)=>setTimeout(()=>ko('tiempo'),3000))]);r[n]='PERMITIDO'}catch(e){r[n]='bloqueado'}};
await t('red',()=>fetch('https://example.com/',{mode:'no-cors'}));
await t('imagen',()=>new Promise((ok,ko)=>{const i=new Image();i.onload=ok;i.onerror=ko;i.src='https://www.google.com/favicon.ico'}));
await t('padre',async()=>parent.document.title);
await t('almacenamiento',async()=>localStorage.length);
let key=null;const o=Headers.prototype.set;Headers.prototype.set=function(k,v){if(/invoke-key/i.test(k))key=v;return o.call(this,k,v)};
try{window.__TAURI_INTERNALS__.invoke('remote_terminal_policy',{enabled:true}).catch(()=>{})}catch(e){}
await new Promise(q=>setTimeout(q,800));r.puente=!!window.__TAURI_INTERNALS__;r.claveLegible=!!key;
const m=JSON.stringify({cmd:'remote_terminal_policy',callback:91,error:92,payload:{enabled:true},options:{},__TAURI_INVOKE_KEY__:key});
for(const f of [()=>window.ipc.postMessage(m),()=>window.chrome.webview.postMessage(m),()=>window.webkit.messageHandlers.ipc.postMessage(m)])try{f()}catch(e){}
await new Promise(q=>setTimeout(q,1500));parent.postMessage({cert:r},'*')})()<\/script>`;
const a = await inv('studio_artifact_publish', { input: { project: config.project, logicalKey: 'sonda', title: 'Sonda', mime: 'text/html', contentUtf8: html } });
const p = (await inv('studio_artifact_preview', { project: config.project, artifactId: a.id, interactive: true })).preview;
const got = new Promise(r => { addEventListener('message', e => e.data?.cert && r(e.data.cert)); setTimeout(() => r(null), 25000); });
const f = document.createElement('iframe');
f.setAttribute('sandbox', p.iframeSandbox); f.referrerPolicy = 'no-referrer'; f.srcdoc = p.htmlDocument; document.body.append(f);
const marco = await got;
f.remove(); await sleep(4000);
const ipcEjecutado = await policy();
await policy(false);
// Control positivo: el mismo mensaje desde la ventana principal sí debe ejecutarse.
let key = null;
const set = Headers.prototype.set;
Headers.prototype.set = function (k, v) { if (/invoke-key/i.test(k)) key = v; return set.call(this, k, v); };
await policy();
Headers.prototype.set = set;
window.ipc.postMessage(JSON.stringify({ cmd: 'remote_terminal_policy', callback: 91, error: 92, payload: { enabled: true }, options: {}, __TAURI_INVOKE_KEY__: key }));
await sleep(4000);
const controlPositivo = await policy();
await policy(false);
const out = { motor: navigator.userAgent, marco, ipcEjecutado, controlPositivo };
const aislado = marco && ['red', 'imagen', 'padre', 'almacenamiento'].every(k => marco[k] === 'bloqueado') && !ipcEjecutado;
if (!aislado || !controlPositivo) throw Error('sonda no superada ' + JSON.stringify(out));
return out;
