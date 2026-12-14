# White balance picker and presets, colour grading views, and folding the tool panel away.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
EXP = 'header [aria-label="Exportálás"]'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and 'adapters' not in m.text else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    cdp = ctx.new_cdp_session(page)
    def drag(x0, y0, x1, y1, n=10):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
        for k in range(1, n + 1): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * k / n, 'y': y0 + (y1 - y0) * k / n}]}); time.sleep(0.02)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    val = lambda id: page.get_attribute(f'#{id}', 'aria-valuenow')
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', f'{OUT}/wb.jpg')
    page.wait_for_selector(EXP, timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000); time.sleep(1)
    page.click('.ed-cat:has-text("Szín")'); time.sleep(0.4)
    res['wb_label_start'] = page.inner_text('.wb-select')
    page.screenshot(path=f'{OUT}/w-01-color.png')
    # picker starts at the centre = the grey card
    page.click('[aria-label="Fehéregyensúly-pipetta"]'); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/w-02-picker.png')
    res['picked'] = [val('s-temperature') if page.locator('#s-temperature').count() else None]
    host = page.evaluate("(() => { const r = document.querySelector('canvas[aria-hidden]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")
    # drag the loupe onto the white patch: warning
    cx, cy = host[0] + host[2] / 2, host[1] + host[3] / 2
    drag(cx, cy, host[0] + host[2] * 0.107, host[1] + host[3] * 0.16); time.sleep(0.6)
    res['clip_warning'] = page.locator('text=Egy vagy több csatorna túl világos').count()
    page.screenshot(path=f'{OUT}/w-03-clipped.png')
    drag(host[0] + host[2] * 0.107, host[1] + host[3] * 0.16, cx, cy); time.sleep(0.6)
    page.click('[aria-label="Fehéregyensúly elfogadása"] >> nth=0'); time.sleep(0.8)
    res['after_pick'] = {'temp': val('s-temperature'), 'tint': val('s-tint'), 'label': page.inner_text('.wb-select')}
    page.screenshot(path=f'{OUT}/w-04-picked.png')
    page.click(EXP); page.click('.sheet >> button:has-text("PNG")'); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
    with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
    dl.value.save_as(f'{OUT}/w-export.png'); page.click('.sheet >> text=Kész')
    res['card_after_export'] = Image.open(f'{OUT}/w-export.png').convert('RGB').getpixel((750, 500))
    # presets menu: As shot / Auto; picker cancel restores
    page.click('.wb-select'); page.click('.menu-item:has-text("Felvételkor")'); time.sleep(0.4)
    res['as_shot'] = [val('s-temperature'), val('s-tint')]
    page.click('.wb-select'); page.click('.menu-item:has-text("Automatikus")'); time.sleep(1.5)
    res['auto'] = [val('s-temperature'), val('s-tint'), page.inner_text('.wb-select')]
    page.click('[aria-label="Fehéregyensúly-pipetta"]'); time.sleep(1); page.click('[aria-label="Fehéregyensúly elvetése"]'); time.sleep(0.5)
    res['after_cancel'] = [val('s-temperature'), val('s-tint')]
    # colour grading
    page.click('.ed-tool:has-text("Színezés")'); time.sleep(0.5)
    res['threeway_wheels'] = page.locator('.ed-panel [role=slider][aria-label$="Árnyalat"]').count()
    page.screenshot(path=f'{OUT}/w-05-grading-3way.png')
    page.click('[aria-label="Globális"]'); time.sleep(0.3); page.click('[aria-label="Árnyalat és erősség csúszkák"]'); time.sleep(0.3)
    page.focus('#s-gradeGlobalSat'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); page.focus('#s-gradeBlending'); page.keyboard.press('PageDown'); time.sleep(0.6)
    res['global'] = [val('s-gradeGlobalSat'), val('s-gradeBlending')]
    page.screenshot(path=f'{OUT}/w-06-grading-global.png')
    page.click('.ed-done'); time.sleep(0.4)
    # fold the panel away by tapping the open tool again, and back
    ph0 = page.evaluate("document.querySelector('canvas[aria-hidden]').getBoundingClientRect().height")
    page.click('button[aria-label="Szerkesztés"]'); time.sleep(0.8)
    res['collapsed'] = {'panel_hidden': page.get_attribute('.ed-panel', 'aria-hidden'), 'labels': page.locator('.ed-modes.labelled').count(),
                        'photo_h': [round(ph0), round(page.evaluate("document.querySelector('canvas[aria-hidden]').getBoundingClientRect().height"))]}
    page.screenshot(path=f'{OUT}/w-07-collapsed.png')
    page.click('button[aria-label="Szerkesztés"]'); time.sleep(0.8)
    res['expanded_again'] = page.get_attribute('.ed-panel', 'aria-hidden')
    page.click('button[aria-label="Szerkesztés"]'); time.sleep(0.5); page.click('[aria-label="Presetek"]'); time.sleep(0.8)
    res['other_tool_opens'] = page.get_attribute('.ed-panel', 'aria-hidden')
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
