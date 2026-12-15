// Comandos de barra (/) y despacho atómico de mensajes del compositor.
// Sin dependencias de DOM global ni estado implícito: 100% tipado y verificable.
import type { ChatAttachment, MessageBlock } from '../../ipc.ts';
import { composeOrderedOutgoing } from '../../composerRefs.ts';

export interface SlashCommandItem {
  id: string;
  l: string;
  desc: string;
  ok: boolean;
  fn: (anchor?: unknown) => void;
}

export interface SlashContext {
  sessionId: string;
  isStreaming: boolean;
  onOpenModelMenu: (anchor?: unknown) => void;
  onOpenPermMenu: (anchor?: unknown) => void;
  onStopStream: () => void;
  onInsertPrompt: (text: string) => void;
  onToggleFocus: () => void;
  onToggleConsole: () => void;
}

export function getSlashItems(query: string, ctx: SlashContext): SlashCommandItem[] {
  const q = query.trim().toLowerCase().replace(/^\//, '');
  const items: SlashCommandItem[] = [
    {
      id: 'modelo',
      l: '/modelo',
      desc: 'Cambiar modelo y esfuerzo de la sesión',
      ok: true,
      fn: (anchor) => ctx.onOpenModelMenu(anchor),
    },
    {
      id: 'permisos',
      l: '/permisos',
      desc: 'Configurar política de permisos de la sesión',
      ok: true,
      fn: (anchor) => ctx.onOpenPermMenu(anchor),
    },
    {
      id: 'detener',
      l: '/detener',
      desc: 'Detener la respuesta en curso',
      ok: ctx.isStreaming,
      fn: () => {
        if (ctx.isStreaming) ctx.onStopStream();
      },
    },
    {
      id: 'revisar',
      l: '/revisar',
      desc: 'Solicitar revisión técnica de los cambios actuales',
      ok: true,
      fn: () => ctx.onInsertPrompt('Revisa los cambios pendientes en git y señala riesgos o mejoras.'),
    },
    {
      id: 'resumir',
      l: '/resumir',
      desc: 'Resumir el estado actual de la conversación',
      ok: true,
      fn: () => ctx.onInsertPrompt('Resume las decisiones tomadas y los siguientes pasos.'),
    },
    {
      id: 'focus',
      l: '/focus',
      desc: 'Alternar modo Focus inmersivo',
      ok: true,
      fn: () => ctx.onToggleFocus(),
    },
    {
      id: 'consola',
      l: '/consola',
      desc: 'Abrir o cerrar la consola inferior',
      ok: true,
      fn: () => ctx.onToggleConsole(),
    },
  ];
  if (!q) return items;
  return items.filter((it) => it.id.includes(q) || it.l.slice(1).includes(q) || it.desc.toLowerCase().includes(q));
}

export type EffortLabel = 'Bajo' | 'Medio' | 'Alto' | 'Máximo';
export const EFFORT_MAP: Record<string, string> = {
  Bajo: 'low',
  Medio: 'medium',
  Alto: 'high',
  'Muy alto': 'xhigh',
  Máximo: 'max',
};

export interface AcpEffortOption {
  category?: string;
  currentValue?: string;
  options?: readonly { value: string; name?: string }[];
}

type AcpOptionsLookup = (sid: string) => readonly AcpEffortOption[] | null | undefined;
let acpOptionsLookup: AcpOptionsLookup | null = null;

/** Registra el lector vivo de opciones ACP por sesión (evita ciclos de importación). */
export function registerAcpOptionsLookup(fn: AcpOptionsLookup | null): void {
  acpOptionsLookup = fn;
}

/**
 * Resuelve el valor de esfuerzo a enviar por IPC sin sustituciones silenciosas:
 * - Para otros proveedores conserva el mapeo existente (`EFFORT_MAP[k] ?? 'medium'`).
 * - Para OpenCode resuelve el `value` ACP real (por `value`, `name` o etiqueta estándar),
 *   conserva valores como `default`/`none` sin convertirlos a `medium`, y devuelve `null`
 *   si el esfuerzo es desconocido/no revelado.
 */
export function resolveEffortForSend(
  engine: string,
  effortKey: string | null | undefined,
  acpOptions?: readonly AcpEffortOption[] | null,
): string | null {
  if (engine !== 'opencode') {
    return EFFORT_MAP[effortKey ?? 'Medio'] ?? 'medium';
  }
  const trimmed = effortKey?.trim() ?? '';
  if (trimmed === 'Desconocido') return null;
  const thought = acpOptions?.find((o) => o.category === 'thought_level');
  if (!trimmed) {
    const current = thought?.currentValue?.trim();
    return current || null;
  }
  const mapped = EFFORT_MAP[trimmed];
  if (thought?.options?.length) {
    const match = thought.options.find(
      (o) => o.value === trimmed || o.name === trimmed || (mapped !== undefined && o.value === mapped),
    );
    if (match) return match.value;
  }
  return mapped ?? trimmed;
}

export function resolveSessionEffort(
  sid: string,
  engine: string,
  effortKey: string | null | undefined,
  fallbackOptions?: readonly AcpEffortOption[] | null,
): string | null {
  const live = engine === 'opencode' ? acpOptionsLookup?.(sid) : undefined;
  return resolveEffortForSend(engine, effortKey, live ?? fallbackOptions);
}

export interface ComposerChip {
  label: string;
  path?: string;
  ref?: number;
  bytes?: number;
  kind?: 'image' | 'file' | 'ref';
  attachment?: ChatAttachment;
  preview?: string;
}

export interface VisionCheckResult {
  ok: boolean;
  message?: string;
}

export interface SendPipelineDeps {
  sessionId: string;
  getDraft: (sid: string) => string;
  setDraft: (sid: string, text: string) => void;
  getChips: (sid: string) => ComposerChip[];
  setChips: (sid: string, chips: ComposerChip[]) => void;
  getSessionMeta: (sid: string) => { effort?: string; engine?: string; model?: string } | undefined;
  setSendError: (sid: string, err: boolean) => void;
  pendingSends: Set<string>;
  getSlashItems?: (query: string) => SlashCommandItem[];
  getSlashAnchor?: () => unknown;
  checkVision?: (engine: string, text: string, attachments: ChatAttachment[]) => Promise<VisionCheckResult>;
  ensureSession?: (sid: string) => Promise<string | null>;
  sendToBackend: (
    targetSid: string,
    text: string,
    effort: string | null,
    attachments: ChatAttachment[],
    blocks: MessageBlock[],
  ) => Promise<{ ok: boolean; error?: string }>;
  onToast: (msg: string) => void;
}

/**
 * Ejecuta el envío atómico de un turno del compositor:
 * - Intercepta comandos locales (`/modelo`, `/permisos`, etc.) sin tocar otros paneles.
 * - Impide envíos duplicados concurrentes (`pendingSends`).
 * - Valida soporte de visión del adaptador sin perder borrador ni fichas.
 * - Cancela el envío si el usuario editó texto, fichas o modelo mientras esperaba visión.
 * - Preserva el aislamiento si el usuario cambia de panel durante el envío.
 * - Restaura borrador y fichas exactos si falla la creación o el transporte.
 */
export async function dispatchComposerSend(deps: SendPipelineDeps): Promise<boolean> {
  const sid = deps.sessionId;
  if (!sid || deps.pendingSends.has(sid)) return false;

  const rawDraft = deps.getDraft(sid) ?? '';
  const chips = [...(deps.getChips(sid) ?? [])];
  const trimmed = rawDraft.trim();

  // 1. Comando de barra local (ej. /modelo, /permisos)
  if (trimmed.startsWith('/') && !chips.length && deps.getSlashItems) {
    const query = trimmed.slice(1).split(/\s+/)[0] ?? '';
    const matches = deps.getSlashItems(query);
    const exact = matches.find((m) => m.l.toLowerCase() === trimmed.toLowerCase());
    if (exact && exact.ok) {
      deps.setDraft(sid, '');
      exact.fn(deps.getSlashAnchor?.());
      return true;
    }
  }

  // 2. Componer mensaje y bloques ordenados (texto-imagen-texto)
  const outgoing = composeOrderedOutgoing(rawDraft, chips);
  if (!outgoing.text.trim() && outgoing.attachments.length === 0) {
    return false;
  }

  deps.pendingSends.add(sid);
  const metaBefore = deps.getSessionMeta(sid);
  const modelBefore = metaBefore?.model;
  const engineBefore = metaBefore?.engine ?? 'claude';
  const chipsSnapshot = JSON.stringify(chips);
  const draftUnchanged = () => (deps.getDraft(sid) ?? '') === rawDraft
    && JSON.stringify(deps.getChips(sid) ?? []) === chipsSnapshot;
  let cleared = false;
  const restoreDraft = () => {
    // El siguiente mensaje puede estar ya en edición mientras falla el anterior.
    if (cleared && !(deps.getDraft(sid) ?? '') && !(deps.getChips(sid) ?? []).length) {
      deps.setDraft(sid, rawDraft);
      deps.setChips(sid, chips);
    }
  };

  try {
    // 3. Validación de visión para adaptadores sin soporte de imágenes
    if (outgoing.attachments.length > 0 && deps.checkVision) {
      let visionRes: VisionCheckResult;
      try {
        visionRes = await deps.checkVision(engineBefore, outgoing.text, outgoing.attachments);
      } catch (err) {
        deps.setSendError(sid, true);
        deps.onToast(err instanceof Error ? err.message : String(err));
        return false;
      }

      // Comprobar si el usuario editó texto, fichas o modelo durante la espera
      const modelNow = deps.getSessionMeta(sid)?.model;
      const engineNow = deps.getSessionMeta(sid)?.engine ?? 'claude';
      if (!draftUnchanged() || modelNow !== modelBefore || engineNow !== engineBefore) {
        return false;
      }

      if (!visionRes.ok) {
        deps.setSendError(sid, true);
        deps.onToast(visionRes.message ?? 'Este motor no admite imágenes adjuntas.');
        return false;
      }
    }

    // 4. Asegurar sesión real si es un borrador provisional
    let targetSid = sid;
    if (deps.ensureSession) {
      const resolved = await deps.ensureSession(sid);
      if (!resolved) {
        deps.setSendError(sid, true);
        return false;
      }
      targetSid = resolved;
    }
    if (!draftUnchanged()) return false;

    // Resolver motor y esfuerzo tras asegurar la sesión real (evita enviar el 'Medio' provisional previo).
    const metaAfter = deps.getSessionMeta(targetSid) ?? metaBefore;
    const engineAfter = metaAfter?.engine ?? engineBefore;
    const effort = resolveSessionEffort(targetSid, engineAfter, metaAfter?.effort);

    // 5. Limpiar borrador del panel de origen (sin afectar al panel activo si cambió)
    deps.setDraft(sid, '');
    deps.setChips(sid, []);
    cleared = true;
    deps.setSendError(sid, false);

    // 6. Enviar al transporte
    const res = await deps.sendToBackend(
      targetSid,
      outgoing.text,
      effort,
      outgoing.attachments,
      outgoing.blocks ?? [],
    );

    if (!res.ok) {
      // Restaurar borrador y fichas exactos para reintento
      restoreDraft();
      deps.setSendError(sid, true);
      if (res.error) deps.onToast(res.error);
      return false;
    }

    return true;
  } catch (err) {
    restoreDraft();
    deps.setSendError(sid, true);
    deps.onToast(err instanceof Error ? err.message : String(err));
    return false;
  } finally {
    deps.pendingSends.delete(sid);
  }
}
