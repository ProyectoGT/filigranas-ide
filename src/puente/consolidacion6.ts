// Fases 4 y 5 · Color semántico / AmbientField real + Consolidación de redundancias.
// - Retira Hilos, Terminales y la campana duplicada de la barra de título.
// - Renombra «Directa» a «Agente» en el compositor.
// - Ninguna vía de aceptar se salta el gate de aceptación de Ingeniería.
// - El fondo ambiental (AmbientField) solo se mueve con actividad real y descansa en reposo.
// - Calma prevalece siempre sobre Ritmo.
import { canAcceptCandidate } from '../engineeringView';
import {
  C6,
  currentTempo,
  projectState,
  runningSessions,
  syncContraluz6Dataset,
  type ProjectRealState,
} from './estado6';
import { trasPintar } from './ciclo';
import { rutaDe } from './modelo';

export type GateCheckResult =
  | { allowed: true }
  | { allowed: false; reason: string; passed: number; total: number };

/** Comprueba de forma determinista si se permite aceptar según el gate real del proyecto. */
export function checkGateBeforeAccept(pst: ProjectRealState | null): GateCheckResult {
  if (!pst?.snap?.contract) return { allowed: true };
  if (!pst.snap.activeRevision) {
    return {
      allowed: false,
      reason: 'El contrato de ingeniería no tiene baseline aprobada.',
      passed: 0,
      total: pst.snap.counters.totalCriteria,
    };
  }
  const gate = pst.gate;
  if (!gate) {
    return {
      allowed: false,
      reason: 'El gate de aceptación todavía no está evaluado para esta candidata.',
      passed: 0,
      total: pst.snap.counters.totalCriteria,
    };
  }
  const check = canAcceptCandidate(gate, false, '');
  if (!check.allowed) {
    return {
      allowed: false,
      reason: check.reason || 'El gate de aceptación está incompleto.',
      passed: gate.counters.passed,
      total: gate.counters.totalCriteria,
    };
  }
  return { allowed: true };
}

function stripTitlebarRedundancies(html: string): string {
  // Hilos se queda junto a Herramientas (decisión del usuario, 2026-12-06); también vive en la consola.
  return html
    .replace(/<button[^>]*data-act="traytoggle"[\s\S]*?<\/button>/, '')
    .replace(/<button[^>]*data-act="attn"[\s\S]*?<\/button>/, '');
}

function renameDirectaToAgente(html: string): string {
  return html
    .replace(/aria-label="Modo de trabajo: /g, 'aria-label="Tipo de sesión: ')
    .replace(/(<span class="cl-agent">)Directa(<\/span>)/g, '$1Agente$2')
    .replace(/(>\s*)Directa(\s*<\/span>)/g, '$1Agente$2');
}

function syncAmbientMotionWithRealActivity(): void {
  const running = runningSessions().length;
  const active = running > 0 && !S.calma && C6.autoPaused !== true;
  if (!active) {
    if (typeof window.ambStop === 'function') window.ambStop();
    if (typeof window.selvageStop === 'function') window.selvageStop();
  } else if (S.atmos === 'viva' && S.mx?.dyn) {
    if (typeof window.ambStart === 'function') window.ambStart();
  }
}

export function montarConsolidacion6(): void {
  // 1. Barra de título sin botones duplicados (Hilos, Terminales, campana).
  const prevTitlebar = window.renderTitlebar;
  if (typeof prevTitlebar === 'function') {
    window.renderTitlebar = function renderTitlebar6(L: any) {
      return stripTitlebarRedundancies(prevTitlebar(L));
    };
  }

  // 2. «Directa» → «Agente» en el compositor y en el menú de interlocutor.
  const prevComposer = window.renderComposer;
  if (typeof prevComposer === 'function') {
    window.renderComposer = function renderComposer6(s: any) {
      return renameDirectaToAgente(prevComposer(s));
    };
  }
  const prevOpenMenu = window.openMenu;
  if (typeof prevOpenMenu === 'function') {
    window.openMenu = function openMenu6(el: any, items: any[], opts?: any) {
      if (opts?.label === 'Interlocutor' && Array.isArray(items)) {
        items = items.map((it) => (it?.l === 'Sesión directa' ? { ...it, l: 'Agente' } : it));
      }
      return prevOpenMenu(el, items, opts);
    };
  }

  // 3. Ninguna vía de aceptar se salta el gate de aceptación.
  const prevAccept = ACT.accept;
  ACT.accept = (el, ev) => {
    const path = S.project ? rutaDe(S.project) : null;
    const pst = projectState(path);
    const gateCheck = checkGateBeforeAccept(pst);
    if (!gateCheck.allowed) {
      const countTxt = gateCheck.total > 0 ? ` (${gateCheck.passed}/${gateCheck.total} condiciones)` : '';
      toast(`No se puede aceptar todavía${countTxt} · ${gateCheck.reason}`);
      ACT.abrirIngenieria?.(el, ev);
      return;
    }
    prevAccept?.(el, ev);
  };

  // 4. Calma prevalece sobre Ritmo + AmbientField descansa en reposo.
  const prevCalma = ACT.calma;
  if (typeof prevCalma === 'function') {
    ACT.calma = (el, ev) => {
      prevCalma(el, ev);
      document.documentElement.dataset.tempo = currentTempo();
      syncAmbientMotionWithRealActivity();
    };
  }

  trasPintar(() => {
    syncContraluz6Dataset();
    syncAmbientMotionWithRealActivity();
  });
}
