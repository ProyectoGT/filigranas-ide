// Brain con el núcleo: los recuerdos del proyecto (y los globales), sus
// relaciones guardadas y las inferencias pendientes, con la biblioteca y el
// Atlas del Artifact. El Brain de otro proyecto se consulta en solo lectura (D05).
import { brain as brainApi, type BrainEntry, type BrainInference, type BrainKind, type BrainLink, type BrainLinkKind } from '../ipc';
import { alPintar, pintarPronto, trasPintar } from './ciclo';
import { hace } from './inicio';
import { M, idSesion, rutaDe } from './modelo';
import { crudo } from './actividad';

type Datos = { cargando: boolean; entradas: BrainEntry[]; validez: Map<number, string>; enlaces: BrainLink[]; inferencias: BrainInference[]; error?: string };
const datos = new Map<string, Datos>();

const TIPO: Record<BrainKind, string> = { decision: 'Decisión', fact: 'Hecho', preference: 'Preferencia', constraint: 'Restricción', evidence: 'Evidencia', outcome: 'Resultado' };
const PLURAL: Record<string, string> = { Todos: 'Todo', Decisión: 'Decisiones', Hecho: 'Hechos', Preferencia: 'Preferencias', Restricción: 'Restricciones', Evidencia: 'Evidencias', Resultado: 'Resultados' };
const TIPOS = ['Todos', 'Decisión', 'Hecho', 'Preferencia', 'Restricción', 'Evidencia', 'Resultado'];
const ICONO: Record<string, string> = { Decisión: 'check', Hecho: 'edit', Preferencia: 'person', Restricción: 'lock', Evidencia: 'bookmark', Resultado: 'file' };
const RELACION: Record<BrainLinkKind, [string, string]> = {
  depende: ['Depende de', 'Lo necesita'], refina: ['Refina', 'Refinado por'], sustituye: ['Sustituye a', 'Sustituido por'], contradice: ['Contradice', 'Contradicho por'], relacionado: ['Relacionado', 'Relacionado'],
};

const ms = (t: number) => (t < 1e12 ? t * 1000 : t);
const propio = () => S.brain.scope === 'propio';
const nombreDe = (pid: string) => PROJECTS.find((p) => p.id === pid)?.name ?? '';
const ambitoPid = () => (propio() ? S.project : S.brain.scope);

async function cargar(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return;
  datos.set(pid, { cargando: true, entradas: datos.get(pid)?.entradas ?? [], validez: datos.get(pid)?.validez ?? new Map(), enlaces: datos.get(pid)?.enlaces ?? [], inferencias: datos.get(pid)?.inferencias ?? [] });
  try {
    const grafo = await brainApi.graph({ query: null, project: ruta, kind: null, from: null, until: null, memoryOnly: true }).catch(() => null);
    const [entradas, enlaces, inferencias] = await Promise.all([
      brainApi.search(ruta, '', null), brainApi.links(ruta).catch(() => [] as BrainLink[]), pid === S.project ? brainApi.inferences(ruta).catch(() => [] as BrainInference[]) : Promise.resolve([] as BrainInference[]),
    ]);
    const validez = new Map<number, string>();
    for (const n of grafo?.nodes ?? []) if (n.validity && n.key.startsWith('m:')) validez.set(n.id, n.validity);
    datos.set(pid, { cargando: false, entradas, validez, enlaces, inferencias });
  } catch (err) { datos.set(pid, { ...datos.get(pid)!, cargando: false, error: String(err) }); }
  volcar();
  pintarPronto();
}

function estado(e: BrainEntry, d: Datos) {
  const v = d.validez.get(e.id!);
  if (v === 'sustituido' || d.enlaces.some((l) => l.kind === 'sustituye' && l.to === e.id)) return 'Sustituida';
  if (v === 'caducado' || (e.validUntil != null && ms(e.validUntil) <= Date.now())) return 'Archivada';
  return 'Vigente';
}

function cuandoBrain(t: number) {
  const d = new Date(ms(t)); const hoy = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === hoy.toDateString()) return `hoy, ${hm}`;
  const ayer = new Date(hoy); ayer.setDate(hoy.getDate() - 1);
  if (d.toDateString() === ayer.toDateString()) return `ayer, ${hm}`;
  return `${d.getDate()} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'][d.getMonth()]}`;
}

function origen(e: { source: string; sourceTask: number | null; global: boolean }) {
  const partes = [e.source?.trim() || 'Creado por ti'];
  if (e.sourceTask != null) partes.push(`T-${e.sourceTask}`);
  return partes.join(' · ');
}

/** Elementos con la forma de la biblioteca del Artifact. */
function elementos(pid: string) {
  const d = datos.get(pid); if (!d) return [];
  const rel = (id: number) => d.enlaces.filter((l) => l.from === id || l.to === id).map((l) => `m${l.from === id ? l.to : l.from}`);
  const vistos = d.entradas.map((e) => ({
    id: `m${e.id}`, raw: e, type: TIPO[e.kind] ?? e.kind, title: e.title, state: estado(e, d), approved: e.kind === 'decision' && estado(e, d) === 'Vigente',
    ver: `v${e.version ?? 1}`, from: origen(e), date: cuandoBrain(e.updated), body: (e.body || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    rel: rel(e.id!), url: /^https?:\/\//.test(e.source) ? e.source : undefined, global: e.global,
  }));
  const propuestas = d.inferencias.map((i) => ({
    id: `i${i.id}`, inf: i, type: TIPO[i.draft.kind] ?? i.draft.kind, title: i.draft.title, state: 'Propuesta', ver: '—', from: origen(i.draft) || 'Inferido por Filigranas',
    date: cuandoBrain(i.created), body: (i.draft.body || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean), rel: [] as string[],
  }));
  return [...propuestas, ...vistos];
}

function volcar() {
  const mios = elementos(S.project);
  const borrador = S.brainItems.find((b: any) => b.id === 'nuevo');
  S.brainItems.splice(0, S.brainItems.length, ...(borrador ? [borrador] : []), ...mios);
  if (!propio()) BRAIN_OTHER.splice(0, BRAIN_OTHER.length, ...elementos(S.brain.scope).filter((b: any) => !b.inf));
  const items = propio() ? S.brainItems : BRAIN_OTHER;
  if (!items.some((b: any) => b.id === S.brain.sel)) S.brain.sel = items[0]?.id ?? null;
}

const ESTADOS: Record<string, string[] | null> = { Vigentes: ['Vigente'], Propuestas: ['Propuesta'], Sustituidas: ['Sustituida'], Archivadas: ['Archivada'], Todas: null };
function brainList() {
  const B = S.brain; const items = propio() ? S.brainItems : BRAIN_OTHER;
  const q = B.q.trim().toLowerCase();
  return items.filter((b: any) => b.id === 'nuevo' || ((B.type === 'Todos' || b.type === B.type) && (!ESTADOS[B.state] || ESTADOS[B.state]!.includes(b.state)) && (!q || (b.title + ' ' + b.body.join(' ')).toLowerCase().includes(q))));
}

// ——— Vistas ——————————————————————————————————————————————————————————————————
function renderBrainExplorer() {
  const items = propio() ? S.brainItems : BRAIN_OTHER;
  const cnt = (t: string) => (t === 'Todos' ? items.length : items.filter((b: any) => b.type === t).length);
  const otros = PROJECTS.filter((p) => p.id !== S.project && rutaDe(p.id));
  return `<div class="exp-head"><span style="font-weight:600;font-size:14px;padding-left:4px">Brain</span></div>
  <div class="exp-scroll">
    <div class="exp-sect">Ámbito</div>
    <button class="row ${propio() ? 'sel' : ''}" data-act="bscope" data-s="propio">${ISO_SMALL}<span class="lbl">${esc(nombreDe(S.project))}</span><span class="meta">este proyecto</span></button>
    ${otros.map((p) => `<button class="row ${S.brain.scope === p.id ? 'sel' : ''}" data-act="bscope" data-s="${p.id}">${icon('lock')}<span class="lbl">${esc(p.name)}</span><span class="meta">solo lectura</span></button>`).join('')}
    <div class="exp-sect">Tipo</div>
    ${TIPOS.filter((t) => t === 'Todos' || cnt(t)).map((t) => `<button class="row ${S.brain.type === t ? 'sel' : ''}" data-act="btype" data-t="${t}"><span class="lbl">${PLURAL[t]}</span><span class="meta num">${cnt(t)}</span></button>`).join('')}
    <div class="exp-sect">Estado</div>
    ${Object.keys(ESTADOS).map((t) => `<button class="row ${S.brain.state === t ? 'sel' : ''}" data-act="bstate" data-t="${t}"><span class="lbl">${t}</span></button>`).join('')}
  </div>`;
}

function renderBrainDoc(b: any, ro: boolean) {
  if (!b) return '';
  const items = ro ? BRAIN_OTHER : S.brainItems;
  const d = datos.get(ro ? S.brain.scope : S.project);
  const n = b.raw?.id as number | undefined;
  const enlaces = n != null && d ? d.enlaces.filter((l) => l.from === n || l.to === n) : [];
  const rels = enlaces.map((l) => { const otro = items.find((x: any) => x.id === `m${l.from === n ? l.to : l.from}`); return otro ? { otro, que: RELACION[l.kind]?.[l.from === n ? 0 : 1] ?? l.kind } : null; }).filter(Boolean) as { otro: any; que: string }[];
  const sustituta = b.state === 'Sustituida' ? rels.find((r) => r.que === 'Sustituido por')?.otro : null;
  const editing = S.brain.editing === b.id;
  const ambito = ro ? `${esc(nombreDe(S.brain.scope))} · solo lectura` : b.global ? 'Global · todos los proyectos' : esc(nombreDe(S.project));
  const propuesta = b.state === 'Propuesta';
  return `<div class="kdoc paper">${b.approved ? `<span class="exl" title="Conocimiento aprobado">${window.EXLIBRIS ?? ''}</span>` : ''}
    <div class="ktype">${esc(b.type)} · ${esc(b.state)} · <span class="mono">${esc(b.ver)}</span>${b.approved ? ' · Versión aprobada' : ''}</div>
    ${editing && b.id === 'nuevo' ? `<div class="field" style="margin-bottom:8px"><input id="btitle" data-fid="btitle" value="" placeholder="Enunciado del recuerdo" aria-label="Enunciado" style="font-size:20px;font-weight:600"></div>` : `<h1>${esc(b.title)}</h1>`}
    ${sustituta ? `<div class="notice">${icon('info')}<div class="grow">Sustituida · no alimenta el contexto vigente.<small>La sustituye «${esc(sustituta.title)}».</small></div><button class="btn sm" data-act="bsel" data-id="${sustituta.id}">Ver vigente</button></div>` : ''}
    ${propuesta ? `<div class="decide" role="group" aria-label="Recuerdo propuesto"><div><b>Propuesta.</b> Filigranas lo infirió del trabajo; no alimenta el contexto hasta que lo apruebes.</div><div class="acts"><button class="btn primary" data-act="binfer" data-id="${b.id}" data-ok="1">Aprobar</button><button class="btn ghost" data-act="binfer" data-id="${b.id}" data-ok="0">Descartar</button></div></div>` : ''}
    ${editing ? `<div class="field"><textarea id="bedit" data-fid="bedit" style="min-height:140px;font-size:14px;line-height:1.5">${esc(b.body.join('\n\n'))}</textarea></div><div style="display:flex;gap:6px;margin-top:8px"><button class="btn sm primary" data-act="bsave" data-id="${b.id}">${b.id === 'nuevo' ? 'Guardar recuerdo' : `Guardar como ${esc(window.nextVer ? window.nextVer(b.ver) : b.ver)}`}</button><button class="btn sm ghost" data-act="bcancel">Cancelar</button>${b.id === 'nuevo' ? '' : `<span style="font-size:12px;color:var(--t2);align-self:center">La versión ${esc(b.ver)} se sustituye; el número sube para detectar cambios ajenos.</span>`}</div>`
      : `<div class="body">${b.body.map((p: string) => `<p>${esc(p)}</p>`).join('') || '<p class="muted">Sin contenido.</p>'}</div>`}
    <dl class="prov"><dt>Procedencia</dt><dd>${b.raw?.sourceTask != null ? `<button class="lnk" data-act="bfrom" data-id="${b.id}">${esc(b.from)}</button>` : esc(b.from)}</dd><dt>Versión</dt><dd class="mono">${esc(b.ver)}</dd><dt>Actualizado</dt><dd>${esc(b.date)}</dd><dt>Ámbito</dt><dd>${ambito}</dd>${b.url ? `<dt>Fuente</dt><dd class="mono">${esc(b.url)}</dd>` : ''}</dl>
    ${rels.length ? `<div class="d-sect"><h4>Relaciones</h4><div class="rel-list">${rels.map((r) => `<button class="row" data-act="bsel" data-id="${r.otro.id}">${icon('thread')}<span class="lbl">${esc(r.otro.title)}</span><span class="meta">${esc(r.que)}</span></button>`).join('')}</div></div>` : ''}
    ${b.id === 'nuevo' || propuesta ? '' : `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:20px">
      <button class="btn sm" data-act="bref" data-id="${b.id}" ${b.state === 'Sustituida' ? 'disabled title="Una versión sustituida no se referencia como vigente"' : ''}>${icon('at')} Referenciar en el compositor</button>
      <button class="btn sm ghost" data-act="copy" data-copy="ref" data-text="brain://${esc(nombreDe(ro ? S.brain.scope : S.project))}/${esc(b.raw?.id ?? '')}@${esc(b.ver)}">${icon('copy')} Copiar referencia</button>
      ${ro ? '' : `<button class="btn sm ghost" data-act="bedit" data-id="${b.id}">${icon('edit')} Editar</button><button class="btn sm ghost" data-act="barchive" data-id="${b.id}">${icon('archive')} ${b.state === 'Archivada' ? 'Desarchivar' : 'Archivar'}</button>`}
    </div>`}</div>`;
}

function renderLista() {
  const B = S.brain; const list = brainList(); const ro = !propio();
  const items = ro ? BRAIN_OTHER : S.brainItems;
  const sel = items.find((b: any) => b.id === B.sel) || list[0];
  const d = datos.get(ambitoPid());
  const vacio = !d || d.cargando ? `<div class="empty center"><p>Cargando Brain…</p></div>`
    : B.q ? `<div class="empty center" style="padding:40px 16px">${S.set.moth ? `<canvas class="moth" width="16" height="16" data-moth></canvas>` : ''}<h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Sin resultados para «${esc(B.q)}».</h3><p>Brain busca en títulos y contenido de ${ro ? esc(nombreDe(B.scope)) : 'este proyecto'}. Prueba otro término o cambia el estado.</p><button class="btn sm" data-act="bclear">Limpiar búsqueda</button></div>`
    : !items.length ? `<div class="empty center" style="padding:40px 16px"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Brain aún está vacío.</h3><p>Aquí quedan las decisiones, hechos y preferencias que el trabajo confirma. Los agentes los consultan antes de empezar.</p>${ro ? '' : `<button class="btn sm" data-act="bnew">${icon('plus')} Nota</button>`}</div>`
    : `<div class="empty center"><p>No hay elementos ${esc(B.state.toLowerCase())} de este tipo.</p></div>`;
  const left = `<div class="pane list" style="padding:6px 8px 24px" id="blist">${list.length ? list.map((b: any) => `<button class="krow ${sel && sel.id === b.id ? 'sel' : ''} ${b.state === 'Sustituida' ? 'superseded' : ''}" data-act="bsel" data-id="${b.id}" data-ctx="brain"><span>${icon(ICONO[b.type] ?? 'edit')}</span><span style="min-width:0"><span class="tt" style="display:block">${esc(b.title)}</span><span class="sb">${esc(b.type)} · ${esc(b.state)} · ${esc(b.from)}</span></span><span class="meta num" style="font-size:12px;color:var(--t3)">${esc(b.date)}</span></button>`).join('') : vacio}<span class="seam" id="seam" aria-hidden="true"></span></div>`;
  return `<div class="act">
    <div class="brain-search">${icon('search')}<input id="bq" data-fid="bq" value="${esc(B.q)}" placeholder="Buscar en ${ro ? `${esc(nombreDe(B.scope))} · solo lectura` : 'decisiones, hechos, preferencias y evidencias'}" aria-label="Buscar en Brain">
      <div class="seg">${ro ? '' : `<button data-act="bview" data-v="atlas">${icon('brain')}<span class="hide-narrow">Atlas</span></button>`}<button class="on" data-act="bview" data-v="lista">${icon('list')}<span class="hide-narrow">Lista</span></button></div>
      ${ro ? '' : `<button class="btn sm" data-act="bnew">${icon('plus')} Nota</button>`}</div>
    ${ro ? `<div class="scope-bar">${icon('lock')} Consultando el Brain de <b>${esc(nombreDe(B.scope))}</b> en solo lectura. Nada se copia al contexto de ${esc(nombreDe(S.project))}.</div>` : ''}
    <div class="split">${left}<div class="pane detail" data-scroll="bdetail">${sel ? renderBrainDoc(sel, ro) : ''}</div></div></div>`;
}

// ——— Atlas ——————————————————————————————————————————————————————————————————
function atlasNodes() {
  const B = S.brain; const list = brainList().filter((b: any) => b.id !== 'nuevo');
  const filtrado = B.q.trim() || B.type !== 'Todos' || !['Vigentes', 'Todas'].includes(B.state);
  const N: any[] = [];
  const add = (id: string, k: string, label: string, extra: any = {}) => N.push({ id, k, label, r: 0.6, ...extra });
  list.forEach((b: any) => { const k = b.type === 'Decisión' ? 'dec' : ['Evidencia', 'Resultado'].includes(b.type) ? 'art' : 'not'; add(b.id, k, b.title, { brain: b }); });
  const aristas: [string, string][] = [];
  const d = datos.get(S.project);
  for (const l of d?.enlaces ?? []) aristas.push([`m${l.from}`, `m${l.to}`]);
  const ctx = new Map<string, [string, string, string, any?]>();
  for (const b of S.brainItems as any[]) {
    const e = b.raw as BrainEntry | undefined; if (!e) continue;
    for (const tn of new Set([e.sourceTask, e.task].filter((x): x is number => x != null))) {
      const t = crudo(`T-${tn}`); const tid = `t:${tn}`;
      ctx.set(tid, [tid, 'fil', t ? `T-${tn} · ${t.title}` : `T-${tn}`]); aristas.push([b.id, tid]);
      for (const s of t?.sessions ?? []) {
        const sid = idSesion(s.id); ctx.set(sid, [sid, 'ses', S.sessions[sid]?.title ?? s.name]); aristas.push([tid, sid]);
        const prov = s.engine === 'agy' ? 'antigravity' : s.engine; const gid = `g:${prov}`;
        ctx.set(gid, [gid, 'age', ({ claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' } as Record<string, string>)[prov] ?? prov, { p: prov }]); aristas.push([sid, gid]);
      }
    }
  }
  ATLAS_EDGES.splice(0, ATLAS_EDGES.length, ...aristas.filter(([a, b], i) => aristas.findIndex(([x, y]) => x === a && y === b) === i));
  const shown = new Set(N.map((n) => n.id));
  for (const [id, k, l, ex] of ctx.values()) {
    if (!filtrado) { add(id, k, l, ex); continue; }
    if (ATLAS_EDGES.some(([x, y]) => (x === id && shown.has(y)) || (y === id && shown.has(x)))) add(id, k, l, { ...ex, ctx: true });
  }
  const ids = new Set(N.map((n) => n.id));
  N.forEach((n) => { n.deg = ATLAS_EDGES.filter(([x, y]) => (x === n.id && ids.has(y)) || (y === n.id && ids.has(x))).length; });
  ATLAS_SECT.forEach((sct: any) => {
    const ns = N.filter(n => n.k === sct.k).sort((a,b) => b.deg-a.deg);
    ns.forEach((n,i) => {
      n.ang = sct.a + (ns.length>1 ? (i/(ns.length-1)-.5)*54 : 0);
      n.r = Math.max(.38,.9-Math.min(n.deg,7)*.075)+(i%2?.05:-.02);
    });
  });
  return N;
}

function atlasSel(N: any[]) { const B = S.brain; const want = B.asel || B.sel; if (N.find((n) => n.id === want)) return want; const first = N.find((n) => n.brain) || N[0]; return first ? first.id : null; }

function renderAtlas() {
  const N = atlasNodes(); const W = 760, H = 560, cx = W / 2, cy = H / 2 + 6, R = 280;
  const selId = atlasSel(N); const nombre = nombreDe(S.project);
  const near = new Set([selId]); ATLAS_EDGES.forEach(([a, b]: [string, string]) => { if (a === selId) near.add(b); if (b === selId) near.add(a); });
  const P = Object.fromEntries(N.map((n) => [n.id, window.atlasPos(n, R, cx, cy)])); const nE = ATLAS_EDGES.filter(([a, b]: [string, string]) => P[a] && P[b]).length;
  if (!N.length) {
    const d = datos.get(S.project);
    const vacio = !d || d.cargando ? '<p>Cargando Brain…</p>' : (S.brainItems.length
      ? `<h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Ningún cuerpo con este filtro.</h3><p>Brain no tiene ${esc(S.brain.type.toLowerCase())} en estado ${esc(S.brain.state.toLowerCase())}.</p><button class="btn sm" data-act="bfiltreset">Ver todo lo vigente</button>`
      : `<h3 style="font-size:17px;font-family:var(--sans);font-weight:600">La carta de ${esc(nombre)} aún está en blanco.</h3><p>Cada decisión, hecho o evidencia confirmada aparece aquí, unida a las tareas, conversaciones y agentes de los que salió.</p><button class="btn sm" data-act="bnew">${icon('plus')} Nota</button>`);
    return `<div class="atlas-wrap"><div class="empty center" style="flex:1">${vacio}</div></div>`;
  }
  let svg = '';
  [0.42, 0.6, 0.78, 0.92].forEach((k, i) => { svg += `<ellipse class="at-orb ${i === 3 ? 'outer' : ''}" cx="${cx}" cy="${cy}" rx="${R * k}" ry="${R * k * 0.86}"/>`; });
  ATLAS_SECT.forEach((s: any)=>{ const a1 = (s.a-30)*Math.PI/180; svg += `<line class="at-mer" x1="${cx+Math.cos(a1)*R*.3}" y1="${cy+Math.sin(a1)*R*.3*.86}" x2="${cx+Math.cos(a1)*R*.98}" y2="${cy+Math.sin(a1)*R*.98*.86}"/>`;
    const a = s.a*Math.PI/180; const lx = cx+Math.cos(a)*R*1.03, ly = cy+Math.sin(a)*R*1.03*.86;
    svg += `<text class="at-sect" x="${lx}" y="${ly}" text-anchor="${Math.cos(a)>.3?'start':Math.cos(a)<-.3?'end':'middle'}">${esc(s.n.toUpperCase())}</text>`; });
  for (let i = 0; i < 72; i++) { const a = i * 5 * Math.PI / 180; const r1 = R * 0.92, r2 = R * (i % 6 ? 0.935 : 0.95); svg += `<line class="at-tick" x1="${cx + Math.cos(a) * r1}" y1="${cy + Math.sin(a) * r1 * 0.86}" x2="${cx + Math.cos(a) * r2}" y2="${cy + Math.sin(a) * r2 * 0.86}"/>`; }
  const sustituciones = new Set((datos.get(S.project)?.enlaces ?? []).filter((l) => l.kind === 'sustituye').map((l) => `m${l.from}|m${l.to}`));
  ATLAS_EDGES.forEach(([a, b]: [string, string]) => {
    if (!P[a] || !P[b]) return; const [x1, y1] = P[a], [x2, y2] = P[b]; const on = a === selId || b === selId;
    const mx = (x1 + x2) / 2 + (cx - (x1 + x2) / 2) * 0.45, my = (y1 + y2) / 2 + (cy - (y1 + y2) / 2) * 0.45;
    svg += `<path class="at-edge ${on ? 'hl' : ''} ${sustituciones.has(`${a}|${b}`) ? 'sup' : ''}" d="M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}"/>`;
  });
  N.forEach((n) => {
    const [x, y] = P[n.id]; const on = n.id === selId; const nb = near.has(n.id);
    const label = n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label; const right = x >= cx;
    const st = n.brain?.state; const approved = n.brain?.approved;
    svg += `<g class="at-node k-${n.k} ${n.ctx ? 'ctx' : ''} ${on ? 'sel' : ''} ${nb ? 'near' : ''} ${st === 'Sustituida' ? 'sup' : ''} ${st === 'Propuesta' ? 'prop' : ''}" data-act="asel" data-id="${n.id}" role="button" tabindex="0" aria-label="${esc(n.label)} · ${esc(ATLAS_SECT.find((s: any) => s.k === n.k)?.n ?? '')}">
      <title>${esc(n.label)}</title>${on ? `<circle class="at-halo" cx="${x}" cy="${y}" r="17"/><circle class="at-halo2" cx="${x}" cy="${y}" r="17" fill="url(#athatch)"/>` : ''}
      <circle class="at-hit" cx="${x}" cy="${y}" r="13"/>${window.atlasGlyph(n, x, y)}${approved ? `<circle class="at-seal" cx="${x + 7}" cy="${y - 7}" r="2.2"/>` : ''}
      <text class="at-l" x="${right ? x + 13 : x - 13}" y="${y + 4}" text-anchor="${right ? 'start' : 'end'}">${esc(label)}</text></g>`;
  });
  const centro = nombre.length > 12 ? nombre.slice(0, 11) + '…' : nombre;
  svg += `<g class="at-rose"><circle cx="${cx}" cy="${cy}" r="30"/><circle cx="${cx}" cy="${cy}" r="30" fill="url(#athatch)" class="at-rose-h"/><path d="M${cx} ${cy - 40}V${cy + 40}M${cx - 40} ${cy}H${cx + 40}"/><text x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(centro)}</text></g>`;
  return `<div class="atlas-wrap"><svg class="atlas" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Atlas de conocimiento de ${esc(nombre)}"><defs><pattern id="athatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><line x1="0" y1="0" x2="0" y2="3" class="at-h"/></pattern></defs>${svg}</svg>
    <div class="atlas-cap"><span class="serif-i">Carta de ${esc(nombre)}</span><span>· ${N.length} cuerpos · ${nE} hilos guardados · más hilos, más cerca del centro${S.brain.type !== 'Todos' || S.brain.state !== 'Vigentes' ? ` · filtro: ${esc(S.brain.type)} · ${esc(S.brain.state)}` : ''}${N.some((n) => n.ctx) ? ' · en cursiva, contexto relacionado' : ''}</span></div></div>`;
}

function renderAtlasCard(id: string) {
  const todos = atlasNodes(); const n = todos.find((x) => x.id === id); if (!n) return '';
  const links = ATLAS_EDGES.filter((e: string[]) => e.includes(id)).map((e: string[]) => (e[0] === id ? e[1] : e[0])).map((x: string) => todos.find((y) => y.id === x)).filter(Boolean);
  const KIND: Record<string, string> = { dec: 'Decisión', ses: 'Conversación', fil: 'Tarea', age: 'Agente', art: 'Evidencia', not: 'Nota' };
  let open = '';
  if (n.k === 'ses') open = `<button class="btn sm primary" data-act="session" data-id="${n.id}">${icon('bench')} Abrir conversación</button>`;
  else if (n.k === 'fil') open = `<button class="btn sm" data-act="seltaskw" data-id="T-${n.id.slice(2)}">${icon('activity')} Abrir en Actividad</button>`;
  else if (n.k === 'age') open = `<button class="btn sm" data-act="go" data-dest="actividad">${icon('activity')} Ver su trabajo en Actividad</button>`;
  return `<div class="kdoc paper atlas-card"><div class="ktype">${esc(KIND[n.k] ?? '')} · en el atlas</div>
    <div class="ac-h">${n.k === 'age' ? window.medal(n.p, null, 40) : ''}<h1>${esc(n.label)}</h1></div>
    <p class="ac-s">${links.length} ${links.length === 1 ? 'relación guardada' : 'relaciones guardadas'} en este proyecto.</p>
    ${links.length ? `<div class="d-sect"><h4>Relacionado con</h4><div class="rel-list">${links.map((l: any) => `<button class="row" data-act="asel" data-id="${l.id}"><span class="ac-k">${esc(KIND[l.k] ?? '')}</span><span class="lbl">${esc(l.label)}</span></button>`).join('')}</div></div>` : ''}
    <div style="display:flex;gap:6px;margin-top:18px;flex-wrap:wrap">${open}</div></div>`;
}

function renderBrain() {
  const B = S.brain;
  if (!datos.get(ambitoPid())) void cargar(ambitoPid());
  if (B.view !== 'atlas' || !propio()) return renderLista();
  const N = atlasNodes(); const selId = atlasSel(N);
  const brainSel = selId && S.brainItems.find((b: any) => b.id === selId); const nar = (S._L?.main || 1200) < 880;
  return `<div class="act">
    <div class="brain-search">${icon('search')}<input id="bq" data-fid="bq" value="${esc(B.q)}" placeholder="Buscar en decisiones, hechos, preferencias y evidencias" aria-label="Buscar en Brain">
      <div class="seg"><button class="on" data-act="bview" data-v="atlas">${icon('brain')}<span class="hide-narrow">Atlas</span></button><button data-act="bview" data-v="lista">${icon('list')}<span class="hide-narrow">Lista</span></button></div>
      <button class="btn sm" data-act="bnew">${icon('plus')} Nota</button></div>
    <div class="split atlassplit ${nar ? 'narrow' : ''} ${nar && B.card ? 'card' : ''}"><div class="pane atlaspane">${renderAtlas()}</div><div class="pane detail" data-scroll="bdetail" aria-label="Ficha">${nar ? `<div class="drawer-h"><button class="key sm" data-act="bdclose">${icon('x')} Cerrar ficha</button></div>` : ''}${!selId ? '<div class="empty center"><p>Nada seleccionado.</p></div>' : brainSel ? renderBrainDoc(brainSel, false) : renderAtlasCard(selId)}</div></div></div>`;
}

// ——— Acciones ———————————————————————————————————————————————————————————————
const item = (id: string) => (S.brainItems as any[]).find((b) => b.id === id) ?? (BRAIN_OTHER as any[]).find((b) => b.id === id);

async function guardar(b: any) {
  const ruta = rutaDe(S.project); if (!ruta) return;
  const texto = (document.getElementById('bedit') as HTMLTextAreaElement | null)?.value.trim() ?? '';
  if (b.id === 'nuevo') {
    const titulo = (document.getElementById('btitle') as HTMLInputElement | null)?.value.trim() || texto.split(/[.\n]/)[0].slice(0, 80);
    if (!titulo || !texto) { toast('Escribe el enunciado y el contenido'); return; }
    try {
      const id = await brainApi.save(ruta, { id: null, version: null, global: false, task: null, kind: 'fact', title: titulo, body: texto, source: 'Creada por ti', sourceTask: null, sourceRun: null, share: false, validUntil: null }, true);
      S.brainItems.splice(S.brainItems.findIndex((x: any) => x.id === 'nuevo'), 1);
      S.brain.editing = false; S.brain.sel = `m${id}`; toast('Recuerdo guardado');
    } catch (err) { toast(`No se pudo guardar: ${err}`); return; }
  } else {
    const e = b.raw as BrainEntry; const viejo = b.ver;
    try {
      await brainApi.save(ruta, { ...e, body: texto }, true);
      S.brain.editing = false; toast(`Guardado como v${(e.version ?? 1) + 1} · ${viejo} queda sustituida`);
    } catch (err) { toast(`No se pudo guardar: ${err}`); return; }
  }
  await cargar(S.project);
}

function referenciar(b: any) {
  const sid = S.sessions[S.session]?.project === S.project ? S.session : S.lastSession[S.project];
  if (!sid || !S.sessions[sid]) { toast('Abre una sesión de este proyecto para referenciarlo'); return; }
  const full = `brain://${nombreDe(propio() ? S.project : S.brain.scope)}/${b.raw?.id}@${b.ver} · ${b.title}`;
  (S.chipsBy[sid] = S.chipsBy[sid] || []).push({ label: 'Brain · ' + b.title, icon: 'brain', isNew: true, full, sel: b.body.join('\n\n') });
  toast(`Referencia añadida al borrador de «${S.sessions[sid].title}»`);
}

export function montarBrain() {
  S.brainItems.splice(0, S.brainItems.length); BRAIN_OTHER.splice(0, BRAIN_OTHER.length); ATLAS_EDGES.splice(0, ATLAS_EDGES.length);
  // Constelaciones del atlas con los tipos reales de Brain y su contexto.
  ATLAS_SECT.splice(0, ATLAS_SECT.length,
    { k: 'dec', n: 'Decisiones', a: -90 }, { k: 'ses', n: 'Conversaciones', a: -30 }, { k: 'fil', n: 'Tareas', a: 30 },
    { k: 'age', n: 'Agentes', a: 90 }, { k: 'art', n: 'Evidencias', a: 150 }, { k: 'not', n: 'Notas', a: 210 });
  S.brain.scope = 'propio'; S.brain.sel = null; S.brain.view = 'atlas';
  Object.assign(window, { brainList, renderBrainExplorer, renderBrainDoc, renderBrain, renderAtlas, renderAtlasCard, atlasNodes, atlasSel });

  ACT.bscope = (el) => { S.brain.scope = el.dataset.s; S.brain.selEdge = null; S.brain.asel = null; S.brain.editing = false; if (!propio()) S.brain.view = 'lista'; const pid = ambitoPid(); if (datos.get(pid)) volcar(); else void cargar(pid); render(); };
  ACT.bnew = () => {
    if (!S.brainItems.some((b: any) => b.id === 'nuevo')) S.brainItems.unshift({ id: 'nuevo', type: 'Hecho', title: 'Nota sin título', state: 'Vigente', ver: 'v1', from: 'Creada por ti', date: 'ahora', body: [''], rel: [] });
    S.brain.sel = 'nuevo'; S.brain.asel = null; S.brain.editing = 'nuevo'; S.brain.type = 'Todos'; S.brain.state = 'Vigentes'; S.brain.view = 'lista'; S._focus = '#btitle'; render();
  };
  ACT.bcancel = () => { const i = S.brainItems.findIndex((b: any) => b.id === 'nuevo'); if (i >= 0) { S.brainItems.splice(i, 1); S.brain.sel = S.brainItems[0]?.id ?? null; } S.brain.editing = false; render(); };
  ACT.bsave = (el) => { const b = item(el.dataset.id!); if (b) void guardar(b); };
  ACT.barchive = (el) => {
    const b = item(el.dataset.id!); const ruta = rutaDe(S.project); if (!b?.raw || !ruta) return;
    const e = b.raw as BrainEntry; const archivar = b.state !== 'Archivada';
    brainApi.save(ruta, { ...e, validUntil: archivar ? Math.floor(Date.now() / 1000) : null }, true).then(async () => {
      await cargar(S.project);
      toast(archivar ? 'Archivada · deja de alimentar el contexto' : 'Desarchivada', (archivar ? () => {
        const nuevo = (datos.get(S.project)?.entradas ?? []).find((x) => x.id === e.id);
        if (nuevo) void brainApi.save(ruta, { ...nuevo, validUntil: null }, true).then(() => cargar(S.project));
      } : undefined) as any);
    }, (err) => toast(`No se pudo archivar: ${err}`));
  };
  ACT.binfer = (el) => {
    const b = item(el.dataset.id!); const ruta = rutaDe(S.project); if (!b?.inf || !ruta) return;
    const ok = el.dataset.ok === '1';
    brainApi.decide(ruta, b.inf.id, ok, ok ? true : undefined).then((id) => { toast(ok ? 'Aprobado · ya alimenta el contexto' : 'Propuesta descartada'); if (ok && id != null) S.brain.sel = `m${id}`; return cargar(S.project); }, (err) => toast(`No se pudo decidir: ${err}`));
  };
  ACT.bref = (el) => { const b = item(el.dataset.id!); if (b) referenciar(b); };
  ACT.bfrom = (el) => { const b = item(el.dataset.id!); const t = b?.raw?.sourceTask; if (t != null) window.openTask(`T-${t}`); else toast('El origen no está en este equipo'); };
  ACT.asel = (el) => { const id = el.dataset.id!; S.brain.asel = id; S.brain.card = true; if (S.brainItems.find((b: any) => b.id === id)) S.brain.sel = id; render(); };

  // El Artifact guarda `go` dentro de su módulo. Observar el cambio de destino
  // cubre por igual botones, atajos, paleta y enlaces internos.
  let destino = S.dest;
  Object.defineProperty(S, 'dest', {
    configurable: true, enumerable: true,
    get: () => destino,
    set: (nuevo: string) => {
      const entrar = nuevo === 'brain' && destino !== 'brain';
      destino = nuevo;
      if (!entrar) return;
      S.brain.scope = 'propio'; S.brain.sel = null;
      const pid = S.project;
      if (pid && datos.get(pid)) volcar();
      else if (pid) void cargar(pid);
    },
  });

  window.addEventListener('filigranas:catalogo', () => { datos.delete(S.project); });
  // La miga del Artifact nombra un proyecto fijo para el ámbito ajeno.
  trasPintar(() => {
    if (S.dest !== 'brain') return;
    const b = document.querySelector('.crumb b');
    const n = nombreDe(ambitoPid()); if (b && n && b.textContent !== n) b.textContent = n;
  });

  // H2 / HALL-019: eliminado listener duplicado de `filigranas:catalogo` (ya registrado en línea 353).
  // Al cambiar de proyecto, el ámbito vuelve al propio y se recarga. La paleta
  // del guion abre los recuerdos con el ámbito fijo del Artifact ('filigranas').
  let ultimo: string | null = null;
  alPintar(() => {
    if (S.brain.scope === 'filigranas') S.brain.scope = 'propio';
    if (ultimo !== S.project) { ultimo = S.project; if (!propio()) S.brain.scope = 'propio'; if (datos.get(S.project)) volcar(); }
  });
  // Menú contextual de un recuerdo: referencia con el proyecto real y archivo solo en el ámbito propio.
  document.addEventListener('contextmenu', (e) => {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-ctx="brain"]'); if (!el) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const b = item(el.dataset.id!); if (!b) return; const ro = !propio();
    window.openMenu(null, [
      { l: 'Abrir', i: 'brain', fn: () => { S.brain.sel = b.id; render(); } },
      { l: 'Referenciar en el compositor', i: 'at', disabled: b.state === 'Sustituida', why: b.state === 'Sustituida' ? 'Versión sustituida' : '', fn: () => referenciar(b) },
      { l: 'Copiar referencia', i: 'copy', fn: () => window.copyText(`brain://${nombreDe(ambitoPid())}/${b.raw?.id ?? b.id}@${b.ver}`) },
      { sep: true },
      { l: b.state === 'Archivada' ? 'Desarchivar' : 'Archivar', i: 'archive', disabled: ro || !!b.inf, why: ro ? 'Solo lectura' : b.inf ? 'Aún es una propuesta' : '', fn: () => ACT.barchive({ dataset: { id: b.id } } as any, e) },
    ], { x: e.clientX, y: e.clientY });
  }, true);
  void M; void hace;
}
