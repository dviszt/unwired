# Masks end to end on a flat grey photo, checked on exported pixels: linear, radial, brush, overlay, invert, undo, delete.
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
    def drag(x0, y0, x1, y1, n=14):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
        for k in range(1, n + 1): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + (x1 - x0) * k / n, 'y': y0 + (y1 - y0) * k / n}]}); time.sleep(0.03)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    def export(name):
        page.click(EXP); page.click('.sheet >> button:has-text("PNG")'); page.click('.sheet >> button:has-text("Exportálás")')
        page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
        with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
        dl.value.save_as(f'{OUT}/{name}.png'); page.click('.sheet >> text=Kész')
        return Image.open(f'{OUT}/{name}.png').convert('L')
    def host(): return page.evaluate("(() => { const r = document.querySelector('canvas[aria-hidden]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', f'{OUT}/flat.png')
    page.wait_for_selector(EXP, timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000); time.sleep(1)
    page.click('button[aria-label="Maszkolás"]'); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/k-01-picker.png')
    res['picker_tiles'] = page.locator('.mask-tile').count()
    # 1. linear: full effect at 20 % height, none from 55 %
    page.click('.mask-tile:has-text("Lineáris")'); time.sleep(0.6)
    page.focus('#ls-exposure'); page.keyboard.press('PageUp'); time.sleep(0.8)
    res['linear_exposure'] = page.get_attribute('#ls-exposure', 'aria-valuenow')
    page.screenshot(path=f'{OUT}/k-02-linear.png')
    im = export('k-linear'); res['linear_px'] = [im.getpixel((600, 60)), im.getpixel((600, 300)), im.getpixel((600, 700))]
    # 2. radial, darker
    page.click('.chip-btn[aria-label="Új maszk"]'); page.click('.mask-tile:has-text("Sugaras")'); time.sleep(0.6)
    page.focus('#ls-exposure'); page.keyboard.press('PageDown'); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/k-03-radial.png')
    im = export('k-radial'); res['radial_px'] = {'centre': im.getpixel((600, 400)), 'right_edge': im.getpixel((1180, 400)), 'top': im.getpixel((600, 60))}
    # 3. brush: paint a horizontal stroke at 75 % height, brighten
    page.click('.chip-btn[aria-label="Új maszk"]'); page.click('.mask-tile:has-text("Ecset")'); time.sleep(0.6)
    h = host(); y = h[1] + h[3] * 0.75
    drag(h[0] + h[2] * 0.15, y, h[0] + h[2] * 0.85, y); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/k-04-brush.png')
    page.click('.tab-line:has-text("Fény")'); page.focus('#ls-exposure'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); time.sleep(0.8)
    im = export('k-brush'); res['brush_px'] = {'on_stroke': im.getpixel((600, 600)), 'below': im.getpixel((600, 790)), 'left_of_stroke': im.getpixel((60, 600))}
    page.screenshot(path=f'{OUT}/k-05-brush-overlay-off.png')
    # undo the exposure and the stroke → brush mask has no effect
    page.click('[aria-label="Visszavonás"]'); page.click('[aria-label="Visszavonás"]'); page.click('[aria-label="Visszavonás"]'); time.sleep(0.8)
    im = export('k-brush-undo'); res['brush_after_undo'] = im.getpixel((600, 600))
    # 4. invert the radial mask: now corners darker, centre unchanged
    page.click('.mask-chip >> nth=1'); time.sleep(0.3)
    page.click('[aria-label="Maszk műveletek"]'); page.click('.menu-item:has-text("Megfordítás")'); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/k-06-inverted.png')
    im = export('k-inverted'); res['inverted_px'] = {'centre': im.getpixel((600, 400)), 'right_edge': im.getpixel((1180, 400))}
    # 5. delete the inverted radial
    page.click('[aria-label="Maszk műveletek"]'); page.click('.menu-item:has-text("Maszk törlése")'); time.sleep(0.6)
    res['masks_after_delete'] = page.locator('.mask-chip').count()
    # 6. fold away
    page.click('button[aria-label="Maszkolás"]'); time.sleep(0.6)
    res['folded'] = page.get_attribute('.ed-panel', 'aria-hidden')
    page.screenshot(path=f'{OUT}/k-07-folded.png')
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
