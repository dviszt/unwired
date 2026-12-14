# Crop & geometry end-to-end: auto straighten on a photo with 4° tilted lines, aspect crop, rotate/flip, exports.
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
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', f'{OUT}/tilt.jpg')
    page.wait_for_selector(EXP, timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000)
    page.click('[aria-label="Vágás és forgatás"]'); time.sleep(1.2)
    page.screenshot(path=f'{OUT}/c-01-crop.png')
    page.click('.ed-tool:has-text("Auto")'); time.sleep(1.5)
    res['auto_angle'] = page.get_attribute('#s-angle', 'aria-valuenow')
    page.screenshot(path=f'{OUT}/c-02-auto.png')
    page.click('.chip-btn:has-text("1:1")'); time.sleep(1)
    page.screenshot(path=f'{OUT}/c-03-square.png')
    # drag the bottom-right corner inwards
    fr = page.locator('[role=group][aria-label="Vágás és forgatás"] > div').nth(4).bounding_box()
    page.mouse.move(fr['x'] + fr['width'] - 2, fr['y'] + fr['height'] - 2); page.mouse.down()
    page.mouse.move(fr['x'] + fr['width'] - 60, fr['y'] + fr['height'] - 30, steps=8); page.mouse.up(); time.sleep(0.8)
    fr2 = page.locator('[role=group][aria-label="Vágás és forgatás"] > div').nth(4).bounding_box()
    res['corner_drag'] = {'before': [round(fr['width']), round(fr['height'])], 'after': [round(fr2['width']), round(fr2['height'])]}
    page.screenshot(path=f'{OUT}/c-04-drag.png')
    page.click('[aria-label="Szerkesztés"]'); time.sleep(1.2)
    page.screenshot(path=f'{OUT}/c-05-cropped-adjust.png')
    im = export(page, 'c-square')
    res['square_export'] = im.size
    # reset, rotate 90 → red marker moves to the top-right
    page.click('[aria-label="Vágás és forgatás"]'); page.click('[aria-label="Vágás visszaállítása"]'); page.click('[aria-label="Forgatás 90°-kal"]'); time.sleep(1)
    page.screenshot(path=f'{OUT}/c-06-rot.png')
    page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.5)
    im = export(page, 'c-rot'); res['rot_export'] = [im.size, color(im, 0.93, 0.07), color(im, 0.07, 0.93)]
    page.click('[aria-label="Vágás és forgatás"]'); page.click('[aria-label="Vízszintes tükrözés"]'); page.click('[aria-label="Vágás elfogadása"]'); time.sleep(0.5)
    im = export(page, 'c-rotflip'); res['rotflip_export'] = [im.size, color(im, 0.07, 0.07), color(im, 0.93, 0.93)]
    page.click('[aria-label="Visszavonás"]'); page.click('[aria-label="Visszavonás"]'); page.click('[aria-label="Vágás és forgatás"]'); time.sleep(0.6)
    res['undo_angle'] = page.get_attribute('#s-angle', 'aria-valuenow')
    page.click('[aria-label="Szerkesztés"]'); page.click('[aria-label="Vissza"]'); page.wait_for_selector('text=Importálás a galériából', timeout=15000); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/c-07-library.png')
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
