#include <inttypes.h>
// Only 8-bit constant-rate SDR is qualified. No software decode/encode fallback.
#include "device.h"
#include <stdlib.h>

typedef struct {
    Device *device;
    AVFormatContext *container;
    AVCodecContext *codec;
    AVStream *stream;
    AVFrame *frame;
    AVPacket *packet;
    bool eof;
    int64_t current;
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
    av_frame_free(&r->frame);
    av_packet_free(&r->packet);
    avcodec_free_context(&r->codec);
    avformat_close_input(&r->container);
    free(r);
}

static int decoder_setup(Decoder *r, const char *path, int w, int h, double fps) {
    TRY(avformat_open_input(&r->container, path, NULL, NULL));
    // Require container timing and dimensions. Probing could decode a software frame.
    for (unsigned i = 0; i < r->container->nb_streams; i++) {
        AVStream *s = r->container->streams[i];
        if (s->codecpar->codec_type == AVMEDIA_TYPE_VIDEO) {
            r->stream = s;
            break;
        }
    }
    if (!r->stream)
        return problem("missing video stream");
    AVCodecParameters *params = r->stream->codecpar;
    if (params->width != w || params->height != h)
        return problem("use source-size import, got %dx%d instead of %dx%d", w, h, params->width,
                       params->height);
    if (params->codec_id != AV_CODEC_ID_H264 && params->codec_id != AV_CODEC_ID_HEVC)
        return problem("requires H.264 or HEVC");
    if ((w & 1) || (h & 1) || params->color_range == AVCOL_RANGE_JPEG)
        return problem("requires limited-range 4:2:0 SDR");
    if (av_cmp_q(r->stream->avg_frame_rate, av_d2q(fps, 100000)) != 0)
        return problem("input frame rate mismatch");
    const AVCodec *decoder = avcodec_find_decoder(params->codec_id);
    if (!decoder)
        return problem("missing decoder");
    r->codec = avcodec_alloc_context3(decoder);
    r->frame = av_frame_alloc();
    r->packet = av_packet_alloc();
    if (!r->codec || !r->frame || !r->packet)
        return problem("decoder allocation");
    TRY(avcodec_parameters_to_context(r->codec, params));
    r->codec->hw_device_ctx = av_buffer_ref(r->device->va);
    if (!r->codec->hw_device_ctx)
        return problem("VAAPI ref");
    r->codec->get_format = select_vaapi;
    r->codec->thread_count = 2;
    r->codec->pkt_timebase = r->stream->time_base;
    TRY(avcodec_open2(r->codec, decoder, NULL));
    r->current = -1;
    return 0;
}

Decoder *decoder_open(Device *device, const char *path, int w, int h, double fps) {
    Decoder *r = calloc(1, sizeof *r);
    if (!r) {
        problem("decoder memory");
        return NULL;
    }
    r->device = device;
    if (decoder_setup(r, path, w, h, fps) < 0) {
        decoder_close(r);
        return NULL;
    }
    return r;
}

static int next_picture(Decoder *r) {
    av_frame_unref(r->frame);
    for (;;) {
        int rc = avcodec_receive_frame(r->codec, r->frame);
        if (!rc)
            break;
        if (rc != AVERROR(EAGAIN) || r->eof)
            return problem("decoder drain: %s", av_err2str(rc));
        do {
            av_packet_unref(r->packet);
            rc = av_read_frame(r->container, r->packet);
        } while (!rc && r->packet->stream_index != r->stream->index);
        if (rc == AVERROR_EOF)
            r->eof = true;
        else if (rc < 0)
            return problem("read packet: %s", av_err2str(rc));
        TRY(avcodec_send_packet(r->codec, r->eof ? NULL : r->packet));
    }
    if (r->frame->format != AV_PIX_FMT_VAAPI || r->frame->width != r->stream->codecpar->width ||
        r->frame->height != r->stream->codecpar->height || r->frame->decode_error_flags)
        return problem("decoder changed format, size or reported corruption");
    if (!r->frame->hw_frames_ctx || r->frame->color_range == AVCOL_RANGE_JPEG ||
        (r->frame->colorspace != AVCOL_SPC_UNSPECIFIED && r->frame->colorspace != AVCOL_SPC_BT709) ||
        (r->frame->color_trc != AVCOL_TRC_UNSPECIFIED && r->frame->color_trc != AVCOL_TRC_BT709))
        return problem("expected SDR BT.709 limited-range video");
    void *context = r->frame->hw_frames_ctx->data;
    const AVHWFramesContext *pool = context;
    if (pool->sw_format != AV_PIX_FMT_NV12)
        return problem("expected NV12 VAAPI surface");
    ++r->current;
    int64_t pts = r->frame->best_effort_timestamp;
    int64_t start = r->stream->start_time == AV_NOPTS_VALUE ? 0 : r->stream->start_time;
    int64_t expected = av_rescale_q(r->current, av_inv_q(r->stream->avg_frame_rate), r->stream->time_base);
    if (pts == AV_NOPTS_VALUE || llabs(pts - start - expected) > 1)
        return problem("non-CFR timestamp at frame %" PRId64, r->current);
    return 0;
}

int decoder_draw(Decoder *r, int index, GLuint target) {
    if (index < 0 || !target)
        return problem("bad source index or texture");
    if (index < r->current) {
        int64_t start = r->stream->start_time == AV_NOPTS_VALUE ? 0 : r->stream->start_time;
        TRY(av_seek_frame(r->container, r->stream->index, start, AVSEEK_FLAG_BACKWARD));
        avcodec_flush_buffers(r->codec);
        r->current = -1;
        r->eof = false;
    }
    while (r->current < index)
        if (next_picture(r) < 0)
            return -1;
    return unpack_nv12(r->device, r->frame, target);
}

typedef struct {
    Device *device;
    AVFormatContext *container;
    AVCodecContext *codec;
    AVStream *stream;
    AVFrame *frame;
    AVPacket *packet;
    int frames, packets;
} Encoder;

void encoder_close(Encoder *w) {
    if (!w)
        return;
    av_frame_free(&w->frame);
    av_packet_free(&w->packet);
    avcodec_free_context(&w->codec);
    if (w->container) {
        if (w->container->pb)
            avio_closep(&w->container->pb);
        avformat_free_context(w->container);
    }
    free(w);
}

static int encoder_setup(Encoder *w, const char *path, int width, int height, double fps, int qp) {
    if (width < 128 || height < 128 || width % 2 || height % 2 || qp < 1 || qp > 51 || fps <= 0)
        return problem("unsupported output settings");
    const AVCodec *codec = avcodec_find_encoder_by_name("h264_vaapi");
    if (!codec)
        return problem("h264_vaapi unavailable");
    TRY(avformat_alloc_output_context2(&w->container, NULL, "mp4", path));
    AVCodecContext *c = w->codec = avcodec_alloc_context3(codec);
    w->stream = avformat_new_stream(w->container, NULL);
    w->packet = av_packet_alloc();
    w->frame = av_frame_alloc();
    if (!c || !w->stream || !w->packet || !w->frame)
        return problem("encoder allocation failed");
    c->width = width;
    c->height = height;
    c->pix_fmt = AV_PIX_FMT_VAAPI;
    c->hw_frames_ctx = av_hwframe_ctx_alloc(w->device->va);
    if (!c->hw_frames_ctx)
        return problem("VA pool allocation");
    void *context = c->hw_frames_ctx->data;
    AVHWFramesContext *pool = context;
    pool->format = AV_PIX_FMT_VAAPI;
    pool->sw_format = AV_PIX_FMT_NV12;
    pool->width = width;
    pool->height = height;
    pool->initial_pool_size = 8;
    TRY(av_hwframe_ctx_init(c->hw_frames_ctx));
    c->framerate = av_d2q(fps, 100000);
    c->time_base = av_inv_q(c->framerate);
    c->gop_size = av_rescale_rnd(2, c->framerate.num, c->framerate.den, AV_ROUND_NEAR_INF);
    c->max_b_frames = 0;
    c->profile = FF_PROFILE_H264_HIGH;
    c->color_range = AVCOL_RANGE_MPEG;
    c->colorspace = AVCOL_SPC_BT709;
    c->color_trc = AVCOL_TRC_BT709;
    c->color_primaries = AVCOL_PRI_BT709;
    c->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    TRY(av_opt_set(c->priv_data, "rc_mode", "CQP", 0));
    TRY(av_opt_set_int(c->priv_data, "qp", qp, 0));
    TRY(avcodec_open2(c, codec, NULL));
    w->stream->time_base = c->time_base;
    w->stream->avg_frame_rate = c->framerate;
    TRY(avcodec_parameters_from_context(w->stream->codecpar, c));
    TRY(avio_open(&w->container->pb, path, AVIO_FLAG_WRITE));
    TRY(avformat_write_header(w->container, NULL));
    return 0;
}

Encoder *encoder_open(Device *d, const char *path, int width, int height, double fps, int qp) {
    Encoder *w = calloc(1, sizeof *w);
    if (!w) {
        problem("encoder memory");
        return NULL;
    }
    w->device = d;
    if (encoder_setup(w, path, width, height, fps, qp) < 0) {
        encoder_close(w);
        return NULL;
    }
    return w;
}
static int receive(Encoder *w, bool drain) {
    for (;;) {
        AVPacket *p = w->packet;
        int rc = avcodec_receive_packet(w->codec, p);
        if (rc == AVERROR(EAGAIN) && !drain)
            return 0;
        if (rc == AVERROR_EOF && drain)
            return 0;
        if (rc < 0)
            return problem("receive packet: %s", av_err2str(rc));
        p->stream_index = w->stream->index;
        p->duration = 1;
        av_packet_rescale_ts(p, w->codec->time_base, w->stream->time_base);
        TRY(av_interleaved_write_frame(w->container, p));
        w->packets++;
    }
}

int encoder_write(Encoder *w, GLuint root) {
    AVFrame *f = w->frame;
    TRY(av_hwframe_get_buffer(w->codec->hw_frames_ctx, f, 0));
    f->pts = w->frames;
    f->color_range = w->codec->color_range;
    f->colorspace = w->codec->colorspace;
    f->color_primaries = w->codec->color_primaries;
    f->color_trc = w->codec->color_trc;
    if (pack_nv12(w->device, root, f) < 0)
        return -1;
    TRY(avcodec_send_frame(w->codec, f));
    av_frame_unref(f);
    ++w->frames;
    return receive(w, false);
}
int encoder_finish(Encoder *w) {
    TRY(avcodec_send_frame(w->codec, NULL));
    if (receive(w, true) < 0)
        return -1;
    if (w->frames != w->packets)
        return problem("incomplete encode");
    TRY(av_write_trailer(w->container));
    TRY(avio_closep(&w->container->pb));
    return 0;
}
