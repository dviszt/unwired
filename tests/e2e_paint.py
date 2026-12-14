# Paint workspace end to end: new canvas, pen pressure strokes, layers + blend, selection fill, background removal
# to a transparent PNG, PSD export, undo by two-finger tap.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and 'adapters' not in m.text else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    cdp = ctx.new_cdp_session(page)
    def pen(points, pressure, tilt=0, button=0):
        # synthetic S-Pen pointer events (pointerType "pen", with pressure)
        page.evaluate("""([pts, pr, tilt, btn]) => {
          const el = document.querySelector('.pt-canvas'); const r = el.getBoundingClientRect();
          const ev = (type, x, y, p) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', isPrimary: true, bubbles: true, clientX: r.left + x, clientY: r.top + y, pressure: p, tiltX: tilt, buttons: type === 'pointerup' ? 0 : 1 | btn, button: 0 }));
          ev('pointerdown', pts[0][0], pts[0][1], pr);
          for (const [x, y] of pts.slice(1)) ev('pointermove', x, y, pr);
          ev('pointerup', pts[pts.length - 1][0], pts[pts.length - 1][1], 0);
        }""", [points, pressure, tilt, button])
        time.sleep(0.4)
    def doc_to_screen(x, y):
        return page.evaluate("""([x, y]) => { const el = document.querySelector('.pt-canvas canvas'); const r = el.getBoundingClientRect(); return [x, y]; }""", [x, y])
    def export(label, name):
        page.click('button[aria-label="Műveletek"]'); time.sleep(0.3)
        with page.expect_download(timeout=60000) as dl: page.click(f'.pt-actions .list-row:has-text("{label}")')
        dl.value.save_as(f'{OUT}/{name}'); time.sleep(0.3)
        if page.locator('.pt-actions').count(): page.click('.pt-actions .pt-close')
        return f'{OUT}/{name}'
    def tap2():
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': 150, 'y': 450, 'id': 1}, {'x': 250, 'y': 450, 'id': 2}]}); time.sleep(0.05)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); time.sleep(0.4)

    page.goto(URL)
    page.wait_for_selector('text=Kép szerkesztése', timeout=15000)
    page.click('text=Kép szerkesztése'); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/pt-00-new.png')
    page.click('.list-row:has-text("Négyzet")')
    page.wait_for_selector('.pt-top', timeout=20000); time.sleep(1.2)
    page.screenshot(path=f'{OUT}/pt-01-empty.png')
    box = page.locator('.pt-canvas').bounding_box()
    # the doc (2048²) is fitted: work out where it is on screen from the view
    W = box['width']; H = box['height']
    s = min((W - 24) / 2048, (H - 24) / 2048); ox = (W - 2048 * s) / 2; oy = (H - 2048 * s) / 2
    D = lambda x, y: [ox + x * s, oy + y * s]
    # two strokes: light and firm pressure
    pen([D(300 + i * 30, 600) for i in range(50)], 0.15)
    pen([D(300 + i * 30, 1200) for i in range(50)], 1.0)
    page.screenshot(path=f'{OUT}/pt-02-strokes.png')
    png = export('PNG (átlátszó', 'pt-strokes.png')
    a = np.asarray(Image.open(png).convert('RGBA')).astype(int)
    def thick(y0):
        col = a[y0 - 60:y0 + 60, 1000, :3].mean(-1)
        return int((col < 128).sum())
    res['canvas'] = list(a.shape)
    res['light_px'] = thick(600); res['firm_px'] = thick(1200)
    # two-finger tap = undo (removes the firm stroke)
    tap2()
    png = export('PNG (átlátszó', 'pt-undo.png'); a = np.asarray(Image.open(png).convert('RGBA')).astype(int)
    res['after_undo_firm_px'] = thick(1200)
    # new layer, red rectangle selection fill, multiply blend
    page.click('button[aria-label="Rétegek"]'); time.sleep(0.3)
    page.click('.pt-layers button[aria-label="Új réteg"]'); time.sleep(0.3)
    res['layers'] = page.locator('.pt-layer:not(.bg)').count()
    page.click('.pt-layers .pt-close'); time.sleep(0.2)
    page.click('button[aria-label="Kijelölés"]'); time.sleep(0.3)
    page.click('.pt-seltool:has-text("Téglalap")')
    pen([D(200, 200), D(600, 500), D(900, 800)], 0.5)
    res['has_selection'] = page.locator('.pt-seltool:has-text("Fordított"):not([disabled])').count()
    page.click('.pt-swatch'); time.sleep(0.3)
    page.fill('.pt-color .pt-name', '#ff0000'); time.sleep(0.2)
    page.click('.pt-color .pt-close')
    page.click('.pt-seltool:has-text("Kitöltés")'); time.sleep(0.4)
    page.click('.pt-seltool:has-text("Kijelölés megszüntetése")'); time.sleep(0.3)
    page.screenshot(path=f'{OUT}/pt-03-fill.png')
    png = export('PNG (átlátszó', 'pt-fill.png'); a = np.asarray(Image.open(png).convert('RGBA')).astype(int)
    res['fill_inside'] = a[500, 500].tolist(); res['fill_outside'] = a[1500, 1500].tolist()
    # PSD
    psd = export('PSD', 'pt.psd')
    res['psd_header'] = open(psd, 'rb').read(4).decode('latin1'); res['psd_size'] = len(open(psd, 'rb').read())
    # gallery and back: saved
    page.click('button[aria-label="Galéria"]'); page.wait_for_selector('text=Kép szerkesztése', timeout=20000); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/pt-04-library.png')
    res['library_items'] = page.locator('img').count()
    page.locator('img').first.click(); page.wait_for_selector('.pt-top', timeout=20000); time.sleep(1.5)
    png = export('PNG (átlátszó', 'pt-reopen.png'); a = np.asarray(Image.open(png).convert('RGBA')).astype(int)
    res['reopen_fill'] = a[500, 500].tolist(); res['reopen_light_px'] = thick(600)
    # remove background of a photo: new canvas from photo, AI → layer mask → transparent PNG
    page.click('button[aria-label="Galéria"]'); page.wait_for_selector('text=Kép szerkesztése'); time.sleep(0.5)
    page.click('text=Kép szerkesztése'); time.sleep(0.4)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Fotóból")')
    fc.value.set_files('/home/claude/models/img/dog.jpg')
    page.wait_for_selector('.pt-top', timeout=30000); time.sleep(1.5)
    page.click('button[aria-label="Kijelölés"]'); time.sleep(0.3)
    page.click('.pt-seltool:has-text("Háttér eltávolítása")')
    t0 = time.time()
    while page.locator('.ai-busy').count() == 0 and time.time() - t0 < 5: time.sleep(0.1)
    while page.locator('.ai-busy').count() and time.time() - t0 < 120: time.sleep(0.3)
    res['removebg_s'] = round(time.time() - t0, 1); time.sleep(1)
    page.screenshot(path=f'{OUT}/pt-05-nobg.png')
    png = export('PNG (átlátszó', 'pt-nobg.png'); im = Image.open(png); a = np.asarray(im.convert('RGBA')).astype(int)
    H2, W2 = a.shape[:2]
    res['nobg'] = {'size': [W2, H2], 'dog_alpha': int(a[int(H2 * 0.8), int(W2 * 0.47), 3]), 'grass_alpha': int(a[int(H2 * 0.85), int(W2 * 0.1), 3]), 'top_alpha': int(a[int(H2 * 0.08), int(W2 * 0.1), 3])}
    res['logs'] = logs[:10]
    b.close()
print(json.dumps(res, indent=1))
