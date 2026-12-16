# Tongue Renderer for AMD on Linux x86-64

This native package implements backend API 1 with output revision 2. It retains the original 30 fps entry points for older hosts. The matching renderer host enables even custom sizes through 4K and 24, 25, 30, 50 and 60 fps on qualified AMD devices. The shared `@tongue-core/renderer` host checks its identity, platform, checksums and codec probes before use. See the host README for device, library and licensing requirements.
