// @ts-nocheck
// Comportamiento añadido en el Artifact definitivo «Filigranas Next», copiado tal cual.
// Usa app (la app) y el DOM de la presentación. Se ejecuta una vez montada la app.
import { createEffect, createRoot } from "solid-js";
export function runPatches(app?: any): () => void {
const tasks: (() => void)[] = [];
const poll = (fn: () => void, _ms?: number) => { tasks.push(fn); };
(function(){
function sw(){var sd=document.querySelector('aside.side');var w=sd&&sd.offsetParent?sd.getBoundingClientRect().right:0;document.documentElement.style.setProperty('--sidew',w+'px')}
poll(sw,200);
})();
;
poll(function(){var ws=document.querySelector('section.ws');if(ws){ws.querySelectorAll('.flowtext .file.img').forEach(function(f){if(f.dataset.pv)return;var im=f.querySelector('img');if(im){f.style.setProperty('--prev','url("'+im.src+'")');f.dataset.pv=1;var sz=f.querySelector('.file-size');f.title=(f.querySelector('.file-name')||{}).textContent+(sz?' · '+sz.textContent:'')}});var ft=ws.querySelector('.flowtext');if(ft&&ft.querySelector('.file')){var tas=ft.querySelectorAll('textarea');var lt=tas[tas.length-1];if(lt&&!lt.placeholder)lt.placeholder='Añade un mensaje…'}}},120);
;
(function(){
var X='<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/></svg>';
var PLUS='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>';
var SPLIT='<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10"/></svg>';
function cx(){var p=app&&app.projectId?app.projectId():'',s=app&&app.sessionId?app.sessionId():'';return{project:p,session:s,key:p+'\u0000'+s}}
// Cada contexto (proyecto + sesión) tiene su propia colección de pestañas y paneles.
function S(){var all=window.__terms||(window.__terms={}),k=cx().key;return all[k]||(all[k]={seq:1,tabs:[{id:1,panes:[{id:'1a'}],act:0}],cur:0})}
function esc(x){return String(x).replace(/[&<>]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;'}[c]})}
function tab(){return S().tabs[S().cur]}
function render(sec){if(!window.__filTerm)return;
var head=sec.querySelector('.sheet-head'),body=sec.querySelector('.sheet-body');if(!head||!body)return;
var bar=head.querySelector('.tt-bar');if(!bar){bar=document.createElement('div');bar.className='tt-bar';head.insertBefore(bar,head.firstChild)}
var tb=tab(),C=cx(),cwd=window.__filTerm.cwd(C.project,C.session);sec.__ctx=C.key;
bar.innerHTML='<div class="tt-tabs" role="tablist">'+S().tabs.map(function(t,i){return'<button class="tt-tab'+(i===S().cur?' on':'')+'" role="tab" aria-selected="'+(i===S().cur)+'" data-tab="'+i+'">Terminal'+(t.id>1?' '+t.id:'')+(t.panes.length>1?'<span class="n">⫴'+t.panes.length+'</span>':'')+(S().tabs.length>1?'<span class="x" data-close="'+i+'" title="Cerrar terminal">'+X+'</span>':'')+'</button>'}).join('')+'</div><span class="tt-sep"></span><button class="tt-act" data-a="new" title="Nuevo terminal">'+PLUS+'</button><button class="tt-act" data-a="split" title="Dividir" '+(tb.panes.length>=3?'disabled':'')+'>'+SPLIT+'</button><span class="tt-cwd" title="'+esc(cwd)+'">'+esc(cwd)+'</span>';
var tbody=body.querySelector('.tt-body');if(!tbody){tbody=document.createElement('div');tbody.className='tt-body';body.appendChild(tbody)}
tbody.innerHTML=tb.panes.map(function(p,i){return'<div class="tt-pane real'+(i===tb.act&&tb.panes.length>1?' on':'')+'" data-pane="'+i+'"><div class="tt-x" data-pid="'+p.id+'"></div>'+(tb.panes.length>1?'<button class="px" data-pclose="'+i+'" title="Cerrar panel">'+X+'</button>':'')+'</div>'}).join('');
tbody.querySelectorAll('.tt-x').forEach(function(ph){ph.appendChild(window.__filTerm.host(C.project,C.session,ph.dataset.pid))});
window.__filTerm.retain(C.project,C.session,S().tabs.reduce(function(a,t){return a.concat(t.panes.map(function(p){return String(p.id)}))},[]));}
function sec(){return document.querySelector('.sheet-slot:not(.gone) .sheet-terminal')}
document.addEventListener('click',function(e){var s=sec();if(!s||!s.contains(e.target))return;
var c=e.target.closest('[data-close]');if(c){e.stopPropagation();var i=+c.dataset.close;S().tabs.splice(i,1);if(S().cur>=S().tabs.length)S().cur=S().tabs.length-1;render(s);return}
var t=e.target.closest('[data-tab]');if(t){S().cur=+t.dataset.tab;render(s);return}
var a=e.target.closest('[data-a]');if(a&&!a.disabled){if(a.dataset.a==='new'){S().seq++;S().tabs.push({id:S().seq,panes:[{id:S().seq+'a'}],act:0});S().cur=S().tabs.length-1}else{var tb=tab();tb.panes.push({id:Date.now()});tb.act=tb.panes.length-1}render(s);return}
var pc=e.target.closest('[data-pclose]');if(pc){var tb2=tab();tb2.panes.splice(+pc.dataset.pclose,1);tb2.act=Math.min(tb2.act,tb2.panes.length-1);render(s);return}
var pn=e.target.closest('.tt-pane');if(pn){var tb3=tab(),i3=+pn.dataset.pane;if(tb3.act!==i3){tb3.act=i3;s.querySelectorAll('.tt-pane').forEach(function(x,k){x.classList.toggle('on',k===i3&&tb3.panes.length>1)})}}},true);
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
// Lo que se inserta desde fuera (borradores, referencias, «Planificar») cambia el textarea oculto: aquí se lleva a lo que se ve.
ft.addEventListener('ce-sync',function(){if(sig(ft)!==ce.dataset.sig)return;var v=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'}).map(function(t){return t.value}),r=serialize(ce).runs;
if(v.length===r.length&&v.every(function(t,i){return t===r[i]}))return;var u=v.length-1;ce.__c=[u,v[u].length];build(ft,ce,u,v[u].length)});
var mo=new MutationObserver(function(){var s=sig(ft);var tas=natives(ft).filter(function(n){return n.tagName==='TEXTAREA'});var empty=tas.every(function(t){return!t.value});var ceEmpty=!serialize(ce).runs.join('').length&&!ce.querySelector('.chip-f');
if(s!==ce.dataset.sig){if(!ce.__pending){var c=ce.__c||[0,0];if(s.length>ce.dataset.sig.length)ce.__pending=[c[0]+1,0]}setTimeout(function(){rebuild(ft,ce,document.activeElement===ce||natives(ft).indexOf(document.activeElement)>=0)},0)}
else if(empty&&!ceEmpty&&document.activeElement!==ce){build(ft,ce,0,0)}
var ph=tas[0]&&tas[0].getAttribute('placeholder');ce.dataset.ph=ph||'Escribe o suelta archivos'});
mo.observe(ft,{childList:true,subtree:true,attributes:true,attributeFilter:['placeholder']});
var ph=natives(ft)[0]&&natives(ft)[0].getAttribute('placeholder');ce.dataset.ph=ph||'Escribe o suelta archivos';}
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
