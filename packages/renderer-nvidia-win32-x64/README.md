# NVIDIA renderer for Windows x86-64

This optional package supplies the native worker libraries for `@tongue-core/renderer` (backend API 1, output revision 1) on Windows. It builds the same NVDEC, CUDA, GLES and NVENC sources as [`@tongue-core/renderer-nvidia`](../renderer-nvidia/README.md), with OpenGL ES 3.2 from WGL instead of EGL. Use `tongue doctor --renderer nvidia` to test the selected device, and `--device 0000:01:00.0` to pin a PCI address from the report.

The runtime needs NVIDIA driver 551.76 or newer, for NVENC API 12.2 (`nvcuda.dll`, `nvcuvid.dll`, `nvEncodeAPI64.dll`). No CUDA toolkit is required. On laptops with integrated graphics, the worker asks NVIDIA Optimus for the discrete GPU and checks that CUDA and OpenGL share it. If that check fails, set the Windows graphics preference for `bun.exe` to High performance. Transparent VP9 WebM clips smaller than the GPU decoder minimum decode on the CPU with libvpx, linked into `tongue_nvidia.dll`.

If Windows reports a missing `VCRUNTIME140.dll`, install the x64 Microsoft Visual C++ Redistributable.

To build from source, run `bun run build:native renderer-nvidia-win32-x64` on Windows x64 with Visual Studio Build Tools 2022 (Desktop C++), Rust for `x86_64-pc-windows-msvc` and vcpkg (`VCPKG_ROOT`).
