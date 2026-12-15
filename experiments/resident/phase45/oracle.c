// Test only. Produce a digest of every compressed payload read by the prior demuxer.
// Like the reference worker, this never calls avformat_find_stream_info.
#include <libavformat/avformat.h>
#include <libavutil/sha.h>
#include <libavutil/intreadwrite.h>
#include <inttypes.h>
#include <stdio.h>
static void hash(const uint8_t *data, size_t size) {
    struct AVSHA *ctx = av_sha_alloc();
    av_sha_init(ctx, 256);
    if (size)
        av_sha_update(ctx, data, size);
    uint8_t sha[32];
    av_sha_final(ctx, sha);
    av_free(ctx);
    for (int i = 0; i < 32; i++)
        printf("%02x", sha[i]);
}
int main(int argc, char **argv) {
    AVFormatContext *c = NULL;
    if (argc != 2 || avformat_open_input(&c, argv[1], NULL, NULL) < 0)
        return 1;
    for (unsigned i = 0; i < c->nb_streams; i++) {
        AVStream *s = c->streams[i];
        printf("track %d %s %d/%d ", s->index, avcodec_get_name(s->codecpar->codec_id), s->time_base.num,
               s->time_base.den);
        hash(s->codecpar->extradata, s->codecpar->extradata_size);
        puts("");
    }
    AVPacket *p = av_packet_alloc();
    int rc;
    while ((rc = av_read_frame(c, p)) >= 0) {
        printf("packet %d %" PRId64 " %" PRId64 " %" PRId64 " %d ", p->stream_index, p->pts, p->dts, p->duration,
               !!(p->flags & AV_PKT_FLAG_KEY));
        hash(p->data, p->size);
        putchar(' ');
        size_t size = 0;
        const uint8_t *a = av_packet_get_side_data(p, AV_PKT_DATA_MATROSKA_BLOCKADDITIONAL, &size);
        if (a && (size <= 8 || AV_RB64(a) != 1))
            return 2;
        hash(a ? a + 8 : NULL, a ? size - 8 : 0);
        puts("");
        av_packet_unref(p);
    }
    av_packet_free(&p);
    avformat_close_input(&c);
    return rc == AVERROR_EOF ? 0 : 3;
}
