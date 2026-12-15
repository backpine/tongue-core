// VAAPI output uses MP4 for AVC and Annex B for HEVC. The SDK corrects
// HEVC conformance windows while remuxing compressed packets.
#include "device.h"
#include <stdlib.h>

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

static int encoder_setup(Encoder *w, const char *path, int width, int height, double fps, int qp, int hevc) {
    if (width < 128 || height < 128 || width % 2 || height % 2 || qp < 1 || qp > 51 || fps <= 0)
        return problem("unsupported output settings");
    const char *name = hevc ? "hevc_vaapi" : "h264_vaapi";
    const AVCodec *codec = avcodec_find_encoder_by_name(name);
    if (!codec)
        return problem("%s unavailable", name);
    TRY(avformat_alloc_output_context2(&w->container, NULL, hevc ? "hevc" : "mp4", path));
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
    c->profile = hevc ? FF_PROFILE_HEVC_MAIN : FF_PROFILE_H264_HIGH;
    c->color_range = AVCOL_RANGE_MPEG;
    c->colorspace = AVCOL_SPC_BT709;
    c->color_trc = AVCOL_TRC_BT709;
    c->color_primaries = AVCOL_PRI_BT709;
    if (!hevc)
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

Encoder *encoder_open(Device *d, const char *path, int width, int height, double fps, int qp, int hevc) {
    Encoder *w = calloc(1, sizeof *w);
    if (!w) {
        problem("encoder memory");
        return NULL;
    }
    w->device = d;
    if (encoder_setup(w, path, width, height, fps, qp, hevc) < 0) {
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
