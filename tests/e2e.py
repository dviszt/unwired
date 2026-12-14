# End-to-end check in headless Chrome at phone size: launch animation, import, sliders, undo, export, language switch.
import sys, time, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    page.goto(URL)
    time.sleep(0.9); page.screenshot(path=f'{OUT}/01-splash-mid.png')
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.screenshot(path=f'{OUT}/02-library-empty.png')
    # import the grey card first and check pixel accuracy of export
    page.set_input_files('input[type=file]', f'{OUT}/grey.jpg')
    page.wait_for_selector('header [aria-label="Exportálás"]', timeout=15000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=15000)
    # exposure +1 via keyboard: focus slider and press PageUp (range/10 = 1 EV)
    page.focus('#s-exposure'); page.keyboard.press('PageUp')
    time.sleep(0.4)
    res['exposure_label'] = page.inner_text('#s-exposure-l')
    page.click('header [aria-label="Exportálás"]')
    page.click('button.opt:has-text("PNG")')
    page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=30000)
    with page.expect_download() as dl:
        page.click('text=Mentés a Letöltésekbe')
    path = f'{OUT}/grey-export.png'; dl.value.save_as(path)
    from PIL import Image
    px = Image.open(path).convert('RGB').getpixel((200, 150))
    res['grey_exposure_plus1'] = px  # expected ≈ (175,175,175)
    page.click('.sheet >> text=Kész')
    # undo returns to 0
    page.click('[aria-label="Visszavonás"]')
    time.sleep(0.3)
    res['after_undo'] = page.inner_text('#s-exposure >> xpath=..').split('\n')
    page.click('[aria-label="Vissza"]')
    page.wait_for_selector('text=Legutóbbi projektek')
    # big photo
    page.set_input_files('input[type=file]', f'{OUT}/test-24mp.jpg')
    page.wait_for_selector('text=Expozíció', timeout=30000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=30000)
    time.sleep(0.6)
    page.screenshot(path=f'{OUT}/03-develop.png')
    # drag the contrast slider: focus mode hides the rest and shows the value label
    box = page.locator('#s-contrast').bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 18)
    page.mouse.down()
    page.mouse.move(box['x'] + box['width'] / 2 + 30, box['y'] + 18, steps=4)
    page.mouse.move(box['x'] + box['width'] / 2 + 80, box['y'] + 18, steps=6)
    time.sleep(0.3)
    page.screenshot(path=f'{OUT}/03b-dragging.png')
    res['drag_header_opacity'] = page.evaluate("getComputedStyle(document.querySelector('header')).opacity")
    page.mouse.up(); time.sleep(0.3)
    res['contrast_after_drag'] = page.inner_text('#s-contrast >> xpath=..').split('\n')
    page.screenshot(path=f'{OUT}/03c-after-drag.png')
    # moving the finger up past the fine-control threshold mid-drag must not make the value jump
    page.locator('#s-highlights').scroll_into_view_if_needed(); box = page.locator('#s-highlights').bounding_box(); cx, cy = box['x'] + box['width'] / 2, box['y'] + 18
    vals = []
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 20, cy, steps=3)
    for i in range(1, 9):
        page.mouse.move(cx + 20 + i * 6, cy - i * 10)
        vals.append(page.evaluate("document.getElementById('s-highlights').getAttribute('aria-valuenow')"))
    page.mouse.up(); time.sleep(0.2)
    res['fine_drag_values'] = vals
    # single tap on the photo hides the controls, a second tap brings them back
    pv = page.locator('canvas[aria-hidden=true]').bounding_box()
    page.mouse.click(pv['x'] + pv['width'] / 2, pv['y'] + 40); time.sleep(1.2)
    res['tap_hides_header'] = page.evaluate("getComputedStyle(document.querySelector('header')).opacity")
    page.screenshot(path=f'{OUT}/03d-hidden.png')
    page.mouse.click(pv['x'] + pv['width'] / 2, pv['y'] + 40); time.sleep(1.2)
    res['tap_shows_header'] = page.evaluate("getComputedStyle(document.querySelector('header')).opacity")
    # long press shows the original
    pv = page.locator('canvas[aria-hidden=true]').bounding_box()
    page.mouse.move(pv['x'] + pv['width'] / 2, pv['y'] + 40); page.mouse.down(); time.sleep(0.7)
    res['long_press_original'] = page.locator('text=Eredeti').count()
    page.mouse.up(); time.sleep(0.3)
    t0 = time.time()
    page.click('button.ed-cat:has-text("Auto")'); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/04-develop-auto.png')
    page.click('[role=tab]:has-text("Szín")'); time.sleep(0.2)
    page.focus('#s-temperature')
    for _ in range(3): page.keyboard.press('PageUp')
    time.sleep(0.5)
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Kiégett")'); page.keyboard.press('Escape'); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/05-develop-color-clip.png')
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Kiégett")'); page.keyboard.press('Escape')
    page.click('header [aria-label="Exportálás"]')
    page.click('.sheet >> button:has-text("Exportálás")')
    t1 = time.time()
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
    res['export_24mp_seconds'] = round(time.time() - t1, 1)
    page.screenshot(path=f'{OUT}/06-export-done.png')
    with page.expect_download() as dl:
        page.click('text=Mentés a Letöltésekbe')
    dl.value.save_as(f'{OUT}/big-export.jpg')
    res['big_export_size'] = Image.open(f'{OUT}/big-export.jpg').size
    page.click('.sheet >> text=Kész')
    time.sleep(3.0)  # thumbnail + autosave
    page.click('[aria-label="Vissza"]')
    page.wait_for_selector('text=Legutóbbi projektek'); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/07-library.png')
    # reload: project and edits persist
    page.reload(); page.wait_for_selector('text=Legutóbbi projektek', timeout=15000); time.sleep(0.5)
    page.click('text=test-24mp')
    page.wait_for_selector('text=Expozíció'); page.click('[role=tab]:has-text("Szín")')
    res['temperature_after_reload'] = page.inner_text('#s-temperature >> xpath=..').split('\n')
    page.click('[aria-label="Vissza"]')
    # portrait photo runs under the translucent panel
    page.set_input_files('input[type=file]', f'{OUT}/portrait.jpg')
    page.wait_for_selector('text=Expozíció', timeout=30000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=30000)
    time.sleep(3); page.screenshot(path=f'{OUT}/09-portrait.png')
    page.click('[aria-label="Vissza"]'); page.wait_for_selector('text=Legutóbbi projektek')
    page.click('[aria-label="Beállítások"]')
    page.click('button:has-text("English")'); time.sleep(0.3)
    page.screenshot(path=f'{OUT}/08-settings-en.png', full_page=True)
    res['settings_title'] = page.inner_text('h1')
    b.close()
res['errors'] = [l for l in logs if 'error' in l.lower()][:10]
print(json.dumps(res, ensure_ascii=False, indent=1))
