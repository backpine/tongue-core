#version 320 es
precision highp float;
precision highp int;
layout(binding=0) uniform highp usampler2D rgb;
out vec4 pixel;
void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    int h = textureSize(rgb, 0).y;
    bool mask = p.y >= h;
    if (mask) p.y -= h;
    vec4 c = vec4(texelFetch(rgb, p, 0)) / 255.0;
    pixel = mask ? vec4(vec3(c.a), 1.) : vec4(c.a > 0. ? c.rgb / c.a : vec3(0.), 1.);
}
