// Arnés de tests/contextoProyecto.test.ts (FE-04/FE-13): lecturas externas por proyecto, con puertas y fallos controlables.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const mem = new Map();
globalThis.localStorage = { getItem:k=>mem.get(k)??null, setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k) };
globalThis.window = globalThis;
globalThis.addEventListener=()=>{};
const trueInterval=globalThis.setInterval;
globalThis.setInterval=()=>0;
const fixture = globalThis.fixture = {
 gates:{}, fails:new Set(), calls:[], docker:{}, linked:{},
 appState: { activeProject:'A', projects:[{path:'A',name:'A'},{path:'B',name:'B'}],sessions:{},chatLayout:{root:{kind:'chat',key:'main',session:null},active:'main'},recentSessions:[], permissionsBySession:{},sendErrBySession:{},streamingBySession:{},modelBySession:{},queuedBySession:{},turnsBySession:{},brainEntries:[],brainInferences:[],tasks:[],jevDecisions:[],studioScreens:[],dockerContainers:[],workspaceFiles:[],localServices:[],gitStatus:null,theme:'dark',contextLoad:{project:'A',loading:false,failed:[]}},
 appActions:{pushToast:()=>{}},
};
const stubs = new Map([
 ['src/app/store.ts','export const appState=globalThis.fixture.appState; export const appActions=globalThis.fixture.appActions;'],
 ['src/app/control/controlStore.ts','export const controlActions={}; export const pendingAttention=()=>[]; export const attentionProject=()=>null;'],
 ['src/next3/data/composer.ts','export const insertInto=()=>{}; export const send=async()=>{throw new Error("envío inesperado en arnés de lectura")};'],
 ['src/next3/data/quota.ts','export const startQuota=()=>{};'],
 ['src/next3/data/sessionConfig.ts','export const createConfigured=()=>{};export const effortOf=()=>"Medio";export const engineLabel=x=>x;'],
 ['src/app/domain/slashCommands.ts','export const EFFORT_MAP={Medio:"medium"};'],
 ['src/next3/ui/editor.ts','export const persistDrafts=()=>{};'],
 ['src/unifiedDiff.ts','export const unifiedDiff=()=>({rows:[]});'],
 ['src/ipc.ts',`
 const f=globalThis.fixture;
 const go=async(k,p,v)=>{ if(f.gates[k+p]) await f.gates[k+p]; if(f.fails.has(k+p)) throw new Error('fallo '+k+p); return v; };
 const c=(id)=>({id,name:id,image:'img',state:'running',ports:[],health:null,service:null});
 export const brain={
 links:(p)=>go('links',p,[]),
 canvas:(p)=>go('canvas',p,null),
 saveCanvas:async()=>{},link:async()=>{},unlink:async()=>{}
 };
 export const dockerContainers={
  list:(p)=>go('docker',p,{status:'ok',message:null,engine:'docker',composeFiles:[],compose:[c('compose-'+p)],linked:f.linked[p]??[c('linked-'+p)],unlinked:[c('global-daemon')],images:[],stats:{}}),
  action:async(p,id,a)=>{ f.calls.push([p,id,a]); if(f.fails.has('action'+p)) throw new Error('fallo accion'); }
 };
 export const sandboxes={list:async()=>[]}; export const workSessions={current:async()=>null};
 export const git={log:(p)=>go('log',p,[{hash:p.repeat(40),subject:'commit-'+p,author:'a',date:'2026-12-09',refs:''}]),branchInventory:(p)=>go('branches',p,null),status:async(p)=>{ f.calls.push(['status',p]); return {branch:'main',changes:[]}; },diffRef:async(...args)=>{f.calls.push(['diff',...args]);return {old:'index',new:'working'};}};
 export const githubPr={listRepo:(p)=>go('pulls',p,{authenticated:!f.fails.has('noauth'+p),error:f.fails.has('pullserr'+p)?'gh: sin red':null,pulls:[{number:p==='A'?101:201,title:'PR-'+p,branch:'same',url:'u',state:'OPEN',isDraft:false,checksPassed:0,checksFailed:0,checksPending:0}]})};
 export const pr={};
 export const cancelReview=async()=>{};
 export const gitOps={stage:async(...args)=>{f.calls.push(['stage',...args]);if(f.fails.has('stage'))throw new Error('stage failed');},unstage:async(...args)=>{f.calls.push(['unstage',...args]);}};
 export const sessions={gitStatus:async(id)=>{f.calls.push(['session-status',id]);return {branch:'task',changes:[]};}};
 export const flowRuntime={}; export const tasks={};
 export const coolify={listLinks:(p)=>go('deploys',p,[])};
 export const api={openWorktree:async()=>{}};
 `]
]);
registerHooks({resolve(spec,ctx,next){
 let url;
 if(spec.startsWith('.') && ctx.parentURL?.startsWith('file:')){
   url=new URL(spec,ctx.parentURL);
   if(!existsSync(fileURLToPath(url)) && existsSync(fileURLToPath(url)+'.ts'))url=new URL(url.href+'.ts');
 }else if(spec.startsWith('file:')) url=new URL(spec);
 if(url){const p=fileURLToPath(url);const rel=relative(repo,p);const key=rel.startsWith('..')?null:rel.split(sep).join('/');if(key&&stubs.has(key))return{url:'data:text/javascript,'+encodeURIComponent(stubs.get(key)),shortCircuit:true};if(p.endsWith('.ts'))return{url:url.href,shortCircuit:true};}
 return next(spec,ctx);
}});
fixture.appState.activeProject='A';
const {RealBackend}=await import(pathToFileURL(repo+'/src/next3/data/real.ts'));
const backend=new RealBackend();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const gate=(k)=>{ let open; fixture.gates[k]=new Promise(r=>open=()=>{delete fixture.gates[k];r();}); return open; };
const ids=w=>w.containers.map(c=>c.id).sort();
const switchTo=async(p)=>{ fixture.appState.activeProject=p; return backend.loadExternal(p); };
await switchTo('A');
let w=await backend.world();
assert.deepEqual(ids(w),['compose-A','linked-A'],'solo compose y vinculados pertenecen al proyecto');
assert.equal(w.prs[0].title,'PR-A'); assert.equal(w.sync.docker,'ok');

// 1. B lenta: durante la carga no hay nada de A y el estado es «cargando».
const openDockerB=gate('dockerB'), openPullsB=gate('pullsB');
const pB=switchTo('B'); await wait(20);
w=await backend.world();
assert.deepEqual(w.containers,[],'B cargando: ningún contenedor de A'); assert.deepEqual(w.prs,[],'B cargando: ninguna PR de A'); assert.deepEqual(w.commits,[]);
assert.equal(w.sync.docker,'cargando'); assert.equal(w.sync.project,'B');
openDockerB(); openPullsB(); await pB;
w=await backend.world();
assert.deepEqual(ids(w),['compose-B','linked-B']); assert.equal(w.prs[0].title,'PR-B');

// 2. Un endpoint de B falla al llegar de A: error explícito, sin datos de A ni lista vacía falsa.
fixture.fails.add('dockerA'); fixture.fails.add('pullsA');
await switchTo('A'); w=await backend.world();
assert.deepEqual(w.containers,[]); assert.deepEqual(w.prs,[]);
assert.equal(w.sync.docker,'error','fallo ≠ vacío'); assert.equal(w.sync.pulls,'error');
assert.equal(w.commits[0].msg,'commit-A','lo que sí cargó se muestra');
await assert.rejects(backend.containerAction('compose-B','stop'),/no está confirmado/,'sin contexto coherente no se actúa');
await assert.rejects(backend.containerAction('compose-A','stop'),/no está confirmado/);
assert.equal(fixture.calls.length,0);
fixture.fails.clear();

// 3. A→B→A rápido: la respuesta tardía de B no cruza a A.
await switchTo('A');
const openLogB=gate('logB'); const openDocB=gate('dockerB');
const pB2=switchTo('B'); await wait(10);
await switchTo('A');
openLogB(); openDocB(); await pB2; await wait(20);
w=await backend.world();
assert.equal(w.sync.project,'A'); assert.deepEqual(ids(w),['compose-A','linked-A']); assert.equal(w.commits[0].msg,'commit-A'); assert.equal(w.prs[0].title,'PR-A');

// 4. Refresco parcial: un fallo del mismo proyecto marca error y conserva lo ya leído de ese proyecto.
fixture.fails.add('dockerA'); await backend.loadExternal('A'); fixture.fails.clear();
w=await backend.world();
assert.equal(w.sync.docker,'error'); assert.deepEqual(ids(w),['compose-A','linked-A']);
await backend.loadExternal('A');

// Un contenedor sin vincular es global: no se presenta como propio ni se envía al IPC.
await assert.rejects(backend.containerAction('global-daemon','stop'),/no está confirmado/);
assert.equal(fixture.calls.length,0);

// 5. La acción refresca con el DTO real y refleja el resultado.
fixture.linked.A=[{id:'linked-A',name:'linked-A',image:'img',state:'exited',ports:[],health:null,service:null}];
await backend.containerAction('linked-A','stop');
assert.deepEqual(fixture.calls.at(-1),['A','linked-A','stop']);
w=await backend.world(); assert.equal(w.containers.find(c=>c.id==='linked-A').state,'stopped');
fixture.fails.add('actionA');
await assert.rejects(backend.containerAction('linked-A','start'),/fallo accion/);

// 6. Una respuesta de GitHub con error o sin sesión (FE-08) es lectura fallida con su mensaje, no «sin PR».
fixture.fails.add('pullserrA'); await backend.loadExternal('A'); w=await backend.world();
assert.equal(w.sync.pulls,'error'); assert.equal(w.sync.pullsMessage,'gh: sin red');
fixture.fails.clear(); fixture.fails.add('noauthA'); await backend.loadExternal('A'); w=await backend.world();
assert.equal(w.sync.pulls,'error'); assert.match(w.sync.pullsMessage,/no está conectado/);
fixture.fails.clear(); await backend.loadExternal('A'); w=await backend.world();
assert.equal(w.sync.pulls,'ok'); assert.equal(w.sync.pullsMessage,null); assert.equal(w.prs[0].title,'PR-A');
// 7. Larry separa el HEAD del proyecto del HEAD del worktree de la sesión.
fixture.calls=[];
let source=await backend.larryStatus();
assert.equal(source.source,'proyecto'); assert.equal(source.sessionId,null);
assert.deepEqual(fixture.calls.at(-1),['status','A']);
fixture.appState.sessions['42']={id:42,project:'A',worktree:'/tmp/task-42/'};
fixture.appState.chatLayout.root.session='42';
source=await backend.larryStatus();
assert.equal(source.source,'tarea'); assert.equal(source.sessionId,42);
assert.deepEqual(fixture.calls.at(-1),['session-status',42]);
await backend.larryDiff('new.txt','unstaged','old.txt',source.sessionId);
assert.deepEqual(fixture.calls.at(-1),['diff','A','unstaged','new.txt',{orig:'old.txt',session:42}]);

// La navegación entrega ruta absoluta, sesión y ruta Git; un error no se convierte en éxito.
fixture.appActions.openFileInEditor=async(...args)=>{fixture.calls.push(['open',...args]); return true;};
assert.equal(await backend.larryOpenFile('src/a.ts',42),true);
assert.deepEqual(fixture.calls.at(-1),['open','/tmp/task-42/src/a.ts',42,'src/a.ts']);
assert.equal(await backend.larryOpenFile('src/a.ts',null),true);
assert.deepEqual(fixture.calls.at(-1),['open','A/src/a.ts',null,'src/a.ts']);
fixture.appActions.openFileInEditor=async()=>false;
assert.equal(await backend.larryOpenFile('src/a.ts',42),false);
delete fixture.appState.sessions['42'];
await assert.rejects(backend.larryOpenFile('src/a.ts',42),/checkout/);
// La mutación conserva el snapshot revisado y sólo prepara los archivos seleccionados.
fixture.appState.sessions['42']={id:42,project:'A',worktree:'/tmp/task-42/'};
const reviewed={project:'A',checkout:'/tmp/task-42/',source:'tarea',sessionId:42,tasks:[],status:{branch:'task',changes:[
 {path:'new.txt',orig:'old.txt',status:'R',staged:'R',unstaged:'M'},
 {path:'other.txt',orig:null,status:'M',staged:null,unstaged:'M'},
]}};
await backend.larrySetStaged(reviewed,['new.txt'],'preparar');
assert.deepEqual(fixture.calls.at(-1),['stage','A',['new.txt'],42]);
await backend.larrySetStaged(reviewed,['new.txt'],'retirar');
assert.deepEqual(fixture.calls.at(-1),['unstage','A',['old.txt','new.txt'],42]);
fixture.fails.add('stage');
await assert.rejects(backend.larrySetStaged(reviewed,['new.txt'],'preparar'),/stage failed/);
fixture.fails.clear();
const count=fixture.calls.length;
fixture.appState.activeProject='B';
await assert.rejects(backend.larrySetStaged(reviewed,['new.txt'],'preparar'),/checkout activo/);
fixture.appState.activeProject='A';
fixture.appState.chatLayout.root.session=null;
await assert.rejects(backend.larrySetStaged(reviewed,['new.txt'],'preparar'),/checkout activo/);
fixture.appState.chatLayout.root.session='42';
fixture.appState.sessions['42'].worktree='/tmp/moved';
await assert.rejects(backend.larrySetStaged(reviewed,['new.txt'],'preparar'),/checkout activo/);
assert.equal(fixture.calls.length,count,'un contexto obsoleto no llega al IPC de escritura');
console.log('ok'); process.exit(0);
