#define _GNU_SOURCE
#include <fcntl.h>
#include <unistd.h>
#include <gbm.h>
#include <va/va_drm.h>
#include <va/va_drmcommon.h>
#include "device.h"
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
const char *gpu_error(void) { return failure; }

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

void gpu_close(Device *d) {
    if (!d) return;
    if (d->context != EGL_NO_CONTEXT) {
        if (eglGetCurrentContext() == d->context) {
            glFinish();
            eglMakeCurrent(d->display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        }
        eglDestroyContext(d->display, d->context);
    }
    if (d->display != EGL_NO_DISPLAY) eglTerminate(d->display);
    if (d->gbm) gbm_device_destroy(d->gbm);
    if (d->va) vaTerminate(d->va);
    if (d->fd >= 0) close(d->fd);
    free(d);
}

static int initialize(Device *d, const char *node) {
    d->fd = open(node, O_RDWR | O_CLOEXEC);
    if (d->fd < 0) return problem("cannot open DRM render node %s", node);
    int major, minor;
    VADisplay va = vaGetDisplayDRM(d->fd);
    if (!va || vaInitialize(va, &major, &minor) != VA_STATUS_SUCCESS)
        return problem("VA initialization failed on %s", node);
    d->va = va;
    const char *driver = vaQueryVendorString(va);
    if (!driver || (!strstr(driver, "AMD") && !strstr(driver, "radeonsi")))
        return problem("expected AMD VA driver, got %s", driver ? driver : "unknown");
    d->gbm = gbm_create_device(d->fd);
    if (!d->gbm) return problem("GBM initialization failed");
    d->display = eglGetPlatformDisplayEXT(EGL_PLATFORM_GBM_KHR, d->gbm, NULL);
    if (!d->display || !eglInitialize(d->display, NULL, NULL) || !eglBindAPI(EGL_OPENGL_ES_API))
        return problem("cannot initialize GLES");
    if (same_device(d->display, node) < 0) return -1;
    EGLint attrs[] = { EGL_CONTEXT_MAJOR_VERSION, 3, EGL_CONTEXT_MINOR_VERSION, 2, EGL_NONE };
    d->context = eglCreateContext(d->display, EGL_NO_CONFIG_KHR, EGL_NO_CONTEXT, attrs);
    if (!d->context || !eglMakeCurrent(d->display, EGL_NO_SURFACE, EGL_NO_SURFACE, d->context))
        return problem("GLES 3.2 unavailable");
    return gpu_setup(d);
}

Device *gpu_open(const char *node, unsigned budget_mib) {
    Device *d = calloc(1, sizeof *d);
    if (!d) { problem("device allocation failed"); return NULL; }
    d->budget = (uint64_t)budget_mib << 20;
    if (initialize(d, node) < 0) { gpu_close(d); return NULL; }
    return d;
}

const char *gpu_driver(Device *d) { return vaQueryVendorString(d->va); }
int gpu_protocol(void) { return GPU_API; }

// Sample the one DRM client shared by VA and EGL. Summing duplicate file
// descriptors would count the same client several times. Some kernels omit this.
static void sample_memory(Device *d) {
    char path[64], line[256];
    snprintf(path, sizeof path, "/proc/self/fdinfo/%d", d->fd);
    FILE *file = fopen(path, "re");
    if (!file) return;
    while (fgets(line, sizeof line, file)) {
        unsigned value;
        if (sscanf(line, "drm-memory-vram: %u KiB", &value) == 1 && value > d->peak_vram_kib)
            d->peak_vram_kib = value;
        if (sscanf(line, "drm-memory-gtt: %u KiB", &value) == 1 && value > d->peak_gtt_kib)
            d->peak_gtt_kib = value;
    }
    fclose(file);
}

int gpu_metrics(Device *d, uint32_t *out, unsigned count) {
    uint32_t counters[GPU_METRICS] = {
        [GPU_LIVE] = d->live,
        [GPU_PEAK] = d->peak,
        [GPU_TOTAL] = d->allocated,
        [GPU_IMPORTS] = d->imports,
        [GPU_WAITS] = d->syncs,
        [GPU_ENCODED] = d->encoded,
        [GPU_FRAMES] = d->decoded,
        [GPU_READBACKS] = d->readbacks,
        [GPU_SURFACE_KIB] = (d->peak_bytes + 1023) >> 10,
        [GPU_VRAM_KIB] = d->peak_vram_kib,
        [GPU_GTT_KIB] = d->peak_gtt_kib,
    };
    if (count != sizeof counters / sizeof *out) return problem("invalid metrics ABI");
    memcpy(out, counters, sizeof counters);
    return 0;
}

int gpu_surface(Device *d, int w, int h, VASurfaceID *id) {
    uint64_t bytes = (uint64_t)w * h * 3 / 2;
    if (bytes > d->budget - d->bytes) return problem("NV12 surface budget exceeded");
    VASurfaceAttrib fmt = {.type = VASurfaceAttribPixelFormat, .flags = VA_SURFACE_ATTRIB_SETTABLE,
                           .value = {.type = VAGenericValueTypeInteger, .value.i = VA_FOURCC_NV12}};
    VAStatus rc = vaCreateSurfaces(d->va, VA_RT_FORMAT_YUV420, w, h, id, 1, &fmt, 1);
    if (rc) return problem("NV12 allocation failed: %s", vaErrorStr(rc));
    d->bytes += bytes;
    d->live++;
    d->allocated++;
    if (d->bytes > d->peak_bytes) d->peak_bytes = d->bytes;
    if (d->live > d->peak) d->peak = d->live;
    return 0;
}

void gpu_release(Device *d, int w, int h, VASurfaceID id) {
    if (vaDestroySurfaces(d->va, &id, 1) == VA_STATUS_SUCCESS) {
        d->bytes -= (uint64_t)w * h * 3 / 2;
        d->live--;
    }
}

int gpu_wait(Device *d, VASurfaceID id) {
    if (d->syncs++ % 15 == 0) sample_memory(d);
    VAStatus rc = vaSyncSurface(d->va, id);
    return rc ? problem("surface sync failed: %s", vaErrorStr(rc)) : 0;
}

static int import_dma_plane(Device *d, int i, int w, int h, GLuint texture, uint32_t format, int fd, int pitch,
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

// VA owns the storage. EGL retains the imported planes, so every exported fd
// can close immediately, including on a partial import.
int gpu_import(Device *d, VASurfaceID id, int w, int h, bool write, GLuint texture[2]) {
    VADRMPRIMESurfaceDescriptor desc = {0};
    uint32_t access = write ? VA_EXPORT_SURFACE_WRITE_ONLY : VA_EXPORT_SURFACE_READ_ONLY;
    VAStatus status = vaExportSurfaceHandle(d->va, id, VA_SURFACE_ATTRIB_MEM_TYPE_DRM_PRIME_2,
                                           access | VA_EXPORT_SURFACE_SEPARATE_LAYERS, &desc);
    if (status) return problem("surface export: %s", vaErrorStr(status));
    int rc = 0;
    if (desc.fourcc != VA_FOURCC_NV12 || desc.num_layers != 2 || desc.width < (unsigned)w ||
        desc.height < (unsigned)h || desc.num_objects > 4 || desc.width > INT_MAX || desc.height > INT_MAX) {
        rc = problem("invalid NV12 export");
        goto release;
    }
    if (!write) { w = desc.width; h = desc.height; }
    glActiveTexture(GL_TEXTURE0);
    glGenTextures(2, texture);
    for (int i = 0; i < 2; i++) {
        unsigned j = desc.layers[i].object_index[0];
        if (desc.layers[i].num_planes != 1 || j >= desc.num_objects ||
            desc.layers[i].pitch[0] > INT_MAX || desc.layers[i].offset[0] > INT_MAX) {
            rc = problem("invalid DMA plane layout");
            break;
        }
        rc = import_dma_plane(d, i, w >> i, h >> i, texture[i], desc.layers[i].drm_format,
                              desc.objects[j].fd, desc.layers[i].pitch[0], desc.layers[i].offset[0],
                              desc.objects[j].drm_format_modifier);
        if (rc < 0) break;
    }
    if (!rc) d->imports++;
release:
    for (unsigned i = 0; i < desc.num_objects && i < 4; i++) close(desc.objects[i].fd);
    return rc;
}

#include "../../../native/include/capabilities.h"
