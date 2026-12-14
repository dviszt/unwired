# Video editor tools: chroma key, colour, silence removal, reframe, stabilise, SRT in/out, noise reduction, sound-only
# export, picture in picture, sequence aspect ratio.
import sys, time, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'; V = '/home/claude/vtest'
res = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page(); logs = []
    page.on('console', lambda m: logs.append(m.text) if m.type == 'error' else None); page.on('pageerror', lambda e: logs.append(str(e)))
    st = lambda: page.evaluate('() => { const v = window.__uwVideo?.(); return v ? { seq: v.seq, t: v.t, sel: v.sel } : null; }')
    def busy(t=240):
        t0 = time.time(); time.sleep(0.5)
        while page.locator('.vd-busy').count() and time.time() - t0 < t: time.sleep(0.3)
        return round(time.time() - t0, 1)
    def px(fx, fy):  # viewer pixel at a fraction of the picture
        return page.evaluate(f'() => {{ const c = document.querySelector(".vd-viewer canvas"); const d = c.getContext("2d").getImageData(Math.floor(c.width*{fx}), Math.floor(c.height*{fy}), 1, 1).data; return [d[0], d[1], d[2]]; }}')
    def select(i):
        c = st()['seq']['clips'][i]; page.evaluate(f"() => window.__uwVideo().select('{c['id']}')"); time.sleep(0.5)
        return st()['sel'] == c['id']
    def setval(sid, v):
        page.click(f'#{sid} >> xpath=..//button[contains(@class,"slider-val")]'); inp = page.locator(f'#{sid} >> xpath=..//input'); inp.fill(str(v)); inp.press('Enter'); time.sleep(0.8)
    def tab(n): page.click(f'.vd-tabs button:has-text("{n}")') if not page.locator(f'.vd-tabs button[aria-pressed="true"]:has-text("{n}")').count() else None; time.sleep(0.3)
    page.goto(URL); page.wait_for_selector('text=Videó szerkesztése'); page.click('text=Videó szerkesztése'); time.sleep(0.4)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Médiával indul")')
    fc.value.set_files([f'{V}/green.mp4', f'{V}/selfie.mp4', f'{V}/speech.m4a'])
    page.wait_for_selector('.vd', timeout=60000); time.sleep(2.5)
    page.evaluate('() => 0'); 
    # 1 chroma key on the green clip (0…4 s)
    page.mouse.click(206, 700) if False else None
    res['sel_green'] = select(0); tab('Effektek'); page.click('.vp-chip:has-text("Zöld háttér kivágása")'); time.sleep(1.2)
    res['key'] = {'green_area': px(0.1, 0.5), 'red_box': px(0.5, 0.5)}
    # 2 colour: exposure +60 on the green clip, red box brighter / effect visible
    tab('Szín'); page.click('.vp-seg button:has-text("Alapkorrekció")'); before = px(0.5, 0.5); setval('g-exposure', 60); res['exposure'] = {'before': before, 'after': px(0.5, 0.5)}
    # 3 silence removal on the speech clip
    s0 = st(); res['sel_speech'] = select(2); tab('AI'); page.click('.vp-chip:has-text("Csendek kivágása")'); busy()
    a1 = [c for c in st()['seq']['clips'] if c['track'] == 'A1']; res['silence'] = {'pieces': len(a1), 'total': round(sum(c['dur'] for c in a1), 2)}
    # 4 noise reduction on a speech piece
    select([i for i, c in enumerate(st()['seq']['clips']) if c['track'] == 'A1'][0]); tab('Hang'); page.click('.vp-chip:has-text("Zajszűrés futtatása")'); res['denoise_s'] = busy()
    res['clean'] = sum(1 for c in st()['seq']['clips'] if c.get('clean'))
    # 5 reframe + stabilise the selfie (aspect 16:9 → face follow)
    si = [i for i, c in enumerate(st()['seq']['clips']) if c['kind'] == 'video' and c['start'] > 3][0]
    res['sel_selfie'] = select(si); tab('AI'); page.click('.vp-chip:has-text("Arc követése")'); res['reframe_s'] = busy()
    c = st()['seq']['clips'][si]; res['reframe'] = {'x_keys': len((c['props'].get('x') or {}).get('k') or []), 'y': (c['props'].get('y') or {}).get('v')}
    page.click('.vp-chip:has-text("Stabilizálás")'); res['stab_s'] = busy()
    c = st()['seq']['clips'][si]; res['stab'] = {'x_keys': len((c['props'].get('x') or {}).get('k') or []), 'scale': (c['props'].get('scale') or {}).get('v')}
    # 6 picture in picture
    tab('Mozgás'); page.click('.vp-chip:has-text("Jobb fent")'); time.sleep(0.4); c = st()['seq']['clips'][si]; res['pip'] = [c['props']['scale']['v'], round(c['props']['x']['v']), round(c['props']['y']['v'])]
    # 7 SRT in / out
    tab('Szöveg')
    with page.expect_file_chooser() as fc: page.click('.vp-chip:has-text("SRT betöltése")')
    fc.value.set_files(f'{V}/subs.srt'); time.sleep(1)
    res['captions'] = sum(1 for c in st()['seq']['clips'] if c.get('caption'))
    with page.expect_download() as dl: page.click('.vp-chip:has-text("SRT mentése")')
    dl.value.save_as(f'{OUT}/vd-subs.srt'); res['srt_out'] = open(f'{OUT}/vd-subs.srt', encoding='utf-8').read()[:80]
    page.screenshot(path=f'{OUT}/vd2-01.png')
    # 8 sound only
    page.click('.vd-export'); time.sleep(0.4)
    with page.expect_download(timeout=120000) as dl: page.click('.vp-chip:has-text("Csak hang")')
    dl.value.save_as(f'{OUT}/vd-sound'); import os; res['sound_bytes'] = os.path.getsize(f'{OUT}/vd-sound'); res['sound_name'] = dl.value.suggested_filename
    with page.expect_download(timeout=120000) as dl: page.click('.vp-chip:has-text("Állókép")')
    dl.value.save_as(f'{OUT}/vd-still.png'); res['still_bytes'] = os.path.getsize(f'{OUT}/vd-still.png')
    page.click('.pt-sheet .ed-done'); time.sleep(0.3)
    # 9 sequence 9:16
    page.click('.vd-ib[aria-label="Sorozat beállításai"]'); time.sleep(0.3); page.click('.vp-chip:has-text("9:16")'); time.sleep(0.6)
    s = st()['seq']; res['aspect'] = [s['width'], s['height']]; page.click('.pt-sheet .ed-done'); time.sleep(0.8)
    page.screenshot(path=f'{OUT}/vd2-02-916.png')
    # 10 undo restores 16:9
    page.click('.vd-ib[aria-label="Visszavonás"]'); time.sleep(0.4); s = st()['seq']; res['undo_aspect'] = [s['width'], s['height']]
    res['logs'] = [l for l in logs if 'willReadFrequently' not in l][:10]; b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
