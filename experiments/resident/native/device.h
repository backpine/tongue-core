#pragma once
#include <epoxy/egl.h>
#include <epoxy/gl.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

typedef struct {
    AVBufferRef *va;
    GLuint unpack, downsample, output, fbo, vao, resize, scratch;
    int capacity_w, capacity_h;
    EGLContext context;
    EGLDisplay display;
} Device;

typedef struct {
    AVFrame *mapping;
    GLuint textures[2];
} Planes;

int problem(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
const char *resident_error(void);
#define TRY(call)                                                                                            \
    do {                                                                                                     \
        int rc_ = (call);                                                                                    \
        if (rc_ < 0)                                                                                         \
            return problem("%s: %s", #call, av_err2str(rc_));                                                \
    } while (0)
int bind_planes(Device *d, AVFrame *frame, bool write, Planes *out);
void release_planes(Planes *p);
int resident_setup(Device *d);
int unpack_nv12(Device *d, AVFrame *frame, GLuint target, int w, int h);
int pack_nv12(Device *d, GLuint root, AVFrame *frame);
