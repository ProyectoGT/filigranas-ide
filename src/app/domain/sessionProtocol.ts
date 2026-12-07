// Normalizador puro del protocolo real de Claude Code y ACP (Codex/Gemini/OpenCode)
// emitido por `src-tauri/src/claude.rs` y `src-tauri/src/acp.rs`.
import type { StreamTurnItem } from '../../ui/components/StreamTurnList.ts';

export interface ParsedPermissionEvent {
  requestId: string;
  toolName: string;
  summary: string;
}

export type NormalizedSessionEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'assistant_final'; text: string }
  | { kind: 'permission'; perm: ParsedPermissionEvent }
  | { kind: 'turn_end'; reason: 'result' | 'turn_end' | 'done' | 'exit' | 'paused' | 'error'; error?: string }
  | { kind: 'ignore' };

function extractContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string') {
        parts.push(block);
      } else if (block && typeof block === 'object') {
        const b = block as Record<string, unknown>;
        if (b.type === 'text' && typeof b.text === 'string') {
          parts.push(b.text);
        } else if (typeof b.text === 'string') {
          parts.push(b.text);
        }
      }
    }
    return parts.join('');
  }
  if (content && typeof content === 'object') {
    const c = content as Record<string, unknown>;
    if (typeof c.text === 'string') return c.text;
  }
  return '';
}

function summarizeInput(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input == null) return '';
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return String(input);
  }
}

/**
 * Normaliza un evento crudo del bus `session` de Tauri (Claude Code CLI o ACP).
 */
export function normalizeSessionMsg(raw: unknown): NormalizedSessionEvent {
  if (!raw || typeof raw !== 'object') return { kind: 'ignore' };
  const msg = raw as Record<string, unknown>;
  const type = typeof msg.type === 'string' ? msg.type : '';

  // 1. Claude Code: control_request { request_id, request: { tool_name, input } }
  if (type === 'control_request') {
    const reqId = typeof msg.request_id === 'string' ? msg.request_id : typeof msg.requestId === 'string' ? msg.requestId : '';
    if (!reqId) return { kind: 'ignore' };
    const req = (msg.request && typeof msg.request === 'object' ? msg.request : {}) as Record<string, unknown>;
    const toolName = String(req.tool_name ?? msg.tool_name ?? 'herramienta');
    const summary = summarizeInput(req.input ?? msg.tool_input ?? {});
    return { kind: 'permission', perm: { requestId: reqId, toolName, summary } };
  }

  // 2. ACP: permission { requestId, toolCall: { title, kind, rawInput } }
  if (type === 'permission') {
    const reqId = String(msg.requestId ?? msg.request_id ?? '');
    if (!reqId) return { kind: 'ignore' };
    const toolCall = (msg.toolCall && typeof msg.toolCall === 'object' ? msg.toolCall : {}) as Record<string, unknown>;
    const toolName = String(toolCall.title ?? toolCall.kind ?? msg.tool_name ?? 'herramienta ACP');
    const summary = summarizeInput(toolCall.rawInput ?? toolCall.input ?? msg.params ?? {});
    return { kind: 'permission', perm: { requestId: reqId, toolName, summary } };
  }

  // 3. Claude Code: stream_event -> content_block_delta -> text_delta
  if (type === 'stream_event' && msg.event && typeof msg.event === 'object') {
    const ev = msg.event as Record<string, unknown>;
    if (ev.type === 'content_block_delta' && ev.delta && typeof ev.delta === 'object') {
      const delta = ev.delta as Record<string, unknown>;
      if (typeof delta.text === 'string' && delta.text.length > 0) {
        return { kind: 'delta', text: delta.text };
      }
    }
    return { kind: 'ignore' };
  }

  // 4. ACP: update -> agent_message_chunk
  if (type === 'update') {
    const upd = (msg.update && typeof msg.update === 'object' ? msg.update : msg) as Record<string, unknown>;
    const updateKind = String(upd.sessionUpdate ?? upd.kind ?? '');
    if (updateKind === 'agent_message_chunk' || updateKind === 'message_chunk') {
      const text = extractContentText(upd.content ?? upd.text ?? upd.delta);
      if (text) return { kind: 'delta', text };
    }
    return { kind: 'ignore' };
  }

  // 5. Deltas planos (mock / adaptadores simples)
  if (type === 'delta' || type === 'assistant_delta' || typeof msg.delta === 'string') {
    const text = typeof msg.delta === 'string' ? msg.delta : typeof msg.text === 'string' ? msg.text : '';
    return text ? { kind: 'delta', text } : { kind: 'ignore' };
  }

  // 6. Claude Code / genérico: mensaje final `assistant`
  if (type === 'assistant') {
    const nested = msg.message && typeof msg.message === 'object'
      ? extractContentText((msg.message as Record<string, unknown>).content)
      : '';
    const flat = typeof msg.text === 'string' ? msg.text : extractContentText(msg.content);
    const text = nested || flat;
    return text ? { kind: 'assistant_final', text } : { kind: 'ignore' };
  }

  // 7. Cierre de turno / salida / pausa / error
  if (type === 'result' || type === 'turn_end' || type === 'done' || type === 'exit' || type === 'paused' || type === 'error') {
    const errText =
      typeof msg.error === 'string'
        ? msg.error
        : typeof msg.message === 'string' && type === 'error'
          ? msg.message
          : undefined;
    return { kind: 'turn_end', reason: type, error: errText };
  }

  return { kind: 'ignore' };
}

/**
 * Convierte un elemento del historial (`session_history`) —Claude Code anidado o ACP/mock plano—
 * en un `StreamTurnItem` limpio (o `null` si es un evento interno de control sin texto visible).
 */
export function parseHistoryEntry(raw: unknown, sid: string, idx: number): StreamTurnItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const type = typeof rec.type === 'string' ? rec.type : '';

  // Formato Claude Code: { type: 'user'|'assistant', message: { role, content: [...] } }
  if (rec.message && typeof rec.message === 'object') {
    const m = rec.message as Record<string, unknown>;
    const roleRaw = String(m.role ?? type);
    const text = extractContentText(m.content);
    if (!text.trim()) return null;
    const role: StreamTurnItem['role'] =
      roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'agent';
    return {
      id: `h-${sid}-${idx}`,
      role,
      author: role === 'user' ? 'Tú' : role === 'system' ? 'Sistema' : 'Agente',
      text,
    };
  }

  // Formato plano (ACP / mock): { role, text | content }
  const text = typeof rec.text === 'string' ? rec.text : extractContentText(rec.content);
  if (!text.trim()) return null;
  const roleRaw = String(rec.role ?? type);
  const role: StreamTurnItem['role'] =
    roleRaw === 'user' ? 'user' : roleRaw === 'system' ? 'system' : 'agent';
  return {
    id: `h-${sid}-${idx}`,
    role,
    author: role === 'user' ? 'Tú' : role === 'system' ? 'Sistema' : 'Agente',
    text,
  };
}
