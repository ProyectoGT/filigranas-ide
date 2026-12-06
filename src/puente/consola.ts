// Fase 1 · Consola inferior Contraluz VI (40 px + variante Cinta de 28 px).
// Tres zonas grabadas: EQUIPO (global), PROYECTO y OBJETIVO.
// Cada zona abre su cajón sobre el trabajo sin empujarlo (⌃`, Esc o clic fuera).
// Todos los datos vienen del núcleo real; si un dato no existe, no aparece o dice «no disponible».
import { engineering, type RiskProfile } from '../ipc';
import {
  C6,
  activeSessions,
  activeWorkForSession,

  pad2,
  persistLastDrawer,
  projectDecisionCount,
  projectState,
  refreshGlobalRealState,
  refreshProjectRealState,
  runningSessions,
  sessionStateOf,
  syncContraluz6Dataset,
  toggleGlobalAutomations,
  waitingSessions,
  type DrawerZone6,
} from './estado6';
import { rutaDe } from './modelo';
import { trasPintar } from './ciclo';
import { PULSO, urgentInterventions } from './evolucion6';
import { posicionarPanelNotificaciones } from './notificaciones';

const STL: Record<string, string> = {
  run: 'trabaja',
  perm: 'te espera',
  block: 'bloqueada',
  idle: 'en reposo',
  done: 'terminada',
  pause: 'en pausa',
  fail: 'falló',
};

const RIGOR_KEYS: RiskProfile[] = ['light', 'standard', 'critical'];
const RIGOR_INDEX: Record<string, number> = { light: 0, standard: 1, critical: 2 };
const RIGOR_LABELS = ['Ligero', 'Estándar', 'Crítico'];
const RIGOR_DESC = [
  'Intención, diff, comprobación pertinente y salida explícita.',
  'Criterios, plan breve, tests y revisión según riesgo.',
  'Riesgos, ADR, pruebas negativas y revisión independiente antes de aceptar.',
];
export const AUTO_LABELS = ['Supervisada', 'Delegada', 'Amplia'];
export const AUTO_DESC = [
  'Nada empieza sin tu visto bueno: ni tests automáticos ni cambios ordinarios.',
  'Permite cambios ordinarios y pruebas en su ámbito. Críticos, alcance y entrega te esperan.',
  'Encadena el plan aprobado con menor fricción. Nunca publica sin aprobación.',
];
const BUDGET_CENTS: (number | null)[] = [500, 2000, 6000, null];
const BUDGET_LABELS = ['5 €', '20 €', '60 €', 'Sin tope'];
const BUDGET_DESC = [
  'Tope de 5 € en política de autonomía.',
  'Tope de 20 € en política de autonomía.',
  'Tope de 60 € en política de autonomía.',
  'Sin límite de presupuesto configurado en la política.',
];

let focusedKnob: 'autonomia' | 'rigor' | 'presupuesto' = 'autonomia';
let knobDrag: { k: 'autonomia' | 'rigor' | 'presupuesto'; y: number; v: number; moved: boolean } | null = null;
let knobWheelAt = 0;

export function autonomyIndex(policy: { allowOrdinaryChanges?: boolean; allowTests?: boolean; requireApprovalForCritical?: boolean; paused?: boolean; revokedAt?: number | null } | null): number {
  if (!policy || policy.revokedAt != null || policy.paused) return 0;
  if (policy.allowOrdinaryChanges && policy.allowTests && !policy.requireApprovalForCritical) return 2;
  if (policy.allowOrdinaryChanges || policy.allowTests) return 1;
  return 0;
}

function budgetIndex(cents: number | null | undefined): number {
  if (cents == null) return 3;
  if (cents <= 500) return 0;
  if (cents <= 2000) return 1;
  return 2;
}

function dialSvg(valueIndex: number, count: number): string {
  const clamped = Math.max(0, Math.min(count - 1, valueIndex));
  const a = -135 + (count > 1 ? (clamped * 270) / (count - 1) : 0);
  const ticks = Array.from({ length: count }, (_, j) => {
    const t = ((-135 + (count > 1 ? (j * 270) / (count - 1) : 0)) * Math.PI) / 180;
    return `<line x1="${(30 + 23 * Math.sin(t)).toFixed(1)}" y1="${(30 - 23 * Math.cos(t)).toFixed(1)}" x2="${(30 + 27 * Math.sin(t)).toFixed(1)}" y2="${(30 - 27 * Math.cos(t)).toFixed(1)}" class="${j === clamped ? 'on' : ''}"/>`;
  }).join('');
  return `<svg viewBox="0 0 60 60" aria-hidden="true"><g class="kt">${ticks}</g><circle class="ks" cx="30" cy="30" r="19"/><circle class="kc" cx="30" cy="30" r="14.5"/><line class="kp" x1="30" y1="30" x2="30" y2="17.5" style="transform:rotate(${a}deg)"/></svg>`;
}

function readOnlyKnob(valueIndex: number, count: number, label: string): string {
  return `<span class="e3-knob ro" title="${esc(label)}" aria-hidden="true">${dialSvg(valueIndex, count)}</span>`;
}

function interactiveKnob(
  k: 'autonomia' | 'rigor' | 'presupuesto',
  label: string,
  valueIndex: number,
  options: string[],
): string {
  const i = Math.max(0, Math.min(options.length - 1, valueIndex));
  return `<div class="e3-knob lg" role="slider" tabindex="0" data-knob="${k}" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${options.length - 1}" aria-valuenow="${i}" aria-valuetext="${esc(options[i])}" title="${esc(label)} · ${esc(options[i])} · flechas, rueda o clic">${dialSvg(i, options.length)}<span class="kl">${esc(label)}</span><span class="kv">${esc(options[i])}</span></div>`;
}

async function applyObjectiveKnob(k: 'autonomia' | 'rigor' | 'presupuesto', nextIdx: number): Promise<void> {
  const path = S.project ? rutaDe(S.project) : null;
  if (!path) return;
  const pst = projectState(path);
  const wsKey = S.session ? `session:${S.session}` : null;
  focusedKnob = k;

  if (k === 'rigor') {
    const idx = Math.max(0, Math.min(2, nextIdx));
    const curIdx = RIGOR_INDEX[pst?.snap?.workspace.riskProfile ?? 'standard'] ?? 1;
    if (idx === curIdx) return;
    const nextProfile = RIGOR_KEYS[idx];
    const commit = async (reason: string) => {
      try {
        await engineering.setRiskProfile(path, nextProfile, reason, wsKey, 'user', null);
        await refreshProjectRealState(path, true);
        try { cue('registro'); } catch { /* ignore */ }
        toast(`Rigor · ${RIGOR_LABELS[idx]}`);
        requestAnimationFrame(() => document.querySelector<HTMLElement>('.cn-drawer [data-knob="rigor"]')?.focus({ preventScroll: true }));
      } catch (err) {
        toast(`No se pudo cambiar el rigor: ${String(err)}`);
      }
    };
    if (idx < curIdx) {
      window.openSheet(
        `Rebajar rigor a ${RIGOR_LABELS[idx]}`,
        `<div class="evo-plain"><p>Rebajar el rigor exige una razón auditable.</p><label class="e3-reason">Razón<textarea id="c6why" rows="2" placeholder="Por qué el riesgo real es menor…"></textarea></label></div>`,
        [
          { l: `Mantener ${RIGOR_LABELS[curIdx]}`, primary: true, fn: window.closeSheet },
          {
            l: 'Registrar y rebajar',
            ghost: true,
            fn: () => {
              const reason = document.querySelector<HTMLTextAreaElement>('#c6why')?.value.trim();
              if (!reason) { toast('Escribe la razón para continuar'); return; }
              window.closeSheet();
              void commit(reason);
            },
          },
        ],
      );
      return;
    }
    await commit(`Escalado a ${RIGOR_LABELS[idx]} desde la consola`);
    return;
  }

  const pol = pst?.policy;
  const curBudget = pol?.maxBudgetCents ?? null;
  const curAuto = autonomyIndex(pol ?? null);

  let allowOrdinaryChanges = pol?.allowOrdinaryChanges ?? false;
  let allowTests = pol?.allowTests ?? false;
  let requireApprovalForCritical = pol?.requireApprovalForCritical ?? true;
  let maxBudgetCents = curBudget;

  if (k === 'autonomia') {
    const idx = Math.max(0, Math.min(2, nextIdx));
    if (idx === curAuto) return;
    allowOrdinaryChanges = idx >= 1;
    allowTests = idx >= 1;
    requireApprovalForCritical = idx < 2;
  } else if (k === 'presupuesto') {
    const idx = Math.max(0, Math.min(3, nextIdx));
    if (idx === budgetIndex(curBudget)) return;
    maxBudgetCents = BUDGET_CENTS[idx];
  }

  try {
    await engineering.saveAutonomyPolicy({
      project: path,
      workspaceKey: wsKey,
      allowOrdinaryChanges,
      allowTests,
      requireApprovalForCritical,
      requireApprovalForScope: pol?.requireApprovalForScope ?? true,
      requireApprovalForDelivery: pol?.requireApprovalForDelivery ?? true,
      maxBudgetCents,
      paused: pol?.paused ?? false,
      actorKind: 'user',
      actorId: null as unknown as string,
    });
    await refreshProjectRealState(path, true);
    try { cue('registro'); } catch { /* ignore */ }
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.cn-drawer [data-knob="${k}"]`)?.focus({ preventScroll: true }));
  } catch (err) {
    toast(`No se pudo guardar la política: ${String(err)}`);
  }
}

function miniGauge(k: string, big = false): string {
  const p = PROVIDERS?.[k];
  if (!p) return '';
  const qSummary = p.quotaSummary as { status?: string; windows?: { usedPercent: number }[] } | undefined;
  const down = qSummary?.status === 'disconnected';
  const rawQuota = typeof p.quota === 'number' ? p.quota : qSummary?.windows?.[0]?.usedPercent ?? null;
  const unk = down || rawQuota == null || Number.isNaN(rawQuota);
  const q = unk ? 0 : Math.max(0, Math.min(100, Math.round(rawQuota)));
  const a = unk ? -60 : -60 + q * 1.2;
  const label = down ? 'no conectado' : unk ? 'no disponible' : `${q} %`;
  return `<span class="mg ${q >= 85 && !unk ? 'hot' : ''} ${unk ? 'unk' : ''} ${big ? 'big' : ''}" title="${esc(p.name)} · ${esc(label)}${p.period ? ' · ' + esc(p.period) : ''}"><svg viewBox="0 0 30 18" aria-hidden="true"><path d="M4 16 A12 12 0 0 1 26 16" class="mg-a"/><path d="M21.6 6.7 A12 12 0 0 1 26 16" class="mg-r"/><line x1="15" y1="16" x2="15" y2="6" class="mg-n" style="transform:rotate(${a}deg)"/></svg>${plogo(k)}<span class="num">${unk ? '—' : `${q}%`}</span>${big ? `<small>${esc(p.name)} · ${esc(label)}</small>` : ''}</span>`;
}

function activityMeters(big: boolean, pid: string | null): string {
  const live = runningSessions(pid);
  const rest = activeSessions(pid).filter((s) => s.kind !== 'pm' && ['perm', 'pause', 'block', 'fail'].includes(sessionStateOf(s)));
  const ag = [...live.map((s) => ({ s, live: true })), ...rest.map((s) => ({ s, live: false }))].slice(0, big ? 8 : 4);
  if (!ag.length) {
    return `<span class="act-none mono">${big ? 'Ningún agente en marcha en este proyecto' : 'REPOSO'}</span>`;
  }
  const cols = big ? 6 : 3;
  return ag.map(({ s, live: isLive }) => {
    const st = sessionStateOf(s);
    const seed = s.id ? s.id.charCodeAt(s.id.length - 1) : 1;
    const bars = Array.from({ length: cols }, (_, j) => {
      const d = (0.7 + ((seed + j * 7) % 9) / 10).toFixed(2);
      const h = (0.35 + ((s.id.length * 13 + j * 29) % 60) / 100).toFixed(2);
      return `<i style="--d:${d}s;--h:${h}"></i>`;
    }).join('');
    return `<button type="button" class="act-ch ${isLive ? 'live' : ''} zst-${esc(st)}" data-act="session" data-id="${esc(s.id)}" title="${esc(s.title)} · ${esc(STL[st] || st)}" aria-label="${esc(s.title)}: ${esc(STL[st] || st)}">${bars}${big ? `<span class="ac-l">${esc(s.wt || PROVIDERS?.[s.provider]?.name || s.provider)}</span>` : ''}</button>`;
  }).join('');
}

function realAlerts(): [string, string][] {
  const out: [string, string][] = [];
  if (!C6.online) out.push(['Sin conexión', 'Lo que usa red espera; lo local sigue']);
  const down = C6.health?.find((h) => h.connected === false && ['claude', 'codex'].includes(h.id));
  if (down) out.push([`${down.id === 'claude' ? 'Claude' : 'Codex'} desconectado`, 'Revisa Ajustes › Proveedores y Jev']);
  if (C6.autoPaused === true) out.push(['Automatizaciones detenidas', 'Nada nuevo empieza hasta reanudar']);
  return out;
}

function objectiveSummary(pid: string | null): {
  hasObj: boolean;
  code: string;
  title: string;
  stateLabel: string;
  led: 'run' | 'dec' | 'bad' | 'ok' | 'warn' | 'idle';
  detail: string;
  autoIdx: number;
  rigorIdx: number;
  runningCount: number;
  maxCap: number;
  budgetPct: number | null;
  budgetLabel: string | null;
  gateText: string | null;
} {
  const path = pid ? rutaDe(pid) : null;
  const pst = projectState(path);
  const work = activeWorkForSession();
  const snap = pst?.snap ?? null;
  const policy = pst?.policy ?? null;
  const gate = pst?.gate ?? null;

  const hasObj = !!(work || snap?.contract);
  const code = work ? `OBJ-${work.id}` : snap?.contract ? `ESP-${snap.contract.id}` : 'OBJETIVO';
  const title = work?.objective || snap?.contract?.title || '';

  const run = runningSessions(pid).length;
  const wait = waitingSessions(pid).length;
  const rigorIdx = RIGOR_INDEX[snap?.workspace.riskProfile ?? 'standard'] ?? 1;
  const autoIdx = autonomyIndex(policy);

  let stateLabel = 'REPOSO';
  let led: 'run' | 'dec' | 'bad' | 'ok' | 'warn' | 'idle' = 'idle';
  let detail = 'Sin actividad';

  if (C6.autoPaused === true || policy?.paused) {
    stateLabel = 'PAUSA';
    led = 'warn';
    detail = run > 0 ? `Detenido · ${run} termina su paso` : 'Detenido · nada nuevo empieza';
  } else if (run > 0) {
    stateLabel = 'EJECUCIÓN';
    led = 'run';
    detail = wait > 0 ? `${run} en marcha · ${wait} te ${wait === 1 ? 'espera' : 'esperan'}` : `${run} en marcha`;
  } else if (wait > 0) {
    stateLabel = 'AUTORIZACIÓN';
    led = 'dec';
    detail = `${wait} te ${wait === 1 ? 'espera' : 'esperan'}`;
  } else if (gate?.gateStatus === 'blocked') {
    stateLabel = 'BLOQUEO';
    led = 'bad';
    detail = gate.blockingReasons[0] || 'Gate bloqueado';
  } else if (gate?.deliverable) {
    stateLabel = 'LISTO';
    led = 'ok';
    detail = `${gate.counters.passed}/${gate.counters.totalCriteria} condiciones`;
  } else if (snap && !snap.activeRevision && snap.revisions.length > 0) {
    stateLabel = 'DEFINICIÓN';
    led = 'dec';
    detail = `R${snap.revisions[0].revisionNo} en borrador`;
  } else if (work?.state === 'review') {
    stateLabel = 'REVISIÓN';
    led = 'dec';
    detail = work.branch || 'Pendiente de revisión';
  }

  const maxCap = 6;
  const budgetPct = policy?.maxBudgetCents != null && policy.maxBudgetCents > 0 ? 0 : null;
  const budgetLabel = policy?.maxBudgetCents != null
    ? `Tope ${(policy.maxBudgetCents / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
    : null;
  const gateText = gate
    ? `${gate.counters.passed}/${gate.counters.totalCriteria}`
    : snap && snap.counters.totalCriteria > 0
      ? `0/${snap.counters.totalCriteria}`
      : null;

  return {
    hasObj,
    code,
    title,
    stateLabel,
    led,
    detail,
    autoIdx,
    rigorIdx,
    runningCount: run,
    maxCap,
    budgetPct,
    budgetLabel,
    gateText,
  };
}

function renderDrawer(z: DrawerZone6): string {
  const proj = PROJECTS.find((p: any) => p.id === S.project);
  const path = S.project ? rutaDe(S.project) : null;
  const pst = projectState(path);
  const halted = C6.autoPaused === true;
  let body = '';

  if (z === 'equipo') {
    const run = runningSessions();
    const healthRows = (C6.health ?? []).map((h) => {
      const ledCls = h.connected ? 'ok' : 'bad';
      return `<li><span class="led ${ledCls}" aria-hidden="true"></span>${esc(h.id)}${h.connected ? '' : ' · no conectado'}</li>`;
    }).join('');
    const runList = run.length
      ? `<ul class="dw-sess">${run.map((s) => `<li><button type="button" data-act="session" data-id="${esc(s.id)}">${window.stateShape ? window.stateShape('run') : ''}<b>${esc(s.kind === 'pm' ? 'Project Manager' : s.title)}</b><small>${esc(PROJECTS.find((p: any) => p.id === s.project)?.name || '')}</small></button></li>`).join('')}</ul>`
      : '<p class="sp-note">Ningún agente en marcha en este equipo.</p>';

    body = `<header><span class="cz-k">EQUIPO · ESTE ORDENADOR</span><span class="dim">Global · vale para todos los proyectos</span></header>
      <div class="dw-grid">
        <section><h6>Runtime</h6><ul class="cp-leds">
          <li><span class="led ${C6.online ? 'ok' : 'warn'}" aria-hidden="true"></span>Red${C6.online ? '' : ' · sin conexión'}</li>
          ${healthRows || '<li><span class="led idle" aria-hidden="true"></span>Proveedores · sin comprobar</li>'}
        </ul></section>
        <section><h6>Cuotas</h6><div class="cp-g">${['claude', 'codex', 'antigravity'].map((k) => miniGauge(k, true)).join('')}</div></section>
        <section class="span2"><h6>En marcha en todos los proyectos · ${run.length}</h6>${runList}</section>
        <section class="span2 dw-stop">
          <span class="led ${halted ? 'bad' : 'idle'}" aria-hidden="true"></span>
          <p class="sp-note"><b>${halted ? 'Detenido.' : 'Detener'}</b> · ${halted ? 'Las automatizaciones están en pausa. Lo que ya corría termina su paso.' : 'Pausa automatizaciones y nuevos efectos globales. No borra colas ni decisiones.'}</p>
        </section>
      </div>`;
  } else if (z === 'proyecto') {
    const ss = activeSessions(S.project).slice(0, 10);
    const autoStateText = C6.autoPaused === null ? 'No disponible' : C6.autoPaused ? 'En pausa' : 'Activas';
    body = `<header><span class="cz-k">PROYECTO · ${esc((proj?.name || 'SIN PROYECTO').toUpperCase())}</span><span class="dim">${esc(proj?.branch || proj?.path || '')}</span></header>
      <div class="dw-grid">
        <section class="span2"><h6>Actividad por agente</h6><div class="cp-meter">${activityMeters(true, S.project)}</div></section>
        <section><h6>Sesiones</h6>${ss.length
          ? `<ul class="dw-sess">${ss.map((s) => `<li><button type="button" data-act="session" data-id="${esc(s.id)}" class="${S.session === s.id ? 'on' : ''}">${window.stateShape ? window.stateShape(sessionStateOf(s)) : ''}<b>${esc(s.kind === 'pm' ? 'Project Manager' : s.title)}</b><small>${esc(STL[sessionStateOf(s)] || '')}</small></button></li>`).join('')}</ul>`
          : '<p class="sp-note">No hay sesiones activas en este proyecto.</p>'}</section>
        <section><h6>Automatizaciones</h6>
          ${C6.autoPaused === null
            ? '<p class="sp-note">Estado de automatizaciones no disponible.</p>'
            : `<button type="button" class="cn-auto ${C6.autoPaused ? 'off' : ''}" data-act="c6auto" role="switch" aria-checked="${!C6.autoPaused}"><span class="tg" aria-hidden="true"><i></i></span>${esc(autoStateText)}</button>`}
          <p class="sp-note">${halted ? 'En pausa global.' : 'Control de automatizaciones del proyecto.'}</p>
          <h6>Permiso del PM</h6><p class="mono">${esc(proj?.pm || 'No disponible')}</p>
        </section>
      </div>`;
  } else {
    const obj = objectiveSummary(S.project);
    if (obj.hasObj) {
      const rigorName = RIGOR_LABELS[obj.rigorIdx] ?? 'Estándar';
      const budIdx = budgetIndex(pst?.policy?.maxBudgetCents);
      const readTitle = focusedKnob === 'autonomia'
        ? `AUTONOMÍA · ${AUTO_LABELS[obj.autoIdx].toUpperCase()}`
        : focusedKnob === 'rigor'
          ? `RIGOR · ${RIGOR_LABELS[obj.rigorIdx].toUpperCase()}`
          : `PRESUPUESTO · ${BUDGET_LABELS[budIdx].toUpperCase()}`;
      const readDesc = focusedKnob === 'autonomia'
        ? AUTO_DESC[obj.autoIdx]
        : focusedKnob === 'rigor'
          ? RIGOR_DESC[obj.rigorIdx]
          : BUDGET_DESC[budIdx];
      body = `<header><span class="cz-k">OBJETIVO · ${esc(obj.code)} · ${esc(rigorName.toUpperCase())}</span><span class="dim">${esc(obj.title)}</span></header>
        <div class="dw-grid">
          <section class="span2 dw-knobs">
            <div class="cp-kr">
              ${interactiveKnob('autonomia', 'Autonomía', obj.autoIdx, AUTO_LABELS)}
              ${interactiveKnob('rigor', 'Rigor', obj.rigorIdx, RIGOR_LABELS)}
              <div class="e3-knob lg ro-card">${readOnlyKnob(Math.min(5, obj.runningCount), 6, `Capacidad · ${obj.runningCount} en marcha`)}<span class="kl">Capacidad</span><span class="kv">${obj.runningCount} en marcha</span></div>
              ${interactiveKnob('presupuesto', 'Presupuesto', budIdx, BUDGET_LABELS)}
            </div>
            <p class="lcd mono cp-read" aria-live="polite"><b>${esc(readTitle)}</b> ${esc(readDesc)}</p>
          </section>
          <section class="span2">
            <button type="button" class="lnk" data-act="abrirIngenieria">Abrir ingeniería y gate${obj.gateText ? ` · ${esc(obj.gateText)}` : ''}</button>
          </section>
        </div>`;
    } else {
      body = `<header><span class="cz-k">OBJETIVO</span></header>
        <p class="sp-note">Esta sesión no tiene objetivo ni contrato de ingeniería activo.${pst?.loading ? ' Consultando…' : ''}</p>
        ${S.project ? '<button type="button" class="btn sm" data-act="abrirIngenieria">Configurar en Ingeniería…</button>' : ''}`;
    }
  }
  return `<div class="cn-drawer dz-${z}" id="e3-drawer" role="dialog" aria-label="Cajón de la consola · ${esc(z)}">${body}</div>`;
}

export function renderConsoleHtml(): string {
  const proj = PROJECTS.find((p: any) => p.id === S.project);
  const path = S.project ? rutaDe(S.project) : null;
  if (path && !projectState(path)) void refreshProjectRealState(path);

  const allRun = runningSessions();
  const projRun = runningSessions(S.project);
  const waitN = waitingSessions().length;
  const attn = urgentInterventions();
  const al = realAlerts();
  const halted = C6.autoPaused === true;
  const obj = objectiveSummary(S.project);
  const d = C6.drawer;
  const decCount = projectDecisionCount(S.project);
  const hilosOn = !!S.hilos?.open && !S.lens?.open;

  const lampLabel = attn.length
    ? `${attn.length} ${attn.length === 1 ? 'intervención' : 'intervenciones'}`
    : 'Nada te espera';
  const lamp = `<button type="button" class="cn-attn ${attn.length ? 'on' : ''} ${al.length ? 'alert' : ''}" data-act="evopulso" aria-haspopup="dialog" aria-expanded="${PULSO.open}" aria-label="Pulso: ${esc(lampLabel)}" title="Pulso · ${esc(lampLabel)} · ⌘."><span class="lamp" aria-hidden="true"></span><span class="cn-at">${esc(lampLabel)}</span></button>`;

  const compact = C6.barra === 'cinta' || (C6.focus && S.dest === 'workbench');
  if (compact) {
    const seg = (z: DrawerZone6, txt: string) =>
      `<button type="button" class="ct-seg ${d === z ? 'on' : ''}" data-act="e3drawer" data-z="${z}" aria-expanded="${d === z}" aria-controls="e3-drawer">${txt}</button>`;
    const autoTxt = C6.autoPaused === null ? '' : ` · AUTO ${C6.autoPaused ? 'EN PAUSA' : 'ACTIVAS'}`;
    return `<footer class="e3-con cinta ${al.length ? 'has-alert' : ''} ${halted ? 'halted' : ''}" id="e3-console" role="region" aria-label="Consola">
      <div class="cn-row">
        <span class="cn-tape mono">
          ${seg('equipo', `${C6.online ? 'LOCAL' : 'SIN RED'} · ${allRun.length} EN MARCHA${halted ? ' · DETENIDO' : ''}`)}
          <i aria-hidden="true">▪</i>
          ${seg('proyecto', `${esc((proj?.name || 'PROYECTO').toUpperCase())} · ${projRun.length}${autoTxt}`)}
          <i aria-hidden="true">▪</i>
          ${seg('objetivo', obj.hasObj ? `${esc(obj.code)} · ${esc(obj.stateLabel)}${obj.gateText ? ` · ${esc(obj.gateText)}` : ''}` : 'SIN OBJETIVO')}
        </span>
        ${al.length ? `<span class="cn-alert" role="status"><span class="lamp" aria-hidden="true"></span><b>${esc(al[0][0])}</b></span>` : ''}
        <span class="grow"></span>
        ${C6.focus && C6.held.length ? `<span class="ct-held mono" title="Avisos retenidos por Focus">${C6.held.length} AVISO${C6.held.length > 1 ? 'S' : ''} EN ESPERA</span>` : ''}
        ${C6.focus && C6.autoPaused !== null ? `<button type="button" class="cz-stop sm ${halted ? 'on' : ''}" data-act="c6halt" aria-pressed="${halted}" aria-label="${halted ? 'Reanudar automatizaciones' : 'Detener nuevos efectos'}" title="${halted ? 'Reanudar' : 'Detener nuevos efectos'}">${icon('halt')}</button>` : ''}
        ${lamp}
      </div>${d ? renderDrawer(d) : ''}</footer>`;
  }

  const zb = (z: DrawerZone6, label: string, inner: string, cls = '') =>
    `<button type="button" class="cz cz-${z} ${d === z ? 'on' : ''} ${cls}" data-act="e3drawer" data-z="${z}" aria-expanded="${d === z}" aria-controls="e3-drawer" title="${esc(label)} · abrir su cajón"><span class="cz-k">${esc(label)}</span>${inner}</button>`;

  const gLed = !C6.online || C6.health?.some((h) => h.connected === false) ? 'warn' : 'ok';
  const autoBadge = C6.autoPaused === null
    ? ''
    : `<span class="cz-auto ${C6.autoPaused ? 'off' : ''}" title="Automatizaciones ${C6.autoPaused ? 'en pausa' : 'activas'}">AUTO</span>`;
  const stopBtn = C6.autoPaused === null
    ? ''
    : `<button type="button" class="cz-stop ${halted ? 'on' : ''}" data-act="c6halt" aria-pressed="${halted}" aria-label="${halted ? 'Reanudar automatizaciones' : 'Detener nuevos efectos'}" title="${halted ? 'Reanudar automatizaciones' : 'Detener nuevos efectos de automatizaciones'}">${icon('halt')}<span>${halted ? 'Detenido' : 'Detener'}</span></button>`;

  const capBars = Array.from({ length: obj.maxCap }, (_, j) =>
    `<i class="${j < obj.runningCount ? 'on live' : ''}"></i>`,
  ).join('');
  const budBar = obj.budgetPct != null
    ? `<span class="cz-bud ${obj.budgetPct > 0.85 ? 'hot' : ''}" title="${esc(obj.budgetLabel || '')}"><i style="--p:${obj.budgetPct.toFixed(3)}"></i></span>`
    : '';

  const objZone = obj.hasObj
    ? zb(
        'objetivo',
        obj.code,
        `<span class="led ${obj.led}" aria-hidden="true"></span>
         <span class="lcd mono st"><b>${esc(obj.stateLabel)}</b><em>${esc(obj.detail)}</em></span>
         ${readOnlyKnob(obj.autoIdx, 3, `Autonomía · ${AUTO_LABELS[obj.autoIdx]}`)}
         ${readOnlyKnob(obj.rigorIdx, 3, `Rigor · ${RIGOR_LABELS[obj.rigorIdx]}`)}
         <span class="cn-cap" aria-hidden="true">${capBars}</span>${budBar}`,
        `zst-${obj.led}`,
      )
    : `<button type="button" class="cz cz-objetivo cz-none ${d === 'objetivo' ? 'on' : ''}" data-act="e3drawer" data-z="objetivo" aria-expanded="${d === 'objetivo'}" aria-controls="e3-drawer"><span class="cz-k">OBJETIVO</span><span class="dim">Trabajo libre · sin política propia</span></button>`;

  return `<footer class="e3-con ${al.length ? 'has-alert' : ''} ${allRun.length ? 'busy' : ''} ${halted ? 'halted' : ''}" id="e3-console" role="region" aria-label="Consola">
    <div class="cn-row">
      ${zb('equipo', 'EQUIPO', `<span class="led ${gLed}" aria-hidden="true"></span><span class="lcd mono"><b>${pad2(allRun.length)}</b> EN MARCHA${waitN ? ` <em>· ${waitN} ESPERA${waitN > 1 ? 'N' : ''}</em>` : ''}</span><span class="cz-q">${['claude', 'codex', 'antigravity'].map((k) => miniGauge(k)).join('')}</span>`)}
      ${stopBtn}
      <span class="cz-sep" aria-hidden="true"></span>
      ${zb('proyecto', (proj?.name || 'PROYECTO').toUpperCase(), `<span class="cn-act">${activityMeters(false, S.project)}</span>${autoBadge}`)}
      <button type="button" class="cz-hilos ${hilosOn ? 'on' : ''}" data-act="hilostoggle" aria-pressed="${hilosOn}" aria-label="Hilos · ${decCount} ${decCount === 1 ? 'decisión pendiente' : 'decisiones pendientes'}, ${projRun.length} en curso" title="Hilos · ⌘⇧H">${icon('hilos')}<span>HILOS</span>${decCount ? `<b class="mono">${decCount}</b>` : ''}</button>
      <span class="cz-sep" aria-hidden="true"></span>
      ${objZone}
      <span class="grow"></span>
      ${al.length ? `<button type="button" class="cn-alert" data-act="e3drawer" data-z="equipo" role="status"><span class="lamp" aria-hidden="true"></span><b>${esc(al[0][0])}</b><span>${esc(al[0][1])}</span></button>` : ''}
      ${lamp}
    </div>${d ? renderDrawer(d) : ''}</footer>`;
}

function positionDrawer(): void {
  const dw = document.getElementById('e3-drawer');
  const con = document.getElementById('e3-console');
  if (!dw || !con || !C6.drawer) return;
  const trigger = con.querySelector<HTMLElement>(`.cz-${C6.drawer}, .ct-seg[data-z="${C6.drawer}"]`);
  const cr = con.getBoundingClientRect();
  const w = Math.min(dw.offsetWidth || 520, window.innerWidth - 24);
  const zl = trigger ? trigger.getBoundingClientRect().left - cr.left : 12;
  dw.style.left = `${Math.max(8, Math.min(cr.width - w - 8, zl))}px`;
}

export function toggleDrawer(z?: DrawerZone6): void {
  const target = z || C6.lastDrawer;
  if (S.attnOpen) S.attnOpen = false;
  C6.drawer = C6.drawer === target ? null : target;
  if (C6.drawer) {
    persistLastDrawer(target);
    if (target === 'equipo') void refreshGlobalRealState();
    const path = S.project ? rutaDe(S.project) : null;
    if (path) void refreshProjectRealState(path, true);
  }
  render();
  if (C6.drawer) {
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('#e3-drawer button, #e3-drawer [tabindex="0"]')?.focus({ preventScroll: true });
    });
  }
}

export function montarConsola(): void {
  window.renderStatus = () => renderConsoleHtml();

  ACT.e3drawer = (el) => {
    const z = (el?.dataset?.z as DrawerZone6 | undefined) || C6.lastDrawer;
    toggleDrawer(z);
  };
  ACT.e3console = () => toggleDrawer(C6.drawer || C6.lastDrawer);
  ACT.c6halt = () => { void toggleGlobalAutomations(); };
  ACT.c6auto = () => { void toggleGlobalAutomations(); };

  // Atajos: ⌃` alterna el último cajón, Esc cierra el cajón y devuelve el foco.
  addEventListener('keydown', (e) => {
    if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '`' || e.code === 'Backquote')) {
      e.preventDefault();
      toggleDrawer(C6.drawer || C6.lastDrawer);
      return;
    }
    if (e.key === 'Escape' && C6.drawer && !S.sheet && !S.menu && !S.palette) {
      e.preventDefault();
      const prev = C6.drawer;
      C6.drawer = null;
      render();
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`#e3-console .cz-${prev}, #e3-console .ct-seg[data-z="${prev}"]`)?.focus({ preventScroll: true });
      });
    }
  }, true);

  // Clic fuera del cajón lo cierra.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Element | null;
    if (!C6.drawer || t?.closest('#e3-drawer, .cz, .ct-seg, .sheet, .scrim, .v13-scrim, [role="dialog"]')) return;
    C6.drawer = null;
    render();
  }, true);

  // Abrir Atención cierra el cajón para no superponer diálogos.
  const prevAttn = ACT.attn;
  if (typeof prevAttn === 'function') {
    ACT.attn = (el, ev) => {
      if (C6.drawer) C6.drawer = null;
      prevAttn(el, ev);
      requestAnimationFrame(() => posicionarPanelNotificaciones());
    };
  }

  // Interacción de teclado, arrastre, clic y rueda para los mandos del cajón OBJETIVO.
  const currentKnobVal = (k: 'autonomia' | 'rigor' | 'presupuesto') => {
    const path = S.project ? rutaDe(S.project) : null;
    const pst = projectState(path);
    if (k === 'rigor') return RIGOR_INDEX[pst?.snap?.workspace.riskProfile ?? 'standard'] ?? 1;
    if (k === 'presupuesto') return budgetIndex(pst?.policy?.maxBudgetCents);
    return autonomyIndex(pst?.policy ?? null);
  };
  const knobMax = (k: 'autonomia' | 'rigor' | 'presupuesto') => (k === 'presupuesto' ? 4 : 3);

  addEventListener('keydown', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-knob]');
    if (!el) return;
    const k = el.dataset.knob as 'autonomia' | 'rigor' | 'presupuesto';
    const v = currentKnobVal(k);
    const delta = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as Record<string, number>)[e.key];
    if (delta) { e.preventDefault(); void applyObjectiveKnob(k, v + delta); }
    else if (e.key === 'Home') { e.preventDefault(); void applyObjectiveKnob(k, 0); }
    else if (e.key === 'End') { e.preventDefault(); void applyObjectiveKnob(k, knobMax(k) - 1); }
  });
  addEventListener('pointerdown', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-knob]');
    if (!el) return;
    const k = el.dataset.knob as 'autonomia' | 'rigor' | 'presupuesto';
    focusedKnob = k;
    knobDrag = { k, y: e.clientY, v: currentKnobVal(k), moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!knobDrag) return;
    const step = Math.round((knobDrag.y - e.clientY) / 22);
    if (step) {
      knobDrag.moved = true;
      const next = Math.max(0, Math.min(knobMax(knobDrag.k) - 1, knobDrag.v + step));
      if (next !== currentKnobVal(knobDrag.k)) void applyObjectiveKnob(knobDrag.k, next);
    }
  });
  addEventListener('pointerup', (e) => {
    if (!knobDrag) return;
    const d = knobDrag;
    knobDrag = null;
    if (!d.moved && (e.target as Element | null)?.closest?.('[data-knob]')) {
      const n = knobMax(d.k);
      void applyObjectiveKnob(d.k, (currentKnobVal(d.k) + (e.shiftKey ? -1 : 1) + n) % n);
    }
  });
  addEventListener('wheel', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-knob]');
    if (!el) return;
    e.preventDefault();
    const now = performance.now();
    if (now - knobWheelAt < 140) return;
    knobWheelAt = now;
    const k = el.dataset.knob as 'autonomia' | 'rigor' | 'presupuesto';
    void applyObjectiveKnob(k, currentKnobVal(k) + (e.deltaY < 0 ? 1 : -1));
  }, { passive: false });

  trasPintar(() => {
    syncContraluz6Dataset();
    positionDrawer();
  });
}
