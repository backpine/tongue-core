#include "vld.h"
#include <math.h>

#define VA(call)                                                                                                  \
    do {                                                                                                          \
        VAStatus result_ = (call);                                                                                \
        CHECK(result_ == VA_STATUS_SUCCESS, "%s: %s", #call, vaErrorStr(result_));                                \
    } while (0)
int submit(Lane *l, Surface *target, void *picture, unsigned psize, void *iq, unsigned isize, void *slice,
           unsigned ssize, const uint8_t *data, unsigned len) {
    VABufferType types[] = {VAPictureParameterBufferType, VAIQMatrixBufferType, VASliceParameterBufferType,
                            VASliceDataBufferType};
    void *values[] = {picture, iq, slice, (void *)data};
    unsigned sizes[] = {psize, isize, ssize, len};
    VABufferID ids[4];
    int n = 0;
    VAStatus rc = VA_STATUS_SUCCESS;
    for (int i = 0; i < 4; i++) {
        if (!sizes[i])
            continue;
        rc = vaCreateBuffer(l->display, l->context, types[i], sizes[i], 1, values[i], &ids[n]);
        if (rc)
            break;
        n++;
    }
    if (!rc)
        rc = vaBeginPicture(l->display, l->context, target->id);
    if (!rc) {
        rc = vaRenderPicture(l->display, l->context, ids, n);
        VAStatus end = vaEndPicture(l->display, l->context);
        if (!rc)
            rc = end;
    }
    for (int i = 0; i < n; i++)
        vaDestroyBuffer(l->display, ids[i]);
    CHECK(!rc, "hardware decode submission: %s", vaErrorStr(rc));
    return 0;
}

static int setup_lane(Lane *l, Device *device, VADisplay display, const InputDescription *desc) {
    l->device = device;
    l->display = display;
    l->width = desc->width;
    l->height = desc->height;
    l->format = desc->codec;
    VAProfile profile;
    switch (l->format) {
    case AVC:
        l->codec = &avc;
        profile = VAProfileH264High;
        break;
    case HEVC:
        l->codec = &hevc;
        profile = VAProfileHEVCMain;
        break;
    case VP9:
        l->codec = &vp9;
        profile = VAProfileVP9Profile0;
        break;
    default:
        return problem("unsupported direct decode codec");
    }
    if (l->codec->start(l, desc) < 0)
        return -1;
    VAConfigAttrib rt = {.type = VAConfigAttribRTFormat, .value = VA_RT_FORMAT_YUV420};
    VA(vaCreateConfig(display, profile, VAEntrypointVLD, &rt, 1, &l->config));
    int height = l->format != VP9 ? (l->height + 15) & ~15 : l->height;
    VA(vaCreateContext(display, l->config, l->width, height, VA_PROGRESSIVE, NULL, 0, &l->context));
    return 0;
}
static int allocate(Lane *l, int slot) {
    if (slot < l->allocated)
        return 0;
    CHECK(slot == l->allocated && slot < MAX_SLOTS, "decoder surface budget");
    int height = l->format == VP9 ? l->height : (l->height + 15) & ~15;
    if (gpu_surface(l->device, l->width, height, &l->pool[slot].id) < 0) return -1;
    l->allocated++;
    return 0;
}
static int ready(Lane *l, int pos) {
    Surface *s = &l->pool[pos];
    if (gpu_wait(l->device, s->id) < 0) return -1;
    if (s->texture[0]) return 0;
    return gpu_import(l->device, s->id, l->width, l->height, false, s->texture);
}
static void close_lane(Lane *l) {
    if (!l->display)
        return;
    if (l->codec && l->state)
        l->codec->close(l);
    if (l->context != VA_INVALID_ID)
        vaDestroyContext(l->display, l->context);
    for (int i = 0; i < l->allocated; i++) {
        glDeleteTextures(2, l->pool[i].texture);
        gpu_release(l->device, l->width, l->format == VP9 ? l->height : (l->height + 15) & ~15, l->pool[i].id);
    }
    if (l->config != VA_INVALID_ID)
        vaDestroyConfig(l->display, l->config);
}

// Decode order stays in the native index. A sorted view chooses exactly the
// requested presentation time, even when a future reference was decoded first.
typedef struct {
    int tick, number;
} Moment;
typedef struct {
    int number;
    bool shown;
} Cached;
struct Decoder {
    InputReader *input;
    InputDescription desc;
    uint32_t *keys;
    Moment *order;
    int width, height, lanes, count, limit, cursor, last, previous;
    Lane lane[2];
    Cached cache[MAX_SLOTS];
};
static int cmp(const void *a, const void *b) {
    const Moment *x = a, *y = b;
    return x->tick != y->tick ? x->tick - y->tick : x->number - y->number;
}
static int ticks(int64_t dt, const InputDescription *info, double fps) {
    double t = dt * (fps / info->scale);
    return t >= 0 && t <= INT_MAX - 0.5 ? (int)(t + 0.5) : -1;
}
int decoder_ticks(const char *path, double fps) {
    InputDescription info;
    char error[256];
    InputReader *h = tongue_input_open(path, &info, error, sizeof error);
    if (!h)
        return problem("timeline: %s", error);
    tongue_input_close(h);
    int total = ticks(info.duration, &info, fps);
    return total > 0 ? total : problem("invalid presentation duration");
}
void decoder_close(Decoder *d) {
    if (!d)
        return;
    for (int i = 0; i < d->lanes; i++)
        close_lane(&d->lane[i]);
    tongue_input_close(d->input);
    free(d->order);
    free(d->keys);
    free(d);
}
static int setup(Decoder *d, Device *device, const char *path, int w, int h, double fps, int alpha) {
    char error[256];
    InputDescription *info = &d->desc;
    d->input = tongue_input_open(path, info, error, sizeof error);
    CHECK(d->input, "direct input: %s", error);
    CHECK(w > 0 && h > 0 && w <= 4096 && h <= 2304 &&
              !((w | h | info->width | info->height) & 1) && !info->full_range && info->width <= 4096 &&
              info->height <= 2304,
          "direct decode requires even, limited-range SDR dimensions");
    CHECK(alpha == (int)info->alpha && !!alpha == (info->codec == VP9), "video alpha metadata mismatch");
    CHECK(fps > 0 && fps <= 240, "invalid input frame clock");
    d->count = info->count;
    d->lanes = alpha ? 2 : 1;
    d->width = w;
    d->height = h;
    d->keys = calloc(d->count, sizeof *d->keys);
    d->order = calloc(d->count, sizeof *d->order);
    CHECK(d->keys && d->order, "packet index allocation");
    // Reserve about 48 MiB of NV12 per active source. Reference pictures
    // stay pinned. The device-wide budget also covers growth and the encoder.
    d->limit = 32 * 1024 * 1024 / (info->width * info->height * d->lanes);
    if (d->limit > 48)
        d->limit = 48;
    if (d->limit < 4)
        d->limit = 4;
    for (int i = 0; i < MAX_SLOTS; i++)
        d->cache[i].number = -1;
    for (int i = 0; i < d->count; i++) {
        int64_t pts;
        CHECK(tongue_input_time(d->input, i, &pts, &d->keys[i]), "short input index");
        CHECK(pts >= info->origin && (info->origin >= 0 || pts <= INT64_MAX + info->origin),
              "bad presentation time");
        int tick = ticks(pts - info->origin, info, fps);
        CHECK(tick >= 0, "presentation time overflow");
        d->order[i] = (Moment){tick, i};
    }
    qsort(d->order, d->count, sizeof(Moment), cmp);
    d->last = ticks(info->duration, info, fps);
    CHECK(d->last > 0, "invalid duration");
    for (int i = 0; i < d->lanes; i++) {
        d->lane[i].config = d->lane[i].context = VA_INVALID_ID;
        if (setup_lane(&d->lane[i], device, device->va, info) < 0)
            return -1;
    }
    return 0;
}
Decoder *decoder_open(Device *device, const char *path, int w, int h, double fps, int alpha) {
    Decoder *d = calloc(1, sizeof *d);
    if (!d) {
        problem("decoder allocation");
        return NULL;
    }
    if (setup(d, device, path, w, h, fps, alpha) < 0) {
        decoder_close(d);
        return NULL;
    }
    return d;
}
enum { DECODED, SEEK, REWIND, HIT, HOLD, SKIP, RESIZE, COUNTERS };
static int lookup(Decoder *d, int wanted) {
    for (int i = 0; i < d->lane[0].allocated; i++)
        if (d->cache[i].number == wanted)
            return i;
    return -1;
}
static int vacant(Decoder *d, int want, uint32_t *stats) {
    int slot = -1;
    for (int i = 0; i < d->lane[0].allocated; i++) {
        if (d->lane[0].pool[i].reference || (d->lanes > 1 && d->lane[1].pool[i].reference))
            continue;
        int old = d->cache[i].number;
        if (old < 0)
            return i;
        if (old == want)
            continue;
        if (slot < 0 || old < d->cache[slot].number)
            slot = i;
    }
    if ((slot < 0 || d->lane[0].allocated < d->limit) && d->lane[0].allocated < MAX_SLOTS)
        return d->lane[0].allocated;
    if (slot >= 0 && !d->cache[slot].shown)
        stats[SKIP]++;
    return slot;
}
int decoder_draw(Decoder *d, int index, GLuint target, uint32_t *stats, unsigned slots) {
    CHECK(slots == COUNTERS && stats && target && index >= 0 && index < d->last, "bad decode request %d/%d", index,
          d->last);
    memset(stats, 0, sizeof(*stats) * slots);
    int a = 0, b = d->count;
    while (a + 1 < b) {
        int m = (a + b) / 2;
        if (d->order[m].tick <= index)
            a = m;
        else
            b = m;
    }
    int want = d->order[a].number, pos = lookup(d, want);
    if (pos < 0) {
        if (want < d->cursor || want - d->cursor > 2 * d->limit) {
            int start = want > d->limit - 2 ? want - d->limit + 2 : 0;
            while (start > 0 && !d->keys[start])
                start--;
            stats[SEEK]++;
            if (want < d->cursor)
                stats[REWIND]++;
            d->cursor = start;
            for (int i = 0; i < d->lane[0].allocated; i++)
                d->cache[i].number = -1;
            // Each seek starts at an independently decodable picture. The codec
            // clears its reference slots on the first access unit.
        }
    }
    // Queue future display frames before synchronizing the requested one.
    // Avoid evicting the target or filling the queue during a reverse scan.
    int end = want;
    if (a >= d->previous && d->limit >= 10) {
        for (int j = a + 1; j < d->count && j <= a + 3; j++) {
            int ahead = d->order[j].number;
            if (ahead > end && ahead - want <= d->limit / 2)
                end = ahead;
        }
    }
    d->previous = a;
    if (pos >= 0 && d->cursor > end)
        stats[HIT]++;
    if (d->cursor <= end) {
        while (d->cursor <= end) {
            int slot = vacant(d, want, stats);
            CHECK(slot >= 0, "reference surface budget exceeded");
            InputPacket packet;
            CHECK(tongue_input_read(d->input, d->cursor, &packet), "short compressed packet");
            InputPacket *p = &packet;
            for (int j = 0; j < d->lanes; j++) {
                Lane *l = &d->lane[j];
                if (allocate(l, slot) < 0 || l->codec->decode(l, &l->pool[slot], j ? p->mask : p->data,
                                                              j ? p->mask_size : p->size, d->keys[d->cursor]) < 0)
                    return -1;
            }
            d->cache[slot] = (Cached){d->cursor++, false};
            stats[DECODED]++;
            d->lane[0].device->decoded++;
        }
        pos = lookup(d, want);
        CHECK(pos >= 0, "missing decoded frame");
    }
    d->cache[pos].shown = true;
    if (d->order[a].tick != index)
        stats[HOLD]++;
    if (d->width != (int)d->desc.width || d->height != (int)d->desc.height)
        stats[RESIZE]++;
    for (int j = 0; j < d->lanes; j++)
        if (ready(&d->lane[j], pos) < 0)
            return -1;
    return unpack_textures(d->lane[0].device, d->desc.width, d->desc.height, d->lane[0].pool[pos].texture,
                           d->lanes == 2 ? d->lane[1].pool[pos].texture : NULL, target, d->width, d->height);
}
