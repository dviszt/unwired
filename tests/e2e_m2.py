# M2 end-to-end: presets, curve, mixer, grading, effects panels, RAW import + export.
import sys, time, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
RAW = sys.argv[2] if len(sys.argv) > 2 else '/home/claude/rawsamples/example-sony.ARW'
OUT = '/home/claude/e2e'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', f'{OUT}/test-24mp.jpg')
    page.wait_for_selector('header >> text=Exportálás', timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000)
    # presets
    page.click('.cat-bar >> text=Presetek'); time.sleep(4)
    page.screenshot(path=f'{OUT}/m2-01-presets.png')
    res['recommended'] = page.locator('[aria-pressed] >> span:nth-child(2)').all_inner_texts()[:5]
    res['thumbs'] = page.locator('.dev-panel img').count()
    page.locator('.dev-panel button[aria-pressed]').first.click(); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/m2-02-preset-applied.png')
    page.click('.sub-tab:has-text("Filmes")'); time.sleep(3)
    page.screenshot(path=f'{OUT}/m2-03-film.png')
    # curve
    page.click('.cat-bar >> text=Fény'); page.click('.sub-tab:has-text("Görbe")'); time.sleep(0.6)
    svg = page.locator('.dev-panel svg').last.bounding_box()
    page.mouse.move(svg['x'] + svg['width'] * 0.5, svg['y'] + svg['height'] * 0.5)
    page.mouse.down(); page.mouse.move(svg['x'] + svg['width'] * 0.5, svg['y'] + svg['height'] * 0.35, steps=6); page.mouse.up()
    time.sleep(1.2); page.screenshot(path=f'{OUT}/m2-04-curve.png')
    # mixer + grading
    page.click('.cat-bar >> text=Szín'); page.click('.sub-tab:has-text("Keverő")'); time.sleep(0.5)
    page.click('[aria-label="Kék"]'); page.focus('#s-hsl_blue_s'); page.keyboard.press('PageDown'); page.keyboard.press('PageDown'); time.sleep(1)
    page.screenshot(path=f'{OUT}/m2-05-mixer.png')
    page.click('.sub-tab:has-text("Színezés")'); time.sleep(0.4)
    page.focus('#s-gradeShadowSat'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); time.sleep(1)
    page.screenshot(path=f'{OUT}/m2-06-grading.png')
    page.click('.cat-bar >> text=Effektek'); page.click('.sub-tab:has-text("Szemcse")'); page.focus('#s-grain'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); time.sleep(1)
    page.screenshot(path=f'{OUT}/m2-07-grain.png')
    page.click('.cat-bar >> text=Részlet'); time.sleep(0.4); page.screenshot(path=f'{OUT}/m2-08-detail.png')
    t0 = time.time()
    page.click('header >> text=Exportálás'); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
    res['jpg_export_s'] = round(time.time() - t0, 1)
    with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
    dl.value.save_as(f'{OUT}/m2-export.jpg'); page.click('.sheet >> text=Kész')
    page.click('[aria-label="Vissza"]'); page.wait_for_selector('text=Importálás a galériából', timeout=15000); time.sleep(0.5)
    # RAW
    t0 = time.time()
    page.set_input_files('input[type=file]', RAW)
    page.wait_for_selector('header >> text=Exportálás', timeout=30000)
    page.wait_for_function("() => !document.body.innerText.includes('RAW előhívása') && !document.body.innerText.includes('Fotó megnyitása')", timeout=120000)
    res['raw_open_s'] = round(time.time() - t0, 1)
    time.sleep(1.5); page.screenshot(path=f'{OUT}/m2-09-raw.png')
    page.click('.cat-bar >> text=Auto'); time.sleep(2); page.screenshot(path=f'{OUT}/m2-10-raw-auto.png')
    t0 = time.time()
    page.click('header >> text=Exportálás'); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=300000)
    res['raw_export_s'] = round(time.time() - t0, 1)
    with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
    dl.value.save_as(f'{OUT}/m2-raw-export.jpg')
    from PIL import Image
    res['raw_export_size'] = Image.open(f'{OUT}/m2-raw-export.jpg').size
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
