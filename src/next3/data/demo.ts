// Datos de demostración conectados: las notas de Brain citan mensajes del Workspace,
// el flujo usa los agentes reales, Larry recoge los commits de la sesión de permisos.
// Ningún componente importa este archivo: sólo el adaptador de backend.
import type { Agent, CanvasCard, CanvasEdge, CanvasGroup, Flow, Message, Note, Project, Run, Session, Task } from '../types';

const M = 60e3, H = 60 * M, D = 24 * H;
export const T0 = Date.now();

export const projects: Project[] = [
  { id: 'fil', name: 'filigranas-ide', path: '~/repositorios/filigranas-ide', branch: 'fix/lote-correcciones', seed: 7, hue: 236, status: 'Un permiso y un CI te esperan', next: 'Permisos persistentes · hoy', progress: .72 },
  { id: 'bit', name: 'Bitacola', path: '~/repositorios/bitacola', branch: 'main', seed: 31, hue: 28, status: 'Migrando notas a Brain', next: 'Lanzamiento beta · 12 dic', progress: .41 },
  { id: 'cal', name: 'calaix', path: '~/repositorios/calaix', branch: 'feat/exportar', seed: 113, hue: 150, status: 'En reposo desde hace 10 días', next: 'Sin hito', progress: .18 },
];

export const sessions: Session[] = [
  { id: 'h4', projectId: 'fil', title: 'Transformación H4', agent: 'Orquestador', model: 'claude-sonnet-5-5', state: 'running', updatedAt: T0 - 4 * M, context: ['docs/transformacion/h4', 'Brain · decisiones'] },
  { id: 'h4a', projectId: 'fil', parentId: 'h4', title: 'Coolify', agent: 'Programador', model: 'claude-sonnet-5-5', state: 'running', updatedAt: T0 - 1 * M, context: ['infra/coolify.yml'] },
  { id: 'h4b', projectId: 'fil', parentId: 'h4', title: 'Cloudflare', agent: 'Programador', model: 'claude-haiku-5-5', state: 'waiting', unread: 1, updatedAt: T0 - 6 * M, context: ['DNS · filigranas.dev'] },
  { id: 'h4c', projectId: 'fil', parentId: 'h4', title: 'Auditoría H4', agent: 'Auditor', model: 'claude-opus-5-5', state: 'done', unread: 2, updatedAt: T0 - 15 * M, context: ['diff h4'] },
  { id: 's1', projectId: 'fil', title: 'Permisos persistentes', agent: 'Programador', model: 'claude-sonnet-5-5', state: 'waiting', updatedAt: T0 - 2 * M, context: ['src-tauri/src/permisos.rs'] },
  { id: 's1a', projectId: 'fil', parentId: 's1', title: 'Pruebas con dos proyectos', agent: 'Tester', model: 'claude-haiku-5-5', state: 'done', updatedAt: T0 - 50 * M },
  { id: 's1b', projectId: 'fil', parentId: 's1', title: 'Revisión adversarial', agent: 'Auditor', model: 'claude-opus-5-5', state: 'done', updatedAt: T0 - 70 * M },
  { id: 's2', projectId: 'fil', title: 'Rediseño Next', agent: 'Planificador', model: 'claude-opus-5-5', state: 'running', updatedAt: T0 - 9 * M },
  { id: 's3', projectId: 'fil', title: 'Corrección de errores', agent: 'Tester', model: 'claude-haiku-5-5', state: 'error', updatedAt: T0 - 40 * M },
  { id: 's5', projectId: 'bit', title: 'Orquestador', agent: 'Orquestador', model: 'claude-sonnet-5-5', state: 'idle', updatedAt: T0 - 3 * H },
  { id: 's6', projectId: 'bit', title: 'Migración de notas a Brain', agent: 'Planificador', model: 'claude-opus-5-5', state: 'running', updatedAt: T0 - 12 * M },
  { id: 's6a', projectId: 'bit', parentId: 's6', title: 'Inventario del vault', agent: 'Documentador', model: 'claude-haiku-5-5', state: 'running', updatedAt: T0 - 3 * M },
  { id: 's7', projectId: 'cal', title: 'Exportar a PDF', agent: 'Programador', model: 'claude-sonnet-5-5', state: 'idle', updatedAt: T0 - 10 * D },
];

export const agents: Agent[] = [
  { id: 'orquestador', name: 'Orquestador', role: 'Reparte el trabajo', state: 'idle', model: 'claude-sonnet-5-5' },
  { id: 'planificador', name: 'Planificador', role: 'Plan y diseño', state: 'running', task: 'Índice de hitos para el hilo', projectId: 'fil', progress: .55, model: 'claude-opus-5-5' },
  { id: 'programador', name: 'Programador', role: 'Implementación', state: 'waiting', task: 'Espera permiso: migración 0042', projectId: 'fil', progress: .9, model: 'claude-sonnet-5-5' },
  { id: 'tester', name: 'Tester', role: 'Pruebas', state: 'error', task: 'CI · auditoria/estado-proyecto', projectId: 'fil', progress: .3, model: 'claude-haiku-5-5' },
  { id: 'auditor', name: 'Auditor', role: 'Revisión independiente', state: 'idle', model: 'claude-opus-5-5' },
  { id: 'jev', name: 'Jev', role: 'Asesora al Orquestador', state: 'idle', model: 'claude-opus-5-5' },
  { id: 'larry', name: 'Larry', role: 'Git y entrega', state: 'idle', model: 'claude-haiku-5-5' },
  { id: 'documentador', name: 'Documentador', role: 'Documentación e historia', state: 'running', task: 'Inventario de notas de Bitacola', projectId: 'bit', progress: .34, model: 'claude-haiku-5-5' },
];

const script: [Message['role'], string, string, Partial<Message>?][] = [
  ['user', 'Bilal', 'Los permisos que concedo a un agente se pierden al reiniciar. Quiero que se recuerden por proyecto, nunca de forma global.'],
  ['agent', 'Orquestador', 'El plan tiene cuatro tareas: esquema, persistencia, revocación y pruebas con dos proyectos. El Planificador diseña, el Programador construye y el Tester verifica.', { milestone: 'Plan' }],
  ['agent', 'Planificador', 'Propongo una tabla `permission_grants` con clave compuesta (project_path, tool, scope). La ruta es la registrada, no la del worktree, para que las sesiones paralelas compartan concesiones.', { tools: [
    { id: 't1', kind: 'read', label: 'src-tauri/src/permisos.rs', status: 'ok' },
    { id: 't2', kind: 'search', label: 'grep "allow_always"', detail: '7 coincidencias', status: 'ok' }], brainRef: 'n2' }],
  ['user', 'Bilal', '¿Qué pasa con los permisos ya concedidos en memoria?'],
  ['agent', 'Planificador', 'Se migran una vez al arrancar y se marcan con origen «sesión». No se promocionan a permanentes sin que tú lo confirmes.', { milestone: 'Decisión', brainRef: 'n1' }],
  ['user', 'Bilal', 'Vale. Adelante. Te dejo el boceto del diálogo y el registro del fallo.', { parts: [
    { kind: 'text', text: 'Vale. Adelante. Te dejo el boceto del diálogo' },
    { kind: 'file', name: 'dialogo-permiso-v3.png', type: 'image', size: '412 KB' },
    { kind: 'text', text: 'y el registro del fallo que vi ayer:' },
    { kind: 'file', name: 'crash-2026-12-07.log', type: 'code', size: '18 KB' }] }],
  ['agent', 'Programador', 'Creo la migración y el repositorio de concesiones.', { tools: [
    { id: 't3', kind: 'edit', label: 'src-tauri/migrations/0042_permission_grants.sql', status: 'ok', diff: { add: 18, del: 0 } },
    { id: 't4', kind: 'edit', label: 'src-tauri/src/permisos.rs', status: 'ok', diff: { add: 84, del: 12 } }] }],
  ['agent', 'Programador', 'Conecto el diario de permisos del frontend al nuevo comando `permission_grant_list`.', { tools: [
    { id: 't5', kind: 'edit', label: 'src/permissionJournal.ts', status: 'ok', diff: { add: 31, del: 4 } }] }],
  ['agent', 'Tester', 'Ejecuto la batería de pruebas.', { tools: [{ id: 't6', kind: 'run', label: 'cargo test permisos', status: 'failed', detail: '2 fallos de 19' }],
    error: { title: 'cargo test · 2 fallos', detail: 'grant_is_scoped_to_project: se esperaba 0 concesiones en calaix, hay 1.' } }],
  ['agent', 'Auditor', 'La concesión se filtra porque `scope = "*"` ignora project_path. Es un fallo de aislamiento; lo marco como bloqueante.', { milestone: 'Riesgo', brainRef: 'n5', thread: { id: 's1b', title: 'Revisión adversarial', agent: 'Auditor' } }],
  ['user', 'Bilal', 'Corrígelo y añade la prueba que lo habría detectado.'],
  ['agent', 'Programador', 'El comodín ahora sólo aplica dentro del proyecto. Añado la prueba con dos proyectos registrados.', { tools: [
    { id: 't7', kind: 'edit', label: 'src-tauri/src/permisos.rs', status: 'ok', diff: { add: 9, del: 3 } },
    { id: 't8', kind: 'edit', label: 'tests/permisos.test.ts', status: 'ok', diff: { add: 56, del: 0 } },
    { id: 't9', kind: 'run', label: 'cargo test permisos', status: 'ok', detail: '20 de 20' }] }],
  ['agent', 'Tester', 'Verde: 20/20 en Rust, 148/148 en `pnpm test`, typecheck limpio.', { milestone: 'Verificado', thread: { id: 's1a', title: 'Pruebas con dos proyectos', agent: 'Tester' } }],
  ['user', 'Bilal', 'Quiero ver cómo queda la revocación en Ajustes.'],
  ['agent', 'Planificador', 'La abro en Browser. Cada fila muestra herramienta, alcance y fecha; revocar es inmediato y deshacible durante 10 s.', { tools: [{ id: 't10', kind: 'browse', label: 'localhost:1420/ajustes/permisos', status: 'ok' }] }],
  ['user', 'Bilal', 'Bien. Sin texto explicativo en las filas, por favor.'],
  ['agent', 'Programador', 'Quitado. Para cerrar necesito ejecutar la migración en tu base local.', {
    permission: { id: 'p1', action: 'Ejecutar migración 0042', target: '~/.filigranas/permisos.db', risk: 'medium', status: 'pending' } }],
];

const THREADS: Record<string, Partial<Message>[]> = {
  h4: [
    { role: 'user', author: 'Bilal', text: 'Cierra H4: despliegue con Coolify, DNS en Cloudflare y auditoría antes de publicar.' },
    { role: 'agent', author: 'Orquestador', text: 'Lo reparto en tres hilos que avanzan en paralelo. Te aviso cuando alguno necesite una decisión.', milestone: 'Plan' },
    { role: 'agent', author: 'Orquestador', text: 'Despliegue del servicio en Coolify.', thread: { id: 'h4a', title: 'Coolify', agent: 'Programador' } },
    { role: 'agent', author: 'Orquestador', text: 'Registros DNS y certificados.', thread: { id: 'h4b', title: 'Cloudflare', agent: 'Programador' } },
    { role: 'agent', author: 'Orquestador', text: 'Revisión adversarial del diff de H4.', thread: { id: 'h4c', title: 'Auditoría H4', agent: 'Auditor' } },
    { role: 'agent', author: 'Orquestador', text: 'El Auditor ha terminado: APTO con dos notas. Cloudflare espera que elijas entre proxy completo o sólo DNS.', milestone: 'Decisión' },
  ],
  h4a: [
    { role: 'agent', author: 'Programador', text: 'Preparo `coolify.yml` con el servicio y la base de datos.', tools: [{ id: 'd1', kind: 'edit', label: 'infra/coolify.yml', status: 'ok', diff: { add: 64, del: 0 } }] },
    { role: 'agent', author: 'Programador', text: 'Construyendo la imagen en el contenedor de la sesión.', tools: [{ id: 'd2', kind: 'run', label: 'docker build -t filigranas-api .', status: 'running', detail: 'paso 7/12' }] },
  ],
  h4b: [
    { role: 'agent', author: 'Programador', text: 'He inventariado los registros actuales de filigranas.dev: 6 registros, ninguno con proxy.' },
    { role: 'agent', author: 'Programador', text: '¿Activo el proxy de Cloudflare (oculta la IP y añade caché) o lo dejo sólo como DNS? Con proxy, los webhooks de GitHub necesitan una regla extra.', milestone: 'Decisión' },
  ],
  h4c: [
    { role: 'agent', author: 'Auditor', text: 'Reviso el diff de H4: 14 archivos, foco en secretos y aislamiento.', tools: [{ id: 'j1', kind: 'read', label: 'infra/coolify.yml', status: 'ok' }, { id: 'j2', kind: 'search', label: 'grep -r "SECRET"', status: 'ok', detail: '0 en claro' }] },
    { role: 'agent', author: 'Auditor', text: 'APTO. Dos notas: el healthcheck no tiene timeout y el volumen de Postgres no tiene copia programada.', milestone: 'Veredicto' },
  ],
  s1a: [
    { role: 'agent', author: 'Tester', text: 'Creo dos proyectos registrados y concedo `Bash · cargo` sólo al primero.', tools: [{ id: 'p1', kind: 'edit', label: 'tests/permisos.test.ts', status: 'ok', diff: { add: 56, del: 0 } }] },
    { role: 'agent', author: 'Tester', text: 'Pasa: el segundo proyecto no ve la concesión. 20/20.', milestone: 'Verificado' },
  ],
  s1b: [
    { role: 'agent', author: 'Auditor', text: 'El comodín de alcance ignora project_path. Bloqueante.', error: { title: 'Fuga entre proyectos', detail: 'scope="*" concede en todos los proyectos registrados.' } },
    { role: 'agent', author: 'Auditor', text: 'Tras la corrección del Programador: APTO.', milestone: 'Veredicto' },
  ],
  s6a: [
    { role: 'agent', author: 'Documentador', text: 'Recorro el vault de Obsidian: 1 240 notas.', tools: [{ id: 'v1', kind: 'run', label: 'find vault -name "*.md"', status: 'ok', detail: '1 240' }] },
    { role: 'agent', author: 'Documentador', text: 'Detecto 312 enlaces rotos y 88 duplicadas. Sigo con las etiquetas.' },
  ],
};

export function messagesFor(sessionId: string): Message[] {
  if (sessionId === 's1') {
    const start = T0 - 2 * H;
    return script.map(([role, author, text, extra], i) => ({ id: 'm' + i, sessionId, role, author, text, at: start + i * 6 * M, ...extra }));
  }
  if (sessionId === 's3') return [
    { id: 's3a', sessionId, role: 'agent', author: 'Tester', at: T0 - 45 * M, text: 'El job `audit` de la PR #3 falla en GitHub Actions.', tools: [{ id: 'x', kind: 'run', label: 'gh run view 8812', status: 'failed', detail: 'exit 1' }],
      error: { title: 'auditoria/estado-proyecto · CI fallido', detail: 'cargo deny: licencia no permitida en crate «ring-compat 0.3».' } },
  ];
  if (sessionId === 's7') return [];
  const T = THREADS[sessionId]; if (T) return T.map((x, i) => ({ id: sessionId + '-' + i, sessionId, at: T0 - (T.length - i) * 7 * M, ...x }) as Message);
  return [
    { id: sessionId + 'a', sessionId, role: 'user', author: 'Bilal', at: T0 - 3 * H, text: 'Retomemos donde lo dejamos.' },
    { id: sessionId + 'b', sessionId, role: 'agent', author: 'Orquestador', at: T0 - 3 * H + M, text: 'Contexto cargado desde Brain. Hay dos tareas abiertas; empiezo por la primera.' },
  ];
}

const src = (messageId: string, author: string) => ({ sessionId: 's1', messageId, author });
export const notes: Note[] = [
  { id: 'n1', projectId: 'fil', title: 'Los permisos se recuerdan por proyecto, nunca globalmente', kind: 'decision', status: 'approved', tags: ['permisos', 'seguridad'], at: T0 - 90 * M, links: ['n2', 'n5', 'n3'], source: src('m4', 'Planificador'),
    body: 'Las concesiones persistidas se asocian a la ruta registrada del proyecto. Las heredadas de memoria se migran como «sesión» y nunca se promocionan sin confirmación.' },
  { id: 'n2', projectId: 'fil', title: 'Esquema permission_grants', kind: 'doc', status: 'verified', tags: ['permisos', 'sqlite'], at: T0 - 100 * M, links: ['n1', 'n4'], source: src('m2', 'Planificador'),
    body: 'Clave compuesta (project_path, tool, scope). Índice por project_path. Migración 0042.' },
  { id: 'n3', projectId: 'fil', title: 'Una sola instalación de Filigranas en macOS', kind: 'constraint', status: 'verified', tags: ['entorno'], at: T0 - 9 * D, links: ['n4'],
    body: 'Verificar con pruebas, navegador o modo desarrollo. Crear otra .app requiere autorización expresa.' },
  { id: 'n4', projectId: 'fil', title: 'Cada sesión trabaja en su propio worktree', kind: 'constraint', status: 'verified', tags: ['git', 'proceso'], at: T0 - 12 * D, links: ['n3', 'n9'],
    body: 'Desde la rama de integración. Entregar con rebase y push a fix/lote-correcciones; sin PR salvo petición.' },
  { id: 'n5', projectId: 'fil', title: 'Riesgo: comodín de alcance filtraba entre proyectos', kind: 'learning', status: 'verified', tags: ['permisos', 'seguridad', 'tests'], at: T0 - 70 * M, links: ['n1', 'n6'], source: src('m9', 'Auditor'),
    body: 'scope="*" ignoraba project_path. Toda regla con comodín necesita una prueba con dos proyectos registrados.' },
  { id: 'n6', projectId: 'fil', title: 'Probar siempre con dos proyectos', kind: 'requirement', status: 'approved', tags: ['tests'], at: T0 - 60 * M, links: ['n5'],
    body: 'Las pruebas de aislamiento crean dos proyectos y comprueban que nada cruza.' },
  { id: 'n7', projectId: 'fil', title: 'El hilo sustituye a la barra de desplazamiento', kind: 'idea', status: 'hypothesis', tags: ['workspace', 'ui'], at: T0 - 20 * M, links: ['n8'], source: { sessionId: 's2', messageId: 's2b', author: 'Planificador' },
    body: 'Si el hilo marca hitos y posición, la barra nativa sobra. Hay que medir si se echa de menos en conversaciones de más de 300 mensajes.' },
  { id: 'n8', projectId: 'fil', title: 'Contraluz VI como referencia visual', kind: 'reference', status: 'approved', tags: ['ui', 'marca'], at: T0 - 6 * D, links: ['n7'],
    body: 'Instrument Serif para títulos, Geist para texto, Geist Mono para rutas. AmbientField como luz de ventana.' },
  { id: 'n9', projectId: 'fil', title: 'Commits atómicos por unidad funcional', kind: 'constraint', status: 'verified', tags: ['git'], at: T0 - 20 * D, links: ['n4'],
    body: 'Conventional Commits, sin Co-authored-by, hooks activos. Publicar requiere autorización aparte.' },
  { id: 'n10', projectId: 'fil', title: 'Revocación deshacible durante 10 s', kind: 'idea', status: 'proposal', tags: ['permisos', 'ui'], at: T0 - 8 * M, links: ['n1'], source: src('m15', 'Planificador'),
    body: 'Propuesta del Planificador: revocar es inmediato y se puede deshacer durante 10 s desde la notificación.' },
  { id: 'n11', projectId: 'fil', title: 'cargo deny rechaza ring-compat', kind: 'learning', status: 'hypothesis', tags: ['ci', 'licencias'], at: T0 - 40 * M, links: ['n9'], source: { sessionId: 's3', messageId: 's3a', author: 'Tester' },
    body: 'Posible sustitución por ring 0.17. Pendiente de confirmar que no rompe la firma de builds.' },
  { id: 'n20', projectId: 'bit', title: 'Las notas antiguas conservan fecha y fuente', kind: 'decision', status: 'approved', tags: ['migración'], at: T0 - 2 * D, links: ['n21'], body: 'Al migrar de Obsidian, cada nota mantiene su fecha original y la ruta de origen.' },
  { id: 'n21', projectId: 'bit', title: 'Inventario del vault', kind: 'doc', status: 'proposal', tags: ['migración'], at: T0 - 12 * M, links: ['n20'], source: { sessionId: 's6', messageId: 's6b', author: 'Documentador' }, body: '1 240 notas, 312 con enlaces rotos, 88 duplicadas.' },
];

export const canvas: Record<string, { cards: CanvasCard[]; edges: CanvasEdge[]; groups: CanvasGroup[] }> = {
  fil: {
    groups: [
      { id: 'g1', label: 'Permisos', x: 40, y: 40, w: 760, h: 500 },
      { id: 'g2', label: 'Workspace', x: 880, y: 60, w: 560, h: 420 },
    ],
    cards: [
      { id: 'c1', noteId: 'n1', x: 80, y: 100, w: 250 },
      { id: 'c2', noteId: 'n5', x: 420, y: 90, w: 240 },
      { id: 'c3', tone: 'question', title: 'Pregunta abierta', text: '¿Debe Ajustes mostrar de qué conversación salió cada permiso?', x: 440, y: 330, w: 240, at: T0 - 30 * M },
      { id: 'c4', noteId: 'n10', x: 100, y: 330, w: 240 },
      { id: 'c5', tone: 'image', title: 'dialogo-permiso-v3.png', text: 'Boceto adjuntado en la conversación', x: 920, y: 300, w: 220, at: T0 - 80 * M },
      { id: 'c6', noteId: 'n7', x: 920, y: 110, w: 240 },
      { id: 'c7', noteId: 'n8', x: 1190, y: 160, w: 220 },
      { id: 'c8', tone: 'reference', title: 'docs/aceptacion-v1.md', text: 'Inventario de aceptación de flujos V1', x: 1190, y: 330, w: 220, at: T0 - 6 * D },
      { id: 'c9', noteId: 'n4', x: 120, y: 620, w: 240 },
      { id: 'c10', noteId: 'n11', x: 460, y: 620, w: 240 },
    ],
    edges: [{ from: 'c1', to: 'c2', label: 'motivó' }, { from: 'c2', to: 'c3' }, { from: 'c1', to: 'c4' }, { from: 'c6', to: 'c7' }, { from: 'c5', to: 'c6' }, { from: 'c9', to: 'c10', proposed: true, label: 'Planificador propone' }],
  },
  bit: { cards: [{ id: 'b1', noteId: 'n20', x: 120, y: 120, w: 260 }, { id: 'b2', noteId: 'n21', x: 480, y: 140, w: 240 }], edges: [{ from: 'b1', to: 'b2' }], groups: [] },
  cal: { cards: [], edges: [], groups: [] },
};

/** Tareas del plan de filigranas-ide para el Flow (cronología de Contraluz). Minutos relativos a T0. */
export const tasks: Task[] = [
  { id: 'T-10', title: 'Inventario de permisos', lane: 'planificador', start: -150, end: -132, state: 'done', deps: [], model: 'claude-haiku-5-5', sessionId: 's1', instructions: 'Localiza todos los puntos donde se conceden permisos.', tools: ['Read', 'Grep'], result: '7 rutas', evidence: [{ label: 'Rutas', state: 'ok', detail: '7 coincidencias de allow_always' }] },
  { id: 'T-11', title: 'Esquema permission_grants', lane: 'planificador', start: -130, end: -105, state: 'done', deps: ['T-10'], model: 'claude-opus-5-5', sessionId: 's1', instructions: 'Diseña la tabla y su migración.', tools: ['Read', 'Brain.propose'], result: 'Migración 0042', evidence: [{ label: 'Decisión en Brain', state: 'ok', detail: 'n1 · aprobada' }] },
  { id: 'T-12', title: 'Persistir concesiones', lane: 'programador', start: -104, end: -50, state: 'done', deps: ['T-11'], model: 'claude-sonnet-5-5', sessionId: 's1', instructions: 'Implementa GrantStore y conecta el diario de permisos.', tools: ['Edit', 'Bash'], result: '+198 −19', evidence: [{ label: 'cargo test permisos', state: 'ok', detail: '20/20 · r2' }, { label: 'cargo clippy', state: 'ok', detail: 'sin avisos' }] },
  { id: 'T-13', title: 'Pruebas con dos proyectos', lane: 'tester', start: -80, end: -50, state: 'done', deps: ['T-11'], model: 'claude-haiku-5-5', sessionId: 's1a', instructions: 'Demuestra que nada cruza entre proyectos.', tools: ['Bash'], result: '20/20', evidence: [{ label: 'grant_is_scoped_to_project', state: 'ok', detail: 'pasa tras la corrección' }] },
  { id: 'T-14', title: 'Revisión adversarial', lane: 'auditor', start: -70, end: -40, state: 'done', deps: ['T-12'], model: 'claude-opus-5-5', sessionId: 's1b', instructions: 'Aislamiento, seguridad y corrección.', tools: ['Read', 'Grep'], result: 'APTO', evidence: [{ label: 'Veredicto', state: 'ok', detail: 'APTO con 1 nota baja' }] },
  { id: 'T-15', title: 'Migración en base local', lane: 'programador', start: -30, state: 'blocked', deps: ['T-14', 'T-13'], model: 'claude-sonnet-5-5', sessionId: 's1', instructions: 'Ejecuta la migración 0042 sobre ~/.filigranas/permisos.db.', tools: ['Bash'], evidence: [{ label: 'Permiso', state: 'idle', detail: 'pendiente de tu autorización' }] },
  { id: 'T-16', title: 'Commits atómicos', lane: 'larry', start: 10, end: 25, state: 'idle', deps: ['T-15'], model: 'claude-haiku-5-5', instructions: 'Agrupa en commits por unidad funcional.', tools: ['git'], evidence: [] },
  { id: 'T-20', title: 'Despliegue Coolify', lane: 'programador', start: -45, state: 'running', deps: ['T-19'], model: 'claude-sonnet-5-5', sessionId: 'h4a', instructions: 'Servicio y base de datos en Coolify.', tools: ['Edit', 'Docker'], evidence: [{ label: 'docker build', state: 'idle', detail: 'paso 7/12' }] },
  { id: 'T-19', title: 'Plan H4', lane: 'planificador', start: -60, end: -48, state: 'done', deps: [], model: 'claude-sonnet-5-5', sessionId: 'h4', instructions: 'Prepara el plan de H4 y propone los hilos.', tools: ['Flow.write'], result: '3 hilos', evidence: [{ label: 'Plan', state: 'ok', detail: '3 hilos creados' }] },
  { id: 'T-21', title: 'DNS Cloudflare', lane: 'programador', start: -44, end: -12, state: 'waiting', deps: ['T-19'], model: 'claude-haiku-5-5', sessionId: 'h4b', instructions: 'Registros y certificados de filigranas.dev.', tools: ['cloudflare'], evidence: [{ label: 'Decisión', state: 'idle', detail: '¿Proxy completo o sólo DNS?' }] },
  { id: 'T-22', title: 'Auditoría H4', lane: 'auditor', start: -38, end: -15, state: 'done', deps: ['T-19'], model: 'claude-opus-5-5', sessionId: 'h4c', instructions: 'Revisión adversarial del diff.', tools: ['Read', 'Grep'], result: 'APTO · 2 notas', evidence: [{ label: 'Veredicto', state: 'ok', detail: 'APTO' }, { label: 'healthcheck sin timeout', state: 'bad', detail: 'nota' }] },
  { id: 'T-17', title: 'CI auditoria/estado', lane: 'tester', start: -45, end: -38, state: 'error', deps: [], model: 'claude-haiku-5-5', sessionId: 's3', instructions: 'Arreglar el job audit.', tools: ['gh'], evidence: [{ label: 'cargo deny', state: 'bad', detail: 'licencia de ring-compat 0.3' }] },
];

export const flows: Flow[] = [{
  id: 'f1', projectId: 'fil', name: 'Ciclo de cambio', version: 'v4',
  nodes: [
    { id: 'a', kind: 'trigger', label: 'Petición', x: 30, y: 160, instructions: 'Mensaje del usuario en el Workspace.' },
    { id: 'b', kind: 'agent', label: 'Planificar', agent: 'Planificador', model: 'claude-sonnet-5-5', x: 180, y: 160, instructions: 'Parte el encargo en tareas pequeñas con criterio de hecho verificable y propón el reparto.', tools: ['Brain.search', 'Flow.write'], context: ['Brain · decisiones', 'AGENTS.md'] },
    { id: 'c', kind: 'agent', label: 'Diseñar', agent: 'Planificador', model: 'claude-opus-5-5', x: 330, y: 160, instructions: 'Diseña modelo de datos, contratos y plan técnico. Registra decisiones en Brain como propuestas.', tools: ['Read', 'Grep', 'Brain.propose'], context: ['Brain · restricciones'] },
    { id: 'd', kind: 'parallel', label: 'En paralelo', x: 480, y: 160 },
    { id: 'e', kind: 'agent', label: 'Construir', agent: 'Programador', model: 'claude-sonnet-5-5', x: 630, y: 70, instructions: 'Implementa en el worktree de la sesión. No commitea.', tools: ['Edit', 'Bash', 'Contenedor'], context: ['Plan del Planificador'] },
    { id: 'f', kind: 'agent', label: 'Explorar', agent: 'Planificador', model: 'claude-haiku-5-5', x: 630, y: 250, instructions: 'Localiza código afectado y devuelve rutas condensadas.', tools: ['Read', 'Grep'] },
    { id: 'g', kind: 'validate', label: 'Verificar', agent: 'Tester', model: 'claude-haiku-5-5', x: 780, y: 160, instructions: 'Typecheck, tests, lint y CI. Tabla pasa/falla con salida.', tools: ['Bash', 'gh'], criteria: ['pnpm test verde', 'cargo test verde', 'tsc sin errores'] },
    { id: 'h', kind: 'condition', label: '¿Verde?', x: 930, y: 160 },
    { id: 'i', kind: 'agent', label: 'Revisar', agent: 'Auditor', model: 'claude-opus-5-5', x: 330, y: 420, instructions: 'Revisión adversarial: aislamiento, seguridad, corrección. Veredicto APTO / NO APTO.', tools: ['Read', 'Grep', 'Bash'], criteria: ['Veredicto APTO'] },
    { id: 'j', kind: 'loop', label: 'Reintentar ≤ 3', x: 930, y: 300 },
    { id: 'k', kind: 'human', label: 'Aprobación', x: 480, y: 420, instructions: 'Revisa el diff y el veredicto del Auditor.' },
    { id: 'l', kind: 'agent', label: 'Commits', agent: 'Larry', model: 'claude-haiku-5-5', x: 630, y: 420, instructions: 'Commits atómicos, Conventional Commits. Nunca push.', tools: ['git'] },
    { id: 'm', kind: 'output', label: 'Larry', x: 780, y: 420 },
  ],
  edges: [
    { from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'e' }, { from: 'd', to: 'f' },
    { from: 'e', to: 'g' }, { from: 'f', to: 'g' }, { from: 'g', to: 'h' }, { from: 'h', to: 'i', label: 'sí', kind: 'yes' },
    { from: 'h', to: 'j', label: 'no', kind: 'no' }, { from: 'j', to: 'e', kind: 'loop' }, { from: 'i', to: 'k' }, { from: 'k', to: 'l' }, { from: 'l', to: 'm' },
  ],
}];

export const runs: Run[] = [
  { id: 'r14', flowId: 'f1', n: 14, state: 'waiting', startedAt: T0 - 2 * H, steps: [
    { node: 'a', state: 'done', ms: 0 }, { node: 'b', state: 'done', ms: 48e3, output: '4 tareas en Flow' },
    { node: 'c', state: 'done', ms: 210e3, output: 'Esquema permission_grants · 2 propuestas a Brain' }, { node: 'd', state: 'done', ms: 0 },
    { node: 'e', state: 'done', ms: 620e3, output: '+198 −19 en 5 archivos' }, { node: 'f', state: 'done', ms: 80e3, output: '7 rutas' },
    { node: 'g', state: 'done', ms: 140e3, output: '2.º intento: 20/20 · 148/148' }, { node: 'h', state: 'done' },
    { node: 'j', state: 'done', output: '1 reintento' }, { node: 'i', state: 'done', ms: 300e3, output: 'APTO con 1 nota baja' },
    { node: 'k', state: 'blocked', output: 'Migración 0042 pendiente de permiso' }, { node: 'l', state: 'idle' }, { node: 'm', state: 'idle' }] },
  { id: 'r13', flowId: 'f1', n: 13, state: 'error', startedAt: T0 - 50 * M, steps: [
    { node: 'a', state: 'done' }, { node: 'b', state: 'done' }, { node: 'c', state: 'done' }, { node: 'd', state: 'done' },
    { node: 'e', state: 'done' }, { node: 'f', state: 'skipped' }, { node: 'g', state: 'error', output: 'CI: cargo deny · licencia' },
    { node: 'h', state: 'idle' }, { node: 'i', state: 'idle' }, { node: 'j', state: 'idle' }, { node: 'k', state: 'idle' }, { node: 'l', state: 'idle' }, { node: 'm', state: 'idle' }] },
  { id: 'r12', flowId: 'f1', n: 12, state: 'done', startedAt: T0 - 26 * H, steps: 'abcdefghijklm'.split('').map(n => ({ node: n, state: n === 'j' ? 'skipped' : 'done' as any })) },
];

export const commits = [
  { sha: 'a41c9e2', msg: 'feat(permisos): persiste concesiones por proyecto', files: 3, add: 133, del: 16, state: 'local' },
  { sha: '7be0d13', msg: 'fix(permisos): el comodín respeta project_path', files: 1, add: 9, del: 3, state: 'local' },
  { sha: 'c02fa88', msg: 'test(permisos): aislamiento con dos proyectos', files: 1, add: 56, del: 0, state: 'local' },
  { sha: 'f78e7fc', msg: 'Merge pull request #146 from sesion/transformacion-h2', files: 28, add: 1410, del: 902, state: 'pushed' },
  { sha: '9f2fcbc', msg: 'docs(h2): cierra G-H2 y consolida Contraluz VI', files: 6, add: 210, del: 44, state: 'pushed' },
];
export const changes = [
  { path: 'src-tauri/migrations/0042_permission_grants.sql', add: 18, del: 0, st: 'A' },
  { path: 'src-tauri/src/permisos.rs', add: 93, del: 15, st: 'M' },
  { path: 'src/permissionJournal.ts', add: 31, del: 4, st: 'M' },
  { path: 'tests/permisos.test.ts', add: 56, del: 0, st: 'A' },
  { path: 'src/ui/ajustes/Permisos.tsx', add: 22, del: 31, st: 'M' },
];
export const diff = `@@ -41,9 +41,15 @@ impl GrantStore {
     pub fn allows(&self, project: &Path, tool: &str) -> bool {
-        self.grants.iter().any(|g| g.tool == tool && (g.scope == "*"
-            || g.project == project))
+        self.grants.iter().any(|g| {
+            g.project == project
+                && g.tool == tool
+                && (g.scope == "*" || g.scope == tool)
+        })
     }

+    /// Concesiones heredadas de memoria: nunca permanentes sin confirmar.
+    pub fn migrate_session(&mut self, legacy: Vec<Grant>) {`;

export const prs = [
  { n: 147, title: 'Permisos persistentes por proyecto', branch: 'sesion/permisos', state: 'draft', checks: [['typecheck', 'ok'], ['test', 'ok'], ['audit', 'ok'], ['Auditor', 'ok']] },
  { n: 3, title: 'auditoria/estado-proyecto', branch: 'auditoria/estado-proyecto', state: 'open', checks: [['typecheck', 'ok'], ['test', 'ok'], ['audit', 'bad'], ['Auditor', 'idle']] },
  { n: 146, title: 'Transformación H2', branch: 'sesion/transformacion-h2', state: 'merged', checks: [['typecheck', 'ok'], ['test', 'ok'], ['audit', 'ok'], ['Auditor', 'ok']] },
];
export const releases = [
  { v: '0.9.0-beta.3', at: T0 - 3 * D, state: 'publicada', notes: 'Contraluz VI, Brain v2' },
  { v: '0.9.0-beta.4', at: T0 + 2 * D, state: 'preparando', notes: 'Permisos persistentes, hilo de conversación' },
];

export const artifacts = [
  { id: 'a1', name: 'Diálogo de permiso', kind: 'Componente', versions: ['v1', 'v2', 'v3'], updated: T0 - 30 * M, by: 'Planificador' },
  { id: 'a2', name: 'Ajustes · Permisos', kind: 'Pantalla', versions: ['v1', 'v2'], updated: T0 - 2 * H, by: 'Programador' },
  { id: 'a3', name: 'Inicio editorial', kind: 'Prototipo', versions: ['v1'], updated: T0 - D, by: 'Planificador' },
  { id: 'a4', name: 'Filigranas Next', kind: 'Sistema de diseño', versions: ['v1', 'v2'], updated: T0 - 5 * M, by: 'Bilal' },
];

export const containers = [
  { id: 'k1', projectId: 'fil', name: 'sesion-permisos', image: 'node:24-bookworm', state: 'running', cpu: [12, 18, 15, 40, 62, 38, 22, 19, 25, 31, 18, 14], mem: 612, memMax: 2048, ports: ['1420→1420'], uptime: '2 h 04 min' },
  { id: 'k2', projectId: 'fil', name: 'postgres-17', image: 'postgres:17-alpine', state: 'stopped', cpu: [], mem: 0, memMax: 1024, ports: ['5432'], uptime: '—' },
  { id: 'k3', projectId: 'fil', name: 'sandbox-jev', image: 'filigranas/sandbox:3', state: 'running', cpu: [4, 6, 5, 8, 30, 12, 6, 5, 4, 7, 9, 5], mem: 188, memMax: 512, ports: [], uptime: '41 min' },
  { id: 'k4', projectId: 'bit', name: 'bitacola-dev', image: 'node:24-bookworm', state: 'error', cpu: [], mem: 0, memMax: 2048, ports: ['5173'], uptime: 'salió con 137' },
];
export const logs = [
  '[14:02:11] vite v8.3.8 dev server running at http://localhost:1420',
  '[14:02:12] tauri: watching src-tauri for changes',
  '[14:31:40] cargo: Compiling filigranas v0.9.0',
  '[14:31:52] cargo: Finished dev [unoptimized] in 12.1s',
  '[14:32:03] warn  permisos: 1 concesión heredada marcada como «sesión»',
  '[14:40:18] test  permisos::grant_is_scoped_to_project ... ok',
  '[14:40:19] test  result: ok. 20 passed; 0 failed',
];

export const qaSteps = [
  { label: 'Abrir Ajustes · Permisos', state: 'ok' },
  { label: 'Hay 3 concesiones de filigranas-ide', state: 'ok' },
  { label: 'Ninguna concesión de calaix visible', state: 'ok' },
  { label: 'Revocar «Bash · cargo» y deshacer', state: 'ok' },
  { label: 'Captura comparada con la referencia', state: 'warn', detail: '0,8 % de píxeles distintos en la cabecera' },
  { label: 'Navegación por teclado completa', state: 'running' },
];

export const away = {
  since: T0 - 7 * H,
  text: [
    'Mientras no estabas, el ', { b: 'Programador' }, ' terminó la persistencia de permisos y el ', { b: 'Auditor' }, ' la dio por apta tras encontrar y cerrar una fuga entre proyectos. ',
    'Sólo falta tu permiso para la migración. En paralelo, el CI de ', { b: 'auditoria/estado' }, ' falló por una licencia, y el ', { b: 'Documentador' }, ' va por un tercio del inventario de Bitacola.',
  ] as (string | { b: string })[],
};
