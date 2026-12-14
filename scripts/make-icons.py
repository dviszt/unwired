# Generates the app icons from the brand mark: the mark is centred on its measured bounding box (dot included)
# and sized to fill the maskable safe zone (a circle of 40 % radius) so launchers show it large and centred.
import io, cairosvg
from PIL import Image
MARK = '<path d="M11 0V66a37 37 0 0 0 74 0V52" stroke="#0B0B0F" stroke-width="22" fill="none"/><path d="M92 34 104 4" stroke="#6B4DFF" stroke-width="22" fill="none"/>'
VOLT = '#D4FF3A'

def bbox():
    # render the mark alone, large, on transparent, and measure it
    s = 10
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{200*s}" height="{200*s}" viewBox="-40 -40 200 200">{MARK}</svg>'
    im = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).convert('RGBA')
    x0, y0, x1, y1 = im.getchannel('A').getbbox()
    return (x0 / s - 40, y0 / s - 40, x1 / s - 40, y1 / s - 40)

bx0, by0, bx1, by1 = bbox()
cx, cy, bw, bh = (bx0 + bx1) / 2, (by0 + by1) / 2, bx1 - bx0, by1 - by0
half_diag = ((bw / 2) ** 2 + (bh / 2) ** 2) ** 0.5
print('mark bbox', round(bx0, 1), round(by0, 1), round(bx1, 1), round(by1, 1))

def svg(size, scale, rounded):
    tx, ty = size / 2 - cx * scale, size / 2 - cy * scale
    bg = f'<rect width="{size}" height="{size}" rx="{size * 0.2266:.1f}" fill="{VOLT}"/>' if rounded else f'<rect width="{size}" height="{size}" fill="{VOLT}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">{bg}<g transform="translate({tx:.2f} {ty:.2f}) scale({scale:.4f})">{MARK}</g></svg>'

maskable_scale = (512 * 0.37) / half_diag   # fits inside the safe circle with a little air
any_scale = (512 * 0.58) / max(bw, bh)       # rounded icon: mark ≈ 58 % of the side
out = 'public/icons/'
open(out + 'icon.svg', 'w').write(svg(512, any_scale, True))
for name, size, scale, rounded in [('icon-v2-192.png', 192, any_scale * 192 / 512, True), ('icon-v2-512.png', 512, any_scale, True), ('icon-v2-maskable-512.png', 512, maskable_scale, False)]:
    png = cairosvg.svg2png(bytestring=svg(size, scale, rounded).encode(), output_width=size, output_height=size)
    open(out + name, 'wb').write(png)
    print(name, size, 'scale', round(scale, 3))
