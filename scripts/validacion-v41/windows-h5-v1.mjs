// Recorridos P3, P5 y P6 por IPC real dentro del perfil desechable de WebView2.
import { brain, design, git, gitOps, health, larry, pr, tasks } from '/src/ipc.ts';

const note = 'nota-h5.md';
const message = 'docs(h5): registra la nota de ensayo';
const source = 'ADR-H5 catálogo';
const title = 'Decisión de catálogo';
const sarifRule = 'h5.documentacion';
const resolution = 'Revisión sintética de la ubicación';

async function rejects(action, message) {
  try {
    await action();
    return false;
  } catch (error) {
    return message.test(String(error));
  }
}

async function checkLarry(project, first, check) {
  if (first) {
    const plan = await larry.groups(project, null);
    check('Larry agrupa sin modelo el archivo del repositorio de ensayo',
      plan.fallback && plan.branch === 'ensayo-h5' && plan.commits.flatMap(group => group.files).join() === note);
    const before = (await git.status(project)).headSha;
    const rejected = await larry.commit(project, null, [{ files: [note], message: 'docs(h5): rechazo del hook' }]);
    const preserved = await git.status(project);
    check('el hook impide el commit y conserva el SHA y el archivo preparado',
      Boolean(before) && rejected.created.length === 0 && rejected.stopped?.includes('h5-hook-rechazo')
      && preserved.headSha === before && preserved.changes.some(change => change.path === note && change.staged));
    await gitOps.unstage(project, [note], null);
    const accepted = await larry.commit(project, null, [{ files: [note], message }]);
    check('Larry crea el commit al corregir el mensaje y conserva el hook',
      accepted.created.length === 1 && accepted.created[0].endsWith(message) && accepted.stopped === null && (await git.status(project)).headSha !== before);
  }
  const status = await git.status(project);
  check('Larry deja la rama de ensayo limpia', status.branch === 'ensayo-h5' && status.changes.length === 0);
  const draft = await pr.draft(project, null, null);
  check('el borrador de PR conserva el SHA comprobado por Larry y queda bloqueado sin origin',
    draft.larryChecked && draft.head === status.headSha && draft.repository === null && /no tiene remoto origin/i.test(draft.blocked));
}

async function checkBrain(alfa, beta, first, check) {
  const task = (await tasks.list(alfa)).find(item => item.title === 'Tarea H5').id;
  if (first) {
    const draft = {
      id: null, version: null, global: false, task, kind: 'decision', title,
      body: 'Mantener una referencia local de inventario.', source, sourceTask: task,
      sourceRun: null, share: true, validUntil: null,
    };
    await brain.save(alfa, draft, true);
    await brain.save(beta, {
      ...draft, title: 'Decisión de catálogo de beta', source: 'ADR-H5 beta', task: null, sourceTask: null,
    }, true);
  }
  const [results, other] = await Promise.all([brain.search(alfa, 'catalogo', 'decision'), brain.search(beta, 'catalogo', 'decision')]);
  const memory = results[0];
  check('FTS5 recupera el recuerdo sin tilde y mantiene separado el otro proyecto',
    results.length === 1 && memory.title === title && other.length === 1 && other[0].id !== memory.id && other[0].source === 'ADR-H5 beta');
  const [preview, graph] = await Promise.all([
    brain.preview(alfa, task, 'catalogo'),
    brain.graph({ project: alfa, kind: 'decision', query: 'catalogo', from: null, until: null }),
  ]);
  const from = 'm:' + memory.id;
  const to = 't:' + task;
  const linked = kind => graph.edges.some(edge => edge.kind === kind && edge.from === from && edge.to === to);
  check('Brain recupera la fuente para la tarea correcta y conserva las aristas de ámbito y procedencia',
    preview.some(entry => entry.id === memory.id && entry.source === source)
      && graph.nodes.some(node => node.key === from && node.matched && node.source === source && node.sourceTask === task)
      && linked('scope') && linked('task_source') && graph.nodes.every(node => node.project === alfa));
}

async function checkHealth(project, first, check) {
  if (first) {
    const report = JSON.stringify({ version: '2.1.0', runs: [{
      tool: { driver: { name: 'H5 SARIF', version: '1.0.0', rules: [{ id: sarifRule, shortDescription: { text: 'Regla sintética' } }] } },
      results: [{ ruleId: sarifRule, level: 'warning',
        locations: [{ physicalLocation: { artifactLocation: { uri: 'README.md' }, region: { startLine: 1 } } }],
      }],
    }] });
    await health.import(project, null, report);
    await health.import(project, null, report);
    const row = (await health.list(project, null)).find(item => item.tool === 'H5 SARIF');
    await health.resolve(project, null, row.id, row.findings[0].fingerprint, 'resolved', resolution);
  }
  const rows = (await health.list(project, null)).filter(item => item.tool === 'H5 SARIF');
  const item = rows[0]?.findings[0];
  check('Code Health conserva la ubicación y resolución del SARIF sin duplicar la importación',
    rows.length === 1 && item?.rule === sarifRule && item.path === 'README.md' && item.line === 1
      && item.status === 'resolved' && item.resolution === resolution);
}

function fixturePng(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  context.fillStyle = '#224466';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = color;
  context.fillRect(0, 24, canvas.width, canvas.height - 24);
  return canvas.toDataURL('image/png').split(',')[1];
}

async function checkStudio(project, first, check) {
  const name = 'Pantalla sintética H5';
  const constraints = 'Conservar la cabecera azul';
  const reference = fixturePng('#3366cc');
  const candidate = fixturePng('#55aa77');
  if (first) {
    const screen = await design.save(project, { id: null, name, url: 'http://127.0.0.1:14584/__h5', constraints, revision: null, approved: null });
    let config = (await design.list(project)).find(item => item.id === screen);
    const before = await design.import(project, screen, reference, 'Referencia H5');
    await design.review(project, screen, { shot: before, baseline: null, revision: config.revision, approve: true, confirmed: true });
    const after = await design.import(project, screen, candidate, 'Candidata H5');
    config = (await design.list(project)).find(item => item.id === screen);
    const review = { shot: after, baseline: before, revision: config.revision, approve: true, confirmed: false };
    check('Studio exige confirmar las restricciones para aprobar la candidata',
      await rejects(() => design.review(project, screen, review), /confirma la revisión/));
    await design.review(project, screen, { ...review, confirmed: true });
  }
  const screen = (await design.list(project)).find(item => item.name === name);
  const shots = await design.shots(project, screen.id);
  const before = shots.find(item => item.note === 'Referencia H5');
  const after = shots.find(item => item.note === 'Candidata H5');
  check('Studio reabre la pantalla con sus restricciones y las dos imágenes aprobadas',
    screen.constraints === constraints && screen.approved === after?.id && shots.length === 2
      && shots.every(shot => shot.status === 'approved' && shot.width === 128 && shot.height === 96)
      && await design.image(project, screen.id, before.id) === reference
      && await design.image(project, screen.id, after.id) === candidate);
}

export async function acceptanceV1(projects, stage, check) {
  const first = stage === 'primera';
  const get = name => projects.find(project => project.name === name).path;
  await checkLarry(get('entrega'), first, check);
  await checkBrain(get('alfa'), get('beta'), first, check);
  await checkHealth(get('alfa'), first, check);
  await checkStudio(get('alfa'), first, check);
}
