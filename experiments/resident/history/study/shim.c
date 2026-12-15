#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/opt.h>
#include <libavutil/imgutils.h>
typedef struct { AVFormatContext *fmt; AVStream *vs; AVCodecContext *ctx; AVPacket *pkt; AVFrame *frame; int next; } Run;
#define CHECK(x) do { int err = (x); if(err<0){fprintf(stderr,"line %d failed %s\n",__LINE__,av_err2str(err)); abort();} } while(0)
Run *start_video(const char *path,int w,int h,int fps){
  av_log_set_level(AV_LOG_ERROR);
  Run *r=calloc(1,sizeof(Run));
  CHECK(avformat_alloc_output_context2(&r->fmt,NULL,"mp4",path));
  const AVCodec *x=avcodec_find_encoder_by_name("libx264");
  r->vs=avformat_new_stream(r->fmt,NULL);
  AVCodecContext *c=r->ctx=avcodec_alloc_context3(x);
  c->width=w; c->height=h; c->pix_fmt=AV_PIX_FMT_YUV420P;
  c->time_base=(AVRational){1,fps}; c->framerate=(AVRational){fps,1};
  c->color_range=AVCOL_RANGE_MPEG; c->colorspace=AVCOL_SPC_BT709;
  c->color_trc=AVCOL_TRC_BT709; c->color_primaries=AVCOL_PRI_BT709;
  c->thread_count=2; c->gop_size=2*fps;
  c->flags|=AV_CODEC_FLAG_GLOBAL_HEADER;
  CHECK(av_opt_set(c->priv_data,"preset","veryfast",0));
  CHECK(av_opt_set(c->priv_data,"crf","14",0));
  CHECK(avcodec_open2(c,x,NULL));
  r->vs->time_base=c->time_base; r->vs->avg_frame_rate=c->framerate;
  CHECK(avcodec_parameters_from_context(r->vs->codecpar,c));
  CHECK(avio_open(&r->fmt->pb,path,AVIO_FLAG_WRITE));
  CHECK(avformat_write_header(r->fmt,NULL));
  r->pkt=av_packet_alloc(); r->frame=av_frame_alloc();
  return r;
}
static void release_mem(void *opaque,uint8_t *data){*(int*)opaque=1;}
void raw_frame(Run *r,unsigned char *data) {
  AVFrame *f=r->frame;
  int released=0;
  if(data){
    f->width=r->ctx->width; f->height=r->ctx->height; f->format=r->ctx->pix_fmt;
    f->pts=r->next++;
    int n=av_image_fill_arrays(f->data,f->linesize,data,f->format,f->width,f->height,1);
    CHECK(n);
    f->buf[0]=av_buffer_create(data,n,release_mem,&released,AV_BUFFER_FLAG_READONLY);
    if(!f->buf[0]) abort();
  }
  CHECK(avcodec_send_frame(r->ctx,data ? f : NULL));
  av_frame_unref(f);
  for (;;) {
    AVPacket *pkt=r->pkt;
    int rc=avcodec_receive_packet(r->ctx,pkt);
    if(rc==AVERROR(EAGAIN)||rc==AVERROR_EOF) break;
    CHECK(rc);
    pkt->stream_index=r->vs->index;
    pkt->duration=1;
    av_packet_rescale_ts(pkt,r->ctx->time_base,r->vs->time_base);
    CHECK(av_interleaved_write_frame(r->fmt,pkt));
  }
  if(data && !released){fprintf(stderr,"codec retained buffer\n"); abort();}
  if(!data){
    CHECK(av_write_trailer(r->fmt));
    CHECK(avio_closep(&r->fmt->pb));
    avcodec_free_context(&r->ctx);
    av_packet_free(&r->pkt); av_frame_free(&r->frame);
    avformat_free_context(r->fmt); free(r);
  }
}
