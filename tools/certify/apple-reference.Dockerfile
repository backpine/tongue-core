# The approved Linux AAC hashes depend on x86 fused floating point instructions.
# Rosetta alone can round individual samples differently. QEMU supplies FMA.
ARG EMULATOR_PLATFORM=linux/arm64
FROM --platform=$EMULATOR_PLATFORM ubuntu:24.04 AS emulator
RUN apt-get update && apt-get download qemu-user-static && \
    dpkg-deb --fsys-tarfile *.deb | tar x ./usr/bin/qemu-x86_64-static

FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg && \
    rm -rf /var/lib/apt/lists/*
COPY --from=emulator /usr/bin/qemu-x86_64-static /usr/bin/qemu-x86_64-static
