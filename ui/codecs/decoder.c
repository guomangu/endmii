// One isolated WebAssembly instance per track. FFmpeg LGPL-2.1-or-later.
#include <libavcodec/avcodec.h>
#include <libavutil/log.h>
#include <libswscale/swscale.h>
#include <libswresample/swresample.h>
#include <math.h>

static AVCodecContext *ctx;
static AVFrame *frame;
static struct SwsContext *scale;
static uint8_t *out;
static unsigned capacity;
static int channels;

int setup(int index, uint8_t *extra, int length, int w, int h) {
    static const enum AVCodecID ids[] = { AV_CODEC_ID_MPEG4, AV_CODEC_ID_MSMPEG4V3,
        AV_CODEC_ID_DTS, AV_CODEC_ID_AC3, AV_CODEC_ID_EAC3, AV_CODEC_ID_MP3 };
    av_log_set_level(AV_LOG_QUIET);
    if ((unsigned)index >= sizeof(ids)/sizeof(*ids)) return -1;
    const AVCodec *codec=avcodec_find_decoder(ids[index]);
    if (!codec || !(ctx=avcodec_alloc_context3(codec)) || !(frame=av_frame_alloc())) return -1;
    ctx->max_pixels=4096*2304;
    if (w>0 && h>0 && (int64_t)w*h<=ctx->max_pixels) {ctx->width=w;ctx->height=h;}
    ctx->max_samples=1048576;
    if (length) {
        ctx->extradata=av_mallocz(length+AV_INPUT_BUFFER_PADDING_SIZE);
        if (!ctx->extradata) return -1;
        memcpy(ctx->extradata,extra,length);
        ctx->extradata_size=length;
    }
    return avcodec_open2(ctx,codec,NULL);
}

int submit(uint8_t *bytes,int n,double time){
    if (!n) return avcodec_send_packet(ctx,NULL);
    AVPacket *pkt=av_packet_alloc();
    if (!pkt || av_new_packet(pkt,n)<0) { av_packet_free(&pkt); return -1; }
    memcpy(pkt->data,bytes,n);
    pkt->pts=llround(time*1000000);
    int status=avcodec_send_packet(ctx,pkt);
    av_packet_free(&pkt);
    return status;
}

int receive(void){
    int r=avcodec_receive_frame(ctx,frame);
    if (r==AVERROR(EAGAIN) || r==AVERROR_EOF) return 0;
    if (r<0) return r;
    if (ctx->codec_type==AVMEDIA_TYPE_VIDEO) {
        int w=frame->width,h=frame->height;
        if(w<=0 || h<=0 || (int64_t)w*h>4096*2304) return -1;
        av_fast_malloc(&out,&capacity,4*w*h);
        scale=sws_getCachedContext(scale,w,h,frame->format,w,h,AV_PIX_FMT_RGBA,
            SWS_BILINEAR,NULL,NULL,NULL);
        int strides[4]={4*w};
        uint8_t *planes[4]={out};
        if (!scale || !out || sws_scale(scale,(const uint8_t *const *)frame->data,
            frame->linesize,0,h,planes,strides)!=h) return -1;
        return 4*w*h;
    }
    channels=frame->ch_layout.nb_channels==1?1:2;
    AVChannelLayout layout;
    av_channel_layout_default(&layout,channels);
    SwrContext *mix=NULL;
    int rate=frame->sample_rate,n=frame->nb_samples;
    if (n<1 || n>1048576 || rate<8000 || rate>192000) return -1;
    av_fast_malloc(&out,&capacity,n*channels*sizeof(float));
    int ok=out && swr_alloc_set_opts2(&mix,&layout,AV_SAMPLE_FMT_FLT,rate,
        &frame->ch_layout,frame->format,rate,0,NULL)>=0 && swr_init(mix)>=0 &&
        swr_convert(mix,&out,n,(const uint8_t **)frame->extended_data,n)==n;
    swr_free(&mix);
    return ok ? n*channels*sizeof(float) : -1;
}
uint8_t *result(void){return out;}
int width(void){return frame->width;}
int height(void){return frame->height;}
int rate(void){return frame->sample_rate;}
int count_channels(void){return channels;}
double timestamp(void){return frame->pts/1000000.;}
