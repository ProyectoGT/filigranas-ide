// RF-16 through the native xterm view and a second real ConPTY output subscription.
function pixelCount(root, selector) {
  let total = 0;
  for (const canvas of root.querySelectorAll(selector)) {
    if (!canvas.width || !canvas.height) continue;
    const context = canvas.getContext('2d');
    if (!context) continue;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] < 80 && data[i + 2] > 200 && data[i + 3] > 200) total++;
    }
  }
  return total;
}

function paste(input, text) {
  const data = new DataTransfer();
  data.setData('text/plain', text + '\n');
  input.focus();
  input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}

export async function terminalGraphics({ project, session, command, readRaw, switchAwayAndBack, waitFor, check }) {
  const root = () => document.querySelector('.sheet-terminal.shown');
  const pane = () => root()?.querySelector('.tt-x[data-pid]');
  const terminal = () => window.__filTerm;
  const state = host => terminal().state(project, session, host.dataset.pid);
  const search = (host, text) => terminal().search(project, session, host.dataset.pid)?.findNext(text);
  const button = await waitFor(() => document.querySelector('.ws button[aria-label="Terminal"]'), 'acceso Terminal');
  button.click();
  const host = await waitFor(pane, 'panel de terminal RF-16');
  const textarea = await waitFor(() => host.querySelector('.xterm-helper-textarea'), 'entrada xterm RF-16');
  await waitFor(() => search(host, 'alfa>'), 'prompt de cmd en el panel RF-16');

  const before = state(host);
  check('xterm nativo carga Unicode 11 y el addon Sixel', before.unicode === '11' && before.sixel);
  paste(textarea, command);
  await waitFor(() => search(host, 'RF16-END'), 'fin de la sonda nativa');
  check('el texto Unicode viaja desde ConPTY y se encuentra en xterm', search(host, 'RF16-UNICODE 🌱 fin'));

  const raw = await readRaw(command);
  const frames = {
    kitty: raw.includes('\x1b_Gf=32,s=8,v=8,i=33,q=1,a=T;'),
    sixel: raw.includes('\x1bPq"1;1;8;8'),
    rgb: /\x1b\[[\d;]*38;2;1;183;211m/.test(raw),
    unicode: raw.includes('RF16-UNICODE 🌱 fin'),
  };
  const rendered = {
    kittyPixels: pixelCount(host, '.fil-kitty-layer'),
    sixelPixels: pixelCount(host, '.xterm-image-layer'),
    kitty: state(host).kitty,
  };
  check('la sonda completa llega por el canal nativo de ConPTY',
    frames.unicode && raw.includes('RF16-BEGIN') && raw.includes('RF16-END'));

  let contextLoss = 'sin WebGL activo';
  let gpu = null;
  let rgbDom = false;
  if (before.renderer === 'webgl') {
    for (const canvas of host.querySelectorAll('.xterm-screen canvas')) {
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) continue;
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      const extension = gl.getExtension('WEBGL_lose_context');
      if (!extension) continue;
      extension.loseContext();
      await waitFor(() => state(host).renderer === 'dom' && state(host).webglContextLost,
        'caída real de WebGL al DOM en WebView2');
      contextLoss = 'WebGL → DOM';
      break;
    }
    if (!gpu) contextLoss = 'no se localizó el contexto';
    else if (contextLoss !== 'WebGL → DOM') contextLoss = 'extensión de prueba no disponible';
  }

  if (state(host).renderer === 'dom') {
    rgbDom = [...host.querySelectorAll('.xterm-rows span')].some(node =>
      node.textContent.includes('RF16RGB') && getComputedStyle(node).color === 'rgb(1, 183, 211)');
  }
  const mounted = host.querySelector('.xterm');
  await switchAwayAndBack();
  if (!pane()) await waitFor(() => document.querySelector('.sheet.shown button[aria-label="Terminal"]'), 'pestaña Terminal').then(element => element.click());
  const restored = await waitFor(pane, 'terminal al volver al proyecto');
  check('volver al proyecto recupera el mismo terminal y su búfer',
    mounted === restored.querySelector('.xterm') && search(restored, 'RF16-END'));
  const restoredInput = restored.querySelector('.xterm-helper-textarea');
  paste(restoredInput, 'type README.md');
  await waitFor(() => search(restored, 'alfa conservado'), 'salida después de recuperar el terminal');
  check('la misma PTY sigue aceptando entrada después de recuperar la vista', true);

  paste(restoredInput, 'exit /b 0');
  await waitFor(() => search(restored, 'Proceso terminado'), 'fin de proceso indicado en xterm');
  root().querySelector('button[title="Nuevo terminal"]').click();
  const replacement = await waitFor(() => {
    const next = pane();
    return next && next.dataset.pid !== restored.dataset.pid && search(next, 'alfa>') && next;
  }, 'nueva PTY de alfa');
  paste(replacement.querySelector('.xterm-helper-textarea'), 'type README.md');
  await waitFor(() => search(replacement, 'alfa conservado'), 'salida de la nueva PTY');
  check('tras el cierre del shell se abre una PTY nueva que conserva el proyecto', true);
  return { renderer: before.renderer, gpu, contextLoss, frames, rendered, rgbDom };
}
