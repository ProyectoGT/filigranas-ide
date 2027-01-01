// Bienvenida (#405): agentes, GitHub, proyectos encontrados y aspecto en una sola página.
// Solo se muestra en la app real, sin raíz configurada, sin proyectos y sin haberla completado antes
// (o con `?bienvenida` en desarrollo para verificarla en el navegador).
import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { open } from '@tauri-apps/plugin-dialog';
import { api as ipcApi, proyectos, type ProjectCandidate } from '../../ipc';
import { appActions, appState } from '../../app/store';
import type { App } from '../store';
import { Icon } from '../ui/Icon';
import { CodigoGithub, Filigrana, acortarRuta } from './Proyecto';
import {
  AGENTES_CONEXION,
  cancelarAgente,
  cancelarGithub,
  conectarAgente,
  conectarGithub,
  conexiones,
  faseActiva,
  refrescarConexiones,
  textoFaseAgente,
} from '../data/conexiones';

export const BIENVENIDA_KEY = 'filigranas.bienvenida.v1';

let bienvenidaDev = false;
const [bienvenidaHecha, setBienvenidaHecha] = createSignal(false);

const readStoredDone = (): boolean => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(BIENVENIDA_KEY) === '1';
  } catch {
    return false;
  }
};

export function bienvenidaCompletada(): boolean {
  return bienvenidaHecha() || readStoredDone();
}

export function marcarBienvenidaCompletada(): void {
  bienvenidaDev = false;
  setBienvenidaHecha(true);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(BIENVENIDA_KEY, '1');
  } catch {
    // Almacenamiento no disponible: basta el estado de esta sesión.
  }
}

/** Solo desarrollo (`?bienvenida` en `src/main.ts`). */
export function forzarBienvenidaDev(): void {
  bienvenidaDev = true;
  setBienvenidaHecha(false);
}

/** Reinicia el estado en memoria (pruebas). */
export function resetBienvenidaEstado(): void {
  bienvenidaDev = false;
  setBienvenidaHecha(false);
}

/**
 * Regla exacta de aparición:
 * solo en la app real, sin raíz, sin proyectos y sin haberla completado antes
 * (o forzada en desarrollo con `?bienvenida`).
 */
export function debeMostrarBienvenida(real: boolean): boolean {
  if (bienvenidaDev && !bienvenidaHecha()) return true;
  if (!real || !appState.nativeRuntime) return false;
  if (bienvenidaCompletada()) return false;
  if (appState.root !== null) return false;
  if (appState.projects.length > 0) return false;
  return true;
}

export function Bienvenida(p: { app: App; onDone: () => void }) {
  const a = p.app;
  const [carpeta, setCarpeta] = createSignal('');
  const [candidatos, setCandidatos] = createSignal<ProjectCandidate[]>([]);
  const [seleccionados, setSeleccionados] = createSignal<string[]>([]);
  const [entrando, setEntrando] = createSignal(false);
  const [escaneando, setEscaneando] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  let alive = true;
  let scanSeq = 0;

  const escanear = async (dir: string) => {
    const seq = ++scanSeq;
    setEscaneando(true);
    setCarpeta(dir);
    setCandidatos([]);
    setSeleccionados([]);
    try {
      const found = await proyectos.projectsIn(dir);
      if (!alive || seq !== scanSeq) return;
      const list = Array.isArray(found) ? [...found].sort((x, y) => (y.usedAt ?? 0) - (x.usedAt ?? 0)) : [];
      setCandidatos(list);
      setSeleccionados(list.map((c) => c.path));
    } catch {
      if (!alive || seq !== scanSeq) return;
      setCandidatos([]);
      setSeleccionados([]);
    } finally {
      if (alive && seq === scanSeq) setEscaneando(false);
    }
  };

  onMount(() => {
    void refrescarConexiones();
    void ipcApi.defaultRoot().then(
      (root) => {
        if (!alive || scanSeq) return;
        const target = root || '~/repositorios';
        void escanear(target);
      },
      () => {
        if (alive && !scanSeq) void escanear('~/repositorios');
      },
    );
    onCleanup(() => {
      alive = false;
      scanSeq++;
    });
  });

  const hayAgente = createMemo(() =>
    AGENTES_CONEXION.some((ag) => conexiones.agentes[ag.id].connected === true),
  );

  const conectadas = createMemo(() =>
    AGENTES_CONEXION.filter((ag) => conexiones.agentes[ag.id].connected === true).length
    + (conexiones.github.account ? 1 : 0),
  );

  const enCurso = createMemo(() =>
    AGENTES_CONEXION.some((ag) => faseActiva(conexiones.agentes[ag.id].phase))
    || faseActiva(conexiones.github.installPhase)
    || conexiones.github.login?.state === 'waiting',
  );

  // Si un candidato desaparece al cambiar de carpeta, actualizamos la selección limpia.
  createEffect(on(candidatos, (list) => {
    const valid = new Set(list.map((c) => c.path));
    setSeleccionados((cur) => cur.filter((x) => valid.has(x)));
  }, { defer: true }));

  const toggleProyecto = (path: string) => {
    setSeleccionados((cur) => (cur.includes(path) ? cur.filter((x) => x !== path) : [...cur, path]));
  };

  const cambiarCarpeta = async () => {
    try {
      const picked = await open({ directory: true, title: 'Carpeta que contiene tus proyectos', defaultPath: carpeta() || undefined });
      if (typeof picked === 'string' && picked) {
        await escanear(picked);
      }
    } catch (e) {
      if (alive) setError(`No se pudo elegir la carpeta: ${String(e)}`);
    }
  };

  const entrar = async () => {
    if (entrando() || (hayAgente() && escaneando())) return;
    setEntrando(true);
    setError(null);
    try {
      if (hayAgente() && candidatos().length > 0 && seleccionados().length > 0 && carpeta()) {
        await ipcApi.workspaceAdopt(carpeta(), seleccionados());
        await appActions.loadWorkspace();
      }
      marcarBienvenidaCompletada();
      p.onDone();
    } catch (e) {
      if (alive) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive) setEntrando(false);
    }
  };

  const ghWaiting = () => conexiones.github.login?.state === 'waiting';
  const ghInstalling = () => faseActiva(conexiones.github.installPhase);
  const ghAccount = () => conexiones.github.account;

  return (
    <div class="wel-wrap" data-bienvenida="true">
      <div class="drag-strip" data-tauri-drag-region />
      <div class="wel">
        <div class="wa">
          <div class="wem" classList={{ tejer: enCurso() }}>
            <Filigrana name="filigranas" size={260} rings={6 + conectadas() * 4} class="emb" teje={enCurso()} />
          </div>
          <span class="marca">filigranas</span>
          <p>
            {hayAgente() ? 'Listo para empezar.' : 'Conecta un agente.'}
            <span>{hayAgente() ? ' Lo demás puede esperar.' : ' Usa la suscripción que ya tienes.'}</span>
          </p>
        </div>

        <div class="wb">
          <h4>Agentes</h4>
          <For each={AGENTES_CONEXION}>{(ag) => {
            const st = () => conexiones.agentes[ag.id];
            const active = () => faseActiva(st().phase);
            const ok = () => st().connected === true;
            const label = () => (st().installed === false ? 'Instalar' : 'Conectar');
            return (
              <div class="wf" classList={{ ya2: ok() }} data-welcome-agent={ag.id}>
                <span class="wi"><Icon name={ag.icon} size={20} /></span>
                <span class="wn">
                  {ag.name}
                  <Show when={st().phase === 'installing'}>
                    <span class="bar"><i class="crece" /></span>
                  </Show>
                  <Show when={active() && st().phase !== 'installing'}>
                    <small>{textoFaseAgente(st().phase)}</small>
                  </Show>
                  <Show when={!active() && st().error}>
                    <small class="mal" role="alert">{st().error}</small>
                  </Show>
                </span>
                <Show when={ok()}>
                  <span class="wo" data-n="Listo" aria-label="Listo"><Icon name="check" size={17} /></span>
                </Show>
                <Show when={!ok() && active()}>
                  <span class="wt"><Filigrana name={ag.id} size={20} rings={8} teje /></span>
                  <button
                    type="button"
                    class="ib"
                    data-n="Cancelar"
                    aria-label={`Cancelar ${ag.name}`}
                    onClick={() => void cancelarAgente(ag.id)}
                  >
                    <Icon name="close" size={15} />
                  </button>
                </Show>
                <Show when={!ok() && !active()}>
                  <button
                    type="button"
                    class="btn quiet"
                    onClick={() => void conectarAgente(ag.id)}
                  >
                    {label()}
                  </button>
                </Show>
              </div>
            );
          }}</For>

          <h4>Repositorios</h4>
          <div class="wf" classList={{ ya2: !!ghAccount() }} data-welcome-agent="gh">
            <span class="wi"><Icon name="gh" size={20} /></span>
            <span class="wn">
              GitHub
              <Show when={ghInstalling()}>
                <span class="bar"><i class="crece" /></span>
              </Show>
              <Show when={ghAccount()}>{(acc) => <small>{acc().login}</small>}</Show>
              <Show when={!ghInstalling() && !ghWaiting() && conexiones.github.error}>
                <small class="mal" role="alert">{conexiones.github.error}</small>
              </Show>
            </span>
            <Show when={ghAccount()}>
              <span class="wo" data-n="Listo" aria-label="Listo"><Icon name="check" size={17} /></span>
            </Show>
            <Show when={!ghAccount() && ghInstalling()}>
              <span class="wt"><Filigrana name="gh" size={20} rings={8} teje /></span>
              <button type="button" class="ib" data-n="Cancelar" aria-label="Cancelar GitHub" onClick={() => void cancelarGithub()}>
                <Icon name="close" size={15} />
              </button>
            </Show>
            <Show when={!ghAccount() && !ghInstalling() && !ghWaiting()}>
              <button type="button" class="btn quiet" onClick={() => void conectarGithub()}>
                {conexiones.github.installed === false ? 'Instalar' : 'Conectar'}
              </button>
            </Show>
          </div>
          <Show when={ghWaiting()}>
            <CodigoGithub compact onCopied={() => a.toast({ tone: 'info', title: 'Copiado' })} />
          </Show>

          <Show when={hayAgente()}>
            <div class="sale" data-welcome-projects="true">
              <h4>
                Encontrados en{' '}
                <button type="button" class="mono lk" data-n="Cambiar de carpeta" disabled={entrando()} onClick={() => void cambiarCarpeta()}>
                  {acortarRuta(carpeta())}
                </button>
              </h4>
              <Show when={candidatos().length} fallback={<p class="in-nada">No hay repositorios en esa carpeta.</p>}>
                <div class="wp">
                  <For each={candidatos()}>{(c) => {
                    const on = () => seleccionados().includes(c.path);
                    return (
                      <button
                        type="button"
                        class="wq"
                        classList={{ on: on() }}
                        aria-pressed={on()}
                        data-candidate={c.path}
                        data-n={c.branch ?? ''}
                        onClick={() => toggleProyecto(c.path)}
                      >
                        <Filigrana name={c.name} size={26} rings={7} />
                        <span>{c.name}</span>
                        <Show when={on()}><Icon name="check" size={14} /></Show>
                      </button>
                    );
                  }}</For>
                </div>
              </Show>
            </div>
          </Show>

          <h4>Aspecto</h4>
          <div class="wt2" role="group" aria-label="Aspecto">
            <button
              type="button"
              class="tm claro"
              classList={{ on: a.theme() === 'claro' }}
              aria-pressed={a.theme() === 'claro'}
              aria-label="Claro"
              data-n="Claro"
              onClick={() => a.setTheme('claro')}
            >
              <i /><i /><i />
            </button>
            <button
              type="button"
              class="tm noche"
              classList={{ on: a.theme() === 'noche' }}
              aria-pressed={a.theme() === 'noche'}
              aria-label="Oscuro"
              data-n="Oscuro"
              onClick={() => a.setTheme('noche')}
            >
              <i /><i /><i />
            </button>
          </div>

          <Show when={error()}>
            <p class="wel-err" role="alert">{error()}</p>
          </Show>

          <div class="wz">
            <Show when={!hayAgente()}>
              <button type="button" class="lk2" disabled={entrando()} onClick={() => void entrar()}>
                Entrar sin agente
              </button>
            </Show>
            <button
              type="button"
              class="btn solid"
              disabled={!hayAgente() || entrando() || escaneando()}
              onClick={() => void entrar()}
            >
              {hayAgente() && seleccionados().length
                ? `Empezar con ${seleccionados().length} proyecto${seleccionados().length > 1 ? 's' : ''}`
                : 'Empezar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
