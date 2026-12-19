# NVIDIA renderer for Linux x86-64

This optional package supplies the native worker libraries for `@tongue-core/renderer` (backend API 1, output revision 1). Use `tongue doctor --renderer nvidia` to test NVDEC, CUDA, headless EGL with GLES 3.2, and NVENC on the selected device. Use `--device 0000:01:00.0` to pin a PCI address from the report.

The runtime requires the NVIDIA driver with Video Codec SDK 13 support, GLVND, libepoxy and access to the CUDA and video devices. Transparent VP9 WebM clips smaller than the GPU decoder minimum also need `libvpx.so.9` (Ubuntu 24.04 package `libvpx9`). The worker decodes those clips on the CPU and uploads color and alpha for GPU composition and NVENC output. No display server or CUDA toolkit is required. See the [host documentation](https://www.npmjs.com/package/@tongue-core/renderer) for supported formats, installation and qualification.
