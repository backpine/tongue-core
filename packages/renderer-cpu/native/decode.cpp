#include "codec.hpp"
#include <cmath>
#include <deque>
#include <libde265/de265.h>
#include <libyuv/scale.h>
#include <vpx/vpx_decoder.h>
#include <vpx/vp8dx.h>
#include <wels/codec_api.h>
extern "C" {
#include "../../../native/include/input.h"
}

namespace {
// MP4 configuration records and samples carry length-prefixed NALs. Keep
// parsing bounded by the current packet, even for truncated parameter sets.
struct Cursor {
    Bytes bytes;
    Bytes take(size_t n) {
        require(n <= bytes.size(), "truncated NAL");
        auto head = bytes.first(n);
        bytes = bytes.subspan(n);
        return head;
    }
    unsigned number(unsigned length) {
        unsigned n = 0;
        for (Byte b : take(length)) n = (n << 8) | b;
        return n;
    }
    Bytes nal(unsigned length) {
        unsigned size = number(length);
        require(size > 0, "empty NAL");
        return take(size);
    }
};

struct Vpx {
    vpx_codec_ctx_t ctx{};
    bool active = false;
    void init() {
        require(vpx_codec_dec_init(&ctx, vpx_codec_vp9_dx(), nullptr, 0) == VPX_CODEC_OK, "VP9 init");
        active = true;
    }
    vpx_image_t &decode(const Byte *data, unsigned size, unsigned w, unsigned h) {
        require(data && size && vpx_codec_decode(&ctx, data, size, nullptr, 0) == VPX_CODEC_OK, "VP9 decode");
        vpx_codec_iter_t it = nullptr;
        auto *image = vpx_codec_get_frame(&ctx, &it);
        require(image && image->fmt == VPX_IMG_FMT_I420 && image->d_w == w && image->d_h == h, "invalid VP9 layout");
        return *image;
    }
    ~Vpx() { if (active) vpx_codec_destroy(&ctx); }
};

struct Codecs {
    ISVCDecoder *avc = nullptr;
    de265_decoder_context *hevc = nullptr;
    Vpx color, mask;
    ~Codecs() {
        if (avc) { avc->Uninitialize(); WelsDestroyDecoder(avc); }
        if (hevc) de265_free_decoder(hevc);
    }
};

struct Moment { int tick; unsigned packet; };
struct Picture { unsigned packet; std::vector<Byte> planes; };

class Decoder {
    InputDescription info{};
    std::unique_ptr<InputReader, decltype(&tongue_input_close)> input{nullptr, tongue_input_close};
    std::unique_ptr<Codecs> codecs;
    std::vector<Moment> order;
    std::vector<unsigned> keys;
    std::deque<Picture> cache;
    std::vector<Byte> annex;
    unsigned cursor = 0, length = 0;
    int previous = -1;
    int width, height;
    size_t bytes, capacity;
    bool drained = false;
    unsigned decoded = 0, seeks = 0, hits = 0;

    int tick(int64_t t) const {
        double f = 30.0 * t / info.scale;
        require(f >= 0 && f <= 216000, "invalid presentation timestamp");
        return std::lround(f);
    }
    void push(Bytes nal, unsigned packet) {
        if (codecs->hevc) {
            require(de265_push_NAL(codecs->hevc, nal.data(), nal.size(), packet, nullptr) == DE265_OK, "HEVC packet");
        } else {
            require(annex.size() + 4 + nal.size() <= 48u * 1024 * 1024, "oversized AVC packet");
            annex.insert(annex.end(), {0, 0, 0, 1});
            annex.insert(annex.end(), nal.begin(), nal.end());
        }
    }
    void reset(unsigned start) {
        codecs = std::make_unique<Codecs>();
        cache.clear();
        cursor = start;
        drained = false;
        annex.clear();
        Cursor config{{info.config, info.config_size}};
        if (info.codec == 1) {
            require(WelsCreateDecoder(&codecs->avc) == 0 && codecs->avc, "AVC init");
            SDecodingParam params{};
            params.sVideoProperty.eVideoBsType = VIDEO_BITSTREAM_AVC;
            params.eEcActiveIdc = ERROR_CON_DISABLE;
            require(codecs->avc->Initialize(&params) == 0, "AVC parameters");
            config.take(4);
            length = 1 + (config.number(1) & 3);
            for (unsigned group = 0; group < 2; group++) {
                unsigned count = config.number(1) & (group ? 255 : 31);
                while (count--) push(config.nal(2), start);
            }
        } else if (info.codec == 2) {
            codecs->hevc = de265_new_decoder();
            require(codecs->hevc, "HEVC init");
            config.take(21);
            length = 1 + (config.number(1) & 3);
            for (unsigned n = config.number(1); n; n--) {
                config.take(1);
                for (unsigned count = config.number(2); count; count--) push(config.nal(2), start);
            }
        } else {
            require(info.codec == 3, "unknown video codec");
            codecs->color.init();
            if (info.alpha) codecs->mask.init();
        }
    }
    void store(unsigned packet, const Byte *const planes[], const int strides[], const Byte *alpha = nullptr, int pitch = 0) {
        require(packet < info.count && !!info.alpha == !!alpha, "unpaired picture");
        std::vector<Byte> storage;
        if (cache.size() >= capacity) {
            storage = std::move(cache.front().planes);
            cache.pop_front();
        }
        storage.resize(bytes);
        Byte *y = storage.data(), *u = y + width * height, *v = u + width * height / 4;
        require(libyuv::I420Scale(planes[0], strides[0], planes[1], strides[1], planes[2], strides[2],
                                  info.width, info.height, y, width, u, width/2, v, width/2,
                                  width, height, libyuv::kFilterBilinear) == 0, "I420 conversion");
        if (alpha) require(libyuv::ScalePlane(alpha, pitch, info.width, info.height, v + width*height/4,
                                            width, width, height, libyuv::kFilterBilinear) == 0, "mask conversion");
        cache.push_back({packet, std::move(storage)});
        decoded++;
    }
    void avc(unsigned packet, bool flush) {
        unsigned char *planes[3]{};
        SBufferInfo output{};
        output.uiInBsTimeStamp = packet;
        auto rc = flush ? codecs->avc->FlushFrame(planes, &output)
                        : codecs->avc->DecodeFrameNoDelay(annex.data(), annex.size(), planes, &output);
        annex.clear();
        require(rc == dsErrorFree || rc == dsFramePending, "AVC decode failed");
        if (output.iBufferStatus != 1) return;
        auto &format = output.UsrData.sSystemBuffer;
        require(std::cmp_equal(format.iWidth, info.width) && std::cmp_equal(format.iHeight, info.height)
                && format.iFormat == videoFormatI420 && output.uiOutYuvTimeStamp < info.count, "AVC output format");
        int strides[] = {format.iStride[0], format.iStride[1], format.iStride[1]};
        store(output.uiOutYuvTimeStamp, planes, strides);
    }
    void hevc() {
        auto *ctx = codecs->hevc;
        for (int more = 1; more;) {
            auto status = de265_decode(ctx, &more);
            while (auto *picture = de265_peek_next_picture(ctx)) {
                auto packet = de265_get_image_PTS(picture);
                require(packet >= 0 && packet < info.count && de265_get_chroma_format(picture) == de265_chroma_420 &&
                        de265_get_bits_per_pixel(picture, 0) == 8 &&
                        std::cmp_equal(de265_get_image_width(picture, 0), info.width) &&
                        std::cmp_equal(de265_get_image_height(picture, 0), info.height), "HEVC output format");
                const Byte *planes[3]; int strides[3];
                for (int i = 0; i < 3; ++i) planes[i] = de265_get_image_plane(picture, i, &strides[i]);
                store(packet, planes, strides);
                de265_release_next_picture(ctx);
            }
            if (status == DE265_ERROR_WAITING_FOR_INPUT_DATA) return;
            require(de265_isOK(status), "HEVC decode failed");
        }
    }
    void next() {
        if (cursor == info.count) {
            require(!drained, "missing decoded picture");
            drained = true;
            if (codecs->avc) {
                int end = 1, count = 0;
                codecs->avc->SetOption(DECODER_OPTION_END_OF_STREAM, &end);
                codecs->avc->GetOption(DECODER_OPTION_NUM_OF_FRAMES_REMAINING_IN_BUFFER, &count);
                require(count >= 0 && count <= 32, "invalid AVC reorder count");
                while (count--) avc(0, true);
            } else if (codecs->hevc) {
                require(de265_flush_data(codecs->hevc) == DE265_OK, "HEVC flush");
                hevc();
            }
            return;
        }
        InputPacket data{};
        unsigned packet = cursor++;
        require(tongue_input_read(input.get(), packet, &data) && data.size, "invalid video packet");
        if (info.codec == 3) {
            auto &color = codecs->color.decode(data.data, data.size, info.width, info.height);
            if (info.alpha) {
                auto &mask = codecs->mask.decode(data.mask, data.mask_size, info.width, info.height);
                store(packet, color.planes, color.stride, mask.planes[0], mask.stride[0]);
            } else store(packet, color.planes, color.stride);
        } else {
            Cursor sample{{data.data, data.size}};
            while (!sample.bytes.empty()) push(sample.nal(length), packet);
            if (codecs->avc) avc(packet, false);
            else hevc();
        }
    }
public:
    int frames;
    Decoder(const char *file, int w, int h, int alpha) : width(w), height(h) {
        char error[256]{};
        input.reset(tongue_input_open(file, &info, error, sizeof error));
        require(input != nullptr, error);
        require(w > 0 && h > 0 && w <= 4096 && h <= 2304 && !(w%2 || h%2) &&
                info.width && info.height && info.width <= 4096 && info.height <= 2304 &&
                !(info.width%2 || info.height%2) && !info.full_range && info.scale &&
                std::cmp_equal(info.alpha, alpha) && info.alpha <= 1 && info.count && info.count <= 2000000, "unsupported video layout");
        bytes = w*h*(3 + 2*alpha)/2;
        capacity = std::clamp<size_t>((64u << 20) / bytes, 4, 60);
        frames = tick(info.duration);
        require(frames > 0, "empty video");
        for (unsigned i = 0; i < info.count; i++) {
            int64_t pts; unsigned key;
            require(tongue_input_time(input.get(), i, &pts, &key) && pts >= info.origin &&
                    (info.origin >= 0 || pts <= INT64_MAX + info.origin), "invalid time index");
            order.push_back({tick(pts-info.origin), i});
            if (key) keys.push_back(i);
        }
        require(!keys.empty() && keys.front() == 0, "missing initial key frame");
        std::stable_sort(order.begin(), order.end(), [](auto a, auto b){ return a.tick < b.tick; });
    }
    void read(int frame, Byte *out, size_t size, unsigned *stats) {
        require(out && size == bytes && stats && frame >= 0 && frame < frames, "invalid frame request");
        auto it = std::upper_bound(order.begin(), order.end(), frame, [](int f, Moment m){ return f < m.tick; });
        require(it != order.begin(), "missing initial picture");
        auto target = std::prev(it);
        unsigned packet = target->packet;
        auto key = std::prev(std::upper_bound(keys.begin(), keys.end(), packet));
        auto find = [&] { return std::find_if(cache.begin(), cache.end(), [packet](auto &p){ return p.packet == packet; }); };
        auto hit = find();
        if (hit != cache.end()) hits++;
        else {
            if (!codecs || frame < previous || *key > cursor || (packet < cursor && (drained || cursor-packet > 20))) {
                if (codecs) seeks++;
                reset(*key);
            }
            bool retried = false;
            while ((hit = find()) == cache.end()) {
                if (drained) {
                    require(!retried && *key != 0, "decoder failed to emit picture");
                    retried = true;
                    reset(0);
                    seeks++;
                }
                next();
            }
        }
        previous = frame;
        std::copy(hit->planes.begin(), hit->planes.end(), out);
        stats[0] = decoded; stats[1] = seeks; stats[2] = hits; stats[3] = target->tick != frame;
    }
};
}

extern "C" {
const char *cpu_error() { return last_error; }
int cpu_protocol(void) { return 1; }

Decoder *cpu_open(const char *path, int w, int h, int alpha) {
    return guarded([&] { return new Decoder(path, w, h, alpha); }, nullptr);
}
int cpu_frames(Decoder *decoder) { return decoder->frames; }
int cpu_read(Decoder *decoder, int frame, Byte *out, size_t size, unsigned *stats) {
    return guarded([&] { decoder->read(frame, out, size, stats); return 0; }, -1);
}
void cpu_close(Decoder *decoder) { delete decoder; }
}
