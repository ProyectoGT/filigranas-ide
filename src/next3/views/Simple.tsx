// Terminal: hueco donde se monta el PTY real.
import { createSignal } from 'solid-js';
import type { App } from '../store';

export function Terminal(p: { app: App }) {
  // Los parches montan aquí el xterm/PTY real. Hasta entonces no se simulan comandos.
  if (p.app.real) return <div class="tool term"><p role="status">Esperando conexión del terminal de {p.app.project()?.name ?? 'este proyecto'}…</p></div>;
  const [lines, setLines] = createSignal(['$ pnpm test --filter permisos', '✓ 42 pruebas · 3.1 s', '$ git status -sb', '## sesion/permisos...origin/sesion/permisos [ahead 3]']);
  let inp!: HTMLInputElement;
  return <div class="tool term"><pre>{lines().join('\n')}</pre>
    <form onSubmit={e => { e.preventDefault(); if (inp.value) setLines(l => [...l, '$ ' + inp.value, '(demo) sin backend']); inp.value = ''; }}><span>{p.app.project()?.path} $</span><input ref={inp} id="term-in" autocomplete="off" /></form></div>;
}
