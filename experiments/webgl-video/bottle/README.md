# Matrix Support optical turntable

[Watch the turntable](https://media.tongue.dev/awptbavw8jb6) · [Open the Tongue folder](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/jjm2harrv7ab/) · [Four-view comparison](https://media.tongue.dev/4hqrkm7y2efm) · [Prepared label plate](https://media.tongue.dev/ef8exzwwspmt)

The shot is a ten-second camera orbit around the assembled bottle. The studio uses one moving pool of light, a warm neutral background, and a low-gloss floor. The film is silent.

## From photographs to the model

1. Use the [four product photographs in Tongue](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/ved1py8tg791), their cutouts, and the [Idea asset-prep project](https://idea.backpine.com/ideas/daae6d39-3fe4-48d5-948f-5a07fc1696e7) with the Hunyuan mesh and registered label. The four cutouts give a body radius of about 15.4% of total height. The Hunyuan reference is wider in proportion and gives a second check on the silhouette.
2. Rebuild the profiles in millimeters for the outside of the glass, the heel, the inner cavity, the cap, and the bulb. The plate preserves the photographed print and seam. A local white-field correction evens out lighting baked into the registration across the four photos. The back of the paper has its own substrate color so the viewer sees the adhesive side through the glass.
3. Split the internal wall at the meniscus. The nominal 30 mL fill is calculated by integrating the cavity cross sections. Each interface has an orientation and separates two media. The prepared GLB and provenance report live under `assets/cache/`.
4. Compare renders to the cutouts at the matching four angles before committing to the moving shot. In the proof image, the top row is the photographed bottle and the bottom row is the rebuilt asset.

## From markup to picture

[The TSX shot](turntable.tsx) controls the orbit, its duration, framing, and studio look. The optical renderer consumes the planned shot and the prepared GLB. The labels in the GLB identify the air-to-glass, glass-to-liquid, and air-to-liquid boundaries. The renderer traces reflected and transmitted paths with Snell refraction, dielectric Fresnel weights, total internal reflection, and distance-dependent Beer–Lambert absorption. Both primary and refracted rays sample the same moving studio backdrop. The floor reflection also traces the bottle.

The modeled height is about 106 mm, the maximum diameter is about 33 mm, and the straight wall is about 1.54 mm thick. These are estimates from the photographs and the nominal fill. The glass uses a reference index of 1.52, the fill uses an estimated index of 1.3472 for the label's nominal ethanol-water mix, and the RGB absorption values were fitted by eye to the product reference. Exact optical calibration would require samples or manufacturer measurements. The studio contact shadow uses a soft geometric approximation. [Glass data](https://documents.thermofisher.com/TFS-Assets/ANZ/Catalogs/kimble-laboratory-glassware.pdf#page=418) · [Ethanol–water index table](https://www.oiv.int/index.php/node/1988)

## Reproduce

From `experiments/webgl-video` with Bun and Chromium installed:

```sh
bun install --frozen-lockfile
bun run bottle:prepare
bun run bottle:video proof --width 1120 --samples 6
bun run bottle:proof
bun run bottle:video render --width 1920 --samples 4
bun run check
bun test
```

The 1080p render uses Chromium's WebGL backend and WebCodecs H.264. The renderer saves and validates independent segments, then Bun writes one contiguous MP4 from their original encoded packets. A rerun with the same source and render settings can reuse its completed segments. The final video, comparison and render metrics live under `out/bottle-review/`. The Tongue library accepts the video and images. The GLB remains in the local asset cache.
