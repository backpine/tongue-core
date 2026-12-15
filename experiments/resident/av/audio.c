// Short lab clips only. Canonical audio is 48 kHz stereo PCM16.
#include <fdk-aac/aacenc_lib.h>
#include <math.h>
#include <sndfile.h>
#include <soxr.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CHECK(x)                                                                                                  \
    do {                                                                                                          \
        if (!(x)) {                                                                                               \
            fprintf(stderr, "audio line %d: %s\n", __LINE__, #x);                                                 \
            exit(1);                                                                                              \
        }                                                                                                         \
    } while (0)
enum { RATE = 48000, LIMIT = RATE * 300 };
static void wav(const char *path, short *audio, size_t frames) {
    SF_INFO fmt = {.channels = 2, .samplerate = RATE, .format = SF_FORMAT_WAV | SF_FORMAT_PCM_16};
    SNDFILE *out = sf_open(path, SFM_WRITE, &fmt);
    CHECK(out && sf_writef_short(out, audio, frames) == (sf_count_t)frames);
    CHECK(!sf_close(out));
}
static void decode(const char *path, const char *output, const char *segments) {
    SF_INFO fmt = {0};
    SNDFILE *in = sf_open(path, SFM_READ, &fmt);
    CHECK(in && fmt.samplerate >= 8000 && fmt.samplerate <= 192000);
    CHECK(fmt.frames > 0 && fmt.frames <= 300 * fmt.samplerate && (fmt.channels == 1 || fmt.channels == 2));
    size_t n = fmt.frames, len = llround((double)n * RATE / fmt.samplerate);
    float *pcm = calloc(2 * n, sizeof(float));
    CHECK(pcm && sf_readf_float(in, pcm, n) == fmt.frames);
    CHECK(!sf_close(in));
    if (fmt.channels == 1)
        for (size_t i = n; i--;) {
            float sample = pcm[i] * 0.7071067811865475f;
            pcm[2 * i] = pcm[2 * i + 1] = sample;
        }
    if (fmt.samplerate != RATE) {
        size_t used = 0, made = 0;
        float *dst = calloc(2 * (len + 16), sizeof(float));
        soxr_quality_spec_t q = soxr_quality_spec(SOXR_VHQ, 0);
        CHECK(dst && !soxr_oneshot(fmt.samplerate, RATE, 2, pcm, n, &used, dst, len + 16, &made, NULL, &q, NULL));
        CHECK(used == n && made == len);
        free(pcm);
        pcm = dst;
    }
    short *s = calloc(2 * len, sizeof(short));
    CHECK(s);
    for (size_t i = 0; i < 2 * len; i++)
        s[i] = lrintf(fminf(32767, fmaxf(-32768, pcm[i] * 32768)));
    free(pcm);
    wav(output, s, len);
    if (segments)
        for (size_t i = 0; i < len; i += 4 * RATE) {
            char name[4096];
            CHECK(snprintf(name, sizeof(name), "%s/%05zu.wav", segments, i / (4 * RATE)) < (int)sizeof(name));
            wav(name, s + 2 * i, len - i < 4 * RATE ? len - i : 4 * RATE);
        }
    printf("%.12f\n", (double)n / fmt.samplerate);
    free(s);
}
static void integer(FILE *f, unsigned v) {
    unsigned char b[] = {v >> 24, v >> 16, v >> 8, v};
    CHECK(fwrite(b, 1, 4, f) == 4);
}
// Audio spool header: delay, presentation length, ASC length + ASC, then length-prefixed AUs.
static void encode(const char *path, const char *output, int start, int count, const char *rate) {
    SF_INFO fmt = {0};
    SNDFILE *in = sf_open(path, SFM_READ, &fmt);
    CHECK(in && fmt.samplerate == RATE && fmt.channels == 2);
    CHECK(start >= 0 && count > 0 && count <= LIMIT && start + (int64_t)count <= fmt.frames + 1 &&
          sf_seek(in, start, SEEK_SET) == start);
    char *end;
    long bitrate = strtol(rate, &end, 10);
    if (!strcmp(end, "k"))
        bitrate *= 1000;
    else
        CHECK(!*end);
    CHECK(bitrate >= 64000 && bitrate <= 512000);
    HANDLE_AACENCODER h = NULL;
    CHECK(aacEncOpen(&h, 0, 2) == AACENC_OK);
    CHECK(!aacEncoder_SetParam(h, AACENC_AOT, AOT_AAC_LC));
    CHECK(!aacEncoder_SetParam(h, AACENC_SAMPLERATE, RATE));
    CHECK(!aacEncoder_SetParam(h, AACENC_CHANNELMODE, MODE_2));
    CHECK(!aacEncoder_SetParam(h, AACENC_CHANNELORDER, 1));
    CHECK(!aacEncoder_SetParam(h, AACENC_BITRATE, bitrate));
    CHECK(!aacEncoder_SetParam(h, AACENC_TRANSMUX, TT_MP4_RAW));
    CHECK(!aacEncEncode(h, NULL, NULL, NULL, NULL));
    AACENC_InfoStruct info;
    CHECK(!aacEncInfo(h, &info) && info.frameLength == 1024);
    FILE *out = fopen(output, "wb");
    CHECK(out);
    integer(out, info.nDelay);
    integer(out, count);
    integer(out, info.confSize);
    CHECK(fwrite(info.confBuf, 1, info.confSize, out) == info.confSize);
    for (int i = 0; i < count + (int)info.nDelay; i += 1024) {
        short samples[2048] = {0};
        unsigned char packet[8192];
        int take = i >= count ? 0 : count - i > 1024 ? 1024 : count - i;
        if (take)
            CHECK(sf_readf_short(in, samples, take) == take ||
                  (start + i + take == fmt.frames + 1 && !sf_error(in)));
        void *src = samples, *dst = packet;
        int si = IN_AUDIO_DATA, di = OUT_BITSTREAM_DATA, ss = sizeof samples, ds = sizeof packet, se = 2, de = 1;
        AACENC_BufDesc ib = {1, &src, &si, &ss, &se}, ob = {1, &dst, &di, &ds, &de};
        AACENC_InArgs ia = {.numInSamples = 2048};
        AACENC_OutArgs oa = {0};
        CHECK(!aacEncEncode(h, &ib, &ob, &ia, &oa) && oa.numInSamples == 2048 && oa.numOutBytes > 0);
        integer(out, oa.numOutBytes);
        CHECK(fwrite(packet, 1, oa.numOutBytes, out) == (size_t)oa.numOutBytes);
    }
    CHECK(!aacEncClose(&h) && !sf_close(in) && !fclose(out));
}
int main(int argc, char **argv) {
    if ((argc == 4 || argc == 5) && !strcmp(argv[1], "decode"))
        decode(argv[2], argv[3], argv[4]);
    else if (argc == 7 && !strcmp(argv[1], "encode"))
        encode(argv[2], argv[3], atoi(argv[4]), atoi(argv[5]), argv[6]);
    else
        return 2;
}
