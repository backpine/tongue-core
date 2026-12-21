#include "../../../native/gles/timing.h"
#include "device.h"

struct Encoder {
    Device *device;
    void *session;
    GUID codec;
    FILE *file;
    Planes planes;
    CUarray input;
    NV_ENC_REGISTERED_PTR registered;
    NV_ENC_INPUT_PTR mapped;
    NV_ENC_OUTPUT_PTR output;
    unsigned frame;
};

#define NV(call) do { NVENCSTATUS status = (call); \
    if (status != NV_ENC_SUCCESS) return problem("%s failed (%d)", #call, status); } while (0)

static int start(Encoder *e, Device *d, int hevc) {
    e->device = d;
    e->codec = hevc ? NV_ENC_CODEC_HEVC_GUID : NV_ENC_CODEC_H264_GUID;
    NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS params = {
        .version = NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS_VER, .apiVersion = NVENCAPI_VERSION,
        .deviceType = NV_ENC_DEVICE_TYPE_CUDA, .device = d->cuda
    };
    NVENCSTATUS rc = d->api.nvEncOpenEncodeSessionEx(&params, &e->session);
    if (rc == NV_ENC_ERR_INCOMPATIBLE_CLIENT_KEY || rc == NV_ENC_ERR_ENCODER_BUSY)
        return problem("NVENC session unavailable (%d). Check competing encoder sessions and driver limits.", rc);
    if (rc != NV_ENC_SUCCESS) return problem("NVENC session initialization failed (%d)", rc);
    return 0;
}

static int limits(Encoder *e, uint32_t *out) {
    const NV_ENC_CAPS keys[] = {NV_ENC_CAPS_WIDTH_MAX, NV_ENC_CAPS_HEIGHT_MAX,
        NV_ENC_CAPS_WIDTH_MIN, NV_ENC_CAPS_HEIGHT_MIN};
    for (unsigned i = 0; i < sizeof keys / sizeof *keys; i++) {
        NV_ENC_CAPS_PARAM param = {.version = NV_ENC_CAPS_PARAM_VER, .capsToQuery = keys[i]};
        int limit;
        NV(e->device->api.nvEncGetEncodeCaps(e->session, e->codec, &param, &limit));
        if (limit <= 0) return problem("Invalid NVENC limits");
        out[i] = limit;
    }
    return 0;
}

int gpu_encode_limits(Device *d, int hevc, uint32_t *out) {
    Encoder e = {0};
    if (start(&e, d, hevc)) return -1;
    int rc = limits(&e, out);
    d->api.nvEncDestroyEncoder(e.session);
    if (rc) return rc;
    // Advertise a round-trippable profile. Some devices accept smaller
    // HEVC pictures for encoding than for hardware decoding.
    CUVIDDECODECAPS caps = {.eCodecType = hevc ? cudaVideoCodec_HEVC : cudaVideoCodec_H264,
        .eChromaFormat = cudaVideoChromaFormat_420};
    if (cuvidGetDecoderCaps(&caps) || !caps.bIsSupported) return problem("Missing NVDEC codec");
    if (caps.nMaxWidth < out[0]) out[0] = caps.nMaxWidth;
    if (caps.nMaxHeight < out[1]) out[1] = caps.nMaxHeight;
    if (caps.nMinWidth > out[2]) out[2] = caps.nMinWidth;
    if (caps.nMinHeight > out[3]) out[3] = caps.nMinHeight;
    return 0;
}

void encoder_close(Encoder *e) {
    if (!e) return;
    NV_ENCODE_API_FUNCTION_LIST *api = &e->device->api;
    if (e->mapped) api->nvEncUnmapInputResource(e->session, e->mapped);
    if (e->registered) api->nvEncUnregisterResource(e->session, e->registered);
    if (e->output) api->nvEncDestroyBitstreamBuffer(e->session, e->output);
    if (e->session) api->nvEncDestroyEncoder(e->session);
    if (e->input) cuArrayDestroy(e->input);
    planes_close(e->device, &e->planes);
    if (e->file) fclose(e->file);
    free(e);
}

static int configure(Encoder *e, unsigned w, unsigned h, int qp, int hevc, int gop, int fps) {
    NV_ENCODE_API_FUNCTION_LIST *api = &e->device->api;
    NV_ENC_PRESET_CONFIG preset = {.version = NV_ENC_PRESET_CONFIG_VER, .presetCfg.version = NV_ENC_CONFIG_VER};
    GUID quality = NV_ENC_PRESET_P5_GUID;
    NV_ENC_TUNING_INFO tuning = NV_ENC_TUNING_INFO_LOW_LATENCY;
    NV(api->nvEncGetEncodePresetConfigEx(e->session, e->codec, quality, tuning, &preset));
    NV_ENC_CONFIG *cfg = &preset.presetCfg;
    cfg->gopLength = gop;
    cfg->frameIntervalP = 1;
    cfg->rcParams.rateControlMode = NV_ENC_PARAMS_RC_CONSTQP;
    cfg->rcParams.constQP.qpIntra = qp;
    cfg->rcParams.constQP.qpInterP = qp;
    cfg->rcParams.constQP.qpInterB = qp;
    cfg->rcParams.enableLookahead = 0;
    cfg->rcParams.zeroReorderDelay = 1;
    NV_ENC_CONFIG_H264_VUI_PARAMETERS vui = {
        .videoSignalTypePresentFlag = 1, .videoFormat = 5, .colourDescriptionPresentFlag = 1,
        .colourPrimaries = NV_ENC_VUI_COLOR_PRIMARIES_BT709,
        .transferCharacteristics = NV_ENC_VUI_TRANSFER_CHARACTERISTIC_BT709,
        .colourMatrix = NV_ENC_VUI_MATRIX_COEFFS_BT709
    };
    if (hevc) {
        cfg->profileGUID = NV_ENC_HEVC_PROFILE_MAIN_GUID;
        cfg->encodeCodecConfig.hevcConfig.idrPeriod = gop;
        cfg->encodeCodecConfig.hevcConfig.hevcVUIParameters = vui;
    } else {
        cfg->profileGUID = NV_ENC_H264_PROFILE_HIGH_GUID;
        cfg->encodeCodecConfig.h264Config.idrPeriod = gop;
        cfg->encodeCodecConfig.h264Config.h264VUIParameters = vui;
    }
    NV_ENC_INITIALIZE_PARAMS params = {
        .version = NV_ENC_INITIALIZE_PARAMS_VER, .encodeGUID = e->codec, .presetGUID = quality,
        .encodeWidth = w, .encodeHeight = h, .darWidth = w, .darHeight = h,
        .frameRateNum = fps, .frameRateDen = 1, .enablePTD = 1, .tuningInfo = tuning, .encodeConfig = cfg
    };
    NV(api->nvEncInitializeEncoder(e->session, &params));
    if (planes_open(e->device, &e->planes, w, h, 2)) return -1;
    // NVENC accepts a two-dimensional CUDA array with surface access.
    // Interleaved chroma occupies the last h/2 rows at the same byte width.
    enum { CUDA_ARRAY3D_SURFACE_LDST = 0x02 };
    CUDA_ARRAY3D_DESCRIPTOR desc = {.Width = w, .Height = h * 3 / 2,
        .Format = CU_AD_FORMAT_UNSIGNED_INT8, .NumChannels = 1, .Flags = CUDA_ARRAY3D_SURFACE_LDST};
    if (cuArray3DCreate_v2(&e->input, &desc)) return problem("NVENC input allocation failed");
    NV_ENC_REGISTER_RESOURCE reg = {
        .version = NV_ENC_REGISTER_RESOURCE_VER, .resourceType = NV_ENC_INPUT_RESOURCE_TYPE_CUDAARRAY,
        .resourceToRegister = e->input, .width = w, .height = h, .pitch = w,
        .bufferFormat = NV_ENC_BUFFER_FORMAT_NV12
    };
    NV(api->nvEncRegisterResource(e->session, &reg));
    e->registered = reg.registeredResource;
    NV_ENC_CREATE_BITSTREAM_BUFFER buffer = {.version = NV_ENC_CREATE_BITSTREAM_BUFFER_VER};
    NV(api->nvEncCreateBitstreamBuffer(e->session, &buffer));
    e->output = buffer.bitstreamBuffer;
    return 0;
}

Encoder *encoder_open_rate(Device *d, const char *file, int w, int h, int qp, int hevc, int gop, int fps) {
    if (!picture_size(w, h) || !presentation_rate(fps) || qp < 1 || qp > 51 || gop < 1) {
        problem("Invalid NVENC profile");
        return NULL;
    }
    Encoder *e = calloc(1, sizeof *e);
    if (!e) return NULL;
    if (start(e, d, hevc) || configure(e, w, h, qp, hevc, gop, fps)) {
        encoder_close(e);
        return NULL;
    }
    e->file = fopen(file, "wb");
    if (!e->file) {
        problem("Cannot open encoded segment");
        encoder_close(e);
        return NULL;
    }
    return e;
}

// One synchronous bitstream buffer. No reordered pictures or lookahead.
// Only the compressed access unit crosses the host boundary.
int encoder_write(Encoder *e, GLuint root) {
    NV_ENCODE_API_FUNCTION_LIST *api = &e->device->api;
    Planes *p = &e->planes;
    if (draw_nv12(e->device, root, p->textures, p->width, p->height) ||
        pack_planes(e->device, p, e->input)) return -1;
    timing_submit();
    NV_ENC_MAP_INPUT_RESOURCE map = {.version = NV_ENC_MAP_INPUT_RESOURCE_VER, .registeredResource = e->registered};
    NV(api->nvEncMapInputResource(e->session, &map));
    e->mapped = map.mappedResource;
    NV_ENC_PIC_PARAMS pic = {
        .version = NV_ENC_PIC_PARAMS_VER, .inputBuffer = e->mapped, .bufferFmt = map.mappedBufferFmt,
        .inputWidth = p->width, .inputHeight = p->height, .inputPitch = p->width,
        .pictureStruct = NV_ENC_PIC_STRUCT_FRAME, .outputBitstream = e->output, .inputTimeStamp = e->frame,
        .encodePicFlags = e->frame ? 0 : NV_ENC_PIC_FLAG_FORCEIDR | NV_ENC_PIC_FLAG_OUTPUT_SPSPPS
    };
    NV(api->nvEncEncodePicture(e->session, &pic));
    timing_submitted();
    timing_drain();
    NV_ENC_LOCK_BITSTREAM lock = {.version = NV_ENC_LOCK_BITSTREAM_VER, .outputBitstream = e->output};
    NV(api->nvEncLockBitstream(e->session, &lock));
    uint32_t size = lock.bitstreamSizeInBytes;
    uint8_t length[4] = {size >> 24, size >> 16, size >> 8, size};
    bool key = lock.pictureType == NV_ENC_PIC_TYPE_IDR;
    bool ok = (e->frame || key) && lock.outputTimeStamp == e->frame && lock.bitstreamSizeInBytes &&
        fwrite(length, sizeof length, 1, e->file) == 1 && fputc(key, e->file) != EOF &&
        fwrite(lock.bitstreamBufferPtr, lock.bitstreamSizeInBytes, 1, e->file) == 1;
    NV(api->nvEncUnlockBitstream(e->session, e->output));
    NV(api->nvEncUnmapInputResource(e->session, e->mapped));
    e->mapped = NULL;
    if (!ok) return problem("Invalid or unwritable NVENC access unit");
    timing_drained();
    e->frame++;
    e->device->encoded++;
    return 0;
}
int encoder_finish(Encoder *e) {
    timing_drain();
    NV_ENC_PIC_PARAMS eos = {.version = NV_ENC_PIC_PARAMS_VER, .encodePicFlags = NV_ENC_PIC_FLAG_EOS};
    NV(e->device->api.nvEncEncodePicture(e->session, &eos));
    timing_drained();
    int rc = fclose(e->file);
    e->file = NULL;
    return rc ? problem("Cannot finish encoded segment") : 0;
}
