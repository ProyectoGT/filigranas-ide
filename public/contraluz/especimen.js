/* ——— Datos ficticios del espécimen. Ninguno procede de un proveedor, de GitHub ni del repositorio real. ——— */
const ICONS = {
  home:'<path d="M3 8.5 10 3l7 5.5V16a1 1 0 0 1-1 1h-3.5v-5h-5v5H4a1 1 0 0 1-1-1z"/>',
  bench:'<rect x="3" y="4" width="14" height="10.5" rx="2"/><path d="M7 17.5h6M8 8h5M8 11h3"/>',
  activity:'<circle cx="5" cy="5" r="1.8"/><circle cx="5" cy="15" r="1.8"/><circle cx="15" cy="10" r="1.8"/><path d="M5 6.8v6.4M6.6 5.8C10 6.5 13 7.6 13.4 8.6M6.6 14.2c3.4-.7 6.4-1.8 6.8-2.8"/>',
  brain:'<path d="M5 4.5h10M5 10h10M5 15.5h6"/><circle cx="15.5" cy="15.5" r="1.6"/><path d="M3 3v14"/>',
  gear:'<circle cx="10" cy="10" r="2.6"/><path d="M10 2.8v2M10 15.2v2M17.2 10h-2M4.8 10h-2M15.1 4.9l-1.4 1.4M6.3 13.7l-1.4 1.4M15.1 15.1l-1.4-1.4M6.3 6.3 4.9 4.9"/>',
  search:'<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5"/>',
  bell:'<path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1.2 1.5H2.8z"/><path d="M6.5 14.5a1.6 1.6 0 0 0 3 0"/>',
  plus:'<path d="M8 3v10M3 8h10"/>', x:'<path d="m4 4 8 8M12 4l-8 8"/>',
  chev:'<path d="m6 4 4 4-4 4"/>', chevd:'<path d="m4 6 4 4 4-4"/>', chevl:'<path d="m10 4-4 4 4 4"/>',
  more:'<circle cx="3.5" cy="8" r=".6"/><circle cx="8" cy="8" r=".6"/><circle cx="12.5" cy="8" r=".6"/>',
  file:'<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>', folder:'<path d="M2.5 4.5h4l1.5 1.5h5.5v7h-11z"/>',
  term:'<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="m5 6.5 2 1.5-2 1.5M8.5 10H11"/>',
  studio:'<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 10.5 6 7l3 3 1.5-1.5 3 3"/><circle cx="10.5" cy="5.5" r="1"/>',
  globe:'<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.8 2 1.8 9 0 11M8 2.5c-1.8 2-1.8 9 0 11"/>',
  box:'<path d="m8 2 5.5 3v6L8 14l-5.5-3V5z"/><path d="M2.5 5 8 8l5.5-3M8 8v6"/>',
  eye:'<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  diff:'<path d="M5 2.5v7M2 6h6M10 9.5h5"/><rect x="2" y="11" width="12" height="2.5" rx=".5" opacity=".0"/><path d="M10 3.5h3.5v3"/>',
  review:'<path d="M3 2.5h7l3 3v8H3z"/><path d="m5.5 9 1.8 1.8L10.5 7"/>',
  branch:'<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/>',
  commit:'<circle cx="8" cy="8" r="2.5"/><path d="M1.5 8h4M10.5 8h4"/>',
  pr:'<circle cx="4" cy="3.5" r="1.5"/><circle cx="4" cy="12.5" r="1.5"/><circle cx="12" cy="12.5" r="1.5"/><path d="M4 5v6M12 11V6.5a2 2 0 0 0-2-2H7.5M9 3l-1.5 1.5L9 6"/>',
  check:'<path d="m3.5 8.5 3 3 6-7"/>', warn:'<path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.3v.2"/>',
  lock:'<rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  shield:'<path d="M8 2 13 4v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z"/>',
  play:'<path d="M5 3.5v9l7-4.5z"/>', pause:'<path d="M5.5 3.5v9M10.5 3.5v9"/>', stop:'<rect x="4" y="4" width="8" height="8" rx="1"/>',
  up:'<path d="M8 13V3.5M4 7l4-4 4 4"/>', at:'<circle cx="8" cy="8" r="2.5"/><path d="M10.5 8v1a1.8 1.8 0 0 0 3.5 0V8a6 6 0 1 0-2.5 4.9"/>',
  slash:'<path d="m10.5 2.5-5 11"/>', needle:'<path d="M13.5 2.5 4 12l-1.5 1.5"/><path d="M11 3.5c.8-.8 2.2.6 1.4 1.4"/><path d="M4 12c1.5 1 3 .5 4-1 1.2-1.8 3-1.5 4 0"/>',
  expand:'<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/>', collapse:'<path d="M13 3 9 7M9 3.5V7h3.5M3 13l4-4M7 12.5V9H3.5"/>',
  sidebar:'<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6 3v10"/>', lens:'<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M10 3v10"/>',
  copy:'<rect x="5" y="5" width="8.5" height="8.5" rx="1.2"/><path d="M3 10.5V3.5a1 1 0 0 1 1-1h7"/>',
  ext:'<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4"/>', refresh:'<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/>',
  list:'<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.8" cy="4" r=".5"/><circle cx="2.8" cy="8" r=".5"/><circle cx="2.8" cy="12" r=".5"/>',
  graph:'<circle cx="3.5" cy="8" r="1.6"/><circle cx="12.5" cy="3.5" r="1.6"/><circle cx="12.5" cy="12.5" r="1.6"/><path d="M5 7.3 11 4.2M5 8.7l6 3.1"/>',
  clock:'<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>', filter:'<path d="M2.5 3.5h11L9 9v4l-2-1V9z"/>',
  sun:'<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/>',
  moon:'<path d="M13 9.5A5.5 5.5 0 0 1 6.5 3 5.5 5.5 0 1 0 13 9.5z"/>',
  wave:'<path d="M1.5 8c1.5-2 3-2 4.5 0s3 2 4.5 0 3-2 4 0"/>', focus:'<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/>',
  thread:'<path d="M2 12c3 0 3-8 6-8s3 8 6 8"/>', key:'<circle cx="5" cy="10.5" r="2.5"/><path d="m7 9 6.5-6.5M11 5l1.5 1.5"/>',
  person:'<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.8-2.5 2.6-3.5 5-3.5s4.2 1 5 3.5"/>', puzzle:'<path d="M3 5.5h3V4a1.5 1.5 0 0 1 3 0v1.5h3v3h-1.5a1.5 1.5 0 0 0 0 3H12v2H3v-3h1.5a1.5 1.5 0 0 0 0-3H3z"/>',
  keyboard:'<rect x="1.5" y="4" width="13" height="8" rx="1.2"/><path d="M4 6.5h.5M6.5 6.5H7M9 6.5h.5M11.5 6.5h.5M5 9.5h6"/>', pulse:'<path d="M1.5 8.5h3l1.5-4 2.5 7 1.5-3h4.5"/>',
  info:'<circle cx="8" cy="8" r="5.5"/><path d="M8 7.2v3.6M8 5.2v.1"/>', archive:'<rect x="2" y="3" width="12" height="3" rx=".5"/><path d="M3 6v7h10V6M6.5 8.5h3"/>',
  trash:'<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9"/>', edit:'<path d="M10.5 2.5l3 3L6 13H3v-3z"/>',
  offline:'<path d="M2 2l12 12M5.5 7.2A5 5 0 0 1 8 6.5M2.5 5.8A8 8 0 0 1 5 4.3M8 12.5v.1M10.2 9.6a3.5 3.5 0 0 0-4.4 0M13.5 5.8a8 8 0 0 0-5-2.3"/>',
  queue:'<path d="M3 4h10M3 8h10M3 12h6"/>', region:'<path d="M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11"/>', compare:'<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M8 1.5v13"/>',
  back:'<path d="M13 8H3.5M7 4.5 3.5 8 7 11.5"/>', fwd:'<path d="M3 8h9.5M9 4.5l3.5 3.5L9 11.5"/>', bookmark:'<path d="M4.5 2.5h7v11L8 11l-3.5 2.5z"/>',
};
function icon(n, cls){ return `<svg class="i ${cls||''}" viewBox="0 0 ${['home','bench','activity','brain','gear'].includes(n)?20:16} ${['home','bench','activity','brain','gear'].includes(n)?20:16}" aria-hidden="true">${ICONS[n]||''}</svg>`; }

const ISO = `<svg viewBox="0 0 40 40" aria-hidden="true" style="width:100%;height:100%"><rect x="7" y="5" width="26" height="30" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M14 5v30M20 5v30M26 5v30" stroke="currentColor" stroke-width=".8" opacity=".45"/><path d="M7 25c5 0 6-10 13-10s8 10 13 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;

const PROVIDERS = {
  claude:{name:'Claude', mono:'C', models:[{id:'opus',n:'Opus 5.5'},{id:'sonnet',n:'Sonnet 5.5'},{id:'haiku',n:'Haiku 5.5'}], efforts:['Bajo','Medio','Alto','Máximo'], modes:['Solo lectura','Con autorización','Editar automáticamente','Control total'], quota:42, period:'ventana de 5 h', status:'conectado'},
  codex:{name:'Codex', mono:'Cx', models:[{id:'codex',n:'gpt-5-codex'},{id:'codexmini',n:'codex-mini'}], efforts:['Bajo','Medio','Alto'], modes:['Solo lectura','Con autorización','Editar automáticamente','Control total'], quota:18, period:'semana', status:'conectado'},
  antigravity:{name:'Antigravity', mono:'A', models:[{id:'g3pro',n:'Gemini 3 Pro'},{id:'g3flash',n:'Gemini 3 Flash'}], efforts:null, modes:['Solo lectura','Con autorización','Editar automáticamente'], quota:null, period:'—', status:'conectado'},
};
const MODE_RANK = {'Solo lectura':0,'Con autorización':1,'Editar automáticamente':2,'Control total':3};

const PROJECTS = [
  {id:'filigranas', name:'filigranas-ide', path:'~/repositorios/filigranas-ide', group:'Trabajo', branch:'fix/permisos-hijas', wt:'wt-24', last:'hace 12 min', state:'1 permiso · 1 revisión', pm:'Con autorización'},
  {id:'imprenta', name:'imprenta-api', path:'~/código/imprenta-api', group:'Trabajo', branch:'feat/plantillas-pdf', last:'hace 3 h', state:'CI falló en #57', pm:'Con autorización'},
  {id:'mareas', name:'mareas', path:'~/código/mareas', group:'Trabajo', branch:'main', last:'ayer, 18:40', state:'GitHub no respondió · datos de hace 2 h', stale:true, pm:'Solo lectura'},
  {id:'cuaderno', name:'cuaderno', path:'~/notas/cuaderno', group:'Personal', branch:null, last:'hace 6 días', state:'Sin repositorio Git', pm:'Con autorización'},
];

/* Sesiones: kind pm | direct ; parent para hijas */
const SESSIONS = {
  pm:   {id:'pm', project:'filigranas', title:'Project Manager', kind:'pm', provider:'claude', model:'opus', effort:'Alto', mode:'Con autorización', state:'idle', last:'21:05'},
  s24:  {id:'s24', project:'filigranas', title:'Validación de permisos', num:24, kind:'direct', provider:'claude', model:'opus', effort:'Alto', mode:'Con autorización', state:'idle', last:'21:03', branch:'fix/permisos-hijas', wt:'wt-24', ctx:{used:72400,total:200000,parts:[['Sistema e instrucciones',6200],['Conversación',38900],['Archivos referenciados',24100],['Brain (2 referencias)',3200]],at:'hace 8 s'}},
  s24a: {id:'s24a', project:'filigranas', parent:'s24', title:'Pruebas de regresión F42', num:25, kind:'direct', provider:'codex', model:'codex', effort:'Medio', mode:'Con autorización', requested:'Control total', state:'perm', last:'21:07', branch:'fix/permisos-hijas', wt:'wt-25', ctx:{used:18300,total:400000,parts:[['Sistema e instrucciones',4100],['Conversación',6900],['Archivos referenciados',7300]],at:'hace 1 min'}},
  s24b: {id:'s24b', project:'filigranas', parent:'s24', title:'Auditoría de seguridad', num:26, kind:'direct', provider:'antigravity', model:'g3pro', effort:null, mode:'Solo lectura', state:'block', last:'20:58', branch:'fix/permisos-hijas', wt:'wt-26', ctx:null},
  s19:  {id:'s19', project:'filigranas', title:'Diff lento en lentes', num:19, kind:'direct', provider:'codex', model:'codex', effort:'Alto', mode:'Con autorización', state:'idle', last:'ayer', branch:'perf/diff-virtual', wt:'wt-19', historyError:true, ctx:{used:51000,total:400000,parts:[['Conversación',51000]],at:'ayer, 19:12'}},
  s17:  {id:'s17', project:'filigranas', title:'Atajos frente a Monaco', num:17, kind:'direct', provider:'claude', model:'sonnet', effort:'Medio', mode:'Solo lectura', state:'done', last:'26 nov', branch:'main', wt:null, ctx:{used:12800,total:200000,parts:[['Conversación',12800]],at:'26 nov'}},
  m1:   {id:'m1', project:'mareas', title:'Tablas de mareas sin conexión', num:8, kind:'direct', provider:'claude', model:'sonnet', effort:'Medio', mode:'Con autorización', state:'idle', last:'ayer', branch:'main', wt:null, ctx:{used:30100,total:200000,parts:[['Conversación',30100]],at:'ayer, 18:40'}},
  mpm:  {id:'mpm', project:'mareas', title:'Project Manager', kind:'pm', provider:'claude', model:'opus', effort:'Medio', mode:'Solo lectura', state:'idle', last:'ayer'},
  i1:   {id:'i1', project:'imprenta', title:'CI rojo en #57', num:12, kind:'direct', provider:'codex', model:'codex', effort:'Medio', mode:'Con autorización', state:'fail', last:'18:22', branch:'feat/plantillas-pdf', wt:'wt-12', ctx:{used:22000,total:400000,parts:[['Conversación',22000]],at:'18:22'}},
  ipm:  {id:'ipm', project:'imprenta', title:'Project Manager', kind:'pm', provider:'claude', model:'opus', effort:'Alto', mode:'Con autorización', state:'idle', last:'18:01'},
};

/* Hilos: bloques del documento de trabajo */
const THREADS = {
  s24: [
    {t:'user', time:'20:41', text:'Las sesiones hijas siguen heredando Control total aunque el PM esté en «Con autorización». Encuentra la causa y corrígelo sin tocar la interfaz.', att:['src-tauri/src/permissions/inherit.rs','Auditoría · F42']},
    {t:'agent', time:'20:41', who:'s24', parts:[
      {tools:{sum:'Leyó 4 archivos · buscó 2 patrones', items:[['file','Leyó','src-tauri/src/permissions/inherit.rs','0,1 s'],['file','Leyó','src-tauri/src/sessions/spawn.rs','0,1 s'],['file','Leyó','src/stores/sessionPrefs.ts','0,1 s'],['file','Leyó','src-tauri/tests/permissions.rs','0,1 s'],['search','Buscó','requested_mode · 14 coincidencias','0,3 s'],['search','Buscó','inherit_from · 6 coincidencias','0,2 s']]}},
      {h:'La hija reenvía una preferencia guardada.'},
      {p:'Al delegar, <code>spawn_child</code> toma <code>prefs.requested_mode</code> de la última sesión que usó ese rol, no el permiso efectivo del padre. Si alguna vez elegiste Control total para el Implementador, la hija lo vuelve a pedir, y <span class="ref" data-act="openref" data-file="spawn.rs">spawn.rs</span> solo lo compara con el catálogo del proveedor.'},
      {code:{lang:'rust', name:'src-tauri/src/sessions/spawn.rs · antes', src:'<span class="kw">let</span> mode = prefs.requested_mode          <span class="cm">// preferencia antigua del rol</span>\n    .unwrap_or(parent.effective_mode);'}},
      {p:'La corrección limita el modo solicitado con el permiso efectivo del padre dentro del núcleo, antes de llegar al proveedor. La interfaz no cambia.'},
      {code:{lang:'rust', name:'src-tauri/src/sessions/spawn.rs · r2', src:'<span class="kw">let</span> requested = prefs.requested_mode.unwrap_or(parent.effective_mode);\n<span class="kw">let</span> mode = requested.min(parent.effective_mode); <span class="cm">// nunca más amplio que el padre</span>'}},
      {artifact:{kind:'diff', title:'Limitar permiso heredado', meta:'Diff · 4 archivos · revisión r2 · a1c4e07'}},
      {tools:{sum:'Ejecutó 2 comandos', items:[['term','Ejecutó','cargo test permissions::','1,8 s'],['term','Ejecutó','cargo clippy -p core','6,2 s']], blocks:[
        {cmd:'cargo test permissions::', cwd:'~/repositorios/filigranas-ide/wt-24', exit:0, dur:'1,8 s', out:'   Compiling filigranas-core v0.9.3\n    Finished test [unoptimized + debuginfo] in 1.62s\n     Running tests/permissions.rs\nrunning 14 tests\ntest permissions::child_never_exceeds_parent ... ok\ntest permissions::stale_role_pref_is_clamped ... ok\ntest permissions::parent_downgrade_invalidates_pending ... ok\n…\ntest result: ok. 14 passed; 0 failed; 0 ignored'},
      ]}},
      {result:{done:'El modo de las hijas queda limitado por el permiso efectivo del padre.', verified:'14 tests de <code>permissions::</code> sobre r2 (a1c4e07).', pending:'Regresión F42 con proveedor real · delegada a Codex.'}},
    ]},
    {t:'event', time:'20:44', text:'Delegó «Pruebas de regresión F42» a Codex', link:{label:'Esperando permiso', act:'session', id:'s24a'}},
    {t:'newmark', n:2},
    {t:'user', time:'21:02', text:'Antes de aceptar: ¿qué pasa si el PM baja a Solo lectura mientras la hija está ejecutando?'},
    {t:'agent', time:'21:03', who:'s24', summaryOnly:true, parts:[
      {p:'La ejecución en curso conserva el permiso con el que empezó, pero cualquier operación pendiente se invalida: la tarjeta de permiso pasa a «La revisión cambió» y no se puede aceptar.'},
      {p:'El siguiente intento de la hija vuelve a validarse contra el padre. No existe ninguna ruta que amplíe el permiso, porque el backend comprueba identidad, versión y permiso vigente en el momento de aceptar.'},
      {p:'Si quieres comprobarlo, el caso <code>parent_downgrade_invalidates_pending</code> ya cubre este recorrido.'},
    ]},
  ],
  s24a: [
    {t:'event', time:'20:44', text:'Delegada por Project Manager · T-14', link:{label:'Ver tarea', act:'task', id:'T-14'}},
    {t:'agent', time:'20:45', who:'s24a', parts:[
      {p:'Voy a añadir dos casos a la batería de regresión: una hija creada con una preferencia antigua de Control total y un padre que baja a Solo lectura durante la ejecución.'},
      {tools:{sum:'Leyó 2 archivos', items:[['file','Leyó','src-tauri/tests/permissions.rs','0,1 s'],['file','Leyó','src-tauri/tests/fixtures/roles.json','0,1 s']]}},
    ]},
    {t:'perm', id:'p1'},
  ],
  s24b: [
    {t:'event', time:'20:58', text:'Delegada por Project Manager · T-13', link:{label:'Ver tarea', act:'task', id:'T-13'}},
    {t:'blocked'},
  ],
  pm: [
    {t:'user', time:'20:31', text:'Plan para cerrar F42 y F03 sin tocar la interfaz. Quiero revisar cada cambio antes de aceptarlo.'},
    {t:'agent', time:'20:33', who:'pm', parts:[
      {h:'Plan · Permisos heredados'},
      {p:'Separo la corrección del permiso (F42) de la presentación de cuotas desconocidas (F03), porque tocan contratos distintos. Las tareas dependientes no empiezan hasta que aceptes la anterior.'},
      {artifact:{kind:'plan', title:'Permisos heredados · plan r3', meta:'Plan · 6 tareas · 2 requieren tu revisión'}},
      {plan:['T-11','T-12','T-13','T-14','T-15','T-16']},
    ]},
    {t:'event', time:'20:34', text:'Jev asignó T-12 a Claude · reglas locales', link:{label:'Ver decisión', act:'task', id:'T-12'}},
    {t:'agent', time:'20:44', who:'pm', parts:[
      {p:'Delegué T-14 a Codex. Espera tu permiso para modificar 2 archivos de pruebas. T-13 queda bloqueada hasta que aceptes T-12.'},
    ]},
  ],
  s19: [
    {t:'user', time:'ayer 19:02', text:'El diff de 4.000 líneas tarda casi dos segundos en abrir en la lente. Mide primero, no optimices a ciegas.'},
    {t:'agent', time:'ayer 19:12', who:'s19', parts:[
      {p:'He medido 30 aperturas del mismo diff en build release: p95 de 1.840 ms, de los que 1.510 ms son de render síncrono de todas las líneas. Propongo virtualizar por hunk manteniendo la selección.'},
      {artifact:{kind:'doc', title:'Medición · apertura de diff', meta:'Informe · 30 muestras · ayer 19:10'}},
    ]},
  ],
  s17: [
    {t:'user', time:'26 nov', text:'Lista los atajos que chocan con Monaco o con la terminal.'},
    {t:'agent', time:'26 nov', who:'s17', parts:[{p:'Cmd+P y Cmd+F los reserva Monaco cuando tiene foco; Ctrl+C, Ctrl+D y Ctrl+R pertenecen al PTY. Ninguno se intercepta desde la aplicación en esos ámbitos.'}]},
  ],
  m1: [
    {t:'user', time:'ayer', text:'Guarda las tablas de mareas de la semana en local para consultarlas sin conexión.'},
    {t:'agent', time:'ayer', who:'m1', parts:[{p:'Las tablas se escriben en <span class="ref" data-act="openref" data-file="format.ts@mareas">src/lib/format.ts</span> y <code>data/tides/</code>. Sin red, la app muestra la última descarga con su fecha.'}]},
  ],
  mpm: [],
  i1: [
    {t:'agent', time:'18:22', who:'i1', parts:[
      {p:'El check <code>lint (windows)</code> de la PR #57 falla por finales de línea CRLF en las plantillas nuevas.'},
      {tools:{sum:'Ejecutó 1 comando', open:true, items:[['term','Ejecutó','cargo fmt --check','0,9 s']], blocks:[{cmd:'cargo fmt --check', cwd:'~/código/imprenta-api/wt-12', exit:1, dur:'0,9 s', out:'Diff in templates/invoice.rs at line 12:\n-    let total = sum(lines);\r\n+    let total = sum(lines);\nerror: process exited with code 1'}]}},
    ]},
  ],
  ipm: [],
};

const PERMS = {
  p1:{id:'p1', session:'s24a', task:'T-14', verb:'modificar 2 archivos', agent:'Codex · gpt-5-codex', project:'filigranas-ide', branch:'fix/permisos-hijas', wt:'wt-25', files:['src-tauri/tests/permissions.rs','src-tauri/tests/fixtures/roles.json'], scope:'Solo esta ejecución (#51)', consequence:'Escribe en el worktree wt-25. No hace commit ni push.', diff:['@@ tests/permissions.rs @@','+ #[test]','+ fn stale_full_control_pref_is_clamped() {','+     let parent = session(Mode::Ask);','+     let child = spawn_child(&parent, prefs(Mode::Full));','+     assert_eq!(child.effective_mode, Mode::Ask);','+ }'], state:'pending'},
};

const TASKS = [
  {id:'T-10', title:'Inventario de contratos afectados', state:'Entregada', role:'Auditor', who:'Claude · Sonnet 5.5', deps:[], phase:'Preparación', group:'Cerradas', sub:'Entregada el 27 nov'},
  {id:'T-11', title:'Reproducir F42 con fixture', state:'Aceptada', role:'Verificador', who:'Claude · Sonnet 5.5', deps:['T-10'], phase:'Preparación', group:'Cerradas', sub:'Aceptada por ti · 20:39'},
  {id:'T-12', title:'Limitar permiso heredado', state:'Pendiente de revisión', role:'Implementador', who:'Claude · Opus 5.5', deps:['T-11'], phase:'Corrección', group:'Requiere intervención', session:'s24', run:'#48', rev:'r2 · a1c4e07', sub:'Ejecución #48 terminada · tests 14/14'},
  {id:'T-14', title:'Pruebas de regresión F42', state:'Esperando permiso', role:'Verificador', who:'Codex · gpt-5-codex', deps:['T-11'], phase:'Corrección', group:'Requiere intervención', session:'s24a', run:'#51', sub:'Modificar 2 archivos de pruebas'},
  {id:'T-16', title:'Cuotas desconocidas no son 0 % (F03)', state:'Ejecutando', role:'Implementador', who:'Codex · gpt-5-codex', deps:['T-10'], phase:'Corrección', group:'En curso', session:null, run:'#52', sub:'Ejecución #52 · 3 min'},
  {id:'T-13', title:'Auditar seguridad del cambio', state:'Bloqueada', role:'Auditor', who:'Antigravity · Gemini 3 Pro', deps:['T-12'], phase:'Verificación', group:'En espera', session:'s24b', sub:'Espera la aceptación de T-12'},
  {id:'T-15', title:'Preparar entrega', state:'En cola', role:'Larry', who:'Larry · Claude Haiku 5.5', deps:['T-12','T-13','T-14'], phase:'Entrega', group:'En espera', sub:'Espera T-12, T-13 y T-14'},
];

const TASK_DETAIL = {
  'T-12':{
    prompt:'Rol: Implementador · Proyecto filigranas-ide · Rama fix/permisos-hijas\nObjetivo: ninguna sesión hija puede solicitar un modo de permiso más amplio que el efectivo de su padre.\nCriterio de aceptación: tests permissions:: en verde; sin cambios en src/ui; F42 reproducida y cerrada.',
    caps:[['Rust · pruebas','Aplicación evidenciada'],['Revisión de seguridad','Seleccionada'],['Unslop','Disponible']],
    jev:'Reglas locales · «cambio de núcleo → Implementador con Claude» · 20:34',
    evid:[
      {l:'Verificada', d:'cargo test permissions:: · 14/14', src:'r2 · a1c4e07 · 20:43', cur:true},
      {l:'Verificada', d:'cargo clippy -p core · sin avisos', src:'r2 · a1c4e07 · 20:43', cur:true},
      {l:'No ejecutada', d:'Regresión F42 con proveedor real', src:'pendiente en T-14', cur:true},
      {l:'Verificada', d:'cargo test permissions:: · 12/12', src:'r1 · 51d7e3b · 20:38', cur:false},
    ],
    attempts:[['#47','Fallida','r1 · 2 tests fallidos','20:38'],['#48','Terminada','r2 · 14/14','20:43']],
  },
};

const TIMELINE = [
  ['20:31','Pediste un plan para F42 y F03','pm'],['20:33','PM publicó el plan r3 · 6 tareas','pm'],['20:34','Jev asignó T-12 a Claude · reglas locales','T-12'],['20:36','Ejecución #47 de T-12 iniciada','T-12'],['20:38','#47 falló · 2 tests en r1','T-12'],['20:39','Aceptaste T-11','T-11'],['20:40','Ejecución #48 de T-12 iniciada','T-12'],['20:43','#48 terminó · T-12 espera revisión','T-12'],['20:44','T-14 delegada a Codex','T-14'],['20:45','Codex solicita modificar 2 archivos','T-14'],['21:01','Ejecución #52 de T-16 iniciada','T-16'],
];

const CHANGES = [
  {path:'src-tauri/src/sessions/spawn.rs', mk:'M', add:6, del:2},
  {path:'src-tauri/src/permissions/inherit.rs', mk:'M', add:14, del:3},
  {path:'src-tauri/tests/permissions.rs', mk:'M', add:41, del:0},
  {path:'src/stores/sessionPrefs.ts', mk:'M', add:3, del:5},
];

const DIFFS = {
  'src-tauri/src/sessions/spawn.rs':[
    {h:'@@ -38,9 +38,13 @@ pub fn spawn_child(parent: &Session, prefs: &RolePrefs)', lines:[
      [' ',38,38,'    let role = prefs.role.clone();'],
      [' ',39,39,'    let provider = resolve_provider(&role, parent)?;'],
      ['-',40,null,'    let mode = prefs.requested_mode'],
      ['-',41,null,'        .unwrap_or(parent.effective_mode);'],
      ['+',null,40,'    let requested = prefs.requested_mode'],
      ['+',null,41,'        .unwrap_or(parent.effective_mode);'],
      ['+',null,42,'    // Nunca más amplio que el permiso efectivo del padre (F42).'],
      ['+',null,43,'    let mode = requested.min(parent.effective_mode);'],
      ['+',null,44,'    let mode = provider.clamp_supported(mode);'],
      [' ',42,45,'    let child = Session::child_of(parent, role, provider, mode);'],
      [' ',43,46,'    registry.insert(child.id, child.clone());'],
    ]},
    {h:'@@ -71,4 +75,6 @@ fn forward_prefs(child: &mut Session, prefs: &RolePrefs)', lines:[
      [' ',71,75,'    child.effort = prefs.effort.or(child.parent_effort);'],
      ['+',null,76,'    // La preferencia del rol no puede reabrir un modo recortado.'],
      ['+',null,77,'    child.requested_mode = child.requested_mode.min(child.parent_mode);'],
      [' ',72,78,'}'],
    ]},
  ],
  'src-tauri/src/permissions/inherit.rs':[
    {h:'@@ -12,7 +12,18 @@ impl Mode', lines:[
      [' ',12,12,'impl Mode {'],
      ['-',13,null,'    pub fn allowed(self, catalog: &Catalog) -> bool { catalog.has(self) }'],
      ['+',null,13,'    pub fn allowed(self, catalog: &Catalog, parent: Mode) -> bool {'],
      ['+',null,14,'        catalog.has(self) && self <= parent'],
      ['+',null,15,'    }'],
      [' ',14,16,'}'],
    ]},
  ],
  'src-tauri/tests/permissions.rs':[
    {h:'@@ -0,0 +88,41 @@', lines:[
      ['+',null,88,'#[test]'],['+',null,89,'fn child_never_exceeds_parent() {'],['+',null,90,'    let parent = session(Mode::Ask);'],['+',null,91,'    let child = spawn_child(&parent, &prefs(Mode::Full)).unwrap();'],['+',null,92,'    assert_eq!(child.effective_mode, Mode::Ask);'],['+',null,93,'}'],
    ]},
  ],
  'src/stores/sessionPrefs.ts':[
    {h:'@@ -21,8 +21,6 @@ export function rememberRolePrefs(role: Role, prefs: Prefs)', lines:[
      [' ',21,21,'  const current = store.get(role) ?? {};'],
      ['-',22,null,'  // Guardar el modo solicitado para reutilizarlo en la próxima hija'],
      ['-',23,null,'  current.requestedMode = prefs.requestedMode;'],
      ['+',null,22,'  // El modo no se recuerda por rol: se deriva del padre en el núcleo.'],
      [' ',24,23,'  current.effort = prefs.effort;'],
    ]},
  ],
};

const FILES = {
  'spawn.rs':{proj:'filigranas', path:'src-tauri/src/sessions/spawn.rs', lang:'rust', text:`use crate::permissions::Mode;
use crate::sessions::{RolePrefs, Session, registry};

/// Crea una sesión hija dentro del ámbito del padre.
pub fn spawn_child(parent: &Session, prefs: &RolePrefs) -> Result<Session> {
    let role = prefs.role.clone();
    let provider = resolve_provider(&role, parent)?;
    let requested = prefs.requested_mode
        .unwrap_or(parent.effective_mode);
    // Nunca más amplio que el permiso efectivo del padre (F42).
    let mode = requested.min(parent.effective_mode);
    let mode = provider.clamp_supported(mode);
    let child = Session::child_of(parent, role, provider, mode);
    registry.insert(child.id, child.clone());
    Ok(child)
}`},
  'inherit.rs':{proj:'filigranas', path:'src-tauri/src/permissions/inherit.rs', lang:'rust', text:`use super::Catalog;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Mode { ReadOnly, Ask, AutoEdit, Full }

impl Mode {
    pub fn allowed(self, catalog: &Catalog, parent: Mode) -> bool {
        catalog.has(self) && self <= parent
    }
}`},
  'format.ts':{proj:'filigranas', path:'src/lib/format.ts', lang:'ts', text:`// filigranas-ide · utilidades de formato de la interfaz
export function formatTokens(n: number | null): string {
  if (n === null) return 'No disponible';
  return new Intl.NumberFormat('es-ES').format(n);
}`},
  'format.ts@mareas':{proj:'mareas', path:'src/lib/format.ts', lang:'ts', text:`// mareas · formato de alturas y horas de marea
export function formatHeight(m: number): string {
  return \`\${m.toFixed(2).replace('.', ',')} m\`;
}`},
  'permissions.rs':{proj:'filigranas', path:'src-tauri/tests/permissions.rs', lang:'rust', text:`#[test]
fn child_never_exceeds_parent() {
    let parent = session(Mode::Ask);
    let child = spawn_child(&parent, &prefs(Mode::Full)).unwrap();
    assert_eq!(child.effective_mode, Mode::Ask);
}`},
};

const TREE = [
  {d:'src-tauri', ch:[{d:'src', ch:[{d:'permissions', ch:[{f:'inherit.rs'}]},{d:'sessions', ch:[{f:'spawn.rs'}]}]},{d:'tests', ch:[{f:'permissions.rs'}]}]},
  {d:'src', ch:[{d:'lib', ch:[{f:'format.ts'}]},{d:'stores', ch:[{f:'sessionPrefs.ts', missing:true}]}]},
  {f:'Cargo.toml', missing:true},{f:'README.md', missing:true},
];

const COMMITS = [
  {sha:'c7e2f19', lane:1, msg:'fix(permisos): recortar preferencia por rol', who:'Larry', when:'21:12', hidden:true},
  {sha:'a1c4e07', lane:1, msg:'fix(permisos): limitar modo heredado por el padre', who:'Larry', when:'20:46', refs:['fix/permisos-hijas','PR #131']},
  {sha:'51d7e3b', lane:1, msg:'fix(permisos): primer intento de recorte', who:'Claude', when:'20:37'},
  {sha:'3b9f1a2', lane:1, msg:'test: reproducir F42 con fixture de roles', who:'Claude', when:'20:35'},
  {sha:'7a1d0e4', lane:0, msg:'chore: tokens base de Contraluz (sin uso)', who:'Larry', when:'20:20', refs:['main']},
  {sha:'2cce893', lane:0, msg:'auditoría: corte del 28 nov', who:'Larry', when:'09:14', fork:true},
  {sha:'e91f2c0', lane:0, msg:'feat(lentes): pestañas de objetos', who:'Larry', when:'27 nov'},
];

const BRAIN = [
  {id:'b1', type:'Decisión', title:'Las hijas nunca amplían el permiso del padre', state:'Vigente', approved:true, ver:'v2', from:'Validación de permisos · T-12', date:'hoy, 20:46', body:['Una sesión hija se crea con el mínimo entre el modo solicitado y el permiso efectivo del padre. El proveedor solo puede reducirlo más.','La preferencia por rol no se recuerda. Si el padre baja de modo, las operaciones pendientes de sus hijas se invalidan.'], rel:['b2','b5','b8']},
  {id:'b2', type:'Decisión', title:'Relaciones de Brain por proyecto (D05)', state:'Vigente', approved:true, ver:'v1', from:'Project Manager · 28 nov', date:'hoy, 19:58', body:['Las relaciones se guardan por proyecto. Desde un proyecto se puede consultar en solo lectura el Brain de otro, sin copiar sus recuerdos al contexto.'], rel:['b1','b6']},
  {id:'b3', type:'Decisión', title:'Workbench sustituye a Workspace', state:'Propuesta', ver:'v1', from:'Contraluz v0.2 · D28.1', date:'hoy, 18:10', body:['Pendiente de tu aprobación. Workbench pasa a ser el nombre visible del banco de trabajo; las rutas antiguas se conservan hasta migrar enlaces y atajos.'], rel:['b6']},
  {id:'b4', type:'Nota', title:'Atajos reservados por Monaco y la terminal', state:'Vigente', ver:'v1', from:'Atajos frente a Monaco', date:'26 nov', body:['Cmd+P y Cmd+F pertenecen a Monaco con foco. Ctrl+C, Ctrl+D y Ctrl+R pertenecen al PTY.'], rel:['b6']},
  {id:'b5', type:'Artefacto', title:'Plan · Permisos heredados', state:'Vigente', ver:'r3', from:'Project Manager', date:'hoy, 20:33', body:['Seis tareas en cuatro fases. T-12 y T-14 requieren revisión.'], rel:['b1']},
  {id:'b6', type:'Artefacto', title:'Contraluz v0.2 · manual de diseño', state:'Propuesta', ver:'0.2', from:'Subido por ti · 28 nov', date:'hoy, 21:20', body:['Manual consolidado de 47 apartados. Pendiente de aprobación visual y de producto.'], rel:['b2','b3','b4','b7']},
  {id:'b7', type:'Referencia', title:'Zed · Agent Panel', state:'Vigente', ver:'R27', from:'Contraluz v0.2', date:'28 nov', body:['Hilos paralelos, contexto explícito y revisión junto al editor. Seguir al agente es opcional.'], rel:['b6'], url:'zed.dev/docs/ai/agent-panel'},
  {id:'b8', type:'Decisión', title:'Las hijas heredan la preferencia del rol', state:'Sustituida', ver:'v1', from:'Project Manager · 19 nov', date:'19 nov', body:['Sustituida por «Las hijas nunca amplían el permiso del padre». Se conserva como historia; no alimenta el contexto vigente.'], rel:['b1']},
  {id:'b9', type:'Nota', title:'Commits en español con Conventional Commits', state:'Vigente', ver:'v1', from:'Recuerdo confirmado', date:'21 nov', body:['Mensajes de commit en español, con tipo y ámbito. Larry los propone; tú los confirmas.'], rel:[]},
  {id:'b10', type:'Referencia', title:'Things · encabezados en proyectos', state:'Archivada', ver:'R30', from:'Contraluz v0.2', date:'28 nov', body:['Agrupar por encabezados y distinguir lo que requiere atención ahora.'], rel:['b6']},
];
const BRAIN_OTHER = [
  {id:'o1', type:'Decisión', title:'Las tablas se guardan con su fecha de descarga', state:'Vigente', ver:'v1', from:'mareas · Tablas sin conexión', date:'ayer', body:['Sin red, la app muestra la última descarga con su fecha.'], rel:[]},
  {id:'o2', type:'Nota', title:'Alturas en metros con coma decimal', state:'Vigente', ver:'v1', from:'mareas', date:'20 nov', body:['Formato es-ES en toda la interfaz.'], rel:[]},
];

const EXTENSIONS = [
  {id:'unslop', n:'Unslop', o:'Catálogo local', v:'1.4.0', lic:'MIT', st:'Cargada', scope:'Proyecto', pol:'Selección por Jev'},
  {id:'uiskills', n:'UI Skills', o:'Catálogo local', v:'0.9.2', lic:'MIT', st:'Disponible', scope:'Proyecto', pol:'Manual'},
  {id:'uipro', n:'UI UX Pro Max', o:'github.com/… @4e1a9c2', v:'2.1.0', lic:'MIT', st:'Disponible', scope:'Proyecto', pol:'Manual'},
  {id:'logo', n:'Logo Design', o:'Catálogo local', v:'1.0.3', lic:'Apache-2.0', st:'Disponible', scope:'Global', pol:'Manual'},
  {id:'pixelfx', n:'PixelFX', o:'github.com/… @b90d311', v:'0.3.0', lic:'MIT', st:'No se pudo cargar', scope:'Proyecto', pol:'Manual', err:'Requiere WebGPU; esta WebView no lo expone.'},
  {id:'rust', n:'Rust · pruebas', o:'Integrada', v:'1.2.0', lic:'—', st:'Cargada', scope:'Global', pol:'Selección por Jev'},
  {id:'sec', n:'Revisión de seguridad', o:'Integrada', v:'1.1.0', lic:'—', st:'Seleccionada', scope:'Global', pol:'Selección por Jev'},
  {id:'pw', n:'Playwright', o:'npm · @playwright/test', v:'1.49.1', lic:'Apache-2.0', st:'Disponible', scope:'Proyecto', pol:'Manual'},
  {id:'larry', n:'Larry · entrega', o:'Integrada', v:'0.9.3', lic:'—', st:'Cargada', scope:'Global', pol:'Siempre'},
  {id:'marked', n:'Marked', o:'MCP · pendiente de validar', v:'—', lic:'Desconocida', st:'Sin validar', scope:'—', pol:'Desactivada'},
  {id:'docs', n:'Documentación local', o:'Integrada', v:'1.0.0', lic:'—', st:'Cargada', scope:'Proyecto', pol:'Siempre'},
];

const ROLES = [
  {n:'Project Manager', d:'Coordina, planifica y delega. No adquiere herramientas técnicas.', mode:'Con autorización', prov:'Claude · Opus 5.5'},
  {n:'Implementador', d:'Modifica código en su worktree.', mode:'Con autorización', prov:'Según Jev'},
  {n:'Auditor', d:'Lee y comenta; no escribe.', mode:'Solo lectura', prov:'Antigravity · Gemini 3 Pro'},
  {n:'Verificador', d:'Ejecuta pruebas y aporta evidencias.', mode:'Con autorización', prov:'Según Jev'},
  {n:'Diseñador', d:'Trabaja en Studio; no hace commits.', mode:'Solo lectura', prov:'Claude · Opus 5.5'},
  {n:'Larry', d:'Prepara commits y entregas con aprobación.', mode:'Con autorización', prov:'Claude · Haiku 5.5'},
];

const SHORTCUTS = [
  ['Paleta de comandos','⌘K'],['Inicio · Workbench · Actividad · Brain','⌘1 – ⌘4'],['Herramientas','⌘J'],['Concentración','⌘⇧J'],['Ajustes','⌘,'],['Nueva sesión','⌘N'],['Abrir archivo del proyecto','⌘P'],['Enviar mensaje','⌘↩'],['Guardar archivo','⌘S'],['Cerrar capa superior','Esc'],
];
/* ——— Contraluz III · fixtures declarados (todo ficticio) ——— */
Object.assign(SESSIONS, {
  s16: {id:'s16', project:'filigranas', title:'Cuotas desconocidas no son 0 %', num:22, kind:'direct', provider:'codex', model:'codex', effort:'Medio', mode:'Editar automáticamente', state:'run', last:'21:44', branch:'fix/cuotas-f03', wt:'wt-22', task:'T-16', run:'#52', ctx:{used:61200,total:400000,parts:[['Sistema e instrucciones',4100],['Conversación',21800],['Archivos referenciados',35300]],at:'hace 20 s'}},
  s27: {id:'s27', project:'filigranas', title:'Barrido de foco del compositor', num:27, kind:'direct', provider:'claude', model:'sonnet', effort:'Medio', mode:'Solo lectura', state:'run', last:'21:46', branch:'fix/permisos-hijas', wt:'wt-24', ctx:{used:23900,total:200000,parts:[['Sistema e instrucciones',5200],['Conversación',18700]],at:'hace 12 s'}},
  s15: {id:'s15', project:'filigranas', title:'Ilustración del telar de luz', num:15, kind:'direct', provider:'claude', model:'opus', effort:'Alto', mode:'Con autorización', state:'done', last:'20:12', branch:'design/telar', wt:'wt-15', ctx:{used:40100,total:200000,parts:[['Conversación',40100]],at:'20:12'}},
});
SESSIONS.s19.state = 'pause'; SESSIONS.s19.paused = 'Pausado por ti · ayer, 19:14';

Object.assign(THREADS, {
  s16: [
    {t:'event', time:'21:40', text:'Delegada por Project Manager · T-16', link:{label:'Ver tarea', act:'task', id:'T-16'}},
    {t:'agent', time:'21:41', who:'s16', parts:[
      {p:'Empiezo por el contrato de <span class="ref" data-act="openref" data-file="format.ts">src/lib/format.ts</span>: hoy un valor <code>null</code> se formatea como «0 %». Lo convierto en un estado explícito «Uso no disponible» y conservo el 0 real.'},
      {tools:{sum:'Leyó 3 archivos · ejecutó 1 comando', items:[['file','Leyó','src/quota/format.ts','0,1 s'],['file','Leyó','src/stores/providers.ts','0,1 s'],['file','Leyó','src/quota/format.test.ts','0,1 s'],['term','Ejecutó','pnpm vitest quota','2,3 s']]}},
    ]},
  ],
  s27: [
    {t:'user', time:'21:45', text:'Recorre con el teclado el compositor y la tarjeta de permiso. Solo lectura: dime dónde se pierde el foco.'},
    {t:'agent', time:'21:46', who:'s27', parts:[
      {p:'Recorro el orden de tabulación con el fixture de permisos. Por ahora el foco vuelve al compositor tras cerrar el menú de modelo y no entra en la tarjeta mientras el menú sigue abierto.'},
    ]},
  ],
  s15: [
    {t:'user', time:'19:40', text:'Diseña el motivo del telar de luz para Inicio. Tres hilos de grafito, semitono, luz lateral. Estático.'},
    {t:'agent', time:'20:10', who:'s15', parts:[
      {p:'Tercera versión: tres trayectorias entretejidas, sombreado por semitono con puntos de 1–2,4 px y luz desde arriba a la izquierda. Sin animación en reposo.'},
      {artifact:{kind:'telar', title:'Telar de luz · v3', meta:'SVG · 3 versiones · aprobado 20:12', approved:true}},
    ]},
    {t:'event', time:'20:12', text:'Aprobaste «Telar de luz · v3»'},
  ],
});

/* Artefactos: objetos con tipo y versión, abiertos en lente */
const ARTIFACTS = [
  {id:'a-telar', title:'Telar de luz', ver:'v3', kind:'Ilustración', sid:'s15', when:'20:12', approved:true, thumb:'telar'},
  {id:'a-diff', title:'Diff · spawn.rs', ver:'r2', kind:'Diff', sid:'s24', when:'20:43', thumb:'code', excerpt:['let requested = prefs.requested_mode','    .unwrap_or(parent.effective_mode);','let mode = requested.min(parent.effective_mode);','let mode = provider.clamp_supported(mode);']},
  {id:'a-plan', title:'Permisos heredados', ver:'r3', kind:'Plan', sid:'pm', when:'20:33', thumb:'list', excerpt:['T-11 Reproducir F42','T-12 Limitar permiso','T-13 Auditar seguridad','T-14 Regresión F42']},
  {id:'a-med', title:'Medición · apertura de diff', ver:'v1', kind:'Informe', sid:'s19', when:'ayer', thumb:'chart'},
  {id:'a-comp', title:'Compositor vacío', ver:'v3', kind:'Captura', sid:'s24', when:'20:20', thumb:'shot'},
];

/* Pasos simulados de ejecuciones en curso: cada tick es un evento, no una animación */
const RUN_STEPS = {
  s16: ['Editando src/quota/format.ts', 'Añadiendo caso «cuota desconocida» al test', 'pnpm vitest quota · 11/12', 'Corrigiendo el formateo de la barra de estado', 'pnpm vitest quota · 12/12', 'Preparando resumen para revisión'],
  s27: ['Tab desde el compositor · 7 paradas', 'Menú de modelo abierto · foco atrapado correctamente', 'Tarjeta de permiso · el foco salta «Ver diff»', 'Esc tras el menú · vuelve al botón de origen', 'Redactando hallazgos'],
};

/* Terminales: identidades independientes por proyecto (PTY simulados) */
const TERMS = {
  dev:   {id:'dev', name:'dev', proj:'filigranas', cwd:'~/repositorios/filigranas-ide', ref:'main', shell:'zsh', proc:'pnpm tauri dev', pid:48211, status:'run', port:1420, lines:[
    {c:'$', t:'pnpm tauri dev'},
    {t:'  VITE v6.2.1  ready in 412 ms'},
    {t:'  ➜  Local:   http://localhost:1420/'},
    {t:'     Running BeforeDevCommand (`pnpm dev`)'},
    {t:'   Compiling filigranas v0.9.3 (src-tauri)'},
    {t:'    Finished `dev` profile [unoptimized] in 7.84s'},
    {t:'     Running `target/debug/filigranas`'},
    {d:1, t:'21:44:02  [vite] hmr update /src/stores/sessionPrefs.ts'},
  ]},
  tests: {id:'tests', name:'tests', proj:'filigranas', cwd:'~/repositorios/filigranas-ide/wt-24', ref:'fix/permisos-hijas', shell:'zsh', proc:'cargo test permissions::', pid:48390, status:'ok', exit:0, lines:[
    {c:'$', t:'cargo test permissions::'},
    {t:'   Compiling filigranas-core v0.9.3'},
    {t:'running 14 tests'},
    {t:'test permissions::child_never_exceeds_parent ........ ok'},
    {t:'test permissions::provider_without_full_control ..... ok'},
    {t:'test permissions::parent_downgrade_invalidates_pending ok'},
    {t:'test permissions::role_pref_cannot_reopen_mode ...... ok'},
    {d:1, t:'   … 10 más'},
    {t:'╭──────────────────────────────────────────╮'},
    {t:'│ test result: ok. 14 passed; 0 failed      │'},
    {t:'│ 1,94 s · a1c4e07 · wt-24                  │'},
    {t:'╰──────────────────────────────────────────╯'},
  ]},
  shell: {id:'shell', name:'shell', proj:'filigranas', cwd:'~/repositorios/filigranas-ide/wt-24', ref:'fix/permisos-hijas', shell:'zsh', proc:null, pid:48502, status:'idle', lines:[
    {c:'$', t:'git status --short'},
    {t:' M src-tauri/src/sessions/spawn.rs'},
    {t:' M src-tauri/src/permissions/inherit.rs'},
    {t:' M src-tauri/tests/permissions.rs'},
    {t:' M src/stores/sessionPrefs.ts'},
  ]},
  'mar-sh': {id:'mar-sh', name:'shell', proj:'mareas', cwd:'~/código/mareas', ref:'main', shell:'zsh', proc:null, pid:51007, status:'idle', lines:[{c:'$', t:'ls data/'},{t:'tablas-2026-11.json  estaciones.csv'}]},
};
const TRAY_INIT = {
  filigranas: {tabs:[{id:'g1', panes:['dev','tests'], dir:'row', split:50}, {id:'g2', panes:['shell'], dir:'row', split:50}], active:'g1', focus:'tests'},
  mareas: {tabs:[{id:'gm', panes:['mar-sh'], dir:'row', split:50}], active:'gm', focus:'mar-sh'},
};
const TERM_CWDS = [
  {cwd:'~/repositorios/filigranas-ide/wt-24', ref:'fix/permisos-hijas', l:'wt-24 · fix/permisos-hijas', d:'Worktree de Validación de permisos'},
  {cwd:'~/repositorios/filigranas-ide', ref:'main', l:'Raíz del repositorio · main', d:'Checkout principal'},
  {cwd:'~/repositorios/filigranas-ide/wt-22', ref:'fix/cuotas-f03', l:'wt-22 · fix/cuotas-f03', d:'Worktree de Cuotas desconocidas'},
];
const DEV_LOG = ['[vite] hmr update /src/components/Composer.tsx','[tauri] window focus · main','[vite] page reload src/stores/providers.ts','[vite] hmr update /src/quota/format.ts','[tauri] ipc permissions::effective_mode · 3 ms'];
/* ——— Núcleo del espécimen ——— */
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtK = n => n==null ? '—' : (n>=1000 ? (n/1000).toLocaleString('es-ES',{maximumFractionDigits:1})+' k' : String(n));
const store = { get(k){ try{ return JSON.parse(localStorage.getItem('contraluz.'+k)); }catch(e){ return null; } }, set(k,v){ try{ localStorage.setItem('contraluz.'+k, JSON.stringify(v)); }catch(e){} } };
const reduceMotion = () => S.calma || matchMedia('(prefers-reduced-motion: reduce)').matches;
let clockN = 47; const nowT = () => { clockN++; return `21:${String(Math.min(59,clockN)).padStart(2,'0')}`; };

const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const hostTheme = document.documentElement.getAttribute('data-theme');

const S = {
  dest:'inicio', prevDest:'inicio',
  themePref: store.get('themePref') || 'sistema',
  calma: store.get('calma') || false, transp: true, semantic:false, grain:true,
  density: 'normal', ts: 1, codeSize:13,
  project:'filigranas', session:'s24', lastSession:{filigranas:'s24', mareas:'m1', imprenta:'i1', cuaderno:null},
  explorerW: store.get('explorerW') || 232, explorerOpenNarrow:false,
  lens:{open:false, tool:'revision', w:null, objectMode:false, tabs:{archivos:[{id:'__tree',label:'Proyecto',fixed:true}], revision:[{id:'diff-r2',label:'Diff · r2'}], terminal:[{id:'t1',label:'zsh · wt-24'}], studio:[{id:'shot',label:'Compositor · v2 ↔ v3'},{id:'refs',label:'Referencias'}], navegador:[{id:'b1',label:'localhost:1420'}]}, active:{archivos:'__tree', revision:'diff-r2', terminal:'t1', studio:'shot', navegador:'b1'}, origin:null},
  focusMode:false, zoomed:false, closed:false, autoFold:false, single:false,
  drafts:{}, chipsBy:{s24:[]}, sugg:{s24:'Añade un test para un proveedor que no admite Control total.'}, improve:{}, sendErr:{}, queue:{},
  scroll:{}, unseen:{}, unread:{}, streams:{}, open:{}, editing:null,
  sim:{offline:false, claudeDown:false, quotaUnknown:false, noDocker:false, saveFail:false},
  act:{view:'trabajo', rep:'lista', sel:'T-12', loading:false, cview:'archivos', stage:'cambios', file:CHANGES[0].path, commit:'a1c4e07', hunk:null, prHead:'a1c4e07', prStale:false, ciDone:false, merged:false, mergeSha:null, branchDeleted:false, pulse:false, filter:'todo'},
  brain:{sel:'b1', q:'', type:'Todos', state:'Vigentes', view:'lista', scope:'filigranas', selEdge:null, editing:false},
  set:{cat:'apariencia', ext:null, q:'', hl:null, jev:'Reglas locales', jevRevoked:false, rules:[{id:'r1', t:'Permitir a Codex ejecutar «cargo test» en filigranas-ide', d:'Creada el 25 nov · esta sesión y sus hijas'}], test:{}, tramas:0, moth:false, pmMode:'Con autorización'},
  term:{blocks:[{id:1,cmd:'git status --short', cwd:'wt-24', exit:0, dur:'0,1 s', out:' M src-tauri/src/sessions/spawn.rs\n M src-tauri/src/permissions/inherit.rs\n M src-tauri/tests/permissions.rs\n M src/stores/sessionPrefs.ts', collapsed:false}], running:null, input:''},
  studio:{split:50, region:false, annos:[{n:1, x:31, y:70, w:42, h:16, ver:'v2', text:'Reducir el alto del compositor vacío a 76 px.'}], sel:1, drawing:null},
  browser:{hist:['localhost:1420'], idx:0, loading:false},
  env:{sel:'vite', confirm:null, svc:{vite:'En ejecución', postgres:'Detenido', redis:'Detenido'}},
  follow:'off', obsSel:'src-tauri/src/sessions/spawn.rs',
  menu:null, palette:null, sheet:null, toasts:[], attnOpen:false, pop:null,
  newmarkSeen:{}, renaming:null, archived:{}, created:0, extraProjects:[], perms:PERMS, tasks:TASKS.map(t=>({...t})), threads:THREADS, sessions:SESSIONS, brainItems:BRAIN.map(b=>({...b})),
};
function effTheme(){ return S.themePref==='sistema' ? (hostTheme ? hostTheme : (sysDark()?'dark':'light')) : (S.themePref==='oscuro'?'dark':'light'); }
function applyTheme(){ document.documentElement.setAttribute('data-theme', effTheme()); }
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', ()=>{ if(S.themePref==='sistema'){ applyTheme(); drawDesk(); } });

const proj = id => PROJECTS.concat(S.extraProjects).find(p=>p.id===(id||S.project));
const sess = id => S.sessions[id||S.session];
const prov = s => PROVIDERS[s.provider];
const modelName = s => (prov(s).models.find(m=>m.id===s.model)||{}).n;
const task = id => S.tasks.find(t=>t.id===id);
const sessionsOf = pid => Object.values(S.sessions).filter(s=>s.project===pid && !S.archived[s.id]);

/* Atención: elementos que requieren intervención real */
function attention(){
  const a = [];
  if (S.perms.p1.state==='pending' || S.perms.p1.state==='stale') a.push({proj:'filigranas-ide', icon:'lock', t:'Codex solicita modificar 2 archivos de pruebas', s:'Pruebas de regresión F42 · ejecución #51', act:'session', id:'s24a'});
  S.tasks.filter(t=>t.state==='Pendiente de revisión').forEach(t=>a.push({proj:'filigranas-ide', icon:'review', t:`Ejecución terminada. ${t.id} espera revisión.`, s: t.id==='T-12' ? 'T-13 espera esa aceptación' : t.title, act:'task', id:t.id}));
  if (task('T-16').state==='Pausada') a.push({proj:'filigranas-ide', icon:'pause', t:'T-16 pausada · 2 solicitudes en espera', s:'Retomar o gestionar la cola', act:'task', id:'T-16'});
  if (S.act.prStale && !S.act.merged) a.push({proj:'filigranas-ide', icon:'pr', t:'La revisión de PR #131 cambió', s:'Vuelve a cargar antes de integrar', act:'stage', id:'pr'});
  a.push({proj:'imprenta-api', icon:'warn', t:'CI falló en #57 · lint (windows)', s:'CI rojo en #57', act:'session', id:'i1'});
  return a;
}

/* ——— Desk: papel verjurado a contraluz, dibujado una vez ——— */
function drawDesk(){
  const c = $('#desk canvas'); if(!c) return;
  const dpr = Math.min(2, devicePixelRatio||1), w = innerWidth, h = innerHeight;
  c.width = w*dpr; c.height = h*dpr; const g = c.getContext('2d'); g.scale(dpr,dpr);
  const dark = effTheme()==='dark';
  g.strokeStyle = dark ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.06)'; g.lineWidth = 1;
  for(let x=0; x<w; x+=28){ g.beginPath(); g.moveTo(x+.5,0); g.lineTo(x+.5,h); g.stroke(); }
  g.strokeStyle = dark ? 'rgba(255,255,255,.022)' : 'rgba(0,0,0,.025)';
  for(let y=0; y<h; y+=3){ g.beginPath(); g.moveTo(0,y+.5); g.lineTo(w,y+.5); g.stroke(); }
  g.strokeStyle = dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.07)'; g.lineWidth = 1.5;
  const cx = w*.78, cy = h*.24;
  g.beginPath(); for(let i=0;i<=120;i++){ const t=i/120, x=cx-160+t*320, y=cy+Math.sin(t*Math.PI*2)*-38; i?g.lineTo(x,y):g.moveTo(x,y);} g.stroke();
}

/* ——— Iconos auxiliares ——— */
// Provider marks from Filigranas Taller: @lobehub/icons-static-svg (MIT).
// See public/licenses/lobehub-icons-MIT.txt.
const PROVIDER_LOGOS = {
  claude:`<svg fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"></path></svg>`,
  codex:`<svg fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"></path></svg>`,
  antigravity:`<svg fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"></path></svg>`,
};
const plogo = (p, lg) => `<span class="plogo provider-logo ${lg?'lg':''}" data-provider="${esc(p)}" aria-hidden="true">${PROVIDER_LOGOS[p] || esc(PROVIDERS[p]?.mono || '·')}</span>`;
function stateShape(st){
  const m = {run:'st-run', perm:'st-wait', block:'st-block', idle:'st-idle', done:'st-done', pause:'st-pause', fail:'st-err'};
  const l = {run:'Ejecutando', perm:'Esperando permiso', block:'Bloqueada', idle:'Inactiva', done:'Terminada', pause:'Pausada', fail:'Fallida'};
  return `<span class="state-shape ${m[st]||'st-idle'}" role="img" aria-label="${l[st]||''}" title="${l[st]||''}"></span>`;
}
function bobina(s){
  if(!s.ctx || (S.sim.quotaUnknown && s.provider==='antigravity')) return `<span class="bobina" title="Contexto · No disponible"><svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.5" fill="none" stroke="var(--t3)" stroke-width="1.5" stroke-dasharray="2 2.4"/></svg><span class="pct">—</span></span>`;
  const f = s.ctx.used/s.ctx.total, C = 2*Math.PI*6.5;
  return `<span class="bobina"><svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.5" fill="none" stroke="var(--hair)" stroke-width="1.5"/><circle cx="9" cy="9" r="6.5" fill="none" stroke="var(--t1)" stroke-width="1.5" stroke-dasharray="${(C*f).toFixed(2)} ${C}" transform="rotate(-90 9 9)" style="transition:stroke-dasharray .26s var(--ease)"/><path d="M6.5 7.2h5M6 9h6M6.5 10.8h5" stroke="var(--t2)" stroke-width="1" stroke-linecap="round"/></svg><span class="pct">${Math.round(f*100)} %</span></span>`;
}
const ISO_SMALL = `<span style="width:18px;height:18px;display:inline-block;color:var(--t1)">${ISO}</span>`;
/* ——— Estructura de la ventana ——— */
const DESTS = [['inicio','home','Inicio','⌘1'],['workbench','bench','Workbench','⌘2'],['actividad','activity','Actividad','⌘3'],['brain','brain','Brain','⌘4']];
const TOOLS = {
  observar:{n:'Observar', i:'eye', d:'Archivos que toca esta sesión'},
  archivos:{n:'Archivos', i:'file', d:'Árbol del proyecto y editor'},
  revision:{n:'Revisión', i:'review', d:'Diff, pruebas y artefactos de la selección'},
  terminal:{n:'Terminal', i:'term', d:'PTY en el worktree de la sesión'},
  studio:{n:'Studio', i:'studio', d:'Capturas, comparación y anotaciones'},
  navegador:{n:'Navegador', i:'globe', d:'Inspección de la compilación local'},
  entorno:{n:'Entorno', i:'box', d:'Servicios y contenedores del proyecto'},
};

function winWidth(){ return innerWidth <= 760 || S.zoomed ? innerWidth : innerWidth - 28; }
function narrow(){ return innerWidth <= 760; }

/* Algoritmo de capacidad (D34): plegar explorador, después una superficie */
function layout(){
  const ts = S.ts, W = winWidth() - 48;
  const hasExp = ['workbench','actividad','brain','ajustes'].includes(S.dest) && !S.focusMode;
  let expVisible = hasExp && !narrow();
  const lensOpen = S.dest==='workbench' && S.lens.open && !S.focusMode;
  const minChat = 440*ts, minLens = 300, div = 6;
  let mode = lensOpen ? 'parallel' : 'thread';
  if (lensOpen){
    const slack = S.autoFold ? 24 : 0;
    const avail = W - (expVisible ? S.explorerW : 0);
    if (avail < minChat + div + minLens + slack){
      if (expVisible){ expVisible = false; S.autoFold = true; }
      if (W < minChat + div + minLens) mode = 'object';
    } else S.autoFold = false;
    if (S.lens.objectMode) mode = 'object';
  }
  if (!lensOpen && expVisible && ['actividad','brain'].includes(S.dest)){
    const need = (S.dest==='actividad' ? 640 : 600)*ts, slack = S.autoFold ? 24 : 0;
    if (W - S.explorerW < need + slack){ expVisible = false; S.autoFold = true; } else S.autoFold = false;
  }
  let overlay = false;
  const folded = hasExp && !expVisible && !narrow();
  if (folded && S.explorerOpenNarrow){ expVisible = true; overlay = true; }
  if (narrow() && hasExp){ expVisible = S.explorerOpenNarrow; overlay = expVisible; }
  const main = W - (expVisible && !overlay ? S.explorerW : 0);
  let lensW = 0;
  if (mode==='parallel'){
    const def = Math.round((main - div) * 0.42);
    lensW = Math.max(minLens, Math.min(S.lens.w || def, main - div - minChat));
  }
  return {hasExp, expVisible, mode, lensW, main, overlay, folded};
}

function renderWin(){
  const L = layout(); S._L = L;
  const cls = ['win', S.zoomed?'zoomed':'', S.focusMode?'focus':'', document.hasFocus()?'':'blurred'].join(' ');
  return `<div class="${cls}" id="win" role="application" aria-label="Filigranas">
    ${renderTitlebar(L)}
    ${renderRail()}
    ${L.hasExp ? `<nav class="explorer ${L.expVisible?'':'folded'} ${L.overlay?'overlay':''}" style="width:${S.explorerW}px" aria-label="Explorador">${renderExplorer()}<div class="resizer" data-drag="explorer" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Ancho del explorador" aria-valuenow="${S.explorerW}" aria-valuemin="200" aria-valuemax="320"></div></nav>` : ''}
    <main class="main" style="grid-column:${L.hasExp && L.expVisible && !L.overlay ? 3 : 2}/4" id="main">${renderMain(L)}</main>
    ${renderStatus()}
    <div class="toasts" aria-live="polite">${S.toasts.map(t=>`<div class="toast">${esc(t.text)}${t.undo?` <button data-act="undo" data-id="${t.id}">Deshacer</button>`:''}</div>`).join('')}</div>
    ${S.sheet ? renderSheet() : ''}
  </div>`;
}

function renderTitlebar(L){
  const p = proj(), s = sess();
  const projectSelector = `<button class="proj-switch" data-act="projmenu" aria-haspopup="menu" aria-label="Cambiar proyecto: ${esc(p?.name ?? 'Sin proyecto')}" title="Cambiar proyecto">${ISO_SMALL}<span>${esc(p?.name ?? 'Sin proyecto')}</span>${icon('chevd')}</button>`;
  let crumb = '';
  if (S.dest==='inicio') crumb = `<b>Filigranas</b>`;
  else if (S.dest==='workbench') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">${s?esc(s.title):'Sin sesión'}</span>`;
  else if (S.dest==='actividad') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">Actividad · ${S.act.view==='trabajo'?'Trabajo':'Cambios'}</span>`;
  else if (S.dest==='brain') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">Brain</span>`;
  else crumb = `<b>Ajustes</b><span class="sep">/</span><span class="cur">${esc(SET_CATS.find(c=>c[0]===S.set.cat)[1])}</span>`;
  const n = attention().length;
  const toolsBtn = S.dest==='workbench' ? `<button class="ib ${S.lens.open?'on':''}" data-act="toolsmenu" aria-haspopup="menu" title="Herramientas · ⌘J">${icon('lens')}<span class="hide-narrow" style="font-size:12.5px">Herramientas</span></button>` : '';
  return `<header class="titlebar glass grain" data-act="tbdbl">
    <div class="lights">
      <button class="l-close" data-act="wclose" aria-label="Cerrar ventana"><svg viewBox="0 0 8 8"><path d="m2 2 4 4M6 2 2 6"/></svg></button>
      <button class="l-min" data-act="wmin" aria-label="Minimizar"><svg viewBox="0 0 8 8"><path d="M1.5 4h5"/></svg></button>
      <button class="l-zoom" data-act="wzoom" aria-label="${S.zoomed?'Salir de pantalla completa':'Ampliar ventana'}"><svg viewBox="0 0 8 8"><path d="M2 5.5V2h3.5M6 2.5V6H2.5"/></svg></button>
    </div>
    <div class="crumb">${(narrow()||L.folded) && L.hasExp ? `<button class="ib" data-act="toggleexp" aria-label="Explorador">${icon('sidebar')}</button>`:''}${crumb}</div>
    <button class="search" data-act="palette" aria-label="Buscar o ejecutar · ⌘K">${icon('search')}<span>Buscar o ejecutar…</span><span class="kbd">⌘K</span></button>
    <div class="tb-right">${toolsBtn}
      <button class="ib ${S.attnOpen?'on':''}" data-act="attn" aria-haspopup="dialog" aria-label="Atención · ${n} elementos">${icon('bell')}${n?`<span class="count">${n}</span>`:''}</button>
    </div>
  </header>`;
}

function renderRail(){
  return `<nav class="rail glass grain" aria-label="Destinos">
    <span class="rail-ind ${S._railJump?'jump':''}" id="railind"></span>
    ${DESTS.map(([id,ic,n,k])=>`<button class="ib ${S.dest===id?'on':''}" data-act="go" data-dest="${id}" data-rail="${id}" aria-label="${n}" aria-current="${S.dest===id?'page':'false'}" title="${n} · ${k}">${icon(ic,'r')}</button>`).join('')}
    <div class="spacer"></div>
    <button class="ib ${S.dest==='ajustes'?'on':''}" data-act="go" data-dest="ajustes" data-rail="ajustes" aria-label="Ajustes" title="Ajustes · ⌘,">${icon('gear','r')}</button>
  </nav>`;
}

function renderStatus(){
  const q = ['claude','codex','antigravity'].map(k=>{
    const p = PROVIDERS[k]; const down = k==='claude' && S.sim.claudeDown;
    const unknown = p.quota==null || S.sim.quotaUnknown;
    return `<button data-act="quota" data-p="${k}" aria-label="${p.name}: ${down?'no conectado':unknown?'uso no disponible':p.quota+' % de cuota'}">${plogo(k)}${down?'<span>No conectado</span>':unknown?'<span class="hide-narrow">Uso no disponible</span>':`<span class="quota"><span class="bar"><i style="width:${p.quota}%"></i></span><span class="num">${p.quota} %</span></span>`}</button>`;
  }).join('');
  return `<footer class="status glass">
    <button data-act="go" data-dest="ajustes" data-cat="datos">${S.sim.offline ? icon('offline')+'<span>Sin conexión · trabajo local disponible</span>' : '<span class="attn-dot" style="width:5px;height:5px;background:var(--t2)"></span><span>Local · este equipo</span>'}</button>
    <span class="specimen-tag hide-narrow">Espécimen · datos ficticios</span>
    <span class="grow"></span>
    ${q}
    <button data-act="go" data-dest="ajustes" data-cat="proveedores" class="hide-narrow">Jev: ${S.set.jevRevoked?'no configurado':esc(S.set.jev.toLowerCase())}</button>
  </footer>`;
}

function renderMain(L){
  switch(S.dest){
    case 'inicio': return renderHome();
    case 'workbench': return renderWorkbench(L);
    case 'actividad': return renderActivity();
    case 'brain': return renderBrain();
    case 'ajustes': return renderSettings();
  }
}

/* ——— Explorador por destino ——— */
function renderExplorer(){
  if (S.dest==='workbench') return renderSessionTree();
  if (S.dest==='actividad') return renderActExplorer();
  if (S.dest==='brain') return renderBrainExplorer();
  if (S.dest==='ajustes') return renderSetExplorer();
  return '';
}

function renderSessionTree(){
  const p = proj(); const list = sessionsOf(p.id);
  const roots = list.filter(s=>!s.parent || !list.some(p=>p.id===s.parent));
  const row = (s, depth) => {
    const sel = S.session===s.id;
    const st = S.streams[s.id] ? 'run' : s.state;
    const label = S.renaming===s.id ? `<input class="lbl" data-fid="rename" id="rename-in" value="${esc(s.title)}" aria-label="Nombre de la sesión" style="border:1px solid var(--ctrl);border-radius:4px;background:var(--raised);padding:2px 6px;height:24px;font-size:13px">` : `<span class="lbl">${esc(s.title)}</span>`;
    return `<div class="row ${depth===1?'child':''} ${sel?'sel':''} ${S._flashRow===s.id?'pulse-in':''}" data-act="session" data-id="${s.id}" data-ctx="session" role="treeitem" aria-selected="${sel}" tabindex="0" ${depth?`aria-level="2"`:''}>
      ${s.kind==='pm'?icon('person'):stateShape(st)}${label}
      ${S.unread[s.id] && !sel ? '<span class="attn-dot" title="Actividad nueva" aria-label="Actividad nueva"></span>' : ''}
      <span class="meta">${esc(s.last)}</span>
      <span class="acts"><button class="ib" data-act="rowmenu" data-id="${s.id}" aria-label="Acciones de ${esc(s.title)}">${icon('more')}</button></span>
    </div>`;
  };
  let tree = '';
  roots.forEach(s=>{ tree += row(s,0); list.filter(c=>c.parent===s.id).forEach(c=> tree += row(c,1)); });
  return `<div class="exp-head">
      <span class="exp-title">Sesiones</span>
      <button class="ib" data-act="newsession" aria-label="Nueva sesión en ${esc(p.name)} · ⌘N" title="Nueva sesión · ⌘N">${icon('plus')}</button>
    </div>
    <div class="exp-scroll" role="tree" aria-label="Sesiones de ${esc(p.name)}">
      <div class="exp-sect">Sesiones <span class="num">${list.length}</span></div>
      ${tree || `<div style="padding:8px;color:var(--t2);font-size:12.5px">Aún no hay sesiones en este proyecto.</div>`}
      <div class="exp-sect" style="margin-top:8px">Ramas locales y remotas</div>
      ${p.branchError ? `<div class="muted" role="alert">No se pudieron consultar las ramas: ${esc(p.branchError)}</div>` : (p.branchInventory ? p.branchInventory.branches.flatMap(b=>[b.localRef ? {name:b.localRef.replace(/^refs\/heads\//,''),local:true} : null,b.remoteRef ? {name:b.remoteRef.replace(/^refs\/remotes\//,''),local:false} : null].filter(Boolean)).map(b=>`<div class="row dim" style="cursor:default" title="${esc(b.name)} · ${b.local?'Local':'Remota'}">${icon('branch')}<span class="lbl mono">${esc(b.name)}</span><span class="num">${b.local?(b.name===p.branch?'Activa':'Local'):'Remota'}</span></div>`).join('') || '<div class="muted">Sin ramas</div>' : `<div class="row dim">${icon('branch')}<span class="lbl mono">${esc(p.branch || 'Consultando…')}</span></div>`)}
    </div>`;
}

function renderActExplorer(){
  const views = [['todo','Todo el plan','list'],['interv','Requiere intervención','bell'],['mias','Mis revisiones','review'],['sesion','Validación de permisos','bench']];
  return `<div class="exp-head"><span class="exp-title">Actividad</span></div>
  <div class="exp-scroll">
    <div class="exp-sect">Plan</div>
    <div class="row sel" style="cursor:default">${icon('queue')}<span class="lbl">Permisos heredados · r3</span><span class="meta num">${S.tasks.length}</span></div>
    <div class="exp-sect">Vistas guardadas</div>
    ${views.map(([id,n,i])=>`<button class="row ${S.act.filter===id?'sel':''}" data-act="actfilter" data-id="${id}">${icon(i)}<span class="lbl">${n}</span><span class="meta num">${countFilter(id)}</span></button>`).join('')}
    <div class="exp-sect">Ramas</div>
    <button class="row ${S.act.view==='cambios'?'sel':''}" data-act="actview" data-v="cambios">${icon('branch')}<span class="lbl mono" style="font-size:12px">fix/permisos-hijas</span><span class="meta">${S.act.merged?'integrada':'#131'}</span></button>
    <div class="row" style="cursor:default;color:var(--t2)">${icon('branch')}<span class="lbl mono" style="font-size:12px">main</span><span class="meta mono">${S.act.merged?S.act.mergeSha:'2cce893'}</span></div>
  </div>`;
}
function filterTasks(id){
  if (id==='interv') return S.tasks.filter(t=>['Pendiente de revisión','Esperando permiso','Pausada'].includes(t.state));
  if (id==='mias') return S.tasks.filter(t=>t.state==='Pendiente de revisión' || t.state==='Aceptada');
  if (id==='sesion') return S.tasks.filter(t=>['s24','s24a','s24b'].includes(t.session));
  return S.tasks;
}
const countFilter = id => filterTasks(id).length;

function renderBrainExplorer(){
  const items = S.brain.scope==='filigranas' ? S.brainItems : BRAIN_OTHER;
  const types = ['Todos','Decisión','Nota','Referencia','Artefacto'];
  const states = ['Vigentes','Propuestas','Sustituidas','Archivadas','Todas'];
  const cnt = t => t==='Todos'?items.length:items.filter(b=>b.type===t).length;
  return `<div class="exp-head"><span style="font-weight:600;font-size:14px;padding-left:4px">Brain</span></div>
  <div class="exp-scroll">
    <div class="exp-sect">Ámbito</div>
    <button class="row ${S.brain.scope==='filigranas'?'sel':''}" data-act="bscope" data-s="filigranas">${ISO_SMALL}<span class="lbl">filigranas-ide</span><span class="meta">este proyecto</span></button>
    <button class="row ${S.brain.scope==='mareas'?'sel':''}" data-act="bscope" data-s="mareas">${icon('lock')}<span class="lbl">mareas</span><span class="meta">solo lectura</span></button>
    <div class="exp-sect">Tipo</div>
    ${types.map(t=>`<button class="row ${S.brain.type===t?'sel':''}" data-act="btype" data-t="${t}"><span class="lbl">${t==='Todos'?'Todo':t==='Decisión'?'Decisiones':t+'s'}</span><span class="meta num">${cnt(t)}</span></button>`).join('')}
    <div class="exp-sect">Estado</div>
    ${states.map(t=>`<button class="row ${S.brain.state===t?'sel':''}" data-act="bstate" data-t="${t}"><span class="lbl">${t}</span></button>`).join('')}
  </div>`;
}

const SET_CATS = [['apariencia','General y apariencia','sun'],['proveedores','Proveedores y Jev','key'],['roles','Roles y permisos','shield'],['extensiones','Extensiones','puzzle'],['atajos','Atajos','keyboard'],['datos','Datos y diagnóstico','pulse'],['acerca','Acerca de Filigranas','info']];
const SET_INDEX = [
  ['apariencia','Tema'],['apariencia','Densidad'],['apariencia','Tamaño del texto'],['apariencia','Modo Calma'],['apariencia','Transparencia'],['apariencia','Color semántico'],['apariencia','Biblioteca de gestos'],['apariencia','Atmósfera'],
  ['proveedores','Claude'],['proveedores','Codex'],['proveedores','Antigravity'],['proveedores','Jev · origen de decisión'],['proveedores','Credenciales'],
  ['roles','Project Manager'],['roles','Implementador'],['roles','Reglas persistidas'],['roles','Control total'],
  ['extensiones','Unslop'],['extensiones','PixelFX'],['extensiones','Playwright'],['extensiones','Marked'],
  ['atajos','Paleta de comandos'],['atajos','Concentración'],
  ['datos','Exportar diagnóstico'],['datos','Simulación del espécimen'],['datos','Sin conexión'],['acerca','Versión'],['acerca','Polilla de papel'],
];
function renderSetExplorer(){
  const q = S.set.q.trim().toLowerCase();
  const hits = q ? SET_INDEX.filter(([c,l])=>l.toLowerCase().includes(q)) : [];
  return `<div class="exp-head"><span style="font-weight:600;font-size:14px;padding-left:4px">Ajustes</span></div>
  <div style="padding:0 8px 6px"><input id="setq" data-fid="setq" value="${esc(S.set.q)}" placeholder="Buscar ajustes" aria-label="Buscar ajustes" style="width:100%;height:28px;border:1px solid var(--hair);border-radius:6px;background:var(--content);padding:0 9px;font-size:12.5px"></div>
  <div class="exp-scroll">
    ${q ? (hits.length ? hits.map(([c,l])=>`<button class="row" data-act="setjump" data-c="${c}" data-l="${esc(l)}"><span class="lbl">${esc(l)}</span><span class="meta">${esc(SET_CATS.find(x=>x[0]===c)[1].split(' ')[0])}</span></button>`).join('') : `<div style="padding:8px;color:var(--t2);font-size:12.5px">Ningún ajuste coincide con «${esc(S.set.q)}».</div>`)
      : SET_CATS.map(([id,n,i])=>`<button class="row ${S.set.cat===id?'sel':''}" data-act="setcat" data-c="${id}">${icon(i)}<span class="lbl">${n}</span></button>`).join('')}
  </div>`;
}
/* ——— Inicio ——— */
const WATERMARK = `<div class="watermark" aria-hidden="true"><svg viewBox="0 0 400 300"><path d="M40 210c60 0 70-120 160-120s100 120 160 120"/><path d="M60 230c50 0 60-100 140-100s90 100 140 100"/><circle cx="200" cy="90" r="22"/><path d="M200 68v-30M178 90h-40M222 90h40"/><path d="M120 40v220M200 20v260M280 40v220" stroke-dasharray="1 6"/></svg></div>`;
function renderHome(){
  const a = attention();
  const fil = a.filter(x=>x.proj==='filigranas-ide').length;
  const s = S.sessions.s24, draft = S.drafts.s24;
  const h1 = a.length ? (fil>=2 ? `${['Dos','Tres','Cuatro','Cinco'][fil-2]||fil} decisiones te esperan en filigranas-ide.` : fil===1 ? 'Una decisión te espera en filigranas-ide.' : 'Nada te espera en filigranas-ide.') : 'Todo está al día.';
  const groups = {};
  PROJECTS.concat(S.extraProjects).forEach(p=>{ (groups[p.group] = groups[p.group]||[]).push(p); });
  const byProj = {}; a.forEach(x=>{ (byProj[x.proj]=byProj[x.proj]||[]).push(x); });
  return `<div class="home" data-scroll="home" data-backlit>
    <div class="home-in">
      ${WATERMARK}
      <div class="home-date">Sábado, 28 de noviembre · 21:21</div>
      <h1>${h1}</h1>
      <section class="continue" aria-label="Continuar">
        <div style="display:grid;gap:6px;min-width:0">
          <div class="k">${stateShape(S.streams.s24?'run':'idle')} Última sesión · ${esc(s.last)}</div>
          <div class="title">Validación de permisos</div>
          <div class="quote">«La ejecución en curso conserva el permiso con el que empezó, pero cualquier operación pendiente se invalida…»</div>
          <div class="row-meta"><span>filigranas-ide</span><span>${esc(s.branch)}</span><span>${plogo('claude')} Opus 5.5</span>${draft?`<span style="font-family:var(--sans);color:var(--t1)">Borrador sin enviar</span>`:''}</div>
        </div>
        <button class="btn primary" data-act="continue" data-fid="continue" style="height:34px;padding:0 16px">Continuar <span class="kbd" style="color:inherit;border-color:currentColor;opacity:.6">↩</span></button>
      </section>
      <section class="home-block" aria-label="Requiere intervención">
        <div class="h-sect"><h2>Requiere intervención</h2><span class="meta num">${a.length}</span></div>
        ${Object.entries(byProj).map(([p,items])=>`<div class="grp-label">${esc(p)}</div>${items.map(x=>`
          <button class="hrow" data-act="${x.act}" data-id="${x.id}" style="grid-template-columns:16px minmax(0,1fr) auto">${icon(x.icon)}<span style="min-width:0"><span class="n" style="display:block;font-weight:500">${esc(x.t)}</span><span class="p" style="font-family:var(--sans);font-size:12px">${esc(x.s)}</span></span><span class="w">Abrir ${icon('chev')}</span></button>`).join('')}`).join('') || `<p style="color:var(--t2)">Nada requiere tu intervención.</p>`}
      </section>
      <section class="home-block" aria-label="Proyectos">
        <div class="h-sect"><h2>Proyectos</h2><span class="meta">Ordenados por actividad</span></div>
        ${Object.entries(groups).map(([g,ps])=>`<div class="grp-label">${esc(g)}</div>${ps.map(p=>`
          <div class="hrow ${S._flashRow===p.id?'flash':''}" data-act="openproj" data-id="${p.id}" data-ctx="project" role="button" tabindex="0" aria-label="Abrir ${esc(p.name)}">
            ${p.stale?icon('warn'):p.branch?icon('branch'):icon('folder')}
            <span style="min-width:0"><span class="n" style="display:block">${esc(p.name)}</span><span class="p">${esc(p.path)}</span></span>
            <span class="a" title="${esc(p.state)}">${esc(p.state)}</span>
            <span class="w">${esc(p.last)}</span>
            <button class="ib" data-act="projrowmenu" data-id="${p.id}" aria-label="Acciones de ${esc(p.name)}">${icon('more')}</button>
          </div>`).join('')}`).join('')}
        <div class="home-actions">
          <button class="btn ghost" data-act="openfolder">${icon('folder')} Abrir carpeta…</button>
          <button class="btn ghost" data-act="clone">${icon('branch')} Clonar repositorio…</button>
          <button class="btn ghost" data-act="standalone">${icon('bench')} Conversación independiente</button>
        </div>
      </section>
    </div>
  </div>`;
}

/* ——— Workbench ——— */
function renderWorkbench(L){
  const s = sess();
  const thread = renderThreadSurface(s, L);
  if (L.mode==='thread') return thread;
  if (L.mode==='object') return `<div class="lens" style="flex:1" id="lens">${S.lens.origin?`<div class="return-bar"><button class="btn sm ghost" data-act="returnthread">${icon('chevl')} Volver al hilo</button><span style="color:var(--t2)">${esc(s?s.title:'')}</span><span style="flex:1"></span>${!narrow()&&layoutFits()?`<button class="ib" data-act="lensobject" title="Ver en paralelo">${icon('collapse')}</button>`:''}</div>`:''}${renderLens()}</div>`;
  return `${thread}<div class="divider" data-drag="lens" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Dividir hilo y herramienta" aria-valuenow="${L.lensW}"></div><div class="lens ${S._lensAnim?'anim-in':''}" style="width:${L.lensW}px" id="lens">${renderLens()}</div>`;
}
function layoutFits(){ return winWidth()-48-(S._L.expVisible&&!S._L.overlay?S.explorerW:0) >= 440*S.ts+306; }

function renderThreadSurface(s, L){
  if (!s) return `<div class="surface"><div class="empty center" style="flex:1" data-backlit>${WATERMARK}<h3>Aún no hay sesiones en este proyecto.</h3><p>Una sesión es una conversación con su propio contexto y permiso. Puedes empezar con el Project Manager o con una sesión directa.</p><button class="btn primary" data-act="newsession">${icon('plus')} Nueva sesión</button></div></div>`;
  const blocks = S.threads[s.id] || [];
  let body;
  if (s.historyError === true) body = `<div class="notice" role="alert">${icon('warn')}<div class="grow">No se pudo cargar el historial de esta sesión.<small>La base local respondió «database is locked» al leer 214 eventos. El borrador se conserva.</small></div><button class="btn sm" data-act="retryhistory">Reintentar</button></div>`;
  else if (s.historyError === 'loading') body = `<div class="receipt" style="padding:12px 0">${icon('clock')} Cargando historial…</div><div class="skeleton" style="width:62%"></div><div class="skeleton" style="width:88%"></div><div class="skeleton" style="width:40%"></div>`;
  else if (!blocks.length) body = `<div class="empty" style="padding:48px 0" data-backlit>${WATERMARK}<h3>${s.kind==='pm'?'Describe un objetivo para '+esc(proj().name)+'.':'Sesión directa en '+esc(proj().name)+'.'}</h3><p>${s.kind==='pm'?'El Project Manager propone un plan con tareas; nada se ejecuta hasta que lo apruebes.':'Escribe una instrucción o menciona un archivo con @. El agente trabaja con el permiso que ves en el compositor.'}</p></div>`;
  else body = blocks.map((b,i)=>renderBlock(b,i,s)).join('');
  const meta = s.kind==='pm' ? `${plogo(s.provider)} ${prov(s).name} · ${esc(modelName(s))}<span>·</span><span>Coordina ${sessionsOf(s.project).filter(x=>x.kind!=='pm').length} sesiones</span>` :
    `<span>${plogo(s.provider)} ${prov(s).name} · ${esc(modelName(s))}</span>${s.branch?`<span class="mono">${icon('branch')} ${esc(s.branch)}${s.wt?' · '+esc(s.wt):''}</span>`:''}${s.parent&&S.sessions[s.parent]?`<span>Hija de <button class="lnk" data-act="session" data-id="${s.parent}">${esc(S.sessions[s.parent].title)}</button></span>`:''}`;
  const head = s.historyError===true||s.historyError==='loading' ? '' : `<div class="sess-head"><div style="flex:1;min-width:0"><h1>${esc(s.title)}${s.num?` <span style="color:var(--t3);font-weight:400;font-variant-numeric:tabular-nums">#${s.num}</span>`:''}</h1><div class="sub">${meta}</div></div></div>`;
  const unseen = S.unseen[s.id]||0;
  return `<div class="surface" id="surface">
    <div class="thread-scroll" id="thread" data-scroll="thread-${s.id}" aria-label="Hilo de trabajo"><div class="doc">${head}${body}</div></div>
    ${unseen?`<button class="btn sm jump-new" data-act="jumpnew" style="bottom:${composerH()+30}px">${icon('chevd')} Ir a lo nuevo · ${unseen}</button>`:''}
    ${renderComposer(s, L)}
  </div>`;
}
const composerH = () => ($('.composer-zone')?.offsetHeight || 150) + 8;

function toolIcon(k){ return k==='search'?'search':k==='term'?'term':k==='edit'?'edit':'file'; }
function renderBlock(b, i, s){
  const key = `${s.id}-${i}`;
  switch(b.t){
    case 'user': {
      const st = b.status==='sending' ? 'Enviando…' : b.status==='failed' ? 'No se pudo enviar' : b.status==='queued' ? 'En cola para '+prov(s).name : (b.received?'Recibido':'');
      return `<div class="turn u-turn" id="turn-${key}">
        ${b.att&&b.att.length?`<div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${b.att.map(a=>`<span class="chip"><span>${esc(a)}</span></span>`).join('')}</div>`:''}
        <div class="u-bubble">${esc(b.text)}</div>
        <div class="u-meta ${b.status==='failed'?'err':''}">${st?`<span>${st}</span><span>·</span>`:''}<span class="num">${esc(b.time)}</span></div></div>`;
    }
    case 'agent': return `<div class="turn" id="turn-${esc(key)}">${agentHead(b,s)}<div class="a-body">${b.parts.map((p,j)=>renderPart(p,`${key}-${j}`,s)).join('')}${b.streaming?'<span class="stream-caret" aria-hidden="true"></span>':''}${b.stopped?`<div class="summary-tag">${icon('stop')} Detenida por ti · la sesión y el borrador se conservan</div>`:''}${b.summaryOnly&&!b.streaming?`<div class="summary-tag">${icon('info')} Resumen del agente · sin evidencia adjunta</div>`:''}</div></div>`;
    case 'event': return `<div class="event"><span class="line"></span>${icon('thread')}<span>${esc(b.text)}</span>${b.link?`<span>·</span><button class="lnk" data-act="${esc(b.link.act)}" data-id="${esc(b.link.id)}">${esc(b.link.label)}</button>`:''}<span style="margin-left:auto;color:var(--t3)" class="num">${esc(b.time)}</span></div>`;
    case 'newmark': return S.newmarkSeen[s.id] ? '' : `<div class="newmark" id="newmark" role="separator" aria-label="Contenido nuevo desde tu última lectura">Nuevo desde tu última lectura · ${esc(b.n)}</div>`;
    case 'perm': return renderPerm(S.perms[b.id]);
    case 'blocked': {
      const t12 = task('T-12'); const free = t12.state==='Aceptada';
      return free ? `<div class="notice">${icon('play')}<div class="grow">T-12 fue aceptada. Esta sesión puede empezar.<small>No se inicia sola: la cola espera tu indicación.</small></div><button class="btn sm primary" data-act="startT13">Iniciar ejecución</button></div>` :
        `<div class="notice">${icon('lock')}<div class="grow">Espera la aceptación de T-12.<small>La auditoría necesita la revisión r2 aceptada para leer un objeto estable.</small></div><button class="btn sm" data-act="task" data-id="T-12">Ver tarea</button></div>`;
    }
  }
  return '';
}
function agentHead(b, s){
  const ss = S.sessions[b.who] || s;
  const name = ss.kind==='pm' ? 'Project Manager' : prov(ss).name;
  const sub = ss.kind==='pm' ? `${prov(ss).name} · ${modelName(ss)}` : `${modelName(ss)} · sesión directa`;
  return `<div class="a-head">${plogo(ss.provider)}<b>${esc(name)}</b><span>${esc(sub)}</span><span>·</span><span class="num">${esc(b.time)}</span></div>`;
}
function renderPart(p, key, s){
  if (p.h) return `<h2>${p.h}</h2>`;
  if (p.p != null) return `<p>${p.p}</p>`;
  if (p.code) return `<div class="code"><div class="code-h"><span>${esc(p.code.name)}</span><button class="ib" data-act="copy" data-copy="code" aria-label="Copiar código" style="height:22px">${icon('copy')}<span style="font-size:11.5px">Copiar</span></button></div><pre>${p.code.src}</pre></div>`;
  if (p.tools){
    const open = S.open[key] ?? !!p.tools.open;
    return `<div class="tools ${open?'open':''}"><button class="tools-sum" data-act="toggletools" data-k="${esc(key)}" aria-expanded="${open}">${icon('chev','chev')}<span>${esc(p.tools.sum)}</span>${p.tools.running?'<span class="state-shape st-run" style="margin-left:4px"></span>':''}</button>
      <div class="tools-list">${p.tools.items.map(([k,v,o,d])=>`<div class="tool-row">${icon(toolIcon(k))}<span>${esc(v)}</span><span class="obj" title="${esc(o)}">${esc(o)}</span><span class="dur">${esc(d)}</span></div>`).join('')}
      ${(p.tools.blocks||[]).map((bl,bi)=>cmdBlock(bl, key+'-b'+bi)).join('')}</div></div>`;
  }
  if (p.artifact){ const a = p.artifact; const approved = a.kind==='plan' || a.approved;
    return `<button class="artifact" data-act="artifact" data-kind="${esc(a.kind)}" data-src="${esc(key)}">${approved?'<span class="fold" title="Versión aprobada"></span>':''}<span class="ic">${a.kind==='telar'?telarSVG('art-'+key.replace(/[^a-z0-9]/gi,''),30,36):icon(a.kind==='diff'?'diff':a.kind==='plan'?'queue':'file')}</span><span style="min-width:0"><span class="t" style="display:block">${esc(a.title)}</span><span class="m">${esc(a.meta)}${approved?' · versión aprobada':''}</span></span><span class="go">Abrir ${icon('chev')}</span></button>`; }
  if (p.result){ const r = p.result;
    return `<dl class="result"><dt>Hecho</dt><dd>${esc(r.done)}</dd><dt>Verificado</dt><dd>${esc(r.verified)}</dd><dt>Pendiente</dt><dd>${esc(r.pending)}</dd><dd class="links"><button class="btn sm" data-act="viewwork">Ver trabajo</button><button class="btn sm" data-act="viewchanges">Ver cambios</button></dd></dl>`; }
  if (p.plan) return `<div style="border-top:1px solid var(--hair);margin:4px 0 12px">${p.plan.map(id=>{const t=task(id);return `<button class="task" data-act="task" data-id="${esc(id)}" style="grid-template-columns:12px 44px minmax(0,1fr) auto">${taskShape(t)}<span class="id">${esc(id)}</span><span class="tt">${esc(t.title)}</span><span class="stt">${esc(t.state)}</span></button>`;}).join('')}</div>`;
  return '';
}
function cmdBlock(bl, key){
  const col = S.open[key]===false;
  return `<div class="cmdblock ${col?'collapsed':''}"><div class="cmd-h" data-act="togglecmd" data-k="${esc(key)}" role="button" tabindex="0" aria-expanded="${!col}">${icon('term')}<code>${esc(bl.cmd)}</code><span class="mono" style="font-size:11px">${esc(bl.cwd)}</span><span class="exit ${bl.exit?'bad':''}">${bl.exit==null?'en curso':'salida '+esc(bl.exit)}</span><span class="num">${esc(bl.dur||'')}</span><button class="ib" data-act="copy" data-copy="cmd" data-text="${esc(bl.cmd)}" aria-label="Copiar comando" style="height:20px">${icon('copy')}</button></div><div class="cmd-out">${esc(bl.out)}</div></div>`;
}
function taskShape(t){ const m = {'Aceptada':'done','Entregada':'done','Pendiente de revisión':'perm','Esperando permiso':'perm','Ejecutando':'run','Bloqueada':'block','En cola':'idle','Pausada':'pause','Preparada':'idle','Fallida':'fail'}; return stateShape(m[t.state]||'idle'); }

function renderPerm(p){
  const stale = p.state==='stale';
  const head = `<div class="perm-h">${icon('lock')}<div style="flex:1"><div class="t">Codex solicita ${esc(p.verb)} de ${esc(p.project)}</div><div class="s">${esc(p.agent)} · Pruebas de regresión F42 · ${esc(p.task)}</div></div></div>`;
  const grid = `<dl class="perm-grid"><dt>Proyecto</dt><dd>${esc(p.project)} · <span class="mono">${esc(p.branch)}</span> · ${esc(p.wt)}</dd><dt>Archivos</dt><dd>${p.files.map(f=>`<span class="mono">${esc(f)}</span>`).join('<br>')}</dd><dt>Alcance</dt><dd>${esc(p.scope)}</dd><dt>Consecuencia</dt><dd>${esc(p.consequence)}</dd><dt>Permiso efectivo</dt><dd>Con autorización · solicitado Control total, limitado por el PM</dd></dl>`;
  const diff = `<div class="perm-diff">${p.diff.map(l=>`<div style="${l[0]==='+'?'background:var(--add-bg)':''}">${esc(l)}</div>`).join('')}</div>`;
  let acts;
  if (p.state==='pending' || p.state==='requesting' || stale){
    const pend = p.state==='requesting';
    acts = `<div class="perm-acts" role="group" aria-label="Decisión de permiso">
      ${stale?`<span style="display:flex;gap:6px;align-items:center;font-size:12.5px">${icon('warn')} La revisión cambió: el PM bajó a ${esc(S.set.pmMode)}. Esta solicitud ya no es válida.</span><span class="grow"></span><button class="btn sm" data-act="permrefresh">Actualizar</button>`:`
      <label class="perm-scope"><select id="permscope" data-fid="permscope" style="height:26px;border:1px solid var(--ctrl);border-radius:6px;background:var(--raised);font-size:12px;padding:0 6px">
        <option value="once" ${p.scopeSel!=='session'?'selected':''}>Solo esta ejecución</option><option value="session" ${p.scopeSel==='session'?'selected':''}>Esta sesión · regla revocable</option></select></label>
      <span class="grow"></span>
      <button class="btn sm" data-act="permdeny" ${pend?'disabled':''}>Rechazar</button>
      <button class="btn sm primary ${pend?'pending':''}" data-act="permallow" ${pend?'disabled':''}>${pend?'<span class="spin"></span> Solicitando…':p.scopeSel==='session'?'Permitir en esta sesión':'Permitir una vez'}</button>`}
    </div>`;
  } else if (p.state==='allowed') acts = `<div class="perm-acts">${icon('check')}<span>Permitido ${p.scopeSel==='session'?'en esta sesión · regla revocable en Ajustes':'una vez'} · ejecución #51 · <span class="num">${esc(p.at)}</span></span></div>`;
  else acts = `<div class="perm-acts">${icon('x')}<span>Rechazado por ti · <span class="num">${esc(p.at)}</span> · la ejecución #51 se detuvo en este paso</span></div>`;
  return `<section class="perm ${['allowed','denied'].includes(p.state)?'done':''}" aria-label="Solicitud de permiso">${head}${['allowed','denied'].includes(p.state)?'':grid+diff}${acts}</section>`;
}

/* ——— Compositor ——— */
function renderComposer(s){
  const p = proj(); const busy = !!S.streams[s.id];
  const draft = S.drafts[s.id] || '';
  const chips = S.chipsBy[s.id] || [];
  const down = s.provider==='claude' && S.sim.claudeDown;
  const limited = s.requested && MODE_RANK[s.requested] > MODE_RANK[s.mode];
  const sugg = !draft && S.sugg[s.id] && !busy;
  const imp = S.improve[s.id];
  const q = S.queue[s.id]||[];
  let notice = '';
  if (down) notice = `<span class="notice" style="all:unset;display:inline-flex;gap:6px;align-items:center;font-family:var(--sans);color:var(--t1)">${icon('warn')} Claude no está conectado. <button class="lnk" data-act="go" data-dest="ajustes" data-cat="proveedores">Configurar</button></span>`;
  else if (limited) notice = `<span class="notice" style="all:unset;display:inline-flex;gap:6px;align-items:center;font-family:var(--sans);color:var(--t1)">${icon('shield')} Esta sesión queda limitada por el permiso del PM.</span>`;
  else if (s.historyError==='loading') notice = `<span style="font-family:var(--sans)">Cargando historial… el borrador sigue editable.</span>`;
  const effort = prov(s).efforts ? (s.effort||'Medio') : null;
  return `<div class="composer-zone"><div class="composer-inner">
    ${q.length?`<div class="ctx-line" style="font-family:var(--sans)">${icon('queue')} En cola · ${q.length} ${q.length>1?'mensajes':'mensaje'} para ${prov(s).name} en esta sesión <button class="lnk" data-act="unqueue">Retirar</button></div>`:''}
    <div class="ctx-line">${notice || `${esc(p.name)}${s.branch?` / ${esc(s.branch)}`:''}${s.wt?` · ${esc(s.wt)}`:''}`}</div>
    <div class="composer" id="composer-box">
      ${chips.length?`<div class="chips">${chips.map((c,i)=>`<span class="chip ${c.isNew?'new':''}" title="${esc(c.full||c.label)}">${icon(c.icon||'file')}<span>${esc(c.label)}</span><button data-act="rmchip" data-i="${i}" aria-label="Quitar referencia ${esc(c.label)}">${icon('x')}</button></span>`).join('')}</div>`:''}
      <div class="ta-wrap">
        <textarea id="composer" data-fid="composer" rows="2" aria-label="Mensaje para ${esc(s.kind==='pm'?'Project Manager':prov(s).name)}" placeholder="${sugg?'':busy?'Escribe para encolar o interrumpir…':s.kind==='pm'?'Describe un objetivo…':'Escribe una instrucción · @ para referenciar · / para comandos'}">${esc(draft)}</textarea>
        ${sugg?`<div class="ta-ghost" id="ghost">${esc(S.sugg[s.id])}<span class="tabhint">Tab</span></div>`:''}
      </div>
      ${sugg?`<div class="sugg-bar"><span>Sugerencia local · no se envía sola</span><button class="lnk" data-act="usesugg" style="color:var(--t2)">Usar sugerencia</button><button class="lnk" data-act="dropsugg" style="color:var(--t2)">Descartar</button></div>`:''}
      ${imp?renderImprove(s, imp):''}
      <div class="cband">
        <button class="ib" data-act="plusmenu" aria-label="Añadir" aria-haspopup="menu" title="Adjuntar, referenciar o mejorar">${icon('plus')}</button>
        <button class="ib" data-act="agentmenu" aria-haspopup="menu" title="${s.kind==='pm'?'Project Manager':'Sesión directa'}"><span class="cl-ico">${icon(s.kind==='pm'?'person':'bench')}</span><span class="cl-agent">${s.kind==='pm'?'Project Manager':'Sesión directa'}</span>${icon('chevd')}</button>
        <button class="ib" data-act="modelmenu" aria-haspopup="menu" ${down?'style="text-decoration:line-through"':''}>${plogo(s.provider)} <span class="cl-model">${esc(modelName(s))}</span>${effort?`<span class="cl-eff"> · ${effort}</span>`:''}${icon('chevd')}</button>
        <span class="grow"></span>
        <button class="ib" data-act="bobina" aria-label="Contexto: ${s.ctx?Math.round(s.ctx.used/s.ctx.total*100)+' %':'no disponible'}" title="Contexto de la sesión">${bobina(s)}</button>
        <button class="ib perm-eff" data-act="permmenu" aria-haspopup="menu" title="Permiso efectivo · ${esc(s.mode)}">${icon('shield')}<span class="cl-mode">${esc(s.mode)}</span></button>
        ${busy ? ((draft.trim()||chips.some(c=>c.attachment))?`<button class="ib" data-act="send" style="color:var(--t1)">Encolar</button>`:'')+`<button class="send stop" data-act="stop" aria-label="Detener ejecución" title="Detener">${icon('stop')}</button>`
          : `<button class="send" data-act="send" id="sendbtn" aria-label="Enviar · Intro" title="Enviar · ↩" ${(draft.trim()||chips.some(c=>c.attachment))&&!down?'':'disabled'}>${icon('up')}</button>`}
      </div>
    </div>
    ${S.sendErr[s.id]?`<div class="composer-err" role="alert">${icon('warn')} No se pudo enviar este mensaje. El borrador se ha conservado. <button class="lnk" data-act="send">Reintentar</button></div>`:''}
  </div></div>`;
}
function renderImprove(s, imp){
  if (imp.state==='working') return `<div class="improve"><div class="lab"><span>Mejorar prompt · preparando propuesta…</span></div></div>`;
  const stale = (S.drafts[s.id]||'') !== imp.base;
  return `<div class="improve" role="group" aria-label="Propuesta de mejora"><div class="lab"><span>Propuesta · ${stale?'basada en un borrador anterior':'mismo alcance, modelo y permiso'}</span><button class="lnk" data-act="impdiscard">Descartar</button></div>
    <div class="prop">${imp.html}</div>
    <div class="acts"><button class="btn sm primary" data-act="impuse">Usar propuesta</button><button class="btn sm" data-act="impkeep">Mantener original</button></div></div>`;
}
/* ——— Herramientas (lente única) ——— */
function renderLens(){
  const tool = S.lens.tool, T = TOOLS[tool];
  const tabs = S.lens.tabs[tool] || [];
  const act = S.lens.active[tool];
  const tabsHtml = tabs.length ? `<div class="tabs" role="tablist">${tabs.map(t=>`<div class="tab ${act===t.id?'on':''} ${S._flashTab===t.id?'flash':''}" role="tab" aria-selected="${act===t.id}" data-act="lenstab" data-id="${t.id}" data-tab="${t.id}" tabindex="0" title="${esc(t.title||t.label)}">${t.id==='__tree'?icon('folder'):''}<span class="n">${esc(t.label)}</span>${t.dirty?'<span class="dirty" aria-label="Cambios sin guardar"></span>':''}${t.stitch?`<svg class="stitch" viewBox="0 0 12 12" aria-label="Guardado"><path d="M2.5 6.5l2.3 2.3L9.5 3.5" fill="none" stroke="var(--t1)" stroke-width="1.6" stroke-linecap="round"/></svg>`:''}${t.fixed?'':`<button class="x" data-act="closetab" data-id="${t.id}" aria-label="Cerrar ${esc(t.label)}">${icon('x')}</button>`}</div>`).join('')}</div>` : '<span style="flex:1"></span>';
  return `<div class="lens-bar">
      <button class="tool-switch" data-act="toolsmenu" aria-haspopup="menu" title="${esc(T.d)}">${icon(T.i)} ${T.n} ${icon('chevd')}</button>
      ${tabsHtml}
      ${S._L.mode==='parallel'?`<button class="key sm lens-amp" data-act="lensobject" aria-label="Ampliar herramienta a toda la mesa" title="Ampliar · la conversación sigue a un clic">${icon('expand')}<span>Ampliar</span></button>`:''}
      <button class="ib" data-act="closelens" aria-label="Cerrar herramienta · ⌘J" title="Cerrar · ⌘J">${icon('x')}</button>
    </div>
    <div class="lens-body" data-scroll="lens-${tool}-${act||''}" id="lensbody">${renderTool(tool, act)}</div>`;
}
function renderTool(tool, act){
  switch(tool){
    case 'observar': return renderObservar();
    case 'archivos': return act==='__tree' ? renderTree() : renderEditor(act);
    case 'revision': return renderDiffView(act);
    case 'objeto': return renderObjeto(act);
    case 'studio': return act==='refs' ? renderStudioRefs() : renderStudio();
    case 'navegador': return renderBrowser();
    case 'entorno': return renderEnv();
  }
}

function renderObservar(){
  const s = sess();
  if (!s || s.id!=='s24' && s.id!=='s24a') return `<div class="lens-sub">Ámbito <b class="mono">Esta sesión</b></div><div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Esta sesión aún no ha tocado archivos.</h3><p>Observar lista solo lo que la sesión activa ha leído o modificado. Para ver todo el proyecto, abre Archivos.</p><button class="btn sm" data-act="opentool" data-t="archivos">Abrir Archivos</button></div>`;
  const following = S.follow;
  const file = FILES['spawn.rs'];
  return `<div class="lens-sub">Ámbito <b class="mono">Esta sesión</b><span>·</span><span class="mono">${esc(s.wt)}</span><span style="flex:1"></span>
    <button class="btn sm ${following==='on'?'primary':''}" data-act="follow" aria-pressed="${following==='on'}">${icon('eye')} ${following==='on'?'Siguiendo a '+prov(s).name:following==='suspended'?'Seguir de nuevo':'Seguir agente'}</button></div>
    ${following==='suspended'?`<div class="lens-sub" style="color:var(--t1)">${icon('pause')} Seguimiento suspendido porque estás leyendo. El archivo no cambiará solo.</div>`:''}
    <div style="padding:6px 8px">${CHANGES.map(c=>`<button class="file-row ${S.obsSel===c.path?'sel':''}" data-act="obsfile" data-p="${esc(c.path)}"><span class="mk">${c.mk}</span><span class="fp"><bdi>${esc(c.path)}</bdi></span><span class="st">+${c.add} −${c.del}</span></button>`).join('')}
    <div class="file-row" style="cursor:default;color:var(--t3)"><span class="mk">L</span><span class="fp"><bdi>src/stores/permissions.ts</bdi></span><span class="st">leído</span></div></div>
    <div class="breadcrumb" style="border-top:1px solid var(--hair)">${icon('file')}<span class="mono">${esc(S.obsSel)}</span><span class="grow"></span><button class="btn sm ghost" data-act="obsdiff">Ver diff</button></div>
    <div class="editor" id="obsprev" data-follow-watch><div class="gutter">${file.text.split('\n').map((_,i)=>`<div class="${i===8?'cur':''}">${i+1}</div>`).join('')}</div><div class="ed-text" tabindex="0" aria-label="Vista previa de solo lectura">${highlight(file.text,'rust')}</div></div>`;
}

function renderTree(){
  const p = proj();
  const walk = (nodes, depth, base) => nodes.map(n => n.d ? `<div class="row" style="padding-left:${8+depth*12}px;min-height:28px;cursor:default">${icon('folder')}<span class="lbl">${esc(n.d)}</span></div>${walk(n.ch, depth+1, base+n.d+'/')}`
    : `<button class="row" style="padding-left:${8+depth*12}px;min-height:28px" data-act="openfile" data-file="${esc(n.f)}" data-ctx="file" data-path="${esc(base+n.f)}">${icon('file')}<span class="lbl mono" style="font-size:12px">${esc(n.f)}</span>${CHANGES.some(c=>c.path===base+n.f)?'<span class="mk">M</span>':''}</button>`).join('');
  return `<div class="lens-sub">Ámbito <b class="mono">Todo el proyecto</b><span>·</span><span class="mono">${esc(p.path)}</span></div><div style="padding:6px 8px 16px">${p.id==='filigranas'?walk(TREE,0,''):`<div class="row" data-act="openfile" data-file="format.ts@mareas">${icon('file')}<span class="lbl mono">src/lib/format.ts</span></div>`}</div>`;
}

function highlight(src, lang){
  let h = esc(src);
  h = h.replace(/(\/\/[^\n]*)/g, '<span class="cm">$1</span>');
  const kws = lang==='rust' ? ['use','pub','fn','let','impl','enum','struct','return','match','if','else','mut','Ok','Result','self','crate','super'] : ['export','function','const','let','return','if','import','from','type','null'];
  h = h.replace(new RegExp(`(?<![\\w-])(${kws.join('|')})(?![\\w-])(?![^<]*<\\/span>)`, 'g'), '<span class="kw">$1</span>');
  return h;
}
function renderEditor(id){
  const f = FILES[id];
  if (!f) return `<div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">No se encontró este archivo.</h3><p>La ruta ya no existe en el worktree. No se abre otra ruta resolviéndola desde el directorio global.</p><div style="display:flex;gap:6px"><button class="btn sm" data-act="opentool" data-t="archivos">Revelar raíz</button><button class="btn sm ghost" data-act="toast" data-t="Árbol recargado · sin cambios">Recargar</button></div></div>`;
  const tab = (S.lens.tabs.archivos||[]).find(t=>t.id===id) || {};
  const text = tab.text ?? f.text;
  const p = proj(f.proj);
  return `<div class="breadcrumb">${icon('folder')}<span>${esc(p.name)}</span><span>/</span><span class="mono">${esc(f.path)}</span><span class="grow"></span>
    ${tab.saveErr?`<span style="color:var(--t1);display:inline-flex;gap:5px;align-items:center">${icon('warn')} No se pudo guardar · solo lectura</span><button class="btn sm" data-act="savefile">Reintentar</button>`:''}
    <button class="btn sm ${tab.dirty?'':'ghost'}" data-act="savefile" ${tab.dirty?'':'disabled'} title="Guardar · ⌘S">${tab.saving?'<span class="spin"></span> Guardando…':'Guardar'}</button>
    <button class="ib" data-act="seltochat" title="Enviar selección al compositor como referencia" aria-label="Enviar selección al compositor">${icon('at')}</button></div>
    ${f.proj!==S.project?`<div class="lens-sub">${icon('info')} Archivo de <b>${esc(p.name)}</b> · raíz <span class="mono">${esc(p.path)}</span>. Verlo no cambia la sesión ni la rama.</div>`:''}
    <div class="editor"><div class="gutter">${text.split('\n').map((_,i)=>`<div>${i+1}</div>`).join('')}</div><div class="ed-text" contenteditable="plaintext-only" spellcheck="false" data-edit="${esc(id)}" data-fid="ed-${esc(id)}" aria-label="Editor de ${esc(f.path)}">${highlight(text, f.lang)}</div></div>`;
}

function renderDiffView(act){
  if (act==='report') return `<div class="kdoc paper"><div class="ktype">${icon('file')} Informe · ayer 19:10</div><h1>Medición · apertura de diff</h1><div class="body"><p>30 aperturas del mismo diff de 4.012 líneas en build release, Mac de referencia de 16 GB.</p><p>p50 1.610 ms · p95 1.840 ms. El render síncrono de todas las líneas supone 1.510 ms del p95.</p><p>Propuesta: virtualizar por hunk preservando foco y selección. Pendiente de aprobación.</p></div></div>`;
  const files = CHANGES;
  return `<div class="lens-sub"><span>Base <b class="mono">main @ 2cce893</b></span>${icon('fwd')}<span>Destino <b class="mono">fix/permisos-hijas @ ${S.act.prHead}</b></span><span>·</span><span>Esta sesión · sin staged</span></div>
   ${S.act.hunk?`<div class="lens-sub" style="color:var(--t1)">${icon('check')} Hunk seleccionado · <span class="mono">${esc(S.act.hunk)}</span><span style="flex:1"></span><button class="btn sm" data-act="hunkref">Referenciar en el compositor</button></div>`:''}
   <div class="diff">${files.map(f=>renderDiffFile(f.path)).join('')}</div>`;
}
function renderDiffFile(path){
  const c = CHANGES.find(x=>x.path===path);
  return `<div class="diff-file"><div class="diff-fh"><span class="mk">${c.mk}</span><span class="p" title="${esc(path)}">${esc(path)}</span><span class="mono" style="font-size:11.5px;color:var(--t2)">+${c.add} −${c.del}</span></div>
    ${(DIFFS[path]||[]).map((h,hi)=>{ const id = `${path.split('/').pop()}:${h.lines.find(l=>l[2])?.[2]||''}`; return `<div class="hunk ${S.act.hunk===id?'sel':''}"><div class="hunk-h" data-act="selhunk" data-h="${esc(id)}" role="button" tabindex="0"><span>${esc(h.h)}</span><span>${S.act.hunk===id?'Seleccionado':'Seleccionar'}</span></div>
      ${h.lines.map(([sg,a,b,tx])=>`<div class="dl ${sg==='+'?'add':sg==='-'?'del':''}"><span class="ln">${a??''}</span><span class="ln">${b??''}</span><span class="sg" aria-label="${sg==='+'?'añadida':sg==='-'?'eliminada':''}">${sg==='+'?'+':sg==='-'?'−':''}</span><span class="tx">${esc(tx)}</span></div>`).join('')}</div>`; }).join('')}</div>`;
}

function renderTerminal(){
  const s = sess();
  return `<div class="lens-sub"><span class="mono">${esc(proj().path)}/${esc(s?.wt||'')}</span><span>·</span><span class="mono">${icon('branch')} ${esc(s?.branch||'main')}</span><span style="flex:1"></span>${S.term.running?`<button class="btn sm" data-act="termstop">${icon('stop')} Detener proceso</button>`:''}</div>
  <div class="term" id="term">${S.term.blocks.map(b=>`<div class="cmdblock ${b.collapsed?'collapsed':''}"><div class="cmd-h" data-act="termcollapse" data-id="${b.id}" role="button" tabindex="0">${icon('chev')}<code>${esc(b.cmd)}</code><span class="exit ${b.exit?'bad':''}">${b.exit==null?'en curso':'salida '+b.exit}</span><span class="num">${esc(b.dur||'')}</span><button class="ib" data-act="copy" data-copy="cmd" data-text="${esc(b.out)}" aria-label="Copiar salida" style="height:20px">${icon('copy')}</button></div><div class="cmd-out">${esc(b.out)}</div></div>`).join('')}
  <form class="term-in" data-form="term"><span class="pr">${esc(s?.wt||'~')} %</span><input id="termin" data-fid="termin" autocomplete="off" spellcheck="false" aria-label="Terminal" value="${esc(S.term.input)}" placeholder="git log --oneline -5"></form></div>`;
}

/* Studio: capturas como contenido del usuario (no siguen el tema) */
function shotSvg(ver){
  const v3 = ver==='v3';
  return `<svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice"><rect width="1440" height="900" fill="#FAFAFA"/><rect width="1440" height="48" fill="#F4F4F4"/><circle cx="28" cy="24" r="6" fill="#ff5f57"/><circle cx="48" cy="24" r="6" fill="#febc2e"/><circle cx="68" cy="24" r="6" fill="#28c840"/><rect x="560" y="12" width="320" height="24" rx="6" fill="#EDEDED"/>
  <rect y="48" width="48" height="826" fill="#F4F4F4"/><rect x="48" y="48" width="232" height="826" fill="#EDEDED"/>${[0,1,2,3,4].map(i=>`<rect x="64" y="${100+i*36}" width="${150-i*12}" height="10" rx="3" fill="#C9C9C9"/>`).join('')}<rect x="56" y="${92+36}" width="216" height="26" rx="4" fill="#E0E0E0"/>
  <rect x="380" y="110" width="${v3?520:480}" height="14" rx="4" fill="#D9D9D9"/><rect x="380" y="140" width="640" height="10" rx="4" fill="#E3E3E3"/><rect x="380" y="160" width="600" height="10" rx="4" fill="#E3E3E3"/><rect x="380" y="180" width="520" height="10" rx="4" fill="#E3E3E3"/>
  <rect x="640" y="230" width="380" height="${v3?40:52}" rx="10" fill="#EDEDED"/>
  <rect x="380" y="300" width="640" height="${v3?44:60}" rx="8" fill="none" stroke="#D6D6D6"/>
  <rect x="380" y="${v3?660:630}" width="640" height="${v3?84:128}" rx="8" fill="#fff" stroke="#737373"/><rect x="400" y="${v3?680:654}" width="260" height="10" rx="4" fill="#D0D0D0"/>
  <rect x="${v3?968:960}" y="${v3?706:716}" width="36" height="28" rx="7" fill="#242424"/>
  <rect y="874" width="1440" height="26" fill="#F4F4F4"/></svg>`;
}
function renderStudio(){
  const st = S.studio; const sel = st.annos.find(a=>a.n===st.sel);
  return `<div class="studio">
    <div class="studio-tools">
      <button class="btn sm ${!st.region?'primary':''}" data-act="studiomode" data-m="compare" aria-pressed="${!st.region}">${icon('compare')} Comparar</button>
      <button class="btn sm ${st.region?'primary':''}" data-act="studiomode" data-m="region" aria-pressed="${st.region}">${icon('region')} Seleccionar región</button>
      <span class="grow"></span>
      <span style="font-size:12px;color:var(--t2)" class="num">1440 × 900 · 100 %</span>
      <button class="btn sm ghost" data-act="lenstab" data-id="refs">${icon('bookmark')} Referencias</button>
    </div>
    <div class="canvas-wrap trama">
      <div class="shot" id="shot" style="--split:${st.region?100:st.split}%">
        <span class="fold" style="z-index:4;width:18px;height:18px" title="v2 · versión aprobada"></span>
        ${shotSvg('v2')}
        ${st.region?'':`<div class="b-side">${shotSvg('v3')}</div>`}
        <span class="ver-tag" style="left:8px">v2 · aprobada</span>
        ${st.region?'':`<span class="ver-tag" style="right:8px">v3 · recibida 21:16</span><div class="split-h"><button data-drag="split" role="slider" aria-label="División entre v2 y v3" aria-valuenow="${Math.round(st.split)}" aria-valuemin="0" aria-valuemax="100" tabindex="0">${icon('compare')}</button></div>`}
        ${st.annos.map(a=>`<button class="anno ${st.sel===a.n?'sel':''}" style="left:${a.x}%;top:${a.y}%;width:${a.w}%;height:${a.h}%" data-act="selanno" data-n="${a.n}" aria-label="Anotación ${a.n} sobre v2"><span class="n">${a.n}</span></button>`).join('')}
        ${st.drawing?`<div class="drawing" style="left:${st.drawing.x}%;top:${st.drawing.y}%;width:${st.drawing.w}%;height:${st.drawing.h}%"></div>`:''}
      </div>
    </div>
    <div class="inspector">
      ${sel?`<div style="display:flex;justify-content:space-between;align-items:center"><b>Anotación ${sel.n} · snapshot ${sel.ver}</b><span class="num" style="color:var(--t2)">x ${Math.round(sel.x*14.4)} · y ${Math.round(sel.y*9)} · ${Math.round(sel.w*14.4)}×${Math.round(sel.h*9)} px</span></div>
      <textarea data-anno="${sel.n}" data-fid="anno-${sel.n}" aria-label="Instrucción para la región">${esc(sel.text)}</textarea>
      <div style="color:var(--t2);font-size:12px">${icon('info')} La v3 llegó después de anotar. Las anotaciones siguen ancladas a v2 y no se aplican a v3 sin tu indicación.</div>`:`<div style="color:var(--t2)">${st.region?'Arrastra sobre la captura para marcar una región.':'Mueve la división o usa las flechas con el control enfocado para comparar v2 y v3 al mismo zoom.'}</div>`}
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm primary" data-act="annotochat" ${st.annos.length?'':'disabled'}>Adjuntar ${st.annos.length} ${st.annos.length===1?'anotación':'anotaciones'} al compositor</button>${sel?`<button class="btn sm ghost" data-act="delanno" data-n="${sel.n}">Quitar anotación</button>`:''}</div>
    </div></div>`;
}
function renderStudioRefs(){
  const refs = [
    ['Captura de investigación compartida','Subida por ti · R01','Composición, material','Contenido dominante; conversación y documento comparten ventana.','Fondo fotográfico, blanco obligatorio en oscuro.'],
    ['Zed · Agent Panel','zed.dev · R27','Hilos, contexto','Seguir al agente como opción, nunca por defecto.','Copiar su disposición.'],
    ['Things · encabezados','culturedcode.com · R30','Jerarquía','Pocas prioridades reales arriba.','Kanban como requisito.'],
  ];
  return `<div class="lens-sub">Biblioteca de referencias · filigranas-ide · ${refs.length}</div><div style="padding:4px 14px 20px">${refs.map(r=>`<div style="padding:12px 0;border-bottom:1px solid var(--hair);display:grid;gap:4px;font-size:12.5px"><b style="font-size:13px">${esc(r[0])}</b><span style="color:var(--t3)">${esc(r[1])} · ${esc(r[2])}</span><span><span style="color:var(--t2)">Tomar:</span> ${esc(r[3])}</span><span><span style="color:var(--t2)">Evitar:</span> ${esc(r[4])}</span></div>`).join('')}</div>`;
}

function renderBrowser(){
  const b = S.browser, url = b.hist[b.idx];
  const ok = url.startsWith('localhost:1420');
  let body;
  if (b.loading) body = `<div class="empty center"><p>${icon('clock')} Cargando ${esc(url)}…</p></div>`;
  else if (ok) body = `<div class="page-frame"><div style="background:#FAFAFA;color:#171717;border-radius:6px;box-shadow:var(--menu-shadow);aspect-ratio:16/10;overflow:hidden;position:relative">${shotSvg('v3')}</div><div style="font-size:12px;color:var(--t2);margin-top:10px">Compilación de desarrollo · vite · última recarga 21:16</div></div>`;
  else body = `<div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">No se pudo cargar ${esc(url)}.</h3><p>La conexión fue rechazada (ECONNREFUSED). Ningún servicio escucha en ese puerto según Entorno.</p><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" data-act="brreload">Reintentar</button><button class="btn sm ghost" data-act="opentool" data-t="entorno">Ver Entorno</button><button class="btn sm ghost" data-act="toast" data-t="Se abriría en el navegador del sistema">Abrir en navegador externo</button></div></div>`;
  return `<div class="addr"><button class="ib" data-act="brback" ${b.idx?'':'disabled'} aria-label="Atrás">${icon('back')}</button><button class="ib" data-act="brfwd" ${b.idx<b.hist.length-1?'':'disabled'} aria-label="Adelante">${icon('fwd')}</button><button class="ib" data-act="brreload" aria-label="Recargar">${icon('refresh')}</button>
    <form data-form="url"><input id="brurl" data-fid="brurl" value="${esc(url)}" aria-label="Dirección" spellcheck="false"></form><button class="ib" data-act="brref" title="Adjuntar URL al compositor" aria-label="Adjuntar URL al compositor">${icon('at')}</button></div>${body}`;
}

function renderEnv(){
  const e = S.env;
  const svcs = [
    {id:'vite', n:'vite · dev', port:':1420', src:'proceso local', kind:'proc'},
    {id:'postgres', n:'postgres', port:':5432', src:'docker compose', kind:'docker'},
    {id:'redis', n:'redis', port:':6379', src:'docker compose', kind:'docker'},
  ];
  const sel = svcs.find(s=>s.id===e.sel);
  const docker = !S.sim.noDocker;
  return `<div class="lens-sub">Ámbito <b class="mono">Este proyecto</b><span>·</span><span>Fuente: procesos locales${docker?' y Docker 27.3':''}</span></div>
   ${docker?'':`<div style="padding:8px 14px"><div class="notice">${icon('info')}<div class="grow">Docker no está disponible en este equipo.<small>Los contenedores del proyecto no se pueden consultar. Los procesos locales siguen visibles.</small></div><button class="btn sm" data-act="toast" data-t="Docker sigue sin responder">Comprobar de nuevo</button></div></div>`}
   <div style="padding:6px 8px">${svcs.filter(s=>docker||s.kind==='proc').map(s=>`<button class="file-row ${e.sel===s.id?'sel':''}" data-act="envsel" data-id="${s.id}" style="grid-template-columns:16px minmax(0,1fr) auto auto">${stateShape(e.svc[s.id]==='En ejecución'?'done':'idle')}<span>${esc(s.n)} <span style="color:var(--t3)">${esc(s.src)}</span></span><span class="st">${s.port}</span><span class="st">${esc(e.svc[s.id])}</span></button>`).join('')}</div>
   ${sel && (docker||sel.kind==='proc') ? `<div style="border-top:1px solid var(--hair);padding:12px 14px;display:grid;gap:10px">
     <div style="display:flex;align-items:center;gap:8px"><b>${esc(sel.n)}</b><span class="badge">${esc(e.svc[sel.id])}</span><span style="flex:1"></span>
     ${e.confirm===sel.id ? `<span style="font-size:12px;color:var(--t2)">${e.svc[sel.id]==='En ejecución'?'Detener':'Iniciar'} ${esc(sel.n)} (${sel.port}) en filigranas-ide</span><button class="btn sm" data-act="envcancel">Cancelar</button><button class="btn sm primary" data-act="envtoggle" data-id="${sel.id}">${e.svc[sel.id]==='En ejecución'?'Detener':'Iniciar'}</button>`
       : `<button class="btn sm" data-act="envask" data-id="${sel.id}">${e.svc[sel.id]==='En ejecución'?'Detener…':'Iniciar…'}</button>`}
     <button class="btn sm ghost" data-act="envcopy" data-id="${sel.id}">Copiar comando al terminal</button></div>
     ${e.svc[sel.id]==='En ejecución'?cmdBlock({cmd:'logs · '+sel.n, cwd:sel.port, exit:null, dur:'', out:'  VITE v6.2.1  ready in 412 ms\n  ➜  Local:   http://localhost:1420/\n  21:16:02 [vite] hmr update /src/ui/Composer.tsx'}, 'env-'+sel.id):`<div style="color:var(--t2);font-size:12.5px">Detenido. No hay logs nuevos; abrir esta vista no inicia el servicio.</div>`}
   </div>` : ''}`;
}
/* ——— Actividad: dos lecturas del mismo trabajo ——— */
function renderActivity(){
  const A = S.act;
  const head = `<div class="act-head">
    <div class="ttl"><b>Permisos heredados</b><span>Plan r3 · Project Manager · ${A.filter==='todo'?'todas las tareas':esc({interv:'requiere intervención',mias:'mis revisiones',sesion:'sesión Validación de permisos'}[A.filter])}</span></div>
    <div class="seg" role="tablist" aria-label="Lectura"><button class="${A.view==='trabajo'?'on':''}" data-act="actview" data-v="trabajo" role="tab" aria-selected="${A.view==='trabajo'}">Trabajo</button><button class="${A.view==='cambios'?'on':''}" data-act="actview" data-v="cambios" role="tab" aria-selected="${A.view==='cambios'}">Cambios</button></div>
    ${A.view==='trabajo' ? `<div class="seg" aria-label="Representación"><button class="${A.rep==='lista'?'on':''}" data-act="actrep" data-r="lista" title="Lista">${icon('list')}<span class="hide-narrow">Lista</span></button><button class="${A.rep==='grafo'?'on':''}" data-act="actrep" data-r="grafo" title="Grafo de dependencias">${icon('graph')}<span class="hide-narrow">Grafo</span></button><button class="${A.rep==='crono'?'on':''}" data-act="actrep" data-r="crono" title="Cronología">${icon('clock')}<span class="hide-narrow">Cronología</span></button></div>`
      : `<div class="seg" aria-label="Representación"><button class="${A.cview==='archivos'?'on':''}" data-act="actcview" data-r="archivos">${icon('file')}<span class="hide-narrow">Archivos</span></button><button class="${A.cview==='historial'?'on':''}" data-act="actcview" data-r="historial">${icon('commit')}<span class="hide-narrow">Historial</span></button></div>`}
  </div>`;
  return `<div class="act">${head}${A.view==='trabajo'?renderWork():renderChanges()}</div>`;
}

function renderWork(){
  const A = S.act;
  let left;
  const tasks = filterTasks(A.filter);
  if (A.rep==='lista'){
    const groups = ['Requiere intervención','En curso','En espera','Cerradas'];
    left = `<div class="pane list" id="worklist" data-scroll="worklist">${groups.map(g=>{ const ts = tasks.filter(t=>groupOf(t)===g); if(!ts.length) return ''; return `<div class="exp-sect" style="padding-left:10px">${g}<span class="num">${ts.length}</span></div>${ts.map(t=>`
      <button class="task ${A.sel===t.id?'sel':''} ${S._flashTask===t.id?'flash':''}" data-act="seltask" data-id="${t.id}" data-ctx="task" aria-current="${A.sel===t.id}">${taskShape(t)}<span class="id">${t.id}</span><span class="tt">${esc(t.title)}<small>${esc(t.role)} · ${esc(subOf(t))}</small></span><span class="stt">${esc(t.state)}</span></button>`).join('')}`; }).join('')}
      <span class="seam ${A.loading?'broken':''}" id="seam" aria-hidden="true"></span></div>`;
  } else if (A.rep==='grafo') left = `<div class="pane list" style="flex:0 0 52%;padding:0">${renderTaskGraph()}</div>`;
  else left = `<div class="pane list"><div class="exp-sect" style="padding-left:2px">Hoy · eventos registrados</div><ul class="timeline">${TIMELINE.map(([tm,txt,id])=>`<li><span class="tm">${tm}</span><span class="dot ${A.sel===id?'f':''}"></span><button style="text-align:left" data-act="seltask" data-id="${id.startsWith('T-')?id:'T-12'}"><span style="${A.sel===id?'font-weight:600':''}">${esc(txt)}</span></button></li>`).join('')}</ul><p style="font-size:12px;color:var(--t3);margin-top:12px">Solo eventos reales del núcleo. Sin estimaciones de duración.</p></div>`;
  return `<div class="split">${left}<div class="pane detail" data-scroll="taskdetail">${A.loading?`<div class="detail-in"><div class="skeleton" style="width:40%;height:18px"></div><div class="skeleton" style="width:70%"></div><div class="skeleton" style="width:55%"></div></div>`:renderTaskDetail(task(A.sel))}</div></div>`;
}
function groupOf(t){
  if (['Pendiente de revisión','Esperando permiso','Pausada'].includes(t.state)) return 'Requiere intervención';
  if (['Ejecutando'].includes(t.state)) return 'En curso';
  if (['Aceptada','Entregada'].includes(t.state)) return 'Cerradas';
  return 'En espera';
}
function subOf(t){
  if (t.id==='T-13') return task('T-12').state==='Aceptada' ? (t.state==='Ejecutando'?'Ejecución #53 · en curso':'Preparada · lista para iniciar') : 'Espera la aceptación de T-12';
  if (t.id==='T-12' && t.state==='Aceptada') return 'Aceptada por ti · '+(t.acceptedAt||'');
  if (t.id==='T-16' && t.state==='Pausada') return 'Pausada · 2 solicitudes en espera';
  if (t.id==='T-14' && t.state==='Pendiente de revisión') return 'Ejecución #51 terminada · 16/16';
  return t.sub;
}

function renderTaskDetail(t){
  if (!t) return '';
  const D = TASK_DETAIL[t.id];
  const deps = t.deps.map(id=>{const d=task(id);return `<button class="row" data-act="seltask" data-id="${id}" style="min-height:28px">${taskShape(d)}<span class="mono" style="font-size:12px;color:var(--t2)">${id}</span><span class="lbl">${esc(d.title)}</span><span class="meta">${esc(d.state)}</span></button>`;}).join('');
  const dependents = S.tasks.filter(x=>x.deps.includes(t.id)).map(d=>`<button class="row" data-act="seltask" data-id="${d.id}" style="min-height:28px">${taskShape(d)}<span class="mono" style="font-size:12px;color:var(--t2)">${d.id}</span><span class="lbl">${esc(d.title)}</span><span class="meta">${esc(d.state)}</span></button>`).join('');
  let decide = '';
  if (t.id==='T-12' && t.state==='Pendiente de revisión') decide = `<div class="decide" role="group" aria-label="Aceptación de T-12">
      <div style="font-size:13.5px"><b>Ejecución terminada. La tarea espera revisión.</b></div>
      <div style="font-size:12.5px;color:var(--t2)">Aceptar se refiere a la revisión <span class="mono">r2 · a1c4e07</span>. Política vigente: aceptación explícita. Aceptar no integra la PR ni cierra el trabajo.</div>
      <div class="acts"><button class="btn primary ${t.accepting?'pending':''}" data-act="accept" data-id="T-12" ${t.accepting?'disabled':''}>${t.accepting?'<span class="spin"></span> Solicitando…':'Aceptar revisión r2'}</button><button class="btn" data-act="viewchanges">Revisar evidencia</button><button class="btn ghost" data-act="askfix">Pedir corrección</button></div></div>`;
  else if (t.id==='T-12' && t.state==='Aceptada') decide = `<div class="decide">${icon('check')} <span>Aceptada por ti · <span class="num">${esc(t.acceptedAt)}</span> · revisión r2 (a1c4e07). T-13 ya puede iniciarse.</span><div class="acts"><button class="btn sm" data-act="seltask" data-id="T-13">Ver T-13</button></div></div>`;
  else if (t.id==='T-14' && t.state==='Esperando permiso') decide = `<div class="decide"><div><b>Esperando permiso</b> · Codex solicita modificar 2 archivos de pruebas.</div><div style="font-size:12.5px;color:var(--t2)">La decisión se toma en la tarjeta de la ejecución, con su destino a la vista.</div><div class="acts"><button class="btn primary" data-act="session" data-id="s24a">Revisar permiso</button></div></div>`;
  else if (t.id==='T-13' && task('T-12').state!=='Aceptada') decide = `<div class="decide">${icon('lock')} <span>Espera la aceptación de T-12.</span><div class="acts"><button class="btn sm" data-act="seltask" data-id="T-12">Ver T-12</button></div></div>`;
  else if (t.id==='T-13' && t.state==='Preparada') decide = `<div class="decide"><div><b>Preparada.</b> La cola no se dispara sola.</div><div class="acts"><button class="btn primary" data-act="startT13">Iniciar ejecución</button></div></div>`;
  else if (t.id==='T-16' && t.state==='Ejecutando') decide = `<div class="decide"><div><b>Ejecutando</b> · ejecución #52 · Codex</div><div class="acts"><button class="btn" data-act="pause16">${icon('pause')} Pausar</button><button class="btn ghost" data-act="toast" data-t="Detener cancela la ejecución #52; la tarea se conserva">Detener…</button></div></div>`;
  else if (t.id==='T-16' && t.state==='Pausada') decide = `<div class="decide"><div><b>Pausada. 2 solicitudes en espera.</b></div><div style="font-size:12.5px;color:var(--t2)">Ningún intento nuevo empieza hasta que la retomes. Retomar conserva el trabajo hecho en #52.</div><div class="acts"><button class="btn primary" data-act="resume16">${icon('play')} Retomar</button><button class="btn" data-act="toast" data-t="Cola: «Revisar texto de cuota» y «Añadir caso sin fecha»">Gestionar cola</button></div></div>`;
  else if (t.id==='T-14' && t.state==='Pendiente de revisión') decide = `<div class="decide"><div><b>Ejecución terminada. La tarea espera revisión.</b> 16/16 tests sobre r3.</div><div class="acts"><button class="btn primary" data-act="accept14">Aceptar revisión r3</button></div></div>`;
  else if (t.id==='T-11') decide = `<div class="decide"><div>${icon('check')} Aceptada por ti · 20:39</div><div style="font-size:12.5px;color:var(--t2)">El cierre formal del trabajo llega con la entrega (T-15).</div><div class="acts"><button class="btn sm" disabled title="Lo cierra la entrega T-15">Cerrar trabajo formal</button></div></div>`;
  return `<div class="detail-in">
    <h2><span class="id">${t.id}</span>${esc(t.title)}</h2>
    <div class="d-sub"><span>${taskShape(t)} ${esc(t.state)}</span><span>${esc(t.role)} · ${esc(t.who)}</span>${t.run?`<span>Ejecución ${t.run}</span>`:''}${t.rev?`<span class="mono">${esc(t.rev)}</span>`:''}</div>
    ${decide}
    ${D?`<div class="d-sect"><h4>Evidencias <span>versión vigente: r2 · a1c4e07</span></h4><div class="evi">${D.evid.map(e=>`<span class="lbl ${e.cur?'':'old'}">${esc(e.l)}</span><span class="${e.cur?'':'old'}">${esc(e.d)}${e.cur?'':` · <span style="font-size:12px">Evidencia anterior · revisión distinta</span>`}</span><span class="src">${esc(e.src)}</span>`).join('')}</div>${(S.act.prStale||S.act.evidStale)?`<div class="notice">${icon('warn')}<div class="grow">Estos tests corresponden a a1c4e07.<small>La PR ha recibido otra revisión.</small></div><button class="btn sm" data-act="viewchanges">Ver revisión</button></div>`:''}</div>
    <div class="d-sect"><h4>Intentos</h4><div class="evi">${D.attempts.map(a=>`<span class="lbl">${a[0]}</span><span>${esc(a[1])} · ${esc(a[2])}</span><span class="src">${a[3]}</span>`).join('')}</div></div>
    <div class="d-sect"><h4>Decisión de Jev</h4><div style="font-size:12.5px">${S.set.jevRevoked?'Manual · Jev revocado a las '+esc(S.set.jevRevokedAt||'')+'. Las decisiones anteriores conservan su origen.':esc(D.jev)}</div></div>
    <div class="d-sect"><h4>Capacidades</h4><div class="caps">${D.caps.map(c=>`<span class="badge ${c[1]==='Aplicación evidenciada'?'strong':''}">${esc(c[0])} · ${esc(c[1])}</span>`).join('')}</div></div>
    <div class="d-sect"><h4>Prompt delegado</h4><div class="prompt-box">${esc(D.prompt)}</div></div>`:''}
    ${deps?`<div class="d-sect"><h4>Depende de</h4><div class="rel-list">${deps}</div></div>`:''}
    ${dependents?`<div class="d-sect"><h4>Habilita</h4><div class="rel-list">${dependents}</div></div>`:''}
    ${t.session?`<div class="d-sect"><button class="btn sm" data-act="session" data-id="${t.session}">${icon('bench')} Abrir sesión «${esc(S.sessions[t.session].title)}»</button></div>`:''}
  </div>`;
}

function renderTaskGraph(){
  const A = S.act; const z = A.zoom||1, px = A.panX||0, py = A.panY||0;
  const rowsN = ['Preparación','Corrección','Verificación','Entrega'], NW = 182, NH = 50, GX = 16, VW = 600, RH = 100;
  const pos = {}; rowsN.forEach((ph,r)=>{ const ts = S.tasks.filter(t=>t.phase===ph); const tw = ts.length*NW + (ts.length-1)*GX; ts.forEach((t,i)=>{ pos[t.id] = {x:(VW-tw)/2 + i*(NW+GX), y:40 + r*RH}; }); });
  const sel = A.sel; const rel = new Set([sel, ...task(sel).deps, ...S.tasks.filter(t=>t.deps.includes(sel)).map(t=>t.id)]);
  const edges = S.tasks.flatMap(t=>t.deps.map(d=>{ const a=pos[d], b=pos[t.id]; const hl = (t.id===sel||d===sel); const cls = `gedge ${hl?'hl':rel.size>1?'dim':''}`;
    const path = a.y===b.y ? `M${a.x+NW} ${a.y+NH/2} L ${b.x-2} ${b.y+NH/2}` : `M${a.x+NW/2} ${a.y+NH} C ${a.x+NW/2} ${a.y+NH+30}, ${b.x+NW/2} ${b.y-30}, ${b.x+NW/2} ${b.y-2}`;
    return `<path class="${cls}" d="${path}" marker-end="url(#arr)"/>`; })).join('');
  const nodes = S.tasks.map(t=>{ const p = pos[t.id]; const sh = {'Esperando permiso':'perm','Pendiente de revisión':'perm','Ejecutando':'run','Bloqueada':'block','Entregada':'done','Aceptada':'done','Pausada':'pause'}[t.state]||'idle';
    return `<g class="gnode ${sel===t.id?'sel':''} ${rel.has(t.id)?'':'dim'} gs-${sh}" data-act="seltask" data-id="${t.id}" transform="translate(${p.x} ${p.y})" role="button" tabindex="0" aria-label="${t.id} ${esc(t.title)} · ${esc(t.state)}"><rect width="${NW}" height="${NH}" rx="7"/><text class="gid" x="12" y="20">${t.id}</text><text x="50" y="20">${esc(t.title.length>19?t.title.slice(0,18)+'…':t.title)}</text><circle class="gdot" cx="16" cy="35" r="3"/><text class="gst" x="26" y="38.5">${esc(t.state)}</text></g>`; }).join('');
  const heads = rowsN.map((n,r)=>`<text x="12" y="${32 + r*RH}" style="fill:var(--t3);font-size:11px;letter-spacing:.02em">${n}</text><line x1="12" x2="${VW-12}" y1="${23 + r*RH}" y2="${23 + r*RH}" stroke="var(--hair)" stroke-dasharray="2 4"/>`).join('');
  return `<div class="graph-wrap trama" id="graph"><svg viewBox="0 0 600 440" preserveAspectRatio="xMidYMin meet" role="group" aria-label="Grafo de dependencias" data-drag="pan"><defs><marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8" fill="var(--ctrl)"/></marker></defs><g transform="translate(${px} ${py}) scale(${z})">${heads}${edges}${nodes}</g></svg>
    <div class="graph-legend"><span>${stateShape('perm')} Requiere intervención</span><span>${stateShape('run')} Ejecutando</span><span>${stateShape('block')} Bloqueada</span><span>${stateShape('done')} Cerrada</span></div>
    <div class="zoom-ctl"><button class="ib" data-act="gzoom" data-z="1.15" aria-label="Acercar">${icon('plus')}</button><button class="ib" data-act="gzoom" data-z="0.87" aria-label="Alejar"><svg class="i" viewBox="0 0 16 16"><path d="M3 8h10"/></svg></button><button class="ib" data-act="gzoom" data-z="0" aria-label="Restablecer vista">${icon('focus')}</button><button class="ib" data-act="actrep" data-r="lista" aria-label="Ver como lista">${icon('list')}</button></div></div>`;
}

/* Cambios */
function stagesModel(){
  const A = S.act; const t12 = task('T-12');
  return [
    {id:'cambios', n:'Cambios', s:`4 archivos · r2`, st:'ok'},
    {id:'tests', n:'Tests', s: (A.prStale||A.evidStale)?'De otra revisión':'14/14 · '+A.prHead, st: (A.prStale||A.evidStale)?'stale':'ok'},
    {id:'commit', n:'Commit', s:(A.prStale?'c7e2f19':A.prHead)+' · Larry', st:'ok'},
    {id:'pr', n:'PR #131', s: A.merged?'Integrada':A.prStale?'La revisión cambió':'Abierta · '+A.prHead, st: A.merged?'ok':A.prStale?'bad':'ok'},
    {id:'ci', n:'CI', s: A.ciDone?'4/4 · '+A.prHead:'3/4 · windows en curso', st: A.ciDone?'ok':'run'},
    {id:'integracion', n:'Integración', s: A.merged?(A.mergeSha+' en main'):t12.state!=='Aceptada'?'Espera aceptación de T-12':!A.ciDone?'Espera CI':'Lista para integrar', st: A.merged?'ok':'idle'},
  ];
}
function renderChanges(){
  const A = S.act;
  const scope = `<div class="scope-bar"><span>Rama de sesión <b>fix/permisos-hijas</b></span><span>Inspeccionando <b>${A.cview==='historial'?A.commit:'fix/permisos-hijas'}</b></span><span>Base <b>main @ 2cce893</b></span>${A.cview==='historial'&&A.commit!==A.prHead?'<span>Vista sin checkout · la rama de la sesión no cambia</span>':''}</div>`;
  const pipe = `<div class="pipeline" role="list" aria-label="Línea de entrega">${stagesModel().map(st=>`<button class="stage ${A.stage===st.id?'sel':''}" data-act="stage" data-id="${st.id}" role="listitem"><span class="sn"><span class="node-ring ${st.st}" style="position:relative">${st.id==='integracion'&&A.pulse?'<svg class="pulse-svg" viewBox="0 0 18 18"><circle cx="9" cy="9" r="8"/></svg>':''}</span>${esc(st.n)}</span><span class="ss">${esc(st.s)}</span></button>`).join('')}</div>`;
  let left;
  if (A.cview==='archivos') left = `<div class="pane list" style="padding-top:6px"><div class="exp-sect" style="padding-left:8px">Esta sesión · r2<span class="num">4</span></div>${CHANGES.map(c=>`<button class="file-row ${A.stage==='file'&&A.file===c.path?'sel':''}" data-act="cfile" data-p="${esc(c.path)}" data-ctx="file" data-path="${esc(c.path)}"><span class="mk">${c.mk}</span><span class="fp"><bdi>${esc(c.path)}</bdi></span><span class="st">+${c.add} −${c.del}</span></button>`).join('')}<span class="seam" id="seam" aria-hidden="true"></span></div>`;
  else left = `<div class="pane list" style="padding:0">${renderGitGraph()}</div>`;
  return `${scope}${pipe}<div class="split">${left}<div class="pane detail" data-scroll="chdetail">${renderStageDetail()}</div></div>`;
}
function renderGitGraph(){
  const A = S.act; const rows = COMMITS.filter(c=>!c.hidden || A.prStale);
  const H = 44, X = [20, 44];
  let lanes = '', dots = '', texts = '', hits = '';
  rows.forEach((c,i)=>{
    const y = 22 + i*H, x = X[c.lane];
    hits += `<rect class="rowhit ${A.commit===c.sha?'sel':''}" x="0" y="${y-22}" width="100%" height="${H}" data-act="selcommit" data-sha="${c.sha}"/>`;
    dots += `<circle class="cm" cx="${x}" cy="${y}" r="5" data-act="selcommit" data-sha="${c.sha}"/>`;
    texts += `<text class="msg" x="64" y="${y-2}">${esc(c.msg.length>44?c.msg.slice(0,43)+'…':c.msg)}</text><text class="sub" x="64" y="${y+14}">${c.sha} · ${esc(c.who)} · ${esc(c.when)}${c.refs?' · '+c.refs.join(' · '):''}</text>`;
  });
  const idx = s => rows.findIndex(c=>c.sha===s);
  const yB0 = 22 + 0*H, forkY = 22 + idx('2cce893')*H, lastBranch = 22 + (idx('3b9f1a2'))*H;
  lanes += `<path class="lane" d="M${X[0]} ${22+idx('7a1d0e4')*H} V ${22+(rows.length-1)*H}"/>`;
  lanes += `<path class="lane" d="M${X[1]} ${yB0} V ${lastBranch} C ${X[1]} ${lastBranch+24}, ${X[0]} ${forkY-24}, ${X[0]} ${forkY}"/>`;
  return `<svg class="gitgraph" width="100%" height="${rows.length*H+10}" role="list" aria-label="Historial Git">${hits}${lanes}${dots}${texts}</svg><p style="font-size:12px;color:var(--t3);padding:4px 16px">Padres reales del historial local. Elegir un commit actualiza el detalle sin checkout.</p>`;
}
function renderStageDetail(){
  const A = S.act;
  if (A.cview==='historial'){
    const c = COMMITS.find(x=>x.sha===A.commit);
    const full = c.sha==='a1c4e07';
    return `<div class="detail-in"><h2><span class="id">${c.sha}</span>${esc(c.msg)}</h2><div class="d-sub"><span>${esc(c.who)}</span><span>${esc(c.when)}</span>${c.refs?`<span>${c.refs.join(' · ')}</span>`:''}</div>${full?`</div><div class="diff">${CHANGES.slice(0,2).map(f=>renderDiffFile(f.path)).join('')}</div>`:`<p style="font-size:13px;color:var(--t2)">Diff de este commit disponible bajo demanda. Inspeccionar no cambia la rama de la sesión.</p><button class="btn sm" data-act="toast" data-t="Diff cargado en la lente de Revisión">Abrir en Revisión</button></div>`}`;
  }
  if (A.stage==='file'){
    return `<div class="lens-sub" style="position:sticky;top:0;background:var(--content);z-index:2"><span class="mono">${esc(A.file)}</span><span style="flex:1"></span><button class="btn sm ghost" data-act="toworkbench">Abrir junto al hilo</button></div><div class="diff">${renderDiffFile(A.file)}</div>`;
  }
  const t12 = task('T-12');
  const stageHead = (t, s) => `<h2>${t}</h2><div class="d-sub">${s}</div>`;
  switch(A.stage){
    case 'cambios': return `<div class="detail-in">${stageHead('Cambios · r2','Esta sesión · 4 archivos · +64 −10 · acreditado por a1c4e07')}<p style="font-size:13px;color:var(--t2);margin:0 0 4px;max-width:62ch">El permiso heredado se limita al modo del padre. Una hija nunca obtiene Control total si su proveedor no lo admite. Elige un archivo a la izquierda para leerlo solo.</p></div><div class="diff">${CHANGES.map(f=>renderDiffFile(f.path)).join('')}</div>`;
    case 'tests': return `<div class="detail-in">${stageHead('Tests','Evidencia por versión · no un porcentaje global')}
      ${(A.prStale||A.evidStale)?`<div class="notice">${icon('warn')}<div class="grow">Estos resultados corresponden a a1c4e07.<small>La PR apunta ${A.prStale?'ya a otra revisión; actualiza la PR primero':'ahora a c7e2f19'}. Ejecutar de nuevo usa el permiso vigente del Verificador.</small></div>${A.prStale?'':`<button class="btn sm ${A.evidRunning?'pending':''}" data-act="evidrun" ${A.evidRunning?'disabled':''}>${A.evidRunning?'<span class="spin"></span> Ejecutando…':'Ejecutar según permiso'}</button>`}</div>`:''}
      ${A.prHead==='c7e2f19'&&!A.evidStale?`<div class="evi" style="margin-bottom:8px"><span class="lbl">Verificada</span><span>cargo test permissions:: · 14/14</span><span class="src">c7e2f19 · ${esc(A.evidAt||'ahora')}</span></div>`:''}
      <div class="evi">${TASK_DETAIL['T-12'].evid.map(e=>{ const cur = e.cur && !A.prStale && A.prHead==='a1c4e07'; return `<span class="lbl ${cur?'':'old'}">${esc(e.l)}</span><span class="${cur?'':'old'}">${esc(e.d)}${!cur&&e.cur?' · <span style="font-size:12px">otra revisión</span>':''}</span><span class="src">${esc(e.src)}</span>`; }).join('')}</div></div>`;
    case 'commit': return `<div class="detail-in">${stageHead(A.prStale?'c7e2f19':'a1c4e07','Preparado por Larry · confirmado por ti a las 20:46')}<div class="prompt-box">fix(permisos): limitar modo heredado por el padre\n\nLas sesiones hijas toman el mínimo entre el modo solicitado\ny el permiso efectivo del padre (F42).</div></div>`;
    case 'pr': return `<div class="detail-in">${stageHead('PR #131 · limitar modo heredado','taller/filigranas-ide')}
      <div class="pr-card"><div class="t">fix/permisos-hijas → main</div>
      <dl class="kv" style="grid-template-columns:120px 1fr"><dt>Head</dt><dd style="text-align:left" class="mono">${A.prHead}</dd><dt>Base</dt><dd style="text-align:left" class="mono">main @ 2cce893</dd><dt>CI conocida</dt><dd style="text-align:left">${A.ciDone?'4/4 en verde':'3/4 · build (windows) en curso'}</dd><dt>Revisión</dt><dd style="text-align:left">T-12 ${esc(t12.state.toLowerCase())}</dd></dl>
      ${A.prStale?`<div class="notice">${icon('warn')}<div class="grow">La revisión cambió. Vuelve a cargar antes de cerrar o integrar.<small>Llegó un push a las 21:12 (c7e2f19). Las acciones de esta cabecera quedan desactivadas.</small></div><button class="btn sm primary" data-act="prreload">Actualizar</button></div>`:''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"><button class="btn sm" ${A.prStale||A.merged?'disabled':''} data-act="stage" data-id="integracion">Ir a integración</button><button class="btn sm ghost" data-act="toast" data-t="Se abriría github.com en el navegador del sistema">Abrir en GitHub ${icon('ext')}</button>${!A.prStale&&!A.merged?`<button class="btn sm ghost" data-act="simpush" title="Control del espécimen">Simular push externo</button>`:''}</div></div></div>`;
    case 'ci': return `<div class="detail-in">${stageHead('CI · '+A.prHead,'GitHub Actions · resultados conocidos para este head')}<div class="checks">
      ${[['build (macos)','4 min 12 s',true],['build (windows)',A.ciDone?'5 min 40 s':'en curso',A.ciDone],['lint','48 s',true],['test','2 min 03 s',true]].map(([n,d,ok])=>`<div class="check">${ok?icon('check'):'<span class="state-shape st-run"></span>'}<span>${n}</span><span class="num" style="color:var(--t2)">${d}</span></div>`).join('')}</div></div>`;
    case 'integracion': {
      const blockers = [];
      if (t12.state!=='Aceptada') blockers.push(['T-12 aceptada','pendiente de tu revisión','task','T-12']);
      if (!A.ciDone) blockers.push(['CI en verde','build (windows) en curso','stage','ci']);
      if (A.prStale) blockers.push(['Revisión vigente','la PR cambió; actualiza','stage','pr']);
      if (A.evidStale) blockers.push(['Evidencia del head actual','los tests son de a1c4e07','stage','tests']);
      if (A.merged) return `<div class="detail-in">${stageHead('Integrada','PR #131 · '+A.mergeSha+' en main · confirmado por GitHub')}
        <p style="font-size:13px">El SHA integrado coincide con la revisión aceptada (a1c4e07 → ${A.mergeSha}).</p>
        ${A.branchDeleted?`<div class="decide">${icon('check')} Rama remota fix/permisos-hijas borrada · la ref no había avanzado.</div>`:`<div class="decide"><div><b>Limpieza posterior</b></div><div style="font-size:12.5px;color:var(--t2)">Antes de borrar se comprueba que la ref remota no avanzó y que no quedan worktrees con cambios.</div><div class="acts"><button class="btn" data-act="delbranch">Borrar rama remota…</button></div></div>`}</div>`;
      return `<div class="detail-in">${stageHead('Integración','squash en main · operación externa con aprobación')}
        ${blockers.length?`<div class="d-sect"><h4>Falta</h4><div class="rel-list">${blockers.map(b=>`<button class="row" data-act="${b[2]==='task'?'seltaskw':'stage'}" data-id="${b[3]}">${icon('lock')}<span class="lbl">${b[0]}</span><span class="meta">${b[1]}</span></button>`).join('')}</div></div>`:''}
        <div class="decide" style="margin-top:14px"><div style="font-size:12.5px">Repositorio <b>taller/filigranas-ide</b> · PR #131 · head esperado <span class="mono">${A.prHead}</span></div><div class="acts"><button class="btn primary" data-act="mergeask" ${blockers.length?'disabled':''}>Integrar PR #131…</button>${blockers.length?`<span style="font-size:12px;color:var(--t2)">Se habilita cuando no falte nada.</span>`:''}</div></div></div>`;
    }
  }
  return '';
}
/* ——— Brain: biblioteca antes que grafo ——— */
function brainList(){
  const B = S.brain; const items = B.scope==='filigranas' ? S.brainItems : BRAIN_OTHER;
  const stMap = {Vigentes:['Vigente'], Propuestas:['Propuesta'], Sustituidas:['Sustituida'], Archivadas:['Archivada'], Todas:null};
  const q = B.q.trim().toLowerCase();
  return items.filter(b => (B.type==='Todos'||b.type===B.type) && (!stMap[B.state]||stMap[B.state].includes(b.state)) && (!q || (b.title+' '+b.body.join(' ')).toLowerCase().includes(q)));
}
function renderBrain(){
  const B = S.brain; const list = brainList();
  const ro = B.scope!=='filigranas';
  const items = ro ? BRAIN_OTHER : S.brainItems;
  const sel = items.find(b=>b.id===B.sel) || list[0];
  const ticon = t => ({'Decisión':'check','Nota':'edit','Referencia':'bookmark','Artefacto':'file'}[t]);
  const empty = B.q ? `<div class="empty center" style="padding:40px 16px">${S.set.moth?`<canvas class="moth" width="16" height="16" data-moth></canvas>`:''}<h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Sin resultados para «${esc(B.q)}».</h3><p>Brain busca en títulos y contenido de ${ro?'mareas':'este proyecto'}. Prueba otro término o cambia el estado.</p><button class="btn sm" data-act="bclear">Limpiar búsqueda</button></div>`
    : `<div class="empty center"><p>No hay elementos ${esc(B.state.toLowerCase())} de este tipo.</p></div>`;
  const left = B.view==='lista'
    ? `<div class="pane list" style="padding:6px 8px 24px" id="blist">${list.length?list.map(b=>`<button class="krow ${sel&&sel.id===b.id?'sel':''} ${b.state==='Sustituida'?'superseded':''}" data-act="bsel" data-id="${b.id}" data-ctx="brain"><span>${icon(ticon(b.type))}</span><span style="min-width:0"><span class="tt" style="display:block">${esc(b.title)}</span><span class="sb">${esc(b.type)} · ${esc(b.state)} · ${esc(b.from)}</span></span><span class="meta num" style="font-size:12px;color:var(--t3)">${esc(b.date)}</span></button>`).join(''):empty}<span class="seam" id="seam" aria-hidden="true"></span></div>`
    : `<div class="pane list" style="flex:0 0 56%;padding:0">${renderBrainGraph(items, sel)}</div>`;
  return `<div class="act">
    <div class="brain-search">${icon('search')}<input id="bq" data-fid="bq" value="${esc(B.q)}" placeholder="Buscar en ${ro?'mareas · solo lectura':'decisiones, notas, referencias y artefactos'}" aria-label="Buscar en Brain">
      <div class="seg"><button class="${B.view==='lista'?'on':''}" data-act="bview" data-v="lista">${icon('list')}<span class="hide-narrow">Lista</span></button><button class="${B.view==='grafo'?'on':''}" data-act="bview" data-v="grafo">${icon('graph')}<span class="hide-narrow">Relaciones</span></button></div>
      ${ro?'':`<button class="btn sm" data-act="bnew">${icon('plus')} Nota</button>`}</div>
    ${ro?`<div class="scope-bar">${icon('lock')} Consultando el Brain de <b>mareas</b> en solo lectura. Nada se copia al contexto de filigranas-ide.</div>`:''}
    <div class="split">${left}<div class="pane detail" data-scroll="bdetail">${sel?renderBrainDoc(sel, ro):''}</div></div></div>`;
}
function renderBrainDoc(b, ro){
  const items = ro ? BRAIN_OTHER : S.brainItems;
  const rels = b.rel.map(id=>items.find(x=>x.id===id)).filter(Boolean);
  const replaced = b.state==='Sustituida' ? S.brainItems.find(x=>x.id==='b1') : null;
  const editing = S.brain.editing===b.id;
  return `<div class="kdoc paper">${b.approved?`<span class="exl" title="Conocimiento aprobado">${EXLIBRIS}</span>`:''}
    <div class="ktype">${esc(b.type)} · ${esc(b.state)} · <span class="mono">${esc(b.ver)}</span>${b.approved?' · Versión aprobada':''}</div>
    <h1>${esc(b.title)}</h1>
    ${replaced?`<div class="notice">${icon('info')}<div class="grow">Sustituida · no alimenta el contexto vigente.<small>La sustituye «${esc(replaced.title)}».</small></div><button class="btn sm" data-act="bsel" data-id="b1">Ver vigente</button></div>`:''}
    ${editing?`<div class="field"><textarea id="bedit" data-fid="bedit" style="min-height:140px;font-size:14px;line-height:1.5">${esc(b.body.join('\n\n'))}</textarea></div><div style="display:flex;gap:6px;margin-top:8px"><button class="btn sm primary" data-act="bsave" data-id="${b.id}">Guardar como ${esc(nextVer(b.ver))}</button><button class="btn sm ghost" data-act="bcancel">Cancelar</button><span style="font-size:12px;color:var(--t2);align-self:center">La versión ${esc(b.ver)} se conserva en la historia.</span></div>`
      :`<div class="body">${b.body.map(p=>`<p>${esc(p)}</p>`).join('')}</div>`}
    <dl class="prov"><dt>Procedencia</dt><dd>${b.from.includes('·')||b.from.includes('Validación')||b.from.includes('Project')?`<button class="lnk" data-act="bfrom" data-id="${b.id}">${esc(b.from)}</button>`:esc(b.from)}</dd><dt>Versión</dt><dd class="mono">${esc(b.ver)}</dd><dt>Actualizado</dt><dd>${esc(b.date)}</dd><dt>Ámbito</dt><dd>${ro?'mareas · solo lectura':'filigranas-ide'}</dd>${b.url?`<dt>Fuente</dt><dd class="mono">${esc(b.url)}</dd>`:''}</dl>
    ${rels.length?`<div class="d-sect"><h4>Relaciones</h4><div class="rel-list">${rels.map(r=>`<button class="row" data-act="bsel" data-id="${r.id}">${icon('thread')}<span class="lbl">${esc(r.title)}</span><span class="meta">${esc(r.type)}</span></button>`).join('')}</div></div>`:''}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:20px">
      <button class="btn sm" data-act="bref" data-id="${b.id}" ${b.state==='Sustituida'?'disabled title="Una versión sustituida no se referencia como vigente"':''}>${icon('at')} Referenciar en el compositor</button>
      <button class="btn sm ghost" data-act="copy" data-copy="ref" data-text="brain://${ro?'mareas':'filigranas-ide'}/${b.id}@${esc(b.ver)}">${icon('copy')} Copiar referencia</button>
      ${ro?'':`<button class="btn sm ghost" data-act="bedit" data-id="${b.id}">${icon('edit')} Editar</button><button class="btn sm ghost" data-act="barchive" data-id="${b.id}">${icon('archive')} ${b.state==='Archivada'?'Desarchivar':'Archivar'}</button>`}
    </div></div>`;
}
const nextVer = v => /^v\d+$/.test(v) ? 'v'+(+v.slice(1)+1) : /^r\d+$/.test(v) ? 'r'+(+v.slice(1)+1) : v+'.1';
function renderBrainGraph(items, sel){
  const P = {b5:[130,50],b1:[130,140],b8:[130,230],b9:[130,390],b2:[360,140],b7:[570,140],b6:[360,270],b3:[570,270],b4:[570,400],b10:[360,400],o1:[200,150],o2:[480,150]};
  const sid = sel?.id; const selEdge = S.brain.selEdge;
  const edges = []; items.forEach(b=>b.rel.forEach(r=>{ if (b.id<r && items.find(x=>x.id===r)) edges.push([b.id,r]); }));
  const near = new Set(selEdge ? selEdge.split('|') : [sid, ...(sel?sel.rel:[])]);
  const e = edges.map(([a,b])=>{ const k=a+'|'+b; const on = selEdge ? selEdge===k : (a===sid||b===sid); const [x1,y1]=P[a],[x2,y2]=P[b];
    return `<line class="gedge ${on?'hl':''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="12" data-act="bedge" data-k="${k}" style="cursor:pointer"><title>${esc(items.find(i=>i.id===a).title)} — ${esc(items.find(i=>i.id===b).title)}</title></line>`; }).join('');
  const n = items.map(b=>{ const [x,y]=P[b.id]; const on = near.has(b.id); const lbl = b.title.length>24 ? b.title.slice(0,23)+'…' : b.title; const w = Math.min(196, 30 + lbl.length*6.7);
    return `<g class="gnode ${sid===b.id&&!selEdge?'sel':''} ${on?'':'dim'}" data-act="bsel" data-id="${b.id}" transform="translate(${x-w/2} ${y-16})" role="button" tabindex="0" aria-label="${esc(b.title)}"><rect width="${w}" height="32" rx="16" ${b.state==='Sustituida'?'stroke-dasharray="3 3"':''}/><text x="15" y="20.5" style="font-size:12.5px">${esc(lbl)}</text><title>${esc(b.title)}</title></g>`; }).join('');
  return `<div class="graph-wrap trama"><svg viewBox="0 0 700 440" preserveAspectRatio="xMidYMin meet" role="group" aria-label="Relaciones de Brain">${e}${n}</svg>
    <div class="graph-legend"><span>Relaciones guardadas en este proyecto</span><span>Línea discontinua · sustituida</span><span>${selEdge?'Relación seleccionada':'Elige una relación para destacar origen y destino'}</span></div>
    <div class="zoom-ctl"><button class="ib" data-act="bview" data-v="lista" aria-label="Ver como lista">${icon('list')}</button></div></div>`;
}

/* ——— Ajustes ——— */
function seg(name, opts, val){ return `<div class="seg" role="radiogroup" aria-label="${esc(name)}">${opts.map(o=>`<button role="radio" aria-checked="${o[0]===val}" class="${o[0]===val?'on':''}" data-act="setval" data-k="${name}" data-v="${o[0]}">${o[1]}</button>`).join('')}</div>`; }
function sw(name, val, label){ return `<button class="switch" role="switch" aria-checked="${!!val}" aria-label="${esc(label)}" data-act="settoggle" data-k="${name}"></button>`; }
function srow(l, h, ctl){ const hl = S.set.hl===l; return `<div class="set-row ${hl?'hl':''}" data-l="${esc(l)}"><div><div class="l">${l}</div>${h?`<div class="h">${h}</div>`:''}</div>${ctl}</div>`; }

function renderSettings(){
  const c = S.set.cat;
  const body = {apariencia:setAppearance, proveedores:setProviders, roles:setRoles, extensiones:setExtensions, atajos:setShortcuts, datos:setData, acerca:setAbout}[c]();
  return `<div class="home" data-scroll="set-${c}"><div class="set-in">${body}</div></div>`;
}
function setAppearance(){
  return `<h1>General y apariencia</h1><div class="scope">Global · se aplica al instante y se puede revertir</div>
  <div class="set-group"><h3>Muestra de materiales</h3><div class="ms-pair">${matScene('light')}${matScene('dark')}</div>
    <div class="ms-foot"><span>Las dos apariencias comparten iconos, medidas y gramática; no son una inversión.${S.calma?' Calma activa: sin textura ni movimiento, la misma información.':''}</span><button class="lnk-q" data-act="cuaderno">${S.set.tramas?'Cerrar el cuaderno de trama':'Abrir el cuaderno de trama'}</button></div>
    ${S.set.tramas?`<div class="cuaderno"><canvas id="trama" width="560" height="200" aria-label="Grabado local ${S.set.tramas} de 3"></canvas><div class="cq-b"><span>Grabado ${S.set.tramas} de 3 · local, sin red</span><button class="btn sm ghost" data-act="cuaderno-next">Siguiente grabado</button></div></div>`:''}
  </div>
  <div class="set-group"><h3>Tema</h3>
    ${srow('Tema','Sistema sigue la apariencia de macOS. Cambiar no reinicia sesiones, editor ni terminal.', seg('themePref',[['sistema','Sistema'],['claro','Claro'],['oscuro','Oscuro']], S.themePref))}
    ${srow('Densidad','Filas de 28, 32 o 38 px. Los objetivos nunca bajan de 24 px.', seg('density',[['compacta','Compacta'],['normal','Normal'],['comoda','Cómoda']], S.density))}
    ${srow('Tamaño del texto','A 150 y 200 % la composición se recalcula: se pliega antes de comprimir.', seg('ts',[['1','100 %'],['1.5','150 %'],['2','200 %']], String(S.ts)))}
  </div>
  <div class="set-group"><h3>Movimiento y material</h3>
    ${srow('Modo Calma','Quita textura, profundidad animada y gestos. Conserva toda la información.', sw('calma', S.calma, 'Modo Calma'))}
    ${srow('Transparencia','Material translúcido solo en el marco y el rail. Las superficies de lectura son siempre opacas.', sw('transp', S.transp, 'Transparencia'))}
    ${srow('Atmósfera','Grano casi invisible en el marco. Nunca detrás de texto o código.', sw('grain', S.grain, 'Atmósfera'))}
    ${srow('Color semántico','Desactivado por defecto. Añade tonos sobrios a fallos, avisos y diffs; los signos y palabras se mantienen.', sw('semantic', S.semantic, 'Color semántico'))}
  </div>
  <div class="set-group"><h3>Biblioteca de gestos</h3><div class="h" style="font-size:12px;color:var(--t2);margin-bottom:10px">Ejemplos con componentes reales. No ejecutan tareas ni tocan archivos.</div>
    <div class="gesture-grid">
      <div class="gesture"><b>Puntada</b><span style="color:var(--t2)">Guardar confirmado</span><div class="stage-demo"><span class="mono">spawn.rs</span><span id="g-stitch">${S._gStitch?`<svg class="stitch" viewBox="0 0 12 12"><path d="M2.5 6.5l2.3 2.3L9.5 3.5" fill="none" stroke="var(--t1)" stroke-width="1.6" stroke-linecap="round"/></svg>`:'<span class="dirty"></span>'}</span></div><button class="btn sm" data-act="g-stitch">Repetir</button></div>
      <div class="gesture"><b>Bobina</b><span style="color:var(--t2)">Cambia solo con un dato real</span><div class="stage-demo">${bobina({ctx:{used:S._gBob||72400,total:200000}, provider:'claude'})}</div><button class="btn sm" data-act="g-bobina">Recibir medida</button></div>
      <div class="gesture"><b>Pulso de entrega</b><span style="color:var(--t2)">Un trazo al confirmar el SHA</span><div class="stage-demo"><span class="node-ring ok" style="position:relative">${S._gPulse?'<svg class="pulse-svg" viewBox="0 0 18 18"><circle cx="9" cy="9" r="8"/></svg>':''}</span><span>Integración</span></div><button class="btn sm" data-act="g-pulse">Repetir</button></div>
      <div class="gesture"><b>Pliegue</b><span style="color:var(--t2)">Versión aprobada</span><div class="stage-demo"><span class="artifact" style="margin:0;padding:4px 8px;width:auto;position:relative"><span class="fold"></span><span style="font-size:12px">Plan · r3</span></span></div></div>
      <div class="gesture"><b>Hilo guía</b><span style="color:var(--t2)">Referencia y pestaña enlazadas</span><div class="stage-demo"><span class="ref" id="g-ref">spawn.rs</span><span style="color:var(--t3)">→</span><span class="tab" id="g-tab" style="border:1px solid var(--hair);height:24px;border-radius:4px">spawn.rs</span></div><button class="btn sm" data-act="g-guide">Repetir</button></div>
    </div></div>`;
}
function setProviders(){
  const pr = k => { const p = PROVIDERS[k]; const down = k==='claude'&&S.sim.claudeDown; const t = S.set.test[k];
    const unknown = p.quota==null || S.sim.quotaUnknown;
    return `<div class="prov-row">${plogo(k,true)}<div style="min-width:0"><div style="font-weight:600">${p.name}${down?' · <span style="font-weight:400">No conectado</span>':''}</div>
      <div class="h" style="font-size:12px;color:var(--t2)">${down?'La credencial no responde desde 21:10. Los borradores se conservan.':`Credencial personal en el llavero de macOS · <span class="secret">••••${k==='claude'?'7Q2c':k==='codex'?'k91X':'Ab0e'}</span>`}</div>
      <div class="h" style="font-size:12px;color:var(--t2)">${unknown?'Uso no disponible · última consulta 20:50':`Cuota ${p.quota} % · ${p.period} · actualizado 21:18`}${p.efforts?'':' · Esfuerzo: catálogo no disponible'}</div>
      ${t?`<div class="h" style="font-size:12px;color:var(--t1);margin-top:2px">${t==='run'?'Probando conexión…':esc(t)}</div>`:''}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="btn sm" data-act="ptest" data-p="${k}" ${t==='run'?'disabled':''}>${down?'Configurar':'Probar conexión'}</button><button class="btn sm ghost" data-act="toast" data-t="Rotar abre el flujo seguro del llavero · simulado">Rotar</button><button class="btn sm ghost" data-act="pdelete" data-p="${k}">Eliminar…</button></div></div>`; };
  return `<h1>Proveedores y Jev</h1><div class="scope">Global · credenciales personales, nunca en prompts, logs ni Brain</div>
    <div class="set-group"><h3>Proveedores</h3>${['claude','codex','antigravity'].map(pr).join('')}</div>
    <div class="set-group"><h3>Jev · origen de decisión</h3>
      ${S.set.jevRevoked?`<div class="notice">${icon('info')}<div class="grow">Jev revocado a las ${esc(S.set.jevRevokedAt)}.<small>Las consultas nuevas usan selección manual. Las decisiones anteriores conservan su origen en Actividad.</small></div><button class="btn sm" data-act="jevrestore">Configurar de nuevo</button></div>`:
      `${srow('Origen','Enrutamiento local con reglas del proyecto. No se atribuye a la API.', seg('jev',[['API de Jev','API'],['Reglas locales','Reglas locales'],['Manual','Manual']], S.set.jev))}
      ${srow('Fallback declarado','Si la API no responde: reglas locales. Nunca un proveedor distinto en silencio.', '<span class="badge">Reglas locales</span>')}
      ${srow('Revocar acceso','Cancela las consultas en curso e invalida las nuevas.', '<button class="btn sm" data-act="jevrevoke">Revocar…</button>')}`}
    </div>`;
}
function setRoles(){
  return `<h1>Roles y permisos</h1><div class="scope">Por proyecto · filigranas-ide · los cambios de permiso piden confirmación</div>
  <div class="set-group"><h3>Roles</h3>${ROLES.map(r=>{ const mode = r.n==='Project Manager'?S.set.pmMode:r.mode; return srow(r.n, `${esc(r.d)} · ${esc(r.prov)}`, `<button class="btn sm" data-act="rolemode" data-r="${esc(r.n)}">${icon('shield')} ${esc(mode)} ${icon('chevd')}</button>`); }).join('')}
    <div style="font-size:12px;color:var(--t2);margin-top:8px">Los roles son perfiles, no procesos activos. Una hija nunca supera el permiso efectivo de su padre.</div></div>
  <div class="set-group"><h3>Reglas persistidas</h3>${S.set.rules.length?S.set.rules.map(r=>srow(esc(r.t), esc(r.d), `<button class="btn sm" data-act="revokerule" data-id="${r.id}">Revocar</button>`)).join(''):`<p style="color:var(--t2);font-size:13px">No hay reglas persistidas. Cada permiso se decide en su tarjeta.</p>`}</div>`;
}
function setExtensions(){
  if (S.set.ext){ const e = EXTENSIONS.find(x=>x.id===S.set.ext);
    return `<button class="btn sm ghost" data-act="extback" style="margin:-6px 0 10px -10px">${icon('chevl')} Extensiones</button><h1>${esc(e.n)}</h1><div class="scope">${esc(e.scope)} · ${esc(e.o)}</div>
      ${e.err?`<div class="notice">${icon('warn')}<div class="grow">No se pudo cargar ${esc(e.n)}.<small>${esc(e.err)}</small></div><button class="btn sm" data-act="toast" data-t="Compatibilidad: requiere WebGPU · WebView 17.4 no lo expone">Ver compatibilidad</button></div>`:''}
      <div class="set-group"><dl class="prov" style="border:0;margin:0;padding:0"><dt>Versión</dt><dd class="mono">${esc(e.v)}</dd><dt>Origen</dt><dd>${esc(e.o)}</dd><dt>Licencia</dt><dd>${esc(e.lic)}</dd><dt>Estado</dt><dd>${esc(e.st)}</dd><dt>Política</dt><dd>${esc(e.pol)}</dd><dt>Permisos</dt><dd>Lectura del proyecto · sin red · sin scripts de instalación</dd><dt>Compatibilidad</dt><dd>${e.err?'Incompatible con esta WebView':'macOS 14+ · Windows 11'}</dd></dl></div>
      <div class="set-group"><h3>Operaciones</h3>${srow('Activar para este proyecto','Activar no instala scripts ni concede acceso.', `<button class="btn sm" ${e.err||e.st==='Sin validar'?'disabled':''} data-act="toast" data-t="${esc(e.n)} seleccionada para filigranas-ide">Activar</button>`)}${srow('Autorizar permisos','Se decide por separado y se puede revocar.', `<button class="btn sm ghost" ${e.err||e.st==='Sin validar'?'disabled':''} data-act="toast" data-t="Solicitud de permisos abierta en su tarjeta">Autorizar…</button>`)}</div>`; }
  return `<h1>Extensiones</h1><div class="scope">Once capacidades · carga selectiva por tarea</div>
    <div class="set-group">${EXTENSIONS.map(e=>`<button class="ext-row" data-act="extopen" data-id="${e.id}"><span><span class="n">${esc(e.n)}</span><span class="s" style="display:block">${esc(e.o)} · ${esc(e.v)} · ${esc(e.lic)}</span></span><span class="badge ${e.st==='Cargada'?'strong':''}">${e.err?icon('warn')+' ':''}${esc(e.st)}</span>${icon('chev')}</button>`).join('')}</div>`;
}
function setShortcuts(){
  return `<h1>Atajos</h1><div class="scope">Propuesta inicial · Monaco, el PTY y el IME tienen prioridad en su ámbito</div>
    <table class="shortcut-table">${SHORTCUTS.map(([a,k])=>`<tr><td>${esc(a)}</td><td><span class="kbd">${esc(k)}</span></td></tr>`).join('')}<tr><td>Aprobar un permiso</td><td style="color:var(--t2);font-size:12px">Sin atajo global · requiere foco en la tarjeta</td></tr></table>`;
}
function setData(){
  return `<h1>Datos y diagnóstico</h1><div class="scope">Local · nada sale de este equipo</div>
  <div class="set-group"><h3>Diagnóstico</h3>${srow('Exportar diagnóstico local','Incluye versiones, latencias locales y errores. Sin secretos ni contenido de conversaciones.', '<button class="btn sm" data-act="toast" data-t="Diagnóstico preparado · 38 KB · sin secretos (simulado)">Exportar…</button>')}
    ${srow('Rendimiento','No hay mediciones en el espécimen. Se registran en la compilación nativa.', '<span class="badge">No disponible</span>')}</div>
  <div class="set-group"><h3>Simulación del espécimen</h3><div style="font-size:12px;color:var(--t2);margin-bottom:6px">Estados adversos para revisar el diseño. Solo existen en este prototipo.</div>
    ${srow('Sin conexión','El trabajo local sigue disponible; los envíos fallan y conservan el borrador.', sw('sim.offline', S.sim.offline, 'Sin conexión'))}
    ${srow('Claude desconectado','El compositor lo indica y no hace fallback silencioso.', sw('sim.claudeDown', S.sim.claudeDown, 'Claude desconectado'))}
    ${srow('Cuota desconocida','Uso no disponible en lugar de 0 %.', sw('sim.quotaUnknown', S.sim.quotaUnknown, 'Cuota desconocida'))}
    ${srow('Docker no disponible','Entorno explica la dependencia ausente.', sw('sim.noDocker', S.sim.noDocker, 'Docker no disponible'))}
    ${srow('Fallo al guardar','El punto de modificado se conserva y ofrece recuperación.', sw('sim.saveFail', S.sim.saveFail, 'Fallo al guardar'))}
    ${srow('Restablecer espécimen','Vuelve al estado inicial de los datos ficticios.', '<button class="btn sm" data-act="reset">Restablecer</button>')}</div>`;
}
function setAbout(){
  return `<h1>Acerca de Filigranas</h1><div class="scope">Filigranas 0.9.3 · Contraluz v0.2 · espécimen de diseño</div>
   <div class="about">
     ${S.set.tramas ? `<canvas id="trama" width="400" height="400" aria-label="Trama ${S.set.tramas} de 3"></canvas><div style="display:flex;gap:6px"><button class="btn sm" data-act="trama">Otra trama</button><button class="btn sm ghost" data-act="tramaoff">Volver al logo</button></div>`
       : `<button class="iso-btn" data-act="trama" aria-label="Isotipo de Filigranas">${`<span style="width:52px;height:52px;display:block">${ISO}</span>`}</button>`}
     <div style="font-family:var(--serif);font-size:18px;margin-top:6px">Las filigranas solo se ven a contraluz.</div>
     <div style="font-size:12px;color:var(--t2);max-width:44ch">Tramas deterministas generadas en este equipo. No usan red, no se guardan como actividad.</div>
     ${S.set.moth?`<canvas class="moth" width="16" height="16" data-moth data-act="moth" title="Polilla de papel" style="cursor:pointer"></canvas>`:''}
   </div>
   <div class="set-group"><h3>Laboratorio</h3>${srow('Polilla de papel','Una criatura de píxeles. Solo aparece aquí y en búsquedas vacías de Brain. Apagada por defecto.', sw('moth', S.set.moth, 'Polilla de papel'))}</div>`;
}
/* ——— Capas efímeras: una a la vez ——— */
function renderLayers(){
  let h = '';
  if (S.menu){ const m = S.menu;
    h += `<div class="menu ${m.cls||''}" role="menu" id="menu" style="left:${m.x}px;top:${m.y}px;${m.w?'width:'+m.w+'px':''}" aria-label="${esc(m.label||'Menú')}">${(()=>{ const rows = m.items.map((it,i)=>{
      if (it.sep) return '<div class="sep" role="separator"></div>';
      if (it.hd) return `<div class="hd">${it.hd}</div>`;
      return `<button class="mi ${it.d?'two':''} ${it.danger?'danger':''} ${m.idx===i?'act':''}" role="menuitem" data-act="menuitem" data-idx="${i}" ${it.disabled?'disabled aria-disabled="true"':''} title="${esc(it.why||'')}">${m.items.some(x=>x.check!==undefined)?`<span class="ck">${it.check?icon('check'):''}</span>`:''}${it.i?icon(it.i):m.items.some(x=>x.i)&&!it.html?'<span class="mi-icon-empty" aria-hidden="true"></span>':''}${it.html||''}<span style="flex:1;min-width:0">${esc(it.l)}${it.d||it.why?`<span class="d">${esc(it.why||it.d)}</span>`:''}</span>${it.k?`<span class="k">${esc(it.k)}</span>`:''}</button>`; }); return m.footerStart != null ? `<div class="project-menu-list">${rows.slice(0,m.footerStart).join('')}</div><div class="project-menu-footer">${rows.slice(m.footerStart).join('')}</div>` : rows.join(''); })()}</div>`;
  }
  if (S.pop){ const p = S.pop; h += `<div class="menu popover" role="dialog" id="pop" style="left:${p.x}px;top:${p.y}px" aria-label="${esc(p.label)}">${p.html()}</div>`; }
  if (S.attnOpen){ const a = attention(); const by = {}; a.forEach(x=>(by[x.proj]=by[x.proj]||[]).push(x));
    h += `<div class="menu attn" role="dialog" id="attnpop" aria-label="Atención" style="right:14px;top:56px;left:auto">${Object.entries(by).map(([p,its])=>`<div class="grp">${esc(p)}</div>${its.map(x=>`<button class="attn-item" data-act="attngo" data-a="${x.act}" data-id="${x.id}">${icon(x.icon)}<span><span class="t" style="display:block">${esc(x.t)}</span><span class="s">${esc(x.s)}</span></span></button>`).join('')}`).join('') || '<div style="padding:12px;color:var(--t2)">Nada requiere tu intervención.</div>'}
      <div class="sep" style="height:1px;background:var(--hair);margin:6px 4px"></div><div style="font-size:11.5px;color:var(--t3);padding:4px 8px 6px">Abrir un aviso lleva al objeto. No concede permisos.</div></div>`;
  }
  if (S.palette) h += renderPalette();
  return h;
}
function closeLayers(focusBack=true){
  const had = S.menu || S.pop || S.attnOpen || S.palette;
  const back = S.menu?.back || S.pop?.back || (S.palette && S.palette.back);
  S.menu = null; S.pop = null; S.attnOpen = false; S.palette = null;
  if (had && focusBack && back) S._focus = back;
  return had;
}
function anchorOf(el){ const r = el.getBoundingClientRect(); return {x:r.left, y:r.bottom+4, top:r.top, right:r.right}; }
function openMenu(el, items, opts={}){
  const a = el ? anchorOf(el) : {x:opts.x, y:opts.y};
  closeLayers(false);
  S.menu = {x:a.x, y:a.y, items, label:opts.label, cls:opts.cls, w:opts.w, footerStart:opts.footerStart, back: el && el.dataset.fid ? `[data-fid="${el.dataset.fid}"]` : null, above: opts.above, anchorTop:a.top, idx: opts.idx};
  render(); const first = $('#menu .mi:not([disabled])'); if (first && !opts.noFocus) first.focus({preventScroll:true});
}
function openPop(el, label, html){ const a = anchorOf(el); closeLayers(false); S.pop = {x:a.x, y:a.y, label, html, anchorTop:a.top}; render(); }
function fitLayers(){
  ['#menu','#pop'].forEach(sel=>{ const m = $(sel); if(!m) return; const r = m.getBoundingClientRect(); const st = sel==='#menu'?S.menu:S.pop;
    let x = r.left, y = r.top;
    if (r.right > innerWidth-8) x = Math.max(8, innerWidth - r.width - 8);
    if (r.bottom > innerHeight-8) y = Math.max(8, (st.anchorTop||innerHeight) - r.height - 4);
    m.style.left = x+'px'; m.style.top = y+'px'; });
}

/* Paleta */
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
function paletteItems(){
  const P = S.palette; const q = norm(P.q.trim());
  const it = [];
  DESTS.forEach(([id,ic,n,k])=>it.push({g:'Ir a', t:n, ctx:'Destino', i:ic==='bench'?'bench':ic==='home'?'home':ic, k, fn:()=>go(id)}));
  it.push({g:'Ir a', t:'Ajustes', ctx:'Destino', i:'gear', k:'⌘,', fn:()=>go('ajustes')});
  Object.values(S.sessions).forEach(s=>it.push({g:'Ir a', t:s.title, ctx:`${proj(s.project).name} · ${s.kind==='pm'?'Project Manager':'sesión'}${S.archived[s.id]?' · archivada':''}`, i:s.kind==='pm'?'person':'bench', fn:()=>{ if(S.archived[s.id]){ delete S.archived[s.id]; toast('Sesión desarchivada'); } S.project=s.project; selectSession(s.id); }, prev:()=>{ const th=(S.threads[s.id]||[]).filter(b=>b.t==='user'||b.t==='agent').slice(-1)[0]; return `<b>${esc(s.title)}</b><div style="color:var(--t2);margin:4px 0 8px">${esc(proj(s.project).name)} · ${prov(s).name} · ${esc(s.last)}</div>${th?esc((th.text||th.parts.map(p=>p.p||'').join(' ')).replace(/<[^>]+>/g,'').slice(0,220)):'Sin mensajes.'}`; }}));
  S.tasks.forEach(t=>it.push({g:'Ir a', t:`${t.id} · ${t.title}`, ctx:`Plan r3 · ${t.state}`, i:'activity', fn:()=>openTask(t.id), prev:()=>`<b>${t.id} · ${esc(t.title)}</b><div style="color:var(--t2);margin-top:4px">${esc(t.state)} · ${esc(t.role)} · ${esc(t.who)}</div>`}));
  Object.entries(TOOLS).forEach(([k,T])=>it.push({g:'Ir a', t:`Herramienta · ${T.n}`, ctx:T.d, i:T.i, fn:()=>{ go('workbench'); openTool(k); }}));
  SET_CATS.forEach(([id,n,i])=>it.push({g:'Ir a', t:`Ajustes · ${n}`, ctx:'Ajustes', i, fn:()=>{ S.set.cat=id; go('ajustes'); }}));
  Object.entries(FILES).forEach(([k,f])=>it.push({g:'Buscar contenido', t:f.path.split('/').pop(), ctx:`${proj(f.proj).name} · ${f.path}`, i:'file', fn:()=>{ if(S.project!==f.proj && f.proj==='mareas'){ toast('Archivo de mareas · se abre en solo lectura junto a esta sesión'); } go('workbench'); openFile(k); }, prev:()=>`<div class="mono" style="color:var(--t2);margin-bottom:8px">${esc(proj(f.proj).path)}/${esc(f.path)}</div><pre style="margin:0;font-family:var(--mono);font-size:11.5px;white-space:pre-wrap">${esc(f.text.split('\n').slice(0,10).join('\n'))}</pre>`}));
  S.brainItems.filter(b=>b.state!=='Sustituida').forEach(b=>it.push({g:'Buscar contenido', t:b.title, ctx:`Brain · ${b.type} · ${b.state}`, i:'brain', fn:()=>{ S.brain.scope='filigranas'; S.brain.sel=b.id; go('brain'); }, prev:()=>`<b>${esc(b.title)}</b><p style="color:var(--t2)">${esc(b.body[0])}</p>`}));
  if (q.length>=3) Object.entries(S.threads).forEach(([sid,bl])=>bl.forEach(b=>{ const txt = b.t==='user'?b.text:b.t==='agent'?b.parts.map(p=>(p.p||p.h||'')).join(' ').replace(/<[^>]+>/g,''):''; const i = norm(txt).indexOf(q); if (i>=0) it.push({g:'Buscar contenido', t:'«'+txt.slice(Math.max(0,i-20), i+50).trim()+'…»', ctx:S.sessions[sid].title, i:'search', fn:()=>{ S.project=S.sessions[sid].project; selectSession(sid); }, always:true}); }));
  const s = sess();
  it.push({g:'Acción', t:'Nueva sesión', ctx:proj().name, i:'plus', k:'⌘N', fn:()=>newSession()});
  it.push({g:'Acción', t:effTheme()==='dark'?'Cambiar a tema claro':'Cambiar a tema oscuro', ctx:'Apariencia', i:effTheme()==='dark'?'sun':'moon', fn:()=>setThemePref(effTheme()==='dark'?'claro':'oscuro')});
  it.push({g:'Acción', t:S.calma?'Desactivar Modo Calma':'Activar Modo Calma', ctx:'Apariencia', i:'wave', fn:()=>{ S.calma=!S.calma; store.set('calma',S.calma); render(); }});
  it.push({g:'Acción', t:S.focusMode?'Salir de Concentración':'Concentración', ctx:'Oculta explorador y herramientas', i:'focus', k:'⌘⇧J', fn:()=>toggleFocus()});
  it.push({g:'Acción', t:S.lens.open?'Ocultar herramientas':'Mostrar herramientas', ctx:'Workbench', i:'lens', k:'⌘J', fn:()=>{ go('workbench'); toggleLens(); }});
  if (s) {
    it.push({g:'Acción', t:`Copiar referencia de «${s.title}»`, ctx:'Sesión actual', i:'copy', fn:()=>copyText(`session://${proj().name}/${s.id}`)});
    it.push({g:'Acción', t:`Archivar «${s.title}»`, ctx:'Oculta de la lista sin borrar historial', i:'archive', fn:()=>archiveSession(s.id)});
    it.push({g:'Acción', t:`Eliminar historial de «${s.title}»…`, ctx:'Pide confirmación', i:'trash', danger:true, fn:()=>askDeleteHistory(s.id)});
  }
  const scopeMap = {todo:null, ir:'Ir a', contenido:'Buscar contenido', accion:'Acción'};
  return it.filter(x => (!scopeMap[P.scope] || x.g===scopeMap[P.scope]) && (x.always || !q || norm(x.t+' '+x.ctx).includes(q))).slice(0, 60);
}
function renderPalette(){
  const P = S.palette; const items = paletteItems(); P._items = items; if (P.idx >= items.length) P.idx = Math.max(0, items.length-1);
  let lastG = null;
  const rows = items.map((x,i)=>{ const hd = x.g!==lastG ? `<div class="hd" style="font-size:11.5px;color:var(--t3);padding:8px 10px 3px">${x.g}</div>` : ''; lastG = x.g;
    return `${hd}<button class="pal-row ${P.idx===i?'on':''}" data-act="palrun" data-idx="${i}" role="option" aria-selected="${P.idx===i}" id="pal-${i}">${icon(x.i||'chev')}<span class="tt">${esc(x.t)}</span><span class="ctx">${esc(x.ctx)}</span>${x.k?`<span class="kbd">${esc(x.k)}</span>`:''}</button>`; }).join('');
  const cur = items[P.idx];
  return `<div class="scrim" data-act="palclose"><div class="palette" role="dialog" aria-label="Paleta de comandos" data-stop>
    <div class="pal-in">${icon('search')}<input id="palq" data-fid="palq" value="${esc(P.q)}" placeholder="Ir a, buscar contenido o ejecutar una acción" aria-label="Buscar" aria-controls="pal-list" aria-activedescendant="pal-${P.idx}" autocomplete="off"><span class="kbd">Esc</span></div>
    <div class="pal-scopes">${[['todo','Todo'],['ir','Ir a'],['contenido','Contenido'],['accion','Acciones']].map(([k,n])=>`<button class="btn sm ${P.scope===k?'':'ghost'}" data-act="palscope" data-s="${k}">${n}</button>`).join('')}</div>
    <div class="pal-body"><div class="pal-list" id="pal-list" role="listbox">${rows || `<div style="padding:16px;color:var(--t2)">Nada coincide con «${esc(P.q)}». La búsqueda remota no se lanza sola.</div>`}</div>
    ${cur&&cur.prev?`<div class="pal-prev">${cur.prev()}</div>`:''}</div>
    <div class="pal-foot"><span>↑↓ moverse</span><span>↩ abrir</span><span>Una acción delicada abre su confirmación</span></div></div></div>`;
}
function openPalette(scope='todo', q=''){ const back = document.activeElement?.dataset?.fid ? `[data-fid="${document.activeElement.dataset.fid}"]` : null; closeLayers(false); S.palette = {q, scope, idx:0, back}; render(); $('#palq')?.focus(); }

/* Hoja (decisión bloqueante) */
function renderSheet(){ const sh = S.sheet;
  return `<div class="sheet-wrap" style="top:48px"><div class="sheet" role="alertdialog" aria-modal="true" aria-label="${esc(sh.title)}" id="sheet"><h3>${esc(sh.title)}</h3>${sh.body}
    <div class="acts">${sh.actions.map((a,i)=>`<button class="btn ${a.primary?'primary':''} ${a.ghost?'ghost':''}" data-act="sheetact" data-idx="${i}" ${a.disabled?'disabled':''} ${i===0?'data-fid="sheet0"':''}>${esc(a.l)}</button>`).join('')}</div></div></div>`; }
function openSheet(title, body, actions){ closeLayers(false); S.sheet = {title, body, actions, back: document.activeElement?.dataset?.fid}; render(); $('#sheet [data-fid="sheet0"]')?.focus(); }
function closeSheet(){ const b = S.sheet?.back; S.sheet = null; if (b) S._focus = `[data-fid="${b}"]`; render(); }

/* Toast: complemento de resultados reversibles, nunca el único registro */
let toastN = 0;
function toast(text, undo){ const id = ++toastN; S.toasts.push({id, text, undo}); S.toasts = S.toasts.slice(-3); render(); setTimeout(()=>{ S.toasts = S.toasts.filter(t=>t.id!==id); render(); }, undo?5200:3200); }
function copyText(t){ try { navigator.clipboard.writeText(t).then(()=>toast('Copiado'), ()=>toast('Copiado al portapapeles del espécimen')); } catch(e){ toast('Copiado al portapapeles del espécimen'); } }

/* ——— Render ——— */
let ioNew = null;
function bodyClasses(){
  document.body.className = [S.calma?'calma':'', S.transp?'':'no-transp', S.semantic?'sem':'', S.grain?'':'no-grain', reduceMotion()?'reduce':''].join(' ');
  document.documentElement.style.setProperty('--ts', S.ts);
  document.documentElement.style.setProperty('--row', ({compacta:'28px',normal:'32px',comoda:'38px'})[S.density]);
}
function render(){
  const app = $('#app');
  const ae = document.activeElement; const fid = ae && ae.dataset ? ae.dataset.fid : null; let sS=null, sE=null;
  if (fid && ae.setSelectionRange) { try { sS = ae.selectionStart; sE = ae.selectionEnd; } catch(e){} }
  $$('[data-scroll]').forEach(el=>{ S.scroll[el.dataset.scroll] = el.scrollTop; });
  bodyClasses();
  $('#deskui').innerHTML = S.closed ? `<div class="desk-reopen"><button data-act="reopen" aria-label="Abrir Filigranas" style="display:grid;justify-items:center;gap:10px"><span class="desk-icon"><span style="width:40px;height:40px;display:block;color:var(--t1)">${ISO}</span></span><span>Filigranas</span></button><small>${S._keptDraft?'Borrador conservado · se recupera al abrir':'Los agentes siguen trabajando en segundo plano'}</small></div>` : '';
  app.innerHTML = S.closed ? '' : renderWin();
  $('#layers').innerHTML = renderLayers();
  S._lensAnim = false; S._flashRow = null; S._flashTab = null; S._flashTask = null;
  $$('[data-scroll]').forEach(el=>{ const k = el.dataset.scroll; if (k.startsWith('thread-') && S.tail?.[k.slice(7)]) el.scrollTop = el.scrollHeight; else if (S.scroll[k]!=null) el.scrollTop = S.scroll[k]; else if (k.startsWith('thread-')) initialThreadScroll(el); });
  if (S._focus){ const el = $(S._focus); if (el) el.focus({preventScroll:true}); S._focus = null; }
  else if (fid){ const el = $(`[data-fid="${fid}"]`); if (el && document.activeElement!==el){ el.focus({preventScroll:true}); if (sS!=null && el.setSelectionRange) try{ el.setSelectionRange(sS, sE); }catch(e){} } }
  postRender();
}
function initialThreadScroll(el){
  const nm = $('#newmark', el);
  el.scrollTop = nm ? Math.max(0, nm.offsetTop - 120) : el.scrollHeight;
}
function postRender(){
  fitLayers();
  const ta = $('#composer'); if (ta) autosize(ta);
  // Rail: el indicador recorre solo entre destinos adyacentes
  const ind = $('#railind'), b = $(`[data-rail="${S.dest}"]`);
  if (ind && b){ const top = b.offsetTop + (b.offsetHeight-ind.offsetHeight)/2;
    if (S._railPrevTop!=null && !S._railJump && !reduceMotion()){ ind.style.top = S._railPrevTop+'px'; ind.getBoundingClientRect(); }
    else ind.classList.add('jump');
    requestAnimationFrame(()=>{ ind.style.top = top+'px'; }); S._railPrevTop = top; S._railJump = false; }
  placeSeams();
  // Marca de lectura: desaparece al alcanzarla
  if (ioNew) ioNew.disconnect();
  const nm = $('#newmark'), th = $('#thread');
  if (nm && th){ const sid = S.session; ioNew = new IntersectionObserver(es=>{ if (es[0].isIntersecting){ ioNew.disconnect(); setTimeout(()=>{ S.newmarkSeen[sid] = true; const el = $('#newmark'); if (el){ el.style.transition='opacity .42s'; el.style.opacity='0'; setTimeout(()=>el.remove(), 450); } }, 3200); } }, {root:th, threshold:1}); ioNew.observe(nm); }
  // Hilo guía: la referencia queda enlazada mientras su archivo está en la herramienta
  const linked = S.lens.open && S.lens.tool==='archivos' ? S.lens.active.archivos : null;
  $$('.ref[data-file]').forEach(r=>r.classList.toggle('open-linked', r.dataset.file===linked));
  if (S.set.tramas && $('#trama')) drawTrama($('#trama'), S.set.tramas);
  $$('canvas[data-moth]').forEach(drawMoth);
  if (S.set.hl){ const r = $(`.set-row[data-l="${CSS.escape(S.set.hl)}"]`); if (r) r.scrollIntoView({block:'center'}); setTimeout(()=>{ S.set.hl=null; }, 1500); }
}
function placeSeams(){
  $$('.seam').forEach(seam=>{ const pane = seam.parentElement; const row = $('.task.sel, .krow.sel, .file-row.sel', pane);
    if (!row){ seam.style.display='none'; return; } seam.style.display='';
    seam.style.top = (row.offsetTop + row.offsetHeight/2 - 1)+'px'; seam.style.left = (row.offsetLeft + row.offsetWidth)+'px'; seam.style.right = '-1px'; });
}
function autosize(ta){ ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, innerHeight*.35)+'px'; }

/* ——— Navegación ——— */
const DEST_ORDER = ['inicio','workbench','actividad','brain','ajustes'];
function go(dest, opts={}){
  if (!DEST_ORDER.includes(dest)) return;
  const a = DEST_ORDER.indexOf(S.dest), b = DEST_ORDER.indexOf(dest);
  S._railJump = Math.abs(a-b) > 1 || dest==='ajustes' || S.dest==='ajustes';
  if (dest!==S.dest){ S.prevDest = S.dest; S.dest = dest; }
  closeLayers(false); S.explorerOpenNarrow = false;
  if (location.hash.slice(1)!==dest) { try { history.replaceState(null, '', '#'+dest); } catch(e){ location.hash = dest; } }
  if (dest==='actividad' && S.act.view==='cambios') startCI();
  render();
}
function selectSession(id){
  const s = S.sessions[id]; if (!s) return;
  S.project = s.project; S.session = id; S.lastSession[s.project] = id; S.unread[id] = false;
  if (S.dest!=='workbench') go('workbench'); else { closeLayers(false); S.explorerOpenNarrow=false; render(); }
}
function openTask(id){ S.act.view='trabajo'; S.act.rep = S.act.rep==='crono'?'lista':S.act.rep; S.act.sel=id; S.act.filter='todo'; S._flashTask=id; go('actividad'); }
function newSession(){
  const p = proj(); const id = 'n'+(++S.created);
  S.sessions[id] = {id, project:p.id, title:'Sesión sin título', num:26+S.created, kind:'direct', provider:'claude', model:'sonnet', effort:'Medio', mode:p.pm==='Solo lectura'?'Solo lectura':'Con autorización', state:'idle', last:'ahora', branch:p.branch, wt:p.branch?'wt-'+(26+S.created):null, ctx:{used:5200,total:200000,parts:[['Sistema e instrucciones',5200]],at:'ahora'}, fresh:true};
  S.threads[id] = []; S._flashRow = id; S._focus = '#composer';
  selectSession(id); toast('Sesión creada en '+p.name);
}
function archiveSession(id){
  const s = S.sessions[id]; S.archived[id] = true;
  if (S.session===id){ const next = sessionsOf(s.project).find(x=>x.kind!=='pm'); S.session = next ? next.id : null; }
  toast(`«${s.title}» archivada · el historial se conserva`, ()=>{ delete S.archived[id]; S.session = id; render(); });
}
function askDeleteHistory(id){
  const s = S.sessions[id]; const n = (S.threads[id]||[]).length;
  openSheet(`Eliminar el historial de «${s.title}»`, `<p>Se borran ${n} bloques de conversación y sus registros de herramientas de este equipo. Las tareas, las evidencias y la PR no cambian. No se puede deshacer.</p>`,
    [{l:'Cancelar', fn:closeSheet},{l:'Eliminar historial', primary:true, fn:()=>{ S.threads[id] = []; closeSheet(); toast('Historial eliminado · la sesión sigue disponible'); }}]);
}

/* Herramientas */
function openTool(tool, tabId, from){
  if (S.dest!=='workbench') { S.dest='workbench'; }
  const wasOpen = S.lens.open;
  S.lens.open = true; S.lens.tool = tool; S._lensAnim = !wasOpen;
  if (tabId) S.lens.active[tool] = tabId;
  S.lens.origin = {sid:S.session};
  if (narrow()) S.lens.objectMode = true;
  closeLayers(false); render();
}
function toggleLens(){ if (S.lens.open){ S.lens.open=false; S.lens.objectMode=false; S._focus='#composer'; render(); } else openTool(S.lens.tool); }
function toggleFocus(){ S.focusMode = !S.focusMode; toast(S.focusMode?'Concentración · ⌘⇧J para restaurar':'Distribución restaurada'); }
function openFile(fileId, fromEl){
  const f = FILES[fileId]; const tabs = S.lens.tabs.archivos;
  if (!tabs.find(t=>t.id===fileId)) tabs.push({id:fileId, label:f ? f.path.split('/').pop()+(f.proj!==S.project?' · '+proj(f.proj).name:'') : fileId, title: f ? proj(f.proj).name+' / '+f.path : fileId});
  S._flashTab = fileId; openTool('archivos', fileId);
  if (fromEl) requestAnimationFrame(()=>{ const tab = $(`[data-tab="${CSS.escape(fileId)}"]`); const ref = $(`.ref[data-file="${CSS.escape(fileId)}"]`) || fromEl; if (tab && ref && document.body.contains(ref)) { ref.classList.add('flash'); drawGuide(ref, tab); } });
}
function drawGuide(a, b){
  if (reduceMotion()) return;
  const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
  const x1 = ra.right, y1 = ra.top + ra.height/2, x2 = rb.left + rb.width/2, y2 = rb.bottom;
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('style','position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:80');
  const d = `M${x1} ${y1} C ${x1+80} ${y1}, ${x2} ${y2+90}, ${x2} ${y2}`;
  svg.innerHTML = `<path d="${d}" fill="none" stroke="var(--t1)" stroke-width="1.25" stroke-linecap="round"/>`;
  document.body.appendChild(svg); const p = svg.firstChild; const L = p.getTotalLength();
  p.style.strokeDasharray = L; p.style.strokeDashoffset = L;
  p.animate([{strokeDashoffset:L},{strokeDashoffset:0}], {duration:260, easing:'cubic-bezier(.2,.8,.2,1)', fill:'forwards'});
  svg.animate([{opacity:1},{opacity:1, offset:.6},{opacity:0}], {duration:1000, fill:'forwards'}).onfinish = ()=>svg.remove();
}
/* ——— Conversación: envío, cola y streaming simulados ——— */
function cannedReply(sid, text){
  const s = S.sessions[sid]; const t = norm(text||'');
  if (text==='__perm_ok') return {parts:[
    {tools:{running:'Modificando 2 archivos…', sum:'Modificó 2 archivos', items:[['edit','Modificó','src-tauri/tests/permissions.rs','0,2 s'],['edit','Modificó','src-tauri/tests/fixtures/roles.json','0,1 s']]}},
    {tools:{running:'Ejecutando 1 comando…', sum:'Ejecutó 1 comando', items:[['term','Ejecutó','cargo test permissions::','2,1 s']], blocks:[{cmd:'cargo test permissions::', cwd:'~/repositorios/filigranas-ide/wt-25', exit:0, dur:'2,1 s', out:'running 16 tests\ntest permissions::stale_full_control_pref_is_clamped ... ok\ntest permissions::parent_downgrade_invalidates_pending ... ok\n…\ntest result: ok. 16 passed; 0 failed'}]}},
    {p:'Los dos casos nuevos pasan sobre r3. La hija con preferencia antigua de Control total queda en «Con autorización», y la operación pendiente se invalida cuando el padre baja de modo.'},
    {result:{done:'2 casos de regresión para F42 en <code>tests/permissions.rs</code>.', verified:'16/16 tests de <code>permissions::</code> sobre r3, en wt-25.', pending:'Tu revisión de T-14.'}},
  ], after:()=>{ task('T-14').state='Pendiente de revisión'; S.sessions.s24a.state='idle'; }};
  if (text==='__audit') return {parts:[
    {tools:{running:'Leyendo 4 archivos…', sum:'Leyó 4 archivos', items:[['file','Leyó','src-tauri/src/sessions/spawn.rs','0,1 s'],['file','Leyó','src-tauri/src/permissions/inherit.rs','0,1 s'],['file','Leyó','src-tauri/src/ipc/approve.rs','0,1 s'],['search','Buscó','effective_mode · 22 coincidencias','0,3 s']]}},
    {p:'No encuentro rutas que amplíen el permiso: la aprobación vuelve a comprobar identidad, versión y modo vigente en <code>approve.rs</code>.'},
    {p:'Un hallazgo menor: <code>clamp_supported</code> se aplica después del mínimo con el padre, lo que es correcto, pero no tiene test propio. Lo dejo anotado para T-15.'},
  ], summaryOnly:true, after:()=>{ task('T-13').state='Pendiente de revisión'; S.sessions.s24b.state='idle'; }};
  if (s.kind==='pm') return {parts:[{p:'Añado la petición al plan como tarea nueva en estado «En cola». No delego nada hasta que apruebes el plan r4.'},{p:'Si afecta a F42, la colocaré después de T-12 para no mezclar revisiones.'}], summaryOnly:true};
  if (/test|prueba/.test(t)) return {parts:[
    {tools:{running:'Leyendo 2 archivos…', sum:'Leyó 2 archivos', items:[['file','Leyó','src-tauri/tests/permissions.rs','0,1 s'],['file','Leyó','src-tauri/src/providers/catalog.rs','0,1 s']]}},
    {p:'Propongo el caso <code>provider_without_full_control</code>: una hija de Antigravity con preferencia de Control total debe quedar en el máximo que admite el proveedor y nunca por encima del padre.'},
    {code:{lang:'rust', name:'src-tauri/tests/permissions.rs · propuesta', src:'<span class="kw">let</span> parent = session(Mode::AutoEdit);\n<span class="kw">let</span> child = spawn_with(&parent, Provider::Antigravity, Mode::Full);\nassert_eq!(child.effective_mode, Mode::AutoEdit);'}},
    {p:'Aún no lo he escrito ni ejecutado. Si te parece bien, lo añado en wt-24 con el permiso actual.'},
  ], summaryOnly:true};
  if (/commit|pr|entrega|integr/.test(t)) return {parts:[{p:'Larry prepara el commit a partir de r2 y lo deja pendiente de tu confirmación. La integración de la PR #131 sigue su propio contrato: necesita T-12 aceptada y CI en verde.'},{p:'No publico ni integro nada desde esta conversación.'}], summaryOnly:true};
  return {parts:[
    {tools:{running:'Leyendo 3 archivos…', sum:'Leyó 3 archivos', items:[['file','Leyó','src-tauri/src/sessions/spawn.rs','0,1 s'],['file','Leyó','src-tauri/src/permissions/inherit.rs','0,1 s'],['file','Leyó','src/stores/sessionPrefs.ts','0,1 s']]}},
    {p:`He revisado el contexto de esta sesión en <code>${esc(s.wt||proj(s.project).name)}</code>. Antes de modificar nada, propongo este orden:`},
    {p:'Primero, un test que falle y reproduzca el caso. Después, el cambio mínimo en el núcleo. Por último, <code>cargo test permissions::</code> con la evidencia ligada a la revisión.'},
    {p:'Nada de esto toca la interfaz ni hace commit. ¿Sigo con el primer paso?'},
  ], summaryOnly:true};
}
const tokenize = s => s.split(/ (?![^<]*>)/);
function respond(sid, text){
  const s = S.sessions[sid]; const plan = cannedReply(sid, text);
  const turn = {t:'agent', time:nowT(), who:sid, parts:[], streaming:true, summaryOnly:!!plan.summaryOnly};
  S.threads[sid].push(turn); s.state = 'run';
  S.streams[sid] = {turn, plan:plan.parts, after:plan.after, pi:0, wi:0, phase:0};
  S.streams[sid].timer = setInterval(()=>step(sid), 42);
  render();
}
function step(sid){
  const st = S.streams[sid]; if (!st) return;
  const {turn, plan} = st; const s = S.sessions[sid];
  if (st.pi >= plan.length) return finish(sid);
  const def = plan[st.pi]; let newPart = false;
  if (def.tools){
    if (!st.phase){ turn.parts.push({tools:{sum:def.tools.running, items:[], running:true}}); st.phase = 18; newPart = true; }
    else if (--st.phase<=0){ turn.parts[turn.parts.length-1] = {tools:{sum:def.tools.sum, items:def.tools.items, blocks:def.tools.blocks}}; st.pi++; st.phase = 0; }
    else return;
  } else if (def.p!=null || def.h){
    const key = def.h ? 'h' : 'p'; const words = tokenize(def[key]);
    if (st.wi===0){ turn.parts.push({[key]:''}); newPart = true; }
    st.wi = Math.min(words.length, st.wi + 1 + (st.wi%3===0?1:0));
    turn.parts[turn.parts.length-1][key] = words.slice(0, st.wi).join(' ');
    if (st.wi >= words.length){ st.pi++; st.wi = 0; }
  } else { turn.parts.push(def); st.pi++; newPart = true; }
  patchTurn(sid, newPart);
}
function patchTurn(sid, newPart){
  if (S.dest!=='workbench' || S.session!==sid || S.closed){ if (S.session!==sid) S.unread[sid] = true; return; }
  const blocks = S.threads[sid]; const i = blocks.length-1; const el = $(`#turn-${sid}-${i}`); const th = $('#thread');
  if (!el || !th) return;
  const atBottom = S.tail?.[sid] || th.scrollHeight - th.scrollTop - th.clientHeight < 48;
  el.outerHTML = renderBlock(blocks[i], i, S.sessions[sid]);
  if (atBottom) th.scrollTop = th.scrollHeight;
  else if (newPart){ S.unseen[sid] = (S.unseen[sid]||0)+1; render(); }
}
function finish(sid){
  const st = S.streams[sid]; if (!st) return; clearInterval(st.timer);
  st.turn.streaming = false; delete S.streams[sid];
  const s = S.sessions[sid]; s.state = 'idle'; s.last = st.turn.time;
  if (st.after) st.after();
  if (sid==='s24') S.sugg.s24 = 'Prepara el commit con Larry cuando T-12 esté aceptada.';
  if (S.session!==sid) S.unread[sid] = true;
  const q = S.queue[sid]; if (q && q.length){ const next = q.shift(); next.turn.status = null; next.turn.received = true; render(); setTimeout(()=>respond(sid, next.text), 300); return; }
  render();
}
function send(){
  const s = sess(); if (!s) return; const ta = $('#composer'); const text = (S.drafts[s.id]||'').trim(); if (!text) return;
  if (s.provider==='claude' && S.sim.claudeDown) return;
  if (S.sim.offline){ S.sendErr[s.id] = true; render(); return; }
  S.sendErr[s.id] = false;
  const att = (S.chipsBy[s.id]||[]).map(c=>c.label);
  const turn = {t:'user', time:nowT(), text, att, status: S.streams[s.id] ? 'queued' : 'sending'};
  S.threads[s.id].push(turn); S.drafts[s.id] = ''; S.chipsBy[s.id] = []; S.sugg[s.id] = null; S.improve[s.id] = null;
  if (s.fresh){ s.title = text.split(/\s+/).slice(0,5).join(' ').replace(/[.,:;]$/,''); s.fresh = false; }
  S.scroll['thread-'+s.id] = 1e9; (S.tail = S.tail||{})[s.id] = true;
  if (turn.status==='queued'){ (S.queue[s.id] = S.queue[s.id]||[]).push({text, turn}); render(); return; }
  render(); const th = $('#thread'); if (th) th.scrollTop = th.scrollHeight;
  setTimeout(()=>{ turn.status = null; turn.received = true; respond(s.id, text); }, 320);
}
function stopStream(sid){ const st = S.streams[sid]; if (!st) return; clearInterval(st.timer); st.turn.streaming = false; st.turn.stopped = true; delete S.streams[sid]; S.sessions[sid].state='idle'; render(); }

/* ——— Studio, tramas y polilla ——— */
function rng(seed){ return ()=>{ seed = (seed*16807) % 2147483647; return (seed-1)/2147483646; }; }
function drawTrama(c, n){
  const g = c.getContext('2d'), W = c.width, H = c.height; const cs = getComputedStyle(document.documentElement);
  g.fillStyle = cs.getPropertyValue('--raised').trim(); g.fillRect(0,0,W,H);
  g.strokeStyle = cs.getPropertyValue('--t1').trim(); const r = rng(n*977);
  if (n===1){ g.globalAlpha=.25; g.lineWidth=1; for(let y=0;y<H;y+=4){g.beginPath();g.moveTo(0,y+.5);g.lineTo(W,y+.5);g.stroke();} g.globalAlpha=.6; for(let x=20;x<W;x+=60){g.beginPath();g.moveTo(x,0);g.lineTo(x,H);g.stroke();} g.globalAlpha=1; g.lineWidth=2.5; g.beginPath(); for(let i=0;i<=200;i++){const t=i/200; const x=t*W, y=H/2+Math.sin(t*Math.PI*3)*70*Math.sin(t*Math.PI); i?g.lineTo(x,y):g.moveTo(x,y);} g.stroke(); }
  else if (n===2){ g.lineWidth=1.2; const cx=W/2, cy=H/2; for(let k=0;k<12;k++){ g.globalAlpha=.25+k*.05; g.beginPath(); for(let i=0;i<=360;i++){ const a=i*Math.PI/180, rr=40+k*12+Math.sin(a*(6+k%3))*8*(1+r()*.2); const x=cx+Math.cos(a)*rr, y=cy+Math.sin(a)*rr; i?g.lineTo(x,y):g.moveTo(x,y);} g.closePath(); g.stroke(); } }
  else { const s=20; g.lineWidth=5; g.lineCap='round'; for(let y=0;y<H/s;y++) for(let x=0;x<W/s;x++){ const over=(x+y)%2===0; g.globalAlpha= over?.9:.25; g.beginPath(); if(over){g.moveTo(x*s+3,y*s+s/2);g.lineTo(x*s+s-3,y*s+s/2);} else {g.moveTo(x*s+s/2,y*s+3);g.lineTo(x*s+s/2,y*s+s-3);} g.stroke(); } }
  g.globalAlpha = 1;
}
const MOTH = ['................','.......XX.......','..XXX..XX..XXX..','.XXXXX.XX.XXXXX.','.XX.XXXXXXXX.XX.','.XXXXXXXXXXXXXX.','..XXXX.XX.XXXX..','...XX..XX..XX...','..XXXX.XX.XXXX..','.XX..X.XX.X..XX.','..XXX..XX..XXX..','.......XX.......','......X..X......','................','................','................'];
function drawMoth(c){ const g=c.getContext('2d'); g.clearRect(0,0,16,16); g.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--t1').trim(); MOTH.forEach((row,y)=>[...row].forEach((ch,x)=>{ if(ch==='X') g.fillRect(x,y,1,1); })); }

/* ——— Menús contextuales: mismo comando que paleta y botones ——— */
function sessionMenu(id, el, at){
  const s = S.sessions[id];
  const items = [
    {l:'Abrir', i:'bench', k:'↩', fn:()=>selectSession(id)},
    {l:'Renombrar', i:'edit', fn:()=>{ S.renaming = id; S._focus = '#rename-in'; render(); $('#rename-in')?.select(); }},
    {l:'Abrir Observar', i:'eye', fn:()=>{ selectSession(id); openTool('observar'); }},
    {l:'Copiar referencia', i:'copy', fn:()=>copyText(`session://${proj(s.project).name}/${id}`)},
    {sep:true},
    {l:'Archivar', i:'archive', d:'Oculta de la lista. El historial se conserva.', fn:()=>{ archiveSession(id); }},
    {l:'Eliminar historial…', i:'trash', danger:true, fn:()=>askDeleteHistory(id)},
  ];
  if (s.kind==='pm') items.splice(1,1);
  if (at) openMenu(null, items, {x:at.x, y:at.y, label:'Acciones de sesión'}); else openMenu(el, items, {label:'Acciones de sesión'});
}
function projectMenu(id, el, at){
  const p = proj(id);
  const items = [
    {l:'Abrir en Workbench', i:'bench', fn:()=>openProject(id)},
    {l:'Ver actividad', i:'activity', disabled:id!=='filigranas', why:id!=='filigranas'?'Sin plan activo en este proyecto':'', fn:()=>{ S.project=id; go('actividad'); }},
    {l:'Copiar ruta', i:'copy', fn:()=>copyText(p.path)},
    {l:'Mostrar en Finder', i:'folder', fn:()=>toast('Se mostraría '+p.path+' en Finder')},
    {sep:true},
    {l:'Archivar proyecto', i:'archive', d:'Lo oculta de Inicio. No borra archivos.', fn:()=>toast('Archivar proyectos no está disponible en el espécimen')},
  ];
  if (at) openMenu(null, items, {x:at.x, y:at.y}); else openMenu(el, items);
}
function openProject(id, dest='workbench'){ S.project = id; S._flashRow = S.lastSession[id]; S.session = S.lastSession[id] || null; S._focus = dest==='workbench' ? '#composer' : null; go(dest); }

/* ——— Acciones ——— */
const ACT = {
  go:(el,e)=>{ if (el.dataset.cat) S.set.cat = el.dataset.cat; go(el.dataset.dest); },
  continue:()=>{ S.project='filigranas'; S._flashRow='s24'; S._focus='#composer'; selectSession('s24'); },
  openproj:el=>openProject(el.dataset.id),
  projrowmenu:el=>projectMenu(el.dataset.id, el),
  session:el=>selectSession(el.dataset.id),
  task:el=>openTask(el.dataset.id),
  seltaskw:el=>{ S.act.view='trabajo'; S.act.sel=el.dataset.id; render(); },
  stage:el=>{ S.act.view='cambios'; S.act.cview='archivos'; S.act.stage = el.dataset.id; startCI(); if (S.dest!=='actividad') go('actividad'); else render(); },
  attngo:el=>{ const a = el.dataset.a, id = el.dataset.id; S.attnOpen=false; if (a==='session') selectSession(id); else if (a==='task') openTask(id); else ACT.stage(el); },
  newsession:()=>newSession(),
  rowmenu:el=>sessionMenu(el.dataset.id, el),
  projmenu:el=>{
    const groups = new Map();
    PROJECTS.concat(S.extraProjects).forEach(p=>{ const group = p.group || 'Sin grupo'; if (!groups.has(group)) groups.set(group, []); groups.get(group).push(p); });
    const items = [{hd:'Proyectos'}];
    groups.forEach((projects, name)=>{ if (groups.size>1 || name!=='Sin grupo') items.push({hd:esc(name)}); projects.forEach(p=>items.push({l:p.name, d:p.path, check:p.id===S.project, fn:()=>openProject(p.id, S.dest==='brain'?'brain':'workbench')})); });
    if (!groups.size) items.push({hd:'No hay proyectos'});
    const footerStart = items.length;
    if (ACT.organizeprojects) items.push({l:'Organizar grupos…', i:'folder', fn:()=>ACT.organizeprojects()});
    items.push({l:'Abrir carpeta…', i:'folder', fn:()=>ACT.openfolder()}, {l:'Inicio', i:'home', k:'⌘1', fn:()=>go('inicio')});
    openMenu(el, items, {label:'Proyectos', w:300, cls:'project-menu', footerStart});
  },
  toolsmenu:el=>openMenu(el, [...Object.entries(TOOLS).map(([k,T])=>({l:T.n, i:T.i, d:T.d, check:S.lens.open&&S.lens.tool===k, fn:()=>openTool(k)})), {sep:true}, ...(S.lens.open?[{l:'Ocultar herramientas', k:'⌘J', fn:()=>toggleLens()}]:[]), {l:S.focusMode?'Salir de Concentración':'Concentración', k:'⌘⇧J', fn:()=>toggleFocus()}], {label:'Herramientas', w:290}),
  opentool:el=>openTool(el.dataset.t),
  closelens:()=>toggleLens(),
  lensobject:()=>{ S.lens.objectMode = !S.lens.objectMode; render(); },
  returnthread:()=>{ S.lens.objectMode = false; if (narrow()) S.lens.open = false; S._focus = '#composer'; render(); },
  lenstab:el=>{ if (S.lens.tool!=='studio' || el.dataset.id) { S.lens.active[S.lens.tool] = el.dataset.id; render(); } },
  closetab:(el,e)=>{ e.stopPropagation(); const tool = S.lens.tool, id = el.dataset.id; const tabs = S.lens.tabs[tool]; const t = tabs.find(x=>x.id===id);
    if (t && t.dirty){ openSheet(`${t.label} tiene cambios sin guardar`, `<p>Cerrar la pestaña no cancela al agente. Elige qué hacer con tus cambios.</p>`, [{l:'Descartar', ghost:true, fn:()=>{ S.lens.tabs[tool]=tabs.filter(x=>x.id!==id); fixActive(tool); closeSheet(); }},{l:'Cancelar', fn:closeSheet},{l:'Guardar', primary:true, fn:()=>{ closeSheet(); saveFile(id); }}]); return; }
    S.lens.tabs[tool] = tabs.filter(x=>x.id!==id); fixActive(tool); render(); },
  openref:(el)=>{ openFile(el.dataset.file, el); },
  openfile:el=>openFile(el.dataset.file),
  artifact:el=>{ const k = el.dataset.kind;
    if (k==='diff'){ openTool('revision','diff-r2'); const key = el.dataset.src; requestAnimationFrame(()=>{ const t=$('[data-tab="diff-r2"]'), a=$(`[data-src="${key}"]`); if(t && a){ t.classList.add('flash'); drawGuide(a, t);} }); }
    else if (k==='plan') openTask('T-12');
    else if (k==='telar') openArt('a-telar', el);
    else { const tabs = S.lens.tabs.revision; if (!tabs.find(t=>t.id==='report')) tabs.push({id:'report', label:'Informe · medición'}); openTool('revision','report'); } },
  toggletools:el=>{ const k = el.dataset.k; const cur = el.closest('.tools').classList.contains('open'); S.open[k] = !cur; el.closest('.tools').classList.toggle('open', !cur); el.setAttribute('aria-expanded', !cur); },
  togglecmd:(el,e)=>{ if (e.target.closest('[data-act="copy"]')) return; const k = el.dataset.k; const blk = el.closest('.cmdblock'); const col = !blk.classList.contains('collapsed'); S.open[k] = col ? false : true; blk.classList.toggle('collapsed', col); },
  copy:(el,e)=>{ e.stopPropagation(); let t = el.dataset.text; if (el.dataset.copy==='code') t = el.closest('.code').querySelector('pre').innerText; copyText(t); },
  send:()=>send(),
  stop:()=>stopStream(S.session),
  unqueue:()=>{ const q = S.queue[S.session]||[]; const last = q.pop(); if (last){ S.threads[S.session] = S.threads[S.session].filter(b=>b!==last.turn); S.drafts[S.session] = last.text; toast('Mensaje retirado de la cola · vuelve al borrador'); } },
  usesugg:()=>acceptSugg(),
  dropsugg:()=>{ S.sugg[S.session] = null; S._focus='#composer'; render(); },
  rmchip:el=>{ const c = S.chipsBy[S.session]; c.splice(+el.dataset.i,1); S._focus='#composer'; render(); },
  plusmenu:el=>{ const s = sess(); const has = !!(S.drafts[s.id]||'').trim();
    openMenu(el, [{l:'Adjuntar archivo…', i:'file', d:'Se adjunta como referencia, no se envía', fn:()=>addChip({label:'captura-compositor.png', icon:'studio'})},{l:'Referenciar con @', i:'at', k:'@', fn:()=>insertAtCaret('@')},{l:'Comandos', i:'slash', k:'/', fn:()=>insertAtCaret('/')},{sep:true},{l:'Mejorar prompt', i:'needle', disabled:!has, why:has?'Propuesta editable; el original se conserva':'Escribe un borrador primero', fn:()=>improvePrompt()}], {label:'Añadir'}); },
  agentmenu:el=>{ const s = sess(); openMenu(el, [{l:'Sesión directa', d:'Habla con un agente técnico con su propio permiso', check:s.kind!=='pm', disabled:s.kind==='pm' && !s.fresh, why:s.kind==='pm'?'Abre o crea una sesión directa desde el explorador':'', fn:()=>{}},{l:'Project Manager', d:'Coordina y delega; no ejecuta herramientas técnicas', check:s.kind==='pm', fn:()=>{ if (s.kind!=='pm'){ const pm = sessionsOf(s.project).find(x=>x.kind==='pm'); if (s.fresh && !pm){ s.kind='pm'; render(); } else if (pm) selectSession(pm.id); } }}], {label:'Interlocutor', w:300}); },
  modelmenu:el=>{ const s = sess(); const items = [{l:'Automático · lo decide Jev', d:'Enrutamiento de modelo. No cambia el permiso.', check:false, disabled:S.set.jevRevoked, why:S.set.jevRevoked?'Jev revocado':'', fn:()=>toast('Jev elegiría el modelo en el próximo envío · '+S.set.jev.toLowerCase())}];
    ['claude','codex','antigravity'].forEach(k=>{ const p = PROVIDERS[k]; const down = k==='claude'&&S.sim.claudeDown; items.push({sep:true},{hd:`${p.name}${down?' · no conectado':''}`});
      p.models.forEach(m=>items.push({l:m.n, html:plogo(k), check:s.provider===k&&s.model===m.id, disabled:down, why:down?'Configura Claude en Ajustes':'', fn:()=>setModel(s,k,m.id)}));
      if (s.provider===k){ if (p.efforts) items.push({hd:'Esfuerzo'}, ...p.efforts.map(e=>({l:e, check:(s.effort||'Medio')===e, fn:()=>{ s.effort=e; toast(`Esfuerzo ${e.toLowerCase()} · confirmado`); }}))); else items.push({l:'Esfuerzo no disponible', disabled:true, why:'Antigravity no publica un catálogo de esfuerzo'}); } });
    openMenu(el, items, {label:'Modelo', w:280}); },
  permmenu:el=>{ const s = sess(); const p = prov(s); const parent = s.parent ? S.sessions[s.parent] : null; const cap = parent ? parent.mode : (s.kind==='pm' ? S.set.pmMode : 'Control total');
    const all = ['Solo lectura','Con autorización','Editar automáticamente','Control total'];
    const items = [{hd:'Permiso efectivo de esta sesión'}, ...all.map(m=>{ const unsup = !p.modes.includes(m); const over = MODE_RANK[m] > MODE_RANK[cap]; const pmFull = s.kind==='pm' && m==='Control total';
      return {l:m, check:s.mode===m, disabled:unsup||over||pmFull, why: unsup?`${p.name} no admite este modo`: pmFull?'El PM no adquiere herramientas técnicas': over?`Limitado por «${parent?parent.title:'Project Manager'}»`: ({'Solo lectura':'Lee y propone; no escribe','Con autorización':'Pide permiso antes de escribir o ejecutar','Editar automáticamente':'Edita en su worktree sin preguntar; ejecutar sigue pidiendo permiso','Control total':'Edita y ejecuta sin preguntar dentro del proyecto'})[m], fn:()=>changeMode(s,m)}; }),
      {sep:true},{l:'El automático de permisos no es el automático de modelo.', disabled:true}];
    if (s.requested && s.requested!==s.mode) items.splice(1,0,{l:`Solicitado: ${s.requested}`, disabled:true, why:'Efectivo menor: limitado por el PM'});
    openMenu(el, items, {label:'Permiso', w:300}); },
  bobina:el=>{ const s = sess(); openPop(el, 'Contexto', ()=> !s.ctx ? `<h4>Contexto · ${esc(s.title)}</h4><p style="margin:0;color:var(--t2)">No disponible. ${prov(s).name} no informa del uso de contexto para este modelo.</p>` :
    `<h4>Contexto · ${esc(s.title)}</h4><dl class="kv">${s.ctx.parts.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${fmtK(v)}</dd>`).join('')}<dt style="color:var(--t1);font-weight:600">Total</dt><dd style="font-weight:600">${fmtK(s.ctx.used)} de ${fmtK(s.ctx.total)}</dd></dl><p style="margin:10px 0 0;color:var(--t3);font-size:12px">Actualizado ${esc(s.ctx.at)} · fuente: ${prov(s).name}. La cuota del proveedor es otra métrica.</p>`); },
  quota:el=>{ const k = el.dataset.p, p = PROVIDERS[k]; const unknown = p.quota==null || S.sim.quotaUnknown; const down = k==='claude'&&S.sim.claudeDown;
    openPop(el, 'Cuota', ()=>`<h4>${plogo(k)} ${p.name}</h4>${down?`<p style="margin:0">Claude no está conectado.</p>`:unknown?`<p style="margin:0">Uso no disponible · última consulta 20:50.</p><p style="color:var(--t3);margin:6px 0 0;font-size:12px">No se muestra 0 % cuando el dato no existe.</p>`:`<dl class="kv"><dt>Consumo</dt><dd>${p.quota} %</dd><dt>Período</dt><dd>${p.period}</dd><dt>Fuente</dt><dd>API de ${p.name}</dd><dt>Actualizado</dt><dd>21:18</dd></dl>`}<div style="margin-top:10px"><button class="btn sm" data-act="go" data-dest="ajustes" data-cat="proveedores">${down?'Configurar':'Ver en Ajustes'}</button></div>`); },
  impuse:()=>{ const s = sess(); const imp = S.improve[s.id]; S.improveOrig = S.drafts[s.id]; S.drafts[s.id] = imp.text; S.improve[s.id] = null; S._focus='#composer'; toast('Propuesta aplicada al borrador', ()=>{ S.drafts[s.id] = S.improveOrig; render(); }); },
  impkeep:()=>{ S.improve[S.session] = null; S._focus='#composer'; render(); },
  impdiscard:()=>{ S.improve[S.session] = null; S._focus='#composer'; render(); },
  permallow:()=>{ const p = S.perms.p1; p.state = 'requesting'; render();
    setTimeout(()=>{ if (MODE_RANK[S.set.pmMode] < 1){ p.state='stale'; render(); return; }
      p.state='allowed'; p.at = nowT(); if (p.scopeSel==='session') S.set.rules.push({id:'r'+Date.now(), t:'Permitir a Codex modificar tests en «Pruebas de regresión F42»', d:'Creada hoy · solo esta sesión'});
      task('T-14').state = 'Ejecutando'; respond('s24a', '__perm_ok'); }, 750); },
  permdeny:()=>{ const p = S.perms.p1; p.state='denied'; p.at = nowT(); S.sessions.s24a.state='idle'; task('T-14').state='Fallida'; render(); },
  permrefresh:()=>{ if (MODE_RANK[S.set.pmMode] >= 1){ S.perms.p1.state='pending'; toast('Solicitud actualizada con el permiso vigente'); } else toast(`El PM sigue en ${S.set.pmMode}. La solicitud no puede aceptarse.`); },
  startT13:()=>{ const t = task('T-13'); t.state='Ejecutando'; t.run='#53'; S.sessions.s24b.state='run'; S.threads.s24b = S.threads.s24b.filter(b=>b.t!=='blocked'); S.threads.s24b.push({t:'event', time:nowT(), text:'Ejecución #53 iniciada por ti'}); respond('s24b','__audit'); },
  retryhistory:()=>{ const s = sess(); s.historyError='loading'; render(); setTimeout(()=>{ s.historyError=false; render(); }, 900); },
  jumpnew:()=>{ const th = $('#thread'); if (th) th.scrollTo({top:th.scrollHeight, behavior:reduceMotion()?'auto':'smooth'}); S.unseen[S.session]=0; render(); },
  viewwork:()=>openTask('T-12'),
  viewchanges:()=>{ S.act.view='cambios'; S.act.stage='tests'; S.act.cview='archivos'; startCI(); go('actividad'); },
  follow:()=>{ S.follow = S.follow==='on' ? 'off' : 'on'; render(); },
  obsfile:el=>{ S.obsSel = el.dataset.p; if (S.follow==='on') S.follow='suspended'; render(); },
  obsdiff:()=>openTool('revision','diff-r2'),
  savefile:()=>saveFile(S.lens.active.archivos),
  seltochat:()=>{ const sel = String(getSelection()||'').trim(); const f = FILES[S.lens.active.archivos]; addChip({label: sel ? `${f.path.split('/').pop()} · selección` : f.path.split('/').pop(), full: f.path, icon:'file'}); },
  selhunk:el=>{ S.act.hunk = S.act.hunk===el.dataset.h ? null : el.dataset.h; render(); },
  hunkref:()=>{ addChip({label:S.act.hunk, icon:'diff'}); },
  termcollapse:(el,e)=>{ if (e.target.closest('[data-act="copy"]')) return; const b = S.term.blocks.find(x=>x.id==+el.dataset.id); b.collapsed = !b.collapsed; render(); },
  termstop:()=>{ const b = S.term.running; if (b){ clearInterval(b.timer); b.exit = 130; b.dur = 'detenido'; b.out += '\n^C'; S.term.running = null; render(); } },
  studiomode:el=>{ S.studio.region = el.dataset.m==='region'; render(); },
  selanno:(el,e)=>{ e.stopPropagation(); S.studio.sel = +el.dataset.n; render(); },
  delanno:el=>{ S.studio.annos = S.studio.annos.filter(a=>a.n!=+el.dataset.n); S.studio.sel = S.studio.annos[0]?.n||null; render(); },
  annotochat:()=>{ const n = S.studio.annos.length; addChip({label:`Studio · ${n} ${n===1?'anotación':'anotaciones'} · v2`, icon:'studio'}); const s=sess(); if (!(S.drafts[s.id]||'').trim()) S.drafts[s.id] = 'Aplica estas anotaciones sobre la v2 aprobada. No modifiques la v3 hasta que la compare.'; S.lens.objectMode=false; S._focus='#composer'; render(); },
  brback:()=>{ S.browser.idx--; render(); }, brfwd:()=>{ S.browser.idx++; render(); },
  brreload:()=>{ S.browser.loading = true; render(); setTimeout(()=>{ S.browser.loading=false; render(); }, 600); },
  brref:()=>addChip({label:'http://'+S.browser.hist[S.browser.idx], icon:'globe'}),
  envsel:el=>{ S.env.sel = el.dataset.id; S.env.confirm=null; render(); },
  envask:el=>{ S.env.confirm = el.dataset.id; render(); }, envcancel:()=>{ S.env.confirm=null; render(); },
  envtoggle:el=>{ const id = el.dataset.id; S.env.svc[id] = S.env.svc[id]==='En ejecución' ? 'Detenido' : 'En ejecución'; S.env.confirm=null; toast(`${id} ${S.env.svc[id]==='En ejecución'?'iniciado':'detenido'} · confirmado`); },
  envcopy:el=>{ const tr = trayOf(S.project); const T = S.terms.shell; if (T && T.status!=='closed'){ T.input = el.dataset.id==='vite' ? 'pnpm tauri dev' : `docker compose up ${el.dataset.id}`; tr.hidden = false; const g = tabOf(tr,'shell'); if (g) tr.active = g.id; tr.focus = 'shell'; S._focus = '#tin-shell'; render(); } else toast('No hay una terminal «shell» abierta en este proyecto'); },
  actview:el=>{ S.act.view = el.dataset.v; if (S.act.view==='cambios') startCI(); if (S.dest!=='actividad') go('actividad'); else render(); },
  actrep:el=>{ S.act.rep = el.dataset.r; render(); },
  actcview:el=>{ S.act.cview = el.dataset.r; render(); },
  actfilter:el=>{ S.act.filter = el.dataset.id; S.act.view='trabajo'; S.act.rep='lista'; const ts = filterTasks(el.dataset.id); if (ts.length && !ts.find(t=>t.id===S.act.sel)) S.act.sel = ts[0].id; render(); },
  seltask:el=>{ if (S.act.sel===el.dataset.id && !S.act.loading) return; S.act.sel = el.dataset.id; S.act.loading = true; render(); setTimeout(()=>{ S.act.loading=false; render(); }, 240); },
  accept:el=>{ const t = task(el.dataset.id); t.accepting = true; render(); setTimeout(()=>{ t.accepting=false; t.state='Aceptada'; t.acceptedAt = nowT(); task('T-13').state='Preparada'; S._flashTask='T-13'; render(); toast('T-12 aceptada · revisión r2 · T-13 lista para iniciar'); }, 800); },
  accept14:()=>{ task('T-14').state='Aceptada'; toast('T-14 aceptada · revisión r3'); },
  askfix:()=>{ S.drafts.s24 = 'Antes de aceptar T-12: '; S.project='filigranas'; S._focus='#composer'; selectSession('s24'); },
  pause16:()=>{ task('T-16').state='Pausada'; toast('T-16 pausada · la cola no avanzará sola'); },
  resume16:()=>{ task('T-16').state='Ejecutando'; toast('T-16 retomada · ejecución #52 continúa'); },
  gzoom:el=>{ const z = +el.dataset.z; if (!z){ S.act.zoom=1; S.act.panX=0; S.act.panY=0; } else S.act.zoom = Math.max(.5, Math.min(2.2, (S.act.zoom||1)*z)); render(); },
  cfile:el=>{ S.act.stage='file'; S.act.file = el.dataset.p; S.act.cview='archivos'; render(); },
  toworkbench:()=>{ openTool('revision','diff-r2'); },
  selcommit:el=>{ S.act.commit = el.dataset.sha; render(); },
  simpush:()=>{ S.act.prStale = true; S.act.ciDone = false; toast('Push externo simulado · c7e2f19'); },
  prreload:()=>{ S.act.prStale = false; S.act.prHead = 'c7e2f19'; S.act.evidStale = true; ciTimer=null; startCI(); toast('PR #131 actualizada · head c7e2f19'); },
  evidrun:()=>{ S.act.evidRunning = true; render(); setTimeout(()=>{ S.act.evidRunning=false; S.act.evidStale=false; S.act.evidAt=nowT(); toast('Tests 14/14 sobre c7e2f19 · evidencia vigente'); }, 1600); },
  mergeask:()=>{ const A = S.act; openSheet('Integrar PR #131 en main', `<dl class="kv" style="grid-template-columns:130px 1fr;margin-bottom:10px"><dt>Repositorio</dt><dd style="text-align:left">taller/filigranas-ide</dd><dt>PR</dt><dd style="text-align:left">#131 · fix/permisos-hijas → main</dd><dt>Head esperado</dt><dd style="text-align:left" class="mono">${A.prHead}</dd><dt>Método</dt><dd style="text-align:left">squash</dd></dl><p>Si el head cambia antes de confirmar, la operación se detiene. Integrar no borra la rama.</p>`,
    [{l:'Cancelar', fn:closeSheet},{l:'Integrar en main', primary:true, fn:()=>{ S.sheet=null; S.act.merging=true; render(); setTimeout(()=>{ S.act.merging=false; S.act.merged=true; S.act.mergeSha='5e0b9d2'; S.act.pulse=!reduceMotion(); S.act.stage='integracion'; render(); toast('PR #131 integrada · 5e0b9d2 en main'); setTimeout(()=>{ S.act.pulse=false; }, 600); }, 1100); }}]); },
  delbranch:()=>{ const dirty = task('T-14').state!=='Aceptada';
    openSheet('Borrar rama remota fix/permisos-hijas', `<div style="display:grid;gap:6px;font-size:13px;margin-bottom:10px"><span>${icon('check')} La ref remota sigue en ${S.act.prHead}.</span><span>${dirty?icon('warn'):icon('check')} ${dirty?'wt-25 tiene 2 archivos sin integrar (T-14 sin aceptar).':'Sin worktrees con cambios pendientes.'}</span></div>${dirty?'<p>Detenido. Acepta o descarta T-14 antes de limpiar.</p>':'<p>Se borra solo la rama remota. Los worktrees locales se conservan.</p>'}`,
      [{l:'Cancelar', fn:closeSheet},{l:'Borrar rama remota', primary:true, disabled:dirty, fn:()=>{ S.act.branchDeleted=true; closeSheet(); toast('Rama remota borrada'); }}]); },
  bscope:el=>{ S.brain.scope = el.dataset.s; S.brain.sel = (el.dataset.s==='filigranas'?S.brainItems:BRAIN_OTHER)[0].id; S.brain.selEdge=null; render(); },
  btype:el=>{ S.brain.type = el.dataset.t; render(); }, bstate:el=>{ S.brain.state = el.dataset.t; render(); },
  bview:el=>{ S.brain.view = el.dataset.v; S.brain.selEdge=null; render(); },
  bsel:el=>{ const id = el.dataset.id; const it = S.brainItems.find(b=>b.id===id); if (it && S.brain.view==='lista' && !brainList().find(b=>b.id===id)){ S.brain.state='Todas'; S.brain.type='Todos'; } S.brain.sel = id; S.brain.selEdge = null; S.brain.editing=false; render(); },
  bedge:el=>{ S.brain.selEdge = el.dataset.k; render(); },
  bclear:()=>{ S.brain.q=''; render(); },
  bnew:()=>{ const id = 'bn'+Date.now(); S.brainItems.unshift({id, type:'Nota', title:'Nota sin título', state:'Vigente', ver:'v1', from:'Creada por ti', date:'ahora', body:[''], rel:[]}); S.brain.sel=id; S.brain.editing=id; S.brain.type='Todos'; S.brain.state='Vigentes'; S._focus='#bedit'; render(); },
  bedit:el=>{ S.brain.editing = el.dataset.id; S._focus='#bedit'; render(); },
  bcancel:()=>{ S.brain.editing=false; render(); },
  bsave:el=>{ const b = S.brainItems.find(x=>x.id===el.dataset.id); const v = $('#bedit').value.trim(); const paras = v.split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean); const old = b.ver;
    if (b.title==='Nota sin título' && paras[0]) b.title = paras[0].split(/[.\n]/)[0].slice(0,60);
    b.body = paras.length?paras:['']; if (b.date!=='ahora' || old!=='v1') b.ver = nextVer(old); b.date='ahora'; S.brain.editing=false; toast(b.ver!==old?`Guardado como ${b.ver} · ${old} queda en la historia`:'Nota guardada'); },
  barchive:el=>{ const b = S.brainItems.find(x=>x.id===el.dataset.id); const prev = b.state; b.state = prev==='Archivada'?'Vigente':'Archivada'; toast(b.state==='Archivada'?'Archivada · deja de alimentar el contexto':'Desarchivada', ()=>{ b.state = prev; render(); }); },
  bref:el=>{ const b = S.brainItems.find(x=>x.id===el.dataset.id) || BRAIN_OTHER.find(x=>x.id===el.dataset.id); const sid = S.lastSession.filigranas||'s24'; (S.chipsBy[sid]=S.chipsBy[sid]||[]).push({label:'Brain · '+b.title, icon:'brain', isNew:true}); toast(`Referencia añadida al borrador de «${S.sessions[sid].title}»`); },
  bfrom:el=>{ const b = S.brainItems.find(x=>x.id===el.dataset.id); if (/T-12|Validación/.test(b.from)) selectSession('s24'); else if (/Project Manager/.test(b.from)) selectSession('pm'); else if (/Atajos/.test(b.from)) selectSession('s17'); else toast('El origen no está en este equipo'); },
  setcat:el=>{ S.set.cat = el.dataset.c; S.set.ext=null; render(); },
  setjump:el=>{ S.set.cat = el.dataset.c; S.set.q=''; S.set.hl = el.dataset.l; S.set.ext=null; render(); },
  setval:(el,e)=>{ const k = el.dataset.k, v = el.dataset.v;
    if (k==='themePref') return setThemePref(v, e);
    if (k==='density') S.density = v; else if (k==='ts') S.ts = +v; else if (k==='jev') S.set.jev = v; render(); },
  settoggle:el=>{ const k = el.dataset.k;
    if (k.startsWith('sim.')){ const n = k.slice(4); S.sim[n] = !S.sim[n]; }
    else if (k==='moth') S.set.moth = !S.set.moth;
    else { S[k] = !S[k]; if (k==='calma') store.set('calma', S.calma); if (k==='transp') {} }
    render(); },
  ptest:el=>{ const k = el.dataset.p; if (k==='claude' && S.sim.claudeDown){ S.sim.claudeDown=false; S.set.test[k]='Conectado de nuevo · credencial verificada (simulado)'; render(); return; } S.set.test[k]='run'; render(); setTimeout(()=>{ S.set.test[k] = S.sim.offline ? 'Sin conexión · no se pudo comprobar' : `Respuesta en ${k==='claude'?412:k==='codex'?388:530} ms · prueba simulada en el espécimen`; render(); }, 900); },
  pdelete:el=>{ const p = PROVIDERS[el.dataset.p]; openSheet(`Eliminar la credencial de ${p.name}`, `<p>Se borra del llavero de este equipo. Las sesiones de ${p.name} conservan su historial, pero no podrán enviar hasta configurarla de nuevo. No hay fallback silencioso.</p>`, [{l:'Cancelar', fn:closeSheet},{l:'Eliminar credencial', primary:true, fn:()=>{ closeSheet(); toast('Eliminar no está disponible en el espécimen · nada ha cambiado'); }}]); },
  jevrevoke:()=>openSheet('Revocar Jev', '<p>Las consultas en curso se cancelan y las nuevas se resuelven de forma manual. Las decisiones anteriores conservan su origen en Actividad.</p>', [{l:'Cancelar', fn:closeSheet},{l:'Revocar acceso', primary:true, fn:()=>{ S.set.jevRevoked=true; S.set.jevRevokedAt=nowT(); closeSheet(); }}]),
  jevrestore:()=>{ S.set.jevRevoked=false; render(); },
  rolemode:el=>{ const r = ROLES.find(x=>x.n===el.dataset.r); const cur = r.n==='Project Manager'?S.set.pmMode:r.mode; const isPM = r.n==='Project Manager';
    openMenu(el, ['Solo lectura','Con autorización','Editar automáticamente','Control total'].map(m=>({l:m, check:cur===m, disabled:isPM&&m==='Control total', why:isPM&&m==='Control total'?'El PM no adquiere herramientas técnicas':'', fn:()=>{
      const apply = ()=>{ if (isPM){ S.set.pmMode = m; S.sessions.pm.mode = m; if (MODE_RANK[m] < 1 && S.perms.p1.state==='pending'){ S.perms.p1.state='stale'; } if (MODE_RANK[S.sessions.s24.mode] > MODE_RANK[m]) {} } else r.mode = m; };
      if (MODE_RANK[m] > MODE_RANK[cur]) openSheet(`Ampliar permiso de ${r.n} a ${m}`, `<p>Afecta a filigranas-ide y a las sesiones que este rol cree a partir de ahora. Las hijas nunca superan el permiso efectivo de su padre.</p>`, [{l:'Cancelar', fn:closeSheet},{l:'Ampliar permiso', primary:true, fn:()=>{ apply(); closeSheet(); toast(`${r.n}: ${m} · confirmado`); }}]);
      else { apply(); toast(`${r.n}: ${m}${isPM && MODE_RANK[m]<1?' · solicitudes pendientes de sus hijas invalidadas':''}`); } }})), {label:'Permiso del rol'}); },
  revokerule:el=>{ const r = S.set.rules.find(x=>x.id===el.dataset.id); S.set.rules = S.set.rules.filter(x=>x!==r); toast('Regla revocada · se aplica a las próximas solicitudes', ()=>{ S.set.rules.push(r); render(); }); },
  extopen:el=>{ S.set.ext = el.dataset.id; render(); }, extback:()=>{ S.set.ext=null; render(); },
  reset:()=>openSheet('Restablecer el espécimen', '<p>Vuelven los datos ficticios iniciales. Se mantienen tus preferencias de tema y Calma.</p>', [{l:'Cancelar', fn:closeSheet},{l:'Restablecer', primary:true, fn:()=>{ location.reload(); }}]),
  trama:()=>{ S.set.tramas = S.set.tramas % 3 + 1; render(); },
  tramaoff:()=>{ S.set.tramas = 0; render(); },
  moth:el=>{ if (!reduceMotion()) el.animate([{transform:'translate(0,0) rotate(0)'},{transform:'translate(-6px,-10px) rotate(-12deg)'},{transform:'translate(5px,-4px) rotate(10deg)'},{transform:'translate(0,0) rotate(0)'}], {duration:420, easing:'cubic-bezier(.2,.8,.2,1)'}); },
  'g-stitch':()=>{ S._gStitch = true; render(); setTimeout(()=>{ S._gStitch=false; render(); }, 1200); },
  'g-bobina':el=>{ const v = 30000 + Math.round(Math.random()*150000); S._gBob = v; const circ = el.closest('.gesture').querySelectorAll('circle')[1]; const C = 2*Math.PI*6.5; if (circ) circ.style.strokeDasharray = `${(C*v/200000).toFixed(2)} ${C}`; const pct = el.closest('.gesture').querySelector('.pct'); if (pct) pct.textContent = Math.round(v/2000)+' %'; },
  'g-pulse':()=>{ S._gPulse = true; render(); setTimeout(()=>{ S._gPulse=false; }, 600); },
  'g-guide':()=>{ const a=$('#g-ref'), b=$('#g-tab'); a.classList.remove('flash'); b.classList.remove('flash'); void a.offsetWidth; a.classList.add('flash'); b.classList.add('flash'); drawGuide(a, b); },
  wclose:()=>{ const dirty = (S.lens.tabs.archivos||[]).find(t=>t.dirty);
    if (dirty) return openSheet(`${dirty.label} tiene cambios sin guardar`, '<p>Cerrar la ventana no detiene a los agentes. Elige qué hacer con tus cambios antes de cerrar.</p>', [{l:'Descartar', ghost:true, fn:()=>{ dirty.dirty=false; delete dirty.text; S.sheet=null; S.closed=true; render(); }},{l:'Conservar borrador', fn:()=>{ S._keptDraft=true; S.sheet=null; S.closed=true; render(); }},{l:'Guardar y cerrar', primary:true, fn:()=>{ dirty.dirty=false; S.sheet=null; S.closed=true; render(); toast('Guardado'); }}]);
    S.closed = true; render(); },
  wmin:()=>{ S.closed = true; render(); },
  wzoom:()=>{ S.zoomed = !S.zoomed; render(); },
  reopen:()=>{ S.closed = false; render(); if (S._keptDraft){ S._keptDraft=false; toast('Borrador recuperado de esta sesión · revísalo antes de guardar'); } },
  attn:el=>{ const open = !S.attnOpen; closeLayers(false); S.attnOpen = open; render(); $('#attnpop .attn-item')?.focus(); },
  palette:()=>openPalette(),
  palclose:(el,e)=>{ if (e.target.closest('[data-stop]')) return; closeLayers(); render(); },
  palscope:el=>{ S.palette.scope = el.dataset.s; S.palette.idx = 0; render(); $('#palq')?.focus(); },
  palrun:el=>runPalette(+el.dataset.idx),
  menuitem:el=>{ const it = S.menu.items[+el.dataset.idx]; if (!it || it.disabled) return; S.menu = null; const r = it.fn && it.fn(); if (S.menu===null && !S.sheet && !S.palette) render(); },
  sheetact:el=>{ const a = S.sheet.actions[+el.dataset.idx]; if (!a.disabled) a.fn(); },
  toast:el=>toast(el.dataset.t),
  undo:el=>{ const t = S.toasts.find(x=>x.id==+el.dataset.id); if (t && t.undo){ S.toasts = S.toasts.filter(x=>x!==t); t.undo(); render(); } },
  toggleexp:()=>{ S.explorerOpenNarrow = !S.explorerOpenNarrow; render(); },
  openfolder:()=>{ if (S.extraProjects.length){ openProject(S.extraProjects[0].id); return; } const p = {id:'atlas', name:'atlas-tiles', path:'~/código/atlas-tiles', group:'Trabajo', branch:'main', last:'ahora', state:'Sin sesiones', pm:'Con autorización'}; S.extraProjects.push(p); S.lastSession.atlas = null; S._flashRow='atlas'; toast('Carpeta abierta · atlas-tiles (simulado)'); openProject('atlas'); },
  clone:()=>toast('Clonar usa el flujo autorizado de GitHub · no disponible en el espécimen'),
  standalone:()=>toast('Conversación independiente · disponible cuando exista el soporte real'),
  tbdbl:()=>{},
};
function fixActive(tool){ const tabs = S.lens.tabs[tool]; if (!tabs.find(t=>t.id===S.lens.active[tool])) S.lens.active[tool] = tabs.length ? tabs[tabs.length-1].id : null; }
function setModel(s, k, m){ const before = s.provider; s.provider = k; s.model = m; if (!PROVIDERS[k].efforts) s.effort = null; else if (!s.effort) s.effort='Medio';
  if (!PROVIDERS[k].modes.includes(s.mode)){ const max = PROVIDERS[k].modes[PROVIDERS[k].modes.length-1]; s.mode = max; toast(`${PROVIDERS[k].name} no admite Control total · permiso efectivo: ${max}`); }
  else if (before!==k) toast(`${PROVIDERS[k].name} · ${PROVIDERS[k].models.find(x=>x.id===m).n} · confirmado`); }
function changeMode(s, m){
  if (MODE_RANK[m] <= MODE_RANK[s.mode]){ s.mode = m; toast(`Permiso de «${s.title}»: ${m}`); return; }
  openSheet(`Ampliar permiso de «${s.title}» a ${m}`, `<p>${esc(prov(s).name)} podrá ${m==='Control total'?'editar y ejecutar sin preguntar':'editar en '+esc(s.wt||'su worktree')+' sin preguntar'} dentro de ${esc(proj(s.project).name)}. Puedes reducirlo en cualquier momento.</p>`, [{l:'Cancelar', fn:closeSheet},{l:'Ampliar permiso', primary:true, fn:()=>{ s.mode = m; closeSheet(); }}]);
}
function addChip(c){ const sid = S.session; (S.chipsBy[sid] = S.chipsBy[sid]||[]).push({...c, isNew:true}); S.lens.objectMode = narrow() ? false : S.lens.objectMode; if (narrow()) S.lens.open=false; S._focus = '#composer'; render(); (S.chipsBy[sid]||[]).forEach(x=>x.isNew=false); }
function insertAtCaret(ch){ const sid = S.session; S.drafts[sid] = (S.drafts[sid]||'') + ((S.drafts[sid]||'').match(/\s$|^$/)?'':' ') + ch; S._focus='#composer'; render(); const ta=$('#composer'); if (ta){ ta.selectionStart = ta.selectionEnd = ta.value.length; onComposerInput(ta); } }
function acceptSugg(){ const sid = S.session; S.drafts[sid] = S.sugg[sid]; S.sugg[sid] = null; S._focus='#composer'; render(); const ta=$('#composer'); if (ta) ta.selectionStart = ta.selectionEnd = ta.value.length; }
function improvePrompt(){ const s = sess(); const base = S.drafts[s.id]||''; S.improve[s.id] = {state:'working', base}; render();
  setTimeout(()=>{ const ctx = `Contexto: ${proj(s.project).name}, rama ${s.branch||'main'}.`; const crit = 'Indica qué archivos cambias y qué pruebas ejecutas. No hagas commit.';
    S.improve[s.id] = {state:'ready', base, text:`${ctx}\n${base}\n${crit}`, html:`<ins>${esc(ctx)}</ins>\n${esc(base)}\n<ins>${esc(crit)}</ins>`}; if (S.session===s.id) render(); }, 900); }
function saveFile(id){ const tab = S.lens.tabs.archivos.find(t=>t.id===id); if (!tab || !tab.dirty) return; tab.saving = true; render();
  setTimeout(()=>{ tab.saving = false; if (S.sim.saveFail){ tab.saveErr = true; render(); return; } tab.dirty = false; tab.saveErr = false; tab.stitch = true; render(); setTimeout(()=>{ tab.stitch=false; const st = $(`[data-tab="${CSS.escape(id)}"] .stitch`); if (st){ st.style.transition='opacity .18s'; st.style.opacity='0'; setTimeout(()=>st.remove(), 200); } }, 900); }, 380); }
function runPalette(i){ const it = S.palette._items[i]; if (!it) return; const back = S.palette.back; S.palette = null; it.fn(); if (!S.sheet) render(); }
let ciTimer = null;
function startCI(){ if (S.act.ciDone || ciTimer) return; ciTimer = setTimeout(()=>{ S.act.ciDone = true; ciTimer = null; if (S.dest==='actividad') render(); }, 9000); }
function setThemePref(v, ev){
  S.themePref = v; store.set('themePref', v);
  const apply = ()=>{ applyTheme(); drawDesk(); render(); };
  if (document.startViewTransition && !reduceMotion()){
    const x = ev ? ev.clientX : innerWidth/2, y = ev ? ev.clientY : innerHeight/2;
    const vt = document.startViewTransition(apply);
    vt.ready.then(()=>{ const r = Math.hypot(Math.max(x, innerWidth-x), Math.max(y, innerHeight-y));
      document.documentElement.animate({clipPath:[`circle(0px at ${x}px ${y}px)`,`circle(${r}px at ${x}px ${y}px)`]}, {duration:420, easing:'cubic-bezier(.2,.8,.2,1)', pseudoElement:'::view-transition-new(root)'}); }).catch(()=>{});
  } else apply();
}
/* ——— Contraluz III · estructura, iconos y signos ——— */
/* Iconos propios: curvas de hilo y nodos, trazo 1.6, terminaciones redondas */
Object.assign(ICONS, {
  home:'<path d="M3.5 16.5V8.4L10 3.4l6.5 5v8.1"/><path d="M3.5 13.4c2.6 0 3.7-3.1 6.5-3.1s3.9 3.1 6.5 3.1"/><circle cx="10" cy="10.3" r="1.1" fill="currentColor" stroke="none"/>',
  bench:'<rect x="3" y="3.5" width="14" height="10.5" rx="2.2"/><path d="M6.4 7.3h7.2M6.4 10.2h4.2"/><path d="M6 17h8"/>',
  activity:'<circle cx="4.6" cy="4.8" r="1.7"/><circle cx="15.4" cy="10" r="1.7"/><circle cx="4.6" cy="15.2" r="1.7"/><path d="M6.3 4.8c4.2 0 3.4 5.2 7.4 5.2M6.3 15.2c4.2 0 3.4-5.2 7.4-5.2"/>',
  brain:'<path d="M10 5.2C8.4 4 6 3.6 3.2 4v11.2c2.8-.4 5.2 0 6.8 1.2 1.6-1.2 4-1.6 6.8-1.2V4c-2.8-.4-5.2 0-6.8 1.2z"/><path d="M10 5.2v11.2"/><path d="M5.4 8.2c1-.4 2-.3 2.6.2M5.4 11c1-.4 2-.3 2.6.2"/><circle cx="14" cy="9.4" r="1.4"/>',
  gear:'<path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13"/><circle cx="7.5" cy="5.5" r="1.8" fill="var(--rail-node)"/><circle cx="13" cy="10" r="1.8" fill="var(--rail-node)"/><circle cx="9" cy="14.5" r="1.8" fill="var(--rail-node)"/>',
  hilos:'<path d="M2.5 4.6c1.8 0 2-1.6 3.8-1.6s2 1.6 3.8 1.6 1.6-.9 3.4-.9"/><path d="M2.5 8.6c1.8 0 2-1.6 3.8-1.6s2 1.6 3.8 1.6"/><path d="M2.5 12.6h5.4"/><circle cx="11.6" cy="12.4" r="1.6"/>',
  termtray:'<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="m4.6 6.6 1.9 1.5-1.9 1.5M8.2 10h3"/>',
  splitv:'<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="M8 3v10"/>',
  splith:'<rect x="2" y="3" width="12" height="10" rx="1.8"/><path d="M2 8h12"/>',
  maxim:'<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/>',
  restore:'<path d="M13 3 9.5 6.5M9.5 3.5v3h3M3 13l3.5-3.5M6.5 12.5v-3h-3"/>',
  hide:'<path d="m4 6 4 4 4-4"/>',
  knot:'<path d="M3 9c2-4 8-4 8 0s-5 3-4 0 6-3 6 1"/>',
  telar:'<path d="M2.5 5c3 0 3 6 5.5 6s2.5-6 5.5-6M2.5 11c3 0 3-6 5.5-6s2.5 6 5.5 6"/>',
  spark:'<path d="M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3"/>',
  img:'<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="m3 11 3-3 2.5 2.5L10 9l3 3"/><circle cx="10.5" cy="6" r="1"/>',
});

/* La forma de un estado (C09): el signo cambia, no solo el tono */
const SHAPE_D = {
  idle:'<circle cx="6" cy="6" r="3.6" fill="none" stroke-width="1.4"/>',
  run:'<path d="M6 2.4A3.6 3.6 0 1 1 2.4 6" fill="none" stroke-width="1.6"/><circle cx="6" cy="2.4" r="1" stroke="none" fill="currentColor"/>',
  perm:'<path d="M6 1.6 10.4 6 6 10.4 1.6 6z" fill="none" stroke-width="1.4"/><path d="M6 4v2.2" stroke-width="1.4"/><circle cx="6" cy="8" r=".7" stroke="none" fill="currentColor"/>',
  block:'<path d="M1.6 6h3M7.4 6h3" stroke-width="1.6"/><path d="M5.2 3.2 6.8 8.8" stroke-width="1.2"/>',
  done:'<circle cx="6" cy="6" r="3.2" stroke="none" fill="currentColor"/>',
  ok:'<path d="M2.4 6.4 4.8 8.6 9.6 3.4" fill="none" stroke-width="1.6"/>',
  fail:'<path d="M3 3l6 6M9 3 3 9" stroke-width="1.6"/>',
  pause:'<path d="M4.4 3v6M7.6 3v6" stroke-width="1.7"/>',
};
const SHAPE_L = {run:'En ejecución', perm:'Espera tu decisión', block:'Bloqueada', idle:'Pendiente', done:'Ejecución terminada', ok:'Verificado', pause:'Pausado', fail:'Error'};
function stateShape(st){
  const k = st==='wait' ? 'perm' : st==='err' ? 'fail' : (SHAPE_D[st] ? st : 'idle');
  return `<svg class="shape sh-${k}" viewBox="0 0 12 12" role="img" aria-label="${SHAPE_L[k]}"><title>${SHAPE_L[k]}</title>${SHAPE_D[k]}</svg>`;
}

/* Bobina: vueltas de hilo que se llenan con el dato real; sin dato, guiones */
function bobina(s){
  const unknown = !s.ctx || (S.sim.quotaUnknown && s.provider==='antigravity');
  const f = unknown ? 0 : s.ctx.used/s.ctx.total; const n = 7, on = Math.round(f*n);
  const turns = Array.from({length:n},(_,i)=>`<path d="M${4.2+i*1.9} 3.4l-1.3 9.2" class="${unknown?'t-unk':i<on?'t-on':'t-off'}"/>`).join('');
  return `<span class="bobina" title="Contexto · ${unknown?'No disponible':Math.round(f*100)+' %'}"><svg viewBox="0 0 20 16" aria-hidden="true"><path d="M2 2.2v11.6M18 2.2v11.6" class="flange"/>${turns}</svg><span class="pct">${unknown?'—':Math.round(f*100)+' %'}</span></span>`;
}

/* Ex libris: hilo anudado en el margen de una hoja aprobada */
const EXLIBRIS = `<svg class="exlibris" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="27" fill="none" stroke="currentColor" stroke-width=".8" stroke-dasharray="1.2 2.6"/><path d="M8 40c9 0 12-14 22-14 9 0 7 12-1 12-7 0-6-14 6-16 9-1 13 9 21 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="30" cy="31" r="2.2" fill="currentColor"/></svg>`;

/* Telar de luz: tres hilos de grafito, semitono estático y luz lateral */
function telarSVG(id='tl', w=240, h=200){
  const dots = []; for (let y=6; y<h; y+=7) for (let x=6; x<w; x+=7){ const lx = x/w, ly = y/h; const shade = Math.max(0, (lx*.9 + ly*.6) - .55); const r = Math.min(2.3, shade*3.2); if (r>.25) dots.push(`<circle cx="${x+((y/7)%2?3.5:0)}" cy="${y}" r="${r.toFixed(2)}"/>`); }
  const P = (a,b,c,d)=>`M-10 ${a} C ${w*.3} ${b}, ${w*.55} ${c}, ${w+10} ${d}`;
  return `<svg class="telar" viewBox="0 0 ${w} ${h}" role="img" aria-label="Telar de luz: tres hilos entretejidos, motivo estático"><defs><radialGradient id="${id}-l" cx="18%" cy="12%" r="85%"><stop offset="0" class="tl-light"/><stop offset=".65" class="tl-mid"/><stop offset="1" class="tl-dark"/></radialGradient><clipPath id="${id}-c"><rect x="0" y="0" width="${w}" height="${h}" rx="14"/></clipPath></defs>
    <g clip-path="url(#${id}-c)"><rect width="${w}" height="${h}" fill="url(#${id}-l)"/><g class="tl-dots">${dots.join('')}</g>
    ${[0,1,2,3,4,5,6,7].map(i=>`<path d="M${18+i*29} -4V${h+4}" class="tl-warp"/>`).join('')}
    <path d="${P(h*.30,h*.95,h*.05,h*.62)}" class="tl-shadow"/><path d="${P(h*.30,h*.95,h*.05,h*.62)}" class="tl-thread t1"/>
    <path d="${P(h*.78,h*.08,h*.98,h*.30)}" class="tl-shadow"/><path d="${P(h*.78,h*.08,h*.98,h*.30)}" class="tl-thread t2"/>
    <path d="${P(h*.55,h*.40,h*.70,h*.48)}" class="tl-shadow"/><path d="${P(h*.55,h*.40,h*.70,h*.48)}" class="tl-thread t3"/>
    <circle cx="${w*.43}" cy="${h*.5}" r="3.4" class="tl-knot"/></g>
    <rect x=".5" y=".5" width="${w-1}" height="${h-1}" rx="13.5" class="tl-edge"/></svg>`;
}

/* ——— Ventana: escena continua, mesa con junta ——— */
const JUNTA = 8;
function winWidth(){ return (innerWidth <= 760 || S.zoomed ? innerWidth : innerWidth - 28) / S.ts; }
function narrow(){ return innerWidth/S.ts <= 760; }
function layout(){
  const ts = 1, W = winWidth() - 48 - (narrow()?0:JUNTA);
  const hasExp = ['workbench','actividad','brain','ajustes'].includes(S.dest) && !S.focusMode;
  let expVisible = hasExp && !narrow();
  const wb = S.dest==='workbench' && !S.focusMode;
  const lensOpen = wb && S.lens.open;
  const hilosOpen = wb && !lensOpen && S.hilos.open;
  const slotOpen = lensOpen || hilosOpen;
  const minChat = 440, minSlot = lensOpen ? 320 : 288, div = 6;
  let mode = slotOpen ? 'parallel' : 'thread';
  if (slotOpen){
    const slack = S.autoFold ? 24 : 0;
    const avail = W - (expVisible ? S.explorerW : 0);
    if (avail < minChat + div + minSlot + slack){
      if (expVisible){ expVisible = false; S.autoFold = true; }
      if (W < minChat + div + minSlot) mode = 'object';
    } else S.autoFold = false;
    if (lensOpen && S.lens.objectMode) mode = 'object';
    if (hilosOpen && S.hilos.object) mode = 'object';
  } else if (expVisible && ['actividad','brain'].includes(S.dest)){
    const need = (S.dest==='actividad' ? 640 : 600), slack = S.autoFold ? 24 : 0;
    if (W - S.explorerW < need + slack){ expVisible = false; S.autoFold = true; } else S.autoFold = false;
  }
  let overlay = false;
  const folded = hasExp && !expVisible && !narrow();
  if (folded && S.explorerOpenNarrow){ expVisible = true; overlay = true; }
  if (narrow() && hasExp){ expVisible = S.explorerOpenNarrow; overlay = expVisible; }
  const main = W - (expVisible && !overlay ? S.explorerW : 0);
  let lensW = 0;
  if (mode==='parallel'){
    if (lensOpen){ const def = Math.round((main - div) * 0.43); lensW = Math.max(320, Math.min(S.lens.w || def, main - div - minChat)); }
    else { lensW = Math.max(288, Math.min(S.hilos.w || 312, main - div - minChat)); }
  }
  return {hasExp, expVisible, mode, lensW, main, overlay, folded, slot: lensOpen?'lente':hilosOpen?'hilos':null};
}

function renderWin(){
  const L = layout(); S._L = L;
  const cls = ['win', S.zoomed?'zoomed':'', S.focusMode?'focus':'', document.hasFocus()?'':'blurred', 'd-'+S.dest].join(' ');
  return `<div class="${cls}" id="win" role="application" aria-label="Filigranas" style="${S.ts!==1?`zoom:${S.ts}`:''}">
    <div class="win-light" aria-hidden="true"></div>
    ${renderTitlebar(L)}
    ${renderRail()}
    ${L.hasExp ? `<nav class="explorer ${L.expVisible?'':'folded'} ${L.overlay?'overlay':''}" style="width:${S.explorerW}px" aria-label="Explorador">${renderExplorer()}<div class="resizer" data-drag="explorer" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Ancho del explorador" aria-valuenow="${S.explorerW}" aria-valuemin="200" aria-valuemax="320"></div></nav>` : ''}
    <main class="main ${L.hasExp && L.expVisible && !L.overlay ? "" : "nox"}" style="grid-column:${L.hasExp && L.expVisible && !L.overlay ? 3 : 2}/4" id="main"><div class="mesa m-${S.dest}">${renderMain(L)}</div></main>
    ${renderStatus()}
    <div class="toasts" aria-live="polite">${S.toasts.map(t=>`<div class="toast">${stateShape('ok')}<span>${esc(t.text)}</span>${t.undo?` <button data-act="undo" data-id="${t.id}">Deshacer</button>`:''}</div>`).join('')}</div>
    ${S.sheet ? renderSheet() : ''}
  </div>`;
}

function renderTitlebar(L){
  const p = proj(), s = sess();
  const projectSelector = `<button class="proj-switch" data-act="projmenu" aria-haspopup="menu" aria-label="Cambiar proyecto: ${esc(p?.name ?? 'Sin proyecto')}" title="Cambiar proyecto">${ISO_SMALL}<span>${esc(p?.name ?? 'Sin proyecto')}</span>${icon('chevd')}</button>`;
  let crumb = '';
  if (S.dest==='inicio') crumb = `<span class="wordmark">filigranas</span>`;
  else if (S.dest==='workbench') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">${s?esc(s.title):'Sin sesión'}</span>`;
  else if (S.dest==='actividad') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">Actividad · ${S.act.view==='trabajo'?'Trabajo':'Cambios'}</span>`;
  else if (S.dest==='brain') crumb = `${projectSelector}<span class="sep">/</span><span class="cur">Brain</span>`;
  else crumb = `<b>Ajustes</b><span class="sep">/</span><span class="cur">${esc(SET_CATS.find(c=>c[0]===S.set.cat)[1])}</span>`;
  const n = attention().length;
  let wbBtns = '';
  if (S.dest==='workbench'){
    const hc = hilosCounts(S.project);
    const tr = trayOf(S.project); const running = tr.tabs.flatMap(t=>t.panes).filter(id=>S.terms[id]?.status==='run').length;
    wbBtns = `<button class="ib tb-hilos ${L.slot==='hilos'?'on':''}" data-act="hilostoggle" aria-pressed="${L.slot==='hilos'}" aria-label="Hilos · ${hc.decide} ${hc.decide===1?'decisión pendiente':'decisiones pendientes'}, ${hc.run} en curso" title="Hilos · ⌘⇧H">${icon('hilos')}<span class="hide-narrow">Hilos</span>${hc.decide?`<span class="knot-n" aria-hidden="true">${hc.decide}</span>`:''}</button>
      <button class="ib ${L.slot==='lente'?'on':''}" data-act="toolsmenu" aria-haspopup="menu" title="Herramientas · ⌘J">${icon('lens')}<span class="hide-narrow">Herramientas</span></button>
      <button class="ib ${!trayHidden(tr)?"on":""}" data-act="traytoggle" aria-pressed="${!trayHidden(tr)}" aria-label="Terminales · ${running} en ejecución" title="Terminales · ⌃\`">${icon('termtray')}${running?`<span class="run-n num">${running}</span>`:''}</button>`;
  }
  return `<header class="titlebar" data-act="tbdbl">
    <div class="lights">
      <button class="l-close" data-act="wclose" aria-label="Cerrar ventana"><svg viewBox="0 0 8 8"><path d="m2 2 4 4M6 2 2 6"/></svg></button>
      <button class="l-min" data-act="wmin" aria-label="Minimizar"><svg viewBox="0 0 8 8"><path d="M1.5 4h5"/></svg></button>
      <button class="l-zoom" data-act="wzoom" aria-label="${S.zoomed?'Salir de pantalla completa':'Ampliar ventana'}"><svg viewBox="0 0 8 8"><path d="M2 5.5V2h3.5M6 2.5V6H2.5"/></svg></button>
    </div>
    <div class="crumb">${(narrow()||L.folded) && L.hasExp ? `<button class="ib" data-act="toggleexp" aria-label="Explorador">${icon('sidebar')}</button>`:''}${crumb}</div>
    <button class="search" data-act="palette" aria-label="Buscar o ejecutar · ⌘K"><span class="slash" aria-hidden="true">/</span><span>Ir, buscar o ejecutar</span><span class="kbd">⌘K</span></button>
    <div class="tb-right">${wbBtns}
      <button class="ib ${S.attnOpen?'on':''}" data-act="attn" aria-haspopup="dialog" aria-label="Atención · ${n} elementos">${icon('bell')}${n?`<span class="count">${n}</span>`:''}</button>
    </div>
  </header>`;
}

function renderRail(){
  return `<nav class="rail" aria-label="Destinos">
    <span class="rail-plate" id="railind" aria-hidden="true"></span>
    ${DESTS.map(([id,ic,n,k])=>`<button class="ib ${S.dest===id?'on':''}" data-act="go" data-dest="${id}" data-rail="${id}" aria-label="${n}" aria-current="${S.dest===id?'page':'false'}" title="${n} · ${k}">${icon(ic,'r')}</button>`).join('')}
    <div class="spacer"></div>
    <button class="ib ${S.dest==='ajustes'?'on':''}" data-act="go" data-dest="ajustes" data-rail="ajustes" aria-label="Ajustes" title="Ajustes · ⌘,">${icon('gear','r')}</button>
  </nav>`;
}

/* Estado inferior: hechos locales, cuotas como logo + barra + número */
function renderStatus(){
  const q = ['claude','codex','antigravity'].map(k=>{
    const p = PROVIDERS[k]; const down = k==='claude' && S.sim.claudeDown;
    const unknown = p.quota==null || S.sim.quotaUnknown;
    return `<button data-act="quota" data-p="${k}" aria-label="${p.name}: ${down?'no conectado':unknown?'uso no disponible':p.quota+' % de cuota usada'}">${plogo(k)}${down?'<span>No conectado</span>':unknown?'<span class="hide-narrow">Uso no disponible</span>':`<span class="quota"><span class="bar" aria-hidden="true">${'▰'.repeat(Math.round(p.quota/20))}<i>${'▱'.repeat(5-Math.round(p.quota/20))}</i></span><span class="num">${p.quota} %</span></span>`}</button>`;
  }).join('');
  return `<footer class="status">
    <button data-act="go" data-dest="ajustes" data-cat="datos">${S.sim.offline ? icon('offline')+'<span>Sin conexión · trabajo local disponible</span>' : `${stateShape('done')}<span>Local · este equipo</span>`}</button>
    <span class="specimen-tag hide-narrow">${icon('knot')} Espécimen · datos y procesos ficticios</span>
    <span class="grow"></span>
    ${q}
    <button data-act="go" data-dest="ajustes" data-cat="proveedores" class="hide-narrow">Jev · ${S.set.jevRevoked?'no configurado':esc(S.set.jev.toLowerCase())}</button>
  </footer>`;
}

/* ——— Workbench: conversación, alojamiento derecho y bandeja ——— */
function renderWorkbench(L){
  const s = sess();
  const tr = trayOf(S.project);
  const top = renderWbTop(L, s);
  if (tr.max && !trayHidden(tr)) return `<div class="wb">${renderTray(true)}</div>`;
  return `<div class="wb"><div class="wb-top">${top}</div>${renderTray(false)}</div>`;
}
function renderWbTop(L, s){
  const thread = renderThreadSurface(s, L);
  if (L.mode==='thread') return thread;
  const slotHtml = L.slot==='hilos' ? renderHilos() : renderLens();
  if (L.mode==='object') return `<div class="lens slot object s-${L.slot}" id="lens">${`<div class="return-bar"><button class="btn sm ghost" data-act="${L.slot==='hilos'?'hilosreturn':'returnthread'}">${icon('chevl')} Volver a la conversación</button><span class="rb-t">${esc(s?s.title:'')}</span></div>`}${slotHtml}</div>`;
  return `${thread}<div class="divider" data-drag="${L.slot==='hilos'?'hilos':'lens'}" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Dividir conversación y ${L.slot==='hilos'?'Hilos':'herramienta'}" aria-valuenow="${L.lensW}"></div><div class="lens slot s-${L.slot} ${S._lensAnim?'anim-in':''}" style="width:${L.lensW}px" id="lens">${slotHtml}</div>`;
}
function layoutFits(){ return winWidth()-48-JUNTA-(S._L.expVisible&&!S._L.overlay?S.explorerW:0) >= 440+326; }
/* ——— Hilos: trabajo paralelo dentro de Workbench ——— */
S.hilos = {open:true, w:null, object:false, exp:{s24:true}, finOpen:false, compose:false, draft:'', agent:'claude', pending:{}, archived:{}, all:false, back:false};
S.hstep = {s16:1, s27:0};
S.terms = JSON.parse(JSON.stringify(TERMS));
S.trays = JSON.parse(JSON.stringify(TRAY_INIT));
S.lens.tabs.objeto = []; S.lens.active.objeto = null;
TOOLS.objeto = {n:'Objeto', i:'img', d:'Artefacto abierto con su versión exacta'};
delete TOOLS.terminal;

const PRIO = {decide:0, run:1, pause:2, fin:3};
function sessState(s){ if (S.streams[s.id]) return 'run'; if (s.id==='s24a') return (S.perms.p1.state==='pending'||S.perms.p1.state==='stale') ? 'perm' : (S.perms.p1.state==='denied' ? 'idle' : s.state==='perm'?'run':s.state); return s.state; }
function groupOfState(st){ return st==='perm' ? 'decide' : st==='run' ? 'run' : (st==='pause'||st==='block') ? 'pause' : 'fin'; }
function hiloFamily(root){ return [root, ...sessionsOf(root.project).filter(c=>c.parent===root.id)]; }
function hiloGroup(root){ return hiloFamily(root).map(s=>groupOfState(sessState(s))).sort((a,b)=>PRIO[a]-PRIO[b])[0]; }
function hiloRoots(pid){ return sessionsOf(pid).filter(s=>s.kind!=='pm' && !s.parent && !S.hilos.archived[s.id]); }
function hilosCounts(pid){ const roots = hiloRoots(pid); const c = {decide:0, run:0, pause:0, fin:0}; roots.forEach(r=>c[hiloGroup(r)]++);
  c.runExec = roots.flatMap(hiloFamily).filter(s=>sessState(s)==='run').length; return c; }

function hiloVerb(s){
  const st = sessState(s);
  if (S.hilos.pending[s.id]==='pausing') return 'Pausando… espera acuse';
  if (S.hilos.pending[s.id]==='resuming') return 'Retomando… espera acuse';
  if (st==='perm') return `Espera tu permiso · ${S.perms.p1.verb}`;
  if (st==='run'){ const steps = RUN_STEPS[s.id]; return steps ? steps[Math.min(S.hstep[s.id]||0, steps.length-1)] : 'En ejecución'; }
  if (st==='block') return 'Bloqueada · espera la aceptación de T-12';
  if (st==='pause') return s.paused || 'Pausado';
  if (st==='fail') return 'Ejecución fallida';
  if (s.result) return s.result;
  if (s.id==='s24') return 'Ejecución #48 terminada · T-12 pendiente de revisión';
  if (s.id==='s15') return 'Terminado · Telar de luz v3 aprobado';
  if (s.id==='s17') return 'Terminado · 6 conflictos de atajos documentados';
  return 'Inactivo';
}
function hiloLead(root){
  // La fila padre habla por el hijo más urgente; no se suman padre e hijos
  const fam = hiloFamily(root); const top = fam.slice().sort((a,b)=>PRIO[groupOfState(sessState(a))]-PRIO[groupOfState(sessState(b))])[0];
  return top;
}

function hiloArtifacts(root){ const ids = hiloFamily(root).map(s=>s.id); return ARTIFACTS.filter(a=>ids.includes(a.sid)); }

function artThumb(a, big){
  let inner = '';
  if (a.thumb==='telar') inner = telarSVG('th-'+a.id+(big?'b':''), 160, 100);
  else if (a.thumb==='code') inner = `<pre class="th-code">${a.excerpt.map(l=>esc(l)).join('\n')}</pre>`;
  else if (a.thumb==='list') inner = `<div class="th-list">${a.excerpt.map(l=>`<span>${stateShape(l.startsWith('T-11')?'ok':l.startsWith('T-12')?'perm':'idle')}${esc(l)}</span>`).join('')}</div>`;
  else if (a.thumb==='chart') inner = `<svg class="th-chart" viewBox="0 0 160 90" aria-hidden="true"><path d="M10 78H150" class="ax"/>${[52,61,48,70,66,58,44,72,50,63].map((h,i)=>`<rect x="${14+i*13.5}" y="${78-h}" width="7" height="${h}" rx="1"/>`).join('')}<path d="M10 26H150" class="p95"/><text x="150" y="22" text-anchor="end">p95 1.840 ms</text></svg>`;
  else inner = `<div class="th-shot">${shotSvg('v3')}</div>`;
  return `<span class="th-paper">${inner}${a.approved?'<span class="pliegue" aria-hidden="true"></span>':''}</span>`;
}
function artCard(a){
  return `<button class="art3" data-act="openart" data-id="${a.id}" data-src="art-${a.id}" aria-label="${esc(a.title)} · ${a.kind} ${a.ver}${a.approved?' · aprobado':''}">${artThumb(a)}<span class="art3-m"><span class="t">${esc(a.title)}</span><span class="v">${a.kind} · ${a.ver}${a.approved?' · aprobado':''}</span></span></button>`;
}

function renderHilos(){
  const pid = S.project; const roots = hiloRoots(pid); const H = S.hilos;
  const groups = {decide:[], run:[], pause:[], fin:[]}; roots.forEach(r=>groups[hiloGroup(r)].push(r));
  const c = hilosCounts(pid);
  const arts = ARTIFACTS.filter(a=>S.sessions[a.sid]?.project===pid);
  const label = {decide:'Tu intervención', run:'En curso', pause:'En pausa · bloqueados', fin:'Recientes finalizados'};
  const count = {decide: c.decide===1?'1 decisión pendiente':`${c.decide} decisiones pendientes`, run: c.runExec===1?'1 ejecución activa':`${c.runExec} ejecuciones activas`, pause: groups.pause.length===1?'1 hilo':`${groups.pause.length} hilos`, fin: groups.fin.length===1?'1 hilo':`${groups.fin.length} hilos`};
  const sect = k => { if (!groups[k].length) return ''; const fold = k==='fin';
    return `<section class="hgroup g-${k}" aria-label="${label[k]}"><button class="hg-h" ${fold?`data-act="hfinfold" aria-expanded="${H.finOpen}"`:'tabindex="-1"'}><span class="hg-n">${label[k]}</span><span class="hg-c num">${count[k]}</span>${fold?icon(H.finOpen?'chevd':'chev'):''}</button>
      ${(!fold||H.finOpen) ? groups[k].map(r=>renderHiloRow(r,k)).join('') : ''}</section>`; };
  const compose = H.compose ? `<form class="hnew" data-form="hilo"><label class="sr" for="hilonew">Describe el nuevo encargo</label><textarea id="hilonew" data-fid="hilonew" rows="2" placeholder="Describe el encargo. Empieza en ${esc(proj().name)} sin cambiar de conversación.">${esc(H.draft)}</textarea>
      <div class="hnew-b"><span class="chip-proj">${ISO_SMALL}${esc(proj().name)}</span><div class="seg sm" role="radiogroup" aria-label="Agente">${['claude','codex','antigravity'].map(k=>`<button type="button" role="radio" aria-checked="${H.agent===k}" class="${H.agent===k?'on':''}" data-act="hagent" data-k="${k}">${plogo(k)} ${PROVIDERS[k].name}</button>`).join('')}</div><span class="grow"></span><button type="button" class="btn sm ghost" data-act="hnewcancel">Cancelar</button><button class="btn sm primary" ${H.draft.trim()?'':'disabled'} data-act="hnewgo">Empezar</button></div></form>` : '';
  const empty = !roots.length ? `<div class="h-empty">${HILO_EMPTY}<h3>Ningún hilo en ${esc(proj().name)}</h3><p>Un hilo es un encargo con su propia conversación. Los demás siguen trabajando mientras empiezas otro.</p><button class="btn primary" data-act="hnew">${icon('plus')} Nuevo hilo</button></div>` : '';
  return `<div class="hilos" id="hilos">
    <div class="h-head"><div class="h-title"><h2>Hilos</h2><span class="h-sum">${c.decide?`<b>${count.decide}</b> · `:''}${count.run}</span></div>
      <button class="ib" data-act="hnew" aria-label="Nuevo hilo" title="Nuevo hilo">${icon('plus')}</button>
      ${S._L.mode==='parallel'?`<button class="ib" data-act="hobject" aria-label="Ampliar Hilos" title="Ampliar">${icon('expand')}</button>`:''}
      <button class="ib" data-act="hilostoggle" aria-label="Cerrar Hilos" title="Cerrar · ⌘⇧H">${icon('x')}</button></div>
    <div class="h-body" data-scroll="hilos-${pid}" id="hilos-body">
      ${compose}
      ${arts.length ? `<section class="h-arts" aria-label="Artefactos"><div class="hg-h"><span class="hg-n">Artefactos</span><button class="lnk-q" data-act="hallarts">${H.all?'Ver menos':`Ver todos · ${arts.length}`}</button></div><div class="art-band ${H.all?'all':''}">${(H.all?arts:arts.slice(0,2)).map(artCard).join('')}</div></section>` : ''}
      ${empty}${['decide','run','pause','fin'].map(sect).join('')}
    </div></div>`;
}
function renderHiloRow(r, k){
  const H = S.hilos; const lead = hiloLead(r); const st = sessState(lead); const open = !!H.exp[r.id];
  const fam = hiloFamily(r); const kids = fam.slice(1);
  const arts = hiloArtifacts(r); const pend = H.pending[r.id] || H.pending[lead.id];
  const pr = r.id==='s24' ? `<button class="pr-chip" data-act="hpr">${icon('pr')} PR #131 · ${S.act.merged?'integrada':S.act.prStale?'la revisión cambió':'abierta'}</button>` : r.id==='s16' ? `<span class="pr-chip dim">${icon('branch')} fix/cuotas-f03 · sin PR</span>` : '';
  const knot = st==='perm' ? `<span class="nudo" aria-hidden="true"><svg viewBox="0 0 22 12"><path d="M1 6c4 0 4-4 8-4s3 8 5 8 2-8 7-4" /></svg></span>` : '';
  const head = `<div class="hr-top"><button class="hr-t" data-act="session" data-id="${r.id}" title="Abrir la conversación">${esc(r.title)}</button><span class="hr-when num">${esc(r.last)}</span></div>
      <div class="hr-v">${knot}<span>${esc(hiloVerb(lead))}</span></div>
      <div class="hr-who">${plogo(lead.provider)} ${prov(lead).name} · ${esc(modelName(lead))}${kids.length?`<span class="hr-kids">${kids.length===1?'1 hija':kids.length+' hijas'}</span>`:''}${lead.run?`<span class="mono">${esc(lead.run)}</span>`:''}</div>`;
  let exp = '';
  if (open){
    const sum = r.id==='s24' ? 'Limitar el permiso heredado (F42). r2 pasa 14/14 en a1c4e07; T-13 espera tu aceptación.' : r.id==='s16' ? 'Separar «uso no disponible» de un 0 % real en la barra de estado y en Ajustes.' : r.id==='s27' ? 'Recorrido de teclado en solo lectura sobre el compositor y la tarjeta de permiso.' : r.id==='s19' ? 'Virtualizar el diff por hunk. Pausado tras medir p95 de 1.840 ms.' : r.id==='s15' ? 'Motivo estático para Inicio. Tres versiones; v3 aprobada.' : r.id==='s17' ? 'Inventario de atajos que chocan con Monaco y con la terminal.' : (r.brief||'Encargo en curso.');
    const kidRows = kids.map(c=>{ const cs = sessState(c); return `<div class="hk"><svg class="hk-line" viewBox="0 0 14 24" aria-hidden="true"><path d="M2 0v8c0 4 3 6 8 6"/></svg>${stateShape(cs)}<button class="hk-t" data-act="session" data-id="${c.id}">${esc(c.title)}</button><span class="hk-v">${esc(hiloVerb(c))}</span>${cs==='perm'?`<button class="btn sm" data-act="hdecide" data-id="${c.id}">Revisar permiso</button>`:''}</div>`; }).join('');
    const canPause = ['run','pause'].includes(sessState(lead)) && lead.id!=='s24a';
    exp = `<div class="hr-exp">
      <p>${esc(sum)}</p>
      ${kidRows?`<div class="hkids">${kidRows}</div>`:''}
      ${(pr||arts.length)?`<div class="hr-res">${pr}${arts.map(a=>`<button class="obj-chip" data-act="openart" data-id="${a.id}" data-src="hart-${a.id}">${icon(a.thumb==='telar'?'telar':a.thumb==='code'?'diff':'file')} ${esc(a.title)} · ${a.ver}${a.approved?'<span class="mini-fold" aria-label="aprobado"></span>':''}</button>`).join('')}</div>`:''}
      <div class="hr-acts"><button class="btn sm" data-act="session" data-id="${r.id}">Entrar ${icon('chev')}</button>
        ${r.id==='s24'?`<button class="btn sm ghost" data-act="task" data-id="T-12">Revisar T-12</button>`:''}
        ${canPause?`<button class="btn sm ghost ${pend?'pending':''}" data-act="hpause" data-id="${lead.id}" ${pend?'disabled':''}>${pend?'<span class="spin"></span> Esperando acuse':sessState(lead)==='pause'?`${icon('play')} Retomar`:`${icon('pause')} Pausar`}</button>`:''}
        ${k==='fin'?`<button class="btn sm ghost" data-act="harchive" data-id="${r.id}">${icon('archive')} Archivar</button>`:''}</div>
    </div>`;
  }
  return `<div class="hrow3 ${open?'open':''} ${S.session===r.id?'here':''} ${S._flashRow===r.id?'pulse-in':''}" data-ctx="hilo" data-id="${r.id}">
    <button class="hr-anchor" data-act="hexp" data-id="${r.id}" aria-expanded="${open}" aria-label="${open?'Contraer':'Expandir'} ${esc(r.title)}">${stateShape(st)}</button>
    <div class="hr-body">${head}${exp}</div>
  </div>`;
}
const HILO_EMPTY = `<svg class="h-empty-art" viewBox="0 0 180 90" aria-hidden="true"><path d="M8 62c22 0 26-34 52-34s28 30 54 30 26-22 58-22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M8 66c22 0 26-34 52-34s28 30 54 30 26-22 58-22" fill="none" stroke="currentColor" stroke-width=".6" opacity=".4"/><circle cx="60" cy="28" r="2.4" fill="currentColor"/><circle cx="114" cy="58" r="2.4" fill="currentColor"/></svg>`;

/* Objeto: artefacto con versión exacta y retorno a su hilo */
function renderObjeto(id){
  const a = ARTIFACTS.find(x=>x.id===id); if (!a) return `<div class="empty"><h3>Elige un artefacto</h3></div>`;
  const s = S.sessions[a.sid];
  let body = '';
  if (a.thumb==='telar') body = `<div class="obj-stage">${telarSVG('obj-'+a.id, 420, 300)}</div><p class="obj-note">Motivo estático. Sin animación en reposo; en Calma se conserva idéntico.</p>`;
  else if (a.thumb==='code') body = `<div class="diff">${renderDiffFile(CHANGES[0].path)}</div>`;
  else if (a.thumb==='list') body = `<ol class="obj-list">${S.tasks.filter(t=>t.id!=='T-10').map(t=>`<li>${taskShape(t)}<b class="mono">${t.id}</b> ${esc(t.title)}<span>${esc(t.state)}</span></li>`).join('')}</ol>`;
  else if (a.thumb==='chart') body = `<div class="obj-stage">${artThumb(a,true)}</div><p class="obj-note">30 aperturas del mismo diff en build release. p95 de 1.840 ms; 1.510 ms son render síncrono.</p>`;
  else body = `<div class="obj-stage shot">${shotSvg('v3')}</div>`;
  return `<article class="objeto ${a.approved?'approved':''}"><header class="obj-h"><div class="obj-k">${esc(a.kind)} · ${a.ver} · ${esc(a.when)}</div><h1>${esc(a.title)}</h1>
    <div class="obj-from">Generado en <button class="lnk" data-act="session" data-id="${s.id}">${esc(s.title)}</button>${a.approved?` <span class="aprob">${stateShape('ok')} Aprobado · ${a.ver}</span>`:''}</div>
    ${a.approved?'<span class="pliegue big" aria-hidden="true"></span>':''}</header>${body}</article>`;
}
function openArt(id, fromEl){
  const a = ARTIFACTS.find(x=>x.id===id); if (!a) return;
  const tabs = S.lens.tabs.objeto; if (!tabs.find(t=>t.id===id)) tabs.push({id, label:`${a.title} · ${a.ver}`});
  if (S.hilos.open && !S.lens.open) S.hilos.back = true;
  S._flashTab = id; openTool('objeto', id);
  const key = fromEl?.dataset?.src;
  if (key) requestAnimationFrame(()=>{ const t = $(`[data-tab="${CSS.escape(id)}"]`), src = $(`[data-src="${key}"]`) || $(`[data-id="${a.sid}"].hrow3`); if (t && src) drawGuide(src, t); });
}

/* Ejecuciones simuladas: un evento cada pocos segundos, nunca un bucle visual */
let hTick = null;
function startTicker(){
  if (hTick) return;
  hTick = setInterval(()=>{
    let groupsChanged = false;
    Object.values(S.sessions).forEach(s=>{
      if (s.state!=='run' || S.hilos.pending[s.id] || !RUN_STEPS[s.id]) return;
      const n = RUN_STEPS[s.id].length; const i = (S.hstep[s.id]||0) + 1;
      if (i >= n){
        if (s.id==='s16') return; // queda preparando el resumen
        s.state = 'done'; s.last = nowT(); s.result = s.id==='s27' ? 'Ejecución terminada · 3 hallazgos de foco' : 'Ejecución terminada · resumen listo';
        (S.threads[s.id] = S.threads[s.id]||[]).push({t:'agent', time:s.last, who:s.id, parts:[{p: s.id==='s27' ? 'Terminé el recorrido. Hay 3 puntos donde el foco se pierde: «Ver diff» en la tarjeta de permiso, la vuelta desde el menú de esfuerzo y el botón Encolar. No he modificado archivos.' : 'He terminado. Te dejo un resumen y los archivos que he leído; no he modificado nada sin tu permiso.'}]});
        if (S.session!==s.id) S.unread[s.id] = true; groupsChanged = true; return;
      }
      S.hstep[s.id] = i; s.last = nowT();
      const row = $(`.hrow3[data-id="${s.id}"] .hr-v span:last-child`); if (row) row.textContent = hiloVerb(s);
    });
    // Servidor de desarrollo: el proceso sigue aunque la bandeja esté oculta
    const dev = S.terms.dev; if (dev && dev.status==='run'){ const t = new Date(); dev.lines.push({d:1, t:`21:${String(44+Math.floor(dev.lines.length/3)%15).padStart(2,'0')}:${String((dev.lines.length*7)%60).padStart(2,'0')}  ${DEV_LOG[dev.lines.length % DEV_LOG.length]}`}); if (dev.lines.length>160) dev.lines.splice(1, 20); patchTermOut('dev'); }
    if (groupsChanged && !S.menu && !S.palette && !S.sheet) render();
  }, 5200);
}

Object.assign(ACT, {
  hilostoggle:()=>{ if (S.dest!=='workbench') S.dest='workbench'; if (S.lens.open){ S.lens.open=false; S.hilos.open=true; } else S.hilos.open = !S.hilos.open; S.hilos.object = false; S._lensAnim = S.hilos.open; render(); },
  hilosreturn:()=>{ S.hilos.object = false; if (narrow()) S.hilos.open = false; S._focus='#composer'; render(); },
  hobject:()=>{ S.hilos.object = true; render(); },
  hexp:el=>{ const id = el.dataset.id; S.hilos.exp[id] = !S.hilos.exp[id]; render(); },
  hfinfold:()=>{ S.hilos.finOpen = !S.hilos.finOpen; render(); },
  hallarts:()=>{ S.hilos.all = !S.hilos.all; render(); },
  hnew:()=>{ if (S.dest!=='workbench') S.dest='workbench'; S.lens.open=false; S.hilos.open = true; S.hilos.compose = true; S._focus = '#hilonew'; render(); },
  hnewcancel:()=>{ S.hilos.compose = false; render(); },
  hagent:el=>{ S.hilos.agent = el.dataset.k; render(); },
  hnewgo:()=>startHilo(),
  hdecide:el=>{ selectSession(el.dataset.id); requestAnimationFrame(()=>{ const c = $('.perm'); if (c){ c.scrollIntoView({block:'center'}); $('.perm [data-act="permallow"]')?.focus({preventScroll:true}); } }); },
  hpr:()=>{ S.act.view='cambios'; S.act.stage='pr'; S.act.cview='archivos'; go('actividad'); },
  hpause:el=>{ const id = el.dataset.id; const s = S.sessions[id]; const resuming = s.state==='pause'; S.hilos.pending[id] = resuming?'resuming':'pausing'; render();
    setTimeout(()=>{ delete S.hilos.pending[id]; if (resuming){ s.state='run'; s.paused=null; toast(`«${s.title}» retomado con su contexto`); } else { s.state='pause'; s.paused=`Pausado por ti · ${nowT()}`; toast(`«${s.title}» pausado · el contexto se conserva`); } }, 900); },
  harchive:el=>{ const id = el.dataset.id; const s = S.sessions[id]; S.hilos.archived[id] = true; toast(`«${s.title}» retirado de recientes · el historial se conserva`, ()=>{ delete S.hilos.archived[id]; render(); }); },
  openart:el=>openArt(el.dataset.id, el),
});
function startHilo(){
  const H = S.hilos; const text = H.draft.trim(); if (!text) return;
  const p = proj(); const id = 'h'+(++S.created); const k = H.agent; const P = PROVIDERS[k];
  const title = text.split(/\s+/).slice(0,6).join(' ').replace(/[.,:;]$/,'');
  S.sessions[id] = {id, project:p.id, title, num:27+S.created, kind:'direct', provider:k, model:P.models[0].id, effort:P.efforts?P.efforts[1]:null, mode:p.pm==='Solo lectura'?'Solo lectura':'Con autorización', state:'run', last:nowT(), branch:p.branch, wt:p.branch?'wt-'+(27+S.created):null, ctx:{used:4800,total:k==='codex'?400000:200000,parts:[['Sistema e instrucciones',4800]],at:'ahora'}, brief:text};
  S.threads[id] = [{t:'user', time:nowT(), text}];
  RUN_STEPS[id] = ['Leyendo el contexto de '+p.name, 'Explorando archivos relacionados', 'Redactando una propuesta'];
  S.hstep[id] = 0; H.draft = ''; H.compose = false; S._flashRow = id; H.exp[id] = true;
  toast(`Hilo iniciado en ${p.name} · sigues en «${sess()?.title||''}»`);
}
/* ——— Bandeja terminal: varias sesiones, pestañas y divisiones ——— */
let tN = 0;
function trayOf(pid){
  const t = S.trays[pid] || (S.trays[pid] = {tabs:[], active:null, focus:null});
  if (t.hidden===undefined){ t.hidden = pid!=='filigranas' && pid!=='mareas'; t.max = false; t.h = 188; t.paneMax = null; t.confirm = null; t.renaming = null; }
  return t;
}
function tabOf(tr, tid){ return tr.tabs.find(g=>g.panes.includes(tid)); }
function termShape(T){ return T.status==='run' ? 'run' : T.status==='ok' ? 'ok' : T.status==='fail' ? 'fail' : T.status==='exited' ? 'done' : 'idle'; }
function termStatusText(T){ return T.status==='run' ? (T.port?`en escucha · :${T.port}`:'en ejecución') : T.status==='ok' ? `salida ${T.exit}` : T.status==='fail' ? `salida ${T.exit}` : T.status==='exited' ? `detenido · salida ${T.exit}` : 'shell interactivo'; }
function shortCwd(c){ return c.replace('~/repositorios/','').replace('~/código/',''); }
function lineHtml(l, T){
  if (l.c) return `<div class="tl cmd"><span class="pr">${esc(shortCwd(T.cwd).split('/').pop())} <b>❯</b></span> ${esc(l.t)}</div>`;
  let t = esc(l.t).replace(/\b(ok|passed)\b/g,'<b>$1</b>').replace(/\b(FAILED|error|failed)\b/g,'<b class="bad">$1</b>').replace(/(http:\/\/localhost:\d+\/?)/,'<u>$1</u>');
  return `<div class="tl ${l.d?'dim':''}">${t||'&nbsp;'}</div>`;
}
function renderTermPane(tid, tr, solo){
  const T = S.terms[tid]; if (!T) return '';
  const foc = tr.focus===tid;
  const others = solo ? tabOf(tr, tid).panes.filter(x=>x!==tid) : [];
  const nameEl = tr.renaming===tid ? `<input class="tp-rename" id="trename" data-fid="trename" data-tid="${tid}" value="${esc(T.name)}" aria-label="Nombre de la terminal">` : `<span class="tp-n" data-tid="${tid}">${esc(T.name)}</span>`;
  return `<div class="tpane ${foc?'focus':''}" data-act="tfocus" data-tid="${tid}" data-ctx="tpane" tabindex="-1" aria-label="Terminal ${esc(T.name)}">
    <div class="tp-h">${stateShape(termShape(T))}${nameEl}<span class="tp-cwd mono" title="${esc(T.cwd)}">${esc(shortCwd(T.cwd))}</span><span class="tp-ref mono">${icon('branch')}${esc(T.ref)}</span><span class="tp-st">${esc(termStatusText(T))}</span><span class="tp-pid mono">PID ${T.pid}</span>
      ${others.length?`<span class="tp-saved">División guardada · ${others.map(o=>`<button class="lnk" data-act="tfocus" data-tid="${o}">${esc(S.terms[o].name)}</button>`).join('')}</span>`:''}
      <span class="grow"></span>
      ${T.status==='run'?`<button class="ib" data-act="tstop" data-tid="${tid}" aria-label="Interrumpir proceso (⌃C)" title="Interrumpir · ⌃C">${icon('stop')}</button>`:''}
      <button class="ib" data-act="tpmax" data-tid="${tid}" aria-label="${tr.paneMax===tid?'Restaurar división':'Ampliar esta terminal'}" title="${tr.paneMax===tid?'Restaurar':'Ampliar terminal'}">${icon(tr.paneMax===tid?'restore':'maxim')}</button>
      <button class="ib" data-act="tclose" data-tid="${tid}" aria-label="Cerrar ${esc(T.name)}" title="Cerrar terminal">${icon('x')}</button></div>
    <div class="tp-out" id="tout-${tid}" data-scroll="tout-${tid}" role="log" aria-label="Salida de ${esc(T.name)}">${T.lines.map(l=>lineHtml(l,T)).join('')}
      ${T.status!=='run' ? `<form class="tp-in" data-form="tterm" data-tid="${tid}"><span class="pr">${esc(shortCwd(T.cwd).split('/').pop())} <b>❯</b></span><input id="tin-${tid}" data-fid="tin-${tid}" data-tid="${tid}" autocomplete="off" spellcheck="false" aria-label="Entrada de ${esc(T.name)}" value="${esc(T.input||'')}"></form>` : ''}</div>
  </div>`;
}
function trayHidden(tr){ return tr.hidden || (innerHeight/S.ts < 560 && !tr.userShown); }
function renderTray(maxed){
  const tr = trayOf(S.project);
  if (S.focusMode) return '';
  const tabs = tr.tabs; const run = tabs.flatMap(g=>g.panes).filter(id=>S.terms[id]?.status==='run');
  if (trayHidden(tr)) return `<div class="tray-strip"><button class="ts-open" data-act="trayshow" aria-label="Mostrar terminales">${icon('termtray')}<span>Terminales</span>${tabs.map(g=>`<span class="ts-tab">${g.panes.map(id=>`${stateShape(termShape(S.terms[id]))}${esc(S.terms[id].name)}`).join('<i>│</i>')}</span>`).join('')}${run.length?`<span class="ts-note">${run.length===1?'1 proceso sigue en marcha':run.length+' procesos siguen en marcha'}</span>`:''}<span class="grow"></span>${icon('chevu')}</button></div>`;
  const act = tabs.find(g=>g.id===tr.active) || tabs[0];
  const narrowTray = (S._L?.main||1000) - (S._L?.slot&&!maxed?0:0) < 646;
  const tabHtml = tabs.map(g=>{ const sh = g.panes.some(id=>S.terms[id].status==='run')?'run':g.panes.some(id=>S.terms[id].status==='fail')?'fail':g.panes.some(id=>S.terms[id].status==='ok')?'ok':'idle';
    return `<div class="ttab ${act&&g.id===act.id?'on':''}" role="tab" aria-selected="${act&&g.id===act.id}" tabindex="0" data-act="ttab" data-id="${g.id}" data-ctx="ttab" title="${esc(g.panes.map(id=>S.terms[id].cwd).join(' · '))}">${stateShape(sh)}<span class="tt-n">${g.panes.map(id=>esc(S.terms[id].name)).join('<i aria-hidden="true">│</i>')}</span>${g.panes.length>1?`<span class="tt-split" aria-label="dividida">${icon(g.dir==='row'?'splitv':'splith')}</span>`:''}<button class="x" data-act="tclosetab" data-id="${g.id}" aria-label="Cerrar pestaña">${icon('x')}</button></div>`; }).join('');
  let body = '';
  if (!act) body = `<div class="tray-empty"><p>No hay terminales en ${esc(proj().name)}.</p><button class="btn sm" data-act="tnew">${icon('plus')} Nueva terminal</button></div>`;
  else {
    const panes = tr.paneMax && act.panes.includes(tr.paneMax) ? [tr.paneMax] : (narrowTray && act.panes.length>1 ? [act.panes.includes(tr.focus)?tr.focus:act.panes[0]] : act.panes);
    const solo = panes.length===1 && act.panes.length>1;
    body = `<div class="tray-body dir-${act.dir}" style="--tsplit:${act.split}%">${panes.map((id,i)=>(i?`<div class="tseam" data-drag="tsplit" role="separator" tabindex="0" aria-orientation="${act.dir==='row'?'vertical':'horizontal'}" aria-label="Dividir terminales"></div>`:'')+renderTermPane(id, tr, solo)).join('')}</div>`;
  }
  const conf = tr.confirm ? `<div class="tray-confirm" role="alertdialog" aria-label="Confirmar cierre">${stateShape('perm')}<span>${tr.confirm.text}</span><span class="grow"></span><button class="btn sm ghost" data-act="tconfno" data-fid="tconfno">Cancelar</button><button class="btn sm primary" data-act="tconfyes">${esc(tr.confirm.yes)}</button></div>` : '';
  return `<section class="tray ${maxed?'maxed':''}" style="${maxed?'':`height:${Math.min(tr.h, Math.max(128, Math.round(innerHeight/S.ts*0.3)))}px`}" aria-label="Terminales de ${esc(proj().name)}">
    ${maxed?'':`<div class="tray-grip" data-drag="tray" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Altura de la bandeja" aria-valuenow="${tr.h}"></div>`}
    <div class="tray-bar"><div class="ttabs" role="tablist" aria-label="Terminales">${tabHtml}</div>
      <button class="ib" data-act="tnew" aria-haspopup="menu" aria-label="Nueva terminal" title="Nueva terminal · elige el directorio">${icon('plus')}</button>
      <span class="grow"></span>
      <button class="ib" data-act="tsplit" data-dir="row" aria-label="Dividir a la derecha" title="Dividir a la derecha" ${act?'':'disabled'}>${icon('splitv')}</button>
      <button class="ib" data-act="tsplit" data-dir="col" aria-label="Dividir abajo" title="Dividir abajo" ${act?'':'disabled'}>${icon('splith')}</button>
      <button class="ib" data-act="tmax" aria-label="${maxed?'Restaurar bandeja':'Ampliar bandeja'}" title="${maxed?'Restaurar':'Ampliar a toda la mesa'}">${icon(maxed?'restore':'maxim')}</button>
      <button class="ib" data-act="thide" aria-label="Ocultar terminales" title="Ocultar · los procesos siguen">${icon('hide')}</button></div>
    ${conf}${body}</section>`;
}
function patchTermOut(tid){
  const el = $('#tout-'+tid); if (!el) return; const T = S.terms[tid];
  const atB = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
  const form = el.querySelector('form'); const lines = T.lines.map(l=>lineHtml(l,T)).join('');
  if (form){ $$('.tl', el).forEach(x=>x.remove()); form.insertAdjacentHTML('beforebegin', lines); } else el.innerHTML = lines;
  if (atB) el.scrollTop = el.scrollHeight;
}
function newTerm(base, name){
  const id = 't'+(++tN); const used = Object.values(S.terms).filter(t=>t.proj===S.project).map(t=>t.name);
  let n = name || 'zsh'; let k = 2; while (used.includes(n)) n = (name||'zsh')+' '+(k++);
  S.terms[id] = {id, name:n, proj:S.project, cwd:base.cwd, ref:base.ref, shell:'zsh', proc:null, pid:52000+tN*7, status:'idle', lines:[{d:1, t:`Nueva sesión de zsh · ${base.cwd}`}]};
  return id;
}
function closeTerm(tid){
  const tr = trayOf(S.project); const g = tabOf(tr, tid); if (!g) return;
  g.panes = g.panes.filter(x=>x!==tid); S.terms[tid].status = 'closed';
  if (!g.panes.length){ tr.tabs = tr.tabs.filter(x=>x!==g); if (tr.active===g.id) tr.active = tr.tabs[0]?.id||null; }
  if (tr.focus===tid) tr.focus = (g.panes[0] || tr.tabs[0]?.panes[0]) || null;
  if (tr.paneMax===tid) tr.paneMax = null;
}
function askClose(tids, tabId){
  const tr = trayOf(S.project); const running = tids.filter(id=>S.terms[id].status==='run');
  if (!running.length){ const names = tids.map(id=>S.terms[id].name); tids.forEach(closeTerm); toast(`${names.join(' y ')} ${names.length>1?'cerradas':'cerrada'} · las demás no cambian`); render(); return; }
  const T = S.terms[running[0]];
  tr.confirm = {tids, text:`«${esc(T.name)}» tiene un proceso en ejecución (<code>${esc(T.proc)}</code>, PID ${T.pid}). Cerrar la terminal lo detiene; ocultarla no.`, yes:'Detener y cerrar'};
  S._focus = '[data-fid="tconfno"]'; render();
}
function runTermCmd(tid, cmd){
  const T = S.terms[tid]; T.input = ''; if (!cmd) { T.lines.push({c:'$', t:''}); patchTermOut(tid); return; }
  T.lines.push({c:'$', t:cmd});
  if (cmd==='clear'){ T.lines = []; render(); return; }
  if (cmd==='exit'){ closeTerm(tid); toast(`«${T.name}» cerrada con exit · solo esta terminal`); render(); return; }
  if (/^cargo test/.test(cmd)){
    T.status='run'; T.proc=cmd; const out = ['   Compiling filigranas-core v0.9.3','running 14 tests','test permissions::child_never_exceeds_parent ........ ok','test permissions::provider_without_full_control ..... ok','test permissions::parent_downgrade_invalidates_pending ok','   … 11 más','test result: ok. 14 passed; 0 failed; 1,91 s'];
    render(); let i = 0; const tm = setInterval(()=>{ if (T.status!=='run'){ clearInterval(tm); return; } T.lines.push({t:out[i++]}); patchTermOut(tid); if (i>=out.length){ clearInterval(tm); T.status='ok'; T.exit=0; T.proc=null; render(); $('#tin-'+tid)?.focus(); } }, 380); return;
  }
  if (/^pnpm (tauri )?dev/.test(cmd)){ T.lines.push({t:'Error: el puerto 1420 está en uso por «dev» (PID 48211) en este proyecto.'},{d:1, t:'No se lanza un segundo servidor. Usa la pestaña «dev» o detén ese proceso.'}); T.exit = 1; render(); return; }
  if (cmd==='filigranas telar' || cmd==='telar'){ ['        ╲   ╱    ╲   ╱    ╲   ╱','    ────╳───────╳───────╳────   hilo 1','        ╱   ╲    ╱   ╲    ╱   ╲','    ─────────╳───────╳───────   hilo 2','            ╱ ╲     ╱ ╲','    ──────────●───────────────   hilo 3','   telar de luz · grabado en la terminal'].forEach(t=>T.lines.push({t})); render(); return; }
  if (cmd==='polilla' || cmd==='moth'){ ['      ╲ ╱','   ◢◤ ◉ ◥◣    una polilla se posa en la salida.','   ◥◣ ┃ ◢◤    no come nada. vuelve con «clear».','      ╹'].forEach(t=>T.lines.push({t})); render(); return; }
  if (cmd==='help' || cmd==='?'){ T.lines.push({d:1, t:'Espécimen: git status, git log --oneline -5, git branch --show-current, ls, pwd, cargo test, clear, exit. Ningún comando se ejecuta de verdad.'}); render(); return; }
  const out = cmd==='pwd' ? T.cwd.replace('~','/Users/tú') : cmd==='git branch --show-current' ? T.ref : TERM_OUT[cmd];
  if (out!=null) out.split('\n').forEach(t=>T.lines.push({t})); else T.lines.push({t:`zsh: ${cmd.split(' ')[0]}: orden no disponible en el espécimen · escribe help`});
  render(); const o = $('#tout-'+tid); if (o) o.scrollTop = o.scrollHeight;
}

Object.assign(ACT, {
  traytoggle:()=>{ const tr = trayOf(S.project); const h = !trayHidden(tr); tr.hidden = h; tr.userShown = !h; if (!tr.hidden && tr.focus) S._focus = `#tin-${tr.focus}`; render(); },
  trayshow:()=>{ const tr = trayOf(S.project); tr.hidden = false; tr.userShown = true; render(); },
  thide:()=>{ const tr = trayOf(S.project); tr.hidden = true; tr.max = false; S._focus = '#composer'; render(); },
  tmax:()=>{ const tr = trayOf(S.project); tr.max = !tr.max; render(); },
  tpmax:(el,e)=>{ e.stopPropagation(); const tr = trayOf(S.project); tr.paneMax = tr.paneMax===el.dataset.tid ? null : el.dataset.tid; tr.focus = el.dataset.tid; render(); },
  ttab:(el,e)=>{ if (e.target.closest('.x')) return; const tr = trayOf(S.project); const g = tr.tabs.find(x=>x.id===el.dataset.id); tr.active = g.id; if (!g.panes.includes(tr.focus)) tr.focus = g.panes[0]; tr.paneMax = null; S._focus = `#tin-${tr.focus}`; render(); },
  tfocus:(el,e)=>{ if (e.target.closest('button:not([data-act="tfocus"]),input,form')) { if (!e.target.closest('[data-act="tfocus"].lnk')) { } } const tid = el.dataset.tid; const tr = trayOf(S.project); if (tr.focus===tid && !el.classList.contains('lnk')) { $('#tin-'+tid)?.focus(); return; } tr.focus = tid; const g = tabOf(tr, tid); if (g) tr.active = g.id; S._focus = `#tin-${tid}`; render(); },
  tnew:el=>{ openMenu(el, [{hd:'Nueva terminal en '+proj().name}, ...(S.project==='filigranas'?TERM_CWDS:[{cwd:proj().path, ref:proj().branch||'—', l:proj().path, d:'Raíz del proyecto'}]).map(c=>({l:c.l, d:c.d, i:'folder', fn:()=>{ const tr = trayOf(S.project); const id = newTerm(c); const g = {id:'g'+(++tN), panes:[id], dir:'row', split:50}; tr.tabs.push(g); tr.active = g.id; tr.focus = id; tr.hidden = false; S._focus = `#tin-${id}`; render(); }}))], {label:'Directorio de trabajo', w:330}); },
  tsplit:el=>{ const tr = trayOf(S.project); const g = tr.tabs.find(x=>x.id===tr.active); if (!g) return; if (g.panes.length>=2){ g.dir = el.dataset.dir; render(); toast('La pestaña ya tiene dos terminales · cambia la orientación'); return; }
    const src = S.terms[tr.focus] || S.terms[g.panes[0]]; const id = newTerm(src); g.panes.push(id); g.dir = el.dataset.dir; g.split = 50; tr.focus = id; S._focus = `#tin-${id}`; render(); },
  tclose:(el,e)=>{ e.stopPropagation(); askClose([el.dataset.tid]); },
  tclosetab:(el,e)=>{ e.stopPropagation(); const tr = trayOf(S.project); const g = tr.tabs.find(x=>x.id===el.dataset.id); askClose(g.panes.slice()); },
  tconfno:()=>{ trayOf(S.project).confirm = null; render(); },
  tconfyes:()=>{ const tr = trayOf(S.project); const c = tr.confirm; tr.confirm = null; c.tids.forEach(id=>{ const T = S.terms[id]; if (T.status==='run'){ T.status='exited'; T.exit=130; } closeTerm(id); }); toast('Proceso detenido y terminal cerrada · las demás siguen'); render(); },
  tstop:(el,e)=>{ e.stopPropagation(); const T = S.terms[el.dataset.tid]; T.lines.push({t:'^C'}); T.status = T.id==='dev' ? 'exited' : 'fail'; T.exit = 130; T.proc = null; render(); },
});

/* Teclado, formularios y arrastre de la bandeja */
document.addEventListener('submit', e=>{ const f = e.target.dataset.form;
  if (f==='tterm'){ const tid = e.target.dataset.tid; runTermCmd(tid, $('#tin-'+tid).value.trim()); S._focus = '#tin-'+tid; }
  if (f==='hilo'){ startHilo(); render(); }
}, true);
document.addEventListener('input', e=>{ const t = e.target;
  if (t.id && t.id.startsWith('tin-')) S.terms[t.dataset.tid].input = t.value;
  if (t.id==='hilonew'){ S.hilos.draft = t.value; const b = $('[data-act="hnewgo"]'); if (b) b.disabled = !t.value.trim(); }
});
document.addEventListener('keydown', e=>{ const t = e.target;
  if (t.id==='trename'){ if (e.key==='Enter'){ e.preventDefault(); const T = S.terms[t.dataset.tid]; if (t.value.trim()) T.name = t.value.trim(); trayOf(S.project).renaming = null; render(); } if (e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); trayOf(S.project).renaming = null; render(); } return; }
  if (t.id==='hilonew' && e.key==='Enter' && (e.metaKey||e.ctrlKey)){ e.preventDefault(); startHilo(); render(); return; }
  if (t.id==='hilonew' && e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); S.hilos.compose=false; render(); return; }
  if (t.id && t.id.startsWith('tin-') && e.ctrlKey && e.key==='c'){ e.preventDefault(); const T = S.terms[t.dataset.tid]; T.lines.push({c:'$', t:(T.input||'')+'^C'}); T.input=''; render(); return; }
  if (e.ctrlKey && e.key==='`'){ e.preventDefault(); if (S.dest!=='workbench') go('workbench'); ACT.traytoggle(); return; }
  if ((e.metaKey||e.ctrlKey) && e.shiftKey && (e.key==='h'||e.key==='H')){ e.preventDefault(); if (S.dest!=='workbench') S.dest='workbench'; ACT.hilostoggle(); return; }
  if (t.dataset && t.dataset.drag==='tray' && ['ArrowUp','ArrowDown'].includes(e.key)){ e.preventDefault(); const tr = trayOf(S.project); tr.h = Math.max(160, Math.min(560, tr.h + (e.key==='ArrowUp'?16:-16))); S._focus='[data-drag="tray"]'; render(); return; }
}, true);
document.addEventListener('dblclick', e=>{
  const n = e.target.closest('.tp-n'); const tab = e.target.closest('.ttab');
  if (n || tab){ const tr = trayOf(S.project); const tid = n ? n.dataset.tid : (()=>{ const g = tr.tabs.find(x=>x.id===tab.dataset.id); return g.panes.includes(tr.focus)?tr.focus:g.panes[0]; })(); tr.renaming = tid; tr.focus = tid; S._focus = '#trename'; render(); $('#trename')?.select(); }
  if (e.target.closest('[data-drag="tray"]')){ trayOf(S.project).h = 188; render(); }
});
document.addEventListener('contextmenu', e=>{
  const el = e.target.closest('[data-ctx="ttab"],[data-ctx="tpane"],[data-ctx="hilo"]'); if (!el) return; e.preventDefault(); e.stopPropagation();
  const at = {x:e.clientX, y:e.clientY}; const tr = trayOf(S.project);
  if (el.dataset.ctx==='hilo'){ const s = S.sessions[el.dataset.id]; openMenu(null, [{l:'Entrar en el hilo', i:'bench', fn:()=>selectSession(s.id)},{l:S.hilos.exp[s.id]?'Contraer':'Expandir', i:'chevd', fn:()=>{ S.hilos.exp[s.id]=!S.hilos.exp[s.id]; render(); }},{l:'Copiar enlace al hilo', i:'copy', fn:()=>copyText(`filigranas://filigranas-ide/hilo/${s.num}`)},{sep:true},{l:'Archivar', i:'archive', disabled:hiloGroup(s)!=='fin', why:hiloGroup(s)!=='fin'?'Solo se archivan hilos finalizados; archivar no cancela procesos':'', fn:()=>ACT.harchive({dataset:{id:s.id}})}], at); return; }
  const tid = el.dataset.tid || (()=>{ const g = tr.tabs.find(x=>x.id===el.dataset.id); tr.active = g.id; return g.panes.includes(tr.focus)?tr.focus:g.panes[0]; })(); tr.focus = tid;
  const T = S.terms[tid];
  openMenu(null, [{hd:T.name+' · '+shortCwd(T.cwd)},{l:'Renombrar', i:'edit', fn:()=>{ tr.renaming = tid; S._focus='#trename'; render(); $('#trename')?.select(); }},{l:'Dividir a la derecha', i:'splitv', fn:()=>ACT.tsplit({dataset:{dir:'row'}})},{l:'Dividir abajo', i:'splith', fn:()=>ACT.tsplit({dataset:{dir:'col'}})},{l:tr.paneMax===tid?'Restaurar división':'Ampliar esta terminal', i:'maxim', fn:()=>{ tr.paneMax = tr.paneMax===tid?null:tid; render(); }},{l:'Copiar ruta de trabajo', i:'copy', fn:()=>copyText(T.cwd)},{sep:true},{l:T.status==='run'?'Cerrar… (detiene el proceso)':'Cerrar', i:'x', fn:()=>askClose([tid])}], at);
}, true);
document.addEventListener('pointerdown', e=>{
  const h = e.target.closest('[data-drag="tray"],[data-drag="tsplit"],[data-drag="hilos"]'); if (!h) return; e.preventDefault(); e.stopPropagation();
  const tr = trayOf(S.project); const x0 = e.clientX, y0 = e.clientY; const z = S.ts;
  if (h.dataset.drag==='tray'){ const tray = h.parentElement; const h0 = tr.h; const maxH = ($('.wb')?.offsetHeight||600) - 160; document.body.style.cursor='row-resize';
    const move = ev=>{ tr.h = Math.max(160, Math.min(maxH, h0 - (ev.clientY - y0)/z)); tray.style.height = tr.h+'px'; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor=''; render(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
  else if (h.dataset.drag==='tsplit'){ const body = h.parentElement; const r = body.getBoundingClientRect(); const g = tr.tabs.find(x=>x.id===tr.active);
    const move = ev=>{ const p = g.dir==='row' ? (ev.clientX - r.left)/r.width*100 : (ev.clientY - r.top)/r.height*100; g.split = Math.max(22, Math.min(78, p)); body.style.setProperty('--tsplit', g.split+'%'); };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
  else { const slot = $('#lens'); const w0 = slot.offsetWidth; const main = $('.wb-top').offsetWidth; document.body.style.cursor='col-resize';
    const move = ev=>{ const w = Math.max(288, Math.min(main - 6 - 440, w0 - (ev.clientX - x0)/z)); slot.style.width = w+'px'; S.hilos.w = w; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor=''; render(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
}, true);
/* ——— Inicio: una portada que sirve ——— */
function renderHome(){
  const a = attention();
  const fil = a.filter(x=>x.proj==='filigranas-ide');
  const s = S.sessions.s24, draft = S.drafts.s24;
  const first = fil[0];
  const h1 = !a.length ? 'Todo está al día.' : fil.length>=2 ? `${['Dos','Tres','Cuatro','Cinco'][fil.length-2]||fil.length} decisiones te esperan en filigranas-ide.` : fil.length===1 ? 'Una decisión te espera en filigranas-ide.' : 'Nada te espera en filigranas-ide.';
  const byProj = {}; a.forEach(x=>{ (byProj[x.proj]=byProj[x.proj]||[]).push(x); });
  const arts = ARTIFACTS.slice(0,4);
  const running = Object.values(S.sessions).filter(x=>sessState(x)==='run').length;
  return `<div class="home3" data-scroll="home" data-backlit>
    <div class="h3-in">
      <header class="h3-hero">
        <div class="h3-text">
          <div class="home-date">Sábado, 28 de noviembre · 21:47 <span class="dotsep">·</span> ${running} ${running===1?'ejecución':'ejecuciones'} en curso</div>
          <h1>${h1}</h1>
          ${first ? `<button class="h3-first" data-act="${first.act}" data-id="${first.id}"><span class="sh">${stateShape(first.icon==='lock'?'perm':'done')}</span><span class="tx"><b>${esc(first.t)}</b><span>${esc(first.s)}</span></span><span class="go">Resolver ${icon('chev')}</span></button>` : ''}
        </div>
        <div class="h3-telar" aria-hidden="false">${telarSVG('home', 232, 196)}<span class="h3-cap">Telar de luz · v3</span></div>
      </header>
      <section class="h3-continue" aria-label="Continuar">
        <div class="cc-k">${stateShape(S.streams.s24?'run':'idle')} Última conversación · ${esc(s.last)}${draft?' · borrador sin enviar':''}</div>
        <div class="cc-row"><div class="cc-main"><div class="title">Validación de permisos</div>
          <div class="quote">«La ejecución en curso conserva el permiso con el que empezó, pero cualquier operación pendiente se invalida…»</div>
          <div class="row-meta"><span>filigranas-ide</span><span>${icon('branch')} ${esc(s.branch)}</span><span>${plogo('claude')} Opus 5.5</span></div></div>
          <button class="btn primary big" data-act="continue" data-fid="continue">Continuar <span class="kbd">↩</span></button></div>
      </section>
      <div class="h3-cols">
        <section class="home-block" aria-label="Decisiones por contexto">
          <div class="h-sect"><h2>Decisiones por contexto</h2><span class="meta num">${a.length}</span></div>
          ${Object.entries(byProj).map(([p,items])=>`<div class="grp-label">${esc(p)}</div>${items.map(x=>`
            <button class="drow" data-act="${x.act}" data-id="${x.id}">${stateShape(x.icon==='lock'?'perm':x.icon==='warn'?'fail':x.icon==='pause'?'pause':x.icon==='pr'?'block':'done')}<span class="tx"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></span>${icon('chev')}</button>`).join('')}`).join('') || `<p class="muted">Nada requiere tu intervención.</p>`}
        </section>
        <section class="home-block" aria-label="Proyectos recientes">
          <div class="h-sect"><h2>Proyectos</h2><span class="meta">por actividad</span></div>
          ${PROJECTS.concat(S.extraProjects).map(p=>`
            <div class="prow ${S._flashRow===p.id?'flash':''}" data-act="openproj" data-id="${p.id}" data-ctx="project" role="button" tabindex="0" aria-label="Abrir ${esc(p.name)}">
              <span class="pmark">${p.stale?stateShape('fail'):p.branch?icon('branch'):icon('folder')}</span>
              <span class="tx"><b>${esc(p.name)}</b><span class="mono">${esc(p.path)}</span></span>
              <span class="ps">${esc(p.state)}<i>${esc(p.last)}</i></span>
              <button class="ib" data-act="projrowmenu" data-id="${p.id}" aria-label="Acciones de ${esc(p.name)}">${icon('more')}</button>
            </div>`).join('')}
          <div class="home-actions"><button class="btn ghost sm" data-act="openfolder">${icon('folder')} Abrir carpeta…</button><button class="btn ghost sm" data-act="clone">${icon('branch')} Clonar…</button><button class="btn ghost sm" data-act="standalone">${icon('bench')} Conversación independiente</button></div>
        </section>
      </div>
      <section class="home-block" aria-label="Artefactos recientes">
        <div class="h-sect"><h2>Artefactos recientes</h2><span class="meta">abren en la lente con su versión</span></div>
        <div class="h3-arts">${arts.map(artCard).join('')}</div>
      </section>
    </div>
  </div>`;
}

/* ——— Ajustes: muestra de materiales con las dos apariencias ——— */
function matScene(th){
  return `<div class="ms th-${th} ${S.calma?'calma-ms':''}" aria-label="Muestra ${th==='light'?'Papel mineral':'Grafito'}">
    <div class="ms-rail"><i class="on"></i><i></i><i></i></div>
    <div class="ms-exp"><span class="ms-row sel">Validación de permisos</span><span class="ms-row">Cuotas desconocidas</span><span class="ms-row kid">Auditoría</span></div>
    <div class="ms-mesa"><div class="ms-chat"><span class="ms-u">¿Qué pasa si el PM baja de modo?</span><span class="ms-a"></span><span class="ms-a s"></span>
      <div class="ms-comp"><span>¿Qué hacemos?</span><span class="ms-b">${bobina({ctx:{used:72400,total:200000},provider:'claude'})}</span><span class="ms-send">${icon('up')}</span></div></div>
      <div class="ms-term"><span><b>dev</b> │ tests</span><span class="mono">❯ cargo test · 14 ok</span></div></div>
    <span class="ms-name">${th==='light'?'Papel mineral':'Grafito'}</span></div>`;
}
/* ——— Contraluz III · enlaces finales ——— */
function bodyClasses(){
  document.body.className = [S.calma?'calma':'', S.transp?'':'no-transp', S.semantic?'sem':'', S.grain?'':'no-grain', reduceMotion()?'reduce':'', winWidth()<1180?'tb-compact':'', winWidth()<900?'tb-tight':''].join(' ');
  document.documentElement.style.setProperty('--ts', 1);
  document.documentElement.style.setProperty('--row', ({compacta:'28px',normal:'32px',comoda:'38px'})[S.density]);
}
Object.assign(ACT, {
  cuaderno:()=>{ S.set.tramas = S.set.tramas ? 0 : 1; render(); },
  'cuaderno-next':()=>{ S.set.tramas = S.set.tramas % 3 + 1; render(); },
  closelens:()=>{ S.lens.open = false; S.lens.objectMode = false; if (S.hilos.back){ S.hilos.open = true; S.hilos.back = false; } S._focus = '#composer'; render(); },
  toolsmenu:el=>openMenu(el, [...Object.entries(TOOLS).map(([k,T])=>({l:T.n, i:T.i, d:T.d, check:S.lens.open&&S.lens.tool===k, disabled:k==='objeto'&&!S.lens.tabs.objeto.length, why:k==='objeto'&&!S.lens.tabs.objeto.length?'Abre un artefacto desde Hilos o la conversación':'', fn:()=>openTool(k)})), {sep:true},
    {l:'Hilos', i:'hilos', k:'⌘⇧H', check:S.hilos.open&&!S.lens.open, fn:()=>ACT.hilostoggle()},
    {l:trayOf(S.project).hidden?'Mostrar terminales':'Ocultar terminales', i:'termtray', k:'⌃`', fn:()=>ACT.traytoggle()},
    ...(S.lens.open?[{l:'Cerrar herramienta', k:'⌘J', fn:()=>ACT.closelens()}]:[]), {l:S.focusMode?'Salir de Concentración':'Concentración', k:'⌘⇧J', fn:()=>toggleFocus()}], {label:'Herramientas', w:300}),
});
startTicker();
/* ═══ Contraluz IV · Telar, instrumento y luz ═══
   Una sola identidad: grabado editorial + vidrio óptico + instrumento industrial + tejido generativo. */

S.atmos = S.atmos || 'viva';      // viva · quieta · apagada
S.hilos.w = null;

/* ——— Medallón de agente: moneda grabada con canto y trama ——— */
const AGENT_LETTER = {claude:'C', codex:'Cx', antigravity:'G'};
function medal(p, st, size){
  const z = size||22;
  return `<span class="medal provider-medal ${st?'m-'+st:''}" data-provider="${esc(p)}" style="--mz:${z}px" aria-hidden="true">${plogo(p)}${st==='run'?'<span class="m-orbit"></span>':''}</span>`;
}

/* ——— Distribución: el chat manda; Hilos mide ~312 px o se repliega en carrete ——— */
function layout(){
  const W = winWidth() - 48 - (narrow()?0:JUNTA);
  const hasExp = ['workbench','actividad','brain','ajustes'].includes(S.dest) && !S.focusMode;
  let expVisible = hasExp && !narrow();
  const wb = S.dest==='workbench' && !S.focusMode;
  const lensOpen = wb && S.lens.open;
  const hilosOpen = wb && !lensOpen && S.hilos.open;
  const slotOpen = lensOpen || hilosOpen;
  const minChat = 460, comfy = 600, div = 6, HW = Math.max(288, Math.min(S.hilos.w || 312, 380)), SLIM = 60;
  let mode = slotOpen ? 'parallel' : 'thread', slim = false;
  if (slotOpen){
    const need = lensOpen ? minChat + div + 340 : comfy + div + HW;
    if (expVisible && W - S.explorerW < need){ expVisible = false; S.autoFold = true; } else S.autoFold = false;
    if (lensOpen && W < minChat + div + 340) mode = 'object';
    if (hilosOpen && W < comfy + div + HW) { if (W >= minChat + div + SLIM) slim = true; else mode = 'object'; }
    if (lensOpen && S.lens.objectMode) mode = 'object';
    if (hilosOpen && S.hilos.object) { mode = 'object'; slim = false; }
  } else if (expVisible && S.dest==='brain'){
    const need = S.brain.view==='atlas' ? 1100 : 680;
    if (W - S.explorerW < need){ expVisible = false; S.autoFold = true; } else S.autoFold = false;
  }
  let overlay = false;
  const folded = hasExp && !expVisible && !narrow();
  if (folded && S.explorerOpenNarrow){ expVisible = true; overlay = true; }
  if (narrow() && hasExp){ expVisible = S.explorerOpenNarrow; overlay = expVisible; }
  const main = W - (expVisible && !overlay ? S.explorerW : 0);
  let lensW = 0;
  if (mode==='parallel'){
    if (lensOpen){ const def = Math.max(340, Math.min(620, Math.round((main - div) * 0.38))); lensW = Math.max(320, Math.min(S.lens.w || def, main - div - minChat)); }
    else lensW = slim ? SLIM : Math.max(288, Math.min(HW, main - div - comfy));
  }
  return {hasExp, expVisible, mode, lensW, main, overlay, folded, slim, slot: lensOpen?'lente':hilosOpen?'hilos':null};
}
function layoutFits(){ return winWidth()-48-JUNTA-(S._L.expVisible&&!S._L.overlay?S.explorerW:0) >= 460+346; }

function renderWbTop(L, s){
  const thread = renderThreadSurface(s, L);
  if (L.mode==='thread') return thread;
  const slotHtml = L.slot==='hilos' ? (L.slim ? renderHilosSlim() : renderHilos()) : renderLens();
  if (L.mode==='object') return `<div class="lens slot object s-${L.slot}" id="lens"><div class="return-bar"><button class="btn sm ghost" data-act="${L.slot==='hilos'?'hilosreturn':'returnthread'}">${icon('chevl')} Volver a la conversación</button><span class="rb-t">${esc(s?s.title:'')}</span></div>${slotHtml}</div>`;
  return `${thread}<div class="divider" data-drag="${L.slot==='hilos'&&!L.slim?'hilos':L.slot==='hilos'?'':'lens'}" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Dividir conversación y ${L.slot==='hilos'?'Hilos':'herramienta'}" aria-valuenow="${L.lensW}"></div><div class="lens slot s-${L.slot} ${L.slim?'slim':''} ${S._lensAnim?'anim-in':''}" style="width:${L.lensW}px;flex:none" id="lens">${slotHtml}</div>`;
}

/* Carrete: Hilos replegado a una columna de bobinas cuando el chat lo necesita */
function renderHilosSlim(){
  const pid = S.project; const roots = hiloRoots(pid);
  const order = roots.slice().sort((a,b)=>PRIO[hiloGroup(a)]-PRIO[hiloGroup(b)]);
  return `<div class="hilos-slim" aria-label="Hilos replegados">
    <button class="ib hs-key" data-act="hobject" aria-label="Abrir Hilos completos" title="Abrir Hilos">${icon('hilos')}</button>
    <span class="hs-rule" aria-hidden="true"></span>
    ${order.map(r=>{ const lead = hiloLead(r); const st = sessState(lead); const g = hiloGroup(r);
      return `<button class="hs-spool g-${g} ${S.session===r.id?'here':''}" data-act="session" data-id="${r.id}" title="${esc(r.title)} · ${esc(hiloVerb(lead))}" aria-label="${esc(r.title)} · ${esc(hiloVerb(lead))}">${medal(lead.provider, st==='run'?'run':null, 24)}<span class="hs-st">${stateShape(st)}</span></button>`; }).join('')}
    <span class="grow"></span>
    <button class="ib hs-key" data-act="hnew" aria-label="Nuevo hilo" title="Nuevo hilo">${icon('plus')}</button>
  </div>`;
}
const _hnew0 = ACT.hnew;
ACT.hnew = el => { if (S._L && S._L.slim){ S.hilos.object = true; } _hnew0(el); };

/* ——— Conversación: cabecera de agente con medallón y lanzadera ——— */
function agentHead(b, s){
  const ss = S.sessions[b.who] || s;
  const name = ss.kind==='pm' ? 'Project Manager' : prov(ss).name;
  const sub = ss.kind==='pm' ? `${prov(ss).name} · ${modelName(ss)}` : `${modelName(ss)} · sesión directa`;
  return `<div class="a-head">${medal(ss.provider, b.streaming?'run':null, 24)}<b>${name}</b><span>${esc(sub)}</span><span class="a-dot">·</span><span class="num">${esc(b.time)}</span>${b.streaming?'<span class="a-weave" aria-label="Escribiendo"><i></i><i></i><i></i><i></i><i></i></span>':''}</div>`;
}
/* Código: plancha grabada con numeración y canto */
const _renderPart0 = renderPart;
renderPart = function(p, key, s){
  if (p.code){
    const lines = p.code.src.split('\n');
    const lang = (p.code.name.split('.').pop()||'').toLowerCase();
    return `<figure class="code plate"><figcaption class="code-h"><span class="c-file">${icon('file')}<b>${esc(p.code.name)}</b></span><span class="c-lang">${esc({rs:'Rust',ts:'TypeScript',tsx:'TSX',js:'JavaScript'}[lang]||lang)}</span><span class="c-lines num">${lines.length} líneas</span><span class="grow"></span><button class="key sm" data-act="copy" data-copy="code" aria-label="Copiar código">${icon('copy')}<span>Copiar</span></button></figcaption>
      <div class="c-body"><ol class="c-gut" aria-hidden="true">${lines.map((_,i)=>`<li>${i+1}</li>`).join('')}</ol><pre>${p.code.src}</pre></div></figure>`;
  }
  return _renderPart0(p, key, s);
};

/* ——— Compositor como instrumento: placa de lectura + consola de mandos ——— */
function renderComposer(s){
  const p = proj(); const busy = !!S.streams[s.id];
  const draft = S.drafts[s.id] || '';
  const chips = S.chipsBy[s.id] || [];
  const down = s.provider==='claude' && S.sim.claudeDown;
  const limited = s.requested && MODE_RANK[s.requested] > MODE_RANK[s.mode];
  const sugg = !draft && S.sugg[s.id] && !busy;
  const imp = S.improve[s.id];
  const q = S.queue[s.id]||[];
  let notice = '';
  if (down) notice = `${icon('warn')} Claude no está conectado. <button class="lnk" data-act="go" data-dest="ajustes" data-cat="proveedores">Configurar</button>`;
  else if (limited) notice = `${icon('shield')} Esta sesión queda limitada por el permiso del PM.`;
  else if (s.historyError==='loading') notice = `Cargando historial… el borrador sigue editable.`;
  const P = prov(s); const efforts = P.efforts; const eff = efforts ? (s.effort||'Medio') : null;
  const ei = efforts ? Math.max(0, efforts.indexOf(eff)) : 0;
  const pct = s.ctx ? Math.round(s.ctx.used/s.ctx.total*100) : null;
  return `<div class="composer-zone"><div class="composer-inner">
    ${q.length?`<div class="ctx-line">${icon('queue')} En cola · ${q.length} ${q.length>1?'mensajes':'mensaje'} para ${P.name} en esta sesión <button class="lnk" data-act="unqueue">Retirar</button></div>`:''}
    <div class="ctx-line">${notice ? `<span class="ctx-n">${notice}</span>` : `<span class="ctx-path"><b>${esc(p.name)}</b>${(s.branch||p.branch)?`<i>/</i>${icon('branch')}${esc(s.branch||p.branch)}`:''}${s.wt?`<i>·</i>${esc(s.wt)}`:''}</span>`}</div>
    <div class="composer inst ${busy?'busy':''}" id="composer-box">
      <span class="c-screw tl" aria-hidden="true"></span><span class="c-screw tr" aria-hidden="true"></span>
      ${chips.length?`<div class="chips">${chips.map((c,i)=>`<span class="chip ${c.isNew?'new':''}" title="${esc(c.full||c.label)}">${icon(c.icon||'file')}<span>${esc(c.label)}</span><button data-act="rmchip" data-i="${i}" aria-label="Quitar referencia ${esc(c.label)}">${icon('x')}</button></span>`).join('')}</div>`:''}
      <div class="ta-wrap">
        <textarea id="composer" data-fid="composer" rows="1" aria-label="Mensaje para ${esc(s.kind==='pm'?'Project Manager':P.name)}" placeholder="${sugg?'':busy?'Escribe para encolar o interrumpir…':s.kind==='pm'?'Describe un objetivo…':'Escribe una instrucción · @ para referenciar · / para comandos'}">${esc(draft)}</textarea>
        ${sugg?`<div class="ta-ghost" id="ghost">${esc(S.sugg[s.id])}<span class="tabhint">Tab</span></div>`:''}
      </div>
      ${sugg?`<div class="sugg-bar"><span>Sugerencia local · no se envía sola</span><button class="lnk" data-act="usesugg">Usar sugerencia</button><button class="lnk" data-act="dropsugg">Descartar</button></div>`:''}
      ${imp?renderImprove(s, imp):''}
      <div class="cdeck">
        <button class="key" data-act="plusmenu" aria-label="Añadir" aria-haspopup="menu" title="Adjuntar, referenciar o mejorar">${icon('plus')}</button>
        <button class="key wide" data-act="agentmenu" aria-haspopup="menu" aria-label="Modo de trabajo: ${s.kind==='pm'?'Project Manager':'sesión directa'}" title="${s.kind==='pm'?'Project Manager':'Sesión directa'}"><span class="k-led ${s.kind==='pm'?'':'on'}"></span><span class="cl-agent">${s.kind==='pm'?'PM':'Directa'}</span>${icon('chevd')}</button>
        <button class="key wide dialkey" data-act="modelmenu" aria-haspopup="menu" ${down?'style="text-decoration:line-through"':''} title="Proveedor y modelo">${medal(s.provider, busy?'run':null, 20)}<span class="cl-model">${esc(modelName(s))}</span>${icon('chevd')}</button>
        ${efforts?`<div class="detent" role="radiogroup" aria-label="Esfuerzo" style="--n:${efforts.length};--i:${ei}">
          <span class="d-track" aria-hidden="true"><span class="d-thumb"></span></span>
          ${efforts.map((e,i)=>`<button role="radio" aria-checked="${e===eff}" tabindex="${e===eff?0:-1}" class="d-stop ${e===eff?'on':''}" data-act="effort" data-k="effort" data-v="${esc(e)}" aria-label="Esfuerzo ${esc(e.toLowerCase())}" title="Esfuerzo ${esc(e.toLowerCase())}"><i></i><span>${esc(e==='Máximo'?'Máx':e)}</span></button>`).join('')}
        </div>
        <button class="key eff-c" data-act="effortcycle" aria-label="Esfuerzo: ${esc(eff.toLowerCase())}. Cambiar" title="Esfuerzo · ${esc(eff)} · ←/→ para cambiar"><span class="eff-k">Esf.</span><b>${esc(eff==='Máximo'?'Máx':eff)}</b></button>`:''}
        <span class="grow"></span>
        <span class="grille ${busy?'live':''}" aria-hidden="true">${'<i></i>'.repeat(15)}</span>
        <button class="key gauge" data-act="bobina" aria-label="Contexto: ${pct!=null?pct+' %':'no disponible'}" title="Contexto de la sesión">${bobina(s)}</button>
        <button class="key perm-eff ${limited?'limited':''}" data-act="permmenu" aria-haspopup="menu" aria-label="Permiso efectivo: ${esc(s.mode)}${limited?'. Solicitado: '+esc(s.requested)+', limitado por el PM':''}" title="Permiso efectivo · ${esc(s.mode)}${limited?' · solicitado '+esc(s.requested):''}">${icon('shield')}<span class="cl-mode"><span class="lg">${esc(s.mode)}</span><span class="sm">${esc(MODE_SHORT[s.mode]||s.mode)}</span></span>${limited?'<span class="lim" aria-hidden="true">↓</span>':''}</button>
        ${busy ? ((draft.trim()||chips.some(c=>c.attachment))?`<button class="key" data-act="send">Encolar</button>`:'')+`<button class="send stop" data-act="stop" aria-label="Detener ejecución" title="Detener">${icon('stop')}</button>`
          : `<button class="send" data-act="send" id="sendbtn" aria-label="Enviar · Intro" title="Enviar · ↩" ${(draft.trim()||chips.some(c=>c.attachment))&&!down?'':'disabled'}>${icon('up')}</button>`}
      </div>
    </div>
    ${S.sendErr[s.id]?`<div class="composer-err" role="alert">${icon('warn')} No se pudo enviar este mensaje. El borrador se ha conservado. <button class="lnk" data-act="send">Reintentar</button></div>`:''}
  </div></div>`;
}
const MODE_SHORT = {'Solo lectura':'Lectura','Con autorización':'Autoriz.','Editar automáticamente':'Auto','Control total':'Total'};
ACT.effortcycle = (el, e, dir=1) => { const s = sess(); const P = prov(s); if (!P.efforts) return; const i = P.efforts.indexOf(s.effort||'Medio'); s.effort = P.efforts[(i + dir + P.efforts.length) % P.efforts.length]; S._focus = '[data-act="effortcycle"]'; render(); };
ACT.effort = el => { const s = sess(); if (!s) return; s.effort = el.dataset.v; S._focus = `.detent [data-v="${el.dataset.v}"]`; render(); };

/* ——— Atmósfera: telar generativo detrás del vidrio ———
   Se dibuja una vez por tamaño y tema. Solo las lanzaderas se mueven, una por ejecución real en curso. */
const WEAVE = {seed: 7, threads: [], raf: 0, last: 0, shuttles: []};
function rng(seed){ let s = seed>>>0; return ()=>{ s = (s*1664525 + 1013904223)>>>0; return s/4294967296; }; }
function isDark(){ const t = document.documentElement.dataset.theme; return t ? t==='dark' : matchMedia('(prefers-color-scheme: dark)').matches; }
function weaveThreads(w, h){
  const r = rng(WEAVE.seed); const out = []; const n = 13;
  for (let k=0;k<n;k++){
    const y0 = h*(0.12 + 0.8*k/n) + (r()-.5)*40; const amp = 18 + r()*46; const f = 0.0012 + r()*0.0024; const ph = r()*6.28; const tilt = (r()-.5)*0.18;
    out.push(x => y0 + Math.sin(x*f + ph)*amp + Math.sin(x*f*2.7 + ph*1.7)*amp*0.28 + (x-w/2)*tilt);
  }
  return out;
}
function drawWeave(){
  const c = $('#weave'); if (!c) return;
  const off = S.atmos==='apagada' || S.calma;
  document.body.classList.toggle('atmos-off', off);
  if (off) return;
  const dpr = Math.min(2, devicePixelRatio||1); const w = innerWidth, h = innerHeight;
  c.width = w*dpr; c.height = h*dpr; c.style.width = w+'px'; c.style.height = h+'px';
  const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,w,h);
  const dark = isDark();
  const ink = dark ? '236,232,226' : '38,36,33';
  // Urdimbre: líneas verticales finas, apenas onduladas
  g.lineWidth = .6;
  for (let x = 6; x < w; x += 12){
    g.strokeStyle = `rgba(${ink},${dark?.05:.05})`;
    g.beginPath(); for (let y=0; y<=h; y+=24){ const xx = x + Math.sin(y*0.01 + x*0.03)*1.2; y? g.lineTo(xx,y) : g.moveTo(xx,y); } g.stroke();
  }
  // Semitono: campo de luz desde arriba a la izquierda, más denso hacia la sombra
  const step = 7;
  for (let y = step/2; y < h; y += step){ for (let x = step/2; x < w; x += step){
    const d = Math.hypot(x/w, y/h*0.9);
    const shade = Math.max(0, d - 0.55) * 1.7; if (shade <= 0.02) continue;
    const rr = Math.min(2.3, shade*2.2) * (0.85 + 0.15*Math.sin(x*0.07)*Math.cos(y*0.05));
    g.fillStyle = `rgba(${ink},${dark?.14:.13})`; g.beginPath(); g.arc(x, y, rr, 0, 6.283); g.fill();
  } }
  // Trama: hilos que pasan por encima y por debajo de la urdimbre
  WEAVE.threads = weaveThreads(w, h);
  WEAVE.threads.forEach((fy, k)=>{
    const strong = k%3===1;
    for (let x0 = -12; x0 < w+12; x0 += 24){
      const over = ((Math.floor(x0/24) + k) % 2) === 0;
      g.beginPath(); for (let x=x0; x<=x0+(over?24:20); x+=3){ const y = fy(x); x===x0? g.moveTo(x,y) : g.lineTo(x,y); }
      // sombra de contacto del hilo
      g.strokeStyle = `rgba(0,0,0,${dark?.35:.08})`; g.lineWidth = strong?2.6:1.8; g.save(); g.translate(.8,1.4); g.stroke(); g.restore();
      g.strokeStyle = `rgba(${ink},${over?(dark?(strong?.55:.30):(strong?.55:.30)):(dark?.12:.12)})`; g.lineWidth = strong?1.5:1; g.stroke();
      if (over && strong){ g.strokeStyle = `rgba(255,255,255,${dark?.10:.55})`; g.lineWidth=.5; g.save(); g.translate(-.4,-.6); g.stroke(); g.restore(); }
    }
  });
  // Nudos donde se cruzan dos hilos fuertes
  for (let x = 40; x < w; x += 9){ const a = WEAVE.threads[1](x), b = WEAVE.threads[4](x); if (Math.abs(a-b) < 1.2){ g.fillStyle = `rgba(${ink},${dark?.55:.6})`; g.beginPath(); g.arc(x, a, 2.4, 0, 6.283); g.fill(); x += 60; } }
  startShuttles();
}
function startShuttles(){
  const c = $('#shuttle'); if (!c) return;
  const dpr = Math.min(2, devicePixelRatio||1); const w = innerWidth, h = innerHeight;
  c.width = w*dpr; c.height = h*dpr; c.style.width = w+'px'; c.style.height = h+'px';
  cancelAnimationFrame(WEAVE.raf);
  const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,w,h);
  const running = Object.values(S.sessions).filter(x=>sessState(x)==='run').length;
  if (S.atmos!=='viva' || S.calma || reduceMotion() || !running) return;
  WEAVE.shuttles = Array.from({length: Math.min(running,4)}, (_,i)=>({k:[1,4,7,2][i], x: (i*0.31)*w, v: 0.022 + i*0.006}));
  const dark = isDark();
  const tick = t => {
    if (document.hidden){ WEAVE.raf = requestAnimationFrame(tick); return; }
    if (t - WEAVE.last < 50){ WEAVE.raf = requestAnimationFrame(tick); return; }   // ~20 fps: suficiente y discreto
    const dt = Math.min(80, t - (WEAVE.last||t)); WEAVE.last = t;
    g.clearRect(0,0,w,h);
    WEAVE.shuttles.forEach(sh=>{ sh.x += sh.v*dt; if (sh.x > w+60) sh.x = -60; const f = WEAVE.threads[sh.k]; if (!f) return;
      // estela: el hilo se ilumina detrás de la lanzadera
      const grad = g.createLinearGradient(sh.x-140, 0, sh.x, 0);
      grad.addColorStop(0, `rgba(${dark?'255,250,240':'255,255,255'},0)`); grad.addColorStop(1, `rgba(${dark?'255,250,240,.45':'255,255,255,.95'})`);
      g.strokeStyle = grad; g.lineWidth = 1.6; g.beginPath(); for (let x = sh.x-140; x <= sh.x; x += 4){ const y = f(x); x===sh.x-140? g.moveTo(x,y):g.lineTo(x,y); } g.stroke();
      const y = f(sh.x); g.fillStyle = dark ? 'rgba(255,250,240,.8)' : 'rgba(35,33,30,.7)'; g.beginPath(); g.ellipse(sh.x, y, 4.5, 1.8, Math.atan2(f(sh.x+2)-y, 2), 0, 6.283); g.fill();
    });
    WEAVE.raf = requestAnimationFrame(tick);
  };
  WEAVE.raf = requestAnimationFrame(tick);
}
(function mountWeave(){
  const desk = $('#desk'); if (!desk || $('#weave')) return;
  desk.insertAdjacentHTML('afterbegin', '<canvas id="weave" aria-hidden="true"></canvas><canvas id="shuttle" aria-hidden="true"></canvas>');
  let rt; addEventListener('resize', ()=>{ clearTimeout(rt); rt = setTimeout(drawWeave, 120); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', drawWeave);
})();
// Redibujar solo cuando cambian tema, atmósfera o el número de ejecuciones
const __pr15 = postRender;
postRender = function(){
  __pr15();
  const key = [document.documentElement.dataset.theme||'', S.atmos, S.calma, Object.values(S.sessions).filter(x=>sessState(x)==='run').length, innerWidth, innerHeight].join('|');
  if (key !== WEAVE.key){ WEAVE.key = key; drawWeave(); }
  // Transición de sesión: lanzadera que cruza la mesa
  if (S._sessSweep){ const m = $('.mesa'); if (m && !reduceMotion() && !S.calma){ m.classList.remove('sweep'); void m.offsetWidth; m.classList.add('sweep'); } S._sessSweep = false; }
};
const _selectSession15 = selectSession;
selectSession = function(...a){ if (a[0] !== S.session) S._sessSweep = true; return _selectSession15.apply(this, a); };

/* Textura del marco: tejido fino de lino + tres hilos guía que recorren la periferia de la ventana.
   Se genera una vez por tamaño y tema y se aplica como fondo del vidrio; la mesa de lectura la tapa. */
function drawFrameTex(){
  const root = document.documentElement;
  if (S.atmos==='apagada' || S.calma){ root.style.removeProperty('--frame-tex'); return; }
  const w = Math.round(innerWidth - (S.zoomed?0:28)), h = Math.round(innerHeight - (S.zoomed?0:28));
  if (w < 200 || h < 200) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const dark = isDark(); const ink = dark ? '240,236,230' : '40,37,33'; const r = rng(WEAVE.seed*13+5);
  // Lino: cuadritos alternos, casi invisibles
  for (let y = 0; y < h; y += 4) for (let x = (y/4)%2?2:0; x < w; x += 4){ g.fillStyle = `rgba(${ink},${dark?.022:.03})`; g.fillRect(x, y, 2, 1); }
  // Hilos guía: orillos del tejido. Uno recorre el canto superior, otro el inferior y otro baja por el borde del rail.
  const P = [
    t => [t*w, 6 + Math.sin(t*9)*2.2],
    t => [t*w, h - 5 + Math.sin(t*11 + 1.3)*1.8],
    t => [6 + Math.sin(t*14)*2, t*h],
  ];
  P.forEach((f, k)=>{ const N = k===2 ? Math.round(h/18) : Math.round(w/18);
    for (let i = 0; i < N; i++){ const over = (i+k)%2===0;
      g.beginPath(); for (let j = 0; j <= 9; j++){ const [x,y] = f((i + j/9)/N); j ? g.lineTo(x,y) : g.moveTo(x,y); }
      if (over){ g.strokeStyle = `rgba(0,0,0,${dark?.5:.12})`; g.lineWidth = 2.6; g.save(); g.translate(.7,1.3); g.stroke(); g.restore(); }
      g.strokeStyle = `rgba(${ink},${over ? (dark?.42:.42) : (dark?.12:.12)})`; g.lineWidth = over?1.4:1; g.stroke();
      if (over && !dark){ g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = .5; g.save(); g.translate(-.3,-.6); g.stroke(); g.restore(); }
    } });
  // Nudo en la esquina donde se encuentran los orillos
  g.fillStyle = `rgba(${ink},${dark?.75:.8})`; g.beginPath(); g.arc(7, 7, 3, 0, 6.283); g.fill();
  g.strokeStyle = `rgba(${ink},${dark?.5:.5})`; g.lineWidth = .8; g.beginPath(); g.moveTo(7,7); g.quadraticCurveTo(16, 18, 12, 26); g.moveTo(7,7); g.quadraticCurveTo(20, 12, 27, 15); g.stroke();
  // Semitono: sombra que se acumula abajo a la izquierda del marco (bajo el rail) y arriba a la derecha
  const dots = (cx, cy, rad, a) => { for (let y = cy-rad; y < cy+rad; y += 6) for (let x = cx-rad; x < cx+rad; x += 6){ const d = Math.hypot(x-cx, y-cy)/rad; if (d>1||x<0||y<0||x>w||y>h) continue; const rr = (1-d)*1.7; if (rr<.3) continue; g.fillStyle = `rgba(${ink},${a})`; g.beginPath(); g.arc(x + ((y/6|0)%2?3:0), y, rr, 0, 6.283); g.fill(); } };
  dots(0, h, 260, dark?.16:.14); dots(w, 0, 200, dark?.12:.10);
  root.style.setProperty('--frame-tex', `url(${c.toDataURL('image/png')})`);
}
const __pr15b = postRender;
postRender = function(){ __pr15b(); const k = [document.documentElement.dataset.theme||'', S.atmos, S.calma, S.grain, S.ts, innerWidth, innerHeight, S.zoomed, WEAVE.seed].join('|'); if (k!==WEAVE.fkey){ WEAVE.fkey = k; drawFrameTex(); } };
/* ═══ Actividad · Flujo: el trabajo como un tejido legible ═══
   Filas = quién trabaja (tú, cada agente, Git). Eje = la hora real. Hilos = dependencias.
   Nada decorativo: cada trazo es una tarea, un intento, un commit, una revisión o una espera. */
S.act.rep = 'flujo'; S.act.fsel = null;

const FLOW_T0 = -4, FLOW_T1 = 152; // minutos desde las 20:00 (19:56 → 22:32)
const NOW_MIN = 107;                // 21:47
const FLOW_LANES = [
  {id:'tu', n:'Tú', r:'Decisiones', y:64, you:true},
  {id:'sonnet', n:'Claude · Sonnet 5.5', r:'Auditor · Verificador', y:118, p:'claude'},
  {id:'opus', n:'Claude · Opus 5.5', r:'Implementador', y:172, p:'claude'},
  {id:'codex', n:'Codex · gpt-5-codex', r:'Verificador · Implementador', y:226, p:'codex'},
  {id:'ag', n:'Antigravity · Gemini 3 Pro', r:'Auditor', y:280, p:'antigravity'},
  {id:'larry', n:'Larry · Haiku 5.5', r:'Entrega', y:334, p:'claude'},
  {id:'main', n:'main', r:'2cce893 → 7a1d0e4', y:414, git:true},
  {id:'fix', n:'fix/permisos-hijas', r:'PR #131', y:462, git:true},
  {id:'ci', n:'CI', r:'4 comprobaciones', y:510, git:true},
];
const LANE = Object.fromEntries(FLOW_LANES.map(l=>[l.id,l]));
const FLOW_TASKS = {
  'T-10':{lane:'sonnet', a:-2, b:10, from:'27 nov', label:'Inventario'},
  'T-11':{lane:'sonnet', a:20, b:38},
  'T-12':{lane:'opus', a:34, b:46, tries:[[38,'#47','fail'],[43,'#48','ok']]},
  'T-14':{lane:'codex', a:41, b:44, wait:true},
  'T-16':{lane:'codex', a:104, b:NOW_MIN, live:true},
  'T-13':{lane:'ag', a:116, b:132, ghost:true},
  'T-15':{lane:'larry', a:134, b:148, ghost:true},
};
const FLOW_COMMITS = [
  {sha:'2cce893', lane:'main', t:-2, edge:true}, {sha:'7a1d0e4', lane:'main', t:20},
  {sha:'3b9f1a2', lane:'fix', t:35, task:'T-11'}, {sha:'51d7e3b', lane:'fix', t:37, task:'T-12', try:'#47'}, {sha:'a1c4e07', lane:'fix', t:46, task:'T-12', try:'#48'},
];
const FLOW_CI = [['linux','ok',50],['macos','ok',58],['lint','ok',66],['windows','run',74]];

function fx(m){ return 196 + (m - FLOW_T0) * (980 - 196) / (FLOW_T1 - FLOW_T0); }
function fmtMin(m){ const h = 20 + Math.floor(m/60), mm = ((m%60)+60)%60; return `${m<0?19:h}:${String(m<0?60+m:mm).padStart(2,'0')}`; }

function flowShape(st, x, y, r=5){
  // Las mismas formas de estado que el resto de la app, dibujadas en el lienzo
  if (st==='run') return `<path class="fs fs-run" d="M${x+r} ${y}A${r} ${r} 0 1 1 ${x} ${y-r}"/>`;
  if (st==='perm') return `<path class="fs fs-perm" d="M${x} ${y-r-1}L${x+r+1} ${y}L${x} ${y+r+1}L${x-r-1} ${y}Z"/><path class="fs-sign" d="M${x} ${y-2.4}v2.6M${x} ${y+2}v.1"/>`;
  if (st==='block') return `<circle class="fs" cx="${x}" cy="${y}" r="${r}"/><path class="fs" d="M${x-r-1} ${y+r+1}L${x+r+1} ${y-r-1}"/>`;
  if (st==='done') return `<circle class="fs fs-done" cx="${x}" cy="${y}" r="${r-1}"/>`;
  if (st==='fail') return `<path class="fs" d="M${x-r+1} ${y-r+1}l${2*r-2} ${2*r-2}M${x+r-1} ${y-r+1}l${-2*r+2} ${2*r-2}"/>`;
  if (st==='pause') return `<path class="fs" d="M${x-2} ${y-r}v${2*r}M${x+2} ${y-r}v${2*r}"/>`;
  return `<circle class="fs" cx="${x}" cy="${y}" r="${r}"/>`;
}
const T_SHAPE = t => ({'Aceptada':'done','Entregada':'done','Pendiente de revisión':'perm','Esperando permiso':'perm','Ejecutando':'run','Bloqueada':'block','En cola':'idle','Pausada':'pause','Preparada':'idle'}[t.state]||'idle');

function renderFlow(){
  const A = S.act; const sel = A.fsel ? null : A.sel; const calm = S.calma || reduceMotion();
  const t12 = task('T-12'), t14 = task('T-14'), t16 = task('T-16'), t13 = task('T-13');
  const ft = id => { const f = FLOW_TASKS[id], t = task(id); const st = t.state;
    // El estado real reescribe la geometría: aceptar T-12 libera a T-13; pausar T-16 detiene su barra
    if (id==='T-13' && st==='Ejecutando') return {...f, a:NOW_MIN, b:NOW_MIN+14, ghost:false, live:true};
    if (id==='T-13' && st==='Preparada') return {...f, a:NOW_MIN+3, b:NOW_MIN+18};
    if (id==='T-16' && st==='Pausada') return {...f, live:false, paused:true};
    if (id==='T-14' && st==='Pendiente de revisión') return {...f, b:52, wait:false};
    return f; };
  const rel = new Set(sel ? [sel, ...task(sel).deps, ...S.tasks.filter(t=>t.deps.includes(sel)).map(t=>t.id)] : []);
  let svg = '';
  // Retícula horaria
  for (let m = 0; m <= 150; m += 10){ const x = fx(m); const hour = m%60===0;
    svg += `<line class="f-grid ${hour?'h':''}" x1="${x}" x2="${x}" y1="36" y2="536"/>${m%30===0?`<text class="f-tick" x="${x}" y="26" text-anchor="middle">${fmtMin(m)}</text>`:''}`; }
  // Filas
  FLOW_LANES.forEach(l=>{
    svg += `<line class="f-lane ${l.git?'git':''}" x1="196" x2="980" y1="${l.y}" y2="${l.y}"/>`;
    const med = l.you ? `<circle class="f-you" cx="22" cy="${l.y}" r="10"/><text class="f-you-t" x="22" y="${l.y+3.6}" text-anchor="middle">Tú</text>`
      : l.git ? `<g class="f-gitic" transform="translate(13 ${l.y-9})"><circle cx="9" cy="9" r="9"/><path d="M6 4.5v9M6 6.5a6 4 0 0 0 6 4M12 6.5v4" /></g>`
      : `<g class="f-med"><circle cx="22" cy="${l.y}" r="10"/><circle class="f-med-h" cx="22" cy="${l.y}" r="10" fill="url(#hatch)"/><text x="22" y="${l.y+3.8}" text-anchor="middle">${esc(AGENT_LETTER[l.p]||'·')}</text></g>`;
    svg += `${med}<text class="f-ln" x="40" y="${l.y-2}">${esc(l.n)}</text><text class="f-lr" x="40" y="${l.y+12}">${esc(l.r)}</text>`;
  });
  svg += `<text class="f-band" x="40" y="${LANE.main.y-30}">ENTREGA · GIT</text><line class="f-band-l" x1="40" x2="980" y1="${LANE.main.y-24}" y2="${LANE.main.y-24}"/>`;
  // Futuro: lo que todavía no ha pasado se dibuja a lápiz
  svg += `<rect class="f-future" x="${fx(NOW_MIN)}" y="36" width="${980-fx(NOW_MIN)}" height="500"/>`;
  // Dependencias: hilos entre el final del requisito y el inicio de quien espera
  S.tasks.forEach(t=>t.deps.forEach(d=>{ const a = ft(d), b = ft(t.id); const la = LANE[a.lane], lb = LANE[b.lane];
    const x1 = fx(a.b), y1 = la.y, x2 = fx(b.a), y2 = lb.y; const mid = Math.max(18, (x2-x1)*.5);
    const hl = sel && (t.id===sel || d===sel); const waiting = ['Bloqueada','En cola'].includes(t.state);
    svg += `<path class="f-dep ${hl?'hl':''} ${sel&&!hl?'dim':''} ${waiting?'wait':''}" d="M${x1} ${y1}C${x1+mid} ${y1},${x2-mid} ${y2},${x2} ${y2}"/>`; }));
  // Tareas
  Object.keys(FLOW_TASKS).forEach(id=>{ const t = task(id); const f = ft(id); const l = LANE[f.lane]; const st = T_SHAPE(t);
    const x1 = fx(f.a), x2 = Math.max(fx(f.b), x1+16), y = l.y; const on = sel===id; const dim = sel && !rel.has(id);
    const label = f.label || t.title; const short = label.length>28 ? label.slice(0,27)+'…' : label; const lx = Math.min(x1, 992 - (31 + short.length*6.6));
    svg += `<g class="f-task ${on?'sel':''} ${dim?'dim':''} ${f.ghost?'ghost':''} ${f.live?'live':''} fst-${st}" data-act="fseltask" data-id="${id}" role="button" tabindex="0" aria-label="${id} ${esc(t.title)} · ${esc(t.state)}">
      <rect class="f-hit" x="${x1-8}" y="${y-24}" width="${Math.max(x2-x1+16, 150)}" height="40"/>
      <rect class="f-bar-s" x="${x1+1}" y="${y-4}" width="${x2-x1}" height="10" rx="5"/>
      <rect class="f-bar" x="${x1}" y="${y-5}" width="${x2-x1}" height="10" rx="5"/>
      ${f.live && !calm ? `<rect class="f-bar-run" x="${x1}" y="${y-5}" width="${x2-x1}" height="10" rx="5" fill="url(#runhatch)"/>` : ''}
      <path class="f-bar-lit" d="M${x1+5} ${y-4.2}H${x2-5}"/>
      ${f.wait||(['Pendiente de revisión','Esperando permiso'].includes(t.state)&&!f.ghost) ? `<path class="f-wait" d="M${x2+3} ${y}H${fx(NOW_MIN)-9}"/>${flowShape('perm', fx(NOW_MIN), y, 5)}` : ''}
      ${f.paused ? flowShape('pause', x2+10, y, 5) : ''}
      ${(f.tries||[]).map(([m,n,k])=>`<g class="f-try ${k}"><line x1="${fx(m)}" x2="${fx(m)}" y1="${y-8}" y2="${y+8}"/><text x="${fx(m)}" y="${y+20}" text-anchor="middle">${n}</text></g>`).join('')}
      <text class="f-tid" x="${lx}" y="${y-11}">${id}</text><text class="f-tt" x="${lx+31}" y="${y-11}">${esc(short)}</text>
      ${f.from?`<text class="f-from" x="${x1}" y="${y+19}">desde ${esc(f.from)}</text>`:''}
    </g>`; });
  // Tus decisiones: cada una es un rombo en tu fila unido por un hilo vertical a lo que decide
  const dec = [{t:38.5, id:'T-11', st:'done', l:'Aceptaste T-11'}];
  if (t12.state==='Pendiente de revisión') dec.push({t:NOW_MIN, id:'T-12', st:'perm', l:'Revisar T-12', left:true}); else if (t12.state==='Aceptada') dec.push({t:NOW_MIN-1, id:'T-12', st:'done', l:'Aceptaste T-12'});
  if (t14.state==='Esperando permiso') dec.push({t:NOW_MIN+5, id:'T-14', st:'perm', l:'Permiso T-14'});
  dec.forEach(d=>{ const x = fx(d.t), ly = LANE[FLOW_TASKS[d.id].lane].y; const pending = d.st==='perm';
    svg += `<g class="f-dec ${pending?'pending':''}" data-act="fseltask" data-id="${d.id}" role="button" tabindex="0" aria-label="${esc(d.l)}"><line class="f-dec-l" x1="${x}" x2="${pending?fx(NOW_MIN):x}" y1="${LANE.tu.y+7}" y2="${ly-7}"/>${flowShape(d.st, x, LANE.tu.y, 6)}<text x="${d.left?x-11:x+11}" y="${LANE.tu.y+4}" text-anchor="${d.left?'end':'start'}">${esc(d.l)}</text></g>`; });
  // Git: ramas, commits, PR e integración en el mismo trazo
  const fork = fx(-2);
  svg += `<path class="f-branch" d="M${fx(-2)} ${LANE.main.y}H${fx(150)}"/><path class="f-branch" d="M${fork} ${LANE.main.y}C${fork+30} ${LANE.main.y},${fx(30)-30} ${LANE.fix.y},${fx(30)} ${LANE.fix.y}H${fx(A.merged?NOW_MIN:NOW_MIN)}"/>`;
  FLOW_COMMITS.forEach((c,ci)=>{ const x = fx(c.t), y = LANE[c.lane].y; const on = A.fsel==='c:'+c.sha;
    if (c.task){ const tl = LANE[FLOW_TASKS[c.task].lane].y; svg += `<path class="f-link ${sel===c.task?'hl':''}" d="M${x} ${tl+6}V${y-7}"/>`; }
    svg += `<g class="f-commit ${on?'sel':''}" data-act="fselc" data-k="c:${c.sha}" role="button" tabindex="0" aria-label="Commit ${c.sha}"><circle cx="${x}" cy="${y}" r="6"/><circle class="f-commit-c" cx="${x}" cy="${y}" r="2.4"/><text x="${x}" y="${ci%2&&c.lane==='fix'?y-11:y+19}" text-anchor="middle">${c.sha.slice(0,7)}</text></g>`; });
  // PR #131 como presilla sobre la rama
  const prx = fx(47), pry = LANE.fix.y; const onPR = A.fsel==='pr';
  svg += `<g class="f-pr ${onPR?'sel':''} ${A.prStale?'stale':''}" data-act="fselc" data-k="pr" role="button" tabindex="0" aria-label="PR #131"><rect x="${prx+10}" y="${pry-11}" width="86" height="22" rx="11"/><text x="${prx+53}" y="${pry+4}" text-anchor="middle">PR #131 · ${A.merged?'integrada':A.prStale?'cambió':'abierta'}</text></g>`;
  FLOW_CI.forEach(([n,st,m],i)=>{ const done = A.ciDone || st==='ok'; const x = fx(m), y = LANE.ci.y;
    svg += `<path class="f-link" d="M${prx+53} ${pry+11}C${prx+53} ${y-14},${x} ${y-20},${x} ${y-7}"/><g class="f-ci" data-act="fselc" data-k="ci" role="button" tabindex="0" aria-label="CI ${n}">${flowShape(done?'done':'run', x, y, 6)}<text x="${x}" y="${y+19}" text-anchor="middle">${n}</text></g>`; });
  // Integración futura: punto a lápiz en main
  const ix = fx(A.merged?NOW_MIN:146);
  svg += `<g class="f-merge ${A.merged?'done':'ghost'}"><path class="f-dep wait" d="M${fx(148)} ${LANE.larry.y+6}V${LANE.main.y-8}"/>${flowShape(A.merged?'done':'idle', ix, LANE.main.y, 6)}<text x="${ix}" y="${LANE.main.y-12}" text-anchor="middle">${A.merged?'integrada':'integración'}</text></g>`;
  // Ahora
  svg += `<line class="f-now" x1="${fx(NOW_MIN)}" x2="${fx(NOW_MIN)}" y1="30" y2="536"/><g class="f-now-tag" transform="translate(${fx(NOW_MIN)} 30)"><rect x="-24" y="-12" width="48" height="16" rx="8"/><text y="0" text-anchor="middle">21:47</text></g>`;
  const defs = `<defs><pattern id="hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="3" class="f-hatch"/></pattern>
    <pattern id="runhatch" width="8" height="10" patternUnits="userSpaceOnUse" patternTransform="skewX(-35)"><rect width="3" height="10" class="f-rh"/>${calm?'':'<animateTransform attributeName="patternTransform" type="translate" from="0 0" to="8 0" dur=".9s" repeatCount="indefinite" additive="sum"/>'}</pattern></defs>`;
  const fz = S.act.fz || 'fit';
  return `<div class="flow-wrap ${fz==='fit'?'fit':'fixed'}" data-scroll="flow" id="flowwrap"><svg class="flow" viewBox="0 0 1000 548" style="${fz==='fit'?'':`width:${1000*fz}px`}" role="group" aria-label="Flujo del trabajo: tareas por agente, dependencias, decisiones y entrega">${defs}${svg}</svg></div>
    <div class="flow-legend"><div class="seg sm flow-zoom" role="radiogroup" aria-label="Escala del flujo">${[['fit','Ajustar'],[1,'100 %'],[1.5,'150 %']].map(([k,l])=>`<button role="radio" aria-checked="${fz===k}" tabindex="${fz===k?0:-1}" class="${fz===k?'on':''}" data-act="flowzoom" data-k="flowzoom" data-v="${k}">${l}</button>`).join('')}</div><button class="key sm" data-act="flownow" title="Centrar la línea de las 21:47">Ir a ahora</button><span>${stateShape('run')} En marcha</span><span>${stateShape('perm')} Te espera</span><span>${stateShape('block')} Bloqueada</span><span>${stateShape('done')} Cerrada</span><span class="fl-pencil">A lápiz · aún no ha pasado</span></div>`;
}
function renderFlowDetail(){
  const A = S.act; const k = A.fsel;
  if (k && k.startsWith('c:')){ const c = COMMITS.find(x=>x.sha===k.slice(2)); const fc = FLOW_COMMITS.find(x=>x.sha===c.sha);
    return `<div class="detail-in"><div class="ktype">Commit · ${esc(fc.lane==='main'?'main':'fix/permisos-hijas')}</div><h2><span class="id mono">${c.sha}</span>${esc(c.msg)}</h2>
      <div class="d-sub"><span>${esc(c.who)}</span><span class="num">${esc(c.when)}</span>${c.refs?`<span>${c.refs.map(esc).join(' · ')}</span>`:''}</div>
      ${fc.task?`<div class="d-sect"><h4>Lo produjo</h4><div class="rel-list"><button class="row" data-act="fseltask" data-id="${fc.task}">${taskShape(task(fc.task))}<span class="mono" style="font-size:12px;color:var(--t2)">${fc.task}</span><span class="lbl">${esc(task(fc.task).title)}</span><span class="meta">${fc.try?'intento '+fc.try:''}</span></button></div></div>`:''}
      <div class="d-sect"><button class="btn sm" data-act="flowtochanges" data-sha="${c.sha}">${icon('commit')} Abrir en Cambios · sin checkout</button></div></div>`; }
  if (k==='pr' || k==='ci'){ const st = stagesModel();
    return `<div class="detail-in"><div class="ktype">Entrega</div><h2><span class="id">PR #131</span>Limitar modo heredado por el padre</h2>
      <div class="d-sub"><span>fix/permisos-hijas → main</span><span class="mono">${esc(A.prHead)}</span></div>
      <div class="d-sect"><h4>Línea de entrega</h4><div class="evi">${st.map(x=>`<span class="lbl">${esc(x.n)}</span><span>${esc(x.s)}</span><span class="src">${x.st==='ok'?'✓':x.st==='run'?'en curso':x.st==='bad'?'revisar':'—'}</span>`).join('')}</div></div>
      <div class="d-sect"><h4>Comprobaciones</h4><div class="evi">${FLOW_CI.map(([n,s])=>`<span class="lbl">${n}</span><span>${A.ciDone||s==='ok'?'Correcta':'En curso · 6 min'}</span><span class="src">${esc(A.prHead)}</span>`).join('')}</div></div>
      <div class="d-sect" style="display:flex;gap:6px"><button class="btn sm" data-act="flowtochanges" data-sha="${esc(A.prHead)}">${icon('commit')} Ver cambios</button><button class="btn sm ghost" data-act="fseltask" data-id="T-15">Ver entrega T-15</button></div></div>`; }
  return renderTaskDetail(task(A.sel));
}

function renderWork(){
  const A = S.act;
  const nar = (S._L?.main||1200) < 1000;
  if (A.rep==='flujo') return `<div class="split flowsplit ${nar?'narrow':''} ${nar&&A.card?'card':''}"><div class="pane flowpane">${renderFlow()}</div><div class="pane detail" data-scroll="taskdetail" aria-label="Detalle">${nar?`<div class="drawer-h"><button class="key sm" data-act="fdclose">${icon('x')} Cerrar ficha</button></div>`:''}${A.loading?`<div class="detail-in"><div class="skeleton" style="width:40%;height:18px"></div><div class="skeleton" style="width:70%"></div></div>`:renderFlowDetail()}</div></div>`;
  return _renderWork0();
}
function _renderWork0(){
  const A = S.act; const tasks = filterTasks(A.filter); let left;
  if (A.rep==='lista'){
    const groups = ['Requiere intervención','En curso','En espera','Cerradas'];
    left = `<div class="pane list" id="worklist" data-scroll="worklist">${groups.map(g=>{ const ts = tasks.filter(t=>groupOf(t)===g); if(!ts.length) return ''; return `<div class="exp-sect" style="padding-left:10px">${g}<span class="num">${ts.length}</span></div>${ts.map(t=>`
      <button class="task ${A.sel===t.id?'sel':''} ${S._flashTask===t.id?'flash':''}" data-act="seltask" data-id="${t.id}" data-ctx="task" aria-current="${A.sel===t.id}">${taskShape(t)}<span class="id">${t.id}</span><span class="tt">${esc(t.title)}<small>${esc(t.role)} · ${esc(subOf(t))}</small></span><span class="stt">${esc(t.state)}</span></button>`).join('')}`; }).join('')}
      <span class="seam ${A.loading?'broken':''}" id="seam" aria-hidden="true"></span></div>`;
  } else left = `<div class="pane list"><div class="exp-sect" style="padding-left:2px">Hoy · eventos registrados</div><ul class="timeline">${TIMELINE.map(([tm,txt,id])=>`<li><span class="tm">${tm}</span><span class="dot ${A.sel===id?'f':''}"></span><button style="text-align:left" data-act="seltask" data-id="${id.startsWith('T-')?id:'T-12'}"><span style="${A.sel===id?'font-weight:600':''}">${esc(txt)}</span></button></li>`).join('')}</ul></div>`;
  return `<div class="split">${left}<div class="pane detail" data-scroll="taskdetail">${A.loading?`<div class="detail-in"><div class="skeleton" style="width:40%;height:18px"></div></div>`:renderTaskDetail(task(A.sel))}</div></div>`;
}
function renderActivity(){
  const A = S.act;
  const rep = A.view==='trabajo'
    ? `<div class="seg" role="radiogroup" aria-label="Representación">${[['flujo','graph','Flujo'],['lista','list','Lista'],['crono','clock','Cronología']].map(([k,i,n])=>`<button role="radio" aria-checked="${A.rep===k}" class="${A.rep===k?'on':''}" data-act="actrep" data-r="${k}">${icon(i)}<span class="hide-narrow">${n}</span></button>`).join('')}</div>`
    : `<div class="seg" aria-label="Representación"><button class="${A.cview==='archivos'?'on':''}" data-act="actcview" data-r="archivos">${icon('file')}<span class="hide-narrow">Archivos</span></button><button class="${A.cview==='historial'?'on':''}" data-act="actcview" data-r="historial">${icon('commit')}<span class="hide-narrow">Historial</span></button></div>`;
  const c = {run:S.tasks.filter(t=>t.state==='Ejecutando').length, you:S.tasks.filter(t=>['Pendiente de revisión','Esperando permiso'].includes(t.state)).length, wait:S.tasks.filter(t=>['Bloqueada','En cola'].includes(t.state)).length, done:S.tasks.filter(t=>['Aceptada','Entregada'].includes(t.state)).length};
  const head = `<div class="act-head">
    <div class="ttl"><b>Permisos heredados</b><span>Plan r3 · Project Manager · ${A.filter==='todo'?'todas las tareas':esc({interv:'requiere intervención',mias:'mis revisiones',sesion:'sesión Validación de permisos'}[A.filter])}</span></div>
    <div class="act-meter" aria-label="Estado del plan"><span>${stateShape('perm')}<b class="num">${c.you}</b> te esperan</span><span>${stateShape('run')}<b class="num">${c.run}</b> en marcha</span><span>${stateShape('block')}<b class="num">${c.wait}</b> en espera</span><span>${stateShape('done')}<b class="num">${c.done}</b> cerradas</span></div>
    <div class="seg" role="tablist" aria-label="Lectura"><button class="${A.view==='trabajo'?'on':''}" data-act="actview" data-v="trabajo" role="tab" aria-selected="${A.view==='trabajo'}">Trabajo</button><button class="${A.view==='cambios'?'on':''}" data-act="actview" data-v="cambios" role="tab" aria-selected="${A.view==='cambios'}">Cambios</button></div>
    ${rep}
  </div>`;
  return `<div class="act">${head}${A.view==='trabajo'?renderWork():renderChanges()}</div>`;
}
Object.assign(ACT, {
  flowzoom: el=>{ const v = el.dataset.v; S.act.fz = v==='fit' ? 'fit' : +v; S._flowNow = true; render(); },
  flownow: ()=>{ S._flowNow = true; render(); },
  fdclose: ()=>{ S.act.card = false; render(); },
  fseltask: el=>{ S.act.fsel = null; S.act.card = true; ACT.seltask(el); },
  fselc: el=>{ S.act.fsel = el.dataset.k; S.act.card = true; render(); },
  flowtochanges: el=>{ S.act.view = 'cambios'; S.act.cview = 'historial'; S.act.commit = el.dataset.sha; S.act.fsel = null; render(); },
});
// Teclado: Enter/Espacio sobre nodos del lienzo
document.addEventListener('keydown', e=>{ const t = e.target; if ((e.key==='Enter'||e.key===' ') && t instanceof SVGElement && t.closest('[data-act]') && t.closest('.flow, .atlas')){ e.preventDefault(); t.closest('[data-act]').dispatchEvent(new MouseEvent('click', {bubbles:true})); } });
/* ═══ Brain · Atlas: una carta grabada del conocimiento del proyecto ═══
   Seis constelaciones (decisiones, conversaciones, archivos, agentes, artefactos, notas y referencias).
   El radio indica cercanía en el tiempo; los hilos son relaciones guardadas, no adornos. */
S.brain.view = 'atlas'; S.brain.asel = null;

const ATLAS_SECT = [
  {k:'dec', n:'Decisiones', a:-90}, {k:'ses', n:'Conversaciones', a:-30}, {k:'fil', n:'Archivos', a:30},
  {k:'age', n:'Agentes', a:90}, {k:'art', n:'Artefactos', a:150}, {k:'not', n:'Notas', a:210},
];
function atlasNodes(){
  // El atlas obedece a los mismos filtros que la biblioteca: tipo, estado y búsqueda.
  const B = S.brain; const list = brainList(); const typeOn = B.type!=='Todos' || B.state!=='Todas' && B.state!=='Vigentes';
  const N = [];
  const add = (id, k, label, extra) => N.push({id, k, label, r:.6, ...extra});
  list.forEach(b=>{ const k = b.type==='Decisión' ? 'dec' : b.type==='Artefacto' ? 'art' : 'not'; add(b.id, k, b.title, {brain:b}); });
  const ctx = [];
  [['s24','Validación de permisos'],['s24a','Pruebas de regresión F42'],['s24b','Auditoría de seguridad'],['s16','Cuotas desconocidas'],['s17','Atajos frente a Monaco'],['s15','Ilustración del telar']].forEach(([id,l])=>{ if (S.sessions[id]) ctx.push([id,'ses',l,{}]); });
  ['inherit.rs','spawn.rs','permissions.rs','format.ts','sessionPrefs.ts'].forEach(id=>ctx.push(['f:'+id,'fil',id,{}]));
  [['g:opus','Claude · Opus 5.5','claude'],['g:codex','Codex','codex'],['g:ag','Antigravity','antigravity'],['g:larry','Larry','claude']].forEach(([id,l,p])=>ctx.push([id,'age',l,{p}]));
  ARTIFACTS.forEach(a=>ctx.push(['a:'+a.id,'art',a.title,{art:a}]));
  const shown = new Set(N.map(n=>n.id));
  ctx.forEach(([id,k,l,ex])=>{
    if (!B.q.trim() && B.type==='Todos' && ['Vigentes','Todas'].includes(B.state)) { add(id,k,l,ex); return; }
    // Con un filtro activo solo entra el contexto unido a lo filtrado, marcado como contexto
    if (ATLAS_EDGES.some(([x,y])=>(x===id&&shown.has(y))||(y===id&&shown.has(x)))) add(id,k,l,{...ex, ctx:true});
  });
  // Radio: cuantos más hilos guardados, más cerca del centro (dato real de este atlas)
  const ids = new Set(N.map(n=>n.id));
  N.forEach(n=>{ n.deg = ATLAS_EDGES.filter(([x,y])=>(x===n.id&&ids.has(y))||(y===n.id&&ids.has(x))).length; });
  ATLAS_SECT.forEach(sct=>{ const ns = N.filter(n=>n.k===sct.k).sort((a,b)=>b.deg-a.deg); ns.forEach((n,i)=>{
    n.ang = sct.a + (ns.length>1 ? (i/(ns.length-1) - .5) * 54 : 0);
    n.r = Math.max(.38, .9 - Math.min(n.deg,7)*.075) + (i%2 ? .05 : -.02); }); });
  return N;
}
const ATLAS_EDGES = [
  ['b1','s24'],['b1','f:inherit.rs'],['b1','f:spawn.rs'],['b1','g:opus'],['b1','b8'],['b1','b5'],['b1','a:a-diff'],['b5','a:a-plan'],['b5','s24'],
  ['b2','b6'],['b4','s17'],['b4','b6'],['b7','b6'],['b10','b6'],['b3','b6'],['b9','g:larry'],
  ['s24','s24a'],['s24','s24b'],['s24a','g:codex'],['s24a','f:permissions.rs'],['s24b','g:ag'],['s24','f:sessionPrefs.ts'],['s24','a:a-comp'],
  ['s16','g:codex'],['s16','f:format.ts'],['s15','a:a-telar'],['a:a-telar','b6'],['s24','g:opus'],
];
function atlasPos(n, R, cx, cy){ const a = n.ang*Math.PI/180; return [cx + Math.cos(a)*R*n.r, cy + Math.sin(a)*R*n.r*0.86]; }
function atlasGlyph(n, x, y){
  if (n.k==='dec') return `<path class="ag" d="M${x} ${y-6}L${x+6} ${y}L${x} ${y+6}L${x-6} ${y}Z"/>`;
  if (n.k==='ses') return `<path class="ag" d="M${x-6} ${y-4}h12v7h-7l-3 3v-3h-2z"/>`;
  if (n.k==='fil') return `<path class="ag" d="M${x-4} ${y-6}h6l3 3v9h-9z"/>`;
  if (n.k==='age') return `<circle class="ag" cx="${x}" cy="${y}" r="6"/><text class="ag-t" x="${x}" y="${y+2.8}" text-anchor="middle">${esc(AGENT_LETTER[n.p]||'·')}</text>`;
  if (n.k==='art') return `<rect class="ag" x="${x-5}" y="${y-6}" width="10" height="12" rx="1"/><path class="ag" d="M${x+1} ${y-6}l4 4"/>`;
  return `<circle class="ag" cx="${x}" cy="${y}" r="3.4"/>`;
}
function renderAtlas(){
  const B = S.brain; const N = atlasNodes(); const W = 760, H = 560, cx = W/2, cy = H/2 + 6, R = 280;
  const selId = atlasSel(N);
  const near = new Set([selId]); ATLAS_EDGES.forEach(([a,b])=>{ if (a===selId) near.add(b); if (b===selId) near.add(a); });
  const P = Object.fromEntries(N.map(n=>[n.id, atlasPos(n, R, cx, cy)])); const nE = ATLAS_EDGES.filter(([a,b])=>P[a]&&P[b]).length;
  if (!N.length) return `<div class="atlas-wrap"><div class="empty center" style="flex:1"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Ningún cuerpo con este filtro.</h3><p>Brain no tiene ${esc(S.brain.type.toLowerCase())} en estado ${esc(S.brain.state.toLowerCase())}.</p><button class="btn sm" data-act="bfiltreset">Ver todo lo vigente</button></div></div>`;
  let svg = '';
  // Retícula de carta: órbitas punteadas, meridianos y rosa
  [.42,.6,.78,.92].forEach((k,i)=>{ svg += `<ellipse class="at-orb ${i===3?'outer':''}" cx="${cx}" cy="${cy}" rx="${R*k}" ry="${R*k*.86}"/>`; });
  ATLAS_SECT.forEach(s=>{ const a1 = (s.a-30)*Math.PI/180; svg += `<line class="at-mer" x1="${cx+Math.cos(a1)*R*.3}" y1="${cy+Math.sin(a1)*R*.3*.86}" x2="${cx+Math.cos(a1)*R*.98}" y2="${cy+Math.sin(a1)*R*.98*.86}"/>`;
    const a = s.a*Math.PI/180; const lx = cx+Math.cos(a)*R*1.03, ly = cy+Math.sin(a)*R*1.03*.86;
    svg += `<text class="at-sect" x="${lx}" y="${ly}" text-anchor="${Math.cos(a)>.3?'start':Math.cos(a)<-.3?'end':'middle'}">${esc(s.n.toUpperCase())}</text>`; });
  for (let i=0;i<72;i++){ const a = i*5*Math.PI/180; const r1 = R*.92, r2 = R*(i%6?.935:.95); svg += `<line class="at-tick" x1="${cx+Math.cos(a)*r1}" y1="${cy+Math.sin(a)*r1*.86}" x2="${cx+Math.cos(a)*r2}" y2="${cy+Math.sin(a)*r2*.86}"/>`; }
  // Hilos
  ATLAS_EDGES.forEach(([a,b])=>{ if (!P[a]||!P[b]) return; const [x1,y1]=P[a],[x2,y2]=P[b]; const on = a===selId||b===selId;
    const mx = (x1+x2)/2 + (cx-(x1+x2)/2)*.45, my = (y1+y2)/2 + (cy-(y1+y2)/2)*.45;
    const sup = (a==='b1'&&b==='b8');
    svg += `<path class="at-edge ${on?'hl':''} ${sup?'sup':''}" d="M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}"/>`; });
  // Nodos
  N.forEach(n=>{ const [x,y] = P[n.id]; const on = n.id===selId; const nb = near.has(n.id);
    const label = n.label.length>26 ? n.label.slice(0,25)+'…' : n.label; const right = x >= cx;
    const st = n.brain?.state; const approved = n.brain?.approved || n.art?.approved;
    svg += `<g class="at-node k-${n.k} ${n.ctx?'ctx':''} ${on?'sel':''} ${nb?'near':''} ${st==='Sustituida'?'sup':''} ${st==='Propuesta'?'prop':''}" data-act="asel" data-id="${n.id}" role="button" tabindex="0" aria-label="${esc(n.label)} · ${esc(ATLAS_SECT.find(s=>s.k===n.k).n)}">
      ${on?`<circle class="at-halo" cx="${x}" cy="${y}" r="17"/><circle class="at-halo2" cx="${x}" cy="${y}" r="17" fill="url(#athatch)"/>`:''}
      <circle class="at-hit" cx="${x}" cy="${y}" r="13"/>${atlasGlyph(n, x, y)}${approved?`<circle class="at-seal" cx="${x+7}" cy="${y-7}" r="2.2"/>`:''}
      <text class="at-l" x="${right?x+13:x-13}" y="${y+4}" text-anchor="${right?'start':'end'}">${esc(label)}</text></g>`; });
  // Centro: rosa del proyecto
  svg += `<g class="at-rose"><circle cx="${cx}" cy="${cy}" r="30"/><circle cx="${cx}" cy="${cy}" r="30" fill="url(#athatch)" class="at-rose-h"/><path d="M${cx} ${cy-40}V${cy+40}M${cx-40} ${cy}H${cx+40}"/><text x="${cx}" y="${cy+4}" text-anchor="middle">filigranas</text></g>`;
  return `<div class="atlas-wrap"><svg class="atlas" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="group" aria-label="Atlas de conocimiento de filigranas-ide"><defs><pattern id="athatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><line x1="0" y1="0" x2="0" y2="3" class="at-h"/></pattern></defs>${svg}</svg>
    <div class="atlas-cap"><span class="serif-i">Carta de filigranas-ide</span><span>· ${N.length} cuerpos · ${nE} hilos guardados · más hilos, más cerca del centro${S.brain.type!=='Todos'||S.brain.state!=='Vigentes'?` · filtro: ${esc(S.brain.type)} · ${esc(S.brain.state)}`:''}${N.some(n=>n.ctx)?' · en cursiva, contexto relacionado':''}</span></div></div>`;
}
function renderAtlasCard(id){
  const n = atlasNodes().find(x=>x.id===id); if (!n) return '';
  const links = ATLAS_EDGES.filter(e=>e.includes(id)).map(e=>e[0]===id?e[1]:e[0]).map(x=>atlasNodes().find(y=>y.id===x)).filter(Boolean);
  const kind = ATLAS_SECT.find(s=>s.k===n.k).n.replace(/s$/,'').replace('Conversacione','Conversación');
  let open = '';
  if (n.k==='ses') open = `<button class="btn sm primary" data-act="session" data-id="${n.id}">${icon('bench')} Abrir conversación</button>`;
  else if (n.k==='fil') open = FILES[n.label] ? `<button class="btn sm" data-act="openref" data-file="${esc(n.label)}">${icon('file')} Abrir en el editor</button>` : `<span class="muted">Archivo fuera del índice de esta muestra.</span>`;
  else if (n.k==='art') open = `<button class="btn sm" data-act="openart" data-id="${n.art.id}">${icon('img')} Abrir en la lente · ${esc(n.art.ver)}</button>`;
  else if (n.k==='age') open = `<button class="btn sm" data-act="go" data-dest="actividad">${icon('activity')} Ver su trabajo en Actividad</button>`;
  return `<div class="kdoc paper atlas-card"><div class="ktype">${esc(kind)} · en el atlas</div>
    <div class="ac-h">${n.k==='age'?medal(n.p,null,40):''}<h1>${esc(n.label)}</h1></div>
    <p class="ac-s">${links.length} ${links.length===1?'relación guardada':'relaciones guardadas'} en este proyecto.</p>
    <div class="d-sect"><h4>Relacionado con</h4><div class="rel-list">${links.map(l=>`<button class="row" data-act="asel" data-id="${l.id}"><span class="ac-k">${esc(({dec:'Decisión',ses:'Conversación',fil:'Archivo',age:'Agente',art:'Artefacto',not:'Nota'})[l.k])}</span><span class="lbl">${esc(l.label)}</span></button>`).join('')}</div></div>
    <div style="display:flex;gap:6px;margin-top:18px;flex-wrap:wrap">${open}</div></div>`;
}
const _renderBrain0 = renderBrain;
renderBrain = function(){
  const B = S.brain;
  if (B.view!=='atlas' || B.scope!=='filigranas') return _renderBrain0().replace(/<button class="[^"]*" data-act="bview" data-v="grafo">[\s\S]*?<\/button>/, `<button data-act="bview" data-v="atlas">${icon('brain')}<span class="hide-narrow">Atlas</span></button>`);
  const items = S.brainItems; const N = atlasNodes(); const selId = atlasSel(N);
  const brainSel = selId && items.find(b=>b.id===selId); const nar = (S._L?.main||1200) < 880;
  return `<div class="act">
    <div class="brain-search">${icon('search')}<input id="bq" data-fid="bq" value="${esc(B.q)}" placeholder="Buscar en decisiones, notas, referencias y artefactos" aria-label="Buscar en Brain">
      <div class="seg"><button class="on" data-act="bview" data-v="atlas">${icon('brain')}<span class="hide-narrow">Atlas</span></button><button data-act="bview" data-v="lista">${icon('list')}<span class="hide-narrow">Lista</span></button></div>
      <button class="btn sm" data-act="bnew">${icon('plus')} Nota</button></div>
    <div class="split atlassplit ${nar?'narrow':''} ${nar&&B.card?'card':''}"><div class="pane atlaspane">${renderAtlas()}</div><div class="pane detail" data-scroll="bdetail" aria-label="Ficha">${nar?`<div class="drawer-h"><button class="key sm" data-act="bdclose">${icon('x')} Cerrar ficha</button></div>`:''}${!selId ? '<div class="empty center"><p>Nada seleccionado.</p></div>' : brainSel ? renderBrainDoc(brainSel, false) : renderAtlasCard(selId)}</div></div></div>`;
};
const _bsel17 = ACT.bsel; ACT.bsel = el=>{ S.brain.asel = null; _bsel17(el); };
Object.assign(ACT, {
  bdclose: ()=>{ S.brain.card = false; render(); },
  bfiltreset: ()=>{ S.brain.type = 'Todos'; S.brain.state = 'Vigentes'; S.brain.q = ''; render(); },
  asel: el=>{ const id = el.dataset.id; S.brain.asel = id; S.brain.card = true; if (S.brainItems.find(b=>b.id===id)) S.brain.sel = id; render(); },
});
// En el atlas, buscar lleva a la lista con el término
document.addEventListener('input', e=>{ if (e.target.id==='bq' && S.brain.view==='atlas' && e.target.value.trim()){ S.brain.view = 'lista'; } }, true);

function atlasSel(N){ const B = S.brain; const want = B.asel || B.sel; if (N.find(n=>n.id===want)) return want; const first = N.find(n=>n.brain) || N[0]; return first ? first.id : null; }
/* ═══ Inicio editorial · Ajustes de instrumento · pequeños secretos ═══ */

/* ——— Inicio: portada de un cuaderno de trabajo ——— */
function renderHome(){
  const a = attention(); const fil = a.filter(x=>x.proj==='filigranas-ide');
  const s = S.sessions.s24, draft = S.drafts.s24;
  const running = Object.values(S.sessions).filter(x=>sessState(x)==='run');
  const roots = hiloRoots('filigranas');
  const arts = ARTIFACTS.slice(0,3);
  const ev = TIMELINE.slice(-4).reverse();
  const deck = fil.length ? `${['Una decisión','Dos decisiones','Tres decisiones','Cuatro decisiones'][fil.length-1]||fil.length+' decisiones'} ${fil.length===1?'te espera':'te esperan'}` : 'Nada te espera';
  return `<div class="home4" data-scroll="home">
    <div class="h4-in">
      <header class="masthead">
        <div class="mh-top"><span>Cuaderno de trama · nº 332</span><span class="mh-c">Sábado, 28 de noviembre de 2026</span><span class="num">21:47 · ${running.length} ${running.length===1?'lanzadera':'lanzaderas'} en marcha</span></div>
        <h1 class="mh-title" data-act="reweave" title="Doble clic: otro tejido"><span>filigranas</span><svg class="mh-thread back" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/></svg><svg class="mh-thread front" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt-s" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><path class="mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><path class="mt-l" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><circle class="mt-k" cx="502" cy="74" r="4.5"/></svg></h1>
        <div class="mh-rule"><span>Trabajo continuo</span><i></i><span>${esc(deck)} en filigranas-ide</span></div>
      </header>
      <div class="h4-grid">
        <article class="h4-lead">
          <div class="kicker">${stateShape(S.streams.s24?'run':'idle')} Continúa donde lo dejaste · ${esc(s.last)}${draft?' · borrador sin enviar':''}</div>
          <h2>Validación de permisos</h2>
          <p class="stand">«La ejecución en curso conserva el permiso con el que empezó, pero cualquier operación pendiente se invalida…»</p>
          <div class="row-meta"><span>${medal('claude',null,18)} Claude · Opus 5.5</span><span>${icon('branch')} ${esc(s.branch)}</span><span>${esc(s.wt||'')}</span></div>
          <div class="lead-go"><button class="continue-action" data-act="continue" data-fid="continue"><span>Continuar</span><span class="continue-arrow" aria-hidden="true">→</span></button><span class="lead-note">La conversación, sus terminales y Hilos vuelven tal como estaban.</span></div>
          <div class="since"><h3>Mientras no mirabas</h3>${ev.map(([tm,txt])=>`<div class="since-r"><span class="num">${esc(tm)}</span><span>${esc(txt)}</span></div>`).join('')}</div>
        </article>
        <figure class="h4-plate">
          <canvas id="h4plate" width="380" height="330" aria-label="Lámina: cada hilo es una sesión de filigranas-ide; los nudos son decisiones pendientes"></canvas>
          <figcaption><b>Lámina I.</b> El telar de esta noche. Cada hilo es una sesión; los nudos, lo que espera tu decisión.</figcaption>
        </figure>
        <aside class="h4-wait" aria-label="Te esperan">
          <h3>Te esperan <span class="num">${a.length}</span></h3>
          ${Object.entries(a.reduce((m,x)=>((m[x.proj]=m[x.proj]||[]).push(x),m),{})).map(([p,items])=>`<div class="grp-label">${esc(p)}</div>${items.map(x=>`<button class="drow" data-act="${x.act}" data-id="${x.id}">${stateShape(x.icon==='lock'?'perm':x.icon==='warn'?'fail':x.icon==='pause'?'pause':x.icon==='pr'?'block':'done')}<span class="tx"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></span>${icon('chev')}</button>`).join('')}`).join('') || '<p class="muted">Nada requiere tu intervención.</p>'}
        </aside>
      </div>
      <div class="h4-cols">
        <section aria-label="En el telar"><h3>En el telar</h3>
          ${roots.slice(0,5).map(r=>{ const l = hiloLead(r); const st = sessState(l); return `<button class="loom-r" data-act="session" data-id="${r.id}">${medal(l.provider, st==='run'?'run':null, 22)}<span class="tx"><b>${esc(r.title)}</b><span>${esc(hiloVerb(l))}</span></span>${stateShape(st)}</button>`; }).join('')}
        </section>
        <section aria-label="Proyectos"><h3>Proyectos</h3>
          ${PROJECTS.concat(S.extraProjects).map(p=>`<div class="prow" data-act="openproj" data-id="${p.id}" data-ctx="project" role="button" tabindex="0" aria-label="Abrir ${esc(p.name)}"><span class="pmark">${p.stale?stateShape('fail'):p.branch?icon('branch'):icon('folder')}</span><span class="tx"><b>${esc(p.name)}</b><span class="mono">${esc(p.path)}</span></span><span class="ps">${esc(p.state)}<i>${esc(p.last)}</i></span></div>`).join('')}
          <div class="home-actions"><button class="key" data-act="openfolder">${icon('folder')} Abrir carpeta…</button><button class="key" data-act="clone">${icon('branch')} Clonar…</button></div>
        </section>
        <section aria-label="Artefactos"><h3>Artefactos</h3><div class="h4-arts">${arts.map(artCard).join('')}</div></section>
      </div>
      <footer class="h4-colophon"><span>Compuesto en grafito sobre papel mineral</span><i></i><span>Espécimen · datos y procesos ficticios</span></footer>
    </div>
  </div>`;
}
function drawPlate(){
  const c = $('#h4plate'); if (!c) return;
  const dpr = Math.min(2, devicePixelRatio||1), w = 380, h = 330;
  c.width = w*dpr; c.height = h*dpr; c.style.width = '100%'; c.style.aspectRatio = `${w}/${h}`;
  const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0);
  const dark = isDark(); const ink = dark ? '238,234,228' : '34,33,31'; const paper = dark ? '#26272a' : '#F6F3EE';
  g.fillStyle = paper; g.fillRect(0,0,w,h);
  // Grabado: tramado diagonal más denso hacia la sombra (abajo a la derecha)
  g.lineWidth = .55;
  for (let k = -h; k < w; k += 3.2){ const d = (k + h) / (w + h); if (d < .42) continue;
    g.strokeStyle = `rgba(${ink},${Math.min(.22,(d-.42)*.5)})`; g.beginPath(); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke(); }
  // Marco del telar
  g.strokeStyle = `rgba(${ink},.7)`; g.lineWidth = 1.2; g.strokeRect(22, 30, w-44, h-70);
  g.lineWidth = 3; g.beginPath(); g.moveTo(14, 30); g.lineTo(w-14, 30); g.moveTo(14, h-40); g.lineTo(w-14, h-40); g.stroke();
  // Urdimbre
  g.lineWidth = .6; for (let x = 30; x < w-26; x += 8){ g.strokeStyle = `rgba(${ink},.32)`; g.beginPath(); g.moveTo(x, 30); g.lineTo(x, h-40); g.stroke(); }
  // Una pasada por sesión
  const ses = sessionsOf('filigranas').filter(s=>s.kind!=='pm');
  const knots = []; const r = rng(31);
  ses.forEach((s, i)=>{ const st = sessState(s); const y0 = 52 + i * ((h-110)/Math.max(1,ses.length-1)); const amp = 5 + r()*9; const ph = r()*6;
    const f = x => y0 + Math.sin(x*.035 + ph)*amp;
    const run = st==='run', wait = st==='perm';
    const end = run ? w*0.55 + r()*w*.3 : (st==='idle'||st==='done') ? w-26 : w*0.4 + r()*w*.4;
    for (let x0 = 26; x0 < end; x0 += 8){ const over = ((x0/8|0) + i) % 2 === 0; if (!over){ g.strokeStyle = `rgba(${ink},.42)`; }
      g.beginPath(); for (let x = x0; x <= Math.min(x0+8, end); x += 2){ x===x0 ? g.moveTo(x, f(x)) : g.lineTo(x, f(x)); }
      g.strokeStyle = `rgba(0,0,0,${dark?.5:.12})`; g.lineWidth = run?3.2:2.2; g.save(); g.translate(.6,1.2); g.stroke(); g.restore();
      g.strokeStyle = `rgba(${ink},${over ? (run ? .95 : .72) : .42})`; g.lineWidth = run?2.4:1.6; g.stroke(); }
    if (run){ const x = end, y = f(end); g.fillStyle = `rgba(${ink},.9)`; g.beginPath(); g.ellipse(x+9, y, 11, 3.4, 0, 0, 6.283); g.fill(); g.fillStyle = paper; g.beginPath(); g.ellipse(x+9, y, 5, 1.2, 0, 0, 6.283); g.fill(); }
    if (wait) knots.push([end, f(end)]);
    if (st==='pause'||st==='block'){ g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(end+4, f(end)-5); g.lineTo(end+10, f(end)+5); g.stroke(); }
  });
  knots.forEach(([x,y])=>{ g.fillStyle = `rgba(${ink},1)`; g.beginPath(); g.arc(x, y, 4.2, 0, 6.283); g.fill(); g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = .8; g.beginPath(); g.arc(x, y, 8, 0, 6.283); g.stroke(); });
  // Semitono de luz arriba a la izquierda (papel iluminado)
  for (let y = 36; y < 120; y += 6) for (let x = 28; x < 150; x += 6){ const d = Math.hypot(x-28, y-36)/140; if (d > 1) continue; g.fillStyle = dark ? `rgba(255,252,245,${.10*(1-d)})` : `rgba(255,255,255,${.7*(1-d)})`; g.beginPath(); g.arc(x, y, 2.4*(1-d), 0, 6.283); g.fill(); }
  g.fillStyle = `rgba(${ink},.75)`; g.font = 'italic 11px "Instrument Serif", Georgia, serif'; g.fillText('fig. 1 — telar de filigranas-ide', 24, h-18);
  g.textAlign = 'right'; g.fillText(`${ses.length} pasadas · ${knots.length} ${knots.length===1?'nudo':'nudos'}`, w-24, h-18);
}

/* ——— Ajustes: panel de instrumento ——— */
function knob(k, opts, val, label){
  const n = opts.length; const i = Math.max(0, opts.findIndex(o=>String(o[0])===String(val)));
  const a0 = -90, span = 180; const ang = n>1 ? a0 + span*i/(n-1) : 0;
  const labels = opts.map((o,j)=>{ const a = (n>1 ? a0 + span*j/(n-1) : 0) * Math.PI/180; const x = 70 + Math.sin(a)*50, y = 58 - Math.cos(a)*44;
    return `<button class="kn-l ${j===i?'on':''}" role="radio" aria-checked="${j===i}" data-act="setval" data-k="${k}" data-v="${o[0]}" style="left:${x}px;top:${y}px">${o[1]}</button>`; }).join('');
  const knurl = Array.from({length:36},(_,j)=>`<i style="transform:rotate(${j*10}deg)"></i>`).join('');
  return `<div class="knob" role="radiogroup" aria-label="${esc(label)}">
    ${labels}
    <span class="kn-ticks" aria-hidden="true">${opts.map((_,j)=>`<i style="transform:rotate(${n>1?a0+span*j/(n-1):0}deg)"></i>`).join('')}</span>
    <button class="kn-cap" data-act="knobnext" data-k="${k}" data-opts="${esc(opts.map(o=>o[0]).join('|'))}" data-v="${esc(String(val))}" aria-label="${esc(label)}: ${esc(opts[i][1])}. Girar" style="--a:${ang}deg"><span class="kn-knurl">${knurl}</span><span class="kn-face"><span class="kn-ptr"></span></span></button>
    <span class="kn-name">${esc(label)}</span></div>`;
}
function rocker(k, val, label, sub){
  return `<div class="rocker-c"><button class="rocker ${val?'on':''}" role="switch" aria-checked="${!!val}" data-act="settoggle" data-k="${k}" aria-label="${esc(label)}"><span class="rk-led"></span><span class="rk-paddle"></span></button><span class="rk-l"><b>${esc(label)}</b><span>${esc(sub)}</span></span></div>`;
}
function slide3(k, opts, val, label){
  const i = Math.max(0, opts.findIndex(o=>o[0]===val));
  return `<div class="slide3" role="radiogroup" aria-label="${esc(label)}" style="--i:${i};--n:${opts.length}"><span class="s3-track"><span class="s3-thumb"></span></span><span class="s3-ls">${opts.map((o,j)=>`<button role="radio" aria-checked="${j===i}" class="${j===i?'on':''}" data-act="setval" data-k="${k}" data-v="${o[0]}">${o[1]}</button>`).join('')}</span><span class="s3-name">${esc(label)}</span></div>`;
}
const _setAppearance0 = setAppearance;
setAppearance = function(){
  const run = Object.values(S.sessions).filter(x=>sessState(x)==='run').length;
  const parts = _setAppearance0().split('<div class="set-group">');
  const head = parts.shift();
  const keep = parts.filter(p=>!p.startsWith('<h3>Tema') && !p.startsWith('<h3>Movimiento')).map(p=>'<div class="set-group">'+p).join('');
  const readout = S.calma ? 'CALMA · SIN MOVIMIENTO' : S.atmos==='apagada' ? 'ATMÓSFERA APAGADA' : S.atmos==='quieta' ? 'QUIETO · 0 FPS' : `VIVO · ${run} ${run===1?'LANZADERA':'LANZADERAS'}`;
  return `${head}
  <section class="panel4" aria-label="Panel de apariencia">
    <span class="p4-screw a"></span><span class="p4-screw b"></span><span class="p4-screw c"></span><span class="p4-screw d"></span>
    <div class="p4-row">
      ${slide3('themePref', [['sistema','Sistema'],['claro','Claro'],['oscuro','Oscuro']], S.themePref, 'Tema')}
      <div class="p4-lcd" aria-live="polite"><span class="lcd-k">ESTADO</span><span class="lcd-v">${esc(readout)}</span><span class="lcd-grille" aria-hidden="true">${'<i></i>'.repeat(24)}</span></div>
    </div>
    <div class="p4-row knobs">
      ${knob('density', [['compacta','28'],['normal','32'],['comoda','38']], S.density, 'Densidad')}
      ${knob('ts', [['1','100'],['1.5','150'],['2','200']], String(S.ts), 'Texto %')}
      ${knob('atmos', [['apagada','Off'],['quieta','Quieta'],['viva','Viva']], S.atmos, 'Atmósfera')}
    </div>
    <div class="p4-row rockers">
      ${rocker('calma', S.calma, 'Calma', 'Sin textura ni gestos')}
      ${rocker('transp', S.transp, 'Vidrio', 'Translucidez periférica')}
      ${rocker('grain', S.grain, 'Grano', 'Nunca tras el texto')}
      ${rocker('semantic', S.semantic, 'Color', 'Tonos semánticos sobrios')}
    </div>
    <div class="p4-plate" data-act="serial" title="">Filigranas · modelo FG-4 · nº 0332 · diseñado en el telar</div>
  </section>
  <p class="p4-note">La densidad marca la altura de fila en px; el texto, la escala. La atmósfera solo se mueve cuando hay ejecuciones reales y se detiene en reposo.</p>
  ${keep}`;
};
Object.assign(ACT, {
  knobnext: el=>{ const opts = el.dataset.opts.split('|'); const i = opts.indexOf(el.dataset.v); const v = opts[(i+1)%opts.length]; ACT.setval({dataset:{k:el.dataset.k, v}}); S._focus = `[data-act="knobnext"][data-k="${el.dataset.k}"]`; },
  reweave: ()=>{},
  serial: ()=>{ S._serial = (S._serial||0) + 1; if (S._serial===5){ S._serial = 0; toast('Weniger, aber besser.'); } },
});
const _setval18 = ACT.setval;
ACT.setval = (el, e) => { if (el.dataset.k==='atmos'){ S.atmos = el.dataset.v; try{ localStorage.setItem('fg4-atmos', S.atmos); }catch(_){} render(); return; } return _setval18(el, e); };
try { const a = localStorage.getItem('fg4-atmos'); if (a) S.atmos = a; } catch(_){}
// Doble clic sobre la cabecera de Inicio: el telar se vuelve a tejer
document.addEventListener('dblclick', e=>{ if (e.target.closest('.mh-title')){ WEAVE.seed++; WEAVE.key = ''; drawWeave(); toast('Nuevo tejido · solo cambia el fondo'); } });
// Teclas de flecha sobre un mando giratorio
document.addEventListener('keydown', e=>{ const t = e.target; if (!t.classList || !t.classList.contains('kn-cap')) return; if (!['ArrowRight','ArrowUp','ArrowLeft','ArrowDown'].includes(e.key)) return; e.preventDefault();
  const opts = t.dataset.opts.split('|'); let i = opts.indexOf(t.dataset.v); i = Math.max(0, Math.min(opts.length-1, i + (['ArrowRight','ArrowUp'].includes(e.key)?1:-1)));
  ACT.setval({dataset:{k:t.dataset.k, v:opts[i]}}); S._focus = `[data-act="knobnext"][data-k="${t.dataset.k}"]`; render(); });
const __pr18 = postRender;
postRender = function(){ __pr18(); drawPlate(); };
/* ═══ Contraluz IV.1 · pulido ═══ Correcciones de la auditoría IV-01…IV-22, sin rediseño. */

/* IV-02 · Barra de estado que se reduce por capacidad real, sin perder estados críticos */
function renderStatus(){
  const q = ['claude','codex','antigravity'].map(k=>{
    const p = PROVIDERS[k]; const down = k==='claude' && S.sim.claudeDown;
    const quota = S.sim.quotaUnknown ? 0 : (p.quota ?? 0);
    const label = `${p.name}: ${down?'no conectado':quota+' % de cuota usada'}`;
    const seg = n => Array.from({length:5},(_,i)=>i < Math.round(n/20) ? '▰' : '▱').join('');
    return `<button class="st-q ${down?'down':''}" data-act="quota" data-p="${k}" aria-label="${label}" title="${label}">${plogo(k)}${down?'<span class="q-x">No conectado</span>':`<span class="q-bar" aria-hidden="true">${seg(quota)}</span><span class="num">${quota} %</span>`}</button>`;
  }).join('');
  const jev = S.set.jevRevoked ? 'no configurado' : S.set.jev.toLowerCase();
  return `<footer class="status" id="statusbar" data-c="0">
    <button class="st-local" data-act="go" data-dest="ajustes" data-cat="datos" title="${S.sim.offline?'Sin conexión · trabajo local disponible':'Local · este equipo'}">${S.sim.offline ? icon('offline')+'<span class="st-t">Sin conexión · trabajo local disponible</span>' : `${stateShape('done')}<span class="st-t">Local · este equipo</span>`}</button>
    <span class="specimen-tag" title="Espécimen · datos y procesos ficticios">${icon('knot')}<span class="st-t">Espécimen · datos y procesos ficticios</span></span>
    <span class="grow"></span>
    ${q}
    <button class="st-jev ${S.set.jevRevoked?'warn':''}" data-act="go" data-dest="ajustes" data-cat="proveedores" aria-label="Jev: ${esc(jev)}" title="Jev · ${esc(jev)}">Jev<span class="q-t"> · ${esc(jev)}</span></button>
  </footer>`;
}
function fitStatus(){
  const f = $('#statusbar'); if (!f) return;
  for (let c = 0; c <= 4; c++){ f.dataset.c = c; if (f.scrollWidth <= f.clientWidth + 1) break; }
}

/* IV-03 · Pestañas de terminal: desplazables, la activa siempre a la vista y lista de desbordamiento */
const _renderTray19 = renderTray;
renderTray = function(maxed){
  const html = _renderTray19(maxed);
  const tr = trayOf(S.project); const n = tr.tabs.length;
  return html.replace('<button class="ib" data-act="tnew"', `<button class="key sm tt-more" data-act="ttmore" aria-haspopup="menu" aria-label="Todas las terminales · ${n}" title="Todas las terminales" hidden>${icon('chevd')}<span class="num">${n}</span></button><button class="ib" data-act="tnew"`);
};
ACT.ttmore = el => { const tr = trayOf(S.project);
  openMenu(el, [{hd:`Terminales de ${proj().name}`}, ...tr.tabs.map(g=>({l: g.panes.map(id=>S.terms[id].name).join(' │ '), d: g.panes.map(id=>shortCwd(S.terms[id].cwd)).join(' · '), check: g.id===tr.active, fn:()=>{ ACT.ttab({dataset:{id:g.id}}); S._focus = `.ttab[data-id="${g.id}"]`; }}))]); };
function fitTabs(){
  const box = $('.ttabs'); if (!box) return;
  const over = box.scrollWidth > box.clientWidth + 1;
  box.classList.toggle('over', over);
  const more = $('.tt-more'); if (more) more.hidden = !over;
  const on = $('.ttab.on', box);
  if (on){ const l = on.offsetLeft - box.offsetLeft, r = l + on.offsetWidth;
    if (l < box.scrollLeft) box.scrollLeft = l - 12; else if (r > box.scrollLeft + box.clientWidth) box.scrollLeft = r - box.clientWidth + 12; }
  box.classList.toggle('at-start', box.scrollLeft < 4);
  box.classList.toggle('at-end', box.scrollLeft + box.clientWidth >= box.scrollWidth - 4);
}
document.addEventListener('scroll', e=>{ const b = e.target; if (b.classList && b.classList.contains('ttabs')){ b.classList.toggle('at-start', b.scrollLeft < 4); b.classList.toggle('at-end', b.scrollLeft + b.clientWidth >= b.scrollWidth - 4); } }, true);
// Flechas entre pestañas de terminal
document.addEventListener('keydown', e=>{
  const t = e.target; if (!t.classList || !t.classList.contains('ttab')) return;
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  e.preventDefault(); const tabs = $$('.ttab'); let i = tabs.indexOf(t);
  i = e.key==='Home' ? 0 : e.key==='End' ? tabs.length-1 : (i + (e.key==='ArrowRight'?1:-1) + tabs.length) % tabs.length;
  const id = tabs[i].dataset.id; ACT.ttab({dataset:{id}}); S._focus = `.ttab[data-id="${id}"]`; render();
});

/* IV-07 · Grupos de opción propios: un solo tabulador, flechas, foco restaurado tras el cambio */
function rovingRadios(){
  $$('[role="radiogroup"]').forEach(g=>{
    const rs = $$('[role="radio"]', g); if (!rs.length) return;
    const on = rs.find(r=>r.getAttribute('aria-checked')==='true') || rs[0];
    rs.forEach(r=>r.tabIndex = r===on ? 0 : -1);
  });
}
document.addEventListener('keydown', e=>{
  const t = e.target; if (!t.getAttribute || t.getAttribute('role')!=='radio') return;
  const g = t.closest('[role="radiogroup"]'); if (!g) return;
  const keys = {ArrowRight:1, ArrowDown:1, ArrowLeft:-1, ArrowUp:-1};
  if (!(e.key in keys) && e.key!=='Home' && e.key!=='End') return;
  e.preventDefault();
  const rs = $$('[role="radio"]', g).filter(r=>!r.disabled); let i = rs.indexOf(t);
  i = e.key==='Home' ? 0 : e.key==='End' ? rs.length-1 : Math.max(0, Math.min(rs.length-1, i + keys[e.key]));
  const next = rs[i]; if (next===t) return;
  S._refocus = refocusKey(next);
  next.click();
});
function refocusKey(el){
  const a = el.dataset.act, k = el.dataset.k, v = el.dataset.v ?? el.dataset.r ?? el.dataset.id;
  if (!a) return null;
  return `[data-act="${a}"]${k!=null?`[data-k="${k}"]`:''}${v!=null?`[data-v="${CSS.escape(String(v))}"],[data-act="${a}"]${k!=null?`[data-k="${k}"]`:''}[data-r="${CSS.escape(String(v))}"],[data-act="${a}"][data-id="${CSS.escape(String(v))}"]`:''}`;
}
// Al pulsar un control que vuelve a dibujar la vista, el foco vuelve a él (o al valor elegido del grupo)
document.addEventListener('click', e=>{
  const el = e.target.closest && e.target.closest('[data-act]'); if (!el) return;
  if (el.closest('[role="radiogroup"]') || ['switch','radio'].includes(el.getAttribute('role')) || el.classList.contains('kn-cap') || el.classList.contains('rocker') || el.classList.contains('eff-c'))
    S._refocus = S._refocus || refocusKey(el);
}, true);
function restoreFocus(){
  if (!S._refocus) return; const sel = S._refocus; S._refocus = null;
  if (document.activeElement && document.activeElement!==document.body && document.activeElement.isConnected) return;
  let el = null; try { el = $(sel); } catch(_){}
  if (el && el.closest('[role="radiogroup"]')){ const g = el.closest('[role="radiogroup"]'); el = $('[role="radio"][aria-checked="true"]', g) || el; }
  if (el) el.focus({preventScroll:true});
}

/* IV-08 · Hilos: la intervención va primero; con poca altura, los artefactos se condensan */
function arrangeHilos(){
  const body = $('#hilos-body'); if (!body) return;
  const d = $('.g-decide', body), a = $('.h-arts', body);
  if (d && a && a.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) a.before(d);
  const h = $('#hilos'); if (h) h.classList.toggle('short', h.clientHeight < 600);
}

/* IV-10 · Texto truncado: el nombre completo siempre está a mano (título y foco) */
function titleTruncated(){
  $$('.row .lbl, .row .t, .hr-t, .hr-v span, .loom-r b, .krow .tt, .ttab .tt-n, .tp-cwd, .drow b, .crumb .cur').forEach(el=>{
    if (el.scrollWidth > el.clientWidth + 1){ const host = el.closest('[data-act],button,[role="button"]') || el; if (!host.title) host.title = el.textContent.trim(); }
  });
}

/* IV-17 · Muestras de material: el nombre en un pie propio, nunca encima del contenido */
const _matScene19 = matScene;
matScene = function(th){
  const name = th==='light' ? 'Papel mineral' : 'Grafito';
  return `<figure class="ms-fig">${_matScene19(th).replace(/<span class="ms-name">[^<]*<\/span>/, '')}<figcaption class="ms-cap"><b>${name}</b><span>${th==='light'?'papel, tinta y mineral':'grafito, vidrio ahumado y luz contenida'}</span></figcaption></figure>`;
};

/* IV-07 · Mando giratorio: las etiquetas son el grupo accesible; la tapa es un atajo de ratón */
const _knob19 = knob;
knob = function(k, opts, val, label){ return _knob19(k, opts, val, label).replace('<button class="kn-cap"', '<button class="kn-cap" tabindex="-1" aria-hidden="true"'); };

/* IV-01 · IV-18 · Capas independientes:
   Vidrio = translucidez y desenfoque · Grano = lino y semitono del marco · Atmósfera = telar y lanzaderas · Calma = sin textura ni movimiento */
function drawFrameTex(){
  const root = document.documentElement;
  const grain = S.grain && !S.calma, atmos = S.atmos!=='apagada' && !S.calma;
  if (!grain && !atmos){ root.style.removeProperty('--frame-tex'); return; }
  const w = Math.round(innerWidth/S.ts - (S.zoomed||innerWidth<=760?0:28)), h = Math.round(innerHeight/S.ts - (S.zoomed||innerWidth<=760?0:28));
  if (w < 200 || h < 200) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const dark = isDark(); const ink = dark ? '240,236,230' : '40,37,33';
  // Zona de protección óptica: semáforos, migas, rail y estado quedan sobre vidrio uniforme
  const protect = (x, y) => (y < 48) || (x < 52) || (y > h - 30);
  if (grain){
    for (let y = 0; y < h; y += 4) for (let x = (y/4)%2?2:0; x < w; x += 4){ g.fillStyle = `rgba(${ink},${protect(x,y)?(dark?.010:.014):(dark?.022:.028)})`; g.fillRect(x, y, 2, 1); }
    // Semitono solo en zonas libres: la junta bajo el explorador y la esquina inferior derecha del marco
    const dots = (cx, cy, rad, a) => { for (let y = cy-rad; y < cy+rad; y += 6) for (let x = cx-rad; x < cx+rad; x += 6){ const d = Math.hypot(x-cx, y-cy)/rad; if (d>1||x<0||y<0||x>w||y>h||protect(x,y)) continue; const rr = (1-d)*1.5; if (rr<.3) continue; g.fillStyle = `rgba(${ink},${a})`; g.beginPath(); g.arc(x + ((y/6|0)%2?3:0), y, rr, 0, 6.283); g.fill(); } };
    dots(300, h - 40, 220, dark?.10:.09);
  }
  if (atmos){
    // Un único orillo, fino, en el canto inferior: no compite con semáforos, rail ni indicadores de selección
    const N = Math.round(w/18);
    for (let i = 0; i < N; i++){ const over = i%2===0;
      g.beginPath(); for (let j = 0; j <= 9; j++){ const t = (i + j/9)/N; const x = t*w, y = h - 2.5 + Math.sin(t*11 + 1.3)*.9; j ? g.lineTo(x,y) : g.moveTo(x,y); }
      g.strokeStyle = `rgba(${ink},${over ? (dark?.24:.22) : (dark?.08:.07)})`; g.lineWidth = over?1.1:.8; g.stroke(); }
    // Nudo discreto en la esquina inferior derecha, lejos de los controles
    g.fillStyle = `rgba(${ink},${dark?.35:.35})`; g.beginPath(); g.arc(w - 9, h - 3, 1.8, 0, 6.283); g.fill();
  }
  root.style.setProperty('--frame-tex', `url(${c.toDataURL('image/png')})`);
}
const _drawWeave19 = drawWeave;
drawWeave = function(){
  if (S.atmos==='apagada' || S.calma){ cancelAnimationFrame(WEAVE.raf); WEAVE.raf = 0; const sc = $('#shuttle'); if (sc) sc.getContext('2d').clearRect(0,0,sc.width,sc.height); }
  return _drawWeave19();
};

/* IV-13 · Flujo: centrar «ahora» al cambiar de escala o al pedirlo */
function flowNow(){
  const w = $('#flowwrap'); if (!w) return;
  if (S._flowNow || (S.act.fz && S.act.fz!=='fit' && !w.dataset.done)){
    const line = $('.f-now', w); if (line){ const r = line.getBoundingClientRect(), b = w.getBoundingClientRect(); w.scrollLeft += (r.left - b.left) - w.clientWidth*0.6; }
    S._flowNow = false; w.dataset.done = '1';
  }
}

/* Un único gancho tras cada dibujo */
const __pr19 = postRender;
postRender = function(){
  __pr19();
  fitStatus(); fitTabs(); rovingRadios(); arrangeHilos(); titleTruncated(); flowNow(); restoreFocus();
};
addEventListener('resize', ()=>{ fitStatus(); fitTabs(); });
// IV-06 · El esfuerzo compacto también se gira con flechas
document.addEventListener('keydown', e=>{ const t = e.target; if (!t.classList || !t.classList.contains('eff-c')) return;
  const d = {ArrowRight:1, ArrowUp:1, ArrowLeft:-1, ArrowDown:-1}[e.key]; if (!d) return; e.preventDefault(); ACT.effortcycle(t, e, d); });
// IV-10 · Un poco más de explorador para que los nombres se identifiquen; el chat conserva su prioridad
if (S.explorerW === 232) S.explorerW = 248;
/* ═══ Contraluz IV.2 · Resonancia ═══
   app20 · Preferencias de movimiento y sonido + motor ambiental independiente.
   El motor vive fuera de #app: un render() de la interfaz nunca lo reinicia, y él nunca toca la interfaz. */

/* ——— Preferencias: una sola fuente, guardada en este navegador ——— */
const MX_DEF = {intensity:'plena', dyn:true, frame:true, sndUI:true, sndHitos:true, vol:.6, mute:false, sound:false};
S.mx = Object.assign({}, MX_DEF, store.get('mx') || {});
// El audio nunca arranca solo: aunque la preferencia esté guardada, el contexto se crea con el primer gesto de esta visita
function mxSave(){ store.set('mx', S.mx); }
const sysReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// Intensidad efectiva 0 (sin movimiento) · 1 sutil · 2 plena · 3 ceremonia
function motionLevel(){ if (S.calma || sysReduced()) return 0; return {sutil:1, plena:2, ceremonia:3}[S.mx.intensity] ?? 2; }
const ambientDynamic = () => motionLevel() > 0 && S.mx.dyn && S.atmos==='viva';

/* ——— Motor ambiental ———
   Capa estática (#weave): urdimbre y semitono, una vez por tamaño y tema.
   Capa viva (#shuttle): trama que respira, nudos, lanzaderas y campo de luz tramado (Bayer 4×4 en retícula de 8 px).
   Capa de orillo (#selvage): tres hilos que recorren el perímetro de la ventana, por encima del vidrio pero solo en su canto. */
const AMB = { raf:0, last:0, t0:performance.now(), sources:[], frameRect:null, sel:{raf:0}, fps:12 };
const BAYER4 = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v=>v/16);

function ambThreads(w, h, t){
  const r = rng(WEAVE.seed); const out = []; const n = 13; const drift = t*0.000045;
  for (let k=0;k<n;k++){
    const y0 = h*(0.12 + 0.8*k/n) + (r()-.5)*40; const amp = 18 + r()*46; const f = 0.0012 + r()*0.0024; const ph = r()*6.28; const tilt = (r()-.5)*0.18;
    const br = 0.5 + r();  // cada hilo respira a su ritmo
    out.push(x => y0 + Math.sin(x*f + ph + drift*br)*amp*(1 + .06*Math.sin(drift*3*br + k)) + Math.sin(x*f*2.7 + ph*1.7 - drift*1.3)*amp*0.28 + (x-w/2)*tilt);
  }
  return out;
}

// Capa estática: lo que no se mueve nunca se repinta
drawWeave = function(){
  const c = $('#weave'); if (!c) return;
  const off = S.atmos==='apagada' || S.calma;
  document.body.classList.toggle('atmos-off', off);
  ambStop();
  if (off){ const sc = $('#shuttle'); if (sc) sc.getContext('2d').clearRect(0,0,sc.width,sc.height); return; }
  const dpr = Math.min(2, devicePixelRatio||1); const w = innerWidth, h = innerHeight;
  c.width = w*dpr; c.height = h*dpr; c.style.width = w+'px'; c.style.height = h+'px';
  const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,w,h);
  const dark = isDark(); const ink = dark ? '236,232,226' : '38,36,33';
  g.lineWidth = .6;
  for (let x = 6; x < w; x += 12){ g.strokeStyle = `rgba(${ink},.055)`; g.beginPath(); for (let y=0; y<=h; y+=24){ const xx = x + Math.sin(y*0.01 + x*0.03)*1.2; y? g.lineTo(xx,y) : g.moveTo(xx,y); } g.stroke(); }
  const step = 7;
  for (let y = step/2; y < h; y += step){ for (let x = step/2; x < w; x += step){
    const d = Math.hypot(x/w, y/h*0.9); const shade = Math.max(0, d - 0.55) * 1.7; if (shade <= 0.02) continue;
    const rr = Math.min(2.3, shade*2.2) * (0.85 + 0.15*Math.sin(x*0.07)*Math.cos(y*0.05));
    g.fillStyle = `rgba(${ink},${dark?.15:.13})`; g.beginPath(); g.arc(x, y, rr, 0, 6.283); g.fill();
  } }
  AMB.w = w; AMB.h = h; AMB.dark = dark; AMB.ink = ink;
  const sc = $('#shuttle'); if (sc){ sc.width = w*dpr; sc.height = h*dpr; sc.style.width = w+'px'; sc.style.height = h+'px'; AMB.g = sc.getContext('2d'); AMB.g.setTransform(dpr,0,0,dpr,0,0); }
  ambSync(); ambFrame(performance.now()); ambStart();
};
startShuttles = function(){ ambSync(); ambStart(); };

// Fuentes de luz: una por sesión que trabaja o que espera permiso. Cada una vaga por su propia sección.
function ambSync(){
  const live = Object.values(S.sessions).filter(s=>!S.archived[s.id]).map(s=>({id:s.id, st:sessState(s)})).filter(x=>x.st==='run'||x.st==='perm');
  const prev = Object.fromEntries(AMB.sources.map(s=>[s.id, s]));
  AMB.sources = live.map((x,i)=>{ const p = prev[x.id]; const r = rng([...x.id].reduce((a,c)=>a*31+c.charCodeAt(0), 7)>>>0);
    return p ? Object.assign(p, {st:x.st}) : {id:x.id, st:x.st, ax:.15+r()*.7, ay:.15+r()*.7, fx:.00003+r()*.00004, fy:.00002+r()*.00004, ph:r()*6.28, r:.16+r()*.08, a:0}; });
  AMB.shuttles = AMB.sources.filter(s=>s.st==='run').slice(0,4).map((s,i)=>({k:[1,4,7,2][i], x:(AMB.shuttles?.[i]?.x) ?? (i*0.31)*(AMB.w||innerWidth), v:0.022 + i*0.006}));
}

function ambFrame(t){
  const g = AMB.g; if (!g) return; const w = AMB.w, h = AMB.h, dark = AMB.dark, ink = AMB.ink;
  const dyn = ambientDynamic(); const tt = dyn ? t - AMB.t0 : 0;
  g.clearRect(0,0,w,h);
  // 1 · Campo de luz tramado (referencia: campo ambiental de Filigranas, en grises)
  if (AMB.sources.length){
    const C = 8, W = Math.ceil(w/C), H = Math.ceil(h/C), asp = w/h;
    const L = AMB.sources.map(s=>{ s.a += ((s.st==='perm'?.9:.62) - s.a) * (dyn ? .08 : 1);
      const breath = dyn ? (s.st==='perm' ? .78 + .22*Math.sin(tt*.0016 + s.ph) : .86 + .14*Math.sin(tt*.0009 + s.ph)) : 1;
      const cx = s.ax + Math.sin(tt*s.fx + s.ph)*.12, cy = s.ay + Math.cos(tt*s.fy + s.ph)*.1, rad = s.r*(s.st==='perm'?1.15:1);
      return { xs: Float32Array.from({length:W}, (_,i)=>{ const d = ((i/W - cx)*asp)/rad; return Math.exp(-d*d); }),
               ys: Float32Array.from({length:H}, (_,j)=>{ const d = (j/H - cy)/rad; return s.a*breath*Math.exp(-d*d); }) }; });
    g.fillStyle = dark ? 'rgba(255,248,236,.16)' : 'rgba(38,36,33,.085)';
    for (let j=0;j<H;j++) for (let i=0;i<W;i++){
      let l = 0; for (const q of L) l += q.xs[i]*q.ys[j];
      if (l < .05 || (l < .32 && l*3.1 < BAYER4[(j&3)*4 + (i&3)])) continue;
      const sz = Math.min(1, Math.sqrt(l)) * C * .62; if (sz < 1) continue; const o = (C - sz)/2;
      g.fillRect(i*C + o, j*C + o, sz, sz);
    }
  }
  // 2 · Trama: hilos sobre y bajo la urdimbre, con deriva lenta
  const T = ambThreads(w, h, tt); WEAVE.threads = T;
  T.forEach((fy, k)=>{ const strong = k%3===1;
    for (let x0 = -12; x0 < w+12; x0 += 24){ const over = ((Math.floor(x0/24) + k) % 2) === 0;
      g.beginPath(); for (let x=x0; x<=x0+(over?24:20); x+=4){ const y = fy(x); x===x0? g.moveTo(x,y) : g.lineTo(x,y); }
      if (over){ g.strokeStyle = `rgba(0,0,0,${dark?.32:.07})`; g.lineWidth = strong?2.6:1.8; g.save(); g.translate(.8,1.4); g.stroke(); g.restore(); }
      g.strokeStyle = `rgba(${ink},${over?(strong?(dark?.74:.6):(dark?.44:.34)):(dark?.17:.13)})`; g.lineWidth = strong?1.6:1.05; g.stroke();
      if (over && strong){ g.strokeStyle = `rgba(255,255,255,${dark?.10:.55})`; g.lineWidth=.5; g.save(); g.translate(-.4,-.6); g.stroke(); g.restore(); } } });
  for (let x = 40; x < w; x += 9){ const a = T[1](x), b = T[4](x); if (Math.abs(a-b) < 1.4){ g.fillStyle = `rgba(${ink},${dark?.55:.6})`; g.beginPath(); g.arc(x, a, 2.4, 0, 6.283); g.fill(); x += 60; } }
  // 3 · Lanzaderas: una por ejecución real; su estela ilumina el hilo
  if (dyn) (AMB.shuttles||[]).forEach(sh=>{ const f = T[sh.k]; if (!f) return; const y = f(sh.x);
    const grad = g.createLinearGradient(sh.x-140, 0, sh.x, 0); grad.addColorStop(0, `rgba(${dark?'255,250,240':'255,255,255'},0)`); grad.addColorStop(1, `rgba(${dark?'255,250,240,.5':'255,255,255,.95'})`);
    g.strokeStyle = grad; g.lineWidth = 1.6; g.beginPath(); for (let x = sh.x-140; x <= sh.x; x += 4){ const yy = f(x); x===sh.x-140? g.moveTo(x,yy):g.lineTo(x,yy); } g.stroke();
    g.fillStyle = dark ? 'rgba(255,250,240,.85)' : 'rgba(35,33,30,.72)'; g.beginPath(); g.ellipse(sh.x, y, 4.5, 1.8, Math.atan2(f(sh.x+2)-y, 2), 0, 6.283); g.fill(); });
}
function ambTick(t){
  AMB.raf = 0;
  if (document.hidden || !ambientDynamic()) return;            // invisible o estático: el reloj se detiene
  const speed = AMB.rush && t < AMB.rush ? 6 : 1;
  if (t - AMB.last >= 1000/AMB.fps){ const dt = Math.min(90, t - (AMB.last||t)); AMB.last = t;
    (AMB.shuttles||[]).forEach(sh=>{ sh.x += sh.v*dt*speed; if (sh.x > AMB.w+60) sh.x = -60; });
    ambFrame(t); }
  AMB.raf = requestAnimationFrame(ambTick);
}
function ambStart(){ if (!AMB.raf && ambientDynamic() && !document.hidden) AMB.raf = requestAnimationFrame(ambTick); selvageStart(); }
function ambStop(){ cancelAnimationFrame(AMB.raf); AMB.raf = 0; }
document.addEventListener('visibilitychange', ()=>{ if (document.hidden){ ambStop(); selvageStop(); } else { ambFrame(performance.now()); ambStart(); } });

/* ——— Orillo: tres hilos guía que recorren el canto de la ventana ———
   Arriba (desde la derecha, se desvanece antes de los semáforos), por el canto derecho y por el canto inferior.
   Nudo en la esquina superior derecha, lejos de la navegación. Se dibuja sobre el canto (0–6 px), nunca sobre contenido. */
function selvageMount(){ if ($('#selvage')) return; const c = document.createElement('canvas'); c.id = 'selvage'; c.setAttribute('aria-hidden','true'); document.body.insertBefore(c, $('#layers')); }
function selvageRect(){ const win = $('#win'); if (!win || S.closed) return null; const r = win.getBoundingClientRect(); if ((!document.documentElement.hasAttribute('data-native') && r.left < 2) || r.width < 300) return null; return r; }
function selvageDraw(t){
  const c = $('#selvage'); if (!c) return; const r = AMB.frameRect;
  const show = r && S.mx.frame && S.atmos!=='apagada' && !S.calma;
  c.style.display = show ? '' : 'none'; if (!show) return;
  const dpr = Math.min(2, devicePixelRatio||1), W = innerWidth, H = innerHeight;
  if (c.width !== W*dpr || c.height !== H*dpr){ c.width = W*dpr; c.height = H*dpr; c.style.width = W+'px'; c.style.height = H+'px'; }
  const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,W,H);
  const dark = isDark(), ink = dark ? '240,236,230' : '40,37,33'; const ph = (t||0) * 0.00035;
  const L = r.left, T = r.top, R = r.right, B = r.bottom;
  // Trayectoria paramétrica de cada hilo: [x,y] y alfa de llegada (para desvanecer cerca de los semáforos)
  const paths = [
    {n: Math.round((r.width-120)/18), f: u => { const x = R - 16 - u*(r.width-140); return [x, T + 4.2 + Math.sin(u*9 + ph)*1.3, Math.min(1, (x - L - 120)/90)]; }},
    {n: Math.round((r.height-30)/18), f: u => [R - 4.2 + Math.sin(u*11 + ph*1.2 + 1)*1.2, T + 14 + u*(r.height-30), 1]},
    {n: Math.round((r.width-30)/18), f: u => [L + 14 + u*(r.width-28), B - 3.2 + Math.sin(u*13 + ph*.8 + 2)*1.0, Math.min(1, u*8, (1-u)*8)]},
  ];
  paths.forEach((p, k)=>{ for (let i = 0; i < p.n; i++){ const over = (i+k)%2===0;
    const pts = []; for (let j = 0; j <= 6; j++) pts.push(p.f((i + j/6)/p.n)); const a = Math.max(0, pts[3][2]); if (a <= 0) continue;
    g.beginPath(); pts.forEach(([x,y],j)=> j ? g.lineTo(x,y) : g.moveTo(x,y));
    if (over){ g.strokeStyle = `rgba(0,0,0,${(dark?.45:.10)*a})`; g.lineWidth = 2.4; g.save(); g.translate(.6,1.1); g.stroke(); g.restore(); }
    g.strokeStyle = `rgba(${ink},${(over ? (dark?.40:.38) : (dark?.11:.11))*a})`; g.lineWidth = over?1.3:.9; g.stroke();
    if (over && !dark){ g.strokeStyle = `rgba(255,255,255,${.7*a})`; g.lineWidth = .5; g.save(); g.translate(-.3,-.5); g.stroke(); g.restore(); } } });
  // Nudo de esquina con dos cabos
  g.fillStyle = `rgba(${ink},${dark?.72:.75})`; g.beginPath(); g.arc(R-6, T+6, 2.8, 0, 6.283); g.fill();
  g.strokeStyle = `rgba(${ink},.45)`; g.lineWidth = .8; g.beginPath(); g.moveTo(R-6,T+6); g.quadraticCurveTo(R-16, T+16, R-13, T+25); g.moveTo(R-6,T+6); g.quadraticCurveTo(R-19, T+11, R-27, T+13); g.stroke();
  // Brillo que recorre el orillo cuando hay lanzaderas: luz que pasa por el hilo, no un punto de neón
  if (ambientDynamic() && AMB.shuttles?.length){
    const per = r.width*2 + r.height; AMB.glints = AMB.shuttles.map((_,i)=> ((t||0)*0.06 + i*per/AMB.shuttles.length) % per);
    AMB.glints.forEach(d=>{ let x, y; if (d < r.width){ x = R - d; y = T + 4.2; if (x < L + 160) return; } else if (d < r.width + r.height){ x = R - 4.2; y = T + (d - r.width); } else { x = L + (d - r.width - r.height); y = B - 3.2; }
      const gr = g.createRadialGradient(x, y, 0, x, y, 7); gr.addColorStop(0, `rgba(${dark?'255,250,240,.42':'255,255,255,.9'})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(x-7, y-7, 14, 14); });
  }
}
function selvageTick(t){ AMB.sel.raf = 0; if (document.hidden || !ambientDynamic() || !S.mx.frame) return;
  if (t - (AMB.sel.last||0) >= 1000/14){ AMB.sel.last = t; selvageDraw(t); }
  AMB.sel.raf = requestAnimationFrame(selvageTick); }
function selvageStart(){ selvageDraw(performance.now()); if (!AMB.sel.raf && ambientDynamic() && S.mx.frame && !document.hidden) AMB.sel.raf = requestAnimationFrame(selvageTick); }
function selvageStop(){ cancelAnimationFrame(AMB.sel.raf); AMB.sel.raf = 0; }

// Sincronía con la interfaz: solo se lee estado; el motor decide si debe repintar o detenerse
const __pr20 = postRender;
postRender = function(){
  __pr20(); selvageMount();
  const r = selvageRect(); const rk = r ? [r.left,r.top,r.width,r.height].map(Math.round).join(',') : '';
  if (rk !== AMB.rk){ AMB.rk = rk; AMB.frameRect = r; selvageDraw(performance.now()); }
  const sk = Object.values(S.sessions).map(s=>s.id+':'+sessState(s)).join('|') + S.mx.intensity + S.mx.dyn + S.mx.frame + S.calma + S.atmos;
  if (sk !== AMB.sk){ AMB.sk = sk; ambSync(); if (!ambientDynamic()){ ambStop(); selvageStop(); ambFrame(performance.now()); selvageDraw(0); } else ambStart(); }
};
addEventListener('resize', ()=>{ AMB.rk = null; });

/* Textura del marco: lino y semitono vuelven a verse; solo se protegen las bandas de texto (cabecera y estado) */
drawFrameTex = function(){
  const root = document.documentElement;
  const grain = S.grain && !S.calma;
  if (!grain){ root.style.removeProperty('--frame-tex'); return; }
  const w = Math.round(innerWidth/S.ts - (S.zoomed||innerWidth<=760?0:28)), h = Math.round(innerHeight/S.ts - (S.zoomed||innerWidth<=760?0:28));
  if (w < 200 || h < 200) return;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const dark = isDark(); const ink = dark ? '240,236,230' : '40,37,33';
  const protect = (x, y) => (y < 48 && x < 420) || (y > h - 30);
  for (let y = 0; y < h; y += 4) for (let x = (y/4)%2?2:0; x < w; x += 4){ g.fillStyle = `rgba(${ink},${protect(x,y)?(dark?.012:.016):(dark?.024:.03)})`; g.fillRect(x, y, 2, 1); }
  const dots = (cx, cy, rad, a) => { for (let y = cy-rad; y < cy+rad; y += 6) for (let x = cx-rad; x < cx+rad; x += 6){ const d = Math.hypot(x-cx, y-cy)/rad; if (d>1||x<0||y<0||x>w||y>h||protect(x,y)) continue; const rr = (1-d)*1.7; if (rr<.3) continue; g.fillStyle = `rgba(${ink},${a})`; g.beginPath(); g.arc(x + ((y/6|0)%2?3:0), y, rr, 0, 6.283); g.fill(); } };
  dots(0, h, 280, dark?.16:.13); dots(w, 0, 190, dark?.11:.09);
  root.style.setProperty('--frame-tex', `url(${c.toDataURL('image/png')})`);
};
/* app21 · Lenguaje de movimiento «Telar»
   Ocho gestos propios, todos derivados del tejido, del instrumento y de la óptica:
   · Pasada      la vista nueva se teje con un hilo que la recorre (navegación, sesión)
   · Batán       compresión breve y asiento (enviar)
   · Lanzadera   un hilo cruza de un punto a otro y queda tendido un instante (delegar)
   · Lente       iris y enfoque (abrir herramientas); el cierre se pliega como una persiana
   · Registro    tope mecánico con rebote mínimo (interruptores, mandos, pestañas)
   · Revelado    semitono que se disuelve en imagen (artefactos)
   · Nudo        el hilo se enlaza y se cierra en un punto (tareas, guardado, pruebas)
   · Rotura      el hilo se parte y deshilacha (errores)
   Los hitos mayores (proyecto completado) tejen la ventana entera; el resto vive en su elemento.
   Un único observador compara el estado antes y después de cada dibujo: cada evento suena y se mueve una vez. */

const FX = { flip:new Map(), seenToasts:new Set(), ready:false };
function fxLayer(){ let l = $('#fx'); if (!l){ l = document.createElement('div'); l.id = 'fx'; l.setAttribute('aria-hidden','true'); document.body.appendChild(l); } return l; }
const ML = () => motionLevel();
const D = ms => { const L = ML(); return L===1 ? ms*.72 : L===3 ? ms*1.3 : ms; };
const EASE = {out:'cubic-bezier(.2,.8,.2,1)', detent:'cubic-bezier(.3,1.5,.55,1)', beat:'cubic-bezier(.5,0,.2,1)', inout:'cubic-bezier(.6,0,.2,1)'};
const inkRGB = () => isDark() ? '240,236,230' : '38,36,33';
function elR(x){ const el = typeof x==='string' ? $(x) : x; if (!el) return null; const r = el.getBoundingClientRect(); return r.width||r.height ? r : null; }
function visible(r){ return r && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; }

/* ——— Gestos ——— */
// Pasada: barrido con un hilo en el borde que avanza
function fxPass(el, dir='down', ms=320){
  if (!el || ML() < 1) return; const r = elR(el); if (!visible(r)) return;
  const from = {down:'inset(0 0 100% 0)', up:'inset(100% 0 0 0)', right:'inset(0 100% 0 0)', left:'inset(0 0 0 100%)'}[dir];
  el.animate([{clipPath:from, opacity:.4}, {clipPath:'inset(0 0 0 0)', opacity:1}], {duration:D(ms), easing:EASE.inout});
  const vert = dir==='down'||dir==='up'; const line = document.createElement('i'); line.className = 'fx-weft ' + (vert?'h':'v');
  Object.assign(line.style, vert ? {left:r.left+'px', width:r.width+'px', top:(dir==='down'?r.top:r.bottom)+'px'} : {top:r.top+'px', height:r.height+'px', left:(dir==='right'?r.left:r.right)+'px'});
  fxLayer().appendChild(line);
  const d = vert ? (dir==='down'? r.height : -r.height) : (dir==='right'? r.width : -r.width);
  line.animate([{transform:`translate${vert?'Y':'X'}(0)`, opacity:0}, {opacity:1, offset:.15}, {opacity:.9, offset:.85}, {transform:`translate${vert?'Y':'X'}(${d}px)`, opacity:0}], {duration:D(ms), easing:EASE.inout}).onfinish = ()=>line.remove();
}
// Batán
function fxBeat(el){ if (!el || ML() < 1) return; el.animate([{transform:'none'}, {transform:'translateY(2px) scaleY(.975)', offset:.35}, {transform:'translateY(-1px) scaleY(1.004)', offset:.7}, {transform:'none'}], {duration:D(300), easing:EASE.beat, composite:'add'}); }
// Registro: tope mecánico
function fxDetent(el, px=0){ if (!el || ML() < 1) return; el.animate([{transform:`translateX(${px}px)`}, {transform:'none'}], {duration:D(200), easing:EASE.detent, composite:'add'}); }
// Lanzadera: hilo con lanzadera entre dos rectángulos
function fxShuttle(a, b, opts={}){
  if (ML() < 1 || !a || !b) return;
  const c = document.createElement('canvas'); const dpr = Math.min(2, devicePixelRatio||1); c.width = innerWidth*dpr; c.height = innerHeight*dpr; c.style.width = innerWidth+'px'; c.style.height = innerHeight+'px';
  fxLayer().appendChild(c); const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); const ink = inkRGB();
  const x0 = a.right - 6, y0 = a.top + a.height/2, x1 = b.left + 8, y1 = b.top + b.height/2;
  const cx = (x0+x1)/2 + (opts.bend||0), cy = Math.min(y0,y1) - Math.max(40, Math.abs(x1-x0)*.25);
  const P = u => [(1-u)*(1-u)*x0 + 2*(1-u)*u*cx + u*u*x1, (1-u)*(1-u)*y0 + 2*(1-u)*u*cy + u*u*y1];
  const T = D(opts.ms || 720), hold = D(380), t0 = performance.now();
  const step = now => { const k = (now - t0)/T; g.clearRect(0,0,innerWidth,innerHeight);
    const u = Math.min(1, EASEF(k)); const fade = k > 1 ? Math.max(0, 1 - (now - t0 - T)/hold) : 1;
    g.lineWidth = 1.4; g.setLineDash([7,5]); g.lineDashOffset = -now*.03; g.strokeStyle = `rgba(${ink},${.75*fade})`;
    g.beginPath(); for (let i=0;i<=40;i++){ const [x,y] = P(u*i/40); i? g.lineTo(x,y) : g.moveTo(x,y); } g.stroke(); g.setLineDash([]);
    const [sx, sy] = P(u), [qx, qy] = P(Math.min(1, u+.01)); const ang = Math.atan2(qy-sy, qx-sx);
    if (k <= 1){ g.save(); g.translate(sx, sy); g.rotate(ang); g.fillStyle = `rgba(${ink},.92)`; g.beginPath(); g.ellipse(0,0,8,2.6,0,0,6.283); g.fill(); g.fillStyle = isDark()?'rgba(20,20,22,.9)':'rgba(255,255,255,.9)'; g.fillRect(-3,-.6,6,1.2); g.restore(); }
    if (k > 1){ g.fillStyle = `rgba(${ink},${fade})`; g.beginPath(); g.arc(x1, y1, 2.6 + (1-fade)*3, 0, 6.283); g.fill(); }
    if (k < 1 + hold/T) requestAnimationFrame(step); else c.remove(); };
  requestAnimationFrame(step);
}
const EASEF = k => k<.5 ? 4*k*k*k : 1 - Math.pow(-2*k+2, 3)/2;
// Nudo: el hilo se enlaza y se cierra; el anillo se expande como una onda en el tejido
function fxKnot(el, opts={}){
  const r = elR(el); if (!visible(r) || ML() < 1) return;
  const x = opts.x ?? (r.left + Math.min(16, r.width/2)), y = opts.y ?? (r.top + r.height/2), s = opts.size || 14;
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('class','fx-knot'); svg.setAttribute('viewBox','-20 -20 40 40');
  Object.assign(svg.style, {left:(x-s*1.5)+'px', top:(y-s*1.5)+'px', width:(s*3)+'px', height:(s*3)+'px'});
  svg.innerHTML = `<path class="k-th" d="M-18 4 C -8 4, -6 -10, 0 -10 C 7 -10, 8 2, 0 4 C -7 6, -6 -4, 2 -2 C 8 0, 10 4, 18 4"/><circle class="k-dot" r="2.4"/><circle class="k-ring" r="4"/>`;
  fxLayer().appendChild(svg); const th = svg.querySelector('.k-th'), dot = svg.querySelector('.k-dot'), ring = svg.querySelector('.k-ring');
  const len = 90; th.style.strokeDasharray = len;
  th.animate([{strokeDashoffset:len, transform:'scale(1)'}, {strokeDashoffset:0, transform:'scale(1)', offset:.55}, {strokeDashoffset:0, transform:'scale(.15)', opacity:.2}], {duration:D(620), easing:EASE.out, fill:'forwards'});
  dot.animate([{transform:'scale(0)'}, {transform:'scale(0)', offset:.6}, {transform:'scale(1.4)', offset:.8}, {transform:'scale(1)'}], {duration:D(700), easing:EASE.detent, fill:'forwards'});
  ring.animate([{transform:'scale(.5)', opacity:0}, {opacity:0, offset:.62}, {transform:'scale(1)', opacity:.8, offset:.7}, {transform:'scale(4.2)', opacity:0}], {duration:D(1000), easing:EASE.out, fill:'forwards'}).onfinish = ()=>svg.animate([{opacity:1},{opacity:0}], {duration:240}).onfinish = ()=>svg.remove();
}
// Rotura: un hilo tenso cruza el elemento y se parte; los cabos se deshilachan
function fxSnap(el){
  const r = elR(el); if (!visible(r)) return;
  if (ML() < 1){ return; }
  const y = r.top + Math.min(r.height/2, 22), w = Math.min(r.width, 260), x = r.left + (r.width - w)/2;
  const wrap = document.createElement('div'); wrap.className = 'fx-snap'; Object.assign(wrap.style, {left:x+'px', top:(y-1)+'px', width:w+'px'});
  wrap.innerHTML = '<i class="l"></i><i class="r"></i>' + Array.from({length:6},(_,i)=>`<b style="--i:${i}"></b>`).join('');
  fxLayer().appendChild(wrap);
  const [l, rr] = wrap.querySelectorAll('i');
  l.animate([{transform:'none'}, {transform:'translateX(-2px)', offset:.18}, {transform:'translate(-18px, 10px) rotate(-14deg)', opacity:0}], {duration:D(560), easing:EASE.out, fill:'forwards'});
  rr.animate([{transform:'none'}, {transform:'translateX(2px)', offset:.18}, {transform:'translate(18px, 12px) rotate(12deg)', opacity:0}], {duration:D(560), easing:EASE.out, fill:'forwards'});
  wrap.querySelectorAll('b').forEach((b,i)=> b.animate([{transform:'none', opacity:0}, {opacity:1, offset:.2}, {transform:`translate(${(i-2.5)*7}px, ${14+i%3*6}px) rotate(${(i-2.5)*30}deg)`, opacity:0}], {duration:D(620), delay:60, easing:EASE.out, fill:'forwards'}));
  el.animate([{transform:'none'}, {transform:'translateX(-3px)'}, {transform:'translateX(2px)'}, {transform:'translateX(-1px)'}, {transform:'none'}], {duration:D(320), composite:'add'});
  setTimeout(()=>wrap.remove(), D(760));
}
// Revelado: el semitono cubre el elemento y se disuelve
function fxReveal(el){
  const r = elR(el); if (!visible(r) || ML() < 1) return;
  const o = document.createElement('div'); o.className = 'fx-reveal'; Object.assign(o.style, {left:r.left+'px', top:r.top+'px', width:r.width+'px', height:r.height+'px', borderRadius:getComputedStyle(el).borderRadius});
  fxLayer().appendChild(o);
  o.animate([{'--dot':'6px', opacity:1}, {'--dot':'3px', opacity:1, offset:.45}, {'--dot':'0px', opacity:0}], {duration:D(820), easing:EASE.out, fill:'forwards'}).onfinish = ()=>o.remove();
  el.animate([{filter:'contrast(1.4) grayscale(1) blur(1.2px)'}, {filter:'none'}], {duration:D(820), easing:EASE.out});
}
// Lente: iris desde el origen y enfoque
function fxIris(el, origin){
  const r = elR(el); if (!r || ML() < 1) return;
  const ox = origin ? origin.left + origin.width/2 - r.left : r.width, oy = origin ? origin.top + origin.height/2 - r.top : 0;
  const R = Math.hypot(Math.max(ox, r.width-ox), Math.max(oy, r.height-oy));
  el.animate([{clipPath:`circle(0px at ${ox}px ${oy}px)`, filter:'blur(5px)'}, {clipPath:`circle(${R}px at ${ox}px ${oy}px)`, filter:'blur(0)'}], {duration:D(420), easing:EASE.out});
}
// Fantasma: copia de lo que se cierra para que salga con su propio gesto
function fxGhost(el, frames, ms=260){
  if (!el || ML() < 1) return; const r = elR(el); if (!visible(r)) return;
  const g = el.cloneNode(true); g.removeAttribute('id'); g.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id')); g.classList.add('fx-ghost');
  Object.assign(g.style, {position:'fixed', left:r.left+'px', top:r.top+'px', width:r.width+'px', height:r.height+'px', margin:0, zoom:S.ts!==1?S.ts:''});
  if (S.ts!==1) Object.assign(g.style, {left:r.left/S.ts+'px', top:r.top/S.ts+'px', width:r.width/S.ts+'px', height:r.height/S.ts+'px'});
  fxLayer().appendChild(g); g.animate(frames, {duration:D(ms), easing:EASE.inout, fill:'forwards'}).onfinish = ()=>g.remove();
}
// Encendido de instrumento: línea de osciloscopio que se abre (terminales)
function fxPowerOn(el){ if (!el || ML() < 1) return; el.animate([{clipPath:'inset(50% 50% 50% 50%)', filter:'brightness(2)'}, {clipPath:'inset(calc(50% - 1px) 0 calc(50% - 1px) 0)', filter:'brightness(1.6)', offset:.4}, {clipPath:'inset(0 0 0 0)', filter:'none'}], {duration:D(420), easing:EASE.inout}); }
// Papel que sale de la ranura (avisos)
function fxSlot(el){ if (!el || ML() < 1) return; el.animate([{clipPath:'inset(0 0 100% 0)', transform:'translateY(-8px)'}, {clipPath:'inset(0 0 0 0)', transform:'none'}], {duration:D(340), easing:EASE.out}); }
// Péndulo de la campana
function fxSwing(el){ if (!el || ML() < 1) return; el.animate([{transform:'rotate(0)'}, {transform:'rotate(16deg)'}, {transform:'rotate(-11deg)'}, {transform:'rotate(6deg)'}, {transform:'rotate(-3deg)'}, {transform:'rotate(0)'}], {duration:D(720), easing:'ease-out'}); }
// Hito mayor: la ventana entera se teje y se sella
function fxLoom(title, sub){
  const win = $('#win'); const r = elR(win); if (!r) return;
  if (ML() < 2){ fxKnot(win, {x:r.left + r.width/2, y:r.top + r.height/2, size:22}); return; }
  const c = document.createElement('canvas'); const dpr = Math.min(2, devicePixelRatio||1); c.width = innerWidth*dpr; c.height = innerHeight*dpr; c.style.width = innerWidth+'px'; c.style.height = innerHeight+'px';
  fxLayer().appendChild(c); const g = c.getContext('2d'); g.setTransform(dpr,0,0,dpr,0,0); const dark = isDark(), ink = inkRGB();
  const T = D(2300), t0 = performance.now(); const cx = r.left + r.width/2, cy = r.top + r.height/2; const warps = Math.floor(r.width/22), wefts = 9;
  const step = now => { const k = (now - t0)/T; g.clearRect(0,0,innerWidth,innerHeight);
    const fade = k > .82 ? Math.max(0, 1 - (k-.82)/.18) : 1;
    // velo
    g.fillStyle = dark ? `rgba(10,10,12,${.35*Math.min(1,k*4)*fade})` : `rgba(240,237,232,${.45*Math.min(1,k*4)*fade})`; g.fillRect(r.left, r.top, r.width, r.height);
    // urdimbre que baja
    g.lineWidth = 1; for (let i=0;i<warps;i++){ const kk = Math.max(0, Math.min(1, (k*1.8 - i/warps*.35))); if (!kk) continue; const x = r.left + 11 + i*22;
      g.strokeStyle = `rgba(${ink},${.28*fade})`; g.beginPath(); g.moveTo(x, r.top); g.lineTo(x, r.top + r.height*EASEF(kk)); g.stroke(); }
    // pasadas de trama, con la lanzadera
    for (let j=0;j<wefts;j++){ const kk = Math.max(0, Math.min(1, (k - .18 - j*.045)*3.2)); if (!kk) continue; const y = r.top + r.height*(.14 + j*.09); const xe = r.left + r.width*EASEF(kk);
      for (let x0 = r.left; x0 < xe; x0 += 22){ const over = ((x0/22|0) + j)%2===0; g.strokeStyle = `rgba(${ink},${(over?.8:.22)*fade})`; g.lineWidth = over?1.6:1; g.beginPath(); g.moveTo(x0, y); g.lineTo(Math.min(x0+22, xe), y); g.stroke(); }
      if (kk < 1){ g.fillStyle = `rgba(${ink},.95)`; g.beginPath(); g.ellipse(xe, y, 9, 2.8, 0, 0, 6.283); g.fill(); } }
    // sello
    const sk = Math.max(0, Math.min(1, (k - .58)*4));
    if (sk){ const R = 64 + (1-EASEF(sk))*30; g.save(); g.globalAlpha = fade*sk;
      g.fillStyle = dark ? 'rgba(28,29,32,.96)' : 'rgba(250,248,244,.97)'; g.beginPath(); g.arc(cx, cy, R, 0, 6.283); g.fill();
      g.strokeStyle = `rgba(${ink},.85)`; g.lineWidth = 1.2; g.beginPath(); g.arc(cx, cy, R-6, 0, 6.283); g.stroke();
      for (let i=0;i<72;i++){ const a = i/72*6.283; g.beginPath(); g.moveTo(cx+Math.cos(a)*(R-1), cy+Math.sin(a)*(R-1)); g.lineTo(cx+Math.cos(a)*(R-4), cy+Math.sin(a)*(R-4)); g.stroke(); }
      g.fillStyle = `rgba(${ink},.95)`; g.textAlign = 'center'; g.font = 'italic 26px "Instrument Serif", Georgia, serif'; g.fillText(title, cx, cy+4);
      g.font = '500 9.5px "Geist Mono", ui-monospace, monospace'; g.fillText(sub.toUpperCase(), cx, cy+24); g.restore(); }
    if (k < 1) requestAnimationFrame(step); else c.remove(); };
  requestAnimationFrame(step);
}

/* ——— Registro físico: controles que se redibujan conservan su recorrido (FLIP) ——— */
const FLIP_SEL = '.s3-thumb, .rk-paddle, .kn-face, .seg button.on, .slide3, .lab-fader-cap';
function flipKey(el){ const host = el.closest('[data-k],[aria-label],[role="radiogroup"]'); return (el.className.baseVal ?? el.className) + '|' + (host?.dataset?.k || host?.getAttribute('aria-label') || ''); }
function flipCapture(){ FX.flip.clear(); if (ML() < 1) return; $$(FLIP_SEL).slice(0, 40).forEach(el=>{ const k = flipKey(el); if (FX.flip.has(k)) return; FX.flip.set(k, {r:el.getBoundingClientRect(), t:getComputedStyle(el).transform}); });
  $$('.switch').forEach(el=>{ FX.flip.set('sw|'+(el.dataset.k||el.getAttribute('aria-label')), {on:el.getAttribute('aria-checked')}); }); }
function flipPlay(){
  if (ML() < 1 || !FX.flip.size) return;
  $$(FLIP_SEL).forEach(el=>{ const p = FX.flip.get(flipKey(el)); if (!p) return; const r = el.getBoundingClientRect(); const t = getComputedStyle(el).transform;
    const dx = (p.r.left - r.left)/S.ts, dy = (p.r.top - r.top)/S.ts; if (Math.abs(dx) < .5 && Math.abs(dy) < .5 && p.t===t) return;
    el.animate([{transform:`translate(${dx}px, ${dy}px) ${p.t==='none'?'':p.t}`}, {transform:t==='none'?'none':t}], {duration:D(240), easing:EASE.detent}); });
  $$('.switch').forEach(el=>{ const p = FX.flip.get('sw|'+(el.dataset.k||el.getAttribute('aria-label'))); if (!p || p.on===el.getAttribute('aria-checked')) return; const on = el.getAttribute('aria-checked')==='true';
    try { el.animate({left: on ? ['2px','18px'] : ['18px','2px']}, {duration:D(220), easing:EASE.detent, pseudoElement:'::after'}); } catch(_){} });
  FX.flip.clear();
}

/* ——— Observador de estado: un dibujo, una comparación ——— */
function snap(){
  const tr = trayOf(S.project);
  return {
    dest:S.dest, session:S.session, lens:S.lens.open ? S.lens.tool : '', hilos:S.hilos.open && S.dest==='workbench',
    threads:Object.fromEntries(Object.entries(S.threads).map(([k,v])=>[k, v.length])),
    streams:Object.keys(S.streams).join(','), perm:S.perms.p1.state,
    tasks:Object.fromEntries(S.tasks.map(t=>[t.id, t.state])), ci:S.act.ciDone, merged:S.act.merged, prStale:S.act.prStale,
    terms:Object.keys(S.terms).length, tabs:tr.tabs.map(t=>t.id).join(','), tab:tr.active, trayHidden:trayHidden(tr),
    saved:S.lens.tabs.archivos.filter(t=>t.stitch).map(t=>t.id).join(','), saveErr:S.lens.tabs.archivos.filter(t=>t.saveErr).map(t=>t.id).join(','),
    sendErr:Object.keys(S.sendErr).filter(k=>S.sendErr[k]).join(','), attn:attention().length, arts:(typeof ARTIFACTS!=='undefined'?ARTIFACTS.length:0),
    theme:document.documentElement.dataset.theme, sheet:!!S.sheet, palette:!!S.palette, toasts:S.toasts.map(t=>t.id).join(','),
  };
}
function emit(ev, data={}){ (FX.on[ev]||(()=>{}))(data); }
FX.on = {
  nav:({from, to})=>{ cue('nav'); const a = DEST_ORDER.indexOf(from), b = DEST_ORDER.indexOf(to); fxPass($('.mesa'), b > a ? 'down' : 'up', 340); },
  session:()=>{ cue('pestana'); fxPass($('.thread, #thread'), 'right', 300); },
  lensOpen:()=>{ cue('herramienta'); fxIris($('#lens'), elR('[data-act="toolsmenu"]')); },
  lensClose:({ghost})=>{ cue('herramienta', {close:true}); },
  hilos:({open})=>{ cue('herramienta', {close:!open}); if (open) fxPass($('.s-hilos .hilos, .hilos'), 'left', 280); },
  send:({sid})=>{ cue('enviar'); fxBeat($('.composer')); const turns = $$('.u-turn'); const last = turns[turns.length-1]; if (last && ML()>0){ const cr = elR('.composer'), br = elR(last); if (cr && br) last.animate([{transform:`translateY(${Math.min(120, cr.top - br.top)}px) scale(.97)`, opacity:.2}, {transform:'none', opacity:1}], {duration:D(380), easing:EASE.out}); } },
  delegate:({from, to})=>{ cue('delegar'); fxShuttle(elR(from), elR(to)); },
  permAsk:()=>{ cue('permiso'); const c = $('.perm'); if (c && ML()>0) c.animate([{boxShadow:'0 0 0 0 rgba(128,128,128,.0)'}, {boxShadow:'0 0 0 6px rgba(128,128,128,.18)'}, {boxShadow:'0 0 0 0 rgba(128,128,128,0)'}], {duration:D(900), iterations:2}); },
  permOk:()=>{ cue('permitido'); fxKnot($('.perm, .notice') || $('#thread')); },
  permDeny:()=>{ cue('error'); fxSnap($('.perm') || $('#thread')); },
  task:({id})=>{ cue('tarea', {key:'task-'+id}); const row = $(`[data-act="task"][data-id="${id}"], [data-act="seltask"][data-id="${id}"], .f-task[data-id="${id}"]`); fxKnot(row || $('.mesa')); },
  testsPass:()=>{ cue('pruebas', {key:'ci-'+S.act.prHead}); const checks = $$('.ci-row, .f-ci circle, .check'); (checks.length ? checks.slice(0,5) : [$('.mesa')]).forEach((c,i)=>setTimeout(()=>fxKnot(c, {size:10}), i*90)); },
  project:()=>{ cue('proyecto', {key:'merge-'+S.act.mergeSha}); fxLoom('Telar completo', 'PR integrado · ' + (S.act.mergeSha||'') ); },
  artifact:()=>{ cue('artefacto'); const a = $$('.art3, .art-card')[0]; fxReveal(a); },
  save:({id})=>{ cue('guardar', {key:'save-'+id+'-'+performance.now()}); fxKnot($(`[data-tab="${CSS.escape(id)}"]`) || $('.lens-tabs'), {size:10}); },
  error:({el})=>{ cue('error'); fxSnap(el); },
  termNew:()=>{ cue('terminal'); fxPowerOn($('.tpane.focus') || $$('.tpane').pop()); const t = $('.ttab.on'); if (t && ML()>0) t.animate([{clipPath:'inset(0 100% 0 0)'}, {clipPath:'inset(0 0 0 0)'}], {duration:D(260), easing:EASE.out}); },
  tab:()=>{ cue('pestana'); fxDetent($('.ttab.on'), 0); const on = $('.ttab.on'); if (on && ML()>0) on.animate([{boxShadow:'inset 0 -2px 0 transparent'}, {boxShadow:'inset 0 -2px 0 var(--t1)'}, {boxShadow:'inset 0 -2px 0 transparent'}], {duration:D(420)}); },
  tray:({show})=>{ cue('registro', {off:!show}); if (show){ const t = $('.tray'); if (t && ML()>0) t.animate([{transform:'translateY(24px)', opacity:.3}, {transform:'none', opacity:1}], {duration:D(260), easing:EASE.out}); } },
  attn:()=>{ cue('aviso'); fxSwing($('[data-act="attn"] svg')); },
  toast:({el})=>{ if (performance.now() - (SND.lastHito||0) > 300) cue('aviso'); fxSlot(el); },
  theme:()=>{},
  sheet:()=>{ const s = $('.sheet'); if (s && ML()>0) s.animate([{transform:'translateY(-10px) scaleY(.96)', opacity:0, transformOrigin:'top'}, {transform:'none', opacity:1}], {duration:D(240), easing:EASE.out}); },
};
function diffEmit(a, b){
  if (!a) return;
  if (a.dest !== b.dest) emit('nav', {from:a.dest, to:b.dest});
  else if (a.session !== b.session && b.dest==='workbench') emit('session');
  if (!a.lens && b.lens) emit('lensOpen'); else if (a.lens && !b.lens) emit('lensClose');
  else if (a.lens && b.lens && a.lens!==b.lens) cue('pestana');
  if (a.hilos !== b.hilos && a.dest===b.dest && !b.lens && !a.lens) emit('hilos', {open:b.hilos});
  // conversaciones: eventos nuevos
  Object.entries(b.threads).forEach(([sid, n])=>{ const m = a.threads[sid] ?? n; if (n <= m) return;
    S.threads[sid].slice(m).forEach(blk=>{
      if (blk.t==='user') emit('send', {sid});
      else if (blk.t==='event' && /^Deleg[óo]/.test(blk.text||'')) { const to = blk.link?.id; emit('delegate', {from:$(`.explorer [data-id="${sid}"]`) || $('.event:last-of-type') , to:$(`.explorer [data-id="${to}"]`) || $(`.h-hilo [data-id="${to}"], [data-act="session"][data-id="${to}"]`) || $('.s-hilos') || $('[data-act="hilostoggle"]')}); }
      else if (blk.t==='event' && /falló|Error|error/.test(blk.text||'')) emit('error', {el:$('.event:last-of-type') || $('#thread')});
    }); });
  if (a.perm !== b.perm){ if (b.perm==='pending') emit('permAsk'); else if (b.perm==='granted' || b.perm==='allowed') emit('permOk'); else if (b.perm==='denied') emit('permDeny'); }
  Object.entries(b.tasks).forEach(([id, st])=>{ if (a.tasks[id] === st) return; if (/Aceptada|Terminada|Completada/.test(st)) emit('task', {id}); else if (st==='Fallida') emit('error', {el:$(`[data-id="${id}"]`) || $('.perm') || $('.mesa')}); });
  if (!a.ci && b.ci && !b.prStale) emit('testsPass');
  if (!a.merged && b.merged) emit('project');
  if (b.arts > a.arts) emit('artifact');
  if (b.saved && b.saved !== a.saved) b.saved.split(',').filter(x=>x && !a.saved.split(',').includes(x)).forEach(id=>emit('save', {id}));
  if (b.saveErr && b.saveErr !== a.saveErr) emit('error', {el:$('.save-err, .lens-tabs')});
  if (b.sendErr && b.sendErr !== a.sendErr) emit('error', {el:$('.composer')});
  if (b.terms > a.terms) emit('termNew'); else if (a.tab !== b.tab && a.tabs===b.tabs) emit('tab');
  if (a.tabs !== b.tabs && b.terms <= a.terms) cue('registro', {off:true});
  if (a.trayHidden !== b.trayHidden) emit('tray', {show:!b.trayHidden});
  if (b.attn > a.attn) emit('attn');
  if (!a.sheet && b.sheet) emit('sheet');
}
function toastsFx(){ const els = $$('.toasts .toast'); S.toasts.forEach((t,i)=>{ if (FX.seenToasts.has(t.id)) return; FX.seenToasts.add(t.id); if (FX.ready && els[i]) emit('toast', {el:els[i]}); }); }

// Ciclos continuos (giros, órbitas, respiraciones) mantienen su fase aunque el elemento se redibuje
function phaseLock(){ try { document.getAnimations().forEach(a=>{ if (a instanceof CSSAnimation && a.effect && a.effect.getTiming().iterations===Infinity && a.startTime && a.startTime > 1) a.startTime = 0; }); } catch(_){} }

/* ——— Enganche con el ciclo de dibujo ——— */
const _render21 = render;
render = function(){ flipCapture(); return _render21.apply(this, arguments); };
const __pr21 = postRender;
postRender = function(){
  __pr21(); fxLayer();
  const b = snap(); const a = FX.prev; FX.prev = b;
  phaseLock(); flipPlay(); toastsFx();
  if (FX.ready) diffEmit(a, b);
  FX.ready = true;
};

/* Cierre de herramientas y pestañas: la copia sale plegándose mientras la interfaz ya ha cambiado */
const _closelens21 = ACT.closelens;
if (_closelens21) ACT.closelens = function(...x){ fxGhost($('#lens'), [{clipPath:'inset(0 0 0 0)', opacity:1}, {clipPath:'inset(0 0 0 100%)', opacity:.2}], 260); return _closelens21.apply(this, x); };
const _tclosetab21 = ACT.tclosetab;
if (_tclosetab21) ACT.tclosetab = function(el, ...x){ const tab = el.closest?.('.ttab'); fxGhost(tab, [{transform:'none', opacity:1}, {transform:'translateY(10px) scaleY(.4)', opacity:0}], 200); return _tclosetab21.call(this, el, ...x); };

/* Pulsación física: sonido al bajar la tecla, no al soltarla */
document.addEventListener('pointerdown', e=>{
  const t = e.target.closest?.('button, [role="tab"], [role="switch"], .kn-cap'); if (!t || t.disabled) return;
  if (t.matches('.rocker, .switch, [role="switch"], .kn-cap, .kn-l, .slide3 button, .seg button, .s3-ls button, .detent button, [role="radio"]')) cue('registro', {off: t.getAttribute('aria-checked')==='true'});
  else if (t.matches('.send')) {}
  else cue('tecla');
}, true);

/* Tema: la luz nueva entra entre los hilos de la urdimbre */
setThemePref = function(v, ev){
  S.themePref = v; store.set('themePref', v); cue('tema');
  const apply = ()=>{ applyTheme(); drawDesk(); WEAVE.key=''; WEAVE.fkey=''; render(); };
  if (document.startViewTransition && ML() > 0){
    document.documentElement.classList.add('vt-weave'); document.documentElement.style.setProperty('--vt-ms', D(680)+'ms');
    const vt = document.startViewTransition(apply); vt.finished.finally(()=>document.documentElement.classList.remove('vt-weave'));
  } else apply();
};
/* app22 · Identidad sonora de Filigranas
   Síntesis en Web Audio, sin muestras ni dependencias. Materiales: interruptor, madera, papel, vidrio e hilo tensado.
   Nada suena hasta que la persona lo activa con un gesto. Cada evento suena una sola vez. */
const SND = { ac:null, master:null, an:null, noise:null, last:{}, lastAny:0 };

function sndReady(){ return !!(SND.ac && S.mx.sound && !S.mx.mute && S.mx.vol > 0); }
function sndInit(){
  if (SND.ac) { if (SND.ac.state==='suspended') SND.ac.resume(); return SND.ac; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
  const ac = SND.ac = new AC();
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = .003; comp.release.value = .12;
  SND.master = ac.createGain(); SND.master.gain.value = sndVol();
  SND.an = ac.createAnalyser(); SND.an.fftSize = 1024;
  SND.master.connect(comp); comp.connect(SND.an); SND.an.connect(ac.destination);
  const len = ac.sampleRate; const b = ac.createBuffer(1, len, ac.sampleRate); const d = b.getChannelData(0); let seed = 12345;
  for (let i=0;i<len;i++){ seed = (seed*1103515245 + 12345) & 0x7fffffff; d[i] = seed/0x3fffffff - 1; }
  SND.noise = b; return ac;
}
const sndVol = () => Math.pow(S.mx.vol, 1.6) * .9;
function sndSetVol(){ if (SND.master) SND.master.gain.setTargetAtTime(S.mx.mute ? 0 : sndVol(), SND.ac.currentTime, .03); }
['pointerdown','keydown'].forEach(ev=>document.addEventListener(ev, ()=>{ if (!S.mx.sound) return; if (!SND.ac) sndInit(); else if (SND.ac.state==='suspended') SND.ac.resume(); }, true));

/* ——— Materiales ——— */
function out(pan){ const ac = SND.ac; if (!pan || !ac.createStereoPanner) return SND.master; const p = ac.createStereoPanner(); p.pan.value = pan; p.connect(SND.master); return p; }
function envGain(t, peak, a, d, dest){ const g = SND.ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); g.connect(dest); return g; }
// Ruido filtrado: chasquido, roce de papel, aire
function nz(t, {f=2400, q=1.2, type='bandpass', dur=.03, a=.002, peak=.5, f2=null, pan=0}={}){
  const ac = SND.ac, s = ac.createBufferSource(); s.buffer = SND.noise; s.playbackRate.value = 1;
  const fl = ac.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + dur); fl.Q.value = q;
  s.connect(fl); fl.connect(envGain(t, peak, a, dur, out(pan))); s.start(t, Math.random()*.5); s.stop(t + a + dur + .05);
}
// Parcial senoidal con caída de tono opcional
function tn(t, f, {dur=.2, a=.004, peak=.3, type='sine', f2=null, pan=0, det=0}={}){
  if (f > 16000) return; const ac = SND.ac, o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = det;
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + Math.min(dur, .12));
  o.connect(envGain(t, peak, a, dur, out(pan))); o.start(t); o.stop(t + a + dur + .05);
}
// Interruptor mecánico: lengüeta y tope
const click = (t, hi=1, g=1, pan=0) => { nz(t, {f:3800*hi, q:2.2, dur:.012, peak:.42*g, pan}); tn(t, 1900*hi, {dur:.025, peak:.07*g, type:'triangle', pan}); };
// Madera: golpe corto con cuerpo
const wood = (t, f=210, g=1, pan=0) => { tn(t, f*1.6, {dur:.09, peak:.38*g, f2:f, pan}); nz(t, {f:f*4, q:3, dur:.03, peak:.22*g, pan}); };
// Vidrio: parciales inarmónicos de una copa fina
const glass = (t, f=1568, g=1, len=.9, pan=0) => [[1,1],[2.76,.42],[5.4,.2],[8.93,.08]].forEach(([r,a],i)=> tn(t, f*r, {dur:len/(1+i*.8), peak:.12*g*a, a:.002, pan}));
// Hilo tensado: pulsación con armónicos levemente desafinados
const pluck = (t, f=440, g=1, len=.7, pan=0) => { nz(t, {f:f*6, q:1, dur:.006, peak:.18*g, pan}); [[1,1],[2,.45],[3,.22],[4,.1]].forEach(([r,a],i)=> tn(t, f*r*(1+i*.0016), {dur:len/(1+i*.9), peak:.16*g*a, a:.003, pan})); };
// Papel: roce que se abre o se cierra
const paper = (t, up=true, g=1, dur=.14, pan=0) => nz(t, {f: up?900:2200, f2: up?2600:800, q:.8, dur, a:.02, peak:.16*g, pan});

/* ——— Repertorio ——— */
const CUES = {
  tecla:     {cat:'ui',    l:'Tecla',         d:'Pulsación de un botón: lengüeta corta', play:t=>click(t, 1, .6)},
  registro:  {cat:'ui',    l:'Registro',      d:'Interruptor o selector: clic y tope',   play:(t,o={})=>{ click(t, o.off?.82:1.08, .75); click(t+.024, o.off?.7:.92, .45); }},
  pestana:   {cat:'ui',    l:'Pestaña',       d:'Cambio de pestaña o sesión',            play:t=>{ click(t, 1.25, .38); paper(t, true, .35, .07); }},
  nav:       {cat:'ui',    l:'Navegación',    d:'Paso entre destinos: la corredera',     play:t=>{ paper(t, true, .4, .09); click(t+.06, .9, .3); }},
  herramienta:{cat:'ui',   l:'Herramienta',   d:'Abrir o cerrar una lente',              play:(t,o={})=>{ nz(t, {f:o.close?2600:700, f2:o.close?700:2600, q:2.5, dur:.16, a:.03, peak:.12}); glass(t+.12, o.close?1175:1568, .35, .35); }},
  terminal:  {cat:'ui',    l:'Terminal',      d:'Relé que enciende una terminal',        play:t=>{ click(t, .7, .8); tn(t+.03, 120, {dur:.12, peak:.12, type:'triangle'}); nz(t+.03, {f:5000, q:.5, dur:.08, peak:.05}); }},
  tema:      {cat:'ui',    l:'Tema',          d:'Obturador: dos laminillas y aire',      play:t=>{ click(t, 1.3, .6); click(t+.05, 1.1, .5); nz(t, {f:600, f2:3000, q:.7, dur:.22, a:.04, peak:.1}); }},
  enviar:    {cat:'hito',  l:'Enviar',        d:'Batán: la pasada se asienta en madera', play:t=>{ paper(t, true, .7, .12); wood(t+.1, 196, .9); }},
  delegar:   {cat:'hito',  l:'Delegar',       d:'La lanzadera cruza de un agente a otro',play:t=>{ nz(t, {f:500, f2:3200, q:3.5, dur:.26, a:.03, peak:.22, pan:-.6}); nz(t+.05, {f:900, f2:3800, q:4, dur:.22, a:.02, peak:.1, pan:.4}); wood(t+.3, 262, .55, .6); }},
  permiso:   {cat:'hito',  l:'Permiso',       d:'Un agente espera: dos toques de vidrio',play:t=>{ glass(t, 1318, .8, .9); glass(t+.16, 1760, .6, 1.1); }},
  permitido: {cat:'hito',  l:'Permitido',     d:'Interruptor firme y vidrio grave',      play:t=>{ click(t, .9, .9); click(t+.03, .75, .6); glass(t+.06, 880, .6, .7); }},
  error:     {cat:'hito',  l:'Error',         d:'Un hilo se rompe: chasquido y madera',  play:t=>{ nz(t, {f:5200, q:6, dur:.02, peak:.4}); wood(t+.04, 165, .8); wood(t+.17, 131, .6); }},
  tarea:     {cat:'hito',  l:'Tarea',         d:'Nudo: el hilo se cierra sobre sí',      play:t=>{ pluck(t, 392, .8, .6); pluck(t+.11, 587.3, .7, .9); }},
  pruebas:   {cat:'hito',  l:'Pruebas',       d:'Aguja que sube y campanilla de cristal',play:t=>{ [0,.07,.14].forEach((d,i)=>click(t+d, 1+i*.15, .5)); glass(t+.24, 1975, .7, .9); }},
  proyecto:  {cat:'hito',  l:'Proyecto',      d:'Cierre del telar: cuatro hilos y luz',  play:t=>{ [293.7, 440, 587.3, 740].forEach((f,i)=>pluck(t+i*.12, f, .75, 1.3, -.45+i*.3)); glass(t+.5, 2349, .55, 1.4); tn(t+.36, 146.8, {dur:1.2, a:.2, peak:.08, type:'triangle'}); }},
  artefacto: {cat:'hito',  l:'Artefacto',     d:'Revelado: aire que sube hasta un brillo',play:t=>{ nz(t, {f:400, f2:4200, q:1.4, dur:.34, a:.12, peak:.1}); glass(t+.32, 2093, .6, .8); }},
  guardar:   {cat:'hito',  l:'Guardar',       d:'Sello sobre papel',                     play:t=>{ tn(t, 110, {dur:.08, peak:.4, f2:70}); nz(t, {f:500, type:'lowpass', q:.7, dur:.05, peak:.4}); paper(t+.05, false, .3, .06); }},
  aviso:     {cat:'hito',  l:'Aviso',         d:'Notificación: papel y un toque claro',  play:t=>{ paper(t, true, .45, .08); glass(t+.06, 2637, .35, .5); }},
  secreto:   {cat:'hito',  l:'Caja de música', d:'Solo para quien explora',              play:t=>{ [659.3, 784, 987.8, 784, 1318.5].forEach((f,i)=>glass(t+i*.13, f, .45, .7)); }},
};

// Un único punto de entrada. key evita repetir el mismo evento; las teclas nunca se acumulan.
function cue(name, opts={}){
  const c = CUES[name]; if (!c || !sndReady()) return false;
  if (c.cat==='ui' && !S.mx.sndUI) return false;
  if (c.cat==='hito' && !S.mx.sndHitos) return false;
  const now = performance.now();
  if (opts.key){ SND.keys = SND.keys || new Set(); if (SND.keys.has(opts.key)) return false; SND.keys.add(opts.key); }
  if (now - (SND.last[name]||0) < 90) return false;
  if (c.cat==='ui' && now - SND.lastAny < 45) return false;          // una ráfaga de clics no se convierte en ruido
  if (c.cat==='ui' && now - (SND.lastHito||0) < 160) return false;  // un hito tapa al clic que lo provocó
  SND.last[name] = now; SND.lastAny = now; if (c.cat==='hito') SND.lastHito = now;
  const t = SND.ac.currentTime + .005; c.play(t, opts); SND.lastCue = {name, at:now}; return true;
}
// Prueba desde el laboratorio: ignora los interruptores de categoría, nunca el silencio
function cueTest(name){ if (!SND.ac || S.mx.mute) return; const c = CUES[name]; SND.last[name] = 0; c.play(SND.ac.currentTime + .01, {}); SND.lastCue = {name, at:performance.now()}; }

function soundEnable(on){
  S.mx.sound = on; mxSave();
  if (on){ sndInit(); sndSetVol(); setTimeout(()=>{ if (sndReady()) { const t = SND.ac.currentTime + .02; click(t, 1, .7); glass(t+.08, 1568, .5, .6); } }, 30); }
  else if (SND.ac) SND.ac.suspend();
}
/* app23 · Ajustes › Movimiento y sonido, laboratorio de instrumentos y tecla de sonido en la barra de estado */

SET_CATS.splice(1, 0, ['movimiento', 'Movimiento y sonido', 'wave']);
const _renderSettings23 = renderSettings;
renderSettings = function(){ if (S.set.cat!=='movimiento') return _renderSettings23(); return `<div class="home" data-scroll="set-movimiento"><div class="set-in">${setMotion()}</div></div>`; };

function mxRocker(k, label, sub, opts={}){
  const val = opts.val ?? S.mx[k]; const dis = opts.disabled;
  return `<div class="rocker-c ${dis?'dis':''}"><button class="rocker ${val?'on':''}" role="switch" aria-checked="${!!val}" data-act="mxtoggle" data-k="${k}" aria-label="${esc(label)}" ${dis?'disabled':''}><span class="rk-led"></span><span class="rk-paddle"></span></button><span class="rk-l"><b>${esc(label)}</b><span>${esc(sub)}</span></span></div>`;
}
const LAB_ORDER = ['enviar','delegar','permiso','permitido','error','tarea','pruebas','proyecto','artefacto','guardar','aviso','terminal','tecla','registro','pestana','nav','herramienta','tema'];
const LAB_GLYPH = {enviar:'↑', delegar:'⇢', permiso:'◇', permitido:'◆', error:'╳', tarea:'∞', pruebas:'✓', proyecto:'❋', artefacto:'▦', guardar:'▪', aviso:'◔', terminal:'▭', tecla:'▫', registro:'⊟', pestana:'⊏', nav:'↕', herramienta:'◎', tema:'◐', secreto:'♪'};
const LAB_GESTURE = {enviar:'Batán', delegar:'Lanzadera', permiso:'Pulso', permitido:'Nudo', error:'Rotura', tarea:'Nudo', pruebas:'Nudos en serie', proyecto:'Telar completo', artefacto:'Revelado', guardar:'Sello', aviso:'Ranura', terminal:'Encendido', tecla:'Pulsación', registro:'Registro', pestana:'Registro', nav:'Pasada', herramienta:'Lente', tema:'Contraluz', secreto:'Caja de música'};

function setMotion(){
  const red = sysReduced(); const L = motionLevel();
  const readM = red ? 'SISTEMA · MOVIMIENTO REDUCIDO' : S.calma ? 'CALMA · SIN MOVIMIENTO' : `${S.mx.intensity.toUpperCase()} · ${ambientDynamic()?'TRAMA VIVA':'TRAMA ESTÁTICA'}`;
  const readS = !S.mx.sound ? 'SONIDO APAGADO' : S.mx.mute ? 'SILENCIO' : `VOL ${Math.round(S.mx.vol*100)} · ${[S.mx.sndUI?'INTERACCIÓN':'', S.mx.sndHitos?'HITOS':''].filter(Boolean).join(' + ') || 'SIN CATEGORÍAS'}`;
  const keys = LAB_ORDER.concat(S._secretFound ? ['secreto'] : []);
  return `<h1>Movimiento y sonido</h1><div class="scope">Se guarda en este equipo · el sonido nunca empieza solo</div>
  <section class="panel4 mx-panel" aria-label="Movimiento">
    <span class="p4-screw a" data-act="screw" data-i="0"></span><span class="p4-screw b" data-act="screw" data-i="1"></span><span class="p4-screw c" data-act="screw" data-i="2"></span><span class="p4-screw d" data-act="screw" data-i="3"></span>
    <div class="p4-row"><div class="mx-h"><b>Movimiento</b><span>Telar, instrumento y óptica</span></div><div class="p4-lcd" aria-live="polite"><span class="lcd-k">MOV</span><span class="lcd-v">${esc(readM)}</span><span class="lcd-grille" aria-hidden="true">${'<i></i>'.repeat(24)}</span></div></div>
    <div class="p4-row knobs mx-knobs">
      ${knob('mx.intensity', [['sutil','Sutil'],['plena','Plena'],['ceremonia','Ceremonia']], S.mx.intensity, 'Intensidad')}
      <div class="mx-rk">
        ${mxRocker('dyn', 'Atmósfera dinámica', S.mx.dyn ? 'La trama respira y las lanzaderas cruzan' : 'Estática · se dibuja una vez', {disabled:red||S.calma})}
        ${mxRocker('frame', 'Hilos del marco', 'Tres hilos recorren el canto de la ventana')}
        ${mxRocker('calma', 'Calma', 'Sin textura, sin gestos, sin trama viva', {val:S.calma})}
      </div>
    </div>
    ${red ? '<p class="mx-note">Tu sistema pide movimiento reducido. Filigranas lo respeta siempre: los estados se leen por forma y texto, y el sonido sigue disponible.</p>' : ''}
  </section>
  <section class="panel4 mx-panel" aria-label="Sonido">
    <div class="p4-row"><div class="mx-h"><b>Sonido</b><span>Madera, papel, vidrio e hilo tensado</span></div><div class="p4-lcd" aria-live="polite"><span class="lcd-k">SND</span><span class="lcd-v">${esc(readS)}</span><canvas class="lab-scope" width="200" height="36" aria-hidden="true"></canvas></div></div>
    <div class="p4-row mx-snd">
      <button class="mx-power ${S.mx.sound?'on':''}" data-act="mxsound" aria-pressed="${S.mx.sound}"><span class="pw-led"></span><span class="pw-t">${S.mx.sound?'Sonido activo':'Activar sonido'}</span><span class="pw-s">${S.mx.sound?'Pulsa para apagarlo':'Requiere tu gesto'}</span></button>
      <label class="fader ${!S.mx.sound||S.mx.mute?'dis':''}"><span class="fd-name">Volumen</span><span class="fd-slot"><input type="range" min="0" max="100" step="5" value="${Math.round(S.mx.vol*100)}" data-fid="mxvol" id="mxvol" aria-label="Volumen" ${!S.mx.sound?'disabled':''}><span class="fd-ticks" aria-hidden="true">${'<i></i>'.repeat(11)}</span></span><span class="fd-val num">${Math.round(S.mx.vol*100)}</span></label>
      <div class="mx-rk">
        ${mxRocker('sndUI', 'Interacción', 'Teclas, registros, pestañas', {disabled:!S.mx.sound})}
        ${mxRocker('sndHitos', 'Notificaciones e hitos', 'Una sola vez por evento', {disabled:!S.mx.sound})}
        ${mxRocker('mute', 'Silencio', 'Calla todo sin perder el ajuste', {disabled:!S.mx.sound})}
      </div>
    </div>
  </section>
  <section class="panel4 lab" aria-label="Laboratorio">
    <div class="p4-row"><div class="mx-h"><b>Laboratorio</b><span>Prueba cada gesto y cada sonido antes de decidir</span></div><div class="p4-lcd lab-read" aria-live="polite"><span class="lcd-k">LAB</span><span class="lcd-v" id="labread">${S.mx.sound?'PULSA UNA TECLA':motionLevel()?'SOLO MOVIMIENTO · ACTIVA EL SONIDO PARA OÍRLO':'MOVIMIENTO REDUCIDO · ACTIVA EL SONIDO PARA OÍRLO'}</span></div></div>
    <div class="lab-body">
      <div class="lab-keys" role="group" aria-label="Gestos y sonidos">${keys.map(k=>`<button class="lab-key ${CUES[k].cat}" data-act="labplay" data-c="${k}" title="${esc(CUES[k].d)}"><span class="lk-g" aria-hidden="true">${LAB_GLYPH[k]}</span><span class="lk-l">${esc(CUES[k].l)}</span><span class="lk-s">${esc(LAB_GESTURE[k])}</span></button>`).join('')}</div>
      <div class="lab-stage" id="labstage" aria-hidden="true">
        <div class="ls-top"><span class="ls-tab on">dev</span><span class="ls-tab">tests</span><span class="ls-bell">${icon('bell')}</span></div>
        <div class="ls-agents"><span class="ls-a" id="lsA">${medal('claude', 'run', 30)}<i>Project Manager</i></span><span class="ls-line"></span><span class="ls-a" id="lsB">${medal('codex', '', 30)}<i>Codex</i></span></div>
        <div class="ls-card" id="lsCard"><b>Pruebas de regresión F42</b><span>Espera tu permiso · 2 archivos</span><span class="ls-checks"><i></i><i></i><i></i></span></div>
        <div class="ls-row"><span class="ls-art" id="lsArt"></span><span class="ls-term" id="lsTerm">wt-24 ❯ cargo test<br>running 14 tests …</span></div>
        <div class="ls-comp" id="lsComp"><span>Añade un test para…</span><b>↑</b></div>
        <div class="ls-toast" id="lsToast" hidden>T-14 aceptada · revisión r3</div>
      </div>
    </div>
    <div class="p4-row lab-sim"><span class="lab-sim-l">Simular en la aplicación</span>
      <button class="key sm" data-act="labsim" data-s="delegar">Delegación</button><button class="key sm" data-act="labsim" data-s="permiso">Permiso</button><button class="key sm" data-act="labsim" data-s="pruebas">Pruebas superadas</button><button class="key sm" data-act="labsim" data-s="proyecto">Proyecto completado</button></div>
    <div class="p4-plate">Filigranas · banco de pruebas FG-4/L · ${Object.keys(CUES).length - (S._secretFound?0:1)} sonidos · 8 gestos</div>
  </section>`;
}

/* Gestos del laboratorio sobre su propio escenario: no tocan el estado de la aplicación */
function labFx(k){
  const st = $('#labstage'); if (!st) return; const q = s => $(s, st);
  const read = $('#labread'); if (read){ const c = CUES[k]; read.textContent = `${c.l.toUpperCase()} · ${LAB_GESTURE[k].toUpperCase()} · ${c.d.toUpperCase()}`; }
  ({
    enviar:()=>{ fxBeat(q('#lsComp')); },
    delegar:()=>fxShuttle(elR(q('#lsA')), elR(q('#lsB'))),
    permiso:()=>q('#lsCard').animate([{boxShadow:'0 0 0 0 rgba(128,128,128,0)'}, {boxShadow:'0 0 0 6px rgba(128,128,128,.22)'}, {boxShadow:'0 0 0 0 rgba(128,128,128,0)'}], {duration:D(900), iterations:2}),
    permitido:()=>fxKnot(q('#lsCard')),
    error:()=>fxSnap(q('#lsCard')),
    tarea:()=>fxKnot(q('#lsCard b')),
    pruebas:()=>$$('.ls-checks i', st).forEach((c,i)=>setTimeout(()=>fxKnot(c, {size:9}), i*90)),
    proyecto:()=>fxLoom('Telar completo', 'Hito simulado · laboratorio'),
    artefacto:()=>fxReveal(q('#lsArt')),
    guardar:()=>fxKnot(q('.ls-tab.on'), {size:9}),
    aviso:()=>{ const t = q('#lsToast'); t.hidden = false; fxSlot(t); fxSwing(q('.ls-bell svg')); clearTimeout(S._lsT); S._lsT = setTimeout(()=>{ t.hidden = true; }, 1800); },
    terminal:()=>fxPowerOn(q('#lsTerm')),
    tecla:()=>fxDetent(q('#lsComp b'), 0),
    registro:()=>{ const b = $(`.lab-key[data-c="registro"]`); fxDetent(b, 3); },
    pestana:()=>{ const t = $$('.ls-tab', st); t.forEach(x=>x.classList.toggle('on')); fxDetent(q('.ls-tab.on'), 4); },
    nav:()=>fxPass(st, 'down', 340),
    herramienta:()=>fxIris(q('#lsTerm'), elR(q('.ls-top'))),
    tema:()=>fxPass(st, 'right', 420),
    secreto:()=>fxKnot(q('#lsA'), {size:20}),
  })[k]?.();
}
function labScope(){
  const c = $('.lab-scope'); if (!c || !SND.an) return; cancelAnimationFrame(S._scopeRaf);
  const g = c.getContext('2d'); const buf = new Uint8Array(SND.an.fftSize); const t0 = performance.now(); const ink = getComputedStyle(document.documentElement).getPropertyValue('--lcd-ink').trim() || '#333';
  const step = now => { if (!c.isConnected || document.hidden) return; SND.an.getByteTimeDomainData(buf); g.clearRect(0,0,c.width,c.height); g.strokeStyle = ink; g.lineWidth = 1.2; g.beginPath();
    for (let i=0;i<c.width;i++){ const v = buf[Math.floor(i/c.width*buf.length)]/128 - 1; const y = c.height/2 + v*c.height*.9; i? g.lineTo(i,y) : g.moveTo(i,y); } g.stroke();
    if (now - t0 < 2200) S._scopeRaf = requestAnimationFrame(step); else g.clearRect(0,0,c.width,c.height); };
  S._scopeRaf = requestAnimationFrame(step);
}

Object.assign(ACT, {
  mxtoggle:el=>{ const k = el.dataset.k; if (k==='calma'){ S.calma = !S.calma; store.set('calma', S.calma); } else { S.mx[k] = !S.mx[k]; if (k==='mute') sndSetVol(); }
    mxSave(); WEAVE.key = ''; WEAVE.fkey = ''; S._focus = `[data-act="mxtoggle"][data-k="${k}"]`; render(); },
  mxsound:()=>{ soundEnable(!S.mx.sound); S._focus = '[data-act="mxsound"]'; render(); },
  sndtoggle:()=>{ if (!S.mx.sound) soundEnable(true); else { S.mx.mute = !S.mx.mute; mxSave(); sndSetVol(); } S._focus = '[data-act="sndtoggle"]'; render(); },
  labplay:el=>{ const k = el.dataset.c; if (S.mx.sound) { if (!SND.ac) sndInit(); cueTest(k); labScope(); } labFx(k); if (k==='tema') setThemePref(effTheme()==='dark'?'claro':'oscuro'); },
  labsim:el=>{ const s = el.dataset.s;
    if (s==='delegar'){ S.project = 'filigranas'; selectSession('pm'); setTimeout(()=>{ S.threads.pm.push({t:'event', time:nowT(), text:'Delegó «Barrido de foco del compositor» a Claude', link:{label:'Ver sesión', act:'session', id:'s17'}}); render(); }, D(420)+80); }
    else if (s==='permiso'){ S.perms.p1.state = 'stale'; selectSession('s24a'); setTimeout(()=>{ S.perms.p1.state = 'pending'; render(); }, D(420)+80); }
    else if (s==='pruebas'){ S.act.view = 'cambios'; S.act.ciDone = false; S.act.prStale = false; go('actividad'); setTimeout(()=>{ S.act.ciDone = true; render(); }, D(420)+200); }
    else if (s==='proyecto'){ S.act.view = 'cambios'; S.act.stage = 'integracion'; go('actividad'); setTimeout(()=>{ S.act.merged = true; S.act.mergeSha = S.act.mergeSha || '5e0b9d2'; render(); toast('PR #131 integrada · ' + S.act.mergeSha + ' en main'); }, D(420)+200); }
  },
});
const _setval23 = ACT.setval;
ACT.setval = (el, e) => { if (el.dataset.k==='mx.intensity'){ S.mx.intensity = el.dataset.v; mxSave(); AMB.sk=''; S._focus = `[data-act="knobnext"][data-k="mx.intensity"]`; render(); return; } return _setval23(el, e); };
// Volumen: se arrastra sin redibujar; se guarda al soltar
document.addEventListener('input', e=>{ if (e.target.id!=='mxvol') return; S.mx.vol = +e.target.value/100; sndSetVol(); const v = e.target.closest('.fader')?.querySelector('.fd-val'); if (v) v.textContent = e.target.value; });
document.addEventListener('change', e=>{ if (e.target.id!=='mxvol') return; mxSave(); if (S.mx.sound) { cueTest('tecla'); labScope(); } render(); });

/* Tecla de sonido en la barra de estado: el lugar donde se pide permiso para sonar */
const _renderStatus23 = renderStatus;
renderStatus = function(){
  const on = S.mx.sound && !S.mx.mute;
  const lbl = !S.mx.sound ? 'Activar sonido' : S.mx.mute ? 'Sonido en silencio · pulsa para reactivar' : 'Sonido activo · pulsa para silenciar';
  const ic = `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6h2.5L9 3v10L5.5 10H3z"/>${on?'<path d="M11.2 5.6a3.5 3.5 0 0 1 0 4.8M12.8 4a6 6 0 0 1 0 8"/>':'<path d="m11.5 6 3 4M14.5 6l-3 4"/>'}</svg>`;
  return _renderStatus23().replace('<span class="grow"></span>', `<span class="grow"></span><button class="st-snd ${on?'on':''} ${!S.mx.sound?'ask':''}" data-act="sndtoggle" aria-pressed="${on}" aria-label="${lbl}" title="${lbl}">${ic}<span class="st-t">${!S.mx.sound?'Sonido':S.mx.mute?'Silencio':'Sonido'}</span></button>`);
};
/* app24 · Corredera (desplazamiento) y pequeñas sorpresas */

/* ——— Corredera: indicadores de posición donde aportan algo ———
   El desplazamiento sigue siendo nativo. Las marcas se integran en su mismo carril en conversaciones largas
   y una lectura de posición junto a la corredera mientras se desplaza (hora en conversaciones, línea en terminales y código). */
const CORR = { t:0, el:null };
function corrRead(){ let r = $('#corr-read'); if (!r){ r = document.createElement('div'); r.id = 'corr-read'; r.setAttribute('aria-hidden','true'); document.body.appendChild(r); } return r; }
function corrKind(el){
  if (!el || !el.dataset) return null; const k = el.dataset.scroll || '';
  if (k.startsWith('thread-')) return 'thread';
  if (k.startsWith('tout-') || el.classList.contains('tout') || el.closest('.tpane')) return 'lines';
  if (el.matches('.code, .code-plate, .lens-body') && el.querySelector('.code, pre, .dl')) return 'lines';
  return null;
}
function corrLabel(el, kind){
  if (kind==='thread'){
    const top = el.getBoundingClientRect().top + 8; const turns = $$('.turn, .event', el);
    let best = null; for (const t of turns){ const r = t.getBoundingClientRect(); if (r.bottom > top){ best = t; break; } }
    if (!best) return '';
    const time = best.querySelector('.t-time, time, .time')?.textContent?.trim() || best.textContent.match(/\b\d{2}:\d{2}\b/)?.[0] || '';
    const who = best.classList.contains('u-turn') ? 'Tú' : best.classList.contains('event') ? 'Evento' : (best.querySelector('.who b, .agent b, b')?.textContent?.trim() || 'Agente');
    const pct = Math.round(el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) * 100);
    return `${time ? time + ' · ' : ''}${who} · ${pct} %`;
  }
  const probe = el.querySelector('.dl, .tl, pre, .t-line') || el; const lh = parseFloat(getComputedStyle(probe).lineHeight) || 18;
  const n = Math.floor(el.scrollTop / lh) + 1, m = Math.max(n, Math.round(el.scrollHeight / lh));
  return `línea ${n} de ${m}`;
}
// Solo cuenta lo que mueve la corredera: rueda, gesto táctil, arrastre sobre el propio contenedor o teclas de desplazamiento fuera de un campo
addEventListener('wheel', ()=>{ CORR.input = performance.now(); }, {capture:true, passive:true});
addEventListener('touchmove', ()=>{ CORR.input = performance.now(); }, {capture:true, passive:true});
addEventListener('pointerdown', e=>{ if (e.target.dataset?.scroll || corrKind(e.target)) CORR.input = performance.now(); }, {capture:true, passive:true});
addEventListener('keydown', e=>{ if (e.target.matches?.('input, textarea, [contenteditable]')) return; if (['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(e.key)) CORR.input = performance.now(); }, true);
document.addEventListener('scroll', e=>{
  if (performance.now() - (CORR.input||0) > 700) return;   // solo desplazamientos de la persona, nunca restauraciones
  const el = e.target; if (!(el instanceof Element)) return; const kind = corrKind(el); if (!kind) return;
  if (el.scrollHeight <= el.clientHeight * 1.4) return;
  CORR.el = el; CORR.kind = kind; if (!CORR.raf) CORR.raf = requestAnimationFrame(corrPaint);
}, {capture:true, passive:true});
function corrPaint(){
  CORR.raf = 0; const el = CORR.el; if (!el || !el.isConnected) return; const r = el.getBoundingClientRect(); const box = corrRead();
  const txt = corrLabel(el, CORR.kind); if (!txt) return;
  const thumbH = Math.max(28, r.height * r.height / el.scrollHeight); const prog = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
  const y = r.top + prog * (r.height - thumbH) + thumbH/2;
  box.textContent = txt; box.style.top = Math.round(Math.max(r.top + 12, Math.min(r.bottom - 12, y))) + 'px'; box.style.left = Math.round(r.right - 30) + 'px';
  box.classList.add('on'); clearTimeout(CORR.t); CORR.t = setTimeout(()=>box.classList.remove('on'), 900);
}
// Regla de conversación: marcas de tus mensajes, decisiones y la última lectura
function corrRuler(){
  $$('.corr-ruler').forEach(x=>x.remove());
  const th = $('#thread'); if (!th || th.scrollHeight < th.clientHeight * 1.8) return;
  const host = th.parentElement; if (getComputedStyle(host).position==='static') host.style.position = 'relative';
  const hr = host.getBoundingClientRect(), tr = th.getBoundingClientRect();
  const top = tr.top - hr.top, h = th.clientHeight; const H = th.scrollHeight;
  const marks = [];
  $$('.u-turn', th).forEach(el=>marks.push({el, k:'u', l:'Tu mensaje · ' + (el.textContent.match(/\b\d{2}:\d{2}\b/)?.[0] || '')}));
  $$('.perm, .notice, .decide', th).forEach(el=>marks.push({el, k:'d', l:'Decisión pendiente'}));
  const nm = $('#newmark', th); if (nm) marks.push({el:nm, k:'n', l:'Nuevo desde tu última lectura'});
  if (!marks.length) return;
  const ru = document.createElement('div'); ru.className = 'corr-ruler'; ru.style.top = top + 'px'; ru.style.height = h + 'px'; ru.style.right = (hr.right - tr.right) + 'px';
  ru.innerHTML = marks.map((m,i)=>{ const y = Math.min(1, (m.el.offsetTop) / H); return `<button class="cr-m ${m.k}" style="top:${(y*100).toFixed(2)}%" data-i="${i}" tabindex="-1" aria-hidden="true" title="${esc(m.l)}"></button>`; }).join('');
  ru.addEventListener('click', e=>{ const b = e.target.closest('.cr-m'); if (!b) return; const m = marks[+b.dataset.i]; th.scrollTo({top:Math.max(0, m.el.offsetTop - 80), behavior: motionLevel() ? 'smooth' : 'auto'}); });
  host.appendChild(ru);
}

/* ——— Sorpresas: discretas, descubribles, sin interrumpir ——— */
S._secretFound = store.get('secret') || false;
const EGG = { screws:new Set(), keys:'', sends:{} };
// 1 · Los cuatro tornillos del panel de Movimiento, alineados uno a uno
ACT.screw = el=>{ el.classList.add('aligned'); EGG.screws.add(el.dataset.i); cue('registro');
  if (EGG.screws.size===4){ EGG.screws.clear(); S._secretFound = true; store.set('secret', true); setTimeout(()=>{ cue('secreto'); if (SND.ac && S.mx.sound && !S.mx.mute) {} toast('Tornillos alineados · el laboratorio guarda ahora una caja de música'); }, 260); } };
// 2 · Escribir «telar» fuera de un campo de texto acelera las lanzaderas un instante
document.addEventListener('keydown', e=>{ const t = e.target; if (t.matches?.('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || e.key.length!==1) return;
  EGG.keys = (EGG.keys + e.key.toLowerCase()).slice(-5);
  if (EGG.keys==='telar'){ EGG.keys = ''; if (!ambientDynamic()){ toast('El telar descansa · activa la atmósfera dinámica'); return; } AMB.rush = performance.now() + 2600; cue('delegar'); toast('El telar acelera · solo un instante'); } });
// 3 · El nudo de la esquina del marco se puede apretar
document.addEventListener('click', e=>{ const r = AMB.frameRect; if (!r || !S.mx.frame || S.calma) return; if (Math.hypot(e.clientX - (r.right-6), e.clientY - (r.top+6)) > 9) return;
  EGG.knot = (EGG.knot||0) + 1; fxKnot(document.body, {x:r.right-6, y:r.top+6, size:12}); cue('tarea');
  if (EGG.knot===3){ EGG.knot = 0; toast('Nudo de tejedor · no se deshace con la tensión'); } }, true);
// 4 · Décima pasada: el décimo mensaje de una sesión deja un sello en el hilo
const _send24 = send;
send = function(){ const s = sess(); const before = s ? S.threads[s.id].length : 0; const r = _send24.apply(this, arguments);
  if (s && S.threads[s.id].length > before){ EGG.sends[s.id] = (EGG.sends[s.id]||0) + 1; if (EGG.sends[s.id]===10) setTimeout(()=>{ toast('Décima pasada en esta sesión · el tejido ya se sostiene solo'); }, 700); }
  return r; };
// 5 · Mantener pulsada la tecla de sonido afina el instrumento
let sndHold = 0;
document.addEventListener('pointerdown', e=>{ if (!e.target.closest?.('.st-snd')) return; sndHold = setTimeout(()=>{ if (S.mx.sound && !S.mx.mute){ cueTest('secreto'); toast('Afinado · la, mi, si'); S._skipSnd = true; } }, 1200); });
document.addEventListener('pointerup', ()=>clearTimeout(sndHold));
const _sndtoggle24 = ACT.sndtoggle; ACT.sndtoggle = (...a)=>{ if (S._skipSnd){ S._skipSnd = false; return; } return _sndtoggle24(...a); };

const __pr24 = postRender;
postRender = function(){ __pr24(); corrRuler(); EGG.screws.forEach(i=>$(`.p4-screw[data-i="${i}"]`)?.classList.add('aligned')); };
/* ——— Eventos ——— */
document.addEventListener('click', e=>{
  const el = e.target.closest('[data-act]');
  if (!el){
    if (closeLayers()) render();
    else if (S.explorerOpenNarrow && !e.target.closest('.explorer')) { S.explorerOpenNarrow=false; render(); }
    return;
  }
  const inLayer = el.closest('#layers');
  if (!inLayer && (S.menu || S.pop || S.attnOpen) && !['menuitem'].includes(el.dataset.act)){
    const toggling = (S.menu && ['toolsmenu','projmenu','modelmenu','permmenu','agentmenu','plusmenu','rowmenu','projrowmenu','rolemode'].includes(el.dataset.act)) || (S.attnOpen && el.dataset.act==='attn');
    closeLayers(false); if (toggling){ render(); return; }
  }
  if (el.hasAttribute('disabled')) return;
  const f = ACT[el.dataset.act]; if (f){ e.preventDefault(); f(el, e); }
});
document.addEventListener('dblclick', e=>{
  if (e.target.closest('.titlebar') && !e.target.closest('button')) { ACT.wzoom(); return; }
  const r = e.target.closest('[data-drag="explorer"]'); if (r){ S.explorerW = 232; store.set('explorerW',232); render(); return; }
  if (e.target.closest('[data-drag="lens"]')){ S.lens.w = null; render(); return; }
  const row = e.target.closest('.row[data-act="session"]'); if (row && e.target.closest('.lbl')){ const s = S.sessions[row.dataset.id]; if (s.kind!=='pm'){ S.renaming = s.id; S._focus='#rename-in'; render(); $('#rename-in')?.select(); } }
});
document.addEventListener('contextmenu', e=>{
  const el = e.target.closest('[data-ctx]'); if (!el) return; e.preventDefault();
  const at = {x:e.clientX, y:e.clientY}; const k = el.dataset.ctx;
  if (k==='session') sessionMenu(el.dataset.id, null, at);
  else if (k==='project') projectMenu(el.dataset.id, null, at);
  else if (k==='file') { const p = el.dataset.path; const fid = el.dataset.file || Object.keys(FILES).find(x=>FILES[x].path===p);
    openMenu(null, [{l:'Abrir', i:'file', disabled:!fid, why:fid?'':'Vista previa no disponible en el espécimen', fn:()=>{ go('workbench'); openFile(fid); }},{l:'Ver diff', i:'diff', disabled:!CHANGES.find(c=>c.path===p), why:CHANGES.find(c=>c.path===p)?'':'Sin cambios en esta sesión', fn:()=>{ go('workbench'); openTool('revision','diff-r2'); }},{l:'Adjuntar al compositor', i:'at', fn:()=>{ go('workbench'); addChip({label:p.split('/').pop(), full:p}); }},{l:'Copiar ruta relativa', i:'copy', fn:()=>copyText(p)}], {x:at.x, y:at.y}); }
  else if (k==='task') { const t = task(el.dataset.id); openMenu(null, [{l:'Abrir detalle', i:'activity', fn:()=>{ S.act.sel=t.id; render(); }},{l:'Abrir sesión', i:'bench', disabled:!t.session, why:t.session?'':'Sin sesión asociada', fn:()=>selectSession(t.session)},{l:'Copiar ID', i:'copy', fn:()=>copyText(t.id)},{sep:true},{l:'Aceptar tarea…', i:'check', disabled:t.state!=='Pendiente de revisión', why:t.state!=='Pendiente de revisión'?'Solo una tarea en revisión se acepta':'Abre la decisión en el detalle', fn:()=>{ S.act.sel=t.id; render(); $('.decide .btn.primary')?.focus(); }}], {x:at.x, y:at.y}); }
  else if (k==='brain') { const b = S.brainItems.find(x=>x.id===el.dataset.id) || BRAIN_OTHER.find(x=>x.id===el.dataset.id); openMenu(null, [{l:'Abrir', i:'brain', fn:()=>{ S.brain.sel=b.id; render(); }},{l:'Referenciar en el compositor', i:'at', disabled:b.state==='Sustituida', why:b.state==='Sustituida'?'Versión sustituida':'', fn:()=>ACT.bref({dataset:{id:b.id}})},{l:'Copiar referencia', i:'copy', fn:()=>copyText(`brain://filigranas-ide/${b.id}@${b.ver}`)},{sep:true},{l:b.state==='Archivada'?'Desarchivar':'Archivar', i:'archive', disabled:S.brain.scope!=='filigranas', why:S.brain.scope!=='filigranas'?'Solo lectura':'', fn:()=>ACT.barchive({dataset:{id:b.id}})}], {x:at.x, y:at.y}); }
});

/* Compositor: @, /, sugerencias */
function mentionItems(q){
  const n = norm(q); const out = [];
  Object.entries(FILES).filter(([k,f])=>f.proj===S.project).forEach(([k,f])=>out.push({l:f.path.split('/').pop(), d:f.path, i:'file', chip:{label:f.path.split('/').pop(), full:f.path, icon:'file'}}));
  Object.values(S.sessions).filter(s=>s.project===S.project && s.id!==S.session && s.kind!=='pm').forEach(s=>out.push({l:s.title, d:'Sesión', i:'bench', chip:{label:'Sesión · '+s.title, icon:'bench'}}));
  S.tasks.forEach(t=>out.push({l:`${t.id} ${t.title}`, d:'Tarea · '+t.state, i:'activity', chip:{label:t.id, full:t.title, icon:'activity'}}));
  S.brainItems.filter(b=>b.state==='Vigente').forEach(b=>out.push({l:b.title, d:'Brain · '+b.type, i:'brain', chip:{label:'Brain · '+b.title, icon:'brain'}}));
  return out.filter(x=>!n || norm(x.l+' '+x.d).includes(n)).slice(0,8);
}
function slashItems(q){
  const s = sess(); const n = norm(q);
  const all = [
    {l:'/modelo', d:'Cambiar proveedor o modelo de este chat', ok:true, fn:el=>ACT.modelmenu(el)},
    {l:'/permisos', d:'Cambiar el permiso de este chat', ok:true, fn:el=>ACT.permmenu(el)},
    {l:'/esfuerzo', d:'Cambiar el esfuerzo de razonamiento', ok:!!prov(s).efforts, fn:el=>ACT.effortcycle(el)},
    {l:'/tipo', d:'Alternar sesión directa y Project Manager', ok:true, fn:el=>ACT.agentmenu(el)},
    {l:'/adjuntar', d:'Añadir archivos o referencias', ok:true, fn:el=>ACT.plusmenu(el)},
    {l:'/detener', d:'Detener la ejecución de este chat', ok:!!S.streams[s.id], fn:()=>stopStream(s.id)},
    {l:'/revisar', d:'Pide una revisión del diff de esta sesión', ok:true},
    {l:'/tests', d:'Propone y ejecuta pruebas con el permiso actual', ok:s.kind!=='pm'},
    {l:'/plan', d:'Disponible en Project Manager', ok:s.kind==='pm'},
    {l:'/resumen', d:'Resume la sesión sin pedir datos nuevos', ok:true},
    {l:'/compactar', d:`${prov(s).name} no admite compactar contexto`, ok:s.provider==='claude'},
  ];
  return all.filter(x=>!n || x.l.includes(n));
}
function onComposerInput(ta){
  const sid = S.session; const v = ta.value; S.drafts[sid] = v; autosize(ta);
  if (v && S.sugg[sid]){ S.sugg[sid] = null; $('#ghost')?.remove(); $('.sugg-bar')?.remove(); }
  const btn = $('#sendbtn'); if (btn) btn.disabled = !(v.trim()||(S.chipsBy[sid]||[]).some(c=>c.attachment)) || (sess().provider==='claude' && S.sim.claudeDown);
  const before = v.slice(0, ta.selectionStart);
  const m = before.match(/(?:^|\s)@([^\s@]*)$/), sl = before.match(/^\/(\w*)$/);
  const box = $('#composer-box').getBoundingClientRect();
  if (m){ const items = mentionItems(m[1]); S.menu = {x:box.left+8, y:box.top, anchorTop:box.top, label:'Referencias', w:320, mention:m[1], idx:0, items: items.length ? items.map(x=>({l:x.l, d:x.d, i:x.i, fn:()=>pickMention(x)})) : [{l:'Sin coincidencias en este proyecto', disabled:true}]}; $('#layers').innerHTML = renderLayers(); placeAbove(box); }
  else if (sl){ S.menu = {x:box.left+8, y:box.top, anchorTop:box.top, label:'Comandos', w:340, slash:true, idx:0, items: slashItems(sl[1]).map(x=>({l:x.l, d:x.d, disabled:!x.ok, why:x.ok?'':x.d, fn:()=>{ if (S.session!==sid) return; S.drafts[sid] = x.fn ? '' : x.l+' '; S._focus='#composer'; render(); const t=$('#composer'); if (!t) return; if (x.fn){ x.fn(t); } else { t.selectionStart=t.selectionEnd=t.value.length; } }}))}; $('#layers').innerHTML = renderLayers(); placeAbove(box); }
  else if (S.menu && (S.menu.mention!=null || S.menu.slash)){ S.menu = null; $('#layers').innerHTML = renderLayers(); }
}
function placeAbove(box){ const m = $('#menu'); if (!m) return; m.style.top = Math.max(8, box.top - m.offsetHeight - 6)+'px'; m.style.left = Math.max(8, Math.min(box.left+8, innerWidth-m.offsetWidth-8))+'px'; }
function pickMention(x){ const sid = S.session; const ta = $('#composer'); S.drafts[sid] = (S.drafts[sid]||'').replace(/(^|\s)@[^\s@]*$/, '$1'); S.menu = null; addChip(x.chip); }

document.addEventListener('input', e=>{
  const t = e.target;
  if (t.id==='composer') return onComposerInput(t);
  if (t.id==='palq'){ S.palette.q = t.value; S.palette.idx = 0; $('#layers').innerHTML = renderLayers(); const q=$('#palq'); q.focus(); q.setSelectionRange(t.value.length, t.value.length); return; }
  if (t.id==='bq'){ S.brain.q = t.value; render(); return; }
  if (t.id==='setq'){ S.set.q = t.value; render(); return; }
  if (t.id==='termin'){ S.term.input = t.value; return; }
  if (t.dataset.anno){ const a = S.studio.annos.find(x=>x.n==+t.dataset.anno); if (a) a.text = t.value; return; }
  if (t.dataset.edit){ const tab = S.lens.tabs.archivos.find(x=>x.id===t.dataset.edit); if (!tab) return; tab.text = t.innerText; if (!tab.dirty){ tab.dirty = true; const tb = $(`[data-tab="${CSS.escape(tab.id)}"]`); if (tb && !$('.dirty', tb)) tb.querySelector('.n').insertAdjacentHTML('afterend','<span class="dirty" aria-label="Cambios sin guardar"></span>'); const sv = $('[data-act="savefile"]'); if (sv){ sv.disabled=false; sv.classList.remove('ghost'); } } return; }
});
document.addEventListener('change', e=>{ if (e.target.id==='permscope'){ S.perms.p1.scopeSel = e.target.value; render(); } });
document.addEventListener('focusout', e=>{ if (e.target.id==='rename-in' && S.renaming){ commitRename(e.target.value); } });
function commitRename(v){ const s = S.sessions[S.renaming]; if (s && v.trim()) { s.title = v.trim(); s.fresh = false; } S.renaming = null; render(); }

document.addEventListener('submit', e=>{
  e.preventDefault(); const f = e.target.dataset.form;
  if (f==='url'){ let v = $('#brurl').value.trim().replace(/^https?:\/\//,''); const b = S.browser; b.hist = b.hist.slice(0, b.idx+1); b.hist.push(v); b.idx++; b.loading = true; render(); setTimeout(()=>{ b.loading=false; render(); }, 600); }
  if (f==='term') runTerm($('#termin').value.trim());
});
const TERM_OUT = {
  'git log --oneline -5':'a1c4e07 fix(permisos): limitar modo heredado por el padre\n51d7e3b fix(permisos): primer intento de recorte\n3b9f1a2 test: reproducir F42 con fixture de roles\n2cce893 auditoría: corte del 28 nov\ne91f2c0 feat(lentes): pestañas de objetos',
  'git status':'En la rama fix/permisos-hijas\nCambios no preparados para el commit:\n\tmodificados: src-tauri/src/sessions/spawn.rs\n\tmodificados: src-tauri/src/permissions/inherit.rs\n\tmodificados: src-tauri/tests/permissions.rs\n\tmodificados: src/stores/sessionPrefs.ts',
  'pwd':'/Users/tú/repositorios/filigranas-ide/wt-24', 'ls':'Cargo.toml  README.md  src  src-tauri  package.json  pnpm-lock.yaml',
  'git branch --show-current':'fix/permisos-hijas',
};
let termN = 10;
function runTerm(cmd){
  if (!cmd) return; S.term.input = '';
  if (cmd==='clear'){ S.term.blocks = []; render(); return; }
  if (/^cargo test/.test(cmd)){ const b = {id:++termN, cmd, cwd:'wt-24', exit:null, dur:'', out:'   Compiling filigranas-core v0.9.3'}; S.term.blocks.push(b); S.term.running = b; render();
    const lines = ['    Finished test [unoptimized + debuginfo] in 1.62s','     Running tests/permissions.rs','running 14 tests','test permissions::child_never_exceeds_parent ... ok','test permissions::stale_role_pref_is_clamped ... ok','test permissions::parent_downgrade_invalidates_pending ... ok','test result: ok. 14 passed; 0 failed; 0 ignored']; let i = 0;
    b.timer = setInterval(()=>{ if (i>=lines.length){ clearInterval(b.timer); b.exit=0; b.dur='1,9 s'; S.term.running=null; render(); return; } b.out += '\n'+lines[i++]; render(); const tb=$('#lensbody'); if (tb) tb.scrollTop = tb.scrollHeight; }, 260); return; }
  const out = TERM_OUT[cmd]; S.term.blocks.push({id:++termN, cmd, cwd:'wt-24', exit: out!=null?0:127, dur:'0,1 s', out: out ?? `zsh: ${cmd.split(' ')[0]}: este espécimen solo reproduce git status, git log --oneline -5, ls, pwd, cargo test y clear`});
  render(); const tb=$('#lensbody'); if (tb) tb.scrollTop = tb.scrollHeight; $('#termin')?.focus();
}

/* Teclado */
const mod = e => e.metaKey || e.ctrlKey;
document.addEventListener('keydown', e=>{
  if (e.key==='Alt'){ $$('[data-backlit]').forEach(x=>x.classList.add('backlit')); }
  const t = e.target;
  // H1 / HALL-117: respetar composición IME, Monaco y terminales xterm/PTY.
  if (e.isComposing || t?.closest?.('.monaco-editor, .xterm')) return;
  // Menú: navegación de una sola capa
  if (S.menu && ['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key) && (t.id==='composer' || t.closest?.('#menu'))){
    const items = S.menu.items; const valid = items.map((x,i)=>(!x.sep&&!x.hd&&!x.disabled)?i:-1).filter(i=>i>=0);
    if (e.key==='Escape'){ e.preventDefault(); const back = S.menu.back; S.menu=null; $('#layers').innerHTML = renderLayers(); if (t.id!=='composer' && back) $(back)?.focus(); return; }
    if (e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); let cur = valid.indexOf(S.menu.idx ?? (t.closest?.('#menu') ? +t.dataset.idx : -1)); if (cur<0 && t.closest?.('#menu')) cur = valid.indexOf(+t.dataset.idx); cur = (cur + (e.key==='ArrowDown'?1:-1) + valid.length) % valid.length; S.menu.idx = valid[cur];
      if (t.id==='composer'){ $('#layers').innerHTML = renderLayers(); const box=$('#composer-box').getBoundingClientRect(); placeAbove(box); } else $(`#menu [data-idx="${valid[cur]}"]`)?.focus(); return; }
    if ((e.key==='Enter'||e.key==='Tab') && t.id==='composer' && (S.menu.mention!=null || S.menu.slash)){ e.preventDefault(); const it = items[S.menu.idx ?? valid[0]]; if (it && !it.disabled) it.fn(); return; }
  }
  if (t.id==='composer'){
    const sid = S.session;
    if (e.key==='Tab' && !e.shiftKey && !t.value && S.sugg[sid] && !e.isComposing && !S.menu){ e.preventDefault(); acceptSugg(); return; }
    if (e.key==='Escape' && S.sugg[sid] && !t.value){ e.preventDefault(); S.sugg[sid]=null; $('#ghost')?.remove(); $('.sugg-bar')?.remove(); return; }
    if (e.key==='Enter' && mod(e)){ e.preventDefault(); send(); return; }
  }
  if (t.id==='rename-in'){ if (e.key==='Enter'){ e.preventDefault(); commitRename(t.value); } if (e.key==='Escape'){ e.preventDefault(); S.renaming=null; render(); } return; }
  if (t.id==='palq' && S.palette){
    const n = S.palette._items.length;
    if (e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); S.palette.idx = (S.palette.idx + (e.key==='ArrowDown'?1:-1) + n) % Math.max(1,n); $('#layers').innerHTML = renderLayers(); const q=$('#palq'); q.focus(); q.setSelectionRange(q.value.length,q.value.length); $(`#pal-${S.palette.idx}`)?.scrollIntoView({block:'nearest'}); return; }
    if (e.key==='Enter'){ e.preventDefault(); runPalette(S.palette.idx); return; }
  }
  if (t.dataset && t.dataset.edit && e.key==='s' && mod(e)){ e.preventDefault(); saveFile(t.dataset.edit); return; }
  if (e.key==='Escape'){
    if (S.palette || S.menu || S.pop || S.attnOpen){ e.preventDefault(); closeLayers(); render(); return; }
    if (S.sheet){ e.preventDefault(); closeSheet(); return; }
    if (S.renaming){ S.renaming=null; render(); return; }
    if (S.explorerOpenNarrow){ S.explorerOpenNarrow=false; render(); return; }
    return; // Esc nunca cancela a un agente
  }
  // Separadores con teclado
  if (t.dataset && t.dataset.drag && ['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault(); const d = e.key==='ArrowLeft'?-16:16;
    if (t.dataset.drag==='explorer'){ S.explorerW = Math.max(200, Math.min(320, S.explorerW + d)); store.set('explorerW', S.explorerW); }
    if (t.dataset.drag==='lens'){ S.lens.w = Math.max(300, (S._L.lensW||300) - d); }
    if (t.dataset.drag==='split'){ S.studio.split = Math.max(0, Math.min(100, S.studio.split + d/4)); }
    S._focus = `[data-drag="${t.dataset.drag}"]`; render(); return;
  }
  if (S.sheet) return;
  if (!mod(e)) { if ((e.key==='Enter'||e.key===' ') && t.matches?.('[role="button"],[role="treeitem"],[role="tab"]')){ e.preventDefault(); t.click(); } return; }
  const k = e.key.toLowerCase();
  if (k==='k'){ e.preventDefault(); if (S.palette){ closeLayers(); render(); } else openPalette(); }
  else if (k==='p' && !e.shiftKey){ e.preventDefault(); openPalette('contenido'); }
  else if (['1','2','3','4'].includes(k)){ e.preventDefault(); go(DEST_ORDER[+k-1]); }
  else if (k===','){ e.preventDefault(); go('ajustes'); }
  else if (k==='j' && e.shiftKey){ e.preventDefault(); toggleFocus(); }
  else if (k==='j'){ e.preventDefault(); if (S.dest!=='workbench'){ S.dest='workbench'; } toggleLens(); }
  else if (k==='n' && !e.shiftKey && S.dest==='workbench'){ e.preventDefault(); newSession(); }
  else if (k==='s' && S.lens.open && S.lens.tool==='archivos'){ e.preventDefault(); saveFile(S.lens.active.archivos); }
});
document.addEventListener('keyup', e=>{ if (e.key==='Alt') $$('.backlit').forEach(x=>x.classList.remove('backlit')); });
addEventListener('blur', ()=>{ $$('.backlit').forEach(x=>x.classList.remove('backlit')); $('#win')?.classList.add('blurred'); });
addEventListener('focus', ()=>$('#win')?.classList.remove('blurred'));

/* Arrastre: respuesta directa al puntero, estado al soltar */
document.addEventListener('pointerdown', e=>{
  const h = e.target.closest('[data-drag]');
  const shot = e.target.closest('#shot');
  if (shot && S.studio.region && !e.target.closest('.anno')){
    e.preventDefault(); const r = shot.getBoundingClientRect(); const sx = (e.clientX-r.left)/r.width*100, sy = (e.clientY-r.top)/r.height*100;
    const box = document.createElement('div'); box.className='drawing'; shot.appendChild(box);
    const move = ev=>{ const x=(ev.clientX-r.left)/r.width*100, y=(ev.clientY-r.top)/r.height*100; const d = {x:Math.max(0,Math.min(sx,x)), y:Math.max(0,Math.min(sy,y)), w:Math.abs(x-sx), h:Math.abs(y-sy)}; Object.assign(box.style, {left:d.x+'%', top:d.y+'%', width:d.w+'%', height:d.h+'%'}); box._d = d; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); const d = box._d; box.remove(); if (d && d.w>2 && d.h>2){ const n = Math.max(0,...S.studio.annos.map(a=>a.n))+1; S.studio.annos.push({n, ...d, ver:'v2', text:''}); S.studio.sel = n; S._focus = `[data-fid="anno-${n}"]`; render(); } };
    addEventListener('pointermove', move); addEventListener('pointerup', up); return;
  }
  if (!h) return;
  const kind = h.dataset.drag; const x0 = e.clientX, y0 = e.clientY;
  if (kind==='explorer'){ e.preventDefault(); const exp = h.parentElement; const w0 = S.explorerW; h.classList.add('drag');
    const move = ev=>{ const w = Math.max(200, Math.min(320, w0 + ev.clientX - x0)); exp.style.width = w+'px'; S.explorerW = w; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); store.set('explorerW', S.explorerW); render(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
  else if (kind==='lens'){ e.preventDefault(); const lens = $('#lens'); const w0 = lens.offsetWidth; const main = $('#main').offsetWidth; h.classList.add('drag'); document.body.style.cursor='col-resize';
    const move = ev=>{ const w = Math.max(300, Math.min(main - 6 - 440*S.ts, w0 - (ev.clientX - x0))); lens.style.width = w+'px'; S.lens.w = w; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.style.cursor=''; render(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
  else if (kind==='split'){ e.preventDefault(); const shotEl = $('#shot'); const r = shotEl.getBoundingClientRect();
    const move = ev=>{ const p = Math.max(0, Math.min(100, (ev.clientX - r.left)/r.width*100)); shotEl.style.setProperty('--split', p+'%'); S.studio.split = p; };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); render(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
  else if (kind==='pan' && !e.target.closest('.gnode')){ const g = h.querySelector('g'); const px0 = S.act.panX||0, py0 = S.act.panY||0; const z = S.act.zoom||1; h.style.cursor='grabbing';
    const move = ev=>{ S.act.panX = px0 + (ev.clientX-x0); S.act.panY = py0 + (ev.clientY-y0); g.setAttribute('transform', `translate(${S.act.panX} ${S.act.panY}) scale(${z})`); };
    const up = ()=>{ removeEventListener('pointermove', move); removeEventListener('pointerup', up); h.style.cursor=''; };
    addEventListener('pointermove', move); addEventListener('pointerup', up); }
});

/* Desplazamiento: «Ir a lo nuevo», Costura y seguimiento */
document.addEventListener('scroll', e=>{
  const t = e.target;
  if (t.id==='thread'){ const sid = S.session; if (S.tail?.[sid] && t.scrollHeight - t.scrollTop - t.clientHeight > 120) S.tail[sid] = false; if (S.unseen[sid] && t.scrollHeight - t.scrollTop - t.clientHeight < 48){ S.unseen[sid] = 0; $('.jump-new')?.remove(); } }
  if (t.closest && t.closest('#obsprev') && S.follow==='on'){ S.follow='suspended'; render(); }
  if (t.classList && t.classList.contains('list')) placeSeams();
}, true);
document.addEventListener('pointerdown', e=>{ if (S.follow==='on' && e.target.closest('#obsprev')){ S.follow='suspended'; render(); } }, true);

let rz = null;
addEventListener('resize', ()=>{ cancelAnimationFrame(rz); rz = requestAnimationFrame(()=>{ drawDesk(); render(); }); });
addEventListener('hashchange', ()=>{ const h = location.hash.slice(1); if (DEST_ORDER.includes(h) && h!==S.dest) go(h); });

/* Arranque: tema aplicado antes del primer dibujo */
(function init(){
  const h = location.hash.slice(1); if (DEST_ORDER.includes(h)) S.dest = h;
  drawDesk(); render();
})();
