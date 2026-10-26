# Releasing

Every published package (`packages/*` not marked private) shares one version and goes out together
under **`@tongue-core`** on npm, compiled to JavaScript with type declarations. `bun run release`
does all of it; nothing is published without `publish --yes`.

| Package | What it is |
|---|---|
| `@tongue-core/film` | what films are written with: scenes, clips, tracks, transitions |
| `@tongue-core/engine` | frame → pixels, deterministic everywhere (the wasm raster is inside) |
| `@tongue-core/project` | film projects, film.json and builds (runs in Bun, Node, browsers, Workers) |
| `@tongue-core/raster-linux-x64` | the native and GPU rasters for Linux x64 (an optional dependency of the SDK) |
| `@tongue-core/ui` | the player, the timeline as Effect Atoms, unstyled React primitives |
| `@tongue-core/studio` | the studio app `tongue studio` serves |
| `@tongue-core/templates` | the projects `tongue init` starts from |
| `@tongue-core/sdk` | everything the CLI does, as a library (Bun) |
| `@tongue-core/cli` | the `tongue` command (Bun) |

That is also the order they are published in: each after the packages it depends on.

## Once

1. Create the npm organization **tongue-core** (npmjs.com → Add Organization, signed in as the
   account that owns it). A free organization publishes public packages.
2. `npm login` on the machine that publishes (Linux x64, a git checkout with the rasters built:
   `bun scripts/build-rasters.ts`), as a member of the organization allowed to publish.
   With two-factor authentication on, `publish` asks for the code (or pass `--otp <code>`).
3. `bun run release status` should say you are logged in and the scope exists.

## A release

```bash
bun run release status                 # the version here, what npm has, git and npm state
bun run release version rc             # 0.1.0-rc.1 → 0.1.0-rc.2 (every package, and bun.lock)
git commit -am "Release 0.1.0-rc.2"
bun run release publish                # a dry run of everything below; npm publish --dry-run
bun run release publish --yes          # publishes, then tags the commit v0.1.0-rc.2
git push origin main v0.1.0-rc.2
```

### Versions

| From | Command | To |
|---|---|---|
| 0.1.0-rc.1 | `version rc` | 0.1.0-rc.2 |
| 0.1.0-rc.2 | `version release` | 0.1.0 |
| 0.1.0 | `version patch` / `minor` / `major` | 0.1.1 / 0.2.0 / 1.0.0 |
| 0.1.0 | `version minor --rc` | 0.2.0-rc.1 |
| anything | `version 0.3.0` | 0.3.0 (it has to come after the current one; `--force` if the current one was never published) |

Prereleases go out under the dist-tag **`next`** (`bun add -g @tongue-core/cli@next`), releases
under **`latest`**; `--tag` overrides it. While the version is 0.x, a minor version can change the
interface.

## What `publish` does

1. **Stops first** when it isn't running on Linux x64 (where `raster-linux-x64`'s libraries are
   built and the smoke test renders with them), the folder isn't a git checkout, the tree has
   uncommitted changes, this machine isn't logged in to npm, or `@tongue-core` doesn't exist (a dry
   run only notes them).
2. **Skips** packages npm already has at this version, so a publish that failed halfway goes on
   from where it stopped when run again.
3. **Verifies:** `bun run verify` (`--no-verify` skips it).
4. **Builds** (`bun run release build`): each package's `src/` compiled by tsc to `dist/` in
   `dist/release/stage/<package>`, in dependency order, against the declarations of the packages
   before it (as a user's project sees them). The published `package.json` points `exports`,
   `bin`, `main` and `types` at `dist/`, names every Tongue dependency at exactly this version,
   and leaves out `scripts` and `devDependencies`.
5. **Packs** (`bun run release pack`) into `dist/release/tarballs`, and checks each tarball: every
   path its manifest names is in it, no source, no `workspace:` ranges, the right name and version.
6. **Smoke-tests** (`bun run release smoke`, also in `verify:full`): the tarballs installed in a
   clean folder outside the repo, then used. The CLI makes, checks and builds a project from every
   template; each project's tsconfig type-checks against the installed film types; it draws stills
   and renders; the studio opens a project and a build from another origin in Chrome and draws the
   frame asked for; Node imports the libraries; a TypeScript app compiles against them with the
   strictest settings (bundler) and with nodenext. `--no-smoke` skips it, `--no-browser` skips
   Chrome, `--keep` keeps the folders.
7. **Publishes** each tarball with `npm publish --tag <tag> --access public`, in dependency order.
8. **Tags** the commit `v<version>`. Pushing the tag is yours.

## When something goes wrong

- **A publish failed halfway:** fix the cause and run `bun run release publish --yes` again; what
  npm already has is skipped.
- **A published version is broken:** npm never takes the same version twice. Publish the fix as
  the next version (`version rc`, or `version patch`), and mark the broken one:
  `npm deprecate @tongue-core/cli@0.1.0 "Broken: use 0.1.1"`.
- **The wrong version is on `latest`:** `npm dist-tag add @tongue-core/<package>@<version> latest`.

## Licence

Every package is MIT (`LICENSE` at the root, copied into each package when it is staged; `pack`
checks it is there and that the manifest says MIT). The fonts the templates and the studio ship are
SIL Open Font License 1.1, each with its licence text beside it.
