// One VP9 decoder per WebM payload, including a separate reference map
// and probability context for the matching BlockAdditional opacity stream.
#include "vld.h"
#include <gst/codecparsers/gstvp9parser.h>
#include <va/va_dec_vp9.h>
typedef struct {
    GstVp9Parser *parser;
    Surface *ref[8];
} VP;
static void stop(Lane *l) {
    VP *v = l->state;
    if (v->parser)
        gst_vp9_parser_free(v->parser);
    free(v);
}
static int start(Lane *l, const InputDescription *d) {
    CHECK(d->alpha, "missing VP9 alpha declaration");
    VP *v = l->state = calloc(1, sizeof *v);
    CHECK(v, "VP9 state");
    v->parser = gst_vp9_parser_new();
    CHECK(v->parser, "VP9 parser");
    return 0;
}
static int decode(Lane *l, Surface *dst, const uint8_t *data, unsigned size, bool key) {
    VP *v = l->state;
    GstVp9Parser *p = v->parser;
    GstVp9FrameHdr h = {0};
    GstVp9SuperframeInfo super = {0};
    CHECK(size && gst_vp9_parser_parse_superframe_info(p, &super, data, size) == GST_VP9_PARSER_OK &&
              super.frames_in_superframe == 1,
          "expected one VP9 frame per packet");
    CHECK(gst_vp9_parser_parse_frame_header(p, &h, data, size) == GST_VP9_PARSER_OK, "bad VP9 frame");
    CHECK(!h.profile && h.show_frame && !h.show_existing_frame && !h.intra_only && h.width == (unsigned)l->width &&
              h.height == (unsigned)l->height && (h.frame_type == GST_VP9_KEY_FRAME) == key && p->bit_depth == 8 &&
              p->subsampling_x && p->subsampling_y && !p->color_range,
          "expected matching visible VP9 Profile 0 pictures");
    CHECK(h.frame_header_length_in_bytes <= 255 && h.first_partition_size <= 65535 &&
              h.frame_header_length_in_bytes + h.first_partition_size <= size,
          "invalid VP9 partition");
    VADecPictureParameterBufferVP9 pp = {.frame_width = h.width,
                                         .frame_height = h.height,
                                         .filter_level = h.loopfilter.filter_level,
                                         .sharpness_level = h.loopfilter.sharpness_level,
                                         .log2_tile_rows = h.log2_tile_rows,
                                         .log2_tile_columns = h.log2_tile_columns,
                                         .frame_header_length_in_bytes = h.frame_header_length_in_bytes,
                                         .first_partition_size = h.first_partition_size,
                                         .bit_depth = p->bit_depth,
                                         .profile = h.profile};
    for (int i = 0; i < 8; i++)
        pp.reference_frames[i] = !key && v->ref[i] ? v->ref[i]->id : VA_INVALID_SURFACE;
#define SET(name, x) pp.pic_fields.bits.name = (x)
#define SAME(name) SET(name, h.name)
    SET(subsampling_x, p->subsampling_x);
    SET(subsampling_y, p->subsampling_y);
    SAME(frame_type);
    SAME(show_frame);
    SAME(error_resilient_mode);
    SAME(intra_only);
    SAME(allow_high_precision_mv);
    SAME(mcomp_filter_type);
    SAME(frame_parallel_decoding_mode);
    SAME(reset_frame_context);
    SAME(refresh_frame_context);
    SAME(frame_context_idx);
    SAME(lossless_flag);
    SET(segmentation_enabled, h.segmentation.enabled);
    SET(segmentation_temporal_update, h.segmentation.temporal_update);
    SET(segmentation_update_map, h.segmentation.update_map);
    SET(last_ref_frame, h.ref_frame_indices[0]);
    SET(last_ref_frame_sign_bias, h.ref_frame_sign_bias[0]);
    SET(golden_ref_frame, h.ref_frame_indices[1]);
    SET(golden_ref_frame_sign_bias, h.ref_frame_sign_bias[1]);
    SET(alt_ref_frame, h.ref_frame_indices[2]);
    SET(alt_ref_frame_sign_bias, h.ref_frame_sign_bias[2]);
    memcpy(pp.mb_segment_tree_probs, p->mb_segment_tree_probs, sizeof pp.mb_segment_tree_probs);
    memcpy(pp.segment_pred_probs, p->segment_pred_probs, sizeof pp.segment_pred_probs);
    VASliceParameterBufferVP9 sp = {.slice_data_size = size, .slice_data_flag = VA_SLICE_DATA_FLAG_ALL};
    for (int i = 0; i < 8; i++) {
        GstVp9Segmentation *s = &p->segmentation[i];
        VASegmentParameterVP9 *out = &sp.seg_param[i];
        out->segment_flags.fields.segment_reference_enabled = s->reference_frame_enabled;
        out->segment_flags.fields.segment_reference = s->reference_frame;
        out->segment_flags.fields.segment_reference_skipped = s->reference_skip;
        memcpy(out->filter_level, s->filter_level, sizeof out->filter_level);
        out->luma_ac_quant_scale = s->luma_ac_quant_scale;
        out->luma_dc_quant_scale = s->luma_dc_quant_scale;
        out->chroma_ac_quant_scale = s->chroma_ac_quant_scale;
        out->chroma_dc_quant_scale = s->chroma_dc_quant_scale;
    }
    if (submit(l, dst, &pp, sizeof pp, NULL, 0, &sp, sizeof sp, data, size) < 0)
        return -1;
    for (int i = 0; i < 8; i++) {
        if (v->ref[i])
            v->ref[i]->reference = false;
        if (key || (h.refresh_frame_flags & (1 << i)))
            v->ref[i] = dst;
    }
    for (int i = 0; i < 8; i++)
        if (v->ref[i])
            v->ref[i]->reference = true;
    return 0;
}
const Codec vp9 = {start, decode, stop};
