# Lightroom-style crop: centred frame, photo moves under it, frame glides back after a resize, pinch zoom, dial,
# aspect chips, lock, rotate/flip, ✕ / ✓, and pixel-checked exports.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
EXP = 'header [aria-label="Exportálás"]'
res = {}
def export(page, name):
    page.click(EXP); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
    with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
    path = f'{OUT}/{name}.jpg'; dl.value.save_as(path); page.click('.sheet >> text=Kész')
    return Image.open(path).convert('RGB')
def color(im, fx, fy):
    r, g, b = im.getpixel((int(im.width * fx), int(im.height * fy)))
    return 'red' if r > 150 and g < 90 and b < 90 else 'blue' if b > 150 and r < 90 else 'other'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and 'adapters' not in m.text else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    cdp = ctx.new_cdp_session(page)
    def touch(kind, pts): cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
    def drag(x0, y0, x1, y1, n=10):
        touch('touchStart', [(x0, y0)])
        for k in range(1, n + 1): touch('touchMove', [(x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n)]); time.sleep(0.02)
        touch('touchEnd', [])
    frame = lambda: page.locator('[data-crop=frame]').bounding_box()
    host = lambda: page.evaluate("(() => { const r = document.querySelector('canvas[aria-hidden]').parentElement.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })()")
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', f'{OUT}/tilt.jpg')
    page.wait_for_selector(EXP, timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000)
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/c-01-crop.png')
    f0 = frame(); res['frame_start'] = [round(f0['width']), round(f0['height'])]
    # resize from the bottom-right corner, then the frame glides back to the centre at full size
    drag(f0['x'] + f0['width'] - 3, f0['y'] + f0['height'] - 3, f0['x'] + f0['width'] - 120, f0['y'] + f0['height'] - 60)
    time.sleep(0.15); fmid = frame(); page.screenshot(path=f'{OUT}/c-02-resizing.png')
    time.sleep(0.8); f1 = frame(); page.screenshot(path=f'{OUT}/c-03-settled.png')
    res['resize'] = {'just_after': [round(fmid['width']), round(fmid['height'])], 'settled': [round(f1['width']), round(f1['height'])], 'settled_centre_x': round(f1['x'] + f1['width'] / 2)}
    # pan: one finger inside the frame moves the photo
    h0 = host(); cx, cy = f1['x'] + f1['width'] / 2, f1['y'] + f1['height'] / 2
    drag(cx, cy, cx - 50, cy - 30); time.sleep(0.5)
    res['pan_host_moved'] = [h0, host()]
    # pinch zoom: frame stays, photo grows
    touch('touchStart', [(cx - 30, cy), (cx + 30, cy)])
    for k in range(1, 9): touch('touchMove', [(cx - 30 - 6 * k, cy), (cx + 30 + 6 * k, cy)]); time.sleep(0.03)
    touch('touchEnd', []); time.sleep(0.5)
    f2 = frame(); res['pinch'] = {'frame': [round(f2['width']), round(f2['height'])], 'host_w': [h0[2], host()[2]]}
    page.screenshot(path=f'{OUT}/c-04-zoomed.png')
    # dial
    d = page.locator('[data-crop=dial]').bounding_box()
    drag(d['x'] + d['width'] / 2, d['y'] + 8, d['x'] + d['width'] / 2 - 30, d['y'] + 8); time.sleep(0.6)
    res['dial_angle'] = page.get_attribute('[data-crop=dial]', 'aria-valuenow')
    page.screenshot(path=f'{OUT}/c-05-dial.png')
    # geometry tab: auto straighten
    page.click('.tab-line:has-text("Geometria")'); time.sleep(0.3)
    page.click('.ed-tool:has-text("Auto")')
    page.wait_for_function("() => document.getElementById('s-angle').getAttribute('aria-valuenow') !== '3'", timeout=20000); time.sleep(0.3)
    res['auto_angle'] = page.get_attribute('#s-angle', 'aria-valuenow')
    page.screenshot(path=f'{OUT}/c-06-geometry.png')
    page.click('.tab-line:has-text("Képarány")'); page.click('.chip-btn:has-text("1:1")'); time.sleep(0.8)
    res['aspect_label'] = page.inner_text('header .chip-btn')
    page.screenshot(path=f'{OUT}/c-07-square.png')
    page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.8)
    im = export(page, 'c-square'); res['square_export'] = im.size
    page.screenshot(path=f'{OUT}/c-08-adjust.png')
    # ✕ restores what was there when crop opened
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.5)
    page.click('.chip-btn:has-text("16:9")'); time.sleep(0.5); page.click('[aria-label="Vágás elvetése"]'); time.sleep(0.8)
    res['after_cancel_in_adjust'] = page.locator('.ed-cat').count() > 0
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.8)
    res['after_cancel'] = {'label': page.inner_text('header .chip-btn'), 'still_crop': page.locator('[data-crop=frame]').count() == 1}
    page.screenshot(path=f'{OUT}/c-08b-cancel.png')
    # straighten then level again: double tap on the dial, and the 0° button
    d = page.locator('[data-crop=dial]').bounding_box()
    drag(d['x'] + d['width'] / 2, d['y'] + 8, d['x'] + d['width'] / 2 + 40, d['y'] + 8); time.sleep(0.6)
    a1 = page.get_attribute('[data-crop=dial]', 'aria-valuenow')
    page.click('[aria-label="Forgatás nullázása (0°)"]'); time.sleep(0.6)
    a2 = page.get_attribute('[data-crop=dial]', 'aria-valuenow')
    res['label_after_level'] = page.inner_text('header .chip-btn')
    page.screenshot(path=f'{OUT}/c-08c-level.png')
    d = page.locator('[data-crop=dial]').bounding_box()
    drag(d['x'] + d['width'] / 2, d['y'] + 8, d['x'] + d['width'] / 2 + 40, d['y'] + 8); time.sleep(0.6)
    touch('touchStart', [(d['x'] + d['width'] / 2, d['y'] + 8)]); touch('touchEnd', []); time.sleep(0.08)
    touch('touchStart', [(d['x'] + d['width'] / 2, d['y'] + 8)]); touch('touchEnd', []); time.sleep(0.6)
    res['level'] = [a1, a2, page.get_attribute('[data-crop=dial]', 'aria-valuenow')]

    page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.6)
    im = export(page, 'c-after-cancel'); res['after_cancel_export'] = im.size
    # reset, rotate (button on the photo) → red top-right; flip from ⋯ → red top-left
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.5)
    page.click('.tab-line:has-text("Geometria")'); time.sleep(0.4)
    if page.is_enabled('[aria-label="Vágás visszaállítása"]'): page.click('[aria-label="Vágás visszaállítása"]')
    page.click('[aria-label="Forgatás 90°-kal"]'); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/c-09-rot.png')
    page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.5)
    im = export(page, 'c-rot'); res['rot_export'] = [im.size, color(im, 0.93, 0.07), color(im, 0.07, 0.93)]
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.4)
    page.click('[data-crop] ~ div [aria-label="További lehetőségek"], [aria-label="További lehetőségek"]'); time.sleep(0.3)
    page.screenshot(path=f'{OUT}/c-10-more.png')
    page.click('.menu-item:has-text("Vízszintes tükrözés")'); page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.5)
    im = export(page, 'c-rotflip'); res['rotflip_export'] = [im.size, color(im, 0.07, 0.07), color(im, 0.93, 0.93)]
    # lock: free crop gets locked to its current ratio
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.4)
    page.click('.chip-btn:has-text("Szabad")'); page.click('[aria-label="Arány zárolása"]'); time.sleep(0.3)
    res['lock_label'] = page.inner_text('header .chip-btn')
    page.click('[aria-label="Vágás elfogadása"]')
    page.click('[aria-label="Vissza"]'); page.wait_for_selector('text=Importálás a galériából', timeout=15000); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/c-11-library.png')
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
