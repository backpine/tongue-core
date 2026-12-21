#pragma once
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <VideoToolbox/VideoToolbox.h>
#import "../../../native/include/input.h"

// A worker process owns exactly one device. Metal resources live in that
// context, with integer names shared only with its Rust display-list planner.
typedef struct {
    uint32_t live, peak, total, imports, waits, encoded, decoded, readbacks;
    size_t used, high, limit, metal;
    CVMetalTextureCacheRef cache;
} Device;
#include "../../../native/include/gpu.h"
typedef struct Encoder Encoder;
typedef struct Decoder Decoder;
typedef id<MTLTexture> Texture;
typedef id<MTLComputeCommandEncoder> Compute;
extern id<MTLDevice> gpu;
extern id<MTLCommandBuffer> commands;
extern NSMutableDictionary<NSNumber *, Texture> *textures;
extern NSDictionary<NSString *, id<MTLComputePipelineState>> *kernels;
int problem(const char *, ...) __attribute__((format(printf, 1, 2)));
#define REQUIRE(test, ...)                                                                                     \
    do {                                                                                                       \
        if (!(test))                                                                                           \
            return problem(__VA_ARGS__);                                                                       \
    } while (0)
#define VT(call)                                                                                               \
    do {                                                                                                       \
        OSStatus code = (call);                                                                                \
        if (code)                                                                                              \
            return problem("%s (%d)", #call, code);                                                            \
    } while (0)
bool hardware(VTSessionRef, CFStringRef);
CFDictionaryRef pixel_attributes(void);
int track(Device *, CVPixelBufferRef);
void untrack(Device *, CVPixelBufferRef);
CVMetalTextureRef plane(Device *, CVPixelBufferRef, int);
uint32_t metal_texture(size_t, size_t, size_t);
void metal_release(uint32_t);
Compute kernel(NSString *);
void dispatch(Compute, size_t, size_t);
int commit(void);
Encoder *open_encoder(Device *, const char *, int, int, bool, int, int, int);
int encoder_write(Encoder *, uint32_t);
int encoder_finish(Encoder *);
void encoder_close(Encoder *);
Decoder *decoder_open(Device *, const char *, int, int, double, int);
int decoder_draw(Decoder *, int, uint32_t, uint32_t *, unsigned);
int decoder_frames(Decoder *);
void decoder_close(Decoder *);
static inline CFDictionaryRef setting(CFStringRef key, CFTypeRef value) {
    const void *keys[] = {key}, *values[] = {value};
    return CFDictionaryCreate(NULL, keys, values, 1, &kCFTypeDictionaryKeyCallBacks,
                              &kCFTypeDictionaryValueCallBacks);
}
