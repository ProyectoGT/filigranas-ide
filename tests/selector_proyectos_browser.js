/* Ejecutar como expresión con preview_evaluate en Vite ?nucleo=simulado.
 * No depende de coordenadas ni de servicios externos. Solo admite el núcleo de prueba. */
(async () => {
  if (new URLSearchParams(location.search).get('nucleo') !== 'simulado') throw new Error('Requiere núcleo simulado');
  let checks = 0;
  const check = (ok, message) => { if (!ok) throw new Error(message); checks++; };
  const dialog = () => document.querySelector('#selector-proyectos');
  const open = () => { if (!dialog().open) ACT.projmenu(document.querySelector('[data-act=projmenu]')); };
  const key = (target, key, extra = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
  const search = text => { const q = document.querySelector('#project-picker-query'); q.value = text; q.dispatchEvent(new Event('input', { bubbles: true })); return q; };
  window.closeLayers(false); render();
  const initial = S.project;
  window.openProject(initial);
  open();
  const anchor = document.querySelector('[data-act=projmenu]').getBoundingClientRect();
  // La entrada anima escala y desplazamiento: se mide la posición declarada.
  const panel = { top: parseFloat(dialog().style.top), left: parseFloat(dialog().style.left) };
  check(Math.abs(panel.top - anchor.bottom - 8) < 1 && Math.abs(panel.left - Math.max(12, anchor.left - 8)) < 1, 'Panel anclado al botón de proyectos');
  check(document.activeElement.id === 'project-picker-query', 'Foco inicial en búsqueda');
  check(document.querySelectorAll('.pj-row').length === PROJECTS.length, 'Catálogo completo');
  let q = search('inexistente-809fb');
  check(!!document.querySelector('.pj-empty'), 'Vacío de búsqueda');
  key(q, 'Enter');
  check(dialog().open && S.project === initial, 'Intro sin resultados no cambia el proyecto');
  const other = PROJECTS.find(p => p.id !== initial);
  q = search(other.name.toUpperCase());
  key(q, 'Enter', { isComposing: true });
  check(dialog().open && S.project === initial, 'Intro IME no selecciona');
  render();
  check(document.activeElement === q && q.value === other.name.toUpperCase(), 'Repintar conserva búsqueda y foco');
  key(q, 'Enter');
  check(!dialog().open && S.project === other.id && S.dest === 'workbench', 'Selección real por Intro');
  open();
  key(document.activeElement, 'ArrowDown');
  const row = document.querySelector('.pj-row.on');
  check(row && row.dataset.ppId !== S.project, 'Flechas recorren las filas');
  check(document.querySelector('.pv-path').textContent === PROJECTS.find(p => p.id === row.dataset.ppId).path, 'Vista previa del candidato');
  key(document.activeElement, 'Escape');
  check(!dialog().open && document.activeElement.dataset.act === 'projmenu', 'Escape restaura foco');
  open();
  document.querySelector('.pj-home').focus();
  key(document.activeElement, 'Tab');
  check(document.activeElement.matches('.pj-close'), 'Tab al final vuelve al principio');
  key(document.activeElement, 'Tab', { shiftKey: true });
  check(document.activeElement.matches('.pj-home'), 'Mayús+Tab al principio vuelve al final');
  const sessions = Object.keys(S.sessions).length;
  key(document.activeElement, 'n', { ctrlKey: true });
  key(document.activeElement, 'k', { ctrlKey: true });
  check(Object.keys(S.sessions).length === sessions && !S.palette, 'Atajos globales aislados');
  search('asserta');
  check(document.querySelectorAll('.pj-row').length === PROJECTS.filter(p => p.group === 'asserta').length, 'Búsqueda por grupo');
  document.querySelector('[data-pp-action=groups]').click();
  check(S.sheet?.title === 'Organizar grupos' && document.querySelectorAll('[data-project-group]').length === PROJECTS.length, 'Organizador real');
  window.closeSheet();
  let openedFolder = false;
  const originalFolder = ACT.openfolder;
  try {
    ACT.openfolder = () => { openedFolder = true; };
    open(); document.querySelector('[data-pp-action=folder]').click();
    check(openedFolder && !dialog().open, 'Abrir carpeta delega en la acción existente');
  } finally { ACT.openfolder = originalFolder; }
  open();
  const targetRow = document.querySelector('.pj-row');
  const targetId = targetRow.dataset.ppId;
  targetRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  check(!dialog().open && S.menu.items.filter(i => i.l).length === 5, 'Cinco acciones contextuales reales');
  const activity = S.menu.items.find(i => i.l === 'Ver actividad');
  window.closeLayers(false); activity.fn();
  check(S.dest === 'actividad' && S.project === targetId, 'Actividad del proyecto señalado');
  S.dest = 'brain'; render(); open();
  q = search(other.name); key(q, 'Enter');
  check(S.dest === 'brain', 'Seleccionar desde Brain conserva el destino');
  open();
  document.querySelector('[data-pp-action=home]').click();
  check(S.dest === 'inicio' && !dialog().open, 'Inicio real');
  window.openProject(initial);
  return { ok: true, checks, project: initial };
})()
