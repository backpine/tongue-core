#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>

// Build a closed, one-reference 8-bit 4:2:0 parameter set for the direct
// encoder. The bit writer includes emulation prevention in the packed NALs.
typedef struct {
    uint8_t bytes[512];
    size_t size;
    unsigned held, pending, zeros;
    bool overflow;
} Sequence;

static void octet(Sequence *s, uint8_t b) {
    if (s->size >= sizeof s->bytes)
        s->overflow = true;
    else
        s->bytes[s->size++] = b;
}

static void bits(Sequence *s, unsigned n, uint32_t value) {
    while (n) {
        s->pending = (s->pending << 1) | ((value >> --n) & 1);
        if (++s->held != 8)
            continue;
        if (s->zeros >= 2 && s->pending <= 3) {
            octet(s, 3);
            s->zeros = 0;
        }
        octet(s, s->pending);
        s->zeros = s->pending ? 0 : s->zeros + 1;
        s->held = s->pending = 0;
    }
}
static void ue(Sequence *s, unsigned value) {
    unsigned width = 0;
    for (unsigned v = value + 1; v; v >>= 1)
        width++;
    bits(s, width - 1, 0);
    bits(s, width, value + 1);
}
static void nal(Sequence *s, bool hevc, unsigned type) {
    octet(s, 0);
    octet(s, 0);
    octet(s, 0);
    octet(s, 1);
    octet(s, hevc ? type << 1 : 0x60 | type);
    if (hevc)
        octet(s, 1);
    s->zeros = 0;
}
static void stop_rbsp(Sequence *s) {
    bits(s, 1, 1);
    if (s->held)
        bits(s, 8 - s->held, 0);
}
static void video_signal(Sequence *s) {
    bits(s, 2, 0); // no SAR override or overscan
    bits(s, 1, 1);
    bits(s, 3, 5); // video signal, unspecified format
    bits(s, 1, 0);
    bits(s, 1, 1);         // limited range, colour description present
    bits(s, 24, 0x010101); // BT.709 primaries, transfer and matrix
    bits(s, 1, 0);         // chroma sample location unspecified
}
static void window(Sequence *s, unsigned right, unsigned bottom) {
    bits(s, 1, right || bottom);
    if (right || bottom) {
        ue(s, 0);
        ue(s, right / 2);
        ue(s, 0);
        ue(s, bottom / 2);
    }
}

static void avc_sequence(Sequence *s, unsigned w, unsigned h, unsigned fps, unsigned level) {
    unsigned mbh = (h + 15) / 16;
    nal(s, false, 7);
    bits(s, 8, 100);
    bits(s, 8, 12);
    bits(s, 8, level);
    ue(s, 0);
    ue(s, 1);
    ue(s, 0);
    ue(s, 0);
    bits(s, 2, 0); // SPS id, 4:2:0, 8-bit
    ue(s, 4);
    ue(s, 2);
    ue(s, 1);
    bits(s, 1, 0); // 8-bit frame_num, POC type 2, one ref
    ue(s, (w + 15) / 16 - 1);
    ue(s, mbh - 1);
    bits(s, 2, 3); // frame-only, direct 8x8
    window(s, ((w + 15) / 16) * 16 - w, mbh * 16 - h);
    bits(s, 1, 1);
    video_signal(s);
    bits(s, 1, 1);
    bits(s, 32, 1);
    bits(s, 32, 2 * fps);
    bits(s, 1, 1); // constant frame rate
    bits(s, 3, 0); // no HRD or picture structure
    bits(s, 2, 3);
    ue(s, 0);
    ue(s, 0);
    ue(s, 16);
    ue(s, 16);
    ue(s, 0);
    ue(s, 1); // no reorder
    stop_rbsp(s);
    nal(s, false, 8);
    ue(s, 0);
    ue(s, 0);
    bits(s, 2, 2); // PPS and SPS id 0, CABAC
    ue(s, 0);
    ue(s, 0);
    ue(s, 0);
    bits(s, 3, 0); // one slice group, defaults, unweighted
    ue(s, 0);
    ue(s, 0);
    ue(s, 0); // signed zero QP offsets
    bits(s, 3, 0);
    bits(s, 2, 0);
    ue(s, 0);
    stop_rbsp(s);
}

static void main_profile(Sequence *s, unsigned level) {
    bits(s, 8, 1);
    bits(s, 32, 0x60000000); // Main, compatible with Main 10
    bits(s, 16, 0xb000);
    bits(s, 32, 0);  // progressive, non-packed, frame-only
    bits(s, 8, level);
}
static void order_limits(Sequence *s) {
    bits(s, 1, 0);
    ue(s, 1);
    ue(s, 0);
    ue(s, 0); // two decoded pictures, no reorder
}
static void hevc_sequence(Sequence *s, unsigned w, unsigned h, unsigned fps, unsigned level) {
    // Encode the entire padded surface. The MP4 writer crops the driver SPS to visible size.
    nal(s, true, 32);
    bits(s, 4, 0);
    bits(s, 2, 3);
    bits(s, 6, 0);
    bits(s, 3, 0);
    bits(s, 1, 1);
    bits(s, 16, 65535);
    main_profile(s, level);
    order_limits(s);
    bits(s, 6, 0);
    ue(s, 0);
    bits(s, 2, 0);
    stop_rbsp(s);
    nal(s, true, 33);
    bits(s, 8, 1);
    main_profile(s, level);
    ue(s, 0);
    ue(s, 1);
    unsigned cw = coded_width(w, true), ch = (h + 15) & ~15u;
    ue(s, cw);
    ue(s, ch);
    bits(s, 1, 0); // no crop at the hardware input
    ue(s, 0);
    ue(s, 0);
    ue(s, 8); // 8-bit and 12-bit POC
    order_limits(s);
    ue(s, 0);
    ue(s, 3);
    ue(s, 0);
    ue(s, 3); // 8..64 coding blocks, 4..32 transforms
    ue(s, 4);
    ue(s, 4);
    bits(s, 4, 6); // AMP and SAO
    ue(s, 0);
    bits(s, 3, 0); // per-slice reference picture sets
    bits(s, 1, 1);
    video_signal(s);
    bits(s, 4, 0);
    bits(s, 1, 1);
    bits(s, 32, 1);
    bits(s, 32, fps); // VUI timing
    bits(s, 1, 1);
    ue(s, 0);
    bits(s, 3, 0);
    stop_rbsp(s);
    nal(s, true, 34);
    ue(s, 0);
    ue(s, 0);
    bits(s, 2, 2);
    bits(s, 3, 0);
    bits(s, 2, 1); // dependent slices, CABAC init
    ue(s, 0);
    ue(s, 0);
    ue(s, 0); // reference counts, signed QP offset
    bits(s, 3, 0);
    ue(s, 0);
    ue(s, 0);
    bits(s, 6, 0);
    bits(s, 4, 12);
    ue(s, 0);
    ue(s, 0); // across-slice filtering, default deblocking
    bits(s, 2, 0);
    ue(s, 0);
    bits(s, 2, 0);
    stop_rbsp(s);
}

static void signed_code(Sequence *s, int value) { ue(s, value > 0 ? 2 * value - 1 : -2 * value); }
static void avc_slice(Sequence *s, unsigned n, int qp) {
    nal(s, false, n ? 1 : 5);
    if (n)
        s->bytes[4] = 0x21; // disposable after the next P picture
    ue(s, 0);
    ue(s, n ? 5 : 7);
    ue(s, 0); // first MB, all-P or all-I, PPS
    bits(s, 8, n);
    if (!n) {
        ue(s, 0);
        bits(s, 2, 0); // IDR id, reference marking
    } else {
        bits(s, 2, 0); // default index and list
        bits(s, 1, 1);
        ue(s, 1);
        ue(s, 0);
        ue(s, 0); // release previous short-term picture
        ue(s, 0); // CABAC init
    }
    signed_code(s, qp - 26);
    if (s->held)
        bits(s, 8 - s->held, 255); // CABAC alignment ones
}
static void hevc_slice(Sequence *s, unsigned n, int qp) {
    nal(s, true, n ? 1 : 19);
    bits(s, 1, 1);
    if (!n)
        bits(s, 1, 0);
    ue(s, 0);
    ue(s, n ? 1 : 2);
    if (n) {
        bits(s, 12, n);
        bits(s, 1, 0);
        ue(s, 1);
        ue(s, 0);
        ue(s, 0);
        bits(s, 1, 1); // use preceding picture
    }
    bits(s, 2, 3); // luma and chroma SAO
    if (n) {
        bits(s, 2, 0);
        ue(s, 0);
    } // default reference count, CABAC init and merges
    signed_code(s, qp - 26);
    bits(s, 1, 1); // allow across-slice filter
    stop_rbsp(s);  // byte_alignment()
}
