import { automation, browserQa, integrations, localServices, qaPolicy } from '/src/ipc.ts';

export async function verifyBrowserQa(project, origin, progress, check) {
  const actor = 'user:h5-browser-qa';

  async function trial(key, scenario, incidentKey = key) {
    const session = await qaPolicy.openSession(project, 'h5-windows', key, [origin]);
    let run;
    let finished = false;
    let sequence = 0;
    try {
      await qaPolicy.control(session.id, 'resume');
      run = await browserQa.start(session.id, actor, incidentKey);
      const send = async (action, approvalToken) => {
        const response = await browserQa.command(run.runId, actor, sequence + 1, action, approvalToken);
        sequence = response.sequence;
        return response.result;
      };
      const observe = async action => {
        const result = await send(action);
        if (result.status !== 'observed') throw Error(action.kind + ': ' + result.error);
        return result.observation;
      };
      const navigate = path => observe({ kind: 'navigate', url: origin + path });
      const grant = action => qaPolicy.grantMutation({
        sessionId: session.id, actorId: actor, actionKind: action.kind, targetUrl: origin,
        targetSelector: action.selector, paramsJson: JSON.stringify(action), actionSummary: 'Reserva sintética H5',
      });
      const finish = async () => {
        const outcome = await browserQa.finish(run.runId, actor);
        finished = true;
        return outcome;
      };
      return await scenario({ run, send, observe, navigate, grant, finish, session });
    } finally {
      if (run && !finished) {
        try {
          await browserQa.stop(run.runId);
        } catch (error) {
          if (!String(error).includes('qa_run_not_found')) throw error;
        }
      }
      await qaPolicy.control(session.id, 'stop');
    }
  }

  await progress('Browser QA: registro del servicio local');
  let unregistered = '';
  try {
    await trial('h5-browser-qa-sin-servicio', async () => {});
  } catch (error) {
    unregistered = String(error);
  }
  check('Browser QA exige un servicio local registrado', unregistered.includes('qa_workspace_service_required'));
  await localServices.save(project, {
    id: null, name: 'Web sintética H5',
    command: 'echo Servidor de ensayo gestionado por el arnés H5', port: Number(new URL(origin).port),
  });

  await progress('Browser QA: mutaciones autorizadas y captura');
  const success = await trial('h5-browser-qa-reserva', async ({ send, navigate, observe, grant, finish }) => {
    await navigate('/qa/seed-cookie');
    await navigate('/qa/profile');
    const fill = { kind: 'fill', selector: '#qa-name', value: 'Rita H5' };
    const denied = async token => {
      try {
        await send(fill, token);
        return false;
      } catch (error) {
        return String(error).includes('qa_mutation_denied');
      }
    };
    check('Browser QA rechaza una mutación sin token', await denied());
    const select = { kind: 'select', selector: '#qa-slot', value: 'pm' };
    const click = { kind: 'click', selector: '#qa-save' };
    for (const action of [fill, select, click]) {
      const { token } = await grant(action);
      const result = await send(action, token);
      if (result.status !== 'observed') throw Error(action.kind + ': ' + result.error);
      if (action === fill) check('Browser QA rechaza volver a usar un token', await denied(token));
    }
    await observe({ kind: 'assertText', selector: '#qa-result', expected: 'Reserva confirmada para Rita H5 (pm)' });
    const capture = await observe({ kind: 'capture', includeCursor: true });
    const { logs } = await observe({ kind: 'logs' });
    check('Browser QA conserva errores de consola y HTTP', logs.some(l => l.kind === 'console' && l.level === 'error') &&
      logs.some(l => l.kind === 'response' && l.status === 500));
    const outcome = await finish();
    check('Browser QA completa la reserva comprobada', outcome.status === 'succeeded' && outcome.assertionsPassed === 1);
    return { outcome, capture };
  });

  await progress('Browser QA: perfil nuevo y redirección restringida');
  const restricted = await trial('h5-browser-qa-origen', async ({ navigate, observe, send, finish }) => {
    await navigate('/qa/profile');
    await observe({ kind: 'assertText', selector: 'h1', expected: 'Reserva de prueba' });
    const result = await send({ kind: 'navigate', url: origin + '/qa/redirect' });
    const outcome = await finish();
    check('Browser QA registra como fallida una redirección restringida',
      result.status === 'failed' && outcome.status === 'failed' && outcome.failures === 1);
    return outcome;
  });

  await progress('Browser QA: recuperación del control');
  const lease = await trial('h5-browser-qa-control', async ({ run, session, send, navigate, grant }) => {
    await navigate('/qa/profile?lease=1');
    const click = { kind: 'click', selector: '#qa-save' };
    const approval = await grant(click);
    const control = await qaPolicy.control(session.id, 'take_control');
    let denied = '';
    try {
      await send(click, approval.token);
    } catch (error) {
      denied = String(error);
    }
    check('Browser QA revoca la ejecución y el token al tomar control',
      control.leaseHolder === 'user' && control.leaseGeneration > approval.leaseGeneration &&
      /qa_lease_revoked|qa_run_not_found/.test(denied));
    return { runId: run.runId, sessionId: session.id, leaseGeneration: control.leaseGeneration };
  });
  let blocked = '';
  try {
    await trial('h5-browser-qa-control', async () => {}, 'h5-browser-qa-control-bloqueado');
  } catch (error) {
    blocked = String(error);
  }
  const action = (await integrations.actions(project)).find(item =>
    item.provider === 'browser_qa' && item.status === 'uncertain' &&
    JSON.parse(item.intentJson).runId === lease.runId);
  check('Browser QA exige revisar la ejecución revocada antes de reanudar',
    blocked.includes('automation_target_busy') && !!action);
  // Solo en esta web sintética: comprobamos que el clic revocado fue rechazado antes de arrancar otro navegador.
  await automation.reconcile(action.id, 'failed', 'Ensayo sintético H5: el clic revocado no se ejecutó.');

  const resumed = await trial('h5-browser-qa-control', async ({ session, navigate, observe, finish }) => {
    await navigate('/qa/profile?resumed=1');
    await observe({ kind: 'assertText', selector: 'h1', expected: 'Reserva de prueba' });
    const outcome = await finish();
    check('Browser QA reanuda la sesión con otro Chromium',
      session.id === lease.sessionId && session.leaseGeneration > lease.leaseGeneration &&
      outcome.runId !== lease.runId && outcome.status === 'succeeded');
    return outcome;
  }, 'h5-browser-qa-control-reanudado');
  return { success, restricted, lease, resumed };
}
