export type ChatPane = { kind: 'chat'; key: string; session: string | null };
export type ChatSplit = { kind: 'split'; key: string; direction: 'row' | 'column'; ratio: number; first: ChatNode; second: ChatNode };
export type ChatNode = ChatPane | ChatSplit;
export type ChatLayout = { root: ChatNode; active: string };

export function chatPanes(node: ChatNode): ChatPane[] {
  return node.kind === 'chat' ? [node] : [...chatPanes(node.first), ...chatPanes(node.second)];
}

export function mapChatNodes(node: ChatNode, change: (node: ChatNode) => ChatNode): ChatNode {
  return change(node.kind === 'chat' ? node : { ...node, first: mapChatNodes(node.first, change), second: mapChatNodes(node.second, change) });
}

export function splitChatPane(layout: ChatLayout, key: string, direction: 'row' | 'column', newKey: string, session: string | null): ChatLayout {
  if (!chatPanes(layout.root).some((p) => p.key === key)) return layout;
  return { active: newKey, root: mapChatNodes(layout.root, (n) => n.kind === 'chat' && n.key === key
    ? { kind: 'split', key: `split-${newKey}`, direction, ratio: 50, first: n, second: { kind: 'chat', key: newKey, session } } : n) };
}

export function closeChatPane(layout: ChatLayout, key: string): ChatLayout {
  const remove = (node: ChatNode): ChatNode | null => {
    if (node.kind === 'chat') return node.key === key ? null : node;
    const first = remove(node.first), second = remove(node.second);
    return first && second ? { ...node, first, second } : first ?? second;
  };
  const root = remove(layout.root) ?? { kind: 'chat', key, session: null };
  return { root, active: chatPanes(root).some((p) => p.key === layout.active) ? layout.active : chatPanes(root)[0].key };
}

export function selectPanelSession(layout: ChatLayout, session: string | null): ChatLayout {
  const existing = session && chatPanes(layout.root).find((p) => p.session === session);
  if (existing) return { ...layout, active: existing.key };
  return { ...layout, root: mapChatNodes(layout.root, (n) => n.kind === 'chat' && n.key === layout.active ? { ...n, session } : n) };
}

/** Local storage is untrusted; discard invalid references and duplicate chats.
 * `shared` permite el mismo chat canónico en varios paneles (vistas de una sola sesión, RF-08). */
export function restoreChatLayout(value: unknown, sessions: Set<string>, fallback: string | null, opts: { shared?: boolean } = {}): ChatLayout {
  const keys = new Set<string>(), used = new Set<string>();
  const node = (raw: unknown, depth = 0): ChatNode | null => {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    if (typeof rec.key !== 'string' || !/^[\w-]{1,100}$/.test(rec.key) || keys.has(rec.key) || depth > 12) return null;
    keys.add(rec.key);
    if (rec.kind === 'chat') {
      const session = typeof rec.session === 'string' && sessions.has(rec.session) && (opts.shared || !used.has(rec.session)) ? rec.session : null;
      if (session) used.add(session);
      return { kind: 'chat', key: rec.key, session };
    }
    if (rec.kind !== 'split' || (rec.direction !== 'row' && rec.direction !== 'column')) return null;
    if (opts.shared && countPanes(rec, 0) > MAX_CHAT_PANES) return null;
    const first = node(rec.first, depth + 1), second = node(rec.second, depth + 1);
    if (!first || !second) return first ?? second;
    return { kind: 'split', key: rec.key, direction: rec.direction, ratio: typeof rec.ratio === 'number' && Number.isFinite(rec.ratio) ? Math.min(80, Math.max(20, rec.ratio)) : 50, first, second };
  };
  const raw = value as any;
  const root = node(raw?.root) ?? { kind: 'chat', key: 'main', session: fallback && sessions.has(fallback) ? fallback : null };
  return { root, active: chatPanes(root).some((p) => p.key === raw?.active) ? raw.active : chatPanes(root)[0].key };
}

/** Tope de paneles simultáneos: más allá cada panel queda por debajo del ancho útil. */
export const MAX_CHAT_PANES = 6;
export const SPLIT_RATIO_MIN = 20;
export const SPLIT_RATIO_MAX = 80;

function countPanes(raw: unknown, depth: number): number {
  if (!raw || typeof raw !== 'object' || depth > 12) return 0;
  const rec = raw as Record<string, unknown>;
  return rec.kind === 'split' ? countPanes(rec.first, depth + 1) + countPanes(rec.second, depth + 1) : 1;
}

/** Clave nueva que no colisiona con ningún panel ni división del árbol. */
export function nextPaneKey(layout: ChatLayout): string {
  const used = new Set<string>();
  const walk = (n: ChatNode) => { used.add(n.key); if (n.kind === 'split') { walk(n.first); walk(n.second); } };
  walk(layout.root);
  let i = 1;
  while (used.has(`p${i}`) || used.has(`split-p${i}`)) i++;
  return `p${i}`;
}

/** Divide el panel con otra vista de la misma sesión canónica (no crea ni duplica sesiones). */
export function splitSharedPane(layout: ChatLayout, key: string, direction: 'row' | 'column'): ChatLayout {
  const pane = chatPanes(layout.root).find((p) => p.key === key);
  if (!pane || chatPanes(layout.root).length >= MAX_CHAT_PANES) return layout;
  return splitChatPane(layout, key, direction, nextPaneKey(layout), pane.session);
}

export function focusChatPane(layout: ChatLayout, key: string): ChatLayout {
  return chatPanes(layout.root).some((p) => p.key === key) && layout.active !== key ? { ...layout, active: key } : layout;
}

/** Elige o mueve la sesión de un panel concreto; otro panel puede mostrar la misma sesión. */
export function assignPaneSession(layout: ChatLayout, key: string, session: string | null): ChatLayout {
  if (!chatPanes(layout.root).some((p) => p.key === key)) return layout;
  return { active: key, root: mapChatNodes(layout.root, (n) => n.kind === 'chat' && n.key === key ? { ...n, session } : n) };
}

export function resizeChatSplit(layout: ChatLayout, splitKey: string, ratio: number): ChatLayout {
  if (!Number.isFinite(ratio)) return layout;
  const r = Math.round(Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) * 10) / 10;
  return { ...layout, root: mapChatNodes(layout.root, (n) => n.kind === 'split' && n.key === splitKey ? { ...n, ratio: r } : n) };
}

/** Sesiones canónicas visibles: una por id aunque varios paneles la muestren (un solo run por sesión). */
export function canonicalSessions(layout: ChatLayout): string[] {
  return [...new Set(chatPanes(layout.root).map((p) => p.session).filter((s): s is string => !!s))];
}

export function activeChatPane(layout: ChatLayout): ChatPane {
  const panes = chatPanes(layout.root);
  return panes.find((p) => p.key === layout.active) ?? panes[0];
}

/** Ancho del chat junto a una herramienta (UX-39): ni el chat ni la herramienta quedan inutilizables. */
export const WORKSPACE_MIN = 300;
export const TOOL_MIN = 360;
export function clampWorkspaceWidth(width: number, total: number): number {
  const max = Math.max(WORKSPACE_MIN, total - TOOL_MIN);
  return Math.round(Math.min(max, Math.max(WORKSPACE_MIN, Number.isFinite(width) ? width : WORKSPACE_MIN)));
}

export function panelElementId(panel: string, original: string, active: boolean): string {
  return active ? original : `${panel}--${original}`;
}

export function chatComposerHeight(contentHeight: number, panelHeight: number): number {
  return Math.min(contentHeight, Math.max(28, Math.min(120, panelHeight / 4)));
}

export function terminalChatMode(width: number, height: number): boolean {
  return width < 560 || height < 380;
}
