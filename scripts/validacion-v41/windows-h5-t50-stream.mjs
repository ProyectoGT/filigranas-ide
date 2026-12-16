// Drives real OpenCode turns through Filigranas IPC inside the WebView2 soak.
import { listen } from '/node_modules/@tauri-apps/api/event.js';
import { sessions } from '/src/ipc.ts';

export async function prepareModelSoak(projects, model) {
  const running = new Map();
  const metrics = { model, turns: 0, chunks: 0, receivedChunks: 0, sessions: [], maxConcurrent: 0 };
  for (const project of projects) {
    for (const session of await sessions.list(project.path)) {
      if (session.engine !== 'opencode') throw Error('Se esperaba una sesión OpenCode de ensayo');
      const permission = await sessions.permissionMode(session.id, 'readonly', project.path);
      if (permission !== 'readonly') throw Error('OpenCode no quedó en solo lectura: ' + session.id);
      const options = await sessions.setOption(session.id, 'model', model);
      if (!options.some(option => option.id === 'model' && option.currentValue === model)) {
        throw Error('OpenCode no confirmó el modelo local en la sesión ' + session.id);
      }
      metrics.sessions.push({ id: session.id, project: project.name, turns: 0, chunks: 0 });
    }
  }

  let stopped = false;
  let failure;
  let workers = [];
  const unlisten = await listen('session', ({ payload: { id, msg } }) => {
    const turn = running.get(id);
    if (!turn) return;
    if (msg.type === 'update' && msg.update?.sessionUpdate === 'agent_message_chunk' && msg.update.content?.text) {
      turn.chunks++;
      metrics.receivedChunks++;
    } else if (msg.type === 'error') {
      turn.complete(Error(String(msg.message)));
    } else if (msg.type === 'turn_end') {
      if (msg.stopReason !== 'end_turn' || turn.chunks < 2) {
        turn.complete(Error('Turno incompleto en sesión ' + id + ': ' + msg.stopReason + ', fragmentos: ' + turn.chunks));
      } else {
        turn.complete();
      }
    }
  });

  async function send(entry) {
    const completion = new Promise((resolve, reject) => {
      const turn = { chunks: 0, complete(error) {
        clearTimeout(timer);
        running.delete(entry.id);
        if (error) reject(error);
        else resolve(turn.chunks);
      } };
      const timer = setTimeout(() => turn.complete(Error('Turno sin cierre en sesión ' + entry.id)), 180_000);
      running.set(entry.id, turn);
      metrics.maxConcurrent = Math.max(metrics.maxConcurrent, running.size);
      const prompt = 'Explain binary search in one sentence of 12 words. Do not use tools.';
      void sessions.send(entry.id, prompt, null, null, [], 'opencode')
        .catch(error => turn.complete(Error(String(error))));
    });
    const chunks = await completion;
    entry.turns++;
    entry.chunks += chunks;
    metrics.turns++;
    metrics.chunks += chunks;
  }

  return {
    start(deadline) {
      // Both inference slots stay active without submitting two writers to one checkout.
      const laneProjects = [projects.filter((_, i) => i % 2 === 0), projects.filter((_, i) => i % 2 === 1)];
      const lanes = laneProjects.map(group => metrics.sessions.filter(entry => group.some(project => project.name === entry.project)));
      workers = lanes.map(async lane => {
        for (let cursor = 0; !stopped && performance.now() < deadline; cursor++) {
          try {
            await send(lane[cursor % lane.length]);
          } catch (error) {
            failure ??= error;
            stopped = true;
          }
        }
      });
    },
    verify() { if (failure) throw failure; },
    progress() { return { turns: metrics.turns, chunks: metrics.receivedChunks, active: running.size }; },
    async finish() {
      stopped = true;
      try {
        await Promise.all(workers);
        if (failure) throw failure;
        if (metrics.sessions.some(session => !session.turns)) {
          throw Error('No todas las sesiones completaron un turno real');
        }
        return metrics;
      } finally {
        unlisten();
      }
    },
  };
}
