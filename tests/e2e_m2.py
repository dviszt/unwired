# M2 end-to-end: Lightroom-style editor — presets, curve, colour mix, colour grading, effects, ⋯ menu, RAW import + export.
import sys, time, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
RAW = sys.argv[2] if len(sys.argv) > 2 else '/home/claude/rawsamples/example-sony.ARW'
IMG = sys.argv[3] if len(sys.argv) > 3 else '/home/claude/e2e/test-24mp.jpg'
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
    page.on('dialog', lambda d: d.accept('Teszt preset'))
    page.goto(URL)
    page.wait_for_selector('text=Importálás a galériából', timeout=15000)
    page.set_input_files('input[type=file]', IMG)
    page.wait_for_selector(EXP, timeout=20000)
    page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000)
    time.sleep(1); page.screenshot(path=f'{OUT}/m3-01-light.png')
    # colour panel; B&W button must fade while a slider is dragged
    page.click('.ed-cat:has-text("Szín")'); time.sleep(0.4); page.screenshot(path=f'{OUT}/m3-02-color.png')
    box = page.locator('#s-tint').bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + 20); page.mouse.down(); page.mouse.move(box['x'] + box['width'] / 2 + 60, box['y'] + 20, steps=8)
    time.sleep(0.4)
    res['bw_opacity_while_drag'] = page.evaluate("getComputedStyle(document.querySelector('.ed-tools')).opacity")
    page.screenshot(path=f'{OUT}/m3-03-drag.png'); page.mouse.up(); time.sleep(0.4)
    # colour mix
    page.click('.ed-tool:has-text("Keverő")'); time.sleep(0.4)
    page.click('[aria-label="Kék"]'); page.focus('#s-hsl_blue_s'); page.keyboard.press('PageDown'); page.keyboard.press('PageDown'); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/m3-04-mix.png'); page.click('.ed-done'); time.sleep(0.5)
    res['after_mix_scrollTop'] = page.evaluate("document.querySelector('.ed-panel').scrollTop")
    res['after_mix_tools_visible'] = page.locator('.ed-tool:has-text("Keverő")').is_visible()
    pb = page.locator('.ed-panel').bounding_box(); bb = page.locator('.ed-bars').bounding_box()
    res['panel_bottom_vs_bars_top'] = [round(pb['y'] + pb['height']), round(bb['y'])]
    page.screenshot(path=f'{OUT}/m3-04b-after-mix.png')
    # colour grading wheel
    page.click('.ed-tool:has-text("Színezés")'); time.sleep(0.4)
    w = page.locator('.ed-panel [role=slider][aria-label^="Árnyékok"]').bounding_box()
    page.mouse.move(w['x'] + w['width'] / 2, w['y'] + w['height'] / 2); page.mouse.down()
    page.mouse.move(w['x'] + w['width'] / 2 - 40, w['y'] + w['height'] / 2 + 30, steps=6); page.mouse.up(); time.sleep(0.8)
    res['grading_text'] = page.inner_text('.ed-panel').split('\n')[-6:]
    page.screenshot(path=f'{OUT}/m3-05-grading.png'); page.click('.ed-done')
    # curve
    page.click('.ed-cat:has-text("Fény")'); page.click('.ed-tool:has-text("Görbe")'); time.sleep(0.5)
    svg = page.locator('.ed-panel svg[role=img]').bounding_box()
    page.mouse.move(svg['x'] + svg['width'] * 0.5, svg['y'] + svg['height'] * 0.5); page.mouse.down()
    page.mouse.move(svg['x'] + svg['width'] * 0.5, svg['y'] + svg['height'] * 0.38, steps=6); page.mouse.up(); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/m3-06-curve.png'); page.click('.ed-done')
    page.click('.ed-cat:has-text("Effektek")'); page.focus('#s-grain'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/m3-07-effects.png')
    res['cat_dots'] = page.locator('.ed-cat .dot').count()
    # presets
    page.click('[aria-label="Presetek"]'); time.sleep(5); page.screenshot(path=f'{OUT}/m3-08-presets.png')
    res['preset_thumbs'] = page.locator('.pthumb img').count()
    before = page.evaluate("JSON.stringify([...document.querySelectorAll('[role=slider]')].map(e => e.id))")
    page.locator('.pthumb').nth(1).click(); time.sleep(1.2); page.screenshot(path=f'{OUT}/m3-09-preset-picked.png')
    res['preset_bar'] = page.locator('[aria-label="Preset elvetése"]').count()
    page.click('[aria-label="Preset elvetése"]'); time.sleep(0.6)
    page.click('[aria-label="Szerkesztés"]'); page.click('.ed-cat:has-text("Effektek")')
    res['grain_after_preset_cancel'] = page.get_attribute('#s-grain', 'aria-valuenow')
    page.click('[aria-label="Presetek"]'); time.sleep(1.5)
    page.locator('.pthumb').nth(1).click(); time.sleep(1); page.click('[aria-label="Preset megtartása"]'); time.sleep(0.5)
    res['preset_bar_after_keep'] = page.locator('[aria-label="Preset elvetése"]').count()
    page.click('.chip-btn:has-text("FF")'); time.sleep(2); res['bw_filter'] = page.locator('.pthumb').count()
    page.click('.tab-line:has-text("Kategóriák")'); time.sleep(3); page.screenshot(path=f'{OUT}/m3-10-categories.png')
    page.click('.tab-line:has-text("Sajátok")'); page.click('.pthumb:has-text("Új preset")'); time.sleep(2)
    res['user_presets'] = page.locator('.pthumb').count() - 1
    page.screenshot(path=f'{OUT}/m3-11-yours.png')
    # ⋯ menu
    page.click('[aria-label="További lehetőségek"]'); time.sleep(0.3); page.screenshot(path=f'{OUT}/m3-12-menu.png')
    page.click('.menu-item:has-text("Hisztogram")'); page.keyboard.press('Escape')
    page.click('[aria-label="Szerkesztés"]'); page.click('.ed-cat:has-text("Effektek")'); page.focus('#s-grain'); page.keyboard.press('PageUp'); page.keyboard.press('PageUp'); time.sleep(0.3)
    res['grain_before_copy'] = page.get_attribute('#s-grain', 'aria-valuenow')
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Beállítások másolása")'); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/m3-12b-copy.png')
    page.click('button:has-text("Kijelölés")'); page.click('.menu-item:has-text("Semmi")')
    page.click('[aria-label="Effektek: részletek"]'); time.sleep(0.2); page.click('[role=checkbox]:has-text("Szemcse")')
    page.screenshot(path=f'{OUT}/m3-12c-copy-detail.png'); page.click('[role=dialog] [aria-label="Vissza"]')
    res['copy_counts'] = page.locator('[role=dialog] button:has-text("/")').all_inner_texts()
    page.click('[aria-label="Másolás"]'); time.sleep(0.3)
    contrast_before = None
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Minden visszaállítása")'); time.sleep(0.5)
    page.click('.ed-cat:has-text("Fény")'); page.focus('#s-contrast'); page.keyboard.press('PageUp'); time.sleep(0.3)
    contrast_before = page.get_attribute('#s-contrast', 'aria-valuenow')
    page.click('.ed-cat:has-text("Effektek")')
    res['grain_after_reset'] = page.get_attribute('#s-grain', 'aria-valuenow')
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Beállítások beillesztése")'); time.sleep(0.5)
    res['grain_after_paste'] = page.get_attribute('#s-grain', 'aria-valuenow')
    page.click('.ed-cat:has-text("Fény")')
    res['contrast_kept_after_paste'] = [contrast_before, page.get_attribute('#s-contrast', 'aria-valuenow')]
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Fájlinformáció")'); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/m3-13-info.png'); res['info'] = page.inner_text('.sheet').split('\n')[:14]; page.click('.sheet .ed-done')
    page.click('[aria-label="További lehetőségek"]'); page.click('.menu-item:has-text("Súgó")'); time.sleep(0.3); page.screenshot(path=f'{OUT}/m3-14-help.png'); page.click('.sheet .ed-done')
    t0 = time.time()
    page.click(EXP); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
    res['jpg_export_s'] = round(time.time() - t0, 1)
    page.click('.sheet >> text=Kész')
    page.click('[aria-label="Vissza"]'); page.wait_for_selector('text=Importálás a galériából', timeout=15000); time.sleep(0.5)
    # RAW + apply from previous
    t0 = time.time()
    page.set_input_files('input[type=file]', RAW)
    page.wait_for_selector(EXP, timeout=30000)
    page.wait_for_function("() => !document.body.innerText.includes('RAW előhívása') && !document.body.innerText.includes('Fotó megnyitása')", timeout=120000)
    res['raw_open_s'] = round(time.time() - t0, 1)
    time.sleep(2); page.screenshot(path=f'{OUT}/m3-15-raw.png')
    page.click('[aria-label="További lehetőségek"]')
    res['previous_enabled'] = page.is_enabled('.menu-item:has-text("Előző kép beállításai")')
    page.click('.menu-item:has-text("Előző kép beállításai")'); time.sleep(1.5); page.screenshot(path=f'{OUT}/m3-16-raw-previous.png')
    t0 = time.time()
    page.click(EXP); page.click('.sheet >> button:has-text("Exportálás")')
    page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=300000)
    res['raw_export_s'] = round(time.time() - t0, 1)
    res['errors'] = logs
    b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
