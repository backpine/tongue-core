#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>

// crates/media/src/packets.rs. Only compressed data crosses this boundary.
// Description lives until close, packet views expire at the next read.
typedef struct InputReader InputReader;
typedef struct {
    uint32_t codec, width, height, scale, alpha, full_range, count, config_size;
    int64_t duration, origin;
    const uint8_t *config;
} InputDescription;
typedef struct {
    const uint8_t *data, *mask;
    uint32_t size, mask_size;
} InputPacket;
InputReader *tongue_input_open(const char *, InputDescription *, char *, size_t);
void tongue_input_close(InputReader *);
bool tongue_input_time(const InputReader *, uint32_t, int64_t *, uint32_t *);
bool tongue_input_read(InputReader *, uint32_t, InputPacket *);
