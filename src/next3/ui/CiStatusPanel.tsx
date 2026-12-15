// Panel autónomo de estado de CI por pull request y SHA (LAR-09, CA-04, CA-08).
// Consulta el contrato `githubPr` ya existente, muestra los logs remotos sólo como texto
// redactado y lanza reejecuciones confirmadas. Queda listo para montarse en Tools.tsx;
// no modifica vistas existentes ni src/ipc.ts.

import { For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { githubPr, openExternal, type CheckLog, type CheckRunItem, type PullDetail, type RepoPulls } from '../../ipc';
import { ETIQUETA_PR, estadoPr } from '../data/entrega';
import {
  ETIQUETA_FILTRO,
  FILTROS_CHECK,
  causaNoConfigurado,
  clasificarCheck,
  contarChecks,
  desfaseChecks,
  elegirPr,
  estadoCi,
  filtrarChecks,
  formatoErrorCi,
  guardarReejecucion,
  horaConsulta,
  idsCheck,
  redactarLog,
  shaCorto,
  tonoDeFiltro,
  urlSegura,
  etiquetaCheck,
  etiquetaEstadoChecks,
  type CiEstado,
  type FiltroCheck,
} from '../data/ciEstado';
import './CiStatusPanel.css';

export type CiStatusApi = {
  listRepo(project: string): Promise<RepoPulls>;
  detail(project: string, number: number): Promise<PullDetail>;
  checkLog(project: string, jobId: number | null, runId: number | null): Promise<CheckLog>;
  rerunChecks(project: string, runId: number, failedOnly: boolean): Promise<string>;
  /** Abre un enlace web en el navegador; el panel sólo le pasa URLs saneadas. */
  openExternal?(url: string): Promise<void>;
};

export type CiStatusToast = { tone: 'ok' | 'warn' | 'bad'; title: string; detail?: string };

export type CiStatusPanelProps = {
  project: string;
  projectName?: string;
  api?: CiStatusApi;
  initialPrNumber?: number | null;
  onStatusToast?: (t: CiStatusToast) => void;
};

const apiPorDefecto: CiStatusApi = {
  listRepo: project => githubPr.listRepo(project),
  detail: (project, number) => githubPr.detail(project, number),
  checkLog: (project, jobId, runId) => githubPr.checkLog(project, jobId, runId),
  rerunChecks: (project, runId, failedOnly) => githubPr.rerunChecks(project, runId, failedOnly),
  openExternal: url => openExternal(url),
};

type LogVista = {
  check: string;
  content: string;
  untrusted: boolean;
  truncated: boolean;
  redacciones: number;
  inicioOmitido: boolean;
};
type PlanReejecucion = { failedOnly: boolean; runIds: number[]; sinRunId: number };

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function CiStatusPanel(p: CiStatusPanelProps) {
  const api = p.api ?? apiPorDefecto;
  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  // Secuencias monotónicas independientes (CA-04): una respuesta tardía de un proyecto o PR
  // anterior se descarta y nunca pisa lo que se está mirando.
  let listaSeq = 0;
  let detalleSeq = 0;
  let logSeq = 0;
  let rerunSeq = 0;

  const [repo, setRepo] = createSignal<RepoPulls | null>(null);
  const [listaCargando, setListaCargando] = createSignal(false);
  const [listaError, setListaError] = createSignal<string | null>(null);
  const [prNumero, setPrNumero] = createSignal<number | null>(null);
  const [detalle, setDetalle] = createSignal<PullDetail | null>(null);
  const [detalleCargando, setDetalleCargando] = createSignal(false);
  const [detalleError, setDetalleError] = createSignal<string | null>(null);
  const [filtro, setFiltro] = createSignal<FiltroCheck>('all');
  const [log, setLog] = createSignal<LogVista | null>(null);
  const [logCheck, setLogCheck] = createSignal<string | null>(null);
  const [logCargando, setLogCargando] = createSignal(false);
  const [logError, setLogError] = createSignal<string | null>(null);
  const [rerunPlan, setRerunPlan] = createSignal<PlanReejecucion | null>(null);
  const [rerunBusy, setRerunBusy] = createSignal(false);
  const [rerunError, setRerunError] = createSignal<string | null>(null);
  const [rerunMensaje, setRerunMensaje] = createSignal<string | null>(null);

  const estado = createMemo<CiEstado>(() =>
    estadoCi({ project: p.project, cargando: listaCargando() && repo() === null, error: listaError(), repo: repo() }),
  );
  const noConfigurado = createMemo(() => causaNoConfigurado(p.project, repo()));
  const pulls = createMemo(() => repo()?.pulls ?? []);
  const resumenSel = createMemo(() => pulls().find(x => x.number === prNumero()) ?? null);
  const conteo = createMemo(() => contarChecks(detalle()?.checks));
  const checksVisibles = createMemo(() => filtrarChecks(detalle()?.checks ?? [], filtro()));
  const desfase = createMemo(() => {
    const d = detalle();
    return d ? desfaseChecks(d, resumenSel()?.headOid ?? null) : null;
  });
  const estadoPrSel = createMemo(() => (detalle() ? estadoPr(detalle()!) : null));
  const fueraDelListado = createMemo(() => prNumero() !== null && !resumenSel());
  // Los datos conservados durante un refresco fallido son evidencia de la lectura anterior.
  const lecturaVigente = createMemo(() => !!detalle() && !detalleCargando() && !detalleError()
    && !listaCargando() && !listaError() && (!resumenSel()?.headOid || resumenSel()!.headOid === detalle()!.headOid));
  const estadoMostrado = () => lecturaVigente() ? conteo().state : 'unknown';

  function limpiarDetalle() {
    detalleSeq++;
    logSeq++;
    rerunSeq++;
    setDetalle(null);
    setDetalleError(null);
    setDetalleCargando(false);
    setLog(null);
    setLogCheck(null);
    setLogCargando(false);
    setLogError(null);
    setRerunPlan(null);
    setRerunBusy(false);
    setRerunError(null);
    setRerunMensaje(null);
  }

  function limpiarTodo() {
    listaSeq++;
    limpiarDetalle();
    setRepo(null);
    setListaError(null);
    setListaCargando(false);
    setPrNumero(null);
    setFiltro('all');
  }

  async function cargarRepo() {
    const proyecto = p.project;
    const seq = ++listaSeq;
    setListaError(null);
    if (!proyecto) {
      setRepo(null);
      setListaCargando(false);
      return;
    }
    setListaCargando(true);
    try {
      const leido = await api.listRepo(proyecto);
      if (!alive || seq !== listaSeq || p.project !== proyecto) return;
      setRepo(leido);
      setListaCargando(false);
      const actual = prNumero();
      const siguiente = elegirPr(leido.pulls, { actual, inicial: p.initialPrNumber ?? null });
      if (siguiente === null) setPrNumero(null);
      else if (siguiente !== actual) seleccionarPr(siguiente);
      const resultado = estadoCi({ project: proyecto, cargando: false, error: null, repo: leido });
      if (resultado === 'unconfigured') {
        const causa = causaNoConfigurado(proyecto, leido);
        p.onStatusToast?.({ tone: 'warn', title: causa.titulo, detail: causa.detalle ?? undefined });
      } else if (resultado === 'error') {
        p.onStatusToast?.({ tone: 'bad', title: 'No se pudo leer el estado de CI', detail: leido.error ?? undefined });
      }
    } catch (err) {
      if (!alive || seq !== listaSeq || p.project !== proyecto) return;
      const mensaje = formatoErrorCi(err, 'No se pudo leer el estado de CI');
      setListaError(mensaje);
      setListaCargando(false);
      p.onStatusToast?.({ tone: 'bad', title: 'No se pudo leer el estado de CI', detail: mensaje });
    }
  }

  async function cargarDetalle(numero: number, conservar: boolean) {
    const proyecto = p.project;
    const seq = ++detalleSeq;
    setDetalleError(null);
    if (!conservar) setDetalle(null);
    setDetalleCargando(true);
    try {
      const leido = await api.detail(proyecto, numero);
      if (!alive || seq !== detalleSeq || p.project !== proyecto || prNumero() !== numero) return;
      if (detalle()?.headOid !== leido.headOid) {
        logSeq++;
        rerunSeq++;
        setLog(null);
        setLogCheck(null);
        setLogCargando(false);
        setLogError(null);
        setRerunPlan(null);
        setRerunBusy(false);
      }
      setDetalle(leido);
      setDetalleCargando(false);
    } catch (err) {
      if (!alive || seq !== detalleSeq || p.project !== proyecto || prNumero() !== numero) return;
      setDetalleError(formatoErrorCi(err, 'No se pudo cargar el detalle de la pull request'));
      setDetalleCargando(false);
    }
  }

  /** Cambiar de PR deja atrás el detalle, el log y cualquier reejecución de la anterior. */
  function seleccionarPr(numero: number) {
    setPrNumero(numero);
    limpiarDetalle();
    void cargarDetalle(numero, false);
  }

  async function cargarLog(c: CheckRunItem) {
    const proyecto = p.project;
    const numero = prNumero();
    const { runId, jobId } = idsCheck(c);
    const seq = ++logSeq;
    setLogError(null);
    setLog(null);
    setLogCheck(c.name);
    setLogCargando(false);
    if (jobId === null && runId === null) {
      setLogError('Este check no tiene identificador de trabajo ni de ejecución: no hay log disponible.');
      return;
    }
    setLogCargando(true);
    try {
      const remoto = await api.checkLog(proyecto, jobId, runId);
      if (!alive || seq !== logSeq || p.project !== proyecto || prNumero() !== numero) return;
      // Sólo la copia redactada entra en el estado: el texto crudo no se conserva.
      const limpio = redactarLog(remoto);
      setLog({
        check: c.name,
        content: limpio.content,
        untrusted: limpio.untrusted,
        truncated: limpio.truncated,
        redacciones: limpio.redacciones,
        inicioOmitido: limpio.inicioOmitido,
      });
      setLogCargando(false);
      if (limpio.truncated) {
        p.onStatusToast?.({
          tone: 'warn',
          title: 'Log truncado',
          detail: `GitHub devolvió sólo el final del log de «${c.name}».`,
        });
      } else if (limpio.redacciones > 0) {
        p.onStatusToast?.({
          tone: 'warn',
          title: 'Secretos redactados en el log',
          detail: `${plural(limpio.redacciones, 'posible secreto', 'posibles secretos')} ocultado${
            limpio.redacciones === 1 ? '' : 's'
          } en «${c.name}».`,
        });
      }
    } catch (err) {
      if (!alive || seq !== logSeq || p.project !== proyecto || prNumero() !== numero) return;
      setLogError(formatoErrorCi(err, 'No se pudo cargar el log del check'));
      setLogCargando(false);
    }
  }

  /** Primer paso: calcula el plan y lo muestra. Todavía no se llama a `rerunChecks`. */
  function pedirReejecucion(failedOnly: boolean) {
    if (!lecturaVigente()) {
      setRerunError('Actualiza el listado y el detalle antes de reejecutar: el SHA actual no está confirmado.');
      return;
    }
    const guardia = guardarReejecucion({ busy: rerunBusy(), checks: detalle()?.checks, failedOnly });
    if (!guardia.ok) {
      setRerunError(guardia.motivo);
      return;
    }
    setRerunError(null);
    setRerunMensaje(null);
    setRerunPlan({ failedOnly, runIds: guardia.runIds, sinRunId: guardia.sinRunId });
  }

  async function confirmarReejecucion() {
    const plan = rerunPlan();
    const proyecto = p.project;
    const numero = prNumero();
    if (!plan || rerunBusy() || numero === null || !lecturaVigente()) return;
    const seq = ++rerunSeq;
    // La interfaz sólo recoge el resultado si el plan sigue siendo el que se está mirando.
    const vigente = () => alive && seq === rerunSeq && p.project === proyecto && prNumero() === numero;
    setRerunBusy(true);
    setRerunError(null);
    setRerunMensaje(null);
    // El éxito nunca se supone: se cuenta con la confirmación de GitHub, ejecución a ejecución.
    const confirmados: string[] = [];
    try {
      for (const runId of plan.runIds) {
        if (!vigente()) return;
        try {
          confirmados.push(await api.rerunChecks(proyecto, runId, plan.failedOnly));
          if (!vigente()) return;
        } catch (err) {
          if (vigente()) {
            const parcial =
              confirmados.length > 0
                ? ` GitHub confirmó ${confirmados.length} de ${plan.runIds.length} ejecuciones.`
                : '';
            setRerunError(formatoErrorCi(err, 'No se pudo solicitar la reejecución') + parcial);
          }
          return;
        }
      }
      if (vigente()) {
        const total = plan.runIds.length;
        const sinRunId =
          plan.sinRunId > 0
            ? ` ${plan.sinRunId} ${
                plan.sinRunId === 1 ? 'check sin runId no se pudo' : 'checks sin runId no se pudieron'
              } reejecutar.`
            : '';
        const base = `Reejecución ${plan.failedOnly ? 'de checks fallidos' : 'completa'} solicitada en `;
        const confirmaciones = confirmados.map(c => c.trim()).filter(Boolean);
        const confirmadoPorGithub =
          confirmaciones.length === total
            ? confirmaciones.length === 1
              ? `GitHub confirma: «${confirmaciones[0]}».`
              : `GitHub confirmó las ${total}: ${confirmaciones.map(c => `«${c}»`).join('; ')}.`
            : `GitHub confirmó ${confirmaciones.length} de ${total} ejecuciones.`;
        const mensaje =
          (total === 1 ? `${base}la ejecución ${plan.runIds[0]}.` : `${base}${total} ejecuciones (${plan.runIds.join(', ')}).`) +
          ` ${confirmadoPorGithub}${sinRunId}`;
        setRerunPlan(null);
        setRerunMensaje(mensaje);
        p.onStatusToast?.({ tone: 'ok', title: 'Reejecución solicitada', detail: `Ejecuciones: ${plan.runIds.join(', ')}` });
        await cargarDetalle(numero, true);
      }
    } finally {
      if (vigente()) setRerunBusy(false);
    }
  }

  function cancelarReejecucion() {
    if (rerunBusy()) return;
    setRerunPlan(null);
  }

  async function abrirEnGithub(url: string) {
    try {
      await api.openExternal?.(url);
    } catch (err) {
      p.onStatusToast?.({ tone: 'bad', title: 'No se pudo abrir el enlace', detail: formatoErrorCi(err, 'Error desconocido') });
    }
  }

  createEffect(
    on(
      () => [p.project, p.initialPrNumber ?? null] as const,
      () => {
        limpiarTodo();
        void cargarRepo();
      },
    ),
  );

  const totalChecks = () => {
    const c = conteo();
    return c.passed + c.failed + c.pending;
  };

  return (
    <section
      class="ci-panel"
      data-testid="ci-status-panel"
      data-ci-state={estado()}
      data-ci-project={p.project}
      aria-label="Estado de CI por pull request"
    >
      <header class="ci-head">
        <h2>Estado de CI</h2>
        <span class="ci-project mono" data-testid="ci-project">
          {p.projectName || p.project || 'Sin proyecto activo'}
        </span>
        <button
          type="button"
          class="ci-btn"
          data-testid="ci-refresh-btn"
          disabled={listaCargando() || !p.project}
          onClick={() => void cargarRepo()}
        >
          {listaCargando() ? 'Leyendo…' : 'Actualizar'}
        </button>
      </header>

      <Show when={estado() === 'loading'}>
        <p class="ci-muted" role="status" data-testid="ci-loading">
          Leyendo las pull requests de GitHub…
        </p>
      </Show>

      <Show when={estado() === 'unconfigured'}>
        <div class="ci-note warn" role="status" data-testid="ci-unconfigured">
          <div>
            <strong>{noConfigurado().titulo}</strong>
            <Show when={noConfigurado().detalle}>
              <span>{noConfigurado().detalle}</span>
            </Show>
          </div>
          <Show when={p.project}>
            <button type="button" class="ci-btn" data-testid="ci-retry-btn" onClick={() => void cargarRepo()}>
              Reintentar
            </button>
          </Show>
        </div>
      </Show>

      <Show when={estado() === 'error'}>
        <div class="ci-note bad" role="alert" data-testid="ci-error">
          <div>
            <strong>No se pudo leer el estado de CI</strong>
            <span>{listaError() || repo()?.error || 'GitHub no respondió.'}</span>
          </div>
          <button type="button" class="ci-btn" data-testid="ci-retry-btn" onClick={() => void cargarRepo()}>
            Reintentar
          </button>
        </div>
      </Show>

      <Show when={estado() === 'empty'}>
        <div class="ci-empty" data-testid="ci-empty">
          <p>Sin pull requests</p>
          <span>
            {repo()?.repository ?? 'Este repositorio'} aún no tiene pull requests. Cuando abras una, aquí
            aparecerán sus checks.
          </span>
        </div>
      </Show>

      <Show when={estado() === 'ready'}>
        <div class="ci-body" classList={{ 'with-log': logCheck() !== null }}>
          <div class="ci-section" data-testid="ci-detail-section">
            <div class="ci-row">
              <label class="ci-field">
                <span>Pull request</span>
                <select
                  data-testid="ci-pr-select"
                  aria-label="Pull request"
                  value={prNumero() ?? ''}
                  onChange={e => seleccionarPr(Number(e.currentTarget.value))}
                >
                  <For each={pulls()}>
                    {x => (
                      <option value={x.number}>
                        {`#${x.number} · ${x.title || 'Sin título'} · ${ETIQUETA_PR[estadoPr(x)]}`}
                      </option>
                    )}
                  </For>
                  <Show when={fueraDelListado()}>
                    <option value={prNumero()!}>
                      {`#${prNumero()} · ${detalle()?.title || 'Cargando…'} · fuera del listado reciente`}
                    </option>
                  </Show>
                </select>
              </label>
              <span class="ci-muted mono" data-testid="ci-repo">
                {repo()?.repository}
                <Show when={horaConsulta(repo()?.fetchedAt)}>{h => ` · consultado ${h()}`}</Show>
              </span>
            </div>

            <Show when={detalleCargando() && !detalle()}>
              <p class="ci-muted" role="status" data-testid="ci-detail-loading">
                {`Cargando el detalle de #${prNumero()}…`}
              </p>
            </Show>

            <Show when={detalleError()}>
              {err => (
                <div class="ci-note bad" role="alert" data-testid="ci-detail-error">
                  <div>
                    <strong>No se pudo cargar el detalle de la pull request</strong>
                    <span>{err()}</span>
                  </div>
                  <button
                    type="button"
                    class="ci-btn"
                    data-testid="ci-detail-retry-btn"
                    onClick={() => prNumero() !== null && void cargarDetalle(prNumero()!, true)}
                  >
                    Reintentar
                  </button>
                </div>
              )}
            </Show>

            <Show when={detalle()} keyed>
              {d => (
                <>
                  <div class="ci-pr-head">
                    <div class="ci-row">
                      <strong class="ci-pr-title" data-testid="ci-pr-title">
                        {d.title || `Pull request #${d.number}`}
                      </strong>
                      <span class="ci-badge" data-testid="ci-pr-state">
                        {ETIQUETA_PR[estadoPrSel() ?? 'open']}
                      </span>
                      <Show when={fueraDelListado()}>
                        <span class="ci-badge warn" data-testid="ci-pr-unlisted">
                          no está en el listado reciente
                        </span>
                      </Show>
                    </div>
                    <div class="ci-facts">
                      <span class="ci-fact">
                        SHA{' '}
                        <code class="mono" data-testid="ci-sha" title={d.headOid}>
                          {shaCorto(d.headOid) || '—'}
                        </code>
                      </span>
                      <span class="ci-fact">
                        <code class="mono">{d.branch}</code> → <code class="mono">{d.base}</code>
                      </span>
                      <Show when={d.author}>
                        <span class="ci-fact">{d.author}</span>
                      </Show>
                    </div>
                  </div>

                  <Show when={desfase()?.desfasado}>
                    <div class="ci-note warn" role="status" data-testid="ci-desfase">
                      <div>
                        <strong>Posible desfase con el checkout local</strong>
                        <ul>
                          <For each={desfase()!.motivos}>{m => <li>{m}</li>}</For>
                        </ul>
                        <span>Los checks son siempre del SHA de la PR, no de tus commits locales.</span>
                      </div>
                    </div>
                  </Show>

                  <Show when={estadoPrSel() === 'merged' || estadoPrSel() === 'closed'}>
                    <p class="ci-muted" data-testid="ci-pr-closed-note">
                      {`Esta pull request está ${
                        estadoPrSel() === 'merged' ? 'fusionada' : 'cerrada'
                      }: los checks corresponden a su último SHA.`}
                    </p>
                  </Show>

                  <div class="ci-row ci-counts-row">
                    <Show when={!lecturaVigente()}><p class="ci-muted" role="status" data-testid="ci-previous-reading">Última lectura conservada del SHA indicado; estado actual sin confirmar.</p></Show>
                    <div class="ci-counts" data-testid="ci-counts">
                      <span class={`ci-state ${etiquetaEstadoChecks(estadoMostrado()).tono}`} data-testid="ci-checks-state">
                        <span class="ci-glyph" aria-hidden="true">
                          {etiquetaEstadoChecks(estadoMostrado()).glifo}
                        </span>
                        {etiquetaEstadoChecks(estadoMostrado()).etiqueta}
                      </span>
                      <span class="ci-count">
                        <b>{conteo().passed}</b> correctos
                      </span>
                      <span class="ci-count">
                        <b>{conteo().failed}</b> fallidos
                      </span>
                      <span class="ci-count">
                        <b>{conteo().pending}</b> pendientes
                      </span>
                    </div>
                    <div class="ci-row ci-actions">
                      <button
                        type="button"
                        class="ci-btn"
                        data-testid="ci-rerun-failed-btn"
                        disabled={rerunBusy()}
                        onClick={() => pedirReejecucion(true)}
                      >
                        Reejecutar fallidos
                      </button>
                      <button
                        type="button"
                        class="ci-btn"
                        data-testid="ci-rerun-all-btn"
                        disabled={rerunBusy()}
                        onClick={() => pedirReejecucion(false)}
                      >
                        Reejecutar todos
                      </button>
                      <button
                        type="button"
                        class="ci-btn"
                        data-testid="ci-detail-refresh-btn"
                        disabled={detalleCargando() || rerunBusy()}
                        onClick={() => void cargarDetalle(d.number, true)}
                      >
                        {detalleCargando() ? 'Actualizando…' : 'Actualizar detalle'}
                      </button>
                    </div>
                  </div>

                  <Show when={rerunPlan()} keyed>
                    {plan => (
                      <div class="ci-confirm" data-testid="ci-rerun-confirm">
                        <p>
                          <strong>Confirma la reejecución:</strong> se volverán a ejecutar{' '}
                          {plan.failedOnly ? 'los checks fallidos de' : 'todos los checks de'} {plan.runIds.length}{' '}
                          {plan.runIds.length === 1 ? 'ejecución' : 'ejecuciones'} de workflow (
                          {plan.runIds.join(', ')}). GitHub consumirá minutos de CI.
                          <Show when={plan.sinRunId > 0}>
                            {` ${plan.sinRunId} ${plan.sinRunId === 1 ? 'check no tiene' : 'checks no tienen'} runId y no ${
                              plan.sinRunId === 1 ? 'se puede' : 'se pueden'
                            } reejecutar.`}
                          </Show>
                        </p>
                        <div class="ci-row">
                          <button
                            type="button"
                            class="ci-btn primary"
                            data-testid="ci-rerun-confirm-btn"
                            disabled={rerunBusy()}
                            onClick={() => void confirmarReejecucion()}
                          >
                            {rerunBusy() ? 'Solicitando…' : 'Confirmar reejecución'}
                          </button>
                          <button
                            type="button"
                            class="ci-btn"
                            data-testid="ci-rerun-cancel-btn"
                            disabled={rerunBusy()}
                            onClick={cancelarReejecucion}
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>

                  <Show when={rerunError()}>
                    {err => (
                      <div class="ci-note bad" role="alert" data-testid="ci-rerun-error">
                        <div>
                          <strong>No se completó la solicitud de reejecución</strong>
                          <span>{err()}</span>
                        </div>
                      </div>
                    )}
                  </Show>

                  <Show when={rerunMensaje()}>
                    {msg => (
                      <div class="ci-note ok" role="status" data-testid="ci-rerun-message">
                        <div>
                          <strong>Reejecución solicitada</strong>
                          <span>{msg()}</span>
                        </div>
                      </div>
                    )}
                  </Show>

                  <div class="ci-filters" role="group" aria-label="Filtrar checks">
                    <For each={FILTROS_CHECK}>
                      {f => (
                        <button
                          type="button"
                          class="ci-filter"
                          classList={{ on: filtro() === f }}
                          data-testid={`ci-filter-${f}`}
                          aria-pressed={filtro() === f}
                          onClick={() => setFiltro(f)}
                        >
                          <span class={`ci-glyph ${tonoDeFiltro(f)}`} aria-hidden="true">
                            {f === 'all' ? '≡' : etiquetaCheck(f).glifo}
                          </span>
                          {ETIQUETA_FILTRO[f]}
                          <span class="ci-filter-count">{f === 'all' ? totalChecks() : conteo()[f]}</span>
                        </button>
                      )}
                    </For>
                  </div>

                  <ul class="ci-checks" data-testid="ci-check-list">
                    <For
                      each={checksVisibles()}
                      fallback={
                        <li class="ci-muted" data-testid="ci-check-empty">
                          {totalChecks() === 0 ? 'Esta pull request aún no tiene checks.' : 'Ningún check en este filtro.'}
                        </li>
                      }
                    >
                      {(c, i) => {
                        const estadoCheck = clasificarCheck(c);
                        const ids = idsCheck(c);
                        const enlace = urlSegura(c.url);
                        const meta = etiquetaCheck(estadoCheck);
                        const veredicto = (c.conclusion || c.status || '').trim();
                        const sinLog = ids.jobId === null && ids.runId === null;
                        return (
                          <li
                            class="ci-check-row"
                            classList={{ selected: logCheck() === c.name }}
                            data-testid="ci-check-row"
                            data-check-name={c.name}
                            data-check-index={i()}
                            data-check-state={estadoCheck}
                          >
                            <span class={`ci-glyph ${meta.tono}`} aria-hidden="true">
                              {meta.glifo}
                            </span>
                            <span class="ci-check-main">
                              <span class="ci-check-name">{c.name}</span>
                              <span class="ci-check-meta mono">
                                {[c.workflow, veredicto].filter(Boolean).join(' · ') || 'sin estado'}
                              </span>
                            </span>
                            <span class={`ci-badge ${meta.tono}`}>{meta.etiqueta}</span>
                            <button
                              type="button"
                              class="ci-btn"
                              data-testid="ci-check-log-btn"
                              data-check-name={c.name}
                              disabled={sinLog}
                              title={sinLog ? 'Este check no tiene identificador de trabajo ni de ejecución' : `Ver log de ${c.name}`}
                              onClick={() => void cargarLog(c)}
                            >
                              Log
                            </button>
                            <Show when={enlace}>
                              {u => (
                                <button
                                  type="button"
                                  class="ci-btn"
                                  data-testid="ci-check-open-btn"
                                  data-check-name={c.name}
                                  title={`Abrir ${c.name} en GitHub`}
                                  onClick={() => void abrirEnGithub(u())}
                                >
                                  Abrir
                                </button>
                              )}
                            </Show>
                          </li>
                        );
                      }}
                    </For>
                  </ul>
                </>
              )}
            </Show>
          </div>

          <Show when={logCheck() !== null}>
            <section
              class="ci-log"
              data-testid="ci-log"
              data-log-untrusted={log()?.untrusted === true ? 'true' : 'false'}
              data-log-truncated={log()?.truncated === true ? 'true' : 'false'}
              aria-label={`Log remoto del check ${logCheck()}`}
            >
              <header class="ci-row ci-log-head">
                <strong data-testid="ci-log-title">{`Log · ${logCheck()}`}</strong>
                <span class="ci-row ci-badges">
                  <Show when={log()?.untrusted}>
                    <span class="ci-badge warn" data-testid="ci-log-untrusted">
                      Contenido no confiable
                    </span>
                  </Show>
                  <Show when={log()?.truncated}>
                    <span class="ci-badge warn" data-testid="ci-log-truncated">
                      Log truncado
                    </span>
                  </Show>
                  <Show when={(log()?.redacciones ?? 0) > 0}>
                    <span class="ci-badge warn" data-testid="ci-log-redacted">
                      {`${log()!.redacciones} ${plural(log()!.redacciones, 'secreto', 'secretos')} redactado${
                        log()!.redacciones === 1 ? '' : 's'
                      }`}
                    </span>
                  </Show>
                </span>
              </header>
              <p class="ci-muted ci-log-note">
                Texto remoto con posibles secretos redactados, sin interpretarlo. Nunca se ejecuta como código.
              </p>
              <Show when={logCargando()}>
                <p class="ci-muted" role="status" data-testid="ci-log-loading">
                  Cargando el log…
                </p>
              </Show>
              <Show when={logError()}>
                {err => (
                  <div class="ci-note bad" role="alert" data-testid="ci-log-error">
                    <div>
                      <strong>No se pudo cargar el log</strong>
                      <span>{err()}</span>
                    </div>
                    <Show when={logCheck() !== null}>
                      <button
                        type="button"
                        class="ci-btn"
                        data-testid="ci-log-retry-btn"
                        onClick={() => {
                          const c = detalle()?.checks.find(x => x.name === logCheck());
                          if (c) void cargarLog(c);
                        }}
                      >
                        Reintentar
                      </button>
                    </Show>
                  </div>
                )}
              </Show>
              <Show when={log()} keyed>
                {l => (
                  <>
                    <Show when={l.inicioOmitido}>
                      <p class="ci-muted" data-testid="ci-log-start-omitted">
                        El log llegó truncado: su primera línea estaba cortada y no se muestra.
                      </p>
                    </Show>
                    <pre class="ci-log-content mono" data-testid="ci-log-content" tabindex="0">
                      {l.content}
                    </pre>
                  </>
                )}
              </Show>
            </section>
          </Show>
        </div>
      </Show>
    </section>
  );
}
