#include "codec.hpp"
#include <x264.h>
#include <x265.h>
#include <libyuv/convert_argb.h>

namespace {
struct Encoder {
    FILE *file = nullptr;
    x264_t *avc = nullptr;
    x265_encoder *hevc = nullptr;
    int width, height, count = 0;

    ~Encoder() {
        if (avc) x264_encoder_close(avc);
        if (hevc) x265_encoder_close(hevc);
        if (file) std::fclose(file);
    }
    void start(const char *path, int w, int h, int fps, int crf, const char *preset, int gop, int threads, bool use_hevc) {
        require(w > 0 && w <= 4096 && h > 0 && h <= 2304 && !(w%2 || h%2) &&
                fps > 0 && fps <= 120 && crf >= 0 && crf <= 51 && gop > 0 && threads >= 1 && threads <= 16,
                "invalid software encoder settings");
        width = w;
        height = h;
        if (!use_hevc) {
            x264_param_t p{};
            require(x264_param_default_preset(&p, preset, "zerolatency") == 0, "unknown x264 preset");
            p.i_width = w;
            p.i_height = h;
            p.i_fps_num = fps;
            p.i_fps_den = 1;
            p.i_threads = threads;
            p.i_keyint_max = gop;
            p.i_scenecut_threshold = 0;
            p.b_repeat_headers = p.b_annexb = 1;
            p.vui.i_colorprim = p.vui.i_transfer = p.vui.i_colmatrix = 1;
            p.rc.i_rc_method = X264_RC_CRF;
            p.rc.f_rf_constant = crf;
            // Limit local quantization spikes around thin strokes in animated type.
            p.rc.i_qp_max = std::min(51, crf + 2);
            p.i_log_level = X264_LOG_ERROR;
            avc = x264_encoder_open(&p);
            require(avc, "x264 initialization failed");
        } else {
            x265_param p{};
            require(x265_param_default_preset(&p, preset, "zerolatency") == 0, "unknown x265 preset");
            p.sourceWidth = w;
            p.sourceHeight = h;
            p.fpsNum = fps;
            p.fpsDenom = 1;
            p.keyframeMax = gop;
            p.scenecutThreshold = 0;
            p.bOpenGOP = 0;
            p.bAnnexB = p.bRepeatHeaders = 1;
            p.frameNumThreads = 1;
            p.numaPools = "none";
            p.bEnableWavefront = 0;
            p.vui.bEnableVideoSignalTypePresentFlag = p.vui.bEnableColorDescriptionPresentFlag = 1;
            p.vui.colorPrimaries = p.vui.transferCharacteristics = p.vui.matrixCoeffs = 1;
            p.rc.rateControlMode = X265_RC_CRF;
            p.rc.rfConstant = crf;
            p.logLevel = X265_LOG_ERROR;
            hevc = x265_encoder_open(&p);
            require(hevc, "x265 initialization failed");
        }
        file = std::fopen(path, "wbx");
        require(file, "open video spool");
    }

    // Same Annex B spool as VA. No B-frames or encoder lookahead, one AU per call.
    template<typename Nal, typename Size>
    void packet(Nal *units, unsigned n, bool key, Size length) {
        uint32_t size = 0;
        for (unsigned i = 0; i < n; ++i) {
            require(length(units[i]) <= (32u << 20) - size, "oversized coded frame");
            size += length(units[i]);
        }
        require(size && (count || key), "missing first IDR");
        for (int shift = 24; shift >= 0; shift -= 8) require(std::fputc((size >> shift) & 255, file) != EOF, "write frame size");
        require(std::fputc(key, file) != EOF, "write key flag");
        for (unsigned i = 0; i < n; ++i) {
            size_t bytes = length(units[i]);
            if constexpr (std::is_same_v<Nal,x264_nal_t>)
                require(std::fwrite(units[i].p_payload, 1, bytes, file) == bytes, "write AVC");
            else
                require(std::fwrite(units[i].payload, 1, bytes, file) == bytes, "write HEVC");
        }
        count++;
    }
    void write(Byte *pixels, size_t bytes) {
        const size_t area = width * height;
        require(file && pixels && bytes == area * 3/2, "invalid I420 frame");
        Byte *planes[] = {pixels, pixels + area, pixels + area * 5/4};
        if (avc) {
            x264_picture_t input{}, output{};
            x264_picture_init(&input);
            input.i_pts = count;
            input.img.i_csp = X264_CSP_I420;
            input.img.i_plane = 3;
            for (int i=0; i<3; i++) {
                input.img.plane[i] = planes[i];
                input.img.i_stride[i] = i ? width/2 : width;
            }
            x264_nal_t *units = nullptr;
            int n = 0;
            require(x264_encoder_encode(avc, &units, &n, &input, &output) > 0 && n > 0 && output.i_pts == count,
                    "unexpected AVC delay");
            packet(units, n, output.b_keyframe, [](const auto &nal) -> unsigned { return nal.i_payload; });
        } else {
            x265_picture input{}, output{};
            input.pts = count;
            input.bitDepth = 8;
            input.colorSpace = X265_CSP_I420;
            for (int i=0; i<3; i++) {
                input.planes[i] = planes[i];
                input.stride[i] = i ? width/2 : width;
            }
            x265_nal *units = nullptr;
            uint32_t n = 0;
            require(x265_encoder_encode(hevc, &units, &n, &input, &output) == 1 && output.pts == count, "unexpected HEVC delay");
            packet(units, n, output.sliceType == X265_TYPE_IDR, [](const auto &nal){ return nal.sizeBytes; });
        }
    }
};
}

extern "C" {
Encoder *cpu_encoder(const char *path, int w, int h, int fps, int crf, const char *preset, int gop, int threads, int hevc) {
    return guarded([&] {
        auto enc = std::make_unique<Encoder>();
        enc->start(path, w, h, fps, crf, preset, gop, threads, hevc);
        return enc.release();
    }, nullptr);
}
int cpu_write(Encoder *e, Byte *data, size_t size) {
    return guarded([&] { e->write(data, size); return 0; }, -1);
}
int cpu_finish(Encoder *e) {
    std::unique_ptr<Encoder> owner(e);
    return std::fclose(std::exchange(e->file, nullptr)) == 0 ? e->count : -1;
}
int cpu_poster(const Byte *data, size_t size, int w, int h, Byte *out, size_t capacity) {
    if (w <= 0 || w > 4096 || h <= 0 || h > 2304 || w%2 || h%2) return -1;
    size_t area = w*h;
    if ((size != area*3/2 && size != area*5/2) || capacity != area*4) return -1;
    int result = libyuv::H420ToABGR(data, w, data+area, w/2, data+area*5/4, w/2, out, w*4, w, h);
    if (size == area*5/2) for (size_t i=0; i<area; i++) out[i*4+3] = data[area*3/2+i];
    return result;
}
}
