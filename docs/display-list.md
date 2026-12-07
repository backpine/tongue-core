# Display list and raster API (v2)

The display list is the contract between the TypeScript engine (which decides *what* to draw)
and the Rust rasterizer in `crates/raster` (which turns it into pixels). It is a flat buffer of
little-endian 32-bit words. Floats are `f32`, integers are `u32`. Both sides must agree on this
file exactly; the opcode numbers are also defined in `packages/engine/src/paint/list.ts` and
`crates/raster/src/list.rs`.

## Coordinates and color

- Every draw op is in *local* coordinates, mapped to surface pixels by the current transform
  (set with `TRANSFORM`). Pixel centers are at `+0.5`.
- Colors are premultiplied `r g b a` floats in `0..1`, in sRGB-encoded space (blending happens on
  the encoded values, the way browsers composite).
- Coverage is analytic (no supersampling). Output is quantized to 8 bits once, at the end, with
  an 8×8 ordered dither so dark gradients and shadows do not band.

## Header

| words | meaning |
|---|---|
| `u32` | magic `0x4C444C52` (bytes `R L D L`) |
| `u32` | version, `2` |
| `u32 u32` | surface width, height in pixels (must equal the size given to `init`) |
| `f32 ×4` | clear color, premultiplied |

## Paint

Used by `FILL_RRECT`, `STROKE_RRECT` and `FILL_PATH`.

| kind | words after the kind |
|---|---|
| `0` solid | `r g b a` |
| `1` linear | `x0 y0 x1 y1` (local), `u32 n` (2..16), then `n × (offset r g b a)` |
| `2` radial | `cx cy rx ry` (local; ellipse radii), `u32 n`, then `n × (offset r g b a)` |
| `3` noise | `u32 ridged`, `u32 band`, `size threshold soft` (`size`, `soft` above 0), `r g b a`: the color through fractal noise of feature size `size` local units. Without `band`, it shows where the noise (0..1) is below `threshold`, feathered by `soft`; with it, only within `soft` of `threshold`. Integer hashing and basic float operations, so hosts agree |

Gradients are evaluated per pixel in local space (pixel center mapped through the inverse
transform), clamped at the ends, linear between stops.

## Path verbs

`u32 count` then `count` verbs: `0 MOVE x y`, `1 LINE x y`, `2 QUAD cx cy x y`,
`3 CUBIC c1x c1y c2x c2y x y`, `4 CLOSE`. Open subpaths are closed implicitly for filling.

## Ops

Each op is a `u32` opcode followed by its operands.

| op | name | operands |
|---|---|---|
| 0 | `END` | — (must be the last op) |
| 1 | `TRANSFORM` | `a b c d e f`: `x' = a·x + c·y + e`, `y' = b·x + d·y + f` (absolute, replaces the current transform) |
| 2 | `FILL_RRECT` | `x y w h rTL rTR rBR rBL` paint |
| 3 | `STROKE_RRECT` | `x y w h rTL rTR rBR rBL width` paint — a CSS border: the band between the rect and the rect inset by `width` (inner radii `max(r − width, 0)`) |
| 4 | `SHADOW_RRECT` | `x y w h radius sigma r g b a` — a Gaussian-blurred rounded rect (offset and spread already applied by the engine; `sigma` in local units) |
| 5 | `FILL_PATH` | `u32 rule` (0 nonzero, 1 even-odd) paint, then path verbs |
| 6 | `GLYPHS` | `u32 font f32 size r g b a u32 count`, then `count × (u32 glyph, f32 x, f32 y)` — `(x, y)` is the glyph's baseline origin in local space |
| 7 | `IMAGE` | `u32 image sx sy sw sh dx dy dw dh radius opacity` — draws the source rect (image pixels) into the destination rect (local), with rounded corners |
| 8 | `PUSH_CLIP` | `x y w h radius` — intersects the clip with a rounded rect (local, current transform) |
| 9 | `POP_CLIP` | — |
| 10 | `PUSH_LAYER` | `x y w h opacity brightness saturate blur contrast hueCos hueSin`, `u32 blend` — starts an offscreen layer covering that surface-pixel rect (rounded out, clamped). Draws inside keep using surface coordinates. A layer starts with no clip; the clips active outside it apply when it is composited. No filter is `contrast` 1, `hueCos` 1, `hueSin` 0. The engine works out the cosine and sine, since the raster has no trigonometry |
| 11 | `POP_LAYER` | `u32 mode`; mode `0` composites in place; mode `1` is followed by 9 floats `h00 h01 h02 h10 h11 h12 h20 h21 h22`, a projective map from where the layer's pixels were drawn to where they land (`x' = (h00·x + h01·y + h02)/(h20·x + h21·y + h22)`, same for `y'` with row 1) |
| 12 | `POP_MASK` | `u32 invert` — pops a layer that has no blur of its own without drawing it: every pixel its parent has drawn is multiplied by this layer's alpha (zero outside it), or with `invert` by one minus it. The parent stays open, and must itself be a layer |

`POP_LAYER` applies, in order: blur (Gaussian, `blur` = sigma in surface pixels, done as three
box passes), the color filter (`rgb × brightness`; contrast `k` as `(rgb − a/2)·k + a/2`; saturation
`s` as `luma + (rgb − luma)·s` with Rec. 709 luma; the CSS hue-rotation matrix; then kept within
0..alpha), then the blend with `opacity`, through the projective map in mode 1 (bilinear sampling,
anti-aliased edges).

`blend` is `0` normal (premultiplied source-over), `1` multiply, `2` screen, `3` overlay, `4` soft
light, `5` color dodge, as defined by CSS compositing and computed on sRGB-encoded values, or `6`
plus: `destination + source × opacity`, on all four channels, which averages samples.

## Glyph outlines

Glyph shapes are uploaded once per font instance with `define_glyph`: a buffer of path verbs
(the same encoding as above) in **em units, y up** (so a 1000-unit font's point `(500, 700)`
is sent as `(0.5, 0.7)`). In `GLYPHS`, an outline point `(gx, gy)` of a glyph drawn at origin
`(x, y)` lands at local `(x + gx·size, y − gy·size)`. Text gets a mild contrast boost on its
coverage so it reads like browser text.

## Images

`load_image(id, bytes)` takes a standard QOI file (`qoif`, straight alpha). The raster
premultiplies it and builds a mip chain. `IMAGE` samples bilinearly from the mip level that
matches the minification (level `floor(log2(source pixels per surface pixel))`).

Decoded video can use a 12-byte header containing a four-byte tag and big-endian width and
height, followed by tightly packed BT.709 limited-range planes. `i420` carries Y, U and V,
`nv12` carries Y and interleaved UV, and `i42a` appends one full-resolution, full-range
straight alpha plane to I420. The raster premultiplies color before generating mip levels.

## WebAssembly exports

No bindgen; plain numeric exports. JS must re-read `memory.buffer` after every call because
memory may grow.

| export | signature | meaning |
|---|---|---|
| `memory` | `Memory` | |
| `alloc` | `(len) → ptr` | scratch buffer for passing bytes in |
| `free` | `(ptr, len)` | |
| `init` | `(width, height) → i32` | (re)allocate the surface |
| `define_glyph` | `(font, glyph, ptr, len) → i32` | |
| `has_glyph` | `(font, glyph) → i32` | 1 if defined |
| `load_image` | `(id, ptr, len) → i32` | |
| `has_image` | `(id) → i32` | |
| `render` | `(ptr, len) → i32` | runs a display list; `0` ok, negative on error |
| `error_ptr` / `error_len` | `() → ptr / len` | UTF-8 message for the last error |
| `rgba8` | `() → ptr` | the frame as straight-alpha RGBA8 (`w·h·4`), dithered |
| `yuv420` | `() → ptr` | the frame as BT.709 limited-range I420 (`w·h·3/2`); width and height must be even |
| `png` | `() → len` | encodes the last `rgba8` as PNG; bytes at `png_ptr()` |
| `png_ptr` | `() → ptr` | |

Malformed input returns an error code; the raster never panics on bad data.

## Determinism

The same display list, glyphs and images produce byte-identical pixels in every host (Bun,
Chrome, any CPU). The raster uses only IEEE basic operations plus its own `exp`/`erf`, never fused
multiply-add or relaxed SIMD, and every pixel is computed independently of tile order.
