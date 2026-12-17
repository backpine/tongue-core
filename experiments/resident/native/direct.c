// Phase 3. Direct DRM/VA encoding for the lab's 1080p30 SDR movies.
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

enum { DEPTH = 3, REFS = DEPTH + 1, CAPACITY = 8 * 1024 * 1024 };
typedef struct {
    VASurfaceID input;
    GLuint texture[2];
    VABufferID coded;
} Slot;
struct DirectVA {
    Device *device;
    int fd;
    VADisplay display;
    bool initialized;
    VAConfigID config;
    VAContextID context;
    int width, height, qp, gop;
    bool hevc;
    Slot slot[DEPTH];
    VASurfaceID recon[REFS];
    unsigned sent, received;
    FILE *file;
};

#define VA(call)                                                                                                  \
    do {                                                                                                          \
        VAStatus status_ = (call);                                                                                \
        if (status_ != VA_STATUS_SUCCESS)                                                                         \
            return problem("%s: %s", #call, vaErrorStr(status_));                                                 \
    } while (0)

static int make_surface(DirectVA *v, int w, int h, VASurfaceID *id) {
    VASurfaceAttrib fmt = {.type = VASurfaceAttribPixelFormat,
                           .flags = VA_SURFACE_ATTRIB_SETTABLE,
                           .value = {.type = VAGenericValueTypeInteger, .value.i = VA_FOURCC_NV12}};
    VA(vaCreateSurfaces(v->display, VA_RT_FORMAT_YUV420, w, h, id, 1, &fmt, 1));
    return 0;
}

// Export each input surface once. EGL holds the imported storage after the
// export fds are closed. VA completion gates reuse of the same textures.
static int make_slot(DirectVA *v, Slot *s) {
    if (make_surface(v, v->width, v->height, &s->input) < 0)
        return -1;
    VA(vaCreateBuffer(v->display, v->context, VAEncCodedBufferType, CAPACITY, 1, NULL, &s->coded));
    VADRMPRIMESurfaceDescriptor desc = {0};
    VA(vaExportSurfaceHandle(v->display, s->input, VA_SURFACE_ATTRIB_MEM_TYPE_DRM_PRIME_2,
                             VA_EXPORT_SURFACE_WRITE_ONLY | VA_EXPORT_SURFACE_SEPARATE_LAYERS, &desc));
    int rc = 0;
    if (desc.fourcc != VA_FOURCC_NV12 || desc.num_layers != 2 || desc.width < (unsigned)v->width ||
        desc.height < (unsigned)v->height) {
        rc = problem("invalid NV12 export");
        goto release;
    }
    glActiveTexture(GL_TEXTURE0);
    glGenTextures(2, s->texture);
    for (int i = 0; i < 2; ++i) {
        unsigned j = desc.layers[i].object_index[0];
        if (desc.layers[i].num_planes != 1 || j >= desc.num_objects || desc.layers[i].pitch[0] > INT_MAX ||
            desc.layers[i].offset[0] > INT_MAX) {
            rc = problem("invalid VA plane layout");
            break;
        }
        rc = import_dma_plane(v->device, i, v->width >> i, v->height >> i, s->texture[i],
                              desc.layers[i].drm_format, desc.objects[j].fd, desc.layers[i].pitch[0],
                              desc.layers[i].offset[0], desc.objects[j].drm_format_modifier);
        if (rc < 0)
            break;
    }
release:
    for (unsigned i = 0; i < desc.num_objects; i++)
        close(desc.objects[i].fd);
    return rc;
}

static int setup(DirectVA *v, const char *path) {
    v->fd = open(v->device->node, O_RDWR | O_CLOEXEC);
    if (v->fd < 0 || !(v->display = vaGetDisplayDRM(v->fd)))
        return problem("direct VA display unavailable");
    int major, minor;
    VA(vaInitialize(v->display, &major, &minor));
    v->initialized = true;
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
    int ch = v->hevc ? v->height : (v->height + 15) & ~15;
    VA(vaCreateContext(v->display, v->config, v->width, ch, VA_PROGRESSIVE, NULL, 0, &v->context));
    for (int i = 0; i < REFS; ++i)
        if (make_surface(v, v->width, ch, &v->recon[i]) < 0)
            return -1;
    for (int i = 0; i < DEPTH; ++i)
        if (make_slot(v, &v->slot[i]) < 0)
            return -1;
    v->file = fopen(path, "wb");
    return v->file ? 0 : problem("open VA output spool");
}

static DirectVA *open_va(Device *device, const char *path, int width, int height, double fps, int qp, int hevc,int gop);
DirectVA *direct_open(Device *device, const char *path, int width, int height, double fps, int qp, int hevc) {
    return open_va(device,path,width,height,fps,qp,hevc,60);
}
DirectVA *transcode_open(Device *device,const char *path,int w,int h,int qp,int gop) {
    if(w<128 || w>1280 || w%16 || h<128 || h>2160 || h%2 || (gop!=15 && gop!=60)) {
        problem("invalid AVC preview geometry or GOP");
        return NULL;
    }
    return open_va(device,path,w,h,30,qp,0,gop);
}
static DirectVA *open_va(Device *device,const char *path,int width,int height,double fps,int qp,int hevc,int gop) {
    if (((width != 1920 || height != 1080) && (hevc || width > 1280)) || fps != 30 || qp < 1 || qp > 51) {
        problem("direct VA lab requires 1920x1080 at 30 fps and QP 1..51");
        return NULL;
    }
    DirectVA *v = calloc(1, sizeof *v);
    if (!v) {
        problem("VA encoder allocation");
        return NULL;
    }
    v->device = device;
    v->fd = -1;
    v->width = width;
    v->height = height;
    v->hevc = hevc;
    v->qp = qp;
    v->gop=gop;
    v->config = VA_INVALID_ID;
    v->context = VA_INVALID_ID;
    for (int i = 0; i < REFS; i++)
        v->recon[i] = VA_INVALID_SURFACE;
    for (int i = 0; i < DEPTH; i++) {
        v->slot[i].input = VA_INVALID_SURFACE;
        v->slot[i].coded = VA_INVALID_ID;
    }
    if (setup(v, path) < 0) {
        direct_close(v);
        return NULL;
    }
    return v;
}

void direct_close(DirectVA *v) {
    if (!v)
        return;
    if (v->file)
        fclose(v->file);
    if (v->initialized) {
        for (unsigned i = v->received; i < v->sent; ++i)
            vaSyncSurface(v->display, v->slot[i % DEPTH].input);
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
                vaDestroySurfaces(v->display, &v->slot[i].input, 1);
        for (int i = 0; i < REFS; ++i)
            if (v->recon[i] != VA_INVALID_SURFACE)
                vaDestroySurfaces(v->display, &v->recon[i], 1);
        if (v->config != VA_INVALID_ID)
            vaDestroyConfig(v->display, v->config);
        vaTerminate(v->display);
    }
    if (v->fd >= 0)
        close(v->fd);
    free(v);
}

// VA buffers live through vaEndPicture. Only the coded output is mapped.
typedef struct {
    VABufferID ids[8];
    int n;
} Params;
static int add(DirectVA *v, Params *p, VABufferType type, void *data, unsigned len) {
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
static int timing(DirectVA *v, Params *p) {
    struct {
        VAEncMiscParameterType type;
        VAEncMiscParameterFrameRate fps;
    } rate = {.type = VAEncMiscParameterTypeFrameRate, .fps.framerate = (1u << 16) | 30u};
    ADD(VAEncMiscParameterBufferType, rate);
    return 0;
}
static int headers(DirectVA *v, Params *p, bool slice) {
    Sequence seq = {0};
    if (slice) {
        if (v->hevc)
            hevc_slice(&seq, v->sent % v->gop, v->qp);
        else
            avc_slice(&seq, v->sent % v->gop, v->qp);
    } else if (v->hevc)
        hevc_sequence(&seq, v->width, v->height);
    else
        avc_sequence(&seq, v->width, v->height);
    if (seq.overflow || seq.held)
        return problem("parameter set serialization");
    VAEncPackedHeaderParameterBuffer info = {.type = slice ? VAEncPackedHeaderSlice : VAEncPackedHeaderSequence,
                                             .bit_length = seq.size * 8,
                                             .has_emulation_bytes = 1};
    ADD(VAEncPackedHeaderParameterBufferType, info);
    return add(v, p, VAEncPackedHeaderDataBufferType, seq.bytes, seq.size);
}
static int avc_params(DirectVA *v, Params *p, VABufferID coded) {
    unsigned n = v->sent % v->gop;
    unsigned mbw = (v->width + 15) / 16, mbh = (v->height + 15) / 16;
    if (!n) {
        VAEncSequenceParameterBufferH264 seq = {.level_idc = 40,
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
                                                .frame_cropping_flag = 1,
                                                .frame_crop_bottom_offset = (mbh * 16 - v->height) / 2,
                                                .vui_parameters_present_flag = 1,
                                                .vui_fields.bits = {.timing_info_present_flag = 1,
                                                                    .fixed_frame_rate_flag = 1,
                                                                    .bitstream_restriction_flag = 1,
                                                                    .log2_max_mv_length_horizontal = 15,
                                                                    .log2_max_mv_length_vertical = 15,
                                                                    .motion_vectors_over_pic_boundaries_flag = 1},
                                                .num_units_in_tick = 1,
                                                .time_scale = 60};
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

static int hevc_params(DirectVA *v, Params *p, VABufferID coded) {
    unsigned n = v->sent % v->gop;
    if (!n) {
        VAEncSequenceParameterBufferHEVC seq = {.general_profile_idc = 1,
                                                .general_level_idc = 120,
                                                .intra_period = v->gop,
                                                .intra_idr_period = v->gop,
                                                .ip_period = 1,
                                                .pic_width_in_luma_samples = v->width,
                                                .pic_height_in_luma_samples = v->height,
                                                .seq_fields.bits = {.chroma_format_idc = 1,
                                                                    .amp_enabled_flag = 1,
                                                                    .sample_adaptive_offset_enabled_flag = 1},
                                                .log2_diff_max_min_luma_coding_block_size = 3,
                                                .log2_diff_max_min_transform_block_size = 3,
                                                .vui_parameters_present_flag = 1,
                                                .vui_fields.bits.vui_timing_info_present_flag = 1,
                                                .vui_num_units_in_tick = 1,
                                                .vui_time_scale = 30};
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

static int save(DirectVA *v, VACodedBufferSegment *parts) {
    unsigned length = 0;
    for (VACodedBufferSegment *s = parts; s; s = s->next) {
        if (!s->buf || s->bit_offset || s->size > CAPACITY - length ||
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

static int receive_oldest(DirectVA *v) {
    Slot *s = &v->slot[v->received % DEPTH];
    VA(vaSyncSurface(v->display, s->input));
    void *data = NULL;
    VA(vaMapBuffer(v->display, s->coded, &data));
    int rc = save(v, data);
    VA(vaUnmapBuffer(v->display, s->coded));
    if (rc == 0)
        v->received++;
    return rc;
}

int direct_write(DirectVA *v, GLuint root) {
    if (v->sent - v->received == DEPTH && receive_oldest(v) < 0)
        return -1;
    Slot *s = &v->slot[v->sent % DEPTH];
    if (draw_nv12(v->device, root, s->texture, v->width, v->height) < 0)
        return -1;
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
    return rc;
}

int direct_finish(DirectVA *v) {
    while (v->received < v->sent)
        if (receive_oldest(v) < 0)
            return -1;
    int rc = fclose(v->file);
    v->file = NULL;
    return rc ? problem("VA spool close failed") : 0;
}
