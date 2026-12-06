// Contraluz VI · capas evolucion*.js del Artifact portadas al puente.
// Navegación de cinco destinos (Inicio · Workspace · Flow · Entrega · Brain),
// Pulso abierto desde la lámpara de la consola e intervenciones derivadas del
// estado real (permisos, pausas, revisiones, CI, decisiones y gate).
// El motor simulado del Artifact (E3.W) no se porta.
import { trasPintar } from './ciclo';
import { atencion } from './inicio';
import { C6, projectState, runningSessions, waitingSessions } from './estado6';
import { rutaDe } from './modelo';

// ── Iconos (evolucion.js §2; «entrega» ya lo añade estado6) ───────────────
Object.assign(ICONS, {
  pulso: '<path d="M1.8 8h2.6l1.4-3.6 2.4 7.2L9.6 8h4.6"/>',
  image: '<rect x="2.5" y="3" width="11" height="10" rx="1.2"/><circle cx="6" cy="6.4" r="1.1"/><path d="m3 12 3.4-3.2 2.2 2 1.6-1.4 3.3 2.9"/>',
  grip: '<circle cx="6" cy="4.5" r=".9" fill="currentColor" stroke="none"/><circle cx="10" cy="4.5" r=".9" fill="currentColor" stroke="none"/><circle cx="6" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="10" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="6" cy="11.5" r=".9" fill="currentColor" stroke="none"/><circle cx="10" cy="11.5" r=".9" fill="currentColor" stroke="none"/>',
  handoff: '<path d="M2.5 5.5h9l-2.4-2.4M13.5 10.5h-9l2.4 2.4"/>',
});

// ── Intervenciones (evolucion3.js §8) ───────────────────────────────────
export type Intervencion = {
  k: 'autoriza' | 'decide' | 'acepta' | 'atiende' | 'bloqueado';
  t: string;
  why: string;
  un: string[];
  proj?: string;
  group?: string;
  /** Botón principal: acción y atributos data-* que necesita. */
  act?: string;
  al?: string;
  data?: Record<string, string>;
  /** Sesión que abre «Ver». */
  go?: string;
  score: number;
};

export const KIND: Record<Intervencion['k'], [string, string]> = {
  autoriza: ['Autoriza', 'lock'],
  decide: ['Decide', 'diamond'],
  acepta: ['Acepta', 'check'],
  atiende: ['Atiende', 'warn'],
  bloqueado: ['Bloqueado', 'pause'],
};

export function interventions(): Intervencion[] {
  const L: Omit<Intervencion, 'score'>[] = [];
  let items: any[] = [];
  try { items = atencion(); } catch { items = []; }
  for (const x of items) {
    if (x.icon === 'lock') {
      const p = x.perm;
      L.push({
        k: 'autoriza', proj: x.proj, t: x.t, why: x.s || 'Sin esto el agente no puede seguir', un: [],
        ...(p?.requestId ? { act: 'c6permallow', al: 'Permitir una vez', data: { perm: p.id, session: x.id, request: p.requestId } } : {}),
        go: x.id,
      });
    } else if (x.icon === 'pause') {
      L.push(x.reanudable
        ? { k: 'atiende', proj: x.proj, t: x.t, why: x.s || 'En pausa', un: [], act: 'inicioresume', al: 'Reanudar', data: { id: x.id }, go: x.id }
        : { k: 'bloqueado', proj: x.proj, t: x.t, why: x.s || 'En pausa', un: [], go: x.id });
    } else if (x.icon === 'review') {
      L.push({ k: 'acepta', proj: x.proj, t: x.t, why: x.s || '', un: [x.id], act: 'iniciotask', al: 'Revisar', data: { id: x.id, project: x.project ?? '' } });
    } else if (x.icon === 'warn') {
      L.push({ k: 'atiende', proj: x.proj, t: x.t, why: 'Nadie trabaja en ello todavía', un: [], act: 'openproj', al: 'Abrir', data: { id: x.id } });
    }
  }
  // Ingeniería del proyecto actual: decisiones propuestas y gate.
  const pid = S.project;
  const path = pid ? rutaDe(pid) : null;
  const pst = projectState(path);
  const pname = PROJECTS.find((p: any) => p.id === pid)?.name;
  const dec = pst?.snap?.counters?.proposedDecisions ?? 0;
  if (dec > 0) {
    L.push({ k: 'decide', proj: pname, t: `${dec} ${dec === 1 ? 'decisión propuesta espera' : 'decisiones propuestas esperan'} tu criterio`, why: 'El PM no las aplica hasta que decidas', un: [], act: 'abrirIngenieria', al: 'Decidir', group: 'Ingeniería' });
  }
  const gate = pst?.gate;
  if (gate) {
    const total = gate.counters.totalCriteria;
    if (gate.deliverable) {
      L.push({ k: 'acepta', proj: pname, t: `El objetivo cumple sus ${total} condiciones`, why: 'Revisar y aceptar · no publica', un: [], act: 'abrirIngenieria', al: 'Revisar y aceptar', group: 'Ingeniería' });
    } else if (gate.gateStatus === 'blocked') {
      L.push({ k: 'bloqueado', proj: pname, t: `Gate bloqueado · ${gate.counters.passed}/${total}`, why: gate.blockingReasons[0] || 'Faltan condiciones', un: [] });
    }
  }
  return L.map((v) => ({ ...v, score: v.un.length }));
}

export const urgentInterventions = () => interventions().filter((v) => v.k !== 'bloqueado');

const dataAttrs = (d?: Record<string, string>) =>
  d ? Object.entries(d).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('') : '';

export function ivRow(v: Intervencion): string {
  const [kl, ki] = KIND[v.k];
  return `<div class="iv k-${v.k}"><span class="iv-g" aria-hidden="true">${icon(ki)}</span><div class="grow"><span class="iv-k">${kl}${v.proj ? ` · ${esc(v.proj)}` : ''}</span><b>${esc(v.t)}</b><small>${esc(v.why)}</small>${v.un.length ? `<small class="iv-un">Desbloquea ${v.un.map(esc).join(' · ')}</small>` : ''}</div>
    <div class="iv-a">${v.act ? `<button class="btn sm ${v.k !== 'atiende' ? 'primary' : ''}" data-act="${v.act}"${dataAttrs(v.data)}>${esc(v.al || '')}</button>` : ''}${v.go ? `<button class="btn sm ghost" data-act="session" data-id="${esc(v.go)}">Ver</button>` : ''}</div></div>`;
}

export const liveN = () => runningSessions().length;

export function othersHtml(): string {
  return runningSessions().map((s: any) => `<li class="js-run"><span class="led run" aria-hidden="true"></span><span class="grow"><button class="lnk" data-act="session" data-id="${esc(s.id)}"><b>${esc(s.title)}</b></button><small>${esc(PROVIDERS[s.provider]?.name ?? '')} · ${esc(PROJECTS.find((p: any) => p.id === s.project)?.name || '')}${S.streams?.[s.id] ? ' · conversación' : ''}</small></span></li>`).join('');
}

// ── Pulso (evolucion.js §5 y evolucion3.js §8, §17) ─────────────────────
export const PULSO = { open: false };

export function pulsoHtml(): string {
  const all = interventions();
  const act = all.filter((v) => v.k !== 'bloqueado');
  const blk = all.filter((v) => v.k === 'bloqueado');
  const run = liveN();
  const halted = C6.autoPaused === true;
  const groups: Record<string, Intervencion[]> = {};
  act.forEach((v) => { const g = v.group || `${v.proj ?? ''}·${v.t}`; (groups[g] = groups[g] || []).push(v); });
  const sum = (l: Intervencion[]) => l.reduce((n, v) => n + v.score, 0);
  const sorted = Object.entries(groups).sort((a, b) => sum(b[1]) - sum(a[1]));
  return `<div class="amp-plate"><span>Pulso · intervención</span><span class="mono">⌘.</span></div>
    <div class="pz-lcd"><span class="mono">${act.length ? `${act.length} TE ${act.length === 1 ? 'NECESITA' : 'NECESITAN'} · DESBLOQUEAN ${sum(act)}` : 'NADA TE ESPERA'}</span><span class="mono dim">${halted ? 'DETENIDO · ' : ''}${run} EN MARCHA</span></div>
    ${sorted.map(([g, list]) => list.length > 1 ? `<section class="pz-grp"><h6>${esc(g)} · ${list.length}</h6>${list.map(ivRow).join('')}</section>` : `<section class="pz-one">${ivRow(list[0])}</section>`).join('') || '<p class="pp-empty">Nada necesita tu intervención. Todo puede continuar.</p>'}
    <details class="pz-blk" ${run ? 'open' : ''}><summary>En marcha sin supervisión · ${run}</summary><ul class="e3-jobs">${othersHtml()}</ul></details>
    ${blk.length ? `<details class="pz-blk"><summary>Esperando · ${blk.length}</summary>${blk.map(ivRow).join('')}</details>` : ''}
    <footer><span class="sp-note">Solo te avisa lo que necesita una persona. El progreso no es una notificación.</span></footer>`;
}

function paintPulso(): void {
  document.getElementById('evo-pulso')?.remove();
  if (!PULSO.open) return;
  document.body.insertAdjacentHTML('beforeend', `<div id="evo-pulso" class="evo-pop amp-head pz" role="dialog" aria-label="Pulso">${pulsoHtml()}</div>`);
  const pz = document.getElementById('evo-pulso')!;
  const a = document.querySelector('#e3-console .cn-attn');
  const w = Math.min(420, innerWidth - 24);
  pz.style.width = `${w}px`;
  if (a) {
    const rr = a.getBoundingClientRect();
    pz.style.top = 'auto';
    pz.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, rr.right - w))}px`;
    pz.style.bottom = `${innerHeight - rr.top + 10}px`;
    pz.style.right = 'auto';
  }
}

export function togglePulso(force?: boolean): void {
  PULSO.open = force ?? !PULSO.open;
  if (PULSO.open) { C6.drawer = null; S.attnOpen = false; }
  render();
  if (PULSO.open) requestAnimationFrame(() => document.querySelector<HTMLElement>('#evo-pulso button, #evo-pulso .lnk')?.focus({ preventScroll: true }));
}

// ── Lectura larga: mapa del hilo (evolucion3.js §12) ────────────────────
function drawMap(): void {
  const th = document.querySelector<HTMLElement>('#thread'); const sf = document.querySelector<HTMLElement>('#surface');
  document.querySelector('.e3-map')?.remove();
  if (!th || !sf) return;
  const H = th.scrollHeight; if (H < th.clientHeight * 1.6) return;
  const marks = [...th.querySelectorAll<HTMLElement>('.turn, .newmark, .wobj, .perm')].map((n) => {
    const k = n.classList.contains('u-turn') ? 'u' : n.classList.contains('newmark') ? 'new' : n.classList.contains('o-decision') || n.classList.contains('perm') ? 'dec' : n.classList.contains('wobj') ? 'obj' : 'a';
    return `<button class="mk k-${k}" style="top:${((n.offsetTop / H) * 100).toFixed(2)}%" data-y="${n.offsetTop}" tabindex="-1" aria-hidden="true"></button>`;
  }).join('');
  sf.insertAdjacentHTML('beforeend', `<div class="e3-map" aria-hidden="true"><span class="vp"></span>${marks}</div>`);
  const vp = sf.querySelector<HTMLElement>('.e3-map .vp')!;
  const upd = () => { vp.style.top = `${(th.scrollTop / H) * 100}%`; vp.style.height = `${(th.clientHeight / H) * 100}%`; };
  upd(); th.addEventListener('scroll', upd, { passive: true });
}

// ── Montaje ─────────────────────────────────────────────────────────────
export function montarEvolucion6(): void {
  // Navegación: Inicio · Workspace · Flow · Entrega · Brain.
  DESTS.splice(0, DESTS.length,
    ['inicio', 'home', 'Inicio', '⌘1'], ['workbench', 'bench', 'Workspace', '⌘2'],
    ['flow', 'activity', 'Flow', '⌘3'], ['entrega', 'entrega', 'Entrega', '⌘4'], ['brain', 'brain', 'Brain', '⌘5']);
  DEST_ORDER.splice(0, DEST_ORDER.length, 'inicio', 'workbench', 'flow', 'entrega', 'brain', 'ajustes', 'actividad');
  const vis = () => (S.dest === 'actividad' ? (S.act.view === 'cambios' ? 'entrega' : 'flow') : S.dest);
  const swap = () => requestAnimationFrame(() => {
    const m = document.querySelector('.win .main, .win .content, #app .win');
    m?.classList.remove('evo-swap'); void (m as HTMLElement | null)?.offsetWidth; m?.classList.add('evo-swap');
  });
  const ORDER = ['inicio', 'workbench', 'flow', 'entrega', 'brain', 'ajustes'];
  let dir = 0;
  const prevGo = window.go;
  window.go = function go6(dest: string, opts?: Record<string, unknown>) {
    PULSO.open = false;
    const a = ORDER.indexOf(vis()), b = ORDER.indexOf(dest === 'actividad' ? vis() : dest);
    if (a > -1 && b > -1 && a !== b) dir = Math.sign(b - a);
    if (dest === 'flow' || dest === 'entrega') {
      const v = dest === 'flow' ? 'trabajo' : 'cambios';
      const was = vis(); S.act.view = v;
      if (S.dest === 'actividad') {
        if (was !== dest) { S._railJump = false; window.closeLayers?.(false); if (v === 'cambios') window.startCI?.(); swap(); render(); }
      } else prevGo('actividad', opts);
      try { history.replaceState(null, '', `#${dest}`); } catch { /* sin historial */ }
      return;
    }
    const from = S.dest; prevGo(dest, opts);
    if (from !== S.dest) swap();
  };
  ACT.actview = (el) => { window.go(el.dataset.v === 'cambios' ? 'entrega' : 'flow'); };
  window.renderRail = function renderRail6() {
    const cur = vis();
    return `<nav class="rail" aria-label="Destinos">
    <span class="rail-plate" id="railind" aria-hidden="true"></span>
    ${DESTS.map(([id, ic, n, k]) => { const on = cur === id; const rail = on && (id === 'flow' || id === 'entrega') ? 'actividad' : id;
      return `<button class="ib ${on ? 'on' : ''}" data-act="go" data-dest="${id}" data-rail="${rail}" aria-label="${n}" aria-current="${on ? 'page' : 'false'}" title="${n} · ${k}">${icon(ic, 'r')}</button>`; }).join('')}
    <div class="spacer"></div>
    <button class="ib ${S.dest === 'ajustes' ? 'on' : ''}" data-act="go" data-dest="ajustes" data-rail="ajustes" aria-label="Ajustes" title="Ajustes · ⌘,">${icon('gear', 'r')}</button>
  </nav>`;
  };
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '5' && !e.shiftKey) { e.preventDefault(); window.go('brain'); }
  });

  // Barra de título: Flow y Entrega con nombre propio; la campana vive en la consola.
  const prevTb = window.renderTitlebar;
  window.renderTitlebar = function renderTitlebarEvo(L: any) {
    let h: string = prevTb(L);
    h = h.replace('Actividad · Trabajo', 'Flow').replace('Actividad · Cambios', 'Entrega');
    h = h.replace(/<button class="ib [^"]*" data-act="attn"[\s\S]*?<\/button>/, '');
    h = h.replace(/<button class="ib ([^"]*)" data-act="toolsmenu" aria-haspopup="menu"/, (_m, c) => `<button class="ib ${c} tb-bench" data-act="toolsmenu" aria-pressed="${!!S.lens?.open}" aria-controls="lens"`);
    const lamp = runningSessions(S.project).length ? 'run' : waitingSessions(S.project).length ? 'wait' : '';
    h = h.replace(/(<button class="proj-switch"[^>]*)>/, `$1><span class="ps-lamp ${lamp}" aria-hidden="true"></span>`);
    if (!C6.online) h = h.replace('</header>', `<div class="evo-line" role="status">${icon('offline')}<span>Sin conexión · los agentes en la nube esperan; terminales, editor y Git local siguen</span></div></header>`);
    return h;
  };
  const prevAct = window.renderActivity;
  window.renderActivity = function renderActivity6() {
    return prevAct().replace(/(data-act="actview" data-v="trabajo"[^>]*>)Trabajo</, '$1Flow<').replace(/(data-act="actview" data-v="cambios"[^>]*>)Cambios</, '$1Entrega<');
  };
  const prevAx = window.renderActExplorer;
  if (typeof prevAx === 'function') {
    window.renderActExplorer = function renderActExplorer6() {
      return prevAx().replace('<span class="exp-title">Actividad</span>', `<span class="exp-title">${vis() === 'entrega' ? 'Entrega' : 'Flow'}</span>`);
    };
  }

  // Entrega: la misma realidad que el gate (evolucion3.js §15).
  const prevChanges = window.renderChanges;
  if (typeof prevChanges === 'function') {
    window.renderChanges = function renderChanges6() {
      const h: string = prevChanges();
      const path = S.project ? rutaDe(S.project) : null;
      const pst = projectState(path);
      const gate = pst?.gate; const snap = pst?.snap;
      if (!gate || !snap?.contract) return h;
      const n = gate.counters.passed; const t = gate.counters.totalCriteria;
      const code = `ESP-${snap.contract.id}`;
      const cand = gate.candidateSha ? gate.candidateSha.slice(0, 7) : '';
      const b = gate.deliverable
        ? `<b>${esc(code)} cumple el gate · ${n}/${t}</b><span>${cand ? `Candidata ${esc(cand)}. ` : ''}Aceptar sigue siendo tu decisión; publicar, otra.</span><button class="btn sm primary" data-act="abrirIngenieria">Revisar y aceptar</button>`
        : `<b>${esc(code)} sin aceptar · gate ${n}/${t}</b><span>${cand ? `Candidata ${esc(cand)}. ` : ''}Integrar espera a la aceptación.</span><button class="btn sm" data-act="abrirIngenieria">Ver el gate</button>`;
      return `<div class="e3-dlv ${gate.deliverable ? 'ok' : ''}" role="status">${icon(gate.deliverable ? 'check' : 'gate')}<div class="grow">${b}</div></div>${h}`;
    };
  }

  // Pulso: la lámpara de la consola, ⌘. y la campana antigua abren lo mismo.
  ACT.evopulso = () => togglePulso();
  ACT.attn = () => togglePulso();
  ACT.c6permallow = (el) => {
    const p = S.perms?.[el.dataset.perm!];
    if (!p || p.state !== 'pending' || p.session !== el.dataset.session || p.requestId !== el.dataset.request) return;
    p.scopeSel = 'once';
    // `permallow` busca la tarjeta `section.perm[data-perm]` del botón.
    const sec = document.createElement('section'); sec.className = 'perm'; sec.dataset.perm = p.id;
    const b = document.createElement('button'); sec.append(b);
    ACT.permallow(b);
  };
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '.') { e.preventDefault(); togglePulso(); return; }
    if (e.key === 'Escape' && PULSO.open && !S.menu && !S.sheet && !S.palette) {
      PULSO.open = false; render();
      requestAnimationFrame(() => document.querySelector<HTMLElement>('#e3-console .cn-attn')?.focus({ preventScroll: true }));
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (PULSO.open && !(e.target as Element | null)?.closest('#evo-pulso, [data-act="evopulso"], [data-act="attn"]')) { PULSO.open = false; render(); }
  }, true);
  addEventListener('resize', () => { if (PULSO.open) paintPulso(); });
  document.addEventListener('click', (e) => {
    const m = (e.target as Element | null)?.closest?.<HTMLElement>('.e3-map .mk'); if (!m) return;
    document.querySelector('#thread')?.scrollTo({ top: Number(m.dataset.y) - 40, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || S.calma ? 'auto' : 'smooth' });
  });

  // Workspace en reposo: conversación y una columna. Hilos, a un gesto.
  if (S.hilos) S.hilos.open = false;

  // Fondo con vida (evolucion2.js §7): luces que derivan y paralaje leve.
  const reduce = () => !!S.calma || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fondo = document.getElementById('fondo');
  if (fondo && !fondo.querySelector('.orb')) {
    fondo.insertAdjacentHTML('beforeend', '<i class="orb o1"></i><i class="orb o2"></i><i class="orb o3"></i><i class="sweep"></i><i class="motes"></i>');
    let raf = 0; let px = 0; let py = 0;
    addEventListener('pointermove', (e) => {
      if (reduce()) return; px = e.clientX / innerWidth - 0.5; py = e.clientY / innerHeight - 0.5;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; fondo.style.setProperty('--px', px.toFixed(3)); fondo.style.setProperty('--py', py.toFixed(3)); });
    }, { passive: true });
  }

  trasPintar(() => {
    const r = document.documentElement;
    r.dataset.v5 = ''; r.dataset.fondo = 'refinado'; r.dataset.barra = C6.barra; r.dataset.atmos = S.atmos || 'viva';
    r.toggleAttribute('data-lens-open', !!S.lens?.open);
    // Transición con dirección entre destinos (evolucion2.js §2).
    if (dir && !reduce()) {
      const m = document.querySelector<HTMLElement>('#main > .mesa');
      if (m) {
        m.style.setProperty('--dx', `${dir * 18}px`);
        m.classList.remove('sx-dest'); void m.offsetWidth; m.classList.add('sx-dest');
        m.addEventListener('animationend', () => m.classList.remove('sx-dest'), { once: true });
      }
    }
    dir = 0;
    paintPulso();
    if (S.dest === 'workbench') requestAnimationFrame(drawMap);
  });
}
