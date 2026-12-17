// In native AV mode write length-prefixed Annex B access units for the lab
// writer. The original path uses MP4 for AVC and raw HEVC for the SDK remux.
#include "device.h"
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

typedef struct {
    Device *device;
    DirectVA *direct;
    FILE *raw;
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
    if (w->direct) {
        direct_close(w->direct);
        free(w);
        return;
    }
    if (w->raw) fclose(w->raw);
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
    const char *direct = getenv("TONGUE_DIRECT_VA");
    if (direct && !strcmp(direct, "1")) {
        const char *av = getenv("TONGUE_NATIVE_AV");
        if (!av || strcmp(av, "1"))
            return problem("direct VA requires native MP4");
        w->direct = direct_open(w->device, path, width, height, fps, qp, hevc);
        return w->direct ? 0 : -1;
    }
    if (ensure_av_device(w->device) < 0)
        return -1;
    const char *name = hevc ? "hevc_vaapi" : "h264_vaapi";
    const AVCodec *codec = avcodec_find_encoder_by_name(name);
    if (!codec)
        return problem("%s unavailable", name);
    const char *mode = getenv("TONGUE_NATIVE_AV");
    if (mode && !strcmp(mode, "1")) {
        w->raw = fopen(path, "wb");
        if (!w->raw) return problem("open video spool");
    } else
        TRY(avformat_alloc_output_context2(&w->container, NULL, hevc ? "hevc" : "mp4", path));
    AVCodecContext *c = w->codec = avcodec_alloc_context3(codec);
    if (!w->raw) w->stream = avformat_new_stream(w->container, NULL);
    w->packet = av_packet_alloc();
    w->frame = av_frame_alloc();
    if (!c || (!w->raw && !w->stream) || !w->packet || !w->frame)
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
    if (!hevc && !w->raw)
        c->flags |= AV_CODEC_FLAG_GLOBAL_HEADER;
    TRY(av_opt_set(c->priv_data, "rc_mode", "CQP", 0));
    TRY(av_opt_set_int(c->priv_data, "qp", qp, 0));
    TRY(avcodec_open2(c, codec, NULL));
    if (w->raw) return 0;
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
        if (w->raw) {
            if (p->pts != w->packets || p->dts != p->pts || p->size <= 0)
                return problem("unexpected packet order");
            unsigned n = p->size;
            unsigned char header[] = {n >> 24, n >> 16, n >> 8, n, !!(p->flags & AV_PKT_FLAG_KEY)};
            if (fwrite(header, 1, 5, w->raw) != 5 || fwrite(p->data, 1, n, w->raw) != n)
                return problem("write video spool");
            av_packet_unref(p);
            ++w->packets;
            continue;
        }
        p->stream_index = w->stream->index;
        p->duration = 1;
        av_packet_rescale_ts(p, w->codec->time_base, w->stream->time_base);
        TRY(av_interleaved_write_frame(w->container, p));
        w->packets++;
    }
}

int encoder_write(Encoder *w, GLuint root) {
    if (w->direct) return direct_write(w->direct, root);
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
    if (w->direct) return direct_finish(w->direct);
    TRY(avcodec_send_frame(w->codec, NULL));
    if (receive(w, true) < 0)
        return -1;
    if (w->frames != w->packets)
        return problem("incomplete encode");
    if (w->raw) return fflush(w->raw) ? problem("flush video spool") : 0;
    TRY(av_write_trailer(w->container));
    TRY(avio_closep(&w->container->pb));
    return 0;
}
