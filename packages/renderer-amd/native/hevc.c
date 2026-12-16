// HEVC Main input for the closed GOPs produced by the lab's hardware encoder.
// The allowed P pictures use the previous short-term reference only.
#include "vld.h"
#include <gst/codecparsers/gsth265parser.h>
#include <va/va_dec_hevc.h>

typedef struct {
    GstH265Parser *parser;
    unsigned length;
    int poc;
    Surface *prev;
} H265;
static void stop(Lane *l) {
    H265 *c = l->state;
    if (c->parser)
        gst_h265_parser_free(c->parser);
    free(c);
}
static int start(Lane *l, const InputDescription *d) {
    H265 *c = l->state = calloc(1, sizeof *c);
    CHECK(c, "HEVC state");
    c->parser = gst_h265_parser_new();
    CHECK(c->parser, "HEVC parser");
    const uint8_t *data = d->config;
    unsigned size = d->config_size;
    CHECK(size >= 23 && data[0] == 1, "invalid hvcC");
    c->length = (data[21] & 3) + 1;
    unsigned at = 23;
    for (unsigned j = 0; j < data[22]; j++) {
        CHECK(at + 3 <= size, "short hvcC");
        unsigned type = data[at] & 63, num = 256 * data[at + 1] + data[at + 2];
        at += 3;
        for (unsigned i = 0; i < num; i++) {
            GstH265NalUnit n = {0};
            CHECK(gst_h265_parser_identify_nalu_hevc(c->parser, data, at, size, 2, &n) == GST_H265_PARSER_OK &&
                      n.type == type && gst_h265_parser_parse_nal(c->parser, &n) == GST_H265_PARSER_OK,
                  "invalid HEVC configuration");
            at = n.offset + n.size;
        }
    }
    CHECK(at == size, "trailing HEVC configuration");
    return 0;
}
static int picture(Lane *l, Surface *dst, GstH265NalUnit *n, GstH265SliceHdr *h, bool key) {
    H265 *c = l->state;
    GstH265PPS *p = h->pps;
    GstH265SPS *s = p->sps;
    CHECK(s && !s->max_sub_layers_minus1 && s->chroma_format_idc == 1 && !s->bit_depth_luma_minus8 &&
              !s->bit_depth_chroma_minus8 && !s->scaling_list_enabled_flag && !s->pcm_enabled_flag &&
              !s->temporal_mvp_enabled_flag && !s->num_short_term_ref_pic_sets &&
              !s->long_term_ref_pics_present_flag && !p->tiles_enabled_flag &&
              !p->entropy_coding_sync_enabled_flag && !p->weighted_pred_flag &&
              !p->lists_modification_present_flag && !h->num_ref_idx_l0_active_minus1 &&
              h->first_slice_segment_in_pic_flag && h->type == (key ? 2 : 1),
          "expected progressive single-slice HEVC Main I/P");
    CHECK(!s->conf_win_top_offset && !s->conf_win_left_offset &&
              s->pic_width_in_luma_samples <= l->coded_width &&
              s->pic_width_in_luma_samples == l->width + 2 * s->conf_win_right_offset &&
              s->pic_height_in_luma_samples <= l->coded_height &&
              s->pic_height_in_luma_samples == l->height + 2 * s->conf_win_bottom_offset,
          "HEVC dimensions changed");
    GstH265VUIParams *v = &s->vui_params;
    if (s->vui_parameters_present_flag && v->video_signal_type_present_flag)
        CHECK(!v->video_full_range_flag &&
                  (!v->colour_description_present_flag ||
                   ((v->matrix_coefficients == 1 || v->matrix_coefficients == 2) &&
                    (v->transfer_characteristics == 1 || v->transfer_characteristics == 2))),
              "expected HEVC limited-range SDR BT.709");
    if (!key) {
        GstH265ShortTermRefPicSet *r = &h->short_term_ref_pic_sets;
        CHECK(c->prev && r->NumNegativePics == 1 && r->NumPositivePics == 0 && r->UsedByCurrPicS0[0] &&
                  r->DeltaPocS0[0] == -1 && s->log2_max_pic_order_cnt_lsb_minus4 <= 12 &&
                  h->pic_order_cnt_lsb == ((c->poc + 1) & ((1 << (4 + s->log2_max_pic_order_cnt_lsb_minus4)) - 1)),
              "unsupported HEVC reference structure");
    }
    int poc = key ? 0 : c->poc + 1;
    VAPictureParameterBufferHEVC pp = {0};
    pp.CurrPic = (VAPictureHEVC){.picture_id = dst->id, .pic_order_cnt = poc};
    for (int i = 0; i < 15; i++)
        pp.ReferenceFrames[i] =
            (VAPictureHEVC){.picture_id = VA_INVALID_SURFACE, .flags = VA_PICTURE_HEVC_INVALID};
    if (!key)
        pp.ReferenceFrames[0] = (VAPictureHEVC){
            .picture_id = c->prev->id, .pic_order_cnt = c->poc, .flags = VA_PICTURE_HEVC_RPS_ST_CURR_BEFORE};
#define SPS(x) pp.x = s->x
    SPS(pic_width_in_luma_samples);
    SPS(pic_height_in_luma_samples);
    SPS(log2_min_luma_coding_block_size_minus3);
    SPS(log2_diff_max_min_luma_coding_block_size);
    SPS(log2_min_transform_block_size_minus2);
    SPS(log2_diff_max_min_transform_block_size);
    SPS(max_transform_hierarchy_depth_intra);
    SPS(max_transform_hierarchy_depth_inter);
    SPS(log2_max_pic_order_cnt_lsb_minus4);
    pp.sps_max_dec_pic_buffering_minus1 = s->max_dec_pic_buffering_minus1[0];
    pp.pic_fields.bits.chroma_format_idc = 1;
    pp.pic_fields.bits.amp_enabled_flag = s->amp_enabled_flag;
    pp.pic_fields.bits.strong_intra_smoothing_enabled_flag = s->strong_intra_smoothing_enabled_flag;
    pp.pic_fields.bits.pps_loop_filter_across_slices_enabled_flag = p->loop_filter_across_slices_enabled_flag;
    pp.pic_fields.bits.NoPicReorderingFlag = 1;
    pp.pic_fields.bits.NoBiPredFlag = 1;
#define FIELD(x) pp.pic_fields.bits.x = p->x
    FIELD(transform_skip_enabled_flag);
    FIELD(sign_data_hiding_enabled_flag);
    FIELD(constrained_intra_pred_flag);
    FIELD(cu_qp_delta_enabled_flag);
    FIELD(transquant_bypass_enabled_flag);
    pp.init_qp_minus26 = p->init_qp_minus26;
    pp.diff_cu_qp_delta_depth = p->diff_cu_qp_delta_depth;
    pp.pps_cb_qp_offset = p->cb_qp_offset;
    pp.pps_cr_qp_offset = p->cr_qp_offset;
    pp.log2_parallel_merge_level_minus2 = p->log2_parallel_merge_level_minus2;
#define PARSE(x) pp.slice_parsing_fields.bits.x = p->x
    PARSE(cabac_init_present_flag);
    PARSE(output_flag_present_flag);
    PARSE(dependent_slice_segments_enabled_flag);
    PARSE(deblocking_filter_override_enabled_flag);
    PARSE(slice_segment_header_extension_present_flag);
    pp.slice_parsing_fields.bits.pps_slice_chroma_qp_offsets_present_flag =
        p->slice_chroma_qp_offsets_present_flag;
    pp.slice_parsing_fields.bits.sample_adaptive_offset_enabled_flag = s->sample_adaptive_offset_enabled_flag;
    pp.slice_parsing_fields.bits.pps_disable_deblocking_filter_flag = p->deblocking_filter_disabled_flag;
    pp.slice_parsing_fields.bits.RapPicFlag = pp.slice_parsing_fields.bits.IdrPicFlag =
        pp.slice_parsing_fields.bits.IntraPicFlag = key;
    pp.num_ref_idx_l0_default_active_minus1 = p->num_ref_idx_l0_default_active_minus1;
    pp.num_ref_idx_l1_default_active_minus1 = p->num_ref_idx_l1_default_active_minus1;
    pp.pps_beta_offset_div2 = p->beta_offset_div2;
    pp.pps_tc_offset_div2 = p->tc_offset_div2;
    pp.num_extra_slice_header_bits = p->num_extra_slice_header_bits;
    pp.st_rps_bits = h->short_term_ref_pic_set_size;
    VASliceParameterBufferHEVC sp = {.slice_data_size = n->size,
                                     .slice_data_flag = VA_SLICE_DATA_FLAG_ALL,
                                     .slice_data_byte_offset =
                                         2 + h->header_size / 8 - h->n_emulation_prevention_bytes,
                                     .slice_data_num_emu_prevn_bytes = h->n_emulation_prevention_bytes,
                                     .collocated_ref_idx = 0xff,
                                     .slice_qp_delta = h->qp_delta,
                                     .slice_cb_qp_offset = h->cb_qp_offset,
                                     .slice_cr_qp_offset = h->cr_qp_offset,
                                     .slice_beta_offset_div2 = h->beta_offset_div2,
                                     .slice_tc_offset_div2 = h->tc_offset_div2,
                                     .five_minus_max_num_merge_cand = h->five_minus_max_num_merge_cand};
    memset(sp.RefPicList, 0xff, sizeof sp.RefPicList);
    if (!key)
        sp.RefPicList[0][0] = 0;
    sp.LongSliceFlags.fields.LastSliceOfPic = 1;
    sp.LongSliceFlags.fields.slice_type = h->type;
    sp.LongSliceFlags.fields.slice_sao_luma_flag = h->sao_luma_flag;
    sp.LongSliceFlags.fields.slice_sao_chroma_flag = h->sao_chroma_flag;
    sp.LongSliceFlags.fields.cabac_init_flag = h->cabac_init_flag;
    sp.LongSliceFlags.fields.slice_deblocking_filter_disabled_flag = h->deblocking_filter_disabled_flag;
    sp.LongSliceFlags.fields.slice_loop_filter_across_slices_enabled_flag =
        h->loop_filter_across_slices_enabled_flag;
    if (submit(l, dst, &pp, sizeof pp, NULL, 0, &sp, sizeof sp, n->data + n->offset, n->size) < 0)
        return -1;
    if (c->prev)
        c->prev->reference = false;
    c->prev = dst;
    c->poc = poc;
    dst->reference = true;
    return 0;
}
static int decode(Lane *l, Surface *dst, const uint8_t *data, unsigned size, bool key) {
    H265 *c = l->state;
    bool got = false;
    for (unsigned at = 0; at < size;) {
        GstH265NalUnit n = {0};
        CHECK(gst_h265_parser_identify_nalu_hevc(c->parser, data, at, size, c->length, &n) == GST_H265_PARSER_OK &&
                  n.size,
              "bad HEVC NAL");
        at = n.offset + n.size;
        if (n.type >= 32 && n.type <= 34) {
            CHECK(gst_h265_parser_parse_nal(c->parser, &n) == GST_H265_PARSER_OK, "bad in-band HEVC headers");
        } else if (n.type < 32) {
            CHECK(!got && (key ? (n.type == 19 || n.type == 20) : n.type == 1), "HEVC needs a closed GOP");
            GstH265SliceHdr h = {0};
            int status = gst_h265_parser_parse_slice_hdr(c->parser, &n, &h) == GST_H265_PARSER_OK
                             ? picture(l, dst, &n, &h, key)
                             : problem("invalid HEVC slice header");
            gst_h265_slice_hdr_free(&h);
            if (status < 0)
                return -1;
            got = true;
        } else
            CHECK(n.type == 35 || n.type == 39 || n.type == 40, "unexpected HEVC NAL");
    }
    CHECK(got, "no HEVC picture");
    return 0;
}
const Codec hevc = {start, decode, stop};
