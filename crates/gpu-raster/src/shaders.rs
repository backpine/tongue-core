//! GLSL ES 3.20 sources. The draw shader evaluates, per pixel, the same coverage and paint
//! functions as crates/raster (rrect.rs, paint.rs, path.rs, image.rs, render.rs), and the
//! output shaders do output.rs's dither and BT.709 conversion. Pixel (x, y) of a target is GL
//! window position (x, y): rows are never flipped, so readbacks come out top row first.

/// Quads over instance boxes. Instance attributes: box (x0 y0 x1 y1, target pixels) and info
/// (kind, parameter offset, clip offset, clip count).
pub const QUAD_VS: &str = r#"#version 320 es
layout(location = 0) in ivec4 aBox;
layout(location = 1) in ivec4 aInfo;
layout(location = 2) in ivec4 aExtra;
uniform vec2 uOrigin;
uniform vec2 uSize;
flat out ivec4 vInfo;
void main() {
  int v = gl_VertexID;
  vec2 c = vec2((v == 1 || v == 3 || v == 4) ? 1.0 : 0.0, (v == 2 || v == 4 || v == 5) ? 1.0 : 0.0);
  vec2 p = mix(vec2(aBox.xy), vec2(aBox.zw), c);
  // Depth is the sequence number: later draws are nearer (see render.rs, covers).
  gl_Position = vec4((p - uOrigin) / uSize * 2.0 - 1.0, float(aExtra.x) / 1048576.0 * 2.0 - 1.0, 1.0);
  vInfo = aInfo;
}
"#;

/// A quad over the whole viewport (for blur and output passes).
pub const FULL_VS: &str = r#"#version 320 es
void main() {
  int v = gl_VertexID;
  vec2 c = vec2((v == 1 || v == 3 || v == 4) ? 1.0 : 0.0, (v == 2 || v == 4 || v == 5) ? 1.0 : 0.0);
  gl_Position = vec4(c * 2.0 - 1.0, 0.0, 1.0);
}
"#;

const COMMON: &str = r#"
precision highp float;
precision highp int;
layout(std430, binding = 0) readonly buffer Params { vec4 P[]; };

// BEGIN geometry
vec2 applyInv(vec4 i0, vec4 i1, vec2 p) { return vec2(i0.x * p.x + i0.z * p.y + i1.x, i0.y * p.x + i0.w * p.y + i1.y); }

float sdRR(vec4 g, vec4 r, vec2 p) {
  float dx = p.x - g.x;
  float dy = p.y - g.y;
  float rr = dx > 0.0 ? (dy > 0.0 ? r.z : r.y) : (dy > 0.0 ? r.w : r.x);
  float qx = abs(dx) - g.z + rr;
  float qy = abs(dy) - g.w + rr;
  float ox = max(qx, 0.0);
  float oy = max(qy, 0.0);
  return sqrt(ox * ox + oy * oy) + min(max(qx, qy), 0.0) - rr;
}

bool surelyInside(vec4 g, vec4 r, vec2 p, float margin) {
  float dx = abs(p.x - g.x);
  float dy = abs(p.y - g.y);
  float rm = max(max(r.x, r.y), max(r.z, r.w));
  return (dx <= g.z - margin && dy <= g.w - margin - rm) || (dx <= g.z - margin - rm && dy <= g.w - margin);
}

float clamp01(float v) { return v > 0.0 ? (v < 1.0 ? v : 1.0) : 0.0; }

float rrCov(vec4 g, vec4 r, vec2 lp, float scale, float px) {
  if (surelyInside(g, r, lp, px)) return 1.0;
  return clamp01(0.5 - sdRR(g, r, lp) * scale);
}

/// Clip stack: 4 vec4 per clip (inverse transform ×2, geometry, radii).
float clipCov(int o, int n, vec2 p) {
  float c = 1.0;
  for (int i = 0; i < n; i++) {
    int q = o + i * 4;
    vec2 lp = applyInv(P[q], P[q + 1], p);
    c *= clamp01(0.5 - sdRR(P[q + 2], P[q + 3], lp) * P[q + 1].z);
    if (c <= 0.0) return 0.0;
  }
  return c;
}
// END geometry
"#;

pub fn draw_fs() -> String {
    format!(
        "#version 320 es\n{COMMON}{}",
        r#"
layout(std430, binding = 1) readonly buffer Segs { vec4 S[]; };
uniform highp usampler2D uImage;
uniform highp sampler2D uLayer;
uniform highp sampler2D uBackdrop;
uniform vec2 uOrigin;
flat in ivec4 vInfo;
out vec4 outColor;
layout(early_fragment_tests) in;

// BEGIN paint
float expD(float x) {
  if (x > 88.0) return 1e38;
  if (x < -87.0) return 0.0;
  float n = floor(x * 1.442695 + 0.5);
  float r = x - n * 0.69314575 - n * 1.4286068e-6;
  float p = 1.0 + r * (1.0 + r * (0.5 + r * (1.0 / 6.0 + r * (1.0 / 24.0 + r * (1.0 / 120.0 + r * (1.0 / 720.0))))));
  return p * exp2(n);
}

float erfD(float x) {
  float s = x < 0.0 ? -1.0 : 1.0;
  float a = abs(x);
  float t = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a;
  float t2 = t * t;
  return s - s / (t2 * t2);
}

float gaussianD(float x, float sigma) { return expD(-(x * x) / (2.0 * sigma * sigma)) * 0.3989423 / sigma; }

float shadowX(float x, float y, float sigma, float corner, float hx, float hy) {
  float delta = min(hy - corner - abs(y), 0.0);
  float curved = hx - corner + sqrt(max(corner * corner - delta * delta, 0.0));
  float k = 0.70710677 / sigma;
  return 0.5 * (erfD((x + curved) * k) - erfD((x - curved) * k));
}

float shadowFull(vec2 l, vec4 g, float corner, float sigma, int samples) {
  float x = l.x - g.x;
  float y = l.y - g.y;
  float span = 3.0 * sigma;
  float low = y - g.w;
  float high = y + g.w;
  float start = min(max(-span, low), high);
  float end = min(max(span, low), high);
  float step = (end - start) / float(samples);
  float v = 0.0;
  float yy = start + step * 0.5;
  for (int i = 0; i < samples; i++) {
    v += shadowX(x, y - yy, sigma, corner, g.z, g.w) * gaussianD(yy, sigma) * step;
    yy += step;
  }
  return v;
}

float axisD(float t, float h, float sigma) {
  float k = 0.70710677 / sigma;
  return 0.5 * (erfD((t + h) * k) - erfD((t - h) * k));
}

float stopAt(int p, int k) { return P[p + 3 + k / 4][k % 4]; }

vec4 ramp(int p, int n, float t) {
  if (!(t > stopAt(p, 0))) return P[p + 7];
  for (int k = 0; k < n - 1; k++) {
    float a = stopAt(p, k);
    float b = stopAt(p, k + 1);
    if (t <= b) {
      float span = b - a;
      float kk = span > 1e-9 ? (t - a) / span : 1.0;
      return P[p + 7 + k] + (P[p + 7 + k + 1] - P[p + 7 + k]) * kk;
    }
  }
  return P[p + 7 + n - 1];
}

/// The same noise as crates/raster/src/paint.rs, on integers and highp floats.
float noiseHash(int ix, int iy) {
  uint h = uint(ix) * 0x27D4EB2Du ^ uint(iy) * 0x165667B1u;
  h ^= h >> 15;
  h *= 0x2C1B3C6Du;
  h ^= h >> 12;
  h *= 0x297A2D39u;
  h ^= h >> 15;
  return float(h & 0x00FFFFFFu) / 16777215.0;
}

float noiseValue(vec2 q) {
  vec2 f = floor(q);
  ivec2 i = ivec2(f);
  vec2 t = q - f;
  vec2 u = t * t * (3.0 - 2.0 * t);
  float top = mix(noiseHash(i.x, i.y), noiseHash(i.x + 1, i.y), u.x);
  float bot = mix(noiseHash(i.x, i.y + 1), noiseHash(i.x + 1, i.y + 1), u.x);
  return mix(top, bot, u.y);
}

float noiseAt(vec2 q, bool ridged) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    float v = noiseValue(q);
    if (ridged) v = 1.0 - abs(2.0 * v - 1.0);
    sum += v * amp;
    amp *= 0.5;
    q = q * 2.02 + vec2(17.3, 9.1);
  }
  return clamp((sum - (ridged ? 0.62 : 0.484)) * 2.4 + 0.5, 0.0, 1.0);
}

/// Paint record: (kind, stops, lut, _), geometry, extra, 4 vec4 of stop offsets, the colors. For
/// noise: (3, ridged, band, _), (1/size, threshold, soft, _), the color.
vec4 paintAt(int p, vec2 lp) {
  vec4 h = P[p];
  int kind = int(h.x);
  if (kind == 0) return P[p + 1];
  if (kind == 3) {
    vec4 n = P[p + 1];
    float v = noiseAt(lp * n.x, h.y > 0.5);
    float k;
    if (h.z > 0.5) {
      float d = max(1.0 - abs((v - n.y) / n.z), 0.0);
      k = d * d;
    } else {
      k = 1.0 - smoothstep(n.y - n.z, n.y + n.z, v);
    }
    return P[p + 2] * k;
  }
  vec4 g = P[p + 1];
  float t;
  if (kind == 1) {
    t = ((lp.x - g.x) * g.z + (lp.y - g.y) * g.w) * P[p + 2].x;
  } else {
    float u = (lp.x - g.x) * g.z;
    float v = (lp.y - g.y) * g.w;
    t = sqrt(u * u + v * v);
  }
  if (h.z > 0.5) {
    // fill_rrect reads a 1024-entry table of the ramp
    t = t > 0.0 ? min(t, 1.0) : 0.0;
    t = floor(t * 1023.0 + 0.5) / 1023.0;
  }
  return ramp(p, int(h.y), t);
}

/// Exact area of pixel square `pix` (top-left) to the right of one edge, times its winding.
float G(float t) { return t < 0.0 ? 0.0 : (t < 1.0 ? 0.5 * t * t : t - 0.5); }
float edgeArea(vec4 s, vec2 pix) {
  if (s.y == s.w) return 0.0;
  float dir = 1.0;
  vec2 a = s.xy;
  vec2 b = s.zw;
  if (s.y > s.w) { dir = -1.0; a = s.zw; b = s.xy; }
  float top = max(a.y, pix.y);
  float bot = min(b.y, pix.y + 1.0);
  if (top >= bot) return 0.0;
  float dxdy = (b.x - a.x) / (b.y - a.y);
  float u = pix.x + 1.0 - (a.x + (top - a.y) * dxdy);
  float v = pix.x + 1.0 - (a.x + (bot - a.y) * dxdy);
  float avg = abs(v - u) < 1e-5 ? clamp01(0.5 * (u + v)) : (G(v) - G(u)) / (v - u);
  return dir * (bot - top) * avg;
}

vec4 texel(ivec2 q, int level, ivec2 size) {
  ivec2 c = clamp(q, ivec2(0), size - 1);
  return vec4(texelFetch(uImage, c, level));
}

float keepT(float t, float lo, float hi) { return hi - lo > 1.0 ? min(max(t, lo + 0.5), hi - 0.5) : 0.5 * (lo + hi); }

vec4 imageSample(int level, float u, float v, vec4 lohi) {
  ivec2 size = textureSize(uImage, level);
  float fx = keepT(u, lohi.x, lohi.z) - 0.5;
  float fy = keepT(v, lohi.y, lohi.w) - 0.5;
  float ix = floor(fx);
  float iy = floor(fy);
  float tx = fx - ix;
  float ty = fy - iy;
  ivec2 i = ivec2(int(ix), int(iy));
  vec4 a = texel(i, level, size);
  vec4 b = texel(i + ivec2(1, 0), level, size);
  vec4 c = texel(i + ivec2(0, 1), level, size);
  vec4 d = texel(i + ivec2(1, 1), level, size);
  vec4 top = a + (b - a) * tx;
  vec4 bot = c + (d - c) * tx;
  return (top + (bot - top) * ty) * (1.0 / 255.0);
}

/// A layer pixel, transparent outside its surface rect (sr, in layer pixels).
vec4 layerTexel(ivec2 q, vec4 sr) {
  if (float(q.x) < sr.x || float(q.y) < sr.y || float(q.x) >= sr.z || float(q.y) >= sr.w) return vec4(0.0);
  return texelFetch(uLayer, q - ivec2(sr.xy), 0);
}

vec4 layerSample(vec2 p, vec4 sr) {
  vec2 f = p - 0.5;
  vec2 i = floor(f);
  vec2 t = f - i;
  ivec2 q = ivec2(i);
  vec4 top = mix(layerTexel(q, sr), layerTexel(q + ivec2(1, 0), sr), t.x);
  vec4 bot = mix(layerTexel(q + ivec2(0, 1), sr), layerTexel(q + ivec2(1, 1), sr), t.x);
  return mix(top, bot, t.y);
}

/// fx: (filtered, contrast, hue cos, hue sin).
vec4 filterC(vec4 c, float br, float sat, vec4 fx) {
  float hc = fx.z;
  float hs = fx.w;
  if (sat == 1.0 && fx.y == 1.0 && hc == 1.0 && hs == 0.0) return c * vec4(br, br, br, 1.0);
  vec3 rgb = c.rgb * br;
  if (fx.y != 1.0) rgb = (rgb - 0.5 * c.a) * fx.y + 0.5 * c.a;
  if (sat != 1.0) {
    float l = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    rgb = l + (rgb - l) * sat;
  }
  if (hc != 1.0 || hs != 0.0) {
    rgb = vec3(
      rgb.r * (0.213 + hc * 0.787 - hs * 0.213) + rgb.g * (0.715 - hc * 0.715 - hs * 0.715) + rgb.b * (0.072 - hc * 0.072 + hs * 0.928),
      rgb.r * (0.213 - hc * 0.213 + hs * 0.143) + rgb.g * (0.715 + hc * 0.285 + hs * 0.140) + rgb.b * (0.072 - hc * 0.072 - hs * 0.283),
      rgb.r * (0.213 - hc * 0.213 - hs * 0.787) + rgb.g * (0.715 - hc * 0.715 + hs * 0.715) + rgb.b * (0.072 + hc * 0.928 + hs * 0.072));
  }
  return vec4(min(max(rgb, 0.0), c.a), c.a);
}

float screenCh(float a, float b) { return a + b - a * b; }

/// A blend mode's function of one straight-alpha channel (backdrop, source).
float blendCh(int mode, float cb, float cs) {
  if (mode == 1) return cb * cs;
  if (mode == 2) return screenCh(cb, cs);
  if (mode == 3) return cb <= 0.5 ? cs * (2.0 * cb) : screenCh(cs, 2.0 * cb - 1.0);
  if (mode == 4) {
    if (cs <= 0.5) return cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
    float d = cb <= 0.25 ? ((16.0 * cb - 12.0) * cb + 4.0) * cb : sqrt(cb);
    return cb + (2.0 * cs - 1.0) * (d - cb);
  }
  if (cb <= 0.0) return 0.0;
  if (cs >= 1.0) return 1.0;
  return min(cb / (1.0 - cs), 1.0);
}

/// What to write for a blend mode so that premultiplied "over" gives the mode's result. Linear in
/// the source's coverage, so the coverage can still scale it afterwards.
vec4 blended(vec4 s, int mode) {
  vec4 d = texelFetch(uBackdrop, ivec2(gl_FragCoord.xy), 0);
  float sa = s.a;
  float da = d.a;
  vec3 cb = da > 0.0 ? d.rgb / da : vec3(0.0);
  vec3 cs = sa > 0.0 ? s.rgb / sa : vec3(0.0);
  vec3 b = vec3(blendCh(mode, cb.r, cs.r), blendCh(mode, cb.g, cs.g), blendCh(mode, cb.b, cs.b));
  return vec4(s.rgb * (1.0 - da) + sa * da * b, sa);
}

// END paint
void main() {
// BEGIN draw
  vec2 p = gl_FragCoord.xy + uOrigin;
  int kind = vInfo.x;
  int o = vInfo.y;
  float cov = 0.0;
  vec4 color = vec4(0.0);
  if (kind == 0 || kind == 1) {
    vec4 i0 = P[o];
    vec4 i1 = P[o + 1];
    vec2 l = applyInv(i0, i1, p);
    cov = rrCov(P[o + 2], P[o + 3], l, i1.z, i1.w);
    int paint = o + 4;
    if (kind == 1) {
      if (P[o + 6].x > 0.5) cov -= rrCov(P[o + 4], P[o + 5], l, i1.z, i1.w);
      paint = o + 7;
    }
    color = paintAt(paint, l);
  } else if (kind == 2) {
    vec2 l = applyInv(P[o], P[o + 1], p);
    vec4 g = P[o + 2];
    vec4 s = P[o + 3];
    float v;
    if (s.z > 0.5) {
      vec4 z = P[o + 5];
      if (abs(l.y - g.y) >= z.y && abs(l.x - g.x) >= z.x) v = shadowFull(l, g, s.x, s.y, 8);
      else v = axisD(l.x - g.x, g.z, s.y) * axisD(l.y - g.y, g.w, s.y);
    } else {
      v = sdRR(g, P[o + 6], l) < -s.w ? 1.0 : shadowFull(l, g, s.x, s.y, 4);
    }
    if (v <= 1e-4) discard;
    cov = min(v, 1.0);
    color = P[o + 4];
  } else if (kind == 3) {
    vec4 h = P[o + 2];
    int start = int(h.x);
    int n = int(h.y);
    vec2 pix = floor(p);
    float acc = 0.0;
    for (int i = 0; i < n; i++) acc += edgeArea(S[start + i], pix);
    if (h.z > 0.5) {
      float m = abs(acc) - 2.0 * floor(abs(acc) * 0.5);
      cov = m > 1.0 ? 2.0 - m : m;
    } else {
      cov = min(abs(acc), 1.0);
    }
    if (cov <= 0.0) discard;
    if (h.w > 0.5) cov = cov * (1.3 - 0.3 * cov);
    color = paintAt(o + 3, applyInv(P[o], P[o + 1], p));
  } else if (kind == 4) {
    vec4 i1 = P[o + 1];
    vec2 l = applyInv(P[o], i1, p);
    cov = rrCov(P[o + 2], P[o + 3], l, i1.z, i1.w);
    if (cov <= 0.0) discard;
    vec4 m = P[o + 4];
    vec4 e = P[o + 6];
    color = imageSample(int(e.x), m.z + l.x * m.x, m.w + l.y * m.y, P[o + 5]);
    if (e.y < 1.0) color *= e.y;
  } else if (kind == 5) {
    vec4 h = P[o];
    vec4 sr = P[o + 1];
    vec4 s = h.x == 1.0 ? layerTexel(ivec2(floor(p)), sr) : layerSample(p * h.x, sr);
    if (s.r <= 0.0 && s.g <= 0.0 && s.b <= 0.0 && s.a <= 0.0) discard;
    if (P[o + 2].x > 0.5) s = filterC(s, h.z, h.w, P[o + 2]);
    if (P[o + 3].x > 0.5) s = blended(s, int(P[o + 3].x));
    cov = h.y;
    color = s;
  } else if (kind == 7) {
    // A mask: nothing is discarded, because the parent's pixels are multiplied everywhere.
    float a = layerTexel(ivec2(floor(p)), P[o]).a;
    outColor = vec4(P[o + 1].x > 0.5 ? 1.0 - a : a);
    return;
  } else if (kind == 6) {
    vec4 h = P[o];
    vec4 sr = P[o + 1];
    vec4 m0 = P[o + 2];
    vec4 m1 = P[o + 3];
    vec4 m2 = P[o + 4];
    vec4 b = P[o + 5];
    float w = m1.z * p.x + m1.w * p.y + m2.x;
    if (!(w > 1e-6)) discard;
    vec2 q = vec2(m0.x * p.x + m0.y * p.y + m0.z, m0.w * p.x + m1.x * p.y + m1.y) / w;
    vec2 u = q - 0.5;
    if (u.x < b.x || u.x > b.z || u.y < b.y || u.y > b.w) discard;
    vec4 s = layerSample(q, sr);
    if (s.r <= 0.0 && s.g <= 0.0 && s.b <= 0.0 && s.a <= 0.0) discard;
    if (P[o + 6].x > 0.5) s = filterC(s, h.z, h.w, P[o + 6]);
    if (P[o + 7].x > 0.5) s = blended(s, int(P[o + 7].x));
    cov = h.y;
    color = s;
  }
  if (cov <= 0.0) discard;
  if (vInfo.w > 0) {
    cov *= clipCov(vInfo.z, vInfo.w, p);
    if (cov <= 0.0) discard;
  }
  outColor = color * cov;
// END draw
}
"#
    )
}

/// Occluders write only depth.
pub const DEPTH_FS: &str = "#version 320 es
precision highp float;
void main() {}
";

/// One separable blur pass over `uRegion` (target pixels, relative to the texture): a true
/// Gaussian when uRadius > 0 (weights in uK), else a box of uBox taps. Outside the region the
/// source counts as transparent, as in layer.rs.
pub const BLUR_FS: &str = r#"#version 320 es
precision highp float;
precision highp int;
uniform highp sampler2D uSrc;
uniform ivec4 uRegion;
uniform ivec2 uDir;
uniform int uRadius;
uniform float uK[32];
uniform int uBox;
out vec4 outColor;
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  if (uRadius > 0) {
    for (int i = -uRadius; i <= uRadius; i++) {
      ivec2 q = t + uDir * i;
      if (q.x < uRegion.x || q.y < uRegion.y || q.x >= uRegion.z || q.y >= uRegion.w) continue;
      acc += texelFetch(uSrc, q, 0) * uK[i + uRadius];
    }
  } else {
    int r = uBox / 2;
    for (int i = -r; i <= r; i++) {
      ivec2 q = t + uDir * i;
      if (q.x < uRegion.x || q.y < uRegion.y || q.x >= uRegion.z || q.y >= uRegion.w) continue;
      acc += texelFetch(uSrc, q, 0);
    }
    acc *= 1.0 / float(uBox);
  }
  outColor = acc;
}
"#;

const OUT_COMMON: &str = r#"#version 320 es
precision highp float;
precision highp int;
uniform highp sampler2D uFrame;
uniform ivec2 uSize;
out vec4 outColor;
const int BAYER[64] = int[64](0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21);
float th(int x, int y) { return (float(BAYER[(y & 7) * 8 + (x & 7)]) + 0.5) / 64.0; }
vec4 straight(vec4 p) {
  if (p.a >= 1.0) return vec4(min(p.rgb, 1.0), 1.0);
  if (p.a <= 1e-6) return vec4(0.0);
  float k = 1.0 / p.a;
  return vec4(min(p.rgb * k, 1.0), p.a);
}
float luma(vec3 c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
vec4 px(int x, int y) { return straight(texelFetch(uFrame, ivec2(x, y), 0)); }
"#;

/// I420 into an R8 target of w × 1.5h: the Y plane, then U, then V, packed row after row.
pub fn yuv_fs() -> String {
    format!(
        "{OUT_COMMON}{}",
        r#"
void main() {
  int x = int(gl_FragCoord.x);
  int y = int(gl_FragCoord.y);
  int w = uSize.x;
  int h = uSize.y;
  if (y < h) {
    int v = clamp(int(16.0 + 219.0 * luma(px(x, y).rgb) + th(x, y)), 16, 235);
    outColor = vec4(float(v) / 255.0);
    return;
  }
  int cw = w / 2;
  int ch = h / 2;
  int i = (y - h) * w + x;
  int plane = i / (cw * ch);
  int j = i - plane * cw * ch;
  int cy = j / cw;
  int cx = j - cy * cw;
  vec4 a = px(2 * cx, 2 * cy);
  vec4 b = px(2 * cx + 1, 2 * cy);
  vec4 c = px(2 * cx, 2 * cy + 1);
  vec4 d = px(2 * cx + 1, 2 * cy + 1);
  vec3 avg = (((a.rgb + b.rgb) + c.rgb) + d.rgb) * 0.25;
  float l = luma(avg);
  float val = plane == 0 ? 128.0 + 224.0 * (avg.b - l) / 1.8556 : 128.0 + 224.0 * (avg.r - l) / 1.5748;
  outColor = vec4(float(clamp(int(val + 0.5), 16, 240)) / 255.0);
}
"#
    )
}

/// The same I420 bytes, four per fragment: an RGBA8 target of w/4 × 1.5h whose texels are the
/// buffer's bytes in order (needs w % 8 == 0, so no group of four straddles a row or plane).
pub fn yuv_packed_fs() -> String {
    format!(
        "{OUT_COMMON}{}",
        r#"
float yAt(int x, int y) { return float(clamp(int(16.0 + 219.0 * luma(px(x, y).rgb) + th(x, y)), 16, 235)); }
float cAt(int cx, int cy, int plane) {
  vec4 a = px(2 * cx, 2 * cy);
  vec4 b = px(2 * cx + 1, 2 * cy);
  vec4 c = px(2 * cx, 2 * cy + 1);
  vec4 d = px(2 * cx + 1, 2 * cy + 1);
  vec3 avg = (((a.rgb + b.rgb) + c.rgb) + d.rgb) * 0.25;
  float l = luma(avg);
  float val = plane == 0 ? 128.0 + 224.0 * (avg.b - l) / 1.8556 : 128.0 + 224.0 * (avg.r - l) / 1.5748;
  return float(clamp(int(val + 0.5), 16, 240));
}
void main() {
  int gx = int(gl_FragCoord.x);
  int y = int(gl_FragCoord.y);
  int w = uSize.x;
  int h = uSize.y;
  vec4 o;
  if (y < h) {
    int x = 4 * gx;
    o = vec4(yAt(x, y), yAt(x + 1, y), yAt(x + 2, y), yAt(x + 3, y));
  } else {
    int cw = w / 2;
    int ch = h / 2;
    int i = (y - h) * w + 4 * gx;
    int plane = i / (cw * ch);
    int j = i - plane * cw * ch;
    int cy = j / cw;
    int cx = j - cy * cw;
    o = vec4(cAt(cx, cy, plane), cAt(cx + 1, cy, plane), cAt(cx + 2, cy, plane), cAt(cx + 3, cy, plane));
  }
  outColor = o / 255.0;
}
"#
    )
}

/// I420 straight into a buffer: each invocation reads one 8×2 block of the frame once and writes
/// its 16 luma bytes and 4 + 4 chroma bytes as whole words (needs w % 16 == 0 and h % 2 == 0).
/// The buffer lives in mapped client memory, so the frame needs no readback copy at all.
pub const YUV_CS: &str = r#"#version 320 es
precision highp float;
precision highp int;
layout(local_size_x = 8, local_size_y = 8) in;
uniform highp sampler2D uFrame;
uniform ivec2 uSize;
layout(std430, binding = 2) writeonly buffer Out { uint O[]; };
const int BAYER[64] = int[64](0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21);
float th(int x, int y) { return (float(BAYER[(y & 7) * 8 + (x & 7)]) + 0.5) / 64.0; }
vec4 straight(vec4 p) {
  if (p.a >= 1.0) return vec4(min(p.rgb, 1.0), 1.0);
  if (p.a <= 1e-6) return vec4(0.0);
  float k = 1.0 / p.a;
  return vec4(min(p.rgb * k, 1.0), p.a);
}
float luma(vec3 c) { return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
uint y8(vec4 c, int x, int y) { return uint(clamp(int(16.0 + 219.0 * luma(c.rgb) + th(x, y)), 16, 235)); }
uint c8(float v) { return uint(clamp(int(v + 0.5), 16, 240)); }
void main() {
  int w = uSize.x;
  int h = uSize.y;
  int x0 = int(gl_GlobalInvocationID.x) * 8;
  int y0 = int(gl_GlobalInvocationID.y) * 2;
  if (x0 >= w || y0 >= h) return;
  vec4 t[8];
  vec4 b[8];
  for (int i = 0; i < 8; i++) {
    t[i] = straight(texelFetch(uFrame, ivec2(x0 + i, y0), 0));
    b[i] = straight(texelFetch(uFrame, ivec2(x0 + i, y0 + 1), 0));
  }
  uint r0 = 0u, r1 = 0u, s0 = 0u, s1 = 0u;
  for (int i = 0; i < 4; i++) {
    r0 |= y8(t[i], x0 + i, y0) << (8 * i);
    r1 |= y8(t[i + 4], x0 + i + 4, y0) << (8 * i);
    s0 |= y8(b[i], x0 + i, y0 + 1) << (8 * i);
    s1 |= y8(b[i + 4], x0 + i + 4, y0 + 1) << (8 * i);
  }
  int top = (y0 * w + x0) / 4;
  int bot = ((y0 + 1) * w + x0) / 4;
  O[top] = r0;
  O[top + 1] = r1;
  O[bot] = s0;
  O[bot + 1] = s1;
  uint u = 0u, v = 0u;
  for (int k = 0; k < 4; k++) {
    vec3 avg = (((t[2 * k].rgb + t[2 * k + 1].rgb) + b[2 * k].rgb) + b[2 * k + 1].rgb) * 0.25;
    float l = luma(avg);
    u |= c8(128.0 + 224.0 * (avg.b - l) / 1.8556) << (8 * k);
    v |= c8(128.0 + 224.0 * (avg.r - l) / 1.5748) << (8 * k);
  }
  int cw = w / 2;
  int plane = (cw * (h / 2)) / 4;
  int at = ((y0 / 2) * cw + x0 / 2) / 4;
  O[w * h / 4 + at] = u;
  O[w * h / 4 + plane + at] = v;
}
"#;

/// Straight-alpha RGBA8 with the 8×8 ordered dither.
pub fn rgba_fs() -> String {
    format!(
        "{OUT_COMMON}{}",
        r#"
int q8(float v, float t) { return clamp(int(v * 255.0 + t), 0, 255); }
void main() {
  int x = int(gl_FragCoord.x);
  int y = int(gl_FragCoord.y);
  vec4 c = px(x, y);
  float t = th(x, y);
  outColor = vec4(float(q8(c.r, t)), float(q8(c.g, t)), float(q8(c.b, t)), float(q8(c.a, 0.5))) / 255.0;
}
"#
    )
}
