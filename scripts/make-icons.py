# Generates the app icons from the brand mark. The U itself (not the U plus its dot) sits at the exact centre; the
# size is chosen so the farthest point of the mark (the dot's outer corner) stays inside the maskable safe circle
# (40 % of the side), so no launcher shape clips it.
import io, math, cairosvg
from PIL import Image
U = '<path d="M11 0V66a37 37 0 0 0 74 0V52" stroke="#0B0B0F" stroke-width="22" fill="none"/>'
DOT = '<path d="M92 34 104 4" stroke="#6B4DFF" stroke-width="22" fill="none"/>'
VOLT = '#D4FF3A'
S, OFF = 10, 40  # measure at 10 px per unit, with 40 units of margin

def alpha(markup):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{200*S}" height="{200*S}" viewBox="-{OFF} -{OFF} 200 200">{markup}</svg>'
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).convert('RGBA').getchannel('A')

ux0, uy0, ux1, uy1 = [v / S - OFF for v in alpha(U).getbbox()]
cx, cy = (ux0 + ux1) / 2, (uy0 + uy1) / 2           # centre of the U
a = alpha(U + DOT); w, h = a.size; px = a.load()
reach = max(math.hypot(x / S - OFF - cx, y / S - OFF - cy) for y in range(0, h, 2) for x in range(0, w, 2) if px[x, y] > 8)
print(f'U box {ux0:.1f},{uy0:.1f}–{ux1:.1f},{uy1:.1f}  centre {cx:.1f},{cy:.1f}  farthest point {reach:.1f}')

def svg(size, scale, rounded):
    tx, ty = size / 2 - cx * scale, size / 2 - cy * scale
    bg = f'<rect width="{size}" height="{size}" rx="{size * 0.2266:.1f}" fill="{VOLT}"/>' if rounded else f'<rect width="{size}" height="{size}" fill="{VOLT}"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">{bg}<g transform="translate({tx:.2f} {ty:.2f}) scale({scale:.4f})">{U}{DOT}</g></svg>'

scale = 512 * 0.375 / reach   # dot corner at 37.5 % of the side from the centre: inside the 40 % safe circle, with air
out = 'public/icons/'
open(out + 'icon.svg', 'w').write(svg(512, scale, True))
for name, size, rounded in [('icon-v3-192.png', 192, True), ('icon-v3-512.png', 512, True), ('icon-v3-maskable-512.png', 512, False)]:
    open(out + name, 'wb').write(cairosvg.svg2png(bytestring=svg(size, scale * size / 512, rounded).encode(), output_width=size, output_height=size))
print('scale', round(scale, 3), '→ U height', round((uy1 - uy0) * scale), 'px of 512')
