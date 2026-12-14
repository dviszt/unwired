# Motion end to end: template from photos, timeline, keyframes via the inspector, generated music, MP4 export.
import sys, time, json, subprocess
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'
IMG = '/home/claude/models/img/'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and 'adapters' not in m.text and 'willReadFrequently' not in m.text else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    page.goto(URL)
    page.wait_for_selector('text=Animáció készítése', timeout=15000)
    page.click('text=Animáció készítése'); time.sleep(1.5)
    page.screenshot(path=f'{OUT}/mo-00-templates.png')
    res['templates'] = page.locator('.mo-tpl').count()
    page.click('.mo-tpl:has-text("Ütemes villanás")'); time.sleep(0.5)
    page.fill('.mo-new .pt-name', 'Nyári napok')
    with page.expect_file_chooser() as fc: page.click('text=Válaszd ki a képeket')
    fc.value.set_files([IMG + 'house.jpg', IMG + 'dog.jpg', IMG + 'tiger.jpg', IMG + 'cats.jpg'])
    page.wait_for_selector('.mo-transport', timeout=30000); time.sleep(2)
    page.screenshot(path=f'{OUT}/mo-01-editor.png')
    res['rows'] = page.locator('.mo-row:not(.prop)').count()
    res['time_label'] = page.inner_text('.mo-time')
    # scrub to 1.5 s via the ruler
    r = page.locator('.mo-ruler').bounding_box()
    page.mouse.click(r['x'] + 118 + 1.5 * 60, r['y'] + 10); time.sleep(0.6)
    page.screenshot(path=f'{OUT}/mo-02-scrub.png')
    res['time_after_scrub'] = page.inner_text('.mo-time')
    # add a text layer and animate its rotation with two keyframes
    page.click('.mo-add'); time.sleep(0.3); page.click('.pt-sheet .list-row:has-text("Szöveg")'); time.sleep(0.6)
    page.click('.mo-tabs button:has-text("Réteg")'); time.sleep(0.2)
    page.click('button[aria-label="Forgatás: Kulcskocka"]'); time.sleep(0.3)
    page.mouse.click(r['x'] + 118 + 3.0 * 60, r['y'] + 10); time.sleep(0.4)
    # set rotation 45 at 3 s by keyboard on the range input
    rot = page.locator('.mo-prop:has-text("Forgatás") input[type=range]')
    rot.focus()
    for _ in range(90): page.keyboard.press('ArrowRight')
    time.sleep(0.5)
    res['rot_keys'] = page.locator('.mo-row.prop:has-text("Forgatás") .mo-key').count()
    page.screenshot(path=f'{OUT}/mo-03-keys.png')
    # play for a second
    page.click('.mo-play'); time.sleep(1.2); page.click('.mo-play'); time.sleep(0.3)
    res['played_to'] = page.inner_text('.mo-time')
    # export 720p
    page.click('button[aria-label="Exportálás"]'); time.sleep(0.4)
    page.click('.pt-sheet .pt-chip:has-text("720p")'); page.click('.pt-sheet .pt-chip:has-text("30")')
    t0 = time.time(); page.click('.pt-sheet .btn-primary')
    page.wait_for_selector('.pt-sheet video', timeout=400000)
    res['export_s'] = round(time.time() - t0, 1)
    page.screenshot(path=f'{OUT}/mo-04-export.png')
    with page.expect_download(timeout=60000) as dl: page.click('.pt-sheet .btn-primary')
    dl.value.save_as(f'{OUT}/mo.mp4')
    pr = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', f'{OUT}/mo.mp4'], capture_output=True, text=True).stdout or '{}')
    res['streams'] = [(s.get('codec_type'), s.get('codec_name'), s.get('width'), s.get('height'), s.get('nb_frames')) for s in pr.get('streams', [])]
    res['duration'] = pr.get('format', {}).get('duration')
    # frames differ over time (it moves)
    for ts in ['0.5', '2.5', '4.5']:
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', ts, '-i', f'{OUT}/mo.mp4', '-frames:v', '1', f'{OUT}/mo-f{ts}.png'])
    res['logs'] = logs[:12]
    b.close()
print(json.dumps(res, indent=1))
