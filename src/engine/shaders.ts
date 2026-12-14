// GLSL for the develop pipeline (WebGL2). Passes:
//   1. develop   – geometry (distortion, CA), white balance, exposure, tone, curve, HSL mixer, grading, LUT, saturation, B&W.
//                  Output: linear RGB (unclamped, half float) with perceptual luma in alpha.
//   2. blur      – separable Gaussian, also used to downsample (small blur at full res, medium at ½, large at ¼).
//   3. finish    – noise reduction, sharpening, texture, clarity, dehaze, vignette, grain, output encoding, clipping view.
// Coordinates: every pass maps gl_FragCoord to image pixels with y pointing down, so tiles and previews share the maths.
import { PARAM_KEYS } from '../doc/params';
import { LOCAL_KEYS, MAX_MASKS } from '../doc/masks';

export const PARAM_COUNT = PARAM_KEYS.length;
export const PARAM_VEC4 = Math.ceil(PARAM_COUNT / 4);
// Parameters travel as a vec4 array (a float array would take one uniform vector per float on many GPUs).
// Parameters that masks can change locally read their value plus the masks' contribution at this pixel (LX).
const SW = ['x', 'y', 'z', 'w'];
const defines = PARAM_KEYS.map((k, i) => {
  const g = `P4[${i >> 2}].${SW[i & 3]}`, j = (LOCAL_KEYS as readonly string[]).indexOf(k);
  if (j < 0) return `#define P_${k} ${g}`;
  return k === 'noise' ? `#define P_${k} max(0.0, ${g} + LX[${j}])` : `#define P_${k} (${g} + LX[${j}])`;
}).join('\n');

export const VERT = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const COMMON = `
precision highp float;
precision highp sampler3D;
uniform vec4 P4[${PARAM_VEC4}];
float LX[${LOCAL_KEYS.length}];  // local adjustments at this pixel, filled by computeLocal()
float MV[${MAX_MASKS}];  // each mask's value at this pixel
${defines}
uniform vec4 uTile;   // x, y, w, h of this render target in image pixels (current resolution)
uniform vec2 uFull;   // full image size at the current resolution
uniform float uScale; // current resolution ÷ original resolution
vec2 imagePx() { return vec2(uTile.x + gl_FragCoord.x, uTile.y + uTile.w - gl_FragCoord.y); }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float perc(float L) { return pow(max(L, 0.0), 1.0 / 2.2); }
`;

export const DEVELOP = `#version 300 es
${COMMON}
uniform sampler2D uSrc;
uniform vec4 uSrcRect;     // region of the image held by uSrc, in image pixels
uniform int uLinearIn;     // 1 = source is scene-linear (RAW), 0 = sRGB-encoded
uniform vec2 uBase;        // RAW base look: exposure (EV), contrast
uniform sampler2D uCurve;  // 256×1 RGBA tone curve
uniform int uHasCurve;
uniform sampler3D uLut;
uniform float uLutAmt;
uniform float uLutSize;
out vec4 outColor;

float sCurve(float v, float k) {
  const float p = 0.46;
  if (v <= 0.0) return v;
  if (v < p) return p * pow(v / p, k);
  if (v < 1.0) return 1.0 - (1.0 - p) * pow((1.0 - v) / (1.0 - p), k);
  return v;
}
float shoulder(float v) { const float k = 0.8; return v < k ? v : k + (1.0 - k) * tanh((v - k) / (1.0 - k)); }

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5, d = mx - mn, h = 0.0, s = 0.0;
  if (d > 1e-5) {
    s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
    if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h *= 60.0;
  }
  return vec3(h, s, l);
}
float hue2c(float p, float q, float t) {
  t = fract(t);
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 h) {
  if (h.y < 1e-5) return vec3(h.z);
  float q = h.z < 0.5 ? h.z * (1.0 + h.y) : h.z + h.y - h.z * h.y, p = 2.0 * h.z - q, t = h.x / 360.0;
  return vec3(hue2c(p, q, t + 1.0 / 3.0), hue2c(p, q, t), hue2c(p, q, t - 1.0 / 3.0));
}
vec3 hueColor(float deg) { return clamp(abs(mod(deg / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }

// Triangular weights between neighbouring band centres: red 0, orange 30, yellow 60, green 120, aqua 180, blue 240, purple 275, magenta 315.
void bandWeights(float h, out float w[8]) {
  float c[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 275.0, 315.0, 360.0);
  for (int i = 0; i < 8; i++) w[i] = 0.0;
  for (int i = 0; i < 8; i++) {
    if (h >= c[i] && h < c[i + 1]) {
      float t = (h - c[i]) / (c[i + 1] - c[i]);
      w[i] += 1.0 - t;
      w[(i + 1) % 8] += t;
    }
  }
}


// ---- masks: data texture rows (one per mask): [count, invert, amount, -] [15 local values in 4 texels] then per component
//      [kind, op, brush layer, -] [a] [b]; kinds 1 linear, 2 radial, 3 brush, 4 luminance range, 5 colour range.
uniform highp sampler2D uMaskData;
uniform int uMaskCount;
uniform highp sampler2DArray uBrush;
vec3 rgb2hsv(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn, h = 0.0;
  if (d > 1e-5) {
    if (mx == c.r) h = mod((c.g - c.b) / d, 6.0); else if (mx == c.g) h = (c.b - c.r) / d + 2.0; else h = (c.r - c.g) / d + 4.0;
  }
  return vec3(h * 60.0, mx > 0.0 ? d / mx : 0.0, mx);
}
float shapeVal(int kind, vec4 a, vec4 b, vec2 q, vec2 uv, float L, vec3 hsv, float layer) {
  if (kind == 1) { vec2 d = a.zw - a.xy; float t = dot(q - a.xy, d) / max(dot(d, d), 1e-8); return 1.0 - smoothstep(0.0, 1.0, t); }
  if (kind == 2) {
    vec2 p = q - a.xy; float an = radians(b.x), cs = cos(an), sn = sin(an);
    p = vec2(cs * p.x + sn * p.y, -sn * p.x + cs * p.y);
    float r = length(p / max(a.zw, vec2(1e-4)));
    return 1.0 - smoothstep(1.0 - max(b.y, 0.001), 1.0, r);
  }
  if (kind == 3) return texture(uBrush, vec3(uv, layer)).r;
  if (kind == 4) { float w = max(a.z, 0.001); return smoothstep(a.x - w, a.x, L) * (1.0 - smoothstep(a.y, a.y + w, L)); }
  if (kind == 5) {
    float hd = abs(mod(hsv.x - a.x + 540.0, 360.0) - 180.0);
    return (1.0 - smoothstep(a.y * 0.6, a.y, hd)) * smoothstep(a.z * 0.5, a.z + 0.05, hsv.y);
  }
  return 0.0;
}
void computeLocal(vec2 ip, vec3 src) {
  for (int j = 0; j < ${LOCAL_KEYS.length}; j++) LX[j] = 0.0;
  for (int i = 0; i < ${MAX_MASKS}; i++) MV[i] = 0.0;
  if (uMaskCount == 0) return;
  vec2 q = ip / max(uFull.x, uFull.y), uv = clamp(ip / uFull, 0.0, 1.0);
  vec3 lin = uLinearIn == 1 ? src * 1.46 : toLin(src);
  float L = perc(lum(lin));
  vec3 hsv = rgb2hsv(uLinearIn == 1 ? toSrgb(min(lin, 1.0)) : src);
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= uMaskCount) break;
    vec4 meta = texelFetch(uMaskData, ivec2(0, i), 0);
    int nc = int(meta.x);
    float m = 0.0;
    for (int c = 0; c < 4; c++) {
      if (c >= nc) break;
      vec4 cm = texelFetch(uMaskData, ivec2(5 + c * 3, i), 0);
      float v = shapeVal(int(cm.x), texelFetch(uMaskData, ivec2(6 + c * 3, i), 0), texelFetch(uMaskData, ivec2(7 + c * 3, i), 0), q, uv, L, hsv, cm.z);
      int op = int(cm.y + 0.5);
      if (c == 0) m = op == 1 ? 0.0 : v;
      else if (op == 0) m = max(m, v);
      else if (op == 1) m *= 1.0 - v;
      else m *= v;
    }
    if (meta.y > 0.5) m = 1.0 - m;
    m = clamp(m * meta.z, 0.0, 1.0);
    MV[i] = m;
    for (int t = 0; t < 4; t++) {
      vec4 l = texelFetch(uMaskData, ivec2(1 + t, i), 0);
      if (t * 4 + 0 < ${LOCAL_KEYS.length}) LX[t * 4 + 0] += m * l.x;
      if (t * 4 + 1 < ${LOCAL_KEYS.length}) LX[t * 4 + 1] += m * l.y;
      if (t * 4 + 2 < ${LOCAL_KEYS.length}) LX[t * 4 + 2] += m * l.z;
      if (t * 4 + 3 < ${LOCAL_KEYS.length}) LX[t * 4 + 3] += m * l.w;
    }
  }
}
void main() {
  vec2 ip = imagePx();
  computeLocal(ip, texture(uSrc, (ip - uSrcRect.xy) / uSrcRect.zw).rgb);
  vec2 ctr = uFull * 0.5;
  vec2 q = (ip - ctr) / (0.5 * length(uFull));
  float r2 = dot(q, q);
  float k = P_distortion / 100.0 * 0.06;
  vec2 base = ctr + (ip - ctr) * (1.0 + k * r2);
  float ca = P_chromatic / 100.0 * 0.0012 * r2;
  vec2 uvG = (base - uSrcRect.xy) / uSrcRect.zw;
  vec2 uvR = (ctr + (base - ctr) * (1.0 - ca) - uSrcRect.xy) / uSrcRect.zw;
  vec2 uvB = (ctr + (base - ctr) * (1.0 + ca) - uSrcRect.xy) / uSrcRect.zw;
  vec3 s = vec3(texture(uSrc, uvR).r, texture(uSrc, uvG).g, texture(uSrc, uvB).b);
  vec3 c = uLinearIn == 1 ? s : toLin(s);
  c *= 1.0 + P_vignetteCorrection / 100.0 * 0.8 * r2;

  // White balance and exposure (linear light)
  vec3 g = vec3(exp2(P_temperature / 100.0 * 0.6), exp2(-P_tint / 100.0 * 0.5), exp2(-P_temperature / 100.0 * 0.6));
  c *= g / lum(g);
  c *= exp2(P_exposure + uBase.x);

  // Tone: endpoints, shadows/highlights, contrast — on perceptual luma, applied as a ratio to keep hue
  float L = lum(c);
  float v = perc(L);
  float bp = -P_blacks / 100.0 * 0.08 + (uLinearIn == 1 ? 0.03 : 0.0), wp = 1.0 - P_whites / 100.0 * 0.15;
  v = (v - bp) / (wp - bp);
  float vc = clamp(v, 0.0, 1.0);
  v += P_shadows / 100.0 * 0.25 * vc * (1.0 - vc) * (1.0 - vc) * 6.75;
  v += P_highlights / 100.0 * 0.25 * vc * vc * (1.0 - vc) * 6.75;
  v = mix(v, shoulder(v), clamp(-P_highlights / 100.0, 0.0, 1.0));
  if (uLinearIn == 1) v = shoulder(v);
  v = sCurve(v, 1.0 + P_contrast / 100.0 * 0.7 + uBase.y);
  float nL = pow(max(v, 0.0), 2.2);
  c = L > 1e-6 ? c * (nL / L) : vec3(nL);

  // Display-referred colour work in sRGB-encoded values
  vec3 e = toSrgb(min(c, 1.0));
  if (uHasCurve == 1) {
    vec3 t = e * (255.0 / 256.0) + 0.5 / 256.0;
    e = vec3(texture(uCurve, vec2(t.r, 0.5)).r, texture(uCurve, vec2(t.g, 0.5)).g, texture(uCurve, vec2(t.b, 0.5)).b);
  }

  vec3 hsl = rgb2hsl(e);
  float w[8];
  bandWeights(hsl.x, w);
  float bandH[8] = float[8](P_hsl_red_h, P_hsl_orange_h, P_hsl_yellow_h, P_hsl_green_h, P_hsl_aqua_h, P_hsl_blue_h, P_hsl_purple_h, P_hsl_magenta_h);
  float bandS[8] = float[8](P_hsl_red_s, P_hsl_orange_s, P_hsl_yellow_s, P_hsl_green_s, P_hsl_aqua_s, P_hsl_blue_s, P_hsl_purple_s, P_hsl_magenta_s);
  float bandL[8] = float[8](P_hsl_red_l, P_hsl_orange_l, P_hsl_yellow_l, P_hsl_green_l, P_hsl_aqua_l, P_hsl_blue_l, P_hsl_purple_l, P_hsl_magenta_l);
  float dh = 0.0, ds = 0.0, dl = 0.0;
  for (int i = 0; i < 8; i++) { dh += w[i] * bandH[i]; ds += w[i] * bandS[i]; dl += w[i] * bandL[i]; }
  float colourful = smoothstep(0.02, 0.25, hsl.y);
  if (P_bw > 0.5) {
    float y = lum(e) + dl / 100.0 * 0.35 * hsl.y;
    e = vec3(clamp(y, 0.0, 1.0));
  } else {
    hsl.x = mod(hsl.x + dh / 100.0 * 30.0 * colourful + 360.0, 360.0);
    hsl.y = clamp(hsl.y * (1.0 + ds / 100.0 * colourful), 0.0, 1.0);
    hsl.z = clamp(hsl.z + dl / 100.0 * 0.25 * colourful * hsl.y, 0.0, 1.0);
    e = hsl2rgb(hsl);
  }

  // Colour grading: shadow / midtone / highlight tints, balance moves the split point
  float y = lum(e);
  // balance moves both split points; blending widens (soft overlap) or narrows (hard split) the transitions.
  // At the defaults (balance 0, blending 50) this is smoothstep(0, .55) for shadows and smoothstep(.45, 1) for highlights.
  float bal = P_gradeBalance / 100.0 * 0.3;
  float hw = max(0.02, 0.275 * P_gradeBlending / 50.0);
  float sh = 1.0 - smoothstep(0.275 + bal - hw, 0.275 + bal + hw, y);
  float hi = smoothstep(0.725 + bal - hw, 0.725 + bal + hw, y);
  float mid = clamp(1.0 - sh - hi, 0.0, 1.0);
  vec3 tint = (hueColor(P_gradeShadowHue) - 0.5) * (P_gradeShadowSat / 100.0) * sh
            + (hueColor(P_gradeMidHue) - 0.5) * (P_gradeMidSat / 100.0) * mid
            + (hueColor(P_gradeHighHue) - 0.5) * (P_gradeHighSat / 100.0) * hi
            + (hueColor(P_gradeGlobalHue) - 0.5) * (P_gradeGlobalSat / 100.0) * 0.6;
  e = clamp(e + tint * 0.3, 0.0, 1.0);
  float dlum = (P_gradeShadowLum * sh + P_gradeMidLum * mid + P_gradeHighLum * hi + P_gradeGlobalLum * 0.8) / 100.0 * 0.15;
  e = clamp(e + dlum, 0.0, 1.0);

  if (uLutAmt > 0.0) {
    vec3 t = e * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize;
    e = mix(e, texture(uLut, t).rgb, uLutAmt);
  }

  if (P_bw < 0.5) {
    float mx = max(e.r, max(e.g, e.b)), mn = min(e.r, min(e.g, e.b));
    float sat = mx > 1e-5 ? (mx - mn) / mx : 0.0;
    float amount = P_saturation / 100.0 + P_vibrance / 100.0 * (1.0 - sat);
    float yy = lum(e);
    e = clamp(mix(vec3(yy), e, 1.0 + amount), 0.0, 1.0);
  }

  // Keep highlight headroom above 1.0 from the tone stage
  vec3 lin = toLin(e);
  if (max(c.r, max(c.g, c.b)) > 1.0) lin = max(lin, c * (lum(lin) / max(lum(min(c, 1.0)), 1e-5)));
  outColor = vec4(lin, perc(lum(lin)));
}`;

export const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uIn;
uniform vec2 uInSize;
uniform vec2 uOutSize;
uniform vec2 uDir;    // (1,0) or (0,1)
uniform float uSigma; // in input texels
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uOutSize;
  vec2 texel = uDir / uInSize;
  float radius = ceil(2.5 * uSigma);
  float stepSize = max(1.0, radius / 24.0);
  vec4 acc = texture(uIn, uv);
  float wsum = 1.0;
  for (float i = stepSize; i <= radius; i += stepSize) {
    float wgt = exp(-(i * i) / (2.0 * uSigma * uSigma));
    acc += (texture(uIn, uv + texel * i) + texture(uIn, uv - texel * i)) * wgt;
    wsum += 2.0 * wgt;
  }
  outColor = acc / wsum;
}`;

export const FINISH = `#version 300 es
${COMMON}
uniform sampler2D uA;  // develop output
uniform sampler2D uS;  // small blur (σ = sharpen radius)
uniform sampler2D uM;  // medium blur, ½ resolution
uniform sampler2D uL;  // large blur, ¼ resolution
uniform int uOriginal;
uniform sampler2D uOrig;
uniform vec4 uSrcRect;
uniform int uLinearIn;
uniform int uClip;
uniform int uEncode;   // 1 = write sRGB-encoded 8-bit output
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}


// ---- masks: data texture rows (one per mask): [count, invert, amount, -] [15 local values in 4 texels] then per component
//      [kind, op, brush layer, -] [a] [b]; kinds 1 linear, 2 radial, 3 brush, 4 luminance range, 5 colour range.
uniform highp sampler2D uMaskData;
uniform int uMaskCount;
uniform highp sampler2DArray uBrush;
vec3 rgb2hsv(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn, h = 0.0;
  if (d > 1e-5) {
    if (mx == c.r) h = mod((c.g - c.b) / d, 6.0); else if (mx == c.g) h = (c.b - c.r) / d + 2.0; else h = (c.r - c.g) / d + 4.0;
  }
  return vec3(h * 60.0, mx > 0.0 ? d / mx : 0.0, mx);
}
float shapeVal(int kind, vec4 a, vec4 b, vec2 q, vec2 uv, float L, vec3 hsv, float layer) {
  if (kind == 1) { vec2 d = a.zw - a.xy; float t = dot(q - a.xy, d) / max(dot(d, d), 1e-8); return 1.0 - smoothstep(0.0, 1.0, t); }
  if (kind == 2) {
    vec2 p = q - a.xy; float an = radians(b.x), cs = cos(an), sn = sin(an);
    p = vec2(cs * p.x + sn * p.y, -sn * p.x + cs * p.y);
    float r = length(p / max(a.zw, vec2(1e-4)));
    return 1.0 - smoothstep(1.0 - max(b.y, 0.001), 1.0, r);
  }
  if (kind == 3) return texture(uBrush, vec3(uv, layer)).r;
  if (kind == 4) { float w = max(a.z, 0.001); return smoothstep(a.x - w, a.x, L) * (1.0 - smoothstep(a.y, a.y + w, L)); }
  if (kind == 5) {
    float hd = abs(mod(hsv.x - a.x + 540.0, 360.0) - 180.0);
    return (1.0 - smoothstep(a.y * 0.6, a.y, hd)) * smoothstep(a.z * 0.5, a.z + 0.05, hsv.y);
  }
  return 0.0;
}
void computeLocal(vec2 ip, vec3 src) {
  for (int j = 0; j < ${LOCAL_KEYS.length}; j++) LX[j] = 0.0;
  for (int i = 0; i < ${MAX_MASKS}; i++) MV[i] = 0.0;
  if (uMaskCount == 0) return;
  vec2 q = ip / max(uFull.x, uFull.y), uv = clamp(ip / uFull, 0.0, 1.0);
  vec3 lin = uLinearIn == 1 ? src * 1.46 : toLin(src);
  float L = perc(lum(lin));
  vec3 hsv = rgb2hsv(uLinearIn == 1 ? toSrgb(min(lin, 1.0)) : src);
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= uMaskCount) break;
    vec4 meta = texelFetch(uMaskData, ivec2(0, i), 0);
    int nc = int(meta.x);
    float m = 0.0;
    for (int c = 0; c < 4; c++) {
      if (c >= nc) break;
      vec4 cm = texelFetch(uMaskData, ivec2(5 + c * 3, i), 0);
      float v = shapeVal(int(cm.x), texelFetch(uMaskData, ivec2(6 + c * 3, i), 0), texelFetch(uMaskData, ivec2(7 + c * 3, i), 0), q, uv, L, hsv, cm.z);
      int op = int(cm.y + 0.5);
      if (c == 0) m = op == 1 ? 0.0 : v;
      else if (op == 0) m = max(m, v);
      else if (op == 1) m *= 1.0 - v;
      else m *= v;
    }
    if (meta.y > 0.5) m = 1.0 - m;
    m = clamp(m * meta.z, 0.0, 1.0);
    MV[i] = m;
    for (int t = 0; t < 4; t++) {
      vec4 l = texelFetch(uMaskData, ivec2(1 + t, i), 0);
      if (t * 4 + 0 < ${LOCAL_KEYS.length}) LX[t * 4 + 0] += m * l.x;
      if (t * 4 + 1 < ${LOCAL_KEYS.length}) LX[t * 4 + 1] += m * l.y;
      if (t * 4 + 2 < ${LOCAL_KEYS.length}) LX[t * 4 + 2] += m * l.z;
      if (t * 4 + 3 < ${LOCAL_KEYS.length}) LX[t * 4 + 3] += m * l.w;
    }
  }
}
uniform int uShowMask;
uniform mat3 uCropM; // image px → crop frame, −1…1
void main() {
  vec2 ip = imagePx();
  vec2 tuv = gl_FragCoord.xy / uTile.zw;
  if (uOriginal == 1) {
    vec2 suv = (ip - uSrcRect.xy) / uSrcRect.zw;
    vec3 o = texture(uOrig, suv).rgb;
    outColor = vec4(uLinearIn == 1 ? toSrgb(min(o * 1.4, 1.0)) : o, 1.0);
    return;
  }
  computeLocal(ip, texture(uOrig, (ip - uSrcRect.xy) / uSrcRect.zw).rgb);
  vec4 A = texture(uA, tuv);
  vec4 S = texture(uS, tuv);
  vec4 M = texture(uM, tuv);
  vec4 Lb = texture(uL, tuv);
  vec3 c = A.rgb;
  float v0 = A.a, v = v0;

  // Colour noise: take chroma from the medium blur, keep this pixel's luma
  if (P_colorNoise > 0.0) {
    vec3 ga = toSrgb(c), gm = toSrgb(M.rgb);
    vec3 mixed = gm - lum(gm) + lum(ga);
    c = toLin(clamp(mix(ga, mixed, P_colorNoise / 100.0), 0.0, 1.0)) + max(c - 1.0, 0.0);
  }
  // Luminance noise: edge-aware blend towards the small blur
  float d = v - S.a;
  v = mix(v, S.a, P_noise / 100.0 * 0.9 * (1.0 - smoothstep(0.015, 0.1, abs(d))));
  // Texture (mid frequencies) and clarity (large-scale local contrast, midtones only)
  float mt = clamp(1.0 - pow(2.0 * v - 1.0, 2.0), 0.0, 1.0);
  v += P_texture / 100.0 * 0.7 * (S.a - M.a) * (0.4 + 0.6 * mt);
  v += P_clarity / 100.0 * 0.9 * (v - Lb.a) * mt;
  // Dehaze
  float dz = P_dehaze / 100.0, satK = 1.0;
  if (dz > 0.0) { v += dz * 0.6 * (v - Lb.a); v = (v - 0.08 * dz) / (1.0 - 0.08 * dz); satK = 1.0 + 0.3 * dz; }
  else if (dz < 0.0) { v = mix(v, 0.55 + (Lb.a - 0.55) * 0.5, -dz * 0.5); satK = 1.0 + 0.5 * dz; }
  // Sharpening with optional edge masking
  float edge = abs(S.a - M.a);
  float mask = P_sharpenMasking > 0.0 ? smoothstep(P_sharpenMasking / 100.0 * 0.04, P_sharpenMasking / 100.0 * 0.04 + 0.02, edge) : 1.0;
  v += P_sharpen / 150.0 * 1.6 * (v - S.a) * mask;

  float L0 = pow(max(v0, 0.0), 2.2), L1 = pow(max(v, 0.0), 2.2);
  c = L0 > 1e-6 ? c * (L1 / L0) : vec3(L1);
  float yl = lum(c);
  c = max(mix(vec3(yl), c, satK), 0.0);

  // Post-crop vignette (elliptical, follows the shape of the crop)
  vec2 q = (uCropM * vec3(ip, 1.0)).xy;
  float rd = length(q) / 1.4142;
  float mid = mix(0.15, 0.95, P_vignetteMidpoint / 100.0);
  float feather = mix(0.02, 0.6, P_vignetteFeather / 100.0);
  float vm = smoothstep(mid - feather * 0.5, mid + feather * 0.5, rd);
  float vg = P_vignette / 100.0;
  if (vg < 0.0) c *= pow(1.0 + vg * vm, 2.2);
  else c = mix(c, vec3(1.0), vg * vm * 0.8);

  vec3 outc = toSrgb(min(c, 1.0));
  // Film grain in image coordinates, so preview and export match
  if (P_grain > 0.0) {
    float cell = mix(0.6, 4.0, P_grainSize / 100.0) * uScale;
    vec2 gp = ip / max(cell, 0.3);
    float n = vnoise(gp) * 0.65 + vnoise(gp * 2.13 + 17.0) * 0.35 * (P_grainRoughness / 100.0 + 0.3);
    outc += (n - 0.5) * P_grain / 100.0 * 0.16 * (1.0 - 0.5 * lum(outc));
  }
  if (uClip == 1) {
    if (max(c.r, max(c.g, c.b)) >= 0.999) { outColor = vec4(1.0, 0.35, 0.24, 1.0); return; }
    if (max(c.r, max(c.g, c.b)) <= 0.0015) { outColor = vec4(0.42, 0.30, 1.0, 1.0); return; }
  }
  if (uShowMask >= 0 && uShowMask < ${MAX_MASKS}) outc = mix(outc, vec3(1.0, 0.18, 0.2), MV[uShowMask] * 0.55);
  outColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
}`;

// 4. geometry – orientation, straighten and crop: samples the finished image (a render target, image top row last)
//    through an affine map from output pixels to image pixels. Outside the image: dark grey.
export const GEO = `#version 300 es
precision highp float;
uniform sampler2D uIn;
uniform vec2 uInSize;
uniform vec2 uOutSize;
uniform mat3 uM;
out vec4 outColor;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uOutSize.y - gl_FragCoord.y);
  vec2 s = (uM * vec3(p, 1.0)).xy;
  if (s.x < -0.5 || s.y < -0.5 || s.x > uInSize.x + 0.5 || s.y > uInSize.y + 0.5) { outColor = vec4(0.07, 0.07, 0.08, 1.0); return; }
  outColor = vec4(texture(uIn, vec2(s.x / uInSize.x, 1.0 - s.y / uInSize.y)).rgb, 1.0);
}`;

/** Retouch passes: draws a texture region into a rectangle (clip space); used to copy the source, place removal patches
 *  and read back crops. Mode 0 copies, 1 decodes sRGB (patch onto linear RAW data), 2 encodes sRGB (linear → 8-bit). */
export const RECT_VERT = `#version 300 es
in vec2 aPos;
uniform vec4 uRect;
out vec2 vUV;
void main() { vec2 t = aPos * 0.5 + 0.5; vUV = t; gl_Position = vec4(mix(uRect.xy, uRect.zw, t), 0.0, 1.0); }`;
export const RECT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec4 uUV;
uniform int uMode;
in vec2 vUV;
out vec4 outColor;
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec4 c = texture(uTex, uUV.xy + vUV * uUV.zw);
  if (uMode == 1) c.rgb = toLin(c.rgb); else if (uMode == 2) c.rgb = toSrgb(c.rgb);
  outColor = c;
}`;
