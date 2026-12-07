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

/** Local storage is untrusted; discard invalid references and duplicate chats. */
export function restoreChatLayout(value: unknown, sessions: Set<string>, fallback: string | null): ChatLayout {
  const keys = new Set<string>(), used = new Set<string>();
  const node = (raw: unknown, depth = 0): ChatNode | null => {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    if (typeof rec.key !== 'string' || !/^[\w-]{1,100}$/.test(rec.key) || keys.has(rec.key) || depth > 12) return null;
    keys.add(rec.key);
    if (rec.kind === 'chat') {
      const session = typeof rec.session === 'string' && sessions.has(rec.session) && !used.has(rec.session) ? rec.session : null;
      if (session) used.add(session);
      return { kind: 'chat', key: rec.key, session };
    }
    if (rec.kind !== 'split' || (rec.direction !== 'row' && rec.direction !== 'column')) return null;
    const first = node(rec.first, depth + 1), second = node(rec.second, depth + 1);
    if (!first || !second) return first ?? second;
    return { kind: 'split', key: rec.key, direction: rec.direction, ratio: typeof rec.ratio === 'number' && Number.isFinite(rec.ratio) ? Math.min(80, Math.max(20, rec.ratio)) : 50, first, second };
  };
  const raw = value as any;
  const root = node(raw?.root) ?? { kind: 'chat', key: 'main', session: fallback && sessions.has(fallback) ? fallback : null };
  return { root, active: chatPanes(root).some((p) => p.key === raw?.active) ? raw.active : chatPanes(root)[0].key };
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
