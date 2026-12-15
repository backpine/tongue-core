// Cold preparation and gallery export. Only requested still images are copied
// to CPU memory. Video stays on the VA/EGL render node from decode to encode.
#define _GNU_SOURCE
#include "device.h"
#include <fcntl.h>
#include <gbm.h>
#include <dlfcn.h>
#include <unistd.h>
#include <stdlib.h>
#include <webp/encode.h>
#include "shaders.h"

Device *resident_open(const char *);
void resident_close(Device *);
typedef struct Decoder Decoder;
Decoder *decoder_open(Device *,const char *,int,int,double,int);
int decoder_draw(Decoder *,int,GLuint,uint32_t *,unsigned);
int decoder_ticks(const char *,double);
void decoder_close(Decoder *);

#define OK(expr) do{if(!(expr)){fprintf(stderr,"prepare:%d %s: %s\n",__LINE__,#expr,resident_error());exit(1);}}while(0)

static GLuint compose(void) {
 const char *src[] = {full_vert,
 "#version 320 es\n"
 "precision highp float;precision highp int;layout(binding=0)uniform highp usampler2D rgb;"
 "out vec4 outPixel;void main(){ivec2 p=ivec2(gl_FragCoord.xy);int h=textureSize(rgb,0).y;"
 "bool matte=p.y>=h;if(matte)p.y-=h;vec4 c=vec4(texelFetch(rgb,p,0))/255.;"
 "outPixel=matte?vec4(vec3(c.a),1.):vec4(c.a>0.?c.rgb/c.a:vec3(0.),1.);}"};
 GLuint prog=glCreateProgram();
 for(int i=0;i<2;i++){
  GLuint s=glCreateShader(i?GL_FRAGMENT_SHADER:GL_VERTEX_SHADER);glShaderSource(s,1,src+i,NULL);glCompileShader(s);
  GLint ok;glGetShaderiv(s,GL_COMPILE_STATUS,&ok);OK(ok);
  glAttachShader(prog,s);glDeleteShader(s);
 }
 glLinkProgram(prog);GLint ok;glGetProgramiv(prog,GL_LINK_STATUS,&ok);OK(ok);return prog;
}
static void attach(GLuint fb,GLuint tex){
 glBindFramebuffer(GL_FRAMEBUFFER,fb);
 glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex,0);
 OK(glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE);
}
static void still(GLuint fb,GLuint tex,int w,int h,const char *path){
 attach(fb,tex);
 size_t n=(size_t)w*h*4;unsigned char *buf=malloc(n);OK(buf);
 glReadPixels(0,0,w,h,GL_RGBA_INTEGER,GL_UNSIGNED_BYTE,buf);OK(!glGetError());
 glBindFramebuffer(GL_FRAMEBUFFER,0);
 // The GPU raster stores premultiplied pixels. The QOI encoder expects straight RGBA.
 for(size_t i=0;i<n;i+=4)if(buf[i+3] && buf[i+3]!=255)for(int c=0;c<3;c++){
  unsigned a=buf[i+3],v=(255*buf[i+c]+a/2)/a;
  buf[i+c]=v>255?255:v;
 }
 if(path) {
  uint8_t *out=NULL;size_t bytes=WebPEncodeRGBA(buf,w,h,w*4,86,&out);OK(bytes>0);
  FILE *f=fopen(path,"wb");OK(f&&fwrite(out,1,bytes,f)==bytes&&!fclose(f));WebPFree(out);
 }else OK(fwrite(buf,1,n,stdout)==n);
 free(buf);
}
int main(int argc,char **argv){
 // poster PATH W H ALPHA TICK | proxy PATH W H ALPHA SPOOL | review PATH W H 0 SPOOL COVER TICK QP
 OK(argc==7||argc==10);
 int poster=!strcmp(argv[1],"poster"),review=!strcmp(argv[1],"review");
 OK((poster||review||!strcmp(argv[1],"proxy"))&&argc==(review?10:7));
 int w=atoi(argv[3]),h=atoi(argv[4]),alpha=atoi(argv[5]);OK(w>0&&h>0&&w<=4096&&h<=2304);
 const char *node=getenv("TONGUE_VAAPI_DEVICE");if(!node)node="/dev/dri/renderD128";
 // Mesa shares Gallium resources across VA and GBM. Retain the VA driver until GBM shutdown.
 void *driver=dlopen("/usr/lib/x86_64-linux-gnu/dri/radeonsi_drv_video.so",RTLD_NOW|RTLD_LOCAL);
 int fd=open(node,O_RDWR|O_CLOEXEC);OK(fd>=0);
 struct gbm_device *gbm=gbm_create_device(fd);OK(gbm);
 EGLDisplay display=eglGetPlatformDisplayEXT(EGL_PLATFORM_GBM_KHR,gbm,NULL);
 OK(display!=EGL_NO_DISPLAY&&eglInitialize(display,NULL,NULL)&&eglBindAPI(EGL_OPENGL_ES_API));
 EGLint attrs[]={EGL_CONTEXT_CLIENT_VERSION,3,EGL_NONE};
 EGLContext ctx=eglCreateContext(display,EGL_NO_CONFIG_KHR,EGL_NO_CONTEXT,attrs);
 OK(ctx!=EGL_NO_CONTEXT&&eglMakeCurrent(display,EGL_NO_SURFACE,EGL_NO_SURFACE,ctx));
 Device *d=resident_open(node);OK(d);
 int ticks=decoder_ticks(argv[2],30);OK(ticks>0&&ticks<=18000);
 Decoder *r=decoder_open(d,argv[2],w,h,30,alpha);OK(r);
 GLuint input,out,fb;glGenFramebuffers(1,&fb);
 glGenTextures(1,&input);glBindTexture(GL_TEXTURE_2D,input);
 int levels=1;for(int size=w>h?w:h;size>1;size>>=1)levels++;
 glTexStorage2D(GL_TEXTURE_2D,levels,GL_RGBA8UI,w,h);
 glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
 uint32_t stats[7];OK(!glGetError());
 if(poster){
  int frame=atoi(argv[6]);if(frame>=ticks)frame=ticks-1;
  OK(decoder_draw(r,frame,input,stats,7)==0);
  still(fb,input,w,h,NULL);
 }else{
  int oh=alpha?h*2:h;
  DirectVA *v=transcode_open(d,argv[6],w,oh,review?atoi(argv[9]):alpha?17:22,review?60:15);OK(v);
  GLuint prog=compose();glGenTextures(1,&out);glBindTexture(GL_TEXTURE_2D,out);
  glTexStorage2D(GL_TEXTURE_2D,1,GL_RGBA8,w,oh);
  glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
  for(int i=0;i<ticks;i++){
   OK(decoder_draw(r,i,input,stats,7)==0);
   if(review && i==atoi(argv[8]))still(fb,input,w,h,argv[7]);
   attach(fb,out);glViewport(0,0,w,oh);glUseProgram(prog);glBindVertexArray(d->vao);
   glDisable(GL_DITHER);glDisable(GL_BLEND);glActiveTexture(GL_TEXTURE0);glBindTexture(GL_TEXTURE_2D,input);
   glDrawArrays(GL_TRIANGLES,0,3);glBindFramebuffer(GL_FRAMEBUFFER,0);OK(!glGetError());
   OK(direct_write(v,out)==0);
  }
  OK(direct_finish(v)==0);direct_close(v);
  glDeleteProgram(prog);glDeleteTextures(1,&out);
  printf("%d\n",ticks);
 }
 glDeleteFramebuffers(1,&fb);glDeleteTextures(1,&input);
 decoder_close(r);resident_close(d);
 eglMakeCurrent(display,EGL_NO_SURFACE,EGL_NO_SURFACE,EGL_NO_CONTEXT);
 eglDestroyContext(display,ctx);eglTerminate(display);gbm_device_destroy(gbm);if(driver)dlclose(driver);close(fd);return 0;
}
