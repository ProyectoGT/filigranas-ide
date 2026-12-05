"""Browser E2E check for E2/E3/E4 UI panels: Cross-Review (OR-02), Context Economy & Handoff (TK-01/AU-02), Remote/Dokploy/Cloudflare (RM-02/DP-01/CF-01).
V13_UI_URL points to this worktree's Vite with ?nucleo=simulado.
"""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get('V13_UI_URL', 'http://127.0.0.1:1473/?nucleo=simulado')

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page()
    errors: list[str] = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    page.goto(URL)
    page.wait_for_function("!document.documentElement.dataset.cargando && typeof ACT.abrirRevisionCruzada === 'function' && typeof ACT.abrirEconomiaContexto === 'function' && typeof ACT.abrirPanelIntegraciones === 'function'")

    # 1. Cross-Review modal (OR-02 / GH-01): create on fixed SHA, then invalidate as stale.
    page.evaluate("ACT.abrirRevisionCruzada()")
    dialog = page.locator('#filigranas-v13-modal')
    dialog.wait_for(state='visible')
    dialog.locator('input[name="headSha"]').fill('abc123456789')
    dialog.locator('input[name="summary"]').fill('Revisado diff de writer_lease')
    dialog.get_by_role('button', name='Registrar revisión en SHA').click()
    dialog.locator('[data-review-item]').first.wait_for(state='visible')
    assert 'open' in dialog.locator('[data-review-status]').first.inner_text()

    dialog.locator('input[name="headSha"]').fill('def987654321')
    dialog.locator('[data-v13-invalidate-head]').click()
    page.wait_for_function("document.querySelector('[data-review-status]')?.textContent?.trim() === 'stale'")
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # 2. Context Economy & Handoff modal (TK-01..02, AU-02) using real session turns.
    page.evaluate("""() => {
      const sid = S.session || Object.keys(S.sessions)[0];
      if (sid) {
        S.session = sid;
        S.threads[sid] = [
          { role: 'user', kind: 'user', text: 'Revisa los logs de compilación y conserva criterios de aceptación.' },
          { role: 'assistant', kind: 'log', text: 'LOG '.repeat(80) },
          { role: 'assistant', kind: 'assistant', text: 'Compilación verde y criterios verificados.' }
        ];
      }
      ACT.abrirEconomiaContexto();
    }""")
    dialog.wait_for(state='visible')
    dialog.locator('[data-v13-run-compact]').click()
    dialog.locator('[data-compaction-item]').first.wait_for(state='visible')
    assert '55.0%' in dialog.inner_text() or 'reducción' in dialog.inner_text()

    dialog.get_by_role('button', name='Crear transacción de relevo').click()
    page.wait_for_function("document.querySelector('[data-v13-handoff-out]')?.textContent?.includes('techo efectivo: ask')")
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # 3. External Integrations modal (RM-02, DP-01, CF-01).
    page.evaluate("ACT.abrirPanelIntegraciones()")
    dialog.wait_for(state='visible')
    dialog.locator('[data-v13-remote-invite]').click()
    page.wait_for_function("document.querySelector('[data-v13-remote-out]')?.textContent?.includes('PAIR-DEMO-1234')")

    dialog.locator('input[name="appId"]').fill('app-staging-01')
    dialog.locator('input[name="url"]').fill('https://dokploy.internal')
    dialog.get_by_role('button', name='Guardar vínculo Dokploy').click()
    page.wait_for_function("document.querySelector('[data-v13-dokploy-out]')?.textContent?.includes('app-staging-01')")

    dialog.locator('input[name="zoneId"]').fill('023e105f4ecef8ad9ca31a8372d0c353')
    dialog.locator('input[name="zoneName"]').fill('filigranas.dev')
    dialog.get_by_role('button', name='Guardar zona Cloudflare').click()
    page.wait_for_function("document.querySelector('[data-v13-cf-out]')?.textContent?.includes('TLS verificado: unknown')")
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    assert not errors, f'Unexpected page errors: {errors}'
    print('v1.3 E2/E3/E4 panels: Cross-Review (SHA+stale) + Context Economy & Handoff + Remote/Dokploy/Cloudflare OK')
    browser.close()
