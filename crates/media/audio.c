#include <fdk-aac/aacenc_lib.h>
#include <fdk-aac/aacdecoder_lib.h>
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

// Each job runs in its own process. Keep only a block, resampler state and the AAC encoder live.
enum { RATE = 48000, LIMIT = RATE * 7200, BLOCK = 4096, STEMS = 64 };

static int frames(const char *s) {
    char *end;
    long n = strtol(s, &end, 10);
    CHECK(*s && !*end && n >= 0 && n <= LIMIT);
    return (int)n;
}

static SNDFILE *wave(const char *path) {
    SF_INFO fmt = {.channels = 2, .samplerate = RATE, .format = SF_FORMAT_WAV | SF_FORMAT_PCM_16};
    SNDFILE *out = sf_open(path, SFM_WRITE, &fmt);
    CHECK(out);
    return out;
}

static void write_block(SNDFILE *out, const float *pcm, size_t n) {
    short samples[2 * BLOCK];
    CHECK(n <= BLOCK);
    for (size_t i = 0; i < 2 * n; i++) {
        CHECK(isfinite(pcm[i]));
        samples[i] = lrintf(fminf(32767, fmaxf(-32768, pcm[i] * 32768)));
    }
    CHECK(sf_writef_short(out, samples, n) == (sf_count_t)n);
}

static void decode(const char *path, const char *output) {
    SF_INFO fmt = {0};
    SNDFILE *in = sf_open(path, SFM_READ, &fmt);
    CHECK(in && fmt.samplerate >= 8000 && fmt.samplerate <= 192000);
    CHECK(fmt.frames > 0 && fmt.frames <= 7200 * fmt.samplerate && (fmt.channels == 1 || fmt.channels == 2));
    int type = fmt.format & SF_FORMAT_TYPEMASK;
    CHECK(type == SF_FORMAT_FLAC || (type == SF_FORMAT_WAV && (fmt.format & SF_FORMAT_SUBMASK) == SF_FORMAT_PCM_16));
    SNDFILE *out = wave(output);
    soxr_quality_spec_t quality = soxr_quality_spec(SOXR_VHQ, 0);
    soxr_t resampler = soxr_create(fmt.samplerate, RATE, 2, NULL, NULL, &quality, NULL);
    CHECK(resampler);
    float input[2 * BLOCK], converted[2 * BLOCK];
    sf_count_t read = 0, written = 0;
    for (;;) {
        sf_count_t n = sf_readf_float(in, input, BLOCK);
        CHECK(n >= 0 && n <= BLOCK && read + n <= fmt.frames && !sf_error(in));
        read += n;
        if (fmt.channels == 1) {
            for (sf_count_t i = n; i--;) {
                float sample = input[i] * 0.7071067811865475f;
                input[2 * i] = input[2 * i + 1] = sample;
            }
        }
        if (fmt.samplerate == RATE) {
            write_block(out, input, n);
            written += n;
        } else {
            size_t pos = 0;
            do {
                size_t used = 0, made = 0;
                CHECK(!soxr_process(resampler, n ? input + 2 * pos : NULL, n - pos, &used,
                                    converted, BLOCK, &made));
                if (!n && !made) break;
                CHECK(used || made);
                write_block(out, converted, made);
                written += made;
                pos += used;
            } while (!n || pos < (size_t)n);
        }
        if (!n) break;
    }
    CHECK(read == fmt.frames && written == llround((double)read * RATE / fmt.samplerate));
    soxr_delete(resampler);
    CHECK(!sf_close(in) && !sf_close(out));
}

// Sum pre-aligned stems. A short stem contributes silence after its last frame.
static void mix(const char *output, int count, int stems, char **args) {
    CHECK(count > 0 && stems > 0 && stems <= STEMS);
    SNDFILE *in[STEMS];
    float gain[STEMS];
    for (int i = 0; i < stems; i++) {
        SF_INFO fmt = {0};
        in[i] = sf_open(args[2 * i], SFM_READ, &fmt);
        CHECK(in[i] && fmt.channels == 2 && fmt.samplerate == RATE && fmt.frames > 0);
        char *end;
        gain[i] = strtof(args[2 * i + 1], &end);
        CHECK(end != args[2 * i + 1] && !*end && isfinite(gain[i]) && fabsf(gain[i]) <= 16);
    }
    SNDFILE *out = wave(output);
    for (int pos = 0; pos < count; pos += BLOCK) {
        float block[2 * BLOCK] = {0}, tmp[2 * BLOCK];
        int n = count - pos > BLOCK ? BLOCK : count - pos;
        for (int i = 0; i < stems; i++) {
            sf_count_t got = sf_readf_float(in[i], tmp, n);
            CHECK(got >= 0 && got <= n && !sf_error(in[i]));
            for (int j = 0; j < 2 * got; j++) block[j] += tmp[j] * gain[i];
        }
        write_block(out, block, n);
    }
    for (int i = 0; i < stems; i++) CHECK(!sf_close(in[i]));
    CHECK(!sf_close(out));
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
    CHECK(start >= 0 && count > 0 && count <= LIMIT && start + (int64_t)count <= fmt.frames &&
          sf_seek(in, start, SEEK_SET) == start);
    char *end;
    long bitrate = strtol(rate, &end, 10);
    CHECK(bitrate > 0 && bitrate <= 512000);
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
            CHECK(sf_readf_short(in, samples, take) == take);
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

static unsigned read_integer(FILE *f) {
    unsigned char bytes[4];
    CHECK(fread(bytes, 1, 4, f) == 4);
    return (unsigned)bytes[0] << 24 | (unsigned)bytes[1] << 16 | (unsigned)bytes[2] << 8 | bytes[3];
}

static void decode_aac(const char *path, const char *output) {
    FILE *in = fopen(path, "rb");
    CHECK(in);
    unsigned skip = read_integer(in), length = read_integer(in), config = read_integer(in);
    unsigned char bytes[8192], *ptr = bytes;
    CHECK(skip <= 8192 && length && length <= LIMIT && config >= 2 && config <= sizeof bytes);
    CHECK(fread(bytes, 1, config, in) == config);
    HANDLE_AACDECODER dec = aacDecoder_Open(TT_MP4_RAW, 1);
    CHECK(dec && aacDecoder_ConfigRaw(dec, &ptr, &config) == AAC_DEC_OK);
    // PCM limiting adds decoder look-ahead. Trimming the container edit alone must recover frame zero.
    CHECK(aacDecoder_SetParam(dec, AAC_PCM_LIMITER_ENABLE, 0) == AAC_DEC_OK);
    SNDFILE *out = wave(output);
    unsigned packets = (length + skip + 1023) / 1024;
    for (unsigned i = 0; i < packets; i++) {
        unsigned n = read_integer(in), left = n;
        CHECK(n && n <= sizeof bytes && fread(bytes, 1, n, in) == n);
        ptr = bytes;
        CHECK(aacDecoder_Fill(dec, &ptr, &n, &left) == AAC_DEC_OK && !left);
        INT_PCM pcm[4096];
        CHECK(aacDecoder_DecodeFrame(dec, pcm, 4096, 0) == AAC_DEC_OK);
        const CStreamInfo *info = aacDecoder_GetStreamInfo(dec);
        CHECK(info && info->frameSize == 1024 && info->sampleRate == RATE);
        CHECK(info->numChannels == 1 || info->numChannels == 2);
        if (info->numChannels == 1) {
            for (int j = 1024; j--;) {
                short sample = lrintf(pcm[j] * 0.7071067811865475f);
                pcm[2 * j] = pcm[2 * j + 1] = sample;
            }
        }
        unsigned from = skip < 1024 ? skip : 1024;
        unsigned take = length < 1024 - from ? length : 1024 - from;
        CHECK(sf_writef_short(out, pcm + 2 * from, take) == take);
        skip -= from;
        length -= take;
    }
    CHECK(!length && fgetc(in) == EOF && !ferror(in));
    aacDecoder_Close(dec);
    CHECK(!fclose(in) && !sf_close(out));
}

int main(int argc, char **argv) {
    if (argc == 4 && !strcmp(argv[1], "decode"))
        decode(argv[2], argv[3]);
    else if (argc == 4 && !strcmp(argv[1], "decode-aac"))
        decode_aac(argv[2], argv[3]);
    else if (argc == 7 && !strcmp(argv[1], "encode"))
        encode(argv[2], argv[3], frames(argv[4]), frames(argv[5]), argv[6]);
    else if (argc >= 6 && argc % 2 == 0 && !strcmp(argv[1], "mix"))
        mix(argv[2], frames(argv[3]), (argc - 4) / 2, argv + 4);
    else
        return 2;
    return 0;
}
