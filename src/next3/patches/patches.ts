// @ts-nocheck
// Comportamiento añadido en el Artifact definitivo «Filigranas Next», copiado tal cual.
// Usa app (la app) y el DOM de la presentación. Se ejecuta una vez montada la app.
import { createEffect, createRoot } from "solid-js";
export function runPatches(app?: any): () => void {
const tasks: (() => void)[] = [];
const poll = (fn: () => void, _ms?: number) => { tasks.push(fn); };
(function(){
var closed={},manual={},seen={},compose=false,lastSig='';
function rel(ts){var m=Math.round((Date.now()-ts)/6e4);if(m<1)return'ahora';if(m<60)return m+' min';var h=Math.round(m/60);if(h<24)return h+' h';return Math.round(h/24)+' d'}
var ST={waiting:'te espera',error:'error',running:'en marcha',done:'cerrado',idle:'en pausa'};
function esc(x){return String(x==null?'':x).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function ctx(){var t=app;if(!t||!t.session)return null;var s=t.session();if(!s)return null;var root=t.parent()||s;var kids=t.children(root.id)||[];return{t:t,s:s,root:root,kids:kids}}
function row(x,c,isRoot){var here=x.id===c.s.id;return '<button class="hr'+(here?' here':'')+(isRoot?' root':'')+'" data-open="'+x.id+'"><span class="mark mark-'+(x.state==='done'?'idle':x.state)+'"></span><span class="tt">'+esc(isRoot?x.title:x.title)+(here?'<span class="tag-here">aquí</span>':'')+'</span><span class="when">'+rel(x.updatedAt)+'</span><span class="who">'+esc(window.__mp.prov(x))+' · '+esc(ST[x.state]||x.state)+(isRoot?' · sesión principal':'')+'</span></button>'}
function render(c,col){var k=c.kids,dec=k.filter(function(x){return x.state==='waiting'||x.state==='error'}),run=k.filter(function(x){return x.state==='running'}),fin=k.filter(function(x){return x.state!=='waiting'&&x.state!=='error'&&x.state!=='running'});
var sum=[];if(dec.length)sum.push('<b>'+dec.length+(dec.length>1?' te esperan':' te espera')+'</b>');if(run.length)sum.push(run.length+' en marcha');if(fin.length)sum.push(fin.length+(fin.length>1?' cerradas':' cerrada'));
function grp(n,arr){return arr.length?'<div class="hg"><div class="hg-h"><span>'+n+'</span><span>'+arr.length+'</span></div>'+arr.map(function(x){return row(x,c)}).join('')+'</div>':''}
var t=c.t,s=c.s,agents=(t.w.agents||[]);
var opts=agents.map(function(a){return'<option'+(a.id===(s.agentId||s.agent)?' selected':'')+'>'+esc(a.name)+'</option>'}).join('');
var team=agents.filter(function(a){return a.projectId===t.projectId()||a.id==='jev'||a.id==='pep'});
var kv='<dl class="kv"><dt>Proveedor</dt><dd>'+esc(window.__mp.prov(s))+'</dd><dt>Modelo</dt><dd>'+esc(window.__mp.model(s))+'</dd><dt>Razonamiento</dt><dd>'+esc(window.__mp.effort(s))+'</dd><dt>Estado</dt><dd><span class="mark mark-'+(s.state==='done'?'idle':s.state)+'" style="display:inline-block;margin-right:6px"></span>'+esc(ST[s.state]||s.state)+'</dd>'+(s.context&&s.context.length?'<dt>Contexto</dt><dd class="mono" style="overflow-wrap:anywhere">'+s.context.map(esc).join(', ')+'</dd>':'')+'</dl>';
col.innerHTML='<div class="hcol-head"><div class="t"><h2>Contexto</h2><div class="sum">'+esc(c.root.title)+(sum.length?' · '+sum.join(' · '):'')+'</div></div><button class="ghost sm" data-h="close" title="Cerrar"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>'+
'<div class="hcol-body">'+
'<h3 class="hsec">Sesión</h3>'+kv+
'<h3 class="hsec">Subsesiones<button class="ghost sm" data-h="new" title="Nueva subsesión"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg></button></h3>'+
(compose?'<form class="hcompose hc2"><input type="text" name="tt" placeholder="¿Qué debe hacer?" autocomplete="off"><div class="hc-row"><label class="hc-agent"><span>Agente</span><select name="ta">'+opts+'</select></label><label class="hc-go"><input type="checkbox" name="go"><i></i><span>Abrir</span></label><span class="hc-sp"></span><button type="button" class="hc-cancel" data-h="cancel">Cancelar</button><button type="submit" class="hc-send">Delegar</button></div></form>':'')+
'<div class="hg">'+row(c.root,c,true)+'</div>'+grp('Tu intervención',dec)+grp('En curso',run)+grp('Finalizadas',fin)+(k.length?'':'<p class="hempty">Cuando la sesión arranque subagentes aparecerán aquí.</p>')+
(function(){var ts=(t.w.tasks||[]).slice(0,8);return ts.length?'<h3 class="hsec">Plan</h3><ul class="checks">'+ts.map(function(x){return'<li'+(x.state==='done'?' class="done"':'')+'>'+esc(x.title)+'</li>'}).join('')+'</ul>':''})()+
(function(){var r=t.w.review;return r?'<h3 class="hsec">Revisión</h3><p class="verdict '+(r.ok?'ok':'bad')+'">'+esc(r.verdict)+' <span>'+esc(r.detail)+'</span></p>':''})()+
'<h3 class="hsec">Equipo</h3><ul class="team">'+team.map(function(a){return'<li><span class="mark mark-'+(a.state==='done'?'idle':a.state)+'"></span><b>'+esc(a.name)+'</b><span>'+esc(a.task||a.role)+'</span></li>'}).join('')+'</ul>'+
'</div>';
if(compose){var f=col.querySelector('form');var inp=f.querySelector('input[type=text]');setTimeout(function(){inp.focus()},0);
f.addEventListener('submit',function(e){e.preventDefault();var v=inp.value.trim();if(!v)return;var id=c.t.createThread(v,f.ta.value);compose=false;lastSig='';if(f.go.checked&&id)c.t.openSession(id)})}}
function tick(){var ws=document.querySelector('section.ws');var c=ctx();var col=ws&&ws.querySelector('.hcol');
var hb=document.querySelector('.top .hilos-btn');if(hb)hb.classList.toggle('active',!!col);if(!ws||!c||ws.classList.contains('compact')){if(col)col.remove();return}
var rid=c.root.id,n=c.kids.length;if(window.__hroot!==rid){if(window.__hroot!==undefined)compose=false;window.__hroot=rid}
if(seen[rid]!==undefined&&n>seen[rid])closed[rid]=false;seen[rid]=n;
var open=compose||manual[rid]||(n>0&&!closed[rid]);var nbt=ws.querySelector('.ws-head .ghost-txt');if(nbt&&!nbt.title){nbt.title='Nueva subsesión';nbt.setAttribute('aria-label','Nueva subsesión')}var cb=ws.querySelector('.ws-head .ghost.sm[title="Contexto de la sesión"]');if(cb)cb.classList.toggle('active',!!open);
if(!open){if(col)col.remove();lastSig='';return}
var main=ws.querySelector('.ws-main');if(!main)return;
if(!col){col=document.createElement('aside');col.className='hcol';col.setAttribute('aria-label','Hilos');lastSig=''}
if(col.parentNode!==main||main.lastElementChild!==col)main.appendChild(col);
var sig=c.s.id+window.__mp.model(c.s)+window.__mp.effort(c.s)+'|'+compose+'|'+[c.root].concat(c.kids).map(function(x){return x.id+x.state+x.title+Math.round((Date.now()-x.updatedAt)/6e4)}).join(',');
if(sig!==lastSig){lastSig=sig;render(c,col)}}
document.addEventListener('click',function(e){
var cbt=e.target.closest('.ws-head .ghost.sm[title="Contexto de la sesión"]');if(cbt){e.stopPropagation();e.preventDefault();var cc=ctx();if(cc){var r=cc.root.id;if(document.querySelector('section.ws .hcol')){closed[r]=true;manual[r]=false;compose=false}else{manual[r]=true;closed[r]=false}lastSig='';tick()}return}var nb=e.target.closest('.ws-head .ghost-txt');if(nb){e.stopPropagation();e.preventDefault();var c=ctx();if(c)closed[c.root.id]=false;compose=true;lastSig='';tick();return}
var col=e.target.closest('.hcol');if(!col)return;var o=e.target.closest('[data-open]');var h=e.target.closest('[data-h]');var c=ctx();
if(o&&c){c.t.openSession(o.dataset.open);return}
if(h&&c){var k=h.dataset.h;if(k==='close'){compose=false;closed[c.root.id]=true;manual[c.root.id]=false}else if(k==='new'){compose=true}else if(k==='cancel'){compose=false}lastSig='';tick()}},true);
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&compose){compose=false;lastSig='';tick()}});
poll(tick,250);
function tbb(){var tb=document.querySelector('.side-foot button:last-child, .side-foot .ghost:last-child');if(tb&&tb.offsetParent){var r=tb.getBoundingClientRect();var c=r.top+r.height/2;document.documentElement.style.setProperty('--tbb',Math.max(4,innerHeight-c-14)+'px')}}poll(tbb,300);function sw(){var sd=document.querySelector('aside.side');var w=sd&&sd.offsetParent?sd.getBoundingClientRect().right:0;document.documentElement.style.setProperty('--sidew',w+'px')}
poll(sw,200);
})();
;
poll(function(){var ws=document.querySelector('section.ws');if(ws){ws.querySelectorAll('.flowtext .file.img').forEach(function(f){if(f.dataset.pv)return;var im=f.querySelector('img');if(im){f.style.setProperty('--prev','url("'+im.src+'")');f.dataset.pv=1;var sz=f.querySelector('.file-size');f.title=(f.querySelector('.file-name')||{}).textContent+(sz?' · '+sz.textContent:'')}});var ft=ws.querySelector('.flowtext');if(ft&&ft.querySelector('.file')){var tas=ft.querySelectorAll('textarea');var lt=tas[tas.length-1];if(lt&&!lt.placeholder)lt.placeholder='Añade un mensaje…'}}},120);
;
(function(){
var X='<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';
var PLUS='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>';
var SPLIT='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10"/></svg>';
var CWD='~/repositorios/filigranas-ide';
function cx(){var p=app&&app.projectId?app.projectId():'',s=app&&app.sessionId?app.sessionId():'';return{project:p,session:s,key:p+'\u0000'+s}}
// Cada contexto (proyecto + sesión) tiene su propia colección de pestañas y paneles.
function S(){var all=window.__terms||(window.__terms={}),k=cx().key;return all[k]||(all[k]={seq:1,tabs:[{id:1,panes:[{id:'1a',lines:[['cmd','$ pnpm test --filter permisos'],['ok','✓ 42 pruebas · 3.1 s'],['cmd','$ git status -sb'],['','## sesion/permisos...origin/sesion/permisos [ahead 3]']]}],act:0}],cur:0})}
function esc(x){return String(x).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c]})}
function run(c){c=c.trim();if(!c)return[];var o=[['cmd','$ '+c]];
if(c==='clear')return 'clear';
if(/^ls/.test(c))o.push(['','src-tauri  src  docs  package.json  pnpm-lock.yaml  README.md']);
else if(/^git status/.test(c))o.push(['','## sesion/permisos...origin/sesion/permisos [ahead 3]'],['',' M src-tauri/src/permisos.rs']);
else if(/^git log/.test(c))o.push(['','a41c9e2 permisos: ámbito por proyecto'],['','b8c2e01 migración 0042'],['','7f10d3a revocación deshacible']);
else if(/^pnpm (test|t)/.test(c))o.push(['ok','✓ 42 pruebas · 3.0 s']);
else if(/^pwd/.test(c))o.push(['',CWD]);
else if(/^echo /.test(c))o.push(['',c.slice(5)]);
else o.push(['err','zsh: simulado — '+c.split(' ')[0]+' no está disponible en el espécimen']);return o}
function tab(){return S().tabs[S().cur]}
function render(sec){var head=sec.querySelector('.sheet-head'),body=sec.querySelector('.sheet-body');if(!head||!body)return;
var bar=head.querySelector('.tt-bar');if(!bar){bar=document.createElement('div');bar.className='tt-bar';head.insertBefore(bar,head.firstChild)}
var tb=tab(),C=cx(),st=S(),cwd=window.__filTerm?window.__filTerm.cwd(C.project,C.session):CWD;sec.__ctx=C.key;
bar.innerHTML='<div class="tt-tabs" role="tablist">'+S().tabs.map(function(t,i){return'<button class="tt-tab'+(i===S().cur?' on':'')+'" role="tab" aria-selected="'+(i===S().cur)+'" data-tab="'+i+'">Terminal'+(t.id>1?' '+t.id:'')+(t.panes.length>1?'<span class="n">⫴'+t.panes.length+'</span>':'')+(S().tabs.length>1?'<span class="x" data-close="'+i+'" title="Cerrar terminal">'+X+'</span>':'')+'</button>'}).join('')+'</div><span class="tt-sep"></span><button class="tt-act" data-a="new" title="Nuevo terminal">'+PLUS+'</button><button class="tt-act" data-a="split" title="Dividir" '+(tb.panes.length>=3?'disabled':'')+'>'+SPLIT+'</button><span class="tt-cwd" title="'+esc(cwd)+'">'+esc(cwd)+'</span>';
var tbody=body.querySelector('.tt-body');if(!tbody){tbody=document.createElement('div');tbody.className='tt-body';body.appendChild(tbody)}
if(window.__filTerm){tbody.innerHTML=tb.panes.map(function(p,i){return'<div class="tt-pane real'+(i===tb.act&&tb.panes.length>1?' on':'')+'" data-pane="'+i+'"><div class="tt-x" data-pid="'+p.id+'"></div>'+(tb.panes.length>1?'<button class="px" data-pclose="'+i+'" title="Cerrar panel">'+X+'</button>':'')+'</div>'}).join('');
tbody.querySelectorAll('.tt-x').forEach(function(ph){ph.appendChild(window.__filTerm.host(C.project,C.session,ph.dataset.pid))});
window.__filTerm.retain(C.project,C.session,S().tabs.reduce(function(a,t){return a.concat(t.panes.map(function(p){return String(p.id)}))},[]));return}
tbody.innerHTML=tb.panes.map(function(p,i){return'<div class="tt-pane'+(i===tb.act&&tb.panes.length>1?' on':'')+'" data-pane="'+i+'"><pre>'+p.lines.map(function(l){return'<span class="'+l[0]+'">'+esc(l[1])+'</span>'}).join('\n')+'</pre><form><span>'+CWD+' $</span><input autocomplete="off" spellcheck="false" aria-label="Comando"></form>'+(tb.panes.length>1?'<button class="px" data-pclose="'+i+'" title="Cerrar panel">'+X+'</button>':'')+'</div>'}).join('');
tbody.querySelectorAll('pre').forEach(function(pr){pr.scrollTop=pr.scrollHeight});
var inp=tbody.querySelectorAll('input')[tb.act]||tbody.querySelector('input');if(inp&&sec.__focus){inp.focus();sec.__focus=false}}
function sec(){return document.querySelector('.sheet-slot:not(.gone) .sheet-terminal')}
document.addEventListener('click',function(e){var s=sec();if(!s||!s.contains(e.target))return;
var c=e.target.closest('[data-close]');if(c){e.stopPropagation();var i=+c.dataset.close;S().tabs.splice(i,1);if(S().cur>=S().tabs.length)S().cur=S().tabs.length-1;render(s);return}
var t=e.target.closest('[data-tab]');if(t){S().cur=+t.dataset.tab;s.__focus=true;render(s);return}
var a=e.target.closest('[data-a]');if(a&&!a.disabled){if(a.dataset.a==='new'){S().seq++;S().tabs.push({id:S().seq,panes:[{id:S().seq+'a',lines:[]}],act:0});S().cur=S().tabs.length-1}else{var tb=tab();tb.panes.push({id:Date.now(),lines:[]});tb.act=tb.panes.length-1}s.__focus=true;render(s);return}
var pc=e.target.closest('[data-pclose]');if(pc){var tb2=tab();tb2.panes.splice(+pc.dataset.pclose,1);tb2.act=Math.min(tb2.act,tb2.panes.length-1);render(s);return}
var pn=e.target.closest('.tt-pane');if(pn){var tb3=tab(),i3=+pn.dataset.pane;if(tb3.act!==i3){tb3.act=i3;s.querySelectorAll('.tt-pane').forEach(function(x,k){x.classList.toggle('on',k===i3&&tb3.panes.length>1)})}var ip=pn.querySelector('input');if(ip&&e.target.tagName!=='INPUT')ip.focus()}},true);
document.addEventListener('submit',function(e){var s=sec();if(!s||!s.contains(e.target)||!e.target.closest('.tt-pane'))return;e.preventDefault();e.stopPropagation();var pn=e.target.closest('.tt-pane'),i=+pn.dataset.pane,p=tab().panes[i],v=e.target.querySelector('input').value;var r=run(v);if(r==='clear')p.lines=[];else p.lines=p.lines.concat(r);tab().act=i;s.__focus=true;render(s)},true);
poll(function(){var s=sec();if(s&&(!s.querySelector('.tt-body')||s.__ctx!==cx().key))render(s)},150);
})();
;
(function(){
var X='<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';
function natives(ft){return[].slice.call(ft.children).filter(function(c){return c.tagName==='TEXTAREA'||c.classList.contains('file')})}
function sig(ft){return natives(ft).map(function(c){return c.tagName==='TEXTAREA'?'t':'f'}).join('')}
function chip(f,idx){var im=f.querySelector('img'),nm=(f.querySelector('.file-name')||{}).textContent||'archivo',sz=(f.querySelector('.file-size')||{}).textContent||'';
var c=document.createElement('span');c.className='chip-f'+(im?' img':'');c.contentEditable='false';c.dataset.fi=idx;c.title=nm+(sz?' · '+sz:'');
c.innerHTML='<i'+(im?' style="background-image:url(\''+im.src+'\')"':'')+'></i><b></b><span class="cx" title="Quitar">'+X+'</span>';c.querySelector('b').textContent=nm;if(im)c.style.setProperty('--prev','url("'+im.src+'")');return c}
function build(ft,ce,caretRun,caretOff){ce.innerHTML='';var fi=0,run=0,target=null;natives(ft).forEach(function(n){if(n.tagName==='TEXTAREA'){var tn=document.createTextNode(n.value);ce.appendChild(tn);if(run===caretRun)target=[tn,Math.min(caretOff||0,n.value.length)];run++}else{ce.appendChild(chip(n,fi++))}});
ce.dataset.sig=sig(ft);if(target&&document.activeElement===ce){var r=document.createRange();r.setStart(target[0],target[1]);r.collapse(true);var s=getSelection();s.removeAllRanges();s.addRange(r)}}
function serialize(ce){var runs=[''],chips=[];(function walk(node){[].forEach.call(node.childNodes,function(c){if(c.nodeType===3)runs[runs.length-1]+=c.data;else if(c.classList&&c.classList.contains('chip-f')){chips.push(+c.dataset.fi);runs.push('')}else if(c.tagName==='BR')runs[runs.length-1]+='\n';else{if(c.tagName==='DIV'&&runs[runs.length-1]&&!/\n$/.test(runs[runs.length-1]))runs[runs.length-1]+='\n';walk(c)}})})(ce);return{runs:runs,chips:chips}}
function caret(ce){var s=getSelection();if(!s.rangeCount||!ce.contains(s.anchorNode))return null;var r=s.getRangeAt(0),run=0,off=0,found=null;
(function walk(node){for(var i=0;i<node.childNodes.length&&!found;i++){var c=node.childNodes[i];if(c===r.startContainer&&c.nodeType===3){found=[run,off+r.startOffset];return}
if(node===r.startContainer&&i===r.startOffset){found=[run,off];return}
if(c.nodeType===3)off+=c.data.length;else if(c.classList&&c.classList.contains('chip-f')){run++;off=0}else if(c.tagName==='BR')off+=1;else walk(c)}
if(!found&&node===r.startContainer&&r.startOffset>=node.childNodes.length)found=[run,off]})(ce);return found||[run,off]}
function push(ft,ce){var tas=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'}),files=natives(ft).filter(function(n){return n.tagName!=='TEXTAREA'});var d=serialize(ce);
if(d.chips.length<files.length){for(var i=0;i<files.length;i++){if(d.chips.indexOf(i)<0){var x=files[i].querySelector('.file-x');x&&x.click();setTimeout(function(){rebuild(ft,ce,true)},30);return}}}
d.runs.forEach(function(t,i){var ta=tas[i];if(ta&&ta.value!==t){ta.value=t;ta.dispatchEvent(new Event('input',{bubbles:true}))}})}
function syncCaret(ft,ce){var c=caret(ce);if(!c)return;var tas=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'});var ta=tas[c[0]];if(ta){ta.dispatchEvent(new FocusEvent('focus'));try{ta.setSelectionRange(c[1],c[1])}catch(e){}}ce.__c=c}
function rebuild(ft,ce,keep){var c=ce.__pending||ce.__c||[0,0];ce.__pending=null;var na=natives(ft);if(na.indexOf(document.activeElement)>=0||keep)ce.focus();build(ft,ce,c[0],c[1]);ce.__c=c}
function setup(ft){if(ft.querySelector(':scope > .ce'))return;var ce=document.createElement('div');ce.className='ce';ce.contentEditable='true';ce.setAttribute('role','textbox');ce.setAttribute('aria-multiline','true');ft.classList.add('has-ce');ft.appendChild(ce);build(ft,ce,0,0);
ce.addEventListener('input',function(){push(ft,ce);syncCaret(ft,ce)});ft.addEventListener('focusin',function(e){if(e.target!==ce&&natives(ft).indexOf(e.target)>=0){setTimeout(function(){if(ce.dataset.sig!==sig(ft))return;ce.focus();var c=ce.__c||[0,0];build(ft,ce,c[0],c[1])},0)}});
document.addEventListener('selectionchange',function(){if(document.activeElement===ce)syncCaret(ft,ce)});
ce.addEventListener('focus',function(){syncCaret(ft,ce)});
ce.addEventListener('keydown',function(e){var sg=document.querySelector('.composer .suggest');
if(sg&&e.key==='Escape')e.stopPropagation();if(sg&&['ArrowDown','ArrowUp','Tab','Enter','Escape'].indexOf(e.key)>=0){e.preventDefault();var c=ce.__c||[0,0];var ta=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'})[c[0]];ta&&ta.dispatchEvent(new KeyboardEvent('keydown',{key:e.key,bubbles:true,cancelable:true}));setTimeout(function(){rebuild(ft,ce)},30);return}
if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();push(ft,ce);var sb=ft.closest('.composer-box').querySelector('.send');if(sb&&!sb.disabled){sb.click();setTimeout(function(){ce.__c=[0,0];build(ft,ce,0,0);ce.focus()},30)}return}
if(e.key==='Enter'&&e.shiftKey){e.preventDefault();document.execCommand('insertText',false,'\n');return}});
ce.addEventListener('paste',function(e){var fs=[].slice.call((e.clipboardData&&e.clipboardData.files)||[]);e.preventDefault();if(fs.length){syncCaret(ft,ce);var c=ce.__c||[0,0];var ta=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'})[c[0]];var dt=new DataTransfer();fs.forEach(function(f){dt.items.add(f)});ce.__pending=[c[0]+1,0];ta&&ta.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));return}var tx=e.clipboardData.getData('text/plain');document.execCommand('insertText',false,tx)});
ce.addEventListener('click',function(e){var x=e.target.closest('.cx');if(x){var ch=x.closest('.chip-f');var files=natives(ft).filter(function(n){return n.tagName!=='TEXTAREA'});var f=files[+ch.dataset.fi];var fx=f&&f.querySelector('.file-x');ce.__pending=[+ch.dataset.fi,(natives(ft).filter(function(n){return n.tagName==='TEXTAREA'})[+ch.dataset.fi]||{value:''}).value.length];fx&&fx.click();setTimeout(function(){rebuild(ft,ce)},30)}});
ce.addEventListener('drop',function(){syncCaret(ft,ce);var c=ce.__c||[0,0];ce.__pending=[c[0]+1,0]},true);
var mo=new MutationObserver(function(){var s=sig(ft);var tas=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'});var empty=tas.every(function(t){return!t.value});var ceEmpty=!serialize(ce).runs.join('').length&&!ce.querySelector('.chip-f');
if(s!==ce.dataset.sig){if(!ce.__pending){var c=ce.__c||[0,0];if(s.length>ce.dataset.sig.length)ce.__pending=[c[0]+1,0]}setTimeout(function(){rebuild(ft,ce,document.activeElement===ce||natives(ft).indexOf(document.activeElement)>=0)},0)}
else if(empty&&!ceEmpty&&document.activeElement!==ce){build(ft,ce,0,0)}
var ph=tas[0]&&tas[0].getAttribute('placeholder');ce.dataset.ph=ph||'Escribe, adjunta, @ agente, / herramienta'});
mo.observe(ft,{childList:true,subtree:true,attributes:true,attributeFilter:['placeholder']});
var ph=natives(ft)[0]&&natives(ft)[0].getAttribute('placeholder');ce.dataset.ph=ph||'Escribe, adjunta, @ agente, / herramienta';}
poll(function(){var ft=document.querySelector('section.ws .dock .flowtext');if(ft)setup(ft)},200);
})();
;
(function(){function close(){var l=document.querySelector('.lbx');l&&l.remove()}document.addEventListener('click',function(e){if(e.target.closest('.file-x,.cx'))return;var f=e.target.closest('.file.img,.chip-f.img');if(!f)return;e.stopPropagation();e.preventDefault();var im=f.querySelector('img');var src=im?im.src:'';if(!src){var m=(f.style.getPropertyValue('--prev')||'').match(/url\(["']?(.*?)["']?\)/);if(m)src=m[1]}var nm=(f.querySelector('.file-name,b')||{}).textContent||'imagen';var sz=(f.querySelector('.file-size')||{}).textContent||'';var l=document.createElement('div');l.className='lbx';l.innerHTML='<figure>'+(src?'<img alt="">':'<div class="ph">Vista previa no disponible</div>')+'<figcaption></figcaption></figure>';if(src)l.querySelector('img').src=src;l.querySelector('figcaption').textContent=nm;if(sz){var em=document.createElement('em');em.textContent=sz;l.querySelector('figcaption').appendChild(em)}l.addEventListener('click',close);document.body.appendChild(l)},true);document.addEventListener('keydown',function(e){if(e.key==='Escape')close()})})();
const flush = () => { for (const fn of tasks) { try { fn(); } catch { /* elemento aún no montado */ } } };
const disposeRoot = createRoot((dispose) => {
  createEffect(() => {
    if (app) {
      void app.ready?.();
      void app.projectId?.();
      void app.sessionId?.();
      const s = app.session?.();
      void s?.id; void s?.state; void s?.model; void s?.effort; void s?.title;
      void app.tool?.();
      void app.home?.();
      void app.expanded?.();
      void app.focus?.();
      void app.sideW?.();
      void app.sideOpen?.();
      void app.w?.sessions?.length;
      void app.w?.tasks?.length;
      void app.w?.review?.verdict;
      void app.now?.();
    }
    queueMicrotask(flush);
  });
  return dispose;
});
const onResize = () => queueMicrotask(flush);
window.addEventListener('resize', onResize);
const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
const sideEl = document.querySelector('aside.side');
if (ro && sideEl) ro.observe(sideEl);
queueMicrotask(flush);
return () => { disposeRoot(); window.removeEventListener('resize', onResize); ro?.disconnect(); };
}
