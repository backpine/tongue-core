#include <metal_stdlib>
using namespace metal;

struct Instance { int4 box, info, extra; };
struct Vertex { float4 position [[position]]; int4 info [[flat]]; };

vertex Vertex drawQuad(uint v [[vertex_id]], uint i [[instance_id]],
                   device const Instance *instances [[buffer(0)]], constant float4 &view [[buffer(1)]]) {
    Instance obj = instances[i];
    float2 c(v == 1 || v == 3 || v == 4, v == 2 || v == 4 || v == 5);
    float2 p = mix(float2(obj.box.xy), float2(obj.box.zw), c);
    float2 ndc = ((p - view.xy) / view.zw * 2.0 - 1.0) * float2(1,-1);
    return {float4(ndc, 0, 1), obj.info};
}

struct Paint {
    device const float4 *P;
    device const float4 *S;
    texture2d<uint, access::read> uImage;
    texture2d<float, access::read> uLayer, uBackdrop;
    float2 uOrigin;
    int4 vInfo;
    float4 gl_FragCoord;
    // DRAW_FUNCTIONS
};

fragment float4 draw(Vertex v [[stage_in]], device const float4 *params [[buffer(0)]],
                     device const float4 *segments [[buffer(1)]], constant float4 &view [[buffer(2)]],
                     texture2d<uint, access::read> image [[texture(0)]],
                     texture2d<float, access::read> layer [[texture(1)]],
                     texture2d<float, access::read> backdrop [[texture(2)]]) {
    Paint paint = {params, segments, image, layer, backdrop, view.xy, v.info, v.position};
    return paint.evaluate();
}

kernel void blur(texture2d<float,access::read> src [[texture(0)]], texture2d<float,access::write> dst [[texture(1)]],
                 constant int4 &b [[buffer(0)]], constant int4 &opts [[buffer(1)]],
                 constant float *weights [[buffer(2)]], uint2 p [[thread_position_in_grid]]) {
    int2 t = b.xy + int2(p);
    float4 sum = 0;
    int r = opts.z / 2;
    for (int i = -r; i <= r; i++) {
        int2 q = t + opts.xy * i;
        if (all(q >= b.xy) && all(q < b.zw)) sum += src.read(uint2(q)) * (opts.w ? weights[i+r] : 1.0);
    }
    dst.write(opts.w ? sum : sum / float(opts.z), uint2(t));
}

// NV12 video range to premultiplied RGBA. VP9's auxiliary luma is direct coverage.
kernel void unpack(texture2d<float,access::sample> y [[texture(0)]], texture2d<float,access::sample> uv [[texture(1)]],
                   texture2d<float,access::sample> mask [[texture(2)]], texture2d<uint,access::write> dst [[texture(3)]],
                   constant int &alpha [[buffer(0)]], uint2 p [[thread_position_in_grid]]) {
    constexpr sampler linear(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 pos = (float2(p)+.5) / float2(dst.get_width(),dst.get_height());
    bool same = y.get_width()==dst.get_width() && y.get_height()==dst.get_height();
    int l = 298 * (int((same ? y.read(p) : y.sample(linear,pos)).r*255.+.5)-16);
    int2 c = int2((same ? uv.read(p/2) : uv.sample(linear,pos)).rg*255.+.5)-128;
    int3 rgb = (int3(l+128) + int3(459*c.y,-55*c.x-136*c.y,541*c.x))>>8;
    int a = alpha ? int(mask.sample(linear,pos).r*255.+.5) : 255;
    dst.write(uint4(int4((clamp(rgb,0,255)*a+127)/255,a)),p);
}

kernel void downsample(texture2d<uint,access::read> src [[texture(0)]], texture2d<uint,access::write> dst [[texture(1)]],
                       constant uint &level [[buffer(0)]], uint2 p [[thread_position_in_grid]]) {
    uint2 a = p*2, b = min(a+1,uint2(src.get_width(level),src.get_height(level))-1);
    uint4 total = src.read(a,level)+src.read(b,level)+src.read(uint2(a.x,b.y),level)+src.read(uint2(b.x,a.y),level);
    dst.write((total+2u)>>2,p,level+1);
}

kernel void preview(texture2d<uint,access::read> src [[texture(0)]], texture2d<float,access::write> dst [[texture(1)]],
                    uint2 p [[thread_position_in_grid]]) {
    bool mask = p.y >= src.get_height();
    float4 c = float4(src.read(uint2(p.x,p.y%src.get_height())))/255.;
    dst.write(float4(mask ? float3(c.a) : c.rgb/max(c.a,1.e-6),1.),p);
}

constant int bayer[64]={0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21};
float luma(float3 c) { return dot(c,float3(.2126,.7152,.0722)); }

kernel void outputNV12(texture2d<float,access::read> frame [[texture(0)]], texture2d<float,access::write> y [[texture(1)]],
                       texture2d<float,access::write> uv [[texture(2)]], uint2 p [[thread_position_in_grid]]) {
    float3 avg = 0.;
    for (uint i=0; i<4; i++) {
        uint2 q = p*2 + uint2(i&1,i>>1);
        float4 c = frame.read(q);
        float3 rgb = c.a <= 1e-6 ? float3(0.) : min(c.rgb/min(1.,c.a),1.);
        avg += rgb * .25;
        float d = (float(bayer[(q.y&7)*8+(q.x&7)])+.5)/64.;
        y.write(float4(clamp(floor(16.+219.*luma(rgb)+d),16.,235.)/255.),q);
    }
    float2 chroma = 128.+224.*(avg.br-luma(avg))/float2(1.8556,1.5748);
    uv.write(float4(clamp(floor(chroma+.5),16.,240.)/255.,0.,1.),p);
}
