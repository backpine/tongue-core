// Windows only: the OpenGL ES entry points these sources use, from the current WGL context.
// OpenGL 1.1 functions come from opengl32.dll itself; wglGetProcAddress returns the rest.
#ifdef _WIN32
#include "device.h"

#define TONGUE_GL_DEFINE(type, name) type tongue_##name;
TONGUE_GL(TONGUE_GL_DEFINE)
#undef TONGUE_GL_DEFINE

static PROC entry(HMODULE system, const char *name) {
    PROC f = wglGetProcAddress(name);
    INT_PTR value = (INT_PTR)f;
    if (value >= -1 && value <= 3) f = GetProcAddress(system, name);
    return f;
}

int tongue_load_gl(void) {
    HMODULE system = GetModuleHandleA("opengl32.dll");
    if (!system || !wglGetCurrentContext()) return problem("No current WGL context");
#define TONGUE_GL_LOAD(type, name) \
    if (!(tongue_##name = (type)entry(system, #name))) return problem("OpenGL ES entry point %s is missing", #name);
    TONGUE_GL(TONGUE_GL_LOAD)
#undef TONGUE_GL_LOAD
    return 0;
}

bool tongue_has_gl_extension(const char *name) {
    GLint count = 0;
    glGetIntegerv(GL_NUM_EXTENSIONS, &count);
    for (GLint i = 0; i < count; i++) {
        const char *extension = (const char *)glGetStringi(GL_EXTENSIONS, (GLuint)i);
        if (extension && !strcmp(extension, name)) return true;
    }
    return false;
}
#endif
