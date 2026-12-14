# Video editor round 2: layout room, multicam sync and angle switching, no placeholder flashes while playing an auto
# edit, AI background removal, animation project as a clip, export with kept pitch.
import sys, time, json, subprocess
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
    def busy(t=400):
        t0 = time.time(); time.sleep(0.5)
        while page.locator('.vd-busy').count() and time.time() - t0 < t: time.sleep(0.3)
        return round(time.time() - t0, 1)
    def select(cid): page.evaluate(f"() => window.__uwVideo().select('{cid}')"); time.sleep(0.5)
    def tab(n): page.click(f'.vd-tabs button:has-text("{n}")') if not page.locator(f'.vd-tabs button[aria-pressed="true"]:has-text("{n}")').count() else None; time.sleep(0.3)
    def px(fx, fy): return page.evaluate(f'() => {{ const c = document.querySelector(".vd-viewer canvas"); const d = c.getContext("2d").getImageData(Math.floor(c.width*{fx}), Math.floor(c.height*{fy}), 1, 1).data; return [d[0], d[1], d[2]]; }}')
    page.goto(URL); page.wait_for_selector('text=Animáció készítése'); time.sleep(0.5)
    # an animation project to insert later
    page.click('text=Animáció készítése'); time.sleep(0.5); page.click('.pt-sheet .pt-chip:has-text("16:9")'); time.sleep(2); page.click('.mo-top button[aria-label="Vissza"]'); time.sleep(1.5)
    page.click('text=Videó szerkesztése'); time.sleep(0.4)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Médiával indul")')
    fc.value.set_files([f'{V}/cam1.mp4', f'{V}/cam2.mp4', f'{V}/selfie.mp4'])
    page.wait_for_selector('.vd', timeout=60000); time.sleep(2.5)
    vh = page.eval_on_selector('.vd-viewer', 'e => e.clientHeight'); th = page.eval_on_selector('.vd-timeline', 'e => e.clientHeight')
    res['layout'] = {'viewer_h': vh, 'timeline_h': th, 'panel_open': page.locator('.vd-panel').count()}
    page.screenshot(path=f'{OUT}/vd3-01-layout.png')
    # splitter: drag down 120 px → bigger viewer
    sb = page.locator('.vd-split').bounding_box(); page.mouse.move(sb['x'] + sb['width'] / 2, sb['y'] + 7); page.mouse.down(); page.mouse.move(sb['x'] + sb['width'] / 2, sb['y'] + 127, steps=6); page.mouse.up(); time.sleep(0.5)
    res['split_viewer_h'] = page.eval_on_selector('.vd-viewer', 'e => e.clientHeight')
    page.dblclick('.vd-split'); time.sleep(0.4)
    # multicam
    tab('Média'); page.click('.vp-chip:has-text("Többkamerás vágás")'); time.sleep(0.4)
    page.click('.pt-sheet .vp-chip:has-text("selfie")'); page.click('button:has-text("Összeigazítás és létrehozás")'); res['mc_s'] = busy()
    s = st()['seq']; mc = s.get('multicam'); res['mc'] = [(a['name'], round(a['offset'], 2)) for a in (mc or {}).get('angles', [])]
    page.evaluate("() => { const v = window.__uwVideo(); }")
    vc = [c for c in s['clips'] if c['track'] == mc['track'] and c['kind'] == 'video' and c['name'].startswith('1')][0]
    select(vc['id']); page.evaluate("() => 0")
    page.click('.vd-transport .vd-ib[aria-label="Következő képkocka"]')
    page.evaluate("() => { }")
    # put the playhead at 3 s and switch to angle 2
    page.evaluate("() => { const v = window.__uwVideo(); }")
    cv = page.locator('.vt-canvas').bounding_box(); page.mouse.click(cv['x'] + 3 * 60, cv['y'] + 10); time.sleep(0.4)
    page.click('.vd-angle:nth-child(2)'); time.sleep(0.5)
    s = st()['seq']; seg = sorted([c for c in s['clips'] if c['track'] == mc['track']], key=lambda c: c['start'])
    res['mc_after'] = [(c['name'][:12], round(c['start'], 2), round(c['src'], 2)) for c in seg]
    page.screenshot(path=f'{OUT}/vd3-02-multicam.png')
    # animation clip
    page.click('.vp-chip:has-text("Animáció beillesztése")'); time.sleep(0.8); page.click('.pt-sheet .list-row'); time.sleep(1.5)
    res['motion_clip'] = sum(1 for c in st()['seq']['clips'] if c['kind'] == 'motion')
    # AI background removal on the selfie clip (new project, so the clip sits alone)
    page.click('.vd-top .vd-ib[aria-label="Galéria"]'); page.wait_for_selector('text=Videó szerkesztése'); time.sleep(0.6)
    page.click('text=Videó szerkesztése'); time.sleep(0.3); page.click('.vp-chip:has-text("9:16")')
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Médiával indul")')
    fc.value.set_files([f'{V}/selfie.mp4']); page.wait_for_selector('.vd', timeout=60000); time.sleep(2.5)
    c0 = st()['seq']['clips'][0]; select(c0['id']); time.sleep(0.8)
    before = {'corner': px(0.08, 0.3), 'center': px(0.5, 0.6)}
    tab('AI'); page.click('.vp-chip:has-text("Háttér eltávolítása")'); res['cutout_s'] = busy(600)
    time.sleep(1.5); res['cutout'] = {'set': bool(st()['seq']['clips'][0].get('cutout')), 'before': before, 'after': {'corner': px(0.08, 0.3), 'center': px(0.5, 0.6)}}
    page.click('.vp-chip:has-text("Színes háttér")'); time.sleep(1.0); res['cutout_color_corner'] = px(0.08, 0.3)
    page.screenshot(path=f'{OUT}/vd3-03-cutout.png')
    # auto edit, played: no placeholder colour in any sampled frame
    page.click('.vd-top .vd-ib[aria-label="Galéria"]'); page.wait_for_selector('text=Videó szerkesztése'); time.sleep(0.6)
    page.click('text=Videó szerkesztése'); time.sleep(0.3); page.click('.list-row:has-text("Automatikus vágás")'); time.sleep(0.6)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Felvételek kiválasztása")')
    fc.value.set_files([f'{V}/cam1.mp4', f'{V}/selfie.mp4']); time.sleep(3)
    page.click('.vd-style:has-text("Dinamikus")'); page.click('.vd-auto .vp-chip:has-text("15 mp")'); page.click('button:has-text("Vágás elkészítése")'); page.wait_for_selector('.vd', timeout=300000); time.sleep(2.5)
    s = st()['seq']; res['auto_trans'] = sorted(set(c['trans']['kind'] for c in s['clips'] if c.get('trans')))
    page.click('.vd-ib.play'); bad = 0; frames = 0
    for i in range(30):
        time.sleep(0.25); c = px(0.5, 0.5); frames += 1
        if abs(c[0] - 43) < 12 and abs(c[1] - 27) < 12 and abs(c[2] - 89) < 14: bad += 1
    page.click('.vd-ib.play'); res['placeholder_frames'] = f'{bad}/{frames}'
    # speed 2× keeping pitch, export
    v1 = [c for c in s['clips'] if c['kind'] == 'video'][0]; select(v1['id']); tab('Szerkesztés'); page.click('.vp-chip:has-text("2×")'); time.sleep(0.4)
    res['keep_pitch_default'] = page.locator('.vp-chip[aria-pressed="true"]:has-text("Hangmagasság megtartása")').count()
    page.click('.vd-export'); time.sleep(0.4); page.click('.vp-chip:has-text("480p")'); page.click('button:has-text("Export MP4")')
    page.wait_for_selector('button:has-text("Megosztás")', timeout=600000)
    with page.expect_download() as dl: page.click('button:has-text("Megosztás")')
    dl.value.save_as(f'{OUT}/vd3-out.mp4')
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'csv=p=0', f'{OUT}/vd3-out.mp4'], capture_output=True, text=True); res['export'] = r.stdout.split()
    res['logs'] = [l for l in logs if 'willReadFrequently' not in l][:10]; b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
