// Puente de superficies v1.3: Bandeja rápida (IN-01..02), Control global de automatizaciones
// y cuotas (AU-01..05), diagnóstico de Docker Sandboxes (SB-01), steer explícito (Q-01),
// cola editable/pausable (Q-02), validación de bloques ordenados (CH-01..02),
// tarjetas de turno (UI-01) y cursor guante QA (QA-03).
import {
  adapterCapabilities,
  automation,
  browser,
  cloudflare,
  contextEconomy,
  coordinator,
  crossReview,
  dokploy,
  flowQueue,
  flowRuntime,
  handoffTx,
  inbox,
  qaPolicy,
  quotaPolicy,
  remotePairing,
  sandboxes,
  type ContextCompaction,
  type CrossReview,
  type GlobalAutomationStatus,
  type HistoryTurn,
  type InboxItem,
  type MessageBlock,
  type QueuedItem,
  type QuotaPolicy,
  type QuotaWait,
  type RemoteDevice,
  type RemoteServerStatus,
  type SandboxDiagnostics,
  type SandboxEnvironment,
} from '../ipc';
import { groupChatByTurns, type RawChatEntry } from '../chatTurnCards';
import { composeOrderedOutgoing } from '../composerRefs';
import { validateBlocksForAdapter } from '../orderedComposer';
import { cursorPositionForTarget, resolveQaCursorSpec, type QaCursorState } from '../qaCursor';
import { numSesion, rutaDe } from './modelo';

const DIALOG_ID = 'filigranas-v13-modal';
let activeModalKeyHandler: ((ev: KeyboardEvent) => void) | null = null;
let v13Mounted = false;

function closeModal() {
  if (activeModalKeyHandler) {
    window.removeEventListener('keydown', activeModalKeyHandler);
    activeModalKeyHandler = null;
  }
  document.getElementById(DIALOG_ID)?.remove();
}

/** Nombres de producto para la política de cuota (los valores del núcleo no cambian). */
const POLITICAS: Record<string, string> = {
  manual: 'Avisarme y esperar mi decisión',
  wait_resume: 'Esperar al reinicio y retomar',
  auto_handoff: 'Pasar el trabajo a otro motor',
  handoff_or_wait: 'Relevo si hay motor libre; si no, esperar',
};

/** Motivo legible del diagnóstico de Docker Sandboxes. */
export function motivoSandbox(reason: string | null | undefined): string {
  const r = String(reason ?? '');
  if (r === 'sbx_missing' || r === 'sbx_missing_docker_engine_fallback_forbidden') return 'Docker Sandboxes no está instalado o no responde.';
  if (r === 'sbx_detected') return 'Detectado, pero no se pudo confirmar la versión.';
  if (r.includes('simulation')) return 'Sin comprobar en el núcleo simulado.';
  return r ? `Motivo del núcleo: ${r}.` : 'Motivo desconocido.';
}

function openModal(title: string, bodyHtml: string, onMount?: (root: HTMLElement) => void) {
  closeModal();
  const backdrop = document.createElement('div');
  backdrop.id = DIALOG_ID;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', title);
  backdrop.className = 'v13-scrim';
  backdrop.innerHTML = `
    <div class="v13-dialog">
      <div class="v13-head">
        <h2>${esc(title)}</h2>
        <button type="button" class="btn sm ghost" data-v13-close aria-label="Cerrar">Cerrar</button>
      </div>
      <div data-v13-body class="v13-body">${bodyHtml}</div>
    </div>`;
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });
  backdrop.querySelector('[data-v13-close]')?.addEventListener('click', closeModal);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') closeModal();
  };
  activeModalKeyHandler = onKey;
  window.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  const body = backdrop.querySelector<HTMLElement>('[data-v13-body]');
  if (body && onMount) onMount(body);
}

async function abrirBandejaIdeas() {
  const ruta = rutaDe(S.project) ?? null;
  let items: InboxItem[] = [];
  try {
    items = await inbox.list({ project: ruta, includeTransversal: true });
  } catch (err) {
    toast(`No se pudo cargar la bandeja: ${String(err)}`);
  }

  const renderList = (list: InboxItem[]) =>
    list.length
      ? list
          .map(
            (it) => `
        <div data-inbox-item="${it.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.1));border-radius:8px;padding:10px 12px;display:grid;gap:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:13px;">${esc(it.title)}</strong>
            <span style="font-size:11px;color:var(--t2);">${esc(it.kind)} · ${esc(it.status)}${it.project ? '' : ' · transversal'}${it.taskStatus ? ` · tarea:${esc(it.taskStatus)}` : ''}</span>
          </div>
          ${it.body ? `<div style="font-size:12px;color:var(--t2);white-space:pre-wrap;">${esc(it.body)}</div>` : ''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${it.taskId == null ? `<button type="button" class="btn sm primary" data-v13-promote="${it.id}">Promover a tarea</button>` : `<span style="font-size:11.5px;color:var(--t2);">Tarea #${it.taskId}</span>`}
            ${it.status !== 'done' ? `<button type="button" class="btn sm ghost" data-v13-done="${it.id}">Marcar hecha</button>` : ''}
            <button type="button" class="btn sm ghost" data-v13-del="${it.id}">Eliminar</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay ideas ni pendientes en la bandeja.</p>';

  openModal(
    'Bandeja de ideas',
    `<form data-v13-inbox-form style="display:grid;gap:8px;">
       <input name="title" type="text" placeholder="Escribe una idea o pendiente rápido…" required style="padding:8px 10px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
       <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
         <select name="kind" aria-label="Tipo" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="idea">Idea</option>
           <option value="todo">Pendiente</option>
           <option value="note">Nota</option>
         </select>
         <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
           <input name="transversal" type="checkbox" ${ruta ? '' : 'checked'} /> Sin proyecto (transversal)
         </label>
         <button type="submit" class="btn sm primary">Guardar en bandeja</button>
       </div>
     </form>
     <div data-v13-inbox-list style="display:grid;gap:8px;">${renderList(items)}</div>`,
    (root) => {
      const form = root.querySelector<HTMLFormElement>('[data-v13-inbox-form]');
      const listEl = root.querySelector<HTMLElement>('[data-v13-inbox-list]');
      const reload = async () => {
        items = await inbox.list({ project: ruta, includeTransversal: true });
        if (listEl) listEl.innerHTML = renderList(items);
      };
      form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        const title = String(fd.get('title') ?? '').trim();
        const kind = String(fd.get('kind') ?? 'idea') as 'idea' | 'todo' | 'note';
        const transversal = fd.get('transversal') === 'on';
        if (!title) return;
        try {
          await inbox.save({ title, kind, project: transversal ? null : ruta });
          form.reset();
          await reload();
          toast('Guardado en bandeja');
        } catch (err) {
          toast(`Error al guardar: ${String(err)}`);
        }
      });
      listEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.v13Promote) {
            const id = Number(btn.dataset.v13Promote);
            const res = await inbox.promoteToTask(id, { project: ruta });
            await reload();
            toast(res.created ? `Promovida a tarea #${res.taskId}` : `Ya vinculada a tarea #${res.taskId}`);
          } else if (btn.dataset.v13Done) {
            const id = Number(btn.dataset.v13Done);
            const found = items.find((x) => x.id === id);
            if (found) {
              await inbox.save({ id, title: found.title, project: found.project, status: 'done' });
              await reload();
            }
          } else if (btn.dataset.v13Del) {
            await inbox.remove(Number(btn.dataset.v13Del));
            await reload();
          }
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function abrirControlGlobal() {
  const ruta = rutaDe(S.project) ?? null;
  let st: GlobalAutomationStatus = { globalPaused: false, revocations: [], roots: [] };
  let sb: SandboxDiagnostics = {
    available: false,
    backend: null,
    version: null,
    dockerEngineDetected: false,
    fallbackForbidden: true,
    reason: 'desconocido',
  };
  let pol: QuotaPolicy = 'manual';
  let waits: QuotaWait[] = [];
  let sbList: SandboxEnvironment[] = [];
  try {
    [st, sb, waits, sbList] = await Promise.all([
      automation.status(ruta),
      sandboxes.diagnostics(),
      quotaPolicy.listWaits(ruta).catch(() => []),
      sandboxes.list(ruta).catch(() => []),
    ]);
    if (ruta) pol = await quotaPolicy.get(ruta);
  } catch (err) {
    toast(`No se pudo leer el control global: ${String(err)}`);
  }

  const renderWaits = (list: QuotaWait[]) =>
    list.length
      ? list
          .map(
            (w) => `
          <div data-quota-wait="${w.id}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
            <span>#${w.id} · ${esc(w.provider)} · ${esc(w.reason)} · ${esc(w.status)} (${w.attempt}/${w.maxAttempts})</span>
            <button type="button" class="btn sm ghost" data-v13-wait-toggle="${w.id}" data-paused="${w.paused ? '1' : '0'}">${w.paused ? 'Reanudar espera' : 'Pausar espera'}</button>
          </div>`,
          )
          .join('')
      : '<span style="font-size:12px;color:var(--t2);">Sin esperas de cuota pendientes.</span>';

  const renderSandboxes = (list: SandboxEnvironment[]) =>
    list.length
      ? list
          .map(
            (s) => `
          <div data-sb-id="${esc(s.runtimeId)}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
            <span>${esc(s.runtimeId)} · ${esc(s.workspaceId)} · ${esc(s.status)}</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn sm ghost" data-v13-sb-stop="${esc(s.runtimeId)}">Detener</button>
              <button type="button" class="btn sm ghost" data-v13-sb-rm="${esc(s.runtimeId)}">Eliminar</button>
            </div>
          </div>`,
          )
          .join('')
      : '<span style="font-size:12px;color:var(--t2);">Sin sandboxes registrados en este proyecto.</span>';

  openModal(
    'Control de automatizaciones',
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <div>
         <strong style="font-size:13px;">Automatizaciones de este perfil</strong>
         <div data-v13-pause-label style="font-size:12px;color:var(--t2);">${st.globalPaused ? 'Pausadas · ninguna automatización nueva puede reservar acciones.' : 'Activas · como máximo 3 reparaciones y 2 despliegues de ensayo por incidente.'}</div>
       </div>
       <button type="button" class="btn sm ${st.globalPaused ? 'primary' : ''}" data-v13-toggle-pause>
         ${st.globalPaused ? 'Reanudar automatizaciones' : 'Pausar todas'}
       </button>
     </div>
     <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <div>
         <strong style="font-size:13px;">Al agotarse la cuota</strong>
         <div style="font-size:12px;color:var(--t2);">Qué hace este proyecto cuando un motor se queda sin cuota.</div>
       </div>
       <select data-v13-quota-policy aria-label="Política de cuotas" ${ruta ? '' : 'disabled'} style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
         ${(['manual', 'wait_resume', 'auto_handoff', 'handoff_or_wait'] as const)
           .map((opt) => `<option value="${opt}" ${pol === opt ? 'selected' : ''}>${POLITICAS[opt]}</option>`)
           .join('')}
       </select>
     </div>
     <div style="display:grid;gap:6px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:12.5px;">Esperas de cuota activas</strong>
       <div data-v13-waits-list style="display:grid;gap:6px;">${renderWaits(waits)}</div>
     </div>
     <div style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;font-size:12px;">
       <div>
         <strong>Docker Sandboxes ·</strong>
         <span>${sb.available ? `Disponible (${esc(sb.version ?? 'sbx')})` : `No disponible · ${esc(motivoSandbox(sb.reason))} Filigranas no recurre a Docker Engine como alternativa.`}</span>
       </div>
       <div data-v13-sb-list style="display:grid;gap:6px;">${renderSandboxes(sbList)}</div>
     </div>
     <div style="font-size:12px;color:var(--t2);">
       Incidentes registrados: <b>${st.roots.length}</b> · Revocaciones activas: <b>${st.revocations.length}</b>
     </div>
     <div class="v13-foot"><button type="button" class="btn sm ghost" data-v13-open-integraciones>Integraciones: Remote, Dokploy y Cloudflare…</button></div>`,
    (root) => {
      root.querySelector('[data-v13-open-integraciones]')?.addEventListener('click', () => { void abrirPanelIntegraciones(); });
      const pauseBtn = root.querySelector<HTMLButtonElement>('[data-v13-toggle-pause]');
      const pauseLabel = root.querySelector<HTMLElement>('[data-v13-pause-label]');
      pauseBtn?.addEventListener('click', async () => {
        try {
          const next = await automation.setGlobalPaused(!st.globalPaused);
          st.globalPaused = next;
          if (pauseLabel) {
            pauseLabel.textContent = next
              ? 'Pausadas · ninguna automatización nueva puede reservar acciones.'
              : 'Activas · como máximo 3 reparaciones y 2 despliegues de ensayo por incidente.';
          }
          pauseBtn.textContent = next ? 'Reanudar automatizaciones' : 'Pausar todas';
          toast(next ? 'Automatizaciones pausadas en todos los proyectos' : 'Automatizaciones reanudadas');
          window.dispatchEvent(new CustomEvent('filigranas:automatizaciones', { detail: { paused: next } }));
        } catch (err) {
          toast(String(err));
        }
      });
      const sel = root.querySelector<HTMLSelectElement>('[data-v13-quota-policy]');
      sel?.addEventListener('change', async () => {
        if (!ruta) return;
        try {
          const next = await quotaPolicy.set(ruta, sel.value as QuotaPolicy);
          toast(`Al agotarse la cuota: ${POLITICAS[next] ?? next}`);
        } catch (err) {
          toast(String(err));
        }
      });
      const waitsEl = root.querySelector<HTMLElement>('[data-v13-waits-list]');
      waitsEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('[data-v13-wait-toggle]');
        if (!btn) return;
        try {
          await quotaPolicy.pauseWait(Number(btn.dataset.v13WaitToggle), btn.dataset.paused !== '1');
          waits = await quotaPolicy.listWaits(ruta);
          waitsEl.innerHTML = renderWaits(waits);
        } catch (err) {
          toast(String(err));
        }
      });
      const sbEl = root.querySelector<HTMLElement>('[data-v13-sb-list]');
      sbEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.v13SbStop) {
            await sandboxes.stop(btn.dataset.v13SbStop);
            toast('Sandbox detenido');
          } else if (btn.dataset.v13SbRm) {
            await sandboxes.remove(btn.dataset.v13SbRm);
            toast('Sandbox eliminado');
          }
          sbList = await sandboxes.list(ruta);
          sbEl.innerHTML = renderSandboxes(sbList);
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function dirigirTurnoActivo(texto: string) {
  const ruta = rutaDe(S.project);
  const sesion = S.sessions[S.session];
  if (!ruta || !sesion) return;
  const engine = sesion.engine ?? 'codex';
  const caps = await adapterCapabilities(engine);
  if (!caps.steer) {
    toast(`El motor ${engine} no soporta steer seguro en turno activo; usa la cola.`);
    return;
  }
  const rawId = sesion.backendId ?? sesion.sessionId ?? sesion.id ?? S.session;
  const parsedId = typeof rawId === 'number' ? rawId : Number.parseInt(String(rawId ?? '').replace(/^[^0-9]*/, ''), 10);
  const numericId = Number.isFinite(parsedId) && parsedId > 0 ? parsedId : null;
  const receipt = await coordinator.steer(ruta, numericId, texto);
  toast(`Steer enviado al proveedor (turno ${receipt.turnId} · ${receipt.status})`);
}

const QA_CURSOR_ID = 'filigranas-qa-cursor';

function actualizarCursorQa(state: QaCursorState, targetX?: number, targetY?: number) {
  const calmMode = document.documentElement.dataset.calma === '1' || document.body.classList.contains('calm');
  const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Nunca mostrar el cursor QA en coordenadas simuladas o por defecto si faltan coordenadas reales.
  const hasRealCoords = typeof targetX === 'number' && Number.isFinite(targetX) && targetX >= 0
    && typeof targetY === 'number' && Number.isFinite(targetY) && targetY >= 0;
  const effectiveState: QaCursorState = (state === 'moving' || state === 'clicking' || state === 'idle') && !hasRealCoords
    ? 'hidden'
    : state;
  const spec = resolveQaCursorSpec(effectiveState, { calmMode, reducedMotion });
  let el = document.getElementById(QA_CURSOR_ID);
  if (!spec.visible || !hasRealCoords) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = QA_CURSOR_ID;
    el.setAttribute('aria-hidden', 'true');
    el.style.position = 'fixed';
    el.style.zIndex = '950';
    el.style.pointerEvents = spec.pointerEvents;
    el.style.width = `${spec.sizePx}px`;
    el.style.height = `${spec.sizePx}px`;
    document.body.append(el);
  }
  const pos = cursorPositionForTarget(targetX, targetY);
  el.dataset.state = effectiveState;
  el.dataset.animated = spec.animated ? '1' : '0';
  el.style.left = `${pos.left}px`;
  el.style.top = `${pos.top}px`;
  el.style.transition = spec.animated ? 'left 120ms ease-out, top 120ms ease-out' : 'none';
  el.innerHTML = spec.svg;
}

async function abrirColaTurnos() {
  const ruta = rutaDe(S.project);
  if (!ruta) {
    toast('Abre un proyecto para inspeccionar la cola de turnos.');
    return;
  }
  let items: QueuedItem[] = [];
  try {
    items = await flowQueue.list(ruta, null);
  } catch (err) {
    toast(`No se pudo cargar la cola: ${String(err)}`);
  }

  const renderBlocksEditor = (q: QueuedItem) => {
    if (q.blocks && q.blocks.length > 0) {
      return q.blocks
        .map((blk, idx) => {
          if (blk.kind === 'text') {
            return `<textarea data-queue-block-idx="${idx}" data-queue-item-id="${q.id}" rows="2" style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font:inherit;font-size:12px;">${esc(blk.text)}</textarea>`;
          }
          const badge =
            blk.kind === 'file'
              ? `Adjunto: ${blk.name}`
              : blk.kind === 'link'
                ? `Enlace: ${blk.url}`
                : `Ref (${blk.ref_kind}): ${blk.label ?? blk.target}`;
          return `<div data-queue-block-readonly="${idx}" style="font-size:11.5px;padding:4px 8px;border-radius:6px;background:rgba(255,255,255,0.06);color:var(--t2);">${esc(badge)}</div>`;
        })
        .join('');
    }
    return `<textarea data-queue-prompt="${q.id}" rows="2" style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font:inherit;font-size:12px;">${esc(q.prompt)}</textarea>`;
  };

  const renderQueue = (list: QueuedItem[]) =>
    list.length
      ? list
          .map(
            (q, idx) => `
        <div data-queue-item="${q.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:10px 12px;display:grid;gap:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:12.5px;">Turno #${q.id} · ${esc(q.provider)}${q.revision ? ` · rev ${q.revision}` : ''}</strong>
            <span data-queue-state="${q.id}" style="font-size:11px;color:var(--t2);">${esc(q.outcome)}</span>
          </div>
          ${renderBlocksEditor(q)}
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn sm primary" data-q-save="${q.id}">Guardar edición</button>
            <button type="button" class="btn sm ghost" data-q-up="${q.id}" ${idx === 0 ? 'disabled' : ''}>↑ Subir</button>
            <button type="button" class="btn sm ghost" data-q-down="${q.id}" ${idx === list.length - 1 ? 'disabled' : ''}>↓ Bajar</button>
            <button type="button" class="btn sm ghost" data-q-toggle="${q.id}" data-paused="${q.outcome === 'paused' ? '1' : '0'}">${q.outcome === 'paused' ? 'Reanudar' : 'Pausar'}</button>
            <button type="button" class="btn sm ghost" data-q-cancel="${q.id}">Cancelar</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay turnos en cola ni pausados en este proyecto.</p>';

  const activeNumericSid = S.session ? numSesion(S.session) : null;
  openModal(
    'Cola de turnos',
    `${activeNumericSid != null ? `<form data-v13-queue-enqueue style="display:flex;gap:8px;align-items:center;">
       <input name="prompt" type="text" placeholder="Encolar instrucción en sesión #${activeNumericSid}…" style="flex:1;padding:7px 9px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
       <button type="submit" class="btn sm primary">Encolar</button>
     </form>` : ''}
     <div data-v13-queue-list style="display:grid;gap:8px;">${renderQueue(items)}</div>`,
    (root) => {
      const listEl = root.querySelector<HTMLElement>('[data-v13-queue-list]');
      const reload = async () => {
        items = await flowQueue.list(ruta, null);
        if (listEl) listEl.innerHTML = renderQueue(items);
      };
      const enqForm = root.querySelector<HTMLFormElement>('[data-v13-queue-enqueue]');
      enqForm?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (activeNumericSid == null) return;
        const fd = new FormData(enqForm);
        const text = String(fd.get('prompt') ?? '').trim();
        if (!text) return;
        try {
          await flowRuntime.enqueue(ruta, activeNumericSid, text, null, [{ kind: 'text', text }]);
          enqForm.reset();
          await reload();
          toast('Turno añadido a la cola durable');
        } catch (err) {
          toast(String(err));
        }
      });
      listEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.qSave) {
            const id = Number(btn.dataset.qSave);
            const item = items.find((x) => x.id === id);
            if (item?.blocks && item.blocks.length > 0) {
              const updatedBlocks: MessageBlock[] = item.blocks.map((blk, idx) => {
                if (blk.kind !== 'text') return blk;
                const ta = listEl.querySelector<HTMLTextAreaElement>(
                  `[data-queue-item-id="${id}"][data-queue-block-idx="${idx}"]`,
                );
                return { kind: 'text', text: ta?.value ?? blk.text };
              });
              const joined = updatedBlocks
                .filter((b): b is Extract<MessageBlock, { kind: 'text' }> => b.kind === 'text')
                .map((b) => b.text.trim())
                .filter(Boolean)
                .join('\n\n');
              await flowQueue.edit(ruta, id, joined || item.prompt, item.effort ?? null, updatedBlocks);
            } else {
              const ta = listEl.querySelector<HTMLTextAreaElement>(`[data-queue-prompt="${id}"]`);
              const nextPrompt = ta?.value.trim() ?? '';
              if (!nextPrompt) return;
              await flowQueue.edit(ruta, id, nextPrompt, item?.effort ?? null, null);
            }
            await reload();
            toast(`Turno #${id} actualizado`);
          } else if (btn.dataset.qUp || btn.dataset.qDown) {
            const id = Number(btn.dataset.qUp ?? btn.dataset.qDown);
            const idx = items.findIndex((x) => x.id === id);
            const swap = btn.dataset.qUp ? idx - 1 : idx + 1;
            if (idx >= 0 && swap >= 0 && swap < items.length) {
              const ids = items.map((x) => x.id);
              [ids[idx], ids[swap]] = [ids[swap], ids[idx]];
              await flowQueue.reorder(ruta, ids);
              await reload();
              toast(`Orden de cola actualizado`);
            }
          } else if (btn.dataset.qToggle) {
            const id = Number(btn.dataset.qToggle);
            const isPaused = btn.dataset.paused === '1';
            await flowQueue.pause(ruta, id, !isPaused);
            await reload();
            toast(isPaused ? `Turno #${id} reanudado` : `Turno #${id} pausado`);
          } else if (btn.dataset.qCancel) {
            const id = Number(btn.dataset.qCancel);
            await flowRuntime.cancelRun(ruta, id);
            await reload();
            toast(`Turno #${id} cancelado`);
          }
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function validarBloquesCompositor() {
  const sid = S.session;
  const sesion = sid ? S.sessions[sid] : null;
  const engine = sesion?.engine ?? 'codex';
  const draft = String(S.drafts[sid] ?? '');
  const chips = [...(S.chipsBy[sid] ?? [])];
  const composed = composeOrderedOutgoing(draft, chips);
  const blocks: MessageBlock[] = composed.blocks ?? (composed.text ? [{ kind: 'text', text: composed.text }] : []);
  const caps = await adapterCapabilities(engine);
  const res = validateBlocksForAdapter(blocks, caps);
  if (!res.ok) {
    toast(res.message);
  }
  return res;
}

function abrirResumenTurnos() {
  const sid = S.session;
  const sesion = sid ? S.sessions[sid] : null;
  const rawTurns: any[] = (sid && S.threads?.[sid]) || [];
  const entries: RawChatEntry[] = rawTurns.map((t, idx) => ({
    id: String(t.id ?? `entry-${idx}`),
    turnId: String(t.turnId ?? `turn-${Math.floor(idx / 2)}`),
    agent: String(t.agent ?? sesion?.engine ?? 'agente'),
    kind: (['user', 'assistant', 'tool', 'log', 'error', 'permission'].includes(t.kind)
      ? t.kind
      : t.role === 'user'
        ? 'user'
        : 'assistant') as RawChatEntry['kind'],
    title: t.title ? String(t.title) : undefined,
    text: String(t.text ?? ''),
  }));
  const groups = groupChatByTurns(entries);
  const body = groups.length
    ? groups
        .map(
          (g) => `
      <div data-turn-group="${esc(g.turnId)}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:10px 12px;display:grid;gap:8px;">
        <div style="font-size:11.5px;color:var(--t2);">${esc(g.agent)} · ${esc(g.turnId)}</div>
        ${g.cards
          .map(
            (c) =>
              c.collapsed
                ? `<details data-card-id="${esc(c.id)}"><summary style="cursor:pointer;font-size:12px;">${esc(c.title)} (${c.lineCount} líneas)</summary><pre style="margin:6px 0 0;white-space:pre-wrap;font-size:11.5px;">${esc(c.text)}</pre></details>`
                : `<div data-card-id="${esc(c.id)}" data-pinned="${c.pinnedVisible ? '1' : '0'}" style="font-size:12.5px;white-space:pre-wrap;"><strong>${esc(c.title)}:</strong> ${esc(c.text)}</div>`,
          )
          .join('')}
      </div>`,
        )
        .join('')
    : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay turnos registrados en esta conversación.</p>';

  openModal('Resumen de turnos', body);
}

async function abrirRevisionCruzada() {
  const ruta = rutaDe(S.project);
  if (!ruta) {
    toast('Abre un proyecto para gestionar revisiones cruzadas.');
    return;
  }
  let reviews: CrossReview[] = [];
  try {
    reviews = await crossReview.list(ruta, null);
  } catch (err) {
    toast(`No se pudo cargar la revisión cruzada: ${String(err)}`);
  }

  const renderReviews = (list: CrossReview[]) =>
    list.length
      ? list
          .map(
            (r) => `
        <div data-review-item="${r.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:10px 12px;display:grid;gap:4px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:12.5px;">#${r.id} · ${esc(r.reviewerEngine)} · <span class="mono">${esc(r.headSha.slice(0, 12))}</span></strong>
            <span data-review-status="${r.id}" style="font-size:11px;color:var(--t2);">${esc(r.status)}</span>
          </div>
          <div style="font-size:12px;color:var(--t2);">${esc(r.summary)}</div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12.5px;">Sin revisiones cruzadas registradas en este proyecto.</p>';

  openModal(
    'Revisión cruzada',
    `<form data-v13-review-form style="display:grid;gap:8px;">
       <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
         <input name="headSha" type="text" placeholder="HEAD SHA (ej. abc1234)" required style="padding:7px 9px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
         <select name="engine" aria-label="Motor revisor" style="padding:7px 9px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="claude">claude</option>
           <option value="codex">codex</option>
           <option value="agy">agy</option>
         </select>
       </div>
       <input name="summary" type="text" placeholder="Resumen del hallazgo o veredicto…" required style="padding:7px 9px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
       <div style="display:flex;gap:8px;flex-wrap:wrap;">
         <button type="submit" class="btn sm primary">Registrar revisión en SHA</button>
         <button type="button" class="btn sm ghost" data-v13-invalidate-head>Invalidar revisiones obsoletas</button>
       </div>
     </form>
     <div data-v13-review-list style="display:grid;gap:8px;">${renderReviews(reviews)}</div>`,
    (root) => {
      const form = root.querySelector<HTMLFormElement>('[data-v13-review-form]');
      const listEl = root.querySelector<HTMLElement>('[data-v13-review-list]');
      const reload = async () => {
        reviews = await crossReview.list(ruta, null);
        if (listEl) listEl.innerHTML = renderReviews(reviews);
      };
      form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        const headSha = String(fd.get('headSha') ?? '').trim();
        const reviewerEngine = String(fd.get('engine') ?? 'claude');
        const summary = String(fd.get('summary') ?? '').trim();
        if (!headSha || !summary) return;
        try {
          await crossReview.create({ project: ruta, headSha, reviewerEngine, status: 'open', summary });
          form.reset();
          await reload();
          toast('Revisión cruzada registrada');
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-invalidate-head]')?.addEventListener('click', async () => {
        const input = form?.querySelector<HTMLInputElement>('input[name="headSha"]');
        const sha = input?.value.trim() ?? '';
        if (!sha) {
          toast('Introduce el HEAD SHA actual antes de invalidar revisiones obsoletas.');
          return;
        }
        try {
          const count = await crossReview.invalidateHead(ruta, sha);
          await reload();
          toast(`Revisiones marcadas como stale: ${count}`);
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function abrirEconomiaContexto() {
  const ruta = rutaDe(S.project);
  if (!ruta) {
    toast('Abre un proyecto para inspeccionar economía de contexto y relevos.');
    return;
  }
  let compactions: ContextCompaction[] = [];
  try {
    compactions = await contextEconomy.list(ruta, null);
  } catch (err) {
    toast(String(err));
  }

  const renderCompactions = (list: ContextCompaction[]) =>
    list.length
      ? list
          .map(
            (c) => `
        <div data-compaction-item="${c.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:8px 10px;font-size:12px;">
          <strong>v${c.version} · ${esc(c.scope)}</strong> · reducción <b>${c.reductionPercent.toFixed(1)}%</b> (${c.originalChars} → ${c.compactedChars} chars)
          <div style="color:var(--t2);margin-top:4px;">${esc(c.criteriaPreserved)}</div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12px;">Aún no hay compactaciones versionadas en este proyecto.</p>';

  openModal(
    'Contexto y relevo',
    `<div style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Compactación del historial</strong>
       <button type="button" class="btn sm primary" data-v13-run-compact>Compactar historial del proyecto</button>
       <div data-v13-compactions style="display:grid;gap:6px;">${renderCompactions(compactions)}</div>
     </div>
     <form data-v13-handoff-form style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Pedir relevo a otro motor</strong>
       <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
         <select name="from" aria-label="Origen" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="codex">codex</option>
           <option value="claude">claude</option>
         </select>
         <select name="to" aria-label="Destino" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="claude">claude</option>
           <option value="codex">codex</option>
         </select>
       </div>
       <button type="submit" class="btn sm ghost">Crear transacción de relevo</button>
       <div data-v13-handoff-out style="font-size:12px;color:var(--t2);"></div>
     </form>`,
    (root) => {
      const listEl = root.querySelector<HTMLElement>('[data-v13-compactions]');
      root.querySelector('[data-v13-run-compact]')?.addEventListener('click', async () => {
        const rawTurns: any[] = (S.session && S.threads?.[S.session]) || [];
        const extractText = (t: any): string => {
          if (typeof t?.text === 'string' && t.text.trim()) return t.text.trim();
          if (Array.isArray(t?.blocks)) {
            return t.blocks
              .map((b: any) => String(b?.text ?? b?.code ?? b?.summary ?? '').trim())
              .filter(Boolean)
              .join('\n');
          }
          if (Array.isArray(t?.parts)) {
            return t.parts
              .map((p: any) => String(p?.p ?? p?.h ?? p?.code?.src ?? p?.result?.done ?? '').trim())
              .filter(Boolean)
              .join('\n');
          }
          return '';
        };
        const realTurns: HistoryTurn[] = rawTurns
          .map((t) => ({
            role: String(t.role ?? ((t.type === 'user' || t.kind === 'user') ? 'user' : 'assistant')),
            text: extractText(t),
            isToolLog: t.kind === 'tool' || t.kind === 'log' || t.type === 'event',
          }))
          .filter((t) => t.text.length > 0);
        if (realTurns.length < 2) {
          toast('La sesión activa necesita al menos 2 turnos reales para compactar.');
          return;
        }
        try {
          await contextEconomy.compact(
            ruta,
            S.session || 'general',
            realTurns,
            'Preservar criterios de aceptación y no omitir errores',
            1,
          );
          compactions = await contextEconomy.list(ruta, null);
          if (listEl) listEl.innerHTML = renderCompactions(compactions);
          toast('Compactación versionada guardada');
        } catch (err) {
          toast(String(err));
        }
      });
      const hf = root.querySelector<HTMLFormElement>('[data-v13-handoff-form]');
      const out = root.querySelector<HTMLElement>('[data-v13-handoff-out]');
      hf?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(hf);
        const activeSession = S.sessions?.[S.session];
        const activePerm = String(activeSession?.perm ?? activeSession?.permissionMode ?? activeSession?.mode ?? 'ask');
        try {
          const tx = await handoffTx.request({
            project: ruta,
            logicalThread: S.session || 'main',
            fromProvider: String(fd.get('from') ?? 'codex'),
            toProvider: String(fd.get('to') ?? 'claude'),
            checkout: ruta,
            ceilings: [activePerm, 'ask'],
          });
          if (out) {
            out.innerHTML = `Relevo #${tx.id} · estado: <b>${esc(tx.state)}</b> · techo efectivo: ${esc(tx.permissionCeiling)} <button type="button" class="btn sm ghost" data-v13-handoff-adv="${tx.id}">Avanzar estado</button>`;
            out.querySelector<HTMLButtonElement>('[data-v13-handoff-adv]')?.addEventListener('click', async () => {
              try {
                const next = await handoffTx.advance(tx.id, 'stopping_origin', { originStopped: true });
                out.textContent = `Relevo #${next.id} · estado: ${next.state} · origen detenido: ${next.originStopped ? 'sí' : 'no'}`;
              } catch (e) {
                toast(String(e));
              }
            });
          }
          toast(`Relevo #${tx.id} creado (${tx.permissionCeiling})`);
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function abrirPanelIntegraciones() {
  const ruta = rutaDe(S.project) ?? '';
  let devices: RemoteDevice[] = [];
  let serverStatus: RemoteServerStatus = { running: false, addr: null };
  try {
    [devices, serverStatus] = await Promise.all([
      remotePairing.listDevices(),
      remotePairing.serverStatus().catch(() => ({ running: false, addr: null })),
    ]);
  } catch (err) {
    toast(String(err));
  }

  const renderDevices = (list: RemoteDevice[]) =>
    list.length
      ? list
          .map(
            (d) => `
          <div data-remote-dev="${d.id}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
            <span>#${d.id} · ${esc(d.deviceName)} ${d.revoked ? '(revocado)' : ''}</span>
            <div style="display:flex;gap:6px;">
              ${!d.revoked && ruta ? `<button type="button" class="btn sm ghost" data-v13-dev-grant="${d.id}">Autorizar proyecto</button>` : ''}
              ${!d.revoked ? `<button type="button" class="btn sm ghost" data-v13-dev-revoke="${d.id}">Revocar</button>` : ''}
            </div>
          </div>`,
          )
          .join('')
      : '<span style="font-size:12px;color:var(--t2);">Sin dispositivos emparejados.</span>';

  openModal(
    'Integraciones',
    `<div style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Emparejamiento remoto</strong>
       <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
         <button type="button" class="btn sm primary" data-v13-remote-invite>Generar invitación de un uso (5 min)</button>
         <button type="button" class="btn sm ghost" data-v13-remote-server>${serverStatus.running ? 'Detener servidor loopback' : 'Arrancar servidor loopback'}</button>
         <span data-v13-remote-srv-label style="font-size:12px;color:var(--t2);">${serverStatus.running ? `Activo en ${esc(serverStatus.addr ?? '127.0.0.1')}` : 'Servidor detenido'} · Dispositivos: <b>${devices.length}</b></span>
       </div>
       <div data-v13-remote-out style="font-size:12px;color:var(--t2);"></div>
       <div data-v13-remote-devices style="display:grid;gap:6px;">${renderDevices(devices)}</div>
     </div>
     <form data-v13-dokploy-form style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Dokploy · producción pide confirmación expresa</strong>
       <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
         <input name="appId" type="text" placeholder="App ID Dokploy" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
         <select name="env" aria-label="Entorno" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="staging">staging</option>
           <option value="production">production</option>
         </select>
       </div>
       <input name="url" type="url" placeholder="https://dokploy.ejemplo.internal" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
       <div style="display:flex;gap:8px;flex-wrap:wrap;">
         <button type="submit" class="btn sm ghost" ${ruta ? '' : 'disabled'}>Guardar vínculo Dokploy</button>
         <button type="button" class="btn sm ghost" data-v13-dk-approve ${ruta ? '' : 'disabled'}>Autorizar producción/rollback</button>
         <button type="button" class="btn sm ghost" data-v13-dk-plan ${ruta ? '' : 'disabled'}>Planificar deploy</button>
         <button type="button" class="btn sm ghost" data-v13-dk-exec ${ruta ? '' : 'disabled'}>Ejecutar</button>
         <button type="button" class="btn sm ghost" data-v13-dk-verify ${ruta ? '' : 'disabled'}>Verificar salud</button>
       </div>
       <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
         <input name="revSha" type="text" placeholder="Revision SHA (ej. abc1234)" style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
         <input name="dkToken" type="password" placeholder="Token API Dokploy (solo en memoria)" style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
       </div>
       <div data-v13-dokploy-out style="font-size:12px;color:var(--t2);"></div>
     </form>
     <form data-v13-cf-form style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Cloudflare DNS · registros A, AAAA y CNAME, un solo escritor</strong>
       <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
         <input name="zoneId" type="text" placeholder="Zone ID real (32 hex)" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
         <input name="zoneName" type="text" placeholder="ejemplo.com" required style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
         <select name="writer" aria-label="Escritor DNS" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="cloudflare_direct">cloudflare_direct</option>
           <option value="dokploy_delegated">dokploy_delegated</option>
         </select>
       </div>
       <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
         <input name="cfToken" type="password" placeholder="Token API Cloudflare (solo en memoria)" style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
         <input name="recName" type="text" placeholder="app.ejemplo.com" style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
         <input name="recAfter" type="text" placeholder="Valor destino (IP o CNAME)" style="padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font-size:12px;" />
       </div>
       <div style="display:flex;gap:8px;flex-wrap:wrap;">
         <button type="submit" class="btn sm ghost" ${ruta ? '' : 'disabled'}>Guardar zona Cloudflare</button>
         <button type="button" class="btn sm ghost" data-v13-cf-discover>Descubrir zonas</button>
         <button type="button" class="btn sm ghost" data-v13-cf-tls>Verificar TLS real</button>
         <button type="button" class="btn sm ghost" data-v13-cf-plan>Planificar A/CNAME</button>
         <button type="button" class="btn sm ghost" data-v13-cf-apply>Aprobar y aplicar</button>
         <button type="button" class="btn sm ghost" data-v13-cf-reconcile>Reconciliar exacto</button>
       </div>
       <div data-v13-cf-out style="font-size:12px;color:var(--t2);"></div>
     </form>
     <div style="display:grid;gap:8px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <strong style="font-size:13px;">Browser QA · control del usuario y lease por WebView</strong>
       <div style="display:flex;gap:8px;flex-wrap:wrap;">
         <button type="button" class="btn sm ghost" data-v13-qa-open ${ruta ? '' : 'disabled'}>Abrir sesión QA (localhost)</button>
         <button type="button" class="btn sm ghost" data-v13-qa-scroll disabled>Scroll QA verificado</button>
         <button type="button" class="btn sm primary" data-v13-qa-take disabled>Tomar control inmediato</button>
         <button type="button" class="btn sm ghost" data-v13-qa-pause disabled>Pausar QA</button>
         <button type="button" class="btn sm ghost" data-v13-qa-stop disabled>Detener QA</button>
       </div>
       <div data-v13-qa-out style="font-size:12px;color:var(--t2);">Sin sesión QA activa.</div>
     </div>`,
    (root) => {
      const remOut = root.querySelector<HTMLElement>('[data-v13-remote-out]');
      const devList = root.querySelector<HTMLElement>('[data-v13-remote-devices]');
      const srvBtn = root.querySelector<HTMLButtonElement>('[data-v13-remote-server]');
      const srvLabel = root.querySelector<HTMLElement>('[data-v13-remote-srv-label]');
      root.querySelector('[data-v13-remote-invite]')?.addEventListener('click', async () => {
        try {
          const inv = await remotePairing.createInvite();
          if (remOut) remOut.textContent = `Código: ${inv.code} · Fingerprint: ${inv.hostFingerprint.slice(0, 16)}`;
          toast('Invitación remota generada');
        } catch (err) {
          toast(String(err));
        }
      });
      srvBtn?.addEventListener('click', async () => {
        try {
          serverStatus = serverStatus.running
            ? await remotePairing.serverStop()
            : await remotePairing.serverStart('127.0.0.1:0');
          srvBtn.textContent = serverStatus.running ? 'Detener servidor loopback' : 'Arrancar servidor loopback';
          if (srvLabel) {
            srvLabel.innerHTML = `${serverStatus.running ? `Activo en ${esc(serverStatus.addr ?? '127.0.0.1')}` : 'Servidor detenido'} · Dispositivos: <b>${devices.length}</b>`;
          }
          toast(serverStatus.running ? 'Servidor Remote activo en loopback' : 'Servidor Remote detenido');
        } catch (err) {
          toast(String(err));
        }
      });
      devList?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.v13DevGrant && ruta) {
            await remotePairing.grantProject(Number(btn.dataset.v13DevGrant), ruta, 'control');
            toast('Proyecto autorizado para el dispositivo');
          } else if (btn.dataset.v13DevRevoke) {
            await remotePairing.revokeDevice(Number(btn.dataset.v13DevRevoke));
            devices = await remotePairing.listDevices();
            devList.innerHTML = renderDevices(devices);
            toast('Dispositivo revocado');
          }
        } catch (err) {
          toast(String(err));
        }
      });

      const dk = root.querySelector<HTMLFormElement>('[data-v13-dokploy-form]');
      const dkOut = root.querySelector<HTMLElement>('[data-v13-dokploy-out]');
      let lastLinkId: number | null = null;
      let lastApprovalToken: string | null = null;
      let lastDeployId: number | null = null;
      dk?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!ruta) return;
        const fd = new FormData(dk);
        try {
          const link = await dokploy.saveLink({
            project: ruta,
            environment: String(fd.get('env') ?? 'staging') as 'staging' | 'production',
            appId: String(fd.get('appId') ?? '').trim(),
            endpointUrl: String(fd.get('url') ?? '').trim(),
          });
          lastLinkId = link.id;
          if (dkOut) dkOut.textContent = `Vínculo #${link.id} guardado (${link.environment} · ${link.appId})`;
          toast('Vínculo Dokploy guardado');
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-dk-approve]')?.addEventListener('click', async () => {
        if (!lastLinkId || !dk) { toast('Guarda un vínculo Dokploy primero.'); return; }
        const rev = (new FormData(dk).get('revSha') as string | null)?.trim() || '';
        if (!rev) { toast('Introduce el Revision SHA.'); return; }
        try {
          const grant = await dokploy.grantApproval(lastLinkId, 'deploy', rev);
          lastApprovalToken = grant.token;
          if (dkOut) dkOut.textContent = `Aprobación emitida para vínculo #${grant.linkId} · SHA ${grant.revisionSha}`;
          toast('Aprobación Dokploy emitida');
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-dk-plan]')?.addEventListener('click', async () => {
        if (!lastLinkId || !dk) { toast('Guarda un vínculo Dokploy primero.'); return; }
        const rev = (new FormData(dk).get('revSha') as string | null)?.trim() || '';
        if (!rev) { toast('Introduce el Revision SHA.'); return; }
        try {
          const dep = await dokploy.planDeploy(lastLinkId, rev, false, null, lastApprovalToken);
          lastDeployId = dep.id;
          lastApprovalToken = null;
          if (dkOut) dkOut.textContent = `Despliegue #${dep.id} planificado (${dep.status} · SHA ${dep.revisionSha})`;
          toast(`Despliegue #${dep.id} planificado`);
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-dk-exec]')?.addEventListener('click', async () => {
        if (!lastDeployId || !dk) { toast('Planifica un despliegue primero.'); return; }
        const tok = (new FormData(dk).get('dkToken') as string | null)?.trim() || '';
        if (!tok) { toast('Introduce el token API Dokploy.'); return; }
        try {
          const dep = await dokploy.executeDeployment(lastDeployId, tok);
          if (dkOut) dkOut.textContent = `Despliegue #${dep.id} → ${dep.status}`;
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-dk-verify]')?.addEventListener('click', async () => {
        if (!lastDeployId || !dk) { toast('Ejecuta un despliegue primero.'); return; }
        const tok = (new FormData(dk).get('dkToken') as string | null)?.trim() || '';
        if (!tok) { toast('Introduce el token API Dokploy.'); return; }
        try {
          const dep = await dokploy.verifyDeployment(lastDeployId, tok);
          if (dkOut) dkOut.textContent = `Verificación despliegue #${dep.id} → ${dep.status}`;
        } catch (err) {
          toast(String(err));
        }
      });

      const cf = root.querySelector<HTMLFormElement>('[data-v13-cf-form]');
      const cfOut = root.querySelector<HTMLElement>('[data-v13-cf-out]');
      let lastDnsPlanId: number | null = null;
      cf?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!ruta) return;
        const fd = new FormData(cf);
        const zoneId = String(fd.get('zoneId') ?? '').trim();
        const zoneName = String(fd.get('zoneName') ?? '').trim();
        if (!zoneId) {
          toast('Introduce el Zone ID real de Cloudflare.');
          return;
        }
        try {
          const z = await cloudflare.saveZone({
            zoneId,
            project: ruta,
            zoneName,
            dnsWriter: String(fd.get('writer') ?? 'cloudflare_direct') as 'cloudflare_direct' | 'dokploy_delegated',
          });
          const verified = z.verifiedTlsMode ?? 'unknown';
          if (cfOut) cfOut.textContent = `Zona ${z.zoneName} guardada (escritor: ${z.dnsWriter} · TLS deseado: ${z.tlsMode} · TLS verificado: ${verified})`;
          toast('Zona Cloudflare guardada');
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-cf-discover]')?.addEventListener('click', async () => {
        if (!cf) return;
        const tok = (new FormData(cf).get('cfToken') as string | null)?.trim() || '';
        if (!tok) { toast('Introduce el token API Cloudflare.'); return; }
        try {
          const zones = await cloudflare.discoverZones(tok);
          if (zones[0]) {
            const zid = cf.querySelector<HTMLInputElement>('input[name="zoneId"]');
            const zname = cf.querySelector<HTMLInputElement>('input[name="zoneName"]');
            if (zid) zid.value = zones[0].zoneId;
            if (zname) zname.value = zones[0].name;
          }
          if (cfOut) cfOut.textContent = `Zonas descubiertas: ${zones.map((z) => `${z.name} (${z.zoneId})`).join(', ') || 'ninguna'}`;
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-cf-tls]')?.addEventListener('click', async () => {
        if (!cf) return;
        const fd = new FormData(cf);
        const tok = String(fd.get('cfToken') ?? '').trim();
        const zoneId = String(fd.get('zoneId') ?? '').trim();
        if (!tok || !zoneId) { toast('Introduce Zone ID y token API Cloudflare.'); return; }
        try {
          const tls = await cloudflare.verifyZoneTls(tok, zoneId);
          if (cfOut) cfOut.textContent = `TLS verificado en ${tls.zoneId}: ${tls.mode} (strictVerified=${tls.strictVerified})`;
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-cf-plan]')?.addEventListener('click', async () => {
        if (!cf) return;
        const fd = new FormData(cf);
        const zoneId = String(fd.get('zoneId') ?? '').trim();
        const recordName = String(fd.get('recName') ?? '').trim();
        const afterValue = String(fd.get('recAfter') ?? '').trim();
        if (!zoneId || !recordName || !afterValue) { toast('Completa Zone ID, nombre de registro y destino.'); return; }
        const recordType = /^\d+\.\d+\.\d+\.\d+$/.test(afterValue) ? 'A' : 'CNAME';
        try {
          const plan = await cloudflare.createDnsPlan({ zoneId, recordType, recordName, afterValue });
          lastDnsPlanId = plan.id;
          if (cfOut) cfOut.textContent = `Plan DNS #${plan.id} (${plan.recordType} ${plan.recordName} → ${plan.afterValue}) · estado: ${plan.status}`;
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-cf-apply]')?.addEventListener('click', async () => {
        if (!lastDnsPlanId || !cf) { toast('Crea un plan DNS primero.'); return; }
        const tok = (new FormData(cf).get('cfToken') as string | null)?.trim() || '';
        if (!tok) { toast('Introduce el token API Cloudflare.'); return; }
        try {
          await cloudflare.transitionDnsPlan(lastDnsPlanId, 'approved');
          const applied = await cloudflare.applyDnsPlan(lastDnsPlanId, tok);
          if (cfOut) cfOut.textContent = `Plan DNS #${applied.id} → ${applied.status} (recordId=${applied.providerRecordId ?? 'n/a'})`;
        } catch (err) {
          toast(String(err));
        }
      });
      root.querySelector('[data-v13-cf-reconcile]')?.addEventListener('click', async () => {
        if (!lastDnsPlanId || !cf) { toast('Crea un plan DNS primero.'); return; }
        const tok = (new FormData(cf).get('cfToken') as string | null)?.trim() || '';
        if (!tok) { toast('Introduce el token API Cloudflare.'); return; }
        try {
          const rec = await cloudflare.reconcileDnsPlan(lastDnsPlanId, tok);
          if (cfOut) cfOut.textContent = `Reconciliación DNS #${rec.id} → ${rec.status} (recordId=${rec.providerRecordId ?? 'n/a'})`;
        } catch (err) {
          toast(String(err));
        }
      });

      const qaOut = root.querySelector<HTMLElement>('[data-v13-qa-out]');
      const qaScroll = root.querySelector<HTMLButtonElement>('[data-v13-qa-scroll]');
      const qaTake = root.querySelector<HTMLButtonElement>('[data-v13-qa-take]');
      const qaPause = root.querySelector<HTMLButtonElement>('[data-v13-qa-pause]');
      const qaStop = root.querySelector<HTMLButtonElement>('[data-v13-qa-stop]');
      let qaSessionId: number | null = null;
      const syncQaButtons = () => {
        const dis = qaSessionId == null;
        if (qaScroll) qaScroll.disabled = dis;
        if (qaTake) qaTake.disabled = dis;
        if (qaPause) qaPause.disabled = dis;
        if (qaStop) qaStop.disabled = dis;
      };
      root.querySelector('[data-v13-qa-open]')?.addEventListener('click', async () => {
        if (!ruta) return;
        try {
          const s = await qaPolicy.openSession(ruta, 'default', 'main', ['http://localhost', 'http://127.0.0.1']);
          qaSessionId = s.id;
          syncQaButtons();
          if (qaOut) qaOut.textContent = `Sesión QA #${s.id} · estado: ${s.status} · lease: ${s.leaseHolder} (gen ${s.leaseGeneration ?? 1})`;
        } catch (err) {
          toast(String(err));
        }
      });
      qaScroll?.addEventListener('click', async () => {
        if (qaSessionId == null || !ruta) return;
        try {
          const ev = await browser.qaExecute({
            sessionId: qaSessionId,
            actorId: 'ui:qa',
            project: ruta,
            action: { kind: 'scroll', x: 0, y: 120 },
            targetX: 0,
            targetY: 120,
          });
          if (qaOut) qaOut.textContent = `Acción QA ${ev.action} → ${ev.status} (confirmada=${ev.confirmed} · coords=${ev.x},${ev.y})`;
        } catch (err) {
          toast(String(err));
        }
      });
      const runQaControl = async (action: 'take_control' | 'pause' | 'stop') => {
        if (qaSessionId == null) return;
        try {
          const s = await qaPolicy.control(qaSessionId, action);
          if (action === 'take_control' || action === 'stop') actualizarCursorQa('user_control');
          if (qaOut) qaOut.textContent = `Sesión QA #${s.id} · estado: ${s.status} · lease: ${s.leaseHolder} (gen ${s.leaseGeneration ?? 1})`;
        } catch (err) {
          toast(String(err));
        }
      };
      qaTake?.addEventListener('click', () => { void runQaControl('take_control'); });
      qaPause?.addEventListener('click', () => { void runQaControl('pause'); });
      qaStop?.addEventListener('click', () => { void runQaControl('stop'); });
    },
  );
}

export function montarV13() {
  ACT.abrirBandejaIdeas = () => {
    void abrirBandejaIdeas();
  };
  ACT.abrirControlGlobal = () => {
    void abrirControlGlobal();
  };
  ACT.abrirColaTurnos = () => {
    void abrirColaTurnos();
  };
  ACT.abrirRevisionCruzada = () => {
    void abrirRevisionCruzada();
  };
  ACT.abrirEconomiaContexto = () => {
    void abrirEconomiaContexto();
  };
  ACT.abrirPanelIntegraciones = () => {
    void abrirPanelIntegraciones();
  };
  ACT.resumenTurnos = () => {
    abrirResumenTurnos();
  };
  ACT.validarBloquesCompositor = () => {
    void validarBloquesCompositor();
  };
  ACT.mostrarCursorQa = (el?: HTMLElement) => {
    const state = (el?.dataset.state as QaCursorState | undefined) ?? 'moving';
    const rawX = el?.dataset.x;
    const rawY = el?.dataset.y;
    if (rawX === undefined || rawY === undefined) {
      actualizarCursorQa('hidden');
      return;
    }
    const x = Number(rawX);
    const y = Number(rawY);
    actualizarCursorQa(state, x, y);
  };
  ACT.ocultarCursorQa = () => {
    actualizarCursorQa('user_control');
  };
  // Escucha eventos reales de Browser QA emitidos por el WebView/backend o por la sesión activa (idempotente).
  if (!v13Mounted) {
    v13Mounted = true;
    window.addEventListener('filigranas:qa-action', (event: Event) => {
      const detail = (event as CustomEvent<{ state?: QaCursorState; x?: number; y?: number }>).detail;
      if (!detail) return;
      actualizarCursorQa(detail.state ?? 'moving', detail.x, detail.y);
    });
    void import('@tauri-apps/api/event')
      .then(({ listen }) =>
        listen<{ state?: QaCursorState; x?: number; y?: number }>('browser:qa_action', (ev) => {
          actualizarCursorQa(ev.payload?.state ?? 'moving', ev.payload?.x, ev.payload?.y);
        }),
      )
      .catch((err) => {
        console.debug('[v13] Tauri event bridge unavailable in browser mode:', err);
      });
  }
  ACT.dirigirTurno = (el?: HTMLElement) => {
    const text = el?.dataset.text ?? String(S.drafts[S.session] ?? '').trim();
    if (!text) {
      toast('Escribe una instrucción antes de usar Steer.');
      return;
    }
    void dirigirTurnoActivo(text).catch((err) => toast(String(err)));
  };
}
