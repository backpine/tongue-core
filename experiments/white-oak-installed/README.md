# White Oak — Installed

A 12-second portrait film built on one continuous 30 fps camera move. Open the project from the repository root.

```sh
bun packages/cli/src/bin.ts studio experiments/white-oak-installed
```

The four film tracks in `film.tsx` contain the three rooms, the large place names, the transparent cabinet and the foreground copy. Each room clip sets its source time to its timeline time. The cabinet runs continuously through both sets of flicker cuts.

## Preparing the plates

The Bun and WebGL preparation code lives in `../webgl-video/pantry/installed`. Run the following commands from `experiments/webgl-video` using the cabinet references, HDRI, room photographs and native AI reference take in the local experiment cache.

```sh
bun pantry/installed/surfaces.ts
bun pantry/installed/native-surfaces.ts
bun pantry/installed/photograph.ts
bun pantry/installed/render.ts final
bun pantry/installed/audit.ts
bun pantry/installed/deliver.ts
```

The native Kling take is a photographic reference for oak grain, interior surfaces and changing drawer illumination. Its front and open views are sampled in local board coordinates. WebGL supplies the moving geometry, edge transparency and the shadows received by each room. All four plates use the same camera samples. The audit checks the mounted mesh against the wall and floor at every frame and measures the actual rendered silhouette.
