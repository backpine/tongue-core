# Tongue native kit

Use Bun 1.4.5 or later. Keep the folder together. The offline kit includes node_modules.
For the smaller bundle without node_modules, copy it outside a workspace and run
`bun install --frozen-lockfile --ignore-scripts` first.

```sh
node_modules/.bin/tongue renderer install
node_modules/.bin/tongue doctor --json
node_modules/.bin/tongue render --help
```

Normal renders select and verify a backend automatically. On Apple silicon, pin Metal with
`--renderer apple` and optionally select `--encoder videotoolbox-hevc`. The
`--device` flag accepts the Metal ID from doctor. On Linux, pin with `--renderer cpu` or
`--renderer amd`. Use `--device /dev/dri/renderD128` to require a specific AMD node.
The CLI never runs sudo. Check doctor for node access and host library errors.
If doctor reports `refresh-session`, sign in again or reconnect SSH so the shell
uses your existing GPU group membership. Run doctor again to confirm the device.
See `node_modules/@tongue-core/renderer/README.md` for host libraries, device
access, cache repair and upgrades. Keep `renderers.json` and `tarballs/` together.
Keep the installation trusted. Treat the bundle as executable code.
