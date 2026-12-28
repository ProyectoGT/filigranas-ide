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
 writes:[], readFails:false, saveFails:false, saveGate:null, links:{}, linkCalls:[], toasts:[], disk:{}, raw:null,
 appState: { activeProject:'A', projects:[{path:'A',name:'A'},{path:'B',name:'B'}],sessions:{},chatLayout:{root:{kind:'chat',key:'main',session:null},active:'main'},recentSessions:[], permissionsBySession:{},sendErrBySession:{},streamingBySession:{},modelBySession:{},queuedBySession:{},turnsBySession:{},brainEntries:[],brainInferences:[],tasks:[],jevDecisions:[],studioScreens:[],dockerContainers:[{id:'container-A',name:'container-A',image:'test',state:'running',ports:[],health:null,service:null}],workspaceFiles:[],localServices:[],gitStatus:null,theme:'dark',contextLoad:{project:'A',loading:false,failed:[]}},
 appActions:{pushToast:(m)=>{fixture.toasts.push(m)}},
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
 links:async(p)=>f.links[p]??[],
 canvas:async(p)=>{if(f.readFails)throw new Error('injected read failure');if(f.raw!==null)return f.raw;return f.disk[p]??JSON.stringify({cards:[{id:'free-'+p,x:100,y:100,w:260}],groups:[{id:'g-'+p,x:0,y:0,w:50,h:50,label:'G'}],edges:[]});},
 saveCanvas:async(p,v)=>{f.writes.push({project:p,canvas:JSON.parse(v)});if(f.saveFails)throw new Error('injected save failure');if(f.saveGate)await f.saveGate;f.disk[p]=v;},
 link:async(p,l)=>{f.linkCalls.push({project:p,from:l.from,to:l.to});f.links[p]=[...(f.links[p]??[]),{...l,id:f.linkCalls.length}];},unlink:async()=>{}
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

// --- Cambios pendientes (FE-16). Cada caso se evalúa aparte para ver cuáles fallan.
const fallos=[];
const caso=async(nombre,fn)=>{ try{ await fn(); console.log('ok   '+nombre); }catch(e){ fallos.push(nombre); console.log('FALLO '+nombre+': '+e.message); } };
// Como la app: el proyecto activo cambia y el refresco se encola (uno a la vez).
const ir=p=>{ fixture.appState.activeProject=p; return backend.refreshExternal(p); };
const doc=p=>JSON.stringify({cards:[{id:'free-'+p,x:100,y:100,w:260}],groups:[],edges:[]});
const mover=(p,x)=>app.setW('canvas',p,'cards',c=>c.id==='free-'+p,{x});
const xDisco=p=>JSON.parse(fixture.disk[p]).cards.find(c=>c.id==='free-'+p)?.x;
const xVista=p=>app.w.canvas[p]?.cards.find(c=>c.id==='free-'+p)?.x;
const limpio=async()=>{
 fixture.saveFails=false; fixture.saveGate=null; fixture.readFails=false; fixture.links={}; fixture.linkCalls=[];
 await ir('B'); await wait(800);
 fixture.disk={A:doc('A'),B:doc('B')};
 await ir('A'); await wait(800);
 fixture.writes.length=0; fixture.toasts.length=0;
};
await limpio();
await caso('cambiar de proyecto antes de 700 ms guarda lo pendiente',async()=>{
 mover('A',201); await wait(50); await ir('B'); await wait(800);
 assert.equal(xDisco('A'),201); assert.equal(xDisco('B'),100);
 assert.ok(own('B').every(w=>!w.canvas.cards.some(c=>c.id==='free-A')),'B no recibe tarjetas de A');
});
await limpio();
await caso('A→B→A rápido con guardado lento conserva el cambio y no mezcla',async()=>{
 let abrir; fixture.saveGate=new Promise(r=>(abrir=r));
 mover('A',202); void ir('B'); await wait(5); void ir('A'); await wait(60);
 abrir(); fixture.saveGate=null; await wait(900);
 assert.equal(app.projectId(),'A'); assert.equal(xVista('A'),202,'la vista no vuelve a la posición antigua'); assert.equal(xDisco('A'),202);
 assert.equal(xDisco('B'),100);
 assert.ok(fixture.writes.every(w=>w.canvas.cards.every(c=>c.id==='free-'+w.project)),'ningún documento mezcla proyectos');
});
await limpio();
await caso('disposición no leída: ni cambiar de proyecto ni vaciar escriben',async()=>{
 await ir('B'); await wait(800); fixture.writes.length=0;
 fixture.readFails=true; await ir('A');
 app.setW('canvas','A','cards',l=>[...l,{id:'nueva',x:1,y:1,w:260}]);
 await app.guardarLienzo?.(); fixture.readFails=false; await ir('B'); await wait(800);
 assert.equal(own('A').length,0); assert.equal(xDisco('A'),100);
});
await limpio();
await caso('relación dibujada antes de cambiar: se crea una vez y en su proyecto',async()=>{
 app.setW('canvas','A','edges',l=>[...l,{from:'c1',to:'c2',label:'relacionado'}]);
 await ir('B'); await wait(800);
 assert.deepEqual(fixture.linkCalls,[{project:'A',from:1,to:2}]);
});
await limpio();
await caso('fallo al guardar: avisa una vez, no bloquea el cambio y lo siguiente se guarda',async()=>{
 fixture.saveFails=true; mover('A',203); await ir('B'); await wait(50);
 assert.equal(app.projectId(),'B');
 assert.equal(fixture.toasts.filter(t=>t.startsWith('No se pudo guardar el lienzo')).length,1);
 assert.equal(xDisco('A'),100,'el disco queda como estaba');
 fixture.saveFails=false; await wait(800); mover('B',204); await wait(800);
 assert.equal(xDisco('B'),204);
});
await limpio();
await caso('vaciar al cerrar antes de 700 ms escribe ya; un fallo se comunica',async()=>{
 assert.equal(app.lienzoPendiente(),false);
 mover('A',205); assert.equal(app.lienzoPendiente(),true);
 assert.equal(await app.guardarLienzo(),true);
 assert.equal(xDisco('A'),205); assert.equal(app.lienzoPendiente(),false);
 await wait(800); assert.equal(own('A').length,1,'el temporizador no repite la escritura');
 fixture.saveFails=true; mover('A',206);
 assert.equal(await app.guardarLienzo(),false); assert.equal(app.lienzoPendiente(),false,'un fallo no queda pendiente para siempre');
});
await limpio();
await caso('arrastre continuo: ninguna escritura por movimiento y una al soltar',async()=>{
 for(let i=0;i<50;i++){ mover('A',300+i); await wait(20); }
 assert.equal(own('A').length,0); await wait(800);
 assert.equal(own('A').length,1); assert.equal(xDisco('A'),349);
});
assert.deepEqual(fallos,[],'casos de FE-16 que fallan');
console.log('ok'); process.exit(0);
