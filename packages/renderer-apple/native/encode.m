// Feed IOSurface-backed NV12 to VideoToolbox in presentation order. The
// callback emits Tongue's length-prefixed Annex B packets and key flags.
#import "device.h"
struct Encoder {
    Device *device;
    VTCompressionSessionRef session;
    FILE *file;
    int fps, submitted, written, hevc;
    bool failed;
};
static const uint8_t start[] = {0, 0, 0, 1};
static bool packet(Encoder *e, CMSampleBufferRef sample) {
    if (CMTimeCompare(CMSampleBufferGetPresentationTimeStamp(sample), CMTimeMake(e->written, e->fps)))
        return false;
    CMBlockBufferRef data = CMSampleBufferGetDataBuffer(sample);
    if (!data)
        return false;
    size_t n = CMBlockBufferGetDataLength(data);
    if (!n || n > 32 * 1024 * 1024)
        return false;
    NSMutableData *bytes = [NSMutableData dataWithLength:n];
    uint8_t *p = bytes.mutableBytes;
    if (CMBlockBufferCopyDataBytes(data, 0, n, p))
        return false;
    bool key = false;
    for (size_t i = 0; i < n;) {
        if (n - i < 5)
            return false;
        uint32_t size;
        memcpy(&size, p + i, 4);
        size = CFSwapInt32BigToHost(size);
        memcpy(p + i, start, 4);
        i += 4;
        if (!size || size > n - i)
            return false;
        int type = e->hevc ? (p[i] >> 1) & 63 : p[i] & 31;
        if (e->hevc ? type >= 16 && type <= 21 : type == 5)
            key = true;
        i += size;
    }
    if (!key && !e->written)
        return false;
    NSMutableData *sets = [NSMutableData data];
    if (key) {
        CMFormatDescriptionRef format = CMSampleBufferGetFormatDescription(sample);
        size_t total = 1;
        for (size_t i = 0; i < total; i++) {
            const uint8_t *s;
            size_t length;
            int header;
            OSStatus rc = e->hevc ? CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(format, i, &s, &length,
                                                                                       &total, &header)
                                  : CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, i, &s, &length,
                                                                                       &total, &header);
            if (rc || header != 4 || length > 65535 || total > 64)
                return false;
            [sets appendBytes:start length:4];
            [sets appendBytes:s length:length];
        }
    }
    uint32_t len = CFSwapInt32HostToBig(n + sets.length);
    FILE *f = e->file;
    return fwrite(&len, 1, 4, f) == 4 && fputc(key, f) != EOF &&
           (!sets.length || fwrite(sets.bytes, 1, sets.length, f) == sets.length) && fwrite(p, 1, n, f) == n;
}
static void encoded(void *context, void *src, OSStatus rc, VTEncodeInfoFlags flags, CMSampleBufferRef sample) {
    @autoreleasepool {
        Encoder *e = context;
        if (rc || !sample || !packet(e, sample))
            e->failed = true;
        else
            e->written++;
    }
}
void encoder_close(Encoder *e) {
    if (!e)
        return;
    if (e->session) {
        VTCompressionSessionInvalidate(e->session);
        CFRelease(e->session);
    }
    if (e->file)
        fclose(e->file);
    free(e);
}
static int setup(Encoder *e, int w, int h, int gop, int bitrate) {
    CFDictionaryRef spec =
        setting(kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder, kCFBooleanTrue);
    CFDictionaryRef attrs = pixel_attributes();
    OSStatus rc =
        VTCompressionSessionCreate(NULL, w, h, e->hevc ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264, spec,
                                   attrs, NULL, encoded, e, &e->session);
    CFRelease(spec);
    CFRelease(attrs);
    REQUIRE(!rc, "Hardware encoder unavailable at %dx%d (%d)", w, h, rc);
    VTCompressionSessionRef s = e->session;
    VT(VTSessionSetProperty(s, kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse));
    VT(VTSessionSetProperty(s, kVTCompressionPropertyKey_ProfileLevel,
                            e->hevc ? kVTProfileLevel_HEVC_Main_AutoLevel
                                    : kVTProfileLevel_H264_High_AutoLevel));
    VT(VTSessionSetProperty(s, kVTCompressionPropertyKey_ColorPrimaries,
                            kCVImageBufferColorPrimaries_ITU_R_709_2));
    VT(VTSessionSetProperty(s, kVTCompressionPropertyKey_TransferFunction,
                            kCVImageBufferTransferFunction_ITU_R_709_2));
    VT(VTSessionSetProperty(s, kVTCompressionPropertyKey_YCbCrMatrix, kCVImageBufferYCbCrMatrix_ITU_R_709_2));
    // Use only one rate control property. A zero target keeps the original
    // maximum-quality path for final exports and qualification probes.
    double quality = 1.0;
    CFStringRef key = bitrate ? kVTCompressionPropertyKey_AverageBitRate : kVTCompressionPropertyKey_Quality;
    CFNumberRef rate = CFNumberCreate(NULL, kCFNumberIntType, &e->fps),
                interval = CFNumberCreate(NULL, kCFNumberIntType, &gop);
    CFNumberRef q = bitrate ? CFNumberCreate(NULL, kCFNumberIntType, &bitrate)
                            : CFNumberCreate(NULL, kCFNumberDoubleType, &quality);
    rc = VTSessionSetProperty(s, kVTCompressionPropertyKey_ExpectedFrameRate, rate);
    if (!rc)
        rc = VTSessionSetProperty(s, kVTCompressionPropertyKey_MaxKeyFrameInterval, interval);
    if (!rc)
        rc = VTSessionSetProperty(s, key, q);
    CFRelease(rate);
    CFRelease(interval);
    if (!rc && bitrate) {
        CFTypeRef applied = NULL;
        rc = VTSessionCopyProperty(s, key, NULL, &applied);
        bool matches = applied && CFEqual(applied, q);
        if (applied)
            CFRelease(applied);
        if (rc || !matches) {
            CFRelease(q);
            return problem("VideoToolbox did not accept %d bps (%d)", bitrate, rc);
        }
    }
    CFRelease(q);
    REQUIRE(!rc, "VideoToolbox settings (%d)", rc);
    VT(VTCompressionSessionPrepareToEncodeFrames(s));
    REQUIRE(hardware(s, kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder),
            "Software encoder rejected");
    return 0;
}
Encoder *encoder_open_rate(Device *d, const char *path, int w, int h, int qp, int hevc, int gop, int fps) {
    if (qp) {
        problem("VideoToolbox does not support QP");
        return NULL;
    }
    return open_encoder(d, path, w, h, 0, hevc, gop, fps);
}
Encoder *apple_encoder_open_h264(Device *d, const char *path, int w, int h, int bitrate, int gop, int fps) {
    if (bitrate <= 0) {
        problem("Expected a positive H.264 bitrate");
        return NULL;
    }
    return open_encoder(d, path, w, h, bitrate, 0, gop, fps);
}
Encoder *open_encoder(Device *d, const char *path, int w, int h, int bitrate, int hevc, int gop, int fps) {
    @autoreleasepool {
        Encoder *e = calloc(1, sizeof *e);
        if (!e)
            return NULL;
        e->device = d;
        e->fps = fps;
        e->hevc = hevc;
        if (setup(e, w, h, gop, bitrate)) {
            encoder_close(e);
            return NULL;
        }
        e->file = fopen(path, "wb");
        if (!e->file) {
            problem("Cannot create video stream");
            encoder_close(e);
            return NULL;
        }
        return e;
    }
}
static int submit(Encoder *e, Texture src, CVPixelBufferRef buf) {
    CVMetalTextureRef y = plane(e->device, buf, 0), uv = plane(e->device, buf, 1);
    int rc = -1;
    if (y && uv) {
        Compute c = kernel(@"outputNV12");
        [c setTexture:src atIndex:0];
        [c setTexture:CVMetalTextureGetTexture(y) atIndex:1];
        [c setTexture:CVMetalTextureGetTexture(uv) atIndex:2];
        dispatch(c, src.width / 2, src.height / 2);
        rc = commit();
    } else
        problem("Cannot import encoder IOSurface");
    if (y)
        CFRelease(y);
    if (uv)
        CFRelease(uv);
    if (rc)
        return -1;
    VT(VTCompressionSessionEncodeFrame(e->session, buf, CMTimeMake(e->submitted, e->fps), CMTimeMake(1, e->fps),
                                       NULL, NULL, NULL));
    e->submitted++;
    return 0;
}
int encoder_write(Encoder *e, uint32_t name) {
    @autoreleasepool {
        Texture src = textures[@(name)];
        REQUIRE(src, "Invalid encoder texture");
        CVPixelBufferRef buf = NULL;
        VT(CVPixelBufferPoolCreatePixelBuffer(NULL, VTCompressionSessionGetPixelBufferPool(e->session), &buf));
        if (track(e->device, buf)) {
            CVPixelBufferRelease(buf);
            return -1;
        }
        int rc = submit(e, src, buf);
        untrack(e->device, buf);
        return rc;
    }
}
int encoder_finish(Encoder *e) {
    @autoreleasepool {
        VT(VTCompressionSessionCompleteFrames(e->session, kCMTimeInvalid));
        REQUIRE(e->written && !e->failed && e->submitted == e->written && !fflush(e->file),
                "Incomplete VideoToolbox packets (%d/%d)", e->written, e->submitted);
        REQUIRE(hardware(e->session, kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder),
                "Encoder lost hardware");
        e->device->encoded += e->written;
        return 0;
    }
}
