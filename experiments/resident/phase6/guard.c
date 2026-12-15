// Only for validation. Eliminate software decode, frame download and libav
// device setup, then independently count successful VA submissions by profile.
#include <dlfcn.h>
#include <fcntl.h>
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <va/va.h>
static _Noreturn void reject(const char *api) {
    fprintf(stderr, "DECODE_GUARD %s\n", api);
    fflush(stderr);
    _Exit(89);
}
const AVCodec *avcodec_find_decoder(enum AVCodecID id) { reject(__func__); }
const AVCodec *avcodec_find_decoder_by_name(const char *name) { reject(__func__); }
int avcodec_open2(AVCodecContext *ctx, const AVCodec *c, AVDictionary **options) { reject(__func__); }
int avcodec_send_packet(AVCodecContext *ctx, const AVPacket *pkt) { reject(__func__); }
int avcodec_receive_frame(AVCodecContext *ctx, AVFrame *f) { reject(__func__); }
int av_hwdevice_ctx_create(AVBufferRef **dev, enum AVHWDeviceType type, const char *name, AVDictionary *options,
                           int flags) {
    reject(__func__);
}
VAStatus vaDeriveImage(VADisplay d, VASurfaceID s, VAImage *img) { reject(__func__); }
static void *resolve(const char *name) {
    static void *h;
    if (!h)
        h = dlopen("libva.so.2", RTLD_NOW | RTLD_LOCAL);
    void *fn = h ? dlsym(h, name) : NULL;
    if (!fn)
        reject(name);
    return fn;
}
static void event(VADisplay d, const char *tag, unsigned a, unsigned b) {
    const char *file = getenv("TONGUE_DECODE_TRACE");
    if (!file)
        return;
    char line[148];
    int n = snprintf(line, sizeof line, "%d %p %s %u %u\n", getpid(), d, tag, a, b);
    int fd = open(file, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600);
    if (fd < 0 || n < 0 || (unsigned)n >= sizeof line || write(fd, line, n) != n)
        reject("write trace");
    close(fd);
}
VAStatus vaCreateConfig(VADisplay d, VAProfile profile, VAEntrypoint entry, VAConfigAttrib *attrs, int count,
                        VAConfigID *id) {
    __typeof__(&vaCreateConfig) real = resolve(__func__);
    VAStatus rc = real(d, profile, entry, attrs, count, id);
    if (!rc) {
        const char *name = profile == VAProfileH264High      ? "h264"
                           : profile == VAProfileHEVCMain    ? "hevc"
                           : profile == VAProfileVP9Profile0 ? "vp9"
                                                             : "other";
        event(d, name, entry == VAEntrypointVLD ? 1 : entry == VAEntrypointEncSlice ? 2 : 0, *id);
    }
    return rc;
}
VAStatus vaEndPicture(VADisplay d, VAContextID ctx) {
    __typeof__(&vaEndPicture) real = resolve(__func__);
    VAStatus rc = real(d, ctx);
    if (!rc)
        event(d, "picture", ctx, 0);
    return rc;
}
VAStatus vaExportSurfaceHandle(VADisplay d, VASurfaceID s, uint32_t type, uint32_t flags, void *descriptor) {
    __typeof__(&vaExportSurfaceHandle) real = resolve(__func__);
    VAStatus rc = real(d, s, type, flags, descriptor);
    if (!rc)
        event(d, "export", s, flags);
    return rc;
}
