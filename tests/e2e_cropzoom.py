# Crop mode zoom: two-finger pinch zooms (CDP touch events), handles keep their on-screen size, one finger still drags the frame.
import sys, time, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU')
    page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    cdp = ctx.new_cdp_session(page)
    def touch(kind, pts):
        cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', '/home/claude/e2e/tilt.jpg')
    page.wait_for_selector('header [aria-label="Exportálás"]', timeout=20000); time.sleep(2)
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(1)
    frame = lambda: page.locator('[data-crop]').first.bounding_box()  # first = crop interior
    corner = lambda: page.locator('[data-crop]').nth(1).bounding_box()
    f0 = frame(); res['handle_before'] = round(corner()['width'])
    cx, cy = f0['x'] + f0['width'] / 2, f0['y'] + f0['height'] / 2
    # pinch out: fingers start inside the frame
    touch('touchStart', [(cx - 30, cy), (cx + 30, cy)])
    for k in range(1, 5): touch('touchMove', [(cx - 30 - 4 * k, cy), (cx + 30 + 4 * k, cy)]); time.sleep(0.03)
    touch('touchEnd', []); time.sleep(0.6)
    f1 = frame()
    res['frame_width_zoom'] = [round(f0['width']), round(f1['width'])]
    res['handle_after'] = round(corner()['width'])
    res['crop_unchanged_by_pinch'] = page.evaluate("document.querySelector('[data-crop]').style.width")
    page.screenshot(path='/home/claude/e2e/cz-01-zoomed.png')
    # one finger on the top-left corner handle drags the frame while zoomed
    c = page.locator('[data-crop]').nth(5).bounding_box(); x0, y0 = c['x'] + c['width'] / 2, c['y'] + c['height'] / 2; res['edge_at'] = [round(x0), round(y0)]
    touch('touchStart', [(x0, y0)])
    for k in range(1, 9): touch('touchMove', [(x0, y0 + 5 * k)]); time.sleep(0.03)
    touch('touchEnd', []); time.sleep(0.6)
    res['crop_after_drag'] = page.evaluate("[document.querySelector('[data-crop]').style.top, document.querySelector('[data-crop]').style.height]")
    page.screenshot(path='/home/claude/e2e/cz-02-dragged.png')
    res['errors'] = errs
    b.close()
print(json.dumps(res, indent=1))
