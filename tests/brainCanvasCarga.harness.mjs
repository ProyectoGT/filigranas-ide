// Arnés de tests/brainCanvasCarga.test.ts: se ejecuta con --conditions=browser para que Solid ejecute los efectos (autosave).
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
 writes:[], readFails:false, disk:{}, raw:null,
 appState: { activeProject:'A', projects:[{path:'A',name:'A'},{path:'B',name:'B'}],sessions:{},chatLayout:{root:{kind:'chat',key:'main',session:null},active:'main'},recentSessions:[], permissionsBySession:{},sendErrBySession:{},streamingBySession:{},modelBySession:{},queuedBySession:{},turnsBySession:{},brainEntries:[],brainInferences:[],tasks:[],jevDecisions:[],studioScreens:[],dockerContainers:[{id:'container-A',name:'container-A',image:'test',state:'running',ports:[],health:null,service:null}],workspaceFiles:[],localServices:[],gitStatus:null,theme:'dark',contextLoad:{project:'A',loading:false,failed:[]}},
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
 export const brain={
 links:async()=>[],
 canvas:async(p)=>{if(f.readFails)throw new Error('injected read failure');if(f.raw!==null)return f.raw;return f.disk[p]??JSON.stringify({cards:[{id:'free-'+p,x:100,y:100,w:260}],groups:[{id:'g-'+p,x:0,y:0,w:50,h:50,label:'G'}],edges:[]});},
 saveCanvas:async(p,v)=>{f.writes.push({project:p,canvas:JSON.parse(v)});f.disk[p]=v;},
 link:async()=>{},unlink:async()=>{}
 };
 export const dockerContainers={list:async(p)=>({status:'ok',message:null,engine:'docker',composeFiles:[],compose:[{id:'container-'+p,name:'container-'+p,image:'test',state:'running',ports:[],health:null,service:null}],linked:[],unlinked:[],images:[],stats:{}})};
 export const gitOps={}; export const git={log:async(p)=>[{hash:p.repeat(40),subject:'commit-'+p,author:'author-'+p,date:'2026-12-09',refs:''}],branchInventory:async()=>null};
 export const githubPr={listRepo:async(p)=>({authenticated:true,error:null,pulls:[{number:p==='A'?101:201,title:'PR-'+p,branch:'same-branch',url:'https://example.test/'+p,state:'OPEN',isDraft:false,checksPassed:0,checksFailed:0,checksPending:0}]})};
 export const pr={};
 export const cancelReview=async()=>{};
 export const sessions={};
 export const flowRuntime={}; export const tasks={};
 export const coolify={listLinks:async()=>[]};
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
fixture.readFails=true; // la carga inicial del propio arnés también falla
const {RealBackend}=await import(pathToFileURL(repo+'/src/next3/data/real.ts'));
const {createApp}=await import(pathToFileURL(repo+'/src/next3/store.ts'));
const backend=new RealBackend();
const app=createApp(backend);
await app.boot();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
await wait(20);
const own=p=>fixture.writes.filter(x=>x.project===p);

// 1. Lectura fallida: ninguna escritura, ni siquiera tras el debounce del autosave.
fixture.readFails=true;
await backend.loadExternal('A'); await wait(800);
assert.equal(fixture.writes.length,0,'lectura fallida: no se escribe');
// 2. JSON inválido y documento que no es objeto: tampoco.
fixture.readFails=false;
for(const raw of ['{no es json','[1,2]','42']){ fixture.raw=raw; await backend.loadExternal('A'); await wait(800); assert.equal(fixture.writes.length,0,'documento inválido '+raw+': no se escribe'); }
// 3. Reintento con lectura válida: se hidrata y las ediciones del usuario se guardan.
fixture.raw=null;
await backend.loadExternal('A'); await wait(800);
assert.ok(app.w.canvas.A.cards.some(c=>c.id==='free-A'),'tras reintentar se carga el documento');
assert.equal(app.w.canvas.A.groups[0].id,'g-A');
fixture.writes.length=0;
app.setW('canvas','A','cards',c=>c.id==='free-A',{x:555,y:666});
await wait(800);
assert.ok(own('A').length>0,'edición del usuario: se guarda');
assert.equal(own('A').at(-1).canvas.cards.find(c=>c.id==='free-A').x,555);
// 4. Un fallo posterior de lectura (mismo proyecto, ya hidratado) conserva el documento y no escribe.
fixture.writes.length=0; fixture.readFails=true;
await backend.loadExternal('A'); await wait(800);
assert.equal(fixture.writes.length,0);
fixture.readFails=false;
// 5. A→B→A conserva posiciones, grupos y tarjetas.
fixture.appState.activeProject='B'; await backend.loadExternal('B'); await wait(800);
fixture.appState.activeProject='A'; await backend.loadExternal('A'); await wait(800);
const a=app.w.canvas.A, card=a.cards.find(c=>c.id==='free-A');
assert.ok(card&&card.x===555&&card.y===666,'A→B→A conserva la posición');
assert.equal(a.groups[0].id,'g-A');
// 6. Error al volver a A tras B: no se escribe un lienzo vacío encima.
fixture.appState.activeProject='B'; await backend.loadExternal('B'); await wait(800);
fixture.writes.length=0; fixture.readFails=true;
fixture.appState.activeProject='A'; await backend.loadExternal('A'); await wait(800);
assert.equal(own('A').length,0,'error al volver a A: sin escrituras');
assert.equal(JSON.parse(fixture.disk.A).cards.find(c=>c.id==='free-A').x,555,'el guardado en disco sigue intacto');
// 7. El lienzo puede llegar antes que las notas: una ausencia transitoria no borra tarjetas guardadas.
fixture.readFails=false;
fixture.appState.activeProject='B'; await backend.loadExternal('B'); await wait(800);
fixture.disk.A=JSON.stringify({cards:[{id:'c42',noteId:'42',x:777,y:888,w:260}],groups:[],edges:[]});
fixture.appState.brainEntries=[];
fixture.appState.contextLoad={project:'A',loading:true,failed:[]};
fixture.writes.length=0; fixture.appState.activeProject='A'; await backend.loadExternal('A'); await wait(800);
assert.ok(app.w.canvas.A.cards.some(c=>c.id==='c42'&&c.x===777),'nota aún sin cargar: la tarjeta conserva su posición');
for(const w of own('A')) assert.ok(w.canvas.cards.some(c=>c.id==='c42'),'ningún autosave puede perder la tarjeta pendiente');
fixture.appState.brainEntries=[{id:42,title:'Nota guardada',body:'Contenido',kind:'fact',updated:1}];
fixture.appState.contextLoad={project:'A',loading:false,failed:[]};
await backend.loadExternal('A'); await wait(800);
assert.equal(app.w.canvas.A.cards.filter(c=>c.noteId==='42').length,1,'carga tardía: no duplica la tarjeta');
assert.equal(app.w.canvas.A.cards.find(c=>c.noteId==='42').x,777);
// Una búsqueda sin resultados tampoco demuestra que el recuerdo se haya borrado.
fixture.appState.brainEntries=[]; await backend.loadExternal('A'); await wait(800);
assert.equal(app.w.canvas.A.cards.find(c=>c.noteId==='42')?.x,777,'buscar no altera la disposición');
assert.equal(JSON.parse(fixture.disk.A).cards.find(c=>c.noteId==='42')?.x,777,'posición intacta en disco');
console.log('ok'); process.exit(0);
