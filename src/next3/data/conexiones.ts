// Estado común de agentes y GitHub para la barra «Proyecto», la bienvenida y Ajustes (#405).
// No guarda credenciales: consulta y delega siempre al núcleo (tools_status, agent_connect, github_login).
import { createStore } from 'solid-js/store';
import {
  agentConnect,
  githubLogin,
  tools,
  type AgentConnectPhase,
  type AgentConnectStep,
  type GithubAccount,
  type GithubLoginStatus,
  type Tool,
} from '../../ipc';
import { appActions } from '../../app/store';

export const AGENTES_CONEXION = [
  { id: 'claude', name: 'Claude Code', icon: 'cl' },
  { id: 'codex', name: 'Codex', icon: 'codex' },
  { id: 'opencode', name: 'OpenCode', icon: 'oc' },
  { id: 'agy', name: 'Antigravity', icon: 'agy' },
] as const;

export type AgenteConexionId = (typeof AGENTES_CONEXION)[number]['id'];

export type EstadoAgente = {
  installed: boolean | null;
  connected: boolean | null;
  phase: AgentConnectPhase | null;
  error: string | null;
};

export type EstadoGithub = {
  installed: boolean | null;
  checking: boolean;
  account: GithubAccount | null;
  installPhase: AgentConnectPhase | null;
  login: GithubLoginStatus | null;
  error: string | null;
};

export type ConexionesState = {
  loaded: boolean;
  agentes: Record<AgenteConexionId, EstadoAgente>;
  github: EstadoGithub;
};

const emptyAgent = (): EstadoAgente => ({ installed: null, connected: null, phase: null, error: null });

const initialState = (): ConexionesState => ({
  loaded: false,
  agentes: {
    claude: emptyAgent(),
    codex: emptyAgent(),
    opencode: emptyAgent(),
    agy: emptyAgent(),
  },
  github: {
    installed: null,
    checking: false,
    account: null,
    installPhase: null,
    login: null,
    error: null,
  },
});

const [conexiones, setConexiones] = createStore<ConexionesState>(initialState());
export { conexiones };

const ACTIVE_PHASES: ReadonlySet<AgentConnectPhase> = new Set(['checking', 'installing', 'browser', 'terminal']);
export const faseActiva = (phase: AgentConnectPhase | null | undefined): boolean => !!phase && ACTIVE_PHASES.has(phase);

export const esAgenteConectable = (id: string): id is AgenteConexionId =>
  id === 'claude' || id === 'codex' || id === 'opencode' || id === 'agy';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

let agentPollTimer: ReturnType<typeof setTimeout> | undefined;
let githubPollTimer: ReturnType<typeof setTimeout> | undefined;
let ghEpoch = 0;
let agentEpoch = 0;
let awaitingGhInstallForLogin = false;

function stopAgentPoll() {
  if (agentPollTimer !== undefined) {
    clearTimeout(agentPollTimer);
    agentPollTimer = undefined;
  }
}

function stopGithubPoll() {
  if (githubPollTimer !== undefined) {
    clearTimeout(githubPollTimer);
    githubPollTimer = undefined;
  }
}

function applyTools(list: Tool[]) {
  for (const t of list) {
    if (esAgenteConectable(t.id)) {
      setConexiones('agentes', t.id, {
        installed: t.installed,
        connected: t.installed ? t.loggedIn : false,
      });
    } else if (t.id === 'gh') {
      setConexiones('github', 'installed', t.installed);
    }
  }
  setConexiones('loaded', true);
}

function applyAgentSteps(steps: AgentConnectStep[], epoch: number) {
  if (epoch !== agentEpoch) return;
  let anyActive = false;
  let anyDone = false;
  let ghInstallDone = false;

  for (const step of steps) {
    if (esAgenteConectable(step.id)) {
      const prev = conexiones.agentes[step.id].phase;
      if (faseActiva(step.phase)) {
        anyActive = true;
        setConexiones('agentes', step.id, { phase: step.phase, error: null });
      } else if (step.phase === 'done') {
        if (faseActiva(prev)) anyDone = true;
        setConexiones('agentes', step.id, { installed: true, connected: true, phase: null, error: null });
      } else if (step.phase === 'cancelled') {
        if (faseActiva(prev)) appActions.pushToast('Conexión cancelada', 'info');
        setConexiones('agentes', step.id, { phase: null, error: null });
      } else if (step.phase === 'error') {
        setConexiones('agentes', step.id, { phase: null, error: step.message ?? 'No se ha podido conectar' });
      }
    } else if (step.id === 'gh') {
      if (faseActiva(step.phase)) {
        anyActive = true;
        setConexiones('github', { installPhase: step.phase, error: null });
      } else if (step.phase === 'done') {
        const wasInstalling = faseActiva(conexiones.github.installPhase) || awaitingGhInstallForLogin;
        setConexiones('github', { installed: true, installPhase: null, error: null });
        if (wasInstalling && awaitingGhInstallForLogin) {
          awaitingGhInstallForLogin = false;
          ghInstallDone = true;
        }
      } else if (step.phase === 'cancelled') {
        awaitingGhInstallForLogin = false;
        setConexiones('github', { installPhase: null, error: null });
      } else if (step.phase === 'error') {
        awaitingGhInstallForLogin = false;
        setConexiones('github', { installPhase: null, error: step.message ?? 'No se ha podido instalar GitHub CLI' });
      }
    }
  }

  if (anyDone) {
    void tools.status().then(applyTools, () => {});
    void appActions.loadProvidersAndJev().catch(() => {});
  }
  if (ghInstallDone) {
    void iniciarLoginGithub();
  }
  if (anyActive) {
    scheduleAgentPoll(epoch);
  } else {
    stopAgentPoll();
  }
}

function scheduleAgentPoll(epoch: number) {
  stopAgentPoll();
  agentPollTimer = setTimeout(() => {
    agentPollTimer = undefined;
    if (epoch !== agentEpoch) return;
    void agentConnect.status().then(
      (steps) => applyAgentSteps(steps, epoch),
      () => {
        if (epoch === agentEpoch) scheduleAgentPoll(epoch);
      },
    );
  }, 600);
}

/** Consulta el estado real de herramientas, cuenta de GitHub y trabajos en curso. */
export async function refrescarConexiones(): Promise<void> {
  const epoch = agentEpoch;
  setConexiones('github', 'checking', true);
  const [toolsRes, accRes, loginRes, stepsRes] = await Promise.allSettled([
    tools.status(),
    githubLogin.account(),
    githubLogin.status(),
    agentConnect.status(),
  ]);
  if (toolsRes.status === 'fulfilled' && Array.isArray(toolsRes.value)) {
    applyTools(toolsRes.value);
  }
  if (accRes.status === 'fulfilled') {
    setConexiones('github', { account: accRes.value ?? null, checking: false });
  } else {
    setConexiones('github', { checking: false });
  }
  if (loginRes.status === 'fulfilled' && loginRes.value?.state === 'waiting') {
    seguirLoginGithub(loginRes.value, ghEpoch);
  }
  if (stepsRes.status === 'fulfilled' && Array.isArray(stepsRes.value)) {
    applyAgentSteps(stepsRes.value, epoch);
  }
}

/** Instala (si falta) e inicia sesión en un agente. */
export async function conectarAgente(id: AgenteConexionId): Promise<void> {
  const epoch = agentEpoch;
  setConexiones('agentes', id, { phase: 'checking', error: null });
  try {
    const step = await agentConnect.start(id);
    if (epoch !== agentEpoch) return;
    applyAgentSteps([step], epoch);
    if (faseActiva(step.phase)) scheduleAgentPoll(epoch);
  } catch (e) {
    if (epoch !== agentEpoch) return;
    setConexiones('agentes', id, { phase: null, error: msg(e) });
  }
}

/** Cancela la instalación o el inicio de sesión en curso de un agente. */
export async function cancelarAgente(id: AgenteConexionId): Promise<void> {
  try {
    await agentConnect.cancel(id);
    scheduleAgentPoll(agentEpoch);
  } catch (e) {
    setConexiones('agentes', id, 'error', msg(e));
  }
}

function seguirLoginGithub(status: GithubLoginStatus | null, epoch: number) {
  if (epoch !== ghEpoch) return;
  stopGithubPoll();
  if (!status || status.state === 'cancelled') {
    setConexiones('github', { login: null });
    return;
  }
  if (status.state === 'error') {
    setConexiones('github', { login: null, error: status.message });
    return;
  }
  if (status.state === 'complete') {
    setConexiones('github', { login: null, error: null, checking: true });
    void githubLogin.account().then(
      (acc) => {
        if (epoch !== ghEpoch) return;
        setConexiones('github', { account: acc ?? null, checking: false, installed: true });
        if (acc) appActions.pushToast(`GitHub conectado como @${acc.login}`, 'ok');
      },
      (e) => {
        if (epoch !== ghEpoch) return;
        setConexiones('github', { checking: false, error: msg(e) });
      },
    );
    return;
  }
  setConexiones('github', { login: status, error: null });
  githubPollTimer = setTimeout(() => {
    githubPollTimer = undefined;
    if (epoch !== ghEpoch) return;
    void githubLogin.status().then(
      (next) => {
        if (epoch !== ghEpoch) return;
        if (conexiones.github.login?.state === 'waiting') seguirLoginGithub(next, epoch);
      },
      (e) => {
        if (epoch !== ghEpoch) return;
        setConexiones('github', { login: null, error: msg(e) });
      },
    );
  }, 900);
}

async function iniciarLoginGithub(): Promise<void> {
  const epoch = ++ghEpoch;
  stopGithubPoll();
  setConexiones('github', { error: null, login: { state: 'waiting', code: null } });
  try {
    const status = await githubLogin.start();
    if (epoch !== ghEpoch) return;
    seguirLoginGithub(status, epoch);
  } catch (e) {
    if (epoch !== ghEpoch) return;
    setConexiones('github', { login: null, error: msg(e) });
  }
}

/** Conecta GitHub con código de dispositivo. Si falta `gh`, lo instala primero. */
export async function conectarGithub(): Promise<void> {
  setConexiones('github', 'error', null);
  let installed = conexiones.github.installed;
  if (installed === null) {
    try {
      const list = await tools.status();
      if (Array.isArray(list)) {
        applyTools(list);
        installed = conexiones.github.installed;
      }
    } catch {
      // Si no se puede comprobar tools_status, intentamos el login directo.
    }
  }
  if (installed === false) {
    const epoch = agentEpoch;
    awaitingGhInstallForLogin = true;
    setConexiones('github', { installPhase: 'installing', error: null });
    try {
      const step = await agentConnect.start('gh');
      if (epoch !== agentEpoch) return;
      applyAgentSteps([step], epoch);
      if (faseActiva(step.phase)) scheduleAgentPoll(epoch);
    } catch (e) {
      awaitingGhInstallForLogin = false;
      if (epoch !== agentEpoch) return;
      setConexiones('github', { installPhase: null, error: msg(e) });
    }
    return;
  }
  await iniciarLoginGithub();
}

/** Cambia de cuenta de GitHub cerrando la actual si existe y abriendo un código nuevo. */
export async function otraCuentaGithub(): Promise<void> {
  const current = conexiones.github.account;
  if (current) {
    try {
      await githubLogin.logout(current.login);
    } catch {
      // Continuamos al inicio de sesión aunque no se haya podido cerrar.
    }
    setConexiones('github', 'account', null);
  }
  await conectarGithub();
}

/** Copia el código actual (si existe) y abre la página de autorización de GitHub. */
export async function copiarYAbrirGithub(): Promise<boolean> {
  const login = conexiones.github.login;
  const code = login?.state === 'waiting' ? login.code : null;
  if (code && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(code).catch(() => {});
  }
  try {
    await githubLogin.open();
    return true;
  } catch (e) {
    setConexiones('github', 'error', msg(e));
    return false;
  }
}

/** Copia el código de GitHub al portapapeles sin abrir el navegador. */
export async function copiarCodigoGithub(): Promise<boolean> {
  const login = conexiones.github.login;
  const code = login?.state === 'waiting' ? login.code : null;
  if (!code || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(code);
    return true;
  } catch {
    return false;
  }
}

/** Cancela la instalación de `gh` o la espera de autorización de GitHub. */
export async function cancelarGithub(): Promise<void> {
  ghEpoch++;
  stopGithubPoll();
  const installing = faseActiva(conexiones.github.installPhase) || awaitingGhInstallForLogin;
  awaitingGhInstallForLogin = false;
  setConexiones('github', { installPhase: null, login: null, error: null });
  if (installing) {
    await agentConnect.cancel('gh').catch(() => {});
  } else {
    await githubLogin.cancel().catch(() => {});
  }
}

/** Texto corto del paso actual de conexión de un agente. */
export function textoFaseAgente(phase: AgentConnectPhase | null): string {
  switch (phase) {
    case 'checking': return 'Comprobando…';
    case 'installing': return 'Instalando…';
    case 'browser': return 'Termina en el navegador';
    case 'terminal': return 'Termina en la terminal';
    default: return '';
  }
}

/** Reinicia el estado compartido (uso en pruebas). */
export function resetConexiones(): void {
  agentEpoch++;
  ghEpoch++;
  awaitingGhInstallForLogin = false;
  stopAgentPoll();
  stopGithubPoll();
  setConexiones(initialState());
}
