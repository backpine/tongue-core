#pragma once
// Called once per codec during qualification. Unsupported VP9 limits are zero.
int gpu_capabilities(Device *device, int hevc, uint32_t *out, unsigned words, unsigned version) {
    if (!device || !out || words != GPU_CAPS || version != GPU_CAPS_VERSION || (hevc != 0 && hevc != 1))
        return problem("Invalid capabilities ABI");
    for (unsigned i = 0; i < words; i++) out[i] = 0;
    out[GPU_MIN_W] = out[GPU_MIN_H] = 128;
    if (gpu_encode_limits(device, hevc, out)) return -1;
#ifdef TONGUE_NVDEC
    CUVIDDECODECAPS caps = {.eCodecType = cudaVideoCodec_VP9, .eChromaFormat = cudaVideoChromaFormat_420};
    if (!cuvidGetDecoderCaps(&caps) && caps.bIsSupported) {
        out[GPU_VP9_MIN_W] = caps.nMinWidth;
        out[GPU_VP9_MIN_H] = caps.nMinHeight;
        out[GPU_VP9_MAX_W] = caps.nMaxWidth;
        out[GPU_VP9_MAX_H] = caps.nMaxHeight;
    }
#endif
    return 0;
}
