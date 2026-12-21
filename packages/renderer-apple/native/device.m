// The Bun worker loads this library after checking the package digest.
#import "device.h"
#import "shader.h"
static Device state;
static char error[2048], identity[128], driver[256];
id<MTLDevice> gpu;
id<MTLCommandBuffer> commands;
NSMutableDictionary<NSNumber *, Texture> *textures;
NSDictionary<NSString *, id<MTLComputePipelineState>> *kernels;
static id<MTLCommandQueue> queue;
static id<MTLRenderPipelineState> pipelines[3];
static id<MTLBuffer> parameters, segments, instances;
static Texture emptyImage, emptyLayer;
static uint32_t nextTexture;
static id<MTLRenderCommandEncoder> render;
static uint32_t active;

int problem(const char *format, ...) {
    va_list args;
    va_start(args, format);
    vsnprintf(error, sizeof error, format, args);
    va_end(args);
    return -1;
}
const char *gpu_error(void) { return error; }
int gpu_protocol(void) { return GPU_API; }
const char *gpu_identity(void) {
    @autoreleasepool {
        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device.hasUnifiedMemory || ![device supportsFamily:MTLGPUFamilyApple7])
            return NULL;
        snprintf(identity, sizeof identity, "metal-%llx", device.registryID);
        return identity;
    }
}
const char *gpu_driver(Device *d) { return d == &state ? driver : NULL; }

int gpu_metrics(Device *d, uint32_t *out, unsigned n) {
    REQUIRE(d && n == GPU_METRICS && out, "Missing Metal metrics");
    uint32_t stats[GPU_METRICS] = {
        [GPU_LIVE] = d->live,
        [GPU_PEAK] = d->peak,
        [GPU_TOTAL] = d->total,
        [GPU_IMPORTS] = d->imports,
        [GPU_WAITS] = d->waits,
        [GPU_ENCODED] = d->encoded,
        [GPU_FRAMES] = d->decoded,
        [GPU_READBACKS] = d->readbacks,
        [GPU_SURFACE_KIB] = (d->high + 1023) / 1024,
        [GPU_VRAM_KIB] = (d->metal + 1023) / 1024,
        [GPU_GTT_KIB] = 0,
    };
    memcpy(out, stats, sizeof stats);
    return 0;
}
int gpu_encode_limits(Device *d, int hevc, uint32_t *limits) {
    REQUIRE(d && limits && (hevc == 0 || hevc == 1), "Invalid limits");
    // Qualified output envelope. Individual sessions still require hardware.
    limits[0] = limits[1] = 4096;
    return 0;
}
void gpu_close(Device *d) {
    @autoreleasepool {
        [render endEncoding];
        render = nil;
        active = 0;
        commands = nil;
        if (d->cache) {
            CFRelease(d->cache);
            d->cache = NULL;
        }
        emptyImage = emptyLayer = nil;
        parameters = segments = instances = nil;
        for (int i = 0; i < 3; i++)
            pipelines[i] = nil;
        kernels = nil;
        textures = nil;
        queue = nil;
        gpu = nil;
    }
}

static int setup(const char *name, unsigned budget) {
    REQUIRE(name && gpu_identity() && !strcmp(name, identity), "Metal device unavailable");
    gpu = MTLCreateSystemDefaultDevice();
    snprintf(driver, sizeof driver, "%s · Metal · %s · %s", gpu.name.UTF8String, identity,
             NSProcessInfo.processInfo.operatingSystemVersionString.UTF8String);
    state = (Device){.limit = budget * 1048576ull};
    VT(CVMetalTextureCacheCreate(NULL, NULL, gpu, NULL, &state.cache));
    NSError *err = nil;
    MTLCompileOptions *opts = [MTLCompileOptions new];
    opts.fastMathEnabled = NO;
    id<MTLLibrary> library = [gpu newLibraryWithSource:shaderSource options:opts error:&err];
    REQUIRE(library, "Metal shader compilation: %s", err.localizedDescription.UTF8String);
    NSMutableDictionary *functions = [NSMutableDictionary dictionary];
    for (NSString *key in @[ @"unpack", @"downsample", @"preview", @"outputNV12", @"blur" ]) {
        functions[key] = [gpu newComputePipelineStateWithFunction:[library newFunctionWithName:key] error:&err];
        REQUIRE(functions[key], "Metal kernel: %s", err.localizedDescription.UTF8String);
    }
    kernels = functions;
    MTLRenderPipelineDescriptor *desc = [MTLRenderPipelineDescriptor new];
    desc.vertexFunction = [library newFunctionWithName:@"drawQuad"];
    desc.fragmentFunction = [library newFunctionWithName:@"draw"];
    MTLRenderPipelineColorAttachmentDescriptor *color = desc.colorAttachments[0];
    color.pixelFormat = MTLPixelFormatRGBA16Float;
    color.blendingEnabled = YES;
    for (int i = 0; i < 3; i++) {
        color.sourceRGBBlendFactor = color.sourceAlphaBlendFactor =
            i == 2 ? MTLBlendFactorZero : MTLBlendFactorOne;
        color.destinationRGBBlendFactor = color.destinationAlphaBlendFactor =
            i == 0   ? MTLBlendFactorOneMinusSourceAlpha
            : i == 1 ? MTLBlendFactorOne
                     : MTLBlendFactorSourceAlpha;
        pipelines[i] = [gpu newRenderPipelineStateWithDescriptor:desc error:&err];
        REQUIRE(pipelines[i], "Metal draw pipeline: %s", err.localizedDescription.UTF8String);
    }
    textures = [NSMutableDictionary dictionary];
    queue = [gpu newCommandQueue];
    emptyImage = textures[@(metal_texture(1, 1, 1))];
    emptyLayer = textures[@(metal_texture(1, 1, 0))];
    REQUIRE(queue && emptyLayer && emptyImage, "Metal setup");
    return 0;
}
Device *gpu_open(const char *name, unsigned budget) {
    @autoreleasepool {
        if (gpu || !budget || budget > 2048)
            return NULL;
        if (setup(name, budget)) {
            gpu_close(&state);
            return NULL;
        }
        return &state;
    }
}
bool hardware(VTSessionRef s, CFStringRef key) {
    CFTypeRef value = NULL;
    if (VTSessionCopyProperty(s, key, NULL, &value) || !value)
        return false;
    bool enabled = CFEqual(value, kCFBooleanTrue);
    CFRelease(value);
    return enabled;
}
CFDictionaryRef pixel_attributes(void) {
    const void *keys[] = {kCVPixelBufferMetalCompatibilityKey, kCVPixelBufferIOSurfacePropertiesKey,
                          kCVPixelBufferPixelFormatTypeKey};
    int format = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange;
    CFNumberRef fmt = CFNumberCreate(NULL, kCFNumberIntType, &format);
    CFDictionaryRef props = CFDictionaryCreate(NULL, NULL, NULL, 0, &kCFTypeDictionaryKeyCallBacks,
                                               &kCFTypeDictionaryValueCallBacks);
    const void *values[] = {kCFBooleanTrue, props, fmt};
    CFDictionaryRef attrs = CFDictionaryCreate(NULL, keys, values, 3, &kCFTypeDictionaryKeyCallBacks,
                                               &kCFTypeDictionaryValueCallBacks);
    CFRelease(fmt);
    CFRelease(props);
    return attrs;
}
int track(Device *d, CVPixelBufferRef buf) {
    REQUIRE(buf && CVPixelBufferGetIOSurface(buf) && CVPixelBufferGetPlaneCount(buf) == 2,
            "Expected IOSurface NV12");
    size_t bytes = CVPixelBufferGetDataSize(buf);
    REQUIRE(bytes && bytes <= d->limit - d->used, "Video surface memory limit exceeded");
    d->used += bytes;
    d->high = MAX(d->high, d->used);
    d->total++;
    d->live++;
    d->peak = MAX(d->live, d->peak);
    return 0;
}
void untrack(Device *d, CVPixelBufferRef buf) {
    d->used -= CVPixelBufferGetDataSize(buf);
    d->live--;
    CVPixelBufferRelease(buf);
}
CVMetalTextureRef plane(Device *d, CVPixelBufferRef buf, int i) {
    CVMetalTextureRef tex = NULL;
    if (!CVMetalTextureCacheCreateTextureFromImage(
            NULL, d->cache, buf, NULL, i ? MTLPixelFormatRG8Unorm : MTLPixelFormatR8Unorm,
            CVPixelBufferGetWidthOfPlane(buf, i), CVPixelBufferGetHeightOfPlane(buf, i), i, &tex))
        d->imports++;
    return tex;
}

uint32_t metal_texture(size_t w, size_t h, size_t levels) {
    @autoreleasepool {
        if (!w || !h || w > 16384 || h > 16384 || w * h > 67108864 || levels > 15)
            return 0;
        MTLTextureDescriptor *desc = [MTLTextureDescriptor
            texture2DDescriptorWithPixelFormat:levels ? MTLPixelFormatRGBA8Uint : MTLPixelFormatRGBA16Float
                                         width:w
                                        height:h
                                     mipmapped:levels > 1];
        desc.mipmapLevelCount = MAX(1, levels);
        desc.usage =
            MTLTextureUsageShaderRead | MTLTextureUsageShaderWrite | (levels ? 0 : MTLTextureUsageRenderTarget);
        desc.storageMode = levels ? MTLStorageModeShared : MTLStorageModePrivate;
        Texture texture = [gpu newTextureWithDescriptor:desc];
        if (!texture)
            return 0;
        textures[@(++nextTexture)] = texture;
        return nextTexture;
    }
}
void metal_release(uint32_t tex) {
    @autoreleasepool {
        [textures removeObjectForKey:@(tex)];
    }
}
bool metal_upload(uint32_t tex, size_t level, const uint8_t *bytes, size_t n) {
    @autoreleasepool {
        Texture t = textures[@(tex)];
        if (level >= t.mipmapLevelCount)
            return false;
        size_t w = MAX(1, t.width >> level), h = MAX(1, t.height >> level);
        if (!bytes || n != 4 * w * h)
            return false;
        [t replaceRegion:MTLRegionMake2D(0, 0, w, h) mipmapLevel:level withBytes:bytes bytesPerRow:4 * w];
        return true;
    }
}
static void end_pass(void) {
    [render endEncoding];
    render = nil;
    active = 0;
}
static void begin_pass(uint32_t name, const float *clear) {
    if (name == active && !clear)
        return;
    end_pass();
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = textures[@(name)];
    pass.colorAttachments[0].loadAction = clear ? MTLLoadActionClear : MTLLoadActionLoad;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    if (clear)
        pass.colorAttachments[0].clearColor = MTLClearColorMake(clear[0], clear[1], clear[2], clear[3]);
    render = [commands renderCommandEncoderWithDescriptor:pass];
    active = name;
}
Compute kernel(NSString *key) {
    end_pass();
    if (!commands)
        commands = [queue commandBuffer];
    Compute c = [commands computeCommandEncoder];
    [c setComputePipelineState:kernels[key]];
    return c;
}
void dispatch(Compute c, size_t w, size_t h) {
    [c dispatchThreads:MTLSizeMake(w, h, 1) threadsPerThreadgroup:MTLSizeMake(16, 16, 1)];
    [c endEncoding];
}
int commit(void) {
    end_pass();
    id<MTLCommandBuffer> cmd = commands;
    commands = nil;
    [cmd commit];
    [cmd waitUntilCompleted];
    state.waits++;
    state.metal = MAX(state.metal, gpu.currentAllocatedSize);
    REQUIRE(cmd.status == MTLCommandBufferStatusCompleted, "Metal: %s",
            cmd.error.localizedDescription.UTF8String);
    return 0;
}
static id<MTLBuffer> buffer(const void *data, size_t size) {
    if (!size)
        return [gpu newBufferWithLength:16 options:MTLResourceStorageModeShared];
    return [gpu newBufferWithBytes:data length:size options:MTLResourceStorageModeShared];
}
bool metal_begin(const float *p, size_t np, const float *s, size_t ns, const int *i, size_t n) {
    @autoreleasepool {
        parameters = buffer(p, np * 16);
        segments = buffer(s, ns * 16);
        instances = buffer(i, n * 48);
        commands = [queue commandBuffer];
        return parameters && segments && instances && commands;
    }
}
void metal_clear(uint32_t name, const float *color) {
    @autoreleasepool {
        begin_pass(name, color);
    }
}
void metal_draw(uint32_t name, int x, int y, size_t start, size_t count, uint32_t image, uint32_t layer,
                uint32_t backdrop, uint32_t blend) {
    @autoreleasepool {
        begin_pass(name, NULL);
        Texture target = textures[@(name)];
        float view[] = {x, y, target.width, target.height};
        [render setRenderPipelineState:pipelines[blend]];
        [render setVertexBuffer:instances offset:start * 48 atIndex:0];
        [render setVertexBytes:view length:sizeof view atIndex:1];
        [render setFragmentBuffer:parameters offset:0 atIndex:0];
        [render setFragmentBuffer:segments offset:0 atIndex:1];
        [render setFragmentBytes:view length:sizeof view atIndex:2];
        [render setFragmentTexture:textures[@(image)] ?: emptyImage atIndex:0];
        [render setFragmentTexture:textures[@(layer)] ?: emptyLayer atIndex:1];
        [render setFragmentTexture:textures[@(backdrop)] ?: emptyLayer atIndex:2];
        [render drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:6 instanceCount:count];
    }
}
void metal_copy(uint32_t src, uint32_t dst) {
    @autoreleasepool {
        end_pass();
        id<MTLBlitCommandEncoder> blit = [commands blitCommandEncoder];
        [blit copyFromTexture:textures[@(src)] toTexture:textures[@(dst)]];
        [blit endEncoding];
    }
}
bool metal_blur(uint32_t name, const int *b, const float *weights, size_t n) {
    @autoreleasepool {
        Texture t = textures[@(name)];
        if (b[2] <= b[0] || b[3] <= b[1])
            return true;
        if (b[0] < 0 || b[1] < 0 || b[2] > t.width || b[3] > t.height || !n || n > 16384)
            return false;
        uint32_t temp = metal_texture(t.width, t.height, 0);
        if (!temp)
            return false;
        int taps = n;
        for (int vertical = 0; vertical < 2; vertical++) {
            Compute c = kernel(@"blur");
            int options[] = {1 - vertical, vertical, taps, weights != NULL};
            [c setTexture:vertical ? textures[@(temp)] : t atIndex:0];
            [c setTexture:vertical ? t : textures[@(temp)] atIndex:1];
            [c setBytes:b length:16 atIndex:0];
            [c setBytes:options length:16 atIndex:1];
            [c setBytes:weights ?: (const float[]){0} length:weights ? n * 4 : 4 atIndex:2];
            dispatch(c, b[2] - b[0], b[3] - b[1]);
        }
        metal_release(temp);
        return true;
    }
}
bool metal_end(void) {
    end_pass();
    return commands != nil;
}

#include "../../../native/include/capabilities.h"
