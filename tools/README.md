# tools

End-to-end checks that need more than a unit test: a browser, the demo's imported assets, a GPU.
`bun run verify:full` runs them; each also runs on its own from the repo root.

| Tool | Checks |
|---|---|
| `player-check.ts` | the browser player in headless Chrome: frames byte-identical to Bun's, play, seek, no page errors |
| `demo-parity.ts [frames…]` | on the demo film, the native raster is byte-identical to wasm and the GPU raster within a few levels |

The cast checker is `scripts/no-casts.ts`; the raster benches live with the crates (`crates/*/bench`).
