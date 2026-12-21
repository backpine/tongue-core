#include "../../../native/gles/timing.h"
// An IDR every two seconds, one previous reference and no frame reordering.
#define _GNU_SOURCE
#include "device.h"
#include "sequence.h"
#include <va/va.h>
#include <va/va_drm.h>
#include <va/va_drmcommon.h>
#include <va/va_enc_h264.h>
#include <va/va_enc_hevc.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <unistd.h>

enum { DEPTH = 3, REFS = DEPTH + 1 };
typedef struct {
    VASurfaceID input;
    GLuint texture[2];
    VABufferID coded;
} Slot;
struct Encoder {
    Device *device;
    VADisplay display;
    VAConfigID config;
    VAContextID context;
    int width, height, coded_width, coded_height, qp, gop, fps, level;
    unsigned capacity;
    bool hevc;
    Slot slot[DEPTH];
    VASurfaceID recon[REFS];
    unsigned sent, received;
    GLsync pending;
    FILE *file;
};

#define VA(call)                                                                                                  \
    do {                                                                                                          \
        VAStatus status_ = (call);                                                                                \
        if (status_ != VA_STATUS_SUCCESS)                                                                         \
            return problem("%s: %s", #call, vaErrorStr(status_));                                                 \
    } while (0)

static int make_slot(Encoder *v, Slot *s) {
    if (gpu_surface(v->device, v->coded_width, v->coded_height, &s->input) < 0) return -1;
    VA(vaCreateBuffer(v->display, v->context, VAEncCodedBufferType, v->capacity, 1, NULL, &s->coded));
    return gpu_import(v->device, s->input, v->coded_width, v->coded_height, true, s->texture);
}

// Query the active device, separately for each codec. A driver with no
// maximum-size attributes gets only the dimensions qualified by the probe.
int gpu_encode_limits(Device *device, int hevc, uint32_t *limits) {
    VAProfile profile = hevc ? VAProfileHEVCMain : VAProfileH264High;
    VAConfigAttrib attrs[] = {{VAConfigAttribMaxPictureWidth, 0}, {VAConfigAttribMaxPictureHeight, 0}};
    VA(vaGetConfigAttributes(device->va, profile, VAEntrypointEncSlice, attrs, 2));
    for (int i = 0; i < 2; ++i) {
        unsigned limit = attrs[i].value;
        if (limit == VA_ATTRIB_NOT_SUPPORTED || !limit)
            limit = i ? 1088 : 1920;
        limits[i] = limit < 4096 ? limit : 4096;
    }
    return 0;
}

// Annex A picture and throughput limits for progressive, single-reference
// video. Use the same level for VA, the packed headers and the MP4 config.
static int level_for(int w, int h, int fps, bool hevc) {
    unsigned samples = w * h;
    if (hevc) {
        if (samples <= 2228224)
            return samples * fps <= 66846720 ? 120 : 123;
        return samples * fps <= 267386880 ? 150 : 153;
    }
    unsigned blocks = samples / 256;
    if (blocks <= 8192 && blocks * fps <= 245760) return 40;
    if (blocks <= 8704 && blocks * fps <= 522240) return 42;
    return blocks * fps <= 983040 ? 51 : 52;
}

static int setup(Encoder *v, const char *path) {
    v->display = v->device->va;
    VAProfile profile = v->hevc ? VAProfileHEVCMain : VAProfileH264High;
    VAConfigAttrib attrs[] = {
        {VAConfigAttribRTFormat, 0},
        {VAConfigAttribRateControl, 0},
        {VAConfigAttribEncPackedHeaders, VA_ENC_PACKED_HEADER_SEQUENCE | VA_ENC_PACKED_HEADER_SLICE}};
    VA(vaGetConfigAttributes(v->display, profile, VAEntrypointEncSlice, attrs, 3));
    const unsigned packed = VA_ENC_PACKED_HEADER_SEQUENCE | VA_ENC_PACKED_HEADER_SLICE;
    if (attrs[2].value == VA_ATTRIB_NOT_SUPPORTED || (attrs[2].value & packed) != packed)
        return problem("driver lacks packed sequence or slice headers");
    attrs[2].value = packed;
    if (attrs[0].value == VA_ATTRIB_NOT_SUPPORTED || !(attrs[0].value & VA_RT_FORMAT_YUV420) ||
        attrs[1].value == VA_ATTRIB_NOT_SUPPORTED || !(attrs[1].value & VA_RC_CQP))
        return problem("driver lacks 4:2:0 CQP encoding");
    attrs[0].value = VA_RT_FORMAT_YUV420;
    attrs[1].value = VA_RC_CQP;
    VA(vaCreateConfig(v->display, profile, VAEntrypointEncSlice, attrs, 3, &v->config));
    VA(vaCreateContext(v->display, v->config, v->coded_width, v->coded_height, VA_PROGRESSIVE, NULL, 0, &v->context));
    for (int i = 0; i < REFS; ++i)
        if (gpu_surface(v->device, v->coded_width, v->coded_height, &v->recon[i]) < 0)
            return -1;
    for (int i = 0; i < DEPTH; ++i)
        if (make_slot(v, &v->slot[i]) < 0)
            return -1;
    v->file = fopen(path, "wbx");
    return v->file ? 0 : problem("open VA output spool");
}

Encoder *encoder_open(Device *device, const char *path, int width, int height, int qp, int hevc, int gop) {
    // Preserve the API 1 entry point for earlier hosts.
    return encoder_open_rate(device, path, width, height, qp, hevc, gop, 30);
}

Encoder *encoder_open_rate(Device *device, const char *path, int width, int height, int qp, int hevc, int gop, int fps) {
    if (width < 128 || height < 128 || !picture_size(width, height) || !presentation_rate(fps) ||
        gop < 1 || gop > 2 * fps || qp < 1 || qp > 51 || (hevc != 0 && hevc != 1)) {
        problem("unsupported video geometry, GOP or QP");
        return NULL;
    }
    unsigned cw = coded_width(width, hevc), ch = (height + 15) & ~15;
    uint32_t limits[2];
    if (gpu_encode_limits(device, hevc, limits) < 0) return NULL;
    if (cw > limits[0] || ch > limits[1] || cw * ch > (hevc ? 8912896u : 4096u * 2160)) {
        problem("coded picture %ux%u exceeds AMD encoder limits", cw, ch);
        return NULL;
    }
    Encoder *v = calloc(1, sizeof *v);
    if (!v) {
        problem("VA encoder allocation");
        return NULL;
    }
    v->device = device;
    v->width = width;
    v->height = height;
    v->hevc = hevc;
    v->qp = qp;
    v->gop = gop;
    v->fps = fps;
    v->coded_width = cw;
    v->coded_height = ch;
    v->level = level_for(cw, ch, fps, v->hevc);
    v->capacity = cw * ch * 3;
    if (v->capacity < 8 * 1024 * 1024) v->capacity = 8 * 1024 * 1024;
    v->config = VA_INVALID_ID;
    v->context = VA_INVALID_ID;
    for (int i = 0; i < REFS; i++)
        v->recon[i] = VA_INVALID_SURFACE;
    for (int i = 0; i < DEPTH; i++) {
        v->slot[i].input = VA_INVALID_SURFACE;
        v->slot[i].coded = VA_INVALID_ID;
    }
    if (setup(v, path) < 0) {
        encoder_close(v);
        return NULL;
    }
    return v;
}

void encoder_close(Encoder *v) {
    if (!v)
        return;
    if (v->pending) {
        glFinish();
        glDeleteSync(v->pending);
    }
    if (v->file)
        fclose(v->file);
    if (v->display) {
        for (unsigned i = v->received; i < v->sent; ++i)
            gpu_wait(v->device, v->slot[i % DEPTH].input);
        for (int i = 0; i < DEPTH; ++i) {
            Slot *s = &v->slot[i];
            glDeleteTextures(2, s->texture);
            if (s->coded != VA_INVALID_ID)
                vaDestroyBuffer(v->display, s->coded);
        }
        if (v->context != VA_INVALID_ID)
            vaDestroyContext(v->display, v->context);
        for (int i = 0; i < DEPTH; ++i)
            if (v->slot[i].input != VA_INVALID_SURFACE)
                gpu_release(v->device, v->coded_width, v->coded_height, v->slot[i].input);
        for (int i = 0; i < REFS; ++i)
            if (v->recon[i] != VA_INVALID_SURFACE)
                gpu_release(v->device, v->coded_width, v->coded_height, v->recon[i]);
        if (v->config != VA_INVALID_ID)
            vaDestroyConfig(v->display, v->config);
    }
    free(v);
}

// VA buffers live through vaEndPicture. Only the coded output is mapped.
typedef struct {
    VABufferID ids[8];
    int n;
} Params;
static int add(Encoder *v, Params *p, VABufferType type, void *data, unsigned len) {
    if (p->n >= (int)(sizeof p->ids / sizeof *p->ids))
        return problem("too many VA parameters");
    VA(vaCreateBuffer(v->display, v->context, type, len, 1, data, &p->ids[p->n]));
    p->n++;
    return 0;
}
#define ADD(type, data)                                                                                           \
    do {                                                                                                          \
        if (add(v, p, type, &(data), sizeof(data)) < 0)                                                           \
            return -1;                                                                                            \
    } while (0)
static int timing(Encoder *v, Params *p) {
    struct {
        VAEncMiscParameterType type;
        VAEncMiscParameterFrameRate fps;
    } rate = {.type = VAEncMiscParameterTypeFrameRate, .fps.framerate = (1u << 16) | v->fps};
    ADD(VAEncMiscParameterBufferType, rate);
    return 0;
}
static int headers(Encoder *v, Params *p, bool slice) {
    Sequence seq = {0};
    if (slice) {
        if (v->hevc)
            hevc_slice(&seq, v->sent % v->gop, v->qp);
        else
            avc_slice(&seq, v->sent % v->gop, v->qp);
    } else if (v->hevc)
        hevc_sequence(&seq, v->width, v->height, v->fps, v->level);
    else
        avc_sequence(&seq, v->width, v->height, v->fps, v->level);
    if (seq.overflow || seq.held)
        return problem("parameter set serialization");
    VAEncPackedHeaderParameterBuffer info = {.type = slice ? VAEncPackedHeaderSlice : VAEncPackedHeaderSequence,
                                             .bit_length = seq.size * 8,
                                             .has_emulation_bytes = 1};
    ADD(VAEncPackedHeaderParameterBufferType, info);
    return add(v, p, VAEncPackedHeaderDataBufferType, seq.bytes, seq.size);
}
static int avc_params(Encoder *v, Params *p, VABufferID coded) {
    unsigned n = v->sent % v->gop;
    unsigned mbw = (v->width + 15) / 16, mbh = (v->height + 15) / 16;
    if (!n) {
        VAEncSequenceParameterBufferH264 seq = {.level_idc = v->level,
                                                .intra_period = v->gop,
                                                .intra_idr_period = v->gop,
                                                .ip_period = 1,
                                                .max_num_ref_frames = 1,
                                                .picture_width_in_mbs = mbw,
                                                .picture_height_in_mbs = mbh,
                                                .seq_fields.bits = {.chroma_format_idc = 1,
                                                                    .frame_mbs_only_flag = 1,
                                                                    .direct_8x8_inference_flag = 1,
                                                                    .log2_max_frame_num_minus4 = 4,
                                                                    .pic_order_cnt_type = 2},
                                                .frame_cropping_flag = v->coded_width != v->width || v->coded_height != v->height,
                                                .frame_crop_right_offset = (v->coded_width - v->width) / 2,
                                                .frame_crop_bottom_offset = (mbh * 16 - v->height) / 2,
                                                .vui_parameters_present_flag = 1,
                                                .vui_fields.bits = {.timing_info_present_flag = 1,
                                                                    .fixed_frame_rate_flag = 1,
                                                                    .bitstream_restriction_flag = 1,
                                                                    .log2_max_mv_length_horizontal = 15,
                                                                    .log2_max_mv_length_vertical = 15,
                                                                    .motion_vectors_over_pic_boundaries_flag = 1},
                                                .num_units_in_tick = 1,
                                                .time_scale = 2 * v->fps};
        ADD(VAEncSequenceParameterBufferType, seq);
        if (timing(v, p) < 0)
            return -1;
    }
    VAEncPictureParameterBufferH264 pic = {.CurrPic = {.picture_id = v->recon[v->sent % REFS],
                                                       .frame_idx = n,
                                                       .TopFieldOrderCnt = 2 * n,
                                                       .BottomFieldOrderCnt = 2 * n},
                                           .coded_buf = coded,
                                           .frame_num = n,
                                           .pic_init_qp = v->qp,
                                           .pic_fields.bits = {.idr_pic_flag = !n,
                                                               .reference_pic_flag = 1,
                                                               .entropy_coding_mode_flag = 1,
                                                               .transform_8x8_mode_flag = 1}};
    VAEncSliceParameterBufferH264 slice = {.num_macroblocks = mbw * mbh,
                                           .macroblock_info = VA_INVALID_ID,
                                           .slice_type = n ? 0 : 2,
                                           .pic_order_cnt_lsb = 2 * n,
                                           .direct_spatial_mv_pred_flag = 1};
    VAPictureH264 invalid = {.picture_id = VA_INVALID_SURFACE, .flags = VA_PICTURE_H264_INVALID};
    for (int i = 0; i < 16; i++)
        pic.ReferenceFrames[i] = invalid;
    for (int i = 0; i < 32; i++)
        slice.RefPicList0[i] = slice.RefPicList1[i] = invalid;
    if (n) {
        pic.ReferenceFrames[0] = slice.RefPicList0[0] =
            (VAPictureH264){.picture_id = v->recon[(v->sent - 1) % REFS],
                            .frame_idx = n - 1,
                            .flags = VA_PICTURE_H264_SHORT_TERM_REFERENCE,
                            .TopFieldOrderCnt = 2 * (n - 1),
                            .BottomFieldOrderCnt = 2 * (n - 1)};
    }
    ADD(VAEncPictureParameterBufferType, pic);
    if (!n && headers(v, p, false) < 0)
        return -1;
    if (headers(v, p, true) < 0)
        return -1;
    ADD(VAEncSliceParameterBufferType, slice);
    return 0;
}

static int hevc_params(Encoder *v, Params *p, VABufferID coded) {
    unsigned n = v->sent % v->gop;
    if (!n) {
        VAEncSequenceParameterBufferHEVC seq = {.general_profile_idc = 1,
                                                .general_level_idc = v->level,
                                                .intra_period = v->gop,
                                                .intra_idr_period = v->gop,
                                                .ip_period = 1,
                                                .pic_width_in_luma_samples = v->coded_width,
                                                .pic_height_in_luma_samples = v->coded_height,
                                                .seq_fields.bits = {.chroma_format_idc = 1,
                                                                    .amp_enabled_flag = 1,
                                                                    .sample_adaptive_offset_enabled_flag = 1},
                                                .log2_diff_max_min_luma_coding_block_size = 3,
                                                .log2_diff_max_min_transform_block_size = 3,
                                                .vui_parameters_present_flag = 1,
                                                .vui_fields.bits.vui_timing_info_present_flag = 1,
                                                .vui_num_units_in_tick = 1,
                                                .vui_time_scale = v->fps};
        ADD(VAEncSequenceParameterBufferType, seq);
        if (timing(v, p) < 0)
            return -1;
    }
    VAEncPictureParameterBufferHEVC pic = {
        .decoded_curr_pic = {.picture_id = v->recon[v->sent % REFS], .pic_order_cnt = n},
        .coded_buf = coded,
        .collocated_ref_pic_index = 255,
        .pic_init_qp = v->qp,
        .nal_unit_type = n ? 1 : 19,
        .pic_fields.bits = {.idr_pic_flag = !n,
                            .coding_type = n ? 2 : 1,
                            .reference_pic_flag = 1,
                            .pps_loop_filter_across_slices_enabled_flag = 1}};
    VAEncSliceParameterBufferHEVC slice = {
        .num_ctu_in_slice = ((v->width + 63) / 64) * ((v->height + 63) / 64),
        .slice_type = n ? 1 : 2,
        .max_num_merge_cand = 5,
        .slice_fields.bits = {.last_slice_of_pic_flag = 1, .slice_sao_luma_flag = 1, .slice_sao_chroma_flag = 1}};
    VAPictureHEVC invalid = {.picture_id = VA_INVALID_SURFACE, .flags = VA_PICTURE_HEVC_INVALID};
    for (int i = 0; i < 15; i++)
        pic.reference_frames[i] = slice.ref_pic_list0[i] = slice.ref_pic_list1[i] = invalid;
    if (n) {
        pic.reference_frames[0] = slice.ref_pic_list0[0] =
            (VAPictureHEVC){.picture_id = v->recon[(v->sent - 1) % REFS],
                            .pic_order_cnt = n - 1,
                            .flags = VA_PICTURE_HEVC_RPS_ST_CURR_BEFORE};
    }
    ADD(VAEncPictureParameterBufferType, pic);
    if (!n && headers(v, p, false) < 0)
        return -1;
    if (headers(v, p, true) < 0)
        return -1;
    ADD(VAEncSliceParameterBufferType, slice);
    return 0;
}

static int save(Encoder *v, VACodedBufferSegment *parts) {
    unsigned length = 0;
    for (VACodedBufferSegment *s = parts; s; s = s->next) {
        if (!s->buf || s->bit_offset || s->size > v->capacity - length ||
            (s->status & (VA_CODED_BUF_STATUS_BAD_BITSTREAM | VA_CODED_BUF_STATUS_SLICE_OVERFLOW_MASK |
                          VA_CODED_BUF_STATUS_FRAME_SIZE_OVERFLOW)))
            return problem("invalid VA bitstream at frame %u, status %#x", v->received, s->status);
        length += s->size;
    }
    if (!length)
        return problem("empty VA bitstream");
    unsigned char header[] = {length >> 24, length >> 16, length >> 8, length, v->received % v->gop == 0};
    if (fwrite(header, 1, 5, v->file) != 5)
        return problem("VA packet header write");
    for (VACodedBufferSegment *s = parts; s; s = s->next)
        if (fwrite(s->buf, 1, s->size, v->file) != s->size)
            return problem("VA packet write");
    return 0;
}

static int receive_oldest(Encoder *v) {
    Slot *s = &v->slot[v->received % DEPTH];
    if (gpu_wait(v->device, s->input) < 0) return -1;
    void *data = NULL;
    VA(vaMapBuffer(v->display, s->coded, &data));
    int rc = save(v, data);
    VA(vaUnmapBuffer(v->display, s->coded));
    if (rc == 0) { v->received++; v->device->encoded++; }
    return rc;
}

// VA must not read the input until both GLES planes are complete.
static int submit(Encoder *v, GLsync ready) {
    timing_wait();
    GLenum status = glClientWaitSync(ready, 0, GL_TIMEOUT_IGNORED);
    glDeleteSync(ready);
    if (status != GL_ALREADY_SIGNALED && status != GL_CONDITION_SATISFIED) {
        glFinish();
        return problem("VA input fence failed: %#x", status);
    }
    timing_collect();
    timing_submit();
    Slot *s = &v->slot[v->sent % DEPTH];
    Params p = {0};
    int rc = v->hevc ? hevc_params(v, &p, s->coded) : avc_params(v, &p, s->coded);
    if (!rc) {
        VAStatus status = vaBeginPicture(v->display, v->context, s->input);
        if (status == VA_STATUS_SUCCESS) {
            status = vaRenderPicture(v->display, v->context, p.ids, p.n);
            VAStatus end = vaEndPicture(v->display, v->context);
            if (status == VA_STATUS_SUCCESS)
                status = end;
        }
        if (status == VA_STATUS_SUCCESS)
            v->sent++;
        else
            rc = problem("VA encode frame %u: %s", v->sent, vaErrorStr(status));
    }
    for (int i = 0; i < p.n; i++)
        if (vaDestroyBuffer(v->display, p.ids[i]) != VA_STATUS_SUCCESS && !rc)
            rc = problem("VA parameter cleanup failed");
    timing_submitted();
    return rc;
}

// Keep a single converted picture in flight. The next draw can run while
// the CPU submits the previous picture. Both use the existing three slots.
int encoder_write(Encoder *v, GLuint root) {
    unsigned next = v->sent + (v->pending != NULL);
    if (next - v->received == DEPTH) {
        timing_drain();
        if (receive_oldest(v) < 0) return -1;
        timing_drained();
    }
    Slot *s = &v->slot[next % DEPTH];
    if (queue_nv12(v->device, root, s->texture, v->coded_width, v->coded_height) < 0)
        return -1;
    GLsync ready = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
    glFlush();
    GLenum error = glGetError();
    if (!ready || error) {
        glFinish();
        if (ready) glDeleteSync(ready);
        return problem("VA input fence creation failed: %#x", error);
    }
    GLsync previous = v->pending;
    v->pending = ready;
    return previous ? submit(v, previous) : 0;
}

int encoder_finish(Encoder *v) {
    if (v->pending) {
        GLsync last = v->pending;
        v->pending = NULL;
        if (submit(v, last) < 0) return -1;
    }
    timing_drain();
    while (v->received < v->sent)
        if (receive_oldest(v) < 0)
            return -1;
    timing_drained();
    int rc = fclose(v->file);
    v->file = NULL;
    return rc ? problem("VA spool close failed") : 0;
}
