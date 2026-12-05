// Fase 6 · Ajustes reorganizados (§21) conectados al estado real del núcleo.
// - Portada «Resumen» con tarjetas de estado real + LEDs + controles rápidos + «Lo más buscado».
// - Grupos por alcance: Tú · en este equipo, Agentes, Proyecto · <nombre>, Conexiones, Sistema.
// - Sin «Estados simulados» (solo del prototipo).
// - Calma y Biblioteca de gestos en Movimiento y sonido; Focus y Ritmo en Workspace y teclado;
//   Automatizaciones en Equipo y permisos; Atmósfera unificada solo en Movimiento y sonido;
//   Tema solo en tarjetas (Sistema, Claro, Grafito, Negro profundo) sin deslizador duplicado.
// - Búsqueda con sinónimos, puntuación y resaltado al saltar.
import {
  C6,
  currentTempo,
  formatKeySpec,
  isFastMotion,
  normText,
  persistBarra,
  persistDarkTone,
  persistTempo,
  type BarraMode6,
  type DarkTone6,
  type TempoPref6,
} from './estado6';
import { cuentaGithub } from './github';
import { trasPintar } from './ciclo';

export type SettingScope = 'tu' | 'agentes' | 'proyecto' | 'conexiones' | 'sistema';

const SCOPE_LABELS: Record<SettingScope, string> = {
  tu: 'Tú · en este equipo',
  agentes: 'Agentes',
  proyecto: 'Proyecto',
  conexiones: 'Conexiones',
  sistema: 'Sistema',
};

const TONE_LABELS: Record<string, string> = {
  sistema: 'Sistema',
  claro: 'Claro',
  grafito: 'Grafito',
  negro: 'Negro profundo',
};

const BARRA_LABELS: Record<BarraMode6, string> = {
  consola: 'Consola',
  cinta: 'Cinta',
};

export type SearchEntry = [cat: string, label: string, synonyms: string];

export const SETTINGS_SEARCH_INDEX: SearchEntry[] = [
  ['apariencia', 'Tema', 'oscuro claro grafito negro modo apariencia color de fondo sistema'],
  ['apariencia', 'Densidad', 'filas compacta comoda espacio'],
  ['apariencia', 'Texto %', 'tamaño letra fuente zoom escala'],
  ['apariencia', 'Vidrio', 'transparencia translucidez'],
  ['apariencia', 'Grano', 'textura ruido'],
  ['apariencia', 'Color', 'semantico colores estados led'],
  ['movimiento', 'Calma', 'reducir movimiento animaciones accesibilidad quieto distracciones'],
  ['movimiento', 'Movimiento', 'intensidad animacion trama lanzadera'],
  ['movimiento', 'Atmósfera dinámica', 'atmosfera fondo trama ambiente respirar'],
  ['movimiento', 'Sonido', 'audio volumen silencio ruido'],
  ['movimiento', 'Laboratorio', 'probar gestos sonidos'],
  ['movimiento', 'Biblioteca de gestos', 'puntada bobina pliegue'],
  ['atajos', 'Focus', 'concentracion pantalla completa zen distracciones sesion larga'],
  ['atajos', 'Atajo de Focus', 'tecla combinacion shortcut'],
  ['atajos', 'Ritmo', 'transiciones animaciones ceremonial instrumental velocidad'],
  ['atajos', 'Composición adaptativa', 'adapta auto layout disposicion columnas'],
  ['atajos', 'Consola inferior', 'barra de estado cinta abajo'],
  ['atajos', 'Atajos de teclado', 'teclas shortcuts combinaciones'],
  ['proveedores', 'Claude', 'anthropic opus modelo'],
  ['proveedores', 'Codex', 'openai gpt'],
  ['proveedores', 'Antigravity', 'gemini google'],
  ['proveedores', 'Proveedores', 'credenciales llave token api key cuota uso limite'],
  ['proveedores', 'Jev', 'enrutamiento origen decision api reglas'],
  ['roles', 'Roles', 'project manager implementador auditor verificador diseñador larry pm'],
  ['roles', 'Reglas persistidas', 'permisos permitir siempre revocar'],
  ['roles', 'Automatizaciones', 'programadas cuota relevo pausar noche'],
  ['integraciones', 'Remote', 'movil telefono emparejar otro equipo'],
  ['integraciones', 'GitHub', 'pr checks ramas repositorio cuenta'],
  ['integraciones', 'Dokploy', 'desplegar despliegue servidor'],
  ['integraciones', 'Cloudflare', 'tunel red'],
  ['integraciones', 'Docker Sandboxes', 'aislamiento contenedor sandbox'],
  ['extensiones', 'Extensiones', 'skills plugins mcp capacidades'],
  ['datos', 'Copiar diagnóstico local', 'logs soporte errores informe privacidad'],
  ['acerca', 'Acerca de Filigranas', 'version actualizaciones canal polilla'],
];

const STOP_WORDS = new Set([
  'menos', 'mas', 'mucho', 'poco', 'quiero', 'que', 'con', 'sin',
  'los', 'las', 'del', 'para', 'por', 'una', 'uno', 'como', 'donde',
  'esta', 'cambiar', 'poner', 'quitar',
]);

const CAT_NAMES: Record<string, string> = {
  resumen: 'Resumen',
  apariencia: 'Aspecto',
  movimiento: 'Movimiento y sonido',
  atajos: 'Workspace y teclado',
  proveedores: 'Proveedores y Jev',
  roles: 'Equipo y permisos',
  integraciones: 'Conexiones',
  extensiones: 'Extensiones',
  datos: 'Privacidad y diagnóstico',
  acerca: 'Acerca de Filigranas',
};

/** Búsqueda con sinónimos y puntuación sobre el índice de Ajustes. */
export function searchSettings(query: string): SearchEntry[] {
  const words = normText(query).split(/\s+/).filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  if (!words.length) return [];
  const stem = (w: string) => w.replace(/(es|s)$/, '');
  return SETTINGS_SEARCH_INDEX
    .map((entry): [SearchEntry, number] => {
      const [cat, label, syn] = entry;
      const L = normText(label);
      const Y = normText(syn);
      const C = normText(CAT_NAMES[cat] || cat);
      const score = words.reduce((acc, w) => {
        const t = stem(w);
        return acc + (L.includes(t) ? 3 : Y.includes(t) ? 2 : C.includes(t) ? 1 : 0);
      }, 0);
      return [entry, score];
    })
    .filter(([, sc]) => sc >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([entry]) => entry);
}

type SetDef = [id: string, name: string, iconName: string, scope: SettingScope | null, summary: () => [string, 'off' | 'ok' | 'dec' | 'bad' | 'tool']];

function currentProjName(): string {
  return PROJECTS.find((p: any) => p.id === S.project)?.name || 'este proyecto';
}

function scopeLabel(scope: SettingScope): string {
  return scope === 'proyecto' ? `Proyecto · ${currentProjName()}` : SCOPE_LABELS[scope];
}

function providerSummary(): [string, 'off' | 'ok' | 'dec' | 'bad' | 'tool'] {
  const down = C6.health?.find((h) => h.connected === false && ['claude', 'codex'].includes(h.id));
  if (down) return [`${down.id === 'claude' ? 'Claude' : 'Codex'} no conectado`, 'bad'];
  const parts: string[] = [];
  for (const k of ['claude', 'codex']) {
    const p = PROVIDERS?.[k];
    if (!p) continue;
    const q = typeof p.quota === 'number' ? `${Math.round(p.quota)} %` : '—';
    parts.push(`${p.name} ${q}`);
  }
  return [parts.length ? parts.join(' · ') : 'Sin comprobar', C6.health ? 'ok' : 'off'];
}

function connectionsSummary(): [string, 'off' | 'ok' | 'dec' | 'bad' | 'tool'] {
  const gh = cuentaGithub();
  const ghTxt = gh?.login ? `GitHub @${gh.login}` : 'GitHub sin conectar';
  return [`${ghTxt} · Remote · Dokploy · Cloudflare`, gh?.login ? 'ok' : 'off'];
}

const SET_DEFS: SetDef[] = [
  ['resumen', 'Resumen', 'home', null, () => ['', 'off']],
  ['apariencia', 'Aspecto', 'sun', 'tu', () => {
    const dens = ({ compacta: 28, normal: 32, comoda: 38 } as Record<string, number>)[S.density] ?? 32;
    return [`${TONE_LABELS[S.themePref] || 'Sistema'} · ${dens} px · ${Math.round((S.ts || 1) * 100)} %`, 'off'];
  }],
  ['movimiento', 'Movimiento y sonido', 'wave', 'tu', () => [
    S.calma
      ? 'Calma activa'
      : `${S.mx?.intensity || 'plena'} · ${S.mx?.sound ? (S.mx.mute ? 'silencio' : `sonido ${Math.round((S.mx.vol ?? 0.5) * 100)}`) : 'sin sonido'}`,
    S.calma ? 'tool' : 'off',
  ]],
  ['atajos', 'Workspace y teclado', 'keyboard', 'tu', () => [
    `Focus ${formatKeySpec(C6.focusKey)} · ${BARRA_LABELS[C6.barra]} · ${C6.auto ? 'adaptativa' : 'fijada'}`,
    'off',
  ]],
  ['proveedores', 'Proveedores y Jev', 'key', 'agentes', providerSummary],
  ['roles', 'Equipo y permisos', 'shield', 'proyecto', () => {
    const autoTxt = C6.autoPaused === null ? 'auto no disponible' : C6.autoPaused ? 'auto en pausa' : 'auto activas';
    return [`Roles del proyecto · ${autoTxt}`, C6.autoPaused ? 'dec' : C6.autoPaused === false ? 'ok' : 'off'];
  }],
  ['integraciones', 'Conexiones', 'globe', 'conexiones', connectionsSummary],
  ['extensiones', 'Extensiones', 'puzzle', 'conexiones', () => ['Catálogo y política por rol', 'off']],
  ['datos', 'Privacidad y diagnóstico', 'lock', 'sistema', () => ['Nada sale de este equipo', 'off']],
  ['acerca', 'Acerca de Filigranas', 'info', 'sistema', () => ['Contraluz VI', 'off']],
];

function pageHeader(def: SetDef, sub: string): string {
  const g = def[3];
  return `<header class="e3s-head"><div><h1>${esc(def[1])}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${g ? `<span class="e3s-scope s-${g}">${esc(scopeLabel(g))}</span>` : ''}</header>`;
}

function stripLegacyHead(h: string): string {
  return h
    .replace(/^\s*<h1>[\s\S]*?<\/h1>\s*<div class="scope">[\s\S]*?<\/div>/, '')
    .replace(/^\s*<h2 class="evo-h2">[\s\S]*?<\/h2>(\s*<p class="evo-lead">[\s\S]*?<\/p>)?/, '');
}

const GESTOS_RE = /<div class="set-group"><h3>Biblioteca de gestos[\s\S]*$/;
const SIM_RE = /<div class="set-group"><h3>Simulación del espécimen[\s\S]*$/;

function themeCardsHtml(): string {
  const sysDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const dt = C6.darkTone;
  const cards: [string, string, string, 'light' | 'dark', boolean][] = [
    ['sistema', 'Seguir al sistema', sysDark ? `Ahora ${dt === 'negro' ? 'Negro profundo' : 'Grafito'}` : 'Ahora claro', sysDark ? 'dark' : 'light', sysDark && dt === 'negro'],
    ['claro', 'Claro', 'Papel mineral y tinta', 'light', false],
    ['grafito', 'Grafito', 'Vidrio ahumado, luz contenida', 'dark', false],
    ['negro', 'Negro profundo', 'Casi negro, filos finos, luz fría', 'dark', true],
  ];
  return `<div class="set-group" data-l="Tema"><h3>Tema</h3>
    <div class="th-dark ${S.themePref === 'sistema' ? '' : 'dim'}" role="radiogroup" aria-label="Variante oscura con Seguir al sistema">
      <span class="mono">Sistema en oscuro</span>
      ${([['grafito', 'Grafito'], ['negro', 'Negro profundo']] as [DarkTone6, string][]).map(([v, l]) =>
        `<button type="button" role="radio" aria-checked="${dt === v}" class="${dt === v ? 'on' : ''}" data-act="c6tone" data-v="${v}"><i></i>${esc(l)}</button>`,
      ).join('')}
    </div>
    <div class="th-cards" role="radiogroup" aria-label="Tema">${cards.map(([v, n, sub, th, ng]) =>
      `<button type="button" class="th-card ${S.themePref === v ? 'on' : ''}" data-act="setval" data-k="themePref" data-v="${v}" role="radio" aria-checked="${S.themePref === v}">
        <span class="th-prev th-${th} ${ng ? 'th-negro' : ''}" aria-hidden="true"><span class="tp-desk"></span><span class="tp-win"><span class="tp-rail"></span><span class="tp-l"></span><span class="tp-l s"></span><span class="tp-menu"></span></span></span>
        <b>${esc(n)}${S.themePref === v ? ' · activa' : ''}</b><span>${esc(sub)}</span>
      </button>`,
    ).join('')}</div></div>`;
}

function workAndRitmoPanel(): string {
  const opts: [TempoPref6, string][] = [
    ['auto', 'Según cómo trabajes'],
    ['ceremonial', 'Ceremonial'],
    ['instrumental', 'Instrumental'],
  ];
  const desc: Record<TempoPref6, string> = {
    auto: 'Ceremonial con el ratón, instrumental con el teclado. Ninguna animación espera a que termines de mirarla.',
    ceremonial: 'Transiciones espaciales, mandos con inercia y respuesta mecánica.',
    instrumental: 'Inmediato. Sin transiciones de composición ni de sección.',
  };
  return `<div class="panel4 amp e3-ritmo" data-l="Ritmo">
    <div class="amp-plate"><span>Ritmo</span><span class="mono">${esc(currentTempo().toUpperCase())}</span></div>
    <div class="e3-rsel" role="radiogroup" aria-label="Ritmo de la interfaz">${opts.map(([k, l]) =>
      `<button type="button" role="radio" aria-checked="${C6.tempoPref === k}" class="${C6.tempoPref === k ? 'on' : ''}" data-act="c6tempo" data-k="${k}"><span class="led" aria-hidden="true"></span>${esc(l)}</button>`,
    ).join('')}</div>
    <p class="lcd mono">${esc(S.calma ? 'Calma está activa: todo es instrumental. Calma prevalece sobre Ritmo.' : desc[C6.tempoPref])}</p>
    <div class="amp-plate e3-fplate" data-l="Focus"><span>Focus</span><span class="mono">${esc(formatKeySpec(C6.focusKey))}</span></div>
    <p class="e3-fdesc">Reorganiza el Workspace para una sesión larga: repliega la navegación, reduce la consola a lo imprescindible y guarda los avisos no esenciales hasta que salgas. No cambia colores ni movimiento: eso es Calma.</p>
    <div style="padding:0 14px 14px"><button type="button" class="btn sm ${C6.capKey ? 'primary' : ''}" data-act="e3capkey">${C6.capKey ? 'Pulsa la combinación… · Esc cancela' : 'Cambiar atajo'}</button></div>
  </div>`;
}

function shortcutsHtml(): string {
  const groups: [string, [string, string][]][] = [
    ['Moverte', [
      ['Paleta de comandos', '⌘K'],
      ['Inicio · Workspace · Actividad · Brain', '⌘1 – ⌘4'],
      ['Ajustes', '⌘,'],
      ['Abrir un archivo del proyecto', '⌘P'],
    ]],
    ['Workspace', [
      ['Focus', formatKeySpec(C6.focusKey)],
      ['Herramientas', '⌘J'],
      ['Hilos', '⌘⇧H'],
      ['Composiciones', '⌥1 – ⌥5'],
      ['Último cajón de la consola', '⌃`'],
      ['Ampliar una herramienta', '⌘⇧↩'],
    ]],
    ['Escribir', [
      ['Nueva sesión', '⌘N'],
      ['Enviar', '↩'],
      ['Salto de línea', '⇧↩'],
      ['Guardar archivo', '⌘S'],
      ['Cerrar capa superior o salir de Focus', 'Esc'],
    ]],
  ];
  return `<div class="set-group" data-l="Atajos de teclado"><h3>Atajos de teclado</h3>
    <div class="e3s-keys">${groups.map(([g, ks]) =>
      `<section><h4>${esc(g)}</h4>${ks.map(([a, k]) =>
        `<div class="e3s-k" data-l="${esc(a)}"><span>${esc(a)}</span>${a === 'Focus'
          ? `<button type="button" class="kbd e3s-kb" data-act="e3capkey" title="Cambiar el atajo de Focus">${C6.capKey ? 'Pulsa…' : esc(k)}</button>`
          : `<span class="kbd">${esc(k)}</span>`}</div>`,
      ).join('')}</section>`,
    ).join('')}</div>
    <p class="e3s-see">Aprobar un permiso no tiene atajo global: exige foco en su tarjeta. Monaco, el terminal y el IME tienen prioridad dentro de su área.</p>
  </div>`;
}

function segRadio(label: string, act: string, opts: [string, string][], cur: string): string {
  return `<div class="seg" role="radiogroup" aria-label="${esc(label)}">${opts.map(([v, l]) =>
    `<button type="button" role="radio" aria-checked="${v === cur}" class="${v === cur ? 'on' : ''}" data-act="${act}" data-v="${v}">${esc(l)}</button>`,
  ).join('')}</div>`;
}

function connectionsPageHtml(): string {
  const gh = cuentaGithub();
  return `<div class="set-group"><h3>Servicios y red</h3>
    ${window.srow('GitHub', gh?.login ? `Conectado como @${esc(gh.login)} a través de GitHub CLI.` : 'Sin sesión activa en GitHub CLI.', `<button type="button" class="btn sm" data-act="setcat" data-c="proveedores">Gestionar en Proveedores</button>`)}
    ${window.srow('Remote, Dokploy y Cloudflare', 'Emparejamiento remoto, despliegues y túneles configurados en este equipo.', `<button type="button" class="btn sm" data-act="abrirPanelIntegraciones">Abrir integraciones…</button>`)}
    ${window.srow('Docker Sandboxes', 'Aislamiento por contenedor y estado del control global de automatizaciones.', `<button type="button" class="btn sm" data-act="abrirControlGlobal">Abrir control global…</button>`)}
  </div>`;
}

function automationsBlockHtml(): string {
  const paused = C6.autoPaused;
  const statusTxt = paused === null ? 'No disponible' : paused ? 'En pausa' : 'Activas';
  const led = paused === null ? 'off' : paused ? 'dec' : 'ok';
  return `<div class="set-group" data-l="Automatizaciones"><h3>Automatizaciones</h3>
    ${window.srow(
      'Estado global',
      paused === null
        ? 'No se pudo consultar el estado de automatizaciones del núcleo.'
        : paused
          ? 'Pausadas: ninguna automatización puede reservar acciones nuevas.'
          : 'Activas dentro de los límites de permisos del proyecto.',
      `<span style="display:inline-flex;align-items:center;gap:8px"><span class="e3s-led ${led}" aria-hidden="true"></span><span class="mono" style="font-size:11.5px">${esc(statusTxt)}</span>${paused !== null ? `<button type="button" class="btn sm" data-act="c6auto">${paused ? 'Reanudar' : 'Pausar'}</button>` : ''}<button type="button" class="btn sm ghost" data-act="abrirControlGlobal">Detalles…</button></span>`,
    )}
  </div>`;
}

export function montarAjustes6(): void {
  const prevSettings = window.renderSettings;

  // Actualizar SET_CATS para el resto de la app (paleta, navegación).
  if (typeof SET_CATS !== 'undefined') {
    SET_CATS.splice(0, SET_CATS.length, ...SET_DEFS.map((c) => [c[0], c[1], c[2]] as [string, string, string]));
  }
  if (!SET_DEFS.some((c) => c[0] === S.set.cat) || S.set.cat === 'apariencia') {
    S.set.cat = 'resumen';
  }

  const bodyOf = (cat: string): string => {
    const prev = S.set.cat;
    S.set.cat = cat;
    try {
      return prevSettings()
        .replace(/^\s*<div class="home"[^>]*><div class="set-in">/, '')
        .replace(/<\/div><\/div>\s*$/, '');
    } finally {
      S.set.cat = prev;
    }
  };

  window.renderSetExplorer = function renderSetExplorer6() {
    const q = String(S.set.q || '');
    const results = searchSettings(q);
    const row = (c: SetDef) => {
      const [, led] = c[4]();
      return `<button type="button" class="row e3s-row ${S.set.cat === c[0] ? 'sel' : ''}" data-act="setcat" data-c="${c[0]}"${S.set.cat === c[0] ? ' aria-current="page"' : ''}>${icon(c[2])}<span class="lbl">${esc(c[1])}</span>${c[0] === 'resumen' ? '' : `<span class="e3s-led ${led}" aria-hidden="true"></span>`}</button>`;
    };
    let list = row(SET_DEFS[0]);
    for (const g of Object.keys(SCOPE_LABELS) as SettingScope[]) {
      const cs = SET_DEFS.filter((c) => c[3] === g);
      if (cs.length) {
        list += `<div class="e3s-g">${esc(scopeLabel(g))}</div>` + cs.map(row).join('');
      }
    }
    return `<div class="exp-head"><span style="font-weight:600;font-size:14px;padding-left:4px">Ajustes</span></div>
      <div class="e3s-q">${icon('search')}<input id="setq" data-fid="setq" value="${esc(q)}" placeholder="Buscar: oscuro, sonido, permisos…" aria-label="Buscar ajustes" autocomplete="off"></div>
      <div class="exp-scroll">${q.trim()
        ? (results.length
          ? results.map(([c, l]) => `<button type="button" class="row" data-act="setjump" data-c="${c}" data-l="${esc(l)}"><span class="lbl">${esc(l)}</span><span class="meta">${esc(CAT_NAMES[c] || c)}</span></button>`).join('')
          : `<div class="e3s-none">Nada coincide con «${esc(q)}». Prueba con lo que quieres conseguir: «menos animación», «tecla», «móvil».</div>`)
        : list}</div>`;
  };

  window.renderSettings = function renderSettings6() {
    const def = SET_DEFS.find((c) => c[0] === S.set.cat) || SET_DEFS[0];
    let inner = '';

    if (def[0] === 'resumen') {
      const card = (id: string) => {
        const c = SET_DEFS.find((x) => x[0] === id)!;
        const [txt, led] = c[4]();
        let quick = '';
        if (id === 'apariencia') {
          quick = window.seg('themePref', [['sistema', 'Sistema'], ['claro', 'Claro'], ['grafito', 'Grafito'], ['negro', 'Negro']], S.themePref);
        } else if (id === 'movimiento') {
          quick = `<span class="e3s-qt">Calma ${window.sw('calma', S.calma, 'Calma')}</span>
            <span class="e3s-qt">Sonido <button type="button" class="switch" role="switch" aria-checked="${!!S.mx?.sound}" aria-label="Sonido" data-act="c6snd"></button></span>`;
        } else if (id === 'atajos') {
          quick = `<span class="e3s-qt">Focus <button type="button" class="kbd e3s-kb" data-act="e3capkey" title="Cambiar el atajo de Focus">${C6.capKey ? 'Pulsa…' : esc(formatKeySpec(C6.focusKey))}</button></span>
            <span class="e3s-qt">Adaptativa <button type="button" class="switch" role="switch" aria-checked="${!!C6.auto}" aria-label="Composición adaptativa" data-act="e3pin"></button></span>`;
        } else if (id === 'roles' && C6.autoPaused !== null) {
          quick = `<button type="button" class="btn sm" data-act="c6auto">${C6.autoPaused ? 'Reanudar automatizaciones' : 'Pausar automatizaciones'}</button>`;
        }
        return `<article class="e3s-card s-${c[3]}">
          <button type="button" class="e3s-open" data-act="setcat" data-c="${id}">${icon(c[2])}<b>${esc(c[1])}</b>${icon('chev')}</button>
          <div class="e3s-lcd mono"><span class="e3s-led ${led}" aria-hidden="true"></span><span class="e3s-lt" title="${esc(txt)}">${esc(txt)}</span></div>
          ${quick ? `<div class="e3s-quick">${quick}</div>` : ''}
        </article>`;
      };

      const groups = (Object.keys(SCOPE_LABELS) as SettingScope[]).map((g) => {
        const cs = SET_DEFS.filter((c) => c[3] === g);
        return cs.length ? `<section class="e3s-sec sp${cs.length}"><h2>${esc(scopeLabel(g))}</h2>${cs.map((c) => card(c[0])).join('')}</section>` : '';
      }).join('');

      const top: [string, string][] = [
        ['apariencia', 'Tema'],
        ['movimiento', 'Calma'],
        ['atajos', 'Focus'],
        ['movimiento', 'Sonido'],
        ['roles', 'Roles'],
        ['integraciones', 'Remote'],
        ['proveedores', 'Proveedores'],
      ];
      inner = `<header class="e3s-hero">
        <h1>Ajustes</h1>
        <p>Ordenados por lo que quieres cambiar. Los de <b>Tú</b> viajan contigo; los de <b>Proyecto</b> solo afectan a ${esc(currentProjName())}.</p>
        <div class="e3s-chips"><span>Lo más buscado</span>${top.map(([c, l]) => `<button type="button" class="chip" data-act="setjump" data-c="${c}" data-l="${esc(l)}">${esc(l)}</button>`).join('')}</div>
      </header>
      <div class="e3s-board">${groups}</div>`;
    } else if (def[0] === 'apariencia') {
      let h = stripLegacyHead(bodyOf('apariencia'))
        .replace(GESTOS_RE, '')
        // Retirar deslizador duplicado de Tema (solo tarjetas)
        .replace(/<div class="slide3"[^>]*data-k="themePref"[\s\S]*?<\/div>\s*<\/div>/, '')
        // Retirar Calma de Aspecto (vive solo en Movimiento y sonido)
        .replace(/<div class="rocker-c"><button class="rocker[^"]*"[^>]*data-k="calma"[\s\S]*?<\/span><\/span><\/div>/, '')
        // Unificar Atmósfera solo en Movimiento y sonido (retirar dial duplicado de Aspecto)
        .replace(/<div class="knob-c"><button class="knob"[^>]*data-k="atmos"[\s\S]*?<\/div>\s*<\/div>/, '');
      inner = pageHeader(def, 'Cómo se ve Filigranas. Se aplica al instante y se puede deshacer.')
        + h
        + themeCardsHtml()
        + `<p class="e3s-see">¿Buscas <b>Calma</b> o <b>Atmósfera dinámica</b>? Están en <button type="button" class="lnk" data-act="setcat" data-c="movimiento">Movimiento y sonido</button>.</p>`;
    } else if (def[0] === 'movimiento') {
      const ap = bodyOf('apariencia');
      const gestos = ap.match(GESTOS_RE)?.[0] || '';
      inner = pageHeader(def, 'Cuánto se mueve y suena. El sonido nunca empieza solo.')
        + stripLegacyHead(bodyOf('movimiento'))
        + gestos;
    } else if (def[0] === 'atajos') {
      inner = pageHeader(def, 'Cómo se organiza el Workspace y cómo llegas a cada cosa con el teclado.')
        + workAndRitmoPanel()
        + `<div class="set-group"><h3>Workspace</h3>
            ${window.srow('Composición adaptativa', 'Al abrir un diff, una captura o el equipo, el Workspace propone otra composición, siempre reversible. Apagada, nada cambia sin que lo pidas.', `<button type="button" class="switch" role="switch" aria-checked="${!!C6.auto}" aria-label="Composición adaptativa" data-act="e3pin"></button>`)}
            ${window.srow('Consola inferior', C6.barra === 'cinta' ? 'Un único display de 28 px; cada segmento abre su cajón.' : 'Tres zonas: Equipo, Proyecto y Objetivo. Cada una abre su cajón sobre el trabajo.', segRadio('Consola inferior', 'c6barra', [['consola', 'Consola'], ['cinta', 'Cinta']], C6.barra))}
          </div>`
        + shortcutsHtml();
    } else if (def[0] === 'proveedores') {
      inner = pageHeader(def, 'Con quién trabajan tus agentes. Las credenciales nunca entran en prompts, registros ni Brain.')
        + stripLegacyHead(bodyOf('proveedores'));
    } else if (def[0] === 'roles') {
      inner = pageHeader(def, `Quién puede hacer qué en ${esc(currentProjName())}. Subir un permiso pide confirmación.`)
        + stripLegacyHead(bodyOf('roles'))
        + automationsBlockHtml();
    } else if (def[0] === 'integraciones') {
      inner = pageHeader(def, 'Todo lo que actúa fuera de esta ventana.') + connectionsPageHtml();
    } else if (def[0] === 'extensiones') {
      inner = S.set.ext
        ? bodyOf('extensiones')
        : pageHeader(def, 'Capacidades que los agentes cargan solo cuando la tarea las necesita.') + stripLegacyHead(bodyOf('extensiones'));
    } else if (def[0] === 'datos') {
      inner = pageHeader(def, 'Local. Nada sale de este equipo sin que lo exportes tú.')
        + stripLegacyHead(bodyOf('datos')).replace(SIM_RE, '');
    } else if (def[0] === 'acerca') {
      inner = pageHeader(def, '')
        + stripLegacyHead(bodyOf('acerca')).replace('Contraluz IV.2', 'Contraluz VI');
    } else {
      inner = bodyOf(def[0]);
    }

    return `<div class="home e3s" data-scroll="set-${def[0]}"><div class="set-in ${def[0] === 'resumen' ? 'e3s-wide' : ''}">${inner}</div></div>`;
  };

  // Acciones de Ajustes VI
  ACT.c6barra = (el) => {
    const v = el.dataset.v === 'cinta' ? 'cinta' : 'consola';
    persistBarra(v);
    render();
  };
  ACT.c6tone = (el) => {
    const v: DarkTone6 = el.dataset.v === 'grafito' ? 'grafito' : 'negro';
    persistDarkTone(v);
    window.setThemePref(S.themePref);
  };
  ACT.c6tempo = (el) => {
    const v = el.dataset.k as TempoPref6 | undefined;
    if (v === 'auto' || v === 'ceremonial' || v === 'instrumental') {
      persistTempo(v);
      try { cue('registro'); } catch { /* ignore */ }
      render();
    }
  };
  ACT.c6snd = () => {
    if (typeof window.soundEnable === 'function') window.soundEnable(!S.mx.sound);
    else if (S.mx) S.mx.sound = !S.mx.sound;
    render();
  };

  // Unificar «Atmósfera dinámica» con S.atmos cuando se pulsa el rocker `dyn`.
  const prevMxTog = ACT.mxtog;
  if (typeof prevMxTog === 'function') {
    ACT.mxtog = (el, ev) => {
      prevMxTog(el, ev);
      if (el?.dataset?.k === 'dyn') {
        S.atmos = S.mx.dyn ? 'viva' : 'quieta';
        store.set('atmos', S.atmos);
        render();
      }
    };
  }

  // Saltar a un ajuste y resaltarlo brevemente.
  const prevJump = ACT.setjump;
  ACT.setjump = (el, ev) => {
    C6.setHl = el.dataset.l || null;
    if (typeof prevJump === 'function') prevJump(el, ev);
    else {
      if (el.dataset.c) S.set.cat = el.dataset.c;
      S.set.q = '';
      render();
    }
  };

  trasPintar(() => {
    if (S.dest !== 'ajustes' || !C6.setHl) return;
    const want = normText(C6.setHl);
    C6.setHl = null;
    const candidates = [...document.querySelectorAll<HTMLElement>('.set-in [data-l], .set-in h3, .set-in h4, .set-in b, .set-in .l, .set-in .amp-plate span')];
    const match = candidates.find((e) => normText(e.dataset.l || e.textContent?.trim() || '') === want)
      || candidates.find((e) => normText(e.dataset.l || e.textContent || '').includes(want));
    const box = match?.closest<HTMLElement>('.set-row, .e3s-k, .rocker-c, .knob-c, .set-group, section, .panel4') || match;
    if (box) {
      box.scrollIntoView({ block: 'center', behavior: isFastMotion() ? 'auto' : 'smooth' });
      box.classList.add('e3s-hl');
      setTimeout(() => box.classList.remove('e3s-hl'), 1600);
    }
  });
}
