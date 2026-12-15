import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StudioArtifact, StudioArtifactPreview } from '../src/ipc.ts';
import { canApprove, compareText, groupVersions, imageDataUrl, projectEvidence, reviewLabel, validateRegion } from '../src/next3/data/studioComparador.ts';
import { formatMountDiagnostics, runBrainMountHarness } from './brainUiMontaje.harness.ts';

const artifact = (id: number, version: number, project = 'A'): StudioArtifact => ({
  id, version, project, logicalKey: 'screen', title: 'Pantalla', mime: 'text/plain', sha256: 'a'.repeat(64), bytes: 3,
  workId: 7, sessionId: 8, runId: 9, originKind: 'session', originRef: 'ref', parentArtifactId: null,
  status: 'published', reviewState: 'draft', approvedAt: null, previewCsp: '', iframeSandbox: '', createdAt: id,
});

test('dominio: agrupación determinista, aprobación explícita, integridad y trazabilidad', () => {
  const first = artifact(1, 1), last = artifact(3, 3);
  const g = groupVersions([last, artifact(8, 8, 'B'), first, artifact(2, 2)], 'A');
  assert.deepEqual(g[0].versions.map(a => a.id), [1, 2, 3]);
  assert.equal(g[0].base.id, 2); assert.equal(g[0].objetivo.id, 3);
  assert.equal(reviewLabel(g[0].objetivo.reviewState), 'Borrador');
  assert.equal(reviewLabel('approved'), 'Aprobada');
  assert.equal(reviewLabel('changes_requested'), 'Cambios solicitados');
  assert.equal(reviewLabel('discarded'), 'Descartada');
  assert.match(reviewLabel('future'), /desconocido.*future/);
  assert.match(reviewLabel('toString'), /desconocido/);
  const p: StudioArtifactPreview = { artifact: first, verifiedSha256: false, preview: {
    renderMode: 'text', csp: '', iframeSandbox: '', htmlDocument: null, contentUtf8: 'a', contentBase64: null,
    implicitExecutionBlocked: true, blockedThreats: ['script'],
  } };
  assert.equal(canApprove(p), false); assert.equal(canApprove(undefined), false);
  assert.equal(canApprove({ ...p, verifiedSha256: true }), true);
  assert.deepEqual(projectEvidence(p), { sha256: 'aaaaaaaaaaaa', workId: 7, sessionId: 8, runId: 9,
    originKind: 'session', originRef: 'ref', verifiedSha256: false, implicitExecutionBlocked: true, blockedThreats: ['script'] });
  assert.equal(projectEvidence({ ...p, artifact: { ...first, sha256: '<script>' } }).sha256, 'Huella inválida');
});

test('dominio: diff textual con pares seguros y resumen +/-/=', () => {
  const d = compareText('igual\nviejo', 'igual\n<script>nuevo</script>');
  assert.equal(d.unified, '=igual\n-viejo\n+<script>nuevo</script>');
  assert.deepEqual(d.rows.map(r => [r.base, r.objetivo]), [['igual', 'igual'], ['viejo', null], [null, '<script>nuevo</script>']]);
  assert.equal(d.added, 1); assert.equal(d.removed, 1);
});

test('dominio: región JSON plana hasta 4096 bytes UTF-8 y MIME/formato/tamaño estrictos', () => {
  for (const invalid of ['{', '[]', '1', 'null', '"texto"']) assert.ok(validateRegion(invalid).error, invalid);
  assert.ok(validateRegion(JSON.stringify({ x: 'á'.repeat(2048) })).error);
  assert.equal(validateRegion('{"x":1}').value, '{"x":1}');
  assert.equal(validateRegion('  ').value, null);
  const exact = '{"x":"' + 'a'.repeat(4088) + '"}';
  assert.equal(new TextEncoder().encode(exact).length, 4096);
  assert.equal(validateRegion(exact).error, undefined);
  const png = 'iVBORw0KGgo=';
  assert.equal(imageDataUrl('image/png', png, 8), `data:image/png;base64,${png}`);
  for (const mime of ['image/svg+xml', 'text/html', 'image/PNG', '__proto__']) assert.equal(imageDataUrl(mime, png, 8), null);
  assert.equal(imageDataUrl('image/png', '<script>', 8), null);
  assert.equal(imageDataUrl('image/png', png, 9), null);
  assert.equal(imageDataUrl('image/png', png, 11 * 1024 * 1024), null);
  assert.equal(imageDataUrl('image/jpeg', '/9j/AA==', 4)?.startsWith('data:image/jpeg'), true);
  assert.equal(imageDataUrl('image/gif', 'R0lGODlh', 6)?.startsWith('data:image/gif'), true);
  assert.equal(imageDataUrl('image/webp', 'UklGRgQAAABXRUJQ', 12)?.startsWith('data:image/webp'), true);
});

test('StudioComparador real: IPC, revisión, XSS, borradores y carreras A-B-A', { timeout: 90_000 }, async () => {
  const result = await runBrainMountHarness({ reportTimeoutMs: 65_000, entrySource: String.raw`
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      invoke: async (cmd, args) => { window.__ipcCalls.push({cmd, args}); return cmd.endsWith('_list') ? [] : {}; },
      transformCallback: () => 1,
    };
    window.__ipcCalls = [];
    const { render } = await import('solid-js/web');
    const { createSignal } = await import('solid-js');
    const { default: StudioComparador } = await import('/src/next3/ui/StudioComparador.tsx');
    const { studioArtifacts } = await import('/src/ipc.ts');
    const check = (v, msg) => { if (!v) throw new Error(msg); };
    const wait = async (condition, msg) => {
      const start = Date.now(); while (!condition()) { if (Date.now() - start > 10000) throw new Error('Esperando: ' + msg); await new Promise(r => setTimeout(r, 10)); }
    };
    const tick = () => new Promise(r => setTimeout(r, 25));
    const text = () => document.querySelector('#root').textContent;
    const button = name => [...document.querySelectorAll('button')].find(e => e.textContent === name);
    const field = name => document.querySelector('[aria-label="' + name + '"]');
    const input = (name, value) => { const el = field(name); check(el, 'Campo ' + name); el.value = value; el.dispatchEvent(new Event('input', {bubbles:true})); };
    const select = (name, value) => { const el = field(name); el.value = String(value); el.dispatchEvent(new Event('change', {bubbles:true})); };
    const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => {resolve=a;reject=b}); return {promise,resolve,reject}; };
    const artifact = (id, version, project='A') => ({ id, version, project, logicalKey:'screen', title:project+' pantalla', mime:'text/plain',
      sha256:'a'.repeat(64), bytes:3, workId:7, sessionId:8, runId:9, originKind:'session', originRef:'ref', parentArtifactId:null,
      status:'published', reviewState:'draft', approvedAt:null, previewCsp:'', iframeSandbox:'', createdAt:id });
    const a1 = artifact(1,1), a2 = artifact(2,2), a3 = artifact(3,3), a4 = artifact(4,4);
    const list = [a4, a3, a2, a1];
    const preview = a => ({ artifact:a, verifiedSha256:a.id!==4, preview:{ renderMode:a.id===3?'svg':'text', csp:'', iframeSandbox:'',
      htmlDocument:a.id===3?'<svg xmlns="http://www.w3.org/2000/svg"><script>window.parent.__xss=true</script></svg>':null,
      contentUtf8:a.id===1?'igual\nviejo':a.id===2?'igual\nnuevo':'<script>window.__xss=true</script>', contentBase64:null,
      implicitExecutionBlocked:a.id===3, blockedThreats:a.id===3?['script bloqueado']:[] } });
    let listCount=0, reviewCalls=0, addCalls=0, dispatchCount=0;
    let reviewDeferred, feedbackFail=true, previewFail=false, expectedNote='nota conservada';
    let slowList=null, slowPreview=null, slowComments=null;
    const comment = (id, body) => ({id:10,artifactId:id,body,regionJson:null,author:'autor',createdAt:1,originSessionId:null,captureSha256:null});
    const api = {
      list: async project => {
        listCount++;
        if (slowList && project==='A') { const d=slowList; slowList=null; return d.promise; }
        if (listCount===1) throw new Error('backend list falló');
        if (listCount===2) return [];
        return project==='A'?list:[artifact(20,1,'B')];
      },
      preview: async (project,id) => {
        if (slowPreview && project==='A') { const d=slowPreview; slowPreview=null; return d.promise; }
        if (previewFail) throw new Error('preview backend falló');
        return preview(project==='B'?artifact(20,1,'B'):list.find(a=>a.id===id));
      },
      review: async (project,id,state,note) => { reviewCalls++; check(project==='A' && id===2 && note===expectedNote,'review argumentos');
        await reviewDeferred.promise; return {...a2,reviewState:state}; },
      listComments: async (id,project) => {
        check(project==='A'||project==='B','listComments recibe project');
        if (slowComments && project==='A') {const d=slowComments;slowComments=null;return d.promise;}
        return [comment(id, 'comentario '+project)];
      },
      addComment: async (id,body,region,project) => { addCalls++;check(project==='A'&&id===2&&region==='{"x":1}','addComment recibe project y región');
        if(addCalls===1) throw new Error('add backend falló'); return comment(id,body); },
      sendFeedback: async data => {check(data.project==='A'&&data.artifactId===2&&data.originSessionId===8,'feedback contexto');
        if(feedbackFail) throw new Error('feedback backend falló');return {comment:comment(2,data.comment),artifactId:2};},
    };
    const [project,setProject] = createSignal('A');
    const dispose = render(() => <StudioComparador project={project()} activeSessionId={8} api={api} onFeedbackDispatched={()=>dispatchCount++} />, document.querySelector('#root'));
    try {
      await wait(()=>text().includes('backend list falló'),'error list');
      check(!text().includes('Sin artefactos'),'error no vacío');
      button('Reintentar').click(); await wait(()=>text().includes('Sin artefactos'),'vacío real');
      button('Actualizar').click(); await wait(()=>text().includes('Integridad comprometida'),'preview inicial');
      check(button('Aprobar versión').disabled,'integridad deshabilita aprobar');
      button('Aprobar versión').click(); check(reviewCalls===0,'integridad impide IPC');
      select('Versión A',1); select('Versión B',2);
      await wait(()=>field('Estado de revisión')?.textContent.includes('v2'),'objetivo v2');
      check(text().includes('viejo')&&text().includes('nuevo'),'lado a lado real');
      select('Modo','Diff unificado'); check(field('Diff unificado').textContent.includes('-viejo\n+nuevo'),'diff unificado real');
      select('Modo','Vista previa'); select('Versión B',3);
      await wait(()=>document.querySelector('iframe'),'iframe SVG');
      check(document.querySelector('iframe').hasAttribute('sandbox'),'sandbox obligatorio');
      check(document.querySelector('iframe').getAttribute('sandbox')==='','sandbox vacío restrictivo');
      check(text().includes('script bloqueado')&&text().includes('Ejecución implícita bloqueada'),'amenazas visibles');
      await tick(); check(!window.__xss,'XSS SVG no llega al anfitrión');
      // HTML interactivo usa el sandbox exacto autorizado por backend.
      const originalPreview=api.preview;
      api.preview=async (p,id)=>{const v=await originalPreview(p,id); if(id===3) v.preview={...v.preview,renderMode:'html_interactive',iframeSandbox:'allow-scripts',htmlDocument:'<script>try { parent.__xss=true } catch(e) {}</script>'}; return v;};
      select('Versión B',1); await wait(()=>field('Estado de revisión')?.textContent.includes('v1'),'v1');
      select('Versión B',3); await wait(()=>document.querySelector('iframe')?.getAttribute('sandbox')==='allow-scripts','sandbox backend');
      await tick(); check(!window.__xss,'XSS HTML no llega al anfitrión');
      select('Versión B',2); await wait(()=>field('Estado de revisión')?.textContent.includes('v2'),'v2 review');
      input('Nota de revisión','nota conservada');reviewDeferred=deferred();
      button('Aprobar versión').click();button('Aprobar versión').click();check(reviewCalls===1&&button('Aprobar versión').disabled,'anti doble envío');
      check(field('Estado de revisión').textContent.includes('Borrador'),'sin aprobación optimista');
      reviewDeferred.reject(new Error('review backend falló'));
      await wait(()=>text().includes('review backend falló'),'rechazo revisión');
      check(field('Nota de revisión').value==='nota conservada'&&field('Estado de revisión').textContent.includes('Borrador'),'fallo mantiene estado y nota');
      reviewDeferred=deferred();button('Aprobar versión').click();check(reviewCalls===2,'reintento review');
      reviewDeferred.resolve();await wait(()=>field('Estado de revisión').textContent.includes('Aprobada'),'review confirmado');
      expectedNote=null;
      button('Pedir cambios').click();await wait(()=>field('Estado de revisión').textContent.includes('Cambios solicitados'),'cambios confirmados');
      button('Descartar').click();await wait(()=>field('Estado de revisión').textContent.includes('Descartada'),'descarte confirmado');
      input('Comentario','comentario nuevo');input('Región JSON','[]');button('Añadir comentario').click();
      await wait(()=>text().includes('objeto JSON plano'),'validación región');check(addCalls===0,'región inválida sin IPC');
      input('Región JSON','{"x":1}');button('Añadir comentario').click();await wait(()=>text().includes('add backend falló'),'error add');
      check(field('Comentario').value==='comentario nuevo','borrador comentario conservado');
      button('Añadir comentario').click();await wait(()=>field('Comentario').value==='','comentario confirmado');
      check(text().includes('comentario nuevo'),'comentario persistido visible');
      input('Feedback','feedback conservado');button('Enviar feedback').click();await wait(()=>text().includes('feedback backend falló'),'feedback error');
      check(field('Feedback').value==='feedback conservado'&&dispatchCount===0,'feedback fallido sin notificación');
      feedbackFail=false;button('Enviar feedback').click();await wait(()=>dispatchCount===1,'feedback confirmado');check(field('Feedback').value==='','feedback limpio tras éxito');
      // Comandos reales, no solo el adaptador simulado, incluyen project y defaults retrocompatibles.
      await studioArtifacts.listComments(2,'A');await studioArtifacts.addComment(2,'c','{}','A');
      await studioArtifacts.listComments(2);await studioArtifacts.addComment(2,'c');
      const calls=window.__ipcCalls.filter(c=>c.cmd.startsWith('studio_artifact_comment'));
      check(calls.length===4&&calls[0].args.project==='A'&&calls[1].args.project==='A','IPC real project');
      check(calls[2].args.project===null&&calls[3].args.project===null,'IPC default compatible');
      previewFail=true;select('Versión B',1);await wait(()=>text().includes('preview backend falló'),'error preview');
      check(!text().includes('Sin artefactos'),'error preview no vacío');previewFail=false;
      // Ciclo de list anterior A pendiente, B rápido, nueva A: la antigua A no sobrescribe.
      const staleList=deferred();slowList=staleList;button('Actualizar').click();await tick();setProject('B');
      await wait(()=>text().includes('comentario B')&&field('Estado de revisión')?.textContent.includes('v1'),'B rápido');
      check(!text().includes('comentario A')&&!text().includes('nota conservada'),'B aislado');
      setProject('A');await wait(()=>text().includes('Integridad comprometida'),'A nuevo ciclo');
      staleList.resolve([artifact(99,99)]);await tick();check(!text().includes('v99'),'list A obsoleto descartado');
      // Previews y comentarios lentos A: resolver dentro de B y luego de volver a A.
      const stalePreview=deferred(),staleComments=deferred();slowPreview=stalePreview;slowComments=staleComments;
      select('Versión A',1);select('Versión B',2);await tick();
      input('Nota de revisión','borrador A');input('Comentario','comentario borrador A');input('Región JSON','{"a":1}');input('Feedback','feedback A');
      setProject('B');await wait(()=>text().includes('comentario B')&&field('Estado de revisión'),'B en carrera preview/comments');
      check(field('Nota de revisión').value===''&&field('Comentario').value===''&&field('Región JSON').value===''&&field('Feedback').value==='','todos los borradores B aislados');
      stalePreview.resolve({...preview(a2),preview:{...preview(a2).preview,contentUtf8:'PREVIEW OBSOLETO'}});await tick();
      check(!text().includes('PREVIEW OBSOLETO')&&!text().includes('comentario A'),'preview obsoleto dentro B');
      setProject('A');await wait(()=>text().includes('Integridad comprometida'),'A final');
      select('Versión B',2);await wait(()=>field('Estado de revisión')?.textContent.includes('v2'),'restaurar A2');
      staleComments.resolve([comment(2,'COMENTARIO OBSOLETO')]);await tick();
      check(!text().includes('COMENTARIO OBSOLETO')&&!text().includes('PREVIEW OBSOLETO'),'A nuevo no corrupto');
      check(field('Nota de revisión').value==='borrador A'&&field('Comentario').value==='comentario borrador A'&&field('Región JSON').value==='{"a":1}'&&field('Feedback').value==='feedback A','A conserva sus cuatro borradores');
      // El desmontaje también invalida respuestas pendientes.
      const afterDispose=deferred();slowList=afterDispose;button('Actualizar').click();await tick();dispose();afterDispose.resolve(list);await tick();
      check(!document.querySelector('.studio-comparador'),'desmontado sin reaparición');
      await window.__brainReport('PASS');
    } catch (e) { dispose(); await window.__brainReport('FAIL: '+(e.stack||e)); }
  ` });
  assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
});
