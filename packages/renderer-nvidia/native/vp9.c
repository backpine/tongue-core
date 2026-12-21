// Only undersized VP9 needs libvpx. Keep it optional on NVDEC-only installations.
#include "device.h"
#include <vpx/vp8dx.h>
#include <vpx/vpx_decoder.h>
#ifdef _WIN32
// vcpkg builds libvpx for MSVC only as a static library, so Windows links it in.
typedef int Library;
#define dlopen(name, flags) 1
#define dlclose(library) ((void)(library))
#define LIBVPX "libvpx"
static void *dlsym(Library library, const char *name) {
    (void)library;
    if (!strcmp(name, "vpx_codec_vp9_dx")) return (void *)vpx_codec_vp9_dx;
    if (!strcmp(name, "vpx_codec_dec_init_ver")) return (void *)vpx_codec_dec_init_ver;
    if (!strcmp(name, "vpx_codec_decode")) return (void *)vpx_codec_decode;
    if (!strcmp(name, "vpx_codec_get_frame")) return (void *)vpx_codec_get_frame;
    if (!strcmp(name, "vpx_codec_destroy")) return (void *)vpx_codec_destroy;
    return NULL;
}
#else
#include <dlfcn.h>
#define LIBVPX "libvpx.so.9 (libvpx9)"
typedef void *Library;
#endif

struct Vp9 {
    Library library;
    __typeof__(&vpx_codec_decode) decode;
    __typeof__(&vpx_codec_get_frame) frame;
    __typeof__(&vpx_codec_destroy) destroy;
    vpx_codec_ctx_t ctx;
    vpx_image_t *image;
    uint8_t *uv;
};

Vp9 *vp9_open(void) {
    Vp9 *v = calloc(1, sizeof *v);
    if (!v) {
        problem("Cannot allocate VP9 decoder");
        return NULL;
    }
    v->library = dlopen("libvpx.so.9", RTLD_NOW | RTLD_LOCAL);
    if (v->library) {
        __typeof__(&vpx_codec_vp9_dx) codec = dlsym(v->library, "vpx_codec_vp9_dx");
        __typeof__(&vpx_codec_dec_init_ver) init = dlsym(v->library, "vpx_codec_dec_init_ver");
        v->decode = dlsym(v->library, "vpx_codec_decode");
        v->frame = dlsym(v->library, "vpx_codec_get_frame");
        v->destroy = dlsym(v->library, "vpx_codec_destroy");
        if (codec && init && v->decode && v->frame && v->destroy &&
            init(&v->ctx, codec(), NULL, 0, VPX_DECODER_ABI_VERSION) == VPX_CODEC_OK) return v;
        dlclose(v->library);
    }
    free(v);
    problem("VP9 input below the NVDEC minimum requires a working " LIBVPX);
    return NULL;
}

void vp9_close(Vp9 *v) {
    if (!v) return;
    v->destroy(&v->ctx);
    dlclose(v->library);
    free(v->uv);
    free(v);
}

int vp9_decode(Vp9 *v, const uint8_t *data, unsigned size, unsigned w, unsigned h) {
    if (v->decode(&v->ctx, data, size, NULL, 0) != VPX_CODEC_OK)
        return problem("Invalid VP9 packet (%d)", v->ctx.err);
    vpx_codec_iter_t it = NULL;
    vpx_image_t *image = v->frame(&v->ctx, &it);
    if (!image || image->fmt != VPX_IMG_FMT_I420 || image->d_w != w || image->d_h != h ||
        image->stride[0] < (int)w || image->stride[1] < (int)w / 2 || image->stride[2] < (int)w / 2 ||
        v->frame(&v->ctx, &it))
        return problem("Expected one fixed-size 8-bit 4:2:0 VP9 picture");
    // libvpx keeps this view alive until the next packet on this lane.
    v->image = image;
    return 0;
}

int vp9_upload(Vp9 *v, Device *d, Planes *p, bool mask) {
    vpx_image_t *image = v->image;
    // The shader reads only luma from the mask. Interleave the color
    // chroma into NV12 once per requested frame, respecting libvpx padding.
    if (!mask) {
        if (!v->uv) v->uv = malloc((size_t)p->width * p->height / 2);
        if (!v->uv) return problem("Cannot allocate VP9 chroma");
        for (int y = 0; y < p->height / 2; y++) {
            const uint8_t *u = image->planes[1] + y * image->stride[1];
            const uint8_t *cr = image->planes[2] + y * image->stride[2];
            uint8_t *row = v->uv + y * p->width;
            for (int x = 0; x < p->width / 2; x++) {
                row[2*x] = u[x];
                row[2*x+1] = cr[x];
            }
        }
    }
    return upload_host(d, p, image->planes[0], image->stride[0], v->uv);
}
