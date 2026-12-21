#include "device.h"
#include "../../../native/include/input.h"

enum { AVC = 1, HEVC = 2, VP9 = 3, MAX_SLOTS = 32, MAX_PACKET = 48 << 20 };

typedef struct {
    Device *device;
    CUvideoparser parser;
    CUvideodecoder codec;
    Planes planes;
    Vp9 *vp9;
    int width, height, packet, slots[MAX_SLOTS];
    unsigned coded_width, coded_height;
    unsigned surfaces;
} Lane;

typedef struct { int tick, packet; } Moment;
struct Decoder {
    InputReader *input;
    InputDescription info;
    Moment *order;
    uint32_t *keys;
    int width, height, cursor, previous, last, lanes;
    bool small_vp9;
    Lane lane[2];
    uint8_t *annex;
    unsigned used, capacity, length;
};

// The parser owns the reference-picture indices. Record which input packet
// occupies each slot until NVDEC reuses it, independent of presentation order.
static int sequence(void *opaque, CUVIDEOFORMAT *f) {
    Lane *l = opaque;
    int w = f->display_area.right - f->display_area.left;
    int h = f->display_area.bottom - f->display_area.top;
    if (!f->progressive_sequence || f->bit_depth_luma_minus8 || f->bit_depth_chroma_minus8 ||
        f->chroma_format != cudaVideoChromaFormat_420 || w != l->width || h != l->height ||
        f->coded_width > 4096 || f->coded_height > 4096 || f->min_num_decode_surfaces > MAX_SLOTS) {
        problem("NVDEC requires fixed-size progressive 8-bit 4:2:0 (got %dx%d, expected %dx%d, progressive %d, chroma %d)", w, h, l->width, l->height, f->progressive_sequence, f->chroma_format);
        return 0;
    }
    if (l->codec) {
        if (l->coded_width != f->coded_width || l->coded_height != f->coded_height ||
            f->min_num_decode_surfaces > l->surfaces) {
            problem("NVDEC sequence geometry changed");
            return 0;
        }
        return l->surfaces;
    }
    l->coded_width = f->coded_width;
    l->coded_height = f->coded_height;
    l->surfaces = f->min_num_decode_surfaces < 4 ? 4 : f->min_num_decode_surfaces;
    CUVIDDECODECAPS caps = {.eCodecType = f->codec, .eChromaFormat = f->chroma_format};
    if (cuvidGetDecoderCaps(&caps) || !caps.bIsSupported || f->coded_width > caps.nMaxWidth ||
        f->coded_height > caps.nMaxHeight) {
        problem("Unsupported NVDEC codec or dimensions");
        return 0;
    }
    if (f->coded_width < caps.nMinWidth || f->coded_height < caps.nMinHeight) {
        problem("NVDEC needs at least %ux%u coded pixels for this codec, got %ux%u",
            caps.nMinWidth, caps.nMinHeight, f->coded_width, f->coded_height);
        return 0;
    }
    CUVIDDECODECREATEINFO params = {
        .CodecType = f->codec, .ChromaFormat = f->chroma_format,
        .ulWidth = f->coded_width, .ulHeight = f->coded_height,
        .ulNumDecodeSurfaces = l->surfaces, .ulNumOutputSurfaces = 1,
        .OutputFormat = cudaVideoSurfaceFormat_NV12, .DeinterlaceMode = cudaVideoDeinterlaceMode_Weave,
        .ulTargetWidth = w, .ulTargetHeight = h, .ulCreationFlags = cudaVideoCreate_PreferCUVID,
        .display_area = {f->display_area.left, f->display_area.top, f->display_area.right, f->display_area.bottom}
    };
    if (planes_open(l->device, &l->planes, w, h, l->surfaces + 2)) return 0;
    CUresult rc = cuvidCreateDecoder(&l->codec, &params);
    if (rc) {
        problem("NVDEC initialization failed (%d)", rc);
        return 0;
    }
    return l->surfaces;
}
static int picture(void *opaque, CUVIDPICPARAMS *pic) {
    Lane *l = opaque;
    int index = pic->CurrPicIdx;
    if (!l->codec || index < 0 || index >= MAX_SLOTS) {
        problem("Invalid NVDEC picture slot");
        return 0;
    }
    CUresult status = cuvidDecodePicture(l->codec, pic);
    if (status) {
        problem("NVDEC rejected packet %d (%d), index %d, MB %dx%d", l->packet, status, index, pic->PicWidthInMbs, pic->FrameHeightInMbs);
        return 0;
    }
    l->slots[index] = l->packet;
    l->device->decoded++;
    return 1;
}
static int lookup(Lane *l, int packet) {
    for (int i = 0; i < MAX_SLOTS; i++) if (l->slots[i] == packet) return i;
    return -1;
}
static void close_lane(Lane *l) {
    vp9_close(l->vp9);
    l->vp9 = NULL;
    if (l->parser) cuvidDestroyVideoParser(l->parser);
    if (l->codec) cuvidDestroyDecoder(l->codec);
    if (l->device) planes_close(l->device, &l->planes);
    l->parser = NULL;
    l->codec = NULL;
}
static int reset(Decoder *d, int start) {
    d->cursor = start;
    for (int i = 0; i < d->lanes; i++) {
        Lane *l = &d->lane[i];
        close_lane(l);
        for (int j = 0; j < MAX_SLOTS; j++) l->slots[j] = -1;
        if (d->small_vp9) {
            l->vp9 = vp9_open();
            if (!l->vp9 || planes_open(l->device, &l->planes, l->width, l->height, 1)) return -1;
            continue;
        }
        CUVIDPARSERPARAMS p = {
            .CodecType = d->info.codec == AVC ? cudaVideoCodec_H264 :
                d->info.codec == HEVC ? cudaVideoCodec_HEVC : cudaVideoCodec_VP9,
            .ulMaxNumDecodeSurfaces = 1, .pUserData = l,
            .pfnSequenceCallback = sequence, .pfnDecodePicture = picture
        };
        if (cuvidCreateVideoParser(&l->parser, &p)) return problem("NVDEC parser unavailable");
    }
    return 0;
}

// Convert avcC/hvcC parameter sets and length-prefixed MP4 samples to
// Annex B. All reads are bounded by the borrowed packet or config view.
typedef struct { const uint8_t *data; unsigned size; } Bytes;
static bool take(Bytes *b, unsigned n, unsigned *value) {
    if (b->size < n) return false;
    *value = 0;
    for (unsigned i = 0; i < n; i++) *value = (*value << 8) | *b->data++;
    b->size -= n;
    return true;
}
static bool nal(Decoder *d, Bytes *b, unsigned length) {
    unsigned n;
    if (!take(b, length, &n) || !n || n > b->size || n + 4ULL + d->used > MAX_PACKET) return false;
    unsigned end = d->used + n + 4;
    if (end > d->capacity) {
        unsigned cap = end > MAX_PACKET / 2 ? MAX_PACKET : 2 * end;
        uint8_t *next = realloc(d->annex, cap);
        if (!next) return false;
        d->annex = next;
        d->capacity = cap;
    }
    memcpy(d->annex + d->used, "\0\0\0\1", 4);
    memcpy(d->annex + d->used + 4, b->data, n);
    d->used = end;
    b->data += n;
    b->size -= n;
    return true;
}
static bool config(Decoder *d) {
    bool avc = d->info.codec == AVC;
    unsigned head = avc ? 5 : 23;
    const uint8_t *p = d->info.config;
    if (d->info.config_size < head || p[0] != 1) return false;
    Bytes b = {p + head, d->info.config_size - head};
    d->length = 1 + (p[avc ? 4 : 21] & 3);
    unsigned groups = avc ? 2 : p[22];
    for (unsigned i = 0; i < groups; i++) {
        unsigned n;
        if (!avc && !take(&b, 1, &n)) return false;
        if (!take(&b, avc ? 1 : 2, &n)) return false;
        if (avc && !i) n &= 31;
        while (n--) if (!nal(d, &b, 2)) return false;
    }
    return true;
}
static int submit(Decoder *d) {
    InputPacket packet;
    if (!tongue_input_read(d->input, d->cursor, &packet)) return problem("Short compressed packet");
    if (d->info.codec != VP9) {
        d->used = 0;
        if ((!d->length || d->keys[d->cursor]) && !config(d)) return problem("Bad video configuration");
        Bytes b = {packet.data, packet.size};
        while (b.size) if (!nal(d, &b, d->length)) return problem("Invalid MP4 NAL unit");
        packet.data = d->annex;
        packet.size = d->used;
    }
    for (int i = 0; i < d->lanes; i++) {
        Lane *l = &d->lane[i];
        l->packet = d->cursor;
        CUVIDSOURCEDATAPACKET p = {.flags = CUVID_PKT_ENDOFPICTURE,
            .payload = i ? packet.mask : packet.data, .payload_size = i ? packet.mask_size : packet.size};
        if (!p.payload || !p.payload_size) return problem("Empty video packet");
        if (l->vp9) {
            if (p.payload_size > MAX_PACKET) return problem("Oversized VP9 packet");
            if (vp9_decode(l->vp9, p.payload, p.payload_size, l->width, l->height)) return -1;
            l->slots[0] = l->packet;
            l->device->decoded++;
            continue;
        }
        CUresult rc = cuvidParseVideoData(l->parser, &p);
        if (rc || lookup(l, d->cursor) < 0) {
            if (*gpu_error()) return -1;
            return problem("NVDEC failed on packet %d lane %d (%d)", d->cursor, i, rc);
        }
    }
    if (d->small_vp9) d->lane[0].device->software_frames++;
    d->cursor++;
    return 0;
}
static int ticks(int64_t dt, const InputDescription *info, double fps) {
    double n = dt * fps / info->scale;
    return n >= 0 && n <= 7200 * 240 ? n + 0.5 : -1;
}
int decoder_ticks(const char *path, double fps) {
    char error[256];
    InputDescription info;
    InputReader *input = tongue_input_open(path, &info, error, sizeof error);
    if (!input) return problem("%s", error);
    tongue_input_close(input);
    return ticks(info.duration, &info, fps);
}
void decoder_close(Decoder *d) {
    if (!d) return;
    for (int i = 0; i < d->lanes; i++) close_lane(&d->lane[i]);
    if (d->input) tongue_input_close(d->input);
    free(d->annex);
    free(d->order);
    free(d->keys);
    free(d);
}
static int compare(const void *a, const void *b) {
    const Moment *x = a, *y = b;
    return x->tick != y->tick ? x->tick - y->tick : x->packet - y->packet;
}
Decoder *decoder_open(Device *device, const char *path, int w, int h, double fps, int alpha) {
    Decoder *d = calloc(1, sizeof *d);
    if (!d) return NULL;
    char error[256];
    InputDescription *s = &d->info;
    d->input = tongue_input_open(path, s, error, sizeof error);
    if (!d->input) {
        problem("%s", error);
        goto fail;
    }
    if (!picture_size(w, h) || !picture_size(s->width, s->height) || s->full_range ||
        s->codec < AVC || s->codec > VP9 || !!alpha != (s->codec == VP9) || !!alpha != !!s->alpha ||
        !s->count || s->count > 1000000 || !s->scale || fps <= 0 || fps > 240) goto invalid;
    if (s->codec == VP9) {
        CUVIDDECODECAPS caps = {.eCodecType = cudaVideoCodec_VP9, .eChromaFormat = cudaVideoChromaFormat_420};
        if (cuvidGetDecoderCaps(&caps) || !caps.bIsSupported ||
            s->width > caps.nMaxWidth || s->height > caps.nMaxHeight) {
            problem("Unsupported NVDEC VP9 codec or dimensions");
            goto fail;
        }
        d->small_vp9 = s->width < caps.nMinWidth || s->height < caps.nMinHeight;
    }
    d->last = ticks(s->duration, s, fps);
    d->previous = -1;
    d->width = w;
    d->height = h;
    d->order = calloc(s->count, sizeof *d->order);
    d->keys = calloc(s->count, sizeof *d->keys);
    if (d->last < 1 || !d->order || !d->keys) goto invalid;
    for (unsigned i = 0; i < s->count; i++) {
        int64_t pts;
        if (!tongue_input_time(d->input, i, &pts, &d->keys[i]) || pts < s->origin ||
            (s->origin < 0 && pts > INT64_MAX + s->origin)) goto invalid;
        int tick = ticks(pts - s->origin, s, fps);
        if (tick < 0) goto invalid;
        d->order[i] = (Moment){tick, i};
    }
    qsort(d->order, s->count, sizeof *d->order, compare);
    d->lanes = alpha ? 2 : 1;
    for (int i = 0; i < d->lanes; i++)
        d->lane[i] = (Lane){.device = device, .width = s->width, .height = s->height};
    if (reset(d, 0)) goto fail;
    return d;
invalid:
    problem("Invalid NVDEC input layout or timeline");
fail:
    decoder_close(d);
    return NULL;
}
int decoder_draw(Decoder *d, int tick, GLuint target, uint32_t *stats, unsigned n) {
    if (tick < 0 || tick >= d->last || !target || n != GPU_EVENTS) return problem("Invalid NVDEC frame request");
    memset(stats, 0, n * sizeof *stats);
    int a = 0, b = d->info.count;
    while (a + 1 < b) {
        int mid = (a + b) / 2;
        if (d->order[mid].tick <= tick) a = mid;
        else b = mid;
    }
    int want = d->order[a].packet;
    if (want == d->previous) {
        stats[GPU_HOLD]++;
        return 0;
    }
    bool hit = true;
    for (int i = 0; i < d->lanes; i++) if (lookup(&d->lane[i], want) < 0) hit = false;
    if (hit) stats[GPU_HIT]++;
    else {
        if (want < d->cursor || want > d->cursor + MAX_SLOTS) {
            int start = want;
            while (start && !d->keys[start]) start--;
            if (want < d->cursor || start > d->cursor) {
                if (reset(d, start)) return -1;
                stats[GPU_SEEK]++;
            }
        }
        while (d->cursor <= want) if (submit(d)) return -1;
    }
    for (int i = 0; i < d->lanes; i++) {
        Lane *l = &d->lane[i];
        int slot = lookup(l, want);
        if (l->vp9) {
            if (slot < 0) return problem("Missing VP9 frame %d", want);
            if (vp9_upload(l->vp9, l->device, &l->planes, i != 0)) return -1;
            continue;
        }
        CUVIDPROCPARAMS params = {.progressive_frame = 1};
        CUdeviceptr ptr;
        unsigned pitch;
        if (slot < 0 || cuvidMapVideoFrame64(l->codec, slot, &ptr, &pitch, &params))
            return problem("Cannot map NVDEC frame %d", want);
        CUVIDGETDECODESTATUS status = {0};
        int rc = 0;
        if (!cuvidGetDecodeStatus(l->codec, slot, &status) &&
            (status.decodeStatus == cuvidDecodeStatus_Error || status.decodeStatus == cuvidDecodeStatus_Error_Concealed))
            rc = problem("NVDEC reported corruption on frame %d", want);
        else
            rc = upload_planes(l->device, &l->planes, ptr, pitch);
        if (cuvidUnmapVideoFrame64(l->codec, ptr)) return problem("Cannot release NVDEC frame");
        if (rc) return rc;
    }
    if (d->small_vp9) d->lane[0].device->uploads++;
    stats[GPU_DETAIL] = d->small_vp9; // One uploaded color/mask pair, excluding holds.
    d->previous = want;
    return unpack_textures(d->lane[0].device, d->info.width, d->info.height, d->lane[0].planes.textures,
        d->lanes == 2 ? d->lane[1].planes.textures : NULL, target, d->width, d->height);
}
