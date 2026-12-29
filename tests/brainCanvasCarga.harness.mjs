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
 writes:[], readFails:false, saveFails:false, saveGate:null, linksFail:false, linksFailAfterOp:false, unlinkFails:false, links:{}, linkCalls:[], toasts:[], disk:{}, raw:null,
 appState: { activeProject:'A', projects:[{path:'A',name:'A'},{path:'B',name:'B'}],sessions:{},chatLayout:{root:{kind:'chat',key:'main',session:null},active:'main'},recentSessions:[], permissionsBySession:{},sendErrBySession:{},streamingBySession:{},modelBySession:{},queuedBySession:{},turnsBySession:{},brainEntries:[],brainInferences:[],tasks:[],jevDecisions:[],studioScreens:[],dockerContainers:[{id:'container-A',name:'container-A',image:'test',state:'running',ports:[],health:null,service:null}],workspaceFiles:[],localServices:[],gitStatus:null,theme:'dark',contextLoad:{project:'A',loading:false,failed:[]}},
 appActions:{pushToast:(m)=>{fixture.toasts.push(m)},searchBrain:async()=>{},decideBrainInference:()=>fixture.decision},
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
 links:async(p)=>{if(f.linksFail)throw new Error('injected links failure');return [...(f.links[p]??[])];},
 canvas:async(p)=>{if(f.readGate)await f.readGate;if(f.readFails)throw new Error('injected read failure');if(f.raw!==null)return f.raw;return f.disk[p]??JSON.stringify({cards:[{id:'free-'+p,x:100,y:100,w:260}],groups:[{id:'g-'+p,x:0,y:0,w:50,h:50,label:'G'}],edges:[]});},
 saveCanvas:async(p,v)=>{f.writes.push({project:p,canvas:JSON.parse(v)});if(f.saveFails)throw new Error('injected save failure');if(f.saveGate)await f.saveGate;f.disk[p]=v;},
 forget:async()=>{}, link:async(p,l)=>{f.linkCalls.push({project:p,from:l.from,to:l.to});f.links[p]=[...(f.links[p]??[]),{...l,id:f.linkCalls.length}];if(f.linksFailAfterOp)f.linksFail=true;return f.linkCalls.length;},
 unlink:async(p,id)=>{if(f.unlinkFails)throw new Error('injected unlink failure');f.links[p]=(f.links[p]??[]).filter(l=>l.id!==id);}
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
const guardia=app.lienzoGuardia;
const pares=p=>(fixture.links[p]??[]).map(l=>l.from+'>'+l.to).sort();
const limpio=async()=>{
 fixture.linksFail=false; fixture.linksFailAfterOp=false; fixture.unlinkFails=false;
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
 await guardia.guardar(); fixture.readFails=false; await ir('B'); await wait(800);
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
 assert.equal(guardia.pendiente(),false);
 mover('A',205); assert.equal(guardia.pendiente(),true);
 assert.equal(await guardia.guardar(),true);
 assert.equal(xDisco('A'),205); assert.equal(guardia.pendiente(),false);
 await wait(800); assert.equal(own('A').length,1,'el temporizador no repite la escritura');
 fixture.saveFails=true; mover('A',206);
 assert.equal(await guardia.guardar(),false); assert.equal(guardia.pendiente(),true,'lo que falló sigue pendiente');
 fixture.saveFails=false; assert.equal(await guardia.guardar(),true); assert.equal(xDisco('A'),206);
});
await limpio();
await caso('arrastre continuo: ninguna escritura por movimiento y una al soltar',async()=>{
 for(let i=0;i<50;i++){ mover('A',300+i); await wait(20); }
 assert.equal(own('A').length,0); await wait(800);
 assert.equal(own('A').length,1); assert.equal(xDisco('A'),349);
});
// --- Garantías de la review de #330.
await limpio();
await caso('G1 un guardado fallido se conserva y se reintenta al volver al proyecto',async()=>{
 fixture.saveFails=true; mover('A',401); await ir('B'); await wait(50); assert.equal(xDisco('A'),100);
 fixture.saveFails=false; await ir('A'); await wait(50);
 assert.equal(xVista('A'),401,'la vista conserva la edición que falló'); assert.equal(xDisco('A'),401,'se reintenta al volver');
});
await limpio();
await caso('G1 el reintento no pisa una edición posterior',async()=>{
 fixture.saveFails=true; mover('A',402); await wait(800); mover('A',403); await ir('B'); await ir('A'); await wait(50);
 assert.equal(xVista('A'),403); mover('A',404); fixture.saveFails=false; await wait(800);
 assert.equal(xDisco('A'),404); assert.equal(own('A').at(-1).canvas.cards[0].x,404); assert.equal(guardia.pendiente(),false);
});
await limpio();
await caso('G2 relaciones sin leer: no cuenta como guardado y después reconcilia sin borrar las que no se vieron',async()=>{
 fixture.links={A:[{id:90,from:3,to:4,kind:'depende',note:''}]};
 fixture.linksFail=true; await ir('B'); await ir('A'); await wait(800);
 app.setW('canvas','A','edges',l=>[...l,{from:'c1',to:'c2'}]);
 assert.equal(await guardia.guardar(),false); assert.equal(guardia.pendiente(),true);
 fixture.linksFail=false; assert.equal(await guardia.guardar(),true);
 assert.deepEqual(pares('A'),['1>2','3>4']);
});
await limpio();
await caso('G2 plan a medias y relectura fallida: quitar la relación recién creada la borra de Brain',async()=>{
 fixture.links={A:[{id:91,from:5,to:6,kind:'relacionado',note:''}]}; await ir('B'); await ir('A'); await wait(800);
 app.setW('canvas','A','edges',[{from:'c1',to:'c2'}]);
 fixture.unlinkFails=true; fixture.linksFailAfterOp=true;
 assert.equal(await guardia.guardar(),false); assert.deepEqual(pares('A'),['1>2','5>6']);
 fixture.unlinkFails=false; fixture.linksFailAfterOp=false; fixture.linksFail=false;
 app.setW('canvas','A','edges',[]);
 assert.equal(await guardia.guardar(),true); assert.deepEqual(pares('A'),[]);
});
await limpio();
await caso('G3 guardado sin respuesta: A y B siguen cargando y las escrituras de A quedan en orden',async()=>{
 let abrir; fixture.saveGate=new Promise(r=>(abrir=r));
 mover('A',501); void ir('B'); await wait(50); void ir('A'); await wait(50);
 const commitA=app.w.commits[0]?.msg, vistaA=xVista('A');
 mover('A',502); void ir('B'); await wait(50);
 const commitB=app.w.commits[0]?.msg, vistaB=xVista('B'), prB=app.w.prs[0]?.title, dockerB=app.w.containers[0]?.name, antes=own('A').length;
 abrir(); fixture.saveGate=null; await wait(100);
 assert.deepEqual([commitA,vistaA],['commit-A',501]);
 assert.deepEqual([commitB,vistaB,prB,dockerB],['commit-B',100,'PR-B','container-B']);
 assert.equal(antes,1,'la segunda escritura espera a la primera'); assert.equal(xDisco('A'),502); assert.equal(xDisco('B'),100);
});
await limpio();
await caso('G4 una edición durante la escritura sigue pendiente hasta guardarse',async()=>{
 let abrir; fixture.saveGate=new Promise(r=>(abrir=r));
 mover('A',11); const primera=guardia.guardar(); await wait(10); mover('A',22); abrir(); fixture.saveGate=null;
 assert.equal(await primera,true); assert.equal(xDisco('A'),11); assert.equal(guardia.pendiente(),true);
 assert.equal(await guardia.guardar(),true); assert.equal(xDisco('A'),22); assert.equal(guardia.pendiente(),false);
});
await limpio();
await caso('G5 cargar sin editar no deja nada pendiente, tampoco si llega una nota nueva',async()=>{
 fixture.disk.B=JSON.stringify({cards:[{id:'free-B',x:7,y:7,w:260}],groups:[],edges:[]});
 await ir('B'); assert.equal(xVista('B'),7); assert.equal(guardia.pendiente(),false,'recién cargado');
 fixture.appState.brainEntries=[{id:77,title:'Nueva',body:'',kind:'fact',updated:1}]; await ir('B');
 const conNota=guardia.pendiente(), colocada=app.w.canvas.B.cards.some(c=>c.noteId==='77'); await wait(800); fixture.appState.brainEntries=[];
 assert.equal(colocada,true); assert.equal(conNota,false); assert.ok(JSON.parse(fixture.disk.B).cards.some(c=>c.noteId==='77'),'su sitio se guarda igualmente');
});
// --- Segunda review de #330: lo pendiente no repone lo que otro flujo ya confirmó.
const conPropuesta=async()=>{
 await limpio(); fixture.saveFails=true;
 fixture.appState.brainInferences=[{id:1,draft:{title:'Propuesta',kind:'decision',body:''}}]; await ir('A');
 assert.ok(app.w.canvas.A.cards.some(c=>c.id==='cinf-1'),'propuesta en pantalla');
 mover('A',601);
};
const decidirFuera=async(aprobar,ok)=>{
 let responder; fixture.decision=new Promise(r=>(responder=r));
 const d=backend.decideProposal('inf-1',aprobar); void ir('B'); await wait(50);
 fixture.appState.brainInferences=[]; responder(ok); await d; await wait(20);
 fixture.saveFails=false; await ir('A'); await wait(800);
};
const propuesta=()=>[app.w.canvas.A,JSON.parse(fixture.disk.A)].map(cv=>cv.cards.some(c=>c.noteId==='inf-1'));
for(const [nombre,aprobar] of [['rechazada',false],['aceptada',true]]){
 await conPropuesta();
 await caso('H1 guardado fallido + propuesta '+nombre+' tras cambiar de proyecto: no vuelve como propuesta y la edición local sigue',async()=>{
  await decidirFuera(aprobar,true);
  // Aceptada, la tarjeta conserva su sitio, como cuando se acepta con el proyecto a la vista.
  assert.deepEqual(propuesta(),[aprobar,aprobar]); assert.ok(!app.w.canvas.A.cards.some(c=>c.noteId==='inf-1'&&c.proposed)); assert.equal(xVista('A'),601); assert.equal(xDisco('A'),601); assert.equal(xDisco('B'),100);
 });
}
await conPropuesta();
await caso('H1 si la decisión falla, la propuesta se conserva',async()=>{
 await decidirFuera(false,false); assert.deepEqual(propuesta(),[true,true]); assert.equal(xDisco('A'),601);
});
await limpio();
await caso('H1 propuesta aceptada tras cambiar de proyecto: cuenta al cerrar hasta escribirse; lo colocado al cargar, no',async()=>{
 fixture.appState.brainInferences=[{id:1,draft:{title:'Propuesta',kind:'decision',body:''}}]; await ir('A');
 assert.equal(guardia.pendiente(),false,'colocar la propuesta al cargar no retiene el cierre'); await wait(800);
 const enDisco=()=>JSON.parse(fixture.disk.A).cards.find(c=>c.id==='cinf-1')?.proposed; assert.equal(enDisco(),true);
 let responder; fixture.decision=new Promise(r=>(responder=r)); const d=backend.decideProposal('inf-1',true); await ir('B');
 const antes=guardia.revision(); fixture.appState.brainInferences=[]; responder(true); await d;
 assert.equal(guardia.pendiente(),true,'la corrección confirmada retiene el cierre'); assert.ok(guardia.revision()>antes);
 fixture.saveFails=true; assert.equal(await guardia.guardar(),false); assert.equal(guardia.pendiente(),true,'si falla, sigue pendiente');
 fixture.saveFails=false; assert.equal(await guardia.guardar(),true); assert.equal(enDisco(),false); assert.equal(guardia.pendiente(),false);
});
await limpio();
await caso('H1 guardado fallido + recuerdo archivado + cambio de proyecto: no reaparece',async()=>{
 fixture.saveFails=true; fixture.appState.brainEntries=[{id:78,version:1,title:'Vieja',body:'',kind:'fact',updated:1}]; await ir('A'); mover('A',602);
 fixture.appActions.searchBrain=async()=>{fixture.appState.brainEntries=[];}; await backend.archiveNote('78'); fixture.appActions.searchBrain=async()=>{};
 await ir('B'); fixture.saveFails=false; await ir('A'); await wait(800);
 assert.ok(!app.w.canvas.A.cards.some(c=>c.noteId==='78')); assert.ok(!JSON.parse(fixture.disk.A).cards.some(c=>c.noteId==='78')); assert.equal(xDisco('A'),602);
});
await limpio(); fixture.appState.brainEntries=[];
await caso('H2 guardado fallido + relación nueva del mismo par: solo se borra la que se vio, y solo en su proyecto',async()=>{
 fixture.links={A:[{id:92,from:5,to:6,kind:'relacionado',note:''}],B:[{id:94,from:5,to:6,kind:'relacionado',note:''}]};
 await ir('B'); await ir('A'); await wait(800);
 fixture.saveFails=true; app.setW('canvas','A','edges',[]); assert.equal(await guardia.guardar(),false);
 fixture.links.A.push({id:93,from:5,to:6,kind:'depende',note:'otra'}); fixture.saveFails=false;
 assert.equal(await guardia.guardar(),true);
 assert.deepEqual(fixture.links.A.map(l=>l.id),[93]); assert.deepEqual(fixture.links.B.map(l=>l.id),[94]);
});
// --- #337: el lienzo se lee aparte y su lectura siempre termina.
await limpio();
await caso('#337 lectura sin respuesta: pasa a error, no escribe, no retiene Git y el reintento la recupera',async()=>{
 const real=globalThis.setTimeout; globalThis.setTimeout=(f,ms,...r)=>real(f,ms===10_000?100:ms,...r);
 try{
  await ir('B'); await wait(50); fixture.readGate=new Promise(()=>{}); fixture.writes.length=0;
  void ir('A'); await wait(20);
  assert.equal(app.w.sync.lienzo,'cargando'); assert.equal(app.lienzoListo(),false);
  await wait(300);
  assert.equal(app.w.sync.lienzo,'error'); assert.match(app.w.sync.lienzoMessage,/10 s/); assert.equal(app.w.commits[0]?.msg,'commit-A');
  app.setW('canvas','A','cards',l=>[...l,{id:'nueva',x:1,y:1,w:260}]); await wait(750);
  assert.equal(own('A').length,0,'sin leer no se escribe');
  fixture.readGate=null; await backend.releerLienzo(); await wait(20);
  assert.equal(app.w.sync.lienzo,'ok'); assert.equal(app.lienzoListo(),true); assert.equal(xVista('A'),100);
 }finally{ globalThis.setTimeout=real; fixture.readGate=null; }
});
await limpio();
await caso('#337 lo pendiente de una visita anterior se puede seguir editando aunque falle la lectura',async()=>{
 fixture.saveFails=true; mover('A',701); await ir('B'); await wait(50);
 fixture.readFails=true; await ir('A'); await wait(20);
 assert.equal(xVista('A'),701); assert.equal(app.lienzoListo(),true);
 fixture.readFails=false; fixture.saveFails=false; mover('A',702); await wait(800); assert.equal(xDisco('A'),702);
});
assert.deepEqual(fallos,[],'casos de FE-16 que fallan');
console.log('ok'); process.exit(0);
