// Capa de errores y eventos IPC tipados de extremo a extremo (H2 · ADR-T03).
// Normaliza el contrato `AppError` de Rust (`src-tauri/src/lib.rs`, formato `"CODE: msg"` y JSON) y tipa los eventos Tauri.

export type AppErrorCode =
  | 'NOT_FOUND'
  | 'PERMISSION_DENIED'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'DATABASE'
  | 'INTERNAL'
  | 'UNKNOWN';

export interface TypedAppError {
  code: AppErrorCode;
  message: string;
  detail?: string;
  retryable: boolean;
}

export function normalizeAppError(err: unknown): TypedAppError {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.code === 'string' && typeof rec.message === 'string') {
      const code = (rec.code.toUpperCase() as AppErrorCode) || 'UNKNOWN';
      return {
        code,
        message: rec.message,
        detail: typeof rec.detail === 'string' ? rec.detail : undefined,
        retryable: code === 'TIMEOUT' || code === 'NETWORK',
      };
    }
    if (err instanceof Error) {
      return {
        code: 'UNKNOWN',
        message: err.message,
        retryable: false,
      };
    }
  }
  const text = typeof err === 'string' ? err : String(err ?? 'Error desconocido');
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed && typeof parsed.message === 'string') {
      return normalizeAppError(parsed);
    }
  } catch {
    // Texto plano del backend
  }
  // Formato Display de Rust `AppError` en `src-tauri/src/lib.rs`: `"CODE: mensaje"`
  const prefixMatch = /^([A-Z_]{3,24}):\s*(.+)$/.exec(text.trim());
  if (prefixMatch) {
    const code = prefixMatch[1] as AppErrorCode;
    return {
      code,
      message: prefixMatch[2].trim(),
      retryable: code === 'TIMEOUT' || code === 'NETWORK',
    };
  }
  return {
    code: 'UNKNOWN',
    message: text,
    retryable: false,
  };
}

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: TypedAppError };

export async function safeIpc<T>(call: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    const data = await call();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: normalizeAppError(err) };
  }
}

export interface SessionStreamPayload {
  id: number;
  msg: {
    type?: string;
    request_id?: string;
    text?: string;
    delta?: string;
    content?: string;
    role?: string;
    tool_name?: string;
    tool_input?: unknown;
    error?: string;
    [k: string]: unknown;
  };
}

export interface CoordinatorEventPayload {
  method?: string;
  params?: {
    threadId?: string;
    [k: string]: unknown;
  };
  requestId?: number | string;
}

export interface WorkspaceChangedPayload {
  root?: string | null;
  project?: string | null;
}

export interface TauriEventMap {
  session: SessionStreamPayload;
  coordinator: CoordinatorEventPayload;
  'workspace-changed': WorkspaceChangedPayload;
  'tasks-changed': { project?: string };
  'sessions-changed': { project?: string };
}
