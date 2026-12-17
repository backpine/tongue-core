// Read one MP4 AudioSpecificConfig and AAC access units, each with a big-endian length.
#include <fdk-aac/aacdecoder_lib.h>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>

#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "AAC check failed at line %d\n", __LINE__); return 1; } } while (0)

int main(void) {
    HANDLE_AACDECODER dec = aacDecoder_Open(TT_MP4_RAW, 1);
    CHECK(dec);
    UCHAR header[4], bytes[65536];
    INT_PCM pcm[4096];
    int packets = 0, peaks[2] = {0}, different = 0, configured = 0;
    double squares = 0;
    for (;;) {
        size_t n = fread(header, 1, 4, stdin);
        if (!n && feof(stdin)) break;
        CHECK(n == 4 && !header[0] && !header[1]);
        UINT len = header[2]*256u + header[3], left = len;
        UCHAR *ptr = bytes;
        CHECK(len && fread(ptr, 1, len, stdin) == len);
        if (!configured) {
            CHECK(aacDecoder_ConfigRaw(dec, &ptr, &len) == AAC_DEC_OK);
            configured = 1;
            continue;
        }
        CHECK(aacDecoder_Fill(dec, &ptr, &len, &left) == AAC_DEC_OK && left == 0);
        CHECK(aacDecoder_DecodeFrame(dec, pcm, 4096, 0) == AAC_DEC_OK);
        const CStreamInfo *info = aacDecoder_GetStreamInfo(dec);
        CHECK(info && info->numChannels == 2 && info->frameSize == 1024 && info->sampleRate == 48000);
        for (int i=0; i<2048; i++) {
            int x = abs(pcm[i]);
            if (x > peaks[i%2]) peaks[i%2] = x;
            squares += (double)x*x;
            if ((i&1) && pcm[i] != pcm[i-1]) different++;
        }
        packets++;
    }
    aacDecoder_Close(dec);
    CHECK(packets > 0);
    printf("{\"packets\":%d,\"peak\":[%d,%d],\"rms\":%.7f,\"stereoDifferences\":%d}\n",
           packets, peaks[0], peaks[1], sqrt(squares/(packets*2048.0))/32768, different);
    return 0;
}
