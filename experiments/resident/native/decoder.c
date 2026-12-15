#include <inttypes.h>
// Only 8-bit constant-rate SDR is qualified. No software decode/encode fallback.
#include "device.h"
#include <stdlib.h>

typedef struct {
    Device *device;
    int width, height;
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
    if (w <= 0 || h <= 0 || params->width < w || params->height < h ||
        (params->width & 1) || (params->height & 1))
        return problem("unsupported input or imported size");
    r->width = w;
    r->height = h;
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
    return unpack_nv12(r->device, r->frame, target, r->width, r->height);
}
