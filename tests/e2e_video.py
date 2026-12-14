# Video editor end to end: new project from footage, timeline edits (blade, speed, transition, look, text), playback,
# export to MP4 (checked with ffprobe), automatic edit in a style, sideways layout.
import sys, time, json, subprocess
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
OUT = '/home/claude/e2e'; V = '/home/claude/vtest'
res = {}
def probe(p):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'json', p], capture_output=True, text=True)
    j = json.loads(r.stdout or '{}'); return {'dur': round(float(j.get('format', {}).get('duration', 0)), 2), 'streams': [(s['codec_type'], s.get('codec_name'), s.get('width'), s.get('height')) for s in j.get('streams', [])]}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': 412, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='hu-HU', accept_downloads=True)
    page = ctx.new_page(); logs = []
    page.on('console', lambda m: logs.append(m.text) if m.type == 'error' else None); page.on('pageerror', lambda e: logs.append(str(e)))
    st = lambda: page.evaluate('() => { const v = window.__uwVideo?.(); return v ? { n: v.seq.clips.length, dur: Math.max(0, ...v.seq.clips.map(c => c.start + c.dur)), t: v.t, sel: v.sel, clips: v.seq.clips.map(c => ({ id: c.id, k: c.kind, tr: c.track, s: +c.start.toFixed(2), d: +c.dur.toFixed(2), sp: c.speed, trans: c.trans?.kind ?? null, grade: !!c.grade })) } : null; }')
    def busy(t=180):
        t0 = time.time(); time.sleep(0.4)
        while page.locator('.ai-busy').count() and time.time() - t0 < t: time.sleep(0.3)
        return round(time.time() - t0, 1)
    page.goto(URL); page.wait_for_selector('text=Videó szerkesztése'); page.click('text=Videó szerkesztése'); time.sleep(0.4)
    page.click('.vp-chip:has-text("16:9")')
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Médiával indul")')
    fc.value.set_files([f'{V}/a.mp4', f'{V}/b.mp4', f'{V}/speech.m4a'])
    page.wait_for_selector('.vd', timeout=60000); time.sleep(2.5)
    s0 = st(); res['start'] = {'n': s0['n'], 'dur': s0['dur'], 'clips': [(c['k'], c['tr'], c['s'], c['d']) for c in s0['clips']]}
    page.screenshot(path=f'{OUT}/vd-01.png')
    # playback advances the clock
    page.click('.vd-ib.play'); time.sleep(1.5); page.click('.vd-ib.play'); res['played_to'] = round(st()['t'], 2)
    # tap the first clip on V1 to select it (timeline canvas)
    cv = page.locator('.vt-canvas').bounding_box()
    def rowy(tid):
        v = page.evaluate('() => window.__uwVideo().seq'); y = 26
        for t in v['tracks']:
            empty = not any(c['track'] == t['id'] for c in v['clips']); h = 18 if empty else (46 if t['kind'] == 'video' else 34)
            if t['id'] == tid: return y + h / 2
            y += h + 2
    rows = {'V1': rowy('V1'), 'A1': rowy('A1')}
    page.mouse.click(cv['x'] + 60, cv['y'] + rows['V1']); time.sleep(0.4); res['selected'] = st()['sel'] is not None
    # blade: cut at 3 s (zoom 60 px/s → x = 180)
    page.click('.vd-tool:has-text("Penge")'); page.mouse.click(cv['x'] + 180, cv['y'] + rows['V1']); time.sleep(0.4)
    page.click('.vd-tool:has-text("Kijelölés")')
    s1 = st(); res['after_blade'] = s1['n']
    # select the second part, set 2× speed and a dissolve
    page.mouse.click(cv['x'] + 240, cv['y'] + rows['V1']); time.sleep(0.3)
    page.click('.vd-tabs button:has-text("Szerkesztés")') if not page.locator('.vd-tabs button[aria-pressed="true"]:has-text("Szerkesztés")').count() else None
    page.click('.vp-chip:has-text("2×")'); time.sleep(0.3)
    page.click('.vd-tabs button:has-text("Átmenet")'); time.sleep(0.3); page.click('.vp-look:has-text("Áttűnés")'); time.sleep(0.3)
    page.click('.vd-tabs button:has-text("Szín")'); time.sleep(0.3); page.click('.vp-look:has-text("Kékeszöld")'); time.sleep(0.6)
    s2 = st(); sel = [c for c in s2['clips'] if c['id'] == s2['sel']][0]; res['edited'] = {'speed': sel['sp'], 'trans': sel['trans'], 'grade': sel['grade'], 'dur': s2['dur']}
    # text title
    page.click('.vd-tabs button:has-text("Szöveg")'); time.sleep(0.3); page.click('.vp-chip:has-text("Cím")'); time.sleep(0.6)
    res['has_text'] = any(c['k'] == 'text' for c in st()['clips'])
    page.mouse.click(206, 260); time.sleep(0.3)  # tap the picture: controls hide
    res['ui_hidden'] = page.locator('.vd.away').count(); page.screenshot(path=f'{OUT}/vd-02-hidden.png')
    page.mouse.click(206, 260); time.sleep(0.3); res['ui_back'] = 1 - page.locator('.vd.away').count()
    page.evaluate('() => { const v = window.__uwVideo(); }')
    page.screenshot(path=f'{OUT}/vd-03-edited.png')
    # export 480p
    page.click('.vd-export'); time.sleep(0.4); page.click('.vp-chip:has-text("480p")'); page.click('button:has-text("Export MP4")')
    t0 = time.time(); page.wait_for_selector('button:has-text("Megosztás")', timeout=300000); res['export_s'] = round(time.time() - t0, 1)
    with page.expect_download() as dl: page.click('button:has-text("Megosztás")')
    dl.value.save_as(f'{OUT}/vd-out.mp4'); res['export'] = probe(f'{OUT}/vd-out.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', '1.0', '-i', f'{OUT}/vd-out.mp4', '-frames:v', '1', f'{OUT}/vd-out-1s.png'])
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', '4.4', '-i', f'{OUT}/vd-out.mp4', '-frames:v', '1', f'{OUT}/vd-out-trans.png'])
    page.click('.pt-sheet .ed-done'); time.sleep(0.3)
    # sideways
    page.set_viewport_size({'width': 915, 'height': 412}); time.sleep(1.0); res['landscape'] = page.locator('.vd.land').count(); page.screenshot(path=f'{OUT}/vd-04-land.png')
    page.set_viewport_size({'width': 412, 'height': 900}); time.sleep(0.6)
    # auto edit from the library
    page.click('.vd-top .vd-ib[aria-label="Galéria"]'); page.wait_for_selector('text=Videó szerkesztése'); time.sleep(0.5)
    page.click('text=Videó szerkesztése'); time.sleep(0.3); page.click('.list-row:has-text("Automatikus vágás")'); time.sleep(0.6)
    with page.expect_file_chooser() as fc: page.click('.list-row:has-text("Felvételek kiválasztása")')
    fc.value.set_files([f'{V}/a.mp4', f'{V}/b.mp4', f'{V}/selfie.mp4', '/home/claude/models/img/house.jpg']); time.sleep(3)
    page.click('.vd-style:has-text("Dinamikus")'); page.click('.vd-auto .vp-chip:has-text("15 mp")')
    page.screenshot(path=f'{OUT}/vd-05-auto.png')
    t0 = time.time(); page.click('button:has-text("Vágás elkészítése")'); page.wait_for_selector('.vd', timeout=300000); time.sleep(2); res['auto_s'] = round(time.time() - t0, 1)
    sa = st(); res['auto'] = {'n': sa['n'], 'dur': round(sa['dur'], 2), 'trans': sum(1 for c in sa['clips'] if c['trans']), 'v1': sum(1 for c in sa['clips'] if c['tr'] == 'V1')}
    page.screenshot(path=f'{OUT}/vd-06-auto-edit.png')
    res['logs'] = [l for l in logs if 'willReadFrequently' not in l][:10]; b.close()
print(json.dumps(res, indent=1, ensure_ascii=False))
