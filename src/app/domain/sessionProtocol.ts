// Normalizador puro del protocolo real de Claude Code y ACP (Codex/Gemini/OpenCode)
// emitido por `src-tauri/src/claude.rs` y `src-tauri/src/acp.rs`.
import type { StreamTurnItem, TurnTool } from '../../ui/components/StreamTurnList.ts';

export interface ParsedPermissionEvent {
  requestId: string;
  toolName: string;
  summary: string;
}

export type NormalizedSessionEvent =
  | { kind: 'delta'; text: string }
  /** Razonamiento que el proveedor publica como tal; nunca forma parte del texto visible. */
  | { kind: 'reasoning_delta'; text: string }
  | { kind: 'assistant_final'; text: string; tools?: TurnTool[]; reasoning?: string }
  | { kind: 'tools'; tools: TurnTool[]; reasoning?: string }
  | { kind: 'tool_result'; results: { id: string; ok: boolean }[] }
  | { kind: 'user_chunk'; text: string }
  | { kind: 'replay' }
  | { kind: 'ready'; running: boolean }
  | { kind: 'permission'; perm: ParsedPermissionEvent }
  | { kind: 'turn_end'; reason: 'result' | 'turn_end' | 'done' | 'exit' | 'paused' | 'error'; error?: string }
  | { kind: 'ignore' };

/** Bloques de razonamiento: jamás se cuentan como respuesta visible. */
const REASONING_BLOCKS = new Set(['thinking', 'redacted_thinking', 'reasoning']);

function extractContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string') {
        parts.push(block);
      } else if (block && typeof block === 'object') {
        const b = block as Record<string, unknown>;
        if (!REASONING_BLOCKS.has(String(b.type)) && typeof b.text === 'string') parts.push(b.text);
      }
    }
    return parts.join('');
  }
  if (content && typeof content === 'object') {
    const c = content as Record<string, unknown>;
    if (!REASONING_BLOCKS.has(String(c.type)) && typeof c.text === 'string') return c.text;
  }
  return '';
}

/** Texto real de los bloques `thinking` de Claude Code; vacío si el proveedor no lo aporta. */
function extractReasoning(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim())
    .map((b) => b.thinking as string)
    .join('\n\n');
}

/** Motivo legible de un error: cadena, `{ message }` de JSON-RPC o lista `errors` de Claude Code. */
function errorText(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined;
  if (Array.isArray(value)) return value.map(errorText).filter(Boolean).join('\n') || undefined;
  if (value && typeof value === 'object') return errorText((value as Record<string, unknown>).message);
  return undefined;
}

const brief = (input: any): string =>
  String(input?.file_path ?? input?.notebook_path ?? input?.filePath ?? input?.path ?? input?.pattern ?? input?.url ?? input?.query ?? input?.description ?? input?.command ?? '');

function toolKind(name: string): TurnTool['kind'] {
  if (/^(write|edit|multiedit|notebookedit|delete|move)$/i.test(name)) return 'edit';
  if (/^(bash|powershell|execute|bashoutput|killshell)$/i.test(name)) return 'run';
  if (/^(grep|glob|search|toolsearch)$/i.test(name)) return 'search';
  if (/^(webfetch|websearch|fetch)$/i.test(name)) return 'browse';
  return /^read$/i.test(name) ? 'read' : 'run';
}

/** Acciones (`tool_use`) de un mensaje de Claude Code. */
function claudeTools(content: unknown): TurnTool[] {
  if (!Array.isArray(content)) return [];
  return content.filter((b) => b?.type === 'tool_use').map((b) => {
    const name = String(b.name ?? 'herramienta');
    const run = /^(bash|powershell)$/i.test(name);
    return { id: String(b.id), kind: toolKind(name), label: (run ? String(b.input?.command ?? '') : brief(b.input)) || name, detail: name, status: 'running' as const };
  });
}

function toolResults(content: unknown): { id: string; ok: boolean }[] {
  if (!Array.isArray(content)) return [];
  return content.filter((b) => b?.type === 'tool_result').map((b) => ({ id: String(b.tool_use_id), ok: !b.is_error }));
}

const ACP_STATUS: Record<string, TurnTool['status']> = { completed: 'ok', failed: 'failed' };

function summarizeInput(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input == null) return '';
  // Lo que se autoriza, legible: el comando o la ruta primero. Si hay más datos se muestran todos: nunca se ocultan.
  if (typeof input === 'object' && !Array.isArray(input)) {
    const { command, file_path, ...resto } = input as Record<string, unknown>;
    if (typeof command === 'string' && command.trim() && file_path === undefined && !Object.keys(resto).length) return command;
    if (typeof file_path === 'string' && file_path.trim() && command === undefined && !Object.keys(resto).length) return file_path;
  }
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

  // Los mensajes internos de un subagente no son la respuesta de esta conversación.
  if (msg.parent_tool_use_id && type !== 'control_request') return { kind: 'ignore' };
  if (type === 'replay') return { kind: 'replay' };
  if (type === 'ready') return { kind: 'ready', running: msg.running === true };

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
      if (delta.type === 'thinking_delta' || typeof delta.thinking === 'string') {
        return typeof delta.thinking === 'string' && delta.thinking ? { kind: 'reasoning_delta', text: delta.thinking } : { kind: 'ignore' };
      }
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
    if (updateKind === 'agent_thought_chunk') {
      const text = extractContentText(upd.content ?? upd.text);
      return text ? { kind: 'reasoning_delta', text } : { kind: 'ignore' };
    }
    if (updateKind === 'user_message_chunk') {
      const text = extractContentText(upd.content ?? upd.text);
      if (text) return { kind: 'user_chunk', text };
    }
    if ((updateKind === 'tool_call' || updateKind === 'tool_call_update') && upd.toolCallId != null) {
      const id = String(upd.toolCallId);
      if (updateKind === 'tool_call') {
        const name = String(upd.kind ?? 'execute');
        return { kind: 'tools', tools: [{ id, kind: toolKind(name), label: String(upd.title ?? name), status: ACP_STATUS[String(upd.status)] ?? 'running' }] };
      }
      const status = ACP_STATUS[String(upd.status)];
      if (status) return { kind: 'tool_result', results: [{ id, ok: status === 'ok' }] };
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
    const content = msg.message && typeof msg.message === 'object' ? (msg.message as Record<string, unknown>).content : undefined;
    const nested = extractContentText(content);
    const flat = typeof msg.text === 'string' ? msg.text : extractContentText(msg.content);
    const text = nested || flat;
    const tools = claudeTools(content);
    const reasoning = extractReasoning(content) || extractReasoning(msg.content);
    const extra = { ...(tools.length ? { tools } : {}), ...(reasoning ? { reasoning } : {}) };
    if (text) return { kind: 'assistant_final', text, ...extra };
    if (tools.length) return { kind: 'tools', tools, ...(reasoning ? { reasoning } : {}) };
    return reasoning ? { kind: 'reasoning_delta', text: reasoning } : { kind: 'ignore' };
  }

  // Resultado de las acciones: Claude Code lo devuelve como mensaje `user`.
  if (type === 'user') {
    const results = toolResults((msg.message as Record<string, unknown> | undefined)?.content);
    return results.length ? { kind: 'tool_result', results } : { kind: 'ignore' };
  }

  // 7. Cierre de turno / salida / pausa / error
  if (type === 'result' || type === 'turn_end' || type === 'done' || type === 'exit' || type === 'paused' || type === 'error') {
    let errText = errorText(msg.error) ?? (type === 'error' ? errorText(msg.message) : undefined);
    // Claude Code: un `result` fallido puede venir sin texto (`error_max_turns`,
    // `error_during_execution`); nunca se presenta como éxito.
    const subtype = typeof msg.subtype === 'string' ? msg.subtype : '';
    if (!errText && type === 'result' && (msg.is_error === true || subtype.startsWith('error'))) {
      errText = errorText(msg.result) ?? errorText(msg.errors) ?? (subtype || 'error');
    }
    return { kind: 'turn_end', reason: type, error: errText };
  }

  return { kind: 'ignore' };
}

/**
 * Convierte un elemento del historial (`session_history`) —Claude Code anidado o ACP/mock plano—
 * en un `StreamTurnItem` limpio (o `null` si es un evento interno de control sin texto visible).
 */
export type HistoryTurn = StreamTurnItem & { reasoning?: string };

export function parseHistoryEntry(raw: unknown, sid: string, idx: number): HistoryTurn | null {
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
    const reasoning = role === 'agent' ? extractReasoning(m.content) : '';
    return {
      id: `h-${sid}-${idx}`,
      role,
      author: role === 'user' ? 'Tú' : role === 'system' ? 'Sistema' : 'Agente',
      text,
      ...(reasoning ? { reasoning } : {}),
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

/** Historial completo: textos y acciones agrupadas en el turno del agente que las pidió. */
export function historyTurns(entries: readonly unknown[], sid: string): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  // Claude Code guarda cada bloque `thinking` en su propia entrada: se une al siguiente turno del agente.
  let pendingReasoning = '';
  const withReasoning = (turn: HistoryTurn) => {
    if (!pendingReasoning) return;
    turn.reasoning = turn.reasoning ? `${pendingReasoning}\n\n${turn.reasoning}` : pendingReasoning;
    pendingReasoning = '';
  };
  entries.forEach((raw, idx) => {
    const parsed = parseHistoryEntry(raw, sid, idx);
    const content = (raw as any)?.message?.content;
    if (parsed) {
      if (parsed.role === 'agent') withReasoning(parsed);
      else if (parsed.role === 'user') pendingReasoning = '';
      turns.push(parsed);
    } else if ((raw as any)?.message?.role !== 'user') {
      const reasoning = extractReasoning(content);
      if (reasoning) pendingReasoning = pendingReasoning ? `${pendingReasoning}\n\n${reasoning}` : reasoning;
    }
    const tools = claudeTools(content);
    if (tools.length) {
      const last = turns[turns.length - 1];
      if (last?.role === 'agent') last.tools = [...(last.tools ?? []), ...tools];
      else turns.push({ id: `h-${sid}-${idx}`, role: 'agent', author: 'Agente', text: '', tools });
      withReasoning(turns[turns.length - 1]);
    }
    for (const r of toolResults(content)) applyToolResult(turns, r);
  });
  // Una acción del historial sin resultado ya no está en marcha.
  for (const t of turns) t.tools?.forEach((x) => { if (x.status === 'running') x.status = 'failed'; });
  return turns;
}

function applyToolResult(turns: StreamTurnItem[], r: { id: string; ok: boolean }) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const tool = turns[i].tools?.find((t) => t.id === r.id);
    if (tool) { tool.status = r.ok ? 'ok' : 'failed'; return; }
  }
}
