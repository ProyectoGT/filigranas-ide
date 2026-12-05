"""Browser E2E check for v1.3 UI surfaces (Inbox IN-01..02, Global Control AU-01/AU-04..05, Sandboxes SB-01).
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
    page.wait_for_function("!document.documentElement.dataset.cargando && typeof ACT.abrirBandejaIdeas === 'function' && typeof ACT.abrirControlGlobal === 'function'")

    # 1. Inbox modal (IN-01..02): create idea, promote to task, mark done, persist across reopen.
    page.evaluate("ACT.abrirBandejaIdeas()")
    dialog = page.locator('#filigranas-v13-modal')
    dialog.wait_for(state='visible')
    dialog.locator('input[name="title"]').fill('Revisar política de cuotas v1.3')
    dialog.locator('select[name="kind"]').select_option('todo')
    dialog.get_by_role('button', name='Guardar en bandeja').click()

    item = dialog.locator('[data-inbox-item]').first
    item.wait_for(state='visible')
    assert 'Revisar política de cuotas v1.3' in item.inner_text()

    item.get_by_role('button', name='Promover a tarea').click()
    page.wait_for_function("document.querySelector('#filigranas-v13-modal')?.textContent?.includes('Tarea #')")
    assert 'tarea:backlog' in dialog.inner_text()

    item.get_by_role('button', name='Marcar hecha').click()
    page.wait_for_function("document.querySelector('#filigranas-v13-modal')?.textContent?.includes('todo · done')")

    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # Reopen Inbox and confirm persisted state in simulated session.
    page.evaluate("ACT.abrirBandejaIdeas()")
    dialog.wait_for(state='visible')
    assert 'Revisar política de cuotas v1.3' in dialog.inner_text()
    assert 'Tarea #' in dialog.inner_text()
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # 2. Control Global modal (AU-04..05 kill-switch, AU-01 quota policy, SB-01 sandbox diagnostics).
    page.evaluate("ACT.abrirControlGlobal()")
    dialog.wait_for(state='visible')
    assert 'no recurre a Docker Engine' in dialog.inner_text()
    assert 'SB-01' not in dialog.inner_text() and 'AU-0' not in dialog.inner_text()
    assert 'Activas' in dialog.locator('[data-v13-pause-label]').inner_text()

    dialog.locator('[data-v13-toggle-pause]').click()
    page.wait_for_function("document.querySelector('[data-v13-pause-label]')?.textContent?.includes('Pausadas')")

    sel = dialog.locator('[data-v13-quota-policy]')
    assert sel.input_value() == 'manual'
    sel.select_option('wait_resume')
    page.wait_for_timeout(150)

    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # Reopen Control Global and verify kill-switch + quota policy persisted.
    page.evaluate("ACT.abrirControlGlobal()")
    dialog.wait_for(state='visible')
    assert 'Pausadas' in dialog.locator('[data-v13-pause-label]').inner_text()
    assert dialog.locator('[data-v13-quota-policy]').input_value() == 'wait_resume'
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    assert not errors, f'Unexpected page errors: {errors}'
    print('v1.3 UI surfaces: Inbox (capture/promote/done/reopen) + Control Global (kill-switch/quota/sandbox) OK')
    browser.close()
