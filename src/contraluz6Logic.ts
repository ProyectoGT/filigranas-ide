// Lógica pura y determinista de Contraluz VI (sin DOM ni IPC).
// Permite pruebas unitarias directas en Node con --experimental-strip-types.
import { canAcceptCandidate, type GateSummaryInput } from './engineeringView.ts';

export type ThemePref6 = 'sistema' | 'claro' | 'grafito' | 'negro';
export type DarkTone6 = 'grafito' | 'negro';
export type TempoPref6 = 'auto' | 'ceremonial' | 'instrumental';

export type FocusKeySpec = {
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
};

export type SearchEntry = [cat: string, label: string, synonyms: string];

export function normText(x: string): string {
  return x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Calma siempre prevalece sobre Ritmo. */
export function resolveTempo(
  calma: boolean,
  pref: TempoPref6,
  lastInput: 'pointer' | 'key',
): 'ceremonial' | 'instrumental' {
  if (calma) return 'instrumental';
  if (pref !== 'auto') return pref;
  return lastInput === 'key' ? 'instrumental' : 'ceremonial';
}

export function resolveThemeAndTone(
  themePref: string,
  darkTone: DarkTone6,
  systemDark: boolean,
): { theme: 'light' | 'dark'; tone: DarkTone6 | null } {
  const pref = themePref === 'oscuro' ? 'grafito' : themePref;
  const theme: 'light' | 'dark' =
    pref === 'claro' ? 'light'
      : pref === 'grafito' || pref === 'negro' ? 'dark'
        : systemDark ? 'dark' : 'light';
  const tone: DarkTone6 | null =
    theme !== 'dark' ? null
      : pref === 'negro' ? 'negro'
        : pref === 'grafito' ? 'grafito'
          : darkTone;
  return { theme, tone };
}

export function formatKeySpec(k: FocusKeySpec): string {
  const key = k.key === 'enter' ? '↩' : k.key.toUpperCase();
  return `${k.meta ? '⌘' : ''}${k.ctrl ? '⌃' : ''}${k.alt ? '⌥' : ''}${k.shift ? '⇧' : ''}${key}`;
}

export function matchKeySpec(
  e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key'>,
  k: FocusKeySpec,
): boolean {
  return !!e.metaKey === !!k.meta
    && !!e.ctrlKey === !!k.ctrl
    && !!e.altKey === !!k.alt
    && !!e.shiftKey === !!k.shift
    && e.key.toLowerCase() === k.key.toLowerCase();
}

const URGENT_TOAST_RE = /no se|falla|falló|error|agotad|detenid|permiso|bloquead|escribe|usa al menos|atajo|rechaz|inválid/i;

/** Decide si un aviso debe retenerse durante Focus o interrumpir inmediatamente. */
export function shouldHoldToastInFocus(
  inFocus: boolean,
  dest: string,
  text: string,
  opts?: Record<string, unknown> | (() => void),
): boolean {
  if (!inFocus || dest !== 'workbench') return false;
  if (typeof opts === 'function') return false;
  if (opts && (opts.undo || opts.urgent)) return false;
  return !URGENT_TOAST_RE.test(text);
}

/** Una sola pestaña no es elección; solo se muestran con 2 o más documentos abiertos. */
export function shouldShowToolTabs(tabs: unknown[] | null | undefined): boolean {
  return Array.isArray(tabs) && tabs.length >= 2;
}

/** Fase de solo lectura derivada determinísticamente del estado real de ingeniería/trabajo. */
export function computePhaseIndex(opts: {
  hasContract: boolean;
  hasActiveRevision: boolean;
  totalCriteria: number;
  running: number;
  gatePassed: number;
  gateTotal: number;
  gateDeliverable: boolean;
  workState?: 'active' | 'review' | 'finished' | null;
}): number {
  if (opts.workState === 'finished') return 5;
  if (opts.gateDeliverable || opts.workState === 'review') return 5;
  if (opts.gateTotal > 0 && opts.gatePassed > 0) return 4;
  if (opts.running > 0) return 3;
  if (opts.hasActiveRevision && opts.totalCriteria > 0) return 2;
  if (opts.hasContract) return 1;
  return 0;
}

export function computeAmbientState(opts: {
  halted: boolean;
  running: number;
  waiting: number;
  alerts: number;
}): 'halt' | 'wait' | 'run' | 'idle' {
  if (opts.halted) return 'halt';
  if ((opts.waiting > 0 || opts.alerts > 0) && opts.running === 0) return 'wait';
  if (opts.running > 0) return 'run';
  return 'idle';
}

export type GateCheckResult =
  | { allowed: true }
  | { allowed: false; reason: string; passed: number; total: number };

export function checkGateBeforeAccept(input: {
  hasContract: boolean;
  hasActiveRevision: boolean;
  totalCriteria: number;
  gate: GateSummaryInput | null;
} | null): GateCheckResult {
  if (!input || !input.hasContract) return { allowed: true };
  if (!input.hasActiveRevision) {
    return {
      allowed: false,
      reason: 'El contrato de ingeniería no tiene baseline aprobada.',
      passed: 0,
      total: input.totalCriteria,
    };
  }
  if (!input.gate) {
    return {
      allowed: false,
      reason: 'El gate de aceptación todavía no está evaluado para esta candidata.',
      passed: 0,
      total: input.totalCriteria,
    };
  }
  const check = canAcceptCandidate(input.gate, false, '');
  if (!check.allowed) {
    return {
      allowed: false,
      reason: check.reason || 'El gate de aceptación está incompleto.',
      passed: input.gate.counters.passed,
      total: input.gate.counters.totalCriteria,
    };
  }
  return { allowed: true };
}

export const SETTINGS_SEARCH_INDEX: SearchEntry[] = [
  ['apariencia', 'Tema', 'oscuro claro grafito negro modo apariencia color de fondo sistema'],
  ['apariencia', 'Densidad', 'filas compacta comoda espacio'],
  ['apariencia', 'Texto %', 'tamaño letra fuente zoom escala'],
  ['apariencia', 'Vidrio', 'transparencia translucidez'],
  ['apariencia', 'Grano', 'textura ruido'],
  ['apariencia', 'Color', 'semantico colores estados led'],
  ['movimiento', 'Calma', 'reducir movimiento animaciones accesibilidad quieto distracciones'],
  ['movimiento', 'Movimiento', 'intensidad animacion trama lanzadera'],
  ['movimiento', 'Atmósfera dinámica', 'atmosfera fondo trama ambiente respirar'],
  ['movimiento', 'Sonido', 'audio volumen silencio ruido'],
  ['movimiento', 'Laboratorio', 'probar gestos sonidos'],
  ['movimiento', 'Biblioteca de gestos', 'puntada bobina pliegue'],
  ['atajos', 'Focus', 'concentracion pantalla completa zen distracciones sesion larga'],
  ['atajos', 'Atajo de Focus', 'tecla combinacion shortcut'],
  ['atajos', 'Ritmo', 'transiciones animaciones ceremonial instrumental velocidad'],
  ['atajos', 'Composición adaptativa', 'adapta auto layout disposicion columnas'],
  ['atajos', 'Consola inferior', 'barra de estado cinta abajo'],
  ['atajos', 'Atajos de teclado', 'teclas shortcuts combinaciones'],
  ['proveedores', 'Claude', 'anthropic opus modelo'],
  ['proveedores', 'Codex', 'openai gpt'],
  ['proveedores', 'Antigravity', 'gemini google'],
  ['proveedores', 'Proveedores', 'credenciales llave token api key cuota uso limite'],
  ['proveedores', 'Jev', 'enrutamiento origen decision api reglas'],
  ['roles', 'Roles', 'project manager implementador auditor verificador diseñador larry pm'],
  ['roles', 'Reglas persistidas', 'permisos permitir siempre revocar'],
  ['roles', 'Automatizaciones', 'programadas cuota relevo pausar noche'],
  ['integraciones', 'Remote', 'movil telefono emparejar otro equipo'],
  ['integraciones', 'GitHub', 'pr checks ramas repositorio cuenta'],
  ['integraciones', 'Dokploy', 'desplegar despliegue servidor'],
  ['integraciones', 'Cloudflare', 'tunel red'],
  ['integraciones', 'Docker Sandboxes', 'aislamiento contenedor sandbox'],
  ['extensiones', 'Extensiones', 'skills plugins mcp capacidades'],
  ['datos', 'Copiar diagnóstico local', 'logs soporte errores informe privacidad'],
  ['acerca', 'Acerca de Filigranas', 'version actualizaciones canal polilla'],
];

const STOP_WORDS = new Set([
  'menos', 'mas', 'mucho', 'poco', 'quiero', 'que', 'con', 'sin',
  'los', 'las', 'del', 'para', 'por', 'una', 'uno', 'como', 'donde',
  'esta', 'cambiar', 'poner', 'quitar',
]);

const CAT_NAMES: Record<string, string> = {
  resumen: 'Resumen',
  apariencia: 'Aspecto',
  movimiento: 'Movimiento y sonido',
  atajos: 'Workspace y teclado',
  proveedores: 'Proveedores y Jev',
  roles: 'Equipo y permisos',
  integraciones: 'Conexiones',
  extensiones: 'Extensiones',
  datos: 'Privacidad y diagnóstico',
  acerca: 'Acerca de Filigranas',
};

/** Búsqueda con sinónimos y puntuación sobre el índice de Ajustes. */
export function searchSettings(query: string): SearchEntry[] {
  const words = normText(query).split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  if (!words.length) return [];
  const stem = (w: string) => w.replace(/(es|s)$/, '');
  return SETTINGS_SEARCH_INDEX
    .map((entry): [SearchEntry, number] => {
      const [cat, label, syn] = entry;
      const L = normText(label);
      const Y = normText(syn);
      const C = normText(CAT_NAMES[cat] || cat);
      const score = words.reduce((acc, w) => {
        const t = stem(w);
        return acc + (L.includes(t) ? 3 : Y.includes(t) ? 2 : C.includes(t) ? 1 : 0);
      }, 0);
      return [entry, score];
    })
    .filter(([, sc]) => sc >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([entry]) => entry);
}
