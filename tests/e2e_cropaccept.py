# Crop ✓ / ✕: ✕ restores the geometry from when crop mode was opened, ✓ keeps it; both return to Adjust.
import time, json
from playwright.sync_api import sync_playwright
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU')
    page = ctx.new_page(); errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto('http://localhost:4173/')
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', '/home/claude/e2e/tilt.jpg')
    page.wait_for_selector('header [aria-label="Exportálás"]', timeout=20000); time.sleep(1.5)
    aspect = lambda: page.evaluate("(() => { const r = document.querySelector('canvas[aria-hidden]').getBoundingClientRect(); return Math.round(r.width / r.height * 100) / 100; })()")
    page.click('[aria-label="Vágás és forgatás"]'); page.click('.chip-btn:has-text("1:1")'); time.sleep(0.5)
    page.screenshot(path='/home/claude/e2e/ca-01.png')
    page.click('[aria-label="Vágás elvetése"]'); time.sleep(0.8)
    res['after_cancel'] = [aspect(), page.locator('.ed-cat').count() > 0]
    page.click('[aria-label="Vágás és forgatás"]'); page.click('.chip-btn:has-text("1:1")'); time.sleep(0.3)
    page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.8)
    res['after_accept'] = [aspect(), page.locator('.ed-cat').count() > 0]
    page.click('[aria-label="Vágás és forgatás"]'); page.click('[aria-label="Forgatás 90°-kal"]'); page.click('[aria-label="Vágás elvetése"]'); time.sleep(0.8)
    res['cancel_keeps_previous_accept'] = aspect()
    res['errors'] = errs; b.close()
print(json.dumps(res))
