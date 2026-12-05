"""Consolidación de la interfaz (2026-12-05), con núcleo simulado.

Comprueba que cada panel v1.3 está donde se usa y que el estado del sistema se ve:
- el «+» del compositor solo tiene acciones de escritura;
- el menú de sesión agrupa cola, resumen, revisión cruzada y relevo;
- la barra de estado muestra el estado real de las automatizaciones y lo actualiza al pausar;
- la paleta ⌘K ofrece los paneles;
- la lente muestra todas las herramientas en una tira;
- la capa visual solo se activa con el puente (data-puente).

CONSOLIDACION_URL apunta al Vite de este worktree con ?nucleo=simulado.
"""
import os
from playwright.sync_api import sync_playwright

URL = os.environ.get('CONSOLIDACION_URL', 'http://127.0.0.1:1488/?nucleo=simulado&escenario=sesiones')

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors: list[str] = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.cargando === undefined && 'puente' in document.documentElement.dataset")
    page.evaluate("selectSession('c901')")
    page.wait_for_selector('[data-act=plusmenu]')

    # Compositor: solo escritura.
    page.click('[data-act=plusmenu]')
    menu = page.locator('.menu').last
    texto = menu.inner_text()
    for fuera in ['Cola de turnos', 'Revisión cruzada', 'Control', 'Integraciones', 'Economía']:
        assert fuera not in texto, f'«{fuera}» sigue en el menú del compositor'
    assert 'Adjuntar archivo' in texto and 'Anotar idea' in texto
    page.keyboard.press('Escape')

    # Menú de sesión: grupo de trabajo.
    page.evaluate("ACT.rowmenu(document.querySelector('[data-act=rowmenu][data-id=c901]'))")
    texto = page.locator('.menu').last.inner_text()
    for dentro in ['Resumen de turnos', 'Cola de turnos', 'Revisión cruzada', 'Contexto y relevo', 'Archivar']:
        assert dentro in texto, f'falta «{dentro}» en el menú de sesión'
    page.keyboard.press('Escape')

    # Barra de estado: estado real y actualización al pausar.
    page.wait_for_selector('#statusbar .st-auto')
    assert 'activas' in page.locator('#statusbar .st-auto').inner_text()
    page.click('#statusbar .st-auto')
    dialog = page.locator('#filigranas-v13-modal')
    dialog.wait_for(state='visible')
    assert dialog.locator('.v13-dialog').count() == 1
    dialog.locator('[data-v13-toggle-pause]').click()
    page.wait_for_function("document.querySelector('#statusbar .st-auto')?.textContent.includes('pausadas')")
    dialog.locator('[data-v13-toggle-pause]').click()
    page.wait_for_function("document.querySelector('#statusbar .st-auto')?.textContent.includes('activas')")
    dialog.locator('[data-v13-open-integraciones]').click()
    page.wait_for_function("document.querySelector('#filigranas-v13-modal h2')?.textContent === 'Integraciones'")
    dialog.get_by_role('button', name='Cerrar').click()
    dialog.wait_for(state='detached')

    # Paleta.
    page.evaluate("openPalette('todo', 'automatizaciones')")
    page.wait_for_selector('.palette')
    assert 'Control de automatizaciones' in page.locator('.palette').inner_text()
    page.keyboard.press('Escape')

    # Lente: tira de herramientas.
    page.evaluate("openTool('revision')")
    page.wait_for_selector('.tool-strip')
    n = page.locator('.tool-strip .tool-pick').count()
    assert n == page.evaluate('Object.keys(TOOLS).length'), n
    page.click('.tool-strip [data-id=entorno]')
    page.wait_for_function("S.lens.tool === 'entorno'")
    assert page.locator('.tool-strip [data-id=entorno]').get_attribute('aria-pressed') == 'true'

    # Vocabulario.
    assert page.locator('[data-rail=workbench]').get_attribute('aria-label') == 'Workspace'

    assert not errors, errors
    print('consolidación: compositor, menú de sesión, barra de estado, paleta, lente y vocabulario OK')
    browser.close()
