# NVIDIA renderer for Linux x86-64

This optional package supplies the native worker libraries for `@tongue-core/renderer` (backend API 1, output revision 1). Use `tongue doctor --renderer nvidia` to test NVDEC, CUDA, headless EGL with GLES 3.2, and NVENC on the selected device. Use `--device 0000:01:00.0` to pin a PCI address from the report.

The runtime requires the NVIDIA driver with Video Codec SDK 13 support, GLVND, libepoxy and access to the CUDA and video devices. No display server or CUDA toolkit is required. See the [host documentation](https://www.npmjs.com/package/@tongue-core/renderer) for supported formats, installation and qualification.
