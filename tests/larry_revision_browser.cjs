const assert = require('node:assert/strict');
// QA opcional: pnpm dev y FILIGRANAS_PLAYWRIGHT_MODULE=/ruta/a/playwright node tests/larry_revision_browser.cjs
// El IPC de la vista llama a Git real en un repositorio temporal; no toca proyectos del usuario.
const { chromium } = require(process.env.FILIGRANAS_PLAYWRIGHT_MODULE || 'playwright');
const { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const dir = mkdtempSync(join(tmpdir(), 'qa-larry-revision-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
const git=(...args)=>execFileSync('git',['-C',dir,...args],{env,encoding:'utf8'});
const write=(name,text)=>writeFileSync(join(dir,name),text);
git('init','-q','-b','main');git('config','user.name','QA');git('config','user.email','qa@example.test');git('config','core.autocrlf','false');
for(const name of ['a.txt','b.txt','other.txt','old.txt'])write(name,'base\n');
git('add','.');git('commit','-qm','base');
write('a.txt','prepared\n');write('other.txt','other prepared\n');git('add','a.txt','other.txt');
write('a.txt','working\n');write('b.txt','b working\n');write('other.txt','other working\n');git('mv','old.txt','new.txt');
let failStage=false;
let stageGate=null;
const calls=[];
const bridge=async(cmd,args)=>{
 calls.push([cmd,args]);
 if(cmd==='session_git_status'){
  const rows=git('status','--porcelain=v1','-z').split('\0');
  const changes=[];
  for(let i=0;i<rows.length;i++){
   const row=rows[i];if(!row)continue;
   const x=row[0],y=row[1],path=row.slice(3);
   const staged=x===' '||x==='?'?null:x;
   const unstaged=y===' ' ?null:y==='?'?'U':y;
   const orig=x==='R'||y==='R'?rows[++i]:null;
   changes.push({path,orig,status:orig?'R':x==='?'?'U':x==='D'||y==='D'?'D':'M',staged,unstaged,adds:null,dels:null});
  }
  return {branch:'main',head:git('rev-parse','HEAD').trim(),upstream:null,ahead:0,behind:0,changes};
 }
 if(cmd==='git_diff_ref'){
  const blob=spec=>{try{return git('show',spec);}catch{return '';}};
  return args.mode==='staged'?{old:blob('HEAD:'+(args.orig||args.path)),new:blob(':'+args.path)}:{old:blob(':'+args.path),new:existsSync(join(dir,args.path))?readFileSync(join(dir,args.path),'utf8'):''};
 }
 assert.equal(args.session,909);
 assert.equal(args.project,'/Users/demo/repositorios/calaix');
 if(cmd==='git_stage'){
  if(stageGate) await stageGate;
  if(failStage){failStage=false;throw new Error('Fallo de Git inyectado para comprobar reintento');}
  return git('--literal-pathspecs','add','--',...args.paths);
 }
 if(cmd==='git_unstage')return git('--literal-pathspecs','reset','--',...args.paths);
 throw new Error('unexpected command '+cmd);
};
(async()=>{
let b;
try{
 b=await chromium.launch({headless:true,channel:'chrome'});
 const p=await b.newPage({viewport:{width:1440,height:960}});
 const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.exposeFunction('larryGit',bridge);
 await p.goto((process.env.FILIGRANAS_QA_URL || 'http://localhost:1420') + '/?escenario=sesiones',{waitUntil:'networkidle'});
 await p.getByRole('button',{name:/COLA DE REINTENTOS/i}).click();
 await p.evaluate(()=>{
  const invoke=window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke=(cmd,args,...rest)=>['session_git_status','git_diff_ref','git_stage','git_unstage'].includes(cmd)?window.larryGit(cmd,args):invoke(cmd,args,...rest);
 });
 await p.keyboard.press('Meta+5');
 await p.locator('.pipeline li').filter({hasText:'Cambios'}).click();
 await p.getByRole('checkbox',{name:'Seleccionar a.txt',exact:true}).waitFor();
 assert.ok(await p.getByRole('button',{name:'Preparar (0)',exact:true}).isDisabled());
 await p.getByRole('checkbox',{name:'Seleccionar a.txt',exact:true}).check();
 await p.getByRole('checkbox',{name:'Seleccionar b.txt',exact:true}).check();
 failStage=true;
 await p.getByRole('button',{name:'Preparar (2)',exact:true}).click();
 await p.getByRole('alert').filter({hasText:'Fallo de Git inyectado'}).waitFor();
 assert.ok(await p.getByRole('checkbox',{name:'Seleccionar a.txt',exact:true}).isChecked());
 assert.equal(git('show',':a.txt'),'prepared\n');assert.equal(git('show',':b.txt'),'base\n');
 await p.getByRole('button',{name:'Preparar (2)',exact:true}).click();
 await p.getByRole('status').filter({hasText:'2 archivos en el índice.'}).waitFor();
 await p.getByRole('checkbox',{name:'Seleccionar a.txt',exact:true}).waitFor();
 assert.equal(git('show',':a.txt'),'working\n');assert.equal(git('show',':b.txt'),'b working\n');
 assert.equal(git('show',':other.txt'),'other prepared\n');assert.equal(readFileSync(join(dir,'other.txt'),'utf8'),'other working\n');
 assert.equal(await p.getByRole('checkbox').count(),4);
 assert.equal(await p.getByRole('checkbox').evaluateAll(nodes=>nodes.filter(n=>n.checked).length),0);
 await p.getByRole('checkbox',{name:'Seleccionar new.txt',exact:true}).check();
 await p.getByRole('button',{name:'Retirar del índice (1)',exact:true}).click();
 await p.getByRole('status').filter({hasText:'1 archivo retirado del índice.'}).waitFor();
 assert.equal(git('show',':old.txt'),'base\n');
 assert.ok(!git('ls-files').split('\n').includes('new.txt'));
 assert.equal(readFileSync(join(dir,'new.txt'),'utf8'),'base\n');
 assert.equal(git('show',':a.txt'),'working\n');assert.equal(git('show',':other.txt'),'other prepared\n');
 const action=calls.find(c=>c[0]==='git_unstage');assert.deepEqual(action[1].paths,['old.txt','new.txt']);
 for(const width of [1440,1100,760]){
  await p.setViewportSize({width,height:960});
  await p.waitForTimeout(300);
  const overflow=await p.locator('.tool.entrega').evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
  assert.ok(overflow.scroll<=overflow.client+1,JSON.stringify({width,...overflow}));
 }
 await p.setViewportSize({width:1440,height:960});
 await p.waitForTimeout(500);
 console.log('document',await p.evaluate(()=>({height:document.documentElement.scrollHeight,width:document.documentElement.scrollWidth,tools:document.querySelectorAll('.tool.entrega').length,body:document.body.children.length})));
 if(process.env.FILIGRANAS_QA_SCREENSHOT) await p.screenshot({path:process.env.FILIGRANAS_QA_SCREENSHOT,fullPage:true});
 // Cambiar de sesión durante una mutación no publica su resultado en el panel nuevo.
 let releaseStage;
 stageGate=new Promise(resolve=>{releaseStage=resolve;});
 await p.getByRole('checkbox',{name:'Seleccionar other.txt',exact:true}).check();
 await p.getByRole('button',{name:'Preparar (1)',exact:true}).click();
 await p.getByRole('button',{name:'Preparando…',exact:true}).waitFor();
 await p.getByText('Indexar el grafo de Brain',{exact:true}).first().click();
 await p.waitForTimeout(300);
 assert.equal(await p.getByRole('checkbox').evaluateAll(nodes=>nodes.filter(n=>n.checked).length),0);
 releaseStage();stageGate=null;
 await p.waitForTimeout(300);
 assert.equal(await p.getByRole('status').filter({hasText:'1 archivo en el índice.'}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('OK: Git real en fixture temporal, staging selectivo, fallo/reintento, rename completo, índice ajeno y disco preservados, sin desbordamientos ni errores JS');
 console.log(JSON.stringify(calls.filter(c=>['git_stage','git_unstage'].includes(c[0]))));
}finally{await b?.close();rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
