import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMountDiagnostics, hasChromium, runBrainMountHarness } from './brainUiMontaje.harness.ts';

test('El parche de terminal permite abrir, dividir y cerrar pestañas',
  { skip: !hasChromium(), timeout: 60_000 }, async () => {
    const result = await runBrainMountHarness({
      title: 'Pestañas del terminal',
      rootHtml: '<div class="sheet-slot"><section class="sheet-terminal"><header class="sheet-head"></header><div class="sheet-body"></div></section></div>',
      entrySource: `
        import { runPatches } from '/src/next3/patches/patches.ts';

        let retained = [];
        window.__filTerm = {
          cwd: () => '/repo',
          host: () => document.createElement('div'),
          retain: (_project, _session, ids) => { retained = ids; },
        };
        const dispose = runPatches();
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

        try {
          await new Promise(resolve => queueMicrotask(resolve));
          expectCount('.tt-tab', 1);
          expectCount('.tt-pane.real', 1);
          click('[data-a="new"]');
          expectCount('.tt-tab', 2);
          expectCount('[data-tab="1"][aria-selected="true"]', 1);
          click('[data-a="split"]');
          expectCount('.tt-pane.real', 2);
          if (retained.length !== 3) throw new Error('Se esperaban tres paneles retenidos');
          click('[data-pclose="1"]');
          expectCount('.tt-pane.real', 1);
          if (retained.length !== 2) throw new Error('El panel cerrado sigue retenido');
          click('[data-close="1"]');
          expectCount('.tt-tab', 1);
          expectCount('[data-tab="0"][aria-selected="true"]', 1);
          expectCount('.tt-pane.real', 1);
          if (retained.length !== 1) throw new Error('La pestaña cerrada sigue retenida');
          await window.__brainReport('PASS');
        } finally {
          dispose();
        }
      `,
    });
    assert.equal(result.outcome, 'PASS', formatMountDiagnostics(result));
  });
