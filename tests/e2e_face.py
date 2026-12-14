# Face studio end to end: faces found, retouch / makeup / reshape / glasses applied on a layer; Gemini looks wired
# through a mocked API (no real key or upload).
import sys, time, json, base64, io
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
    page.on('console', lambda m: logs.append(m.text) if m.type == 'error' else None); page.on('pageerror', lambda e: logs.append(str(e)))
    sent = []
    def gem(route):
        req = route.request
        if '/models?' in req.url or req.url.endswith('/models'):
            route.fulfill(status=200, content_type='application/json', body=json.dumps({'models': [{'name': 'models/gemini-9-flash-image', 'supportedGenerationMethods': ['generateContent']}]}), headers={'access-control-allow-origin': '*'}); return
        body = json.loads(req.post_data or '{}'); sent.append({'key_header': req.headers.get('x-goog-api-key', '')[:4], 'prompt': body['contents'][0]['parts'][0]['text'][:60], 'img_bytes': len(body['contents'][0]['parts'][1]['inline_data']['data'])})
        im = Image.new('RGB', (512, 512), (40, 200, 90)); bio = io.BytesIO(); im.save(bio, 'PNG')
        route.fulfill(status=200, content_type='application/json', headers={'access-control-allow-origin': '*'}, body=json.dumps({'candidates': [{'content': {'parts': [{'inlineData': {'mimeType': 'image/png', 'data': base64.b64encode(bio.getvalue()).decode()}}]}}]}))
    page.route('https://generativelanguage.googleapis.com/**', gem)
    def export(name):
        page.click('button[aria-label="Műveletek"]'); time.sleep(0.3)
        with page.expect_download() as dl: page.click('.pt-actions .list-row:has-text("PNG (átlátszó")')
        dl.value.save_as(f'{OUT}/{name}'); time.sleep(0.3)
        if page.locator('.pt-actions').count(): page.click('.pt-actions .pt-close')
        return np.asarray(Image.open(f'{OUT}/{name}').convert('RGB')).astype(int)
    def idle(t=120):
        t0 = time.time(); time.sleep(0.4)
        while page.locator('.ai-busy').count() and time.time() - t0 < t: time.sleep(0.3)
        return round(time.time() - t0, 1)
    page.goto(URL); page.wait_for_selector('text=Kép szerkesztése'); page.click('text=Kép szerkesztése'); time.sleep(0.4)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Fotóból")')
    fc.value.set_files('/home/claude/models/img/portrait-of-woman.jpg')
    page.wait_for_selector('.pt-top', timeout=30000); time.sleep(1.5)
    base = export('fc-base.png')
    page.click('button[aria-label="Arc (FaceApp)"]'); res['detect_s'] = idle(); time.sleep(0.5)
    page.screenshot(path=f'{OUT}/fc-01-panel.png')
    res['tabs'] = page.locator('.fc-panel .mo-tabs button').count()
    shot = lambda n: np.asarray(Image.open(page.screenshot(path=f'{OUT}/{n}') and f'{OUT}/{n}').convert('RGB')).astype(int)[120:900]
    s0 = shot('fc-rt0.png')
    def setv(k, v):
        page.click(f'#fc-{k} >> xpath=..//button[contains(@class,"slider-val")]'); inp = page.locator(f'#fc-{k} >> xpath=..//input'); inp.fill(str(v)); inp.press('Enter'); time.sleep(0.2)
    # drag a slider: everything but that slider fades away
    b0 = page.locator('#fc-smooth').bounding_box(); y = b0['y'] + b0['height'] / 2
    page.mouse.move(b0['x'] + 30, y); page.mouse.down(); page.mouse.move(b0['x'] + 60, y, steps=4); page.mouse.move(b0['x'] + b0['width'] * 0.7, y, steps=8); time.sleep(0.5)
    res['while_sliding'] = {'top_away': page.locator('.pt-top.away').count(), 'panel_sliding': page.locator('.fc-panel.sliding').count(), 'tabs_opacity': page.eval_on_selector('.fc-tabs', 'e => getComputedStyle(e).opacity')}
    page.screenshot(path=f'{OUT}/fc-sliding.png'); page.mouse.up(); time.sleep(0.5)
    res['after_slide'] = {'top_away': page.locator('.pt-top.away').count(), 'value': page.inner_text('#fc-smooth >> xpath=..//button[contains(@class,"slider-val")]')}
    # one tap on the picture hides the controls, another brings them back
    page.mouse.click(206, 300); time.sleep(0.5); res['tap1_hidden'] = page.locator('.fc-panel.away').count() + page.locator('.pt-top.away').count()
    page.screenshot(path=f'{OUT}/fc-hidden.png')
    page.mouse.click(206, 300); time.sleep(0.5); res['tap2_hidden'] = page.locator('.fc-panel.away').count() + page.locator('.pt-top.away').count()
    setv('smooth', 0); time.sleep(1.2)
    setv('smooth', 90); time.sleep(1.2); s1 = shot('fc-rt1.png')
    setv('smooth', 0); time.sleep(1.2); s2 = shot('fc-rt2.png')
    res['roundtrip'] = {'changed_at_90': round(float((np.abs(s1 - s0).sum(-1) > 20).mean()), 4), 'left_at_0': round(float((np.abs(s2 - s0).sum(-1) > 20).mean()), 4)}
    setv('smooth', 70); time.sleep(1.0)
    page.click('button[aria-label="Visszavonás"]'); time.sleep(1.2); s3 = shot('fc-rt3.png')
    res['undo_slider'] = {'value': page.inner_text('#fc-smooth >> xpath=..//button[contains(@class,"slider-val")]'), 'left': round(float((np.abs(s3 - s0).sum(-1) > 20).mean()), 4)}
    page.click('button[aria-label="Mégis"]') if page.locator('button[aria-label="Mégis"]').count() else None
    page.click('.fc-panel .pt-chip:has-text("Tökéletesítés")'); time.sleep(0.8)
    page.click('.fc-panel .mo-tabs button:has-text("Smink")'); time.sleep(0.3)
    page.locator('.fc-panel .pt-swatches').first.locator('button').first.click(); time.sleep(0.6)
    page.click('.fc-panel .mo-tabs button:has-text("Formálás")'); time.sleep(0.3)
    setv('slim', 60)
    page.click('.fc-panel .mo-tabs button:has-text("Kiegészítő")'); time.sleep(0.3)
    page.click('.fc-panel .pt-chip:has-text("Wayfarer")'); time.sleep(1.2)
    page.screenshot(path=f'{OUT}/fc-02-preview.png')
    page.click('.fc-panel .fc-ico[aria-label="Alkalmaz"]'); res['apply_s'] = idle(); time.sleep(0.8)
    after = export('fc-after.png')
    H, W = base.shape[:2]
    diff = np.abs(after - base).sum(-1)
    res['changed_frac'] = round(float((diff > 15).mean()), 3)
    res['corner_unchanged'] = int(diff[:40, :40].max())
    page.click('button[aria-label="Rétegek"]'); time.sleep(0.3); res['layers'] = page.locator('.pt-layer:not(.bg)').all_inner_texts(); page.click('.pt-layers .pt-close')
    # Gemini look through the mocked API
    page.click('button[aria-label="Arc (FaceApp)"]'); idle(); time.sleep(0.4)
    page.click('.fc-panel .mo-tabs button:has-text("AI átalakítás")'); time.sleep(0.3)
    page.fill('.fc-key input', 'AIzaTESTKEY0123456789abcdefghijk'); page.click('.fc-key .pt-chip.primary'); time.sleep(1.5)
    page.click('.fc-panel .pt-chip:has-text("Idősebb")'); time.sleep(0.3)
    res['consent_shown'] = page.locator('.fc-consent').count()
    page.click('.fc-consent .pt-chip.primary:has-text("Küldés")'); idle(); time.sleep(0.8)
    res['sent'] = sent
    res['toast'] = page.locator('.toast').all_inner_texts()
    page.click('.fc-panel .fc-ico[aria-label="Mégse"]'); time.sleep(0.5)
    page.click('button[aria-label="Rétegek"]'); time.sleep(0.3); res['layers_in_ai'] = page.locator('.pt-layer:not(.bg)').all_inner_texts(); page.click('.pt-layers .pt-close')
    page.click('button[aria-label="Arc (FaceApp)"]'); idle(); time.sleep(0.4)
    page.screenshot(path=f'{OUT}/fc-03b.png')
    page.click('.fc-panel .fc-ico[aria-label="Mégse"]'); time.sleep(0.5)
    page.click('button[aria-label="Rétegek"]'); time.sleep(0.3); res['layers_after_ai'] = page.locator('.pt-layer:not(.bg)').all_inner_texts()
    page.screenshot(path=f'{OUT}/fc-03-ai.png'); page.click('.pt-layers .pt-close')
    ai = export('fc-ai.png'); g = (ai[...,1] > 170) & (ai[...,0] < 90) & (ai[...,2] < 130)
    res['ai_green_frac'] = round(float(g.mean()), 3)
    res['logs'] = [l for l in logs if 'DBG' in l and 'DBG meta' not in l]; b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
