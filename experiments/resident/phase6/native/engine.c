// Direct VA VLD, with no libav device, packets, frame wrappers or conversion.
#define _GNU_SOURCE
#include "vld.h"
#include <fcntl.h>
#include <math.h>
#include <unistd.h>
#include <va/va_drm.h>
#include <va/va_drmcommon.h>

DirectVA *encoder_open(Device *d, const char *path, int w, int h, double fps, int qp, int h265) {
    return direct_open(d, path, w, h, fps, qp, h265);
}
void encoder_close(DirectVA *v) { direct_close(v); }
int encoder_finish(DirectVA *v) { return direct_finish(v); }
int encoder_write(DirectVA *v, GLuint root) { return direct_write(v, root); }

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
    VASurfaceAttrib fmt = {.type = VASurfaceAttribPixelFormat,
                           .flags = VA_SURFACE_ATTRIB_SETTABLE,
                           .value = {.type = VAGenericValueTypeInteger, .value.i = VA_FOURCC_NV12}};
    int height = l->format != VP9 ? (l->height + 15) & ~15 : l->height;
    VA(vaCreateSurfaces(l->display, VA_RT_FORMAT_YUV420, l->width, height, &l->pool[slot].id, 1, &fmt, 1));
    l->allocated++;
    return 0;
}
static int ready(Lane *l, int pos) {
    Surface *s = &l->pool[pos];
    VA(vaSyncSurface(l->display, s->id));
    if (s->texture[0])
        return 0;
    VADRMPRIMESurfaceDescriptor desc = {0};
    VA(vaExportSurfaceHandle(l->display, s->id, VA_SURFACE_ATTRIB_MEM_TYPE_DRM_PRIME_2,
                             VA_EXPORT_SURFACE_READ_ONLY | VA_EXPORT_SURFACE_SEPARATE_LAYERS, &desc));
    int rc = 0;
    if (desc.fourcc != VA_FOURCC_NV12 || desc.num_layers != 2 || desc.width < (unsigned)l->width ||
        desc.height < (unsigned)l->height) {
        rc = problem("invalid decoder NV12 export");
        goto done;
    }
    glActiveTexture(GL_TEXTURE0);
    glGenTextures(2, s->texture);
    for (int i = 0; i < 2; i++) {
        unsigned j = desc.layers[i].object_index[0];
        if (desc.layers[i].num_planes != 1 || j >= desc.num_objects || desc.layers[i].pitch[0] > INT_MAX ||
            desc.layers[i].offset[0] > INT_MAX) {
            rc = problem("unsupported decode plane layout");
            break;
        }
        rc = import_dma_plane(l->device, i, desc.width >> i, desc.height >> i, s->texture[i],
                              desc.layers[i].drm_format, desc.objects[j].fd, desc.layers[i].pitch[0],
                              desc.layers[i].offset[0], desc.objects[j].drm_format_modifier);
        if (rc < 0)
            break;
    }
done:
    for (unsigned i = 0; i < desc.num_objects; i++)
        close(desc.objects[i].fd);
    if (rc < 0) {
        glDeleteTextures(2, s->texture);
        memset(s->texture, 0, sizeof s->texture);
    }
    return rc;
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
        vaDestroySurfaces(l->display, &l->pool[i].id, 1);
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
typedef struct {
    InputReader *input;
    InputDescription desc;
    InputPacket *packets;
    Moment *order;
    int fd, width, height, lanes, count, limit, cursor, last, previous;
    VADisplay display;
    bool initialized;
    Lane lane[2];
    Cached cache[MAX_SLOTS];
} Decoder;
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
    if (d->initialized)
        vaTerminate(d->display);
    if (d->fd >= 0)
        close(d->fd);
    tongue_input_close(d->input);
    free(d->order);
    free(d->packets);
    free(d);
}
static int setup(Decoder *d, Device *device, const char *path, int w, int h, double fps, int alpha) {
    char error[256];
    InputDescription *info = &d->desc;
    d->input = tongue_input_open(path, info, error, sizeof error);
    CHECK(d->input, "direct input: %s", error);
    CHECK(w > 0 && h > 0 && (unsigned)w <= info->width && (unsigned)h <= info->height &&
              !((w | h | info->width | info->height) & 1) && !info->full_range && info->width <= 4096 &&
              info->height <= 2304,
          "direct decode requires even, limited-range SDR dimensions");
    CHECK(alpha == (int)info->alpha && !!alpha == (info->codec == VP9), "video alpha metadata mismatch");
    CHECK(fps > 0 && fps <= 240, "invalid input frame clock");
    d->count = info->count;
    d->lanes = alpha ? 2 : 1;
    d->width = w;
    d->height = h;
    d->packets = calloc(d->count, sizeof *d->packets);
    d->order = calloc(d->count, sizeof *d->order);
    CHECK(d->packets && d->order, "packet index allocation");
    d->limit = 64 * 1024 * 1024 / (info->width * info->height * d->lanes);
    if (d->limit > 48)
        d->limit = 48;
    if (d->limit < 4)
        d->limit = 4;
    for (int i = 0; i < MAX_SLOTS; i++)
        d->cache[i].number = -1;
    for (int i = 0; i < d->count; i++) {
        InputPacket *p = &d->packets[i];
        CHECK(tongue_input_next(d->input, p), "short input index");
        CHECK(p->pts >= info->origin && (info->origin >= 0 || p->pts <= INT64_MAX + info->origin),
              "bad presentation time");
        int tick = ticks(p->pts - info->origin, info, fps);
        CHECK(tick >= 0, "presentation time overflow");
        d->order[i] = (Moment){tick, i};
    }
    qsort(d->order, d->count, sizeof(Moment), cmp);
    d->last = ticks(info->duration, info, fps);
    CHECK(d->last > 0, "invalid duration");
    d->fd = open(device->node, O_RDWR | O_CLOEXEC);
    CHECK(d->fd >= 0, "open decode render node");
    d->display = vaGetDisplayDRM(d->fd);
    CHECK(d->display, "get VA display");
    int major, minor;
    VA(vaInitialize(d->display, &major, &minor));
    d->initialized = true;
    for (int i = 0; i < d->lanes; i++) {
        d->lane[i].config = d->lane[i].context = VA_INVALID_ID;
        if (setup_lane(&d->lane[i], device, d->display, info) < 0)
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
    d->fd = -1;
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
            while (start > 0 && !d->packets[start].key)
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
            InputPacket *p = &d->packets[d->cursor];
            for (int j = 0; j < d->lanes; j++) {
                Lane *l = &d->lane[j];
                if (allocate(l, slot) < 0 || l->codec->decode(l, &l->pool[slot], j ? p->mask : p->data,
                                                              j ? p->mask_size : p->size, p->key) < 0)
                    return -1;
            }
            d->cache[slot] = (Cached){d->cursor++, false};
            stats[DECODED]++;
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
