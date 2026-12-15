#include "device.h"
#include "shaders.h"

static int stage(GLuint program, GLenum kind, const char *src) {
    GLuint shader = glCreateShader(kind);
    glShaderSource(shader, 1, &src, NULL);
    glCompileShader(shader);
    GLint ok = 0;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    if (ok)
        glAttachShader(program, shader);
    else {
        char log[1024] = {0};
        glGetShaderInfoLog(shader, sizeof log, NULL, log);
        problem("shader compile: %s", log);
    }
    glDeleteShader(shader);
    return ok ? 0 : -1;
}

static int link_stages(GLuint program) {
    glLinkProgram(program);
    GLint ok = 0;
    glGetProgramiv(program, GL_LINK_STATUS, &ok);
    if (ok)
        return 0;
    char log[1024] = {0};
    glGetProgramInfoLog(program, sizeof log, NULL, log);
    return problem("shader link: %s", log);
}
int resident_setup(Device *d) {
    d->unpack = glCreateProgram();
    d->resize = glCreateProgram();
    d->downsample = glCreateProgram();
    d->output = glCreateProgram();
    if (stage(d->resize, GL_COMPUTE_SHADER, resize_comp) < 0 || link_stages(d->resize) < 0 ||
        stage(d->unpack, GL_COMPUTE_SHADER, unpack_comp) < 0 || link_stages(d->unpack) < 0 ||
        stage(d->downsample, GL_COMPUTE_SHADER, mip_comp) < 0 || link_stages(d->downsample) < 0 ||
        stage(d->output, GL_VERTEX_SHADER, full_vert) < 0 ||
        stage(d->output, GL_FRAGMENT_SHADER, pack_frag) < 0 || link_stages(d->output) < 0)
        return -1;
    glGenFramebuffers(1, &d->fbo);
    glGenVertexArrays(1, &d->vao);
    return glGetError() ? problem("GLES setup failed") : 0;
}

// One grow-only intermediate per worker. No per-frame CPU pixel buffer.
static void resize_planes(Device *d, AVFrame *frame, int w, int h) {
    if (d->capacity_w < w || d->capacity_h < frame->height) {
        d->capacity_w = FFMAX(w, d->capacity_w);
        d->capacity_h = FFMAX(frame->height, d->capacity_h);
        glDeleteTextures(1, &d->scratch);
        glGenTextures(1, &d->scratch);
        glActiveTexture(GL_TEXTURE2);
        glBindTexture(GL_TEXTURE_2D, d->scratch);
        glTexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA16F, d->capacity_w, d->capacity_h);
    }
    glUseProgram(d->resize);
    glBindImageTexture(1, d->scratch, 0, GL_FALSE, 0, GL_WRITE_ONLY, GL_RGBA16F);
    glBindImageTexture(2, d->scratch, 0, GL_FALSE, 0, GL_READ_ONLY, GL_RGBA16F);
    glUniform2i(glGetUniformLocation(d->resize, "sourceSize"), frame->width, frame->height);
    GLint axis = glGetUniformLocation(d->resize, "horizontal");
    glUniform1i(axis, GL_TRUE);
    glDispatchCompute((w + 15) / 16, (frame->height + 15) / 16, 1);
    glMemoryBarrier(GL_SHADER_IMAGE_ACCESS_BARRIER_BIT);
    glUniform1i(axis, GL_FALSE);
    glDispatchCompute((w + 15) / 16, (h + 15) / 16, 1);
}

int unpack_nv12(Device *d, AVFrame *frame, GLuint target, int w, int h) {
    Planes p = {0};
    if (bind_planes(d, frame, false, &p) < 0)
        return -1;
    glUseProgram(d->unpack);
    for (int i = 0; i < 2; i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        glBindTexture(GL_TEXTURE_2D, p.textures[i]);
    }
    glBindImageTexture(0, target, 0, GL_FALSE, 0, GL_WRITE_ONLY, GL_RGBA8UI);
    if (w == frame->width && h == frame->height)
        glDispatchCompute((w + 15) / 16, (h + 15) / 16, 1);
    else
        resize_planes(d, frame, w, h);
    glUseProgram(d->downsample);
    for (int level = 1; w > 1 || h > 1; level++) {
        glMemoryBarrier(GL_SHADER_IMAGE_ACCESS_BARRIER_BIT);
        w = w > 1 ? w / 2 : 1;
        h = h > 1 ? h / 2 : 1;
        glBindImageTexture(0, target, level - 1, GL_FALSE, 0, GL_READ_ONLY, GL_RGBA8UI);
        glBindImageTexture(1, target, level, GL_FALSE, 0, GL_WRITE_ONLY, GL_RGBA8UI);
        glDispatchCompute((w + 15) / 16, (h + 15) / 16, 1);
    }
    glMemoryBarrier(GL_TEXTURE_FETCH_BARRIER_BIT | GL_SHADER_IMAGE_ACCESS_BARRIER_BIT);
    glActiveTexture(GL_TEXTURE0);
    // Hold the decoder's AVFrame until its imported textures are no longer in use.
    glFinish();
    release_planes(&p);
    GLenum e = glGetError();
    return e ? problem("NV12 compute error %#x", e) : 0;
}

int pack_nv12(Device *d, GLuint root, AVFrame *frame) {
    Planes p = {0};
    if (!root)
        return problem("no composite texture");
    if (bind_planes(d, frame, true, &p) < 0)
        return -1;
    glDisable(GL_BLEND);
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_DITHER);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    glBindVertexArray(d->vao);
    glBindFramebuffer(GL_FRAMEBUFFER, d->fbo);
    glUseProgram(d->output);
    glBindTexture(GL_TEXTURE_2D, root);
    int rc = 0;
    for (int i = 0; i < 2; i++) {
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, p.textures[i], 0);
        GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
        if (status != GL_FRAMEBUFFER_COMPLETE) {
            rc = problem("VA plane %d incomplete FBO %#x", i, status);
            break;
        }
        glViewport(0, 0, frame->width >> i, frame->height >> i);
        glUniform1i(glGetUniformLocation(d->output, "plane"), i);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, 0, 0);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glBindVertexArray(0);
    glFinish();
    release_planes(&p);
    GLenum e = glGetError();
    return e ? problem("NV12 pack error %#x", e) : rc;
}
