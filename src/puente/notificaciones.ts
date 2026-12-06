// Campana de notificaciones y panel «Atención» anclado en estilo amplificador.
//
// Sustituye la capa heredada `#attnpop` sin tocar el Artifact base:
// - Se monta en `#attn-host` fuera de `#layers` para que el streaming del
//   Workbench no destruya el DOM ni pierda clics, scroll ni foco.
// - Se ancla a la posición real de `[data-act="attn"]` dentro de `#win` y del
//   viewport, adaptándose a redimensionados, cambio de vista y ventanas estrechas.
// - Navega al objeto exacto sin aprobar permisos ni ejecutar acciones sensibles.
import './notificaciones.css';
import {
  acotarVentana,
  agruparAvisos,
  calcularPosicionPanel,
  claveAviso,
  destinoNavegacion,
  etiquetaContador,
  etiquetaTipo,
  firmaAvisos,
  type AvisoAtencion,
  type DestinoNavegacion,
} from '../notificaciones';
import { pintarPronto, trasPintar } from './ciclo';
import { hace } from './inicio';

const leidos = new Set<string>();
let host: HTMLDivElement | null = null;
let ultimaFirma = '';
let panelPrevioAbierto = false;
let punteroEmpezoDentro = false;
let titlebarObs: ResizeObserver | null = null;
let titlebarRef: Element | null = null;

function asegurarHost(): HTMLDivElement {
  if (host && host.isConnected) return host;
  host = document.createElement('div');
  host.id = 'attn-host';
  const layers = document.getElementById('layers');
  if (layers?.parentElement) layers.parentElement.insertBefore(host, layers.nextSibling);
  else document.body.appendChild(host);
  return host;
}

function listaAvisos(): AvisoAtencion[] {
  const fn = window.attention;
  if (typeof fn !== 'function') return [];
  const res = fn();
  return Array.isArray(res) ? res : [];
}

// La lámpara de la consola abre Pulso (evolucion6.ts) y lleva su propio estado.
function botonCampana(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.titlebar [data-act="attn"]');
}

function actualizarBotonCampana(cantidad = listaAvisos().length) {
  const btn = botonCampana();
  if (!btn) return;
  btn.dataset.fid = 'attn-btn';
  btn.setAttribute('aria-expanded', S.attnOpen ? 'true' : 'false');
  btn.setAttribute('aria-controls', 'attnpop');
  btn.setAttribute('aria-label', `Atención · ${cantidad} ${cantidad === 1 ? 'elemento' : 'elementos'}`);
  btn.title = cantidad ? `Atención · ${etiquetaContador(cantidad)}` : 'Atención · en calma';
  btn.classList.toggle('on', !!S.attnOpen);
}

function construirContenido(items: AvisoAtencion[]) {
  const grupos = agruparAvisos(items);
  const headHtml = `<span class="attn-led ${items.length ? 'on' : ''}" aria-hidden="true"></span>
    <span class="attn-title">Atención</span>
    <span class="attn-lcd" aria-live="polite">${esc(etiquetaContador(items.length))}</span>`;

  const wellHtml = grupos.length
    ? grupos
        .map(
          ({ proyecto, items: its }) => `<div class="attn-grp"><span>${esc(proyecto)}</span><span class="attn-grp-n">${its.length}</span></div>${its
            .map((x) => {
              const key = claveAviso(x);
              const unread = !!(x.act === 'session' && x.id && S.unread?.[x.id]) && !leidos.has(key);
              const cuando = x.at ? hace(x.at) : '';
              const tipo = etiquetaTipo(x.icon);
              const sub = [x.s, cuando].filter(Boolean).join(' · ');
              return `<button type="button" class="attn-item ${unread ? 'is-unread' : ''}" data-act="attngo" data-a="${esc(x.act ?? '')}" data-id="${esc(x.id ?? '')}" data-project="${esc(x.project ?? '')}" data-attn-key="${esc(key)}">
                <span class="attn-ic k-${esc(x.icon ?? 'info')}" aria-hidden="true">${icon(x.icon || 'bell')}</span>
                <span class="attn-tx">
                  <span class="t"><span>${esc(x.t ?? '')}</span>${unread ? '<span class="attn-dot" title="Sin leer" aria-label="Sin leer"></span>' : ''}</span>
                  <span class="s">${esc(sub || tipo)}</span>
                </span>
                <span class="attn-meta" aria-hidden="true">${icon('chev')}</span>
              </button>`;
            })
            .join('')}`,
        )
        .join('')
    : `<div class="attn-empty">
        <span class="attn-empty-ic" aria-hidden="true">${icon('check')}</span>
        <p class="attn-empty-t">Nada requiere tu intervención.</p>
        <p class="attn-empty-s">Las solicitudes de permiso, tareas en revisión y fallos de CI aparecerán aquí.</p>
      </div>`;

  const footHtml = items.length
    ? '<span class="attn-note">Abrir lleva al aviso sin aprobar permisos ni ejecutar cambios.</span>'
    : '';

  return { headHtml, wellHtml, footHtml };
}

export function posicionarPanelNotificaciones() {
  const pop = document.getElementById('attnpop');
  const bell = botonCampana();
  if (!pop || !bell) return;

  const winEl = document.getElementById('win');
  const bounds = acotarVentana(winEl?.getBoundingClientRect() ?? null, window.innerWidth, window.innerHeight);
  const bellRect = bell.getBoundingClientRect();
  const pos = calcularPosicionPanel(bellRect, bounds);

  pop.style.width = `${pos.width}px`;
  pop.style.left = `${pos.left}px`;
  pop.style.maxHeight = `${pos.maxHeight}px`;
  pop.style.setProperty('--attn-anchor-x', `${pos.anchorX}px`);
  pop.dataset.placement = pos.placement;

  if (pos.placement === 'below') {
    pop.style.top = `${pos.top}px`;
    pop.style.bottom = 'auto';
  } else {
    const h = Math.min(pop.offsetHeight || pos.maxHeight, pos.maxHeight);
    pop.style.top = `${Math.max(bounds.top + 8, pos.bottomAnchor - h)}px`;
    pop.style.bottom = 'auto';
  }
}

function enfocarAlAbrir() {
  const first = document.querySelector<HTMLElement>('#attnpop .attn-item');
  if (first) first.focus({ preventScroll: true });
  else document.getElementById('attnpop')?.focus({ preventScroll: true });
}

function navegarDestino(nav: DestinoNavegacion) {
  if (nav.kind === 'session') {
    if (S.sessions[nav.sessionId]) {
      window.selectSession(nav.sessionId);
    } else {
      toast('Esa sesión ya no está disponible');
      render();
    }
    return;
  }
  if (nav.kind === 'task') {
    if (nav.projectId && PROJECTS.some((p: any) => p.id === nav.projectId)) S.project = nav.projectId;
    window.openTask(nav.taskId);
    return;
  }
  if (nav.kind === 'project') {
    if (PROJECTS.some((p: any) => p.id === nav.projectId)) window.openProject(nav.projectId);
    else render();
    return;
  }
  if (nav.kind === 'stage') {
    if (nav.projectId && PROJECTS.some((p: any) => p.id === nav.projectId)) S.project = nav.projectId;
    ACT.stage({ dataset: { id: nav.stageId } } as unknown as HTMLElement);
    return;
  }
  render();
}

function syncNotificaciones() {
  const h = asegurarHost();
  const items = listaAvisos();
  actualizarBotonCampana(items.length);

  if (!S.attnOpen) {
    if (h.childElementCount) h.innerHTML = '';
    ultimaFirma = '';
    panelPrevioAbierto = false;
    return;
  }

  const firma = firmaAvisos(items, S.unread, leidos);
  let pop = document.getElementById('attnpop');

  if (!pop) {
    const { headHtml, wellHtml, footHtml } = construirContenido(items);
    h.innerHTML = `<div class="attn-panel entering" role="dialog" aria-modal="false" id="attnpop" aria-label="Atención" tabindex="-1" data-placement="below">
      <span class="attn-notch" aria-hidden="true"></span>
      <div class="attn-head">${headHtml}</div>
      <div class="attn-well">${wellHtml}</div>
      <div class="attn-foot" ${footHtml ? '' : 'hidden'}>${footHtml}</div>
    </div>`;
    pop = document.getElementById('attnpop')!;
    pop.addEventListener('animationend', () => pop?.classList.remove('entering'), { once: true });
    ultimaFirma = firma;
  } else if (firma !== ultimaFirma) {
    const well = pop.querySelector<HTMLElement>('.attn-well');
    const head = pop.querySelector<HTMLElement>('.attn-head');
    const foot = pop.querySelector<HTMLElement>('.attn-foot');
    const scrollTop = well?.scrollTop ?? 0;
    const activeEl = document.activeElement as HTMLElement | null;
    const activeKey = activeEl && pop.contains(activeEl) ? activeEl.dataset.attnKey ?? null : null;

    const { headHtml, wellHtml, footHtml } = construirContenido(items);
    if (head) head.innerHTML = headHtml;
    if (well) {
      well.innerHTML = wellHtml;
      well.scrollTop = scrollTop;
    }
    if (foot) {
      foot.innerHTML = footHtml;
      foot.hidden = !footHtml;
    }
    if (activeKey) {
      const target = Array.from(pop.querySelectorAll<HTMLElement>('.attn-item')).find(
        (el) => el.dataset.attnKey === activeKey,
      );
      if (target) target.focus({ preventScroll: true });
      else pop.focus({ preventScroll: true });
    }
    ultimaFirma = firma;
  }

  posicionarPanelNotificaciones();
  if (!panelPrevioAbierto) {
    panelPrevioAbierto = true;
    requestAnimationFrame(() => posicionarPanelNotificaciones());
  }
}

function observarTitlebar() {
  if (typeof ResizeObserver === 'undefined') return;
  const tb = document.querySelector('.titlebar');
  if (tb === titlebarRef) return;
  titlebarObs?.disconnect();
  titlebarRef = tb;
  if (!tb) return;
  titlebarObs = new ResizeObserver(() => {
    if (S.attnOpen) posicionarPanelNotificaciones();
  });
  titlebarObs.observe(tb);
}

let montado = false;
export function montarNotificaciones() {
  if (montado) return;
  montado = true;

  const origRenderLayers = window.renderLayers;
  window.renderLayers = function renderLayers() {
    const wasOpen = S.attnOpen;
    S.attnOpen = false;
    try {
      return origRenderLayers();
    } finally {
      S.attnOpen = wasOpen;
    }
  };

  ACT.attn = () => {
    const open = !S.attnOpen;
    window.closeLayers(false);
    S.attnOpen = open;
    render();
    if (open) enfocarAlAbrir();
  };

  ACT.attngo = (el: HTMLElement) => {
    const key = el.dataset.attnKey;
    if (key) leidos.add(key);
    const nav = destinoNavegacion({
      act: el.dataset.a ?? '',
      id: el.dataset.id ?? '',
      project: el.dataset.project || undefined,
    });
    S.attnOpen = false;
    syncNotificaciones();
    navegarDestino(nav);
  };

  const h = asegurarHost();
  h.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    const item = target?.closest<HTMLElement>('[data-act="attngo"]');
    if (item) {
      e.preventDefault();
      e.stopPropagation();
      ACT.attngo(item);
      return;
    }
    if (target?.closest('#attnpop')) {
      e.stopPropagation();
    }
  });

  // Cierra al pulsar fuera incluso sobre editores o terminales que detienen click.
  window.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as Element | null;
      punteroEmpezoDentro = !!target?.closest('#attnpop');
      if (!S.attnOpen) return;
      if (punteroEmpezoDentro || target?.closest('[data-act="attn"]')) return;
      S.attnOpen = false;
      syncNotificaciones();
      pintarPronto();
    },
    true,
  );

  window.addEventListener(
    'click',
    (e) => {
      if (!punteroEmpezoDentro) return;
      punteroEmpezoDentro = false;
      const target = e.target as Element | null;
      if (!target?.closest('#attnpop')) e.stopPropagation();
    },
    true,
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (!S.attnOpen || S.sheet || S.palette || S.menu || S.pop) return;
      const pop = document.getElementById('attnpop');
      if (!pop) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        S.attnOpen = false;
        S._focus = '[data-act="attn"]';
        render();
        return;
      }

      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const active = document.activeElement as Element | null;
      if (!active || (!pop.contains(active) && !active.closest('[data-act="attn"]'))) return;
      const items = Array.from(pop.querySelectorAll<HTMLElement>('.attn-item'));
      if (!items.length) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      const idx = items.indexOf(active as HTMLElement);
      let nextIdx = 0;
      if (e.key === 'ArrowDown') nextIdx = idx < 0 ? 0 : (idx + 1) % items.length;
      else if (e.key === 'ArrowUp') nextIdx = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = items.length - 1;

      items[nextIdx].focus({ preventScroll: true });
      if (nextIdx === 0) {
        const well = pop.querySelector<HTMLElement>('.attn-well');
        if (well) well.scrollTop = 0;
      } else {
        items[nextIdx].scrollIntoView({ block: 'nearest' });
      }
    },
    true,
  );

  window.addEventListener('resize', () => {
    if (S.attnOpen) requestAnimationFrame(() => posicionarPanelNotificaciones());
  });

  trasPintar(() => {
    observarTitlebar();
    syncNotificaciones();
  });
}
