// Enlace de los servicios de Coolify con los entornos del proyecto activo: cada entorno apunta a un servicio.
import { For, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
import { coolify, type CoolifyInstance, type CoolifyLink, type DiscoveredCoolifyService } from '../../ipc';
import { safeIpc } from '../../app/ipcTyped';
import { appActions, appState } from '../../app/store';
import { redactarSecretos, type EstadoCarga } from '../data/veracidad';

type Entorno = CoolifyLink['environment'];
export const ENTORNO: Record<Entorno, string> = { staging: 'Staging', production: 'Producción' };

export function crearEnlaces(alCambiar?: () => void) {
  const [estado, setEstado] = createSignal<EstadoCarga<CoolifyLink[]>>({ fase: 'cargando' });
  const [busy, setBusy] = createSignal(false);
  let seq = 0;
  const avisar = (ok: boolean, m: string) => appActions.pushToast(redactarSecretos(m), ok ? 'ok' : 'error');

  const cargar = async () => {
    const project = appState.activeProject, mio = ++seq;
    if (!project) { setEstado({ fase: 'listo', datos: [] }); return; }
    const r = await safeIpc(() => coolify.listLinks(project));
    if (mio !== seq) return;
    setEstado(r.ok ? { fase: 'listo', datos: r.data } : { fase: 'error', mensaje: redactarSecretos(r.error.message) });
  };
  createEffect(on(() => appState.activeProject, () => { setEstado({ fase: 'cargando' }); void cargar(); }));
  onCleanup(() => { seq++; });

  const enlaces = () => { const e = estado(); return e.fase === 'listo' ? e.datos : []; };
  const hacer = async (accion: () => Promise<{ ok: boolean; error?: { message: string } }>, hecho: string) => {
    if (busy()) return;
    setBusy(true);
    try {
      const r = await accion();
      avisar(r.ok, r.ok ? hecho : r.error?.message ?? 'La operación falló');
      if (r.ok) { await cargar(); alCambiar?.(); }
    } finally { setBusy(false); }
  };
  return {
    estado, busy, cargar, enlaces,
    del: (entorno: Entorno) => enlaces().find(l => l.environment === entorno),
    enlazar(i: CoolifyInstance, x: DiscoveredCoolifyService, environment: Entorno) {
      const project = appState.activeProject;
      if (!project) return;
      return hacer(() => safeIpc(() => coolify.saveLink({
        project, environment, appId: x.serviceId, endpointUrl: i.endpointUrl, instanceId: i.instanceId,
        coolifyProjectId: x.projectId, serviceKind: x.serviceKind, sourceRepo: x.repository ?? undefined,
        sourceBranch: x.branch ?? undefined, autoDeployDetected: x.autoDeploy, deployPolicy: 'manual',
        supportsImmutableSha: i.capabilities?.supportsImmutableSha ?? false,
      })), `${x.serviceName} enlazado con ${ENTORNO[environment].toLowerCase()}`);
    },
    quitar: (l: CoolifyLink) => hacer(() => safeIpc(() => coolify.removeLink(l.id)), `${ENTORNO[l.environment]} sin enlace`),
  };
}
export type Enlaces = ReturnType<typeof crearEnlaces>;

/** Botones de un servicio descubierto. Un entorno ocupado no se pisa: antes hay que quitar su enlace. */
export function EnlazarServicio(p: { enlaces: Enlaces; instancia: CoolifyInstance; servicio: DiscoveredCoolifyService }) {
  return (
    <For each={['staging', 'production'] as Entorno[]}>{e => {
      const actual = () => p.enlaces.del(e);
      const suyo = () => actual()?.appId === p.servicio.serviceId;
      return (
        <Show when={!suyo()} fallback={<em>{ENTORNO[e]}</em>}>
          <button class="btn quiet" data-coolify-link={e} disabled={!appState.activeProject || p.enlaces.busy() || p.enlaces.estado().fase !== 'listo' || !!actual()}
            title={actual() ? `${ENTORNO[e]} ya está enlazado; quita antes ese enlace` : undefined}
            onClick={() => void p.enlaces.enlazar(p.instancia, p.servicio, e)}>Enlazar {ENTORNO[e].toLowerCase()}</button>
        </Show>
      );
    }}</For>
  );
}

/** Enlaces guardados del proyecto. Quitar pide confirmación: borra también las variables guardadas del enlace. */
export function EnlacesProyecto(p: { enlaces: Enlaces }) {
  const [armado, setArmado] = createSignal<number | null>(null);
  return (
    <Show when={appState.activeProject}>
      <Show when={p.enlaces.estado().fase === 'error'}>
        <div class="set-row" role="alert"><div><b>Error al leer los enlaces del proyecto</b><span class="bad">{(p.enlaces.estado() as { mensaje: string }).mensaje}</span></div><span class="grow" /><button class="btn quiet" onClick={() => void p.enlaces.cargar()}>Reintentar</button></div>
      </Show>
      <For each={p.enlaces.enlaces()}>{l => (
        <div class="set-row" data-coolify-linked={l.environment}>
          <div><b>{ENTORNO[l.environment]} de este proyecto</b><span class="mono">{l.appId} · {l.endpointUrl}</span></div>
          <span class="grow" />
          <button class="btn quiet" disabled={p.enlaces.busy()} onBlur={() => setArmado(null)} title="No borra nada en Coolify; sí las variables guardadas aquí para este enlace"
            onClick={() => { if (armado() !== l.id) { setArmado(l.id); return; } setArmado(null); void p.enlaces.quitar(l); }}>{armado() === l.id ? 'Confirmar' : 'Quitar enlace'}</button>
        </div>
      )}</For>
    </Show>
  );
}
