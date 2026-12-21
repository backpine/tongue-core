#include "device.h"
#include <stdarg.h>
#ifdef _WIN32
#define strcasecmp _stricmp
#else
#include <strings.h>
#endif

static _Thread_local char message[1024];
int problem(const char *fmt, ...) {
    va_list args;
    va_start(args, fmt);
    vsnprintf(message, sizeof message, fmt, args);
    va_end(args);
    return -1;
}
const char *gpu_error(void) { return message; }
int gpu_protocol(void) { return GPU_API; }
const char *gpu_driver(Device *d) { return d->driver; }
int gpu_metrics(Device *d, uint32_t *out, unsigned n) {
    uint32_t values[GPU_METRICS] = {
        [GPU_LIVE] = d->live,
        [GPU_PEAK] = d->peak,
        [GPU_TOTAL] = d->allocated,
        [GPU_IMPORTS] = d->imports,
        [GPU_WAITS] = d->syncs,
        [GPU_ENCODED] = d->encoded,
        [GPU_FRAMES] = d->decoded,
        [GPU_READBACKS] = d->readbacks,
        [GPU_SURFACE_KIB] = (d->peak_bytes + 1023) / 1024,
        [GPU_VRAM_KIB] = 0,
        [GPU_GTT_KIB] = 0,
    };
    if (n != sizeof values / sizeof *values) return problem("metrics ABI mismatch");
    memcpy(out, values, sizeof values);
    return 0;
}
void gpu_close(Device *d) {
    if (!d) return;
    if (d->cuda) cuCtxDestroy_v2(d->cuda);
#ifdef _WIN32
    if (d->context) {
        wglMakeCurrent(NULL, NULL);
        wglDeleteContext(d->context);
    }
    if (d->dc) ReleaseDC(d->window, d->dc);
    if (d->window) DestroyWindow(d->window);
#else
    if (d->display) {
        eglMakeCurrent(d->display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (d->context) eglDestroyContext(d->display, d->context);
        eglTerminate(d->display);
    }
#endif
    free(d);
}

static int attach(Device *d, int ordinal, const char *address) {
    char name[128];
    if (cuCtxCreate_v2(&d->cuda, 0, ordinal) || cuDeviceGetName(name, sizeof name, ordinal))
        return problem("Cannot create CUDA context on %s", address);
    snprintf(d->driver, sizeof d->driver, "%s %s %s", name, address, glGetString(GL_VERSION));
    d->api.version = NV_ENCODE_API_FUNCTION_LIST_VER;
    if (NvEncodeAPICreateInstance(&d->api))
        return problem("NVENC API %d.%d unavailable", NVENCAPI_MAJOR_VERSION, NVENCAPI_MINOR_VERSION);
    return gpu_setup(d);
}

#ifdef _WIN32
// OpenGL ES 3.2 through WGL on a hidden window. On hybrid laptops opengl32.dll picks
// the integrated GPU for bun.exe unless the process asks NVIDIA Optimus for the
// high-performance GPU before its first context. CUDA then confirms which device
// the context runs on, so a context on another GPU fails instead of copying across.
extern tcuDeviceGetCount cuDeviceGetCount;
extern tcuGLGetDevices_v2 cuGLGetDevices_v2;

typedef HGLRC (WINAPI *CreateContextAttribs)(HDC, HGLRC, const int *);
typedef const char *(WINAPI *ExtensionsString)(HDC);
enum {
    WGL_CONTEXT_MAJOR_VERSION_ARB = 0x2091, WGL_CONTEXT_MINOR_VERSION_ARB = 0x2092,
    WGL_CONTEXT_PROFILE_MASK_ARB = 0x9126, WGL_CONTEXT_ES2_PROFILE_BIT_EXT = 0x0004,
};

static int context(Device *d) {
    SetEnvironmentVariableA("SHIM_MCCOMPAT", "0x800000001");
    HINSTANCE instance = GetModuleHandleA(NULL);
    WNDCLASSA wc = {.style = CS_OWNDC, .lpfnWndProc = DefWindowProcA, .hInstance = instance,
        .lpszClassName = "tongue-nvidia"};
    RegisterClassA(&wc);
    d->window = CreateWindowExA(0, wc.lpszClassName, "", 0, 0, 0, 1, 1, NULL, NULL, instance, NULL);
    d->dc = d->window ? GetDC(d->window) : NULL;
    if (!d->dc) return problem("Cannot create the hidden OpenGL window (%lu)", GetLastError());
    PIXELFORMATDESCRIPTOR pfd = {.nSize = sizeof pfd, .nVersion = 1,
        .dwFlags = PFD_SUPPORT_OPENGL | PFD_DRAW_TO_WINDOW, .iPixelType = PFD_TYPE_RGBA, .cColorBits = 32};
    int format = ChoosePixelFormat(d->dc, &pfd);
    if (!format || !SetPixelFormat(d->dc, format, &pfd)) return problem("No OpenGL pixel format");
    HGLRC legacy = wglCreateContext(d->dc);
    if (!legacy || !wglMakeCurrent(d->dc, legacy)) return problem("Cannot create a WGL context");
    int attrs[] = {WGL_CONTEXT_MAJOR_VERSION_ARB, 3, WGL_CONTEXT_MINOR_VERSION_ARB, 2,
        WGL_CONTEXT_PROFILE_MASK_ARB, WGL_CONTEXT_ES2_PROFILE_BIT_EXT, 0};
    ExtensionsString extensions = (ExtensionsString)wglGetProcAddress("wglGetExtensionsStringARB");
    CreateContextAttribs create = (CreateContextAttribs)wglGetProcAddress("wglCreateContextAttribsARB");
    // The entry point table loads on the final context. Ask opengl32.dll directly here.
    PFNGLGETSTRINGPROC string = (PFNGLGETSTRINGPROC)GetProcAddress(GetModuleHandleA("opengl32.dll"), "glGetString");
    const char *renderer = string ? (const char *)string(GL_RENDERER) : NULL;
    char name[128];
    snprintf(name, sizeof name, "%s", renderer ? renderer : "no OpenGL renderer");
    const char *list = extensions ? extensions(d->dc) : NULL;
    d->context = create && list && strstr(list, "WGL_EXT_create_context_es2_profile") ? create(d->dc, NULL, attrs) : NULL;
    wglMakeCurrent(NULL, NULL);
    wglDeleteContext(legacy);
    if (!d->context || !wglMakeCurrent(d->dc, d->context))
        return problem("Cannot create an OpenGL ES 3.2 context on %s", name);
    return tongue_load_gl();
}

static int setup(Device *d, const char *bus) {
    int count = 0;
    if (cuInit(0) || cuDeviceGetCount(&count)) return problem("Cannot enumerate CUDA devices");
    for (int ordinal = 0; ordinal < count; ordinal++) {
        char address[32];
        if (cuDeviceGetPCIBusId(address, sizeof address, ordinal) || strcasecmp(bus, address)) continue;
        if (context(d)) return -1;
        CUdevice devices[8];
        unsigned found = 0;
        bool same = false;
        if (!cuGLGetDevices_v2(&found, devices, 8, CU_GL_DEVICE_LIST_ALL))
            for (unsigned i = 0; i < found && i < 8; i++) same |= devices[i] == ordinal;
        if (!same)
            return problem("OpenGL runs on %s, not the NVIDIA GPU at %s. Set the Windows graphics preference "
                "for bun.exe to High performance.", glGetString(GL_RENDERER), bus);
        return attach(d, ordinal, address);
    }
    return problem("No CUDA device at %s", bus);
}
#else
// EGL_NV_device_cuda gives the CUDA ordinal for this exact EGL device.
// Re-check its PCI address in every worker, including after ordinal remapping.
static int setup(Device *d, const char *bus) {
    EGLDeviceEXT devices[64];
    EGLint count = 0;
    if (cuInit(0) || !eglQueryDevicesEXT(64, devices, &count))
        return problem("Cannot enumerate CUDA/EGL devices");
    for (int i = 0; i < count; i++) {
        EGLAttrib ordinal;
        char address[32];
        if (!eglQueryDeviceAttribEXT(devices[i], EGL_CUDA_DEVICE_NV, &ordinal) ||
            cuDeviceGetPCIBusId(address, sizeof address, ordinal) || strcasecmp(bus, address)) continue;
        d->display = eglGetPlatformDisplayEXT(EGL_PLATFORM_DEVICE_EXT, devices[i], NULL);
        if (!d->display || !eglInitialize(d->display, NULL, NULL) || !eglBindAPI(EGL_OPENGL_ES_API))
            return problem("NVIDIA EGL initialization failed");
        EGLint attrs[] = {EGL_CONTEXT_MAJOR_VERSION, 3, EGL_CONTEXT_MINOR_VERSION, 2, EGL_NONE};
        d->context = eglCreateContext(d->display, EGL_NO_CONFIG_KHR, EGL_NO_CONTEXT, attrs);
        if (!d->context || !eglMakeCurrent(d->display, EGL_NO_SURFACE, EGL_NO_SURFACE, d->context))
            return problem("Cannot attach NVIDIA GLES 3.2 context (%#x)", eglGetError());
        return attach(d, (int)ordinal, address);
    }
    return problem("No CUDA-enabled EGL device at %s", bus);
}
#endif
Device *gpu_open(const char *bus, unsigned budget) {
    message[0] = 0;
    Device *d = calloc(1, sizeof *d);
    if (!d) return NULL;
    d->budget = budget * 1048576ULL;
    if (setup(d, bus)) {
        gpu_close(d);
        return NULL;
    }
    return d;
}

void planes_close(Device *d, Planes *p) {
    for (int i = 0; i < 2; i++)
        if (p->resources[i]) cuGraphicsUnregisterResource(p->resources[i]);
    glDeleteTextures(2, p->textures);
    d->live -= p->count;
    d->bytes -= p->bytes;
    memset(p, 0, sizeof *p);
}

int planes_open(Device *d, Planes *p, int w, int h, unsigned count) {
    uint64_t bytes = 3ULL * w * h * count / 2;
    if (bytes > d->budget - d->bytes) return problem("NV12 surface budget exceeded");
    p->width = w;
    p->height = h;
    p->bytes = bytes;
    p->count = count;
    d->bytes += bytes;
    d->live += count;
    d->allocated += count;
    if (d->live > d->peak) d->peak = d->live;
    if (d->bytes > d->peak_bytes) d->peak_bytes = d->bytes;
    glGenTextures(2, p->textures);
    for (int i = 0; i < 2; i++) {
        glBindTexture(GL_TEXTURE_2D, p->textures[i]);
        glTexStorage2D(GL_TEXTURE_2D, 1, i ? GL_RG8 : GL_R8, w >> i, h >> i);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        CUresult e = cuGraphicsGLRegisterImage(&p->resources[i], p->textures[i], GL_TEXTURE_2D, 0);
        if (e) return problem("CUDA/GLES plane %d registration failed (%d)", i, e);
        d->imports++;
    }
    return 0;
}

// Mapping transfers ownership from GLES to CUDA. Only small VP9 sources
// upload host planes. NVDEC and NVENC transfers stay on the device.
static int transfer(Device *d, Planes *p, CUdeviceptr ptr, size_t pitch, CUarray output,
                    const uint8_t *y, const uint8_t *uv) {
    CUresult rc = cuGraphicsMapResources(2, p->resources, NULL);
    if (rc) return problem("CUDA map failed (%d)", rc);
    for (int i = 0; i < 2 && !rc; i++) {
        if (i && y && !uv) break;
        CUarray array;
        rc = cuGraphicsSubResourceGetMappedArray(&array, p->resources[i], 0, 0);
        if (rc) break;
        CUDA_MEMCPY2D copy = {.WidthInBytes = p->width, .Height = p->height >> i};
        if (output) {
            copy.srcMemoryType = CU_MEMORYTYPE_ARRAY;
            copy.srcArray = array;
            copy.dstMemoryType = CU_MEMORYTYPE_ARRAY;
            copy.dstArray = output;
            copy.dstY = i ? p->height : 0;
        } else if (y) {
            copy.srcMemoryType = CU_MEMORYTYPE_HOST;
            copy.srcHost = i ? uv : y;
            copy.srcPitch = i ? (size_t)p->width : pitch;
            copy.dstMemoryType = CU_MEMORYTYPE_ARRAY;
            copy.dstArray = array;
        } else {
            copy.srcMemoryType = CU_MEMORYTYPE_DEVICE;
            copy.srcDevice = ptr;
            copy.srcPitch = pitch;
            copy.dstMemoryType = CU_MEMORYTYPE_ARRAY;
            copy.dstArray = array;
        }
        rc = cuMemcpy2D_v2(&copy);
        ptr += pitch * p->height;
    }
    CUresult end = cuGraphicsUnmapResources(2, p->resources, NULL);
    // Neither NVDEC surface reuse nor NVENC submission is a GL command.
    // Complete the CUDA work before releasing either codec's buffer.
    if (!end) end = cuStreamSynchronize(NULL);
    d->syncs++;
    return rc || end ? problem("CUDA plane transfer failed (%d, %d)", rc, end) : 0;
}

int upload_planes(Device *d, Planes *p, CUdeviceptr ptr, size_t pitch) {
    return transfer(d, p, ptr, pitch, NULL, NULL, NULL);
}

int upload_host(Device *d, Planes *p, const uint8_t *y, size_t pitch, const uint8_t *uv) {
    return transfer(d, p, 0, pitch, NULL, y, uv);
}

int pack_planes(Device *d, Planes *p, CUarray output) {
    return transfer(d, p, 0, 0, output, NULL, NULL);
}

// Count completed color/mask pairs, including packets skipped while seeking.
int gpu_software_video(Device *d, uint32_t *out, unsigned n) {
    if (!d || !out || n != 2) return problem("Invalid software video counters");
    out[0] = d->software_frames;
    out[1] = d->uploads;
    return 0;
}

#define TONGUE_NVDEC
#include "../../../native/include/capabilities.h"
