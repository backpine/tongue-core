# tools

End-to-end checks that need more than a unit test: a browser, the demo's imported assets, a GPU.
`bun run verify:full` runs them; each also runs on its own from the repo root.

| Tool | Checks |
|---|---|
| `project-check.ts` | every template through the CLI: init, check, build (twice: the same files), stills, render |
| `demo-parity.ts [frames…]` | on the demo film, the native raster is byte-identical to wasm and the GPU raster within a few levels |
| `ui-bench/player-check.ts` | `@tongue-core/ui/player` on built projects (the promo, an hour of clips, ten minutes of footage, a film with sound), served locally and from another origin: frames and sound identical to Bun's, first frame, seeks, scrubbing, playback against `BUDGETS` |
| `ui-bench/react-check.ts` | the React timeline on an hour of clips: no commits while playing, zoom and pan within a frame, the zoom anchored, clicks, scrubbing and keys |
| `ui-bench/studio-check.ts` | `tongue studio` on a project (inspect, play, live edits, a broken edit) and `--remote` on its build from another origin, frames compared with Bun's |
| `ui-bench/serve.ts <dir>` | serves a build like a remote host would (CORS, `--latency`, `--rate`), to point `tongue studio --remote` at |
| `ui-bench/films.ts` | makes the benchmark films (in `tools/.bench`, kept until the generator changes) |

The cast checker is `scripts/no-casts.ts`; the raster benches live with the crates (`crates/*/bench`).
The packages as published are checked by `bun run release smoke` (RELEASING.md), also in `verify:full`.
