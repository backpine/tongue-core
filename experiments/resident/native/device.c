// Hardware AVFrames remain referenced until all EGL consumers have finished.
// GL and VA must refer to the same render node. Reject implicit graphics fallback.
#include "device.h"
#ifndef TONGUE_VLD
#include <libavutil/hwcontext_drm.h>
#endif
#include <drm_fourcc.h>
#include <sys/stat.h>
#include <stdarg.h>
#include <stdlib.h>

static _Thread_local char failure[1024];

int problem(const char *fmt, ...) {
    va_list args;
    va_start(args, fmt);
    vsnprintf(failure, sizeof failure, fmt, args);
    va_end(args);
    return -1;
}
const char *resident_error(void) { return failure; }

#ifndef EGL_DRM_RENDER_NODE_FILE_EXT
#define EGL_DRM_RENDER_NODE_FILE_EXT 0x3377
#endif
static int same_device(EGLDisplay display, const char *node) {
    EGLAttrib raw = 0;
    if (!epoxy_has_egl_extension(display, "EGL_EXT_image_dma_buf_import_modifiers") ||
        !eglQueryDisplayAttribEXT(display, EGL_DEVICE_EXT, &raw))
        return problem("EGL device / DMA-BUF modifiers unavailable");
    EGLDeviceEXT device;
    _Static_assert(sizeof device == sizeof raw, "EGL handle width");
    memcpy(&device, &raw, sizeof device);
    const char *actual = eglQueryDeviceStringEXT(device, EGL_DRM_RENDER_NODE_FILE_EXT);
    struct stat a, b;
    if (!actual || stat(actual, &a) || stat(node, &b) || !S_ISCHR(a.st_mode) || a.st_rdev != b.st_rdev)
        return problem("EGL node %s does not match VA node %s", actual ? actual : "unknown", node);
    return 0;
}

void resident_close(Device *d) {
    if (!d)
        return;
    glFinish();
    glDeleteTextures(1, &d->scratch);
    glDeleteProgram(d->resize);
    glDeleteProgram(d->unpack);
    glDeleteProgram(d->downsample);
    glDeleteProgram(d->output);
    glDeleteFramebuffers(1, &d->fbo);
    glDeleteVertexArrays(1, &d->vao);
#ifndef TONGUE_VLD
    av_buffer_unref(&d->va);
#endif
    free(d);
}
Device *resident_open(const char *node) {
    Device *d = calloc(1, sizeof *d);
    if (!d) {
        problem("device allocation failed");
        return NULL;
    }
    d->display = eglGetCurrentDisplay();
    d->context = eglGetCurrentContext();
    if (!d->context || !d->display) {
        free(d);
        problem("no active GLES context");
        return NULL;
    }
    if (same_device(d->display, node) < 0)
        goto fail;
    if (strlen(node) >= sizeof d->node) {
        problem("render node path too long");
        goto fail;
    }
    strcpy(d->node, node);
    if (resident_setup(d) < 0)
        goto fail;
    return d;
fail:
    resident_close(d);
    return NULL;
}

#ifndef TONGUE_VLD
// Phase 3 owns its display. Only video input or the legacy encoder needs libavutil's VA device.
int ensure_av_device(Device *d) {
    if (d->va)
        return 0;
    int rc = av_hwdevice_ctx_create(&d->va, AV_HWDEVICE_TYPE_VAAPI, d->node, NULL, 0);
    return rc < 0 ? problem("VAAPI %s: %s", d->node, av_err2str(rc)) : 0;
}

void release_planes(Planes *p) {
    glDeleteTextures(2, p->textures);
    av_frame_free(&p->mapping);
    *p = (Planes){0};
}

// Export separate R8 and GR88 planes. Padding, offset, stride and modifier belong
// to the exporter. The visible area may be smaller than the allocated surface.
static int import_plane(Device *d, const AVDRMFrameDescriptor *drm, int i, int w, int h, GLuint texture) {
    const AVDRMLayerDescriptor *l = &drm->layers[i];
    const AVDRMPlaneDescriptor *p = &l->planes[0];
    if (l->nb_planes != 1 || l->format != (i ? DRM_FORMAT_GR88 : DRM_FORMAT_R8) || p->object_index < 0 ||
        p->object_index >= drm->nb_objects)
        return problem("unexpected NV12 plane %d format %#x", i, l->format);
    const AVDRMObjectDescriptor *o = &drm->objects[p->object_index];
    if (p->pitch <= 0 || p->pitch > INT_MAX || p->offset < 0 || p->offset > INT_MAX)
        return problem("unsupported pitch/offset");
    return import_dma_plane(d, i, w, h, texture, l->format, o->fd, p->pitch, p->offset, o->format_modifier);
}

#endif

int import_dma_plane(Device *d, int i, int w, int h, GLuint texture, uint32_t format, int fd, int pitch,
                     int offset, uint64_t modifier) {
    if (fd < 0 || pitch <= 0 || offset < 0 || format != (i ? DRM_FORMAT_GR88 : DRM_FORMAT_R8))
        return problem("unsupported DMA plane %d", i);
    EGLint attrs[] = {EGL_WIDTH,
                      w,
                      EGL_HEIGHT,
                      h,
                      EGL_LINUX_DRM_FOURCC_EXT,
                      format,
                      EGL_DMA_BUF_PLANE0_FD_EXT,
                      fd,
                      EGL_DMA_BUF_PLANE0_OFFSET_EXT,
                      offset,
                      EGL_DMA_BUF_PLANE0_PITCH_EXT,
                      pitch,
                      EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT,
                      modifier & UINT32_MAX,
                      EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT,
                      modifier >> 32,
                      EGL_NONE};
    if (modifier == DRM_FORMAT_MOD_INVALID)
        attrs[12] = EGL_NONE;
    EGLImageKHR image = eglCreateImageKHR(d->display, EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, NULL, attrs);
    if (image == EGL_NO_IMAGE_KHR)
        return problem("import plane %d %dx%d failed EGL %#x", i, w, h, eglGetError());
    glBindTexture(GL_TEXTURE_2D, texture);
    glEGLImageTargetTexture2DOES(GL_TEXTURE_2D, image);
    eglDestroyImageKHR(d->display, image);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    GLenum e = glGetError();
    if (e)
        return problem("plane %d texture: GL %#x", i, e);
    return 0;
}

#ifndef TONGUE_VLD
int bind_planes(Device *d, AVFrame *frame, bool write, Planes *out) {
    if (eglGetCurrentContext() != d->context || frame->format != AV_PIX_FMT_VAAPI || !frame->hw_frames_ctx)
        return problem("lost device context or non-hardware frame");
    void *context = frame->hw_frames_ctx->data;
    AVHWFramesContext *pool = context;
    if (pool->sw_format != AV_PIX_FMT_NV12)
        return problem("expected NV12 surface");
    out->mapping = av_frame_alloc();
    if (!out->mapping)
        return problem("no mapping descriptor");
    out->mapping->format = AV_PIX_FMT_DRM_PRIME;
    int access = write ? (AV_HWFRAME_MAP_WRITE | AV_HWFRAME_MAP_OVERWRITE) : AV_HWFRAME_MAP_READ;
    int rc = av_hwframe_map(out->mapping, frame, access | AV_HWFRAME_MAP_DIRECT);
    if (rc < 0) {
        problem("VA → DRM direct map: %s", av_err2str(rc));
        goto fail;
    }
    const void *data = out->mapping->data[0];
    const AVDRMFrameDescriptor *drm = data;
    if (!drm || drm->nb_layers != 2) {
        problem("expected two exported layers");
        goto fail;
    }
    glActiveTexture(GL_TEXTURE0);
    glGenTextures(2, out->textures);
    for (int i = 0; i < 2; i++) {
        if (import_plane(d, drm, i, pool->width >> i, pool->height >> i, out->textures[i]) < 0)
            goto fail;
    }
    return 0;
fail:
    release_planes(out);
    return -1;
}
#endif
