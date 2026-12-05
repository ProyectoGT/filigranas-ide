// Varios chats, un único espacio de herramientas y terminales por proyecto.
import { objetivoDe } from './objetivos';
import { enterIntent } from '../composerAssist.ts';
import { chatComposerHeight, chatPanes, closeChatPane, mapChatNodes, panelElementId, restoreChatLayout, selectPanelSession, splitChatPane, terminalChatMode, type ChatLayout, type ChatNode } from '../chatPanels.ts';
import { alPintar, pintarPronto, trasPintar } from './ciclo';

const STORAGE = 'filigranas.chat-panels.v1';
const layouts = new Map<string, ChatLayout>();
let saved: Record<string, unknown> = {};
try { const value = JSON.parse(localStorage.getItem(STORAGE) ?? '{}'); if (value && typeof value === 'object' && !Array.isArray(value)) saved = value; } catch { /* Primera apertura o almacenamiento no válido. */ }

const projectPath = () => PROJECTS.find((p) => p.id === S.project)?.ruta ?? PROJECTS.find((p) => p.id === S.project)?.path ?? S.project ?? '';
const projectKey = () => `${projectPath()}|${objetivoDe(S.session) ?? 'general'}`;
const sessions = () => Object.values(S.sessions).filter((s: any) => s.project === S.project && objetivoDe(s.id) === objetivoDe(S.session) && !S.archived[s.id]) as any[];
const current = () => layouts.get(projectKey())!;

function save() {
  for (const [key, layout] of layouts) saved[key] = layout;
  try { localStorage.setItem(STORAGE, JSON.stringify(saved)); } catch { /* El espacio sigue funcionando en memoria. */ }
}

function sync() {
  const key = projectKey(), available = new Set(sessions().map((s) => s.id));
  let layout = restoreChatLayout(layouts.get(key) ?? saved[key] ?? (objetivoDe(S.session) == null ? saved[projectPath()] : undefined), available, S.session);
  const active = chatPanes(layout.root).find((p) => p.key === layout.active)!;
  if (S.session && available.has(S.session) && active.session !== S.session) layout = selectPanelSession(layout, S.session);
  layouts.set(key, layout);
}

function selectLayout(layout: ChatLayout) {
  layouts.set(projectKey(), layout);
  const pane = chatPanes(layout.root).find((p) => p.key === layout.active)!;
  S.session = pane.session;
  if (pane.session) { S.lastSession[S.project] = pane.session; S.unread[pane.session] = false; }
  save();
}

function scopedMarkup(markup: string, key: string, active: boolean): string {
  const template = document.createElement('template');
  template.innerHTML = markup;
  for (const el of template.content.querySelectorAll<HTMLElement>('[id]')) {
    el.dataset.panelId = el.id;
    el.id = panelElementId(key, el.id, active);
  }
  for (const el of template.content.querySelectorAll<HTMLElement>('[data-fid]')) {
    el.dataset.panelFid = el.dataset.fid;
    el.dataset.fid = panelElementId(key, el.dataset.fid!, active);
  }
  for (const el of template.content.querySelectorAll<HTMLElement>('[for], [aria-controls], [aria-labelledby], [aria-describedby]')) {
    for (const attr of ['for', 'aria-controls', 'aria-labelledby', 'aria-describedby']) {
      const value = el.getAttribute(attr); if (!value) continue;
      el.dataset[`panelRef${attr.replaceAll('-', '')}`] = value;
      el.setAttribute(attr, value.split(' ').map((id) => panelElementId(key, id, active)).join(' '));
    }
  }
  return template.innerHTML;
}

/** Promote the pane before existing input/click handlers run, keeping their DOM targets alive. */
function activate(el: HTMLElement) {
  const key = el.dataset.chatPanel!;
  if (!current() || current().active === key) return;
  window.closeLayers(false);
  selectLayout({ ...current(), active: key });
  document.querySelectorAll<HTMLElement>('[data-chat-panel]').forEach((panel) => {
    const active = panel.dataset.chatPanel === key;
    panel.classList.toggle('is-active', active);
    for (const target of panel.querySelectorAll<HTMLElement>('[data-panel-id]')) target.id = panelElementId(panel.dataset.chatPanel!, target.dataset.panelId!, active);
    for (const target of panel.querySelectorAll<HTMLElement>('[data-panel-fid]')) target.dataset.fid = panelElementId(panel.dataset.chatPanel!, target.dataset.panelFid!, active);
    for (const target of panel.querySelectorAll<HTMLElement>('[for], [aria-controls], [aria-labelledby], [aria-describedby]')) {
      for (const attr of ['for', 'aria-controls', 'aria-labelledby', 'aria-describedby']) {
        const value = target.dataset[`panelRef${attr.replaceAll('-', '')}`];
        if (value) target.setAttribute(attr, value.split(' ').map((id) => panelElementId(panel.dataset.chatPanel!, id, active)).join(' '));
      }
    }
  });
}

export function montarPaneles() {
  const autosize = window.autosize;
  window.autosize = (el: HTMLTextAreaElement) => {
    const pane = el.closest<HTMLElement>('[data-chat-panel]');
    if (!pane) { autosize(el); return; }
    el.style.height = 'auto';
    el.style.height = `${chatComposerHeight(el.scrollHeight, pane.clientHeight)}px`;
  };
  alPintar(() => { if (S.dest === 'workbench') sync(); });
  window.visibleChatSessions = () => current() ? chatPanes(current().root).flatMap((p) => p.session ? [p.session] : []) : [S.session].filter(Boolean);
  // El primer envío convierte un borrador local en una sesión del núcleo.
  window.replacePanelSession = (oldId: string, newId: string) => {
    for (const [key, layout] of layouts) layouts.set(key, { ...layout, root: mapChatNodes(layout.root, (n) => n.kind === 'chat' && n.session === oldId ? { ...n, session: newId } : n) });
    save();
  };

  const renderSurface = window.renderThreadSurface;
  window.renderThreadSurface = (_session: any, L: any) => {
    if (!current()) sync();
    const layout = current();
    const draw = (node: ChatNode): string => {
      if (node.kind === 'split') return `<div class="chat-split chat-split-${node.direction}" data-chat-branch="${node.key}"><div class="chat-part" style="flex:${node.ratio}">${draw(node.first)}</div><div class="chat-divider" data-chat-divider="${node.key}" tabindex="0" role="separator" aria-label="Tamaño de los paneles de chat" aria-orientation="${node.direction === 'row' ? 'vertical' : 'horizontal'}" aria-valuenow="${node.ratio}" aria-valuemin="20" aria-valuemax="80"></div><div class="chat-part" style="flex:${100 - node.ratio}">${draw(node.second)}</div></div>`;
      const active = node.key === layout.active, session = node.session ? S.sessions[node.session] : null;
      const selected = S.session;
      let body: string;
      try {
        S.session = node.session;
        body = scopedMarkup(session ? renderSurface(session, L) : `<div class="chat-empty"><p>Abre otro chat en este panel.</p><button class="btn primary" data-act="chatnew">${icon('plus')} Nueva sesión</button><button class="btn ghost" data-act="chatchoose">Elegir sesión existente…</button></div>`, node.key, active);
      } catch (error) {
        console.error('No se pudo dibujar el panel de chat', node.session, error);
        body = `<div class="chat-empty" role="alert"><p>No se pudo mostrar esta conversación. Los demás paneles siguen disponibles.</p><button class="btn" data-act="chatretry">Reintentar</button><button class="btn ghost" data-act="chatchoose">Elegir otra sesión…</button></div>`;
      } finally { S.session = selected; }
      const name = session?.title ?? 'Nuevo panel';
      return `<section class="chat-panel ${active ? 'is-active' : ''}" data-chat-panel="${node.key}" data-chat-session="${esc(node.session ?? '')}" aria-label="Panel de chat: ${esc(name)}">${body}</section>`;
    };
    return `<div class="chat-panels">${draw(layout.root)}</div>`;
  };

  const renderTray = window.renderTray;
  window.renderTray = (maxed: boolean) => {
    const template = document.createElement('template');
    template.innerHTML = renderTray(maxed);
    const bar = template.content.querySelector('.tray-strip, .tray-bar');
    if (bar) {
      const count = current() ? chatPanes(current().root).length : 1;
      bar.insertAdjacentHTML('beforeend', `<div class="chat-pane-tools" role="group" aria-label="Paneles de chat"><button class="ib" data-act="chatsplit" data-direction="row" aria-label="Dividir chat a la derecha" title="Dividir chat a la derecha">${splitIcon('row')}</button><button class="ib" data-act="chatsplit" data-direction="column" aria-label="Dividir chat hacia abajo" title="Dividir chat hacia abajo">${splitIcon('column')}</button>${count > 1 ? `<button class="ib" data-act="chatclose" aria-label="Cerrar panel de chat activo" title="Cerrar panel de chat activo · la sesión se conserva">${icon('x')}</button>` : ''}</div>`);
    }
    return template.innerHTML;
  };

  ACT.chatsplit = (el) => {
    window.trayOf(S.project).max = false;
    const shown = new Set(window.visibleChatSessions());
    const next = sessions().find((s) => !shown.has(s.id));
    selectLayout(splitChatPane(current(), current().active, el.dataset.direction === 'column' ? 'column' : 'row', `p${crypto.randomUUID()}`, next?.id ?? null));
    S._focus = '#composer'; render();
  };
  ACT.chatclose = () => { selectLayout(closeChatPane(current(), current().active)); S._focus = '#composer'; render(); };
  ACT.chatnew = () => window.newSession();
  ACT.chatretry = () => render();
  ACT.chatchoose = (el) => window.openMenu(el, [
    { l: 'Nueva sesión', i: 'plus', fn: () => window.newSession() }, { sep: true },
    ...sessions().map((s) => ({ l: s.title, d: `${PROVIDERS[s.provider]?.name ?? s.provider} · ${s.kind === 'pm' ? 'Project Manager' : 'Sesión directa'}`, check: s.id === S.session, fn: () => { selectLayout(selectPanelSession(current(), s.id)); S._focus = '#composer'; render(); } })),
  ], { label: 'Sesión del panel', w: 300 });

  let pointerDown = false, focusChanged = false;
  const contextualize = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-chat-panel]') : null;
    if (!target) return;
    if (event.type === 'pointerdown') pointerDown = true;
    const changed = current()?.active !== target.dataset.chatPanel;
    activate(target);
    focusChanged ||= changed;
    // Repainting on pointerdown would remove the control before its click arrives.
    if (focusChanged && (event.type === 'click' || event.type === 'input' || (event.type === 'focusin' && !pointerDown))) { focusChanged = false; pintarPronto(); }
  };
  // Window capture runs before all legacy document handlers, including paste and permissions.
  for (const name of ['pointerdown', 'focusin', 'click', 'keydown', 'input', 'change', 'paste', 'contextmenu', 'submit']) window.addEventListener(name, contextualize, true);
  window.addEventListener('pointerup', () => { setTimeout(() => { pointerDown = false; if (focusChanged) { focusChanged = false; pintarPronto(); } }, 0); }, true);
  window.addEventListener('pointercancel', () => { pointerDown = false; if (focusChanged) { focusChanged = false; pintarPronto(); } }, true);
  // Intro envía y Mayús+Intro añade una línea, en todos los compositores.
  let composedAt = -Infinity;
  window.addEventListener('compositionend', () => { composedAt = Date.now(); }, true);
  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLTextAreaElement;
    if (target.id !== 'composer' || S.sheet) return;
    const intent = enterIntent(event, composedAt);
    if (!intent) return;
    // Los menús de / y @ conservan su navegación y selección con Enter.
    if (S.menu || S.pop || S.palette || S.attnOpen) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (intent === 'send') void window.send();
  }, true);

  const resize = (key: string, ratio: number) => {
    const value = Math.max(20, Math.min(80, ratio));
    layouts.set(projectKey(), { ...current(), root: mapChatNodes(current().root, (n) => n.kind === 'split' && n.key === key ? { ...n, ratio: value } : n) });
    const branch = document.querySelector<HTMLElement>(`[data-chat-branch="${key}"]`);
    if (branch) {
      (branch.children[0] as HTMLElement).style.flex = String(value);
      (branch.children[2] as HTMLElement).style.flex = String(100 - value);
      branch.children[1].setAttribute('aria-valuenow', String(Math.round(value)));
      branch.querySelectorAll<HTMLTextAreaElement>('textarea').forEach((el) => window.autosize(el));
    }
  };
  document.addEventListener('pointerdown', (event) => {
    const divider = (event.target as Element).closest<HTMLElement>('[data-chat-divider]'); if (!divider || event.button !== 0) return;
    event.preventDefault();
    const branch = divider.parentElement!, key = divider.dataset.chatDivider!, rect = branch.getBoundingClientRect(), row = branch.classList.contains('chat-split-row');
    const move = (e: PointerEvent) => resize(key, (row ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height) * 100);
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); save(); render(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  });
  document.addEventListener('keydown', (event) => {
    const divider = (event.target as Element).closest<HTMLElement>('[data-chat-divider]'); if (!divider) return;
    const row = divider.parentElement!.classList.contains('chat-split-row'), keys = row ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const direction = keys.indexOf(event.key); if (direction < 0) return;
    event.preventDefault(); resize(divider.dataset.chatDivider!, Number(divider.getAttribute('aria-valuenow')) + (direction ? 5 : -5)); save();
  });
  document.addEventListener('scroll', (event) => {
    const target = event.target as HTMLElement;
    const sid = target.closest?.<HTMLElement>('[data-chat-panel]')?.dataset.chatSession;
    if (!sid || !target.classList?.contains('thread-scroll')) return;
    if (S.tail?.[sid] && target.scrollHeight - target.scrollTop - target.clientHeight > 120) S.tail[sid] = false;
  }, true);
  const fitPane = (pane: HTMLElement) => {
    const compact = terminalChatMode(pane.clientWidth, pane.clientHeight);
    pane.classList.toggle('is-terminal', compact);
    const composer = pane.querySelector<HTMLTextAreaElement>('[data-panel-id="composer"]');
    if (composer) {
      composer.dataset.fullPlaceholder ??= composer.placeholder;
      composer.placeholder = compact ? 'Mensaje · / comandos' : composer.dataset.fullPlaceholder;
      composer.setAttribute('aria-description', `Intro para enviar. Mayúsculas e Intro para nueva línea.${compact ? ' Barra para cambiar modelo, permisos u otras opciones.' : ''}`);
      window.autosize(composer);
    }
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => entries.forEach((entry) => fitPane(entry.target as HTMLElement)));
  trasPintar(() => {
    observer?.disconnect();
    document.querySelectorAll<HTMLElement>('[data-chat-panel]').forEach((pane) => { fitPane(pane); observer?.observe(pane); });
    if (S.dest === 'workbench') save();
  });
}

function splitIcon(direction: 'row' | 'column') {
  return `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1"/><path d="${direction === 'row' ? 'M8 2.5v11' : 'M2 8h12'}"/></svg>`;
}
