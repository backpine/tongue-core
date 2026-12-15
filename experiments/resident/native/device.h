#pragma once
#include <epoxy/egl.h>
#include <epoxy/gl.h>
#include <stdint.h>
#include <limits.h>
#ifndef TONGUE_VLD
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libavutil/pixdesc.h>
#endif
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

typedef struct {
#ifndef TONGUE_VLD
    AVBufferRef *va;
#endif
    char node[4096];
    GLuint unpack, downsample, output, fbo, vao, resize, scratch;
    int capacity_w, capacity_h;
    EGLContext context;
    EGLDisplay display;
} Device;

#ifndef TONGUE_VLD
typedef struct {
    AVFrame *mapping;
    GLuint textures[2];
} Planes;
#endif

int problem(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
const char *resident_error(void);
#ifndef TONGUE_VLD
#define TRY(call)                                                                                            \
    do {                                                                                                     \
        int rc_ = (call);                                                                                    \
        if (rc_ < 0)                                                                                         \
            return problem("%s: %s", #call, av_err2str(rc_));                                                \
    } while (0)
int bind_planes(Device *d, AVFrame *frame, bool write, Planes *out);
void release_planes(Planes *p);
int unpack_nv12(Device *d, AVFrame *frame, AVFrame *alpha, GLuint target, int w, int h);
int pack_nv12(Device *d, GLuint root, AVFrame *frame);

int ensure_av_device(Device *d);
#endif
int resident_setup(Device *d);
int unpack_textures(Device *d, int src_width, int src_height, const GLuint color[2], const GLuint *alpha,
                    GLuint target, int w, int h);
int import_dma_plane(Device *d, int i, int w, int h, GLuint tex, uint32_t format, int fd, int pitch,
                     int offset, uint64_t modifier);
int draw_nv12(Device *d, GLuint root, const GLuint textures[2], int width, int height);

typedef struct DirectVA DirectVA;
DirectVA *direct_open(Device *device, const char *path, int width, int height, double fps, int qp, int hevc);
int direct_write(DirectVA *v, GLuint root);
int direct_finish(DirectVA *v);
void direct_close(DirectVA *v);

DirectVA *transcode_open(Device *device,const char *path,int w,int h,int qp,int gop);
