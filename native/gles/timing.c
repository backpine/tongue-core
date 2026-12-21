#define _POSIX_C_SOURCE 200809L
#include <time.h>
#include "device.h"
#include "timing.h"

typedef struct {
    // The AMD encoder may queue the next picture before collecting this one.
    // Two (draw, conversion) pairs. Their first indices alternate between 0 and 2.
    GLuint queries[4];
    unsigned writing, reading;
    bool enabled, valid;
    double wait, submit, drain, started;
    uint64_t draw_ns, convert_ns, frames;
} Timer;
static _Thread_local Timer timer;
#ifdef _WIN32
static double now_ms(void) {
    LARGE_INTEGER count, rate;
    QueryPerformanceCounter(&count);
    QueryPerformanceFrequency(&rate);
    return count.QuadPart * 1000.0 / rate.QuadPart;
}
#else
static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1000000.0;
}
#endif

// The host only requests timers for export. A missing extension, unavailable
// result or disjoint clock invalidates GPU totals for this entire worker.
int gpu_timing_begin(void) {
    timer.enabled = true;
    if (!epoxy_has_gl_extension("GL_EXT_disjoint_timer_query")) return 0;
    GLint ignored;
    glGetIntegerv(GL_GPU_DISJOINT_EXT, &ignored);
    glGenQueriesEXT(4, timer.queries);
    timer.valid = true;
    return 1;
}
void gpu_timing_draw(int begin) {
    if (!timer.valid) return;
    if (begin) glBeginQueryEXT(GL_TIME_ELAPSED_EXT, timer.queries[timer.writing]);
    else glEndQueryEXT(GL_TIME_ELAPSED_EXT);
}
void timing_conversion(void) {
    if (timer.valid) glBeginQueryEXT(GL_TIME_ELAPSED_EXT, timer.queries[timer.writing + 1]);
}
void timing_converted(void) {
    if (!timer.valid) return;
    glEndQueryEXT(GL_TIME_ELAPSED_EXT);
    timer.writing ^= 2;
}
void timing_wait(void) {
    if (timer.enabled) timer.started = now_ms();
}
void timing_collect(void) {
    if (!timer.enabled) return;
    timer.wait += now_ms() - timer.started;
    if (!timer.valid) return;
    GLint disjoint;
    glGetIntegerv(GL_GPU_DISJOINT_EXT, &disjoint);
    if (disjoint) { timer.valid = false; return; }
    GLuint64 times[2];
    for (unsigned i = 0; i < 2; i++) {
        GLuint ready;
        glGetQueryObjectuivEXT(timer.queries[timer.reading + i], GL_QUERY_RESULT_AVAILABLE_EXT, &ready);
        if (!ready) { timer.valid = false; return; }
        glGetQueryObjectui64vEXT(timer.queries[timer.reading + i], GL_QUERY_RESULT_EXT, &times[i]);
    }
    timer.reading ^= 2;
    timer.draw_ns += times[0];
    timer.convert_ns += times[1];
    timer.frames++;
}
void timing_submit(void) { if (timer.enabled) timer.started = now_ms(); }
void timing_submitted(void) { if (timer.enabled) timer.submit += now_ms() - timer.started; }
void timing_drain(void) { if (timer.enabled) timer.started = now_ms(); }
void timing_drained(void) { if (timer.enabled) timer.drain += now_ms() - timer.started; }
int gpu_timing_end(double *out, unsigned words) {
    if (!out || words != 6 || !timer.enabled) return problem("Invalid timer ABI");
    out[0] = timer.wait;
    out[1] = timer.submit;
    out[2] = timer.drain;
    out[3] = timer.draw_ns / 1000000.0;
    out[4] = timer.convert_ns / 1000000.0;
    out[5] = timer.frames;
    if (timer.queries[0]) glDeleteQueriesEXT(4, timer.queries);
    int valid = timer.valid;
    memset(&timer, 0, sizeof timer);
    return valid;
}
