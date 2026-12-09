// Observar (modo real): Pulso, Equipo y Jev en una sola herramienta.
// Conserva todo lo que hacían el cajón Equipo, el popover Pulso, el módulo Jev del
// panel anterior y la sección de orquestación de Ajustes. Contratos H3/H4 sin cambios:
// usa `buildConsoleEquipoZone` (solo lectura), `jevMando` y `controlActions` tal cual.
import { For, Show, createEffect, createMemo, createSignal, on } from 'solid-js';
import { jevMando, type JevOrchestrationState, type JevPinRecord } from '../../ipc';
import { appActions, appState } from '../../app/store';
import { controlActions, globallyPaused, pendingAttention } from '../../app/control/controlStore';
import { buildConsoleEquipoZone } from '../../ui/jevContracts';
import { safeText } from '../../ui/sanitize';
import type { App } from '../store';
import { Mark } from './Sidebar';
import { EXECUTION_PROVIDERS } from '../../providers';

const SEC: [string, string][] = [['pulso', 'Pulso'], ['equipo', 'Equipo'], ['jev', 'Jev'], ['sesiones', 'Sesiones']];
const POLICY: [keyof typeof appState.objectivePolicy, string, string[]][] = [
  ['autonomia', 'Autonomía', ['Pregunta', 'Equilibrada', 'Autónoma']],
  ['rigor', 'Rigor', ['Rápido', 'Normal', 'Estricto']],
  ['capacidad', 'Capacidad', ['1', '2', '3', '4', '5', '6']],
  ['presupuesto', 'Presupuesto', ['Ajustado', 'Normal', 'Amplio']],
];

export function ObservarReal(p: { app: App }) {
  const a = p.app;
  const sec = () => a.modes.observar;
  const setSec = (id: string) => a.setModes('observar', id);
  const [armed, setArmed] = createSignal(false);
  const [orq, setOrq] = createSignal<JevOrchestrationState | null>(null);
  const [pins, setPins] = createSignal<JevPinRecord[]>([]);

  const running = createMemo(() => Object.values(appState.sessions).filter(s => appState.streamingBySession[String(s.id)]));
  const perms = createMemo(() => Object.entries(appState.permissionsBySession).flatMap(([sid, list]) => (list ?? []).map(perm => ({ sid, perm }))));
  const waiting = () => perms().length + pendingAttention().length;
  const zone = createMemo(() => buildConsoleEquipoZone(appState.jevDecisions, appState.contextManifests));
  const provider = (id: string) => appState.providersHealth.find(h => h.id === id)?.connected ?? null;

  const refreshJev = async () => {
    const pr = appState.activeProject; if (!pr) return;
    const [st, pn] = await Promise.allSettled([jevMando.estado(pr), jevMando.listarFijaciones(pr)]);
    if (st.status === 'fulfilled') setOrq(st.value);
    if (pn.status === 'fulfilled') setPins(pn.value);
  };
  createEffect(on(() => [a.tool(), appState.activeProject], () => { if (a.tool() === 'observar') { void refreshJev(); void appActions.loadProvidersAndJev(); void controlActions.refresh(appState.activeProject); } }));
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); if (ok) a.toast({ tone: 'ok', title: ok }); } catch (e) { a.toast({ tone: 'bad', title: 'No se pudo completar', detail: String(e) }); }
    await refreshJev();
  };
  const name = (s: { title?: string | null; name?: string | null; id: number }) => s.title || s.name || `Sesión #${s.id}`;

  return (
    <div class="tool obs obs-real">
      <nav class="seg-mini obs-tabs"><For each={SEC}>{([id, l]) => <button classList={{ on: sec() === id }} onClick={() => setSec(id)}>{l}<Show when={id === 'pulso' && waiting()}><span class="cnt warn">{waiting()}</span></Show></button>}</For></nav>

      <Show when={sec() === 'pulso'}>
        <div class="obs-lcd mono"><span>{waiting() ? `${waiting()} TE ${waiting() === 1 ? 'NECESITA' : 'NECESITAN'}` : 'NADA TE ESPERA'}</span><span>{appState.halt ? 'DETENIDO · ' : ''}{running().length} EN MARCHA</span></div>
        <Show when={waiting()} fallback={<p class="quiet">Nada necesita tu intervención. {globallyPaused() ? 'Las automatizaciones están en pausa.' : 'Los agentes pueden seguir solos.'}</p>}>
          <div class="set-rows">
            <For each={pendingAttention()}>{x => (
              <div class="set-row"><div><b>{x.status === 'uncertain' ? 'Reconcilia' : 'Aprueba'} · {x.effectLabel}</b><span>{x.provider} · {x.targetKey}</span></div><span class="grow" />
                <button class="btn solid" onClick={() => controlActions.open(x.status === 'uncertain' ? 'killswitch' : 'aprobaciones', appState.activeProject)}>Revisar</button></div>)}</For>
            <For each={perms()}>{({ sid, perm }) => (
              <div class="set-row"><div><b>Autoriza · {perm.toolName}</b><span>{name(appState.sessions[sid] ?? { id: Number(sid) })} · {perm.summary}</span></div>
                <button class="btn quiet" onClick={() => void appActions.respondPermission(sid, perm.requestId, false, 'once')}>Rechazar</button>
                <div class="row"><button class="btn quiet" onClick={() => void appActions.respondPermission(sid, perm.requestId, true, 'session')}>Para la sesión</button><button class="btn solid" onClick={() => void appActions.respondPermission(sid, perm.requestId, true, 'once')}>Permitir</button></div></div>)}</For>
          </div>
        </Show>
        <div class="set-rows">
          <div class="set-row"><div><b>Detener</b><span>{appState.halt ? 'Nuevos efectos detenidos · lo que corría termina su paso' : 'Pausa todas las sesiones en marcha y bloquea nuevos efectos'}</span></div><span class="grow" />
            <button class={'btn ' + (appState.halt ? 'solid' : 'danger')} onClick={() => appActions.toggleHalt()}>{appState.halt ? 'Reanudar' : 'Detener todo'}</button></div>
          <div class="set-row"><div><b>Automatizaciones</b><span>{appState.halt ? 'En pausa porque Detener está activo.' : globallyPaused() ? 'Pausa global activa en todos los proyectos.' : 'Revisiones programadas y sincronización activas.'}</span></div><span class="grow" />
            <button class="btn quiet" onClick={() => controlActions.togglePause(appState.activeProject)}>{globallyPaused() ? 'Reanudar' : 'Pausar'}</button></div>
        </div>
        <p class="quiet">Solo te avisa lo que necesita una persona. El progreso no es una notificación.</p>
      </Show>

      <Show when={sec() === 'equipo'}>
        <h3 class="hsec">Este ordenador</h3>
        <div class="set-rows">
          <div class="set-row"><div><b>Entorno</b><span>{appState.nativeRuntime ? 'Nativo Tauri' : 'Navegador'} · Git {appState.gitStatus?.branch ? `rama ${appState.gitStatus.branch}` : 'listo'} · {appState.localServices.length} servicios locales</span></div></div>
          <div class="set-row"><div><b>Sandboxes (sbx)</b><span>{appState.h3Supervision?.sandbox.available ? `disponible (${appState.h3Supervision.sandbox.version ?? 'sbx'})` : 'no disponible · capacidades sandbox bloqueadas sin fallback'}</span></div></div>
          <div class="set-row"><div><b>Autonomía Jev</b><span class="mono">{appState.h3Supervision?.jevAutonomyMode ?? 'observe_only'}</span></div></div>
          <For each={EXECUTION_PROVIDERS}>{({ value: k, label }) => (
            <div class="set-row"><div><b>{label}</b><span>Proveedor</span></div><span class="grow" /><span class={'tag ' + (provider(k) === true ? 'ok' : provider(k) === false ? 'bad' : '')}>{provider(k) === true ? 'OK' : provider(k) === false ? 'OFF' : '—'}</span></div>)}</For>
        </div>
        <h3 class="hsec">En marcha en todos los proyectos · {running().length}</h3>
        <For each={running()} fallback={<p class="quiet">Ningún agente ejecutando ahora mismo.</p>}>{s => <button class="hrow" onClick={() => a.openSession(String(s.id))}><Mark state="running" /><b>{name(s)}</b><em>{s.engine}</em></button>}</For>
        <section class="obs-equipo" role="region" aria-label="Zona EQUIPO" data-console-zone="equipo" data-jev-mode={zone().mode}>
          <h3 class="hsec">Pulso de Jev · {zone().mode}<Show when={zone().lastManifestTokens !== null}><span class="quiet"> · último manifiesto {zone().lastManifestTokens} tokens</span></Show></h3>
          <Show when={zone().activeEncargos.length}><ul class="team"><For each={zone().activeEncargos}>{e => <li data-encargo-id={e.encargoId}><b>{safeText(e.title, 120)}</b><span>{safeText(e.roleKey, 32)} · {safeText(e.provider, 32)}</span></li>}</For></ul></Show>
          <For each={zone().recentPulso} fallback={<p class="quiet">Jev en modo observación: sin decisiones registradas todavía.</p>}>{r => (
            <div class="set-row" data-decision-id={r.decisionId}><div><b>{safeText(r.reason, 200)}</b><span class="mono">{safeText(r.kind, 16)} · {safeText(r.tier, 8)} · {safeText(r.mode, 16)}</span></div><em class="mono">{r.costTokens} tok · {r.costMs} ms</em></div>)}</For>
        </section>
      </Show>

      <Show when={sec() === 'jev'}>
        <h3 class="hsec">Orquestación del proyecto</h3>
        <p class="quiet">Desactivada por defecto (off). «sombra» registra decisiones sin alterar turnos; «on» aplica el plan por proyecto bajo las restricciones del runtime.</p>
        <div class="set-rows">
          <div class="set-row"><div><b>Modo</b><span class="mono">{(orq()?.modo ?? appState.h3Supervision?.jevAutonomyMode ?? 'off').toUpperCase()}</span></div><span class="grow" />
            <div class="seg-mini" role="radiogroup" aria-label="Modo de Jev"><For each={['off', 'sombra', 'on'] as const}>{m => <button classList={{ on: (orq()?.modo ?? 'off') === m }} onClick={() => void run(() => jevMando.fijarModo(appState.activeProject!, m), `Jev en proyecto: ${m}`)}>{m}</button>}</For></div></div>
          <div class="set-row"><div><b>Aprendizaje T1</b><span>{orq()?.t1_congelado ? 'Congelado' : 'Activo'}{orq()?.exploracion_autorizada ? ' · exploración autorizada' : ''}</span></div><span class="grow" />
            <button class="btn quiet" onClick={() => void run(() => jevMando.congelarAprendizaje(appState.activeProject!, !(orq()?.t1_congelado ?? false)), orq()?.t1_congelado ? 'T1 descongelado' : 'Aprendizaje T1 congelado')}>{orq()?.t1_congelado ? 'Descongelar' : 'Congelar'}</button></div>
          <div class="set-row"><div><b>Olvidar aprendizaje del proyecto</b><span>Borra lo aprendido por Jev en este proyecto</span></div><span class="grow" />
            <button class="btn quiet" classList={{ danger: armed() }} onClick={() => {
              // Irreversible: primer clic arma, el segundo (en 4 s) borra.
              if (!armed()) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
              setArmed(false);
              void run(async () => { const n = await jevMando.olvidarAprendizaje({ alcance: 'proyecto', project: appState.activeProject! }); a.toast({ tone: 'info', title: `Olvidados ${n} registros del proyecto` }); });
            }}>{armed() ? 'Confirmar olvido' : 'Olvidar'}</button></div>
          <div class="set-row"><div><b>Control H4</b><span>Aprobaciones, conexiones y parada de emergencia</span></div><span class="grow" /><button class="btn solid" onClick={() => controlActions.open(undefined, appState.activeProject)}>Abrir</button></div>
        </div>
        <h3 class="hsec">Fijaciones activas · {pins().length}</h3>
        <For each={pins()} fallback={<p class="quiet">Sin fijaciones.</p>}>{pin => (
          <div class="set-row"><div><b class="mono">{pin.target_kind}</b><span>{pin.scope_kind} · {pin.reason || JSON.stringify(pin.value)}</span></div><span class="grow" /><button class="btn quiet" onClick={() => void run(() => jevMando.levantarFijacion(pin.pin_id))}>Quitar</button></div>)}</For>
        <h3 class="hsec">Política del objetivo</h3>
        <div class="set-rows"><For each={POLICY}>{([k, l, opts]) => (
          <div class="set-row"><div><b>{l}</b></div><span class="grow" /><div class="seg-mini"><For each={opts}>{(o, i) => <button classList={{ on: appState.objectivePolicy[k] === i() }} onClick={() => appActions.setObjectivePolicy(k, i())}>{o}</button>}</For></div></div>)}</For></div>
        <h3 class="hsec">Decisiones recientes · {appState.jevDecisions.length}</h3>
        <For each={appState.jevDecisions.slice(0, 8)} fallback={<p class="quiet">Sin decisiones registradas todavía en este proyecto.</p>}>{d => <div class="set-row"><div><b>{d.reason || d.decisionKind}</b><span class="mono">{d.decisionKind}</span></div><em>{d.mode || d.tier}</em></div>}</For>
      </Show>

      <Show when={sec() === 'sesiones'}>
        <For each={a.w.sessions.filter(s => s.projectId === a.projectId())} fallback={<p class="quiet">Sin sesiones en este proyecto.</p>}>{s => (
          <div class="set-row"><button class="hrow" onClick={() => a.openSession(s.id)}><Mark state={s.state} /><b>{s.title}</b><em>{s.agent} · {s.model ?? ''}</em></button><span class="grow" />
            <div class="row">
              <button class="btn quiet" title="Pausar la sesión" onClick={() => void appActions.pauseSession(s.id)}>Pausar</button>
              <select class="btn quiet" aria-label="Traspasar a otro motor" onChange={e => { const v = e.currentTarget.value; e.currentTarget.value = ''; if (v) void appActions.handoffSession(s.id, v); }}>
                <option value="">Traspasar…</option><For each={EXECUTION_PROVIDERS.filter(x => x.value !== s.agent)}>{x => <option value={x.value}>{x.label}</option>}</For>
              </select>
            </div></div>)}</For>
      </Show>
    </div>
  );
}
