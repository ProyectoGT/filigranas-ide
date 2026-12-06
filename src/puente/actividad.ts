// Actividad con el núcleo: las tareas, planes y ejecuciones del proyecto
// (`task_flow`) se vuelcan en `S.tasks` con la forma del Artifact y se pintan
// con sus mismas lecturas (Flujo, Lista y Cronología). El Flujo deja de usar la
// geometría fija del espécimen: el eje es la hora real de las ejecuciones, cada
// fila es un agente y lo que aún no ha pasado se dibuja a lápiz.
import { pr as prApi, sessions as sesionesApi, tasks as tareasApi, flowRuntime, type Task, type TaskFlow, type TaskRun } from '../ipc';
import { listen } from '@tauri-apps/api/event';
import { alPintar, pintarPronto } from './ciclo';
import { hhmm, idSesion, idPm, recargarCatalogo, rutaDe } from './modelo';

type Datos = { cargando: boolean; flujo: TaskFlow | null; error?: string; en: number };
const datos = new Map<string, Datos>();

const ms = (t: number) => (t < 1e12 ? t * 1000 : t);
const tid = (n: number) => `T-${n}`;
const num = (id: string) => Number(String(id).replace(/^T-/, ''));

const AGENTE: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', devin: 'Devin' };
const PROV: Record<string, string> = { claude: 'claude', codex: 'codex', agy: 'antigravity', opencode: 'antigravity', devin: 'antigravity' };
const ROL: Record<string, string> = {
  pm: 'Project Manager', researcher: 'Investigador', architect: 'Arquitecto', designer: 'Diseñador', graphic: 'Gráfico', senior: 'Implementador',
  junior: 'Implementador', security: 'Seguridad', auditor: 'Auditor', auditor2: 'Auditor', verifier: 'Verificador', data: 'Datos',
};
const RESULTADO: Record<string, string> = {
  completed: 'Terminada', finished: 'Terminada', done: 'Terminada', running: 'En curso', queued: 'En cola', preparing: 'Preparando',
  failed: 'Fallida', interrupted: 'Interrumpida', cancelled: 'Cancelada', paused_quota: 'Pausada por cuota',
};
const ORIGEN: Record<string, string> = { local: 'Reglas locales', shadow: 'Jev en sombra', jev: 'Jev', manual: 'Manual', api_error: 'Jev no respondió', unconfigured: 'Sin Jev configurado' };

/** Estado del Artifact a partir de la fase del runtime y el estado guardado. */
export function estado(t: Task): string {
  if (t.status === 'done') return 'Aceptada';
  if (['review', 'ready_to_merge', 'verifying'].includes(t.status) || t.phase === 'verifying') return 'Pendiente de revisión';
  switch (t.phase) {
    case 'waiting_permission': return 'Esperando permiso';
    case 'running': return 'Ejecutando';
    case 'waiting_dependencies': case 'blocked': return 'Bloqueada';
    case 'queued': return 'En cola';
    case 'paused_quota': return 'Pausada';
    case 'interrupted': return 'Interrumpida';
    case 'failed': return 'Fallida';
    case 'cancelled': return 'Cancelada';
    case 'done': return 'Aceptada';
    default: return t.status === 'ready' ? 'Preparada' : 'En cola';
  }
}

function quien(t: Task, runs: TaskRun[]) {
  const ult = runs[runs.length - 1];
  const prov = ult?.provider ?? t.agent ?? null;
  if (!prov) return 'Sin asignar';
  const modelo = ult?.model ?? ult?.routing?.model ?? null;
  return `${AGENTE[prov] ?? prov}${modelo ? ' · ' + modelo : ''}`;
}

function fin(r: TaskRun) { return r.durationMs != null ? r.startedMs + r.durationMs : null; }
function activa(r: TaskRun) { return ['running', 'queued', 'preparing'].includes(r.outcome) && r.durationMs == null; }

function subtitulo(t: Task, runs: TaskRun[], st: string): string {
  const ult = runs[runs.length - 1];
  if (st === 'Bloqueada' && t.waitingFor.length) return `Espera ${lista(t.waitingFor.map(tid))}`;
  if (st === 'Esperando permiso') return `${ult?.waitingPermissions ?? 1} ${ult?.waitingPermissions === 1 ? 'solicitud' : 'solicitudes'} de permiso`;
  if (ult && st === 'Ejecutando') return `Ejecución #${ult.id} · ${duracion(Date.now() - ult.startedMs)}`;
  if (ult && st === 'Pendiente de revisión') return `Ejecución #${ult.id} terminada${t.tests === 'passed' ? ' · pruebas en verde' : ''}`;
  if (ult && (st === 'Fallida' || st === 'Interrumpida')) return ult.error ? ult.error.slice(0, 80) : `Ejecución #${ult.id} · ${RESULTADO[ult.outcome] ?? ult.outcome}`;
  if (st === 'Aceptada') return `Aceptada · ${hhmm(ms(t.updatedAt))}`;
  if (st === 'Preparada') return 'Preparada · lista para iniciar';
  return t.goal ? t.goal.slice(0, 80) : 'Sin ejecuciones';
}
const lista = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
function duracion(d: number) { const m = Math.max(0, Math.round(d / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; }

const corrRuns = (pid: string, n: number): TaskRun[] => (datos.get(pid)?.flujo?.runs[n] ?? []).slice().sort((a, b) => a.startedMs - b.startedMs);
export const crudo = (id: string): Task | undefined => datos.get(S.project)?.flujo?.tasks.find((t) => t.id === num(id));

/** Vuelca el flujo del proyecto en `S.tasks` (misma forma que las tareas del Artifact). */
function volcar(pid: string) {
  const f = datos.get(pid)?.flujo;
  const ts = (f?.tasks ?? []).map((t) => {
    const runs = corrRuns(pid, t.id); const st = estado(t); const ult = runs[runs.length - 1];
    const ses = t.sessions.find((s) => !s.closed) ?? t.sessions[0];
    return {
      id: tid(t.id), title: t.title, state: st, role: ROL[t.role ?? ''] ?? (t.role || 'Sin rol'), who: quien(t, runs),
      deps: t.dependencies.map(tid), phase: t.planId != null ? (f?.plans.find((p) => p.id === t.planId)?.title ?? 'Plan') : 'Sin plan',
      plan: t.planId, session: ses ? idSesion(ses.id) : null, run: ult ? `#${ult.id}` : null,
      rev: ses?.branch ?? null, sub: subtitulo(t, runs, st),
    };
  });
  S.tasks.splice(0, S.tasks.length, ...ts);
  if (!ts.some((t: any) => t.id === S.act.sel)) S.act.sel = (ts.find((t: any) => window.groupOf(t) === 'Requiere intervención') ?? ts[0])?.id ?? null;
  cronologia(pid);
}

/** Cronología: solo hechos registrados por el núcleo (tareas y ejecuciones). */
function cronologia(pid: string) {
  const f = datos.get(pid)?.flujo; const ev: [number, string, string][] = [];
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  for (const t of f?.tasks ?? []) {
    if (ms(t.createdAt) >= hoy.getTime()) ev.push([ms(t.createdAt), `Se creó ${tid(t.id)} · ${t.title}`, tid(t.id)]);
    for (const r of corrRuns(pid, t.id)) {
      ev.push([r.startedMs, `Ejecución #${r.id} de ${tid(t.id)} iniciada · ${AGENTE[r.provider] ?? r.provider}`, tid(t.id)]);
      const e = fin(r); if (e) ev.push([e, `#${r.id} ${(RESULTADO[r.outcome] ?? r.outcome).toLowerCase()}${r.error ? ' · ' + r.error.slice(0, 60) : ''}`, tid(t.id)]);
    }
    if (t.status === 'done') ev.push([ms(t.updatedAt), `${tid(t.id)} aceptada`, tid(t.id)]);
  }
  ev.sort((a, b) => a[0] - b[0]);
  TIMELINE.splice(0, TIMELINE.length, ...ev.filter(([t]) => t >= hoy.getTime()).map(([t, txt, id]) => [hhmm(t), txt, id]));
}

async function cargar(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return;
  const previo = datos.get(pid);
  datos.set(pid, { cargando: true, flujo: previo?.flujo ?? null, en: Date.now() });
  try {
    const flujo = await tareasApi.flow(ruta);
    datos.set(pid, { cargando: false, flujo, en: Date.now() });
  } catch (err) { datos.set(pid, { cargando: false, flujo: previo?.flujo ?? null, error: String(err), en: Date.now() }); }
  if (pid === S.project) volcar(pid);
  pintarPronto();
}

function plan() {
  const f = datos.get(S.project)?.flujo; const planes = f?.plans ?? [];
  const sel = planes.find((p) => p.id === S.act.plan) ?? (planes.length === 1 ? planes[0] : null);
  return { planes, sel };
}

// ——— Flujo ———————————————————————————————————————————————————————————————————
type Fila = { id: string; n: string; r: string; y: number; you?: boolean; git?: boolean; p?: string };
type Barra = { lane: string; a: number; b: number; live?: boolean; ghost?: boolean; wait?: boolean; tries?: [number, string, string][]; from?: string };

function pasoDeEje(span: number) {
  const min = 60e3; const opciones = [10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map((m) => m * min);
  return opciones.find((o) => span / o <= 16) ?? opciones[opciones.length - 1];
}
function etiquetaHora(t: number, paso: number) {
  const d = new Date(t);
  if (paso >= 1440 * 60e3) return `${d.getDate()}/${d.getMonth() + 1}`;
  return hhmm(t);
}

function modeloFlujo() {
  const pid = S.project; const f = datos.get(pid)?.flujo; const ahora = Date.now();
  const tareas = (f?.tasks ?? []).filter((t) => S.tasks.some((x: any) => x.id === tid(t.id)));
  // Filas: tú, un agente por proveedor y modelo, y las ramas con commits.
  const filas: Fila[] = [{ id: 'tu', n: 'Tú', r: 'Decisiones', y: 0, you: true }];
  const filaDe = new Map<number, string>();
  for (const t of tareas) {
    const runs = corrRuns(pid, t.id); const ult = runs[runs.length - 1];
    const prov = ult?.provider ?? t.agent ?? null;
    const modelo = ult?.model ?? null;
    const id = prov ? `${prov}:${modelo ?? ''}` : 'libre';
    if (!filas.some((l) => l.id === id)) filas.push({ id, n: prov ? `${AGENTE[prov] ?? prov}${modelo ? ' · ' + modelo : ''}` : 'Sin asignar', r: '', y: 0, p: prov ? PROV[prov] : undefined });
    const fila = filas.find((l) => l.id === id)!;
    const rol = ROL[t.role ?? ''] ?? null; if (rol && !fila.r.split(' · ').includes(rol)) fila.r = fila.r ? `${fila.r} · ${rol}` : rol;
    filaDe.set(t.id, id);
  }
  filas.forEach((l) => { if (!l.r && !l.you) l.r = 'Sin rol'; });
  const ramas = new Map<string, { commits: { oid: string; subject: string; task: number }[]; pulls: any[] }>();
  for (const t of tareas) for (const s of t.sessions) {
    if (!s.branch || !s.github) continue;
    const r = ramas.get(s.branch) ?? { commits: [], pulls: [] };
    s.github.commits.forEach((c) => { if (!r.commits.some((x) => x.oid === c.oid)) r.commits.push({ ...c, task: t.id }); });
    s.github.pulls.forEach((p) => { if (!r.pulls.some((x) => x.number === p.number)) r.pulls.push(p); });
    ramas.set(s.branch, r);
  }
  let y = 64; filas.forEach((l) => { l.y = y; y += 54; });
  const git: Fila[] = [];
  if (ramas.size) { y += 26; for (const [b, r] of ramas) { git.push({ id: 'b:' + b, n: b, r: r.pulls[0] ? `PR #${r.pulls[0].number}` : `${r.commits.length} commits`, y, git: true }); y += 48; } }
  const alto = y + 14;
  // Tiempo: de la primera ejecución a un poco más allá de ahora.
  const inicios = tareas.flatMap((t) => corrRuns(pid, t.id).map((r) => r.startedMs));
  const t0b = inicios.length ? Math.min(...inicios) : ahora - 3600e3;
  // Barras reales: ejecuciones registradas.
  const orden = tareas.slice().sort((a, b) => a.id - b.id);
  const barras = new Map<string, Barra>();
  for (const t of orden) {
    const runs = corrRuns(pid, t.id); const st = estado(t);
    if (!runs.length) {
      if (t.status === 'done') { const e = Math.min(ms(t.updatedAt), ahora); barras.set(tid(t.id), { lane: filaDe.get(t.id)!, a: e - 5 * 60e3, b: e }); }
      continue;
    }
    const a = runs[0].startedMs; const vivo = runs.some(activa);
    const b = vivo ? ahora : Math.max(...runs.map((r) => fin(r) ?? r.startedMs + 60e3));
    barras.set(tid(t.id), {
      lane: filaDe.get(t.id)!, a, b, live: vivo && st === 'Ejecutando', wait: st === 'Pendiente de revisión' || st === 'Esperando permiso',
      tries: runs.length > 1 ? runs.map((r) => [r.startedMs, `#${r.id}`, ['failed', 'interrupted', 'cancelled'].includes(r.outcome) ? 'fail' : 'ok']) : undefined,
    });
  }
  // Lo pendiente no tiene hora: se coloca a lápiz por huecos tras sus dependencias.
  const hueco = new Map<string, number>(); const libre = new Map<string, number>();
  for (const t of orden) {
    if (barras.has(tid(t.id))) continue;
    const lane = filaDe.get(t.id)!;
    const s0 = Math.max(libre.get(lane) ?? 0, ...t.dependencies.map((d) => (hueco.has(tid(d)) ? hueco.get(tid(d))! + 1 : 0)));
    hueco.set(tid(t.id), s0); libre.set(lane, s0 + 1);
  }
  const huecos = Math.max(0, ...[...hueco.values()].map((v) => v + 1));
  const inicio = Math.min(t0b, ...[...barras.values()].map((b) => b.a));
  const fraccion = huecos ? Math.min(0.62, Math.max(0.22, (huecos * 150) / 784)) : Math.min(0.25, Math.max(0.12, 0.2));
  const T0 = inicio - Math.max(5 * 60e3, (ahora - inicio) * 0.04);
  const T1 = T0 + (ahora - T0) / (1 - fraccion);
  const fx = (t: number) => 196 + (t - T0) * (980 - 196) / (T1 - T0);
  const deX = (x: number) => T0 + (x - 196) * (T1 - T0) / 784;
  if (huecos) {
    const x0 = fx(ahora) + 14; const paso = (976 - x0) / huecos; const ancho = Math.min(64, paso * 0.5);
    for (const [id, s0] of hueco) barras.set(id, { lane: filaDe.get(num(id))!, a: deX(x0 + s0 * paso), b: deX(x0 + s0 * paso + ancho), ghost: true });
  }
  return { filas, git, ramas, alto, T0, T1, fx, barras, ahora, tareas };
}

function formaTarea(st: string) {
  return ({ Aceptada: 'done', Entregada: 'done', 'Pendiente de revisión': 'perm', 'Esperando permiso': 'perm', Ejecutando: 'run', Bloqueada: 'block', 'En cola': 'idle', Pausada: 'pause', Preparada: 'idle', Fallida: 'fail', Interrumpida: 'pause', Cancelada: 'idle' } as Record<string, string>)[st] ?? 'idle';
}

function renderFlow() {
  const A = S.act; const sel = A.fsel ? null : A.sel; const calm = S.calma || reduceMotion();
  const m = modeloFlujo(); const { fx, filas, git, barras, ahora, alto } = m;
  if (!S.tasks.length) return vacio();
  const fila = (id: string) => filas.find((l) => l.id === id) ?? git.find((l) => l.id === id)!;
  const rel = new Set<string>(sel && task(sel) ? [sel, ...task(sel).deps, ...S.tasks.filter((t: any) => t.deps.includes(sel)).map((t: any) => t.id)] : []);
  const yFin = alto - 12;
  let svg = '';
  const paso = pasoDeEje(m.T1 - m.T0);
  const primero = Math.ceil(m.T0 / paso) * paso; let k = 0;
  for (let t = primero; t <= m.T1; t += paso, k++) {
    const x = fx(t); const hora = new Date(t).getMinutes() === 0 && paso < 60 * 60e3;
    svg += `<line class="f-grid ${hora ? 'h' : ''}" x1="${x}" x2="${x}" y1="36" y2="${yFin}"/>${k % 2 === 0 ? `<text class="f-tick" x="${x}" y="26" text-anchor="middle">${etiquetaHora(t, paso)}</text>` : ''}`;
  }
  for (const l of [...filas, ...git]) {
    svg += `<line class="f-lane ${l.git ? 'git' : ''}" x1="196" x2="980" y1="${l.y}" y2="${l.y}"/>`;
    const med = l.you ? `<circle class="f-you" cx="22" cy="${l.y}" r="10"/><text class="f-you-t" x="22" y="${l.y + 3.6}" text-anchor="middle">Tú</text>`
      : l.git ? `<g class="f-gitic" transform="translate(13 ${l.y - 9})"><circle cx="9" cy="9" r="9"/><path d="M6 4.5v9M6 6.5a6 4 0 0 0 6 4M12 6.5v4" /></g>`
      : `<g class="f-med"><circle cx="22" cy="${l.y}" r="10"/><circle class="f-med-h" cx="22" cy="${l.y}" r="10" fill="url(#hatch)"/><text x="22" y="${l.y + 3.8}" text-anchor="middle">${esc((AGENT_LETTER as any)[l.p ?? ''] || '·')}</text></g>`;
    const nombre = l.n.length > 24 ? l.n.slice(0, 23) + '…' : l.n;
    svg += `${med}<text class="f-ln" x="40" y="${l.y - 2}">${esc(nombre)}</text><text class="f-lr" x="40" y="${l.y + 12}">${esc(l.r.length > 26 ? l.r.slice(0, 25) + '…' : l.r)}</text>`;
  }
  if (git.length) svg += `<text class="f-band" x="40" y="${git[0].y - 30}">ENTREGA · GIT</text><line class="f-band-l" x1="40" x2="980" y1="${git[0].y - 24}" y2="${git[0].y - 24}"/>`;
  svg += `<rect class="f-future" x="${fx(ahora)}" y="36" width="${980 - fx(ahora)}" height="${yFin - 36}"/>`;
  // Dependencias
  for (const t of S.tasks) for (const d of t.deps) {
    const a = barras.get(d), b = barras.get(t.id); if (!a || !b) continue;
    const x1 = fx(a.b), y1 = fila(a.lane).y, x2 = fx(b.a), y2 = fila(b.lane).y; const mid = Math.max(18, (x2 - x1) * 0.5);
    const hl = sel && (t.id === sel || d === sel); const waiting = ['Bloqueada', 'En cola'].includes(t.state);
    svg += `<path class="f-dep ${hl ? 'hl' : ''} ${sel && !hl ? 'dim' : ''} ${waiting ? 'wait' : ''}" d="M${x1} ${y1}C${x1 + mid} ${y1},${x2 - mid} ${y2},${x2} ${y2}"/>`;
  }
  // Rótulos: cada uno cabe hasta el siguiente elemento de su fila.
  const sitio = new Map<string, number>();
  const porFila = new Map<string, [string, number][]>();
  for (const t of S.tasks) { const f = barras.get(t.id); if (f) porFila.set(f.lane, [...(porFila.get(f.lane) ?? []), [t.id, fx(f.a)]]); }
  for (const xs of porFila.values()) { xs.sort((a, b) => a[1] - b[1]); xs.forEach(([id, x], i) => sitio.set(id, (xs[i + 1]?.[1] ?? 1000) - x - 10)); }
  // Tareas
  for (const t of S.tasks) {
    const f = barras.get(t.id); if (!f) continue; const l = fila(f.lane); const st = formaTarea(t.state);
    const x1 = fx(f.a), x2 = Math.max(fx(f.b), x1 + 16), y = l.y; const on = sel === t.id; const dim = sel && !rel.has(t.id);
    const cabe = Math.min(28, Math.floor(((sitio.get(t.id) ?? 1000) - 31) / 6.6));
    const short = cabe < 4 ? '' : t.title.length > cabe ? t.title.slice(0, cabe - 1) + '…' : t.title; const lx = Math.min(x1, 992 - (31 + short.length * 6.6));
    const espera = (f.wait || ['Pendiente de revisión', 'Esperando permiso'].includes(t.state)) && !f.ghost;
    svg += `<g class="f-task ${on ? 'sel' : ''} ${dim ? 'dim' : ''} ${f.ghost ? 'ghost' : ''} ${f.live ? 'live' : ''} fst-${st}" data-act="fseltask" data-id="${t.id}" role="button" tabindex="0" aria-label="${t.id} ${esc(t.title)} · ${esc(t.state)}">
      <rect class="f-hit" x="${x1 - 8}" y="${y - 24}" width="${Math.max(x2 - x1 + 16, 150)}" height="40"/>
      <rect class="f-bar-s" x="${x1 + 1}" y="${y - 4}" width="${x2 - x1}" height="10" rx="5"/>
      <rect class="f-bar" x="${x1}" y="${y - 5}" width="${x2 - x1}" height="10" rx="5"/>
      ${f.live && !calm ? `<rect class="f-bar-run" x="${x1}" y="${y - 5}" width="${x2 - x1}" height="10" rx="5" fill="url(#runhatch)"/>` : ''}
      <path class="f-bar-lit" d="M${x1 + 5} ${y - 4.2}H${x2 - 5}"/>
      ${espera && fx(ahora) - 9 > x2 + 3 ? `<path class="f-wait" d="M${x2 + 3} ${y}H${fx(ahora) - 9}"/>${window.flowShape('perm', fx(ahora), y, 5)}` : ''}
      ${t.state === 'Pausada' || t.state === 'Interrumpida' ? window.flowShape('pause', x2 + 10, y, 5) : ''}
      ${t.state === 'Fallida' ? window.flowShape('fail', x2 + 10, y, 5) : ''}
      ${(f.tries || []).map(([tm, n, kk]) => `<g class="f-try ${kk}"><line x1="${fx(tm)}" x2="${fx(tm)}" y1="${y - 8}" y2="${y + 8}"/><text x="${fx(tm)}" y="${y + 20}" text-anchor="middle">${n}</text></g>`).join('')}
      <text class="f-tid" x="${lx}" y="${y - 11}">${t.id}</text><text class="f-tt" x="${lx + 31}" y="${y - 11}">${esc(short)}</text>
    </g>`;
  }
  // Tus decisiones
  const tu = filas[0].y; let izquierda = false;
  for (const t of S.tasks) {
    const f = barras.get(t.id); if (!f) continue;
    const pend = ['Pendiente de revisión', 'Esperando permiso'].includes(t.state); const hecha = t.state === 'Aceptada' && !f.ghost;
    if (!pend && !hecha) continue;
    const x = pend ? fx(ahora) : fx(f.b); const ly = fila(f.lane).y;
    const l = pend ? (t.state === 'Esperando permiso' ? `Permiso ${t.id}` : `Revisar ${t.id}`) : `Aceptaste ${t.id}`;
    const left = pend ? izquierda : fx(ahora) - x < 150; if (pend) izquierda = !izquierda;
    svg += `<g class="f-dec ${pend ? 'pending' : ''}" data-act="fseltask" data-id="${t.id}" role="button" tabindex="0" aria-label="${esc(l)}"><line class="f-dec-l" x1="${x}" x2="${x}" y1="${tu + 7}" y2="${ly - 7}"/>${window.flowShape(pend ? 'perm' : 'done', x, tu, 6)}<text x="${left ? x - 11 : x + 11}" y="${tu + 4}" text-anchor="${left ? 'end' : 'start'}">${esc(l)}</text></g>`;
  }
  // Git: commits de las sesiones de cada tarea y su PR
  for (const g of git) {
    const r = m.ramas.get(g.n)!; const inicio = Math.min(...r.commits.map((c) => barras.get(tid(c.task))?.a ?? ahora), ahora);
    svg += `<path class="f-branch" d="M${fx(inicio)} ${g.y}H${fx(ahora)}"/>`;
    const porTarea = new Map<number, typeof r.commits>(); r.commits.forEach((c) => porTarea.set(c.task, [...(porTarea.get(c.task) ?? []), c]));
    let ci = 0;
    for (const [tn, cs] of porTarea) {
      const b = barras.get(tid(tn)); const a0 = b?.a ?? inicio; const b0 = b?.b ?? ahora;
      cs.forEach((c, i) => {
        const x = fx(a0 + (b0 - a0) * ((i + 1) / (cs.length + 1))); const on = A.fsel === 'c:' + c.oid;
        if (b) svg += `<path class="f-link ${sel === tid(tn) ? 'hl' : ''}" d="M${x} ${fila(b.lane).y + 6}V${g.y - 7}"/>`;
        svg += `<g class="f-commit ${on ? 'sel' : ''}" data-act="fselc" data-k="c:${c.oid}" role="button" tabindex="0" aria-label="Commit ${c.oid.slice(0, 7)}"><circle cx="${x}" cy="${g.y}" r="6"/><circle class="f-commit-c" cx="${x}" cy="${g.y}" r="2.4"/><text x="${x}" y="${ci++ % 2 ? g.y - 11 : g.y + 19}" text-anchor="middle">${c.oid.slice(0, 7)}</text></g>`;
      });
    }
    const pr = r.pulls[0];
    if (pr) {
      const prx = Math.min(fx(ahora) - 96, 880); const onPR = A.fsel === 'pr:' + pr.number; const estadoPr = pr.state === 'MERGED' ? 'integrada' : pr.state === 'CLOSED' ? 'cerrada' : pr.isDraft ? 'borrador' : 'abierta';
      svg += `<g class="f-pr ${onPR ? 'sel' : ''}" data-act="fselc" data-k="pr:${pr.number}" role="button" tabindex="0" aria-label="PR #${pr.number}"><rect x="${prx}" y="${g.y - 11}" width="92" height="22" rx="11"/><text x="${prx + 46}" y="${g.y + 4}" text-anchor="middle">PR #${pr.number} · ${estadoPr}</text></g>`;
    }
  }
  svg += `<line class="f-now" x1="${fx(ahora)}" x2="${fx(ahora)}" y1="30" y2="${yFin}"/><g class="f-now-tag" transform="translate(${fx(ahora)} 30)"><rect x="-24" y="-12" width="48" height="16" rx="8"/><text y="0" text-anchor="middle">${hhmm(ahora)}</text></g>`;
  const defs = `<defs><pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="3" class="f-hatch"/></pattern>
    <pattern id="runhatch" width="8" height="10" patternUnits="userSpaceOnUse" patternTransform="skewX(-35)"><rect width="3" height="10" class="f-rh"/>${calm ? '' : '<animateTransform attributeName="patternTransform" type="translate" from="0 0" to="8 0" dur=".9s" repeatCount="indefinite" additive="sum"/>'}</pattern></defs>`;
  const fz = S.act.fz || 'fit';
  return `<div class="flow-wrap ${fz === 'fit' ? 'fit' : 'fixed'}" data-scroll="flow" id="flowwrap"><svg class="flow" viewBox="0 0 1000 ${alto}" style="${fz === 'fit' ? '' : `width:${1000 * fz}px`}" role="group" aria-label="Flujo del trabajo: tareas por agente, dependencias, decisiones y entrega">${defs}${svg}</svg></div>
    <div class="flow-legend"><div class="seg sm flow-zoom" role="radiogroup" aria-label="Escala del flujo">${([['fit', 'Ajustar'], [1, '100 %'], [1.5, '150 %']] as [string | number, string][]).map(([kk, l]) => `<button role="radio" aria-checked="${fz === kk}" tabindex="${fz === kk ? 0 : -1}" class="${fz === kk ? 'on' : ''}" data-act="flowzoom" data-k="flowzoom" data-v="${kk}">${l}</button>`).join('')}</div><button class="key sm" data-act="flownow" title="Centrar la línea de las ${hhmm(ahora)}">Ir a ahora</button><span>${window.stateShape('run')} En marcha</span><span>${window.stateShape('perm')} Te espera</span><span>${window.stateShape('block')} Bloqueada</span><span>${window.stateShape('done')} Cerrada</span><span class="fl-pencil">A lápiz · aún no ha pasado</span></div>`;
}

function renderFlowDetail() {
  const A = S.act; const k: string | null = A.fsel;
  const m = k ? modeloFlujo() : null;
  if (k && k.startsWith('c:') && m) {
    const oid = k.slice(2);
    for (const [rama, r] of m.ramas) {
      const c = r.commits.find((x) => x.oid === oid); if (!c) continue;
      const t = task(tid(c.task));
      return `<div class="detail-in"><div class="ktype">Commit · ${esc(rama)}</div><h2><span class="id mono">${esc(oid.slice(0, 7))}</span>${esc(c.subject)}</h2>
        <div class="d-sub"><span class="mono">${esc(oid)}</span></div>
        ${t ? `<div class="d-sect"><h4>Lo produjo</h4><div class="rel-list"><button class="row" data-act="fseltask" data-id="${t.id}">${window.taskShape(t)}<span class="mono" style="font-size:12px;color:var(--t2)">${t.id}</span><span class="lbl">${esc(t.title)}</span><span class="meta">${esc(t.state)}</span></button></div></div>` : ''}
        <div class="d-sect"><button class="btn sm" data-act="flowtochanges" data-sha="${esc(oid)}">${icon('commit')} Abrir en Cambios · sin checkout</button></div></div>`;
    }
  }
  if (k && k.startsWith('pr:') && m) {
    const n = Number(k.slice(3));
    for (const [rama, r] of m.ramas) {
      const pr = r.pulls.find((x) => x.number === n); if (!pr) continue;
      const [ok, mal, pend] = pr.checks ?? [0, 0, 0];
      return `<div class="detail-in"><div class="ktype">Entrega</div><h2><span class="id">PR #${pr.number}</span>${esc(pr.title ?? rama)}</h2>
        <div class="d-sub"><span>${esc(rama)} → ${esc(pr.base ?? 'main')}</span>${pr.head ? `<span class="mono">${esc(String(pr.head).slice(0, 7))}</span>` : ''}</div>
        <div class="d-sect"><h4>Comprobaciones</h4><div class="evi"><span class="lbl">Correctas</span><span class="num">${ok}</span><span class="src"></span><span class="lbl">Fallidas</span><span class="num">${mal}</span><span class="src"></span><span class="lbl">En curso</span><span class="num">${pend}</span><span class="src"></span></div></div>
        <div class="d-sect" style="display:flex;gap:6px">${pr.url ? `<button class="btn sm ghost" data-act="openurl" data-url="${esc(pr.url)}">Abrir en GitHub ${icon('ext')}</button>` : ''}</div></div>`;
    }
  }
  return window.renderTaskDetail(task(A.sel));
}

function vacio() {
  const d = datos.get(S.project); const nombre = PROJECTS.find((p) => p.id === S.project)?.name ?? '';
  const msg = !d || d.cargando ? 'Cargando el trabajo…' : d.error ? `No se pudo leer el trabajo: ${d.error}` : `Aún no hay tareas en ${nombre}.`;
  return `<div class="empty center" style="flex:1"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">${esc(msg)}</h3>${d && !d.cargando && !d.error ? `<p>El Project Manager convierte un objetivo en un plan de tareas con dependencias, agentes y evidencias. Aquí verás quién trabaja en cada una y qué te espera.</p><button class="btn sm" data-act="session" data-id="${idPm(S.project)}">${icon('person')} Hablar con el Project Manager</button>` : ''}</div>`;
}

// ——— Detalle de la tarea ————————————————————————————————————————————————————
function renderTaskDetail(t: any) {
  if (!t) return S.tasks.length ? '' : '';
  const raw = crudo(t.id); if (!raw) return '';
  const runs = corrRuns(S.project, raw.id); const ult = runs[runs.length - 1];
  const rowT = (d: any) => `<button class="row" data-act="seltask" data-id="${d.id}" style="min-height:28px">${window.taskShape(d)}<span class="mono" style="font-size:12px;color:var(--t2)">${d.id}</span><span class="lbl">${esc(d.title)}</span><span class="meta">${esc(d.state)}</span></button>`;
  const deps = t.deps.map((id: string) => task(id)).filter(Boolean).map(rowT).join('');
  const dependents = S.tasks.filter((x: any) => x.deps.includes(t.id)).map(rowT).join('');
  const habilita = S.tasks.filter((x: any) => x.deps.includes(t.id));
  let decide = '';
  const st = t.state;
  if (st === 'Pendiente de revisión') decide = `<div class="decide" role="group" aria-label="Aceptación de ${t.id}">
      <div style="font-size:13.5px"><b>${ult ? 'Ejecución terminada. ' : ''}La tarea espera revisión.</b></div>
      <div style="font-size:12.5px;color:var(--t2)">Aceptar registra la verificación y las pruebas${t.rev ? ` de <span class="mono">${esc(t.rev)}</span>` : ''}. Aceptar no integra la PR ni cierra la entrega.</div>
      <div class="acts"><button class="btn primary ${S.act.accepting === t.id ? 'pending' : ''}" data-act="accept" data-id="${t.id}" ${S.act.accepting === t.id ? 'disabled' : ''}>${S.act.accepting === t.id ? '<span class="spin"></span> Solicitando…' : 'Aceptar tarea'}</button><button class="btn" data-act="viewchanges">Revisar evidencia</button>${t.session ? `<button class="btn ghost" data-act="askfix" data-id="${t.id}">Pedir corrección</button>` : ''}</div></div>`;
  else if (st === 'Aceptada') decide = `<div class="decide">${icon('check')} <span>Aceptada · <span class="num">${hhmm(ms(raw.updatedAt))}</span>${habilita.length ? ` · ${lista(habilita.map((x: any) => x.id))} ya ${habilita.length > 1 ? 'pueden' : 'puede'} avanzar` : ''}.</span>${habilita[0] ? `<div class="acts"><button class="btn sm" data-act="seltask" data-id="${habilita[0].id}">Ver ${habilita[0].id}</button></div>` : ''}</div>`;
  else if (st === 'Esperando permiso') decide = `<div class="decide"><div><b>Esperando permiso</b> · ${esc(t.who)} solicita permiso para continuar.</div><div style="font-size:12.5px;color:var(--t2)">La decisión se toma en la tarjeta de la ejecución, con su destino a la vista.</div><div class="acts">${t.session ? `<button class="btn primary" data-act="session" data-id="${t.session}">Revisar permiso</button>` : ''}</div></div>`;
  else if (st === 'Bloqueada' && raw.waitingFor.length) decide = `<div class="decide">${icon('lock')} <span>Espera ${lista(raw.waitingFor.map(tid))}.</span><div class="acts"><button class="btn sm" data-act="seltask" data-id="${tid(raw.waitingFor[0])}">Ver ${tid(raw.waitingFor[0])}</button></div></div>`;
  else if (st === 'Preparada' || (st === 'En cola' && !ult)) decide = `<div class="decide"><div><b>${st === 'Preparada' ? 'Preparada.' : 'En cola.'}</b> La cola no se dispara sola.</div><div class="acts"><button class="btn primary ${S.act.starting === t.id ? 'pending' : ''}" data-act="starttask" data-id="${t.id}" ${S.act.starting === t.id ? 'disabled' : ''}>${S.act.starting === t.id ? '<span class="spin"></span> Iniciando…' : 'Iniciar ejecución'}</button></div></div>`;
  else if (st === 'Ejecutando' && ult) decide = `<div class="decide"><div><b>Ejecutando</b> · ejecución #${ult.id} · ${esc(AGENTE[ult.provider] ?? ult.provider)}</div><div class="acts">${t.session ? `<button class="btn" data-act="session" data-id="${t.session}">${icon('bench')} Ver la sesión</button>` : ''}<button class="btn ghost" data-act="stoprun" data-id="${t.id}" data-run="${ult.id}">Detener…</button></div></div>`;
  else if ((st === 'Fallida' || st === 'Interrumpida' || st === 'Pausada') && ult) decide = `<div class="decide"><div><b>${st === 'Fallida' ? 'La ejecución falló.' : st === 'Pausada' ? 'Pausada por cuota.' : 'Ejecución interrumpida.'}</b>${ult.error ? ` ${esc(ult.error)}` : ''}</div><div style="font-size:12.5px;color:var(--t2)">Ningún intento nuevo empieza hasta que lo pidas. Retomar conserva el trabajo hecho en #${ult.id}.</div><div class="acts"><button class="btn primary" data-act="starttask" data-id="${t.id}">${icon('play')} Retomar</button>${t.session ? `<button class="btn" data-act="session" data-id="${t.session}">Abrir la sesión</button>` : ''}</div></div>`;
  const pruebas = raw.tests === 'passed' ? 'Verificada' : raw.tests === 'failed' ? 'Fallida' : raw.tests === 'not_applicable' ? 'No aplica' : 'No ejecutada';
  const evid = [`<span class="lbl">${pruebas}</span><span>${esc(raw.verification || 'Sin verificación registrada')}</span><span class="src">${ult ? `#${ult.id} · ${hhmm(fin(ult) ?? ult.startedMs)}` : '—'}</span>`];
  for (const r of runs.slice().reverse()) if (r.result) evid.push(`<span class="lbl ${r === ult ? '' : 'old'}">Resultado</span><span class="${r === ult ? '' : 'old'}">${esc(r.result.length > 220 ? r.result.slice(0, 219) + '…' : r.result)}</span><span class="src">#${r.id}</span>`);
  const jev = ult?.routing ? `${ORIGEN[ult.routing.source] ?? ult.routing.source}${ult.routing.reason ? ` · «${ult.routing.reason}»` : ''} · ${hhmm(ult.dispatchedMs ?? ult.startedMs)}` : null;
  const memoria = ult?.memory?.length ? ult.memory : [];
  const prompt = raw.prompt || [raw.goal && `Objetivo: ${raw.goal}`, raw.criteria && `Criterio de aceptación: ${raw.criteria}`].filter(Boolean).join('\n');
  return `<div class="detail-in">
    <h2><span class="id">${t.id}</span>${esc(t.title)}</h2>
    <div class="d-sub"><span>${window.taskShape(t)} ${esc(st)}</span><span>${esc(t.role)} · ${esc(t.who)}</span>${t.run ? `<span>Ejecución ${t.run}</span>` : ''}${t.rev ? `<span class="mono">${esc(t.rev)}</span>` : ''}</div>
    ${decide}
    <div class="d-sect"><h4>Evidencias${ult ? ` <span>versión vigente: #${ult.id}</span>` : ''}</h4><div class="evi">${evid.join('')}</div></div>
    ${runs.length ? `<div class="d-sect"><h4>Intentos</h4><div class="evi">${runs.map((r) => `<span class="lbl">#${r.id}</span><span>${esc(RESULTADO[r.outcome] ?? r.outcome)}${r.durationMs != null ? ` · ${duracion(r.durationMs)}` : ''}${r.model ? ` · ${esc(r.model)}` : ''}</span><span class="src">${hhmm(r.startedMs)}</span>`).join('')}</div></div>` : ''}
    ${jev ? `<div class="d-sect"><h4>Decisión de Jev</h4><div style="font-size:12.5px">${S.set.jevRevoked ? 'Manual · Jev revocado. Las decisiones anteriores conservan su origen.' : esc(jev)}</div></div>` : ''}
    ${memoria.length ? `<div class="d-sect"><h4>Memoria usada</h4><div class="caps">${memoria.map((b: any) => `<span class="badge">${esc(b.title ?? b.name ?? b.id)}</span>`).join('')}</div></div>` : ''}
    ${prompt ? `<div class="d-sect"><h4>Prompt delegado</h4><div class="prompt-box">${esc(prompt)}</div></div>` : ''}
    ${deps ? `<div class="d-sect"><h4>Depende de</h4><div class="rel-list">${deps}</div></div>` : ''}
    ${dependents ? `<div class="d-sect"><h4>Habilita</h4><div class="rel-list">${dependents}</div></div>` : ''}
    ${t.session && S.sessions[t.session] ? `<div class="d-sect"><button class="btn sm" data-act="session" data-id="${t.session}">${icon('bench')} Abrir sesión «${esc(S.sessions[t.session].title)}»</button></div>` : ''}
  </div>`;
}

// ——— Lecturas, explorador y cabecera ——————————————————————————————————————————
function groupOf(t: any) {
  if (['Pendiente de revisión', 'Esperando permiso', 'Pausada', 'Fallida', 'Interrumpida'].includes(t.state)) return 'Requiere intervención';
  if (t.state === 'Ejecutando') return 'En curso';
  if (['Aceptada', 'Entregada', 'Cancelada'].includes(t.state)) return 'Cerradas';
  return 'En espera';
}
function subOf(t: any) { return t.sub; }
function taskShape(t: any) { return window.stateShape(formaTarea(t.state)); }

function filterTasks(id: string) {
  const enPlan = S.act.plan == null ? S.tasks : S.tasks.filter((t: any) => (S.act.plan === 'none' ? t.plan == null : t.plan === S.act.plan));
  if (id === 'interv') return enPlan.filter((t: any) => groupOf(t) === 'Requiere intervención');
  if (id === 'mias') return enPlan.filter((t: any) => t.state === 'Pendiente de revisión' || t.state === 'Aceptada');
  if (id === 'sesion') return enPlan.filter((t: any) => t.session && t.session === S.session);
  return enPlan;
}

function renderActExplorer() {
  const { planes } = plan();
  const ses = S.sessions[S.session];
  const views: [string, string, string][] = [['todo', 'Todo el trabajo', 'list'], ['interv', 'Requiere intervención', 'bell'], ['mias', 'Mis revisiones', 'review']];
  if (ses && (ses.project ?? ses.proj) === S.project && ses.kind !== 'pm') views.push(['sesion', ses.title, 'bench']);
  const p = PROJECTS.find((x) => x.id === S.project);
  const n = (pl: number | null) => S.tasks.filter((t: any) => t.plan === pl).length;
  return `<div class="exp-head"><span class="exp-title">Actividad</span></div>
  <div class="exp-scroll">
    <div class="exp-sect">Planes</div>
    ${planes.length ? planes.map((pl) => `<button class="row ${S.act.plan === pl.id ? 'sel' : ''}" data-act="actplan" data-id="${pl.id}">${icon('queue')}<span class="lbl">${esc(pl.title)}</span><span class="meta num">${pl.progress.done}/${pl.progress.total}</span></button>`).join('') : '<div class="row dim" style="cursor:default">' + icon('queue') + '<span class="lbl">Sin planes todavía</span></div>'}
    ${planes.length && n(null) ? `<button class="row ${S.act.plan === 'none' ? 'sel' : ''}" data-act="actplan" data-id="none">${icon('list')}<span class="lbl">Tareas sin plan</span><span class="meta num">${n(null)}</span></button>` : ''}
    <div class="exp-sect">Vistas guardadas</div>
    ${views.map(([id, nm, i]) => `<button class="row ${S.act.filter === id ? 'sel' : ''}" data-act="actfilter" data-id="${id}">${icon(i)}<span class="lbl">${esc(nm)}</span><span class="meta num">${filterTasks(id).length}</span></button>`).join('')}
    <div class="exp-sect">Ramas</div>
    ${p?.branch ? `<button class="row ${S.act.view === 'cambios' ? 'sel' : ''}" data-act="actview" data-v="cambios">${icon('branch')}<span class="lbl mono" style="font-size:12px">${esc(p.branch)}</span><span class="meta">${p.ci ? esc(p.ci) : ''}</span></button>` : '<div class="row dim" style="cursor:default">' + icon('branch') + '<span class="lbl">Sin repositorio Git</span></div>'}
  </div>`;
}

function renderActivity() {
  const A = S.act;
  const rep = A.view === 'trabajo'
    ? `<div class="seg" role="radiogroup" aria-label="Representación">${[['flujo', 'graph', 'Flujo'], ['lista', 'list', 'Lista'], ['crono', 'clock', 'Cronología']].map(([k, i, n]) => `<button role="radio" aria-checked="${A.rep === k}" class="${A.rep === k ? 'on' : ''}" data-act="actrep" data-r="${k}">${icon(i)}<span class="hide-narrow">${n}</span></button>`).join('')}</div>`
    : `<div class="seg" aria-label="Representación"><button class="${A.cview === 'archivos' ? 'on' : ''}" data-act="actcview" data-r="archivos">${icon('file')}<span class="hide-narrow">Archivos</span></button><button class="${A.cview === 'historial' ? 'on' : ''}" data-act="actcview" data-r="historial">${icon('commit')}<span class="hide-narrow">Historial</span></button></div>`;
  const ts = filterTasks('todo');
  const c = { run: ts.filter((t: any) => t.state === 'Ejecutando').length, you: ts.filter((t: any) => ['Pendiente de revisión', 'Esperando permiso'].includes(t.state)).length, wait: ts.filter((t: any) => ['Bloqueada', 'En cola', 'Preparada'].includes(t.state)).length, done: ts.filter((t: any) => ['Aceptada', 'Entregada'].includes(t.state)).length };
  const { sel } = plan(); const p = PROJECTS.find((x) => x.id === S.project);
  const titulo = sel ? sel.title : A.plan === 'none' ? 'Tareas sin plan' : `Trabajo en ${p?.name ?? ''}`;
  const sub = `${sel ? `Plan · ${sel.progress.done}/${sel.progress.total} cerradas` : `${ts.length} ${ts.length === 1 ? 'tarea' : 'tareas'}`} · Project Manager · ${A.filter === 'todo' ? 'todas las tareas' : esc(({ interv: 'requiere intervención', mias: 'mis revisiones', sesion: `sesión ${S.sessions[S.session]?.title ?? ''}` } as Record<string, string>)[A.filter] ?? '')}`;
  const head = `<div class="act-head">
    <div class="ttl"><b>${esc(titulo)}</b><span>${sub}</span></div>
    <div class="act-meter" aria-label="Estado del plan"><span>${window.stateShape('perm')}<b class="num">${c.you}</b> te esperan</span><span>${window.stateShape('run')}<b class="num">${c.run}</b> en marcha</span><span>${window.stateShape('block')}<b class="num">${c.wait}</b> en espera</span><span>${window.stateShape('done')}<b class="num">${c.done}</b> cerradas</span></div>
    <div class="seg" role="tablist" aria-label="Lectura"><button class="${A.view === 'trabajo' ? 'on' : ''}" data-act="actview" data-v="trabajo" role="tab" aria-selected="${A.view === 'trabajo'}">Trabajo</button><button class="${A.view === 'cambios' ? 'on' : ''}" data-act="actview" data-v="cambios" role="tab" aria-selected="${A.view === 'cambios'}">Cambios</button></div>
    ${rep}
  </div>`;
  if (A.view === 'trabajo' && !S.tasks.length) return `<div class="act">${head}<div class="split">${vacio()}</div></div>`;
  return `<div class="act">${head}${A.view === 'trabajo' ? window.renderWork() : window.renderChanges()}</div>`;
}

// ——— Acciones ———————————————————————————————————————————————————————————————
function edicion(t: Task, cambios: Partial<Task>) {
  return {
    id: t.id, parentId: t.parentId ?? null, title: t.title, goal: t.goal, criteria: t.criteria, priority: t.priority, risk: t.risk,
    status: t.status, verification: t.verification ?? '', tests: t.tests ?? null, dependencies: t.dependencies,
    planId: t.planId, prompt: t.prompt, agent: t.agent, role: t.role, ...cambios,
  } as any;
}

function aceptar(id: string) {
  const raw = crudo(id); const ruta = rutaDe(S.project); if (!raw || !ruta) return;
  const tests = raw.tests === 'passed' ? 'passed' : 'not_applicable';
  window.openSheet(`Aceptar ${id}`, `<p style="margin:0 0 10px;color:var(--t2);font-size:13px">Aceptar cierra la tarea con su evidencia. No integra la PR.</p>
    <div class="field" style="display:grid;gap:4px;margin-bottom:10px"><label for="accverif">Verificación</label><textarea id="accverif" rows="3" placeholder="Qué comprobaste y dónde">${esc(raw.verification ?? '')}</textarea></div>
    <div class="field" style="display:grid;gap:4px"><label for="acctests">Pruebas</label><select id="acctests"><option value="passed" ${tests === 'passed' ? 'selected' : ''}>En verde</option><option value="not_applicable" ${tests !== 'passed' ? 'selected' : ''}>No aplican</option></select></div>`,
  [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Aceptar tarea', primary: true, fn: () => {
    const verification = (document.getElementById('accverif') as HTMLTextAreaElement | null)?.value.trim() ?? '';
    const t = (document.getElementById('acctests') as HTMLSelectElement | null)?.value ?? 'not_applicable';
    if (!verification) { toast('Describe la verificación antes de aceptar'); return; }
    window.closeSheet(); S.act.accepting = id; render();
    tareasApi.save(ruta, edicion(raw, { status: 'done', verification, tests: t } as any)).then(() => {
      const libres = S.tasks.filter((x: any) => x.deps.includes(id)).map((x: any) => x.id);
      toast(`${id} aceptada${libres.length ? ` · ${lista(libres)} ya ${libres.length > 1 ? 'pueden' : 'puede'} avanzar` : ''}`);
      if (libres[0]) S._flashTask = libres[0];
    }, (err) => toast(`No se pudo aceptar: ${err}`)).finally(() => { S.act.accepting = null; void cargar(S.project); });
  } }]);
}

async function iniciar(id: string) {
  const raw = crudo(id); const ruta = rutaDe(S.project); if (!raw || !ruta) return;
  const ses = raw.sessions.find((s) => !s.closed);
  const prompt = raw.prompt || [raw.title, raw.goal && `Objetivo: ${raw.goal}`, raw.criteria && `Criterio de aceptación: ${raw.criteria}`].filter(Boolean).join('\n');
  S.act.starting = id; render();
  try {
    let n = ses?.id ?? null; let engine = ses?.engine ?? raw.agent ?? 'claude';
    if (n == null) {
      const creada = await sesionesApi.create(ruta, engine, raw.id);
      if (creada.notice) toast(creada.notice);
      n = creada.id; engine = creada.engine ?? engine;
      await sesionesApi.rename(n, raw.title.split(/\s+/).slice(0, 6).join(' ')).catch(() => {});
      await recargarCatalogo();
    }
    await sesionesApi.send(n, prompt, null, raw.id, [], engine);
    toast(`${id} en marcha · ${AGENTE[engine] ?? engine}`);
  } catch (err) { toast(`No se pudo iniciar ${id}: ${err}`); }
  S.act.starting = null; void cargar(S.project);
}

export function montarActividad() {
  S.tasks.splice(0, S.tasks.length);
  TIMELINE.splice(0, TIMELINE.length);
  S.act.sel = null; S.act.plan = null; S.act.rep = 'flujo';
  Object.assign(window, { renderFlow, renderFlowDetail, renderTaskDetail, groupOf, subOf, taskShape, filterTasks, renderActExplorer, renderActivity });
  window.countFilter = (id: string) => filterTasks(id).length;

  ACT.actplan = (el) => { const v = el.dataset.id === 'none' ? 'none' : Number(el.dataset.id); S.act.plan = S.act.plan === v ? null : v; S.act.view = 'trabajo'; render(); };
  ACT.accept = (el) => aceptar(el.dataset.id!);
  ACT.starttask = (el) => { void iniciar(el.dataset.id!); };
  ACT.stoprun = (el) => {
    const id = el.dataset.id!; const run = Number(el.dataset.run); const ruta = rutaDe(S.project); if (!ruta) return;
    window.openSheet(`Detener la ejecución #${run}`, `<p style="margin:0;font-size:13px">Detener cancela la ejecución #${run} de ${id}. La tarea y el trabajo hecho se conservan.</p>`,
      [{ l: 'Seguir ejecutando', fn: window.closeSheet }, { l: 'Detener ejecución', primary: true, fn: () => { window.closeSheet(); flowRuntime.cancelRun(ruta, run).then(() => toast(`Ejecución #${run} detenida`), (err) => toast(`No se pudo detener: ${err}`)).finally(() => cargar(S.project)); } }]);
  };
  ACT.askfix = (el) => {
    const t = task(el.dataset.id!); if (!t?.session) return;
    S.drafts[t.session] = `Antes de aceptar ${t.id}: `; S._focus = '#composer'; window.selectSession(t.session);
  };
  ACT.openurl = (el) => { const u = el.dataset.url; if (u) prApi.open(u).catch((err) => toast(`No se pudo abrir: ${err}`)); };
  const filtrar = ACT.actfilter;
  ACT.actfilter = (el) => { filtrar(el); };
  window.openTask = (id: string) => { S.act.view = 'trabajo'; S.act.rep = S.act.rep === 'crono' ? 'lista' : S.act.rep; S.act.sel = id; S.act.filter = 'todo'; S._flashTask = id; go('actividad'); };

  // Carga perezosa por proyecto y refresco al cambiar el runtime.
  alPintar(() => {
    const d = datos.get(S.project);
    if (!d) { void cargar(S.project); return; }
    if (S.tasks.length !== (d.flujo?.tasks.length ?? 0) || (S.tasks[0] && !d.flujo?.tasks.some((t) => tid(t.id) === S.tasks[0].id))) volcar(S.project);
  });
  void listen('tasks-changed', () => { datos.forEach((_, pid) => { if (pid !== S.project) datos.delete(pid); }); void cargar(S.project); }).catch(() => {});
  setInterval(() => { if (S.dest === 'actividad' && S.tasks.some((t: any) => t.state === 'Ejecutando')) { void cargar(S.project); } }, 15000);
}
