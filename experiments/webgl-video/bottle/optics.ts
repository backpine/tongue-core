import { shaderIntersectFunction, shaderStructs } from "three-mesh-bvh";

export const opticalFragment = `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
#define TRI_INTERSECT_EPSILON 0.0000002
${shaderStructs}
${shaderIntersectFunction}

uniform BVH bottle;
uniform sampler2D attributes;
uniform sampler2D normals;
uniform sampler2D label;
uniform vec2 resolution;
uniform vec3 eye, direction, rightAxis, upAxis, frontAxis;
uniform vec3 backdrop, horizon, floorTint;
uniform vec3 glassAbsorption, liquidAbsorption;
uniform float glassIor, liquidIor;
uniform float fovFactor, exposure, phase, textureGrain, floorReflectance;
uniform int samples;
out vec4 pixel;

const float EPS = 0.000085;
const float FLOOR = -0.0009;
const float PI = 3.1415926536;

struct Hit {
  float distance;
  vec3 normal;
  vec3 face;
  vec2 uv;
  int surface;
  bool front;
};

vec4 lookup(sampler2D tex, uint index) {
  uint width = uint(textureSize(tex, 0).x);
  return texelFetch(tex, ivec2(int(index % width), int(index / width)), 0);
}

vec4 interpolateAttribute(sampler2D tex, uvec3 index, vec3 bary) {
  return lookup(tex, index.x) * bary.x + lookup(tex, index.y) * bary.y + lookup(tex, index.z) * bary.z;
}

bool modelHit(vec3 origin, vec3 ray, float limit, out Hit hit) {
  vec3 start = origin;
  float skipped = 0.0;
  for (int pass = 0; pass < 5; ++pass) {
    uvec4 ids = uvec4(0u);
    vec3 face = vec3(0.0);
    vec3 bary = vec3(0.0);
    float side = 0.0;
    float distance = 0.0;
    bool hasHit = bvhIntersectFirstHit(bottle, start, ray, ids, face, bary, side, distance);
    if (!hasHit || skipped + distance >= limit) return false;
    vec4 vertexData = interpolateAttribute(attributes, ids.xyz, bary);
    int index = int(round(vertexData.z));
    if (index == 6 && textureLod(label, vertexData.xy, 0.0).a < 0.5) {
      float advance = distance + EPS;
      skipped += advance;
      start += ray * advance;
      continue;
    }
    vec3 n = normalize(interpolateAttribute(normals, ids.xyz, bary).xyz) * side;
    if (dot(n, ray) >= -0.0001) n = face;
    hit = Hit(skipped + distance, n, face, vertexData.xy, index, side > 0.0);
    return true;
  }
  return false;
}

vec3 local(vec3 v) {
  return vec3(dot(v, rightAxis), v.y, dot(v, frontAxis));
}

float card(vec3 d, vec3 axis, vec2 size, float rough) {
  vec3 z = normalize(axis);
  vec3 x = normalize(cross(vec3(0.0, 1.0, 0.0), z));
  vec3 y = cross(z, x);
  float front = max(0.0001, dot(d, z));
  vec2 uv = abs(vec2(dot(d, x), dot(d, y)) / front);
  vec2 feather = vec2(0.056, 0.069) + vec2(rough * 0.30);
  vec2 boundary = 1.0 - smoothstep(size - feather, size + feather, uv);
  return boundary.x * boundary.y * smoothstep(0.2, 0.55, front);
}

vec3 softboxes(vec3 ray, float rough) {
  vec3 r = local(ray);
  float swing = sin(phase) * 0.09;
  float key = card(r, vec3(-0.93 + swing, 0.65, 0.56), vec2(0.24, 0.56), rough);
  float rim = card(r, vec3(0.82, 0.28, -0.38), vec2(0.105, 0.61), rough);
  float fill = card(r, vec3(0.63, 0.28, 0.89), vec2(0.22, 0.42), rough);
  float ceiling = card(r, vec3(-0.1, 0.99, -0.1), vec2(0.43, 0.47), rough);
  return key * vec3(2.45, 2.26, 2.0) + rim * vec3(3.1, 2.81, 2.38)
    + fill * vec3(0.94, 1.04, 1.05) + ceiling * vec3(0.5, 0.47, 0.42);
}

vec3 cyclorama(vec3 origin, vec3 ray) {
  float back = dot(ray, -frontAxis);
  float distance = (3.9 + dot(origin, frontAxis)) / max(0.055, back);
  vec3 world = origin + ray * clamp(distance, 0.0, 45.0);
  vec2 p = vec2(dot(world, rightAxis), world.y - 0.85);
  const vec3 glowColor = vec3(1.02, 0.89, 0.69);
  float drift = sin(phase) * 0.68;
  float arc = p.x + 0.27 * p.y + 0.097 * p.y * p.y + drift;
  float gradient = 0.47 + 0.4 * smoothstep(-2.1, 2.4, p.x - 0.26 * p.y);
  float wash = exp(-0.33 * (arc + 0.78) * (arc + 0.78) - 0.10 * (p.y - 0.3) * (p.y - 0.3));
  float sweep = exp(-1.8 * (arc - 0.29) * (arc - 0.29) - 0.085 * p.y * p.y);
  float penumbra = 0.1 * tanh((arc - 0.63) * 4.1) * exp(-0.24 * p.y * p.y);
  vec3 color = mix(horizon, backdrop, clamp(gradient + penumbra, 0.0, 1.0));
  return color * (0.69 + 0.26 * wash) + glowColor * (0.16 * wash + 0.10 * sweep);
}

vec3 room(vec3 origin, vec3 ray, bool glossy, float rough) {
  vec3 color = cyclorama(origin, ray);
  float openStudio = smoothstep(0.08, 0.49, dot(ray, -frontAxis));
  color = mix(vec3(0.18, 0.155, 0.13) + 0.21 * max(0.0, ray.y), color, openStudio);
  if (glossy) color += softboxes(ray, rough);
  return color;
}

vec3 worldAxis(vec3 p) {
  return normalize(rightAxis * p.x + vec3(0.0, p.y, 0.0) + frontAxis * p.z);
}

vec3 opaque(Hit hit, vec3 p, vec3 ray) {
  vec3 view = -ray;
  vec3 n = hit.normal;
  float leather = sin(3216.0 * p.y + 1.1 * sin(1092.0 * p.z))
    * sin(2625.0 * p.x + 1732.0 * p.z);
  float roughness;
  vec3 base;
  if (hit.surface == 6) {
    float mip = 0.45 + 0.85 * (1.0 - max(0.0, dot(n, view)));
    vec3 ink = textureLod(label, hit.uv, mip).rgb;
    vec3 paper = hit.front ? ink : mix(vec3(0.68, 0.648, 0.59), ink, 0.022);
    base = paper * (1.0 + 0.014 * leather);
    roughness = 0.56;
  } else if (hit.surface == 5) {
    base = vec3(0.0116, 0.0123, 0.0122) * (1.0 + 0.095 * leather);
    roughness = 0.55;
  } else {
    base = vec3(0.0113, 0.012, 0.0126) * (1.0 + 0.06 * leather);
    roughness = 0.37;
  }
  vec3 key = worldAxis(vec3(-0.82, 0.66, 0.78));
  vec3 fill = worldAxis(vec3(0.73, 0.36, 0.83));
  vec3 rim = worldAxis(vec3(0.63, 0.61, -0.57));
  vec3 irradiance = vec3(0.48, 0.465, 0.44)
    + vec3(0.43, 0.408, 0.37) * max(0.0, dot(n, key))
    + vec3(0.24, 0.257, 0.27) * max(0.0, dot(n, fill))
    + vec3(0.19, 0.17, 0.14) * max(0.0, dot(n, rim));
  float f0 = hit.surface == 5 ? 0.019 : 0.034;
  float spec = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(n, view), 0.0, 1.0), 5.0);
  vec3 reflected = reflect(ray, n);
  vec3 reflectance = room(p, reflected, true, roughness) * spec * (1.0 - roughness * 0.67);
  return base * irradiance + reflectance;
}

vec3 floorLight(vec3 p, vec3 origin, vec3 ray) {
  vec2 localPoint = vec2(dot(p, rightAxis), dot(p, frontAxis));
  float shadow = 0.0;
  float distance = length(localPoint);
  if (distance < 1.29) {
    // Height-aware soft studio shadows. The contact lobe is separate from the broad cast shadow.
    vec2 falloff = (localPoint - vec2(0.20, -0.20)) / vec2(0.46, 0.51);
    float contact = (1.0 - smoothstep(0.065, 0.28, distance)) * 0.55;
    float broad = exp(-3.0 * dot(falloff, falloff)) * 0.21;
    shadow = clamp(contact + broad, 0.0, 0.72);
  }
  float pool = exp(-0.32 * dot(localPoint - vec2(-0.6, -0.2), localPoint - vec2(-0.6, -0.2)));
  vec3 tone = floorTint * (0.82 + 0.23 * pool) * (1.0 - shadow);
  vec3 far = cyclorama(origin, ray);
  return mix(tone, far, smoothstep(0.65, 5.5, distance));
}

int regionOutside(int surface) {
  return surface == 2 ? 2 : 0;
}

int regionInside(int surface) {
  return surface == 3 ? 2 : 1;
}

float indexOf(int region) {
  return region == 1 ? glassIor : region == 2 ? liquidIor : 1.0;
}

vec3 absorption(int region) {
  return region == 1 ? glassAbsorption : region == 2 ? liquidAbsorption : vec3(0.0);
}

float dielectric(float incident, float transmitted, float cosine, float refractedCosine) {
  float s = (incident * cosine - transmitted * refractedCosine) / max(0.00001, incident * cosine + transmitted * refractedCosine);
  float p = (transmitted * cosine - incident * refractedCosine) / max(0.00001, transmitted * cosine + incident * refractedCosine);
  return 0.5 * (s * s + p * p);
}

struct Ray {
  vec3 origin;
  vec3 direction;
  vec3 weight;
  int medium;
  bool glossy;
  bool floorBounce;
};

vec3 trace(vec3 origin, vec3 direction0) {
  Ray path = Ray(origin, direction0, vec3(1.0), 0, false, false);
  Ray stack[4];
  int backlog = 0;
  vec3 color = vec3(0.0);
  for (int event = 0; event < 25; ++event) {
    vec3 ray = path.direction;
    float ground = ray.y < -0.00001 ? (FLOOR - path.origin.y) / ray.y : 10000.0;
    if (ground < EPS) ground = 10000.0;
    Hit hit;
    bool solid = modelHit(path.origin, ray, ground, hit);
    if (solid) {
      vec3 p = path.origin + ray * hit.distance;
      path.weight *= exp(-absorption(path.medium) * hit.distance);
      if (hit.surface >= 4) {
        color += path.weight * opaque(hit, p, ray);
      } else {
        int incident = hit.front ? regionOutside(hit.surface) : regionInside(hit.surface);
        int transmitted = hit.front ? regionInside(hit.surface) : regionOutside(hit.surface);
        float n1 = indexOf(incident);
        float n2 = indexOf(transmitted);
        float eta = n1 / n2;
        float cosine = max(0.0, -dot(ray, hit.normal));
        float c2 = 1.0 - eta * eta * (1.0 - cosine * cosine);
        float f = c2 > 0.0 ? dielectric(n1, n2, cosine, sqrt(c2)) : 1.0;
        vec3 reflected = normalize(reflect(ray, hit.normal));
        if (dot(reflected, hit.face) <= 0.0) reflected = normalize(reflect(ray, hit.face));
        Ray mirror = Ray(p + hit.face * EPS, reflected, path.weight * f, incident, true, path.floorBounce);
        if (c2 <= 0.0) {
          path = mirror;
          if (max(path.weight.r, max(path.weight.g, path.weight.b)) > 0.004) continue;
        } else {
          vec3 through = normalize(refract(ray, hit.normal, eta));
          if (dot(through, hit.face) >= 0.0) through = normalize(refract(ray, hit.face, eta));
          path = Ray(p - hit.face * EPS, through, path.weight * (1.0 - f), transmitted, path.glossy, path.floorBounce);
          if (max(mirror.weight.r, max(mirror.weight.g, mirror.weight.b)) > 0.017) {
            if (backlog < 4 && event < 12) {
              stack[backlog] = mirror;
              backlog++;
            } else if (incident == 0) {
              color += mirror.weight * room(mirror.origin, mirror.direction, true, 0.045);
            }
          }
          if (dot(through, through) > 0.5 && max(path.weight.r, max(path.weight.g, path.weight.b)) > 0.004) continue;
        }
      }
    } else if (ground < 10000.0) {
      vec3 p = path.origin + ground * ray;
      float f = (floorReflectance + 0.18 * pow(1.0 - abs(ray.y), 4.0)) * (1.0 - smoothstep(1.25, 2.7, length(p.xz)));
      if (path.floorBounce || path.medium != 0) f = 0.0;
      color += path.weight * (1.0 - f) * floorLight(p, path.origin, ray);
      if (f > 0.009) {
        vec3 reflected = reflect(ray, vec3(0.0, 1.0, 0.0));
        path = Ray(p + vec3(0.0, EPS, 0.0), reflected, path.weight * f, 0, true, true);
        continue;
      }
    } else if (path.medium == 0) {
      color += path.weight * room(path.origin, ray, path.glossy, path.floorBounce ? 0.28 : 0.035);
    }
    if (backlog == 0) break;
    backlog--;
    path = stack[backlog];
  }
  return color;
}

vec2 subpixel(int i) {
  if (samples < 2) return vec2(0.5);
  // A frame-stable low-discrepancy sequence keeps fine print and the ribs from crawling.
  return fract(vec2(0.5) + float(i) * vec2(0.754877666, 0.569840296));
}

vec3 grade(vec3 value) {
  vec3 x = value * exposure;
  // The shoulder rolls specular highlights into white while keeping the paper neutral.
  vec3 tone = (x * (0.92 + 0.22 * x)) / (1.0 + x * (0.62 + 0.22 * x));
  return mix(12.92 * tone, 1.055 * pow(max(tone, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), tone));
}

void main() {
  vec3 color = vec3(0.0);
  vec2 p = 2.0 * gl_FragCoord.xy / resolution - 1.0;
  int count = abs(p.x) < 0.25 && p.y < 0.92 ? samples : 1;
  for (int i = 0; i < 16; i++) {
    if (i >= count) break;
    vec2 position = (2.0 * (gl_FragCoord.xy - 0.5 + subpixel(i)) - resolution) / resolution.y;
    vec3 ray = normalize(direction + fovFactor * (rightAxis * position.x + upAxis * position.y));
    color += trace(eye, ray);
  }
  float vignette = 1.0 - 0.075 * smoothstep(0.25, 1.8, dot(p, p));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = grade(color * vignette / float(count)) + (dither - 0.5) * textureGrain;
  pixel = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
