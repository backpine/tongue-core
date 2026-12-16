// Progressive H.264, one slice per access unit. GStreamer codecparsers reads
// syntax only. We own the picture order, reference lists, marking and VA calls.
#include "vld.h"
#include <gst/codecparsers/gsth264parser.h>

typedef struct {
    Surface *surface;
    VAPictureH264 pic;
} Ref;
typedef struct {
    GstH264NalParser *parser;
    unsigned length;
    int prev_lsb, prev_msb, prev_frame, offset, n;
    Ref refs[16];
} H264;
static void stop(Lane *l) {
    H264 *c = l->state;
    if (c->parser)
        gst_h264_nal_parser_free(c->parser);
    free(c);
}
static int start(Lane *l, const InputDescription *d) {
    H264 *c = l->state = calloc(1, sizeof *c);
    CHECK(c, "AVC state");
    c->parser = gst_h264_nal_parser_new();
    CHECK(c->parser, "AVC parser");
    const uint8_t *data = d->config;
    unsigned size = d->config_size;
    CHECK(size >= 7 && data[0] == 1, "invalid avcC");
    c->length = (data[4] & 3) + 1;
    unsigned at = 5;
    for (unsigned part = 0; part < 2; part++) {
        CHECK(at < size, "short avcC");
        unsigned count = data[at++] & (part ? 255 : 31);
        for (unsigned i = 0; i < count; i++) {
            GstH264NalUnit n = {0};
            CHECK(gst_h264_parser_identify_nalu_avc(c->parser, data, at, size, 2, &n) == GST_H264_PARSER_OK &&
                      n.type == 7 + part && gst_h264_parser_parse_nal(c->parser, &n) == GST_H264_PARSER_OK,
                  "invalid AVC parameter set");
            at = n.offset + n.size;
        }
    }
    return 0;
}
static VAPictureH264 invalid(void) {
    return (VAPictureH264){.picture_id = VA_INVALID_SURFACE, .flags = VA_PICTURE_H264_INVALID};
}
static void erase(H264 *c, int i) {
    c->refs[i].surface->reference = false;
    --c->n;
    memmove(c->refs + i, c->refs + i + 1, sizeof(Ref) * (c->n - i));
}
static int find(H264 *c, unsigned frame) {
    for (int i = 0; i < c->n; i++)
        if (c->refs[i].pic.frame_idx == frame)
            return i;
    return -1;
}
static int mark(H264 *c, Surface *s, VAPictureH264 pic, GstH264SliceHdr *h) {
    GstH264DecRefPicMarking *m = &h->dec_ref_pic_marking;
    GstH264SPS *seq = h->pps->sequence;
    CHECK(!m->long_term_reference_flag && seq->num_ref_frames, "long term or missing DPB");
    if (m->adaptive_ref_pic_marking_mode_flag) {
        for (int i = 0; i < m->n_ref_pic_marking; i++) {
            GstH264RefPicMarking r = m->ref_pic_marking[i];
            if (!r.memory_management_control_operation)
                break;
            CHECK(r.memory_management_control_operation == 1, "unsupported AVC reference operation");
            int k = find(c, (pic.frame_idx - r.difference_of_pic_nums_minus1 - 1) & (seq->max_frame_num - 1));
            CHECK(k >= 0, "missing AVC short-term reference");
            erase(c, k);
        }
    } else if ((unsigned)c->n == seq->num_ref_frames)
        erase(c, 0);
    CHECK((unsigned)c->n < seq->num_ref_frames && c->n < 16, "AVC reference capacity");
    c->refs[c->n++] = (Ref){s, pic};
    s->reference = true;
    return 0;
}
static int rank(VAPictureH264 p, int poc, int list) {
    int z = p.TopFieldOrderCnt;
    if (list == 0)
        return z < poc ? poc - z : INT_MAX / 2 + z - poc;
    return z > poc ? z - poc : INT_MAX / 2 + poc - z;
}
static int lists(H264 *c, GstH264SliceHdr *h, VASliceParameterBufferH264 *sp, int poc) {
    VAPictureH264 *lists[2] = {sp->RefPicList0, sp->RefPicList1};
    unsigned max = h->pps->sequence->max_frame_num;
    for (int list = 0; list < 2; list++) {
        VAPictureH264 *v = lists[list];
        for (int i = 0; i < 32; i++)
            v[i] = invalid();
        if (sp->slice_type == 2 || (list && !sp->slice_type))
            continue;
        int active = 1 + (list ? h->num_ref_idx_l1_active_minus1 : h->num_ref_idx_l0_active_minus1);
        CHECK(active <= 32, "bad AVC reference count");
        // P uses decreasing PicNum. B uses before/after POC partitions.
        for (int i = 0; i < c->n; i++) {
            VAPictureH264 pic = c->refs[c->n - i - 1].pic;
            int j = i;
            while (j > 0 && sp->slice_type == 1 && rank(pic, poc, list) < rank(v[j - 1], poc, list)) {
                v[j] = v[j - 1];
                j--;
            }
            v[j] = pic;
        }
        if (list && c->n > 1 && !memcmp(v, lists[0], c->n * sizeof *v)) {
            VAPictureH264 temp = v[0];
            v[0] = v[1];
            v[1] = temp;
        }
    }
    for (int list = 0; list < 2; list++) {
        if (sp->slice_type == 2 || (list && !sp->slice_type))
            continue;
        VAPictureH264 *v = lists[list];
        int active = 1 + (list ? h->num_ref_idx_l1_active_minus1 : h->num_ref_idx_l0_active_minus1);
        int mods = list ? h->n_ref_pic_list_modification_l1 : h->n_ref_pic_list_modification_l0;
        unsigned pred = h->frame_num;
        for (int i = 0; i < mods; i++) {
            CHECK(i < 32, "too many AVC list edits");
            GstH264RefPicListModification m =
                list ? h->ref_pic_list_modification_l1[i] : h->ref_pic_list_modification_l0[i];
            if (m.modification_of_pic_nums_idc == 3)
                break;
            CHECK(m.modification_of_pic_nums_idc <= 1 && i < active, "unsupported list modification");
            unsigned delta = m.value.abs_diff_pic_num_minus1 + 1;
            pred = (pred + (m.modification_of_pic_nums_idc ? delta : 0 - delta)) & (max - 1);
            int k = find(c, pred);
            CHECK(k >= 0, "unavailable AVC reference");
            VAPictureH264 temp = c->refs[k].pic;
            for (int j = i; j < active; j++) {
                VAPictureH264 old = v[j];
                v[j] = temp;
                if (old.picture_id == c->refs[k].pic.picture_id)
                    break;
                temp = old;
            }
        }
        for (int j = 0; j < active; j++)
            CHECK(v[j].picture_id != VA_INVALID_SURFACE, "incomplete reference list");
        for (int j = active; j < 32; j++)
            v[j] = invalid();
    }
    return 0;
}
static int picture(Lane *l, Surface *dst, GstH264NalUnit *n, GstH264SliceHdr *h) {
    H264 *c = l->state;
    GstH264PPS *p = h->pps;
    GstH264SPS *s = p->sequence;
    CHECK(s->frame_mbs_only_flag && !h->field_pic_flag && s->chroma_format_idc == 1 && !s->bit_depth_luma_minus8 &&
              !s->bit_depth_chroma_minus8 && !s->scaling_matrix_present_flag &&
              !p->pic_scaling_matrix_present_flag && !p->num_slice_groups_minus1 && h->first_mb_in_slice == 0 &&
              s->num_ref_frames <= 16 && s->max_frame_num &&
              (s->pic_order_cnt_type == 0 || s->pic_order_cnt_type == 2),
          "unsupported AVC picture profile");
    CHECK(!s->frame_crop_top_offset && !s->frame_crop_left_offset &&
              16 * (s->pic_width_in_mbs_minus1 + 1) == (unsigned)l->width + 2 * s->frame_crop_right_offset &&
              16 * (s->pic_height_in_map_units_minus1 + 1) ==
                  (unsigned)l->height + 2 * s->frame_crop_bottom_offset &&
              s->pic_width_in_mbs_minus1 + 1 == l->coded_width / 16 &&
              s->pic_height_in_map_units_minus1 + 1 == l->coded_height / 16,
          "AVC dimensions changed");
    GstH264VUIParams *v = &s->vui_parameters;
    if (s->vui_parameters_present_flag && v->video_signal_type_present_flag)
        CHECK(!v->video_full_range_flag &&
                  (!v->colour_description_present_flag ||
                   ((v->matrix_coefficients == 1 || v->matrix_coefficients == 2) &&
                    (v->transfer_characteristics == 1 || v->transfer_characteristics == 2))),
              "expected AVC limited-range SDR BT.709");
    if (n->idr_pic_flag) {
        while (c->n)
            erase(c, c->n - 1);
        c->prev_msb = c->prev_lsb = c->offset = c->prev_frame = 0;
    }
    int poc;
    if (!s->pic_order_cnt_type) {
        CHECK(s->log2_max_pic_order_cnt_lsb_minus4 <= 12, "AVC POC width");
        int max = 1 << (s->log2_max_pic_order_cnt_lsb_minus4 + 4), msb = c->prev_msb;
        int diff = (int)h->pic_order_cnt_lsb - c->prev_lsb;
        if (diff <= -max / 2)
            msb += max;
        else if (diff > max / 2)
            msb -= max;
        CHECK(msb >= -100000000 && msb <= 100000000, "AVC POC overflow");
        poc = msb + h->pic_order_cnt_lsb;
        if (n->ref_idc) {
            c->prev_lsb = h->pic_order_cnt_lsb;
            c->prev_msb = msb;
        }
    } else {
        if (c->prev_frame > h->frame_num)
            c->offset += s->max_frame_num;
        CHECK(c->offset < 100000000, "AVC frame number overflow");
        c->prev_frame = h->frame_num;
        poc = 2 * (c->offset + h->frame_num) - !n->ref_idc;
    }
    CHECK(!h->delta_pic_order_cnt_bottom, "field order not supported");
    VAPictureParameterBufferH264 pp = {0};
    pp.CurrPic = (VAPictureH264){.picture_id = dst->id,
                                 .frame_idx = h->frame_num,
                                 .flags = n->ref_idc ? VA_PICTURE_H264_SHORT_TERM_REFERENCE : 0,
                                 .TopFieldOrderCnt = poc,
                                 .BottomFieldOrderCnt = poc};
    for (int i = 0; i < 16; i++)
        pp.ReferenceFrames[i] = i < c->n ? c->refs[c->n - i - 1].pic : invalid();
    pp.picture_width_in_mbs_minus1 = s->pic_width_in_mbs_minus1;
    pp.picture_height_in_mbs_minus1 = s->pic_height_in_map_units_minus1;
    pp.num_ref_frames = s->num_ref_frames;
#define SEQ(x) pp.seq_fields.bits.x = s->x
    SEQ(chroma_format_idc);
    SEQ(frame_mbs_only_flag);
    SEQ(direct_8x8_inference_flag);
    SEQ(log2_max_frame_num_minus4);
    SEQ(pic_order_cnt_type);
    SEQ(log2_max_pic_order_cnt_lsb_minus4);
    SEQ(gaps_in_frame_num_value_allowed_flag);
    pp.seq_fields.bits.MinLumaBiPredSize8x8 = s->level_idc >= 31;
#define PIC(x) pp.pic_fields.bits.x = p->x
    PIC(entropy_coding_mode_flag);
    PIC(weighted_pred_flag);
    PIC(weighted_bipred_idc);
    PIC(transform_8x8_mode_flag);
    PIC(constrained_intra_pred_flag);
    PIC(pic_order_present_flag);
    PIC(deblocking_filter_control_present_flag);
    PIC(redundant_pic_cnt_present_flag);
    pp.pic_fields.bits.reference_pic_flag = !!n->ref_idc;
    pp.pic_init_qp_minus26 = p->pic_init_qp_minus26;
    pp.pic_init_qs_minus26 = p->pic_init_qs_minus26;
    pp.chroma_qp_index_offset = p->chroma_qp_index_offset;
    pp.second_chroma_qp_index_offset = p->second_chroma_qp_index_offset;
    pp.frame_num = h->frame_num;
    VAIQMatrixBufferH264 iq = {0};
    memset(iq.ScalingList4x4, 16, sizeof iq.ScalingList4x4);
    memset(iq.ScalingList8x8, 16, sizeof iq.ScalingList8x8);
    VASliceParameterBufferH264 sp = {.slice_data_size = n->size,
                                     .slice_data_flag = VA_SLICE_DATA_FLAG_ALL,
                                     .slice_data_bit_offset =
                                         8 + h->header_size - 8 * h->n_emulation_prevention_bytes,
                                     .slice_type = h->type % 5,
                                     .direct_spatial_mv_pred_flag = h->direct_spatial_mv_pred_flag,
                                     .num_ref_idx_l0_active_minus1 = h->num_ref_idx_l0_active_minus1,
                                     .num_ref_idx_l1_active_minus1 = h->num_ref_idx_l1_active_minus1,
                                     .cabac_init_idc = h->cabac_init_idc,
                                     .slice_qp_delta = h->slice_qp_delta,
                                     .disable_deblocking_filter_idc = h->disable_deblocking_filter_idc,
                                     .slice_alpha_c0_offset_div2 = h->slice_alpha_c0_offset_div2,
                                     .slice_beta_offset_div2 = h->slice_beta_offset_div2};
    CHECK(sp.slice_type <= 2, "unsupported slice");
    if (lists(c, h, &sp, poc) < 0)
        return -1;
    if ((sp.slice_type == 0 && p->weighted_pred_flag) || (sp.slice_type == 1 && p->weighted_bipred_idc == 1)) {
        GstH264PredWeightTable *t = &h->pred_weight_table;
        sp.luma_log2_weight_denom = t->luma_log2_weight_denom;
        sp.chroma_log2_weight_denom = t->chroma_log2_weight_denom;
        sp.luma_weight_l0_flag = sp.chroma_weight_l0_flag = 1;
        sp.luma_weight_l1_flag = sp.chroma_weight_l1_flag = sp.slice_type == 1;
        for (int j = 0; j < 32; j++) {
#define COPY(x) sp.x[j] = t->x[j]
            COPY(luma_weight_l0);
            COPY(luma_offset_l0);
            COPY(luma_weight_l1);
            COPY(luma_offset_l1);
            for (int k = 0; k < 2; k++) {
#define PAIR(x) sp.x[j][k] = t->x[j][k]
                PAIR(chroma_weight_l0);
                PAIR(chroma_offset_l0);
                PAIR(chroma_weight_l1);
                PAIR(chroma_offset_l1);
            }
        }
    }
    if (submit(l, dst, &pp, sizeof pp, &iq, sizeof iq, &sp, sizeof sp, n->data + n->offset, n->size) < 0)
        return -1;
    return n->ref_idc ? mark(c, dst, pp.CurrPic, h) : 0;
}
static int decode(Lane *l, Surface *dst, const uint8_t *data, unsigned size, bool key) {
    H264 *c = l->state;
    bool got = false;
    for (unsigned at = 0; at < size;) {
        GstH264NalUnit n = {0};
        CHECK(gst_h264_parser_identify_nalu_avc(c->parser, data, at, size, c->length, &n) == GST_H264_PARSER_OK &&
                  n.size,
              "bad AVC NAL");
        at = n.offset + n.size;
        if (n.type == 7 || n.type == 8) {
            CHECK(gst_h264_parser_parse_nal(c->parser, &n) == GST_H264_PARSER_OK, "invalid in-band AVC headers");
        } else if (n.type == 1 || n.type == 5) {
            GstH264SliceHdr h = {0};
            CHECK(!got && !!n.idr_pic_flag == key &&
                      gst_h264_parser_parse_slice_hdr(c->parser, &n, &h, TRUE, TRUE) == GST_H264_PARSER_OK,
                  "expected one valid slice and closed AVC GOP");
            if (picture(l, dst, &n, &h) < 0)
                return -1;
            got = true;
        } else
            CHECK(n.type == 6 || n.type == 9 || n.type == 12, "unexpected AVC NAL type %u", n.type);
    }
    CHECK(got, "no AVC picture");
    return 0;
}
const Codec avc = {start, decode, stop};
