// Brain · Línea de ingeniería (evolucion3.js §14) con lo que realmente ha pasado:
// especificación, revisiones de alcance, decisiones, agentes, pruebas y gate del
// proyecto actual. Sin especificación no se dibuja nada inventado.
import { actividadDe, recientesDe } from './inicio';
import { projectState, refreshProjectRealState } from './estado6';
import { idPm, idSesion, rutaDe } from './modelo';

type Nodo = {
  id: string; lane: number; at: number | null; k: string; t: string; when: string;
  s: string; d: string; why?: string; alt?: string[]; ses?: string;
};

const LANES = ['Intención', 'Decisiones', 'Agentes', 'Código', 'Pruebas', 'Aceptación'];
const REV: Record<string, string> = { draft: 'borrador', proposed: 'propuesta', approved: 'aprobada', rejected: 'rechazada', superseded: 'sustituida' };
const DEC: Record<string, string> = { proposed: 'propuesta', accepted: 'aceptada', rejected: 'rechazada', superseded: 'sustituida' };
const L6 = { view: null as 'notas' | 'linea' | null, sel: null as string | null, ask: null as number | null };

const dos = (n: number) => String(n).padStart(2, '0');
const hora = (ms: number | null) => {
  if (!ms) return '—';
  const d = new Date(ms); const hoy = new Date();
  const hm = `${dos(d.getHours())}:${dos(d.getMinutes())}`;
  return d.toDateString() === hoy.toDateString() ? hm : `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
};
const lines = (x: string) => x.split(/\n+/).map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);

function nodos(pid: string): { nodes: Nodo[]; edges: [string, string][]; code: string } | null {
  const path = rutaDe(pid); const pst = projectState(path);
  const snap = pst?.snap; if (!snap?.contract) return null;
  const c = snap.contract; const gate = pst?.gate;
  const nodes: Nodo[] = [];
  const first = [...snap.revisions].sort((a, b) => a.revisionNo - b.revisionNo)[0];
  nodes.push({ id: 'int', lane: 0, at: c.createdAt, k: 'intent', t: 'Intención', when: hora(c.createdAt), s: c.title, d: first?.intent || c.title });
  for (const r of snap.revisions) {
    const at = r.approvedAt ?? null;
    nodes.push({ id: `r${r.id}`, lane: 1, at: at ?? c.createdAt, k: 'scope', t: `Alcance r${r.revisionNo}`, when: hora(at), s: `${REV[r.status] ?? r.status}${r.approvedBy ? ` por ${r.approvedBy}` : ''}`, d: r.scopeIncluded || r.intent, why: r.approvalReason || undefined });
  }
  for (const d of snap.decisions) {
    const at = d.decidedAt ?? d.createdAt;
    nodes.push({ id: `d${d.id}`, lane: 1, at, k: 'decision', t: d.decisionKey, when: hora(at), s: `${d.title} · ${DEC[d.status] ?? d.status}`, d: d.decision || d.title, why: d.context || undefined, alt: d.alternatives ? lines(d.alternatives) : undefined });
  }
  for (const r of recientesDe(path!).slice(0, 4)) {
    const sid = r.isPm ? idPm(pid) : r.sessionId != null ? idSesion(r.sessionId) : null;
    nodes.push({ id: `a${r.sessionId ?? 'pm'}`, lane: 2, at: r.lastActiveMs, k: 'agent', t: PROVIDERS[r.engine]?.name ?? r.engine, when: hora(r.lastActiveMs), s: r.isPm ? 'Project Manager' : r.name, d: [r.branch, r.task].filter(Boolean).join(' · ') || r.name, ses: sid && S.sessions[sid] ? sid : undefined });
  }
  for (const a of actividadDe(path!).slice(0, 6)) {
    const bad = a.kind === 'task_failed' || a.kind === 'run_failed';
    const lane = a.kind === 'delivery' ? 3 : a.kind === 'review' ? 1 : 4;
    nodes.push({ id: `h${a.id}`, lane, at: a.timestampMs, k: bad ? 'evid bad' : lane === 3 ? 'commit' : lane === 1 ? 'decision' : 'evid', t: a.taskId != null ? `T-${a.taskId}` : bad ? 'Fallo' : 'Prueba', when: hora(a.timestampMs), s: a.title, d: a.detail ? `${a.title} · ${a.detail}` : a.title, ses: a.sessionId != null && S.sessions[idSesion(a.sessionId)] ? idSesion(a.sessionId) : undefined });
  }
  if (gate?.candidateSha) nodes.push({ id: 'cand', lane: 3, at: null, k: 'commit', t: gate.candidateSha.slice(0, 7), when: '—', s: 'candidata del gate', d: `El gate evalúa la candidata ${gate.candidateSha.slice(0, 7)}.`, why: 'Una candidata nueva deja obsoleta cualquier evidencia anterior.' });
  const n = gate?.counters.passed ?? 0; const t = gate?.counters.totalCriteria ?? snap.counters.totalCriteria;
  nodes.push({ id: 'acc', lane: 5, at: null, k: gate?.deliverable ? 'accept ok' : 'accept', t: 'Aceptación', when: '—', s: gate?.deliverable ? `lista · ${n}/${t}` : `pendiente · ${n}/${t}`, d: gate?.deliverable ? 'Cumple sus condiciones. Aceptar es tu decisión; publicar, otra.' : 'Ninguna versión aceptada todavía.', why: gate?.blockingReasons?.length ? gate.blockingReasons.join(' · ') : `El gate exige ${t} condiciones.` });

  // Posición horizontal por tiempo; lo que no tiene hora va al final.
  const ts = nodes.map((x) => x.at).filter((x): x is number => x != null);
  const lo = Math.min(...ts), hi = Math.max(...ts);
  const timed = nodes.filter((x) => x.at != null).sort((a, b) => a.at! - b.at!);
  const pos = new Map<string, number>();
  timed.forEach((x, i) => pos.set(x.id, hi > lo ? 4 + ((x.at! - lo) / (hi - lo)) * 82 : 4 + (i * 82) / Math.max(1, timed.length - 1)));
  // Separa nodos que caen casi en el mismo punto del mismo carril.
  const byLane = new Map<number, number[]>();
  for (const x of timed) {
    let v = pos.get(x.id)!; const used = byLane.get(x.lane) ?? [];
    while (used.some((u) => Math.abs(u - v) < 7)) v += 7;
    used.push(v); byLane.set(x.lane, used); pos.set(x.id, Math.min(v, 92));
  }
  if (nodes.some((x) => x.id === 'cand')) pos.set('cand', 92);
  pos.set('acc', 98);
  nodes.forEach((x) => { (x as Nodo & { x: number }).x = pos.get(x.id)!; });
  const order = [...timed.map((x) => x.id), ...(pos.has('cand') && nodes.some((x) => x.id === 'cand') ? ['cand'] : []), 'acc'];
  const edges = order.slice(1).map((id, i) => [order[i], id] as [string, string]);
  return { nodes, edges, code: `ESP-${c.id}` };
}

const ASK: [string, (pid: string) => string][] = [
  ['¿Qué decisiones están vigentes?', (pid) => {
    const d = projectState(rutaDe(pid))?.snap?.decisions.filter((x) => x.status === 'accepted') ?? [];
    return d.length ? `<ul class="sp-alt">${d.map((x) => `<li><b>${esc(x.decisionKey)}</b> · ${esc(x.title)}${x.decidedAt ? ` · ${esc(hora(x.decidedAt))}` : ''}</li>`).join('')}</ul>` : '<p>No hay decisiones aceptadas en esta especificación.</p>';
  }],
  ['¿Qué se verificó realmente?', (pid) => {
    const g = projectState(rutaDe(pid))?.gate;
    if (!g) return '<p>El gate todavía no tiene evaluación.</p>';
    const c = g.counters;
    return `<p>Sobre <span class="mono">${esc(g.candidateSha?.slice(0, 7) || '—')}</span>: <b>${c.passed}</b> correctas, ${c.failed} fallidas, ${c.partial} parciales, ${c.stale} obsoletas y ${c.notRun} sin ejecutar de ${c.totalCriteria} condiciones.</p>`;
  }],
  ['¿Podemos entregar?', (pid) => {
    const g = projectState(rutaDe(pid))?.gate;
    if (!g) return '<p>No se sabe todavía: el gate no tiene evaluación.</p>';
    return g.deliverable
      ? `<p><b>Sí, el gate se cumple.</b> ${g.counters.passed}/${g.counters.totalCriteria} condiciones. Aceptar y publicar siguen siendo decisiones tuyas.</p>`
      : `<p><b>Todavía no.</b> ${g.counters.passed} de ${g.counters.totalCriteria} condiciones.${g.blockingReasons.length ? ` Falta: ${g.blockingReasons.map(esc).join(' · ')}.` : ''}</p>`;
  }],
];

const seg = (v: 'notas' | 'linea') => `<div class="seg"><button class="${v === 'notas' ? 'on' : ''}" data-act="e3bview" data-v="notas">${icon('list')}<span>Notas</span></button><button class="${v === 'linea' ? 'on' : ''}" data-act="e3bview" data-v="linea">${icon('graph')}<span>Línea de ingeniería</span></button></div>`;

function renderLinea(pid: string): string {
  const g = nodos(pid)!;
  const W2 = 760; const X = (v: number) => 110 + (v * (W2 - 130)) / 100; const Y = (l: number) => 26 + l * 40;
  const nodes = g.nodes as (Nodo & { x: number })[];
  const sel = nodes.find((n) => n.id === L6.sel) ?? nodes.find((n) => n.k === 'decision') ?? nodes[0];
  const hoy = nodes.filter((n) => n.at && new Date(n.at).toDateString() === new Date().toDateString()).length;
  const edges = g.edges.map(([a, b]) => {
    const A = nodes.find((n) => n.id === a); const B = nodes.find((n) => n.id === b); if (!A || !B) return '';
    const on = a === sel.id || b === sel.id;
    return `<path class="bl-e ${on ? 'on' : ''} ${b === 'acc' ? 'dyn' : ''}" d="M${X(A.x)} ${Y(A.lane)} C${X((A.x + B.x) / 2)} ${Y(A.lane)} ${X((A.x + B.x) / 2)} ${Y(B.lane)} ${X(B.x)} ${Y(B.lane)}"/>`;
  }).join('');
  const ns = nodes.map((n) => `<g class="bl-n k-${n.k} ${n.id === sel.id ? 'on' : ''}" transform="translate(${X(n.x)},${Y(n.lane)})" data-act="e3hist" data-id="${esc(n.id)}" role="button" tabindex="0" aria-label="${esc(n.t)} · ${esc(n.s)}"><circle r="6"/><text y="-11">${esc(n.t.length > 16 ? `${n.t.slice(0, 15)}…` : n.t)}</text><text y="19" class="sub">${esc(n.when)}</text></g>`).join('');
  const sk = /decision/.test(sel.k) ? 'adr' : /evid/.test(sel.k) ? 'evid' : /accept/.test(sel.k) ? 'gate' : 'alcance';
  return `<div class="blinea">
    <div class="bl-bar">${seg('linea')}<span class="mono dim">${esc(g.code)} · hoy · ${hoy} ${hoy === 1 ? 'hecho nuevo' : 'hechos nuevos'}</span></div>
    <div class="bl-wrap"><svg class="bl-svg" viewBox="0 0 ${W2} ${26 + 6 * 40}" role="img" aria-label="Línea de ingeniería de ${esc(g.code)}">
      ${LANES.map((l, i) => `<text class="bl-lane" x="8" y="${Y(i) + 4}">${l}</text><line class="bl-ll" x1="104" y1="${Y(i)}" x2="${W2 - 10}" y2="${Y(i)}"/>`).join('')}${edges}${ns}</svg></div>
    <article class="bl-detail amp"><header><span class="mono">${esc(sel.when)}</span><h3>${esc(sel.t)}</h3><span class="dim">${esc(sel.s)}</span></header>
      <p>${esc(sel.d)}</p>${sel.why ? `<h6>Por qué</h6><p>${esc(sel.why)}</p>` : ''}
      ${sel.alt?.length ? `<h6>Alternativas descartadas</h6><ul class="sp-alt">${sel.alt.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      <div class="bl-acts">${sel.ses ? `<button class="btn sm" data-act="session" data-id="${esc(sel.ses)}">Abrir la sesión</button>` : ''}<button class="btn sm ghost" data-act="abrirIngenieria" data-s="${sk}">Ver en la especificación</button></div></article>
    <section class="bl-ask"><h6>Pregúntale al proyecto</h6><p class="sp-note">Las respuestas salen de los registros: decisiones, evidencias y revisiones. Ningún modelo cuenta ni resume estados.</p>
      <div class="bl-qs">${ASK.map((q, i) => `<button class="${L6.ask === i ? 'on' : ''}" data-act="e3ask" data-i="${i}">${esc(q[0])}</button>`).join('')}</div>
      ${L6.ask != null ? `<div class="bl-ans">${ASK[L6.ask][1](pid)}</div>` : ''}</section>
  </div>`;
}

export function montarLinea6(): void {
  const prevBrain = window.renderBrain;
  window.renderBrain = function renderBrain6() {
    const pid = S.project;
    const path = pid ? rutaDe(pid) : null;
    const pst = projectState(path);
    if (path && !pst) void refreshProjectRealState(path);
    const has = !!pid && !!pst?.snap?.contract;
    const view = L6.view ?? (has ? 'linea' : 'notas');
    if (view === 'linea' && has) return renderLinea(pid!);
    const h: string = prevBrain();
    return has ? h.replace('<div class="brain-search">', `<div class="bl-bar in">${seg('notas')}</div><div class="brain-search">`) : h;
  };
  ACT.e3bview = (el) => { L6.view = el.dataset.v === 'linea' ? 'linea' : 'notas'; render(); };
  ACT.e3hist = (el) => { L6.sel = el.dataset.id ?? null; render(); };
  ACT.e3ask = (el) => { L6.ask = Number(el.dataset.i); render(); };
  addEventListener('keydown', (e) => {
    const g = (e.target as Element | null)?.closest?.<HTMLElement>('.bl-n[data-act="e3hist"]');
    if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ACT.e3hist(g); }
  });
}
