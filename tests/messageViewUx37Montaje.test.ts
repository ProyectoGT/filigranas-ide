import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

// UX-37 / UX-43 / CA-05: monta MessageView.tsx real en Chromium headless con styles.css,
// after.css y MessageView.css. Verifica copiar mensaje y código con fallback seguro,
// prop opcional onRetry, razonamiento plegable opcional sin inventar nada, herramientas
// accesibles, enlaces externos seguros, permisos, streaming sin XSS y resize 320/680/1200 px.
const HARNESS_TSX = `
const openedUrls: string[] = [];
(window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => 1,
  invoke: async (cmd: string, args: any = {}) => {
    if (cmd === 'open_external') {
      openedUrls.push(String(args.url ?? ''));
      return null;
    }
    return null;
  },
};

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn: () => boolean, msg: string, timeoutMs = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (fn()) return;
    await wait(15);
  }
  throw new Error('Timeout: ' + msg);
}
const reportPhase = (phase: string, detail = '') => (window as any).__brainPhase?.(phase, detail);

(async () => {
  try {
    reportPhase('entry_started');
    await import('/src/next3/styles.css');
    await import('/src/next3/patches/after.css');
    const [{ createSignal }, { render }, { MessageView }] = await Promise.all([
      import('solid-js'),
      import('solid-js/web'),
      import('/src/next3/ui/MessageView.tsx'),
    ]);

    const root = document.getElementById('root')!;
    root.style.overflow = 'auto';
    root.style.padding = '16px';

    const longLine = 'const resultadoMuyLargoDePruebaParaScrollHorizontal = "' + 'segmento_sin_espacios_'.repeat(14) + '";';
    const fullMarkdown = [
      'Resumen con <script>window.__xss=1</script> y <img src=x onerror="window.__xss=2">.',
      '',
      'Enlaces: [peligroso](javascript:alert(1)) y [documentacion](https://example.com/?a=1&b=2).',
      '',
      '\`\`\`ts',
      longLine,
      'const html = "<svg onload=\\"window.__xss=3\\">";',
      '\`\`\`',
    ].join('\\n');

    const [streamText, setStreamText] = createSignal('');
    const [streaming, setStreaming] = createSignal(true);
    const [widthPx, setWidthPx] = createSignal(680);
    const [permStatus, setPermStatus] = createSignal<'pending' | 'allowed' | 'denied'>('pending');

    const permCalls: { allow: boolean; scope?: string }[] = [];
    const retryCalls: string[] = [];

    const plainAgentMsg = {
      id: 'm-plain',
      sessionId: 's1',
      role: 'agent' as const,
      author: 'Pep',
      at: Date.now(),
      text: 'Respuesta sin razonamiento ni reintento.',
    };

    const userMsg = {
      id: 'm-user',
      sessionId: 's1',
      role: 'user' as const,
      author: 'Tú',
      at: Date.now(),
      text: 'Revisa el archivo \`MessageView.tsx\`.',
    };

    const richAgentMsg = () => ({
      id: 'm-rich',
      sessionId: 's1',
      role: 'agent' as const,
      author: 'Pep',
      at: Date.now(),
      text: streamText(),
      tools: [
        { id: 't1', kind: 'read' as const, label: 'src/next3/ui/MessageView.tsx', status: 'ok' as const, detail: 'leído' },
        { id: 't2', kind: 'run' as const, label: 'pnpm test --filter ux37', status: 'failed' as const },
      ],
      permission: {
        id: 'p1',
        action: 'Escribir archivo',
        target: 'src/next3/ui/MessageView.tsx',
        risk: 'medium' as const,
        status: permStatus(),
      },
    });

    render(() => (
      <div id="chat-shell" style={{ width: widthPx() + 'px', 'max-width': '100%', margin: '0 auto', 'box-sizing': 'border-box' }}>
        <MessageView m={userMsg} onPermission={() => {}} />
        <MessageView m={plainAgentMsg} onPermission={() => {}} />
        <MessageView m={{ ...plainAgentMsg, id: 'm-empty-reason' }} reasoning="   " onPermission={() => {}} />
        <MessageView
          m={richAgentMsg()}
          streaming={streaming()}
          sessionScope
          reasoning={'Paso 1: auditar escapes <img src=x onerror="window.__xss=4">\\nPaso 2: comprobar scroll.'}
          onRetry={m => retryCalls.push(m.id)}
          onPermission={(allow, scope) => {
            permCalls.push({ allow, scope });
            setPermStatus(allow ? 'allowed' : 'denied');
          }}
        />
      </div>
    ), root);

    reportPhase('mounted');

    // 1. Sin prop reasoning (o vacío/espacios), nunca se muestra ni se inventa bloque de razonamiento.
    const plainEl = root.querySelector('#msg-m-plain') as HTMLElement;
    const emptyReasonEl = root.querySelector('#msg-m-empty-reason') as HTMLElement;
    const userEl = root.querySelector('#msg-m-user') as HTMLElement;
    const richEl = root.querySelector('#msg-m-rich') as HTMLElement;

    assert(plainEl.querySelector('[data-reasoning]') === null, 'm-plain no debe inventar razonamiento');
    assert(emptyReasonEl.querySelector('[data-reasoning]') === null, 'm-empty-reason con espacios no debe mostrar razonamiento');
    assert(userEl.querySelector('[data-reasoning]') === null, 'mensaje de usuario no tiene razonamiento');
    assert(userEl.querySelector('.mv-actions') === null, 'mensaje de usuario no muestra acciones de agente');
    assert(plainEl.querySelector('[data-action="retry"]') === null, 'sin prop onRetry no debe renderizar botón Reintentar');
    assert(plainEl.querySelector('[data-action="copy-message"]') !== null, 'mensaje de agente tiene acción Copiar');
    reportPhase('no_invented_reasoning_ok');

    // 2. Streaming incremental: sin XSS en ningún paso, caret visible y acciones ocultas mientras transmite.
    assert(richEl.querySelector('.caret') !== null, 'caret visible durante streaming');
    assert(richEl.querySelector('.mv-actions') === null, 'acciones ocultas durante streaming');
    const stepSizes = [18, 45, 92, 140, 210, fullMarkdown.length];
    for (const len of stepSizes) {
      setStreamText(fullMarkdown.slice(0, len));
      await wait(10);
      assert((window as any).__xss === undefined, 'XSS ejecutado en prefijo ' + len);
      const md = richEl.querySelector('.md');
      if (md) {
        assert(md.querySelector('script, img, svg[onload]') === null, 'HTML peligroso inyectado en prefijo ' + len);
        assert(md.querySelector('a[href^="javascript:"], a[href^="data:"]') === null, 'protocolo peligroso en prefijo ' + len);
      }
    }
    setStreaming(false);
    await waitUntil(() => richEl.querySelector('.caret') === null && richEl.querySelector('.mv-actions') !== null, 'fin de streaming muestra acciones');
    assert((window as any).__xss === undefined, 'XSS tras finalizar streaming');
    reportPhase('streaming_xss_ok');

    // 3. Razonamiento plegable real: empieza cerrado, abre con clic, escapa texto y cierra con Escape.
    const reasonToggle = richEl.querySelector('.mv-reasoning-toggle') as HTMLButtonElement;
    assert(reasonToggle !== null, 'bloque de razonamiento presente cuando se pasa prop reasoning');
    assert(reasonToggle.getAttribute('aria-expanded') === 'false', 'razonamiento inicia plegado');
    const reasonPanelId = reasonToggle.getAttribute('aria-controls')!;
    const reasonPanel = document.getElementById(reasonPanelId)!;
    assert(reasonPanel && reasonPanel.getAttribute('aria-hidden') === 'true', 'panel de razonamiento inicia oculto');
    reasonToggle.click();
    await waitUntil(() => reasonToggle.getAttribute('aria-expanded') === 'true', 'razonamiento abre al hacer clic');
    assert(reasonPanel.getAttribute('aria-hidden') === 'false', 'panel de razonamiento visible');
    assert(reasonPanel.querySelector('img') === null, 'HTML en razonamiento permanece como texto inerte');
    assert(reasonPanel.textContent!.includes('Paso 1: auditar escapes'), 'muestra texto real de razonamiento');
    reasonToggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitUntil(() => reasonToggle.getAttribute('aria-expanded') === 'false', 'Escape pliega razonamiento');
    reportPhase('reasoning_ok');

    // 4. Actividad de herramientas plegable accesible (aria-expanded, teclado, estado semántico) + enlace externo + permisos.
    const toolsBtn = richEl.querySelector('.tools-sum') as HTMLButtonElement;
    assert(toolsBtn.getAttribute('aria-expanded') === 'false', 'herramientas inician plegadas');
    const toolsPanel = document.getElementById(toolsBtn.getAttribute('aria-controls')!)!;
    assert(toolsPanel && toolsPanel.getAttribute('aria-hidden') === 'true', 'lista de herramientas oculta inicialmente');
    toolsBtn.focus();
    toolsBtn.click();
    await waitUntil(() => toolsBtn.getAttribute('aria-expanded') === 'true', 'herramientas abren');
    assert(toolsPanel.getAttribute('aria-hidden') === 'false', 'lista de herramientas accesible al abrir');
    const failedTool = toolsPanel.querySelector('li[data-status="failed"]') as HTMLElement;
    assert(failedTool !== null && /falló/i.test(failedTool.textContent ?? ''), 'herramienta fallida indica texto semántico');
    toolsBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitUntil(() => toolsBtn.getAttribute('aria-expanded') === 'false', 'Escape cierra herramientas');

    // El texto llega letra a letra: tras terminar el turno aún se está escribiendo.
    await waitUntil(() => richEl.querySelector('a[data-externo]') !== null, 'el texto termina de escribirse');
    const extLink = richEl.querySelector('a[data-externo]') as HTMLAnchorElement;
    assert(extLink !== null && extLink.href === 'https://example.com/?a=1&b=2', 'enlace externo seguro preservado');
    extLink.click();
    await waitUntil(() => openedUrls.includes('https://example.com/?a=1&b=2'), 'clic en enlace externo invoca openExternal');

    const sessionPermBtn = richEl.querySelector('.perm-actions [data-perm-act="session"]') as HTMLButtonElement;
    assert(sessionPermBtn?.getAttribute('aria-label') === 'Permitir en esta sesión', 'botón Permitir en esta sesión presente con sessionScope');
    sessionPermBtn.click();
    await waitUntil(() => permCalls.length === 1 && permCalls[0].allow === true && permCalls[0].scope === 'session', 'onPermission recibe allow + scope session');
    await waitUntil(() => !!richEl.querySelector('.pet-hecho[data-permiso-estado="allowed"]'), 'permiso pasa a estado Permitido');
    reportPhase('tools_links_perm_ok');

    // 5. Copiar mensaje y bloque de código: éxito con navigator.clipboard, fallback con execCommand, y fallo accesible sin excepción.
    const clipboardWrites: string[] = [];
    let clipboardMode: 'ok' | 'fail' = 'ok';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (clipboardMode === 'fail') throw new Error('Clipboard denied');
          clipboardWrites.push(text);
        },
      },
    });

    const copyMsgBtn = richEl.querySelector('[data-action="copy-message"]') as HTMLButtonElement;
    copyMsgBtn.click();
    await waitUntil(() => copyMsgBtn.getAttribute('data-copy-state') === 'copied', 'copiar mensaje pasa a copied');
    assert(clipboardWrites[0] === fullMarkdown, 'copiar mensaje copia el texto completo');
    assert(copyMsgBtn.getAttribute('aria-label') === 'Mensaje copiado', 'aria-label accesible tras copiar mensaje');

    await waitUntil(() => (richEl.querySelector('.mv-code-pre code')?.textContent ?? '').trimEnd().endsWith('">";'), 'el bloque de código termina de escribirse');
    const copyCodeBtn = richEl.querySelector('[data-action="copy-code"]') as HTMLButtonElement;
    assert(copyCodeBtn !== null, 'bloque de código tiene botón Copiar');
    clipboardMode = 'fail';
    let execCommandCalls = 0;
    let execCommandResult = true;
    const origExecCommand = document.execCommand?.bind(document);
    (document as any).execCommand = (cmd: string) => {
      if (cmd === 'copy') {
        execCommandCalls++;
        return execCommandResult;
      }
      return origExecCommand ? origExecCommand(cmd) : false;
    };

    copyCodeBtn.click();
    await waitUntil(() => copyCodeBtn.getAttribute('data-copy-state') === 'copied', 'fallback execCommand copia bloque de código');
    assert(execCommandCalls === 1, 'se usó fallback execCommand cuando falló navigator.clipboard');
    const codeText = richEl.querySelector('.mv-code-pre code')?.textContent ?? '';
    assert(codeText.includes(longLine) && codeText.includes('const html = "<svg onload=\\"window.__xss=3\\">";'), 'código decodificado sin doble escape');

    // Fallo total de ambos caminos: estado accesible de error, sin unhandledrejection.
    execCommandResult = false;
    const plainCopyBtn = plainEl.querySelector('[data-action="copy-message"]') as HTMLButtonElement;
    plainCopyBtn.click();
    await waitUntil(() => plainCopyBtn.getAttribute('data-copy-state') === 'error', 'fallo total muestra estado error accesible');
    assert(/no se pudo copiar/i.test(plainCopyBtn.getAttribute('aria-label') ?? ''), 'texto semántico de error al copiar');

    // Reintentar discreto solo cuando se pasa onRetry.
    const retryBtn = richEl.querySelector('[data-action="retry"]') as HTMLButtonElement;
    assert(retryBtn !== null, 'botón Reintentar presente cuando se pasa onRetry');
    retryBtn.click();
    assert(retryCalls.length === 1 && retryCalls[0] === 'm-rich', 'onRetry recibe el mensaje exacto');
    reportPhase('actions_copy_retry_ok');

    // 6. Redimensionado (320 px, 680 px, 1200 px): scroll horizontal propio en código sin desbordar ni cortar el mensaje.
    const shell = document.getElementById('chat-shell')!;
    const pre = richEl.querySelector('.mv-code-pre') as HTMLPreElement;
    const codeBox = richEl.querySelector('.mv-code') as HTMLElement;
    for (const w of [320, 680, 1200]) {
      setWidthPx(w);
      await wait(30);
      const shellRect = shell.getBoundingClientRect();
      const msgRect = richEl.getBoundingClientRect();
      const codeBoxRect = codeBox.getBoundingClientRect();
      const preRect = pre.getBoundingClientRect();
      assert(Math.abs(shellRect.width - w) <= 2, 'contenedor ajustado a ' + w + 'px (real ' + shellRect.width + ')');
      assert(msgRect.right <= shellRect.right + 1.5, 'mensaje no desborda a ' + w + 'px (' + msgRect.right + ' > ' + shellRect.right + ')');
      assert(codeBoxRect.right <= shellRect.right + 1.5, 'caja de código no desborda a ' + w + 'px');
      assert(preRect.right <= shellRect.right + 1.5, 'pre no desborda a ' + w + 'px');
      assert(richEl.scrollWidth <= shell.clientWidth + 2, 'article scrollWidth contenido a ' + w + 'px (' + richEl.scrollWidth + ' > ' + shell.clientWidth + ')');
      assert(msgRect.height > 80, 'mensaje no se corta verticalmente a ' + w + 'px');
      if (w <= 680) {
        assert(pre.scrollWidth > pre.clientWidth, 'código largo tiene scroll horizontal propio a ' + w + 'px (' + pre.scrollWidth + ' <= ' + pre.clientWidth + ')');
      }
    }
    reportPhase('responsive_ok');

    await (window as any).__brainReport('PASS');
  } catch (err: any) {
    reportPhase('cases_failed', err?.message || String(err));
    await (window as any).__brainReport('FAIL: ' + (err?.stack || err?.message || String(err)));
  }
})();
`;

test('MessageView.tsx montado en Chromium real (UX-37): acciones discretas, razonamiento opcional, herramientas accesibles, streaming sin XSS y resize 320/680/1200 px',
  { skip: !hasChromium(), timeout: 90_000 }, async () => {
    const result = await runBrainMountHarness({
      entrySource: HARNESS_TSX,
      title: 'MessageView UX-37 Mount Harness',
      reportTimeoutMs: 20_000,
      rootHtml: '<div id="root" style="width:1280px;height:800px;position:relative"></div>',
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
