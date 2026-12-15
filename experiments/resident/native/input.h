#pragma once
#include <stddef.h>
#include <stdint.h>

// ABI shared with phase45/reader/src/bridge.rs. All byte views belong to the
// input handle. Only compressed data is copied into the codec's padded packets.
typedef struct InputReader InputReader;
typedef struct {
    uint32_t codec, width, height, scale, alpha, full_range, count, config_size;
    int64_t duration, origin;
    const uint8_t *config;
} InputDescription;
typedef struct {
    const uint8_t *data, *mask;
    int64_t pts, dts, duration;
    uint32_t size, mask_size, key;
} InputPacket;

InputReader *tongue_input_open(const char *path, InputDescription *out, char *err, size_t cap);
void tongue_input_close(InputReader *handle);
int tongue_input_seek(InputReader *handle, int64_t pts);
int tongue_input_next(InputReader *handle, InputPacket *out);
