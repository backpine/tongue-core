#pragma once
#include <epoxy/egl.h>
#include <epoxy/gl.h>
#include <va/va.h>
#include <stdint.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

// One worker owns a single DRM fd, EGL context and VA display. Nothing here
// outlives that thread. The raster borrows the context while the session is live.
typedef struct {
    int fd;
    struct gbm_device *gbm;
    VADisplay va;
    EGLContext context;
    EGLDisplay display;
    GLuint unpack, downsample, output, fbo, vao, resize, scratch;
    int capacity_w, capacity_h;
    uint32_t live, peak, allocated, imports, syncs, encoded, decoded, readbacks;
    uint64_t bytes, peak_bytes, budget;
    uint32_t peak_vram_kib, peak_gtt_kib;
} Device;
#include "../../../native/include/gpu.h"

int problem(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
const char *gpu_error(void);
Device *gpu_open(const char *node, unsigned budget_mib);
void gpu_close(Device *d);
int gpu_setup(Device *d);
int gpu_encode_limits(Device *, int, uint32_t *);
static inline bool presentation_rate(int fps) {
    return fps == 24 || fps == 25 || fps == 30 || fps == 50 || fps == 60;
}
// radeonsi writes HEVC in 64-wide coding tree units and requires a
// width above 128. Keep the visible rectangle separate on both paths.
static inline unsigned coded_width(unsigned width, bool hevc) {
    if (hevc) return width <= 128 ? 192 : (width + 63) & ~63u;
    return (width + 15) & ~15u;
}
static inline bool picture_size(unsigned w, unsigned h) {
    return w && h && w <= 4096 && h <= 4096 && !((w | h) & 1) && w * h <= 4096 * 2160;
}
int gpu_surface(Device *, int, int, VASurfaceID *);
void gpu_release(Device *, int, int, VASurfaceID);
int gpu_import(Device *, VASurfaceID, int, int, bool, GLuint[2]);
int gpu_wait(Device *, VASurfaceID);
int unpack_textures(Device *, int, int, const GLuint[2], const GLuint *, GLuint, int, int);
int queue_nv12(Device *, GLuint, const GLuint[2], int, int);

typedef struct Encoder Encoder;
Encoder *encoder_open(Device *, const char *, int, int, int, int, int);
Encoder *encoder_open_rate(Device *, const char *, int, int, int, int, int, int);
int encoder_write(Encoder *, GLuint);
int encoder_finish(Encoder *);
void encoder_close(Encoder *);

typedef struct Decoder Decoder;
Decoder *decoder_open(Device *, const char *, int, int, double, int);
int decoder_draw(Decoder *, int, GLuint, uint32_t *, unsigned);
int decoder_ticks(const char *, double);
void decoder_close(Decoder *);
