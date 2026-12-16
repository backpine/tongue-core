// Stream Core Audio files to canonical 48 kHz stereo PCM, and PCM ranges to
// the host's AAC-LC access-unit spool. Each process handles exactly one job.
#include <AudioToolbox/AudioToolbox.h>
#include <math.h>
#include <sys/param.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define CHECK(ok)                                                                                              \
    do {                                                                                                       \
        if (!(ok)) {                                                                                           \
            fprintf(stderr, "audio line %d: %s\n", __LINE__, #ok);                                             \
            exit(1);                                                                                           \
        }                                                                                                      \
    } while (0)
#define AUDIO(call)                                                                                            \
    do {                                                                                                       \
        OSStatus rc = (call);                                                                                  \
        if (rc) {                                                                                              \
            fprintf(stderr, "audio %s (%d)\n", #call, rc);                                                     \
            exit(1);                                                                                           \
        }                                                                                                      \
    } while (0)
enum { RATE = 48000, MAX_FRAMES = RATE * 7200, BLOCK = 4096, STEMS = 64 };
static int number(const char *s) {
    char *end;
    long n = strtol(s, &end, 10);
    CHECK(*s && !*end && n >= 0 && n <= MAX_FRAMES);
    return n;
}
static const AudioStreamBasicDescription pcm = {.mSampleRate = RATE,
                                                .mFormatID = kAudioFormatLinearPCM,
                                                .mFormatFlags =
                                                    kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
                                                .mBytesPerPacket = 4,
                                                .mFramesPerPacket = 1,
                                                .mBytesPerFrame = 4,
                                                .mChannelsPerFrame = 2,
                                                .mBitsPerChannel = 16};
static ExtAudioFileRef open_audio(const char *path) {
    CFStringRef name = CFStringCreateWithCString(NULL, path, kCFStringEncodingUTF8);
    CHECK(name);
    CFURLRef url = CFURLCreateWithFileSystemPath(NULL, name, kCFURLPOSIXPathStyle, false);
    CFRelease(name);
    CHECK(url);
    ExtAudioFileRef file;
    AUDIO(ExtAudioFileOpenURL(url, &file));
    CFRelease(url);
    AudioStreamBasicDescription fmt;
    UInt32 size = sizeof fmt;
    AUDIO(ExtAudioFileGetProperty(file, kExtAudioFileProperty_FileDataFormat, &size, &fmt));
    CHECK(fmt.mChannelsPerFrame >= 1 && fmt.mChannelsPerFrame <= 2 && fmt.mSampleRate >= 8000 &&
          fmt.mSampleRate <= 192000);
    AUDIO(ExtAudioFileSetProperty(file, kExtAudioFileProperty_ClientDataFormat, sizeof pcm, &pcm));
    return file;
}
static UInt32 read_pcm(ExtAudioFileRef file, int16_t *block, UInt32 n) {
    AudioBufferList list = {1, {{2, n * 4, block}}};
    AUDIO(ExtAudioFileRead(file, &n, &list));
    return n;
}
static void wave(FILE *f, uint32_t frames) {
    const uint32_t header[] = {0x46464952, frames * 4 + 36, 0x45564157, 0x20746d66, 16,        0x20001,
                               RATE,       RATE * 4,        0x100004,   0x61746164, frames * 4};
    CHECK(!fseek(f, 0, SEEK_SET) && fwrite(header, 1, sizeof header, f) == sizeof header);
}
static void convert(FILE *out, int count, int stems, char **args, int trim) {
    CHECK(stems >= 1 && stems <= STEMS);
    ExtAudioFileRef files[STEMS];
    float gain[STEMS];
    for (int i = 0; i < stems; i++) {
        files[i] = open_audio(args[2 * i]);
        gain[i] = 1;
        if (count) {
            char *end;
            gain[i] = strtof(args[2 * i + 1], &end);
            CHECK(end != args[2 * i + 1] && !*end && isfinite(gain[i]) && fabsf(gain[i]) <= 16);
        }
    }
    wave(out, 0);
    int written = 0;
    while (!count || written < count) {
        int16_t buf[BLOCK * 2];
        float mix[BLOCK * 2] = {0};
        int n = count ? MIN(BLOCK, count - written) : BLOCK;
        for (int i = 0; i < stems; i++) {
            int got = read_pcm(files[i], buf, n);
            if (!count)
                n = got;
            for (int j = 0; j < got * 2; j++)
                mix[j] += buf[j] * gain[i];
        }
        if (!n)
            break;
        CHECK(written + n <= MAX_FRAMES);
        for (int j = 0; j < 2 * n; j++)
            buf[j] = lrintf(fminf(32767, fmaxf(-32768, mix[j])));
        CHECK(fwrite(buf, 4, n, out) == n);
        written += n;
    }
    CHECK(written > 0);
    if (trim) {
        CHECK(written >= trim && written - trim < 1024);
        CHECK(!fflush(out) && !ftruncate(fileno(out), 44 + 4 * trim));
    }
    wave(out, trim ? trim : written);
    for (int i = 0; i < stems; i++)
        AUDIO(ExtAudioFileDispose(files[i]));
}
typedef struct {
    ExtAudioFileRef file;
    UInt32 remaining;
    int16_t block[BLOCK * 2];
} Input;
static OSStatus supply(AudioConverterRef converter, UInt32 *packets, AudioBufferList *list,
                       AudioStreamPacketDescription **desc, void *context) {
    Input *input = context;
    UInt32 n = MIN(BLOCK, MIN(*packets, input->remaining));
    if (n && read_pcm(input->file, input->block, n) != n)
        return kAudio_ParamError;
    input->remaining -= n;
    *packets = n;
    list->mNumberBuffers = 1;
    list->mBuffers[0] = (AudioBuffer){2, 4 * n, input->block};
    return noErr;
}
static void word(FILE *f, uint32_t x) {
    uint32_t big = CFSwapInt32HostToBig(x);
    CHECK(fwrite(&big, 1, 4, f) == 4);
}
static void encode(FILE *out, const char *path, int start, int count, UInt32 bitrate) {
    CHECK(count > 0 && start + count <= MAX_FRAMES && bitrate >= 64000 && bitrate <= 512000);
    Input input = {.file = open_audio(path), .remaining = count};
    AUDIO(ExtAudioFileSeek(input.file, start));
    AudioStreamBasicDescription aac = {
        .mFormatID = kAudioFormatMPEG4AAC, .mSampleRate = RATE, .mChannelsPerFrame = 2};
    UInt32 size = sizeof aac;
    AUDIO(AudioFormatGetProperty(kAudioFormatProperty_FormatInfo, 0, NULL, &size, &aac));
    AudioConverterRef encoder;
    AUDIO(AudioConverterNew(&pcm, &aac, &encoder));
    AUDIO(AudioConverterSetProperty(encoder, kAudioConverterEncodeBitRate, sizeof bitrate, &bitrate));
    AudioConverterPrimeInfo prime;
    size = sizeof prime;
    AUDIO(AudioConverterGetProperty(encoder, kAudioConverterPrimeInfo, &size, &prime));
    CHECK(prime.leadingFrames <= 8192 && aac.mFramesPerPacket == 1024);
    word(out, prime.leadingFrames);
    word(out, count);
    word(out, 2);
    CHECK(fwrite("\x11\x90", 1, 2, out) == 2);
    for (unsigned n = 0; n < count + prime.leadingFrames; n += 1024) {
        uint8_t packet[8192];
        AudioBufferList list = {1, {{2, sizeof packet, packet}}};
        AudioStreamPacketDescription desc;
        UInt32 packets = 1;
        AUDIO(AudioConverterFillComplexBuffer(encoder, supply, &input, &packets, &list, &desc));
        CHECK(packets == 1 && desc.mStartOffset == 0 && desc.mDataByteSize &&
              desc.mDataByteSize <= sizeof packet);
        word(out, desc.mDataByteSize);
        CHECK(fwrite(packet, 1, desc.mDataByteSize, out) == desc.mDataByteSize);
    }
    CHECK(!input.remaining);
    AUDIO(AudioConverterDispose(encoder));
    AUDIO(ExtAudioFileDispose(input.file));
}
int main(int argc, char **argv) {
    CHECK(argc >= 4);
    bool mix = !strcmp(argv[1], "mix");
    FILE *out = fopen(argv[mix ? 2 : 3], "wb");
    CHECK(out);
    if ((argc == 4 || argc == 5) && !strcmp(argv[1], "decode"))
        convert(out, 0, 1, argv + 2, argc == 5 ? number(argv[4]) : 0);
    else if (mix && argc >= 6 && argc % 2 == 0 && number(argv[3]))
        convert(out, number(argv[3]), (argc - 4) / 2, argv + 4, 0);
    else if (argc == 7 && !strcmp(argv[1], "encode"))
        encode(out, argv[2], number(argv[4]), number(argv[5]), number(argv[6]));
    else
        return 2;
    CHECK(!fclose(out));
}
