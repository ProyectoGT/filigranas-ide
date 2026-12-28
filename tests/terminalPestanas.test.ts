import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

test('El parche permite abrir, dividir y cerrar pestañas y las conserva por proyecto',
  { skip: !hasChromium(), timeout: 60_000 }, async () => {
    const result = await runBrainMountHarness({
      title: 'Pestañas del terminal',
      rootHtml: '<div class="sheet-slot"><section class="sheet-terminal"><header class="sheet-head"></header><div class="sheet-body"></div></section></div>',
      entrySource: `
        import { createSignal } from 'solid-js';
        import { runPatches } from '/src/next3/patches/patches.ts';

        const [projectId, setProjectId] = createSignal('/alpha');
        const retained = new Map();
        window.__filTerm = {
          cwd: project => project,
          host: () => document.createElement('div'),
          retain: (project, _session, ids) => { retained.set(project, ids); },
        };
        const dispose = runPatches({ projectId });
        const root = document.querySelector('.sheet-terminal');
        function expectCount(selector, expected) {
          const actual = root.querySelectorAll(selector).length;
          if (actual !== expected) throw new Error(selector + ': ' + actual + ' en lugar de ' + expected);
        }
        function click(selector) {
          const button = root.querySelector(selector);
          if (!button) throw new Error('No se encontró ' + selector);
          button.click();
        }
        async function changeProject(project) {
          setProjectId(project);
          await new Promise(resolve => queueMicrotask(resolve));
          expectCount('.tt-cwd[title="' + project + '"]', 1);
        }

        try {
          await new Promise(resolve => queueMicrotask(resolve));
          expectCount('.tt-tab', 1);
          expectCount('.tt-pane.real', 1);
          click('[data-a="new"]');
          expectCount('.tt-tab', 2);
          expectCount('[data-tab="1"][aria-selected="true"]', 1);
          click('[data-a="split"]');
          expectCount('.tt-pane.real', 2);
          if (retained.get('/alpha')?.length !== 3) throw new Error('Se esperaban tres paneles retenidos');
          click('[data-tab="0"]');
          expectCount('[data-tab="0"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 1);
          click('[data-tab="1"]');
          expectCount('[data-tab="1"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 2);

          await changeProject('/beta');
          expectCount('.tt-tab', 1);
          expectCount('[data-tab="0"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 1);
          if (retained.get('/beta')?.length !== 1) throw new Error('Beta debe retener su propio panel');
          await changeProject('/alpha');
          expectCount('.tt-tab', 2);
          expectCount('[data-tab="1"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 2);

          click('[data-pclose="1"]');
          expectCount('.tt-pane.real', 1);
          if (retained.get('/alpha')?.length !== 2) throw new Error('El panel cerrado sigue retenido');
          click('[data-close="1"]');
          expectCount('.tt-tab', 1);
          expectCount('[data-tab="0"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 1);
          if (retained.get('/alpha')?.length !== 1) throw new Error('La pestaña cerrada sigue retenida');
          await window.__brainReport('PASS');
        } finally {
          dispose();
        }
      `,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
