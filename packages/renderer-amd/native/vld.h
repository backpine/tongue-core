#pragma once
#include "device.h"
#include "../../../native/include/input.h"
#include <va/va.h>
#include <stdlib.h>

enum { AVC = 1, HEVC = 2, VP9 = 3, MAX_SLOTS = 64 };
typedef struct {
    VASurfaceID id;
    GLuint texture[2];
    bool reference;
} Surface;
typedef struct Lane Lane;
typedef struct {
    int (*start)(Lane *, const InputDescription *);
    int (*decode)(Lane *, Surface *, const uint8_t *, unsigned, bool);
    void (*close)(Lane *);
} Codec;
struct Lane {
    Device *device;
    VADisplay display;
    VAContextID context;
    VAConfigID config;
    int width, height, allocated, format;
    unsigned coded_width, coded_height;
    Surface pool[MAX_SLOTS];
    const Codec *codec;
    void *state;
};
extern const Codec avc, hevc, vp9;
int submit(Lane *l, Surface *target, void *picture, unsigned psize, void *iq, unsigned isize, void *slice,
           unsigned ssize, const uint8_t *data, unsigned len);
#define CHECK(test, ...)                                                                                          \
    do {                                                                                                          \
        if (!(test))                                                                                              \
            return problem(__VA_ARGS__);                                                                          \
    } while (0)
