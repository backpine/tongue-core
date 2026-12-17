#!/usr/bin/env bash
# The wasm raster must draw the same bytes in every tier a JavaScript engine runs it in. JSC (Bun,
# Safari) starts functions in an interpreter, then its baseline JIT (BBQ), then its optimizing one
# (OMG); which tier draws a frame depends on how warm the raster is, so a tier that compiles
# something differently shows up as a rare, unrepeatable frame. The native parity films run with
# each tier alone. (BBQ has twice drawn wrong pixels: shadows passed a vector argument, and luma
# dither gathered lane by lane.)
set -euo pipefail
cd "$(dirname "$0")/.."
BUN_JSC_useWasmIPInt=false BUN_JSC_useOMGJIT=false bun test test/parity.test.tsx -t "native raster"
BUN_JSC_useBBQJIT=false BUN_JSC_useOMGJIT=false bun test test/parity.test.tsx -t "native raster"
