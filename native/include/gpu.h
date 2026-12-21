#pragma once
#include <stdint.h>

// API 1 stays binary compatible. New output revisions add a sized capabilities
// call. The first four words match the longest historical limits buffer.
enum {
    GPU_API = 1,
    GPU_DECODED = 0, GPU_SEEK = 1, GPU_REWIND = 2, GPU_HIT = 3,
    GPU_HOLD = 4, GPU_SKIP = 5, GPU_DETAIL = 6, GPU_EVENTS = 7,
    GPU_LIVE = 0, GPU_PEAK = 1, GPU_TOTAL = 2, GPU_IMPORTS = 3, GPU_WAITS = 4,
    GPU_ENCODED = 5, GPU_FRAMES = 6, GPU_READBACKS = 7, GPU_SURFACE_KIB = 8,
    GPU_VRAM_KIB = 9, GPU_GTT_KIB = 10, GPU_METRICS = 11,
    GPU_MAX_W = 0, GPU_MAX_H = 1, GPU_MIN_W = 2, GPU_MIN_H = 3,
    GPU_VP9_MIN_W = 4, GPU_VP9_MIN_H = 5, GPU_VP9_MAX_W = 6, GPU_VP9_MAX_H = 7,
    GPU_CAPS = 8, GPU_CAPS_VERSION = 2
};

int gpu_encode_limits(Device *, int, uint32_t *);
int gpu_capabilities(Device *, int, uint32_t *, unsigned, unsigned);
