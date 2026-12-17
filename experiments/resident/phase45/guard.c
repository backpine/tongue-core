// Test-only interposition. A Phase 3 worker must trip this guard at input
// open. The new path may use libavcodec hardware decoding, never libavformat.
#include <libavformat/avformat.h>
#include <stdio.h>
#include <stdlib.h>
static _Noreturn void fail_input(const char *symbol) {
    fprintf(stderr, "INPUT_GUARD %s\n", symbol);
    fflush(stderr);
    _Exit(87);
}
int avformat_open_input(AVFormatContext **c, const char *url, const AVInputFormat *fmt, AVDictionary **opt) {
    fail_input(__func__);
}
int avformat_find_stream_info(AVFormatContext *c, AVDictionary **opt) { fail_input(__func__); }
int av_read_frame(AVFormatContext *c, AVPacket *p) { fail_input(__func__); }
int av_seek_frame(AVFormatContext *c, int stream, int64_t t, int flags) { fail_input(__func__); }
int avformat_seek_file(AVFormatContext *c, int stream, int64_t a, int64_t t, int64_t b, int flags) {
    fail_input(__func__);
}
int avformat_alloc_output_context2(AVFormatContext **c, const AVOutputFormat *fmt, const char *name,
                                   const char *path) {
    fail_input(__func__);
}
int avformat_write_header(AVFormatContext *c, AVDictionary **opt) { fail_input(__func__); }
int av_interleaved_write_frame(AVFormatContext *c, AVPacket *p) { fail_input(__func__); }
