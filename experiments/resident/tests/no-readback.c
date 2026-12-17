// Test-only dynamic linker guard for the APIs used by our Linux renderers.
// No wrappers call through. One forbidden call fails the worker immediately.
#include <GLES3/gl3.h>
#include <libavutil/hwcontext.h>
#include <stdio.h>
#include <stdlib.h>
#include <va/va.h>

static _Noreturn void fail(const char *name) {
    fprintf(stderr, "Forbidden frame transfer: %s\n", name);
    fflush(stderr);
    _Exit(77);
}
void glReadPixels(GLint x, GLint y, GLsizei width, GLsizei height, GLenum format, GLenum type, void *data) {
    fail(__func__);
}
void *glMapBufferRange(GLenum target, GLintptr offset, GLsizeiptr length, GLbitfield access) {
    fail(__func__);
}
int av_hwframe_transfer_data(AVFrame *dst, const AVFrame *src, int flags) { fail(__func__); }
// vaDeriveImage creates a descriptor. FFmpeg probes one during VA pool
// creation. The trace test checks its lifetime before the first picture.
VAStatus vaGetImage(VADisplay d, VASurfaceID surface, int x, int y, unsigned int width, unsigned int height,
                    VAImageID image) {
    fail(__func__);
}
VAStatus vaPutImage(VADisplay d, VASurfaceID surface, VAImageID image, int x, int y, unsigned int w,
                    unsigned int h, int dx, int dy, unsigned int dw, unsigned int dh) {
    fail(__func__);
}
