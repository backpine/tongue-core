#include <inttypes.h>
// A request is on the project's nominal frame grid. Map presentation
// timestamps to this grid before choosing a surface, even across seeks.
#include "device.h"
#include "input.h"
#include <libavutil/intreadwrite.h>
#include <stdlib.h>

enum { MAX_HISTORY = 48 };

typedef struct {
    int64_t tick;
    AVFrame *frame, *alpha;
    bool shown;
} Picture;

typedef struct {
    Device *device;
    int width, height;
    AVFormatContext *container;
    AVCodecContext *codec, *mask;
    AVStream *stream;
    InputReader *reader;
    AVCodecParameters *params;
    AVRational base;
    AVFrame *frame, *alpha;
    AVPacket *packet, *aux;
    bool eof;
    int64_t origin;
    AVRational grid;
    Picture history[MAX_HISTORY];
    int first, count, capacity;
    bool drained;
} Decoder;

static enum AVPixelFormat select_vaapi(AVCodecContext *ctx, const enum AVPixelFormat *formats) {
    (void)ctx;
    for (; *formats != AV_PIX_FMT_NONE; formats++)
        if (*formats == AV_PIX_FMT_VAAPI)
            return *formats;
    return AV_PIX_FMT_NONE;
}

void decoder_close(Decoder *r) {
    if (!r)
        return;
    for (int i = 0; i < r->capacity; i++) {
        av_frame_free(&r->history[i].frame);
        av_frame_free(&r->history[i].alpha);
    }
    av_frame_free(&r->alpha);
    av_packet_free(&r->aux);
    avcodec_free_context(&r->mask);
    av_frame_free(&r->frame);
    av_packet_free(&r->packet);
    avcodec_free_context(&r->codec);
    if (r->reader) {
        avcodec_parameters_free(&r->params);
        tongue_input_close(r->reader);
    } else if (r->container) {
        avformat_close_input(&r->container);
    }
    free(r);
}

static AVStream *first_video(AVFormatContext *container) {
    for (unsigned i = 0; i < container->nb_streams; i++) {
        AVStream *s = container->streams[i];
        if (s->codecpar->codec_type == AVMEDIA_TYPE_VIDEO)
            return s;
    }
    return NULL;
}

// MP4 sample counts are not the number of ticks on a variable-rate
// timeline. Read only the stream header, without decoding or probing.
static bool native_input(void) {
    const char *mode = getenv("TONGUE_NATIVE_INPUT");
    return mode && !strcmp(mode, "1");
}

int decoder_ticks(const char *path, double fps) {
    if (native_input()) {
        InputDescription info;
        char err[256];
        InputReader *reader = tongue_input_open(path, &info, err, sizeof err);
        if (!reader)
            return problem("inspect timeline: %s", err);
        tongue_input_close(reader);
        if (!(fps > 0 && fps < 100000))
            return problem("invalid frame rate");
        int64_t ticks = av_rescale_q(info.duration, (AVRational){1, info.scale}, av_inv_q(av_d2q(fps, 1000000)));
        return ticks >= 0 && ticks <= INT_MAX ? ticks : problem("invalid timeline length");
    }
    AVFormatContext *container = NULL;
    TRY(avformat_open_input(&container, path, NULL, NULL));
    AVStream *s = first_video(container);
    int64_t ticks = 0;
    if (s && s->duration > 0 && fps > 0 && fps < 100000)
        ticks = av_rescale_q(s->duration, s->time_base, av_inv_q(av_d2q(fps, 1000000)));
    avformat_close_input(&container);
    return ticks >= 0 && ticks <= INT_MAX ? ticks : problem("video duration out of bounds");
}

static int open_codec(Decoder *r, AVCodecContext **slot) {
    AVCodecParameters *params = r->params;
    // Never substitute libvpx for the VP9 hardware decoder. In particular,
    // it would consume BlockAdditional itself and return CPU-side YUVA.
    const AVCodec *decoder = params->codec_id == AV_CODEC_ID_VP9 ? avcodec_find_decoder_by_name("vp9")
                                                                 : avcodec_find_decoder(params->codec_id);
    if (!decoder)
        return problem("missing decoder");
    for (int i = 0;; ++i) {
        const AVCodecHWConfig *hw = avcodec_get_hw_config(decoder, i);
        if (!hw)
            return problem("%s has no VAAPI device decoder", decoder->name);
        if (hw->pix_fmt == AV_PIX_FMT_VAAPI && (hw->methods & AV_CODEC_HW_CONFIG_METHOD_HW_DEVICE_CTX))
            break;
    }
    *slot = avcodec_alloc_context3(decoder);
    AVCodecContext *ctx = *slot;
    if (!ctx)
        return problem("decoder allocation");
    TRY(avcodec_parameters_to_context(ctx, params));
    ctx->hw_device_ctx = av_buffer_ref(r->device->va);
    if (!ctx->hw_device_ctx)
        return problem("VAAPI ref");
    ctx->get_format = select_vaapi;
    ctx->extra_hw_frames = r->capacity + 2;
    // Equal decode latency on both lanes. Refuse mismatched output rather
    // than reusing a previous mask if one stream is damaged.
    ctx->thread_count = params->codec_id == AV_CODEC_ID_VP9 ? 1 : 2;
    ctx->pkt_timebase = r->base;
    TRY(avcodec_open2(ctx, decoder, NULL));
    return 0;
}

static int decoder_setup(Decoder *r, const char *path, int w, int h, double fps, int alpha) {
    bool tagged;
    if (native_input()) {
        InputDescription info;
        char err[256];
        r->reader = tongue_input_open(path, &info, err, sizeof err);
        if (!r->reader)
            return problem("native demux: %s", err);
        AVCodecParameters *p = r->params = avcodec_parameters_alloc();
        if (!p)
            return problem("no codec parameters");
        p->codec_type = AVMEDIA_TYPE_VIDEO;
        switch (info.codec) {
        case 1:
            p->codec_id = AV_CODEC_ID_H264;
            break;
        case 2:
            p->codec_id = AV_CODEC_ID_HEVC;
            break;
        case 3:
            p->codec_id = AV_CODEC_ID_VP9;
            break;
        default:
            return problem("unsupported video codec");
        }
        p->width = info.width;
        p->height = info.height;
        if (info.full_range)
            p->color_range = AVCOL_RANGE_JPEG;
        if (info.config_size) {
            p->extradata = av_mallocz((size_t)info.config_size + AV_INPUT_BUFFER_PADDING_SIZE);
            if (!p->extradata)
                return problem("no decoder config memory");
            memcpy(p->extradata, info.config, info.config_size);
            p->extradata_size = info.config_size;
        }
        tagged = info.alpha;
        r->base = (AVRational){1, info.scale};
        r->origin = info.origin;
    } else {
        TRY(avformat_open_input(&r->container, path, NULL, NULL));
        r->stream = first_video(r->container);
        if (!r->stream)
            return problem("missing video stream");
        r->params = r->stream->codecpar;
        r->base = r->stream->time_base;
        r->origin = r->stream->start_time == AV_NOPTS_VALUE ? 0 : r->stream->start_time;
        const AVDictionaryEntry *tag = av_dict_get(r->stream->metadata, "alpha_mode", NULL, 0);
        tagged = tag && !strcmp(tag->value, "1");
    }
    AVCodecParameters *params = r->params;
    if (w <= 0 || h <= 0 || params->width < w || params->height < h || (params->width & 1) || (params->height & 1))
        return problem("unsupported input or imported size");
    r->width = w;
    r->height = h;
    if (tagged != !!alpha)
        return problem("WebM alpha metadata disagrees with the imported asset");
    if (alpha && params->codec_id != AV_CODEC_ID_VP9)
        return problem("transparent video requires VP9 WebM");
    if (!alpha && params->codec_id != AV_CODEC_ID_H264 && params->codec_id != AV_CODEC_ID_HEVC)
        return problem("requires H.264, HEVC or transparent VP9 WebM");
    if ((w & 1) || (h & 1) || params->color_range == AVCOL_RANGE_JPEG)
        return problem("requires limited-range 4:2:0 SDR");
    if (!(fps > 0 && fps < 100000))
        return problem("invalid input clock");
    r->grid = av_inv_q(av_d2q(fps, 1000000));
    // Bounded VA surface references, roughly 96 MiB of history at HD.
    const int64_t pixels = INT64_C(1) * params->width * params->height;
    r->capacity = av_clip64(INT64_C(64) * 1024 * 1024 / (pixels * (alpha ? 2 : 1)), 3, MAX_HISTORY);
    for (int i = 0; i < r->capacity; i++) {
        r->history[i].frame = av_frame_alloc();
        if (alpha)
            r->history[i].alpha = av_frame_alloc();
        if (!r->history[i].frame || (alpha && !r->history[i].alpha))
            return problem("decoder history allocation");
    }
    r->frame = av_frame_alloc();
    r->packet = av_packet_alloc();
    if (!r->frame || !r->packet)
        return problem("decoder allocation");
    if (alpha) {
        r->alpha = av_frame_alloc();
        r->aux = av_packet_alloc();
        if (!r->alpha || !r->aux)
            return problem("alpha decoder allocation");
        if (open_codec(r, &r->mask) < 0)
            return -1;
    }
    return open_codec(r, &r->codec);
}

Decoder *decoder_open(Device *device, const char *path, int w, int h, double fps, int alpha) {
    if (ensure_av_device(device) < 0)
        return NULL;
    Decoder *r = calloc(1, sizeof *r);
    if (!r) {
        problem("decoder memory");
        return NULL;
    }
    r->device = device;
    if (decoder_setup(r, path, w, h, fps, alpha) < 0) {
        decoder_close(r);
        return NULL;
    }
    return r;
}

// WebM BlockAdditional ID 1 is a second compressed VP9 bitstream. Give
// libavcodec a padded packet, never a CPU buffer of decoded mask pixels.
static int send_mask(Decoder *r) {
    if (r->eof) {
        TRY(avcodec_send_packet(r->mask, NULL));
        return 0;
    }
    size_t size = 0;
    const uint8_t *data = av_packet_get_side_data(r->packet, AV_PKT_DATA_MATROSKA_BLOCKADDITIONAL, &size);
    if (!data || size <= 8 || size - 8 > INT_MAX - AV_INPUT_BUFFER_PADDING_SIZE || AV_RB64(data) != 1)
        return problem("missing or invalid WebM alpha block at PTS %" PRId64, r->packet->pts);
    av_packet_unref(r->aux);
    TRY(av_new_packet(r->aux, size - 8));
    memcpy(r->aux->data, data + 8, size - 8);
    r->aux->pts = r->packet->pts;
    r->aux->dts = r->packet->dts;
    r->aux->duration = r->packet->duration;
    TRY(avcodec_send_packet(r->mask, r->aux));
    return 0;
}

static int validate_surface(Decoder *r, AVFrame *frame, bool mask) {
    if (frame->format != AV_PIX_FMT_VAAPI || frame->width != r->params->width ||
        frame->height != r->params->height || frame->decode_error_flags)
        return problem("decoder changed format, size or reported corruption");
    if (!frame->hw_frames_ctx)
        return problem("missing hardware pool");
    if (!mask && (frame->color_range == AVCOL_RANGE_JPEG ||
                  (frame->colorspace != AVCOL_SPC_UNSPECIFIED && frame->colorspace != AVCOL_SPC_BT709) ||
                  (frame->color_trc != AVCOL_TRC_UNSPECIFIED && frame->color_trc != AVCOL_TRC_BT709)))
        return problem("expected SDR BT.709 limited-range video");
    void *context = frame->hw_frames_ctx->data;
    const AVHWFramesContext *pool = context;
    if (pool->sw_format != AV_PIX_FMT_NV12)
        return problem("expected NV12 VAAPI surface");
    if (frame->best_effort_timestamp == AV_NOPTS_VALUE)
        return problem("missing video timestamp");
    return 1;
}

static int copy_sample(AVPacket *pkt, const InputPacket *s, const uint8_t *data, uint32_t len) {
    if (!len || len > INT_MAX - AV_INPUT_BUFFER_PADDING_SIZE)
        return problem("bad compressed payload size");
    av_packet_unref(pkt);
    TRY(av_new_packet(pkt, len));
    memcpy(pkt->data, data, len);
    pkt->pts = s->pts;
    pkt->dts = s->dts;
    pkt->duration = s->duration;
    if (s->key)
        pkt->flags |= AV_PKT_FLAG_KEY;
    return 0;
}

static int native_next(Decoder *r) {
    InputPacket s;
    r->eof = !tongue_input_next(r->reader, &s);
    if (!r->eof) {
        if (copy_sample(r->packet, &s, s.data, s.size) < 0)
            return -1;
        if (r->mask && copy_sample(r->aux, &s, s.mask, s.mask_size) < 0)
            return -1;
    }
    if (r->mask)
        TRY(avcodec_send_packet(r->mask, r->eof ? NULL : r->aux));
    return 0;
}

static int next_picture(Decoder *r) {
    av_frame_unref(r->frame);
    if (r->mask)
        av_frame_unref(r->alpha);
    for (;;) {
        int rc = avcodec_receive_frame(r->codec, r->frame);
        if (r->mask) {
            int alpha_rc = avcodec_receive_frame(r->mask, r->alpha);
            if (alpha_rc != rc)
                return problem("VP9 color/alpha decode mismatch: %s / %s", av_err2str(rc), av_err2str(alpha_rc));
        }
        if (!rc)
            break;
        if (rc == AVERROR_EOF && r->eof)
            return 0;
        if (rc != AVERROR(EAGAIN) || r->eof)
            return problem("decoder drain: %s", av_err2str(rc));
        if (r->reader) {
            if (native_next(r) < 0)
                return -1;
        } else {
            do {
                av_packet_unref(r->packet);
                rc = av_read_frame(r->container, r->packet);
            } while (!rc && r->packet->stream_index != r->stream->index);
            if (rc == AVERROR_EOF)
                r->eof = true;
            else if (rc < 0)
                return problem("read packet: %s", av_err2str(rc));
            if (r->mask && send_mask(r) < 0)
                return -1;
        }
        TRY(avcodec_send_packet(r->codec, r->eof ? NULL : r->packet));
    }
    if (r->mask) {
        if (validate_surface(r, r->alpha, true) < 0)
            return -1;
        if (r->frame->best_effort_timestamp != r->alpha->best_effort_timestamp)
            return problem("VP9 color and alpha PTS differ");
    }
    return validate_surface(r, r->frame, false);
}

static Picture *at(Decoder *r, int offset) { return &r->history[(r->first + offset) % r->capacity]; }

// Counters are per request, independent of previous worker ranges.
enum { DECODED, SEEK, REWIND, HIT, HOLD, SKIP, RESIZE, COUNTERS };

static void drop_first(Decoder *r, uint32_t *stats) {
    Picture *p = at(r, 0);
    if (!p->shown)
        stats[SKIP]++;
    av_frame_unref(p->frame);
    if (p->alpha)
        av_frame_unref(p->alpha);
    r->first = (r->first + 1) % r->capacity;
    r->count--;
}

static int restart(Decoder *r, int index, uint32_t *stats) {
    // Seek once to the keyframe preceding a reverse window. Keep one slot
    // for look-ahead to distinguish a held VFR frame from its successor.
    int start = FFMAX(0, index - r->capacity + 2);
    int64_t offset = av_rescale_q(start, r->grid, r->base);
    if (offset < 0 || r->origin > INT64_MAX - offset)
        return problem("seek time overflow");
    if (r->reader) {
        if (tongue_input_seek(r->reader, r->origin + offset) < 0)
            return problem("no sync sample for seek");
    } else {
        TRY(av_seek_frame(r->container, r->stream->index, r->origin + offset, AVSEEK_FLAG_BACKWARD));
    }
    avcodec_flush_buffers(r->codec);
    if (r->mask)
        avcodec_flush_buffers(r->mask);
    while (r->count)
        drop_first(r, stats);
    r->eof = r->drained = false;
    stats[SEEK]++;
    return 0;
}

static int advance(Decoder *r, int index, uint32_t *stats) {
    while (!r->drained && (!r->count || at(r, r->count - 1)->tick <= index)) {
        int rc = next_picture(r);
        if (rc < 0)
            return -1;
        if (!rc) {
            r->drained = true;
            break;
        }
        stats[DECODED]++;
        int64_t pts = r->frame->best_effort_timestamp;
        if ((r->origin < 0 && pts > INT64_MAX + r->origin) || (r->origin > 0 && pts < INT64_MIN + r->origin))
            return problem("timestamp overflow");
        int64_t tick = av_rescale_q(pts - r->origin, r->base, r->grid);
        if (tick == INT64_MIN || (r->count && tick < at(r, r->count - 1)->tick))
            return problem("invalid presentation order");
        if (r->count == r->capacity)
            drop_first(r, stats);
        Picture *p = at(r, r->count++);
        p->tick = tick;
        p->shown = false;
        av_frame_move_ref(p->frame, r->frame);
        if (r->mask)
            av_frame_move_ref(p->alpha, r->alpha);
    }
    return 0;
}

int decoder_draw(Decoder *r, int index, GLuint target, uint32_t *stats, unsigned slots) {
    if (slots != COUNTERS)
        return problem("unexpected decoder counter count");
    if (index < 0 || !target || !stats)
        return problem("bad source index or texture");
    memset(stats, 0, COUNTERS * sizeof *stats);
    bool backwards = r->count && at(r, 0)->tick > index;
    int64_t latest = r->count ? at(r, r->count - 1)->tick : 0;
    if (backwards || latest < INT64_C(1) * index - 2 * r->capacity) {
        if (restart(r, index, stats) < 0)
            return -1;
        if (backwards)
            stats[REWIND]++;
    }
    if (advance(r, index, stats) < 0)
        return -1;
    // Some index tables land after the requested timestamp.
    if (r->count && at(r, 0)->tick > index && stats[SEEK]) {
        if (restart(r, 0, stats) < 0 || advance(r, index, stats) < 0)
            return -1;
    }
    Picture *selected = NULL;
    for (int i = r->count - 1; i >= 0; i--) {
        if (at(r, i)->tick <= index) {
            selected = at(r, i);
            break;
        }
    }
    if (!selected)
        return problem("no source frame at tick %d", index);
    if (r->drained && index > selected->tick + 2) {
        int64_t duration = r->stream->duration;
        if (duration <= 0 || index >= av_rescale_q(duration, r->base, r->grid))
            return problem("premature end of video at tick %d", index);
    }
    if (!stats[DECODED] && !stats[SEEK])
        stats[HIT]++;
    if (selected->tick != index)
        stats[HOLD]++;
    selected->shown = true;
    if (selected->frame->width != r->width || selected->frame->height != r->height)
        stats[RESIZE]++;
    return unpack_nv12(r->device, selected->frame, selected->alpha, target, r->width, r->height);
}
