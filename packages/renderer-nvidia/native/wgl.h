#pragma once
// Windows only. libepoxy dispatches OpenGL ES calls to libGLESv2.dll (ANGLE), so on WGL
// these sources take epoxy's types and constants, and resolve their entry points here from
// the NVIDIA driver once the context is current (wgl.c).
#include <epoxy/gl.h>

#define TONGUE_GL(X) \
    X(PFNGLACTIVETEXTUREPROC, glActiveTexture) \
    X(PFNGLATTACHSHADERPROC, glAttachShader) \
    X(PFNGLBEGINQUERYEXTPROC, glBeginQueryEXT) \
    X(PFNGLBINDFRAMEBUFFERPROC, glBindFramebuffer) \
    X(PFNGLBINDIMAGETEXTUREPROC, glBindImageTexture) \
    X(PFNGLBINDTEXTUREPROC, glBindTexture) \
    X(PFNGLBINDVERTEXARRAYPROC, glBindVertexArray) \
    X(PFNGLCHECKFRAMEBUFFERSTATUSPROC, glCheckFramebufferStatus) \
    X(PFNGLCOLORMASKPROC, glColorMask) \
    X(PFNGLCOMPILESHADERPROC, glCompileShader) \
    X(PFNGLCREATEPROGRAMPROC, glCreateProgram) \
    X(PFNGLCREATESHADERPROC, glCreateShader) \
    X(PFNGLDELETEFRAMEBUFFERSPROC, glDeleteFramebuffers) \
    X(PFNGLDELETEPROGRAMPROC, glDeleteProgram) \
    X(PFNGLDELETEQUERIESEXTPROC, glDeleteQueriesEXT) \
    X(PFNGLDELETESHADERPROC, glDeleteShader) \
    X(PFNGLDELETETEXTURESPROC, glDeleteTextures) \
    X(PFNGLDISABLEPROC, glDisable) \
    X(PFNGLDISPATCHCOMPUTEPROC, glDispatchCompute) \
    X(PFNGLDRAWARRAYSPROC, glDrawArrays) \
    X(PFNGLENDQUERYEXTPROC, glEndQueryEXT) \
    X(PFNGLFINISHPROC, glFinish) \
    X(PFNGLFRAMEBUFFERTEXTURE2DPROC, glFramebufferTexture2D) \
    X(PFNGLGENFRAMEBUFFERSPROC, glGenFramebuffers) \
    X(PFNGLGENQUERIESEXTPROC, glGenQueriesEXT) \
    X(PFNGLGENTEXTURESPROC, glGenTextures) \
    X(PFNGLGENVERTEXARRAYSPROC, glGenVertexArrays) \
    X(PFNGLGETERRORPROC, glGetError) \
    X(PFNGLGETINTEGERVPROC, glGetIntegerv) \
    X(PFNGLGETPROGRAMINFOLOGPROC, glGetProgramInfoLog) \
    X(PFNGLGETPROGRAMIVPROC, glGetProgramiv) \
    X(PFNGLGETQUERYOBJECTUI64VEXTPROC, glGetQueryObjectui64vEXT) \
    X(PFNGLGETQUERYOBJECTUIVEXTPROC, glGetQueryObjectuivEXT) \
    X(PFNGLGETSHADERINFOLOGPROC, glGetShaderInfoLog) \
    X(PFNGLGETSHADERIVPROC, glGetShaderiv) \
    X(PFNGLGETSTRINGPROC, glGetString) \
    X(PFNGLGETSTRINGIPROC, glGetStringi) \
    X(PFNGLGETUNIFORMLOCATIONPROC, glGetUniformLocation) \
    X(PFNGLLINKPROGRAMPROC, glLinkProgram) \
    X(PFNGLMEMORYBARRIERPROC, glMemoryBarrier) \
    X(PFNGLREADPIXELSPROC, glReadPixels) \
    X(PFNGLSHADERSOURCEPROC, glShaderSource) \
    X(PFNGLTEXPARAMETERIPROC, glTexParameteri) \
    X(PFNGLTEXSTORAGE2DPROC, glTexStorage2D) \
    X(PFNGLUNIFORM1IPROC, glUniform1i) \
    X(PFNGLUNIFORM2IPROC, glUniform2i) \
    X(PFNGLUSEPROGRAMPROC, glUseProgram) \
    X(PFNGLVIEWPORTPROC, glViewport)

#define TONGUE_GL_DECLARE(type, name) extern type tongue_##name;
TONGUE_GL(TONGUE_GL_DECLARE)
#undef TONGUE_GL_DECLARE

#undef glActiveTexture
#define glActiveTexture tongue_glActiveTexture
#undef glAttachShader
#define glAttachShader tongue_glAttachShader
#undef glBeginQueryEXT
#define glBeginQueryEXT tongue_glBeginQueryEXT
#undef glBindFramebuffer
#define glBindFramebuffer tongue_glBindFramebuffer
#undef glBindImageTexture
#define glBindImageTexture tongue_glBindImageTexture
#undef glBindTexture
#define glBindTexture tongue_glBindTexture
#undef glBindVertexArray
#define glBindVertexArray tongue_glBindVertexArray
#undef glCheckFramebufferStatus
#define glCheckFramebufferStatus tongue_glCheckFramebufferStatus
#undef glColorMask
#define glColorMask tongue_glColorMask
#undef glCompileShader
#define glCompileShader tongue_glCompileShader
#undef glCreateProgram
#define glCreateProgram tongue_glCreateProgram
#undef glCreateShader
#define glCreateShader tongue_glCreateShader
#undef glDeleteFramebuffers
#define glDeleteFramebuffers tongue_glDeleteFramebuffers
#undef glDeleteProgram
#define glDeleteProgram tongue_glDeleteProgram
#undef glDeleteQueriesEXT
#define glDeleteQueriesEXT tongue_glDeleteQueriesEXT
#undef glDeleteShader
#define glDeleteShader tongue_glDeleteShader
#undef glDeleteTextures
#define glDeleteTextures tongue_glDeleteTextures
#undef glDisable
#define glDisable tongue_glDisable
#undef glDispatchCompute
#define glDispatchCompute tongue_glDispatchCompute
#undef glDrawArrays
#define glDrawArrays tongue_glDrawArrays
#undef glEndQueryEXT
#define glEndQueryEXT tongue_glEndQueryEXT
#undef glFinish
#define glFinish tongue_glFinish
#undef glFramebufferTexture2D
#define glFramebufferTexture2D tongue_glFramebufferTexture2D
#undef glGenFramebuffers
#define glGenFramebuffers tongue_glGenFramebuffers
#undef glGenQueriesEXT
#define glGenQueriesEXT tongue_glGenQueriesEXT
#undef glGenTextures
#define glGenTextures tongue_glGenTextures
#undef glGenVertexArrays
#define glGenVertexArrays tongue_glGenVertexArrays
#undef glGetError
#define glGetError tongue_glGetError
#undef glGetIntegerv
#define glGetIntegerv tongue_glGetIntegerv
#undef glGetProgramInfoLog
#define glGetProgramInfoLog tongue_glGetProgramInfoLog
#undef glGetProgramiv
#define glGetProgramiv tongue_glGetProgramiv
#undef glGetQueryObjectui64vEXT
#define glGetQueryObjectui64vEXT tongue_glGetQueryObjectui64vEXT
#undef glGetQueryObjectuivEXT
#define glGetQueryObjectuivEXT tongue_glGetQueryObjectuivEXT
#undef glGetShaderInfoLog
#define glGetShaderInfoLog tongue_glGetShaderInfoLog
#undef glGetShaderiv
#define glGetShaderiv tongue_glGetShaderiv
#undef glGetString
#define glGetString tongue_glGetString
#undef glGetStringi
#define glGetStringi tongue_glGetStringi
#undef glGetUniformLocation
#define glGetUniformLocation tongue_glGetUniformLocation
#undef glLinkProgram
#define glLinkProgram tongue_glLinkProgram
#undef glMemoryBarrier
#define glMemoryBarrier tongue_glMemoryBarrier
#undef glReadPixels
#define glReadPixels tongue_glReadPixels
#undef glShaderSource
#define glShaderSource tongue_glShaderSource
#undef glTexParameteri
#define glTexParameteri tongue_glTexParameteri
#undef glTexStorage2D
#define glTexStorage2D tongue_glTexStorage2D
#undef glUniform1i
#define glUniform1i tongue_glUniform1i
#undef glUniform2i
#define glUniform2i tongue_glUniform2i
#undef glUseProgram
#define glUseProgram tongue_glUseProgram
#undef glViewport
#define glViewport tongue_glViewport

#undef epoxy_has_gl_extension
#define epoxy_has_gl_extension tongue_has_gl_extension
bool tongue_has_gl_extension(const char *);
/** Resolve every entry point on the current context. 0 on success. */
int tongue_load_gl(void);
