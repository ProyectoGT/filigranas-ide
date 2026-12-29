"""Verificación en navegador de sincronización de cuotas (núcleo simulado).

Uso: iniciar vite (`node node_modules/vite/bin/vite.js --port 1438 --strictPort`)
y ejecutar `python tests/quota_sync_browser.py [url] [carpeta-capturas]`.
"""
import json
import os
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:1438/?nucleo=simulado'
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else Path.home() / 'capturas-validacion' / 'sincronizacion-cuotas'
OUT.mkdir(parents=True, exist_ok=True)


def shot(page, name: str):
    page.screenshot(animations='disabled', path=str(OUT / name))


with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
    ctx.add_init_script("localStorage.removeItem('filigranas.claude-quota');")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function("typeof S !== 'undefined' && document.documentElement.dataset.cargando === undefined", timeout=20000)
    page.wait_for_timeout(400)

    # 1. Estado inicial: Claude y Antigravity sin datos NO son 0 %; Codex muestra 47 % real.
    bar_init = page.evaluate("""() => [...document.querySelectorAll('#statusbar .st-q')].map(b => ({
      p: b.dataset.p, cls: b.className, aria: b.getAttribute('aria-label'), text: b.textContent.trim()
    }))""")
    claude_btn = page.locator('#statusbar .st-q[data-p="claude"]')
    codex_btn = page.locator('#statusbar .st-q[data-p="codex"]')
    agy_btn = page.locator('#statusbar .st-q[data-p="antigravity"]')
    expect(claude_btn).to_contain_text('Sin datos')
    expect(claude_btn).not_to_contain_text('0 %')
    expect(codex_btn).to_contain_text('47 %')
    expect(agy_btn).to_contain_text('Sin datos')
    expect(agy_btn).not_to_contain_text('0 %')

    bar_box = page.locator('#statusbar').bounding_box()
    page.screenshot(
        animations='disabled',
        path=str(OUT / 'despues-barra-inicial-recorte.png'),
        clip={'x': max(0, bar_box['x']), 'y': max(0, bar_box['y'] - 8), 'width': bar_box['width'], 'height': bar_box['height'] + 8},
    )

    # Popover Antigravity: explicación real, sin hora ficticia 20:50.
    agy_btn.click()
    pop = page.locator('#pop')
    expect(pop).to_be_visible()
    expect(pop).to_contain_text('Antigravity no expone la cuota de cuenta mediante ACP')
    assert '20:50' not in pop.inner_text()
    shot(page, 'despues-popover-antigravity.png')

    # Popover Codex: muestra ventana 5h + semanal + botón Actualizar, sin hora ficticia 21:18.
    codex_btn.click()
    expect(pop).to_contain_text('Ventana de 5 h')
    expect(pop).to_contain_text('22 % usado')
    expect(pop).to_contain_text('78 % libre')
    expect(pop).to_contain_text('Semana')
    expect(pop).to_contain_text('47 % usado')
    expect(pop).to_contain_text('53 % libre')
    assert '21:18' not in pop.inner_text()
    shot(page, 'despues-popover-codex.png')

    # 2. Evento Claude con 5h, semanal y ventana específica de Opus (no se atribuye globalmente).
    now = time.time()
    page.evaluate(f"""async () => {{
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {{
        event: 'session',
        payload: {{
          id: 900,
          msg: {{
            type: 'rate_limit_event',
            rate_limit_info: {{
              status: 'allowed',
              unifiedWindows: {{
                five_hour: {{ utilization: 0.87, resetsAt: {now + 7200} }},
                seven_day: {{ utilization: 0.42, resetsAt: {now + 172800} }},
                seven_day_opus: {{ utilization: 0.94, resetsAt: {now + 172800} }}
              }}
            }}
          }}
        }}
      }});
    }}""")
    page.wait_for_timeout(200)
    expect(claude_btn).to_contain_text('87 %')
    claude_btn.click()
    expect(pop).to_contain_text('87 % usado')
    expect(pop).to_contain_text('13 % libre')
    expect(pop).to_contain_text('Opus · semanal')
    expect(pop).to_contain_text('94 % usado')
    shot(page, 'despues-popover-claude.png')

    # Barra completa con Claude 87 %, Codex 47 %, Antigravity Sin datos.
    page.keyboard.press('Escape')
    page.wait_for_timeout(150)
    shot(page, 'despues-inicio-barra.png')
    page.screenshot(
        animations='disabled',
        path=str(OUT / 'despues-barra-recorte.png'),
        clip={'x': max(0, bar_box['x']), 'y': max(0, bar_box['y'] - 8), 'width': bar_box['width'], 'height': bar_box['height'] + 8},
    )

    # 3. Modo oscuro y Settings -> Proveedores.
    page.evaluate("S.set.cat = 'proveedores'; go('ajustes');")
    page.wait_for_timeout(200)
    shot(page, 'despues-ajustes-proveedores.png')

    page.evaluate("setThemePref('oscuro');")
    page.wait_for_timeout(200)
    bar_box = page.locator('#statusbar').bounding_box()
    page.screenshot(
        animations='disabled',
        path=str(OUT / 'despues-barra-oscuro.png'),
        clip={'x': max(0, bar_box['x']), 'y': max(0, bar_box['y'] - 8), 'width': bar_box['width'], 'height': bar_box['height'] + 8},
    )

    # 4. Ventana vencida de Codex -> vuelve a desconocido, nunca 0 %.
    page.evaluate(f"""async () => {{
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {{
        event: 'coordinator',
        payload: {{
          method: 'account/rateLimits/updated',
          params: {{ rateLimits: {{ primary: {{ usedPercent: 100, windowDurationMins: 300, resetsAt: {now - 10} }}, secondary: null, rateLimitReachedType: null }} }}
        }}
      }});
    }}""")
    page.wait_for_timeout(200)
    expect(codex_btn).to_contain_text('Sin datos')
    expect(codex_btn).not_to_contain_text('0 %')

    # 5. Desconexión de Antigravity -> muestra No conectado.
    page.evaluate(f"""async () => {{
      await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {{
        event: 'provider-health',
        payload: {{ id: 'agy', connected: false, observedAt: {int(now)}, message: 'Inicia sesión con agy acp --login', config: null, capabilities: null, quotaModel: null, quotaObservedAt: null }}
      }});
    }}""")
    page.wait_for_timeout(200)
    expect(agy_btn).to_contain_text('No conectado')

    # 6. Ancho reducido (960x720) sin desbordamiento de la barra.
    page.set_viewport_size({'width': 960, 'height': 720})
    page.wait_for_timeout(200)
    overflow = page.evaluate("() => { const f = document.getElementById('statusbar'); return f.scrollWidth > f.clientWidth + 1; }")
    assert not overflow, 'La barra de estado desborda a 960 px'

    bar_after = page.evaluate("""() => [...document.querySelectorAll('#statusbar .st-q')].map(b => ({
      p: b.dataset.p, cls: b.className, aria: b.getAttribute('aria-label'), text: b.textContent.trim()
    }))""")
    (OUT / 'despues-evidencia.json').write_text(
        json.dumps({'bar_init': bar_init, 'bar_after_events': bar_after, 'errors': errors}, ensure_ascii=False, indent=2),
        encoding='utf-8',
    )
    assert not errors, errors
    browser.close()
    print('Verificación navegador sincronización de cuotas: OK')
