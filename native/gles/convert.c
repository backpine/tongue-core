#include "device.h"
#include "timing.h"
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
int gpu_setup(Device *d) {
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
static void resize_planes(Device *d, int src_width, int src_height, int w, int h) {
    if (d->capacity_w < w || d->capacity_h < src_height) {
        d->capacity_w = w > d->capacity_w ? w : d->capacity_w;
        d->capacity_h = src_height > d->capacity_h ? src_height : d->capacity_h;
        glDeleteTextures(1, &d->scratch);
        glGenTextures(1, &d->scratch);
        glActiveTexture(GL_TEXTURE3);
        glBindTexture(GL_TEXTURE_2D, d->scratch);
        glTexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA16F, d->capacity_w, d->capacity_h);
    }
    glBindImageTexture(1, d->scratch, 0, GL_FALSE, 0, GL_WRITE_ONLY, GL_RGBA16F);
    glBindImageTexture(2, d->scratch, 0, GL_FALSE, 0, GL_READ_ONLY, GL_RGBA16F);
    glUniform2i(glGetUniformLocation(d->resize, "sourceSize"), src_width, src_height);
    GLint axis = glGetUniformLocation(d->resize, "horizontal");
    glUniform1i(axis, GL_TRUE);
    glDispatchCompute((w + 15) / 16, (src_height + 15) / 16, 1);
    glMemoryBarrier(GL_SHADER_IMAGE_ACCESS_BARRIER_BIT);
    glUniform1i(axis, GL_FALSE);
    glDispatchCompute((w + 15) / 16, (h + 15) / 16, 1);
}

int unpack_textures(Device *d, int src_width, int src_height, const GLuint color[2], const GLuint *alpha,
                    GLuint target, int w, int h) {
    glActiveTexture(GL_TEXTURE2);
    glBindTexture(GL_TEXTURE_2D, alpha ? alpha[0] : color[0]);
    GLuint program = w == src_width && h == src_height ? d->unpack : d->resize;
    glUseProgram(program);
    glUniform1i(glGetUniformLocation(program, "hasAlpha"), alpha != NULL);
    for (int i = 0; i < 2; i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        glBindTexture(GL_TEXTURE_2D, color[i]);
    }
    glBindImageTexture(0, target, 0, GL_FALSE, 0, GL_WRITE_ONLY, GL_RGBA8UI);
    if (program == d->unpack)
        glDispatchCompute((w + 15) / 16, (h + 15) / 16, 1);
    else
        resize_planes(d, src_width, src_height, w, h);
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
    // The decoder may reuse this surface once its GLES consumers finish.
    glFinish();
    GLenum e = glGetError();
    return e ? problem("NV12 compute error %#x", e) : 0;
}


// The caller owns synchronization with the external encoder.
int queue_nv12(Device *d, GLuint root, const GLuint textures[2], int width, int height) {
    if (!root || eglGetCurrentContext() != d->context)
        return problem("no composite or lost GLES context");
    timing_conversion();
    glActiveTexture(GL_TEXTURE0);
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
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, textures[i], 0);
        GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
        if (status != GL_FRAMEBUFFER_COMPLETE) {
            rc = problem("VA plane %d incomplete FBO %#x", i, status);
            break;
        }
        glViewport(0, 0, width >> i, height >> i);
        glUniform1i(glGetUniformLocation(d->output, "plane"), i);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, 0, 0);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    glBindVertexArray(0);
    timing_converted();
    GLenum e = glGetError();
    if (!e && !rc) return 0;
    glFinish(); // A failed second plane can leave writes to the first in flight.
    return e ? problem("NV12 pack error %#x", e) : rc;
}

int draw_nv12(Device *d, GLuint root, const GLuint textures[2], int width, int height) {
    if (queue_nv12(d, root, textures, width, height) < 0) return -1;
    timing_wait();
    glFinish();
    timing_collect();
    GLenum e = glGetError();
    return e ? problem("NV12 wait error %#x", e) : 0;
}

// A preview is the only job allowed to read a still back. Export sessions
// never call this function. The caller provides storage for exactly one poster.
static int poster(Device *d, int width, int height, uint8_t *pixels, size_t size) {
    if (size != (size_t)width * height * 4) return problem("invalid poster buffer");
    d->readbacks++;
    glReadPixels(0, 0, width, height, GL_RGBA_INTEGER, GL_UNSIGNED_BYTE, pixels);
    if (glGetError()) return problem("poster read failed");
    for (size_t i = 0; i < size; i += 4) {
        unsigned a = pixels[i + 3];
        if (a && a < 255) {
            for (int j = 0; j < 3; j++) {
                unsigned value = (255 * pixels[i+j] + a/2) / a;
                pixels[i+j] = value > 255 ? 255 : value;
            }
        }
    }
    return 0;
}

static GLuint preview_texture(int w, int h, bool integer) {
    GLuint tex;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    int levels = 1;
    if (integer) for (int size = w > h ? w : h; size > 1; size >>= 1) levels++;
    glTexStorage2D(GL_TEXTURE_2D, levels, integer ? GL_RGBA8UI : GL_RGBA8, w, h);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    return tex;
}

// One decoder across all segments, a closed encoder group per segment.
// The probe uses this same decode -> shader -> shared surface -> encode path.
int gpu_preview_rate(Device *d, const char *file, int w, int h, int alpha, int tick, uint8_t *pixels,
                size_t size, const char *dir, int segment, int hevc, int fps) {
    if (!presentation_rate(fps)) return problem("unsupported preview rate");
    int frames = decoder_ticks(file, fps);
    if (frames < 1 || frames > fps * 7200 || !picture_size(w, h) ||
        (!pixels && (segment < 1 || segment > 300))) return problem("unsupported preview request");
    Decoder *decoder = decoder_open(d, file, w, h, fps, alpha);
    if (!decoder) return -1;
    int rc = -1, height = alpha ? 2 * h : h;
    Encoder *encoder = NULL;
    GLuint program = 0, fb = 0, output = 0, input = preview_texture(w, h, true);
    glGenFramebuffers(1, &fb);
    uint32_t stats[GPU_EVENTS];
    if (pixels) {
        if (decoder_draw(decoder, tick < frames ? tick : frames - 1, input, stats, GPU_EVENTS) < 0) goto done;
        glBindFramebuffer(GL_FRAMEBUFFER, fb);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, input, 0);
        rc = poster(d, w, h, pixels, size);
        goto done;
    }
    output = preview_texture(w, height, false);
    program = glCreateProgram();
    if (stage(program, GL_VERTEX_SHADER, full_vert) < 0 ||
        stage(program, GL_FRAGMENT_SHADER, preview_frag) < 0 || link_stages(program) < 0) goto done;
    if (tick >= 0) frames = 1;
    for (int i = 0; i < frames; i++) {
        if (i % segment == 0) {
            char path[4096];
            int length = snprintf(path, sizeof path, "%s/%05d.bin", dir, i / segment);
            if (length <= 0 || length >= (int)sizeof path) { problem("proxy path too long"); goto done; }
            encoder = encoder_open_rate(d, path, w, height, alpha ? 17 : 22, hevc, (fps + 1) / 2, fps);
            if (!encoder) goto done;
        }
        if (decoder_draw(decoder, i, input, stats, GPU_EVENTS) < 0) goto done;
        glBindFramebuffer(GL_FRAMEBUFFER, fb);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, output, 0);
        glViewport(0, 0, w, height);
        glUseProgram(program);
        glBindVertexArray(d->vao);
        glDisable(GL_DITHER);
        glDisable(GL_BLEND);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, input);
        glDrawArrays(GL_TRIANGLES, 0, 3);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        if (glGetError()) { problem("preview composite failed"); goto done; }
        if (encoder_write(encoder, output) < 0) goto done;
        if ((i + 1) % segment == 0 || i + 1 == frames) {
            if (encoder_finish(encoder) < 0) goto done;
            encoder_close(encoder);
            encoder = NULL;
        }
    }
    rc = frames;
done:
    encoder_close(encoder);
    decoder_close(decoder);
    glDeleteTextures(1, &input);
    glDeleteTextures(1, &output);
    glDeleteFramebuffers(1, &fb);
    if (program) glDeleteProgram(program);
    return rc;
}

// Older API 1 hosts always prepare previews on a 30 fps grid.
int gpu_preview(Device *d, const char *file, int w, int h, int alpha, int tick, uint8_t *pixels,
                size_t size, const char *dir, int segment, int hevc) {
    return gpu_preview_rate(d, file, w, h, alpha, tick, pixels, size, dir, segment, hevc, 30);
}
