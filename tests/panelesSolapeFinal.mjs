// Reuse #272's Chromium driver, IPC fixture and UI helpers without running its broad suite.
// Run after pnpm build: node tests/panelesSolapeFinal.mjs --phase=red|green --mockup=/ruta/Filigranas-v4-mockup.html
import { readFileSync } from 'node:fs';

const harness = readFileSync('scripts/validacion-v41/comparar-mockup-v4.mjs', 'utf8');
const boundary = harness.indexOf('  const result = {\n    schema:');
if (boundary < 0) throw new Error('CA05 driver boundary changed');
const scenario = String.raw`
  const phase = String(args.get('phase') || 'green');
  const dir = join(REPO, 'docs/validacion-v41/paneles-solape-final-capturas');
  mkdirSync(dir, { recursive: true });
  const results = [];
  const geometry = () => evApp('(() => {' + HELP + '\n' + 
    'const w=__r(__q(".ws-slot")), s=__r(__q(".sheet.shown")), g=__r(__q(".tool-gutter"));' +
    'return {chat:w,brain:s,gutter:g,overlap:__overlapArea(w,s),stored:localStorage.getItem("filigranas.next3.toolSplit.v1")};})()');
  const key = async (k, delay = 350) => {
    await evApp('document.querySelector(".tool-gutter").focus()');
    await cdp.send('Input.dispatchKeyEvent', {type:'keyDown',key:k,code:k,windowsVirtualKeyCode:k==='ArrowRight'?39:37},app);
    await cdp.send('Input.dispatchKeyEvent', {type:'keyUp',key:k,code:k},app);
    await sleep(delay);
  };
  for (const vp of VIEWPORTS) for (const theme of THEMES) {
    if(args.has('case') && args.get('case')!==vp.id+'/'+theme.id) continue;
    await cdp.send('Page.bringToFront', {}, app);
    await setViewport(app,vp);
    await appSetTheme(theme);
    await appHome();
    await appOpenSession();
    await appOpenTool('Brain');
    await appResetSplit();
    await sleep(500);
    const before = await geometry();
    const {data}=await cdp.send('Page.captureScreenshot',{format:'png'},app);
    writeFileSync(join(dir,phase+'-'+vp.id+'-'+theme.id+'.png'),Buffer.from(data,'base64'));
    await key('ArrowRight');
    const keyboard = await geometry();
    const g=keyboard.gutter, x=g.x, y=g.y+Math.min(260,g.h/2);
    const hit=await evApp('document.elementFromPoint('+x+','+y+')?.className');
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y},app);
    await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1},app);
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x-48,y,button:'left',buttons:1},app);
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x-48,y,button:'left',buttons:0,clickCount:1},app);
    await sleep(350);
    const drag=await geometry();
    // Close/reopen, then reload the same origin: stored layout must survive both.
    await appCloseSheet();
    await appOpenTool('Brain');
    const reopened=await geometry();
    await cdp.send('Page.reload',{},app);
    await waitApp('!!document.querySelector(".hv-card[data-session]")','reload home');
    await appOpenSession(); await appOpenTool('Brain');
    const restored=await geometry();
    for(let i=0;i<30;i++) await key('ArrowLeft', 5);
    await sleep(350);
    const min=await geometry();
    for(let i=0;i<40;i++) await key('ArrowRight', 5);
    await sleep(350);
    const max=await geometry();
    const other=VIEWPORTS.find(v=>v.id!==vp.id);
    await setViewport(app,other);
    const resized=await geometry();
    await setViewport(app,vp);
    await appResetSplit();
    const samples=[before,keyboard,drag,reopened,restored,min,max];
    const pass=samples.every(s=>s.overlap===0 && s.chat.w>=300 && s.brain.w>=360 && s.brain.right<=vp.width+1)
      && keyboard.chat.w>before.chat.w && drag.chat.w<keyboard.chat.w
      && min.chat.w===300 && max.brain.w===360
      && Math.abs(reopened.chat.w-drag.chat.w)<1 && Math.abs(restored.chat.w-drag.chat.w)<1
      && resized.overlap===0 && resized.chat.w>=300 && resized.brain.w>=360 && resized.brain.right<=other.width+1;
    results.push({viewport:vp.id,theme:theme.id,hit,before,keyboard,drag,reopened,restored,min,max,resized,pass});
    console.log(vp.id,theme.id,pass?'PASS':'FAIL',JSON.stringify({chat:before.chat.w,brain:before.brain.w,overlap:before.overlap,keyDelta:keyboard.chat.w-before.chat.w,dragDelta:drag.chat.w-keyboard.chat.w}));
  }
  if(!results.length) throw new Error('Unknown --case (expected viewport/theme)');
  const suffix=args.has('case')?'-'+String(args.get('case')).replaceAll('/','-'):'';
  writeFileSync(join(dir,phase+suffix+'.json'),JSON.stringify({phase,base:git('rev-parse','HEAD'),chrome:version.product,results},null,2)+'\n');
  if(phase==='green' && results.some(r=>!r.pass)) process.exitCode=1;
`;
// Keep the driver's resource cleanup; skip its unrelated comparisons and report writer.
const cleanup = harness.replace("e.stack || e.message", "e.message").slice(harness.indexOf('  } finally {\n  cdp.close();'));
await import('data:text/javascript;base64,' + Buffer.from(harness.slice(0, boundary) + scenario + cleanup).toString('base64'));
