// The input index is in decode order. Select by presentation time, caching
// reordered pictures and both members of each VP9 color/coverage pair.
#import "device.h"
enum { AVC = 1, HEVC = 2, VP9 = 3, CACHE = 12 };
typedef struct {
    int tick, packet;
} Moment;
typedef struct {
    int packet;
    CVPixelBufferRef buffer[2];
} DecodedPicture;
struct Decoder {
    Device *device;
    InputReader *input;
    InputDescription info;
    CMVideoFormatDescriptionRef format;
    VTDecompressionSessionRef sessions[2];
    Moment *timeline;
    uint32_t *keys;
    int lanes, frames, cursor, previous, capacity;
    DecodedPicture cache[CACHE];
};
static int compare(const void *a, const void *b) {
    const Moment *x = a, *y = b;
    return x->tick == y->tick ? x->packet - y->packet : x->tick - y->tick;
}
static void drop(Decoder *d, DecodedPicture *pic) {
    for (int i = 0; i < d->lanes; i++)
        if (pic->buffer[i]) {
            untrack(d->device, pic->buffer[i]);
            pic->buffer[i] = NULL;
        }
    pic->packet = -1;
}
void decoder_close(Decoder *d) {
    if (!d)
        return;
    for (int i = 0; i < CACHE; i++)
        drop(d, &d->cache[i]);
    for (int i = 0; i < d->lanes; i++)
        if (d->sessions[i]) {
            VTDecompressionSessionInvalidate(d->sessions[i]);
            CFRelease(d->sessions[i]);
        }
    if (d->format)
        CFRelease(d->format);
    if (d->input)
        tongue_input_close(d->input);
    free(d->keys);
    free(d->timeline);
    free(d);
}
static void decoded(void *ctx, void *output, OSStatus status, VTDecodeInfoFlags flags, CVImageBufferRef buf,
                    CMTime pts, CMTime duration) {
    CVPixelBufferRef *result = output;
    if (!status && buf && !*result)
        *result = CVPixelBufferRetain(buf);
}
static int start(Decoder *d, const char *file, double fps, int alpha) {
    char message[256] = {0};
    InputDescription *s = &d->info;
    d->input = tongue_input_open(file, s, message, sizeof message);
    REQUIRE(d->input, "Media index: %s", message);
    REQUIRE(s->width && s->height && s->width <= 4096 && s->height <= 4096 &&
                s->width * s->height <= 4096 * 2160 && s->alpha == alpha && !!alpha == (s->codec == VP9) &&
                !s->full_range && s->scale && s->count && s->count <= 1000000 && fps >= 1 && fps <= 120 &&
                s->duration > 0 && s->duration <= 7200LL * s->scale,
            "Invalid SDR input");
    d->frames = llround(s->duration * fps / s->scale);
    d->previous = -1;
    d->lanes = alpha ? 2 : 1;
    d->capacity = MIN(CACHE, MAX(4, 48000000 / (s->width * s->height * d->lanes)));
    d->timeline = calloc(s->count, sizeof(Moment));
    d->keys = calloc(s->count, sizeof(uint32_t));
    REQUIRE(d->frames && d->timeline && d->keys, "Invalid frame index");
    for (int i = 0; i < CACHE; i++)
        d->cache[i].packet = -1;
    for (int i = 0; i < s->count; i++) {
        int64_t pts;
        REQUIRE(tongue_input_time(d->input, i, &pts, &d->keys[i]), "Truncated index");
        double tick = (pts * 1.0 - s->origin) * fps / s->scale;
        REQUIRE(tick >= 0 && tick < INT_MAX - 1, "Invalid presentation time");
        d->timeline[i] = (Moment){llround(tick), i};
    }
    qsort(d->timeline, s->count, sizeof(Moment), compare);
    const uint8_t vp9[] = {1, 0, 0, 0, 0, 31, 0x82, 1, 1, 1, 0, 0};
    CFDataRef config =
        s->codec == VP9 ? CFDataCreate(NULL, vp9, sizeof vp9) : CFDataCreate(NULL, s->config, s->config_size);
    CFDictionaryRef atoms = setting(s->codec == AVC    ? CFSTR("avcC")
                                    : s->codec == HEVC ? CFSTR("hvcC")
                                                       : CFSTR("vpcC"),
                                    config);
    CFDictionaryRef ext = setting(kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms, atoms);
    CMVideoCodecType type = s->codec == AVC    ? kCMVideoCodecType_H264
                            : s->codec == HEVC ? kCMVideoCodecType_HEVC
                                               : kCMVideoCodecType_VP9;
    if (type == kCMVideoCodecType_VP9)
        VTRegisterSupplementalVideoDecoderIfAvailable(type);
    OSStatus status = CMVideoFormatDescriptionCreate(NULL, type, s->width, s->height, ext, &d->format);
    CFRelease(ext);
    CFRelease(atoms);
    CFRelease(config);
    REQUIRE(!status, "Video format (%d)", status);
    VTDecompressionOutputCallbackRecord cb = {decoded, NULL};
    CFDictionaryRef spec =
        setting(kVTVideoDecoderSpecification_RequireHardwareAcceleratedVideoDecoder, kCFBooleanTrue);
    CFDictionaryRef attrs = pixel_attributes();
    for (int i = 0; i < d->lanes && !status; i++)
        status = VTDecompressionSessionCreate(NULL, d->format, spec, attrs, &cb, &d->sessions[i]);
    CFRelease(spec);
    CFRelease(attrs);
    REQUIRE(!status, "Hardware decoder unavailable for codec %u (%d)", s->codec, status);
    return 0;
}
Decoder *decoder_open(Device *device, const char *file, int w, int h, double fps, int alpha) {
    @autoreleasepool {
        Decoder *d = calloc(1, sizeof *d);
        if (!d)
            return NULL;
        d->device = device;
        if (start(d, file, fps, alpha)) {
            decoder_close(d);
            return NULL;
        }
        return d;
    }
}
int decoder_frames(Decoder *d) { return d->frames; }

static int decode(Decoder *d, int lane, const uint8_t *data, size_t size, DecodedPicture *p) {
    CMBlockBufferRef block = NULL;
    CMSampleBufferRef sample = NULL;
    VT(CMBlockBufferCreateWithMemoryBlock(NULL, NULL, size, NULL, NULL, 0, size, 0, &block));
    OSStatus rc = CMBlockBufferReplaceDataBytes(data, block, 0, size);
    CMSampleTimingInfo timing = {CMTimeMake(1, 30), CMTimeMake(d->cursor, 30), kCMTimeInvalid};
    if (!rc)
        rc = CMSampleBufferCreateReady(NULL, block, d->format, 1, 1, &timing, 1, &size, &sample);
    CFRelease(block);
    REQUIRE(!rc, "Compressed sample (%d)", rc);
    VTDecompressionSessionRef session = d->sessions[lane];
    CVPixelBufferRef buf = NULL;
    // Synchronous decode, no temporal processing. The host controls reordering.
    rc = VTDecompressionSessionDecodeFrame(session, sample, 0, &buf, NULL);
    CFRelease(sample);
    if (rc || !buf || !hardware(session, kVTDecompressionPropertyKey_UsingHardwareAcceleratedVideoDecoder)) {
        if (buf)
            CVPixelBufferRelease(buf);
        return problem("Hardware decode failed at packet %d (%d)", d->cursor, rc);
    }
    if (track(d->device, buf)) {
        CVPixelBufferRelease(buf);
        return -1;
    }
    p->buffer[lane] = buf;
    d->device->decoded++;
    return 0;
}
static int convert(Decoder *d, DecodedPicture *p, Texture dst) {
    CVMetalTextureRef y = plane(d->device, p->buffer[0], 0), uv = plane(d->device, p->buffer[0], 1);
    int alpha = d->lanes == 2;
    CVMetalTextureRef mask = alpha ? plane(d->device, p->buffer[1], 0) : NULL;
    int result = -1;
    if (y && uv && (!alpha || mask)) {
        Compute c = kernel(@"unpack");
        [c setTexture:CVMetalTextureGetTexture(y) atIndex:0];
        [c setTexture:CVMetalTextureGetTexture(uv) atIndex:1];
        [c setTexture:CVMetalTextureGetTexture(mask ?: y) atIndex:2];
        [c setTexture:dst atIndex:3];
        [c setBytes:&alpha length:4 atIndex:0];
        dispatch(c, dst.width, dst.height);
        for (uint32_t level = 0; level + 1 < dst.mipmapLevelCount; level++) {
            c = kernel(@"downsample");
            [c setTexture:dst atIndex:0];
            [c setTexture:dst atIndex:1];
            [c setBytes:&level length:4 atIndex:0];
            dispatch(c, MAX(1, dst.width >> (level + 1)), MAX(1, dst.height >> (level + 1)));
        }
        result = commit();
    } else
        problem("Cannot import decoder IOSurface");
    if (y)
        CFRelease(y);
    if (uv)
        CFRelease(uv);
    if (mask)
        CFRelease(mask);
    return result;
}
int decoder_draw(Decoder *d, int index, uint32_t target, uint32_t *stats, unsigned slots) {
    @autoreleasepool {
        REQUIRE(slots == GPU_EVENTS && stats && index >= 0 && index < d->frames && textures[@(target)],
                "Invalid frame %d", index);
        memset(stats, 0, GPU_EVENTS * sizeof *stats);
        int lo = 0, hi = d->info.count;
        while (lo + 1 < hi) {
            int m = (lo + hi) / 2;
            if (d->timeline[m].tick <= index)
                lo = m;
            else
                hi = m;
        }
        int want = d->timeline[lo].packet;
        DecodedPicture *p = &d->cache[want % d->capacity];
        if (p->packet == want) {
            stats[GPU_HIT]++;
            if (want == d->previous)
                stats[GPU_HOLD]++;
        } else {
            int key = want;
            while (key > 0 && !d->keys[key])
                key--;
            if (want < d->cursor || key > d->cursor) {
                d->cursor = key;
                stats[GPU_SEEK]++;
                for (int i = 0; i < d->capacity; i++)
                    drop(d, &d->cache[i]);
            }
            for (; d->cursor <= want; d->cursor++) {
                DecodedPicture *next = &d->cache[d->cursor % d->capacity];
                if (next->packet >= 0)
                    drop(d, next);
                InputPacket packet;
                REQUIRE(tongue_input_read(d->input, d->cursor, &packet), "Compressed packet read failed");
                if (decode(d, 0, packet.data, packet.size, next))
                    return -1;
                if (d->lanes == 2 && decode(d, 1, packet.mask, packet.mask_size, next))
                    return -1;
                next->packet = d->cursor;
                if (d->cursor < want)
                    stats[GPU_SKIP]++;
            }
        }
        d->previous = want;
        return convert(d, p, textures[@(target)]);
    }
}
