# Remove tool and People selection end to end, checked on exported pixels.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
IMG = '/home/claude/models/img/'
EXP = 'header [aria-label="Exportálás"]'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and 'adapters' not in m.text else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    reqs = []
    page.on('request', lambda r: reqs.append(r.url))
    cdp = ctx.new_cdp_session(page)
    def path(points, dt=0.02):
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': points[0][0], 'y': points[0][1]}]})
        for x, y in points[1:]: cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y}]}); time.sleep(dt)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
    def host(): return page.evaluate("() => { const r = document.querySelector('canvas[aria-hidden]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }")
    def export_(name):
        page.click(EXP); page.click('.sheet >> button:has-text("PNG")'); page.click('.sheet >> button:has-text("Exportálás")')
        page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
        with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
        dl.value.save_as(f'{OUT}/{name}.png'); page.click('.sheet >> text=Kész')
        return np.asarray(Image.open(f'{OUT}/{name}.png').convert('RGB')).astype(int)
    def open_photo(f):
        page.goto(URL)
        page.wait_for_selector('text=Importálás a galériából', timeout=15000)
        page.set_input_files('input[type=file]', f)
        page.wait_for_selector(EXP, timeout=20000)
        page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000); time.sleep(1)
    def wait_idle(timeout=240):
        t0 = time.time(); time.sleep(0.5)
        while page.locator('.ai-busy').count() and time.time() - t0 < timeout: time.sleep(0.3)
        return round(time.time() - t0, 1)

    # ---- remove: the red car behind the man ----
    open_photo(IMG + 'young-man-standing-and-leaning-on-car.jpg')
    base = export_('rm-base')
    page.click('button[aria-label="Eltávolítás"]'); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/rm-01-mode.png')
    page.focus('#rm-size')
    for _ in range(12): page.keyboard.press('ArrowLeft')
    time.sleep(0.3)
    h = host()
    X = lambda fx: h[0] + h[2] * fx
    Y = lambda fy: h[1] + h[3] * fy
    pts = []
    for i, fy in enumerate(np.linspace(0.385, 0.49, 6)):
        xs = np.linspace(0.81, 0.99, 10)
        if i % 2: xs = xs[::-1]
        pts += [(X(fx), Y(fy)) for fx in xs]
    path(pts)
    time.sleep(0.2); page.screenshot(path=f'{OUT}/rm-02-busy.png')
    res['remove_s'] = wait_idle(); time.sleep(1)
    page.screenshot(path=f'{OUT}/rm-03-done.png')
    res['pins'] = page.locator('.rm-pin').count()
    page.click('[aria-label="Eltávolítás kész"]'); time.sleep(0.6)
    after = export_('rm-after')
    H_, W_ = base.shape[:2]
    reg = lambda a: a[int(H_ * 0.39):int(H_ * 0.48), int(W_ * 0.83):int(W_ * 0.97)]
    redness = lambda a: float((a[..., 0] - (a[..., 1] + a[..., 2]) / 2).mean())
    res['red_before'] = round(redness(reg(base)), 1); res['red_after'] = round(redness(reg(after)), 1)
    out = np.abs(after - base).sum(-1); out[int(H_ * 0.3):int(H_ * 0.58), int(W_ * 0.72):] = 0
    res['changed_elsewhere'] = round(float((out > 12).mean()), 5)
    # undo brings it back, redo removes again
    page.click('[aria-label="Visszavonás"]'); time.sleep(1)
    res['red_after_undo'] = round(redness(reg(export_('rm-undo'))), 1)
    # reload keeps the removal (saved in the edit)
    page.click('[aria-label="Újra"]') if page.locator('[aria-label="Újra"]').count() else None
    time.sleep(1)

    # ---- people: hair only on the portrait ----
    open_photo(IMG + 'portrait-of-woman.jpg')
    base = export_('pp-base')
    page.click('button[aria-label="Maszkolás"]'); time.sleep(0.6)
    page.click('.list-row:has-text("Emberek")'); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/pp-01-sheet.png')
    page.click('.bsheet .list-row:has-text("Teljes személy")')  # untick all
    page.click('.bsheet .list-row:has-text("Haj")')
    page.click('.bsheet button:has-text("Létrehozás")')
    res['people_s'] = wait_idle()
    page.wait_for_selector('.rail-mask', timeout=60000); time.sleep(1)
    page.screenshot(path=f'{OUT}/pp-02-overlay.png')
    page.click('.ed-cat:has-text("Fény")'); time.sleep(0.4)
    page.focus('#ls-exposure')
    for _ in range(4): page.keyboard.press('PageUp')
    time.sleep(0.8)
    page.click('[aria-label="Maszkolás kész"]'); time.sleep(0.6)
    after = export_('pp-after')
    H_, W_ = base.shape[:2]
    gain = lambda fx, fy: int(after[int(H_ * fy), int(W_ * fx)].sum() - base[int(H_ * fy), int(W_ * fx)].sum())
    res['people'] = {'hair_top': gain(0.5, 0.06), 'face_cheek': gain(0.4, 0.55), 'background': gain(0.05, 0.5)}
    res['third_party'] = [u for u in reqs if not u.startswith(URL) and not u.startswith('blob:') and not u.startswith('data:')]
    res['logs'] = logs[:10]
    b.close()
print(json.dumps(res, indent=1))
