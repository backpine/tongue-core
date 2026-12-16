#version 320 es
precision highp float;
precision highp int;
layout(binding=0) uniform highp sampler2D source;
uniform int plane;
out vec4 color;
const int bayer[64]=int[64](0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21);
vec3 pixel(ivec2 p) {
    // Replicate edges into the coded picture outside the visible crop.
    vec4 c=texelFetch(source,min(p,textureSize(source,0)-1),0);
    return c.a<=1e-6?vec3(0.):min(c.rgb/min(1.,c.a),1.);
}
float y(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
void main() {
    ivec2 p=ivec2(gl_FragCoord.xy);
    if(plane==0){
        float d=(float(bayer[(p.y&7)*8+(p.x&7)])+.5)/64.;
        color=vec4(clamp(floor(16.+219.*y(pixel(p))+d),16.,235.)/255.);
    } else {
        p*=2;
        vec3 c=(pixel(p)+pixel(p+ivec2(1,0))+pixel(p+ivec2(0,1))+pixel(p+1))*.25;
        vec2 uv=128.+224.*(c.br-y(c))/vec2(1.8556,1.5748);
        color=vec4(clamp(floor(uv+.5),16.,240.)/255.,0.,1.);
    }
}
