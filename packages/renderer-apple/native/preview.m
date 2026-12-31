// One decoder across the whole preview, a fresh keyframe per proxy segment.
// Only a single poster may cross back to the host.
#import "device.h"
static int preview(Device *d, Decoder *decoder, int w, int h, int alpha, int tick, uint8_t *pixels, size_t size,
                   const char *dir, int segment, int hevc, int fps, uint32_t input, uint32_t output) {
    int frames = decoder_frames(decoder);
    uint32_t stats[GPU_EVENTS];
    REQUIRE(input && frames > 0 && frames <= fps * 7200, "Invalid preview");
    if (pixels) {
        REQUIRE(size == w * h * 4 && tick >= 0, "Invalid poster");
        if (decoder_draw(decoder, MIN(tick, frames - 1), input, stats, GPU_EVENTS))
            return -1;
        [textures[@(input)] getBytes:pixels
                         bytesPerRow:w * 4
                          fromRegion:MTLRegionMake2D(0, 0, w, h)
                         mipmapLevel:0];
        d->readbacks++;
        for (size_t i = 0; i < size; i += 4) {
            unsigned a = pixels[i + 3];
            if (a && a < 255)
                for (int j = 0; j < 3; j++)
                    pixels[i + j] = MIN(255, (pixels[i + j] * 255 + a / 2) / a);
        }
        return 0;
    }
    REQUIRE(output && segment > 0 && segment <= 300, "Invalid proxy segment");
    if (tick >= 0)
        frames = 1;
    int height = alpha ? h * 2 : h;
    // Proxies leave room for audio and HTTP latency at four-times playback.
    const int bitrate = tick < 0 ? 2500000 : 0;
    for (int from = 0; from < frames; from += segment) {
        char path[4096];
        int n = snprintf(path, sizeof path, "%s/%05d.bin", dir, from / segment);
        REQUIRE(n > 0 && n < sizeof path, "Preview path too long");
        Encoder *enc = open_encoder(d, path, w, height, bitrate, hevc, (fps + 1) / 2, fps);
        if (!enc)
            return -1;
        int rc = 0;
        for (int f = from; !rc && f < MIN(frames, from + segment); f++)
            @autoreleasepool {
                rc = decoder_draw(decoder, f, input, stats, GPU_EVENTS);
                if (!rc) {
                    Compute c = kernel(@"preview");
                    [c setTexture:textures[@(input)] atIndex:0];
                    [c setTexture:textures[@(output)] atIndex:1];
                    dispatch(c, w, height);
                    rc = encoder_write(enc, output);
                }
            }
        if (!rc)
            rc = encoder_finish(enc);
        encoder_close(enc);
        if (rc)
            return -1;
    }
    return 0;
}
int gpu_preview_rate(Device *d, const char *file, int w, int h, int alpha, int tick, uint8_t *pixels,
                     size_t size, const char *dir, int segment, int hevc, int fps) {
    @autoreleasepool {
        Decoder *decoder = decoder_open(d, file, w, h, fps, alpha);
        if (!decoder)
            return -1;
        uint32_t input = metal_texture(w, h, 1), output = pixels ? 0 : metal_texture(w, alpha ? h * 2 : h, 0);
        int rc = preview(d, decoder, w, h, alpha, tick, pixels, size, dir, segment, hevc, fps, input, output);
        metal_release(input);
        metal_release(output);
        decoder_close(decoder);
        return rc;
    }
}
