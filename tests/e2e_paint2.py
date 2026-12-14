# Paint: gradient tool and Liquify push, checked on exported pixels.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
import numpy as np
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page(); logs = []
    page.on('pageerror', lambda e: logs.append(str(e)))
    def pen(points, pressure=0.8):
        page.evaluate("""([pts, pr]) => { const el = document.querySelector('.pt-canvas'); const r = el.getBoundingClientRect();
          const ev = (type, x, y, p) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', isPrimary: true, bubbles: true, clientX: r.left + x, clientY: r.top + y, pressure: p, buttons: type === 'pointerup' ? 0 : 1 }));
          ev('pointerdown', pts[0][0], pts[0][1], pr); for (const [x, y] of pts.slice(1)) ev('pointermove', x, y, pr); ev('pointerup', pts[pts.length - 1][0], pts[pts.length - 1][1], 0); }""", [points, pressure]); time.sleep(0.5)
    def export(name):
        page.click('button[aria-label="Műveletek"]'); time.sleep(0.3)
        with page.expect_download() as dl: page.click('.pt-actions .list-row:has-text("PNG (átlátszó")')
        dl.value.save_as(f'{OUT}/{name}'); time.sleep(0.3)
        if page.locator('.pt-actions').count(): page.click('.pt-actions .pt-close')
        return np.asarray(Image.open(f'{OUT}/{name}').convert('RGBA')).astype(int)
    page.goto(URL); page.wait_for_selector('text=Kép szerkesztése'); page.click('text=Kép szerkesztése'); time.sleep(0.4)
    page.click('.list-row:has-text("Négyzet")'); page.wait_for_selector('.pt-top'); time.sleep(1)
    box = page.locator('.pt-canvas').bounding_box(); W, H = box['width'], box['height']
    s = min((W - 24) / 2048, (H - 24) / 2048); ox = (W - 2048 * s) / 2; oy = (H - 2048 * s) / 2
    D = lambda x, y: [ox + x * s, oy + y * s]
    # vertical line at x=1024 with the technical pen
    page.click('button[aria-label="Ecset"]'); time.sleep(0.3)
    page.click('.pt-brush:has-text("Technikai toll")'); page.click('.pt-brushes .pt-close'); time.sleep(0.2)
    pen([D(1024, 300 + i * 30) for i in range(50)], 1.0)
    a = export('l0.png'); row = a[1000, :, :3].mean(-1); res['line_x_before'] = int(np.argmin(row))
    # liquify push to the right across the middle
    page.click('button[aria-label="Műveletek"]'); time.sleep(0.3); page.click('.pt-actions .list-row:has-text("Folyósítás")'); time.sleep(0.3)
    pen([D(900 + i * 12, 1000) for i in range(30)], 1.0)
    a = export('l1.png'); row = a[1000, :, :3].mean(-1); res['line_x_after_push'] = int(np.argmin(row)); res['line_top_unchanged'] = int(np.argmin(a[400, :, :3].mean(-1)))
    page.click('.pt-bottombar .pt-chip.primary'); time.sleep(0.2)
    # gradient: new layer, red → transparent from left to right
    page.click('button[aria-label="Rétegek"]'); time.sleep(0.2); page.click('.pt-layers button[aria-label="Új réteg"]'); page.click('.pt-layers .pt-close'); time.sleep(0.2)
    page.click('.pt-swatch'); time.sleep(0.2); page.fill('.pt-color .pt-name', '#ff0000'); page.click('.pt-color .pt-close'); time.sleep(0.2)
    page.click('button[aria-label="Műveletek"]'); time.sleep(0.3); page.click('.pt-actions .list-row:has-text("Színátmenet")'); time.sleep(0.3)
    pen([D(0, 1500), D(1000, 1500), D(2047, 1500)])
    a = export('g.png'); res['grad_left'] = a[1500, 20].tolist(); res['grad_mid'] = a[1500, 1024].tolist(); res['grad_right'] = a[1500, 2030].tolist()
    page.screenshot(path=f'{OUT}/pt-06-liquify-grad.png')
    res['logs'] = logs; b.close()
print(json.dumps(res))
