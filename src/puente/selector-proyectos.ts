import './selector-proyectos.css';
import { proyectosDePaleta, type PickerProject } from '../projectPicker';
import { trasPintar } from './ciclo';
import { recientesDe, resumenDe } from './inicio';

// Selector de proyectos de Contraluz VI (evolucion2.js §3): lista a la izquierda,
// vista previa con datos reales a la derecha. Capa propia en un <dialog> modal:
// los repintados de conversaciones no sustituyen su campo ni su foco.
const CI: Record<string, string> = { success: 'CI verde', failure: 'CI rojo', pending: 'CI en curso' };

export function montarSelectorProyectos() {
  const dialog = document.createElement('dialog');
  dialog.id = 'selector-proyectos';
  dialog.className = 'evo-proj';
  dialog.setAttribute('aria-labelledby', 'project-picker-title');
  dialog.innerHTML = `
    <header class="pj-head"><span class="pj-t" id="project-picker-title">Proyectos</span><span class="pj-lcd mono" role="status" aria-live="polite"></span><button class="ib pj-close" aria-label="Cerrar selector">${icon('x')}</button></header>
    <label class="pj-search">${icon('search')}<input id="project-picker-query" type="search" autocomplete="off" spellcheck="false" placeholder="Buscar proyecto, grupo o ruta…" aria-label="Buscar proyecto, grupo o ruta" aria-controls="project-picker-results"></label>
    <div class="pj-hint mono">↑↓ recorrer · ↩ abrir · ⌘↩ Flow · esc cerrar</div>
    <div class="pj-body"><div class="pj-list" id="project-picker-results" role="listbox" aria-label="Proyectos"></div><div class="pj-prev" aria-live="polite"></div></div>
    <footer class="pj-foot"><button class="btn sm ghost" data-pp-action="groups">${icon('list')} Organizar grupos…</button><button class="btn sm ghost" data-pp-action="folder">${icon('plus')} Abrir carpeta…</button><span class="grow"></span><button class="btn sm ghost pj-home" data-pp-action="home">${icon('home')} Inicio <span class="kbd">${document.documentElement.dataset.platform === 'mac' || !document.documentElement.dataset.platform ? '⌘' : 'Ctrl+'}1</span></button></footer>`;
  document.body.append(dialog);
  const query = dialog.querySelector<HTMLInputElement>('input')!;
  const results = dialog.querySelector<HTMLElement>('.pj-list')!;
  const preview = dialog.querySelector<HTMLElement>('.pj-prev')!;
  const count = dialog.querySelector<HTMLElement>('.pj-lcd')!;
  let matches: PickerProject[] = [];
  let candidate: string | null = null;
  let signature = '';
  let composing = false;

  const projects = (): PickerProject[] => PROJECTS.concat(S.extraProjects ?? []).map(p => ({
    id: p.id, name: p.name, path: p.path ?? p.ruta ?? '', group: p.group,
  }));
  const full = (id: string) => PROJECTS.concat(S.extraProjects ?? []).find((p: any) => p.id === id);
  const live = (id: string) => {
    const ses = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === id && !S.archived?.[s.id]);
    return {
      n: ses.length,
      run: ses.filter((s) => window.sessState(s) === 'run').length,
      wait: ses.filter((s) => window.sessState(s) === 'perm').length,
    };
  };
  const trigger = () => document.querySelector<HTMLElement>('[data-act="projmenu"]');
  function position() {
    const b = trigger(); const w = Math.min(720, innerWidth - 24);
    const r = b?.getBoundingClientRect() ?? { left: 80, bottom: 52 } as DOMRect;
    dialog.style.width = `${w}px`;
    dialog.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, r.left - 8))}px`;
    dialog.style.top = `${r.bottom + 8}px`;
  }
  const syncTrigger = () => {
    const button = trigger();
    button?.setAttribute('aria-haspopup', 'dialog');
    button?.setAttribute('data-fid', 'project-picker-trigger');
    button?.setAttribute('aria-controls', dialog.id);
    button?.setAttribute('aria-expanded', String(dialog.open));
  };
  function close() {
    dialog.close();
    syncTrigger();
    trigger()?.focus({ preventScroll: true });
  }
  function paintPreview() {
    const p = matches.find(x => x.id === candidate);
    if (!p) { preview.innerHTML = ''; return; }
    const f = full(p.id) ?? {}; const r = resumenDe(f.ruta ?? p.path); const st = live(p.id);
    const rec = recientesDe(f.ruta ?? p.path).slice(0, 3);
    const ci = r?.ci ? `${CI[r.ci.checksState] ?? 'CI sin dato'} · #${r.ci.number}` : '';
    preview.innerHTML = `<div class="pv-in pv-swap">
      <div class="pv-path mono">${esc(p.path)}</div>
      <h3>${esc(p.name)}</h3>
      <div class="pv-meters">
        <span class="pv-m ${st.wait ? 'warn' : ''}"><b class="num">${st.wait}</b>te ${st.wait === 1 ? 'espera' : 'esperan'}</span>
        <span class="pv-m"><b class="num">${st.run}</b>en marcha</span>
        <span class="pv-m"><b class="num">${st.n}</b>sesiones</span>
      </div>
      <dl class="evo-kv"><dt>Rama</dt><dd class="mono">${esc(r?.branch ?? f.branch ?? 'sin git')}</dd>${ci ? `<dt>CI</dt><dd>${esc(ci)}</dd>` : ''}${f.pm ? `<dt>Project Manager</dt><dd>${esc(f.pm)}</dd>` : ''}</dl>
      ${rec.length ? `<div class="pv-rec"><span class="pv-h">Recientes</span>${rec.map(x => `<span>${esc(x.isPm ? 'Project Manager' : x.name)}</span>`).join('')}</div>` : ''}
      <div class="pv-acts"><button class="btn sm primary" data-pjgo="workbench">Abrir en Workspace <span class="kbd">↩</span></button><button class="btn sm" data-pjgo="flow">Flow</button></div>
    </div>`;
  }
  function showCandidate(id: string | null, scroll = false) {
    candidate = id;
    results.querySelectorAll<HTMLElement>('.pj-row').forEach(row => {
      const on = row.dataset.ppId === id;
      row.classList.toggle('on', on); row.setAttribute('aria-selected', String(on));
      if (on && scroll) row.scrollIntoView({ block: 'nearest' });
    });
    paintPreview();
  }
  function paint() {
    const all = projects();
    signature = JSON.stringify([all, S.project]);
    const groups = proyectosDePaleta(all, query.value);
    matches = [...groups.values()].flat();
    let index = 0;
    results.innerHTML = [...groups].map(([group, list]) => `<div class="pj-g">${esc(group)}</div>${list.map(p => {
      const current = p.id === S.project; const f = full(p.id) ?? {}; const st = live(p.id);
      const bad = resumenDe(f.ruta ?? p.path)?.ci?.checksState === 'failure';
      const i = index++;
      return `<button class="pj-row ${current ? 'cur' : ''}" data-pp-id="${esc(p.id)}" data-pp-index="${i}" role="option" aria-selected="false" ${current ? 'aria-current="true"' : ''} title="${esc(p.path)}" style="--i:${i}">
        <span class="pj-lamp ${st.run ? 'run' : st.wait ? 'wait' : bad ? 'bad' : ''}" aria-hidden="true"></span>
        <span class="pj-n"><b>${esc(p.name)}</b><small>${esc(f.state || '')}</small></span>
        <span class="pj-m mono">${esc(f.branch || 'sin git')}</span>
        ${current ? `<span class="pj-cur" aria-label="Proyecto actual">${icon('check')}</span>` : '<span></span>'}</button>`;
    }).join('')}`).join('') || `<p class="pj-empty">${all.length ? `Ningún proyecto coincide con «${esc(query.value)}».` : 'No hay proyectos. Usa «Abrir carpeta…» para elegir tu carpeta de proyectos.'}</p>`;
    count.textContent = `${matches.length} DE ${new Set(all.map(p => p.id)).size}`;
    const id = matches.some(p => p.id === candidate) ? candidate : matches.find(p => p.id === S.project)?.id ?? matches[0]?.id ?? null;
    showCandidate(id);
  }
  function choose(id: string, dest?: string) {
    // El catálogo puede haber cambiado mientras el selector estaba abierto.
    if (!projects().some(p => p.id === id)) { paint(); return; }
    close();
    if (dest === 'flow') { S.project = id; S.session = S.lastSession?.[id] || S.session; window.go('flow'); return; }
    window.openProject(id, S.dest === 'brain' ? 'brain' : 'workbench');
  }
  function more(id: string) {
    close();
    // Reutiliza el menú contextual real; sale de la capa modal para hacerlo accesible.
    window.projectMenu(id, trigger());
  }
  function action(name: string) {
    close();
    if (name === 'home') go('inicio');
    else if (name === 'groups') ACT.organizeprojects(trigger()!);
    else if (name === 'folder') ACT.openfolder(trigger()!);
  }

  query.addEventListener('input', () => { candidate = null; paint(); });
  query.addEventListener('compositionstart', () => { composing = true; });
  query.addEventListener('compositionend', () => { composing = false; });
  dialog.addEventListener('click', event => {
    event.stopPropagation();
    const target = event.target as Element;
    const pick = target.closest<HTMLElement>('[data-pp-index]');
    const go6 = target.closest<HTMLElement>('[data-pjgo]');
    const footer = target.closest<HTMLElement>('[data-pp-action]');
    if (pick) choose(matches[Number(pick.dataset.ppIndex)].id);
    else if (go6 && candidate) choose(candidate, go6.dataset.pjgo);
    else if (footer) action(footer.dataset.ppAction!);
    else if (target.closest('.pj-close')) close();
  });
  // Clic fuera: el diálogo no tiene fondo, así que se mira la posición.
  document.addEventListener('pointerdown', event => {
    if (!dialog.open) return;
    const t = event.target as Element;
    if (t !== dialog && dialog.contains(t)) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
  }, true);
  results.addEventListener('focusin', event => {
    const id = (event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    if (id && id !== candidate) showCandidate(id);
  });
  results.addEventListener('pointermove', event => {
    const id = (event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    if (id && id !== candidate) showCandidate(id);
  });
  results.addEventListener('contextmenu', event => {
    const id = (event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    if (id) { event.preventDefault(); event.stopPropagation(); more(id); }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  // Aísla los atajos globales de conversación y paleta mientras este diálogo está abierto.
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing || composing) return;
    if (event.key === 'Tab') {
      const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input')];
      const first = buttons[0], last = buttons[buttons.length - 1];
      if ((!event.shiftKey && event.target === last) || (event.shiftKey && event.target === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key === '1') { event.preventDefault(); action('home'); return; }
    const target = event.target as Element;
    const navigating = target === query || !!target.closest('.pj-row');
    if (navigating && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      // Home/End en el buscador siguen editando texto.
      if (target === query && (event.key === 'Home' || event.key === 'End')) return;
      event.preventDefault();
      if (!matches.length) return;
      let index = matches.findIndex(p => p.id === candidate);
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = matches.length - 1;
      else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      if (target === query) showCandidate(matches[index].id, true);
      else results.querySelector<HTMLElement>(`[data-pp-index="${index}"]`)?.focus({ preventScroll: false });
    } else if ((target === query || target.closest('.pj-row')) && event.key === 'Enter') {
      event.preventDefault();
      if (candidate) choose(candidate, event.metaKey || event.ctrlKey ? 'flow' : undefined);
    }
  });
  ACT.projmenu = () => {
    if (dialog.open) { close(); return; }
    window.closeLayers(false);
    render();
    candidate = S.project;
    query.value = '';
    paint();
    position();
    dialog.showModal();
    syncTrigger();
    query.focus();
  };
  trasPintar(() => {
    syncTrigger();
    if (dialog.open) position();
    if (!dialog.open || signature === JSON.stringify([projects(), S.project])) return;
    const focused = document.activeElement as HTMLElement;
    const id = focused.closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    paint();
    if (id) results.querySelector<HTMLElement>(`[data-pp-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });
  window.addEventListener('resize', () => { if (dialog.open) position(); });
  syncTrigger();
}
