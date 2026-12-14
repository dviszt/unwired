# AI selection end to end: subject on the dog photo, sky on the house photo; checked on exported pixels.
import sys, time, json
from playwright.sync_api import sync_playwright
from PIL import Image
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4173/'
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
    reqs = []
    page.on('request', lambda r: reqs.append(r.url))
    def export_(name):
        page.click(EXP); page.click('.sheet >> button:has-text("PNG")'); page.click('.sheet >> button:has-text("Exportálás")')
        page.wait_for_selector('text=Mentés a Letöltésekbe', timeout=120000)
        with page.expect_download() as dl: page.click('text=Mentés a Letöltésekbe')
        dl.value.save_as(f'{OUT}/{name}.png'); page.click('.sheet >> text=Kész')
        return Image.open(f'{OUT}/{name}.png').convert('RGB')
    def run(photo, row, name, key):
        page.goto(URL)
        page.wait_for_selector('text=Importálás a galériából', timeout=15000)
        page.set_input_files('input[type=file]', photo)
        page.wait_for_selector(EXP, timeout=20000)
        page.wait_for_function("() => !document.body.innerText.includes('Fotó megnyitása')", timeout=20000); time.sleep(1)
        base = export_(f'{name}-base')
        page.click('button[aria-label="Maszkolás"]'); time.sleep(0.6)
        t0 = time.time()
        page.click(f'.list-row:has-text("{row}")'); time.sleep(0.3)
        page.screenshot(path=f'{OUT}/{name}-busy.png')
        try: page.wait_for_selector('.rail-mask', timeout=150000)
        except Exception:
            page.screenshot(path=f'{OUT}/{name}-fail.png'); print('FAIL', logs, [u for u in reqs if 'ort' in u or 'models' in u], page.inner_text('body')[:400]); raise
        res[key + '_s'] = round(time.time() - t0, 1)
        time.sleep(1.2)
        page.screenshot(path=f'{OUT}/{name}-overlay.png')
        page.click('.ed-cat:has-text("Fény")'); time.sleep(0.4)
        page.focus('#ls-exposure')
        for _ in range(4): page.keyboard.press('PageUp')
        time.sleep(0.8)
        page.click('[aria-label="Maszkolás kész"]'); time.sleep(0.6)
        page.screenshot(path=f'{OUT}/{name}-done.png')
        return base, export_(f'{name}-ai')
    a, b2 = run('/home/claude/models/img/dog.jpg', 'Téma', 'ai-dog', 'subject')
    W, H = a.size
    def gain(pt): x, y = int(pt[0] * W), int(pt[1] * H); return sum(b2.getpixel((x, y))) - sum(a.getpixel((x, y)))
    res['subject'] = {'size': [W, H], 'dog_chest': gain((0.47, 0.83)), 'grass_left': gain((0.12, 0.85)), 'top_left': gain((0.08, 0.1))}
    a, b2 = run('/home/claude/models/img/house.jpg', 'Égbolt', 'ai-house', 'sky')
    W, H = a.size
    res['sky'] = {'size': [W, H], 'sky_top_left': gain((0.08, 0.08)), 'roof': gain((0.5, 0.45)), 'lawn': gain((0.5, 0.95))}
    res['third_party'] = [u for u in reqs if not u.startswith(URL) and not u.startswith('blob:') and not u.startswith('data:')]
    res['ai_files'] = sorted({u.split('/')[-1] for u in reqs if '/models/' in u or '/ort/' in u})
    res['logs'] = logs[:10]
    b.close()
print(json.dumps(res, indent=1))
