# White Oak Pantry

[Watch the finished film](https://media.tongue.dev/jemwc9hexpct) · [Open the complete Tongue folder](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/2sbjcv0wh308)

## Photographic revision

[Watch the photographic cut](https://media.tongue.dev/4jvhxdphr2da)

The revised window light casts shadows from four points across the opening. The shelf backs receive less fill, and the moving fronts cast shadows on the room and on one another. [Window-light motion reference](https://media.tongue.dev/8tjxybhysf5y)

Each TSX shot can also be rendered as a separate MP4 for a video-to-video finishing pass. Kling 3 Omni on Idea used those moving renders as base videos and the concept images as appearance references. Review the returned clips for continuity, particularly the parked drawer positions and the placement of the door pulls. The editable GLB is the dimensional reference. [Closed finish frame](https://media.tongue.dev/r4nb7z48ynk1) · [Dovetail finish frame](https://media.tongue.dev/1nmv05kfd03h)

```sh
bun run pantry:video shot concealed-hinge-sweep --max-edge 1080
bun pantry/finish.ts
```

The assembly command reads `out/pantry/finish/<shot-id>-finish.mp4` for each shot in TSX order. It checks compatible H.264 tracks and frame timing, then joins the reviewed takes at their native 24 fps. The finished MP4 and its frame-count report are written beside the takes. [Photographic revision assets](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/mc1bzpe1nvxm)

| TSX shot ID | Approved take | Generation settings |
| --- | --- | --- |
| `closed-cabinet` | [MP4](https://idea.backpine.com/files/9f71106a-b860-4509-9771-9788da3e0cab/content) | [Idea record](https://idea.backpine.com/generations/914da18f-0f9e-4c4b-92cd-1595ceacb74d) |
| `concealed-hinge-sweep` | [MP4](https://idea.backpine.com/files/be6a7b18-4cc3-4d34-ba72-dea600ff98c5/content) | [Idea record](https://idea.backpine.com/generations/1c59ccc1-df0a-460f-92f3-8c71e5ee3812) |
| `dovetail-and-travel` | [MP4](https://idea.backpine.com/files/93ecfde3-fa65-4a39-8a0f-3a5a441bab7a/content) | [Idea record](https://idea.backpine.com/generations/2d459b63-06f1-4514-aa10-4c3b403b3836) |
| `open-cabinet-portrait` | [MP4](https://idea.backpine.com/files/e3c988da-fced-42bd-8e0e-ea6ee3d0fbd1/content) | [Idea record](https://idea.backpine.com/generations/f65444c5-8023-475c-ae4d-f08513f9d859) |

| Review stage | Saved views |
| --- | --- |
| Concept | [Closed](https://media.tongue.dev/na041qtq75jj) and [open](https://media.tongue.dev/dt27371908c4) ImageGen studies |
| Raw geometry | [Closed](https://media.tongue.dev/5x40n4qggk4g), [articulated](https://media.tongue.dev/1jgxsqecxs1j), and [dovetail detail](https://media.tongue.dev/jmjy3whjnv7s) clay renders |
| Material preparation | [Contact sheet](https://media.tongue.dev/fmz2kqw4meaz) and [nine full-resolution wood maps](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/a3x8s3rww6rf) |
| Finished render | [Closed](https://media.tongue.dev/n2cwdg642zxv), [open](https://media.tongue.dev/6ya6qbhfswa2), and [dovetail detail](https://media.tongue.dev/gy6jmd4cn1sg) |

## Assembly

The cabinet is 44″ wide × 96″ tall × 24″ deep, excluding the pull projection. The design uses two upper doors, three shelves, two full-width lower drawers, 7/8″ Shaker rails and stiles, and polished chrome pulls. The center panels sit 4.9 mm behind the frame. The two drawer boxes are maple with separately modeled mating trapezoidal tails and pins.

| Assembly | Mechanism |
| --- | --- |
| Doors | Five 35 mm cup hinges per door. A mirrored four-bar solver holds both link lengths fixed and translates each door as it swings through 105°. |
| Drawers | Two-stage concealed runners with 21″ of design travel and 6 mm clearance on each side of the box. |
| Validation | The model preparation checks door-to-carcass clearance every 0.5° for 211 poses. Tests also check the closed envelope, link lengths, and runner clearances. |

The concealed hardware is a dimensioned kinematic approximation using published installation constraints. The model describes fit and movement. Drawer loading and cabinet installation are outside that simulation. [Blum hinge dimensions](https://publications.blum.com/2026/catalogue/en/71/), [Blum runner fit dimensions](https://d2.blum.com/services/BEC003/mov769r_ma_dok_bus_%24sen-us_%24aof_%24v2.pdf#page=2)

## From concept to film

1. The two built-in ImageGen studies establish the silhouette, finish, pull placement, and daylight direction. The [exact image prompts](concept-prompts.md) are preserved.
2. [Dimensions](dimensions.ts) and the [mesh builder](model.ts) produce the real-size assembly. [Asset preparation](prepare.ts) balances the source color maps, exports 287 named meshes and their materials to a GLB, and writes a report with bounds, clearance checks, and texture digests. The GLB includes preview animations for the hinges and runners.
3. The clay renders use the same model, camera, and poses as the finished render. The finished pass uses independently mapped base color, normal, and roughness. The door and stile grain runs vertically. Drawer fronts and rails run horizontally. The top-edge and end-grain mapping on the maple makes the joinery traceable in close-up. [Prepared wood maps](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/a3x8s3rww6rf)
4. The [TSX film](film.tsx) specifies the cameras, lights, and timed opening of each part. The [pantry renderer](browser.ts) evaluates that timeline in WebGL with HDR reflections, shadow maps, contact shading, and four-sample antialiasing. Chromium WebCodecs encodes H.264 and Bun assembles the segments into a single 1440 × 1920 portrait film at 30 fps.

The markup accepts door angles in degrees and drawer positions as fractions of their design travel. This is the second shot in the film.

```tsx
<Shot id="concealed-hinge-sweep" seconds={3.55}>
  <Daylight />
  <Camera
    at={orbit({ from: 13, to: 17, radius: [4.44, 4.36], height: [1.49, 1.51] })}
    target={[-0.06, 1.25, 0.09]}
    fov={40}
  />
  <Pantry
    left={keys([0, 0], [0.25, 0], [2.45, 102, smoother])}
    right={keys([0, 0], [0.51, 0], [2.76, 97, smoother])}
  />
</Shot>
```

## Reproduce

Run from `experiments/webgl-video` with Bun and Chromium.

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run pantry:prepare
bun run pantry:video proof --max-edge 1280
bun run pantry:video render
```

The model, report, PNGs, and MP4 are under `out/pantry/`. The render resumes from verified segments when the browser bundle, model, and profile match. `bun run pantry:video still 277 --appearance clay` renders the untextured dovetail detail. Set `TONGUE_EXPERIMENT_CHROME` to select Chromium or `--gl software` to use SwiftShader.

The scans and HDR environments are CC0. [Oak center panels](https://polyhaven.com/a/oak_veneer_02), [White oak frames](https://polyhaven.com/a/white_oak_veneer), [Maple drawer boxes](https://polyhaven.com/a/white_maple_veneer), [Clay plaster](https://polyhaven.com/a/clay_plaster), [Concrete floor](https://polyhaven.com/a/concrete_floor_01), [Finished HDR environment](https://polyhaven.com/a/brown_photostudio_02), [Clay HDR environment](https://polyhaven.com/a/studio_small_09)

## Continuous WebGL orbit

[Watch the continuous film](https://media.tongue.dev/w2689eqzx4mm) · [View five frames and their TSX markup](https://media.tongue.dev/azxks8srq14h)

The 12-second `continuousFilm` in `pantry/film.tsx` has one shot and one camera. The camera travels from −6° to 40°. Both doors swing on the four-bar linkage, the upper drawer starts moving before the doors finish, and the lower drawer follows. Both drawers stay extended for the final pass. The frame number drives every transform, including samples between video frames.

All 360 frames share one WebGL context and environment. A warm-up exposure initializes the material and environment textures before recording. The renderer traces four light bounces at reference poses spaced 12 frames apart. It filters that lighting using surface normals and depth, then projects it onto the moving geometry at each exposure. The final pass renders the scanned veneer and chrome at delivery resolution and combines four subpixel shutter samples in linear light. Indirect light is an approximation between reference poses, particularly when a moving door first reveals a shelf.

```sh
bun run pantry:prepare
bun run pantry:video render --appearance traced --samples 56 --max-edge 1440 --out out/pantry/orbit/white-oak-continuous-webgl.mp4
```

The set uses measured material maps for the floor, a dawn panorama for the environment light, and a defocused photographic exterior beyond the window. [Marble](https://polyhaven.com/a/marble_01) · [Dawn light](https://polyhaven.com/a/kiara_1_dawn) · [Exterior](https://polyhaven.com/a/forest_slope)
