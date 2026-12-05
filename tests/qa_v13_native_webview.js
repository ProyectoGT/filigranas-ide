import {M,recargarEspacio} from '../src/puente/modelo';
import {listen} from '@tauri-apps/api/event';
import {getIdentifier} from '@tauri-apps/api/app';
import {invoke,Channel} from '@tauri-apps/api/core';
import {api,inbox,workSessions,sessions,pty} from '../src/ipc';
const report={sha:'48134ab0eb90f50da11c86ffd8bd6a3cfd38d456',native:true,mocks:false,startedAt:new Date().toISOString(),steps:[]};
const save=()=>fetch('/__qa_report',{method:'POST',body:JSON.stringify(report)});
const step=async(name,fn)=>{try{const result=await fn();report.steps.push({name,passed:true,result});}catch(e){report.steps.push({name,passed:false,error:String(e)});}await save();};
if(await getIdentifier()==='com.filigranas.ide.qa-v13'){
 await invoke('tools_auto_update',{enabled:false});
 await step('set authorized fixture root',async()=>api.setRoot('/private/tmp/filigranas-qa-v13/repos'));
 await step('native workspace snapshot',()=>api.workspace());
 await step('native process metrics',()=>api.systemMetrics());
 if(!(await inbox.list()).length) await step('20 durable ideas across projects',async()=>{
 const items=[];for(let i=0;i<20;i++)items.push(await inbox.save({title:'QA idea '+i,project:i===19?null:'/private/tmp/filigranas-qa-v13/repos/'+(i%2?'alpha':'beta')}));
 return {items,all:await inbox.list()};});
 await new Promise(r=>setTimeout(r,3000));
 await step('native Workspace UI exposes independent objectives',async()=>{
 await recargarEspacio();const pid=M.pid.get('/private/tmp/filigranas-qa-v13/repos/alpha');window.openProject(pid);await new Promise(r=>setTimeout(r,500));
 const surface={project:S.project,session:S.session,buttons:[...document.querySelectorAll('button')].map(e=>({label:e.getAttribute('aria-label'),text:e.textContent})),inputs:[...document.querySelectorAll('textarea,input')].map(e=>({id:e.id,placeholder:e.placeholder})),text:document.body.innerText};report.workspaceUi=surface;await save();
 const choices=[...document.querySelectorAll('#workspace-objective option')].map(e=>e.textContent);report.objectiveChoices=choices;await save();
 if(!choices.includes('QA objective 1')||!choices.includes('QA objective 2'))throw Error('Two persisted isolated objectives are absent from the native Workspace UI');return surface;});
 await step('50 native objective changes preserve checkout and drafts',async()=>{
 const wait=async(test)=>{const end=Date.now()+10000;while(!test()){if(Date.now()>end)throw Error('objective UI timeout '+JSON.stringify({sid:S.session,project:S.project,value:document.querySelector('#workspace-objective')?.value,disabled:document.querySelector('#workspace-objective')?.disabled,threads:M.catalogo.map(s=>({id:s.id,worktree:s.worktree})),choices:[...document.querySelectorAll('#workspace-objective option')].map(e=>({value:e.value,label:e.textContent}))}));await new Promise(r=>setTimeout(r,25));}};
 const samples=[],identities={};
 for(let i=0;i<50;i++){
 const workId=i%2+1;const select=document.querySelector('#workspace-objective');if(!select)throw Error('objective selector missing');
 const expected='/private/tmp/filigranas-qa-v13/checkouts/alpha-'+workId;
 report.switchStage={iteration:i,phase:'select'};await save();
 const started=performance.now();select.value=String(workId);select.dispatchEvent(new Event('change',{bubbles:true}));
 await wait(()=>document.querySelector('#workspace-objective')?.value===String(workId)&&!document.querySelector('#workspace-objective')?.disabled&&/^c\d+$/.test(S.session)&&M.catalogo.find(s=>s.id===Number(S.session.slice(1)))?.worktree===expected);
 report.switchStage={iteration:i,phase:'paint',session:S.session};await save();
 const paintObserved=await Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))),new Promise(r=>setTimeout(()=>r(false),250))]);const id=Number(S.session.slice(1));report.switchStage={iteration:i,phase:'read session',session:S.session};await save();const session=(await Promise.race([sessions.list('/private/tmp/filigranas-qa-v13/repos/alpha'),new Promise((_,reject)=>setTimeout(()=>reject(Error('session list timeout')),5000))])).find(s=>s.id===id);
 if(session?.worktree!==expected)throw Error('wrong objective checkout '+JSON.stringify(session));
 const ta=document.querySelector('#composer');if(!ta)throw Error('missing composer');const expectedDraft='QA objective '+workId+' draft';
 if(identities[workId]&&ta.value!==expectedDraft)throw Error('draft lost or crossed between objectives');
 if(identities[workId]&&identities[workId]!==id)throw Error('logical chat duplicated on navigation');identities[workId]=id;
 ta.value=expectedDraft;ta.dispatchEvent(new Event('input',{bubbles:true}));samples.push({durationMs:performance.now()-started,paintObserved});
 }
 return {iterations:50,samplesMs:samples,identities,build:'debug; descriptive samples, not release budget certification'};});
 await step('native chat draft survives restart',async()=>{
 const key='qa-chat-draft-restart-v2',expected='QA draft with two lines\nsecond line';
 const previous=localStorage.getItem(key);const sid=S.session;
 if(!previous){const textarea=document.querySelector('#composer');if(!textarea)throw Error('composer unavailable');textarea.value=expected;textarea.dispatchEvent(new Event('input',{bubbles:true}));localStorage.setItem(key,JSON.stringify({sid,expected}));return {state:'prepared',sid,observed:S.drafts[sid]};}
 const prior=JSON.parse(previous);if(S.drafts[prior.sid]!==prior.expected)throw Error('Confirmed chat draft lost after native runtime restart: '+JSON.stringify({sid:prior.sid,expected:prior.expected,observed:S.drafts[prior.sid]??null}));return {state:'restored',sid:prior.sid};});
 await step('native idea promotion idempotency',async()=>{
 const item=(await inbox.list()).find(x=>x.project&&x.taskId==null)??(await inbox.list()).find(x=>x.project); const a=await inbox.promoteToTask(item.id,{criteria:'synthetic QA criterion'});const b=await inbox.promoteToTask(item.id,{criteria:'synthetic QA criterion'});
 if(a.taskId!==b.taskId||b.created)throw Error('duplicate task');return {a,b};});
 await step('native sandbox diagnostics',()=>invoke('sandbox_diagnostics'));
 await step('native two isolated objectives',async()=>{
 const project='/private/tmp/filigranas-qa-v13/repos/alpha';let active=await workSessions.listActive(project);
 if(!active.length)for(const n of [1,2])await workSessions.createIsolated(project,'QA objective '+n,'qa/objective-'+n,'/private/tmp/filigranas-qa-v13/checkouts/alpha-'+n);
 active=await workSessions.listActive(project);if(active.length!==2)throw Error('expected two objectives');return active;});
 await step('native Browser real DOM acknowledgement',async()=>{
 const project='/private/tmp/filigranas-qa-v13/repos/alpha',url='http://127.0.0.1:14579/qa-fixture.html';
 await invoke('browser_open',{project,url,bounds:{x:350,y:180,width:850,height:600}});
 await new Promise(r=>setTimeout(r,1500));
 report.browserBeforeQa=await invoke('browser_status',{project});await save();
 const qa=await invoke('qa_session_open',{project,workspaceId:'qa-alpha',pageKey:'qa-page',allowlist:['http://127.0.0.1:14579']});
 await invoke('qa_session_control',{id:qa.id,action:'resume'});report.qaSession=qa;await save();
 const execute=async(selector)=>{
 const grant=await invoke('qa_mutation_grant',{sessionId:qa.id,actorId:'qa-test',actionKind:'click',targetUrl:url,targetSelector:selector,paramsJson:JSON.stringify({selector}),actionSummary:'Click synthetic fixture button',ttlSecs:60});
 report.lastGrantKeys=Object.keys(grant);await save();
 return invoke('browser_qa_execute',{sessionId:qa.id,actorId:'qa-test',project,action:{kind:'click',selector},targetX:0,targetY:0,approvalToken:grant.token});};
 const click=await execute('#submit');const status=await invoke('browser_status',{project});
 let missing;try{missing=await execute('#missing');}catch(e){missing=String(e);}
 await invoke('qa_session_control',{id:qa.id,action:'take_control'});
 let paused;try{paused=await invoke('browser_qa_execute',{sessionId:qa.id,actorId:'qa-test',project,action:{kind:'scroll',x:0,y:50},targetX:0,targetY:0,approvalToken:null});}catch(e){paused=String(e);}
 if(!click.confirmed||!String(missing).includes('selector_not_found')||!String(paused).includes('denied'))throw Error(JSON.stringify({click,status,missing,paused}));
 return {click,status,missing,paused};});
 await step('ten real PTYs with identity and cleanup',async()=>{
 const opened=[];const output={};try{
 for(let i=0;i<10;i++){const ch=new Channel();ch.onmessage=e=>{if(e.kind==='data')output[i]=(output[i]??'')+e.data;};const id=await pty.open('/private/tmp/filigranas-qa-v13/repos/beta',null,80,24,ch);opened.push(id);await pty.write(id,'printf "QA-PTY-'+i+'\\n"\n');}
 await new Promise(r=>setTimeout(r,1500));const scopes=await pty.scopes();
 if(scopes.filter(s=>opened.includes(s.id)).length!==10)throw Error('PTY count mismatch');
 return {opened,scopes,output};
 }finally{for(const id of opened)await pty.close(id);report.ptyAfter=await pty.scopes();}});
 await step('real Claude and Codex native turns',async()=>{
 const previous=localStorage.getItem('qa-native-provider-turns');if(previous){const values=JSON.parse(previous);if(values.length!==2||values.some(v=>!v.result?.includes('QA-NATIVE-'+v.engine.toUpperCase())))throw Error('previous provider result incomplete');return values;}
 const outputs=[];
 for(const engine of ['claude','codex']){
 const record={engine,events:[]};outputs.push(record);localStorage.setItem('qa-native-provider-turns',JSON.stringify(outputs));
 try{
 const session=await sessions.create('/private/tmp/filigranas-qa-v13/repos/beta',engine);record.sessionId=session.id;
 await sessions.permissionMode(session.id,'readonly');
 const off=await listen('session',({payload})=>{if(payload.id===session.id&&['error','exit','turn_end','paused','control_request'].includes(payload.msg.type))record.events.push({type:payload.msg.type,message:payload.msg.message??null});});
 await sessions.send(session.id,'Prueba de aceptación autorizada y de solo lectura. No uses herramientas ni red. Responde únicamente QA-NATIVE-'+engine.toUpperCase()+'.','low',null,[],engine);
 const end=Date.now()+90000;while(Date.now()<end){await new Promise(r=>setTimeout(r,1000));const result=await sessions.result(session.id).catch(()=> '');if(result){record.result=result;break;}if(record.events.some(e=>['error','exit','paused'].includes(e.type)))break;}
 off();if(!record.result)record.error='no confirmed result before timeout or provider failure';
 }catch(e){record.error=String(e);}
 localStorage.setItem('qa-native-provider-turns',JSON.stringify(outputs));report.providers=outputs;await save();
 }
 if(outputs.length!==2||outputs.some(v=>!v.result?.includes('QA-NATIVE-'+v.engine.toUpperCase())))throw Error('provider turn failed');return outputs;});
 report.finishedAt=new Date().toISOString();await save();
 window.__qa={report,api,inbox,workSessions,invoke,save,step};
}
