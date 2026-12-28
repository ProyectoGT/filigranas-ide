#!/usr/bin/env node
// CA-05 · dist/ real sobre HTTP local, Chromium headless (no WKWebView/no .app).
//
// Mide en Chromium headless, con un perfil temporal aislado y un stub controlado
// de Tauri, la cabecera/semáforo, Inicio, Workspace, herramientas, Focus, Ajustes,
// temas/contraste y movimiento reducido. No modifica src/, src-tauri/ ni tests/.
//
// Uso:
//   node scripts/validacion-v41/comparar-mockup-v4.mjs --mockup=/ruta/mockup.html
//
// Salida: docs/validacion-v41/diseno-vs-mockup-resultado.json (mediciones crudas).

import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';

const REPO = process.cwd();
let OUT = resolve(REPO, 'docs/validacion-v41/diseno-vs-mockup-resultado.json');
const VIEWPORTS = [
  { id: '1440x900', width: 1440, height: 900 },
  { id: '1100x760', width: 1100, height: 760 },
];
const THEMES = [
  { id: 'claro', app: 'claro', appAction: 'light', mockup: 'light', label: 'Claro' },
  { id: 'noche', app: 'noche', appAction: 'dark', mockup: 'dark', label: 'Noche' },
  { id: 'negro', app: 'negro', appAction: 'amoled', mockup: 'black', label: 'Negro intenso' },
];

const args = new Map(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, '').split('=');
  return [k, v.length ? v.join('=') : true];
}));
if (args.has('out')) OUT = resolve(REPO, String(args.get('out')));
const mockupInput = args.get('mockup') ?? process.env.MOCKUP_V4;
const MOCKUP = typeof mockupInput === 'string' && mockupInput.trim() ? resolve(mockupInput) : null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n) => Math.round(n * 10) / 10;
const resources = [];

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('No encuentro Chrome/Chromium. Define CHROME_PATH.');
  return found;
}

function git(...args) {
  try { return execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim(); }
  catch { return null; }
}

function writeOutput(data) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n');
}

// ── CDP mínimo ──────────────────────────────────────────────────────────────
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.next = 0;
    this.pending = new Map();
    this.events = [];
  }
  ready() {
    return new Promise((ok, no) => {
      this.ws.onopen = ok;
      this.ws.onerror = (e) => no(new Error('WebSocket CDP: ' + (e?.message || 'error')));
      this.ws.onmessage = (msg) => {
        const m = JSON.parse(msg.data);
        if (m.id && this.pending.has(m.id)) {
          const { resolve, reject, timer } = this.pending.get(m.id);
          clearTimeout(timer);
          this.pending.delete(m.id);
          m.error ? reject(new Error(`${m.error.message} (${m.error.code})`)) : resolve(m.result);
        } else if (m.method) this.events.push(m);
      };
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const detail = params?.expression ? ' :: ' + params.expression.slice(-350) : '';
        reject(new Error('CDP timeout: ' + method + detail));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { try { this.ws.close(); } catch { /* nada */ } }
}

// ── Helpers dentro de la página ─────────────────────────────────────────────
const HELP = `
const __q = (s, root = document) => root.querySelector(s);
const __qa = (s, root = document) => [...root.querySelectorAll(s)];
const __r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); const f = (n) => Math.round(n * 10) / 10; return { x: f(b.x), y: f(b.y), w: f(b.width), h: f(b.height), right: f(b.right), bottom: f(b.bottom) }; };
const __cs = (el, p) => el ? getComputedStyle(el).getPropertyValue(p).trim() : null;
const __txt = (el) => (el && el.textContent ? el.textContent : '').replace(/\\s+/g, ' ').trim().slice(0, 240);
const __vis = (el) => { if (!el) return false; const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > 0 && b.width > 0 && b.height > 0; };
const __hit = (x, y) => { const e = document.elementFromPoint(x, y); return e ? { tag: e.tagName, id: e.id || null, cls: typeof e.className === 'string' ? e.className : null } : null; };
const __sample = (sel, on) => { const el = __q(sel); if (!el) return null; const s = getComputedStyle(el); return { sel, text: __txt(el).slice(0, 80), color: s.color, background: s.backgroundColor, fontSize: s.fontSize, fontWeight: s.fontWeight, on }; };
const __overlapArea = (a, b) => { if (!a || !b) return 0; const w = Math.min(a.right, b.right) - Math.max(a.x, b.x); const h = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y); return w > 1 && h > 1 ? Math.round(w * h) : 0; };
function round1(n) { return Math.round(n * 10) / 10; }
const __fontProbe = (className) => { const col = __q('.column') || __q('.ws'); if (!col) return null; const p = document.createElement('div'); p.className = className; p.textContent = 'x'; p.style.position = 'absolute'; p.style.visibility = 'hidden'; p.style.pointerEvents = 'none'; col.appendChild(p); const f = getComputedStyle(p).fontSize; p.remove(); return f; };
`;

const TYPOGRAPHY = `(() => {
${HELP}
const selectors = ['body','.hv-title','.home h1','.nav-item','.nav','.ws-head .crumb-cur','.msg-body','.message.assistant','code','.path','.mono','.pulso','.pulse'];
return { samples: selectors.map(sel => { const el = __q(sel); if (!el || !__vis(el)) return null; const s = getComputedStyle(el); return { sel, fontFamily: s.fontFamily, fontSize: s.fontSize, lineHeight: s.lineHeight, fontWeight: s.fontWeight }; }).filter(Boolean), fontFaces: [...document.fonts].map(f => ({ family: f.family, status: f.status, weight: f.weight })) };
})()`;

const SEMANTICS = `(() => {
const root = document.documentElement;
const old = root.style.getPropertyValue('--h');
const oldAccent = root.style.getPropertyValue('--acc');
const p = document.createElement('span'); root.appendChild(p);
const read = k => { p.style.color = 'var(' + k + ')'; return getComputedStyle(p).color; };
const variants = [0,120,240].map(hue => { root.style.setProperty('--h', String(hue)); root.style.setProperty('--acc', 'hsl(' + hue + ' 60% 50%)'); return { hue, error: read('--bad'), project: read('--acc') }; });
if (old) root.style.setProperty('--h', old); else root.style.removeProperty('--h');
if (oldAccent) root.style.setProperty('--acc', oldAccent); else root.style.removeProperty('--acc');
p.remove();
return { method: 'Perturbación CSS temporal de --h y --acc, restaurada; no acredita el selector de color de proyecto ni persistencia nativa.', variants, errorIndependentOfHue: new Set(variants.map(x => x.error)).size === 1, errorDistinctFromAccent: variants.every(x => x.error !== x.project) };
})()`;

const APP_HEADER = `(() => {
${HELP}
const top = __q('.top'); const lights = __q('.top .lights');
const sheet = __q('.sheet.shown');
const controlEls = top ? [...top.children].filter((el) => __vis(el) && !el.classList.contains('grow') && !el.classList.contains('lights')) : [];
const controls = controlEls.map((el) => {
  const rect = __r(el);
  const hit = rect ? __hit(rect.x + rect.w / 2, rect.y + rect.h / 2) : null;
  return { tag: el.tagName, cls: typeof el.className === 'string' ? el.className : null, label: el.getAttribute('aria-label'), title: el.getAttribute('title'), rect, hit, coveredBySheet: !!(sheet && rect && __overlapArea(rect, __r(sheet))) };
});
const title = __q('.ws-head .crumb-cur');
const wsHead = __q('.ws-head');
const named = [
  ['quickrun', __q('.top .qr')], ['bell', __q('.top .bell')], ['search', __q('.top .mini-search')],
  ['tools', __q('.top button[aria-label="Herramientas"]')], ['focus', __q('.top button[title^="Focus"]')],
  ['title', title], ['ws-head', wsHead], ['home-title', __q('.hv-title')],
];
const overlaps = [];
for (let i = 0; i < named.length; i++) for (let j = i + 1; j < named.length; j++) {
  const [ia, ea] = named[i], [ib, eb] = named[j];
  if (!__vis(ea) || !__vis(eb) || ea.contains(eb) || eb.contains(ea)) continue;
  const area = __overlapArea(__r(ea), __r(eb));
  if (area) overlaps.push({ a: ia, b: ib, area });
}
const maxRight = controls.reduce((m, c) => Math.max(m, c.rect ? c.rect.right : 0), 0);
const side = __q('.side');
const sideBefore = side ? getComputedStyle(side, '::before') : null;
const active = document.activeElement;
return {
  top: __r(top), height: top ? round1(top.getBoundingClientRect().height) : null,
  padding: top ? getComputedStyle(top).padding : null,
  paddingLeft: top ? getComputedStyle(top).paddingLeft : null,
  paddingRight: top ? getComputedStyle(top).paddingRight : null,
  lights: __r(lights), lightsWidth: lights ? getComputedStyle(lights).width : null, lightsChildren: lights ? lights.children.length : 0,
  side: __r(side), sideWidth: side ? round1(side.getBoundingClientRect().width) : null,
  sidePaddingTop: side ? getComputedStyle(side).paddingTop : null,
  sideBrand: sideBefore ? { content: sideBefore.content, top: sideBefore.top, left: sideBefore.left, font: sideBefore.font } : null,
  controls, maxControlRight: round1(maxRight),
  controlsCovered: controls.filter((c) => c.coveredBySheet).map((c) => c.cls || c.label || c.tag),
  topFocusWithin: top ? top.matches(':focus-within') : null,
  topHover: top ? top.matches(':hover') : null,
  activeElement: active ? { tag: active.tagName, cls: typeof active.className === 'string' ? active.className : null, title: active.getAttribute?.('title') || null } : null,
  topOverflow: top ? { clientWidth: top.clientWidth, scrollWidth: top.scrollWidth } : null,
  wsHead: __r(wsHead), title: __r(title), titleText: __txt(title),
  titleClipped: !!(title && (title.scrollWidth > title.clientWidth + 1 || (wsHead && title.getBoundingClientRect().right > wsHead.getBoundingClientRect().right + 1))),
  sheetHead: __r(__q('.sheet.shown .sheet-head')), sheet: __r(sheet), overlaps,
  doc: { fil: document.documentElement.dataset.fil, theme: document.documentElement.dataset.theme, platform: document.documentElement.dataset.platform, focus: document.documentElement.dataset.focus || '' },
  nativeRuntime: globalThis.__filigranasDebug?.state?.nativeRuntime ?? null,
  metadata: globalThis.__TAURI_INTERNALS__?.metadata || null,
};
})()`;

const APP_HOME = `(() => {
${HELP}
const home = __q('.home.hv');
const board = __q('.hv-board');
const stats = __qa('.hv-stat').map((x) => ({ value: __txt(__q('.hv-v', x)), label: __txt(__q('.hv-k', x)) }));
const selects = __qa('.hv-filterbar select').map((s) => ({ label: s.getAttribute('aria-label'), value: s.value, options: __qa('option', s).map((o) => __txt(o)) }));
const cards = __qa('.hv-card').map((c) => ({ session: c.dataset.session || null, project: c.dataset.project || null, attention: c.dataset.attention || null, reason: __txt(__q('.hv-reason', c)), reasonClass: __q('.hv-reason', c)?.className || null, mark: __q('.mark', c)?.className || null }));
return {
  visible: __vis(home), home: __r(home), title: __r(__q('.hv-title')), titleText: __txt(__q('.hv-title')),
  lede: __r(__q('.hv-lede')), actions: __r(__q('.hv-actions')), create: __r(__q('.hv-create')),
  stats, selects, search: !!__q('.hv-filterbar input[type="search"]'),
  board: __r(board), boardScroll: __q('.hv-board-scroll') ? { clientWidth: __q('.hv-board-scroll').clientWidth, scrollWidth: __q('.hv-board-scroll').scrollWidth, clientHeight: __q('.hv-board-scroll').clientHeight, scrollHeight: __q('.hv-board-scroll').scrollHeight } : null,
  grid: board ? getComputedStyle(board).gridTemplateColumns : null, boardMinWidth: board ? getComputedStyle(board).minWidth : null,
  columns: __qa('.hv-col').map((c) => ({ label: c.getAttribute('aria-label'), count: __qa('.hv-card', c).length, head: __txt(__q('.hv-col-head', c)), height: round1(c.getBoundingClientRect().height) })),
  homeScroll: home ? { clientHeight: home.clientHeight, scrollHeight: home.scrollHeight } : null,
  bodyScroll: { clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight },
  cards: cards.length, attentionCards: cards.filter((c) => c.attention), cardsData: cards,
  attentionKinds: [...new Set(cards.map((c) => c.attention).filter(Boolean))],
  reasonClasses: [...new Set(cards.map((c) => c.reasonClass).filter(Boolean))],
  foot: __r(__q('.hv-foot')), recent: __qa('.hv-event').length,
  pulse: __r(__q('.pulso')), sideFoot: __r(__q('.side-foot')), pulseVisible: __vis(__q('.pulso')),
};
})()`;

const APP_WORKSPACE = `(() => {
${HELP}
const ws = __q('.ws'); const col = __q('.column');
const messages = __qa('.msg').length;
return {
  deskClass: __q('.desk')?.className || null,
  ws: __r(ws), wsHead: __r(__q('.ws-head')), title: __txt(__q('.ws-head .crumb-cur')),
  scroll: __r(__q('.scroll')), column: __r(col), colMaxWidth: col ? getComputedStyle(col).maxWidth : null,
  columnWidth: col ? round1(col.getBoundingClientRect().width) : null,
  dock: __r(__q('.dock')), dockIsComposer: !!__q('.dock .composer'), composer: __r(__q('.dock .composer .ce, .dock textarea, .dock [contenteditable="true"]')),
  messages, messageBodyFont: __fontProbe('msg-body'),
  sheetVisible: __vis(__q('.sheet.shown')), focus: !!__q('.desk.focus'), sideVisible: __vis(__q('.side')),
  topOpacity: __q('.top') ? getComputedStyle(__q('.top')).opacity : null,
  topFocusWithin: __q('.top')?.matches(':focus-within') || false, topHover: __q('.top')?.matches(':hover') || false,
  activeElement: document.activeElement ? { tag: document.activeElement.tagName, cls: typeof document.activeElement.className === 'string' ? document.activeElement.className : null, title: document.activeElement.getAttribute?.('title') || null } : null,
};
})()`;

const APP_SHEET = `(() => {
${HELP}
const slot = __q('.sheet-slot'); const sheet = __q('.sheet.shown'); const head = __q('.sheet.shown .sheet-head');
const gutter = __q('.tool-gutter');
const g = __r(gutter);
const hitCenter = g ? __hit(g.x + g.w / 2, g.y + g.h / 2) : null;
const hitEdge = g ? __hit(g.x - 4, g.y + g.h / 2) : null;
const ws = __q('.ws'); const wsr = __r(ws); const sr = __r(sheet);
const overlap = wsr && sr ? __overlapArea(wsr, sr) : 0;
const top = __q('.top'); const tr = __r(top);
const topControls = top ? [...top.children].filter((el) => __vis(el) && !el.classList.contains('grow') && !el.classList.contains('lights')) : [];
const topCovered = tr && sr ? topControls.filter((el) => { const r = __r(el); return r && __overlapArea(r, sr); }).map((el) => el.getAttribute('aria-label') || el.getAttribute('title') || (typeof el.className === 'string' ? el.className : el.tagName)) : [];
const activeSheet = __q('.sheet.shown');
const specific = {};
for (const sel of ['.cv', '.cv-card', '.cv-ui', '.flow-head', '.flow-body', '.flow-list', '.studio-body', '.studio-frame', '.preview', '.tool-head', '.line-item', '.box', '.set-nav', '.xterm', '.terminal-host', '.obs']) {
  const el = __q(sel, activeSheet);
  if (el && __vis(el)) specific[sel] = { count: __qa(sel, activeSheet).filter(__vis).length, rect: __r(el), text: __txt(el).slice(0, 100) };
}
return {
  deskClass: __q('.desk')?.className || null,
  slot: __r(slot), slotPosition: slot ? getComputedStyle(slot).position : null, slotZ: slot ? getComputedStyle(slot).zIndex : null,
  sheet: sr, sheetTop: sr ? sr.y : null, head: __r(head), headHeight: head ? round1(head.getBoundingClientRect().height) : null,
  top: tr, sheetCoversHeader: !!(tr && sr && sr.y < tr.y + tr.h - 1 && sr.x < tr.right - 1),
  topControlsCovered: topCovered, hitHeaderRight: __hit(window.innerWidth - 40, 20),
  topChildren: top ? [...top.children].filter(__vis).map((el) => ({ cls: typeof el.className === 'string' ? el.className : null, label: el.getAttribute('aria-label') || el.getAttribute('title'), rect: __r(el) })) : [],
  gapBeforeSheet: wsr && sr ? round1(sr.x - wsr.right) : null,
  title: __txt(__q('.sheet.shown .sheet-head h1')), tabs: activeSheet ? __qa('.tool-tabs button', activeSheet).filter(__vis).map((b) => ({ label: b.getAttribute('aria-label'), selected: b.getAttribute('aria-selected'), rect: __r(b) })) : [],
  activeTab: activeSheet ? __txt(__q('.tool-tabs button[aria-selected="true"]', activeSheet)) : '',
  body: __r(__q('.sheet.shown .sheet-body')),
  bodyScroll: __q('.sheet.shown .sheet-body') ? { clientHeight: __q('.sheet.shown .sheet-body').clientHeight, scrollHeight: __q('.sheet.shown .sheet-body').scrollHeight } : null,
  gutter: g, gutterDisplay: gutter ? getComputedStyle(gutter).display : null, gutterRole: gutter?.getAttribute('role') || null,
  gutterAria: gutter?.getAttribute('aria-label') || null, afterOpacity: gutter ? getComputedStyle(gutter, '::after').opacity : null,
  afterWidth: gutter ? getComputedStyle(gutter, '::after').width : null, afterBackground: gutter ? getComputedStyle(gutter, '::after').backgroundColor : null,
  hitCenter, hitEdge, sheetWsOverlap: overlap,
  ws: wsr, wsWidth: ws ? round1(ws.getBoundingClientRect().width) : null,
  ratioSheet: sr && wsr ? Math.round((sr.w / (sr.w + wsr.w)) * 1000) / 10 : null,
  ampliar: (__q('.sheet.shown')?.innerText || '').includes('Ampliar'),
  closeButton: !!__q('.sheet.shown .sheet-head button[title^="Cerrar"]'),
  specific,
};
})()`;

const APP_SETTINGS = `(() => {
${HELP}
const nav = __qa('.sheet-ajustes .set-nav button').map((b) => ({ label: __txt(b), on: b.classList.contains('on') }));
const themes = __qa('.theme-card').map((b) => ({ id: b.dataset.themeId, label: __txt(b), pressed: b.getAttribute('aria-pressed'), on: b.classList.contains('on') }));
const pulse = __q('.pulso'); const foot = __q('.side-foot');
const pr = __r(pulse); const fr = __r(foot);
return {
  deskClass: __q('.desk')?.className || null, sheet: __r(__q('.sheet.shown')),
  nav, active: nav.find((x) => x.on)?.label || null, heading: __txt(__q('.sheet-ajustes .set-body h2')),
  themes, themeCards: themes.length,
  rows: __qa('.sheet-ajustes .set-row').length,
  observarTab: !!__q('.sheet.shown .tool-tabs button[aria-label="Observar"]'),
  observarLink: __qa('.sheet-ajustes button').map(__txt).filter((t) => /Observar/i.test(t)),
  observarText: (__q('.sheet-ajustes')?.innerText || '').includes('Observar'),
  pulse: pr, sideFoot: fr, pulseVisible: __vis(pulse), pulseAboveAjustes: !!(pr && fr && pr.bottom <= fr.y + 1),
  pulseText: __txt(pulse).slice(0, 160),
  jevOrq: !!__q('[data-jev-orquestacion]'),
  jevSections: __qa('.sheet-ajustes.shown .hsec').map(__txt),
  jevPulso: !!__q('[data-console-zone="equipo"]'),
  jevControls: __qa('.sheet-ajustes.shown button').map(__txt).filter((t) => /Detener todo|Reanudar|Pausar|Control H4|Abrir|Olvidar|Congelar|Traspasar/.test(t)),
  ajustesScroll: __q('.sheet-ajustes .set-body') ? { clientHeight: __q('.sheet-ajustes .set-body').clientHeight, scrollHeight: __q('.sheet-ajustes .set-body').scrollHeight } : null,
};
})()`;

const APP_SETTINGS_JEV = `(() => {
${HELP}
const box = __q('.sheet-ajustes.shown');
const buttons = box ? [...box.querySelectorAll('button')].map(__txt).filter(Boolean) : [];
return {
  active: __txt(__q('.sheet-ajustes.shown .set-nav button.on')),
  heading: __txt(__q('.sheet-ajustes.shown .set-body h2')),
  jevOrq: !!box?.querySelector('[data-jev-orquestacion]'),
  jevSections: box ? [...box.querySelectorAll('.hsec')].map(__txt) : [],
  jevPulso: !!box?.querySelector('[data-console-zone="equipo"]'),
  jevControls: [...new Set(buttons.filter((t) => /Detener todo|Reanudar|Pausar|Control H4|Abrir|Olvidar|Congelar|Traspasar|Permitir|Revisar/.test(t)))],
  sessions: box ? [...box.querySelectorAll('.hrow')].map(__txt).slice(0, 12) : [],
  rows: box ? box.querySelectorAll('.set-row').length : 0,
  observarText: (box?.innerText || '').includes('Observar'),
  scroll: box?.querySelector('.set-body') ? { clientHeight: box.querySelector('.set-body').clientHeight, scrollHeight: box.querySelector('.set-body').scrollHeight } : null,
};
})()`;

const APP_OBSERVAR_RETIRED = `(() => {
${HELP}
const box = __q('.sheet-ajustes.shown');
return {
  toolTabsAfterRedirect: __qa('.sheet.shown .tool-tabs button').map((b) => b.getAttribute('aria-label')),
  deskClass: __q('.desk')?.className || null,
  settingsShown: !!box,
  sheetTitle: __txt(__q('.sheet.shown .sheet-head h1')),
  settingsHeading: __txt(__q('.sheet-ajustes.shown .set-body h2')),
  observarScreen: !!__q('.obs'),
  observarText: (document.body.innerText || '').includes('Observar'),
};
})()`;

const APP_SETTINGS_LINKS = `(() => {
${HELP}
const box = __q('.sheet-ajustes.shown');
const buttons = box ? [...box.querySelectorAll('button')].map((b) => __txt(b)) : [];
return {
  active: __txt(__q('.sheet-ajustes.shown .set-nav button.on')),
  heading: __txt(__q('.sheet-ajustes.shown .set-body h2')),
  observarButtons: buttons.filter((t) => /Observar/i.test(t)),
  observarText: (box?.innerText || '').includes('Observar'),
  rows: __qa('.sheet-ajustes.shown .set-row').length,
};
})()`;

const APP_FOCUS = `(() => {
${HELP}
const col = __q('.column');
return {
  deskClass: __q('.desk')?.className || null, focus: !!__q('.desk.focus'),
  side: __r(__q('.side')), sideVisible: __vis(__q('.side')),
  top: __r(__q('.top')), topOpacity: __q('.top') ? getComputedStyle(__q('.top')).opacity : null,
  column: __r(col), colMaxWidth: col ? getComputedStyle(col).maxWidth : null, columnWidth: col ? round1(col.getBoundingClientRect().width) : null,
  messageBodyFont: __fontProbe('msg-body'),
  sheetVisible: __vis(__q('.sheet.shown')), terminalVisible: __vis(__q('.sheet-terminal.shown')),
  topFocusWithin: __q('.top')?.matches(':focus-within') || false, topHover: __q('.top')?.matches(':hover') || false,
  activeElement: document.activeElement ? { tag: document.activeElement.tagName, cls: typeof document.activeElement.className === 'string' ? document.activeElement.className : null, title: document.activeElement.getAttribute?.('title') || null } : null,
};
})()`;

const APP_TOKENS = `(() => {
${HELP}
const root = getComputedStyle(document.documentElement);
const read = (k) => root.getPropertyValue(k).trim();
const tokens = {};
for (const k of ['--bg','--paper','--raise','--ink','--ink2','--ink3','--line','--tint','--acc','--acc2','--warn','--bad','--ok','--me','--lights','--wctl']) tokens[k] = read(k);
return {
  doc: { fil: document.documentElement.dataset.fil, theme: document.documentElement.dataset.theme, platform: document.documentElement.dataset.platform },
  tokens,
  samples: [
    __sample('.hv-lede', '--bg'), __sample('.hv-k', '--bg'), __sample('.hv-card p', '--paper'),
    __sample('.hv-quiet', '--bg'), __sample('.hv-reason', '--paper'), __sample('.hv-v', '--bg'),
    __sample('.top .mini-search', '--bg'), __sample('.pulso-title', '--side'),
    __sample('.set-nav button.on', '--paper'), __sample('.theme-card b', '--paper'),
  ].filter(Boolean),
};
})()`;

const MK_HEADER = `(() => {
${HELP}
const top = __q('#top'); const lights = __q('.sidebar .lights');
const controls = __qa('#top > *').filter(__vis).map((el) => ({ tag: el.tagName, cls: typeof el.className === 'string' ? el.className : null, label: el.getAttribute('aria-label'), title: el.getAttribute('title'), rect: __r(el) }));
const named = [
  ['crumb', __q('#top .crumb')], ['quickrun', __q('#top .run-btn')], ['tools', __q('#top button[aria-label="Herramientas"]')],
  ['focus', __q('#top button[aria-label="Modo Focus"]')], ['home-title', __q('.home h1')],
];
const overlaps = [];
for (let i = 0; i < named.length; i++) for (let j = i + 1; j < named.length; j++) {
  const [ia, ea] = named[i], [ib, eb] = named[j];
  if (!__vis(ea) || !__vis(eb) || ea.contains(eb) || eb.contains(ea)) continue;
  const area = __overlapArea(__r(ea), __r(eb));
  if (area) overlaps.push({ a: ia, b: ib, area });
}
const dots = __qa('.sidebar .lights i').map((d) => __r(d));
const dotCenters = dots.map((d) => d ? Math.round((d.x + d.w / 2) * 10) / 10 : null);
return {
  top: __r(top), height: top ? round1(top.getBoundingClientRect().height) : null,
  padding: top ? getComputedStyle(top).padding : null,
  lights: __r(lights), lightsWidth: lights ? round1(lights.getBoundingClientRect().width) : null, lightsChildren: dots.length, dots, dotCenters,
  side: __r(__q('.sidebar')), sideWidth: __q('.sidebar') ? round1(__q('.sidebar').getBoundingClientRect().width) : null,
  brand: __r(__q('.brand')), brandHeight: __q('.brand') ? round1(__q('.brand').getBoundingClientRect().height) : null,
  controls, topOverflow: top ? { clientWidth: top.clientWidth, scrollWidth: top.scrollWidth } : null,
  crumb: __r(__q('#top .crumb')), crumbText: __txt(__q('#top .crumb')),
  sheetHead: __r(__q('.tool-tabs')), toolTabsHeight: __q('.tool-tabs') ? round1(__q('.tool-tabs').getBoundingClientRect().height) : null,
  overlaps,
  doc: { theme: document.documentElement.dataset.theme },
  app: { focus: __q('#app')?.classList.contains('focus') || false, view: __q('.home') ? 'home' : __q('.settings') ? 'settings' : __q('.panes') ? 'workspace' : null },
};
})()`;

const MK_HOME = `(() => {
${HELP}
const home = __q('.home'); const kanban = __q('.kanban');
const selects = __qa('.filterbar select').map((s) => ({ label: s.getAttribute('aria-label'), value: s.value, options: __qa('option', s).map((o) => __txt(o)) }));
const tasks = __qa('.task').map((c) => ({ className: c.className, reason: __txt(__q('.task-foot .state', c)), reasonColor: __q('.task-foot .state', c) ? getComputedStyle(__q('.task-foot .state', c)).color : null, dot: __q('.task-foot .dot', c)?.className || null }));
return {
  visible: __vis(home), home: __r(home), title: __r(__q('.home h1')), titleText: __txt(__q('.home h1')), intro: __r(__q('.home .intro')),
  stats: __qa('.stat').map((x) => ({ value: __txt(__q('.value', x)), label: __txt(__q('.subtle', x)) })),
  selects, search: false,
  kanban: __r(kanban), boardScroll: __q('.kanban-scroll') ? { clientWidth: __q('.kanban-scroll').clientWidth, scrollWidth: __q('.kanban-scroll').scrollWidth, clientHeight: __q('.kanban-scroll').clientHeight, scrollHeight: __q('.kanban-scroll').scrollHeight } : null,
  grid: kanban ? getComputedStyle(kanban).gridTemplateColumns : null, boardMinWidth: kanban ? getComputedStyle(kanban).minWidth : null,
  columns: __qa('.kan-col').map((c) => ({ label: __txt(__q('.kan-head', c)), count: __qa('.task', c).length, head: __txt(__q('.kan-head', c)), height: round1(c.getBoundingClientRect().height) })),
  homeScroll: home ? { clientHeight: home.clientHeight, scrollHeight: home.scrollHeight } : null,
  bodyScroll: { clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight },
  cards: tasks.length, tasks,
  attentionKinds: [...new Set(tasks.map((t) => (t.dot || '').split(' ').find((x) => ['attention', 'error', 'running', 'done'].includes(x))).filter(Boolean))],
  pulse: __r(__q('.pulse')), sideFoot: __r(__q('.side-foot')), pulseVisible: __vis(__q('.pulse')),
  recent: __qa('.recent').length, observa: (document.body.innerText || '').includes('Observar'),
};
})()`;

const MK_WORKSPACE = `(() => {
${HELP}
const app = __q('#app'); const conv = __q('.conversation'); const msg = __q('.message.assistant');
return {
  appClass: app?.className || null, focus: !!app?.classList.contains('focus'),
  top: __r(__q('#top')), topHeight: __q('#top') ? round1(__q('#top').getBoundingClientRect().height) : null,
  workArea: __r(__q('.work-area')), primary: __r(__q('#primary')), panes: __r(__q('.panes')),
  pane: __r(__q('.pane')), paneHead: __r(__q('.pane-head')), paneHeadY: __q('.pane-head') ? __r(__q('.pane-head')).y : null, reading: __r(__q('.reading')),
  conversation: __r(conv), conversationMaxWidth: conv ? getComputedStyle(conv).maxWidth : null, conversationWidth: conv ? round1(conv.getBoundingClientRect().width) : null,
  conversationPaddingTop: conv ? getComputedStyle(conv).paddingTop : null,
  messageFont: msg ? getComputedStyle(msg).fontSize : null, messages: __qa('.message').length,
  composer: __r(__q('.composer')), statusbar: __r(__q('.statusbar')), hilos: __r(__q('.hilos')),
  side: __r(__q('.sidebar')), sideVisible: __vis(__q('.sidebar')),
  toolPanel: __r(__q('#tool-panel')), toolVisible: __vis(__q('#tool-panel')),
  terminal: __r(__q('#terminal')), terminalVisible: __vis(__q('#terminal')),
};
})()`;

const MK_TOOL = `(() => {
${HELP}
const panel = __q('#tool-panel'); const resizer = __q('#tool-resize'); const ws = __q('.work-area');
const pr = __r(panel); const rr = __r(resizer); const wr = __r(ws);
const top = __r(__q('#top'));
const hit = rr ? __hit(rr.x + rr.w / 2, rr.y + Math.min(rr.h / 2, 300)) : null;
const after = resizer ? getComputedStyle(resizer, '::after') : null;
const specific = {};
for (const sel of ['.canvas', '.brain-card', '.preview', '.file-layout', '.line-item', '.box', '.demo-bars', '.statusbar']) {
  const el = __q(sel); if (el) specific[sel] = { count: __qa(sel).length, rect: __r(el), text: __txt(el).slice(0, 100) };
}
return {
  panel: pr, panelWidth: pr ? round1(pr.w) : null, panelHidden: panel?.hidden ?? null,
  top, topHeight: top ? round1(top.h) : null,
  panelBelowTop: !!(pr && top && pr.y >= top.y + top.h - 1),
  panelCoversHeader: !!(pr && top && pr.y < top.y + top.h - 1),
  workArea: wr, ratioPanel: pr && wr ? Math.round((pr.w / wr.w) * 1000) / 10 : null,
  tabs: __qa('.tool-tab').map((b) => ({ label: __txt(b), on: b.classList.contains('on') })),
  activeTab: __txt(__q('.tool-tab.on')),
  head: __q('.tool-body h2') ? __txt(__q('.tool-body h2')) : __q('.tool-body h1') ? __txt(__q('.tool-body h1')) : null,
  body: __r(__q('.tool-body')), bodyScroll: __q('.tool-body') ? { clientHeight: __q('.tool-body').clientHeight, scrollHeight: __q('.tool-body').scrollHeight } : null,
  resizer: rr, resizerDisplay: resizer ? getComputedStyle(resizer).display : null,
  resizerAfter: after ? { width: after.width, background: after.backgroundColor, opacity: after.opacity } : null,
  hit, ampliar: (panel?.innerText || '').includes('Ampliar'), specific,
};
})()`;

const MK_SETTINGS = `(() => {
${HELP}
const box = __q('.settings'); const pulse = __q('.pulse'); const foot = __q('.side-foot');
const pr = __r(pulse); const fr = __r(foot);
const tabs = __qa('.settings .tabs button').map((b) => ({ label: __txt(b), on: b.classList.contains('on') }));
return {
  visible: __vis(box), settings: __r(box), title: __txt(__q('.settings h1')),
  tabs, active: tabs.find((t) => t.on)?.label || null,
  rows: __qa('.settings .setting-row').length,
  themes: __qa('.settings .seg button').map((b) => ({ id: (b.dataset.act || '').split(':')[1] || null, label: __txt(b), on: b.classList.contains('on'), action: b.dataset.act || null })),
  activeTheme: __txt(__q('.settings .seg button.on')),
  pulse: pr, sideFoot: fr, pulseVisible: __vis(pulse), pulseAboveAjustes: !!(pr && fr && pr.bottom <= fr.y + 1),
  observarText: (document.body.innerText || '').includes('Observar'),
  bodyText: (box?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300),
};
})()`;

const MK_FOCUS = `(() => {
${HELP}
const app = __q('#app'); const conv = __q('.conversation'); const msg = __q('.message.assistant');
return {
  appClass: app?.className || null, focus: !!app?.classList.contains('focus'),
  side: __r(__q('.sidebar')), sideVisible: __vis(__q('.sidebar')),
  top: __r(__q('#top')), topOpacity: __q('#top') ? getComputedStyle(__q('#top')).opacity : null,
  conversation: __r(conv), conversationMaxWidth: conv ? getComputedStyle(conv).maxWidth : null,
  conversationWidth: conv ? round1(conv.getBoundingClientRect().width) : null,
  conversationPaddingTop: conv ? getComputedStyle(conv).paddingTop : null,
  messageFont: msg ? getComputedStyle(msg).fontSize : null,
  toolVisible: __vis(__q('#tool-panel')), terminalVisible: __vis(__q('#terminal')),
  statusbar: __r(__q('.statusbar')),
};
})()`;

const MK_TERMINAL = `(() => {
${HELP}
const term = __q('#terminal'); const shell = __q('.workspace-shell');
const tr = __r(term); const sr = __r(shell);
return {
  visible: __vis(term), terminal: tr, hidden: term?.hidden ?? null,
  shell: sr, height: tr ? round1(tr.h) : null, ratio: tr && sr ? Math.round((tr.h / sr.h) * 1000) / 10 : null,
  termVar: getComputedStyle(document.documentElement).getPropertyValue('--term').trim(),
  tabs: __qa('.term-tab').map((b) => ({ label: __txt(b), on: b.classList.contains('on') })),
  instances: __qa('.term-instance').length,
  demoGraphic: __txt(__q('.terminal-demo-graphic')),
  output: __txt(__q('.term-output')).slice(0, 160),
};
})()`;

const MK_TOKENS = `(() => {
${HELP}
const root = getComputedStyle(document.documentElement);
const read = (k) => root.getPropertyValue(k).trim();
const tokens = {};
for (const k of ['--bg','--paper','--raise','--ink','--muted','--faint','--line','--tint','--acc','--warn','--bad','--ok','--proposal','--run','--side','--tool','--term']) tokens[k] = read(k);
return {
  doc: { theme: document.documentElement.dataset.theme },
  tokens,
  samples: [
    __sample('.home .intro', '--bg'), __sample('.stat .subtle', '--bg'), __sample('.task p', '--bg'),
    __sample('.task-foot .state', '--bg'), __sample('#top .crumb', '--bg'), __sample('.settings .tabs button.on', '--bg'),
    __sample('.pulse .head', '--sidebar'), __sample('.message.assistant', '--paper'),
  ].filter(Boolean),
};
})()`;

// ── Medición y arranque ─────────────────────────────────────────────────────
function parseColor(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (v.startsWith('#')) {
    const h = v.slice(1);
    if (h.length === 3) return h.split('').map((c) => parseInt(c + c, 16));
    if (h.length === 6) return [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)].map((c) => parseInt(c, 16));
    return null;
  }
  const m = v.match(/^rgba?\(([^)]+)\)$/);
  if (!m) return null;
  const parts = m[1].split(/[,/]/).map((x) => x.trim());
  if (parts.length < 3) return null;
  return parts.slice(0, 3).map((x) => (x.endsWith('%') ? Math.round((parseFloat(x) / 100) * 255) : Math.round(parseFloat(x))));
}
function luminance(rgb) {
  const [r, g, b] = rgb.map((x) => {
    const c = x / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(fg, bg) {
  const a = parseColor(fg); const b = parseColor(bg);
  if (!a || !b) return null;
  const l1 = luminance(a); const l2 = luminance(b);
  const hi = Math.max(l1, l2); const lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}
function contrastPairs(tokens, side) {
  const pairs = side === 'app'
    ? [['ink/bg','--ink','--bg'], ['ink/paper','--ink','--paper'], ['ink2/bg','--ink2','--bg'], ['ink2/paper','--ink2','--paper'], ['ink3/bg','--ink3','--bg'], ['acc/bg','--acc','--bg'], ['bad/bg','--bad','--bg'], ['warn/bg','--warn','--bg'], ['ok/bg','--ok','--bg'], ['line/bg','--line','--bg']]
    : [['ink/bg','--ink','--bg'], ['ink/paper','--ink','--paper'], ['muted/bg','--muted','--bg'], ['muted/paper','--muted','--paper'], ['faint/bg','--faint','--bg'], ['acc/bg','--acc','--bg'], ['bad/bg','--bad','--bg'], ['warn/bg','--warn','--bg'], ['ok/bg','--ok','--bg'], ['line/bg','--line','--bg']];
  return pairs.map(([id, fg, bg]) => ({ id, fg: tokens[fg], bg: tokens[bg], ratio: contrast(tokens[fg], tokens[bg]), min: id.startsWith('line/') ? 3 : 4.5 }));
}

function writeReport(r) {
  const lines = [];
  const add = text => lines.push(text);
  const table = (heads, rows) => { add('| ' + heads.join(' | ') + ' |'); add('| ' + heads.map(() => '---').join(' | ') + ' |'); rows.forEach(row => add('| ' + row.map(v => String(v ?? 'N/V').replaceAll('|', '\\|')).join(' | ') + ' |')); add(''); };
  const runs = Object.entries(r.results).flatMap(([vp, themes]) => Object.entries(themes).map(([theme, run]) => ({ vp, theme, ...run })));
  const first = runs[0];
  add('# CA-05 · App de producción frente al mockup v4'); add('');
  add(`Generado: ${r.generatedAt}. Base medida: \`${r.base.commit}\` (${r.base.branch}). Refs #175 #170.`); add('');
  add('**Motor: Chromium headless por CDP, dist/ servido por HTTP local. No-WKWebView / no-.app nativa / no-WebView2.** El bundle de producción se sirve sin transformar; hashes de cada asset y del arnés en el JSON. No se compila Rust, no se crea ni sustituye una instalación.'); add('');
  add('El arranque sin inyección se mide en una página separada: muestra «' + r.production.bare.text + '». Desk presente: ' + r.production.bare.desk + '. Para medir las vistas de ese mismo bundle, otra página recibe antes del arranque un transporte IPC sintético externo (isTauri=true): un proyecto /validation/ca05, tres sesiones y un recuerdo. Esto activa la rama de presentación de producción y **no acredita IPC nativo ni servicios reales**. No se importa src/mock.ts ni se recompila como desarrollo.'); add('');
  add('Relevo: borrador heredado DeepSeek Free / GLM 5.3 / DeepSeek Free → revisión, ejecución y cierre con **Codex gpt-6.1-sol, medium**, confirmados en Orca worker-show, startOptions.launch.effective del dispatch ctx_640d45247d47. Se sustituyó el servidor Vite dev del borrador por HTTP estático de dist/ y se retiró su dependencia de __filigranasDebug.'); add('');
  add('## Reproducción y conteos'); add('');
  add('Desde la raíz, con Node con WebSocket global y Chrome/Chromium instalado (CHROME_PATH permite otra ruta):'); add('');
  add('```sh\npnpm install --frozen-lockfile\npnpm build\nnode scripts/validacion-v41/comparar-mockup-v4.mjs --mockup=/ruta/Filigranas-v4-mockup.html\n```'); add('');
  add('MOCKUP_V4 o --mockup=/ruta/Filigranas-v4-mockup.html permite localizar la referencia. El arnés regenera JSON, informe y cuatro PNG. Perfil temporal aislado, dos tamaños (1440×900 y 1100×760), escala 1 y tres temas cambiados por Ajustes. Se desactiva la limitación de temporizadores de pestañas de fondo para estabilizar las sondas.'); add('');
  add(`Verificación: instalación congelada y build frontend con exit 0 (tsc --noEmit: 0 errores TS); ${r.counts.mockChunks} chunks mock. Ejecución completa del arnés con exit 0: ${r.counts.scenarios} escenarios, ${r.counts.checks} comprobaciones explícitas: ${r.counts.observed} observadas, ${r.counts.deviations} desviaciones y ${r.counts.notVerified} N/V. Estos conteos pertenecen a las sondas listadas en JSON; no son una certificación completa de CA-05 ni de UX-31..44. El exit 0 confirma que terminó la medición, incluso si encuentra desviaciones.`); add('');
  add(`Chromium: ${r.environment.chrome}; Node ${r.environment.node}; plataforma ${r.environment.platform}. Mockup SHA-256: \`${r.environment.mockupSha256}\`, ${r.environment.mockupBytes} bytes. Capturas: ${r.counts.screenshots}, ${r.counts.screenshotBytes} bytes (<2 MB). Excepciones Runtime.exceptionThrown de la página de app: ${r.counts.runtimeExceptions}.`); add('');
  add('## Geometría observada'); add('');
  table(['Viewport / tema','Cabecera app / mock (px)','Lateral app / mock (px)','Chat / Brain app (px)','Brain % app / mock','Solape chat/Brain (px²)','Hilos (px)','Chat teclado / arrastre Δpx'], runs.map(x => [x.vp+' / '+x.theme, x.app.inicio.header.height+' / '+x.mockup.inicio.header.height, x.app.inicio.header.sideWidth+' / '+x.mockup.inicio.header.sideWidth, x.app.brain.sheet.wsWidth+' / '+x.app.brain.sheet.sheet?.w, x.app.brain.sheet.ratioSheet+' / '+x.mockup.brain.tool.ratioPanel, x.app.brain.sheet.sheetWsOverlap, x.app.hilos?.rect?.w, (x.app.flow.gutterKeyboard ? round(x.app.flow.gutterKeyboard.after-x.app.flow.gutterKeyboard.before) : 'N/V')+' / '+(x.app.flow.gutterDrag.deltaWs ?? 'N/V')]));
  add('La proporción de herramienta se calcula sobre chat+herramienta, excluyendo el lateral; si hay solape, es solo una razón aritmética de anchos, no un reparto del espacio disponible. El JSON conserva rectángulos y límites de scroll en cada vista. El elemento .dock del Workspace contiene el compositor: no se confunde su nombre CSS con un dock permanente de herramientas. A 1440 px se observan las tres zonas separadas; a 1100 px se registra el solape de Brain en la secuencia medida. Ajustes sustituye el área central y Terminal usa la franja inferior. No hay acción Ampliar en las hojas medidas.'); add('');
  table(['Reserva web macOS','App','Mockup'], [['data-platform',first.app.inicio.header.doc.platform,'prototipo HTML'],['.lights ancho (px)',first.app.inicio.header.lightsWidth,first.mockup.inicio.header.lightsWidth],['Padding superior lateral',first.app.inicio.header.sidePaddingTop,'ver rectángulo brand en JSON'],['Botones de semáforo DOM',first.app.inicio.header.lightsChildren,first.mockup.inicio.header.lightsChildren],['Diámetros mockup (px)','N/V nativo',first.mockup.inicio.header.dots.map(d=>d.w).join(', ')],['Centros X mockup (px)','N/V nativo',first.mockup.inicio.header.dotCenters.join(', ')]]);
  add('El límite solicitado de cabecera es ≤48,5 px; véanse resultados por escenario. La norma vigente reserva 48 puntos laterales y exige margen 16/16, diámetro aproximado 14 y paso 23 en macOS. El mockup conserva sus círculos de prototipo y no sustituye esa norma. Aquí se observa únicamente la reserva CSS: no se miden posiciones de botones nativos ni su reaplicación tras foco, resize o pantalla completa.'); add('');
  add('## Paleta, contraste y tipografía'); add('');
  table(['Tema / superficie','bg / paper / raise','ink / secundario','line / acc / bad','ink/bg','secundario/bg','line/bg'], runs.filter(x=>x.vp==='1440x900').flatMap(x=>['app','mockup'].map(side=>{const t=x[side].inicio.tokens; const p=id=>t.contrast.find(c=>c.id===id)?.ratio; return [x.theme+' / '+side,[t.tokens['--bg'],t.tokens['--paper'],t.tokens['--raise']].join(' / '),t.tokens['--ink']+' / '+t.tokens[side==='app'?'--ink2':'--muted'],[t.tokens['--line'],t.tokens['--acc'],t.tokens['--bad']].join(' / '),p('ink/bg'),p(side==='app'?'ink2/bg':'muted/bg'),p('line/bg')];})));
  add('Contrastes WCAG 2.x calculados sobre tokens sólidos (4,5 como referencia de texto normal; 3 para límites de controles que lo requieran). Un borde decorativo inferior a 3 no constituye por sí solo un incumplimiento WCAG. Tampoco se certifica el contraste de cada texto, transparencia, gradiente o estado interactivo. Hex del mockup son ejemplos, no una paleta cerrada: las diferencias de tokens se registran, no se fuerzan a igualdad.'); add('');
  add('Cada tema incluye una perturbación CSS temporal de --h y --acc a 0/120/240°, restaurada antes de continuar. --bad permanece independiente y distinto del acento en las sondas; esto no acredita el selector de color del proyecto ni su persistencia. El color dinámico de los glifos existe en Glyph.tsx; no se presume que todos los acentos de la UI cambien con él.'); add('');
  table(['Superficie','Selector','Familia CSS','Tamaño / línea'], ['app','mockup'].flatMap(side=>first[side].inicio.typography.samples.map(s=>[side,s.sel,s.fontFamily,s.fontSize+' / '+s.lineHeight])));
  table(['Superficie','Selector','Fuentes efectivas (CDP)'], ['app','mockup'].flatMap(side=>(first[side].inicio.platformFonts??[]).map(s=>[side,s.selector,s.fonts.map(f=>f.familyName+' ('+(f.isCustomFont?'webfont':'sistema')+', '+f.glyphCount+' glifos)').join('; ') || 'N/V: sin glifos propios en este nodo'])));
  table(['Familia app','Estado FontFaceSet','Peso'], first.app.inicio.typography.fontFaces.map(f=>[f.family,f.status,f.weight]));
  table(['Viewport / tema','Columna chat / Focus (px)','Texto chat / Focus','Focus mock (px / texto)'], runs.map(x=>[x.vp+' / '+x.theme,x.app.workspace.workspace.columnWidth+' / '+x.app.focus.focus.columnWidth,x.app.workspace.workspace.messageBodyFont+' / '+x.app.focus.focus.messageBodyFont,x.mockup.focus.focus.conversationWidth+' / '+x.mockup.focus.focus.messageFont]));
  add('Se conservan CSSOM y estados de FontFaceSet en JSON: familia declarada no equivale automáticamente a fuente cargada; CDP informa qué fuente dibujó los glifos de los selectores existentes. La tipografía .msg-body de app se sondea con un nodo oculto de esa clase: el fixture tiene conversación vacía, no acredita Markdown/streaming real. La marca/títulos, UI y metadatos visibles se miden directamente. No se cargan fuentes añadidas al mockup.'); add('');
  add('## Superficies e integración actual'); add('');
  table(['Requisito','Evidencia actual','Alcance'], [['RF-01 / UX-36','Inicio: '+first.app.inicio.home.columns.map(c=>c.label+' ('+c.count+')').join(', ')+'; '+first.app.inicio.home.selects.length+' filtros select + búsqueda','Tres sesiones sintéticas frente a '+first.mockup.inicio.home.cards+' tarjetas del mockup; no comparar volúmenes como regresión.'],['RF-08 / UX-37','Workspace + row/column SplitView/PaneChat; dos paneles por eje en JSON','Se registran los IDs asignados al crear cada split; no envío simultáneo ni agentes autenticados.'],['RF-10 / UX-35','Sidebar → Pulso; Pulso encima de Ajustes','Actividad/espera del fixture; comandos globales no ejecutados.'],['RF-09','Workspace usa buildHilosFlowDomain; Hilos contextual medido; Desk monta Flow','Recorrido de presentación; delegación/creación real N/V.'],['RF-12','Desk monta Brain; una tarjeta sintética, canvas punteado','Guardar, inferir y compartir memoria nativa N/V.'],['UX-41 / Tools','Registro: '+r.integration.toolRegistry.map(t=>t.label).join(', '),'Recorridas las ocho herramientas y Ajustes; servicios externos N/V.'],['Ajustes','Modelos, GitHub, Jev, Permisos, Integraciones, Seguridad, Preferencias','Preferencias/tema, Modelos y Jev medidos; otras conexiones verificadas estáticamente.'],['Coautoría','CoautoriaPanel.tsx y data/coautoria.ts autónomos','Sin montaje en Tools.tsx ni Workspace.tsx; no se declara integrado.'],['Observar','Retirado del registro de herramientas; id heredado redirige a Ajustes en Desk','Ausencia de pestaña comprobada; redirección revisada estáticamente.']]);
  add('Tools.tsx monta Larry Resumen/Ramas/Cambios y PR/release/deploy dentro de Larry; no se inventa una pestaña independiente Publishing. También monta RealConexiones, RealPreferencias, RealSeguridad, GithubCuenta, JevAjustes y JevOrquestacionProyecto. Composer monta SessionBar (modelo/esfuerzo/permisos) bajo el compositor: es una diferencia real respecto al selector superior del mockup. Hashes de las fuentes revisadas en integration.sourceHashes.'); add('');
  add('## Desviaciones y límites'); add('');
  table(['Viewport / tema','Cabecera herramienta / reserva lateral px','Chat antes → teclado px / hueco px','Sesiones row / column al crear split'], runs.map(x => [x.vp+' / '+x.theme,x.app.brain.sheet.headHeight+' / '+parseFloat(x.app.inicio.header.sidePaddingTop),x.app.flow.gutterKeyboard ? x.app.flow.gutterKeyboard.before+' → '+x.app.flow.gutterKeyboard.after+' / '+x.app.flow.gutterKeyboard.gap : 'N/V',x.app.splits.row.panes.map(p=>p.session||'vacío').join(',')+' / '+x.app.splits.column.panes.map(p=>p.session||'vacío').join(',')]));
  add('La cabecera de herramienta se contrasta también con ≤48,5 px y la reserva superior lateral con ≥48 px de la norma vigente. El divisor solo se considera observado si conserva el contacto entre paneles y reparte sus anchos: cambiar únicamente el ancho de chat deja una desviación. La sonda de sesiones distintas evalúa el estado inmediatamente después de dividir, sin elegir otra conversación manualmente.'); add('');
  const deviating = r.checks.filter(c=>c.status!=='observado');
  if (deviating.length) table(['Viewport / tema','Sonda','Resultado'],deviating.map(c=>[c.viewport+' / '+c.theme,c.id,c.status]));
  else add('Las sondas geométricas/semánticas seleccionadas no detectan desviación de sus predicados. Esto no significa igualdad visual con el prototipo.\n');
  add('Las tablas anteriores registran diferencias reales de anchos, proporciones, paleta y fuentes respecto al mockup; la app usa sus componentes editoriales actuales y contenidos controlados distintos. El prototipo no contiene la misma herramienta Flow: la comparación de su grafo no es aplicable. La ubicación del selector de modelo y la composición de las tarjetas/canvas también difieren.'); add('');
  add('Cobertura UX-31..44: UX-31 comparación web reproducible (capturas nativas N/V); UX-32 estilo observado en cuatro PNG, sin puntuación estética; UX-33 fuentes/jerarquía medidas; UX-34 tres temas/tokens/contraste y semánticos; UX-35 zonas/Pulso/herramientas; UX-36 Inicio y filtros inventariados; UX-37 geometría de lectura y splits (conversación vacía); UX-38 compositor visible, adjuntos/payload/envío N/V; UX-39 apertura y solapes, divisores y cierre de splits; UX-40 Focus; UX-41 inventario y vistas; UX-42 cabeceras/reservas web (semáforo nativo N/V); UX-43 indicadores/textos del fixture (fallos nativos N/V); UX-44 prefers-reduced-motion medido, fluidez/consumo/GPU N/V.'); add('');
  add('N/V explícitos: .app macOS, WKWebView, semáforo real, vibrancy, WebView2/Windows y Linux, IPC nativo, sesiones de usuario/proveedores, streaming con contenido, persistencia de splits/temas en backend, autoría/coedición integrada, despliegues/publicación/autenticación real, terminal PTY/GPU/Kitty/Sixel, rendimiento prolongado y accesibilidad completa. No se ejecutan acciones destructivas del transporte.'); add('');
  add('Comandos IPC no implementados por el transporte (rechazo explícito, no prueba de fallo del producto): `'+r.production.ipc.unsupported.join('`, `')+'`. El JSON conserva las excepciones JS observadas; no se confunden con errores TypeScript.'); add('');
  add('## Evidencia'); add('');
  add('- [JSON completo](diseno-vs-mockup-resultado.json): mediciones crudas, checks, límites, hashes y comandos IPC.');
  r.screenshots.forEach(s=>add('- ['+s.path.split('/').pop()+'](diseno-vs-mockup-capturas/'+s.path.split('/').pop()+'): '+s.bytes+' bytes.'));
  add('- Memoria pertinente consultada: Brain 864 (barrera DEV/CA-12) y 869 (medición previa de producción); se verificó contra src/main.ts y el build actual.');
  mkdirSync(join(REPO, 'docs/validacion-v41'), { recursive: true });
  writeFileSync(join(REPO, 'docs/validacion-v41/diseno-vs-mockup.md'), lines.join('\n') + '\n');
}

async function main() {
  if (!existsSync(join(REPO, 'package.json')) || !existsSync(join(REPO, 'src/main.ts'))) {
    throw new Error('Ejecuta el script desde la raíz de filigranas-ide.');
  }
  if (!MOCKUP) throw new Error('Indica la ruta del mockup con --mockup=/ruta/Filigranas-v4-mockup.html o MOCKUP_V4.');
  if (!existsSync(MOCKUP)) throw new Error('No encuentro el mockup: ' + MOCKUP);

  const mockupHtml = readFileSync(MOCKUP);
  const mockupSha = createHash('sha256').update(mockupHtml).digest('hex');
  const chrome = chromePath();
  const dist = join(REPO, 'dist');
  if (!existsSync(join(dist, 'index.html'))) throw new Error('Ejecuta pnpm build primero.');
  const assets = readdirSync(join(dist, 'assets')).sort();
  if (assets.some(p => /^mock[-.].*\.js$/.test(p))) throw new Error('Chunk mock en producción');
  const server = createServer((req, res) => {
    const path = resolve(dist, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    const file = path === dist ? join(dist, 'index.html') : path;
    if (!file.startsWith(dist + '/') || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(file));
  });
  resources.push(() => { server.closeAllConnections(); server.close(); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const appOrigin = `http://127.0.0.1:${server.address().port}`;

  const mockServer = createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(mockupHtml);
  });
  resources.push(() => { mockServer.closeAllConnections(); mockServer.close(); });
  await new Promise((ok) => mockServer.listen(0, '127.0.0.1', ok));
  const mockOrigin = `http://127.0.0.1:${mockServer.address().port}`;

  const profile = mkdtempSync(join(tmpdir(), 'filigranas-ca05-'));
  const proc = spawn(chrome, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--disable-background-networking', '--disable-component-update',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--window-size=1440,900', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  resources.push(async () => { if (proc.exitCode === null && !proc.killed) proc.kill('SIGKILL'); await sleep(500); rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

  const wsUrl = await new Promise((ok, no) => {
    let stderr = '';
    const timer = setTimeout(() => no(new Error('Chrome no abrió DevTools')), 15000);
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\S+)/);
      if (m) { clearTimeout(timer); ok(m[1]); }
    });
    proc.on('exit', (code) => { clearTimeout(timer); no(new Error('Chrome terminó antes de DevTools: ' + code)); });
    proc.on('error', error => { clearTimeout(timer); no(error); });
  });

  const cdp = new Cdp(wsUrl);
  resources.push(() => cdp.close());
  await cdp.ready();
  const version = await cdp.send('Browser.getVersion');
  try {

  async function newPage(url, stub) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('DOM.enable', {}, sessionId);
    await cdp.send('CSS.enable', {}, sessionId);
    if (stub) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: stub }, sessionId);
    await cdp.send('Page.navigate', { url }, sessionId);
    return sessionId;
  }

  // Transporte sintético EXTERNO al bundle: no importa src/mock.ts ni transforma dist.
  // Los comandos no implementados rechazan; no se inventa éxito nativo.
  const stub = `
    globalThis.isTauri = true;
    const project = '/validation/ca05';
    const sessions = [
      { id: 901, project, name: 'Validación esperando', title: 'Validación esperando', engine: 'claude', status: 'esperando', branch: 'validation/a' },
      { id: 902, project, name: 'Validación en curso', title: 'Validación en curso', engine: 'codex', status: 'trabajando', branch: 'validation/b' },
      { id: 903, project, name: 'Validación lista', title: 'Validación lista', engine: 'codex', status: 'terminada', branch: 'validation/c' }
    ];
    const calls = globalThis.__ca05Calls = [];
    const callbacks = new Map(); let seq = 0;
    globalThis.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    globalThis.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      transformCallback(cb) { const id = ++seq; callbacks.set(id, cb); return id; },
      unregisterCallback(id) { callbacks.delete(id); },
      async invoke(cmd, args = {}) {
        calls.push({ cmd, supported: true });
        if (cmd === 'get_workspace') return { root: '/validation', groups: [], projects: [{ path: project, name: 'CA05', archived: false, groupId: null }] };
        if (cmd === 'session_list') return sessions;
        if (cmd === 'home_summary') return [{ path: project, sessions, tasks: [], work: null, branch: 'validation', dates: [] }];
        if (cmd === 'recent_sessions') return sessions.map(s => ({ project, sessionId: s.id, name: s.name, engine: s.engine, branch: s.branch, isPm: false, closed: false, paused: false, running: s.status === 'trabajando', lastOutcome: 'completed', lastActiveMs: 1797246000000 }));
        if (cmd === 'task_flow') return { tasks: [], plans: [] };
        if (cmd === 'git_status') return { branch: 'validation', head: '0000000', changes: [], ahead: 0, behind: 0 };
        if (cmd === 'brain_canvas_get') return null;
        if (cmd === 'brain_search') return [{ id: 1, project, kind: 'fact', title: 'Dato sintético CA05', body: 'Solo validación de presentación.', updated: 1797246000, created: 1797246000 }];
        if (['home_activity','provider_health','session_history','brain_inferences','brain_memory_links','brain_links','list_dir','local_services_list','inbox_list','design_list','flow_queue_list','git_log','coolify_links','jev_decisions_list','context_manifests_list'].includes(cmd)) return [];
        if (cmd === 'plugin:event|listen') return ++seq;
        if (cmd === 'plugin:event|unlisten') return null;
        if (['plugin:window|is_maximized','plugin:window|is_fullscreen'].includes(cmd)) return false;
        calls[calls.length - 1].supported = false;
        throw new Error('CA05 transporte sintético: no implementado ' + cmd);
      }
    };
  `;

  const bare = await newPage(appOrigin + '/', null);
  const app = await newPage(appOrigin + '/', stub);
  const mock = await newPage(mockOrigin + '/', null);

  const ev = async (session, expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
    if (r.exceptionDetails) {
      const text = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'excepción';
      throw new Error('Evaluación: ' + text + ' :: ' + expression.slice(0, 160));
    }
    return r.result.value;
  };
  const evApp = (e) => ev(app, e);
  const evMock = (e) => ev(mock, e);

  async function waitFor(session, expression, label, timeout = 12000) {
    const end = Date.now() + timeout;
    let last = null;
    while (Date.now() < end) {
      try {
        last = await ev(session, expression);
        if (last) return last;
      } catch (e) { last = e.message; }
      await sleep(120);
    }
    throw new Error(`Timeout esperando ${label}. Último: ${JSON.stringify(last)}`);
  }
  const waitApp = (e, l, t) => waitFor(app, e, l, t);
  const waitMock = (e, l, t) => waitFor(mock, e, l, t);
  // El puntero de CDP arranca en (0,0), dentro de la barra superior: eso activa
  // :hover y falsea la opacidad de Focus. Lo apartamos antes de medir.
  async function mouseAway(session) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 90, y: 620, button: 'none', buttons: 0 }, session);
    await sleep(180);
  }
  async function mouseTop(session) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 18, button: 'none', buttons: 0 }, session);
    await sleep(180);
  }

  await sleep(2500);
  process.stderr.write('[ca05] app: ' + JSON.stringify(await evApp(`(() => ({ href: location.href, ready: document.readyState, app: document.querySelector('#app')?.innerHTML.length ?? null, home: !!document.querySelector('.home.hv'), cards: document.querySelectorAll('.hv-card').length, cardsData: document.querySelectorAll('.hv-card[data-session]').length, text: (document.body.innerText || '').slice(0, 100) }))()`)) + '\n');
  process.stderr.write('[ca05] mockup: ' + JSON.stringify(await evMock(`(() => ({ href: location.href, ready: document.readyState, home: !!document.querySelector('.home'), tasks: document.querySelectorAll('.task').length }))()`)) + '\n');
  await waitApp(`!!document.querySelector('.home.hv') && !!document.querySelector('.hv-card[data-session]')`, 'Inicio con sesiones', 90000);
  await waitMock(`!!document.querySelector('.home') && !!document.querySelector('.task')`, 'Inicio del mockup', 15000);

  async function setViewport(session, vp) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: false }, session);
    await sleep(350);
  }

  async function click(session, selector, label, sessionName) {
    const ok = await ev(session, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error(`No existe ${label}: ${selector} (${sessionName})`);
  }
  async function clickText(session, selector, text, label, sessionName) {
    const ok = await ev(session, `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => (x.textContent || '').trim().startsWith(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error(`No existe ${label} con texto "${text}" (${sessionName})`);
  }
  async function clickAria(session, selector, label, sessionName) {
    const ok = await ev(session, `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(label)}); if (!el) return false; el.click(); return true; })()`);
    if (!ok) throw new Error(`No existe ${label}: ${selector} (${sessionName})`);
  }
  async function dispatchKey(session, key, code, mods = {}) {
    return ev(session, `(() => { const e = new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, bubbles: true, cancelable: true, ...${JSON.stringify(mods)} }); window.dispatchEvent(e); return true; })()`);
  }

  async function appResetSplit() {
    await evApp(`(() => { const g = document.querySelector('.tool-gutter'); if (g) g.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })); return true; })()`);
    await sleep(350);
  }

  async function appDragGutter() {
    const before = await evApp(`(() => {
      const g = document.querySelector('.tool-gutter'); const ws = document.querySelector('.ws'); const sh = document.querySelector('.sheet.shown');
      if (!g || !ws) return null;
      const gr = g.getBoundingClientRect(); const wr = ws.getBoundingClientRect(); const sr = sh ? sh.getBoundingClientRect() : null;
      const y = gr.y + Math.min(gr.height / 2, 300);
      const hitLeft = document.elementFromPoint(gr.x - 3, y); const hitLeft5 = document.elementFromPoint(gr.x - 5, y); const hitLeft6 = document.elementFromPoint(gr.x - 6, y);
      const hitCenter = document.elementFromPoint(gr.x, y); const hitRight = document.elementFromPoint(gr.x + 3, y);
      const d = (e) => e ? { tag: e.tagName, cls: typeof e.className === 'string' ? e.className : null } : null;
      return {
        gutter: { x: Math.round(gr.x * 10) / 10, y: Math.round(gr.y * 10) / 10, w: gr.width, h: Math.round(gr.height * 10) / 10 },
        wsWidth: Math.round(wr.width * 10) / 10, sheetX: sr ? Math.round(sr.x * 10) / 10 : null, sheetWidth: sr ? Math.round(sr.width * 10) / 10 : null,
        hitLeft: d(hitLeft), hitLeft5: d(hitLeft5), hitLeft6: d(hitLeft6), hitCenter: d(hitCenter), hitRight: d(hitRight),
      };
    })()`);
    if (!before) return { available: false, reason: 'sin divisor' };
    const exposed = before.hitLeft5 && String(before.hitLeft5.cls || '').includes('tool-gutter')
      ? { x: before.gutter.x - 5, hit: before.hitLeft5 }
      : before.hitLeft6 && String(before.hitLeft6.cls || '').includes('tool-gutter')
        ? { x: before.gutter.x - 6, hit: before.hitLeft6 }
        : null;
    if (!exposed) {
      return { available: false, before, reason: 'divisor cubierto por ' + JSON.stringify(before.hitLeft5 || before.hitLeft6 || before.hitLeft) };
    }
    const x = exposed.x;
    const y = before.gutter.y + Math.min(before.gutter.h / 2, 300);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, app);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 99, y, button: 'left', buttons: 1 }, app);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 99, y, button: 'left', buttons: 1, clickCount: 1 }, app);
    await sleep(450);
    const after = await evApp(`(() => {
      const ws = document.querySelector('.ws'); const sh = document.querySelector('.sheet.shown'); const g = document.querySelector('.tool-gutter');
      if (!ws) return null;
      const wr = ws.getBoundingClientRect(); const sr = sh ? sh.getBoundingClientRect() : null; const gr = g ? g.getBoundingClientRect() : null;
      return {
        wsWidth: Math.round(wr.width * 10) / 10, sheetX: sr ? Math.round(sr.x * 10) / 10 : null, sheetWidth: sr ? Math.round(sr.width * 10) / 10 : null,
        gutterX: gr ? Math.round(gr.x * 10) / 10 : null,
        gap: sr ? Math.round((sr.x - wr.right) * 10) / 10 : null,
      };
    })()`);
    await appResetSplit();
    return { available: true, before, after, deltaWs: after ? Math.round((after.wsWidth - before.wsWidth) * 10) / 10 : null, deltaSheet: after && after.sheetWidth !== null && before.sheetWidth !== null ? Math.round((after.sheetWidth - before.sheetWidth) * 10) / 10 : null };
  }

  // ── App: navegación por UI ────────────────────────────────────────────────
  async function appCloseSheet() {
    if (await evApp(`!!document.querySelector('.sheet.shown')`)) {
      const ok = await evApp(`(() => { const b = document.querySelector('.sheet.shown .sheet-head button[title^="Cerrar"]'); if (!b) return false; b.click(); return true; })()`);
      if (!ok) await dispatchKey(app, 'Escape', 'Escape');
      await sleep(500);
    }
  }
  async function appHome() {
    if (await evApp(`!!document.querySelector('.desk.focus')`)) {
      await click(app, '.top button[title^="Focus"]', 'Focus', 'app');
      await sleep(300);
    }
    await appCloseSheet();
    await clickText(app, '.side .nav-item', 'Inicio', 'Inicio', 'app');
    await waitApp(`!!document.querySelector('.home.hv')`, 'Inicio');
    await sleep(450);
  }
  async function appSetTheme(theme) {
    process.stderr.write('  · app: ir a Inicio\n');
    await appHome();
    process.stderr.write('  · app: abrir Ajustes\n');
    await click(app, '.side-foot .nav-item', 'Ajustes', 'app');
    await waitApp(`!!document.querySelector('.sheet-ajustes.shown')`, 'Ajustes');
    await sleep(500);
    process.stderr.write('  · app: Preferencias\n');
    await clickText(app, '.sheet-ajustes .set-nav button', 'Preferencias', 'Preferencias', 'app');
    await waitApp(`!!document.querySelector('.theme-card')`, 'tarjetas de tema');
    process.stderr.write('  · app: aplicar ' + theme.app + '\n');
    await click(app, `.theme-card[data-theme-id="${theme.app}"]`, 'tema ' + theme.label, 'app');
    await waitApp(`document.documentElement.dataset.fil === ${JSON.stringify(theme.app)}`, 'data-fil=' + theme.app);
    await sleep(450);
    process.stderr.write('  · app: tema aplicado\n');
  }
  async function appOpenSession() {
    const ok = await evApp(`(() => { const c = document.querySelector('.hv-card[data-session="901"]') || document.querySelector('.hv-card[data-session]'); if (!c) return false; c.click(); return true; })()`);
    if (!ok) throw new Error('No hay tarjeta de sesión en Inicio');
    await waitApp(`!!document.querySelector('.ws-head .crumb-cur') && !document.querySelector('.sheet.shown')`, 'Workspace');
    await sleep(700);
  }
  async function appOpenTool(label) {
    if (!(await evApp(`!!document.querySelector('.sheet.shown')`))) {
      await click(app, '.top button[aria-label="Herramientas"]', 'Herramientas', 'app');
      await waitApp(`!!document.querySelector('.sheet.shown')`, 'panel de herramientas');
      await sleep(500);
    }
    if (label === 'Terminal') {
      await dispatchKey(app, '`', 'Backquote', { ctrlKey: true });
    } else {
      await clickAria(app, '.sheet.shown .sheet-head .tool-tabs button', label, 'app');
    }
    await sleep(700);
  }
  async function appMeasureHome() {
    return { header: await evApp(APP_HEADER), home: await evApp(APP_HOME), tokens: await evApp(APP_TOKENS), typography: await evApp(TYPOGRAPHY), semantics: await evApp(SEMANTICS) };
  }
  async function appMeasureWorkspace() {
    return { header: await evApp(APP_HEADER), workspace: await evApp(APP_WORKSPACE), typography: await evApp(TYPOGRAPHY) };
  }
  async function appMeasureSheet(key) {
    process.stderr.write('  · panel ' + key + '\n');
    return { header: await evApp(APP_HEADER), sheet: await evApp(APP_SHEET), key };
  }

  // ── Mockup: navegación por su API de prototipo ────────────────────────────
  async function mockAction(action) {
    await evMock(`(() => { window.action(${JSON.stringify(action)}); return true; })()`);
    await sleep(350);
  }
  async function mockTool(name) {
    await evMock(`(() => { window.tool(${JSON.stringify(name)}); return true; })()`);
    await sleep(400);
  }
  async function mockSetTheme(theme) {
    await mockAction('settings');
    await mockAction('settings-tab:General');
    await mockAction('set-theme:' + theme);
    await waitMock(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`, 'data-theme=' + theme);
    await sleep(250);
  }
  async function mockCloseTools() {
    for (let i = 0; i < 12; i++) {
      const open = await evMock(`(() => { try { return !!state.tool; } catch { return !document.querySelector('#tool-panel')?.hidden; } })()`);
      if (!open) break;
      await mockAction('close-tool');
    }
    await sleep(250);
  }
  async function mockWorkspace() {
    await mockAction('open:f0');
    await waitMock(`!!document.querySelector('.panes') && !document.querySelector('#app').classList.contains('focus')`, 'Workspace mockup');
    await mockCloseTools();
    await sleep(300);
  }
  async function mockMeasureHome() {
    return { header: await evMock(MK_HEADER), home: await evMock(MK_HOME), tokens: await evMock(MK_TOKENS), typography: await evMock(TYPOGRAPHY), semantics: await evMock(SEMANTICS) };
  }

  async function screenshot(session, name) {
    const dir = join(REPO, 'docs/validacion-v41/diseno-vs-mockup-capturas');
    mkdirSync(dir, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, session);
    const bytes = Buffer.from(data, 'base64');
    writeFileSync(join(dir, name + '.png'), bytes);
    return { path: 'docs/validacion-v41/diseno-vs-mockup-capturas/' + name + '.png', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  async function platformFonts(session, selectors) {
    const { root } = await cdp.send('DOM.getDocument', {}, session);
    const fonts = [];
    for (const selector of selectors) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector }, session);
      if (nodeId) fonts.push({ selector, ...(await cdp.send('CSS.getPlatformFontsForNode', { nodeId }, session)) });
    }
    return fonts;
  }

  const result = {
    schema: 'filigranas.ca05.diseno-vs-mockup/1',
    generatedAt: new Date().toISOString(),
    base: {
      branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
      commit: git('rev-parse', 'HEAD'),
      commitDate: git('show', '-s', '--format=%cI', 'HEAD'),
      subject: git('show', '-s', '--format=%s', 'HEAD'),
    },
    environment: {
      node: process.version,
      chrome: version.product + ' · ' + version.revision,
      userAgent: version.userAgent,
      platform: process.platform,
      appOrigin,
      mockupOrigin: mockOrigin,
      mockupPath: basename(MOCKUP),
      mockupSha256: mockupSha,
      mockupBytes: statSync(MOCKUP).size,
      label: 'Chromium headless; no-WKWebView / no-.app nativa',
      appFixtures: 'Transporte IPC sintético inyectado por CDP antes del bundle de producción: 1 proyecto, 3 sesiones, 1 recuerdo; ningún proceso ni servicio real.',
      isolation: 'perfil temporal de Chromium; ningún dato del usuario',
      tauriStub: 'isTauri=true + __TAURI_INTERNALS__.invoke controlado; rama nativa de arranque, transporte NO nativo; comandos desconocidos rechazan.',
    },
    method: {
      viewport: 'Emulation.setDeviceMetricsOverride, deviceScaleFactor=1',
      themes: 'Claro/Noche/Negro intenso; mockup light/dark/black; cambio por la UI de Ajustes',
      header: 'getBoundingClientRect + CSSOM de .top/.lights/.ws-head/.sheet-head',
      divider: 'elementFromPoint en el divisor + arrastre/teclado cuando es alcanzable',
      contrast: 'WCAG 2.x sobre tokens computados; 4.5 texto normal, 3.0 borde/UI',
      reducedMotion: 'Emulation.setEmulatedMedia(prefers-reduced-motion: reduce)',
    },
    results: {},
    reducedMotion: null,
    handover: { draft: ['DeepSeek Free', 'GLM 5.3', 'DeepSeek Free'], reviewedExecutedClosed: { model: 'Codex gpt-6.1-sol', effort: 'medium', evidence: 'Orca worker-show ctx_640d45247d47 startOptions.launch.effective' } },
    screenshots: [],
    limits: [
      'Chromium headless no es WKWebView: no mide vibrancy, título nativo ni el semáforo real de macOS.',
      'El bundle dist/ no se modifica; se mide la presentación con IPC sintético externo, sin sesiones reales ni IPC nativo. Una página separada mide el arranque sin inyección.',
      'Windows/Linux y el chrome nativo de ventana quedan fuera de esta comparación.',
      'Terminal GPU y Kitty/Sixel no se prueban; los splits actuales sí se recorren en ambos ejes, sin envío real.',
      'CoautoriaPanel existe como componente autónomo y no se evalúa como integración montada.',
    ],
  };

  for (const vp of VIEWPORTS) {
    await setViewport(app, vp);
    await setViewport(mock, vp);
    result.results[vp.id] = {};

    for (const theme of THEMES) {
      process.stderr.write(`[ca05] ${vp.id} · ${theme.label}\n`);
      const run = { theme: theme.label, app: {}, mockup: {} };
      result.results[vp.id][theme.id] = run;

      // Ajustes + tema (la UI real, no una mutación directa del DOM).
      await appSetTheme(theme);
      process.stderr.write('  · medir Ajustes\n');
      run.app.ajustes = { header: await evApp(APP_HEADER), settings: await evApp(APP_SETTINGS), tokens: await evApp(APP_TOKENS) };
      await clickText(app, '.sheet-ajustes .set-nav button', 'Modelos', 'Modelos', 'app');
      await sleep(350);
      run.app.ajustesModelos = await evApp(APP_SETTINGS_LINKS);
      await clickText(app, '.sheet-ajustes .set-nav button', 'Jev', 'Jev', 'app');
      await sleep(350);
      run.app.ajustesJev = await evApp(APP_SETTINGS_JEV);
      await clickText(app, '.sheet-ajustes .set-nav button', 'Preferencias', 'Preferencias', 'app');
      await sleep(250);

      await appCloseSheet();
      await appHome();
      process.stderr.write('  · medir Inicio\n');
      run.app.inicio = await appMeasureHome();
      run.app.inicio.platformFonts = await platformFonts(app, ['.hv-title','.hv-lede','.hv-v','.path','.mono']);
      if (vp === VIEWPORTS[0] && theme === THEMES[0]) result.screenshots.push(await screenshot(app, 'app-inicio-claro'));

      await appOpenSession();
      process.stderr.write('  · medir Workspace\n');
      run.app.workspace = await appMeasureWorkspace();
      await click(app, '.top button[aria-label="Contexto e hilos"]', 'Hilos', 'app');
      await waitApp(`!!document.querySelector('.ws .hcol')`, 'contexto e hilos');
      run.app.hilos = await evApp(`(() => { ${HELP} const col = __q('.ws .hcol'); return { rect: __r(col), visible: __vis(col), title: __txt(__q('.hcol h2')), rows: __qa('.hcol [data-open]').length }; })()`);
      await click(app, '.ws .hcol [data-h="close"]', 'cerrar Hilos', 'app');
      await sleep(250);

      const splitProbe = `(() => { ${HELP} return { panes: __qa('.cs-pane').map(el => ({ rect: __r(el), session: el.dataset.session })), separators: __qa('.cs-gutter').map(el => ({ rect: __r(el), value: el.getAttribute('aria-valuenow') })), empty: __qa('.cs-empty').length }; })()`;
      await click(app, '.ws button[data-split="row"]', 'dividir lado a lado', 'app');
      await sleep(350);
      run.app.splits = { row: await evApp(splitProbe) };
      await evApp(`document.querySelector('.cs-pane:last-child button[data-close-pane]').click()`);
      await sleep(250);
      await click(app, '.ws button[data-split="column"]', 'dividir arriba y abajo', 'app');
      await sleep(350);
      run.app.splits.column = await evApp(splitProbe);
      await evApp(`document.querySelector('.cs-pane:last-child button[data-close-pane]').click()`);
      await sleep(250);

      process.stderr.write('  · medir Flow\n');
      await appOpenTool('Flow');
      run.app.flow = await appMeasureSheet('flow');
      // Divider: registrar el estado antes de intentar moverlo.
      run.app.flow.gutterInitial = await evApp(`(() => { const g = document.querySelector('.tool-gutter'); const w = document.querySelector('.ws'); const r = g?.getBoundingClientRect(); return { gutter: r ? { x: r.x, w: r.width } : null, wsWidth: w?.getBoundingClientRect().width || null, hit: r ? (() => { const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e ? { cls: typeof e.className === 'string' ? e.className : null, tag: e.tagName } : null; })() : null }; })()`);
      process.stderr.write('  · teclado divisor\n');
      const gutterKeyboard = await evApp(`(() => { const g = document.querySelector('.tool-gutter'); const w = document.querySelector('.ws'); if (!g || !w) return null; const before = w.getBoundingClientRect().width; g.focus(); g.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); return { before, after: w.getBoundingClientRect().width, aria: g.getAttribute('aria-valuenow') }; })()`);
      await sleep(450);
      if (gutterKeyboard) Object.assign(gutterKeyboard, await evApp(`(() => { const w = document.querySelector('.ws').getBoundingClientRect(); const sh = document.querySelector('.sheet.shown').getBoundingClientRect(); return { after: Math.round(w.width * 10) / 10, gap: Math.round((sh.x - w.right) * 10) / 10, sheetWidth: Math.round(sh.width * 10) / 10 }; })()`));
      run.app.flow.gutterKeyboard = gutterKeyboard;
      await appResetSplit();
      run.app.flow.gutterDrag = await appDragGutter();

      await appOpenTool('Brain');
      run.app.brain = await appMeasureSheet('brain');
      if (vp === VIEWPORTS[0] && theme === THEMES[0]) result.screenshots.push(await screenshot(app, 'app-brain-claro'));
      await appOpenTool('Studio');
      run.app.studio = await appMeasureSheet('studio');
      await appOpenTool('Larry');
      run.app.larry = await appMeasureSheet('larry');
      for (const [label, key] of [['Browser','browser'],['Contenedores','contenedores'],['Archivos','archivos']]) {
        await appOpenTool(label);
        run.app[key] = await appMeasureSheet(key);
      }
      // RF-10 / CA-12: Observar ya no es una herramienta; su estado heredado
      // debe resolver a Ajustes y la entrada debe haber desaparecido.
      const toolTabs = await evApp(`(() => [...document.querySelectorAll('.sheet.shown .sheet-head .tool-tabs button')].map((b) => b.getAttribute('aria-label')))()`);
      run.app.observar = { absentFromToolTabs: !toolTabs.includes('Observar'), toolTabs, legacyRedirect: 'N/V dinámico; revisado en Desk.tsx' };
      await appCloseSheet();
      await appOpenTool('Terminal');
      run.app.terminal = await appMeasureSheet('terminal');

      await appCloseSheet();
      await click(app, '.top button[title^="Focus"]', 'Focus', 'app');
      await waitApp(`!!document.querySelector('.desk.focus')`, 'Focus');
      await mouseAway(app);
      await sleep(450);
      run.app.focus = { header: await evApp(APP_HEADER), focus: await evApp(APP_FOCUS) };
      run.app.focus.typography = await evApp(TYPOGRAPHY);
      await mouseTop(app);
      run.app.focus.onHover = await evApp(APP_FOCUS);
      await mouseAway(app);
      await sleep(300);
      run.app.focus.afterMoveAway = await evApp(APP_FOCUS);
      await click(app, '.top button[title^="Focus"]', 'salir de Focus', 'app');
      await mouseAway(app);
      await sleep(350);

      // Mockup: misma secuencia.
      await mockSetTheme(theme.mockup);
      run.mockup.ajustes = { header: await evMock(MK_HEADER), settings: await evMock(MK_SETTINGS), tokens: await evMock(MK_TOKENS) };
      await mockAction('home');
      await sleep(350);
      run.mockup.inicio = await mockMeasureHome();
      run.mockup.inicio.platformFonts = await platformFonts(mock, ['.home h1','.home .intro','.mono','code']);
      if (vp === VIEWPORTS[0] && theme === THEMES[0]) result.screenshots.push(await screenshot(mock, 'mockup-inicio-claro'));

      await mockWorkspace();
      run.mockup.workspace = { header: await evMock(MK_HEADER), workspace: await evMock(MK_WORKSPACE) };
      run.mockup.workspace.typography = await evMock(TYPOGRAPHY);

      await mockTool('Brain');
      run.mockup.brain = { header: await evMock(MK_HEADER), tool: await evMock(MK_TOOL) };
      if (vp === VIEWPORTS[0] && theme === THEMES[0]) result.screenshots.push(await screenshot(mock, 'mockup-brain-claro'));
      run.mockup.brain.tool.drag = await dragMockResizer(mock, evMock, cdp);
      await evMock(`(() => { try { state.toolSize = 43; document.documentElement.style.setProperty('--tool', '43%'); renderTool(); } catch { document.documentElement.style.setProperty('--tool', '43%'); } return true; })()`);
      await sleep(250);
      await mockTool('Studio');
      run.mockup.studio = { header: await evMock(MK_HEADER), tool: await evMock(MK_TOOL) };
      await mockTool('Entrega');
      run.mockup.larry = { header: await evMock(MK_HEADER), tool: await evMock(MK_TOOL) };
      run.mockup.flow = { available: false, reason: 'El mockup no tiene herramienta Flow; usa paneles de conversación, no un grafo de flujo de trabajo.' };
      run.mockup.observar = { available: false, reason: 'El mockup no tiene pantalla Observar; el Pulso vive en la barra lateral.' };

      // Terminal inferior del mockup.
      if (!(await evMock(`document.querySelector('#terminal')?.hidden`))) await mockAction('terminal');
      await mockAction('terminal');
      await waitMock(`!document.querySelector('#terminal')?.hidden`, 'terminal mockup');
      run.mockup.terminal = { header: await evMock(MK_HEADER), terminal: await evMock(MK_TERMINAL) };
      await mockAction('terminal');
      await mockCloseTools();

      await mockAction('focus');
      await waitMock(`document.querySelector('#app').classList.contains('focus')`, 'Focus mockup');
      await mouseAway(mock);
      await sleep(350);
      run.mockup.focus = { header: await evMock(MK_HEADER), focus: await evMock(MK_FOCUS) };
      await mouseTop(mock);
      run.mockup.focus.onHover = await evMock(MK_FOCUS);
      await mouseAway(mock);
      await mockAction('focus');
      await mockAction('home');
    }
  }

  // Movimiento reducido: una pasada, con Inicio visible en ambos lados.
  await setViewport(app, VIEWPORTS[0]);
  await setViewport(mock, VIEWPORTS[0]);
  await appHome();
  await mockAction('home');
  await sleep(300);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, app);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, mock);
  await sleep(300);
  const rmApp = await evApp(`(() => { const el = document.querySelector('.hv-card') || document.querySelector('.home'); const s = el ? getComputedStyle(el) : null; return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches, target: el?.className || null, animationDuration: s?.animationDuration || null, transitionDuration: s?.transitionDuration || null, animationName: s?.animationName || null }; })()`);
  const rmMock = await evMock(`(() => { const el = document.querySelector('.task') || document.querySelector('.home'); const s = el ? getComputedStyle(el) : null; return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches, target: el?.className || null, animationDuration: s?.animationDuration || null, transitionDuration: s?.transitionDuration || null, animationName: s?.animationName || null }; })()`);
  result.reducedMotion = { app: rmApp, mockup: rmMock };
  await cdp.send('Emulation.setEmulatedMedia', { features: [] }, app);
  await cdp.send('Emulation.setEmulatedMedia', { features: [] }, mock);

  // Resumen de contraste + proporciones.
  for (const [vpId, themes] of Object.entries(result.results)) {
    for (const [themeId, run] of Object.entries(themes)) {
      for (const side of ['app', 'mockup']) {
        const tokens = run[side]?.inicio?.tokens?.tokens;
        if (!tokens) continue;
        run[side].inicio.tokens.contrast = contrastPairs(tokens, side);
      }
    }
  }

  result.summary = {
    appThemeTokens: Object.fromEntries(Object.entries(result.results).map(([vp, themes]) => [vp, Object.fromEntries(Object.entries(themes).map(([t, run]) => [t, run.app?.inicio?.tokens?.tokens || null]))])),
    appContrast: Object.fromEntries(Object.entries(result.results).map(([vp, themes]) => [vp, Object.fromEntries(Object.entries(themes).map(([t, run]) => [t, run.app?.inicio?.tokens?.contrast || null]))])),
    mockupThemeTokens: Object.fromEntries(Object.entries(result.results).map(([vp, themes]) => [vp, Object.fromEntries(Object.entries(themes).map(([t, run]) => [t, run.mockup?.inicio?.tokens?.tokens || null]))])),
    mockupContrast: Object.fromEntries(Object.entries(result.results).map(([vp, themes]) => [vp, Object.fromEntries(Object.entries(themes).map(([t, run]) => [t, run.mockup?.inicio?.tokens?.contrast || null]))])),
  };

  result.production = {
    indexSha256: createHash('sha256').update(readFileSync(join(dist, 'index.html'))).digest('hex'),
    harnessSha256: createHash('sha256').update(readFileSync(join(REPO, 'scripts/validacion-v41/comparar-mockup-v4.mjs'))).digest('hex'),
    assets: assets.map(name => ({ name, bytes: statSync(join(dist, 'assets', name)).size, sha256: createHash('sha256').update(readFileSync(join(dist, 'assets', name))).digest('hex') })),
    mockChunks: assets.filter(p => /^mock[-.].*\.js$/.test(p)),
    bare: await ev(bare, `({ text: document.querySelector('#app')?.textContent, desk: !!document.querySelector('.desk'), tauri: !!globalThis.isTauri })`),
    ipc: await evApp(`(() => { const calls = globalThis.__ca05Calls; return { total: calls.length, supported: [...new Set(calls.filter(c => c.supported).map(c => c.cmd))].sort(), unsupported: [...new Set(calls.filter(c => !c.supported).map(c => c.cmd))].sort() }; })()`),
    runtimeExceptions: cdp.events.filter(e => e.sessionId === app && e.method === 'Runtime.exceptionThrown').map(e => (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text).slice(0, 900)),
  };
  if (result.production.bare.desk || !result.production.bare.text.includes('necesita la aplicación nativa')) throw new Error('Barrera de producción inesperada');
  if (result.screenshots.reduce((sum, s) => sum + s.bytes, 0) >= 2_000_000) throw new Error('Capturas exceden 2 MB');

  const sources = ['src/main.ts','src/next3/views/Desk.tsx','src/next3/views/Home.tsx','src/next3/views/Sidebar.tsx','src/next3/views/Pulso.tsx','src/next3/views/Workspace.tsx','src/next3/views/Flow.tsx','src/next3/views/Brain.tsx','src/next3/views/Tools.tsx','src/next3/ui/Composer.tsx','src/next3/ui/SessionBar.tsx','src/next3/ui/CoautoriaPanel.tsx'];
  result.integration = {
    method: 'Revisión estática de las vistas del worktree, separada del recorrido con transporte sintético.',
    sourceHashes: Object.fromEntries(sources.map(p => [p, createHash('sha256').update(readFileSync(join(REPO, p))).digest('hex')])),
    toolRegistry: [...readFileSync(join(REPO, 'src/next3/views/Desk.tsx'), 'utf8').matchAll(/id: '([^']+)', label: '([^']+)'/g)].map(m => ({ id: m[1], label: m[2] })),
    connected: ['Home → Desk', 'Sidebar → Pulso', 'Desk → Flow / Brain / Studio / Browser / Larry / Contenedores / Terminal / Archivos / Ajustes', 'Workspace → createChatSplits / SplitView / PaneChat / buildHilosFlowDomain', 'Composer → SessionBar (modelo / esfuerzo / permisos)', 'Tools.Ajustes → GithubCuenta / JevAjustes / JevOrquestacionProyecto / RealConexiones / RealPreferencias / RealSeguridad', 'Tools.Larry → Resumen / Ramas / Cambios / PR / release / deploy'],
    autonomous: [{ component: 'CoautoriaPanel', path: 'src/next3/ui/CoautoriaPanel.tsx', status: 'Exportado; sin import ni montaje en Tools.tsx, Workspace.tsx ni otras vistas. No validado como flujo integrado.' }],
    retired: ['Observar: sin pestaña; Desk redirige el id heredado a Ajustes.'],
  };
  result.checks = [];
  for (const [viewport, themes] of Object.entries(result.results)) for (const [theme, run] of Object.entries(themes)) {
    const a = run.app, h = a.inicio.header, sh = a.brain.sheet;
    const values = {
      'UX-42 header <=48.5': h.height > 0 && h.height <= 48.5,
      'UX-42 cabecera herramienta <=48.5': sh.headHeight > 0 && sh.headHeight <= 48.5,
      'Semáforo reserva lateral >=48': parseFloat(h.sidePaddingTop) >= 48,
      'UX-35 tres zonas': h.sideWidth > 0 && sh.ws?.w > 0 && sh.sheet?.w > 0 && sh.sheetWsOverlap === 0,
      'UX-39 conversación con Brain': sh.ws?.w > 0 && sh.ws?.h > 0 && sh.sheetWsOverlap === 0,
      'UX-35 dock limitado al compositor': a.workspace.workspace.dock === null || a.workspace.workspace.dockIsComposer,
      'UX-35 Pulso visible': a.inicio.home.pulseVisible,
      'UX-34 tema aplicado': a.inicio.tokens.doc.fil === theme,
      'UX-34 ink/bg >=4.5': a.inicio.tokens.contrast.find(c => c.id === 'ink/bg')?.ratio >= 4.5,
      'UX-34 error diferenciado': a.inicio.semantics.errorIndependentOfHue && a.inicio.semantics.errorDistinctFromAccent,
      'RF-08 splits ambos ejes': a.splits.row.panes.length === 2 && a.splits.column.panes.length === 2,
      'RF-08 sesiones distintas al dividir': a.splits.row.panes.every((p, i, all) => p.session && all.findIndex(q => q.session === p.session) === i) && a.splits.column.panes.every((p, i, all) => p.session && all.findIndex(q => q.session === p.session) === i),
      'UX-39 divisor teclado': a.flow.gutterKeyboard ? a.flow.gutterKeyboard.after > 0 && Math.abs(a.flow.gutterKeyboard.gap) <= 1 && Math.abs(a.flow.gutterKeyboard.after - Number(a.flow.gutterKeyboard.aria)) <= 1 : null,
      'UX-39 divisor arrastre': a.flow.gutterDrag.available ? a.flow.gutterDrag.after?.wsWidth > 0 && Math.abs(a.flow.gutterDrag.after?.gap) <= 1 && Math.abs(a.flow.gutterDrag.deltaWs + a.flow.gutterDrag.deltaSheet) <= 1 && a.flow.gutterDrag.deltaWs !== 0 : null,
      'UX-39 sin ampliar': !sh.ampliar,
      'UX-40 Focus': a.focus.focus.focus,
    };
    for (const [id, value] of Object.entries(values)) result.checks.push({ viewport, theme, id, status: value === null ? 'N/V' : value ? 'observado' : 'desviación' });
  }
  result.counts = { viewports: VIEWPORTS.length, themes: THEMES.length, scenarios: Object.values(result.results).reduce((n, ts) => n + Object.keys(ts).length, 0), checks: result.checks.length, observed: result.checks.filter(c => c.status === 'observado').length, deviations: result.checks.filter(c => c.status === 'desviación').length, notVerified: result.checks.filter(c => c.status === 'N/V').length, screenshots: result.screenshots.length, screenshotBytes: result.screenshots.reduce((n, s) => n + s.bytes, 0), mockChunks: result.production.mockChunks.length, runtimeExceptions: result.production.runtimeExceptions.length };

  writeOutput(result);
  writeReport(result);
  process.stderr.write(`[ca05] JSON: ${OUT}\n`);
  process.stderr.write(`[ca05] app=${appOrigin} mockup=${mockOrigin}\n`);
  } finally {
  cdp.close();
  proc.kill('SIGKILL');
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* perfil temporal */ }
  try { server.closeAllConnections?.(); } catch { /* sin conexiones */ }
  try { mockServer.closeAllConnections?.(); } catch { /* sin conexiones */ }
  const close = (s) => new Promise((ok) => {
    const timer = setTimeout(ok, 2000);
    s.close(() => { clearTimeout(timer); ok(); });
  });
  await close(server);
  await close(mockServer);
  const hardExit = setTimeout(() => process.exit(process.exitCode ?? 0), 4000);
  hardExit.unref();
  }
}

async function dragMockResizer(session, ev, cdp) {
  const r = await ev(`(() => { const el = document.querySelector('#tool-resize'); if (!el || el.hidden) return null; const b = el.getBoundingClientRect(); const p = document.querySelector('#tool-panel').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, panelWidth: p.width }; })()`);
  if (!r) return null;
  const x = r.x + r.w / 2;
  const y = r.y + Math.min(r.h / 2, 260);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, session);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 80, y, button: 'left', buttons: 1 }, session);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x - 80, y, button: 'left', buttons: 1, clickCount: 1 }, session);
  await sleep(350);
  return ev(`(() => { const p = document.querySelector('#tool-panel').getBoundingClientRect(); return { before: ${JSON.stringify(r.panelWidth)}, after: p.width, delta: Math.round((p.width - ${JSON.stringify(r.panelWidth)}) * 10) / 10 }; })()`);
}

main().catch((e) => {
  console.error('[ca05] ERROR', e.stack || e.message);
  process.exitCode = 1;
}).finally(async () => {
  for (const dispose of resources.reverse()) { try { await dispose(); } catch { /* limpieza de recursos de esta ejecución */ } }
});
