# Heal, Clone (with a moved source) and per-person selection, end to end on exported pixels.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np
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
    def dab(fx, fy):
        h = host(); x, y = h[0] + h[2] * fx, h[1] + h[3] * fy
        path([(x - 6, y), (x + 6, y), (x, y + 4)])

    open_photo(f'{OUT}/spots.jpg')
    base = export_('hl-base')
    page.click('button[aria-label="Eltávolítás"]'); time.sleep(0.6)
    page.click('.rm-tabs button:has-text("Javítás")'); time.sleep(0.3)
    page.focus('#rm-size')
    for _ in range(4): page.keyboard.press("ArrowLeft")
    page.locator('#rm-size').blur(); time.sleep(0.3)
    dab(0.5, 0.5); res['heal_s'] = wait_idle(); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/hl-01-heal.png')
    res['source_handle'] = page.locator('.rm-src').count()
    # clone the other spot, then drag its source 120 px to the right
    page.click('.rm-tabs button:has-text("Klónozás")'); time.sleep(0.3)
    dab(0.25, 1 / 3); res['clone_s'] = wait_idle(); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/hl-02-clone.png')
    src = page.locator('.rm-src').bounding_box()
    sx, sy = src['x'] + src['width'] / 2, src['y'] + src['height'] / 2
    path([(sx + 40 * k / 10, sy) for k in range(0, 11)] if False else [(sx + d, sy + d * 0.2) for d in range(0, 61, 6)])
    res['move_s'] = wait_idle(); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/hl-03-moved.png')
    page.click('[aria-label="Eltávolítás kész"]'); time.sleep(0.6)
    after = export_('hl-after')
    def spot(a, cx, cy, r=10): return float(a[cy - r:cy + r, cx - r:cx + r].mean())
    def ring(a, cx, cy): return float(np.concatenate([a[cy - 40:cy - 30, cx - 10:cx + 10].ravel(), a[cy + 30:cy + 40, cx - 10:cx + 10].ravel()]).mean())
    res['heal'] = {'spot_before': round(spot(base, 600, 450)), 'spot_after': round(spot(after, 600, 450)), 'around': round(ring(after, 600, 450))}
    res['clone'] = {'spot_before': round(spot(base, 300, 300)), 'spot_after': round(spot(after, 300, 300)), 'around': round(ring(after, 300, 300))}
    diff = np.abs(after - base).sum(-1); diff[400:500, 520:680] = 0; diff[250:350, 220:380] = 0
    res['changed_elsewhere'] = round(float((diff > 12).mean()), 5)

    # ---- people: only the first person ----
    open_photo('/home/claude/models/img/football-match.jpg')
    base = export_('pe-base')
    page.click('button[aria-label="Maszkolás"]'); time.sleep(0.6)
    page.click('.list-row:has-text("Emberek")'); wait_idle()
    page.wait_for_selector('.bsheet[aria-label="Emberek"]', timeout=60000); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/pe-01-sheet.png')
    res['persons'] = page.locator('.person').count() - 1
    page.click('.person:has-text("1. személy")')
    page.click('.bsheet button:has-text("Létrehozás")'); wait_idle()
    page.wait_for_selector('.rail-mask', timeout=60000); time.sleep(2)
    page.screenshot(path=f'{OUT}/pe-02-overlay.png')
    page.click('.ed-cat:has-text("Fény")'); time.sleep(0.4)
    page.focus('#ls-exposure')
    for _ in range(4): page.keyboard.press('PageUp')
    time.sleep(0.8)
    page.click('[aria-label="Maszkolás kész"]'); time.sleep(0.6)
    after = export_('pe-after')
    d = (after - base).sum(-1)
    H_, W_ = d.shape
    res['people_gain_left_half'] = round(float(d[:, :W_ // 2][d[:, :W_ // 2] > 30].size / d[:, :W_ // 2].size), 4)
    res['people_gain_right_half'] = round(float(d[:, W_ // 2:][d[:, W_ // 2:] > 30].size / d[:, W_ // 2:].size), 4)
    res['logs'] = logs[:10]
    b.close()
print(json.dumps(res, indent=1))
