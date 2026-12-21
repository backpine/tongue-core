#pragma once
#ifdef _WIN32
// WGL replaces EGL on Windows. The shared GLES code compares the current context.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "wgl.h"
#define eglGetCurrentContext wglGetCurrentContext
#define PRINTF_LIKE
#else
#include <epoxy/egl.h>
#include <epoxy/gl.h>
#define PRINTF_LIKE __attribute__((format(printf,1,2)))
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#include <string.h>
#include <ffnvcodec/dynlink_cuda.h>
#include <ffnvcodec/dynlink_nvcuvid.h>
#include <ffnvcodec/nvEncodeAPI.h>

#define API(name) extern t##name name
API(cuInit);
API(cuDeviceGetName);
API(cuDeviceGetPCIBusId);
API(cuCtxCreate_v2);
API(cuCtxDestroy_v2);
API(cuGraphicsGLRegisterImage);
API(cuGraphicsUnregisterResource);
API(cuGraphicsMapResources);
API(cuGraphicsUnmapResources);
API(cuGraphicsSubResourceGetMappedArray);
API(cuMemcpy2D_v2);
API(cuStreamSynchronize);
extern tcuArray3DCreate cuArray3DCreate_v2;
API(cuArrayDestroy);
API(cuvidGetDecoderCaps);
API(cuvidCreateDecoder);
API(cuvidDestroyDecoder);
API(cuvidDecodePicture);
API(cuvidGetDecodeStatus);
API(cuvidMapVideoFrame64);
API(cuvidUnmapVideoFrame64);
API(cuvidCreateVideoParser);
API(cuvidParseVideoData);
API(cuvidDestroyVideoParser);
#undef API

typedef struct {
#ifdef _WIN32
    HGLRC context;
    HWND window;
    HDC dc;
#else
    EGLContext context;
    EGLDisplay display;
#endif
    CUcontext cuda;
    NV_ENCODE_API_FUNCTION_LIST api;
    char driver[512];
    GLuint unpack, downsample, output, fbo, vao, resize, scratch;
    int capacity_w, capacity_h;
    uint32_t live, peak, allocated, imports, syncs, encoded, decoded, readbacks;
    uint32_t software_frames, uploads;
    uint64_t bytes, peak_bytes, budget;
} Device;
#include "../../../native/include/gpu.h"

typedef struct {
    GLuint textures[2];
    CUgraphicsResource resources[2];
    int width, height;
    unsigned count;
    uint64_t bytes;
} Planes;

const char *gpu_error(void);
int problem(const char *, ...) PRINTF_LIKE;
int gpu_setup(Device *);
int planes_open(Device *, Planes *, int, int, unsigned);
void planes_close(Device *, Planes *);
int upload_planes(Device *, Planes *, CUdeviceptr, size_t);
int pack_planes(Device *, Planes *, CUarray);
static inline bool presentation_rate(int fps) {
    return fps == 24 || fps == 25 || fps == 30 || fps == 50 || fps == 60;
}
static inline bool picture_size(unsigned w, unsigned h) {
    return w && h && w <= 4096 && h <= 4096 && !((w | h) & 1) && w * h <= 4096 * 2160;
}
int unpack_textures(Device *, int, int, const GLuint[2], const GLuint *, GLuint, int, int);
int draw_nv12(Device *, GLuint, const GLuint[2], int, int);

typedef struct Encoder Encoder;
Encoder *encoder_open_rate(Device *, const char *, int, int, int, int, int, int);
int encoder_write(Encoder *, GLuint);
int encoder_finish(Encoder *);
void encoder_close(Encoder *);

typedef struct Decoder Decoder;
Decoder *decoder_open(Device *, const char *, int, int, double, int);
int decoder_draw(Decoder *, int, GLuint, uint32_t *, unsigned);
int decoder_ticks(const char *, double);
void decoder_close(Decoder *);

typedef struct Vp9 Vp9;
Vp9 *vp9_open(void);
void vp9_close(Vp9 *);
int vp9_decode(Vp9 *, const uint8_t *, unsigned, unsigned, unsigned);
int vp9_upload(Vp9 *, Device *, Planes *, bool);
int upload_host(Device *, Planes *, const uint8_t *, size_t, const uint8_t *);
