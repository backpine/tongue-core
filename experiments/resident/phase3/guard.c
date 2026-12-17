// Audit-only encoder tripwires. Combine with tests/no-readback.c.
// libavcodec decoding and the decoder's VA format probes are allowed.
#include <libavcodec/avcodec.h>
#include <stdio.h>
#include <stdlib.h>
static _Noreturn void reject(const char *name) {
    fprintf(stderr, "PHASE3_GUARD %s\n", name);
    fflush(stderr);
    _Exit(86);
}
const AVCodec *avcodec_find_encoder_by_name(const char *name) { reject(__func__); }
const AVCodec *avcodec_find_encoder(enum AVCodecID id) { reject(__func__); }
int avcodec_send_frame(AVCodecContext *avctx, const AVFrame *frame) { reject(__func__); }
int avcodec_receive_packet(AVCodecContext *avctx, AVPacket *pkt) { reject(__func__); }

// LIBVA_TRACE derives filenames from thread id and second. Decoder and
// encoder displays on a single worker can overwrite each other's traces.
// Supply an independent trace prefix at each display initialization.
#include <dlfcn.h>
#include <va/va.h>
#include <unistd.h>
VAStatus vaInitialize(VADisplay dpy, int *major, int *minor) {
    static unsigned number;
    static void *library;
    if (!library)
        library = dlopen("libva.so.2", RTLD_NOW | RTLD_LOCAL);
    if (!library)
        reject("dlopen libva");
    VAStatus (*real_init)(VADisplay, int *, int *) = dlsym(library, "vaInitialize");
    if (!real_init)
        reject("resolve vaInitialize");
    const char *base = getenv("TONGUE_AUDIT_PREFIX");
    if (base) {
        char path[4096];
        int n = snprintf(path, sizeof path, "%s.%d.%u", base, getpid(), ++number);
        if (n < 1 || n >= (int)sizeof(path) || setenv("LIBVA_TRACE", path, 1))
            reject("trace prefix");
    }
    return real_init(dpy, major, minor);
}
