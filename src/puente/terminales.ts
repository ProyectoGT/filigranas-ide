// Bandeja de terminales con PTY reales. Las pestañas, divisiones, cabeceras y
// confirmaciones son las del Artifact; dentro de cada panel, en lugar de las
// líneas de ejemplo, vive un xterm conectado al shell del núcleo. El xterm se
// conserva entre pintados: tras cada `render()` se vuelve a colocar en su panel.
import '@xterm/xterm/css/xterm.css';
import { Channel } from '@tauri-apps/api/core';
import { pty, type PtyEvent } from '../ipc';
import { alPintar, trasPintar } from './ciclo';
import { M, base, rutaCorta, rutaDe } from './modelo';

type Vivo = { el: HTMLDivElement; term: any; fit: any; pty: number | null; foco: boolean; abierto: boolean };
const vivos = new Map<string, Vivo>();
let n = 0;

/**
 * Fondo efectivo del panel como color opaco: se componen en un lienzo de 1 px
 * las capas translúcidas del Artifact (color-mix) sobre la primera opaca.
 * xterm no entiende `color(srgb …)` ni fondos con alfa.
 */
function fondo(el: HTMLElement | null): string {
  const capas: string[] = [];
  for (let x = el; x; x = x.parentElement) {
    const c = getComputedStyle(x).backgroundColor;
    if (!c || c === 'transparent' || /^rgba\(\s*0,\s*0,\s*0,\s*0\s*\)$/.test(c)) continue;
    capas.push(c);
    if (!/\/\s*0?\.\d+\)|rgba\(.*,\s*0?\.\d+\)/.test(c)) break;
  }
  const lienzo = document.createElement('canvas'); lienzo.width = lienzo.height = 1;
  const g = lienzo.getContext('2d'); if (!g) return '#F6F3EE';
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1, 1);
  for (const c of capas.reverse()) { g.fillStyle = c; g.fillRect(0, 0, 1, 1); }
  const [r, v, b] = g.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${v}, ${b})`;
}

/** Colores del panel del Artifact para el xterm (cambian con el tema). */
function colores(el: HTMLElement | null) {
  const muestra = el ?? document.body;
  const cs = getComputedStyle(muestra);
  return { background: fondo(muestra), foreground: cs.color, cursor: cs.color, cursorAccent: fondo(muestra), selectionBackground: 'rgba(128,128,128,.32)' };
}

async function crearXterm(tid: string, sesion: number | null, ruta: string) {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
  const el = document.createElement('div');
  el.className = 'cl-xterm';
  el.style.cssText = 'position:absolute;inset:0;padding:4px 8px';
  const muestra = document.querySelector('.tp-out') as HTMLElement | null;
  const fuente = muestra ? getComputedStyle(muestra) : null;
  const term = new Terminal({
    fontFamily: fuente?.fontFamily || 'ui-monospace, monospace', fontSize: parseFloat(fuente?.fontSize || '12') || 12,
    lineHeight: 1.35, cursorBlink: true, scrollback: 5000,
    overviewRuler: { width: 14 },
    theme: colores(muestra),
  });
  const fit = new FitAddon(); term.loadAddon(fit);
  term.open(el);
  const v: Vivo = { el, term, fit, pty: null, foco: window.trayOf(S.project).focus === tid, abierto: true };
  vivos.set(tid, v);
  render();
  const canal = new Channel<PtyEvent>();
  canal.onmessage = (e) => {
    if (e.kind === 'data') term.write(e.data);
    else { const T = S.terms[tid]; if (T) { T.status = 'exited'; T.exit = 0; } v.abierto = false; render(); }
  };
  try {
    const id = await pty.open(ruta, sesion, term.cols || 80, term.rows || 12, canal);
    v.pty = id;
    term.onData((d: string) => { void pty.write(id, d); });
    term.onResize(({ cols, rows }: { cols: number; rows: number }) => { void pty.resize(id, cols, rows); });
    // «En ejecución» mientras haya una orden en primer plano (macOS y Linux).
    const mirar = setInterval(() => {
      if (!v.abierto) { clearInterval(mirar); return; }
      pty.busy(id).then((b) => {
        const T = S.terms[tid]; if (b == null || !T || T.status === 'exited' || T.status === 'fail') return;
        const st = b ? 'run' : 'idle'; if (T.status !== st) { T.status = st; render(); }
      }, () => {});
    }, 1500);
    (v as any).timer = mirar;
    const [pid, scopes] = await Promise.all([
      pty.pid(id).catch(() => null),
      pty.scopes().catch(() => []),
    ]);
    const T = S.terms[tid];
    if (T) {
      T.pid = pid ?? '—';
      const sc = scopes.find((s) => s.id === id);
      if (sc) {
        T.runtime = sc.runtime;
        T.hostId = sc.hostId;
        T.projectId = sc.projectId;
      }
      render();
    }
  } catch (err) {
    term.write(`\x1b[2mNo se pudo abrir el terminal: ${String(err)}\x1b[0m\r\n`);
    const T = S.terms[tid]; if (T) { T.status = 'fail'; T.exit = 1; }
    v.abierto = false; render();
  }
}

/** Directorios donde abrir un terminal: la raíz del proyecto y los worktrees de sus sesiones. */
function directorios(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return [];
  const p = PROJECTS.find((x) => x.id === pid);
  const lista = [{ cwd: rutaCorta(ruta), ref: p?.branch || '—', l: `Raíz del proyecto · ${p?.branch || '—'}`, d: 'Carpeta del proyecto', sesion: null as number | null, ruta }];
  for (const s of M.catalogo.filter((x) => x.project === ruta && x.worktree)) {
    lista.push({ cwd: rutaCorta(s.worktree!), ref: s.branch || '—', l: `${base(s.worktree)} · ${s.branch || '—'}`, d: `Worktree de ${s.title || s.name}`, sesion: s.id, ruta });
  }
  return lista;
}

function nuevoTerminal(b: any, nombre?: string) {
  const id = 't' + (++n);
  const usados = Object.values(S.terms as Record<string, any>).filter((t) => t.proj === S.project && t.status !== 'closed').map((t) => t.name);
  const shell = 'shell';
  let nom = nombre || shell; let k = 2; while (usados.includes(nom)) nom = (nombre || shell) + ' ' + (k++);
  S.terms[id] = { id, name: nom, proj: S.project, cwd: b.cwd, ref: b.ref, shell, proc: null, pid: '…', status: 'idle', lines: [], sesion: b.sesion ?? null, ruta: b.ruta ?? rutaDe(S.project) };
  void crearXterm(id, b.sesion ?? null, b.ruta ?? rutaDe(S.project)!);
  return id;
}

export function montarTerminales() {
  for (const k of Object.keys(S.terms)) delete S.terms[k];
  for (const k of Object.keys(S.trays)) delete S.trays[k];

  window.newTerm = nuevoTerminal;

  ACT.tnew = (el) => {
    window.openMenu(el, [{ hd: 'Nueva terminal en ' + (PROJECTS.find((p) => p.id === S.project)?.name ?? '') }, ...directorios(S.project).map((c) => ({
      l: c.l, d: c.d, i: 'folder', fn: () => {
        const tr = window.trayOf(S.project); const id = nuevoTerminal(c); const g = { id: 'g' + (++n), panes: [id], dir: 'row', split: 50 };
        tr.tabs.push(g); tr.active = g.id; tr.focus = id; tr.hidden = false; render();
      },
    }))], { label: 'Directorio de trabajo', w: 330 });
  };

  // Cerrar mata el shell. El Artifact pide confirmación si hay un proceso; con
  // un PTY real no se sabe si el shell está ocupado, así que se confirma siempre
  // que el terminal siga abierto.
  const cerrar: (tid: string) => void = window.closeTerm;
  window.closeTerm = function closeTerm(tid: string) {
    const v = vivos.get(tid);
    if (v) {
      v.abierto = false;
      if ((v as any).timer) { clearInterval((v as any).timer); (v as any).timer = null; }
      if (v.pty != null) void pty.close(v.pty);
      v.term.dispose();
      v.el.remove();
      vivos.delete(tid);
    }
    cerrar(tid);
  };
  window.askClose = function askClose(tids: string[]) {
    const tr = window.trayOf(S.project);
    const abiertos = tids.filter((id) => vivos.get(id)?.abierto);
    if (!abiertos.length) { const nombres = tids.map((id) => S.terms[id].name); tids.forEach(window.closeTerm); toast(`${nombres.join(' y ')} ${nombres.length > 1 ? 'cerradas' : 'cerrada'} · las demás no cambian`); render(); return; }
    const T = S.terms[abiertos[0]];
    tr.confirm = { tids, text: `«${esc(T.name)}» sigue abierta (PID ${esc(T.pid)}). Cerrar la terminal termina su shell y lo que esté ejecutando; ocultarla no.`, yes: 'Cerrar terminal' };
    S._focus = '[data-fid="tconfno"]'; render();
  };
  ACT.tconfyes = () => {
    const tr = window.trayOf(S.project); const c = tr.confirm; tr.confirm = null;
    c.tids.forEach((id: string) => window.closeTerm(id));
    toast('Terminal cerrada · las demás siguen'); render();
  };
  ACT.tstop = (el, e) => { e?.stopPropagation(); const v = vivos.get(el.dataset.tid!); if (v?.pty != null) void pty.write(v.pty, '\x03'); };

  // Enfocar un panel enfoca su xterm.
  const enfocar = ACT.tfocus;
  ACT.tfocus = (el, e) => { enfocar(el, e); requestAnimationFrame(() => vivos.get(el.dataset.tid!)?.term.focus()); };

  // El xterm sobrevive a los pintados: se recuerda el foco y se recoloca.
  alPintar(() => {
    for (const v of vivos.values()) v.foco = v.el.contains(document.activeElement);
  });
  trasPintar(() => {
    for (const [tid, v] of vivos) {
      const caja = document.getElementById('tout-' + tid);
      if (!caja) { if (v.el.isConnected) v.el.remove(); continue; }
      if (v.el.parentElement !== caja) {
        caja.replaceChildren(v.el);
        caja.style.position = 'relative';
        v.term.options.theme = colores(caja);
      }
      try { v.fit.fit(); } catch { /* panel sin tamaño aún */ }
      if (v.foco) v.term.focus();
    }
  });
}
