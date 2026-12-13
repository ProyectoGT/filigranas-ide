/**
 * Fragmento de sesión aún sin confirmar en el historial, fuera de la vista.
 * Retiene también los eventos recibidos con la conversación montada: el prefijo
 * sigue siendo necesario si se desmonta a mitad de mensaje. Montar devuelve una
 * copia sin consumirla; el mensaje completo o fin de turno libera el fragmento.
 * No es un diario durable ni reemplaza el replay autoritativo del backend.
 */
type Msg = { type?: string; [k: string]: unknown };
const MAX = 4000;
const fragments = new Map<number, Msg[]>();
const gaps = new Set<number>();

const BOUNDARY = new Set(['assistant', 'result', 'turn_end', 'done', 'exit', 'paused', 'error']);
const SKIP = new Set(['control_request', 'control_cancel_request', 'permission', 'rate_limit_event', 'model_catalog']);

export const streamJournal = {
  /** El diario ya escucha fuera de la vista; desmontar no descarta su prefijo. */
  detach(_session: number) {},
  /** Copia del fragmento abierto; se conserva para posteriores montajes. */
  attach(session: number): Msg[] { return [...(fragments.get(session) ?? [])]; },
  record(session: number, msg: Msg) {
    if (!msg || typeof msg.type !== 'string' || !msg.type || SKIP.has(msg.type)) return;
    // Lo interno de un subagente no es parte del turno principal: ni lo cierra ni lo engorda.
    if (msg.parent_tool_use_id) return;
    // El replay del backend es autoritativo: sustituye el prefijo local en vez de sumarse a él.
    // Al quedar listo sin turno en marcha, el historial ya contiene todo lo reproducido.
    const settled = msg.type === 'replay' || (msg.type === 'ready' && msg.running !== true);
    if (settled || BOUNDARY.has(msg.type)) { fragments.delete(session); gaps.delete(session); return; }
    if (msg.type === 'ready') return;
    let list = fragments.get(session);
    if (!list) fragments.set(session, (list = []));
    list.push(msg);
    if (list.length > MAX) { list.splice(0, list.length - MAX); gaps.add(session); }
  },
  hasGap(session: number) { return gaps.has(session); },
  size(session: number) { return fragments.get(session)?.length ?? 0; },
  clear() { fragments.clear(); gaps.clear(); },
};
