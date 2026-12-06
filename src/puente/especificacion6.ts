// Herramientas propias del Workspace (evolucion3.js §2, §6 y §7):
// «Especificación» (alcance, requisitos, decisiones, plan, evidencias y gate) y
// «Equipo» (el telar del objetivo). Todo sale de engineering, workSessions,
// S.sessions y la actividad real; aceptar pasa por el panel de Ingeniería,
// que vuelve a comprobar el gate antes de registrar nada.
import type { EngineeringCriterion, EngineeringRequirement } from '../ipc';
import { actividadDe } from './inicio';
import { activeWorkForSession, objectiveSessions, projectState, refreshProjectRealState, sessionStateOf } from './estado6';
import { interventions, ivRow } from './evolucion6';
import { AUTO_DESC, AUTO_LABELS, autonomyIndex } from './consola';
import { idSesion, rutaDe } from './modelo';

type GateCrit = { criterionId: number; critKey: string; required: boolean; effectiveStatus: string; latestEvidenceId: number | null; reason: string };

const SPEC_TABS: [string, string][] = [['alcance', 'Alcance'], ['req', 'Requisitos'], ['adr', 'Decisiones'], ['plan', 'Plan'], ['evid', 'Evidencias'], ['gate', 'Aceptación']];
const SP = { tab: 'gate', trace: null as string | null };
const PERFIL: Record<string, string> = { low: 'Bajo', standard: 'Estándar', high: 'Alto', critical: 'Crítico' };
const REV: Record<string, string> = { draft: 'borrador', proposed: 'propuesta · sin aprobar', approved: 'aprobada', rejected: 'rechazada', superseded: 'sustituida' };
const DEC: Record<string, string> = { proposed: 'Propuesta', accepted: 'Aceptada', rejected: 'Rechazada', superseded: 'Sustituida' };
const TIPO: Record<string, string> = { functional: 'Funcional', non_functional: 'No funcional', constraint: 'Restricción' };
/** Estado efectivo del gate → palabra y glifo del Artifact. */
const EV: Record<string, [string, string]> = {
  passed: ['correcta', 'ok'], failed: ['defectuosa', 'bad'], partial: ['parcial', 'half'], blocked: ['bloqueada', 'lock'],
  stale: ['obsoleta', 'old'], not_run: ['no ejecutada', 'none'], not_applicable_justified: ['no aplica', 'ok'],
};
const STL: Record<string, string> = { run: 'trabaja', perm: 'te espera', block: 'bloqueada', idle: 'en reposo', done: 'terminada', pause: 'en pausa', fail: 'falló' };

const dos = (n: number) => String(n).padStart(2, '0');
const hora = (ms: number | null | undefined) => { if (!ms) return ''; const d = new Date(ms); return `${dos(d.getHours())}:${dos(d.getMinutes())}`; };
const lines = (x: string) => (x || '').split(/\n+/).map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
const ev = (c: GateCrit | undefined) => {
  const [st, g] = EV[c?.effectiveStatus ?? 'not_run'] ?? [c?.effectiveStatus ?? 'sin dato', 'none'];
  const id = c?.latestEvidenceId != null ? `EVID-${c.latestEvidenceId}` : 'EVID · sin registro';
  return `<span class="e3-ev g-${g}" title="${esc(id)} · ${esc(st)}"><i aria-hidden="true"></i><span class="mono">${esc(id)}</span><span class="st">${esc(st)}</span></span>`;
};

function ctx() {
  const pid = S.project as string | null;
  const path = pid ? rutaDe(pid) : null;
  const pst = projectState(path);
  if (path && !pst) void refreshProjectRealState(path);
  const snap = pst?.snap ?? null;
  const gate = pst?.gate ?? null;
  const crits = ((gate as unknown as { criteria?: GateCrit[] })?.criteria ?? []);
  const work = activeWorkForSession();
  return { pid, path, pst, snap, gate, crits, work };
}

function critText(snap: { requirements: EngineeringRequirement[] }, key: string): [EngineeringCriterion | null, EngineeringRequirement | null] {
  for (const r of snap.requirements) for (const c of r.criteria) if (c.critKey === key) return [c, r];
  return [null, null];
}

function renderSpec(): string {
  const { snap, gate, crits, work } = ctx();
  if (!snap?.contract) {
    return `<div class="spec"><div class="sp-head"><div class="sp-id"><span class="mono">${work ? `OBJ-${work.id}` : 'SIN ESPECIFICACIÓN'}</span><b>${esc(work?.objective || 'Este trabajo no tiene especificación')}</b><small>Sin alcance aprobado no hay criterios ni gate. Se puede investigar, no aceptar.</small></div></div>
      <div class="sp-body"><section class="sp-sec"><p class="sp-note">La especificación reúne alcance, requisitos, decisiones y evidencias. Se crea desde Ingeniería importando o redactando el alcance.</p><button class="btn sm primary" data-act="abrirIngenieria">Crear especificación…</button></section></div></div>`;
  }
  const c = snap.contract; const rev = snap.activeRevision ?? [...snap.revisions].sort((a, b) => b.revisionNo - a.revisionNo)[0] ?? null;
  const ok = crits.filter((x) => x.effectiveStatus === 'passed').length;
  const total = crits.length || snap.counters.totalCriteria;
  const cand = gate?.candidateSha ? gate.candidateSha.slice(0, 7) : '';
  const sub = rev
    ? `Alcance <b>r${rev.revisionNo}</b> ${REV[rev.status] ?? rev.status}${rev.approvedAt ? ` a las ${hora(rev.approvedAt)}` : ''}${rev.approvedBy ? ` por ${esc(rev.approvedBy)}` : ''} · perfil ${PERFIL[rev.riskProfile] ?? rev.riskProfile}${cand ? ` · candidata <span class="mono">${esc(cand)}</span>` : ''}`
    : 'Sin revisión de alcance';
  const head = `<div class="sp-head"><div class="sp-id"><span class="mono">ESP-${c.id}${work ? ` · OBJ-${work.id}` : ''}</span><b>${esc(c.title)}</b><small>${sub}</small></div>
    <div class="sp-meter" title="${ok} de ${total} condiciones del gate"><span class="mono">${ok}/${total}</span><span class="sp-bars">${(crits.length ? crits : Array.from({ length: total }, () => null)).map((x) => `<i class="${x?.effectiveStatus === 'passed' ? 'on' : ''}"></i>`).join('')}</span></div></div>
    <div class="sp-tabs" role="tablist">${SPEC_TABS.map(([k, l]) => `<button role="tab" aria-selected="${SP.tab === k}" class="${SP.tab === k ? 'on' : ''}" data-act="e3spect" data-k="${k}">${l}</button>`).join('')}</div>`;
  const byKey = new Map(crits.map((x) => [x.critKey, x]));
  let body = '';
  const k = SP.tab;
  if (k === 'alcance') {
    const inc = lines(rev?.scopeIncluded ?? ''); const exc = lines(rev?.scopeExcluded ?? ''); const con = lines(rev?.constraintsText ?? '');
    const revs = [...snap.revisions].sort((a, b) => a.revisionNo - b.revisionNo);
    body = `<section class="sp-sec"><h6>Intención</h6><p>${esc(rev?.intent || c.title)}</p>
      <h6>Incluido</h6>${inc.length ? `<ul class="sp-list">${inc.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="sp-note">Por definir.</p>'}
      <h6>Excluido</h6>${exc.length ? `<ul class="sp-list">${exc.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="sp-note">Por definir.</p>'}
      ${con.length ? `<h6>Restricciones</h6><ul class="sp-list">${con.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <h6>Revisiones</h6><div class="sp-revs">${revs.map((r) => `<span class="rv ${r.id !== snap.activeRevision?.id ? 'old' : ''}"><b>r${r.revisionNo}</b> ${hora(r.approvedAt)}${r.approvedAt ? ' · ' : ''}${REV[r.status] ?? r.status}</span>`).join('')}
      ${rev && rev.status !== 'approved' ? '<button class="btn sm primary" data-act="abrirIngenieria">Revisar y aprobar…</button>' : ''}</div></section>`;
  } else if (k === 'req') {
    body = snap.requirements.length ? snap.requirements.map((r) => `<section class="sp-req ${SP.trace === r.reqKey ? 'on' : ''}" data-fl="${esc(r.reqKey)}"><button class="sp-rh" data-act="e3trace" data-id="${esc(r.reqKey)}"><span class="mono">${esc(r.reqKey)}</span><span class="pill">${esc(r.priority)}</span><span class="pill">${esc(TIPO[r.reqType] ?? r.reqType)}</span></button><p>${esc(r.title)}</p>
      <table class="sp-crit"><thead><tr><th>Criterio</th><th title="Definición">Def.</th><th title="Ejecución">Ejec.</th><th>Verificación</th><th title="Aceptación">Acep.</th></tr></thead><tbody>
      ${r.criteria.map((cr) => { const g = byKey.get(cr.critKey); const def = r.definitionStatus === 'approved'; const exe = g?.latestEvidenceId != null;
        return `<tr data-fl="${esc(cr.critKey)}"><td><span class="mono">${esc(cr.critKey)}</span> ${esc(cr.description)}${cr.verificationMethod ? `<small>${esc(cr.verificationMethod)}</small>` : ''}</td><td><span class="e3-dim ${def ? 'ok' : ''}" title="${def ? 'Aprobado' : 'Sin aprobar'}">${def ? '✓' : '—'}</span></td><td><span class="e3-dim ${exe ? 'ok' : ''}" title="${exe ? 'Con ejecución registrada' : 'Sin ejecutar'}">${exe ? '✓' : '—'}</span></td><td>${ev(g)}</td><td><span class="e3-dim" title="Sin aceptar">—</span></td></tr>`; }).join('')}</tbody></table></section>`).join('')
      : '<section class="sp-sec"><p>Sin requisitos todavía.</p><button class="btn sm" data-act="abrirIngenieria">Añadir en Ingeniería…</button></section>';
  } else if (k === 'adr') {
    body = snap.decisions.length ? snap.decisions.map((d) => `<section class="sp-adr" data-fl="${esc(d.decisionKey)}"><div class="sp-rh"><span class="mono">${esc(d.decisionKey)}</span><span class="pill ${d.status === 'accepted' ? 'ok' : ''}">${DEC[d.status] ?? d.status}${d.decidedAt ? ` · ${hora(d.decidedAt)}` : ''}</span></div><h4>${esc(d.title)}</h4>
      ${d.context ? `<p><b>Por qué.</b> ${esc(d.context)}</p>` : ''}${d.decision ? `<p>${esc(d.decision)}</p>` : ''}
      ${lines(d.alternatives).length ? `<h6>Alternativas consideradas</h6><ul class="sp-alt">${lines(d.alternatives).map((a) => `<li><s>${esc(a)}</s></li>`).join('')}</ul>` : ''}
      ${d.consequences ? `<h6>Consecuencias</h6><p>${esc(d.consequences)}</p>` : ''}
      ${d.status === 'proposed' ? '<button class="btn sm primary" data-act="abrirIngenieria">Decidir…</button>' : ''}<button class="btn sm" data-act="e3brain" data-id="d${d.id}">Ver en la línea de ingeniería de Brain</button></section>`).join('')
      : '<section class="sp-sec"><p class="sp-note">Ninguna decisión registrada en esta especificación.</p></section>';
  } else if (k === 'plan') {
    const ts = (S.tasks as any[]) ?? [];
    body = `<section class="sp-plan">${ts.slice(0, 8).map((t) => `<button class="sp-task" data-act="task" data-id="${esc(t.id)}" data-fl="${esc(t.id)}"><span class="mono">${esc(t.id)}</span><b>${esc(t.title)}</b><span class="st">${esc(t.state || '')}</span><small>${esc(t.who || t.role || '')}${t.sub ? ` · ${esc(t.sub)}` : ''}</small></button>`).join('') || '<p class="sp-note">Sin tareas cargadas para este proyecto.</p>'}
      <p class="sp-note">El plan vive en Flow. Aquí solo se ve lo que afecta a este objetivo.</p><button class="btn sm" data-act="go" data-dest="flow">Abrir en Flow</button></section>`;
  } else if (k === 'evid') {
    const withEv = crits.filter((x) => x.latestEvidenceId != null);
    body = `<section class="sp-evid">${withEv.map((x) => `<div class="sp-ev" data-fl="EVID-${x.latestEvidenceId}">${ev(x)}<b>${esc(x.critKey)} · ${esc(critText(snap, x.critKey)[0]?.description ?? '')}</b><small>${cand ? `<span class="mono">${esc(cand)}</span> · ` : ''}${esc(x.reason || '')}</small></div>`).join('') || '<p class="sp-note">Sin evidencias registradas sobre esta candidata.</p>'}
      <p class="sp-note">Las evidencias no se sobrescriben: cada ejecución crea un registro nuevo atado a un SHA. Un resultado sobre otro SHA no acepta esta candidata.</p></section>`;
  } else {
    const all = !!gate?.deliverable;
    body = `<section class="sp-gate"><div class="sp-cand"><span class="mono">${cand ? `Candidata ${esc(cand)}` : 'Sin candidata'}</span>${rev ? ` · alcance r${rev.revisionNo} · perfil ${PERFIL[rev.riskProfile] ?? rev.riskProfile}` : ''}</div>
      ${crits.map((x) => { const okc = x.effectiveStatus === 'passed' || x.effectiveStatus === 'not_applicable_justified'; const [cr] = critText(snap, x.critKey);
        return `<div class="sp-cond ${okc ? 'ok' : ''}" data-fl="${esc(x.critKey)}"><span class="sc-l" aria-hidden="true"></span><span class="grow">${esc(x.critKey)}${cr ? ` · ${esc(cr.description)}` : ''}${!okc && x.reason ? `<small>${esc(x.reason)}</small>` : ''}</span>${ev(x)}</div>`; }).join('') || `<p class="sp-note">${gate ? 'El gate no tiene criterios evaluados.' : 'El gate todavía no tiene evaluación sobre una candidata.'}</p>`}
      ${(gate?.blockingReasons ?? []).length ? `<ul class="wo-need">${gate!.blockingReasons.map((b) => `<li><span>${esc(b)}</span></li>`).join('')}</ul>` : ''}
      <button class="btn ${all ? 'primary' : ''}" data-act="abrirIngenieria" ${all ? '' : 'disabled'}>Aceptar ESP-${c.id}${rev ? ` · r${rev.revisionNo}` : ''}${cand ? ` · ${esc(cand)}` : ''}</button><p class="sp-note">${all ? 'Aceptas esta revisión y esta candidata. No publica ni despliega.' : `Faltan ${Math.max(0, total - ok)} condiciones. Una evidencia parcial, bloqueada, defectuosa u obsoleta bloquea la aceptación.`}</p></section>`;
  }
  return `<div class="spec">${head}<div class="sp-body" data-scroll="spec-${c.id}-${k}">${body}</div></div>`;
}

function renderTeam(): string {
  const { pid, path, pst, snap, work } = ctx();
  const ses = objectiveSessions(work, pid);
  const code = work ? `OBJ-${work.id}` : snap?.contract ? `ESP-${snap.contract.id}` : (PROJECTS.find((p: any) => p.id === pid)?.name ?? '').toUpperCase();
  const cand = pst?.gate?.candidateSha ? pst.gate.candidateSha.slice(0, 7) : '';
  const act = path ? actividadDe(path) : [];
  const now = Date.now(); const from = Math.min(now - 3600_000, ...act.map((a) => a.timestampMs));
  const Wd = 560; const X = (v: number) => 120 + (v * (Wd - 140)) / 100;
  const xOf = (t: number) => Math.max(2, Math.min(96, ((t - from) / Math.max(1, now - from)) * 94 + 2));
  const lanes = ses.slice(0, 6).map((s: any) => {
    const n = s.kind === 'pm' ? null : Number(String(s.id).replace(/^c/, ''));
    const knots = act.filter((a) => a.sessionId != null && (a.sessionId === n || idSesion(a.sessionId) === s.id)).slice(0, 4)
      .map((a) => [xOf(a.timestampMs), a.kind.includes('failed') ? 'bad' : a.kind === 'review' ? 'decide' : a.kind === 'delivery' ? 'commit' : 'ok', a.taskId != null ? `T-${a.taskId}` : a.title.slice(0, 14)] as [number, string, string]);
    return { who: s.kind === 'pm' ? 'Project Manager' : `${PROVIDERS[s.provider]?.name ?? ''}`, sid: s.id, role: s.kind === 'pm' ? 'Coordina' : s.title, st: sessionStateOf(s), knots };
  });
  const rows = lanes.map((l, i) => {
    const y = 30 + i * 46;
    const thread = `<path class="tm-th st-${l.st}" d="M${X(0)} ${y} ${Array.from({ length: 22 }, (_, k) => `L${X((k * 100) / 21)} ${y + (l.st === 'run' ? Math.sin(k * 1.3) * 2.2 : 0)}`).join(' ')}"/>`;
    const ks = l.knots.map(([x, k, t], j) => `<g class="tm-k k-${k}" transform="translate(${X(x)},${y})"><circle r="${k === 'decide' ? 0 : 4}"/>${k === 'decide' ? '<path d="M0 -6 6 0 0 6 -6 0z"/>' : ''}${k === 'bad' ? '<path d="M-3 -3 3 3M3 -3 -3 3"/>' : ''}<text y="${j % 2 ? 16 : -10}">${esc(t)}</text></g>`).join('');
    return `<g class="tm-row" data-act="session" data-id="${esc(l.sid)}" role="button" tabindex="0" aria-label="${esc(l.who)} · ${esc(l.role)} · ${STL[l.st] || l.st}"><text class="tm-who" x="8" y="${y - 2}">${esc(l.who)}</text><text class="tm-role" x="8" y="${y + 11}">${esc(l.role.length > 22 ? `${l.role.slice(0, 21)}…` : l.role)} · ${STL[l.st] || l.st}</text>${thread}${ks}</g>`;
  }).join('');
  const h = Math.max(120, 30 + lanes.length * 46);
  const run = ses.filter((s: any) => sessionStateOf(s) === 'run');
  const pname = PROJECTS.find((p: any) => p.id === pid)?.name;
  const ivs = interventions().filter((v) => v.k !== 'bloqueado' && (!v.proj || v.proj === pname));
  const pol = pst?.policy;
  const ai = autonomyIndex(pol ?? null);
  const polHtml = !pol ? 'Sin política propia · se aplican los permisos de cada sesión.'
    : `<b>${esc(AUTO_LABELS[ai])}</b> · ${esc(AUTO_DESC[ai])}${pol.maxBudgetCents != null ? ` · tope ${(pol.maxBudgetCents / 100).toLocaleString('es-ES')} €` : ''}`;
  return `<div class="team"><div class="tm-head"><span class="mono">TELAR · ${esc(code)}${cand ? ` · ${esc(cand)}` : ''}</span><span class="grow"></span><span class="tm-leg"><i class="l-run"></i>trabaja<i class="l-dec"></i>te espera<i class="l-blk"></i>bloqueado</span></div>
    ${lanes.length ? `<svg class="tm-svg" viewBox="0 0 ${Wd} ${h + 10}" role="img" aria-label="Agentes del objetivo">${rows}<line class="tm-now" x1="${X(96)}" y1="8" x2="${X(96)}" y2="${h + 4}"/><text class="tm-nowl" x="${X(96)}" y="${h + 8}">ahora · ${hora(now)}</text></svg>` : '<p class="sp-note">Ningún agente en este objetivo todavía.</p>'}
    <h6 class="tm-h6">Trabajos</h6>${run.length ? `<ul class="e3-jobs">${run.map((s: any) => `<li class="js-run"><span class="led run" aria-hidden="true"></span><span class="grow"><button class="lnk" data-act="session" data-id="${esc(s.id)}"><b>${esc(s.title)}</b></button><small>${esc(PROVIDERS[s.provider]?.name ?? '')} · en marcha</small></span></li>`).join('')}</ul>` : '<p class="sp-note">Ningún trabajo en marcha ni en espera.</p>'}
    <h6 class="tm-h6">Lo que desbloquea más trabajo</h6>${ivs.map(ivRow).join('') || '<p class="sp-note">Nada te espera en este objetivo.</p>'}
    <h6 class="tm-h6">Política del objetivo</h6><p class="tm-pol">${polHtml}</p><button class="lnk" data-act="e3drawer" data-z="objetivo">Ajustar en la consola</button></div>`;
}

export function montarEspecificacion6(): void {
  // Las herramientas propias del Workspace van primero en el banco.
  const prev = Object.entries(TOOLS);
  Object.keys(TOOLS).forEach((k) => delete TOOLS[k]);
  TOOLS.ingenieria = { n: 'Especificación', i: 'spec', d: 'Alcance, criterios, decisiones, plan y evidencias del objetivo' };
  TOOLS.equipo = { n: 'Equipo', i: 'team', d: 'Agentes, dependencias y decisiones del objetivo' };
  prev.forEach(([k, v]) => { TOOLS[k] = v; });

  const prevTool = window.renderTool;
  window.renderTool = function renderTool6(tool: string, act: string) {
    if (tool === 'ingenieria') return renderSpec();
    if (tool === 'equipo') return renderTeam();
    return prevTool(tool, act);
  };
  ACT.e3spect = (el) => { SP.tab = el.dataset.k || 'gate'; render(); };
  ACT.e3trace = (el) => { SP.trace = SP.trace === el.dataset.id ? null : el.dataset.id ?? null; render(); };
  ACT.e3spec = (el) => { SP.tab = el.dataset.s || 'gate'; window.openTool?.('ingenieria'); };
  ACT.e3brain = (el) => { ACT.e3bview?.({ dataset: { v: 'linea' } } as unknown as HTMLElement); if (el?.dataset?.id) ACT.e3hist?.(el); window.go('brain'); };
}
