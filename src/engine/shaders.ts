// GLSL for the basic develop chain. Works in linear light; tone controls act on a perceptual luminance value
// and are applied as a ratio so hue is preserved. tests/e2e.py checks the output on known pixel values.
export const VERT = `#version 300 es
in vec2 aPos;
uniform float uFlip;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, mix(0.5 - 0.5 * aPos.y, 0.5 + 0.5 * aPos.y, uFlip));
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uExposure, uContrast, uHigh, uShadow, uWhite, uBlack, uTemp, uTint, uVib, uSat;
uniform int uOriginal;
uniform int uClip;
in vec2 vUv;
out vec4 outColor;

vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float sCurve(float v, float k) {
  const float p = 0.46;
  if (v <= 0.0) return v;
  if (v < p) return p * pow(v / p, k);
  if (v < 1.0) return 1.0 - (1.0 - p) * pow((1.0 - v) / (1.0 - p), k);
  return v;
}
float shoulder(float v) {
  const float k = 0.8;
  return v < k ? v : k + (1.0 - k) * tanh((v - k) / (1.0 - k));
}

void main() {
  vec4 src = texture(uTex, vUv);
  if (uOriginal == 1) { outColor = vec4(src.rgb, 1.0); return; }
  vec3 c = toLin(src.rgb);

  vec3 g = vec3(exp2(uTemp * 0.6), exp2(-uTint * 0.5), exp2(-uTemp * 0.6));
  c *= g / lum(g);
  c *= exp2(uExposure);

  float L = lum(c);
  float v = pow(max(L, 0.0), 1.0 / 2.2);
  float bp = -uBlack * 0.08;
  float wp = 1.0 - uWhite * 0.15;
  v = (v - bp) / (wp - bp);
  float vc = clamp(v, 0.0, 1.0);
  v += uShadow * 0.25 * vc * (1.0 - vc) * (1.0 - vc) * 6.75;
  v += uHigh * 0.25 * vc * vc * (1.0 - vc) * 6.75;
  v = mix(v, shoulder(v), clamp(-uHigh, 0.0, 1.0));
  v = sCurve(v, 1.0 + uContrast * 0.7);
  float nL = pow(max(v, 0.0), 2.2);
  c = L > 1e-6 ? c * (nL / L) : vec3(nL);

  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float s = mx > 1e-6 ? (mx - mn) / mx : 0.0;
  float amount = uSat + uVib * (1.0 - s);
  float y = lum(c);
  c = max(mix(vec3(y), c, 1.0 + amount), 0.0);

  if (uClip == 1) {
    if (max(c.r, max(c.g, c.b)) >= 0.999) { outColor = vec4(1.0, 0.35, 0.24, 1.0); return; }
    if (max(c.r, max(c.g, c.b)) <= 0.0015) { outColor = vec4(0.42, 0.30, 1.0, 1.0); return; }
  }
  outColor = vec4(toSrgb(min(c, 1.0)), 1.0);
}`;
